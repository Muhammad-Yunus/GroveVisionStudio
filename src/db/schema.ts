import { pgTable, text, jsonb, timestamp, integer } from 'drizzle-orm/pg-core';
import type {
  HardwareConfig,
  SerializedGraph,
  YoloBox,
  TrainingHyperparams,
  TrainingJobRecord,
} from '../types/studio.ts';

export const projects = pgTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  preset: text('preset').notNull().default('YOLO-Swift'),
  hardwareConfig: jsonb('hardware_config').$type<HardwareConfig>().notNull(),
  nodeGraph: jsonb('node_graph').$type<SerializedGraph>().notNull(),
  generatedIno: text('generated_ino').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const datasets = pgTable('datasets', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  classNames: jsonb('class_names').$type<string[]>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const datasetSamples = pgTable('dataset_samples', {
  id: text('id').primaryKey(),
  datasetId: text('dataset_id')
    .notNull()
    .references(() => datasets.id, { onDelete: 'cascade' }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  filename: text('filename').notNull(),
  rustfsImageKey: text('rustfs_image_key').notNull(),
  width: integer('width').notNull().default(240),
  height: integer('height').notNull().default(240),
  split: text('split').notNull().default('train'),
  yoloAnnotations: jsonb('yolo_annotations').$type<YoloBox[]>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const trainingJobs = pgTable('training_jobs', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  datasetId: text('dataset_id')
    .notNull()
    .references(() => datasets.id, { onDelete: 'cascade' }),
  modelArch: text('model_arch').notNull(),
  hyperparams: jsonb('hyperparams').$type<TrainingHyperparams>().notNull(),
  status: text('status').notNull().default('queued'),
  currentEpoch: integer('current_epoch').notNull().default(0),
  metrics: jsonb('metrics').$type<TrainingJobRecord['metrics']>().notNull(),
  rustfsTfliteVelaKey: text('rustfs_tflite_vela_key'),
  logs: jsonb('logs').$type<string[]>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const firmwareBuilds = pgTable('firmware_builds', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  sourceIno: text('source_ino').notNull(),
  status: text('status').notNull().default('queued'),
  rustfsBootloaderKey: text('rustfs_bootloader_key'),
  rustfsPartitionsKey: text('rustfs_partitions_key'),
  rustfsAppBinKey: text('rustfs_app_bin_key'),
  flashSizeBytes: integer('flash_size_bytes'),
  compilerLog: text('compiler_log').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
