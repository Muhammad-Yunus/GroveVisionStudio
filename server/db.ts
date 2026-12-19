import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { eq, desc, inArray } from 'drizzle-orm';
import * as schema from '../src/db/schema.ts';
import type {
  ProjectRecord,
  DatasetRecord,
  DatasetSampleRecord,
  TrainingJobRecord,
  FirmwareBuildRecord,
  YoloBox,
} from '../src/types/studio.ts';

let sqliteClient: Database.Database | null = null;
let sqliteDb: BetterSQLite3Database<typeof schema> | null = null;
let sqliteReady = false;

function resolveSqlitePath(): string {
  const configured = process.env.SQLITE_DB_PATH?.trim();
  if (configured) {
    return path.resolve(process.cwd(), configured);
  }
  return path.resolve(process.cwd(), '.data', 'studio.db');
}

function getDb(): BetterSQLite3Database<typeof schema> {
  if (!sqliteDb || !sqliteReady) {
    throw new Error('SQLite database is not initialized.');
  }
  return sqliteDb;
}

export async function initDatabase(): Promise<{ sqliteConnected: boolean }> {
  const dbPath = resolveSqlitePath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  sqliteClient = new Database(dbPath);
  sqliteClient.pragma('journal_mode = WAL');
  sqliteClient.pragma('foreign_keys = ON');
  sqliteClient.pragma('busy_timeout = 5000');

  sqliteClient.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      preset TEXT NOT NULL DEFAULT 'YOLO-Swift',
      hardware_config TEXT NOT NULL,
      node_graph TEXT NOT NULL,
      generated_ino TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS datasets (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      class_names TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dataset_samples (
      id TEXT PRIMARY KEY,
      dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      rustfs_image_key TEXT NOT NULL,
      width INTEGER NOT NULL DEFAULT 240,
      height INTEGER NOT NULL DEFAULT 240,
      split TEXT NOT NULL DEFAULT 'train',
      yolo_annotations TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS training_jobs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
      model_arch TEXT NOT NULL,
      hyperparams TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      current_epoch INTEGER NOT NULL DEFAULT 0,
      metrics TEXT NOT NULL,
      rustfs_tflite_vela_key TEXT,
      logs TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS firmware_builds (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_ino TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      rustfs_bootloader_key TEXT,
      rustfs_partitions_key TEXT,
      rustfs_app_bin_key TEXT,
      flash_size_bytes INTEGER,
      compiler_log TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_datasets_project ON datasets(project_id);
    CREATE INDEX IF NOT EXISTS idx_samples_dataset ON dataset_samples(dataset_id);
    CREATE INDEX IF NOT EXISTS idx_samples_project ON dataset_samples(project_id);
    CREATE INDEX IF NOT EXISTS idx_training_project ON training_jobs(project_id);
    CREATE INDEX IF NOT EXISTS idx_builds_project ON firmware_builds(project_id);
  `);

  sqliteDb = drizzle(sqliteClient, { schema });
  sqliteReady = true;

  await sqliteDb
    .update(schema.trainingJobs)
    .set({ status: 'failed', updatedAt: new Date() })
    .where(inArray(schema.trainingJobs.status, ['queued', 'running', 'compiling_vela']));

  await sqliteDb
    .update(schema.firmwareBuilds)
    .set({ status: 'failed' })
    .where(inArray(schema.firmwareBuilds.status, ['queued', 'compiling']));

  return { sqliteConnected: true };
}

export function isSqliteConnected(): boolean {
  return sqliteReady && sqliteDb !== null;
}

export async function listProjects(): Promise<ProjectRecord[]> {
  const db = getDb();
  const rows = await db.select().from(schema.projects).orderBy(desc(schema.projects.updatedAt));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    preset: r.preset,
    hardwareConfig: r.hardwareConfig,
    nodeGraph: r.nodeGraph,
    generatedIno: r.generatedIno,
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function getProject(id: string): Promise<ProjectRecord | null> {
  const db = getDb();
  const rows = await db.select().from(schema.projects).where(eq(schema.projects.id, id));
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    preset: r.preset,
    hardwareConfig: r.hardwareConfig,
    nodeGraph: r.nodeGraph,
    generatedIno: r.generatedIno,
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function upsertProject(project: ProjectRecord): Promise<ProjectRecord> {
  const db = getDb();
  const now = new Date();
  await db
    .insert(schema.projects)
    .values({
      id: project.id,
      name: project.name,
      preset: project.preset,
      hardwareConfig: project.hardwareConfig,
      nodeGraph: project.nodeGraph,
      generatedIno: project.generatedIno,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: schema.projects.id,
      set: {
        name: project.name,
        preset: project.preset,
        hardwareConfig: project.hardwareConfig,
        nodeGraph: project.nodeGraph,
        generatedIno: project.generatedIno,
        updatedAt: now,
      },
    });
  return { ...project, updatedAt: now.toISOString() };
}

export async function listDatasetsByProject(projectId: string): Promise<DatasetRecord[]> {
  const db = getDb();
  const dsRows = await db
    .select()
    .from(schema.datasets)
    .where(eq(schema.datasets.projectId, projectId))
    .orderBy(desc(schema.datasets.createdAt));

  const sampleRows = await db
    .select()
    .from(schema.datasetSamples)
    .where(eq(schema.datasetSamples.projectId, projectId))
    .orderBy(desc(schema.datasetSamples.createdAt));

  return dsRows.map((ds) => ({
    id: ds.id,
    projectId: ds.projectId,
    name: ds.name,
    classNames: ds.classNames,
    createdAt: ds.createdAt.toISOString(),
    samples: sampleRows
      .filter((s) => s.datasetId === ds.id)
      .map((s) => ({
        id: s.id,
        datasetId: s.datasetId,
        projectId: s.projectId,
        filename: s.filename,
        rustfsImageKey: s.rustfsImageKey,
        imageUrl: `/api/storage/object?key=${encodeURIComponent(s.rustfsImageKey)}`,
        width: s.width,
        height: s.height,
        split: s.split === 'val' ? 'val' : 'train',
        yoloAnnotations: s.yoloAnnotations,
        createdAt: s.createdAt.toISOString(),
      })),
  }));
}

export async function upsertDataset(dataset: DatasetRecord): Promise<DatasetRecord> {
  const db = getDb();
  await db
    .insert(schema.datasets)
    .values({
      id: dataset.id,
      projectId: dataset.projectId,
      name: dataset.name,
      classNames: dataset.classNames,
      createdAt: new Date(dataset.createdAt),
    })
    .onConflictDoUpdate({
      target: schema.datasets.id,
      set: {
        name: dataset.name,
        classNames: dataset.classNames,
      },
    });
  return dataset;
}

export async function addDatasetSample(sample: DatasetSampleRecord): Promise<DatasetSampleRecord> {
  const db = getDb();
  await db.insert(schema.datasetSamples).values({
    id: sample.id,
    datasetId: sample.datasetId,
    projectId: sample.projectId,
    filename: sample.filename,
    rustfsImageKey: sample.rustfsImageKey,
    width: sample.width,
    height: sample.height,
    split: sample.split,
    yoloAnnotations: sample.yoloAnnotations,
    createdAt: new Date(sample.createdAt),
  });
  return sample;
}

export async function updateSampleAnnotations(
  sampleId: string,
  yoloAnnotations: YoloBox[],
  split?: 'train' | 'val',
): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .update(schema.datasetSamples)
    .set({
      yoloAnnotations,
      ...(split ? { split } : {}),
    })
    .where(eq(schema.datasetSamples.id, sampleId))
    .returning({ id: schema.datasetSamples.id });
  return rows.length > 0;
}

export async function deleteDatasetSample(sampleId: string): Promise<string | null> {
  const db = getDb();
  const rows = await db
    .delete(schema.datasetSamples)
    .where(eq(schema.datasetSamples.id, sampleId))
    .returning({ rustfsImageKey: schema.datasetSamples.rustfsImageKey });
  return rows[0]?.rustfsImageKey ?? null;
}

export async function createTrainingJob(job: TrainingJobRecord): Promise<TrainingJobRecord> {
  const db = getDb();
  const now = new Date();
  await db.insert(schema.trainingJobs).values({
    id: job.id,
    projectId: job.projectId,
    datasetId: job.datasetId,
    modelArch: job.modelArch,
    hyperparams: job.hyperparams,
    status: job.status,
    currentEpoch: job.currentEpoch,
    metrics: job.metrics,
    rustfsTfliteVelaKey: job.rustfsTfliteVelaKey,
    logs: job.logs,
    createdAt: now,
    updatedAt: now,
  });
  return job;
}

export async function updateTrainingJob(
  jobId: string,
  patch: Partial<
    Pick<
      TrainingJobRecord,
      'status' | 'currentEpoch' | 'metrics' | 'rustfsTfliteVelaKey' | 'logs'
    >
  >,
): Promise<void> {
  const db = getDb();
  await db
    .update(schema.trainingJobs)
    .set({
      ...patch,
      updatedAt: new Date(),
    })
    .where(eq(schema.trainingJobs.id, jobId));
}

export async function getTrainingJob(jobId: string): Promise<TrainingJobRecord | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.trainingJobs)
    .where(eq(schema.trainingJobs.id, jobId));
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    projectId: r.projectId,
    datasetId: r.datasetId,
    modelArch: r.modelArch as TrainingJobRecord['modelArch'],
    hyperparams: r.hyperparams,
    status: r.status as TrainingJobRecord['status'],
    currentEpoch: r.currentEpoch,
    metrics: r.metrics,
    rustfsTfliteVelaKey: r.rustfsTfliteVelaKey,
    logs: r.logs,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function listTrainingJobsByProject(projectId: string): Promise<TrainingJobRecord[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.trainingJobs)
    .where(eq(schema.trainingJobs.projectId, projectId))
    .orderBy(desc(schema.trainingJobs.createdAt));
  return rows.map((r) => ({
    id: r.id,
    projectId: r.projectId,
    datasetId: r.datasetId,
    modelArch: r.modelArch as TrainingJobRecord['modelArch'],
    hyperparams: r.hyperparams,
    status: r.status as TrainingJobRecord['status'],
    currentEpoch: r.currentEpoch,
    metrics: r.metrics,
    rustfsTfliteVelaKey: r.rustfsTfliteVelaKey,
    logs: r.logs,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function createFirmwareBuild(build: FirmwareBuildRecord): Promise<FirmwareBuildRecord> {
  const db = getDb();
  await db.insert(schema.firmwareBuilds).values({
    id: build.id,
    projectId: build.projectId,
    sourceIno: build.sourceIno,
    status: build.status,
    rustfsBootloaderKey: build.rustfsBootloaderKey,
    rustfsPartitionsKey: build.rustfsPartitionsKey,
    rustfsAppBinKey: build.rustfsAppBinKey,
    flashSizeBytes: build.flashSizeBytes,
    compilerLog: build.compilerLog,
    createdAt: new Date(build.createdAt),
  });
  return build;
}

export async function updateFirmwareBuild(
  buildId: string,
  patch: Partial<
    Pick<
      FirmwareBuildRecord,
      | 'status'
      | 'rustfsBootloaderKey'
      | 'rustfsPartitionsKey'
      | 'rustfsAppBinKey'
      | 'flashSizeBytes'
      | 'compilerLog'
    >
  >,
): Promise<void> {
  const db = getDb();
  await db
    .update(schema.firmwareBuilds)
    .set(patch)
    .where(eq(schema.firmwareBuilds.id, buildId));
}

export async function getFirmwareBuild(buildId: string): Promise<FirmwareBuildRecord | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.firmwareBuilds)
    .where(eq(schema.firmwareBuilds.id, buildId));
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    projectId: r.projectId,
    sourceIno: r.sourceIno,
    status: r.status as FirmwareBuildRecord['status'],
    rustfsBootloaderKey: r.rustfsBootloaderKey,
    rustfsPartitionsKey: r.rustfsPartitionsKey,
    rustfsAppBinKey: r.rustfsAppBinKey,
    flashSizeBytes: r.flashSizeBytes ?? undefined,
    compilerLog: r.compilerLog,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function listFirmwareBuildsByProject(projectId: string): Promise<FirmwareBuildRecord[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.firmwareBuilds)
    .where(eq(schema.firmwareBuilds.projectId, projectId))
    .orderBy(desc(schema.firmwareBuilds.createdAt));
  return rows.map((r) => ({
    id: r.id,
    projectId: r.projectId,
    sourceIno: r.sourceIno,
    status: r.status as FirmwareBuildRecord['status'],
    rustfsBootloaderKey: r.rustfsBootloaderKey,
    rustfsPartitionsKey: r.rustfsPartitionsKey,
    rustfsAppBinKey: r.rustfsAppBinKey,
    flashSizeBytes: r.flashSizeBytes ?? undefined,
    compilerLog: r.compilerLog,
    createdAt: r.createdAt.toISOString(),
  }));
}
