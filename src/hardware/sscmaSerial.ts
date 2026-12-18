import type { LineEnding, SscmaInferencePayload } from '../types/studio';

export interface SerialOpenOptionsLike {
  baudRate: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: 'none' | 'even' | 'odd';
  bufferSize?: number;
  flowControl?: 'none' | 'hardware';
}

export interface SerialPortLike {
  open(options: SerialOpenOptionsLike): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  connected?: boolean;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
  setSignals?: (signals: {
    dataTerminalReady?: boolean;
    requestToSend?: boolean;
    break?: boolean;
  }) => Promise<void>;
  addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
}

export interface NavigatorWithSerial extends Navigator {
  serial?: {
    requestPort(options?: {
      filters?: Array<{ usbVendorId?: number; usbProductId?: number }>;
    }): Promise<SerialPortLike>;
    getPorts?: () => Promise<SerialPortLike[]>;
    addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
    removeEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
  };
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export function formatPortIds(port: SerialPortLike): string {
  const info = port.getInfo?.();
  if (!info || (info.usbVendorId === undefined && info.usbProductId === undefined)) {
    return '';
  }
  const vid = info.usbVendorId !== undefined ? `0x${info.usbVendorId.toString(16).padStart(4, '0')}` : '----';
  const pid = info.usbProductId !== undefined ? `0x${info.usbProductId.toString(16).padStart(4, '0')}` : '----';
  return ` (USB ${vid}:${pid})`;
}

export function isPortLostError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: unknown }).name) : '';
  const message = 'message' in err ? String((err as { message?: unknown }).message) : '';
  const lower = message.toLowerCase();
  return (
    name === 'NetworkError' ||
    lower.includes('device has been lost') ||
    lower.includes('port has been closed') ||
    lower.includes('serial port is closed') ||
    lower.includes('disconnected')
  );
}

export function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function openSerialPortWithBuffer(
  port: SerialPortLike,
  options: SerialOpenOptionsLike,
): Promise<void> {
  try {
    await port.open({
      baudRate: options.baudRate,
      dataBits: options.dataBits ?? 8,
      stopBits: options.stopBits ?? 1,
      parity: options.parity ?? 'none',
      bufferSize: options.bufferSize ?? 65536,
      flowControl: options.flowControl ?? 'none',
    });
  } catch (err) {
    const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    // Only retry without optional bufferSize/flowControl if options were rejected (TypeError) or if port had an unclosed handle race;
    // do not mask genuine InvalidStateError ("already open") or NotFoundError.
    if (name === 'TypeError' || msg.includes('buffersize') || msg.includes('flowcontrol')) {
      await port.open({
        baudRate: options.baudRate,
        dataBits: options.dataBits ?? 8,
        stopBits: options.stopBits ?? 1,
        parity: options.parity ?? 'none',
      });
      return;
    }
    throw err;
  }
}

function attachUsbDisconnectListener(
  port: SerialPortLike,
  onLost: () => void,
): () => void {
  const nav = (typeof navigator !== 'undefined' ? navigator : undefined) as
    | NavigatorWithSerial
    | undefined;

  const handleNavDisconnect: EventListener = (evt) => {
    const customDetail = (evt as CustomEvent<unknown>).detail;
    if (evt.target === (port as unknown) || customDetail === port) {
      onLost();
    }
  };
  const handlePortDisconnect: EventListener = () => {
    onLost();
  };

  nav?.serial?.addEventListener?.('disconnect', handleNavDisconnect);
  port.addEventListener?.('disconnect', handlePortDisconnect);

  return () => {
    nav?.serial?.removeEventListener?.('disconnect', handleNavDisconnect);
    port.removeEventListener?.('disconnect', handlePortDisconnect);
  };
}

const MAX_SSCMA_LINE_BUFFER_CHARS = 256 * 1024;
const MAX_ESP_LINE_BUFFER_CHARS = 64 * 1024;

export class SscmaSerialClient {
  private port: SerialPortLike | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private readLoopPromise: Promise<void> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();
  private reading = false;
  private pausedForFlash = false;
  private disconnectNotified = false;
  private cleanupDisconnectListener: (() => void) | null = null;
  private textDecoder = new TextDecoder();
  private textEncoder = new TextEncoder();
  private lineBuffer = '';
  private onLog: (msg: string, level?: 'info' | 'rx' | 'tx' | 'error' | 'success' | 'warn') => void;
  private onInference: (payload: SscmaInferencePayload) => void;
  private onDisconnect: () => void;

  constructor(callbacks: {
    onLog: (msg: string, level?: 'info' | 'rx' | 'tx' | 'error' | 'success' | 'warn') => void;
    onInference: (payload: SscmaInferencePayload) => void;
    onDisconnect: () => void;
  }) {
    this.onLog = callbacks.onLog;
    this.onInference = callbacks.onInference;
    this.onDisconnect = callbacks.onDisconnect;
  }

  public isConnected(): boolean {
    return this.port !== null && (this.reading || this.pausedForFlash);
  }

  public isStreamAlive(): boolean {
    return (
      this.port !== null &&
      this.port.readable !== null &&
      this.port.writable !== null &&
      this.port.connected !== false
    );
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

    if (this.port) {
      await this.disconnect();
    }

    await openSerialPortWithBuffer(port, {
      baudRate,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      bufferSize: 65536,
      flowControl: 'none',
    });

    this.port = port;
    this.reading = true;
    this.pausedForFlash = false;
    this.disconnectNotified = false;
    this.lineBuffer = '';
    this.textDecoder = new TextDecoder();
    this.writeQueue = Promise.resolve();

    this.cleanupDisconnectListener = attachUsbDisconnectListener(port, () => {
      void this.handleUnexpectedDisconnect('USB cable unplugged from Grove Vision AI V2.');
    });

    this.onLog(
      `Connected to Grove Vision AI Module V2 via WebSerial @ ${baudRate} bps${formatPortIds(port)}`,
      'success',
    );
    this.readLoopPromise = this.readLoop();
  }

  private async handleUnexpectedDisconnect(reason?: string): Promise<void> {
    if (!this.port || this.disconnectNotified) return;
    this.disconnectNotified = true;
    this.reading = false;
    this.pausedForFlash = false;
    if (reason) {
      this.onLog(reason, 'warn');
    }
    this.cleanupDisconnectListener?.();
    this.cleanupDisconnectListener = null;

    const activeReader = this.reader;
    this.reader = null;
    if (activeReader) {
      await activeReader.cancel().catch(() => {});
      try {
        activeReader.releaseLock();
      } catch {
        // ignore
      }
    }
    const oldPort = this.port;
    this.port = null;
    await oldPort.close().catch(() => {});
    this.onDisconnect();
  }

  public async disconnect(): Promise<void> {
    this.reading = false;
    this.pausedForFlash = false;
    const shouldNotify = this.port !== null && !this.disconnectNotified;
    this.disconnectNotified = true;

    this.cleanupDisconnectListener?.();
    this.cleanupDisconnectListener = null;

    try {
      await this.writeQueue.catch(() => {});
      if (this.reader) {
        await this.reader.cancel().catch(() => {});
        try {
          this.reader.releaseLock();
        } catch {
          // ignore
        }
        this.reader = null;
      }
      if (this.readLoopPromise) {
        await Promise.race([this.readLoopPromise.catch(() => {}), sleepMs(300)]);
        this.readLoopPromise = null;
      }
      if (this.port) {
        const portToClose = this.port;
        this.port = null;
        await portToClose.close().catch(() => {});
      }
    } finally {
      this.port = null;
      this.lineBuffer = '';
    }

    if (shouldNotify) {
      this.onDisconnect();
    }
  }

  /** Pause readLoop and drain queued AT writes so XMODEM flasher can safely own the stream */
  public async pauseReaderForFlash(): Promise<SerialPortLike> {
    if (!this.port || !this.isStreamAlive()) {
      throw new Error('Grove Vision V2 serial port is not connected');
    }

    this.pausedForFlash = true;
    this.reading = false;

    await this.writeQueue.catch(() => {});

    if (this.reader) {
      await this.reader.cancel().catch(() => {});
      try {
        this.reader.releaseLock();
      } catch {
        // ignore
      }
      this.reader = null;
    }

    if (this.readLoopPromise) {
      await Promise.race([this.readLoopPromise.catch(() => {}), sleepMs(400)]);
      this.readLoopPromise = null;
    }

    // Give browser stream a short moment to unlock before XMODEM acquires reader/writer
    const unlockDeadline = Date.now() + 500;
    while (
      (this.port.readable?.locked || this.port.writable?.locked) &&
      Date.now() < unlockDeadline
    ) {
      await sleepMs(20);
    }

    if (this.port.readable?.locked || this.port.writable?.locked) {
      this.pausedForFlash = false;
      throw new Error('Serial stream stayed locked; disconnect and reconnect Grove Vision V2 before flashing.');
    }

    this.lineBuffer = '';
    this.textDecoder = new TextDecoder();
    return this.port;
  }

  public resumeReaderAfterFlash(): void {
    if (!this.port || this.disconnectNotified || !this.isStreamAlive()) {
      this.pausedForFlash = false;
      return;
    }
    this.pausedForFlash = false;
    this.lineBuffer = '';
    this.textDecoder = new TextDecoder();
    this.reading = true;
    this.readLoopPromise = this.readLoop();
  }

  public sendCommand(command: string, ending: LineEnding = 'nlcr'): Promise<void> {
    const op = this.writeQueue.then(async () => {
      if (this.pausedForFlash) {
        throw new Error('Cannot send AT command while XMODEM flashing is in progress');
      }
      if (!this.port || !this.port.writable || this.disconnectNotified) {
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

      const payload = this.textEncoder.encode(`${command}${suffix}`);
      const writer = this.port.writable.getWriter();
      try {
        await writer.write(payload);
        this.onLog(`>> ${command}`, 'tx');
      } catch (err) {
        if (isPortLostError(err)) {
          void this.handleUnexpectedDisconnect('Grove Vision V2 disconnected during command write.');
        }
        throw err;
      } finally {
        try {
          writer.releaseLock();
        } catch {
          // ignore
        }
      }
    });

    // Keep queue alive even if a single command rejects
    this.writeQueue = op.catch(() => {});
    return op;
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
    while (this.reading && this.port?.readable && !this.disconnectNotified) {
      let reader: ReadableStreamDefaultReader<Uint8Array>;
      try {
        reader = this.port.readable.getReader();
      } catch (err) {
        if (this.reading && !this.pausedForFlash) {
          this.onLog(`Unable to acquire Grove serial reader: ${(err as Error).message}`, 'error');
        }
        break;
      }
      this.reader = reader;

      try {
        while (this.reading) {
          const { value, done } = await reader.read();
          if (done) {
            this.reading = false;
            break;
          }
          if (!value || value.length === 0) continue;

          this.lineBuffer += this.textDecoder.decode(value, { stream: true });
          if (this.lineBuffer.length > MAX_SSCMA_LINE_BUFFER_CHARS) {
            // Protect UI from corrupted binary / baud-rate mismatch streams without a newline
            this.lineBuffer = this.lineBuffer.slice(-8192);
            this.onLog(
              'Serial RX line buffer exceeded 256 KB without newline — check baud rate (expected 921600 bps).',
              'warn',
            );
          }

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
        const errName = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
        if (!this.reading || this.pausedForFlash) {
          // Expected when disconnecting or pausing for XMODEM flash
          break;
        }
        if (errName === 'BufferOverrunError' || errName === 'FramingError' || errName === 'BreakError') {
          this.onLog(`Transient Grove UART ${errName}; recovering stream...`, 'warn');
          try {
            reader.releaseLock();
          } catch {
            // ignore
          }
          if (this.reader === reader) this.reader = null;
          await sleepMs(20);
          continue;
        }
        this.onLog(`Serial read error: ${(err as Error).message}`, 'error');
        break;
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
        if (this.reader === reader) {
          this.reader = null;
        }
      }
    }

    if (this.reading && !this.pausedForFlash && !this.disconnectNotified) {
      await this.handleUnexpectedDisconnect();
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
  private readLoopPromise: Promise<void> | null = null;
  private reading = false;
  private disconnectNotified = false;
  private cleanupDisconnectListener: (() => void) | null = null;
  private decoder = new TextDecoder();
  private buf = '';
  private onLog: (msg: string, level?: 'info' | 'rx' | 'tx' | 'error' | 'success' | 'warn') => void;
  private onDisconnect: () => void;

  constructor(callbacks: {
    onLog: (msg: string, level?: 'info' | 'rx' | 'tx' | 'error' | 'success' | 'warn') => void;
    onDisconnect: () => void;
  }) {
    this.onLog = callbacks.onLog;
    this.onDisconnect = callbacks.onDisconnect;
  }

  public getPort(): SerialPortLike | null {
    return this.port;
  }

  public isConnected(): boolean {
    return this.port !== null && !this.disconnectNotified;
  }

  public async selectAndConnect(baudRate = 115200): Promise<SerialPortLike> {
    const nav = navigator as NavigatorWithSerial;
    if (!nav.serial) {
      throw new Error('WebSerial API is unavailable. Use Chrome/Edge over HTTPS.');
    }

    const port = await nav.serial.requestPort();

    if (this.port) {
      await this.disconnect();
    }

    await openSerialPortWithBuffer(port, {
      baudRate,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      bufferSize: 32768,
      flowControl: 'none',
    });

    this.port = port;
    this.reading = true;
    this.disconnectNotified = false;
    this.buf = '';
    this.decoder = new TextDecoder();

    this.cleanupDisconnectListener = attachUsbDisconnectListener(port, () => {
      void this.handleUnexpectedDisconnect('[XIAO] USB cable disconnected.');
    });

    this.onLog(
      `Connected to XIAO ESP32S3 via WebSerial @ ${baudRate} bps${formatPortIds(port)}`,
      'success',
    );
    this.readLoopPromise = this.readLoop();
    return port;
  }

  private async handleUnexpectedDisconnect(reason?: string): Promise<void> {
    if (!this.port || this.disconnectNotified) return;
    this.disconnectNotified = true;
    this.reading = false;
    if (reason) {
      this.onLog(reason, 'warn');
    }
    this.cleanupDisconnectListener?.();
    this.cleanupDisconnectListener = null;

    const activeReader = this.reader;
    this.reader = null;
    if (activeReader) {
      await activeReader.cancel().catch(() => {});
      try {
        activeReader.releaseLock();
      } catch {
        // ignore
      }
    }
    const oldPort = this.port;
    this.port = null;
    await oldPort.close().catch(() => {});
    this.onDisconnect();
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
    this.disconnectNotified = true;
    this.cleanupDisconnectListener?.();
    this.cleanupDisconnectListener = null;

    if (this.reader) {
      await this.reader.cancel().catch(() => {});
      try {
        this.reader.releaseLock();
      } catch {
        // ignore
      }
      this.reader = null;
    }

    if (this.readLoopPromise) {
      await Promise.race([this.readLoopPromise.catch(() => {}), sleepMs(400)]);
      this.readLoopPromise = null;
    }

    await portToFlash.close().catch(() => {});
    this.port = null;
    this.buf = '';
    this.onDisconnect();

    // Give host OS USB-CDC / USB-JTAG driver time to release port handle before esptool-js opens it
    await sleepMs(160);
    return portToFlash;
  }

  public async disconnect(): Promise<void> {
    this.reading = false;
    const shouldNotify = this.port !== null && !this.disconnectNotified;
    this.disconnectNotified = true;

    this.cleanupDisconnectListener?.();
    this.cleanupDisconnectListener = null;

    try {
      if (this.reader) {
        await this.reader.cancel().catch(() => {});
        try {
          this.reader.releaseLock();
        } catch {
          // ignore
        }
        this.reader = null;
      }
      if (this.readLoopPromise) {
        await Promise.race([this.readLoopPromise.catch(() => {}), sleepMs(300)]);
        this.readLoopPromise = null;
      }
      if (this.port) {
        const portToClose = this.port;
        this.port = null;
        await portToClose.close().catch(() => {});
      }
    } finally {
      this.port = null;
      this.buf = '';
    }

    if (shouldNotify) {
      this.onDisconnect();
    }
  }

  private async readLoop(): Promise<void> {
    while (this.reading && this.port?.readable && !this.disconnectNotified) {
      let reader: ReadableStreamDefaultReader<Uint8Array>;
      try {
        reader = this.port.readable.getReader();
      } catch (err) {
        if (this.reading) {
          this.onLog(`[XIAO] Unable to acquire serial reader: ${(err as Error).message}`, 'error');
        }
        break;
      }
      this.reader = reader;

      try {
        while (this.reading) {
          const { value, done } = await reader.read();
          if (done) {
            this.reading = false;
            break;
          }
          if (!value || value.length === 0) continue;

          this.buf += this.decoder.decode(value, { stream: true });
          if (this.buf.length > MAX_ESP_LINE_BUFFER_CHARS) {
            this.buf = this.buf.slice(-4096);
          }

          let idx = this.buf.indexOf('\n');
          while (idx !== -1) {
            const line = this.buf.slice(0, idx).trim();
            this.buf = this.buf.slice(idx + 1);
            if (line) this.onLog(`[XIAO] ${line}`, 'rx');
            idx = this.buf.indexOf('\n');
          }
        }
      } catch (err) {
        const errName = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
        if (!this.reading) break;
        if (errName === 'BufferOverrunError' || errName === 'FramingError' || errName === 'BreakError') {
          try {
            reader.releaseLock();
          } catch {
            // ignore
          }
          if (this.reader === reader) this.reader = null;
          await sleepMs(20);
          continue;
        }
        this.onLog(`[XIAO] Serial error: ${(err as Error).message}`, 'error');
        break;
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
        if (this.reader === reader) this.reader = null;
      }
    }

    if (this.reading && !this.disconnectNotified) {
      await this.handleUnexpectedDisconnect();
    }
  }
}
