import 'dotenv/config';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFileSync, spawn } from 'child_process';
import crypto from 'crypto';
import multer from 'multer';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';
import {
  initDatabase,
  closeDatabase,
  isSqliteConnected,
  listProjects,
  getProject,
  upsertProject,
  deleteProject,
  listProjectVersions,
  getProjectVersion,
  createProjectVersion,
  deleteProjectVersion,
  listDatasetsByProject,
  getDatasetWithSamples,
  upsertDataset,
  addDatasetSample,
  updateSampleAnnotations,
  deleteDatasetSample,
  deleteEmptyDatasetClass,
  createTrainingJob,
  updateTrainingJob,
  getTrainingJob,
  listTrainingJobsByProject,
  replaceProjectMlState,
  createFirmwareBuild,
  updateFirmwareBuild,
  getFirmwareBuild,
  listFirmwareBuildsByProject,
} from './server/db.ts';
import {
  initModelWorkspaces,
  getWorkspaceModelsRootDisplay,
  listModelWorkspaces,
  saveModelWorkspace,
  readModelWorkspace,
  deleteModelWorkspace,
  readContainedWorkspaceFile,
  slugifyWorkspaceSegment,
  DEFAULT_HYPERPARAMS,
} from './server/modelWorkspaces.ts';
import {
  initStorage,
  isStorageReady,
  getProjectsRootDisplay,
  ensureProjectWorkspace,
  syncProjectFiles,
  syncDatasetManifest,
  syncFirmwareBuildFiles,
  syncTrainingJobFiles,
  deleteProjectWorkspace,
  listProjectFiles,
  StorageUnavailableError,
  putObject,
  getObject,
  deleteObject,
} from './server/storage.ts';
import {
  AGENT_TOOL_NAMES,
  askVisionStudioAssistant,
  isGeminiConfigured,
  runVisionAgentStep,
  type AgentToolResultInput,
} from './server/gemini.ts';
import { createLogger, flushLogsSync, getLogDirectory } from './server/logger.ts';
import type {
  EnvironmentCapabilities,
  FirmwareBuildRecord,
  ProjectRecord,
  TrainingHyperparams,
  TrainingJobRecord,
  DatasetRecord,
  DatasetSampleRecord,
  YoloBox,
} from './src/types/studio.ts';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));

function stripEnvQuotes(raw?: string): string | null {
  if (!raw) return null;
  let cleaned = raw.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned) return null;
  if (cleaned === '~') return os.homedir();
  if (cleaned.startsWith('~/') || cleaned.startsWith('~\\')) {
    return path.join(os.homedir(), cleaned.slice(2));
  }
  return cleaned;
}

function detectAppRoot(): string {
  const explicit = stripEnvQuotes(process.env.APP_ROOT || process.env.GROVE_STUDIO_ROOT);
  if (explicit) {
    const resolved = path.isAbsolute(explicit) ? explicit : path.resolve(process.cwd(), explicit);
    if (fs.existsSync(resolved)) return resolved;
  }
  const starts = [...new Set([SERVER_DIR, process.cwd()])];
  const markers = [
    path.join('server', 'workers', 'train_sscma.py'),
    path.join('.tools', 'ModelAssistant', 'tools', 'train.py'),
    path.join('.venv-sscma', 'Scripts', 'python.exe'),
    path.join('.venv-sscma', 'bin', 'python'),
  ];
  for (const start of starts) {
    let dir = start;
    for (let depth = 0; depth < 4; depth++) {
      if (markers.some((m) => fs.existsSync(path.join(dir, m)))) {
        return dir;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return SERVER_DIR;
}

const APP_ROOT = detectAppRoot();
// Also load APP_ROOT/.env when launched from a wrapper subfolder (e.g. native/ or native/dist/).
const appEnvPath = path.join(APP_ROOT, '.env');
if (path.resolve(appEnvPath) !== path.resolve(process.cwd(), '.env') && fs.existsSync(appEnvPath)) {
  dotenv.config({ path: appEnvPath, override: false });
}
const TOOL_SEARCH_ROOTS = [...new Set([APP_ROOT, process.cwd(), SERVER_DIR])];

const log = createLogger('server');
const httpLog = createLogger('http');
const PORT = Number(process.env.PORT || 3000);
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const ARDUINO_WORK_ROOT = path.resolve(
  process.env.ARDUINO_WORK_DIR || path.join(process.cwd(), '.data', 'arduino_builds'),
);
const TRAINING_WORK_ROOT = path.resolve(process.cwd(), '.data', 'training_runs');

function assertSafeId(id: string, label: string): string {
  if (!SAFE_ID_RE.test(id)) {
    throw new Error(`Invalid ${label}`);
  }
  return id;
}

function resolveInside(baseDir: string, childName: string): string {
  const safeChild = assertSafeId(childName, 'directory id');
  const resolved = path.resolve(baseDir, safeChild);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Path confinement violation');
  }
  return resolved;
}

const IS_WINDOWS = process.platform === 'win32';
const MAX_SOURCE_INO_BYTES = 512 * 1024;
const ARDUINO_COMPILE_TIMEOUT_MS = 10 * 60 * 1000;
const CAPABILITIES_CACHE_TTL_MS = 15_000;
const activeChildProcs = new Set<ReturnType<typeof spawn>>();

let cachedCapabilities: { expiresAt: number; value: EnvironmentCapabilities } | null = null;

function normalizeEnvPaths(raw?: string): string[] {
  const cleaned = stripEnvQuotes(raw);
  if (!cleaned) return [];
  if (path.isAbsolute(cleaned)) return [cleaned];
  return [...new Set(TOOL_SEARCH_ROOTS.map((root) => path.resolve(root, cleaned)))];
}

function normalizeEnvPath(raw?: string): string | null {
  const resolved = normalizeEnvPaths(raw);
  return resolved[0] ?? null;
}

function findCommandPaths(cmd: string): string[] {
  try {
    const lookupBin = IS_WINDOWS ? 'where' : 'which';
    const out = execFileSync(lookupBin, [cmd], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    });
    return out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function commandExists(cmd: string): boolean {
  return findCommandPaths(cmd).length > 0;
}

function isWindowsStorePythonStub(binPath: string): boolean {
  return IS_WINDOWS && binPath.toLowerCase().includes('\\microsoft\\windowsapps\\');
}

function detectGpu(): { available: boolean; name: string | null } {
  try {
    const out = execFileSync('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'], {
      encoding: 'utf8',
      timeout: 2000,
    }).trim();
    return out ? { available: true, name: out.split(/\r?\n/)[0].trim() } : { available: false, name: null };
  } catch {
    return { available: false, name: null };
  }
}

function getSscmaDirCandidates(): string[] {
  const candidates: string[] = [...normalizeEnvPaths(process.env.SSCMA_DIR)];
  for (const root of TOOL_SEARCH_ROOTS) {
    candidates.push(path.join(root, '.tools', 'ModelAssistant'));
    candidates.push(path.join(root, 'ModelAssistant'));
  }
  for (const root of TOOL_SEARCH_ROOTS) {
    candidates.push(path.resolve(root, '..', 'ModelAssistant'));
  }
  candidates.push(path.join(os.homedir(), '.tools', 'ModelAssistant'));
  candidates.push('/content/ModelAssistant');
  return [...new Set(candidates)];
}

function resolveSscmaDir(): string {
  const candidates = getSscmaDirCandidates();
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'tools', 'train.py'))) {
      return candidate;
    }
  }
  return candidates[0] || path.join(APP_ROOT, '.tools', 'ModelAssistant');
}

function getPythonCandidates(): string[] {
  const candidates: string[] = [...normalizeEnvPaths(process.env.SSCMA_PYTHON)];
  for (const root of TOOL_SEARCH_ROOTS) {
    candidates.push(path.join(root, '.venv-sscma', 'Scripts', 'python.exe'));
    candidates.push(path.join(root, '.venv-sscma', 'bin', 'python'));
    candidates.push(path.join(root, '.venv', 'Scripts', 'python.exe'));
    candidates.push(path.join(root, '.venv', 'bin', 'python'));
    candidates.push(path.join(root, 'venv', 'Scripts', 'python.exe'));
    candidates.push(path.join(root, 'venv', 'bin', 'python'));
  }
  candidates.push('/content/venv_sscma/bin/python');
  candidates.push('/opt/sscma-venv/bin/python');
  return [...new Set(candidates)];
}

function resolveSscmaPython(): string | null {
  for (const candidate of getPythonCandidates()) {
    if (fs.existsSync(candidate) && !isWindowsStorePythonStub(candidate)) {
      return candidate;
    }
  }
  for (const cmd of ['python3', 'python']) {
    for (const match of findCommandPaths(cmd)) {
      if (isWindowsStorePythonStub(match)) continue;
      if (fs.existsSync(match)) return match;
    }
  }
  return null;
}

function getVelaCandidates(pyBin: string | null): string[] {
  const candidates: string[] = [...normalizeEnvPaths(process.env.VELA_PATH)];
  if (pyBin && path.isAbsolute(pyBin)) {
    candidates.push(path.join(path.dirname(pyBin), IS_WINDOWS ? 'vela.exe' : 'vela'));
  }
  for (const root of TOOL_SEARCH_ROOTS) {
    candidates.push(path.join(root, '.venv-sscma', 'Scripts', 'vela.exe'));
    candidates.push(path.join(root, '.venv-sscma', 'bin', 'vela'));
    candidates.push(path.join(root, '.venv', 'Scripts', 'vela.exe'));
    candidates.push(path.join(root, '.venv', 'bin', 'vela'));
    candidates.push(path.join(root, 'venv', 'Scripts', 'vela.exe'));
    candidates.push(path.join(root, 'venv', 'bin', 'vela'));
  }
  candidates.push('/opt/sscma-venv/bin/vela');
  candidates.push('/usr/local/bin/vela');
  candidates.push(path.join(os.homedir(), '.local', 'bin', 'vela'));
  return [...new Set(candidates)];
}

function resolveWorkerScript(): string | null {
  const candidates = [
    ...TOOL_SEARCH_ROOTS.map((root) => path.join(root, 'server', 'workers', 'train_sscma.py')),
    path.join(SERVER_DIR, 'workers', 'train_sscma.py'),
  ];
  for (const candidate of [...new Set(candidates)]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function isVelaAvailable(pyBin: string | null = resolveSscmaPython()): boolean {
  const localCandidates = getVelaCandidates(pyBin);
  if (localCandidates.some((p) => fs.existsSync(p)) || commandExists('vela')) {
    return true;
  }
  if (pyBin) {
    try {
      execFileSync(pyBin, ['-c', 'import ethosu.vela'], { stdio: 'ignore', timeout: 3000 });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function inspectTrainingToolchain(): {
  pythonBin: string | null;
  sscmaDir: string;
  hasSscma: boolean;
  hasVela: boolean;
  missing: string[];
  checkedSscmaDirs: string[];
  checkedPythonBins: string[];
} {
  const pythonBin = resolveSscmaPython();
  const sscmaDir = resolveSscmaDir();
  const hasSscma = fs.existsSync(path.join(sscmaDir, 'tools', 'train.py'));
  const hasVela = isVelaAvailable(pythonBin);
  const missing: string[] = [];
  if (!pythonBin) missing.push('Python');
  if (!hasSscma) missing.push('Seeed-Studio/ModelAssistant (tools/train.py)');
  if (!hasVela) missing.push('ethos-u-vela');
  return {
    pythonBin,
    sscmaDir,
    hasSscma,
    hasVela,
    missing,
    checkedSscmaDirs: getSscmaDirCandidates(),
    checkedPythonBins: getPythonCandidates(),
  };
}

function resolveArduinoCli(): string | null {
  const localAppData = process.env.LOCALAPPDATA || '';
  const programFiles = process.env.ProgramFiles || '';
  const candidates = [
    normalizeEnvPath(process.env.ARDUINO_CLI_PATH),
    programFiles ? path.join(programFiles, 'Arduino CLI', 'arduino-cli.exe') : '',
    localAppData ? path.join(localAppData, 'Programs', 'Arduino CLI', 'arduino-cli.exe') : '',
    localAppData ? path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'arduino-cli.exe') : '',
    path.join(os.homedir(), 'bin', IS_WINDOWS ? 'arduino-cli.exe' : 'arduino-cli'),
    '/usr/local/bin/arduino-cli',
    '/usr/bin/arduino-cli',
    '/root/bin/arduino-cli',
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  if (commandExists('arduino-cli')) {
    return 'arduino-cli';
  }
  return null;
}

function getCapabilities(forceRefresh = false): EnvironmentCapabilities {
  const now = Date.now();
  if (!forceRefresh && cachedCapabilities && cachedCapabilities.expiresAt > now) {
    return {
      ...cachedCapabilities.value,
      sqliteConnected: isSqliteConnected(),
      storageReady: isStorageReady(),
      projectsRoot: getProjectsRootDisplay(),
      geminiConfigured: isGeminiConfigured(),
    };
  }

  const ml = inspectTrainingToolchain();
  const gpu = detectGpu();
  const value: EnvironmentCapabilities = {
    sqliteConnected: isSqliteConnected(),
    storageReady: isStorageReady(),
    projectsRoot: getProjectsRootDisplay(),
    arduinoCliAvailable: resolveArduinoCli() !== null,
    colabGpuAvailable: gpu.available,
    gpuName: gpu.name,
    pythonAvailable: ml.pythonBin !== null,
    sscmaAvailable: ml.hasSscma,
    velaAvailable: ml.hasVela,
    hostPlatform: process.platform,
    geminiConfigured: isGeminiConfigured(),
  };
  cachedCapabilities = { expiresAt: now + CAPABILITIES_CACHE_TTL_MS, value };
  return value;
}

function getRequestId(res: Response): string {
  return String((res.locals as { requestId?: string }).requestId || 'unknown');
}

// SSE subscriber pools + short-lived event history keyed by channel (e.g., `build:<id>` or `train:<id>`)
const sseChannels = new Map<string, Set<Response>>();
const sseHistory = new Map<string, Array<{ seq: number; event: string; data: unknown }>>();
const sseChannelSeq = new Map<string, number>();

function detectImageMime(buffer: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buffer.byteLength < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function broadcastSse(channel: string, event: string, data: unknown): void {
  const seq = (sseChannelSeq.get(channel) ?? 0) + 1;
  sseChannelSeq.set(channel, seq);

  const hist = sseHistory.get(channel) ?? [];
  hist.push({ seq, event, data });
  if (hist.length > 250) hist.shift();
  sseHistory.set(channel, hist);

  if (event === 'done') {
    setTimeout(() => {
      sseHistory.delete(channel);
      sseChannelSeq.delete(channel);
    }, 10 * 60 * 1000).unref();
  }

  const clients = sseChannels.get(channel);
  if (!clients || clients.size === 0) return;
  const payload = `id: ${seq}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of Array.from(clients)) {
    try {
      if (res.writableEnded || res.destroyed) {
        clients.delete(res);
        continue;
      }
      res.write(payload);
    } catch {
      clients.delete(res);
    }
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only JPEG, PNG, and WebP images are supported'));
  },
});

async function startServer(): Promise<void> {
  const bootStartMs = Date.now();
  await initDatabase();
  const storageInfo = await initStorage();
  initModelWorkspaces(APP_ROOT);
  if (storageInfo.storageReady) {
    try {
      const existingProjects = await listProjects();
      for (const proj of existingProjects) {
        syncProjectFiles(proj);
        const dsList = await listDatasetsByProject(proj.id);
        for (const ds of dsList) {
          syncDatasetManifest(ds);
        }
      }
      if (existingProjects.length > 0) {
        log.info('Synchronized existing SQLite projects to local folders', {
          projectCount: existingProjects.length,
          projectsRoot: getProjectsRootDisplay(),
        });
      }
    } catch (syncErr) {
      log.warn('Initial project folder sync encountered an error', { error: syncErr });
    }
  }
  fs.mkdirSync(ARDUINO_WORK_ROOT, { recursive: true });
  fs.mkdirSync(TRAINING_WORK_ROOT, { recursive: true });

  const app = express();
  app.disable('x-powered-by');

  // Security headers (iframe-safe for AI Studio preview; enables WebSerial for USB flashing)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'serial=(self), camera=(self)');
    next();
  });

  // Request correlation ID & structured API/slow-request tracing
  app.use((req, res, next) => {
    const incomingId = req.headers['x-request-id'];
    const requestId =
      typeof incomingId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(incomingId)
        ? incomingId
        : crypto.randomUUID().slice(0, 12);
    (res.locals as { requestId: string }).requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      const isApi = req.path.startsWith('/api/');
      const isHealth = req.path === '/api/health';
      if ((isApi && !isHealth) || res.statusCode >= 400 || durationMs >= 1000) {
        const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 || durationMs >= 1000 ? 'warn' : 'info';
        httpLog[level](`${req.method} ${req.path} -> ${res.statusCode}`, {
          requestId,
          status: res.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
        });
      }
    });
    next();
  });

  app.use(express.json({ limit: '25mb' }));

  // Health & Environment Capabilities
  app.get('/api/health', (req, res) => {
    const refresh = req.query.refresh === '1';
    res.json({
      ok: true,
      capabilities: getCapabilities(refresh),
    });
  });

  // SSE stream subscription (replays missed buffered events using Last-Event-ID and sends keep-alive pings)
  app.get('/api/events/:channel', (req, res) => {
    const channel = String(req.params.channel || '');
    if (!/^[a-zA-Z0-9:_-]{1,96}$/.test(channel)) {
      res.status(400).json({ error: 'Invalid channel' });
      return;
    }

    // Disable idle timeouts for long-running training & Vela compilation streams
    req.setTimeout(0);
    res.setTimeout(0);
    req.socket?.setTimeout(0);
    req.socket?.setNoDelay(true);
    req.socket?.setKeepAlive(true, 15_000);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    if (!sseChannels.has(channel)) {
      sseChannels.set(channel, new Set());
    }
    sseChannels.get(channel)!.add(res);

    const lastEventIdRaw = req.header('last-event-id') || (typeof req.query.since === 'string' ? req.query.since : '');
    const lastSeq = Number.parseInt(lastEventIdRaw, 10);
    const replayAfter = Number.isFinite(lastSeq) && lastSeq > 0 ? lastSeq : 0;

    try {
      res.write(`retry: 2000\nevent: ready\ndata: ${JSON.stringify({ channel })}\n\n`);
      const buffered = sseHistory.get(channel);
      if (buffered && buffered.length > 0) {
        for (const item of buffered) {
          if (item.seq > replayAfter) {
            res.write(`id: ${item.seq}\nevent: ${item.event}\ndata: ${JSON.stringify(item.data)}\n\n`);
          }
        }
      }
    } catch {
      sseChannels.get(channel)?.delete(res);
    }

    const heartbeat = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        clearInterval(heartbeat);
        sseChannels.get(channel)?.delete(res);
        return;
      }
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(heartbeat);
        sseChannels.get(channel)?.delete(res);
      }
    }, 15_000);
    heartbeat.unref?.();

    const cleanup = () => {
      clearInterval(heartbeat);
      sseChannels.get(channel)?.delete(res);
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
  });

  // Projects CRUD
  app.get('/api/projects', async (_req, res) => {
    try {
      const rows = await listProjects();
      res.json({ projects: rows });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/projects/:id', async (req, res) => {
    try {
      const id = assertSafeId(req.params.id, 'project id');
      const project = await getProject(id);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      res.json({ project });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/projects/:id', async (req, res) => {
    try {
      const id = assertSafeId(req.params.id, 'project id');
      const body = req.body as Partial<ProjectRecord>;
      if (!body.name || !body.hardwareConfig || !body.nodeGraph || typeof body.generatedIno !== 'string') {
        res.status(400).json({ error: 'Missing required project fields' });
        return;
      }
      const saved = await upsertProject({
        id,
        name: String(body.name).slice(0, 120),
        preset: String(body.preset || 'YOLO-Swift').slice(0, 64),
        hardwareConfig: body.hardwareConfig,
        nodeGraph: body.nodeGraph,
        generatedIno: body.generatedIno,
        updatedAt: new Date().toISOString(),
      });
      syncProjectFiles(saved);
      res.json({ project: saved });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/projects/:id', async (req, res) => {
    try {
      const id = assertSafeId(req.params.id, 'project id');
      const deleted = await deleteProject(id);
      if (!deleted) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      deleteProjectWorkspace(id);
      res.json({ ok: true });
    } catch (err) {
      const status = err instanceof StorageUnavailableError ? err.statusCode : 400;
      res.status(status).json({ error: (err as Error).message });
    }
  });

  // Project Version History (named snapshots stored in SQLite)
  const MAX_VERSIONS_PER_PROJECT = 100;
  const MAX_SNAPSHOT_NODES = 200;
  const MAX_SNAPSHOT_EDGES = 400;
  const MAX_SNAPSHOT_INO_BYTES = 512 * 1024;

  app.get('/api/projects/:projectId/versions', async (req, res) => {
    const requestId = getRequestId(res);
    try {
      const projectId = assertSafeId(req.params.projectId, 'project id');
      const versions = await listProjectVersions(projectId);
      res.json({ versions });
    } catch (err) {
      log.warn('Failed to list project versions', { requestId, projectId: req.params.projectId, error: err });
      res.status(400).json({ error: (err as Error).message, requestId });
    }
  });

  app.get('/api/projects/:projectId/versions/:versionId', async (req, res) => {
    const requestId = getRequestId(res);
    try {
      const projectId = assertSafeId(req.params.projectId, 'project id');
      const versionId = assertSafeId(req.params.versionId, 'version id');
      const version = await getProjectVersion(projectId, versionId);
      if (!version) {
        log.warn('Requested project version not found', { requestId, projectId, versionId });
        res.status(404).json({ error: 'Version not found', requestId });
        return;
      }
      log.info('Loaded project version snapshot', {
        requestId,
        projectId,
        versionId,
        label: version.label,
        nodeCount: version.nodeCount,
        edgeCount: version.edgeCount,
      });
      res.json({ version });
    } catch (err) {
      log.error('Failed to load project version', {
        requestId,
        projectId: req.params.projectId,
        versionId: req.params.versionId,
        error: err,
      });
      res.status(400).json({ error: (err as Error).message, requestId });
    }
  });

  app.post('/api/projects/:projectId/versions', async (req, res) => {
    const requestId = getRequestId(res);
    try {
      const projectId = assertSafeId(req.params.projectId, 'project id');
      const exists = await getProject(projectId);
      if (!exists) {
        log.warn('Cannot create version snapshot: parent project missing', { requestId, projectId });
        res.status(404).json({ error: 'Save project before creating a version snapshot.', requestId });
        return;
      }
      const existingVersions = await listProjectVersions(projectId);
      if (existingVersions.length >= MAX_VERSIONS_PER_PROJECT) {
        log.warn('Version snapshot cap reached', {
          requestId,
          projectId,
          currentCount: existingVersions.length,
          cap: MAX_VERSIONS_PER_PROJECT,
        });
        res.status(409).json({
          error: `Maximum of ${MAX_VERSIONS_PER_PROJECT} saved versions reached. Delete older versions first.`,
          requestId,
        });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        label?: unknown;
        notes?: unknown;
        preset?: unknown;
        hardwareConfig?: unknown;
        nodeGraph?: { nodes?: unknown; edges?: unknown };
        generatedIno?: unknown;
      };
      const label = String(body.label ?? '').trim().slice(0, 100);
      if (!label) {
        res.status(400).json({ error: 'Version label is required.', requestId });
        return;
      }
      const nodeGraph = body.nodeGraph;
      const hwValid =
        Boolean(body.hardwareConfig) &&
        typeof body.hardwareConfig === 'object' &&
        !Array.isArray(body.hardwareConfig);
      if (
        !nodeGraph ||
        !Array.isArray(nodeGraph.nodes) ||
        !Array.isArray(nodeGraph.edges) ||
        !hwValid ||
        typeof body.generatedIno !== 'string'
      ) {
        log.warn('Rejected malformed version snapshot payload', { requestId, projectId, label });
        res.status(400).json({ error: 'Missing or invalid snapshot fields.', requestId });
        return;
      }
      if (nodeGraph.nodes.length > MAX_SNAPSHOT_NODES || nodeGraph.edges.length > MAX_SNAPSHOT_EDGES) {
        res.status(413).json({
          error: `Snapshot exceeds limits (max ${MAX_SNAPSHOT_NODES} blocks, ${MAX_SNAPSHOT_EDGES} wires).`,
          requestId,
        });
        return;
      }
      if (Buffer.byteLength(body.generatedIno, 'utf8') > MAX_SNAPSHOT_INO_BYTES) {
        res.status(413).json({
          error: 'Arduino sketch exceeds maximum snapshot size (512 KB).',
          requestId,
        });
        return;
      }
      const id = `ver_${crypto.randomBytes(6).toString('hex')}`;
      const summary = await createProjectVersion({
        id,
        projectId,
        label,
        notes: String(body.notes ?? '').trim().slice(0, 500),
        preset: String(body.preset ?? exists.preset ?? 'YOLO-Swift').slice(0, 64),
        hardwareConfig: body.hardwareConfig as ProjectRecord['hardwareConfig'],
        nodeGraph: nodeGraph as ProjectRecord['nodeGraph'],
        generatedIno: body.generatedIno,
        createdAt: new Date().toISOString(),
      });
      log.info('Saved project version via API', { requestId, projectId, versionId: id, label });
      res.status(201).json({ version: summary });
    } catch (err) {
      log.error('Failed to save project version', {
        requestId,
        projectId: req.params.projectId,
        error: err,
      });
      res.status(500).json({ error: (err as Error).message, requestId });
    }
  });

  app.delete('/api/projects/:projectId/versions/:versionId', async (req, res) => {
    const requestId = getRequestId(res);
    try {
      const projectId = assertSafeId(req.params.projectId, 'project id');
      const versionId = assertSafeId(req.params.versionId, 'version id');
      const deleted = await deleteProjectVersion(projectId, versionId);
      if (!deleted) {
        log.warn('Delete target project version not found', { requestId, projectId, versionId });
        res.status(404).json({ error: 'Version not found', requestId });
        return;
      }
      log.info('Deleted project version via API', { requestId, projectId, versionId });
      res.json({ ok: true });
    } catch (err) {
      log.error('Failed to delete project version', {
        requestId,
        projectId: req.params.projectId,
        versionId: req.params.versionId,
        error: err,
      });
      res.status(400).json({ error: (err as Error).message, requestId });
    }
  });

  app.get('/api/projects/:projectId/files', async (req, res) => {
    try {
      const projectId = assertSafeId(req.params.projectId, 'project id');
      const project = await getProject(projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      ensureProjectWorkspace(projectId);
      const files = listProjectFiles(projectId);
      res.json({
        projectId,
        root: `${getProjectsRootDisplay()}/${projectId}`,
        files,
      });
    } catch (err) {
      const status = err instanceof StorageUnavailableError ? err.statusCode : 400;
      res.status(status).json({ error: (err as Error).message });
    }
  });

  // Datasets & Samples
  app.get('/api/projects/:projectId/datasets', async (req, res) => {
    try {
      const projectId = assertSafeId(req.params.projectId, 'project id');
      const datasets = await listDatasetsByProject(projectId);
      res.json({ datasets });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/datasets/:id', async (req, res) => {
    try {
      const id = assertSafeId(req.params.id, 'dataset id');
      const { projectId, name, classNames } = req.body as {
        projectId?: string;
        name?: string;
        classNames?: string[];
      };
      if (!projectId || !name || !Array.isArray(classNames)) {
        res.status(400).json({ error: 'Missing projectId, name, or classNames' });
        return;
      }
      assertSafeId(projectId, 'project id');
      const saved = await upsertDataset({
        id,
        projectId,
        name: String(name).slice(0, 120),
        classNames: classNames.map((c) => String(c).slice(0, 48)),
        createdAt: new Date().toISOString(),
      });
      const fullDataset = (await getDatasetWithSamples(id)) ?? saved;
      syncDatasetManifest(fullDataset);
      res.json({ dataset: saved });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/datasets/:id/classes/:classIndex', async (req, res) => {
    try {
      const id = assertSafeId(req.params.id, 'dataset id');
      const rawIdx = String(req.params.classIndex ?? '');
      if (!/^\d+$/.test(rawIdx)) {
        res.status(400).json({ error: 'Invalid class index' });
        return;
      }
      const classIndex = Number.parseInt(rawIdx, 10);
      const result = await deleteEmptyDatasetClass(id, classIndex);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      syncDatasetManifest(result.dataset);
      res.json({ dataset: result.dataset });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Upload image file (multipart) or base64 USB frame snapshot
  app.post('/api/datasets/:datasetId/samples', upload.single('image'), async (req, res) => {
    try {
      if (!isStorageReady()) {
        res.status(503).json({
          error: 'Local project storage directory is unavailable. Check folder permissions.',
        });
        return;
      }
      const datasetId = assertSafeId(req.params.datasetId, 'dataset id');
      const projectId = assertSafeId(String(req.body.projectId || ''), 'project id');
      const datasets = await listDatasetsByProject(projectId);
      if (!datasets.some((d) => d.id === datasetId)) {
        res.status(404).json({ error: `Dataset '${datasetId}' not found in project '${projectId}'` });
        return;
      }

      const split = req.body.split === 'val' ? 'val' : 'train';
      const width = Number(req.body.width || 240);
      const height = Number(req.body.height || 240);

      let buffer: Buffer;
      let contentType = 'image/jpeg';
      let filename = path.basename(String(req.body.filename || `frame_${Date.now()}.jpg`)).replace(/[^a-zA-Z0-9._-]/g, '_');

      if (req.file) {
        buffer = req.file.buffer;
        contentType = req.file.mimetype || 'image/jpeg';
        filename = path.basename(req.file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_');
      } else if (typeof req.body.base64Image === 'string') {
        const cleanB64 = req.body.base64Image
          .replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '')
          .replace(/\s+/g, '');
        buffer = Buffer.from(cleanB64, 'base64');
      } else {
        res.status(400).json({ error: 'No image file or base64Image provided' });
        return;
      }

      if (buffer.byteLength === 0) {
        res.status(400).json({ error: 'Decoded image payload is empty' });
        return;
      }
      if (buffer.byteLength > 15 * 1024 * 1024) {
        res.status(413).json({ error: 'Image payload exceeds 15 MB limit' });
        return;
      }
      const detectedMime = detectImageMime(buffer);
      if (!detectedMime) {
        res.status(400).json({ error: 'Invalid or corrupted image file (expected valid JPEG, PNG, or WebP header)' });
        return;
      }
      contentType = detectedMime;

      let annotations: YoloBox[] = [];
      if (req.body.yoloAnnotations) {
        const parsed =
          typeof req.body.yoloAnnotations === 'string'
            ? (JSON.parse(req.body.yoloAnnotations) as YoloBox[])
            : (req.body.yoloAnnotations as YoloBox[]);
        if (!Array.isArray(parsed)) {
          res.status(400).json({ error: 'yoloAnnotations must be an array' });
          return;
        }
        annotations = parsed;
      }

      const sampleId = `smp_${crypto.randomBytes(6).toString('hex')}`;
      const key = `${projectId}/datasets/${datasetId}/${sampleId}_${filename}`;
      await putObject(key, buffer, contentType);

      let sample;
      try {
        sample = await addDatasetSample({
          id: sampleId,
          datasetId,
          projectId,
          filename,
          imageKey: key,
          imageUrl: `/api/storage/object?key=${encodeURIComponent(key)}`,
          width: Number.isFinite(width) && width > 0 ? Math.round(width) : 240,
          height: Number.isFinite(height) && height > 0 ? Math.round(height) : 240,
          split,
          yoloAnnotations: annotations,
          createdAt: new Date().toISOString(),
        });
        const fullDataset = await getDatasetWithSamples(datasetId);
        if (fullDataset) syncDatasetManifest(fullDataset);
      } catch (dbErr) {
        await deleteObject(key).catch(() => {});
        throw dbErr;
      }

      res.json({ sample });
    } catch (err) {
      const status = err instanceof StorageUnavailableError ? err.statusCode : 400;
      res.status(status).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/samples/:sampleId', async (req, res) => {
    try {
      const sampleId = assertSafeId(req.params.sampleId, 'sample id');
      const { yoloAnnotations, split } = req.body as {
        yoloAnnotations?: YoloBox[];
        split?: 'train' | 'val';
      };
      if (!Array.isArray(yoloAnnotations)) {
        res.status(400).json({ error: 'yoloAnnotations array is required' });
        return;
      }
      const sanitized: YoloBox[] = yoloAnnotations.map((box, idx) => {
        const x = Number(box.x);
        const y = Number(box.y);
        const w = Number(box.w);
        const h = Number(box.h);
        const classId = Math.max(0, Math.floor(Number(box.classId ?? 0)));
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
          throw new Error(`Invalid bounding box coordinates at index ${idx}`);
        }
        return {
          id: String(box.id || `box_${Date.now()}_${idx}`),
          classId,
          className: String(box.className || `Class ${classId}`).slice(0, 64),
          x: Math.max(0, Math.min(1, x)),
          y: Math.max(0, Math.min(1, y)),
          w: Math.max(0.001, Math.min(1, w)),
          h: Math.max(0.001, Math.min(1, h)),
        };
      });
      const updated = await updateSampleAnnotations(sampleId, sanitized, split);
      if (!updated) {
        res.status(404).json({ error: `Sample '${sampleId}' not found` });
        return;
      }
      const fullDataset = await getDatasetWithSamples(updated.datasetId);
      if (fullDataset) syncDatasetManifest(fullDataset);
      res.json({ ok: true, count: sanitized.length });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/samples/:sampleId', async (req, res) => {
    try {
      const sampleId = assertSafeId(req.params.sampleId, 'sample id');
      const deleted = await deleteDatasetSample(sampleId);
      if (deleted) {
        await deleteObject(deleted.imageKey).catch(() => {});
        const fullDataset = await getDatasetWithSamples(deleted.datasetId);
        if (fullDataset) syncDatasetManifest(fullDataset);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Export dataset images + COCO JSON + YOLO labels as ZIP (for Roboflow / CVAT / external annotation)
  app.get('/api/datasets/:datasetId/export', async (req, res) => {
    try {
      const datasetId = assertSafeId(req.params.datasetId, 'dataset id');
      const dataset = await getDatasetWithSamples(datasetId);
      if (!dataset) {
        res.status(404).json({ error: `Dataset '${datasetId}' not found` });
        return;
      }
      const samples = dataset.samples ?? [];
      if (samples.length === 0) {
        res.status(400).json({ error: 'Dataset has no images to export yet.' });
        return;
      }

      const zip = new JSZip();
      const imagesFolder = zip.folder('images');
      const yoloFolder = zip.folder('yolo_labels');
      if (!imagesFolder || !yoloFolder) {
        throw new Error('Failed to initialize ZIP archive folders');
      }

      const categories = dataset.classNames.map((name, idx) => ({
        id: idx,
        name,
        supercategory: 'object',
      }));
      const cocoImages: Array<{ id: number; file_name: string; width: number; height: number }> = [];
      const cocoAnnotations: Array<{
        id: number;
        image_id: number;
        category_id: number;
        bbox: [number, number, number, number];
        area: number;
        iscrowd: number;
      }> = [];

      const usedNames = new Set<string>();
      let annId = 1;
      let exportedCount = 0;

      for (const sample of samples) {
        const obj = await getObject(sample.imageKey);
        if (!obj) continue;

        const rawBase = path.basename(sample.filename || `${sample.id}.jpg`).replace(/[^a-zA-Z0-9._-]/g, '_');
        let fileName = rawBase || `${sample.id}.jpg`;
        if (usedNames.has(fileName.toLowerCase())) {
          const ext = path.extname(fileName) || '.jpg';
          const stem = fileName.slice(0, fileName.length - ext.length) || 'img';
          fileName = `${stem}_${sample.id.slice(-6)}${ext}`;
        }
        usedNames.add(fileName.toLowerCase());

        imagesFolder.file(fileName, obj.buffer);
        exportedCount += 1;

        const imgW = sample.width > 0 ? sample.width : 240;
        const imgH = sample.height > 0 ? sample.height : 240;
        cocoImages.push({
          id: exportedCount,
          file_name: fileName,
          width: imgW,
          height: imgH,
        });

        const yoloLines: string[] = [];
        for (const box of sample.yoloAnnotations ?? []) {
          const clsId =
            box.classId >= 0 && box.classId < dataset.classNames.length ? box.classId : 0;
          const cx = Math.max(0, Math.min(1, Number(box.x)));
          const cy = Math.max(0, Math.min(1, Number(box.y)));
          const nw = Math.max(0.001, Math.min(1, Number(box.w)));
          const nh = Math.max(0.001, Math.min(1, Number(box.h)));

          yoloLines.push(`${clsId} ${cx.toFixed(6)} ${cy.toFixed(6)} ${nw.toFixed(6)} ${nh.toFixed(6)}`);

          const bw = Math.max(1, nw * imgW);
          const bh = Math.max(1, nh * imgH);
          const xmin = Math.max(0, Math.min(imgW - 1, cx * imgW - bw / 2));
          const ymin = Math.max(0, Math.min(imgH - 1, cy * imgH - bh / 2));
          const clampedW = Math.max(1, Math.min(bw, imgW - xmin));
          const clampedH = Math.max(1, Math.min(bh, imgH - ymin));

          cocoAnnotations.push({
            id: annId++,
            image_id: exportedCount,
            category_id: clsId,
            bbox: [
              Number(xmin.toFixed(2)),
              Number(ymin.toFixed(2)),
              Number(clampedW.toFixed(2)),
              Number(clampedH.toFixed(2)),
            ],
            area: Number((clampedW * clampedH).toFixed(2)),
            iscrowd: 0,
          });
        }

        const ext = path.extname(fileName);
        const stem = ext ? fileName.slice(0, -ext.length) : fileName;
        yoloFolder.file(`${stem}.txt`, yoloLines.join('\n'));
      }

      if (exportedCount === 0) {
        res.status(404).json({ error: 'No sample image files were found in local project storage.' });
        return;
      }

      imagesFolder.file(
        '_annotations.coco.json',
        JSON.stringify(
          {
            images: cocoImages,
            annotations: cocoAnnotations,
            categories,
          },
          null,
          2,
        ),
      );
      yoloFolder.file('classes.txt', dataset.classNames.join('\n'));
      zip.file(
        'README.txt',
        [
          'Grove Vision Studio — Exported Dataset Archive',
          `Dataset: ${dataset.name} (${exportedCount} images, ${cocoAnnotations.length} boxes)`,
          `Classes (${dataset.classNames.length}): ${dataset.classNames.join(', ')}`,
          '',
          'Folder contents:',
          '  images/                        Raw captured/uploaded images + _annotations.coco.json',
          '  yolo_labels/                   Normalized YOLO .txt labels (class_id cx cy w h) + classes.txt',
          '',
          'Roboflow / External Annotation guide:',
          '  1. Upload the images/ folder into Roboflow (existing boxes load automatically from _annotations.coco.json).',
          '  2. Run Auto-Label / manual bounding box annotation. Keep 10-20% empty background images with NO boxes.',
          '  3. Export format for Seeed-Studio/ModelAssistant (Swift-YOLO):',
          '       - COCO JSON: [x_min, y_min, width, height] in pixels (_annotations.coco.json, 0-based category_id)',
          '       - Or YOLOv5 PyTorch (.txt): "class_id cx cy w h" normalized 0.0-1.0',
          '     Note: Do NOT use rotated/OBB or polygon-only labels — Swift-YOLO expects axis-aligned bounding boxes.',
        ].join('\n'),
      );

      const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const safeName =
        dataset.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || dataset.id;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}_dataset.zip"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.send(zipBuf);
    } catch (err) {
      const status = err instanceof StorageUnavailableError ? err.statusCode : 400;
      res.status(status).json({ error: (err as Error).message });
    }
  });

  // Local Project Folder File Retrieval (datasets, Vela .tflite models, firmware .bin files)
  app.get('/api/storage/object', async (req, res) => {
    try {
      const key = String(req.query.key || '');
      if (!key) {
        res.status(400).json({ error: 'Missing key query parameter' });
        return;
      }
      const item = await getObject(key);
      if (!item) {
        res.status(404).json({ error: 'Object not found' });
        return;
      }
      res.setHeader('Content-Type', item.contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(item.buffer);
    } catch (err) {
      const status = err instanceof StorageUnavailableError ? err.statusCode : 400;
      res.status(status).json({ error: (err as Error).message });
    }
  });

  // Arduino CLI Compilation Endpoint (XIAO ESP32S3)
  app.post('/api/firmware/compile', async (req, res) => {
    try {
      if (!isStorageReady()) {
        res.status(503).json({
          error: 'Local project storage directory is unavailable. Check folder permissions.',
        });
        return;
      }
      const { projectId, sourceIno } = req.body as {
        projectId?: string;
        sourceIno?: string;
      };
      if (!projectId || typeof sourceIno !== 'string' || !sourceIno.trim()) {
        res.status(400).json({ error: 'projectId and sourceIno are required' });
        return;
      }
      if (Buffer.byteLength(sourceIno, 'utf8') > MAX_SOURCE_INO_BYTES) {
        res.status(413).json({ error: 'Sketch sourceIno exceeds 512 KB limit' });
        return;
      }
      assertSafeId(projectId, 'project id');

      const buildId = `bld_${crypto.randomBytes(6).toString('hex')}`;
      const record: FirmwareBuildRecord = {
        id: buildId,
        projectId,
        sourceIno,
        status: 'compiling',
        bootloaderKey: null,
        partitionsKey: null,
        appBinKey: null,
        compilerLog: '',
        createdAt: new Date().toISOString(),
      };
      await createFirmwareBuild(record);

      res.json({ buildId, channel: `build:${buildId}` });

      const channel = `build:${buildId}`;
      const logs: string[] = [];
      const pushLog = (line: string, level: 'info' | 'error' | 'success' = 'info') => {
        logs.push(line);
        broadcastSse(channel, 'log', { line, level });
      };

      void (async () => {
        const sketchDir = resolveInside(ARDUINO_WORK_ROOT, buildId);
        const sketchFolder = path.join(sketchDir, 'xiao_esp32s3_sscma_server');
        const buildOutDir = path.join(sketchDir, 'build_out');
        fs.mkdirSync(sketchFolder, { recursive: true });
        fs.mkdirSync(buildOutDir, { recursive: true });
        const inoPath = path.join(sketchFolder, 'xiao_esp32s3_sscma_server.ino');
        fs.writeFileSync(inoPath, sourceIno, 'utf8');

        const arduinoCliBin = resolveArduinoCli();

        if (!arduinoCliBin) {
          pushLog('[arduino-cli] Checking toolchain on host...', 'info');
          pushLog(
            '[arduino-cli] arduino-cli is not installed in this preview container.',
            'error',
          );
          pushLog(
            `[arduino-cli] Sketch written to ${inoPath}. Run colab_setup.sh on Google Colab to execute:`,
            'info',
          );
          pushLog(
            '  arduino-cli compile --verbose --fqbn esp32:esp32:XIAO_ESP32S3:PartitionScheme=default_8MB --output-dir build_out',
            'info',
          );
          await updateFirmwareBuild(buildId, {
            status: 'failed',
            compilerLog: logs.join('\n'),
          });
          syncFirmwareBuildFiles(projectId, buildId, logs.join('\n'), sourceIno);
          broadcastSse(channel, 'done', { status: 'failed', buildId });
          return;
        }

        const compileStartedAt = Date.now();
        const formatElapsed = (ms: number): string => {
          const totalSec = Math.max(0, Math.round(ms / 1000));
          const mins = Math.floor(totalSec / 60);
          const secs = totalSec % 60;
          return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
        };
        const isErrorLine = (line: string): boolean =>
          /\b(fatal error:|error:|undefined reference|exit status \d|compilation terminated|no such file|could not|failed)\b/i.test(
            line,
          ) && !/\b(warning:|note:)\b/i.test(line);

        const runArduinoCompile = (fqbn: string): Promise<{ code: number | null; stderrText: string }> =>
          new Promise((resolve) => {
            const stepStartedAt = Date.now();
            let lastOutputAt = Date.now();
            let emittedLines = 0;

            pushLog(`[arduino-cli] Compiling sketch (--verbose) for board ${fqbn}...`);
            const proc = spawn(
              arduinoCliBin,
              ['compile', '--verbose', '--fqbn', fqbn, '--output-dir', buildOutDir, sketchFolder],
              { shell: false },
            );
            activeChildProcs.add(proc);
            const timeoutHandle = setTimeout(() => {
              if (!settled) {
                pushLog(`[arduino-cli] Compilation timed out after ${ARDUINO_COMPILE_TIMEOUT_MS / 60000} minutes; terminating process.`, 'error');
                try {
                  proc.kill('SIGTERM');
                } catch {
                  // Ignore kill failure
                }
              }
            }, ARDUINO_COMPILE_TIMEOUT_MS);
            timeoutHandle.unref();

            const heartbeatHandle = setInterval(() => {
              if (settled) return;
              if (Date.now() - lastOutputAt >= 15_000) {
                pushLog(
                  `[arduino-cli] Still compiling... (${formatElapsed(Date.now() - stepStartedAt)} elapsed, ${emittedLines} log lines)`,
                  'info',
                );
              }
            }, 15_000);
            heartbeatHandle.unref();

            let outBuf = '';
            let errBuf = '';
            let fullErr = '';
            let settled = false;

            const flushLines = (buf: string, isStderr: boolean): string => {
              const parts = buf.split(/\r?\n/);
              const rest = parts.pop() ?? '';
              for (const line of parts) {
                if (line.trim()) {
                  emittedLines++;
                  lastOutputAt = Date.now();
                  pushLog(line, isStderr && isErrorLine(line) ? 'error' : 'info');
                }
              }
              return rest;
            };

            proc.stdout.on('data', (chunk: Buffer) => {
              outBuf = flushLines(outBuf + chunk.toString('utf8'), false);
            });
            proc.stderr.on('data', (chunk: Buffer) => {
              const str = chunk.toString('utf8');
              fullErr += str;
              errBuf = flushLines(errBuf + str, true);
            });

            proc.on('error', (spawnErr) => {
              clearTimeout(timeoutHandle);
              clearInterval(heartbeatHandle);
              activeChildProcs.delete(proc);
              if (settled) return;
              settled = true;
              log.error('arduino-cli spawn failed', { buildId, arduinoCliBin, error: spawnErr });
              pushLog(`[arduino-cli] Failed to spawn ${arduinoCliBin}: ${spawnErr.message}`, 'error');
              resolve({ code: -1, stderrText: spawnErr.message });
            });

            proc.on('close', (code) => {
              clearTimeout(timeoutHandle);
              clearInterval(heartbeatHandle);
              activeChildProcs.delete(proc);
              if (settled) return;
              settled = true;
              if (outBuf.trim()) pushLog(outBuf.trim(), 'info');
              if (errBuf.trim()) pushLog(errBuf.trim(), isErrorLine(errBuf) ? 'error' : 'info');
              pushLog(
                `[arduino-cli] Compiler exited with code ${code ?? 'unknown'} after ${formatElapsed(Date.now() - stepStartedAt)} (${emittedLines} lines).`,
                code === 0 ? 'info' : 'error',
              );
              log.info('arduino-cli finished', { buildId, fqbn, exitCode: code });
              resolve({ code, stderrText: fullErr });
            });
          });

        let compileRes = await runArduinoCompile('esp32:esp32:XIAO_ESP32S3:PartitionScheme=default_8MB');
        if (
          compileRes.code !== 0 &&
          /unknown option|partitionscheme|invalid fqbn|menu option/i.test(compileRes.stderrText)
        ) {
          pushLog('[arduino-cli] Retrying with default FQBN esp32:esp32:XIAO_ESP32S3...', 'info');
          compileRes = await runArduinoCompile('esp32:esp32:XIAO_ESP32S3');
        }

        if (compileRes.code !== 0) {
          pushLog(`[arduino-cli] Compilation failed with exit code ${compileRes.code ?? 'unknown'}`, 'error');
          if (/platform.*not found|core.*not found|unknown fqbn/i.test(compileRes.stderrText)) {
            pushLog(
              '[arduino-cli] Hint: install ESP32 core with: arduino-cli core install esp32:esp32',
              'info',
            );
          }
          if (/Seeed_Arduino_SSCMA\.h: No such file/i.test(compileRes.stderrText)) {
            pushLog(
              '[arduino-cli] Hint: install library with: arduino-cli lib install "ArduinoJson" && arduino-cli lib install "Seeed Arduino SSCMA"',
              'info',
            );
          }
          await updateFirmwareBuild(buildId, {
            status: 'failed',
            compilerLog: logs.join('\n'),
          });
          syncFirmwareBuildFiles(projectId, buildId, logs.join('\n'), sourceIno);
          broadcastSse(channel, 'done', { status: 'failed', buildId });
          return;
        }

        const outFiles = fs.existsSync(buildOutDir) ? fs.readdirSync(buildOutDir) : [];
        const pickOutFile = (preferredName: string, matchFn: (name: string) => boolean): string | null => {
          const preferredPath = path.join(buildOutDir, preferredName);
          if (fs.existsSync(preferredPath)) return preferredPath;
          const found = outFiles.find(matchFn);
          return found ? path.join(buildOutDir, found) : null;
        };

        const bootFile = pickOutFile('xiao_esp32s3_sscma_server.ino.bootloader.bin', (n) =>
          n.endsWith('.bootloader.bin'),
        );
        const partFile = pickOutFile('xiao_esp32s3_sscma_server.ino.partitions.bin', (n) =>
          n.endsWith('.partitions.bin'),
        );
        const appFile = pickOutFile(
          'xiao_esp32s3_sscma_server.ino.bin',
          (n) =>
            n.endsWith('.bin') &&
            !n.endsWith('.bootloader.bin') &&
            !n.endsWith('.partitions.bin') &&
            !n.endsWith('.merged.bin'),
        );

        if (!appFile) {
          pushLog(
            '[arduino-cli] Compilation exited 0, but no compiled .ino.bin firmware artifact was generated.',
            'error',
          );
          await updateFirmwareBuild(buildId, {
            status: 'failed',
            compilerLog: logs.join('\n'),
          });
          broadcastSse(channel, 'done', { status: 'failed', buildId });
          return;
        }

        const appBuf = fs.readFileSync(appFile);
        if (appBuf.byteLength === 0) {
          pushLog('[arduino-cli] Compiled sketch.ino.bin artifact is empty (0 bytes).', 'error');
          await updateFirmwareBuild(buildId, {
            status: 'failed',
            compilerLog: logs.join('\n'),
          });
          broadcastSse(channel, 'done', { status: 'failed', buildId });
          return;
        }

        let bootKey: string | null = null;
        let partKey: string | null = null;
        const appSize = appBuf.byteLength;

        if (bootFile) {
          bootKey = await putObject(
            `${projectId}/firmware/builds/${buildId}/bootloader.bin`,
            fs.readFileSync(bootFile),
            'application/octet-stream',
          );
        }
        if (partFile) {
          partKey = await putObject(
            `${projectId}/firmware/builds/${buildId}/partitions.bin`,
            fs.readFileSync(partFile),
            'application/octet-stream',
          );
        }
        const appKey = await putObject(
          `${projectId}/firmware/builds/${buildId}/sketch.ino.bin`,
          appBuf,
          'application/octet-stream',
        );

        pushLog(
          `[arduino-cli] Build successful in ${formatElapsed(Date.now() - compileStartedAt)}! sketch.ino.bin (${appSize} bytes) saved to ${appKey} for WebSerial esptool-js flash.`,
          'success',
        );
        await updateFirmwareBuild(buildId, {
          status: 'succeeded',
          bootloaderKey: bootKey,
          partitionsKey: partKey,
          appBinKey: appKey,
          flashSizeBytes: appSize,
          compilerLog: logs.join('\n'),
        });
        syncFirmwareBuildFiles(projectId, buildId, logs.join('\n'), sourceIno);
        broadcastSse(channel, 'done', {
          status: 'succeeded',
          buildId,
          bootloaderKey: bootKey,
          partitionsKey: partKey,
          appBinKey: appKey,
          flashSizeBytes: appSize,
        });
      })().catch(async (asyncErr) => {
        const msg = `[arduino-cli] Unexpected internal build error: ${(asyncErr as Error).message}`;
        pushLog(msg, 'error');
        await updateFirmwareBuild(buildId, {
          status: 'failed',
          compilerLog: logs.join('\n'),
        }).catch(() => {});
        broadcastSse(channel, 'done', { status: 'failed', buildId });
      });
    } catch (err) {
      if (!res.headersSent) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  });

  app.get('/api/projects/:projectId/builds', async (req, res) => {
    try {
      const projectId = assertSafeId(req.params.projectId, 'project id');
      const builds = await listFirmwareBuildsByProject(projectId);
      res.json({ builds });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/firmware/builds/:buildId', async (req, res) => {
    try {
      const buildId = assertSafeId(req.params.buildId, 'build id');
      const build = await getFirmwareBuild(buildId);
      if (!build) {
        res.status(404).json({ error: 'Build not found' });
        return;
      }
      res.json({ build });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // SSCMA Training & Ethos-U55 Vela Compilation
  app.post('/api/training/start', async (req, res) => {
    try {
      if (!isStorageReady()) {
        res.status(503).json({
          error: 'Local project storage directory is unavailable. Check folder permissions.',
        });
        return;
      }
      const { projectId, datasetId, modelArch, hyperparams } = req.body as {
        projectId?: string;
        datasetId?: string;
        modelArch?: TrainingJobRecord['modelArch'];
        hyperparams?: TrainingHyperparams;
      };
      if (!projectId || !datasetId || !modelArch || !hyperparams) {
        res.status(400).json({ error: 'Missing required training parameters' });
        return;
      }
      assertSafeId(projectId, 'project id');
      assertSafeId(datasetId, 'dataset id');
      if (!['swift_yolo_tiny', 'swift_yolo_240', 'fomo_mobilenetv2'].includes(modelArch)) {
        res.status(400).json({ error: `Unsupported model architecture: ${modelArch}` });
        return;
      }
      const epochs = Number(hyperparams.epochs);
      const batchSize = Number(hyperparams.batchSize);
      const inputSize = Number(hyperparams.inputSize);
      const learningRate = Number(hyperparams.learningRate);
      const pruneSparsity = Number(hyperparams.pruneSparsity ?? 0);
      if (
        !Number.isFinite(epochs) || epochs < 1 || epochs > 500 ||
        !Number.isFinite(batchSize) || batchSize < 1 || batchSize > 128 ||
        ![96, 192, 240].includes(inputSize) ||
        !Number.isFinite(learningRate) || learningRate <= 0 || learningRate > 1 ||
        !Number.isFinite(pruneSparsity) || pruneSparsity < 0 || pruneSparsity > 0.9
      ) {
        res.status(400).json({ error: 'Invalid training hyperparameter bounds' });
        return;
      }

      const datasets = await listDatasetsByProject(projectId);
      const dataset = datasets.find((d) => d.id === datasetId);
      if (!dataset) {
        res.status(404).json({ error: 'Dataset not found' });
        return;
      }
      if (!dataset.samples || dataset.samples.length === 0) {
        res.status(400).json({ error: 'Dataset has no captured or uploaded samples yet' });
        return;
      }
      const annotatedCount = dataset.samples.filter(
        (s) => Array.isArray(s.yoloAnnotations) && s.yoloAnnotations.length > 0,
      ).length;
      if (annotatedCount === 0) {
        res.status(400).json({
          error:
            'No bounding box annotations found. Annotate at least 1 sample in Step 1 before training.',
        });
        return;
      }

      const jobId = `job_${crypto.randomBytes(6).toString('hex')}`;
      const job: TrainingJobRecord = {
        id: jobId,
        projectId,
        datasetId,
        modelArch,
        hyperparams,
        status: 'running',
        currentEpoch: 0,
        metrics: {
          history: [],
          latestMap50: 0,
          latestLoss: 0,
          npuSramKb: 0,
          modelSizeKb: 0,
          estimatedLatencyMs: 0,
          velaOptimized: false,
        },
        tfliteVelaKey: null,
        classNames: [...dataset.classNames],
        logs: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await createTrainingJob(job);

      res.json({ jobId, channel: `train:${jobId}` });

      const channel = `train:${jobId}`;
      const datasetSamples = dataset.samples;
      void (async () => {
        const runDir = resolveInside(TRAINING_WORK_ROOT, jobId);
        const rawImgsDir = path.join(runDir, 'raw_images');
        fs.mkdirSync(rawImgsDir, { recursive: true });

        const ml = inspectTrainingToolchain();
        const { sscmaDir, hasSscma, hasVela, pythonBin, missing } = ml;

        if (!pythonBin || !hasSscma || !hasVela) {
          const setupHint = IS_WINDOWS
            ? 'Run `powershell -ExecutionPolicy Bypass -File .\\setup-windows.ps1` (without -SkipML and confirm Step 6), or set SSCMA_DIR / SSCMA_PYTHON in .env and restart the server.'
            : process.platform === 'darwin'
              ? 'Install Python 3.10–3.12, clone Seeed-Studio/ModelAssistant to .tools/ModelAssistant, install requirements + ethos-u-vela in .venv-sscma (or set SSCMA_DIR / SSCMA_PYTHON in .env), and restart the server.'
              : 'If running locally on Linux/Colab, run `./colab_setup.sh --setup-only` (or set SSCMA_DIR / SSCMA_PYTHON in .env and restart). If you opened a cloud preview URL, switch to your local server URL (e.g. http://localhost:3000).';
          const statusLines = [
            `[INFO] Local training toolchain incomplete on host (${process.platform}). Missing: ${missing.join(', ')}.`,
            `[INFO] Server roots: cwd=${process.cwd()} | appRoot=${APP_ROOT}`,
            `[INFO] Python: ${pythonBin ? `OK (${pythonBin})` : 'MISSING (checked SSCMA_PYTHON, .venv-sscma, .venv, venv, PATH)'}`,
            `[INFO] ModelAssistant: ${hasSscma ? `OK (${sscmaDir})` : `MISSING tools/train.py (checked ${ml.checkedSscmaDirs.join(', ')})`}`,
            `[INFO] ethos-u-vela: ${hasVela ? 'OK' : 'MISSING (checked .venv-sscma, .venv, venv, PATH, python -c "import ethosu.vela")'}`,
            `[INFO] Next step: ${setupHint}`,
          ];
          log.warn('Training toolchain missing on host', {
            jobId,
            platform: process.platform,
            cwd: process.cwd(),
            appRoot: APP_ROOT,
            pythonBin,
            hasSscma,
            hasVela,
            sscmaDir,
            missing,
          });
          job.logs.push(...statusLines);
          job.status = 'failed';
          await updateTrainingJob(jobId, { status: 'failed', logs: job.logs });
          for (const line of statusLines) {
            broadcastSse(channel, 'log', { line, level: 'error' });
          }
          broadcastSse(channel, 'done', { status: 'failed', jobId });
          return;
        }

        // Materialize dataset images from local project folder for Python worker
        const manifestSamples = [];
        for (const s of datasetSamples) {
          const obj = await getObject(s.imageKey);
          if (!obj) continue;
          const localPath = path.join(rawImgsDir, `${s.id}_${path.basename(s.filename)}`);
          fs.writeFileSync(localPath, obj.buffer);
          manifestSamples.push({
            id: s.id,
            localImagePath: localPath,
            split: s.split,
            yoloAnnotations: s.yoloAnnotations,
          });
        }

        if (manifestSamples.length === 0) {
          const msg = '[ERROR] None of the annotated sample image files could be found in the project folder.';
          job.logs.push(msg);
          job.status = 'failed';
          await updateTrainingJob(jobId, { status: 'failed', logs: job.logs });
          broadcastSse(channel, 'log', { line: msg, level: 'error' });
          broadcastSse(channel, 'done', { status: 'failed', jobId });
          return;
        }

        const manifestPath = path.join(runDir, 'manifest.json');
        fs.writeFileSync(
          manifestPath,
          JSON.stringify({ classNames: dataset.classNames, samples: manifestSamples }, null, 2),
          'utf8',
        );

        const workerScript = resolveWorkerScript();
        if (!workerScript) {
          const msg = `[ERROR] Training worker script server/workers/train_sscma.py not found (cwd=${process.cwd()}, appRoot=${APP_ROOT}).`;
          log.error('Training worker script missing', { jobId, cwd: process.cwd(), appRoot: APP_ROOT });
          job.logs.push(msg);
          job.status = 'failed';
          await updateTrainingJob(jobId, { status: 'failed', logs: job.logs });
          broadcastSse(channel, 'log', { line: msg, level: 'error' });
          broadcastSse(channel, 'done', { status: 'failed', jobId });
          return;
        }
        const workerArgs = [
          workerScript,
          '--manifest',
          manifestPath,
          '--work-dir',
          runDir,
          '--sscma-dir',
          sscmaDir,
          '--arch',
          modelArch,
          '--epochs',
          String(hyperparams.epochs),
          '--batch-size',
          String(hyperparams.batchSize),
          '--imgsz',
          String(hyperparams.inputSize),
          '--lr',
          String(hyperparams.learningRate),
          '--prune-sparsity',
          String(hyperparams.pruneSparsity ?? 0),
        ];
        if (hyperparams.int8Quantize) {
          workerArgs.push('--int8');
        }
        if (hyperparams.augmentFlip === false) {
          workerArgs.push('--no-augment-flip');
        }
        if (hyperparams.augmentMosaic === false) {
          workerArgs.push('--no-augment-mosaic');
        }

        const venvBinDir = path.dirname(pythonBin);
        const venvRoot = path.dirname(venvBinDir);
        const hasPyVenvCfg = fs.existsSync(path.join(venvRoot, 'pyvenv.cfg'));
        const workerEnv: NodeJS.ProcessEnv = {
          ...process.env,
          PYTHONUNBUFFERED: '1',
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
          MPLBACKEND: 'Agg',
          ...(hasPyVenvCfg ? { VIRTUAL_ENV: venvRoot } : {}),
          PATH: venvBinDir !== '.' ? `${venvBinDir}${path.delimiter}${process.env.PATH || ''}` : process.env.PATH,
        };
        const proc = spawn(pythonBin, workerArgs, { shell: false, env: workerEnv });
        activeChildProcs.add(proc);
        log.info('Spawned SSCMA training worker', { jobId, pythonBin, modelArch, epochs: hyperparams.epochs });

        let stdoutBuf = '';
        let stdoutQueue: Promise<void> = Promise.resolve();
        let doneEmitted = false;

        const handleWorkerLine = async (raw: string) => {
          if (!raw.trim()) return;
          let evt: {
            event: string;
            message?: string;
            epoch?: number;
            loss?: number | null;
            boxLoss?: number | null;
            clsLoss?: number | null;
            map50?: number | null;
            map5095?: number | null;
            status?: TrainingJobRecord['status'];
            velaTflitePath?: string;
            sramKb?: number | null;
            latencyMs?: number | null;
            modelSizeKb?: number;
            velaOptimized?: boolean;
          } | null = null;

          try {
            evt = JSON.parse(raw);
          } catch {
            job.logs.push(raw);
            broadcastSse(channel, 'log', { line: raw, level: 'info' });
            return;
          }

          if (!evt || typeof evt.event !== 'string') return;

          if (evt.event === 'log' && evt.message) {
            job.logs.push(evt.message);
            broadcastSse(channel, 'log', { line: evt.message, level: 'info' });
          } else if (evt.event === 'metric') {
            const ep = evt.epoch ?? job.currentEpoch;
            job.currentEpoch = ep;
            const loss = evt.loss ?? job.metrics.latestLoss;
            const map50 = evt.map50 ?? job.metrics.latestMap50;
            job.metrics.latestLoss = loss;
            job.metrics.latestMap50 = map50;
            job.metrics.history.push({
              epoch: ep,
              loss,
              boxLoss: evt.boxLoss ?? null,
              clsLoss: evt.clsLoss ?? null,
              map50,
              map5095: evt.map5095 ?? null,
            });
            broadcastSse(channel, 'metric', {
              epoch: ep,
              metrics: job.metrics,
            });
            await updateTrainingJob(jobId, {
              currentEpoch: ep,
              metrics: job.metrics,
              logs: job.logs.slice(-200),
            });
          } else if (evt.event === 'status' && evt.status) {
            job.status = evt.status;
            broadcastSse(channel, 'status', { status: evt.status });
            await updateTrainingJob(jobId, { status: evt.status });
          } else if (evt.event === 'completed' && evt.velaTflitePath) {
            try {
              const buf = fs.readFileSync(evt.velaTflitePath);
              const isVela = evt.velaOptimized ?? true;
              const modelKey = `${projectId}/models/${jobId}/${isVela ? 'model_int8_vela.tflite' : 'model_float32.tflite'}`;
              await putObject(modelKey, buf, 'application/octet-stream');
              job.status = 'completed';
              job.tfliteVelaKey = modelKey;
              job.metrics.npuSramKb = evt.sramKb ?? 0;
              job.metrics.modelSizeKb = evt.modelSizeKb ?? Math.round(buf.byteLength / 1024);
              job.metrics.estimatedLatencyMs = evt.latencyMs ?? 0;
              job.metrics.velaOptimized = isVela;
              await updateTrainingJob(jobId, {
                status: 'completed',
                tfliteVelaKey: modelKey,
                metrics: job.metrics,
                logs: job.logs.slice(-200),
              });
              syncTrainingJobFiles(job);
              doneEmitted = true;
              broadcastSse(channel, 'done', {
                status: 'completed',
                jobId,
                modelKey,
                metrics: job.metrics,
              });
            } catch (artifactErr) {
              const msg = `[ERROR] Failed to persist trained model artifact (${evt.velaTflitePath}): ${(artifactErr as Error).message}`;
              job.logs.push(msg);
              job.status = 'failed';
              broadcastSse(channel, 'log', { line: msg, level: 'error' });
            }
          } else if (evt.event === 'error' && evt.message) {
            const msg = `[ERROR] ${evt.message}`;
            job.logs.push(msg);
            broadcastSse(channel, 'log', { line: msg, level: 'error' });
          }
        };

        const enqueueLines = (lines: string[]) => {
          stdoutQueue = stdoutQueue
            .then(async () => {
              for (const line of lines) {
                await handleWorkerLine(line);
              }
            })
            .catch((qErr) => {
              const msg = `[ERROR] Worker stream processing error: ${(qErr as Error).message}`;
              job.logs.push(msg);
              broadcastSse(channel, 'log', { line: msg, level: 'error' });
            });
        };

        proc.stdout.on('data', (chunk: Buffer) => {
          stdoutBuf += chunk.toString('utf8');
          const lines = stdoutBuf.split('\n');
          stdoutBuf = lines.pop() || '';
          enqueueLines(lines);
        });

        proc.stdout.on('end', () => {
          if (stdoutBuf.trim()) {
            const tail = stdoutBuf;
            stdoutBuf = '';
            enqueueLines([tail]);
          }
        });

        proc.stderr.on('data', (chunk: Buffer) => {
          for (const line of chunk.toString('utf8').split(/\r?\n/).filter(Boolean)) {
            job.logs.push(line);
            broadcastSse(channel, 'log', { line, level: 'error' });
          }
        });

        proc.on('error', async (spawnErr) => {
          activeChildProcs.delete(proc);
          log.error('Failed to spawn training worker', { jobId, pythonBin, error: spawnErr });
          const msg = `[ERROR] Failed to spawn training worker (${pythonBin}): ${spawnErr.message}`;
          job.logs.push(msg);
          job.status = 'failed';
          await updateTrainingJob(jobId, { status: 'failed', logs: job.logs.slice(-200) });
          broadcastSse(channel, 'log', { line: msg, level: 'error' });
          if (!doneEmitted) {
            doneEmitted = true;
            broadcastSse(channel, 'done', { status: 'failed', jobId });
          }
        });

        proc.on('close', async (code) => {
          activeChildProcs.delete(proc);
          log.info('Training worker closed', { jobId, exitCode: code, finalStatus: job.status });
          await stdoutQueue;
          if (job.status !== 'completed') {
            if (code === 0) {
              const msg = `[ERROR] Worker exited (code 0) without producing a completed model artifact.`;
              job.logs.push(msg);
              broadcastSse(channel, 'log', { line: msg, level: 'error' });
            } else {
              const msg = `[ERROR] Training worker exited with status code ${code ?? 'unknown'}. See logs above or .data/training_runs/${jobId}/error_trace.log.`;
              job.logs.push(msg);
              broadcastSse(channel, 'log', { line: msg, level: 'error' });
            }
            job.status = 'failed';
            await updateTrainingJob(jobId, { status: 'failed', logs: job.logs.slice(-200) });
            syncTrainingJobFiles(job);
            if (!doneEmitted) {
              doneEmitted = true;
              broadcastSse(channel, 'done', { status: 'failed', jobId });
            }
          } else if (!doneEmitted) {
            doneEmitted = true;
            broadcastSse(channel, 'done', {
              status: 'completed',
              jobId,
              modelKey: job.tfliteVelaKey,
              metrics: job.metrics,
            });
          }
        });
      })().catch(async (asyncErr) => {
        const msg = `[ERROR] Unexpected training orchestration failure: ${(asyncErr as Error).message}`;
        job.logs.push(msg);
        job.status = 'failed';
        await updateTrainingJob(jobId, { status: 'failed', logs: job.logs.slice(-200) }).catch(() => {});
        broadcastSse(channel, 'log', { line: msg, level: 'error' });
        broadcastSse(channel, 'done', { status: 'failed', jobId });
      });
    } catch (err) {
      if (!res.headersSent) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  });

  app.get('/api/projects/:projectId/training-jobs', async (req, res) => {
    try {
      const projectId = assertSafeId(req.params.projectId, 'project id');
      const jobs = await listTrainingJobsByProject(projectId);
      res.json({ jobs });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/training/jobs/:jobId', async (req, res) => {
    try {
      const jobId = assertSafeId(req.params.jobId, 'job id');
      const job = await getTrainingJob(jobId);
      if (!job) {
        res.status(404).json({ error: 'Training job not found' });
        return;
      }
      res.json({ job });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Separate Model Training Workspaces (workspace_models/<task_type>/<project_slug>/)
  app.get('/api/model-workspaces', (_req, res) => {
    const requestId = getRequestId(res);
    try {
      const workspaces = listModelWorkspaces();
      res.json({
        rootPath: getWorkspaceModelsRootDisplay(),
        workspaces,
        requestId,
      });
    } catch (err) {
      log.error('Failed to list model workspaces', { requestId, error: err });
      res.status(500).json({ error: (err as Error).message, requestId });
    }
  });

  app.post('/api/model-workspaces/save', async (req, res) => {
    const requestId = getRequestId(res);
    try {
      const body = (req.body ?? {}) as {
        projectId?: string;
        taskType?: string;
        projectName?: string;
        projectSlug?: string;
        description?: string;
        modelArch?: TrainingJobRecord['modelArch'];
        hyperparams?: TrainingHyperparams;
      };
      const projectId = assertSafeId(String(body.projectId || 'proj_grove_vision_default'), 'project id');
      const projectName = String(body.projectName || '').trim();
      if (!projectName) {
        res.status(400).json({ error: 'Model project name is required.', requestId });
        return;
      }

      const existingJobs = await listTrainingJobsByProject(projectId);
      const hasActiveJob = existingJobs.some(
        (j) => j.status === 'queued' || j.status === 'running' || j.status === 'compiling_vela',
      );
      if (hasActiveJob) {
        res.status(409).json({
          error: 'Wait for the active training job to finish before saving the model workspace.',
          requestId,
        });
        return;
      }

      const datasets = await listDatasetsByProject(projectId);
      const activeDataset: DatasetRecord = datasets[0] ?? {
        id: `ds_${crypto.randomBytes(6).toString('hex')}`,
        projectId,
        name: projectName,
        classNames: ['Object'],
        createdAt: new Date().toISOString(),
        samples: [],
      };

      const modelArch: TrainingJobRecord['modelArch'] =
        body.modelArch === 'swift_yolo_240' || body.modelArch === 'fomo_mobilenetv2'
          ? body.modelArch
          : 'swift_yolo_tiny';

      const result = await saveModelWorkspace({
        taskType: String(body.taskType || 'object_detections'),
        projectName,
        projectSlug: body.projectSlug,
        description: body.description,
        modelArch,
        hyperparams: body.hyperparams ?? DEFAULT_HYPERPARAMS,
        dataset: activeDataset,
        jobs: existingJobs,
        readStorageObject: getObject,
      });

      res.json({
        workspace: result.workspace,
        warnings: result.warnings,
        rootPath: getWorkspaceModelsRootDisplay(),
        requestId,
      });
    } catch (err) {
      log.error('Failed to save model workspace', { requestId, error: err });
      res.status(400).json({ error: (err as Error).message, requestId });
    }
  });

  app.post('/api/model-workspaces/load', async (req, res) => {
    const requestId = getRequestId(res);
    try {
      const body = (req.body ?? {}) as {
        projectId?: string;
        taskType?: string;
        projectSlug?: string;
      };
      const projectId = assertSafeId(String(body.projectId || 'proj_grove_vision_default'), 'project id');
      const taskType = String(body.taskType || '').trim();
      const projectSlug = String(body.projectSlug || '').trim();
      if (!taskType || !projectSlug) {
        res.status(400).json({ error: 'taskType and projectSlug are required.', requestId });
        return;
      }

      const existingJobs = await listTrainingJobsByProject(projectId);
      const hasActiveJob = existingJobs.some(
        (j) => j.status === 'queued' || j.status === 'running' || j.status === 'compiling_vela',
      );
      if (hasActiveJob) {
        res.status(409).json({
          error: 'Wait for the active training job to finish before switching model workspaces.',
          requestId,
        });
        return;
      }

      const loaded = readModelWorkspace(taskType, projectSlug);
      const warnings = [...loaded.warnings];
      const nextDatasetId = `ds_${crypto.randomBytes(6).toString('hex')}`;
      const nowIso = new Date().toISOString();

      // Stage new images into active storage first so failures never corrupt existing SQLite state
      const stagedSamples: DatasetSampleRecord[] = [];
      for (const s of loaded.dataset.samples) {
        const imgBuf = readContainedWorkspaceFile(loaded.projectDir, 'dataset', 'images', path.basename(s.imageFile));
        if (!imgBuf) {
          warnings.push(`Missing saved image "${s.imageFile}" (skipped on load).`);
          continue;
        }
        const safeSampleId = SAFE_ID_RE.test(s.id) ? s.id : `smp_${crypto.randomBytes(6).toString('hex')}`;
        const safeOrigName = path.basename(s.filename || s.imageFile).replace(/[^a-zA-Z0-9._-]/g, '_') || 'sample.jpg';
        const imageKey = `${projectId}/datasets/${nextDatasetId}/${safeSampleId}_${safeOrigName}`;
        const ext = path.extname(safeOrigName).toLowerCase();
        const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        await putObject(imageKey, imgBuf, mime);

        // Ensure sample id won't collide across repeated reloads if already used elsewhere
        const uniqueSampleId = `smp_${crypto.randomBytes(6).toString('hex')}`;
        stagedSamples.push({
          id: uniqueSampleId,
          datasetId: nextDatasetId,
          projectId,
          filename: s.filename || safeOrigName,
          imageKey,
          imageUrl: `/api/storage/object?key=${encodeURIComponent(imageKey)}`,
          width: s.width || 240,
          height: s.height || 240,
          split: s.split === 'val' ? 'val' : 'train',
          yoloAnnotations: Array.isArray(s.yoloAnnotations) ? s.yoloAnnotations : [],
          createdAt: s.createdAt || nowIso,
        });
      }

      const stagedJobs: TrainingJobRecord[] = [];
      for (const j of loaded.jobs) {
        const nextJobId = `job_${crypto.randomBytes(6).toString('hex')}`;
        let tfliteVelaKey: string | null = null;
        if (j.modelFile) {
          const modelBuf = readContainedWorkspaceFile(loaded.projectDir, 'models', path.basename(j.modelFile));
          if (modelBuf) {
            const safeModelFile = path.basename(j.modelFile).replace(/[^a-zA-Z0-9._-]/g, '_') || 'model_int8_vela.tflite';
            tfliteVelaKey = `${projectId}/models/${nextJobId}/${safeModelFile}`;
            await putObject(tfliteVelaKey, modelBuf, 'application/octet-stream');
          } else {
            warnings.push(`Saved model binary "${j.modelFile}" not found (metadata loaded).`);
          }
        }
        stagedJobs.push({
          id: nextJobId,
          projectId,
          datasetId: nextDatasetId,
          modelArch: j.modelArch,
          hyperparams: j.hyperparams,
          status: j.status,
          currentEpoch: j.currentEpoch,
          metrics: j.metrics,
          tfliteVelaKey,
          classNames: j.classNames,
          logs: loaded.jobLogs[j.id] ?? [],
          createdAt: j.createdAt || nowIso,
          updatedAt: j.updatedAt || nowIso,
        });
      }

      const nextDataset: DatasetRecord = {
        id: nextDatasetId,
        projectId,
        name: loaded.dataset.name || loaded.manifest.projectName,
        classNames:
          loaded.dataset.classNames.length > 0
            ? [...loaded.dataset.classNames]
            : ['Object'],
        createdAt: loaded.dataset.createdAt || nowIso,
        samples: stagedSamples,
      };

      const { previousImageKeys, previousModelKeys } = await replaceProjectMlState(
        projectId,
        nextDataset,
        stagedSamples,
        stagedJobs,
      );

      syncDatasetManifest(nextDataset);
      for (const job of stagedJobs) {
        syncTrainingJobFiles(job);
      }

      // Best-effort cleanup of superseded sample/model files
      for (const oldKey of [...previousImageKeys, ...previousModelKeys]) {
        await deleteObject(oldKey).catch(() => {});
      }

      res.json({
        workspace: {
          taskType: loaded.manifest.taskType,
          projectSlug: loaded.manifest.projectSlug,
          projectName: loaded.manifest.projectName,
          relativePath: `workspace_models/${loaded.manifest.taskType}/${loaded.manifest.projectSlug}`,
          updatedAt: loaded.manifest.updatedAt,
        },
        dataset: nextDataset,
        jobs: stagedJobs,
        modelArch: loaded.config.modelArch,
        hyperparams: loaded.config.hyperparams,
        warnings,
        requestId,
      });
    } catch (err) {
      log.error('Failed to load model workspace', { requestId, error: err });
      const msg = (err as Error).message || 'Failed to load model workspace';
      res.status(msg.includes('does not exist') ? 404 : 400).json({ error: msg, requestId });
    }
  });

  app.post('/api/model-workspaces/new', async (req, res) => {
    const requestId = getRequestId(res);
    try {
      const body = (req.body ?? {}) as {
        projectId?: string;
        datasetName?: string;
        classNames?: string[];
      };
      const projectId = assertSafeId(String(body.projectId || 'proj_grove_vision_default'), 'project id');
      const existingJobs = await listTrainingJobsByProject(projectId);
      const hasActiveJob = existingJobs.some(
        (j) => j.status === 'queued' || j.status === 'running' || j.status === 'compiling_vela',
      );
      if (hasActiveJob) {
        res.status(409).json({
          error: 'Wait for the active training job to finish before creating a new blank model project.',
          requestId,
        });
        return;
      }

      const rawClasses = Array.isArray(body.classNames)
        ? body.classNames.map((c) => String(c).trim()).filter(Boolean)
        : [];
      const classNames = rawClasses.length > 0 ? [...new Set(rawClasses)] : ['Object'];
      const nextDatasetId = `ds_${crypto.randomBytes(6).toString('hex')}`;
      const nextDataset: DatasetRecord = {
        id: nextDatasetId,
        projectId,
        name: String(body.datasetName || 'Untitled Model Dataset').trim().slice(0, 100),
        classNames,
        createdAt: new Date().toISOString(),
        samples: [],
      };

      const { previousImageKeys, previousModelKeys } = await replaceProjectMlState(
        projectId,
        nextDataset,
        [],
        [],
      );
      syncDatasetManifest(nextDataset);
      for (const oldKey of [...previousImageKeys, ...previousModelKeys]) {
        await deleteObject(oldKey).catch(() => {});
      }

      res.json({ dataset: nextDataset, jobs: [], requestId });
    } catch (err) {
      log.error('Failed to reset active ML workspace', { requestId, error: err });
      res.status(400).json({ error: (err as Error).message, requestId });
    }
  });

  app.delete('/api/model-workspaces/:taskType/:projectSlug', (req, res) => {
    const requestId = getRequestId(res);
    try {
      const taskType = slugifyWorkspaceSegment(req.params.taskType, '');
      const projectSlug = slugifyWorkspaceSegment(req.params.projectSlug, '');
      if (!taskType || !projectSlug) {
        res.status(400).json({ error: 'Invalid taskType or projectSlug.', requestId });
        return;
      }
      const deleted = deleteModelWorkspace(taskType, projectSlug);
      if (!deleted) {
        res.status(404).json({ error: 'Model workspace not found.', requestId });
        return;
      }
      res.json({ ok: true, deleted: true, requestId });
    } catch (err) {
      log.error('Failed to delete model workspace', { requestId, error: err });
      res.status(400).json({ error: (err as Error).message, requestId });
    }
  });

  // AI Assistant endpoint (Server-side Gemini Interactions API)
  const MAX_AI_PROMPT_CHARS = 8000;
  app.post('/api/ai/assist', async (req, res) => {
    const requestId = getRequestId(res);
    const startMs = Date.now();
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        prompt?: unknown;
        currentIno?: unknown;
        hardwareSummary?: unknown;
        knowledgeGraph?: unknown;
        history?: unknown;
      };
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) {
        res.status(400).json({ error: 'Prompt is required', requestId });
        return;
      }
      if (prompt.length > MAX_AI_PROMPT_CHARS) {
        res.status(413).json({
          error: `Prompt exceeds maximum length (${MAX_AI_PROMPT_CHARS} characters).`,
          requestId,
        });
        return;
      }
      const safeHistory = Array.isArray(body.history)
        ? body.history
            .filter(
              (h): h is { role: 'user' | 'assistant'; text: string } =>
                Boolean(h) &&
                typeof h === 'object' &&
                ((h as { role?: unknown }).role === 'user' ||
                  (h as { role?: unknown }).role === 'assistant') &&
                typeof (h as { text?: unknown }).text === 'string' &&
                String((h as { text?: unknown }).text).trim().length > 0,
            )
            .slice(-10)
            .map((h) => ({ role: h.role, text: h.text.slice(0, 1200) }))
        : undefined;
      const safeKnowledgeGraph =
        body.knowledgeGraph &&
        typeof body.knowledgeGraph === 'object' &&
        !Array.isArray(body.knowledgeGraph)
          ? (body.knowledgeGraph as Record<string, unknown>)
          : undefined;
      const result = await askVisionStudioAssistant({
        prompt,
        currentIno: typeof body.currentIno === 'string' ? body.currentIno : undefined,
        hardwareSummary: typeof body.hardwareSummary === 'string' ? body.hardwareSummary : undefined,
        knowledgeGraph: safeKnowledgeGraph,
        history: safeHistory,
        requestId,
      });
      log.info('AI assist route succeeded', {
        requestId,
        durationMs: Date.now() - startMs,
        hasGraph: Boolean(safeKnowledgeGraph),
        historyTurns: safeHistory?.length ?? 0,
      });
      res.json(result);
    } catch (err) {
      const msg = (err as Error).message || 'AI Assistant request failed.';
      const status = msg.includes('timed out')
        ? 504
        : msg.includes('GEMINI_API_KEY')
          ? 503
          : 500;
      log.error('AI assist route failed', {
        requestId,
        status,
        durationMs: Date.now() - startMs,
        error: err,
      });
      res.status(status).json({ error: msg, requestId });
    }
  });

  // Multi-step AI Agent loop endpoint (Interactions API function calling)
  app.post('/api/ai/agent/step', async (req, res) => {
    const requestId = getRequestId(res);
    const startMs = Date.now();
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        prompt?: unknown;
        previousInteractionId?: unknown;
        toolResults?: unknown;
        initialContext?: unknown;
      };
      const previousInteractionId =
        typeof body.previousInteractionId === 'string' && body.previousInteractionId.trim()
          ? body.previousInteractionId.trim()
          : undefined;
      if (previousInteractionId && previousInteractionId.length > 256) {
        res.status(400).json({ error: 'Invalid previousInteractionId.', requestId });
        return;
      }
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';

      const safeToolResults: AgentToolResultInput[] | undefined = Array.isArray(body.toolResults)
        ? body.toolResults
            .filter(
              (tr): tr is { call_id: string; name: string; result: string; is_error?: boolean } =>
                Boolean(tr) &&
                typeof tr === 'object' &&
                typeof (tr as { call_id?: unknown }).call_id === 'string' &&
                String((tr as { call_id?: unknown }).call_id).length <= 256 &&
                typeof (tr as { name?: unknown }).name === 'string' &&
                AGENT_TOOL_NAMES.has(String((tr as { name?: unknown }).name)) &&
                typeof (tr as { result?: unknown }).result === 'string',
            )
            .slice(0, 12)
            .map((tr) => ({
              call_id: tr.call_id,
              name: tr.name,
              result: tr.result.slice(0, 24000),
              ...(tr.is_error ? { is_error: true } : {}),
            }))
        : undefined;

      if (!previousInteractionId && !prompt) {
        res.status(400).json({ error: 'Prompt is required to start an agent run.', requestId });
        return;
      }
      if (prompt.length > MAX_AI_PROMPT_CHARS) {
        res.status(413).json({
          error: `Prompt exceeds maximum length (${MAX_AI_PROMPT_CHARS} characters).`,
          requestId,
        });
        return;
      }
      if (previousInteractionId && (!safeToolResults || safeToolResults.length === 0)) {
        res.status(400).json({ error: 'toolResults are required when continuing an agent interaction.', requestId });
        return;
      }

      const rawCtx =
        body.initialContext && typeof body.initialContext === 'object' && !Array.isArray(body.initialContext)
          ? (body.initialContext as Record<string, unknown>)
          : undefined;
      const initialContext = rawCtx
        ? {
            hardwareSummary: typeof rawCtx.hardwareSummary === 'string' ? rawCtx.hardwareSummary.slice(0, 600) : undefined,
            isPresetMode: Boolean(rawCtx.isPresetMode),
            xiaoConnected: Boolean(rawCtx.xiaoConnected),
            groveConnected: Boolean(rawCtx.groveConnected),
            latestBuildStatus:
              typeof rawCtx.latestBuildStatus === 'string' ? rawCtx.latestBuildStatus.slice(0, 40) : null,
            graphStats:
              rawCtx.graphStats && typeof rawCtx.graphStats === 'object'
                ? {
                    nodes: Number((rawCtx.graphStats as { nodes?: unknown }).nodes) || 0,
                    activeEdges: Number((rawCtx.graphStats as { activeEdges?: unknown }).activeEdges) || 0,
                    problems: Number((rawCtx.graphStats as { problems?: unknown }).problems) || 0,
                  }
                : undefined,
            history: Array.isArray(rawCtx.history)
              ? rawCtx.history
                  .filter(
                    (h): h is { role: 'user' | 'assistant'; text: string } =>
                      Boolean(h) &&
                      typeof h === 'object' &&
                      ((h as { role?: unknown }).role === 'user' ||
                        (h as { role?: unknown }).role === 'assistant') &&
                      typeof (h as { text?: unknown }).text === 'string',
                  )
                  .slice(-6)
                  .map((h) => ({ role: h.role, text: h.text.slice(0, 600) }))
              : undefined,
          }
        : undefined;

      const result = await runVisionAgentStep({
        prompt: prompt || undefined,
        previousInteractionId,
        toolResults: safeToolResults,
        initialContext,
        requestId,
      });
      res.json(result);
    } catch (err) {
      const msg = (err as Error).message || 'AI Agent step failed.';
      const status = msg.includes('timed out')
        ? 504
        : msg.includes('GEMINI_API_KEY')
          ? 503
          : 500;
      log.error('AI agent route failed', {
        requestId,
        status,
        durationMs: Date.now() - startMs,
        error: err,
      });
      res.status(status).json({ error: msg, requestId });
    }
  });

  // JSON error handler for Multer / malformed JSON / API errors
  app.use('/api', (err: Error, req: Request, res: Response, _next: NextFunction) => {
    const requestId = getRequestId(res);
    const status = err.message.includes('File too large') ? 413 : 400;
    log.error('Unhandled API error', {
      requestId,
      method: req.method,
      path: req.path,
      status,
      error: err,
    });
    res.status(status).json({ error: err.message || 'API request failed', requestId });
  });

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distCandidates = [
      ...normalizeEnvPaths(process.env.FRONTEND_DIST_DIR),
      path.resolve(process.cwd(), 'dist'),
      path.join(APP_ROOT, 'dist'),
      path.join(APP_ROOT, 'native', 'dist'),
    ];
    const distDir =
      distCandidates.find((d) => fs.existsSync(path.join(d, 'index.html'))) ||
      path.join(APP_ROOT, 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexHtml)) {
      log.warn('Frontend dist/index.html is missing. Run "npm run build" before starting in production mode.', {
        checked: distCandidates,
      });
    }
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        etag: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      if (!fs.existsSync(indexHtml)) {
        res
          .status(503)
          .type('text/plain')
          .send('Grove Vision Studio frontend build (dist/index.html) not found. Run "npm run build" first.');
        return;
      }
      res.sendFile(indexHtml);
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    const caps = getCapabilities(true);
    log.info('Grove Vision Studio server started', {
      url: `http://0.0.0.0:${PORT}`,
      platform: process.platform,
      node: process.version,
      env: process.env.NODE_ENV || 'development',
      cwd: process.cwd(),
      appRoot: APP_ROOT,
      bootDurationMs: Date.now() - bootStartMs,
      logDir: getLogDirectory(),
      capabilities: caps,
    });
  });

  // Graceful shutdown: close HTTP listener, terminate child workers, flush SQLite WAL & logs
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`Received ${signal}; shutting down gracefully...`, {
      activeSubprocesses: activeChildProcs.size,
    });
    for (const proc of activeChildProcs) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // Ignore
      }
    }
    server.close(() => {
      closeDatabase();
      flushLogsSync();
      process.exit(0);
    });
    setTimeout(() => {
      closeDatabase();
      flushLogsSync();
      process.exit(0);
    }, 5000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('uncaughtException', (err) => {
  log.error('Uncaught exception', { error: err });
  flushLogsSync();
});

process.on('unhandledRejection', (reason) => {
  log.error('Unhandled promise rejection', {
    error: reason instanceof Error ? reason : String(reason),
  });
});

startServer().catch((err) => {
  log.error('Fatal startup error', { error: err });
  closeDatabase();
  flushLogsSync();
  process.exit(1);
});
