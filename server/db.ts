import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq, desc } from 'drizzle-orm';
import * as schema from '../src/db/schema.ts';
import type {
  ProjectRecord,
  DatasetRecord,
  DatasetSampleRecord,
  TrainingJobRecord,
  FirmwareBuildRecord,
  YoloBox,
} from '../src/types/studio.ts';

const LOCAL_DATA_DIR = path.resolve(process.cwd(), '.data');
const LOCAL_DB_FILE = path.join(LOCAL_DATA_DIR, 'studio-db.json');

interface LocalStore {
  projects: ProjectRecord[];
  datasets: DatasetRecord[];
  samples: DatasetSampleRecord[];
  trainingJobs: TrainingJobRecord[];
  firmwareBuilds: FirmwareBuildRecord[];
}

let pgPool: Pool | null = null;
let pgDb: NodePgDatabase<typeof schema> | null = null;
let postgresReady = false;

function readLocalStore(): LocalStore {
  if (!fs.existsSync(LOCAL_DATA_DIR)) {
    fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(LOCAL_DB_FILE)) {
    const empty: LocalStore = {
      projects: [],
      datasets: [],
      samples: [],
      trainingJobs: [],
      firmwareBuilds: [],
    };
    fs.writeFileSync(LOCAL_DB_FILE, JSON.stringify(empty, null, 2), 'utf8');
    return empty;
  }
  try {
    return JSON.parse(fs.readFileSync(LOCAL_DB_FILE, 'utf8')) as LocalStore;
  } catch {
    return {
      projects: [],
      datasets: [],
      samples: [],
      trainingJobs: [],
      firmwareBuilds: [],
    };
  }
}

function writeLocalStore(store: LocalStore): void {
  if (!fs.existsSync(LOCAL_DATA_DIR)) {
    fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(LOCAL_DB_FILE, JSON.stringify(store, null, 2), 'utf8');
}

export async function initDatabase(): Promise<{ postgresConnected: boolean }> {
  const host = process.env.DB_HOST?.trim();
  const port = Number(process.env.DB_PORT || 5432);
  const database = process.env.DB_NAME?.trim();
  const user = process.env.DB_USER?.trim();
  const password = process.env.DB_PASSWORD ?? '';
  const ssl = process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false;

  if (!host || !database || !user || host === 'your-postgres-host') {
    postgresReady = false;
    const store = readLocalStore();
    let changed = false;
    for (const j of store.trainingJobs) {
      if (j.status === 'queued' || j.status === 'running' || j.status === 'compiling_vela') {
        j.status = 'failed';
        j.logs = [...(j.logs || []), '[SYSTEM] Marked failed after server restart.'].slice(-200);
        j.updatedAt = new Date().toISOString();
        changed = true;
      }
    }
    for (const b of store.firmwareBuilds) {
      if (b.status === 'queued' || b.status === 'compiling') {
        b.status = 'failed';
        b.compilerLog = `${b.compilerLog ? b.compilerLog + '\n' : ''}[SYSTEM] Build interrupted by server restart.`;
        changed = true;
      }
    }
    if (changed) writeLocalStore(store);
    return { postgresConnected: false };
  }

  try {
    pgPool = new Pool({
      host,
      port,
      database,
      user,
      password,
      ssl,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        preset TEXT NOT NULL DEFAULT 'YOLO-Swift',
        hardware_config JSONB NOT NULL,
        node_graph JSONB NOT NULL,
        generated_ino TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS datasets (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        class_names JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
        yolo_annotations JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS training_jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
        model_arch TEXT NOT NULL,
        hyperparams JSONB NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        current_epoch INTEGER NOT NULL DEFAULT 0,
        metrics JSONB NOT NULL,
        rustfs_tflite_vela_key TEXT,
        logs JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await pgPool.query(`
      UPDATE training_jobs
      SET status = 'failed', updated_at = NOW()
      WHERE status IN ('queued', 'running', 'compiling_vela');
    `);
    await pgPool.query(`
      UPDATE firmware_builds
      SET status = 'failed'
      WHERE status IN ('queued', 'compiling');
    `);
    pgDb = drizzle(pgPool, { schema });
    postgresReady = true;
    return { postgresConnected: true };
  } catch (err) {
    console.warn('[DB] PostgreSQL unavailable, using local store fallback:', (err as Error).message);
    postgresReady = false;
    pgPool = null;
    pgDb = null;
    return { postgresConnected: false };
  }
}

export function isPostgresConnected(): boolean {
  return postgresReady && pgDb !== null;
}

export async function listProjects(): Promise<ProjectRecord[]> {
  if (pgDb) {
    const rows = await pgDb.select().from(schema.projects).orderBy(desc(schema.projects.updatedAt));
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
  const store = readLocalStore();
  return [...store.projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getProject(id: string): Promise<ProjectRecord | null> {
  if (pgDb) {
    const rows = await pgDb.select().from(schema.projects).where(eq(schema.projects.id, id));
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
  const store = readLocalStore();
  return store.projects.find((p) => p.id === id) ?? null;
}

export async function upsertProject(project: ProjectRecord): Promise<ProjectRecord> {
  const now = new Date();
  if (pgDb) {
    await pgDb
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

  const store = readLocalStore();
  const updated = { ...project, updatedAt: now.toISOString() };
  const idx = store.projects.findIndex((p) => p.id === project.id);
  if (idx >= 0) store.projects[idx] = updated;
  else store.projects.push(updated);
  writeLocalStore(store);
  return updated;
}

export async function listDatasetsByProject(projectId: string): Promise<DatasetRecord[]> {
  if (pgDb) {
    const dsRows = await pgDb
      .select()
      .from(schema.datasets)
      .where(eq(schema.datasets.projectId, projectId))
      .orderBy(desc(schema.datasets.createdAt));

    const sampleRows = await pgDb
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

  const store = readLocalStore();
  return store.datasets
    .filter((d) => d.projectId === projectId)
    .map((d) => ({
      ...d,
      samples: store.samples
        .filter((s) => s.datasetId === d.id)
        .map((s) => ({
          ...s,
          imageUrl: `/api/storage/object?key=${encodeURIComponent(s.rustfsImageKey)}`,
        })),
    }));
}

export async function upsertDataset(dataset: DatasetRecord): Promise<DatasetRecord> {
  if (pgDb) {
    await pgDb
      .insert(schema.datasets)
      .values({
        id: dataset.id,
        projectId: dataset.projectId,
        name: dataset.name,
        classNames: dataset.classNames,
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

  const store = readLocalStore();
  const idx = store.datasets.findIndex((d) => d.id === dataset.id);
  const clean: DatasetRecord = {
    id: dataset.id,
    projectId: dataset.projectId,
    name: dataset.name,
    classNames: dataset.classNames,
    createdAt: dataset.createdAt,
  };
  if (idx >= 0) store.datasets[idx] = clean;
  else store.datasets.push(clean);
  writeLocalStore(store);
  return dataset;
}

export async function addDatasetSample(sample: DatasetSampleRecord): Promise<DatasetSampleRecord> {
  if (pgDb) {
    await pgDb.insert(schema.datasetSamples).values({
      id: sample.id,
      datasetId: sample.datasetId,
      projectId: sample.projectId,
      filename: sample.filename,
      rustfsImageKey: sample.rustfsImageKey,
      width: sample.width,
      height: sample.height,
      split: sample.split,
      yoloAnnotations: sample.yoloAnnotations,
    });
    return sample;
  }

  const store = readLocalStore();
  store.samples.unshift(sample);
  writeLocalStore(store);
  return sample;
}

export async function updateSampleAnnotations(
  sampleId: string,
  yoloAnnotations: YoloBox[],
  split?: 'train' | 'val',
): Promise<boolean> {
  if (pgDb) {
    const rows = await pgDb
      .update(schema.datasetSamples)
      .set({
        yoloAnnotations,
        ...(split ? { split } : {}),
      })
      .where(eq(schema.datasetSamples.id, sampleId))
      .returning({ id: schema.datasetSamples.id });
    return rows.length > 0;
  }
  const store = readLocalStore();
  const target = store.samples.find((s) => s.id === sampleId);
  if (!target) return false;
  target.yoloAnnotations = yoloAnnotations;
  if (split) target.split = split;
  writeLocalStore(store);
  return true;
}

export async function deleteDatasetSample(sampleId: string): Promise<string | null> {
  if (pgDb) {
    const rows = await pgDb
      .delete(schema.datasetSamples)
      .where(eq(schema.datasetSamples.id, sampleId))
      .returning();
    return rows[0]?.rustfsImageKey ?? null;
  }
  const store = readLocalStore();
  const idx = store.samples.findIndex((s) => s.id === sampleId);
  if (idx < 0) return null;
  const [removed] = store.samples.splice(idx, 1);
  writeLocalStore(store);
  return removed.rustfsImageKey;
}

export async function createTrainingJob(job: TrainingJobRecord): Promise<TrainingJobRecord> {
  if (pgDb) {
    await pgDb.insert(schema.trainingJobs).values({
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
    });
    return job;
  }
  const store = readLocalStore();
  store.trainingJobs.unshift(job);
  writeLocalStore(store);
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
  if (pgDb) {
    await pgDb
      .update(schema.trainingJobs)
      .set({
        ...patch,
        updatedAt: new Date(),
      })
      .where(eq(schema.trainingJobs.id, jobId));
    return;
  }
  const store = readLocalStore();
  const job = store.trainingJobs.find((j) => j.id === jobId);
  if (job) {
    Object.assign(job, patch, { updatedAt: new Date().toISOString() });
    writeLocalStore(store);
  }
}

export async function getTrainingJob(jobId: string): Promise<TrainingJobRecord | null> {
  if (pgDb) {
    const rows = await pgDb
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
  const store = readLocalStore();
  return store.trainingJobs.find((j) => j.id === jobId) ?? null;
}

export async function listTrainingJobsByProject(projectId: string): Promise<TrainingJobRecord[]> {
  if (pgDb) {
    const rows = await pgDb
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
  const store = readLocalStore();
  return store.trainingJobs.filter((j) => j.projectId === projectId);
}

export async function createFirmwareBuild(build: FirmwareBuildRecord): Promise<FirmwareBuildRecord> {
  if (pgDb) {
    await pgDb.insert(schema.firmwareBuilds).values({
      id: build.id,
      projectId: build.projectId,
      sourceIno: build.sourceIno,
      status: build.status,
      rustfsBootloaderKey: build.rustfsBootloaderKey,
      rustfsPartitionsKey: build.rustfsPartitionsKey,
      rustfsAppBinKey: build.rustfsAppBinKey,
      flashSizeBytes: build.flashSizeBytes,
      compilerLog: build.compilerLog,
    });
    return build;
  }
  const store = readLocalStore();
  store.firmwareBuilds.unshift(build);
  writeLocalStore(store);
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
  if (pgDb) {
    await pgDb
      .update(schema.firmwareBuilds)
      .set(patch)
      .where(eq(schema.firmwareBuilds.id, buildId));
    return;
  }
  const store = readLocalStore();
  const build = store.firmwareBuilds.find((b) => b.id === buildId);
  if (build) {
    Object.assign(build, patch);
    writeLocalStore(store);
  }
}

export async function getFirmwareBuild(buildId: string): Promise<FirmwareBuildRecord | null> {
  if (pgDb) {
    const rows = await pgDb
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
  const store = readLocalStore();
  return store.firmwareBuilds.find((b) => b.id === buildId) ?? null;
}

export async function listFirmwareBuildsByProject(projectId: string): Promise<FirmwareBuildRecord[]> {
  if (pgDb) {
    const rows = await pgDb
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
  const store = readLocalStore();
  return store.firmwareBuilds.filter((b) => b.projectId === projectId);
}
