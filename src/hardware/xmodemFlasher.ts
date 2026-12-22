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

/** Default SSCMA model slot address on Seeed Grove Vision AI Module V2 (Himax WiseEye2 HX6538). */
export const DEFAULT_WE2_MODEL_ADDRESS = 0x400000; // 4,194,304

/** Minimum safe flash address to prevent overwriting WiseEye2 firmware at 0x000000. */
export const MIN_SAFE_WE2_MODEL_ADDRESS = 0x200000;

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

/**
 * Builds the exact 128-byte Himax WiseEye2 model slot preamble block used by
 * Seeed SenseCraft Web Toolkit and xmodem_send.py before flashing a raw .tflite file.
 * Format: [0xC0, 0x5A, address (u32 LE), offset (u32 LE), 0x5A, 0xC0, 0xFF...]
 */
export function buildWe2ModelPreamble(address: number, offset = 0): Uint8Array {
  const preamble = new Uint8Array(128);
  preamble.fill(0xff);
  preamble[0] = 0xc0;
  preamble[1] = 0x5a;
  preamble[2] = address & 0xff;
  preamble[3] = (address >> 8) & 0xff;
  preamble[4] = (address >> 16) & 0xff;
  preamble[5] = (address >> 24) & 0xff;
  preamble[6] = offset & 0xff;
  preamble[7] = (offset >> 8) & 0xff;
  preamble[8] = (offset >> 16) & 0xff;
  preamble[9] = (offset >> 24) & 0xff;
  preamble[10] = 0x5a;
  preamble[11] = 0xc0;
  return preamble;
}

export function formatHexAddress(address: number): string {
  return `0x${address.toString(16).toUpperCase().padStart(6, '0')}`;
}

export function matchesHimaxBootloaderPrompt(text: string): boolean {
  const lower = text.toLowerCase();
  if (
    lower.includes('xmodem download and burn fw image') ||
    lower.includes('send data using the xmodem protocol') ||
    lower.includes('enter your choice') ||
    lower.includes('please select')
  ) {
    return true;
  }
  return /(?:^|[\r\n])\s*1\.\s+.*(?:xmodem|fw|image|download)/i.test(text);
}

export interface XmodemFlashOptions {
  port: SerialPortLike;
  tfliteBytes: Uint8Array;
  fileName?: string;
  /** Target flash address on WE2. Defaults to 0x400000 for raw .tflite (TFL3), 0x000000 for combined .img. */
  modelAddress?: number;
  /** Optional model sub-offset encoded in preamble bytes 6..9 (default 0x00000000). */
  modelOffset?: number;
  /** Attempt RTS auto-reset to enter WE2 bootloader automatically (falls back to manual RST button). */
  autoReset?: boolean;
  onProgress: (percent: number, sentPackets: number, totalPackets: number) => void;
  onPhase?: (phase: 'bootloader' | 'preamble' | 'model' | 'reboot') => void;
  onLog: (msg: string) => void;
  handshakeTimeoutMs?: number;
  packetTimeoutMs?: number;
  maxRetries?: number;
  abortSignal?: AbortSignal;
}

export interface XmodemFlashResult {
  targetAddress: number;
  bytesSent: number;
  isModelSlot: boolean;
  rebootSent: boolean;
}

export async function flashTfliteViaXmodem(params: XmodemFlashOptions): Promise<XmodemFlashResult> {
  const {
    port,
    tfliteBytes,
    fileName = 'firmware.img',
    modelAddress,
    modelOffset = 0,
    autoReset = true,
    onProgress,
    onPhase,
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

  const rawTflite = isRawTfliteFlatbuffer(tfliteBytes);
  const targetAddress =
    modelAddress !== undefined ? modelAddress : rawTflite ? DEFAULT_WE2_MODEL_ADDRESS : 0;

  // Hard safety guard: never allow a raw TFL3 flatbuffer to target firmware slot 0x000000
  if (rawTflite) {
    if (targetAddress === 0) {
      throw new Error(
        `Safety guard: "${fileName}" is a raw .tflite (TFL3) flatbuffer and cannot be flashed at 0x000000 (SSCMA firmware slot). Use model slot ${formatHexAddress(DEFAULT_WE2_MODEL_ADDRESS)} (or a 4 KB-aligned address >= ${formatHexAddress(MIN_SAFE_WE2_MODEL_ADDRESS)}).`,
      );
    }
    if (
      !Number.isInteger(targetAddress) ||
      targetAddress < MIN_SAFE_WE2_MODEL_ADDRESS ||
      targetAddress % 0x1000 !== 0
    ) {
      throw new Error(
        `Safety guard: Invalid WE2 model slot address ${formatHexAddress(targetAddress)}. Address must be 4 KB-aligned and >= ${formatHexAddress(MIN_SAFE_WE2_MODEL_ADDRESS)}.`,
      );
    }
  } else if (targetAddress !== 0) {
    if (
      !Number.isInteger(targetAddress) ||
      targetAddress < MIN_SAFE_WE2_MODEL_ADDRESS ||
      targetAddress % 0x1000 !== 0
    ) {
      throw new Error(
        `Safety guard: Invalid WE2 flash address ${formatHexAddress(targetAddress)}. Use 0x000000 for combined .img or a 4 KB-aligned slot >= ${formatHexAddress(MIN_SAFE_WE2_MODEL_ADDRESS)}.`,
      );
    }
  }

  const isModelSlot = targetAddress !== 0;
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
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let writeInFlight: Promise<void> = Promise.resolve();

  const stopBootloaderPoll = async () => {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    await writeInFlight.catch(() => {});
  };

  const writeSafe = async (data: Uint8Array) => {
    writeInFlight = writer.write(data);
    await writeInFlight;
  };

  const waitForCrcReady = async (timeoutMs: number): Promise<void> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (disconnected || abortSignal?.aborted) {
        throw new Error('XMODEM transfer aborted due to serial disconnection');
      }
      const left = Math.min(500, Math.max(50, deadline - Date.now()));
      try {
        const b = await byteReader.readByte(left);
        if (b === CRC_READY) {
          return;
        }
      } catch (err) {
        if (err instanceof XmodemTimeoutError) continue;
        throw err;
      }
    }
    throw new Error(
      'Timed out waiting for Himax WE2 XMODEM CRC "C" (0x43). Ensure Grove Vision AI V2 is connected and try pressing physical RST.',
    );
  };

  const waitForRebootPromptAndAnswer = async (
    answer: 'n' | 'y',
    timeoutMs: number,
  ): Promise<boolean> => {
    const needle = 'do you want to end file transmission and reboot system';
    const deadline = Date.now() + timeoutMs;
    let buf = '';
    while (Date.now() < deadline) {
      if (disconnected || abortSignal?.aborted) {
        throw new Error('Grove Vision AI V2 disconnected waiting for bootloader confirmation');
      }
      const left = Math.min(500, Math.max(50, deadline - Date.now()));
      try {
        const b = await byteReader.readByte(left);
        if (b >= 32 && b < 127) {
          buf = (buf + String.fromCharCode(b)).slice(-256);
          if (buf.toLowerCase().includes(needle)) {
            await sleepMs(60);
            await byteReader.drainPending(30);
            await writeSafe(encoder.encode(answer));
            return true;
          }
        }
      } catch (err) {
        if (err instanceof XmodemTimeoutError) continue;
        throw err;
      }
    }
    return false;
  };

  const sendXmodemStream = async (
    payloadBytes: Uint8Array,
    opts: {
      blockSize: 128 | 1024;
      label: string;
      initialReadySeen?: boolean;
      reportProgress: (sent: number, total: number) => void;
    },
  ): Promise<void> => {
    if (!opts.initialReadySeen) {
      await waitForCrcReady(15000);
    }

    inXmodemDataPhase = true;
    await byteReader.drainPending(40);

    const totalPackets = Math.ceil(payloadBytes.byteLength / opts.blockSize);
    const protoTag = opts.blockSize === 128 ? 'XMODEM-CRC' : 'XMODEM-1K';
    onLog(
      `[${protoTag}] Sending ${opts.label} (${payloadBytes.byteLength} bytes, ${totalPackets} packet${totalPackets === 1 ? '' : 's'})...`,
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
      const start = idx * opts.blockSize;
      const chunk = payloadBytes.subarray(start, Math.min(start + opts.blockSize, payloadBytes.byteLength));
      const use128 = opts.blockSize === 128 || (chunk.length <= 128 && idx === totalPackets - 1);
      const blockLen = use128 ? 128 : 1024;

      const block = new Uint8Array(blockLen);
      block.fill(PAD_BYTE);
      block.set(chunk, 0);

      const crc = crc16Ccitt(block);
      const frame = new Uint8Array(3 + blockLen + 2);
      frame[0] = use128 ? SOH : STX;
      frame[1] = seq;
      frame[2] = invSeq;
      frame.set(block, 3);
      frame[3 + blockLen] = (crc >> 8) & 0xff;
      frame[3 + blockLen + 1] = crc & 0xff;

      let acked = false;
      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        if (disconnected || abortSignal?.aborted) {
          throw new Error('Grove Vision AI V2 disconnected mid-flash');
        }
        await writeSafe(frame);
        try {
          const resp = await readPacketAck(idx === 0 && attempt === 1);
          if (resp === ACK) {
            acked = true;
            break;
          }
          if (resp === CAN) {
            cancelledByRemote = true;
            throw new Error(`Transfer cancelled by Grove Vision AI V2 (CAN) during ${opts.label}`);
          }
          if (resp === NAK) {
            onLog(`[${protoTag}] NAK on packet ${idx + 1}/${totalPackets}, retrying (${attempt}/${maxRetries})...`);
            await byteReader.drainPending(20);
          }
        } catch (err) {
          if (err instanceof XmodemTimeoutError) {
            onLog(
              `[${protoTag}] Timeout waiting for ACK on packet ${idx + 1}/${totalPackets}, retrying (${attempt}/${maxRetries})...`,
            );
            await byteReader.drainPending(20);
            continue;
          }
          throw err;
        }
      }

      if (!acked) {
        throw new Error(
          `Failed to ACK ${opts.label} packet ${idx + 1}/${totalPackets} after ${maxRetries} retries`,
        );
      }

      opts.reportProgress(idx + 1, totalPackets);
    }

    // Send EOT up to 3 times (handles standard NAK-then-ACK or direct ACK)
    let eotAcked = false;
    for (let eotAttempt = 1; eotAttempt <= 3; eotAttempt++) {
      await writeSafe(new Uint8Array([EOT]));
      try {
        const eotResp = await byteReader.readByte(packetTimeoutMs);
        if (eotResp === ACK) {
          eotAcked = true;
          break;
        }
        if (eotResp === CAN) {
          cancelledByRemote = true;
          throw new Error(`Transfer cancelled during EOT by Grove Vision AI V2 (CAN) for ${opts.label}`);
        }
      } catch (err) {
        if (err instanceof XmodemTimeoutError && eotAttempt < 3) {
          continue;
        }
        if (!(err instanceof XmodemTimeoutError)) throw err;
      }
    }

    if (!eotAcked) {
      throw new Error(`Grove Vision AI V2 did not ACK end-of-transmission (EOT) for ${opts.label}`);
    }

    inXmodemDataPhase = false;
  };

  try {
    onPhase?.('bootloader');
    await byteReader.drainPending(30);
    onLog(
      isModelSlot
        ? `[WE2 Flasher] Starting direct model flash of "${fileName}" to ${formatHexAddress(targetAddress)} (offset ${formatHexAddress(modelOffset)})...`
        : `[WE2 Flasher] Starting firmware image flash of "${fileName}" to 0x000000...`,
    );
    onLog('[WE2 Flasher] Halting active inference with AT+BREAK...');
    await writeSafe(encoder.encode('AT+BREAK\r'));
    await sleepMs(100);

    // Try SenseCraft-style RTS auto-reset pulse so user usually doesn't need to press RST manually
    let rtsResetAttempted = false;
    if (autoReset && port.setSignals) {
      try {
        onLog('[WE2 Flasher] Pulsing RTS line to auto-reset Grove Vision AI V2 into bootloader...');
        await port.setSignals({ requestToSend: false });
        await sleepMs(100);
        await port.setSignals({ requestToSend: true });
        rtsResetAttempted = true;
      } catch {
        onLog('[WE2 Flasher] Auto-RTS reset unavailable on this driver — press the physical RST button on Grove Vision AI V2.');
      }
    } else {
      onLog('[WE2 Flasher] Waiting for Himax WiseEye2 bootloader — press the physical RST button on Grove Vision AI V2...');
    }

    // Match SenseCraft deviceHimax.ts: continuously pulse '1' while watching for the WE2 bootloader menu
    const oneByte = encoder.encode('1');
    let pollingBusy = false;
    const pollIntervalMs = rtsResetAttempted ? 15 : 40;
    pollTimer = setInterval(() => {
      if (pollingBusy || disconnected || abortSignal?.aborted) return;
      pollingBusy = true;
      const p = writer.write(oneByte).catch(() => {});
      writeInFlight = p;
      void p.finally(() => {
        pollingBusy = false;
      });
    }, pollIntervalMs);

    const handshakeDeadline = Date.now() + handshakeTimeoutMs;
    const reminderAt = Date.now() + (rtsResetAttempted ? 3500 : Math.floor(handshakeTimeoutMs * 0.45));
    let loggedReminder = false;
    let bootTextBuf = '';
    let initialReadySeen = false;
    let bootloaderEntered = false;

    while (Date.now() < handshakeDeadline) {
      if (disconnected || abortSignal?.aborted) {
        throw new Error('XMODEM transfer aborted due to serial disconnection');
      }
      if (!loggedReminder && Date.now() >= reminderAt) {
        loggedReminder = true;
        onLog(
          '[WE2 Flasher] Still waiting for bootloader menu — press the physical RST button on Grove Vision AI V2 now.',
        );
      }

      const remaining = Math.min(400, Math.max(50, handshakeDeadline - Date.now()));
      try {
        const b = await byteReader.readByte(remaining);
        if (b >= 32 && b < 127) {
          bootTextBuf = (bootTextBuf + String.fromCharCode(b)).slice(-512);
        } else if (b === 10 || b === 13) {
          bootTextBuf = (bootTextBuf + String.fromCharCode(b)).slice(-512);
        }

        const lower = bootTextBuf.toLowerCase();
        if (lower.includes('send data using the xmodem protocol')) {
          await stopBootloaderPoll();
          bootloaderEntered = true;
          onLog('[WE2 Flasher] Bootloader XMODEM receive mode active.');
          await sleepMs(100);
          await byteReader.drainPending(30);
          break;
        }

        if (matchesHimaxBootloaderPrompt(bootTextBuf)) {
          await stopBootloaderPoll();
          onLog('[WE2 Flasher] Bootloader menu detected — selecting option 1 (XMODEM)...');
          await writeSafe(encoder.encode('1'));
          await sleepMs(100);
          await byteReader.drainPending(30);
          bootloaderEntered = true;
          break;
        }
      } catch (err) {
        if (err instanceof XmodemTimeoutError) {
          continue;
        }
        throw err;
      }
    }

    await stopBootloaderPoll();

    if (!bootloaderEntered) {
      throw new Error(
        'Timed out waiting for Himax WE2 bootloader menu. Disconnect other serial tabs (e.g. SenseCraft AI), click Flash again, and press physical RST on Grove Vision AI V2.',
      );
    }

    // Confirm bootloader is polling 'C' (0x43) before stage 1
    await waitForCrcReady(12000);
    initialReadySeen = true;

    if (isModelSlot) {
      // Stage 1: Send 128-byte WE2 preamble specifying target flash address & offset
      onPhase?.('preamble');
      const preamble = buildWe2ModelPreamble(targetAddress, modelOffset);
      onLog(
        `[WE2 Flasher] Sending 128-byte model-slot preamble [C0 5A ${formatHexAddress(targetAddress)} ${formatHexAddress(modelOffset)} 5A C0]...`,
      );
      await sendXmodemStream(preamble, {
        blockSize: 128,
        label: `WE2 preamble (${formatHexAddress(targetAddress)})`,
        initialReadySeen,
        reportProgress: () => {
          onProgress(1, 0, Math.ceil(tfliteBytes.byteLength / 128));
        },
      });

      onLog('[WE2 Flasher] Preamble accepted — waiting for bootloader prompt to send model payload...');
      const continued = await waitForRebootPromptAndAnswer('n', 15000);
      if (!continued) {
        throw new Error(
          'Himax WE2 bootloader did not prompt to continue after sending the 128-byte model preamble. Press RST and retry flashing.',
        );
      }
      onLog('[WE2 Flasher] Sent "n" (keep flashing) — waiting for XMODEM "C" for .tflite payload...');
      await sleepMs(100);
      await byteReader.drainPending(30);

      // Stage 2: Send raw .tflite payload via 128-byte SOH XMODEM-CRC (matches Seeed xmodem.ts / xmodem_send.py)
      onPhase?.('model');
      await sendXmodemStream(tfliteBytes, {
        blockSize: 128,
        label: fileName,
        initialReadySeen: false,
        reportProgress: (sent, total) => {
          const pct = Math.max(1, Math.min(99, Math.round((sent / total) * 100)));
          onProgress(pct, sent, total);
        },
      });
    } else {
      // Combined firmware .img at 0x000000 (no preamble block)
      onPhase?.('model');
      await sendXmodemStream(tfliteBytes, {
        blockSize: 1024,
        label: fileName,
        initialReadySeen,
        reportProgress: (sent, total) => {
          const pct = Math.max(1, Math.min(99, Math.round((sent / total) * 100)));
          onProgress(pct, sent, total);
        },
      });
    }

    // Stage 3: Answer "y" to reboot prompt so WE2 boots directly into SSCMA + new model
    onPhase?.('reboot');
    onLog('[WE2 Flasher] Transfer complete — waiting for bootloader reboot prompt...');
    const rebootSent = await waitForRebootPromptAndAnswer('y', 15000);
    if (rebootSent) {
      onProgress(100, Math.ceil(tfliteBytes.byteLength / (isModelSlot ? 128 : 1024)), Math.ceil(tfliteBytes.byteLength / (isModelSlot ? 128 : 1024)));
      onLog(
        `[WE2 Flasher] Sent "y" to reboot Grove Vision AI V2 into ${isModelSlot ? `model slot ${formatHexAddress(targetAddress)}` : 'new firmware'}!`,
      );
    } else {
      onProgress(100, Math.ceil(tfliteBytes.byteLength / (isModelSlot ? 128 : 1024)), Math.ceil(tfliteBytes.byteLength / (isModelSlot ? 128 : 1024)));
      onLog(
        '[WE2 Flasher] Payload acknowledged, but reboot prompt was not seen. Press physical RST on Grove Vision AI V2 to boot the newly flashed model.',
      );
    }

    return {
      targetAddress,
      bytesSent: tfliteBytes.byteLength,
      isModelSlot,
      rebootSent,
    };
  } catch (err) {
    await stopBootloaderPoll();
    // Best-effort abort so bootloader receiver exits cleanly instead of hanging on partial block
    if (inXmodemDataPhase && !cancelledByRemote && !disconnected && !isPortLostError(err)) {
      await writer.write(new Uint8Array([CAN, CAN, CAN])).catch(() => {});
    }
    throw err;
  } finally {
    await stopBootloaderPoll();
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
