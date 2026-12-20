import fs from 'fs';
import path from 'path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_RE =
  /api[-_]?key|secret|password|passcode|token|authorization|cookie|credential/i;

const LOG_DIR = path.resolve(process.env.LOG_DIR?.trim() || path.join(process.cwd(), '.data', 'logs'));
const MAX_LOG_BYTES = 10 * 1024 * 1024; // 10 MB per log file
const MAX_LOG_FILES = 7;

function getConfiguredLevel(): LogLevel {
  const raw = (process.env.LOG_LEVEL || 'info').trim().toLowerCase();
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') {
    return raw;
  }
  return 'info';
}

function getLogFilePath(): string {
  const date = new Date().toISOString().slice(0, 10);
  return path.join(LOG_DIR, `server-${date}.log`);
}

let dirReady = false;
let writeQueue: string[] = [];
let flushTimer: NodeJS.Timeout | null = null;
let flushing = false;
let logWriteErrorReported = false;

function ensureLogDir(): boolean {
  if (dirReady) return true;
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    dirReady = true;
    return true;
  } catch (err) {
    if (!logWriteErrorReported) {
      logWriteErrorReported = true;
      console.error('[logger] Failed to create log directory:', (err as Error).message);
    }
    return false;
  }
}

function rotateLogsIfNeeded(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      const stat = fs.statSync(filePath);
      if (stat.size >= MAX_LOG_BYTES) {
        const rotated = `${filePath}.${Date.now()}.bak`;
        fs.renameSync(filePath, rotated);
      }
    }
    const files = fs
      .readdirSync(LOG_DIR)
      .filter((f) => f.startsWith('server-') && (f.endsWith('.log') || f.endsWith('.bak')))
      .sort()
      .reverse();
    for (const old of files.slice(MAX_LOG_FILES)) {
      try {
        fs.unlinkSync(path.join(LOG_DIR, old));
      } catch {
        // Ignore cleanup failures
      }
    }
  } catch {
    // Non-fatal rotation error
  }
}

function flushLogQueue(): void {
  if (flushing || writeQueue.length === 0) return;
  if (!ensureLogDir()) {
    writeQueue = [];
    return;
  }
  flushing = true;
  const batch = writeQueue.join('');
  writeQueue = [];
  const filePath = getLogFilePath();
  rotateLogsIfNeeded(filePath);

  fs.appendFile(filePath, batch, 'utf8', (err) => {
    flushing = false;
    if (err && !logWriteErrorReported) {
      logWriteErrorReported = true;
      console.error('[logger] Failed writing log file:', err.message);
    }
    if (writeQueue.length > 0) {
      scheduleFlush();
    }
  });
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushLogQueue();
  }, 100);
  flushTimer.unref();
}

export function flushLogsSync(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (writeQueue.length === 0) return;
  if (!ensureLogDir()) return;
  try {
    const filePath = getLogFilePath();
    rotateLogsIfNeeded(filePath);
    fs.appendFileSync(filePath, writeQueue.join(''), 'utf8');
    writeQueue = [];
  } catch {
    // Non-fatal during shutdown
  }
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[MaxDepth]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > 2000 ? `${value.slice(0, 2000)}... [truncated ${value.length} chars]` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = v ? '[REDACTED]' : '';
      } else {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

function emit(level: LogLevel, scope: string, message: string, meta?: Record<string, unknown>): void {
  if (LEVEL_RANK[level] < LEVEL_RANK[getConfiguredLevel()]) return;

  const ts = new Date().toISOString();
  const safeMeta = meta ? (sanitizeValue(meta) as Record<string, unknown>) : undefined;
  const entry = {
    ts,
    level,
    scope,
    message,
    ...(safeMeta && Object.keys(safeMeta).length > 0 ? { meta: safeMeta } : {}),
  };

  const jsonLine = `${JSON.stringify(entry)}\n`;
  writeQueue.push(jsonLine);
  if (writeQueue.length >= 20 || level === 'error') {
    flushLogQueue();
  } else {
    scheduleFlush();
  }

  const tag = level.toUpperCase().padEnd(5, ' ');
  const metaSuffix =
    safeMeta && Object.keys(safeMeta).length > 0 ? ` ${JSON.stringify(safeMeta)}` : '';
  const line = `[${ts}] [${tag}] [${scope}] ${message}${metaSuffix}`;
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function createLogger(scope: string) {
  return {
    debug: (message: string, meta?: Record<string, unknown>) => emit('debug', scope, message, meta),
    info: (message: string, meta?: Record<string, unknown>) => emit('info', scope, message, meta),
    warn: (message: string, meta?: Record<string, unknown>) => emit('warn', scope, message, meta),
    error: (message: string, meta?: Record<string, unknown>) => emit('error', scope, message, meta),
  };
}

export function getLogDirectory(): string {
  ensureLogDir();
  return LOG_DIR;
}
