import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createLogger } from './logger.ts';
import type { DatasetRecord, ProjectRecord, TrainingJobRecord } from '../src/types/studio.ts';

const log = createLogger('storage');

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

let projectsRoot = path.resolve(process.cwd(), '.data', 'projects');
let storageReady = false;

export class StorageUnavailableError extends Error {
  readonly statusCode = 503;
  constructor(message: string) {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

export function getProjectsRoot(): string {
  return projectsRoot;
}

export function getProjectsRootDisplay(): string {
  const rel = path.relative(process.cwd(), projectsRoot);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return `./${rel.replace(/\\/g, '/')}`;
  }
  return projectsRoot;
}

function assertSafeSegment(segment: string): string {
  if (
    !segment ||
    segment === '.' ||
    segment === '..' ||
    segment.length > 180 ||
    WINDOWS_RESERVED_RE.test(segment) ||
    /[\x00-\x1f\x7f<>:"|?*]/.test(segment)
  ) {
    throw new Error('Invalid storage path segment');
  }
  return segment;
}

export function sanitizeObjectKey(rawKey: string): string {
  const normalized = rawKey.replace(/\\/g, '/').replace(/^\/+/, '');
  if (
    !normalized ||
    normalized.length > 512 ||
    /^[a-zA-Z]:/.test(normalized) ||
    /[\x00-\x1f\x7f]/.test(normalized)
  ) {
    throw new Error('Invalid object key');
  }
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) {
    throw new Error('Invalid object key');
  }
  for (const seg of segments) {
    assertSafeSegment(seg);
  }
  return segments.join('/');
}

function assertSafeId(id: string, label: string): string {
  if (!SAFE_ID_RE.test(id)) {
    throw new Error(`Invalid ${label}`);
  }
  return id;
}

function resolveContainedPath(relativeKey: string): { safeKey: string; absPath: string } {
  const safeKey = sanitizeObjectKey(relativeKey);
  const rootWithSep = projectsRoot.endsWith(path.sep) ? projectsRoot : projectsRoot + path.sep;
  const absPath = path.resolve(projectsRoot, safeKey);
  if (!absPath.startsWith(rootWithSep)) {
    throw new Error('Storage path confinement violation');
  }
  return { safeKey, absPath };
}

function assertRealPathContained(absPath: string): void {
  if (!fs.existsSync(absPath)) return;
  const realRoot = fs.realpathSync(projectsRoot);
  const realTarget = fs.realpathSync(absPath);
  const rootWithSep = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
  if (realTarget !== realRoot && !realTarget.startsWith(rootWithSep)) {
    throw new Error('Symlink path confinement violation');
  }
}

function writeFileAtomic(absPath: string, data: Buffer | string): void {
  const dir = path.dirname(absPath);
  fs.mkdirSync(dir, { recursive: true });
  assertRealPathContained(dir);
  const tmpPath = path.join(
    dir,
    `.${path.basename(absPath)}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`,
  );
  try {
    fs.writeFileSync(tmpPath, data);
    fs.renameSync(tmpPath, absPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
}

function inferContentType(key: string): string {
  const ext = path.extname(key).toLowerCase();
  switch (ext) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.ino':
    case '.cpp':
    case '.h':
    case '.txt':
    case '.log':
      return 'text/plain; charset=utf-8';
    case '.bin':
    case '.tflite':
    case '.img':
      return 'application/octet-stream';
    default:
      return 'application/octet-stream';
  }
}

export async function initStorage(): Promise<{ storageReady: boolean; projectsRoot: string }> {
  const configured = process.env.PROJECTS_DIR?.trim() || process.env.LOCAL_STORAGE_DIR?.trim();
  projectsRoot = configured
    ? path.resolve(process.cwd(), configured)
    : path.resolve(process.cwd(), '.data', 'projects');

  try {
    fs.mkdirSync(projectsRoot, { recursive: true });
    fs.accessSync(projectsRoot, fs.constants.R_OK | fs.constants.W_OK);
    storageReady = true;
    log.info('Local project-folder storage initialized', {
      projectsRoot,
      displayPath: getProjectsRootDisplay(),
    });
  } catch (err) {
    storageReady = false;
    log.error('Local project-folder storage initialization failed', {
      projectsRoot,
      error: err,
    });
  }

  return { storageReady, projectsRoot };
}

export function isStorageReady(): boolean {
  return storageReady;
}

function requireStorageReady(): void {
  if (!storageReady) {
    throw new StorageUnavailableError(
      `Local project storage directory is unavailable (${projectsRoot}). Check folder permissions.`,
    );
  }
}

export function ensureProjectWorkspace(projectId: string): string {
  requireStorageReady();
  const safeId = assertSafeId(projectId, 'project id');
  const { absPath } = resolveContainedPath(safeId);
  fs.mkdirSync(path.join(absPath, 'firmware', 'builds'), { recursive: true });
  fs.mkdirSync(path.join(absPath, 'datasets'), { recursive: true });
  fs.mkdirSync(path.join(absPath, 'models'), { recursive: true });
  assertRealPathContained(absPath);
  return absPath;
}

export function getProjectWorkspacePath(projectId: string): string {
  const safeId = assertSafeId(projectId, 'project id');
  return resolveContainedPath(safeId).absPath;
}

export function syncProjectFiles(project: ProjectRecord): string {
  const workspaceDir = ensureProjectWorkspace(project.id);
  const projectJson = {
    id: project.id,
    name: project.name,
    preset: project.preset,
    hardwareConfig: project.hardwareConfig,
    nodeGraph: project.nodeGraph,
    updatedAt: project.updatedAt,
  };
  writeFileAtomic(path.join(workspaceDir, 'project.json'), JSON.stringify(projectJson, null, 2));
  writeFileAtomic(path.join(workspaceDir, 'firmware', 'sketch.ino'), project.generatedIno);
  return workspaceDir;
}

export function syncDatasetManifest(dataset: DatasetRecord): void {
  const workspaceDir = ensureProjectWorkspace(dataset.projectId);
  const safeDsId = assertSafeId(dataset.id, 'dataset id');
  const manifestPath = path.join(workspaceDir, 'datasets', safeDsId, 'dataset.json');
  writeFileAtomic(manifestPath, JSON.stringify(dataset, null, 2));
}

export function syncFirmwareBuildFiles(
  projectId: string,
  buildId: string,
  compilerLog: string,
  sourceIno?: string,
): void {
  const workspaceDir = ensureProjectWorkspace(projectId);
  const safeBuildId = assertSafeId(buildId, 'build id');
  const buildDir = path.join(workspaceDir, 'firmware', 'builds', safeBuildId);
  if (typeof sourceIno === 'string') {
    writeFileAtomic(path.join(buildDir, 'sketch.ino'), sourceIno);
  }
  writeFileAtomic(path.join(buildDir, 'build.log'), compilerLog);
}

export function syncTrainingJobFiles(job: TrainingJobRecord): void {
  const workspaceDir = ensureProjectWorkspace(job.projectId);
  const safeJobId = assertSafeId(job.id, 'job id');
  const modelDir = path.join(workspaceDir, 'models', safeJobId);
  const metadata = {
    id: job.id,
    projectId: job.projectId,
    datasetId: job.datasetId,
    modelArch: job.modelArch,
    hyperparams: job.hyperparams,
    status: job.status,
    currentEpoch: job.currentEpoch,
    metrics: job.metrics,
    tfliteVelaKey: job.tfliteVelaKey,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
  writeFileAtomic(path.join(modelDir, 'metadata.json'), JSON.stringify(metadata, null, 2));
  writeFileAtomic(path.join(modelDir, 'train.log'), job.logs.join('\n'));
}

export function deleteProjectWorkspace(projectId: string): void {
  requireStorageReady();
  const safeId = assertSafeId(projectId, 'project id');
  const { absPath } = resolveContainedPath(safeId);
  if (!fs.existsSync(absPath)) return;
  assertRealPathContained(absPath);
  fs.rmSync(absPath, { recursive: true, force: true });
  log.info('Deleted local project folder', { projectId: safeId });
}

export interface ProjectFileEntry {
  path: string;
  sizeBytes: number;
  updatedAt: string;
}

export function listProjectFiles(projectId: string, maxEntries = 500): ProjectFileEntry[] {
  requireStorageReady();
  const safeId = assertSafeId(projectId, 'project id');
  const { absPath } = resolveContainedPath(safeId);
  if (!fs.existsSync(absPath)) return [];
  assertRealPathContained(absPath);

  const entries: ProjectFileEntry[] = [];
  const walk = (dir: string) => {
    if (entries.length >= maxEntries) return;
    const items = fs.readdirSync(dir, { withFileTypes: true });
    items.sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      if (entries.length >= maxEntries) break;
      if (item.name.startsWith('.') && item.name.includes('.tmp.')) continue;
      const fullPath = path.join(dir, item.name);
      if (item.isSymbolicLink()) continue;
      if (item.isDirectory()) {
        walk(fullPath);
      } else if (item.isFile()) {
        const stat = fs.statSync(fullPath);
        entries.push({
          path: path.relative(absPath, fullPath).replace(/\\/g, '/'),
          sizeBytes: stat.size,
          updatedAt: stat.mtime.toISOString(),
        });
      }
    }
  };
  walk(absPath);
  return entries;
}

export async function putObject(
  key: string,
  body: Buffer,
  contentType = 'application/octet-stream',
): Promise<string> {
  requireStorageReady();
  const { safeKey, absPath } = resolveContainedPath(key);
  const startMs = Date.now();
  try {
    writeFileAtomic(absPath, body);
    log.debug('Saved file to local project storage', {
      key: safeKey,
      bytes: body.byteLength,
      contentType,
      durationMs: Date.now() - startMs,
    });
    return safeKey;
  } catch (err) {
    log.error('Failed to write file to local project storage', {
      key: safeKey,
      bytes: body.byteLength,
      error: err,
    });
    throw err;
  }
}

export async function getObject(
  key: string,
): Promise<{ buffer: Buffer; contentType: string } | null> {
  requireStorageReady();
  const { safeKey, absPath } = resolveContainedPath(key);
  if (!fs.existsSync(absPath)) {
    return null;
  }
  assertRealPathContained(absPath);
  const stat = fs.statSync(absPath);
  if (!stat.isFile()) {
    return null;
  }
  try {
    const buffer = fs.readFileSync(absPath);
    return {
      buffer,
      contentType: inferContentType(safeKey),
    };
  } catch (err) {
    log.error('Failed to read file from local project storage', { key: safeKey, error: err });
    throw err;
  }
}

export async function deleteObject(key: string): Promise<void> {
  requireStorageReady();
  const { safeKey, absPath } = resolveContainedPath(key);
  if (!fs.existsSync(absPath)) return;
  assertRealPathContained(absPath);
  try {
    fs.unlinkSync(absPath);
    log.debug('Deleted file from local project storage', { key: safeKey });
  } catch (err) {
    log.error('Failed to delete file from local project storage', { key: safeKey, error: err });
    throw err;
  }
}
