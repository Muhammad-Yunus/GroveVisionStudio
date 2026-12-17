import type { LineEnding, SscmaInferencePayload } from '../types/studio';

export interface SerialPortLike {
  open(options: { baudRate: number; dataBits?: number; stopBits?: number; parity?: string }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
}

export interface NavigatorWithSerial extends Navigator {
  serial?: {
    requestPort(options?: { filters?: Array<{ usbVendorId?: number; usbProductId?: number }> }): Promise<SerialPortLike>;
  };
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export class SscmaSerialClient {
  private port: SerialPortLike | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private reading = false;
  private textDecoder = new TextDecoder();
  private lineBuffer = '';
  private onLog: (msg: string, level?: 'info' | 'rx' | 'tx' | 'error' | 'success') => void;
  private onInference: (payload: SscmaInferencePayload) => void;
  private onDisconnect: () => void;

  constructor(callbacks: {
    onLog: (msg: string, level?: 'info' | 'rx' | 'tx' | 'error' | 'success') => void;
    onInference: (payload: SscmaInferencePayload) => void;
    onDisconnect: () => void;
  }) {
    this.onLog = callbacks.onLog;
    this.onInference = callbacks.onInference;
    this.onDisconnect = callbacks.onDisconnect;
  }

  public isConnected(): boolean {
    return this.port !== null && this.reading;
  }

  public getPort(): SerialPortLike | null {
    return this.port;
  }

  public async connect(baudRate = 921600): Promise<void> {
    const nav = navigator as NavigatorWithSerial;
    if (!nav.serial) {
      throw new Error('WebSerial API is unavailable. Use Chrome/Edge over HTTPS (or localhost).');
    }

    const port = await nav.serial.requestPort();
    await port.open({ baudRate, dataBits: 8, stopBits: 1, parity: 'none' });
    this.port = port;
    this.reading = true;
    this.lineBuffer = '';
    this.onLog(`Connected to Grove Vision AI Module V2 via WebSerial @ ${baudRate} bps`, 'success');
    void this.readLoop();
  }

  public async disconnect(): Promise<void> {
    this.reading = false;
    try {
      if (this.reader) {
        await this.reader.cancel();
        this.reader.releaseLock();
        this.reader = null;
      }
      if (this.port) {
        await this.port.close();
        this.port = null;
      }
    } catch {
      // ignore close errors
    }
    this.onDisconnect();
  }

  /** Pause readLoop temporarily so XMODEM flasher can own the stream */
  public async pauseReaderForFlash(): Promise<SerialPortLike> {
    if (!this.port) {
      throw new Error('Grove Vision V2 serial port is not connected');
    }
    this.reading = false;
    if (this.reader) {
      await this.reader.cancel().catch(() => {});
      this.reader.releaseLock();
      this.reader = null;
    }
    return this.port;
  }

  public resumeReaderAfterFlash(): void {
    if (!this.port) return;
    this.reading = true;
    void this.readLoop();
  }

  public async sendCommand(command: string, ending: LineEnding = 'nlcr'): Promise<void> {
    if (!this.port || !this.port.writable) {
      throw new Error('Grove Vision V2 is not connected');
    }
    const suffix =
      ending === 'nlcr'
        ? '\r\n'
        : ending === 'nl'
          ? '\n'
          : ending === 'cr'
            ? '\r'
            : '';
    const encoder = new TextEncoder();
    const writer = this.port.writable.getWriter();
    try {
      await writer.write(encoder.encode(`${command}${suffix}`));
      this.onLog(`>> ${command}`, 'tx');
    } finally {
      writer.releaseLock();
    }
  }

  public async startContinuousInvoke(resultOnly = false): Promise<void> {
    // SSCMA AT+INVOKE=<N_TIMES>,<DIFFERED>,<RESULT_ONLY>:
    // RESULT_ONLY=0 includes Base64 JPEG frame + inference detections; RESULT_ONLY=1 omits image.
    await this.sendCommand(`AT+INVOKE=-1,0,${resultOnly ? 1 : 0}`, 'cr');
  }

  public async grabSingleFrame(): Promise<void> {
    await this.sendCommand('AT+INVOKE=1,0,0', 'cr');
  }

  public async stopInvoke(): Promise<void> {
    await this.sendCommand('AT+BREAK', 'cr');
  }

  public async setScoreThreshold(score: number): Promise<void> {
    const clamped = Math.max(0, Math.min(100, Math.round(score)));
    await this.sendCommand(`AT+TSCORE=${clamped}`, 'cr');
  }

  public async setIouThreshold(iou: number): Promise<void> {
    const clamped = Math.max(0, Math.min(100, Math.round(iou)));
    await this.sendCommand(`AT+TIOU=${clamped}`, 'cr');
  }

  public async queryDeviceInfo(): Promise<void> {
    await this.sendCommand('AT+ID?', 'cr');
    await this.sendCommand('AT+MODEL?', 'cr');
    await this.sendCommand('AT+INFO?', 'cr');
  }

  private async readLoop(): Promise<void> {
    if (!this.port?.readable) return;
    const reader = this.port.readable.getReader();
    this.reader = reader;

    try {
      while (this.reading) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;

        this.lineBuffer += this.textDecoder.decode(value, { stream: true });
        let nlIdx = this.lineBuffer.indexOf('\n');
        while (nlIdx !== -1) {
          const line = this.lineBuffer.slice(0, nlIdx).trim();
          this.lineBuffer = this.lineBuffer.slice(nlIdx + 1);
          if (line.length > 0) {
            this.handleLine(line);
          }
          nlIdx = this.lineBuffer.indexOf('\n');
        }
      }
    } catch (err) {
      if (this.reading) {
        this.onLog(`Serial read error: ${(err as Error).message}`, 'error');
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
      if (this.reader === reader) {
        this.reader = null;
      }
      if (this.reading) {
        this.reading = false;
        this.onDisconnect();
      }
    }
  }

  private handleLine(line: string): void {
    if (line.startsWith('{') && line.endsWith('}')) {
      try {
        const parsed = JSON.parse(line) as SscmaInferencePayload;
        if (parsed && typeof parsed === 'object') {
          if (
            parsed.data?.boxes ||
            parsed.data?.image ||
            parsed.data?.classes ||
            parsed.data?.points ||
            parsed.data?.keypoints
          ) {
            this.onInference(parsed);
            return;
          }
          this.onLog(`<< ${line.slice(0, 260)}`, 'rx');
          return;
        }
      } catch {
        // fall through to raw log
      }
    }
    this.onLog(`<< ${line}`, 'rx');
  }
}

export class EspSerialMonitor {
  private port: SerialPortLike | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private reading = false;
  private decoder = new TextDecoder();
  private buf = '';
  private onLog: (msg: string, level?: 'info' | 'rx' | 'tx' | 'error' | 'success') => void;
  private onDisconnect: () => void;

  constructor(callbacks: {
    onLog: (msg: string, level?: 'info' | 'rx' | 'tx' | 'error' | 'success') => void;
    onDisconnect: () => void;
  }) {
    this.onLog = callbacks.onLog;
    this.onDisconnect = callbacks.onDisconnect;
  }

  public getPort(): SerialPortLike | null {
    return this.port;
  }

  public isConnected(): boolean {
    return this.port !== null;
  }

  public async selectAndConnect(baudRate = 115200): Promise<SerialPortLike> {
    const nav = navigator as NavigatorWithSerial;
    if (!nav.serial) {
      throw new Error('WebSerial API is unavailable. Use Chrome/Edge over HTTPS.');
    }
    const port = await nav.serial.requestPort();
    await port.open({ baudRate });
    this.port = port;
    this.reading = true;
    this.onLog(`Connected to XIAO ESP32S3 via WebSerial @ ${baudRate} bps`, 'success');
    void this.readLoop();
    return port;
  }

  public async releaseForEsptool(): Promise<SerialPortLike> {
    const nav = navigator as NavigatorWithSerial;
    if (!nav.serial) {
      throw new Error('WebSerial API is unavailable. Use Chrome/Edge over HTTPS.');
    }
    if (!this.port) {
      return await nav.serial.requestPort();
    }
    const portToFlash = this.port;
    this.reading = false;
    if (this.reader) {
      await this.reader.cancel().catch(() => {});
      this.reader.releaseLock();
      this.reader = null;
    }
    await portToFlash.close().catch(() => {});
    this.port = null;
    this.onDisconnect();
    return portToFlash;
  }

  public async disconnect(): Promise<void> {
    this.reading = false;
    if (this.reader) {
      await this.reader.cancel().catch(() => {});
      this.reader.releaseLock();
      this.reader = null;
    }
    if (this.port) {
      await this.port.close().catch(() => {});
      this.port = null;
    }
    this.onDisconnect();
  }

  private async readLoop(): Promise<void> {
    if (!this.port?.readable) return;
    const reader = this.port.readable.getReader();
    this.reader = reader;
    try {
      while (this.reading) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        this.buf += this.decoder.decode(value, { stream: true });
        let idx = this.buf.indexOf('\n');
        while (idx !== -1) {
          const line = this.buf.slice(0, idx).trim();
          this.buf = this.buf.slice(idx + 1);
          if (line) this.onLog(`[XIAO] ${line}`, 'rx');
          idx = this.buf.indexOf('\n');
        }
      }
    } catch (err) {
      if (this.reading) {
        this.onLog(`[XIAO] Serial error: ${(err as Error).message}`, 'error');
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
      if (this.reader === reader) this.reader = null;
      if (this.reading) {
        this.reading = false;
        this.onDisconnect();
      }
    }
  }
}
