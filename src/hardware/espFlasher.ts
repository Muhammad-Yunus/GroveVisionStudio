import { ESPLoader, Transport } from 'esptool-js';
import type { SerialPortLike } from './sscmaSerial';

export interface EspBinaryPart {
  address: number;
  data: Uint8Array;
  name: string;
}

export async function flashXiaoEsp32S3(params: {
  port: SerialPortLike;
  parts: EspBinaryPart[];
  baudRate?: number;
  onLog: (msg: string) => void;
  onProgress: (percent: number, currentFile: string) => void;
}): Promise<void> {
  const { port, parts, baudRate = 921600, onLog, onProgress } = params;
  const transport = new Transport(
    port as unknown as ConstructorParameters<typeof Transport>[0],
    false,
  );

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
    baudrate: baudRate,
    romBaudrate: 115200,
    terminal,
  });

  try {
    onLog('[esptool-js] Entering XIAO ESP32S3 bootloader via DTR/RTS...');
    const chip = await loader.main();
    onLog(`[esptool-js] Connected to target chip: ${chip}`);

    const fileArray = parts.map((p) => ({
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
      reportProgress: (fileIndex, written, total) => {
        const pct = total > 0 ? Math.round((written / total) * 100) : 0;
        const name = parts[fileIndex]?.name || `part_${fileIndex}`;
        onProgress(pct, name);
      },
    });

    onLog('[esptool-js] Hard-resetting XIAO ESP32S3...');
    await loader.after('hard_reset');
    onLog('[esptool-js] Flash completed successfully!');
  } finally {
    await transport.disconnect().catch(() => {});
  }
}
