import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createLogger } from './logger.ts';
import type {
  DatasetRecord,
  DatasetSampleRecord,
  ModelWorkspaceSummary,
  TrainingHyperparams,
  TrainingJobRecord,
  VisionTaskType,
  YoloBox,
} from '../src/types/studio.ts';

const log = createLogger('model-workspaces');

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const VALID_TASK_TYPES = new Set<VisionTaskType>([
  'object_detections',
  'fomo_centroid',
  'image_classification',
  'pose_estimation',
  'custom',
]);

let workspaceModelsRoot = path.resolve(process.cwd(), 'workspace_models');
let workspaceModelsReady = false;

export const DEFAULT_HYPERPARAMS: TrainingHyperparams = {
  epochs: 100,
  batchSize: 16,
  learningRate: 0.01,
  inputSize: 192,
  augmentFlip: true,
  augmentMosaic: true,
  pruneSparsity: 0.2,
  int8Quantize: true,
};

export interface WorkspaceDatasetManifest {
  name: string;
  classNames: string[];
  createdAt: string;
  samples: Array<{
    id: string;
    filename: string;
    imageFile: string;
    width: number;
    height: number;
    split: 'train' | 'val';
    yoloAnnotations: YoloBox[];
    createdAt: string;
  }>;
}

export interface WorkspaceTrainingConfig {
  modelArch: TrainingJobRecord['modelArch'];
  hyperparams: TrainingHyperparams;
  classNames: string[];
  datasetName: string;
  updatedAt: string;
}

export interface WorkspaceJobEntry {
  id: string;
  modelArch: TrainingJobRecord['modelArch'];
  hyperparams: TrainingHyperparams;
  status: TrainingJobRecord['status'];
  currentEpoch: number;
  metrics: TrainingJobRecord['metrics'];
  classNames: string[];
  modelFile: string | null;
  logFile: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceProjectManifest {
  schemaVersion: 1;
  taskType: VisionTaskType;
  projectSlug: string;
  projectName: string;
  description: string;
  modelArch: TrainingJobRecord['modelArch'];
  activeHyperparams: TrainingHyperparams;
  activeJobId: string | null;
  classNames: string[];
  sampleCount: number;
  annotatedCount: number;
  boxCount: number;
  jobCount: number;
  modelFileCount: number;
  bestMap50: number;
  latestLoss: number;
  createdAt: string;
  updatedAt: string;
}

export interface LoadedModelWorkspace {
  projectDir: string;
  manifest: WorkspaceProjectManifest;
  dataset: WorkspaceDatasetManifest;
  config: WorkspaceTrainingConfig;
  jobs: WorkspaceJobEntry[];
  jobLogs: Record<string, string[]>;
  warnings: string[];
}

export function initModelWorkspaces(appRoot: string): { ready: boolean; root: string } {
  const configured = process.env.WORKSPACE_MODELS_DIR?.trim();
  workspaceModelsRoot = configured
    ? path.resolve(appRoot, configured)
    : path.resolve(appRoot, 'workspace_models');
  try {
    fs.mkdirSync(workspaceModelsRoot, { recursive: true });
    fs.accessSync(workspaceModelsRoot, fs.constants.R_OK | fs.constants.W_OK);
    workspaceModelsReady = true;
    log.info('workspace_models storage initialized', {
      root: workspaceModelsRoot,
      displayPath: getWorkspaceModelsRootDisplay(),
    });
  } catch (err) {
    workspaceModelsReady = false;
    log.error('Failed to initialize workspace_models directory', {
      root: workspaceModelsRoot,
      error: err,
    });
  }
  return { ready: workspaceModelsReady, root: workspaceModelsRoot };
}

export function getWorkspaceModelsRoot(): string {
  return workspaceModelsRoot;
}

export function getWorkspaceModelsRootDisplay(): string {
  const rel = path.relative(process.cwd(), workspaceModelsRoot);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return `./${rel.replace(/\\/g, '/')}`;
  }
  return workspaceModelsRoot;
}

export function isModelWorkspacesReady(): boolean {
  return workspaceModelsReady;
}

export function normalizeTaskType(raw?: string): VisionTaskType {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (VALID_TASK_TYPES.has(cleaned as VisionTaskType)) {
    return cleaned as VisionTaskType;
  }
  if (cleaned === 'object_detection' || cleaned === 'detection' || cleaned === 'yolo') {
    return 'object_detections';
  }
  if (cleaned === 'fomo' || cleaned === 'centroid') {
    return 'fomo_centroid';
  }
  if (cleaned === 'classification' || cleaned === 'classify') {
    return 'image_classification';
  }
  if (cleaned === 'pose' || cleaned === 'keypoints') {
    return 'pose_estimation';
  }
  return 'object_detections';
}

export function slugifyWorkspaceSegment(raw: string, fallback: string): string {
  const normalized = String(raw ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 64);

  if (!normalized || WINDOWS_RESERVED_RE.test(normalized)) {
    return fallback;
  }
  return normalized;
}

function sanitizeSafeFileName(raw: string, fallback: string): string {
  const base = path.basename(String(raw ?? '')).replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, '_');
  const trimmed = base.replace(/^\.+/, '').trim().slice(0, 140);
  if (!trimmed || WINDOWS_RESERVED_RE.test(trimmed)) return fallback;
  return trimmed;
}

function assertContained(baseDir: string, targetPath: string): void {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(baseWithSep)) {
    throw new Error('Workspace path confinement violation');
  }
  if (fs.existsSync(resolvedTarget)) {
    const realBase = fs.realpathSync(resolvedBase);
    const realTarget = fs.realpathSync(resolvedTarget);
    const realBaseWithSep = realBase.endsWith(path.sep) ? realBase : realBase + path.sep;
    if (realTarget !== realBase && !realTarget.startsWith(realBaseWithSep)) {
      throw new Error('Workspace symlink confinement violation');
    }
  }
}

export function resolveWorkspaceProjectDir(taskType: string, projectSlug: string): {
  taskType: VisionTaskType;
  projectSlug: string;
  projectDir: string;
  relativePath: string;
} {
  const safeTask = normalizeTaskType(taskType);
  const safeSlug = slugifyWorkspaceSegment(projectSlug, '');
  if (!safeSlug) {
    throw new Error('Invalid model project name/slug.');
  }
  const projectDir = path.resolve(workspaceModelsRoot, safeTask, safeSlug);
  assertContained(workspaceModelsRoot, projectDir);
  return {
    taskType: safeTask,
    projectSlug: safeSlug,
    projectDir,
    relativePath: `workspace_models/${safeTask}/${safeSlug}`,
  };
}

function writeFileAtomic(absPath: string, data: Buffer | string): void {
  const dir = path.dirname(absPath);
  fs.mkdirSync(dir, { recursive: true });
  assertContained(workspaceModelsRoot, dir);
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
      // ignore cleanup failure
    }
    throw err;
  }
}

function writeJsonAtomic(absPath: string, obj: unknown): void {
  writeFileAtomic(absPath, JSON.stringify(obj, null, 2));
}

function safeReadJson<T>(absPath: string): T | null {
  try {
    assertContained(workspaceModelsRoot, absPath);
    if (!fs.existsSync(absPath)) return null;
    return JSON.parse(fs.readFileSync(absPath, 'utf8')) as T;
  } catch (err) {
    log.warn('Failed to parse workspace JSON file', { absPath, error: err });
    return null;
  }
}

function normalizeModelArch(raw: unknown): TrainingJobRecord['modelArch'] {
  if (raw === 'swift_yolo_240' || raw === 'fomo_mobilenetv2' || raw === 'swift_yolo_tiny') {
    return raw;
  }
  return 'swift_yolo_tiny';
}

function normalizeHyperparams(raw: unknown): TrainingHyperparams {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<TrainingHyperparams>;
  const epochs = Number(obj.epochs);
  const batchSize = Number(obj.batchSize);
  const lr = Number(obj.learningRate);
  const prune = Number(obj.pruneSparsity);
  const inputSize: 96 | 192 | 240 =
    obj.inputSize === 96 || obj.inputSize === 240 ? obj.inputSize : 192;
  return {
    epochs: Number.isFinite(epochs) && epochs >= 1 ? Math.min(1000, Math.round(epochs)) : DEFAULT_HYPERPARAMS.epochs,
    batchSize:
      Number.isFinite(batchSize) && batchSize >= 1
        ? Math.min(256, Math.round(batchSize))
        : DEFAULT_HYPERPARAMS.batchSize,
    learningRate:
      Number.isFinite(lr) && lr > 0 && lr <= 1 ? lr : DEFAULT_HYPERPARAMS.learningRate,
    inputSize,
    augmentFlip: typeof obj.augmentFlip === 'boolean' ? obj.augmentFlip : DEFAULT_HYPERPARAMS.augmentFlip,
    augmentMosaic:
      typeof obj.augmentMosaic === 'boolean' ? obj.augmentMosaic : DEFAULT_HYPERPARAMS.augmentMosaic,
    pruneSparsity:
      Number.isFinite(prune) && prune >= 0 && prune < 0.95 ? prune : DEFAULT_HYPERPARAMS.pruneSparsity,
    int8Quantize:
      typeof obj.int8Quantize === 'boolean' ? obj.int8Quantize : DEFAULT_HYPERPARAMS.int8Quantize,
  };
}

function buildCocoAnnotations(
  datasetName: string,
  classNames: string[],
  samples: WorkspaceDatasetManifest['samples'],
) {
  const categories = classNames.map((name, id) => ({
    id,
    name,
    supercategory: 'vision',
  }));
  const images = samples.map((s, idx) => ({
    id: idx + 1,
    sampleId: s.id,
    file_name: s.imageFile,
    original_filename: s.filename,
    width: s.width,
    height: s.height,
    split: s.split,
  }));
  const annotations: Array<{
    id: number;
    image_id: number;
    sampleId: string;
    category_id: number;
    category_name: string;
    bbox: [number, number, number, number];
    area: number;
    iscrowd: 0;
    yolo_normalized: YoloBox;
  }> = [];

  let annId = 1;
  samples.forEach((s, idx) => {
    const imgW = s.width || 240;
    const imgH = s.height || 240;
    for (const box of s.yoloAnnotations ?? []) {
      const wPx = Math.max(0, box.w * imgW);
      const hPx = Math.max(0, box.h * imgH);
      const xMin = Math.max(0, (box.x - box.w / 2) * imgW);
      const yMin = Math.max(0, (box.y - box.h / 2) * imgH);
      annotations.push({
        id: annId++,
        image_id: idx + 1,
        sampleId: s.id,
        category_id: box.classId,
        category_name: classNames[box.classId] ?? box.className ?? `class_${box.classId}`,
        bbox: [
          Number(xMin.toFixed(2)),
          Number(yMin.toFixed(2)),
          Number(wPx.toFixed(2)),
          Number(hPx.toFixed(2)),
        ],
        area: Number((wPx * hPx).toFixed(2)),
        iscrowd: 0,
        yolo_normalized: box,
      });
    }
  });

  const classCounts: Record<string, number> = {};
  for (const name of classNames) classCounts[name] = 0;
  for (const ann of annotations) {
    classCounts[ann.category_name] = (classCounts[ann.category_name] ?? 0) + 1;
  }

  return {
    info: {
      description: `${datasetName} — Grove Vision Studio datasheet & annotations`,
      exported_at: new Date().toISOString(),
    },
    class_summary: classCounts,
    categories,
    images,
    annotations,
  };
}

export function listModelWorkspaces(): ModelWorkspaceSummary[] {
  if (!fs.existsSync(workspaceModelsRoot)) return [];
  const results: ModelWorkspaceSummary[] = [];

  let taskDirs: fs.Dirent[] = [];
  try {
    taskDirs = fs.readdirSync(workspaceModelsRoot, { withFileTypes: true });
  } catch (err) {
    log.warn('Failed to scan workspace_models root', { root: workspaceModelsRoot, error: err });
    return [];
  }

  for (const taskEntry of taskDirs) {
    if (!taskEntry.isDirectory() || taskEntry.isSymbolicLink() || taskEntry.name.startsWith('.')) {
      continue;
    }
    const taskPath = path.join(workspaceModelsRoot, taskEntry.name);
    let projectDirs: fs.Dirent[] = [];
    try {
      projectDirs = fs.readdirSync(taskPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const projEntry of projectDirs) {
      if (!projEntry.isDirectory() || projEntry.isSymbolicLink() || projEntry.name.startsWith('.')) {
        continue;
      }
      const manifestPath = path.join(taskPath, projEntry.name, 'project.json');
      const manifest = safeReadJson<Partial<WorkspaceProjectManifest>>(manifestPath);
      if (!manifest || !manifest.projectName) continue;
      results.push({
        taskType: normalizeTaskType(manifest.taskType || taskEntry.name),
        projectSlug: slugifyWorkspaceSegment(manifest.projectSlug || projEntry.name, projEntry.name),
        projectName: String(manifest.projectName),
        description: typeof manifest.description === 'string' ? manifest.description : '',
        relativePath: `workspace_models/${taskEntry.name}/${projEntry.name}`,
        modelArch: normalizeModelArch(manifest.modelArch),
        classNames: Array.isArray(manifest.classNames)
          ? manifest.classNames.map((c) => String(c)).filter(Boolean)
          : [],
        sampleCount: Number(manifest.sampleCount) || 0,
        annotatedCount: Number(manifest.annotatedCount) || 0,
        boxCount: Number(manifest.boxCount) || 0,
        jobCount: Number(manifest.jobCount) || 0,
        modelFileCount: Number(manifest.modelFileCount) || 0,
        bestMap50: Number(manifest.bestMap50) || 0,
        latestLoss: Number(manifest.latestLoss) || 0,
        createdAt: typeof manifest.createdAt === 'string' ? manifest.createdAt : new Date(0).toISOString(),
        updatedAt: typeof manifest.updatedAt === 'string' ? manifest.updatedAt : new Date(0).toISOString(),
      });
    }
  }

  results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return results;
}

export async function saveModelWorkspace(input: {
  taskType: string;
  projectName: string;
  projectSlug?: string;
  description?: string;
  modelArch: TrainingJobRecord['modelArch'];
  hyperparams: TrainingHyperparams;
  dataset: DatasetRecord;
  jobs: TrainingJobRecord[];
  readStorageObject: (key: string) => Promise<{ buffer: Buffer } | null>;
}): Promise<{ workspace: ModelWorkspaceSummary; warnings: string[] }> {
  if (!workspaceModelsReady) {
    fs.mkdirSync(workspaceModelsRoot, { recursive: true });
    workspaceModelsReady = true;
  }

  const trimmedName = input.projectName.trim().slice(0, 100);
  if (!trimmedName) {
    throw new Error('Model project name is required.');
  }
  const desiredSlug = input.projectSlug?.trim()
    ? slugifyWorkspaceSegment(input.projectSlug, '')
    : slugifyWorkspaceSegment(trimmedName, 'model_project');
  if (!desiredSlug) {
    throw new Error('Model project folder name is invalid.');
  }

  const resolved = resolveWorkspaceProjectDir(input.taskType, desiredSlug);
  const { projectDir, taskType, projectSlug, relativePath } = resolved;
  const warnings: string[] = [];
  const nowIso = new Date().toISOString();

  const existingManifest = safeReadJson<Partial<WorkspaceProjectManifest>>(
    path.join(projectDir, 'project.json'),
  );
  const createdAt =
    typeof existingManifest?.createdAt === 'string' ? existingManifest.createdAt : nowIso;

  const imagesDir = path.join(projectDir, 'dataset', 'images');
  const datasetDir = path.join(projectDir, 'dataset');
  const trainingDir = path.join(projectDir, 'training');
  const logsDir = path.join(trainingDir, 'logs');
  const resultsDir = path.join(projectDir, 'results');
  const modelsDir = path.join(projectDir, 'models');

  for (const dir of [imagesDir, datasetDir, logsDir, resultsDir, modelsDir]) {
    fs.mkdirSync(dir, { recursive: true });
    assertContained(workspaceModelsRoot, dir);
  }

  // Save dataset images cleanly (track active image filenames so stale images are removed after sync)
  const rawSamples: DatasetSampleRecord[] = input.dataset.samples ?? [];
  const keptImageFiles = new Set<string>();
  const savedSamples: WorkspaceDatasetManifest['samples'] = [];

  for (const s of rawSamples) {
    const safeSampleId = slugifyWorkspaceSegment(s.id, `smp_${crypto.randomBytes(4).toString('hex')}`);
    const safeFilename = sanitizeSafeFileName(s.filename, `${safeSampleId}.jpg`);
    const imageFile = `${safeSampleId}_${safeFilename}`;
    const destPath = path.join(imagesDir, imageFile);
    assertContained(workspaceModelsRoot, destPath);

    try {
      const obj = await input.readStorageObject(s.imageKey);
      if (!obj) {
        warnings.push(`Missing image file for sample "${s.filename}" (skipped).`);
        continue;
      }
      writeFileAtomic(destPath, obj.buffer);
      keptImageFiles.add(imageFile);
      savedSamples.push({
        id: s.id,
        filename: s.filename,
        imageFile,
        width: s.width || 240,
        height: s.height || 240,
        split: s.split === 'val' ? 'val' : 'train',
        yoloAnnotations: Array.isArray(s.yoloAnnotations) ? s.yoloAnnotations : [],
        createdAt: s.createdAt || nowIso,
      });
    } catch (err) {
      warnings.push(`Failed to copy image "${s.filename}": ${(err as Error).message}`);
    }
  }

  // Prune old image files no longer in dataset
  try {
    for (const f of fs.readdirSync(imagesDir)) {
      if (!keptImageFiles.has(f) && !f.includes('.tmp.')) {
        fs.rmSync(path.join(imagesDir, f), { force: true });
      }
    }
  } catch {
    // non-fatal
  }

  const datasetManifest: WorkspaceDatasetManifest = {
    name: input.dataset.name,
    classNames: [...input.dataset.classNames],
    createdAt: input.dataset.createdAt || nowIso,
    samples: savedSamples,
  };
  writeJsonAtomic(path.join(datasetDir, 'dataset.json'), datasetManifest);
  writeJsonAtomic(
    path.join(datasetDir, 'annotations.json'),
    buildCocoAnnotations(input.dataset.name, input.dataset.classNames, savedSamples),
  );

  // Save training config, jobs, logs, and compiled .tflite model binaries
  const safeArch = normalizeModelArch(input.modelArch);
  const safeHyperparams = normalizeHyperparams(input.hyperparams);
  const trainingConfig: WorkspaceTrainingConfig = {
    modelArch: safeArch,
    hyperparams: safeHyperparams,
    classNames: [...input.dataset.classNames],
    datasetName: input.dataset.name,
    updatedAt: nowIso,
  };
  writeJsonAtomic(path.join(trainingDir, 'config.json'), trainingConfig);

  const keptModels = new Set<string>();
  const keptLogs = new Set<string>();
  const jobEntries: WorkspaceJobEntry[] = [];
  let bestMap50 = 0;
  let latestLoss = 0;

  for (const job of input.jobs) {
    const safeJobId = slugifyWorkspaceSegment(job.id, `job_${crypto.randomBytes(4).toString('hex')}`);
    const logFileName = `${safeJobId}.log`;
    writeFileAtomic(path.join(logsDir, logFileName), (job.logs ?? []).join('\n'));
    keptLogs.add(logFileName);

    let savedModelFile: string | null = null;
    if (job.tfliteVelaKey) {
      try {
        const modelObj = await input.readStorageObject(job.tfliteVelaKey);
        if (modelObj) {
          const origName = sanitizeSafeFileName(path.basename(job.tfliteVelaKey), 'model_int8_vela.tflite');
          const modelFileName = `${safeJobId}_${origName}`;
          writeFileAtomic(path.join(modelsDir, modelFileName), modelObj.buffer);
          keptModels.add(modelFileName);
          savedModelFile = modelFileName;
        } else {
          warnings.push(`Model binary for job "${job.id}" not found in active storage (metadata saved).`);
        }
      } catch (err) {
        warnings.push(`Failed to copy model binary for job "${job.id}": ${(err as Error).message}`);
      }
    }

    const jobMap = Number(job.metrics?.latestMap50) || 0;
    const jobLoss = Number(job.metrics?.latestLoss) || 0;
    if (jobMap > bestMap50) bestMap50 = jobMap;
    if (latestLoss === 0 && jobLoss > 0) latestLoss = jobLoss;

    jobEntries.push({
      id: job.id,
      modelArch: normalizeModelArch(job.modelArch),
      hyperparams: normalizeHyperparams(job.hyperparams),
      status: job.status,
      currentEpoch: job.currentEpoch,
      metrics: job.metrics,
      classNames: Array.isArray(job.classNames) && job.classNames.length > 0
        ? [...job.classNames]
        : [...input.dataset.classNames],
      modelFile: savedModelFile,
      logFile: logFileName,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    });
  }

  // Prune stale model/log files
  for (const [dir, keepSet] of [
    [modelsDir, keptModels],
    [logsDir, keptLogs],
  ] as Array<[string, Set<string>]>) {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!keepSet.has(f) && !f.includes('.tmp.')) {
          fs.rmSync(path.join(dir, f), { force: true });
        }
      }
    } catch {
      // non-fatal
    }
  }

  writeJsonAtomic(path.join(trainingDir, 'jobs.json'), { jobs: jobEntries });

  const resultsSummary = {
    projectName: trimmedName,
    taskType,
    projectSlug,
    updatedAt: nowIso,
    bestMap50,
    latestLoss,
    totalJobs: jobEntries.length,
    completedJobs: jobEntries.filter((j) => j.status === 'completed').length,
    modelFiles: [...keptModels],
    runs: jobEntries.map((j) => ({
      id: j.id,
      modelArch: j.modelArch,
      status: j.status,
      epochs: j.hyperparams.epochs,
      currentEpoch: j.currentEpoch,
      latestMap50: j.metrics.latestMap50,
      latestLoss: j.metrics.latestLoss,
      npuSramKb: j.metrics.npuSramKb,
      modelSizeKb: j.metrics.modelSizeKb,
      estimatedLatencyMs: j.metrics.estimatedLatencyMs,
      velaOptimized: j.metrics.velaOptimized,
      modelFile: j.modelFile,
      createdAt: j.createdAt,
    })),
  };
  writeJsonAtomic(path.join(resultsDir, 'summary.json'), resultsSummary);

  const annotatedCount = savedSamples.filter((s) => (s.yoloAnnotations?.length ?? 0) > 0).length;
  const boxCount = savedSamples.reduce((sum, s) => sum + (s.yoloAnnotations?.length ?? 0), 0);

  const manifest: WorkspaceProjectManifest = {
    schemaVersion: 1,
    taskType,
    projectSlug,
    projectName: trimmedName,
    description: (input.description ?? existingManifest?.description ?? '').trim().slice(0, 500),
    modelArch: safeArch,
    activeHyperparams: safeHyperparams,
    activeJobId: jobEntries[0]?.id ?? null,
    classNames: [...input.dataset.classNames],
    sampleCount: savedSamples.length,
    annotatedCount,
    boxCount,
    jobCount: jobEntries.length,
    modelFileCount: keptModels.size,
    bestMap50,
    latestLoss,
    createdAt,
    updatedAt: nowIso,
  };
  writeJsonAtomic(path.join(projectDir, 'project.json'), manifest);

  log.info('Saved model training workspace', {
    relativePath,
    sampleCount: savedSamples.length,
    boxCount,
    jobCount: jobEntries.length,
    modelFileCount: keptModels.size,
    warningsCount: warnings.length,
  });

  return {
    workspace: {
      taskType: manifest.taskType,
      projectSlug: manifest.projectSlug,
      projectName: manifest.projectName,
      description: manifest.description,
      relativePath,
      modelArch: manifest.modelArch,
      classNames: manifest.classNames,
      sampleCount: manifest.sampleCount,
      annotatedCount: manifest.annotatedCount,
      boxCount: manifest.boxCount,
      jobCount: manifest.jobCount,
      modelFileCount: manifest.modelFileCount,
      bestMap50: manifest.bestMap50,
      latestLoss: manifest.latestLoss,
      createdAt: manifest.createdAt,
      updatedAt: manifest.updatedAt,
    },
    warnings,
  };
}

export function readModelWorkspace(taskTypeRaw: string, projectSlugRaw: string): LoadedModelWorkspace {
  const { projectDir, taskType, projectSlug, relativePath } = resolveWorkspaceProjectDir(
    taskTypeRaw,
    projectSlugRaw,
  );
  if (!fs.existsSync(projectDir)) {
    throw new Error(`Model workspace "${relativePath}" does not exist.`);
  }
  const manifest = safeReadJson<WorkspaceProjectManifest>(path.join(projectDir, 'project.json'));
  if (!manifest) {
    throw new Error(`Model workspace "${relativePath}" is missing a valid project.json manifest.`);
  }

  const warnings: string[] = [];
  const datasetRaw = safeReadJson<WorkspaceDatasetManifest>(
    path.join(projectDir, 'dataset', 'dataset.json'),
  );
  const dataset: WorkspaceDatasetManifest = datasetRaw ?? {
    name: manifest.projectName,
    classNames: Array.isArray(manifest.classNames) && manifest.classNames.length > 0
      ? manifest.classNames
      : ['Object'],
    createdAt: manifest.createdAt,
    samples: [],
  };
  if (!datasetRaw) {
    warnings.push('dataset/dataset.json not found; initialized an empty dataset.');
  }

  const configRaw = safeReadJson<WorkspaceTrainingConfig>(
    path.join(projectDir, 'training', 'config.json'),
  );
  const config: WorkspaceTrainingConfig = {
    modelArch: normalizeModelArch(configRaw?.modelArch ?? manifest.modelArch),
    hyperparams: normalizeHyperparams(configRaw?.hyperparams ?? manifest.activeHyperparams),
    classNames: Array.isArray(configRaw?.classNames) ? configRaw.classNames : dataset.classNames,
    datasetName: configRaw?.datasetName ?? dataset.name,
    updatedAt: configRaw?.updatedAt ?? manifest.updatedAt,
  };

  const jobsWrapper = safeReadJson<{ jobs?: WorkspaceJobEntry[] }>(
    path.join(projectDir, 'training', 'jobs.json'),
  );
  const jobs = Array.isArray(jobsWrapper?.jobs) ? jobsWrapper.jobs : [];

  const jobLogs: Record<string, string[]> = {};
  for (const j of jobs) {
    if (!j.logFile) {
      jobLogs[j.id] = [];
      continue;
    }
    const logPath = path.join(projectDir, 'training', 'logs', path.basename(j.logFile));
    try {
      assertContained(workspaceModelsRoot, logPath);
      if (fs.existsSync(logPath)) {
        jobLogs[j.id] = fs.readFileSync(logPath, 'utf8').split(/\r?\n/);
      } else {
        jobLogs[j.id] = [];
      }
    } catch {
      jobLogs[j.id] = [];
    }
  }

  return {
    projectDir,
    manifest: {
      ...manifest,
      taskType,
      projectSlug,
      modelArch: config.modelArch,
      activeHyperparams: config.hyperparams,
    },
    dataset,
    config,
    jobs,
    jobLogs,
    warnings,
  };
}

export function deleteModelWorkspace(taskTypeRaw: string, projectSlugRaw: string): boolean {
  const { projectDir, taskType, projectSlug, relativePath } = resolveWorkspaceProjectDir(
    taskTypeRaw,
    projectSlugRaw,
  );
  if (!fs.existsSync(projectDir)) return false;
  assertContained(workspaceModelsRoot, projectDir);
  fs.rmSync(projectDir, { recursive: true, force: true });

  // Remove empty task directory if nothing remains inside
  const taskDir = path.dirname(projectDir);
  try {
    assertContained(workspaceModelsRoot, taskDir);
    if (fs.existsSync(taskDir) && fs.readdirSync(taskDir).length === 0) {
      fs.rmdirSync(taskDir);
    }
  } catch {
    // non-fatal
  }

  log.info('Deleted model training workspace', { taskType, projectSlug, relativePath });
  return true;
}

export function readContainedWorkspaceFile(projectDir: string, ...subPaths: string[]): Buffer | null {
  const fullPath = path.resolve(projectDir, ...subPaths);
  assertContained(projectDir, fullPath);
  if (!fs.existsSync(fullPath)) return null;
  const stat = fs.statSync(fullPath);
  if (!stat.isFile()) return null;
  return fs.readFileSync(fullPath);
}
