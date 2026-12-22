import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
import type {
  HardwareConfig,
  SerializedGraph,
  YoloBox,
  TrainingHyperparams,
  TrainingJobRecord,
} from '../types/studio.ts';

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  preset: text('preset').notNull().default('YOLO-Swift'),
  hardwareConfig: text('hardware_config', { mode: 'json' }).$type<HardwareConfig>().notNull(),
  nodeGraph: text('node_graph', { mode: 'json' }).$type<SerializedGraph>().notNull(),
  generatedIno: text('generated_ino').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .$defaultFn(() => new Date())
    .notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .$defaultFn(() => new Date())
    .notNull(),
});

export const datasets = sqliteTable('datasets', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  classNames: text('class_names', { mode: 'json' }).$type<string[]>().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .$defaultFn(() => new Date())
    .notNull(),
});

export const datasetSamples = sqliteTable('dataset_samples', {
  id: text('id').primaryKey(),
  datasetId: text('dataset_id')
    .notNull()
    .references(() => datasets.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  filename: text('filename').notNull(),
  imageKey: text('image_key').notNull(),
  width: integer('width').notNull().default(240),
  height: integer('height').notNull().default(240),
  split: text('split').notNull().default('train'),
  yoloAnnotations: text('yolo_annotations', { mode: 'json' }).$type<YoloBox[]>().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .$defaultFn(() => new Date())
    .notNull(),
});

export const trainingJobs = sqliteTable('training_jobs', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  datasetId: text('dataset_id')
    .notNull()
    .references(() => datasets.id, { onDelete: 'cascade' }),
  modelArch: text('model_arch').notNull(),
  hyperparams: text('hyperparams', { mode: 'json' }).$type<TrainingHyperparams>().notNull(),
  status: text('status').notNull().default('queued'),
  currentEpoch: integer('current_epoch').notNull().default(0),
  metrics: text('metrics', { mode: 'json' }).$type<TrainingJobRecord['metrics']>().notNull(),
  tfliteVelaKey: text('tflite_vela_key'),
  classNames: text('class_names', { mode: 'json' }).$type<string[]>().notNull().default([]),
  logs: text('logs', { mode: 'json' }).$type<string[]>().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .$defaultFn(() => new Date())
    .notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .$defaultFn(() => new Date())
    .notNull(),
});

export const firmwareBuilds = sqliteTable('firmware_builds', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  sourceIno: text('source_ino').notNull(),
  status: text('status').notNull().default('queued'),
  bootloaderKey: text('bootloader_key'),
  partitionsKey: text('partitions_key'),
  appBinKey: text('app_bin_key'),
  flashSizeBytes: integer('flash_size_bytes'),
  compilerLog: text('compiler_log').notNull().default(''),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .$defaultFn(() => new Date())
    .notNull(),
});

export const projectVersions = sqliteTable('project_versions', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  notes: text('notes').notNull().default(''),
  preset: text('preset').notNull().default('YOLO-Swift'),
  hardwareConfig: text('hardware_config', { mode: 'json' }).$type<HardwareConfig>().notNull(),
  nodeGraph: text('node_graph', { mode: 'json' }).$type<SerializedGraph>().notNull(),
  generatedIno: text('generated_ino').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .$defaultFn(() => new Date())
    .notNull(),
});
