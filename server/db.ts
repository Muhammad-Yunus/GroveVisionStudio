import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { eq, and, desc, inArray } from 'drizzle-orm';
import * as schema from '../src/db/schema.ts';
import { createLogger } from './logger.ts';
import type {
  ProjectRecord,
  ProjectVersionRecord,
  ProjectVersionSummary,
  DatasetRecord,
  DatasetSampleRecord,
  TrainingJobRecord,
  FirmwareBuildRecord,
  YoloBox,
} from '../src/types/studio.ts';

const log = createLogger('db');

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

function renameColumnIfExists(
  db: Database.Database,
  table: string,
  oldCol: string,
  newCol: string,
): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  const hasOld = cols.some((c) => c.name === oldCol);
  const hasNew = cols.some((c) => c.name === newCol);
  if (hasOld && !hasNew) {
    db.exec(`ALTER TABLE ${table} RENAME COLUMN ${oldCol} TO ${newCol}`);
    return true;
  }
  return false;
}

export async function initDatabase(): Promise<{ sqliteConnected: boolean }> {
  const startMs = Date.now();
  const dbPath = resolveSqlitePath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  sqliteClient = new Database(dbPath);
  sqliteClient.pragma('journal_mode = WAL');
  sqliteClient.pragma('synchronous = NORMAL');
  sqliteClient.pragma('foreign_keys = ON');
  sqliteClient.pragma('busy_timeout = 5000');
  sqliteClient.pragma('cache_size = -16000');
  sqliteClient.pragma('temp_store = MEMORY');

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
      image_key TEXT NOT NULL,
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
      tflite_vela_key TEXT,
      class_names TEXT NOT NULL DEFAULT '[]',
      logs TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS firmware_builds (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_ino TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      bootloader_key TEXT,
      partitions_key TEXT,
      app_bin_key TEXT,
      flash_size_bytes INTEGER,
      compiler_log TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_versions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      preset TEXT NOT NULL DEFAULT 'YOLO-Swift',
      hardware_config TEXT NOT NULL,
      node_graph TEXT NOT NULL,
      generated_ino TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_datasets_project ON datasets(project_id);
    CREATE INDEX IF NOT EXISTS idx_samples_dataset ON dataset_samples(dataset_id);
    CREATE INDEX IF NOT EXISTS idx_samples_project ON dataset_samples(project_id);
    CREATE INDEX IF NOT EXISTS idx_training_project ON training_jobs(project_id);
    CREATE INDEX IF NOT EXISTS idx_builds_project ON firmware_builds(project_id);
    CREATE INDEX IF NOT EXISTS idx_versions_project ON project_versions(project_id);
  `);

  // Seamlessly migrate existing RustFS-named columns in-place without losing local data
  const migratedColumns: string[] = [];
  const migrations: Array<[string, string, string]> = [
    ['dataset_samples', 'rustfs_image_key', 'image_key'],
    ['training_jobs', 'rustfs_tflite_vela_key', 'tflite_vela_key'],
    ['firmware_builds', 'rustfs_bootloader_key', 'bootloader_key'],
    ['firmware_builds', 'rustfs_partitions_key', 'partitions_key'],
    ['firmware_builds', 'rustfs_app_bin_key', 'app_bin_key'],
  ];
  for (const [table, oldCol, newCol] of migrations) {
    if (renameColumnIfExists(sqliteClient, table, oldCol, newCol)) {
      migratedColumns.push(`${table}.${oldCol}->${newCol}`);
    }
  }
  if (migratedColumns.length > 0) {
    log.info('Migrated legacy storage column names in SQLite', { migratedColumns });
  }

  const jobCols = sqliteClient
    .prepare('PRAGMA table_info(training_jobs)')
    .all() as Array<{ name: string }>;
  if (!jobCols.some((c) => c.name === 'class_names')) {
    sqliteClient.exec("ALTER TABLE training_jobs ADD COLUMN class_names TEXT NOT NULL DEFAULT '[]'");
    log.info('Added class_names column to training_jobs table');
  }

  sqliteDb = drizzle(sqliteClient, { schema });
  sqliteReady = true;

  const staleJobs = await sqliteDb
    .update(schema.trainingJobs)
    .set({ status: 'failed', updatedAt: new Date() })
    .where(inArray(schema.trainingJobs.status, ['queued', 'running', 'compiling_vela']))
    .returning({ id: schema.trainingJobs.id });

  const staleBuilds = await sqliteDb
    .update(schema.firmwareBuilds)
    .set({ status: 'failed' })
    .where(inArray(schema.firmwareBuilds.status, ['queued', 'compiling']))
    .returning({ id: schema.firmwareBuilds.id });

  log.info('SQLite database initialized', {
    dbPath,
    durationMs: Date.now() - startMs,
    recoveredStaleJobs: staleJobs.length,
    recoveredStaleBuilds: staleBuilds.length,
  });

  return { sqliteConnected: true };
}

export function closeDatabase(): void {
  if (!sqliteClient) return;
  try {
    sqliteClient.pragma('wal_checkpoint(PASSIVE)');
    sqliteClient.close();
    log.info('SQLite database closed cleanly');
  } catch (err) {
    log.warn('Error closing SQLite database', { error: err });
  } finally {
    sqliteClient = null;
    sqliteDb = null;
    sqliteReady = false;
  }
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

export async function deleteProject(id: string): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .delete(schema.projects)
    .where(eq(schema.projects.id, id))
    .returning({ id: schema.projects.id });
  return rows.length > 0;
}

export async function listProjectVersions(projectId: string): Promise<ProjectVersionSummary[]> {
  const startMs = Date.now();
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.projectVersions)
    .where(eq(schema.projectVersions.projectId, projectId))
    .orderBy(desc(schema.projectVersions.createdAt));
  const summaries: ProjectVersionSummary[] = [];
  for (const r of rows) {
    try {
      const nodeCount = Array.isArray(r.nodeGraph?.nodes) ? r.nodeGraph.nodes.length : 0;
      const edgeCount = Array.isArray(r.nodeGraph?.edges) ? r.nodeGraph.edges.length : 0;
      summaries.push({
        id: r.id,
        projectId: r.projectId,
        label: r.label,
        notes: r.notes ?? '',
        preset: r.preset ?? 'YOLO-Swift',
        nodeCount,
        edgeCount,
        createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : new Date(Number(r.createdAt) || Date.now()).toISOString(),
      });
    } catch (err) {
      log.warn('Skipping malformed project_versions row', { projectId, versionId: r.id, error: err });
    }
  }
  log.info('Listed project versions', { projectId, count: summaries.length, durationMs: Date.now() - startMs });
  return summaries;
}

export async function getProjectVersion(
  projectId: string,
  versionId: string,
): Promise<ProjectVersionRecord | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.projectVersions)
    .where(
      and(
        eq(schema.projectVersions.projectId, projectId),
        eq(schema.projectVersions.id, versionId),
      ),
    );
  const r = rows[0];
  if (!r) return null;
  if (!r.nodeGraph || !Array.isArray(r.nodeGraph.nodes) || !Array.isArray(r.nodeGraph.edges)) {
    log.error('Stored project version has corrupted nodeGraph', { projectId, versionId });
    throw new Error('Stored version snapshot appears corrupted.');
  }
  return {
    id: r.id,
    projectId: r.projectId,
    label: r.label,
    notes: r.notes ?? '',
    preset: r.preset ?? 'YOLO-Swift',
    nodeCount: r.nodeGraph.nodes.length,
    edgeCount: r.nodeGraph.edges.length,
    hardwareConfig: r.hardwareConfig,
    nodeGraph: r.nodeGraph,
    generatedIno: typeof r.generatedIno === 'string' ? r.generatedIno : '',
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : new Date(Number(r.createdAt) || Date.now()).toISOString(),
  };
}

export async function createProjectVersion(
  version: Omit<ProjectVersionRecord, 'nodeCount' | 'edgeCount'>,
): Promise<ProjectVersionSummary> {
  const startMs = Date.now();
  const db = getDb();
  const createdAt = new Date(version.createdAt);
  await db.insert(schema.projectVersions).values({
    id: version.id,
    projectId: version.projectId,
    label: version.label,
    notes: version.notes,
    preset: version.preset,
    hardwareConfig: version.hardwareConfig,
    nodeGraph: version.nodeGraph,
    generatedIno: version.generatedIno,
    createdAt,
  });
  const nodeCount = Array.isArray(version.nodeGraph?.nodes) ? version.nodeGraph.nodes.length : 0;
  const edgeCount = Array.isArray(version.nodeGraph?.edges) ? version.nodeGraph.edges.length : 0;
  log.info('Created project version snapshot', {
    projectId: version.projectId,
    versionId: version.id,
    label: version.label,
    nodeCount,
    edgeCount,
    inoBytes: version.generatedIno.length,
    durationMs: Date.now() - startMs,
  });
  return {
    id: version.id,
    projectId: version.projectId,
    label: version.label,
    notes: version.notes,
    preset: version.preset,
    nodeCount,
    edgeCount,
    createdAt: createdAt.toISOString(),
  };
}

export async function deleteProjectVersion(
  projectId: string,
  versionId: string,
): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .delete(schema.projectVersions)
    .where(
      and(
        eq(schema.projectVersions.projectId, projectId),
        eq(schema.projectVersions.id, versionId),
      ),
    )
    .returning({ id: schema.projectVersions.id });
  const deleted = rows.length > 0;
  log.info('Deleted project version snapshot', { projectId, versionId, deleted });
  return deleted;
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
        imageKey: s.imageKey,
        imageUrl: `/api/storage/object?key=${encodeURIComponent(s.imageKey)}`,
        width: s.width,
        height: s.height,
        split: s.split === 'val' ? 'val' : 'train',
        yoloAnnotations: s.yoloAnnotations,
        createdAt: s.createdAt.toISOString(),
      })),
  }));
}

export async function getDatasetWithSamples(datasetId: string): Promise<DatasetRecord | null> {
  const db = getDb();
  const dsRows = await db.select().from(schema.datasets).where(eq(schema.datasets.id, datasetId));
  const ds = dsRows[0];
  if (!ds) return null;
  const sampleRows = await db
    .select()
    .from(schema.datasetSamples)
    .where(eq(schema.datasetSamples.datasetId, datasetId))
    .orderBy(desc(schema.datasetSamples.createdAt));
  return {
    id: ds.id,
    projectId: ds.projectId,
    name: ds.name,
    classNames: ds.classNames,
    createdAt: ds.createdAt.toISOString(),
    samples: sampleRows.map((s) => ({
      id: s.id,
      datasetId: s.datasetId,
      projectId: s.projectId,
      filename: s.filename,
      imageKey: s.imageKey,
      imageUrl: `/api/storage/object?key=${encodeURIComponent(s.imageKey)}`,
      width: s.width,
      height: s.height,
      split: s.split === 'val' ? 'val' : 'train',
      yoloAnnotations: s.yoloAnnotations,
      createdAt: s.createdAt.toISOString(),
    })),
  };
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
    imageKey: sample.imageKey,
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
): Promise<{ datasetId: string; projectId: string } | null> {
  const db = getDb();
  const rows = await db
    .update(schema.datasetSamples)
    .set({
      yoloAnnotations,
      ...(split ? { split } : {}),
    })
    .where(eq(schema.datasetSamples.id, sampleId))
    .returning({
      datasetId: schema.datasetSamples.datasetId,
      projectId: schema.datasetSamples.projectId,
    });
  return rows[0] ?? null;
}

export async function deleteDatasetSample(
  sampleId: string,
): Promise<{ imageKey: string; datasetId: string; projectId: string } | null> {
  const db = getDb();
  const rows = await db
    .delete(schema.datasetSamples)
    .where(eq(schema.datasetSamples.id, sampleId))
    .returning({
      imageKey: schema.datasetSamples.imageKey,
      datasetId: schema.datasetSamples.datasetId,
      projectId: schema.datasetSamples.projectId,
    });
  return rows[0] ?? null;
}

export async function deleteEmptyDatasetClass(
  datasetId: string,
  classIndex: number,
): Promise<{ ok: true; dataset: DatasetRecord } | { ok: false; status: number; error: string }> {
  const db = getDb();
  const ds = await getDatasetWithSamples(datasetId);
  if (!ds) {
    return { ok: false, status: 404, error: 'Dataset not found.' };
  }
  if (!Number.isInteger(classIndex) || classIndex < 0 || classIndex >= ds.classNames.length) {
    return { ok: false, status: 400, error: 'Invalid class index.' };
  }
  if (ds.classNames.length <= 1) {
    return { ok: false, status: 409, error: 'Cannot delete the last remaining class.' };
  }

  const targetName = ds.classNames[classIndex];
  const samples = ds.samples ?? [];
  const hasAnnotations = samples.some((s) =>
    s.yoloAnnotations?.some((b) => b.classId === classIndex),
  );
  if (hasAnnotations) {
    return {
      ok: false,
      status: 409,
      error: `Class "${targetName}" still has annotations and cannot be deleted.`,
    };
  }

  const nextClassNames = ds.classNames.filter((_, idx) => idx !== classIndex);
  const sampleUpdates: Array<{ id: string; nextBoxes: YoloBox[] }> = [];
  for (const s of samples) {
    const boxes = s.yoloAnnotations ?? [];
    if (boxes.some((b) => b.classId > classIndex)) {
      const nextBoxes = boxes.map((b) => {
        const nextClassId = b.classId > classIndex ? b.classId - 1 : b.classId;
        return {
          ...b,
          classId: nextClassId,
          className: nextClassNames[nextClassId] ?? b.className,
        };
      });
      sampleUpdates.push({ id: s.id, nextBoxes });
    }
  }

  db.transaction((tx) => {
    tx.update(schema.datasets)
      .set({ classNames: nextClassNames })
      .where(eq(schema.datasets.id, datasetId))
      .run();

    for (const upd of sampleUpdates) {
      tx.update(schema.datasetSamples)
        .set({ yoloAnnotations: upd.nextBoxes })
        .where(eq(schema.datasetSamples.id, upd.id))
        .run();
    }
  });

  const updated = await getDatasetWithSamples(datasetId);
  if (!updated) {
    return { ok: false, status: 500, error: 'Failed to reload dataset after class deletion.' };
  }
  return { ok: true, dataset: updated };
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
    tfliteVelaKey: job.tfliteVelaKey,
    classNames: job.classNames ?? [],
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
      'status' | 'currentEpoch' | 'metrics' | 'tfliteVelaKey' | 'logs'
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
    tfliteVelaKey: r.tfliteVelaKey,
    classNames: Array.isArray(r.classNames) && r.classNames.length > 0 ? r.classNames : undefined,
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
    tfliteVelaKey: r.tfliteVelaKey,
    classNames: Array.isArray(r.classNames) && r.classNames.length > 0 ? r.classNames : undefined,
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
    bootloaderKey: build.bootloaderKey,
    partitionsKey: build.partitionsKey,
    appBinKey: build.appBinKey,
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
      | 'bootloaderKey'
      | 'partitionsKey'
      | 'appBinKey'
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
    bootloaderKey: r.bootloaderKey,
    partitionsKey: r.partitionsKey,
    appBinKey: r.appBinKey,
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
    bootloaderKey: r.bootloaderKey,
    partitionsKey: r.partitionsKey,
    appBinKey: r.appBinKey,
    flashSizeBytes: r.flashSizeBytes ?? undefined,
    compilerLog: r.compilerLog,
    createdAt: r.createdAt.toISOString(),
  }));
}

/**
 * Atomically replaces ONLY the ML state (datasets, dataset_samples, training_jobs)
 * for a given projectId without touching projects, project_versions, or firmware_builds.
 */
export async function replaceProjectMlState(
  projectId: string,
  nextDataset: DatasetRecord,
  nextSamples: DatasetSampleRecord[],
  nextJobs: TrainingJobRecord[],
): Promise<{ previousImageKeys: string[]; previousModelKeys: string[] }> {
  const db = getDb();

  const oldSamples = await db
    .select({ imageKey: schema.datasetSamples.imageKey })
    .from(schema.datasetSamples)
    .where(eq(schema.datasetSamples.projectId, projectId));
  const oldJobs = await db
    .select({ tfliteVelaKey: schema.trainingJobs.tfliteVelaKey })
    .from(schema.trainingJobs)
    .where(eq(schema.trainingJobs.projectId, projectId));

  db.transaction((tx) => {
    tx.delete(schema.trainingJobs).where(eq(schema.trainingJobs.projectId, projectId)).run();
    tx.delete(schema.datasetSamples).where(eq(schema.datasetSamples.projectId, projectId)).run();
    tx.delete(schema.datasets).where(eq(schema.datasets.projectId, projectId)).run();

    tx.insert(schema.datasets)
      .values({
        id: nextDataset.id,
        projectId,
        name: nextDataset.name,
        classNames: nextDataset.classNames,
        createdAt: new Date(nextDataset.createdAt),
      })
      .run();

    for (const s of nextSamples) {
      tx.insert(schema.datasetSamples)
        .values({
          id: s.id,
          datasetId: nextDataset.id,
          projectId,
          filename: s.filename,
          imageKey: s.imageKey,
          width: s.width,
          height: s.height,
          split: s.split,
          yoloAnnotations: s.yoloAnnotations,
          createdAt: new Date(s.createdAt),
        })
        .run();
    }

    for (const j of nextJobs) {
      tx.insert(schema.trainingJobs)
        .values({
          id: j.id,
          projectId,
          datasetId: nextDataset.id,
          modelArch: j.modelArch,
          hyperparams: j.hyperparams,
          status: j.status,
          currentEpoch: j.currentEpoch,
          metrics: j.metrics,
          tfliteVelaKey: j.tfliteVelaKey,
          classNames: j.classNames ?? nextDataset.classNames,
          logs: j.logs ?? [],
          createdAt: new Date(j.createdAt),
          updatedAt: new Date(j.updatedAt),
        })
        .run();
    }
  });

  log.info('Replaced active ML workspace state in SQLite', {
    projectId,
    datasetId: nextDataset.id,
    sampleCount: nextSamples.length,
    jobCount: nextJobs.length,
  });

  return {
    previousImageKeys: oldSamples.map((s) => s.imageKey).filter(Boolean),
    previousModelKeys: oldJobs
      .map((j) => j.tfliteVelaKey)
      .filter((k): k is string => Boolean(k)),
  };
}

