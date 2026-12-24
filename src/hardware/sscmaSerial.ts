import type { DeviceModelInfo, LineEnding, SscmaInferencePayload } from '../types/studio';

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

export interface SerialApiLike {
  requestPort(options?: {
    filters?: Array<{ usbVendorId?: number; usbProductId?: number }>;
  }): Promise<SerialPortLike>;
  getPorts?: () => Promise<SerialPortLike[]>;
  addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
}

export type NavigatorWithSerial = Omit<Navigator, 'serial'> & {
  serial?: SerialApiLike;
};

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

export function formatSerialOpenError(
  err: unknown,
  port: SerialPortLike,
  baudRate: number,
  conflictHint?: string | null,
): string {
  const baseMsg = err instanceof Error ? err.message : String(err);
  const portId = formatPortIds(port);
  const lower = baseMsg.toLowerCase();

  if (conflictHint) {
    return `${conflictHint}${portId}`;
  }

  if (lower.includes('already open') || (port.readable !== null || port.writable !== null)) {
    return (
      `${baseMsg}${portId} — Port masih terbuka di tab atau sesi lain. ` +
      'Tutup tab browser lain yang mengakses serial (mis. SenseCraft AI), cabut lalu pasang ulang USB, atau refresh halaman.'
    );
  }

  if (lower.includes('failed to open serial port')) {
    const hints = [
      'Pastikan tidak ada aplikasi lain yang memakai port COM ini (Arduino IDE Serial Monitor, VS Code/PlatformIO, PuTTY, atau tab browser lain).',
      `Periksa apakah Anda memilih port Grove Vision V2 (CH343/CH340, bukan port lain) @ ${baudRate} bps.`,
      'Pada Windows, pastikan driver WCH CH343/CH340 terinstal di Device Manager (tanpa tanda seru kuning) dan gunakan kabel USB data (bukan charge-only).',
      'Coba cabut dan pasang ulang kabel USB, lalu klik Connect lagi.',
    ];
    return `${baseMsg}${portId} @ ${baudRate} bps\n  Tips: ${hints.join(' | ')}`;
  }

  return `${baseMsg}${portId}`;
}

export async function openSerialPortWithBuffer(
  port: SerialPortLike,
  options: SerialOpenOptionsLike,
  onInfo?: (msg: string) => void,
): Promise<void> {
  const baseOptions: SerialOpenOptionsLike = {
    baudRate: options.baudRate,
    dataBits: options.dataBits ?? 8,
    stopBits: options.stopBits ?? 1,
    parity: options.parity ?? 'none',
  };

  try {
    await port.open({
      ...baseOptions,
      bufferSize: options.bufferSize ?? 65536,
      flowControl: options.flowControl ?? 'none',
    });
    return;
  } catch (err) {
    const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
    const msg = err instanceof Error ? err.message.toLowerCase() : '';

    // Retry without optional bufferSize/flowControl if rejected by browser/driver
    if (name === 'TypeError' || msg.includes('buffersize') || msg.includes('flowcontrol')) {
      onInfo?.(`Retrying serial open without bufferSize/flowControl options @ ${options.baudRate} bps...`);
      await port.open(baseOptions);
      return;
    }

    // Some Windows USB-UART drivers (CH343/CH340) reject large bufferSize or hit a transient handle race with NetworkError
    if (name === 'NetworkError' || msg.includes('failed to open serial port')) {
      const retrySteps: Array<{ label: string; opts: SerialOpenOptionsLike }> = [
        { label: 'default buffer/flowControl', opts: baseOptions },
        { label: 'minimal baudRate-only options', opts: { baudRate: options.baudRate } },
      ];
      for (const step of retrySteps) {
        await sleepMs(120);
        try {
          await port.open(step.opts);
          onInfo?.(
            `Opened serial port using compatibility fallback (${step.label}) @ ${options.baudRate} bps${formatPortIds(port)}.`,
          );
          return;
        } catch {
          // continue to next fallback, then rethrow original error enriched
        }
      }
    }

    throw err;
  }
}

function attachUsbDisconnectListener(
  port: SerialPortLike,
  onLost: () => void,
): () => void {
  const nav = (typeof navigator !== 'undefined' ? navigator : undefined) as unknown as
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
  private inXmodemMenu = false;
  private bootCooldownUntil = 0;
  private bootAutoRebootSent = false;
  private bootBannerLogAt = 0;
  private xmodemMenuLogAt = 0;
  private cleanupDisconnectListener: (() => void) | null = null;
  private textDecoder = new TextDecoder();
  private textEncoder = new TextEncoder();
  private lineBuffer = '';
  private onLog: (msg: string, level?: 'info' | 'rx' | 'tx' | 'error' | 'success' | 'warn') => void;
  private onInference: (payload: SscmaInferencePayload) => void;
  private onDeviceModelInfo?: (info: Partial<DeviceModelInfo>) => void;
  private onDisconnect: () => void;

  constructor(callbacks: {
    onLog: (msg: string, level?: 'info' | 'rx' | 'tx' | 'error' | 'success' | 'warn') => void;
    onInference: (payload: SscmaInferencePayload) => void;
    onDeviceModelInfo?: (info: Partial<DeviceModelInfo>) => void;
    onDisconnect: () => void;
  }) {
    this.onLog = callbacks.onLog;
    this.onInference = callbacks.onInference;
    this.onDeviceModelInfo = callbacks.onDeviceModelInfo;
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

  public isInBootloaderMenu(): boolean {
    return this.inXmodemMenu;
  }

  public async connect(
    baudRate = 921600,
    options?: { getConflictReason?: (port: SerialPortLike) => string | null },
  ): Promise<void> {
    const nav = navigator as unknown as NavigatorWithSerial;
    if (!nav.serial) {
      throw new Error('WebSerial API is unavailable. Use Chrome/Edge over HTTPS (or localhost).');
    }

    const port = await nav.serial.requestPort();

    const conflictHint = options?.getConflictReason?.(port) ?? null;
    if (conflictHint) {
      throw new Error(formatSerialOpenError(new Error(conflictHint), port, baudRate, conflictHint));
    }

    if (this.port) {
      await this.disconnect();
    }

    try {
      await openSerialPortWithBuffer(
        port,
        {
          baudRate,
          dataBits: 8,
          stopBits: 1,
          parity: 'none',
          bufferSize: 65536,
          flowControl: 'none',
        },
        (msg) => this.onLog(msg, 'info'),
      );
    } catch (err) {
      throw new Error(formatSerialOpenError(err, port, baudRate));
    }

    // De-assert DTR/RTS to idle state so CH343 does not hold Himax WE2 in reset.
    if (port.setSignals) {
      await port.setSignals({ dataTerminalReady: false, requestToSend: false }).catch(() => {});
    }

    this.port = port;
    this.reading = true;
    this.pausedForFlash = false;
    this.disconnectNotified = false;
    this.inXmodemMenu = false;
    this.bootAutoRebootSent = false;
    this.bootBannerLogAt = 0;
    this.xmodemMenuLogAt = 0;
    // Wait silently past the WE2 100 ms bootloader window in case CH343 open pulsed reset.
    this.bootCooldownUntil = Date.now() + 1200;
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
    this.inXmodemMenu = false;
    this.bootCooldownUntil = 0;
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
    this.inXmodemMenu = false;
    this.bootCooldownUntil = 0;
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

    this.inXmodemMenu = false;
    this.bootCooldownUntil = 0;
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
    this.inXmodemMenu = false;
    this.bootAutoRebootSent = false;
    this.bootCooldownUntil = Date.now() + 800;
    this.lineBuffer = '';
    this.textDecoder = new TextDecoder();
    this.reading = true;
    this.readLoopPromise = this.readLoop();
  }

  private async waitForBootCooldown(maxWaitMs = 2500): Promise<void> {
    const deadline = Date.now() + maxWaitMs;
    while (
      Date.now() < this.bootCooldownUntil &&
      Date.now() < deadline &&
      this.reading &&
      !this.pausedForFlash &&
      !this.disconnectNotified &&
      !this.inXmodemMenu
    ) {
      const remaining = Math.min(100, this.bootCooldownUntil - Date.now());
      if (remaining <= 0) break;
      await sleepMs(remaining);
    }
  }

  public sendCommand(
    command: string,
    ending: LineEnding = 'nlcr',
    options?: { bypassBootGuard?: boolean },
  ): Promise<void> {
    const op = this.writeQueue.then(async () => {
      if (this.pausedForFlash) {
        throw new Error('Cannot send AT command while XMODEM flashing is in progress');
      }
      if (!this.port || !this.port.writable || this.disconnectNotified) {
        throw new Error('Grove Vision V2 is not connected');
      }

      const trimmed = command.trim();
      const isRebootChoice = trimmed === '0' && this.inXmodemMenu;
      const bypass = options?.bypassBootGuard === true || isRebootChoice;

      if (!bypass) {
        await this.waitForBootCooldown();
        if (this.pausedForFlash) {
          throw new Error('Cannot send AT command while XMODEM flashing is in progress');
        }
        if (!this.port || !this.port.writable || this.disconnectNotified) {
          throw new Error('Grove Vision V2 is not connected');
        }
        if (this.inXmodemMenu) {
          throw new Error(
            'Grove Vision V2 is in X-Modem bootloader menu. Send "0" (or press RST) to reboot into SSCMA firmware before sending AT commands.',
          );
        }
      }

      const effectiveEnding: LineEnding = isRebootChoice ? 'none' : ending;
      const suffix =
        effectiveEnding === 'nlcr'
          ? '\r\n'
          : effectiveEnding === 'nl'
            ? '\n'
            : effectiveEnding === 'cr'
              ? '\r'
              : '';

      if (isRebootChoice) {
        this.inXmodemMenu = false;
        this.bootCooldownUntil = Date.now() + 1500;
      }

      const payload = this.textEncoder.encode(`${isRebootChoice ? '0' : command}${suffix}`);
      const writer = this.port.writable.getWriter();
      try {
        await writer.write(payload);
        this.onLog(isRebootChoice ? '>> 0 (X-Modem reboot)' : `>> ${command}`, 'tx');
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

  public async waitForBootAndQueryInfo(): Promise<void> {
    await this.waitForBootCooldown(2500);
    if (!this.isStreamAlive() || this.pausedForFlash || this.disconnectNotified) return;

    const tryExitXmodemOnce = async (): Promise<boolean> => {
      if (!this.inXmodemMenu) return true;
      if (this.bootAutoRebootSent) {
        this.onLog(
          'Grove Vision V2 remained in X-Modem bootloader menu. Press the physical RST button or replug USB, then reconnect.',
          'warn',
        );
        return false;
      }
      this.bootAutoRebootSent = true;
      this.onLog(
        'Detected X-Modem bootloader menu — sending "0" once to reboot into SSCMA firmware...',
        'info',
      );
      await this.sendCommand('0', 'none', { bypassBootGuard: true });
      await this.waitForBootCooldown(2500);
      if (!this.isStreamAlive() || this.pausedForFlash || this.disconnectNotified) return false;
      if (this.inXmodemMenu) {
        this.onLog(
          'Board is still showing X-Modem menu after reboot attempt. Press the physical RST button or check that SSCMA firmware is flashed.',
          'warn',
        );
        return false;
      }
      return true;
    };

    if (this.inXmodemMenu) {
      const recovered = await tryExitXmodemOnce();
      if (!recovered) return;
    }

    await this.queryDeviceInfo();

    // If the board was already sitting silently at the X-Modem prompt before connect,
    // the first AT+ID? triggers a menu reprint. Recover once and re-query after reboot.
    if (this.inXmodemMenu && !this.bootAutoRebootSent) {
      const recovered = await tryExitXmodemOnce();
      if (recovered && this.isStreamAlive() && !this.pausedForFlash && !this.disconnectNotified) {
        await this.queryDeviceInfo();
      }
    }
  }

  public async queryDeviceInfo(): Promise<void> {
    const canContinue = () =>
      this.isStreamAlive() && !this.pausedForFlash && !this.disconnectNotified && !this.inXmodemMenu;

    if (!canContinue()) return;
    await this.sendCommand('AT+ID?', 'cr');
    await sleepMs(100);
    if (!canContinue()) return;
    await this.sendCommand('AT+MODEL?', 'cr');
    await sleepMs(100);
    if (!canContinue()) return;
    await this.sendCommand('AT+INFO?', 'cr');
  }

  /**
   * Syncs model metadata (name, classes, size) to SSCMA firmware using Base64-encoded JSON,
   * matching Seeed SenseCraft Web Toolkit's Device.vue AT+INFO="..." format.
   */
  public async setModelInfo(meta: {
    name: string;
    classes: string[];
    sizeBytes: number;
    algorithm?: string;
    category?: string;
    version?: string;
    modelType?: string;
    description?: string;
  }): Promise<boolean> {
    const infoObj = {
      name: meta.name,
      version: meta.version ?? '1.0.0',
      category: meta.category ?? 'Object Detection',
      model_type: meta.modelType ?? 'TFLite',
      algorithm: meta.algorithm ?? 'YOLO',
      description: meta.description ?? 'Custom Model (Grove Vision Studio)',
      classes: meta.classes,
      size: String(meta.sizeBytes),
      isCustom: true,
    };
    const jsonBytes = this.textEncoder.encode(JSON.stringify(infoObj));
    let binary = '';
    for (let i = 0; i < jsonBytes.length; i++) {
      binary += String.fromCharCode(jsonBytes[i]);
    }
    const base64 = btoa(binary);
    if (base64.length > 3800) {
      this.onLog(
        `Skipped AT+INFO sync: encoded metadata (${base64.length} bytes) exceeds safe SSCMA limit.`,
        'warn',
      );
      return false;
    }
    await this.sendCommand(`AT+INFO="${base64}"`, 'cr');
    return true;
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

  private decodeBase64Utf8(raw: string): string {
    const cleaned = raw.trim().replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (cleaned.length % 4)) % 4;
    const binary = atob(cleaned + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  private parseModelInfoJson(rawInfo: string): Partial<DeviceModelInfo> | null {
    if (!rawInfo.trim()) return null;
    let jsonText = rawInfo.trim();
    if (!jsonText.startsWith('{')) {
      try {
        jsonText = this.decodeBase64Utf8(jsonText);
      } catch {
        return null;
      }
    }
    try {
      const obj = JSON.parse(jsonText) as Record<string, unknown>;
      if (!obj || typeof obj !== 'object') return null;
      const rawClasses = Array.isArray(obj.classes)
        ? obj.classes
        : Array.isArray(obj.labels)
          ? obj.labels
          : [];
      const classes = rawClasses
        .map((item) => {
          if (typeof item === 'string') return item.trim();
          if (item && typeof item === 'object' && 'name' in item) {
            return String((item as { name?: unknown }).name ?? '').trim();
          }
          return '';
        })
        .filter(Boolean);
      const parsedSize = Number(obj.size);
      return {
        name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : undefined,
        version: typeof obj.version === 'string' ? obj.version : undefined,
        category: typeof obj.category === 'string' ? obj.category : undefined,
        algorithm: typeof obj.algorithm === 'string' ? obj.algorithm : undefined,
        modelType: typeof obj.model_type === 'string' ? obj.model_type : undefined,
        description: typeof obj.description === 'string' ? obj.description : undefined,
        size: Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : undefined,
        classes,
        hasInfoMetadata: true,
        updatedAt: new Date().toISOString(),
      };
    } catch {
      return null;
    }
  }

  private handleLine(line: string): void {
    const lower = line.toLowerCase();
    const isFirstBlBanner = lower.includes('1st bl modem');
    const isBootWaitPrompt =
      lower.includes('please input any key to enter x-modem mode') ||
      lower.includes('waiting input key');
    const isXmodemMenuLine =
      lower.includes('set x-modem flag = yes') ||
      lower.includes('[0] reboot system') ||
      lower.includes('[1] xmodem download and burn fw image');

    if (isFirstBlBanner) {
      this.inXmodemMenu = false;
      this.bootCooldownUntil = Math.max(this.bootCooldownUntil, Date.now() + 1400);
      if (Date.now() - this.bootBannerLogAt > 1500) {
        this.bootBannerLogAt = Date.now();
        this.onLog(
          'WE2 bootloader detected — holding AT commands silently while SSCMA firmware boots...',
          'info',
        );
      }
    } else if (isBootWaitPrompt) {
      this.bootCooldownUntil = Math.max(this.bootCooldownUntil, Date.now() + 1200);
      if (Date.now() - this.bootBannerLogAt > 1500) {
        this.bootBannerLogAt = Date.now();
        this.onLog(
          'WE2 100 ms bootloader window active — waiting silently to avoid entering X-Modem mode...',
          'info',
        );
      }
    }

    if (isXmodemMenuLine) {
      this.inXmodemMenu = true;
      this.bootCooldownUntil = Math.max(this.bootCooldownUntil, Date.now() + 1500);
      if (Date.now() - this.xmodemMenuLogAt > 2500) {
        this.xmodemMenuLogAt = Date.now();
        this.onLog(
          'Grove Vision V2 entered X-Modem bootloader menu — AT commands are paused to avoid looping (send "0" or press RST to reboot).',
          'warn',
        );
      }
    }

    if (line.startsWith('{') && line.endsWith('}')) {
      try {
        const parsed = JSON.parse(line) as SscmaInferencePayload & {
          data?: {
            model?: { id?: number; type?: number; address?: number; size?: number };
            info?: string;
          };
        };
        if (parsed && typeof parsed === 'object') {
          this.inXmodemMenu = false;
          this.bootCooldownUntil = 0;
          this.bootAutoRebootSent = false;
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

          const respName = String(parsed.name ?? '').toUpperCase();
          if (parsed.code === 0 && (respName === 'MODEL' || respName === 'MODEL?')) {
            const m = parsed.data?.model;
            if (m && typeof m === 'object') {
              this.onDeviceModelInfo?.({
                id: typeof m.id === 'number' ? m.id : undefined,
                type: typeof m.type === 'number' ? m.type : undefined,
                address: typeof m.address === 'number' ? m.address : undefined,
                size: typeof m.size === 'number' && m.size > 0 ? m.size : undefined,
                updatedAt: new Date().toISOString(),
              });
            }
          } else if (respName.startsWith('INFO')) {
            if (parsed.code !== 0) {
              this.onDeviceModelInfo?.({
                classes: [],
                hasInfoMetadata: false,
                updatedAt: new Date().toISOString(),
              });
            } else {
              const infoStr = typeof parsed.data?.info === 'string' ? parsed.data.info : '';
              if (infoStr) {
                const decoded = this.parseModelInfoJson(infoStr);
                if (decoded) {
                  this.onDeviceModelInfo?.(decoded);
                  this.onLog(
                    `[AT+INFO] Model: ${decoded.name || 'Unnamed'} · Classes: ${
                      decoded.classes && decoded.classes.length > 0
                        ? decoded.classes.join(', ')
                        : '(none)'
                    }`,
                    'info',
                  );
                  return;
                }
                this.onLog('[AT+INFO] Received malformed metadata payload; falling back to generic labels.', 'warn');
                this.onDeviceModelInfo?.({
                  classes: [],
                  hasInfoMetadata: false,
                  updatedAt: new Date().toISOString(),
                });
              } else if (respName === 'INFO?') {
                // Device explicitly responded with empty AT+INFO metadata
                this.onDeviceModelInfo?.({
                  classes: [],
                  hasInfoMetadata: false,
                  updatedAt: new Date().toISOString(),
                });
              }
            }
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

  public async selectAndConnect(
    baudRate = 115200,
    options?: { getConflictReason?: (port: SerialPortLike) => string | null },
  ): Promise<SerialPortLike> {
    const nav = navigator as unknown as NavigatorWithSerial;
    if (!nav.serial) {
      throw new Error('WebSerial API is unavailable. Use Chrome/Edge over HTTPS.');
    }

    const port = await nav.serial.requestPort();

    const conflictHint = options?.getConflictReason?.(port) ?? null;
    if (conflictHint) {
      throw new Error(formatSerialOpenError(new Error(conflictHint), port, baudRate, conflictHint));
    }

    if (this.port) {
      await this.disconnect();
    }

    try {
      await openSerialPortWithBuffer(
        port,
        {
          baudRate,
          dataBits: 8,
          stopBits: 1,
          parity: 'none',
          bufferSize: 32768,
          flowControl: 'none',
        },
        (msg) => this.onLog(msg, 'info'),
      );
    } catch (err) {
      throw new Error(formatSerialOpenError(err, port, baudRate));
    }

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
    const nav = navigator as unknown as NavigatorWithSerial;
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
