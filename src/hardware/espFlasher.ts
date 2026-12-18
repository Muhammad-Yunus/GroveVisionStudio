import { ESPLoader, Transport } from 'esptool-js';
import type { SerialPortLike } from './sscmaSerial';
import { formatPortIds, isPortLostError, sleepMs } from './sscmaSerial';

export interface EspBinaryPart {
  address: number;
  data: Uint8Array;
  name: string;
}

const ESP_IMAGE_MAGIC = 0xe9;

/** RFC 1321 pure-TypeScript MD5 (lowercase 32-char hex) for hardware flash verification */
export function md5Hex(input: Uint8Array): string {
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }

  const origLen = input.length;
  const bitLen = origLen * 8;
  const paddedLen = (((origLen + 8) >>> 6) + 1) << 6;
  const msg = new Uint8Array(paddedLen);
  msg.set(input);
  msg[origLen] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const M = new Uint32Array(16);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let f = 0;
      let g = 0;
      if (i < 16) {
        f = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        f = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        f = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const sum = (A + f + K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + ((sum << s[i]) | (sum >>> (32 - s[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return Array.from(out, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function validateEspBinaryParts(parts: EspBinaryPart[]): EspBinaryPart[] {
  if (!parts.length) {
    throw new Error('No ESP32-S3 firmware binary parts supplied');
  }

  const sorted = [...parts].sort((a, b) => a.address - b.address);
  for (let i = 0; i < sorted.length; i++) {
    const part = sorted[i];
    if (!Number.isInteger(part.address) || part.address < 0) {
      throw new Error(`Invalid flash offset for ${part.name}: ${part.address}`);
    }
    if (!part.data || part.data.byteLength === 0) {
      throw new Error(`Firmware binary "${part.name}" is empty (0 bytes)`);
    }
    if (
      (part.name.endsWith('bootloader.bin') || part.name.endsWith('.ino.bin')) &&
      part.data[0] !== ESP_IMAGE_MAGIC
    ) {
      throw new Error(
        `Invalid ESP32-S3 image header in "${part.name}" (expected 0xE9 magic, got 0x${part.data[0].toString(16).padStart(2, '0')}). Rebuild firmware cleanly before flashing.`,
      );
    }
    if (i > 0) {
      const prev = sorted[i - 1];
      if (prev.address + prev.data.byteLength > part.address) {
        throw new Error(
          `Flash region overlap: "${prev.name}" (0x${prev.address.toString(16)}..0x${(prev.address + prev.data.byteLength).toString(16)}) overlaps "${part.name}" (0x${part.address.toString(16)})`,
        );
      }
    }
  }
  return sorted;
}

export async function flashXiaoEsp32S3(params: {
  port: SerialPortLike;
  parts: EspBinaryPart[];
  baudRate?: number;
  onLog: (msg: string) => void;
  onProgress: (percent: number, currentFile: string) => void;
}): Promise<void> {
  const { port, parts, baudRate = 921600, onLog, onProgress } = params;
  const validatedParts = validateEspBinaryParts(parts);

  if (port.readable || port.writable) {
    // Ensure port is not still open from an external monitor before esptool-js opens it
    await port.close().catch(() => {});
    await sleepMs(120);
  }

  let deviceLost = false;
  const handlePortDisconnect = () => {
    deviceLost = true;
    onLog('[esptool-js] USB serial device disconnected during operation.');
  };
  port.addEventListener?.('disconnect', handlePortDisconnect);

  const attemptFlashSession = async (sessionBaud: number, resetMode: 'default_reset' | 'no_reset') => {
    const transport = new Transport(
      port as unknown as ConstructorParameters<typeof Transport>[0],
      false,
    );
    transport.setDeviceLostCallback(() => {
      deviceLost = true;
    });

    const terminal = {
      clean: () => {},
      writeLine: (data: string) => {
        if (data.trim()) onLog(`[esptool-js] ${data.trim()}`);
      },
      write: (data: string) => {
        if (data.trim()) onLog(`[esptool-js] ${data.trim()}`);
      },
    };

    const loader = new ESPLoader({
      transport,
      baudrate: sessionBaud,
      romBaudrate: 115200,
      serialOptions: { bufferSize: 65536, flowControl: 'none' },
      terminal,
    });

    try {
      onLog(
        `[esptool-js] Syncing XIAO ESP32S3 bootloader (${resetMode}, ${sessionBaud} bps)${formatPortIds(port)}...`,
      );
      const chip = await loader.main(resetMode);
      onLog(`[esptool-js] Connected to target chip: ${chip}`);

      const fileArray = validatedParts.map((p) => ({
        address: p.address,
        data: p.data,
      }));

      await loader.writeFlash({
        fileArray,
        flashSize: 'keep',
        flashMode: 'keep',
        flashFreq: 'keep',
        eraseAll: false,
        compress: true,
        calculateMD5Hash: loader.IS_STUB ? md5Hex : undefined,
        reportProgress: (fileIndex, written, total) => {
          const pct = total > 0 ? Math.round((written / total) * 100) : 0;
          const name = validatedParts[fileIndex]?.name || `part_${fileIndex}`;
          onProgress(pct, name);
        },
      });

      onLog('[esptool-js] Flash & MD5 verification complete — hard-resetting XIAO ESP32S3...');
      try {
        await loader.after('hard_reset');
      } catch (resetErr) {
        // Native USB-Serial/JTAG or USB-OTG drops the USB CDC link immediately on hardware reset.
        if (isPortLostError(resetErr)) {
          onLog('[esptool-js] XIAO ESP32S3 restarted and re-enumerating USB port (flash verified OK).');
        } else {
          throw resetErr;
        }
      }
      onLog('[esptool-js] Flash completed successfully!');
    } finally {
      await transport.disconnect().catch(() => {});
    }
  };

  try {
    try {
      await attemptFlashSession(baudRate, 'default_reset');
    } catch (firstErr) {
      if (deviceLost || isPortLostError(firstErr)) {
        throw new Error(
          `XIAO ESP32S3 USB connection dropped during flash (${(firstErr as Error).message}). Check USB-C data cable and reconnect.`,
        );
      }
      const errMsg = (firstErr as Error).message || String(firstErr);
      const isSyncOrBaudIssue =
        errMsg.includes('Failed to connect') ||
        errMsg.includes('Serial data stream stopped') ||
        errMsg.includes('Wrong boot mode') ||
        errMsg.includes('Invalid head of packet') ||
        errMsg.includes('baud');

      if (!isSyncOrBaudIssue) {
        throw firstErr;
      }

      onLog(
        `[esptool-js] Primary sync failed (${errMsg}). Retrying at 115200 bps (no_reset / manual BOOT+RST fallback)...`,
      );
      await sleepMs(250);
      if (deviceLost) {
        throw new Error('XIAO ESP32S3 USB device was unplugged before fallback retry.');
      }

      try {
        await attemptFlashSession(115200, 'no_reset');
      } catch (secondErr) {
        throw new Error(
          `Unable to sync with XIAO ESP32S3 (${(secondErr as Error).message}). If board is stuck in a tight sketch loop, hold BOOT (B), tap RST (R), release BOOT, then click Deploy & Flash again.`,
        );
      }
    }
  } finally {
    port.removeEventListener?.('disconnect', handlePortDisconnect);
  }
}
