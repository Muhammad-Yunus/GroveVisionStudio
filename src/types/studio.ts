export type WorkbenchMode = 'node-graph' | 'split' | 'code' | 'train-ml';

export type TransportProtocol = 'uart' | 'i2c';

export type LineEnding = 'none' | 'nl' | 'cr' | 'nlcr';

export type ConsoleTabId = 'system' | 'serial' | 'build' | 'training' | 'problems';

export interface HardwareConfig {
  boardTarget: 'XIAO_ESP32S3';
  visionModule: 'Grove_Vision_AI_V2';
  sensor: 'OV5647';
  transport: TransportProtocol;
  baudRate: number;
  uartRxPin: number; // GPIO 44 (D7/RX)
  uartTxPin: number; // GPIO 43 (D6/TX)
  i2cSdaPin: number; // GPIO 5 (D4/SDA)
  i2cSclPin: number; // GPIO 6 (D5/SCL)
  wifiMode: 'AP' | 'STA';
  wifiSsid: string;
  wifiPassword: string;
  webServerPort: number;
  selectedModelName: string;
  inputResolution: '192x192' | '240x240' | '320x240';
}

export type StudioNodeCategory =
  | 'sources'
  | 'ai-ml'
  | 'transport'
  | 'vision-logic'
  | 'outputs';

export type StudioNodeKind =
  | 'camera_ov5647'
  | 'yolo_swift_detector'
  | 'fomo_detector'
  | 'pose_estimation'
  | 'image_classification'
  | 'sscma_uart_client'
  | 'sscma_i2c_client'
  | 'object_tracker_sort'
  | 'object_counter_line'
  | 'roi_zone_filter'
  | 'detection_filter'
  | 'temporal_debounce'
  | 'wifi_ap_station'
  | 'mdns_responder'
  | 'async_webserver'
  | 'web_canvas_drawer'
  | 'pwm_servo_tracker'
  | 'buzzer_led_alert'
  | 'gpio_trigger'
  | 'sd_card_logger'
  | 'serial_telemetry_bridge'
  | 'http_webhook_post';

export interface StudioNodeData extends Record<string, unknown> {
  kind: StudioNodeKind;
  title: string;
  category: StudioNodeCategory;
  params: Record<string, string | number | boolean>;
  showPreview?: boolean;
  previewImageUrl?: string;
}

export type EdgeSignalType =
  | 'csi_frame'
  | 'sscma_stream'
  | 'detections'
  | 'tracks'
  | 'trigger'
  | 'network'
  | 'data';

export interface SerializedGraphEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  label?: string;
  signalType?: EdgeSignalType;
  enabled?: boolean;
  notes?: string;
}

export interface SerializedGraph {
  nodes: Array<{
    id: string;
    type: string;
    position: { x: number; y: number };
    data: StudioNodeData;
  }>;
  edges: SerializedGraphEdge[];
}

export type GraphActionProposal =
  | {
      type: 'add_node';
      id?: string;
      kind: StudioNodeKind;
      title?: string;
      params?: Record<string, string | number | boolean>;
      position?: { x: number; y: number };
    }
  | {
      type: 'update_node_params';
      nodeId: string;
      params: Record<string, string | number | boolean>;
    }
  | {
      type: 'remove_node';
      nodeId: string;
    }
  | {
      type: 'add_edge';
      source: string;
      target: string;
      label?: string;
      signalType?: EdgeSignalType;
    }
  | {
      type: 'remove_edge';
      edgeId?: string;
      source?: string;
      target?: string;
    }
  | {
      type: 'set_edge_enabled';
      edgeId: string;
      enabled: boolean;
    };

export interface AiChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AiDryRunResult {
  applied: number;
  skipped: string[];
  resultingValid: boolean;
  resultingProblems: string[];
  newProblems: string[];
  resolvedProblems: string[];
}

export interface AiAgentToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AiAgentToolResultPayload {
  call_id: string;
  name: string;
  result: string;
  is_error?: boolean;
}

export interface AiAgentStepTrace {
  id: string;
  toolName: string;
  argsSummary: string;
  rawArgs: Record<string, unknown>;
  status: 'running' | 'awaiting_approval' | 'succeeded' | 'failed' | 'rejected' | 'skipped';
  resultSummary?: string;
  rawResult?: string;
  requiresConfirmation?: boolean;
}

export interface AiAgentStepResponse {
  interactionId: string | null;
  assistantText: string;
  toolCalls: AiAgentToolCall[];
  done: boolean;
  model: string;
}

export interface AiCompileResult {
  status: 'succeeded' | 'failed';
  buildId?: string;
  compilerLogTail: string;
  errors: string[];
  flashSizeBytes?: number;
}

export interface AiFlashResult {
  ok: boolean;
  message: string;
}

export interface ProjectRecord {
  id: string;
  name: string;
  preset: string;
  hardwareConfig: HardwareConfig;
  nodeGraph: SerializedGraph;
  generatedIno: string;
  updatedAt: string;
}

export interface ProjectVersionSummary {
  id: string;
  projectId: string;
  label: string;
  notes: string;
  preset: string;
  nodeCount: number;
  edgeCount: number;
  createdAt: string;
}

export interface ProjectVersionRecord extends ProjectVersionSummary {
  hardwareConfig: HardwareConfig;
  nodeGraph: SerializedGraph;
  generatedIno: string;
}

export interface YoloBox {
  id: string;
  classId: number;
  className: string;
  /** Normalized center x (0..1) */
  x: number;
  /** Normalized center y (0..1) */
  y: number;
  /** Normalized width (0..1) */
  w: number;
  /** Normalized height (0..1) */
  h: number;
}

export interface DatasetSampleRecord {
  id: string;
  datasetId: string;
  projectId: string;
  filename: string;
  imageKey: string;
  imageUrl: string;
  width: number;
  height: number;
  split: 'train' | 'val';
  yoloAnnotations: YoloBox[];
  createdAt: string;
}

export interface DatasetRecord {
  id: string;
  projectId: string;
  name: string;
  classNames: string[];
  createdAt: string;
  samples?: DatasetSampleRecord[];
}

export interface TrainingMetricsPoint {
  epoch: number;
  loss: number;
  boxLoss: number | null;
  clsLoss: number | null;
  map50: number;
  map5095: number | null;
}

export interface TrainingHyperparams {
  epochs: number;
  batchSize: number;
  learningRate: number;
  inputSize: 96 | 192 | 240;
  augmentFlip: boolean;
  augmentMosaic: boolean;
  pruneSparsity: number; // 0 = disabled, 0.2 = 20% L1 Conv2d weight pruning before export
  int8Quantize: boolean;
}

export interface TrainingJobRecord {
  id: string;
  projectId: string;
  datasetId: string;
  modelArch: 'swift_yolo_tiny' | 'swift_yolo_240' | 'fomo_mobilenetv2';
  hyperparams: TrainingHyperparams;
  status: 'queued' | 'running' | 'compiling_vela' | 'completed' | 'failed';
  currentEpoch: number;
  metrics: {
    history: TrainingMetricsPoint[];
    latestMap50: number;
    latestLoss: number;
    npuSramKb: number;
    modelSizeKb: number;
    estimatedLatencyMs: number;
    velaOptimized: boolean;
  };
  tfliteVelaKey: string | null;
  classNames?: string[];
  logs: string[];
  createdAt: string;
  updatedAt: string;
}

export type VisionTaskType =
  | 'object_detections'
  | 'fomo_centroid'
  | 'image_classification'
  | 'pose_estimation'
  | 'custom';

export interface ModelWorkspaceSummary {
  taskType: VisionTaskType;
  projectSlug: string;
  projectName: string;
  description: string;
  relativePath: string;
  modelArch: TrainingJobRecord['modelArch'];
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

export interface ActiveModelWorkspaceRef {
  taskType: VisionTaskType;
  projectSlug: string;
  projectName: string;
  relativePath: string;
  updatedAt: string;
}

export interface FirmwareBuildRecord {
  id: string;
  projectId: string;
  sourceIno: string;
  status: 'queued' | 'compiling' | 'succeeded' | 'failed';
  bootloaderKey: string | null;
  partitionsKey: string | null;
  appBinKey: string | null;
  flashSizeBytes?: number;
  compilerLog: string;
  createdAt: string;
}

export interface ConsoleLogEntry {
  id: string;
  tab: ConsoleTabId;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'success' | 'rx' | 'tx';
  message: string;
}

export interface SscmaBox {
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
  target: number;
  label?: string;
}

export interface SscmaKeypoint {
  box: SscmaBox;
  points: Array<[number, number, number?]>;
}

export interface SscmaClassResult {
  score: number;
  target: number;
  label?: string;
}

export interface SscmaInferencePayload {
  type: number;
  name: string;
  code: number;
  data?: {
    perf?: [number, number, number]; // [preprocess_ms, infer_ms, postprocess_ms]
    boxes?: Array<[number, number, number, number, number, number]>;
    classes?: Array<[number, number]>;
    points?: Array<[number, number, number?, number?, number?]>;
    keypoints?: Array<{
      box: [number, number, number, number, number, number];
      points: Array<[number, number, number]>;
    }>;
    image?: string; // Base64 JPEG
    resolution?: [number, number];
    count?: number;
  };
}

export interface DeviceModelInfo {
  id?: number;
  type?: number;
  address?: number;
  size?: number;
  name?: string;
  version?: string;
  category?: string;
  algorithm?: string;
  modelType?: string;
  description?: string;
  classes: string[];
  hasInfoMetadata: boolean;
  updatedAt: string;
}

export interface EnvironmentCapabilities {
  sqliteConnected: boolean;
  storageReady: boolean;
  projectsRoot: string;
  arduinoCliAvailable: boolean;
  colabGpuAvailable: boolean;
  gpuName: string | null;
  pythonAvailable?: boolean;
  sscmaAvailable: boolean;
  velaAvailable: boolean;
  hostPlatform?: string;
  geminiConfigured: boolean;
}
