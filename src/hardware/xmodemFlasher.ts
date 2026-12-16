import type { SerialPortLike } from './sscmaSerial';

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

class BufferedByteReader {
  private queue: number[] = [];
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private closed = false;

  constructor(stream: ReadableStream<Uint8Array>) {
    this.reader = stream.getReader();
  }

  public async readByte(timeoutMs: number): Promise<number> {
    if (this.queue.length > 0) {
      return this.queue.shift()!;
    }
    if (this.closed) {
      throw new Error('Serial stream closed');
    }

    const deadline = Date.now() + timeoutMs;
    while (this.queue.length === 0) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error('Timed out waiting for Grove Vision V2 XMODEM response');
      }
      const result = await Promise.race([
        this.reader.read(),
        new Promise<{ timeout: true }>((resolve) =>
          setTimeout(() => resolve({ timeout: true }), remaining),
        ),
      ]);
      if ('timeout' in result) {
        throw new Error('Timed out waiting for Grove Vision V2 XMODEM response');
      }
      if (result.done) {
        this.closed = true;
        throw new Error('Serial stream closed unexpectedly');
      }
      if (result.value) {
        for (let i = 0; i < result.value.length; i++) {
          this.queue.push(result.value[i]);
        }
      }
    }
    return this.queue.shift()!;
  }

  public async release(): Promise<void> {
    try {
      await this.reader.cancel();
    } catch {
      // ignore
    }
    try {
      this.reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

export async function flashTfliteViaXmodem(params: {
  port: SerialPortLike;
  tfliteBytes: Uint8Array;
  onProgress: (percent: number, sentPackets: number, totalPackets: number) => void;
  onLog: (msg: string) => void;
}): Promise<void> {
  const { port, tfliteBytes, onProgress, onLog } = params;
  if (!port.readable || !port.writable) {
    throw new Error('Serial port is not open with readable/writable streams');
  }

  const writer = port.writable.getWriter();
  const byteReader = new BufferedByteReader(port.readable);
  const encoder = new TextEncoder();

  try {
    onLog('[WE2 XMODEM] Halting active inference with AT+BREAK...');
    await writer.write(encoder.encode('AT+BREAK\r'));
    await new Promise((r) => setTimeout(r, 150));

    onLog(
      '[WE2 XMODEM] Waiting for Himax WiseEye2 bootloader CRC ("C"). Press the physical RST button on Grove Vision AI Module V2 to enter bootloader menu (option "1" will be sent automatically)...',
    );

    // Himax WE2 ROM/2nd bootloader outputs boot menu text after RST, expects '1' for XMODEM download,
    // and then begins emitting 'C' (0x43) every ~1s.
    let readyByte = 0;
    let bootTextBuf = '';
    let sentMenuOption = false;
    const probeBytes = encoder.encode('1');

    for (let attempt = 0; attempt < 60; attempt++) {
      // Periodically nudge bootloader menu with '1' every 1s until 'C' arrives
      if (!sentMenuOption || attempt % 4 === 0) {
        await writer.write(probeBytes);
      }
      try {
        const b = await byteReader.readByte(500);
        if (b === CRC_READY) {
          readyByte = CRC_READY;
          break;
        }
        if (b >= 32 && b < 127) {
          bootTextBuf += String.fromCharCode(b);
          if (
            bootTextBuf.includes('1.') ||
            bootTextBuf.includes('Please select') ||
            bootTextBuf.includes('xmodem') ||
            bootTextBuf.includes('Xmodem')
          ) {
            onLog('[WE2 XMODEM] Bootloader menu detected — selecting option 1 (XMODEM)...');
            await writer.write(encoder.encode('1'));
            sentMenuOption = true;
            bootTextBuf = '';
          }
        }
      } catch {
        // Timeout on 500ms read slice -> keep polling until 30s total
      }
    }

    if (readyByte !== CRC_READY) {
      throw new Error(
        'Timed out waiting for Himax WE2 XMODEM CRC "C" (0x43). Ensure Grove Vision AI V2 is connected and press physical RST on the board.',
      );
    }

    const packetSize = 1024;
    const totalPackets = Math.ceil(tfliteBytes.byteLength / packetSize);
    onLog(
      `[XMODEM-1K] Bootloader ready ('C')! Flashing ${tfliteBytes.byteLength} bytes across ${totalPackets} packets...`,
    );

    for (let idx = 0; idx < totalPackets; idx++) {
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
      for (let retry = 0; retry < 10; retry++) {
        await writer.write(frame);
        const resp = await byteReader.readByte(5000);
        if (resp === ACK) {
          acked = true;
          break;
        }
        if (resp === CAN) {
          throw new Error('Transfer cancelled by Grove Vision AI V2 (CAN)');
        }
        if (resp === NAK) {
          onLog(`[XMODEM-1K] NAK on packet ${idx + 1}, retrying (${retry + 1}/10)...`);
        }
      }
      if (!acked) {
        throw new Error(`Failed to ACK packet ${idx + 1} after 10 retries`);
      }

      onProgress(Math.round(((idx + 1) / totalPackets) * 100), idx + 1, totalPackets);
    }

    // Send EOT and wait for ACK
    await writer.write(new Uint8Array([EOT]));
    const eotResp = await byteReader.readByte(5000);
    if (eotResp !== ACK) {
      await writer.write(new Uint8Array([EOT]));
      await byteReader.readByte(5000);
    }

    // Confirm reboot prompt if WE2 asks to boot
    await writer.write(encoder.encode('n\r\n')).catch(() => {});
    onLog(
      '[XMODEM-1K] Transfer complete! Press RST on Grove Vision AI V2 to boot the newly flashed model.',
    );
  } finally {
    await byteReader.release();
    writer.releaseLock();
  }
}
