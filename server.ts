import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawn } from 'child_process';
import crypto from 'crypto';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import {
  initDatabase,
  isSqliteConnected,
  listProjects,
  getProject,
  upsertProject,
  listDatasetsByProject,
  upsertDataset,
  addDatasetSample,
  updateSampleAnnotations,
  deleteDatasetSample,
  createTrainingJob,
  updateTrainingJob,
  getTrainingJob,
  listTrainingJobsByProject,
  createFirmwareBuild,
  updateFirmwareBuild,
  getFirmwareBuild,
  listFirmwareBuildsByProject,
} from './server/db.ts';
import {
  initStorage,
  isRustFsConfigured,
  StorageUnavailableError,
  putObject,
  getObject,
  deleteObject,
} from './server/storage.ts';
import { askVisionStudioAssistant, isGeminiConfigured } from './server/gemini.ts';
import type {
  EnvironmentCapabilities,
  FirmwareBuildRecord,
  ProjectRecord,
  TrainingHyperparams,
  TrainingJobRecord,
  YoloBox,
} from './src/types/studio.ts';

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

function commandExists(cmd: string): boolean {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function detectGpu(): { available: boolean; name: string | null } {
  try {
    const out = execFileSync('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'], {
      encoding: 'utf8',
      timeout: 2000,
    }).trim();
    return out ? { available: true, name: out.split('\n')[0].trim() } : { available: false, name: null };
  } catch {
    return { available: false, name: null };
  }
}

function resolveSscmaPython(): string | null {
  if (process.env.SSCMA_PYTHON && fs.existsSync(process.env.SSCMA_PYTHON)) {
    return process.env.SSCMA_PYTHON;
  }
  const venvPy = '/opt/sscma-venv/bin/python';
  if (fs.existsSync(venvPy)) {
    return venvPy;
  }
  if (commandExists('python3')) return 'python3';
  return null;
}

function isVelaAvailable(): boolean {
  return (
    commandExists('vela') ||
    fs.existsSync('/opt/sscma-venv/bin/vela') ||
    fs.existsSync('/usr/local/bin/vela') ||
    fs.existsSync(path.join(os.homedir(), '.local', 'bin', 'vela'))
  );
}

function resolveArduinoCli(): string | null {
  const candidates = [
    process.env.ARDUINO_CLI_PATH,
    '/usr/local/bin/arduino-cli',
    '/usr/bin/arduino-cli',
    '/root/bin/arduino-cli',
    path.join(os.homedir(), 'bin', 'arduino-cli'),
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

function getCapabilities(): EnvironmentCapabilities {
  const sscmaDir = process.env.SSCMA_DIR || '/content/ModelAssistant';
  const gpu = detectGpu();
  return {
    sqliteConnected: isSqliteConnected(),
    rustfsConfigured: isRustFsConfigured(),
    arduinoCliAvailable: resolveArduinoCli() !== null,
    colabGpuAvailable: gpu.available,
    gpuName: gpu.name,
    sscmaAvailable: fs.existsSync(path.join(sscmaDir, 'tools', 'train.py')),
    velaAvailable: isVelaAvailable(),
    geminiConfigured: isGeminiConfigured(),
  };
}

// SSE subscriber pools + short-lived event history keyed by channel (e.g., `build:<id>` or `train:<id>`)
const sseChannels = new Map<string, Set<Response>>();
const sseHistory = new Map<string, Array<{ event: string; data: unknown }>>();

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
  const hist = sseHistory.get(channel) ?? [];
  hist.push({ event, data });
  if (hist.length > 250) hist.shift();
  sseHistory.set(channel, hist);

  if (event === 'done') {
    setTimeout(() => {
      sseHistory.delete(channel);
    }, 5 * 60 * 1000).unref();
  }

  const clients = sseChannels.get(channel);
  if (!clients || clients.size === 0) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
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
  await initDatabase();
  await initStorage();
  fs.mkdirSync(ARDUINO_WORK_ROOT, { recursive: true });
  fs.mkdirSync(TRAINING_WORK_ROOT, { recursive: true });

  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // Health & Environment Capabilities
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      capabilities: getCapabilities(),
    });
  });

  // SSE stream subscription (replays buffered events if emitted before EventSource connected)
  app.get('/api/events/:channel', (req, res) => {
    const channel = String(req.params.channel || '');
    if (!/^[a-zA-Z0-9:_-]{1,96}$/.test(channel)) {
      res.status(400).json({ error: 'Invalid channel' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    if (!sseChannels.has(channel)) {
      sseChannels.set(channel, new Set());
    }
    sseChannels.get(channel)!.add(res);
    try {
      res.write(`event: ready\ndata: ${JSON.stringify({ channel })}\n\n`);
      const buffered = sseHistory.get(channel);
      if (buffered && buffered.length > 0) {
        for (const item of buffered) {
          res.write(`event: ${item.event}\ndata: ${JSON.stringify(item.data)}\n\n`);
        }
      }
    } catch {
      sseChannels.get(channel)?.delete(res);
    }

    req.on('close', () => {
      sseChannels.get(channel)?.delete(res);
    });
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
      res.json({ project: saved });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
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
      res.json({ dataset: saved });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Upload image file (multipart) or base64 USB frame snapshot
  app.post('/api/datasets/:datasetId/samples', upload.single('image'), async (req, res) => {
    try {
      if (!isRustFsConfigured()) {
        res.status(503).json({
          error:
            'RustFS object storage is not configured. Set RUSTFS_ENDPOINT, RUSTFS_ACCESS_KEY, and RUSTFS_SECRET_KEY in .env.',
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
      let filename = String(req.body.filename || `frame_${Date.now()}.jpg`).replace(/[^a-zA-Z0-9._-]/g, '_');

      if (req.file) {
        buffer = req.file.buffer;
        contentType = req.file.mimetype || 'image/jpeg';
        filename = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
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
      const key = `datasets/${datasetId}/${sampleId}_${filename}`;
      await putObject(key, buffer, contentType);

      let sample;
      try {
        sample = await addDatasetSample({
          id: sampleId,
          datasetId,
          projectId,
          filename,
          rustfsImageKey: key,
          imageUrl: `/api/storage/object?key=${encodeURIComponent(key)}`,
          width: Number.isFinite(width) && width > 0 ? Math.round(width) : 240,
          height: Number.isFinite(height) && height > 0 ? Math.round(height) : 240,
          split,
          yoloAnnotations: annotations,
          createdAt: new Date().toISOString(),
        });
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
      res.json({ ok: true, count: sanitized.length });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/samples/:sampleId', async (req, res) => {
    try {
      const sampleId = assertSafeId(req.params.sampleId, 'sample id');
      const key = await deleteDatasetSample(sampleId);
      if (key) {
        await deleteObject(key).catch(() => {});
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Object Storage Retrieval (datasets, Vela .tflite models, firmware .bin files)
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
      if (!isRustFsConfigured()) {
        res.status(503).json({
          error:
            'RustFS object storage is not configured. Set RUSTFS_ENDPOINT, RUSTFS_ACCESS_KEY, and RUSTFS_SECRET_KEY in .env.',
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
      assertSafeId(projectId, 'project id');

      const buildId = `bld_${crypto.randomBytes(6).toString('hex')}`;
      const record: FirmwareBuildRecord = {
        id: buildId,
        projectId,
        sourceIno,
        status: 'compiling',
        rustfsBootloaderKey: null,
        rustfsPartitionsKey: null,
        rustfsAppBinKey: null,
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
            '  arduino-cli compile --fqbn esp32:esp32:XIAO_ESP32S3:PartitionScheme=default_8MB --output-dir build_out',
            'info',
          );
          await updateFirmwareBuild(buildId, {
            status: 'failed',
            compilerLog: logs.join('\n'),
          });
          broadcastSse(channel, 'done', { status: 'failed', buildId });
          return;
        }

        const runArduinoCompile = (fqbn: string): Promise<{ code: number | null; stderrText: string }> =>
          new Promise((resolve) => {
            pushLog(`[arduino-cli] Compiling sketch for board ${fqbn}...`);
            const proc = spawn(
              arduinoCliBin,
              ['compile', '--fqbn', fqbn, '--output-dir', buildOutDir, sketchFolder],
              { shell: false },
            );

            let outBuf = '';
            let errBuf = '';
            let fullErr = '';
            let settled = false;

            const flushLines = (buf: string, level: 'info' | 'error'): string => {
              const parts = buf.split(/\r?\n/);
              const rest = parts.pop() ?? '';
              for (const line of parts) {
                if (line.trim()) pushLog(line, level);
              }
              return rest;
            };

            proc.stdout.on('data', (chunk: Buffer) => {
              outBuf = flushLines(outBuf + chunk.toString('utf8'), 'info');
            });
            proc.stderr.on('data', (chunk: Buffer) => {
              const str = chunk.toString('utf8');
              fullErr += str;
              errBuf = flushLines(errBuf + str, 'error');
            });

            proc.on('error', (spawnErr) => {
              if (settled) return;
              settled = true;
              pushLog(`[arduino-cli] Failed to spawn ${arduinoCliBin}: ${spawnErr.message}`, 'error');
              resolve({ code: -1, stderrText: spawnErr.message });
            });

            proc.on('close', (code) => {
              if (settled) return;
              settled = true;
              if (outBuf.trim()) pushLog(outBuf.trim(), 'info');
              if (errBuf.trim()) pushLog(errBuf.trim(), 'error');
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
            `firmware/${buildId}/bootloader.bin`,
            fs.readFileSync(bootFile),
            'application/octet-stream',
          );
        }
        if (partFile) {
          partKey = await putObject(
            `firmware/${buildId}/partitions.bin`,
            fs.readFileSync(partFile),
            'application/octet-stream',
          );
        }
        const appKey = await putObject(
          `firmware/${buildId}/sketch.ino.bin`,
          appBuf,
          'application/octet-stream',
        );

        pushLog(
          `[arduino-cli] Build successful! sketch.ino.bin (${appSize} bytes) stored for WebSerial esptool-js flash.`,
          'success',
        );
        await updateFirmwareBuild(buildId, {
          status: 'succeeded',
          rustfsBootloaderKey: bootKey,
          rustfsPartitionsKey: partKey,
          rustfsAppBinKey: appKey,
          flashSizeBytes: appSize,
          compilerLog: logs.join('\n'),
        });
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
      if (!isRustFsConfigured()) {
        res.status(503).json({
          error:
            'RustFS object storage is not configured. Set RUSTFS_ENDPOINT, RUSTFS_ACCESS_KEY, and RUSTFS_SECRET_KEY in .env.',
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
        rustfsTfliteVelaKey: null,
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

        const sscmaDir = process.env.SSCMA_DIR || '/content/ModelAssistant';
        const hasSscma = fs.existsSync(path.join(sscmaDir, 'tools', 'train.py'));
        const hasVela = isVelaAvailable();
        const pythonBin = resolveSscmaPython();

        if (!pythonBin || !hasSscma || !hasVela) {
          const msg =
            '[INFO] Colab T4 GPU / Seeed-Studio/ModelAssistant / ethos-u-vela toolchain is not present on this host. ' +
            'Run colab_setup.sh in a Google Colab T4 GPU runtime to execute live SSCMA training & Vela NPU compilation.';
          job.logs.push(msg);
          job.status = 'failed';
          await updateTrainingJob(jobId, { status: 'failed', logs: job.logs });
          broadcastSse(channel, 'log', { line: msg, level: 'error' });
          broadcastSse(channel, 'done', { status: 'failed', jobId });
          return;
        }

        // Materialize dataset images from RustFS/local storage for Python worker
        const manifestSamples = [];
        for (const s of datasetSamples) {
          const obj = await getObject(s.rustfsImageKey);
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
          const msg = '[ERROR] None of the annotated sample image files could be retrieved from object storage.';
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

        const workerScript = path.resolve(process.cwd(), 'server', 'workers', 'train_sscma.py');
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
        const workerEnv = {
          ...process.env,
          PATH: venvBinDir !== '.' ? `${venvBinDir}:${process.env.PATH || ''}` : process.env.PATH,
        };
        const proc = spawn(pythonBin, workerArgs, { shell: false, env: workerEnv });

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
              const modelKey = `models/${jobId}/${isVela ? 'model_int8_vela.tflite' : 'model_float32.tflite'}`;
              await putObject(modelKey, buf, 'application/octet-stream');
              job.status = 'completed';
              job.rustfsTfliteVelaKey = modelKey;
              job.metrics.npuSramKb = evt.sramKb ?? 0;
              job.metrics.modelSizeKb = evt.modelSizeKb ?? Math.round(buf.byteLength / 1024);
              job.metrics.estimatedLatencyMs = evt.latencyMs ?? 0;
              job.metrics.velaOptimized = isVela;
              await updateTrainingJob(jobId, {
                status: 'completed',
                rustfsTfliteVelaKey: modelKey,
                metrics: job.metrics,
                logs: job.logs.slice(-200),
              });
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
            if (!doneEmitted) {
              doneEmitted = true;
              broadcastSse(channel, 'done', { status: 'failed', jobId });
            }
          } else if (!doneEmitted) {
            doneEmitted = true;
            broadcastSse(channel, 'done', {
              status: 'completed',
              jobId,
              modelKey: job.rustfsTfliteVelaKey,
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

  // AI Assistant endpoint (Server-side Gemini Interactions API)
  app.post('/api/ai/assist', async (req, res) => {
    try {
      const { prompt, currentIno, hardwareSummary } = req.body as {
        prompt?: string;
        currentIno?: string;
        hardwareSummary?: string;
      };
      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({ error: 'Prompt is required' });
        return;
      }
      const result = await askVisionStudioAssistant({
        prompt: prompt.trim(),
        currentIno,
        hardwareSummary,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // JSON error handler for Multer / malformed JSON / API errors
  app.use('/api', (err: Error, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.message.includes('File too large') ? 413 : 400;
    res.status(status).json({ error: err.message || 'API request failed' });
  });

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexHtml)) {
      console.warn(
        '[Grove Vision Studio] WARNING: dist/index.html is missing. Run "npm run build" before starting in production mode.',
      );
    }
    app.use(express.static(distDir));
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Grove Vision Studio] Listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
