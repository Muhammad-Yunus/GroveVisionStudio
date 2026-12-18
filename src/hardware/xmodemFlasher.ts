import type { SerialPortLike } from './sscmaSerial';
import { isPortLostError, sleepMs } from './sscmaSerial';

const SOH = 0x01;
const STX = 0x02;
const EOT = 0x04;
const ACK = 0x06;
const NAK = 0x15;
const CAN = 0x18;
const CRC_READY = 0x43; // 'C'
const PAD_BYTE = 0x1a;

export function crc16Ccitt(data: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

class XmodemTimeoutError extends Error {
  constructor(message = 'Timed out waiting for Grove Vision V2 XMODEM response') {
    super(message);
    this.name = 'XmodemTimeoutError';
  }
}

class BufferedByteReader {
  private queue: number[] = [];
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private closed = false;
  private streamError: Error | null = null;
  private abortedReason: string | null = null;
  private notifyWaiter: (() => void) | null = null;
  private pumpDone: Promise<void>;

  constructor(stream: ReadableStream<Uint8Array>) {
    this.reader = stream.getReader();
    this.pumpDone = this.pump();
  }

  private wakeWaiter(): void {
    const fn = this.notifyWaiter;
    this.notifyWaiter = null;
    fn?.();
  }

  private async pump(): Promise<void> {
    try {
      while (!this.closed && !this.abortedReason) {
        const { value, done } = await this.reader.read();
        if (done) {
          this.closed = true;
          break;
        }
        if (value && value.length > 0) {
          for (let i = 0; i < value.length; i++) {
            this.queue.push(value[i]);
          }
          this.wakeWaiter();
        }
      }
    } catch (err) {
      if (!this.abortedReason) {
        this.streamError = err instanceof Error ? err : new Error(String(err));
      }
      this.closed = true;
    } finally {
      this.wakeWaiter();
    }
  }

  public markAborted(reason: string): void {
    this.abortedReason = reason;
    this.closed = true;
    this.wakeWaiter();
    void this.reader.cancel().catch(() => {});
  }

  public clearQueue(): number {
    const discarded = this.queue.length;
    this.queue.length = 0;
    return discarded;
  }

  public async drainPending(settleMs = 40): Promise<number> {
    await sleepMs(settleMs);
    return this.clearQueue();
  }

  public async readByte(timeoutMs: number): Promise<number> {
    if (this.abortedReason) {
      throw new Error(this.abortedReason);
    }
    if (this.queue.length > 0) {
      return this.queue.shift()!;
    }
    if (this.streamError) {
      throw this.streamError;
    }
    if (this.closed) {
      throw new Error('Serial stream closed unexpectedly');
    }

    const deadline = Date.now() + timeoutMs;
    while (this.queue.length === 0) {
      if (this.abortedReason) {
        throw new Error(this.abortedReason);
      }
      if (this.streamError) {
        throw this.streamError;
      }
      if (this.closed) {
        throw new Error('Serial stream closed unexpectedly');
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new XmodemTimeoutError();
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (this.notifyWaiter === onWake) {
            this.notifyWaiter = null;
          }
          resolve();
        }, remaining);
        const onWake = () => {
          clearTimeout(timer);
          resolve();
        };
        this.notifyWaiter = onWake;
      });
      if (this.queue.length === 0 && Date.now() >= deadline && !this.abortedReason && !this.closed) {
        throw new XmodemTimeoutError();
      }
    }
    return this.queue.shift()!;
  }

  public async release(): Promise<void> {
    this.closed = true;
    this.wakeWaiter();
    try {
      await this.reader.cancel();
    } catch {
      // ignore
    }
    await Promise.race([this.pumpDone.catch(() => {}), sleepMs(200)]);
    try {
      this.reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

export function isRawTfliteFlatbuffer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false;
  // TensorFlow Lite FlatBuffer identifier "TFL3" at offset 4..7
  return (
    bytes[4] === 0x54 &&
    bytes[5] === 0x46 &&
    bytes[6] === 0x4c &&
    bytes[7] === 0x33
  );
}

export function matchesHimaxBootloaderPrompt(text: string): boolean {
  const lower = text.toLowerCase();
  if (
    lower.includes('send data using the xmodem') ||
    lower.includes('xmodem protocol') ||
    lower.includes('enter your choice') ||
    lower.includes('please select')
  ) {
    return true;
  }
  return /(?:^|[\r\n])\s*1\.\s+\S/i.test(text);
}

export interface XmodemFlashOptions {
  port: SerialPortLike;
  tfliteBytes: Uint8Array;
  fileName?: string;
  onProgress: (percent: number, sentPackets: number, totalPackets: number) => void;
  onLog: (msg: string) => void;
  handshakeTimeoutMs?: number;
  packetTimeoutMs?: number;
  maxRetries?: number;
  abortSignal?: AbortSignal;
}

export async function flashTfliteViaXmodem(params: XmodemFlashOptions): Promise<void> {
  const {
    port,
    tfliteBytes,
    fileName = 'firmware.img',
    onProgress,
    onLog,
    handshakeTimeoutMs = 35000,
    packetTimeoutMs = 6000,
    maxRetries = 10,
    abortSignal,
  } = params;

  if (!port.readable || !port.writable) {
    throw new Error('Serial port is not open with readable/writable streams');
  }
  if (port.readable.locked || port.writable.locked) {
    throw new Error('Serial port stream is still locked by another reader/writer');
  }
  if (tfliteBytes.byteLength === 0) {
    throw new Error(`Cannot flash "${fileName}": payload is empty (0 bytes)`);
  }

  if (isRawTfliteFlatbuffer(tfliteBytes)) {
    throw new Error(
      `Safety guard: "${fileName}" is a raw .tflite (TFL3) flatbuffer. Himax WiseEye2 ROM option "1" writes at 0x000000 (firmware slot) and would overwrite SSCMA firmware if flashed directly. Flash a combined output.img via WebSerial, or flash firmware + model to 0xB7B000 with: python3 xmodem/xmodem_send.py --port=/dev/ttyACM0 --baudrate=921600 --protocol=xmodem --file=output.img --model="${fileName} 0xB7B000 0x00000"`,
    );
  }

  const writer = port.writable.getWriter();
  const byteReader = new BufferedByteReader(port.readable);
  const encoder = new TextEncoder();

  let disconnected = false;
  const handleUsbLost = () => {
    disconnected = true;
    byteReader.markAborted('USB cable disconnected from Grove Vision AI V2 during XMODEM transfer');
  };
  const handleAbortSignal = () => {
    byteReader.markAborted('XMODEM transfer aborted');
  };

  port.addEventListener?.('disconnect', handleUsbLost);
  abortSignal?.addEventListener('abort', handleAbortSignal);

  let inXmodemDataPhase = false;
  let cancelledByRemote = false;

  try {
    await byteReader.drainPending(30);
    onLog('[WE2 XMODEM] Halting active inference with AT+BREAK...');
    await writer.write(encoder.encode('AT+BREAK\r'));
    await sleepMs(100);

    onLog(
      '[WE2 XMODEM] Waiting for Himax WiseEye2 bootloader menu. Press the physical RST button on Grove Vision AI Module V2...',
    );

    // Wait via wall-clock deadline (NOT byte count, because WE2 bootloader prints ~250+ banner bytes before 'C')
    const handshakeDeadline = Date.now() + handshakeTimeoutMs;
    const reminderAt = Date.now() + Math.floor(handshakeTimeoutMs * 0.45);
    let loggedReminder = false;
    let readyByte = 0;
    let bootTextBuf = '';
    let sentMenuOption = false;
    let strayCWithoutMenuCount = 0;
    let lastStrayCTime = 0;

    while (Date.now() < handshakeDeadline) {
      if (disconnected || abortSignal?.aborted) {
        throw new Error('XMODEM transfer aborted due to serial disconnection');
      }
      if (!loggedReminder && !sentMenuOption && Date.now() >= reminderAt) {
        loggedReminder = true;
        onLog('[WE2 XMODEM] Still waiting for bootloader prompt — press RST on Grove Vision AI V2 now.');
      }

      const remaining = Math.min(500, Math.max(50, handshakeDeadline - Date.now()));
      try {
        const b = await byteReader.readByte(remaining);

        if (b === CRC_READY) {
          if (sentMenuOption) {
            readyByte = CRC_READY;
            break;
          }
          // Fallback: if WE2 is already polling 'C' (0x43) every ~0.5-3s before prompt text was seen,
          // two standalone 'C' polls with clean spacing confirm XMODEM-CRC receive mode.
          const now = Date.now();
          if (strayCWithoutMenuCount === 0 || now - lastStrayCTime >= 350) {
            strayCWithoutMenuCount++;
            lastStrayCTime = now;
            if (strayCWithoutMenuCount >= 2 && !bootTextBuf.includes('{')) {
              sentMenuOption = true;
              readyByte = CRC_READY;
              break;
            }
          }
        }

        if (b >= 32 && b < 127) {
          bootTextBuf = (bootTextBuf + String.fromCharCode(b)).slice(-384);
        } else if (b === 10 || b === 13) {
          bootTextBuf = (bootTextBuf + String.fromCharCode(b)).slice(-384);
        }

        if (!sentMenuOption && matchesHimaxBootloaderPrompt(bootTextBuf)) {
          onLog('[WE2 XMODEM] Bootloader menu detected — selecting option 1 (XMODEM)...');
          await writer.write(encoder.encode('1'));
          sentMenuOption = true;
          bootTextBuf = '';
        }
      } catch (err) {
        if (err instanceof XmodemTimeoutError) {
          continue;
        }
        throw err;
      }
    }

    if (readyByte !== CRC_READY) {
      throw new Error(
        'Timed out waiting for Himax WE2 XMODEM CRC "C" (0x43). Ensure Grove Vision AI V2 is connected and press physical RST on the board.',
      );
    }

    inXmodemDataPhase = true;
    // Drain any buffered extra 'C' right before transmitting packet #1
    await byteReader.drainPending(40);

    const packetSize = 1024;
    const totalPackets = Math.ceil(tfliteBytes.byteLength / packetSize);
    onLog(
      `[XMODEM-1K] Bootloader ready ('C')! Flashing ${tfliteBytes.byteLength} bytes across ${totalPackets} packets...`,
    );

    const readPacketAck = async (allowTrailingC: boolean): Promise<number> => {
      const ackDeadline = Date.now() + packetTimeoutMs;
      let skippedC = 0;
      while (Date.now() < ackDeadline) {
        const left = Math.max(50, ackDeadline - Date.now());
        const b = await byteReader.readByte(left);
        if (b === ACK || b === NAK || b === CAN) {
          return b;
        }
        if (b === CRC_READY && allowTrailingC && skippedC < 4) {
          skippedC++;
          continue;
        }
      }
      throw new XmodemTimeoutError();
    };

    for (let idx = 0; idx < totalPackets; idx++) {
      if (disconnected || abortSignal?.aborted) {
        throw new Error('Grove Vision AI V2 disconnected mid-flash');
      }

      const seq = (idx + 1) & 0xff;
      const invSeq = (~seq) & 0xff;
      const start = idx * packetSize;
      const chunk = tfliteBytes.subarray(start, Math.min(start + packetSize, tfliteBytes.byteLength));
      const use128 = chunk.length <= 128 && idx === totalPackets - 1;
      const blockLen = use128 ? 128 : 1024;

      const payload = new Uint8Array(blockLen);
      payload.fill(PAD_BYTE);
      payload.set(chunk, 0);

      const crc = crc16Ccitt(payload);
      const frame = new Uint8Array(3 + blockLen + 2);
      frame[0] = use128 ? SOH : STX;
      frame[1] = seq;
      frame[2] = invSeq;
      frame.set(payload, 3);
      frame[3 + blockLen] = (crc >> 8) & 0xff;
      frame[3 + blockLen + 1] = crc & 0xff;

      let acked = false;
      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        if (disconnected || abortSignal?.aborted) {
          throw new Error('Grove Vision AI V2 disconnected mid-flash');
        }
        await writer.write(frame);
        try {
          const resp = await readPacketAck(idx === 0 && attempt === 1);
          if (resp === ACK) {
            acked = true;
            break;
          }
          if (resp === CAN) {
            cancelledByRemote = true;
            throw new Error('Transfer cancelled by Grove Vision AI V2 (CAN)');
          }
          if (resp === NAK) {
            onLog(`[XMODEM-1K] NAK on packet ${idx + 1}/${totalPackets}, retrying (${attempt}/${maxRetries})...`);
            await byteReader.drainPending(20);
          }
        } catch (err) {
          if (err instanceof XmodemTimeoutError) {
            onLog(`[XMODEM-1K] Timeout waiting for ACK on packet ${idx + 1}/${totalPackets}, retrying (${attempt}/${maxRetries})...`);
            await byteReader.drainPending(20);
            continue;
          }
          throw err;
        }
      }

      if (!acked) {
        throw new Error(`Failed to ACK packet ${idx + 1}/${totalPackets} after ${maxRetries} retries`);
      }

      onProgress(Math.round(((idx + 1) / totalPackets) * 100), idx + 1, totalPackets);
    }

    // Send EOT up to 3 times (handles standard NAK-then-ACK or direct ACK)
    let eotAcked = false;
    for (let eotAttempt = 1; eotAttempt <= 3; eotAttempt++) {
      await writer.write(new Uint8Array([EOT]));
      try {
        const eotResp = await byteReader.readByte(packetTimeoutMs);
        if (eotResp === ACK) {
          eotAcked = true;
          break;
        }
        if (eotResp === CAN) {
          cancelledByRemote = true;
          throw new Error('Transfer cancelled during EOT by Grove Vision AI V2 (CAN)');
        }
      } catch (err) {
        if (err instanceof XmodemTimeoutError && eotAttempt < 3) {
          continue;
        }
        if (!(err instanceof XmodemTimeoutError)) throw err;
      }
    }

    if (!eotAcked) {
      throw new Error('Grove Vision AI V2 did not ACK end-of-transmission (EOT)');
    }

    inXmodemDataPhase = false;

    // Decline WE2 optional second-image reboot prompt if asked
    await sleepMs(50);
    await writer.write(encoder.encode('n\r\n')).catch(() => {});
    onLog(
      '[XMODEM-1K] Transfer complete! Press RST on Grove Vision AI V2 to boot the newly flashed model.',
    );
  } catch (err) {
    // Best-effort abort so bootloader receiver exits cleanly instead of hanging on partial block
    if (inXmodemDataPhase && !cancelledByRemote && !disconnected && !isPortLostError(err)) {
      await writer.write(new Uint8Array([CAN, CAN, CAN])).catch(() => {});
    }
    throw err;
  } finally {
    port.removeEventListener?.('disconnect', handleUsbLost);
    abortSignal?.removeEventListener('abort', handleAbortSignal);
    await byteReader.release();
    try {
      writer.releaseLock();
    } catch {
      // ignore
    }
  }
}
