import React, { useEffect, useRef, useState } from 'react';
import {
  Usb,
  Unplug,
  Camera,
  Video,
  Sliders,
  Eye,
  EyeOff,
  RefreshCw,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Info,
  Zap,
  Trash2,
} from 'lucide-react';
import {
  NODE_CATALOG,
  getAiOutputContract,
  getNodeRuntimeTarget,
  inferEdgeContract,
} from '../codegen/arduinoGenerator';
import type {
  DeviceModelInfo,
  EdgeSignalType,
  SerializedGraph,
  SerializedGraphEdge,
  SscmaInferencePayload,
  StudioNodeData,
  TrainingJobRecord,
} from '../types/studio';

interface RightDebugPaneProps {
  groveConnected: boolean;
  xiaoConnected: boolean;
  latestPayload: SscmaInferencePayload | null;
  classNames: string[];
  classNamesSourceLabel?: string;
  deviceModelInfo?: DeviceModelInfo | null;
  trainedModels?: TrainingJobRecord[];
  selectedNode: { id: string; data: StudioNodeData } | null;
  selectedEdge?: SerializedGraphEdge | null;
  graph?: SerializedGraph;
  onConnectGrove: () => void;
  onDisconnectGrove: () => void;
  onConnectXiao: () => void;
  onDisconnectXiao: () => void;
  onCaptureSample: () => void;
  onRefreshDeviceModel?: () => void;
  onOpenTrainMl?: () => void;
  onFlashModel?: (opts: {
    modelKey?: string;
    localFile?: File;
    modelName?: string;
    classNames?: string[];
  }) => void;
  onSetScoreThreshold?: (score: number) => void;
  onSetIouThreshold?: (iou: number) => void;
  readOnly?: boolean;
  onRequestSaveAs?: () => void;
  onUpdateNodeParam: (nodeId: string, key: string, value: string | number | boolean) => void;
  onUpdateNodeParams?: (nodeId: string, patch: Record<string, string | number | boolean>) => void;
  onUpdateEdge?: (edgeId: string, patch: Partial<SerializedGraphEdge>) => void;
  onDeleteEdge?: (edgeId: string) => void;
  onDeleteNode?: (nodeId: string) => void;
}

const BOX_PALETTE = ['#0078D4', '#008272', '#D97706', '#8764B8', '#A4262C'];

const NumericParamInput: React.FC<{
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onCommit: (next: number) => void;
}> = ({ value, min, max, step, onCommit }) => {
  const [draft, setDraft] = useState<string>(Number.isFinite(value) ? String(value) : '0');

  useEffect(() => {
    setDraft(Number.isFinite(value) ? String(value) : '0');
  }, [value]);

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={(e) => {
        const nextStr = e.target.value;
        setDraft(nextStr);
        if (nextStr.trim() !== '' && nextStr !== '-') {
          const parsed = Number(nextStr);
          if (Number.isFinite(parsed)) {
            onCommit(parsed);
          }
        }
      }}
      onBlur={() => {
        const parsed = Number(draft);
        if (draft.trim() === '' || !Number.isFinite(parsed)) {
          setDraft(Number.isFinite(value) ? String(value) : '0');
        }
      }}
      className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] text-[12px] font-mono-tabular focus:border-[#0078D4] focus:outline-none"
    />
  );
};

interface ParamOption {
  value: string | number;
  label: string;
}

interface ParamMeta {
  label?: string;
  hint?: string;
  placeholder?: string;
  secret?: boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: ParamOption[];
  numeric?: boolean;
}

const XIAO_PIN_OPTIONS: ParamOption[] = [
  { value: 1, label: 'GPIO 1 (D0 / A0)' },
  { value: 2, label: 'GPIO 2 (D1 / A1)' },
  { value: 3, label: 'GPIO 3 (D2 / A2)' },
  { value: 4, label: 'GPIO 4 (D3 / WE2 RST — avoid!)' },
  { value: 5, label: 'GPIO 5 (D4 / SDA)' },
  { value: 6, label: 'GPIO 6 (D5 / SCL)' },
  { value: 7, label: 'GPIO 7 (D8 / SCK)' },
  { value: 8, label: 'GPIO 8 (D9 / MISO)' },
  { value: 9, label: 'GPIO 9 (D10 / MOSI)' },
  { value: 21, label: 'GPIO 21 (SD_CS)' },
  { value: 43, label: 'GPIO 43 (D6 / TX)' },
  { value: 44, label: 'GPIO 44 (D7 / RX)' },
];

const PARAM_META: Record<string, ParamMeta> = {
  resolution: {
    label: 'Frame Coordinate Size (ESP32 Overlay)',
    hint: 'Used for HTML canvas sizing and ROI/tripwire pixel math. Does not reconfigure Grove V2 camera firmware.',
    options: [
      { value: '96x96', label: '96x96 (FOMO Ultra-Fast)' },
      { value: '128x128', label: '128x128' },
      { value: '192x192', label: '192x192 (Swift-YOLO Default)' },
      { value: '240x240', label: '240x240 (Balanced)' },
      { value: '320x240', label: '320x240 (QVGA)' },
      { value: '320x320', label: '320x320 (High Detail)' },
      { value: '640x480', label: '640x480 (VGA)' },
    ],
  },
  confidenceMin: {
    label: 'ESP32 Min Score Filter (%)',
    hint: 'Filters results inside XIAO ESP32S3 C++. For live Grove V2 threshold, use AT+TSCORE in Video Stream.',
    min: 1,
    max: 99,
    step: 1,
  },
  topK: { label: 'Top-K Classes', min: 1, max: 10, step: 1 },
  drawSkeleton: { label: 'Draw Pose Skeleton' },
  baudRate: {
    label: 'Baud Rate (bps)',
    numeric: true,
    options: [
      { value: 9600, label: '9600' },
      { value: 57600, label: '57600' },
      { value: 115200, label: '115200 (USB Default)' },
      { value: 230400, label: '230400' },
      { value: 460800, label: '460800' },
      { value: 921600, label: '921600 (SSCMA Default)' },
      { value: 1500000, label: '1500000' },
      { value: 2000000, label: '2000000' },
    ],
  },
  rxBufferBytes: {
    label: 'UART RX Buffer (bytes)',
    numeric: true,
    options: [
      { value: 8192, label: '8192 (8 KB)' },
      { value: 16384, label: '16384 (16 KB Default)' },
      { value: 32768, label: '32768 (32 KB)' },
      { value: 65536, label: '65536 (64 KB)' },
    ],
  },
  rxPin: { label: 'UART RX Pin', numeric: true, options: XIAO_PIN_OPTIONS },
  txPin: { label: 'UART TX Pin', numeric: true, options: XIAO_PIN_OPTIONS },
  sdaPin: { label: 'I2C SDA Pin', numeric: true, options: XIAO_PIN_OPTIONS },
  sclPin: { label: 'I2C SCL Pin', numeric: true, options: XIAO_PIN_OPTIONS },
  gpioPin: { label: 'GPIO Output Pin', numeric: true, options: XIAO_PIN_OPTIONS },
  csPin: { label: 'microSD CS Pin', numeric: true, options: XIAO_PIN_OPTIONS },
  includeImage: { label: 'Include JPEG Image Frame' },
  i2cAddress: {
    label: 'I2C Address',
    options: [
      { value: '0x62', label: '0x62 (Default)' },
      { value: '0x63', label: '0x63' },
      { value: '0x64', label: '0x64' },
      { value: '0x65', label: '0x65' },
    ],
  },
  clockHz: {
    label: 'I2C Clock (Hz)',
    numeric: true,
    options: [
      { value: 100000, label: '100 kHz (Standard)' },
      { value: 400000, label: '400 kHz (Fast Mode)' },
      { value: 1000000, label: '1 MHz (Fast Mode+)' },
    ],
  },
  targetClassId: { label: 'Target Class ID (-1 = all)', min: -1, max: 1000, step: 1 },
  minScore: { label: 'Min Score (%)', min: 1, max: 100, step: 1 },
  maxDetections: { label: 'Max Detections', min: 1, max: 64, step: 1 },
  xPct: { label: 'ROI X (%)', min: 0, max: 95, step: 1 },
  yPct: { label: 'ROI Y (%)', min: 0, max: 95, step: 1 },
  wPct: { label: 'ROI Width (%)', min: 5, max: 100, step: 1 },
  hPct: { label: 'ROI Height (%)', min: 5, max: 100, step: 1 },
  minDwellMs: { label: 'Min Dwell Time (ms)', min: 0, max: 600000, step: 50 },
  filterOutside: { label: 'Filter Out Boxes Outside ROI' },
  maxTracks: { label: 'Max Active Tracks', min: 4, max: 32, step: 1 },
  iouThresholdPct: { label: 'Match IoU Threshold (%)', min: 5, max: 95, step: 1 },
  maxDistPx: { label: 'Max Centroid Distance (px)', min: 5, max: 500, step: 1 },
  maxMissedFrames: { label: 'Max Missed Frames', min: 1, max: 60, step: 1 },
  orientation: {
    label: 'Tripwire Orientation',
    options: [
      { value: 'vertical', label: 'Vertical Line (Left ↔ Right)' },
      { value: 'horizontal', label: 'Horizontal Line (Top ↔ Bottom)' },
    ],
  },
  linePosPct: { label: 'Line Position (%)', min: 5, max: 95, step: 1 },
  minTrackAge: { label: 'Min Track Age (frames)', min: 1, max: 30, step: 1 },
  bidirectional: { label: 'Bidirectional (IN & OUT)' },
  minFrames: { label: 'Consecutive Hit Frames', min: 1, max: 60, step: 1 },
  holdMs: { label: 'Latch / Hold Time (ms)', min: 0, max: 600000, step: 100 },
  mode: {
    label: 'WiFi Mode',
    options: [
      { value: 'AP', label: 'AP (Access Point / Hotspot)' },
      { value: 'STA', label: 'STA (Connect to Router)' },
      { value: 'AP_STA', label: 'AP + STA (Both Active)' },
    ],
  },
  wifiMode: {
    label: 'WiFi Mode',
    options: [
      { value: 'AP', label: 'AP (Access Point / Hotspot)' },
      { value: 'STA', label: 'STA (Connect to Router)' },
      { value: 'AP_STA', label: 'AP + STA (Both Active)' },
    ],
  },
  apSsid: { label: 'Hotspot (AP) SSID', placeholder: 'Grove_Studio_AP' },
  apPassword: {
    label: 'Hotspot (AP) Password',
    secret: true,
    placeholder: 'Min 8 chars (or empty for open AP)',
    hint: 'ESP32 SoftAP requires >= 8 chars or empty for open hotspot.',
  },
  staSsid: { label: 'Router (STA) SSID', placeholder: 'MyHomeWiFi' },
  staPassword: {
    label: 'Router (STA) Password',
    secret: true,
    placeholder: 'Router WiFi password',
  },
  channel: {
    label: 'AP WiFi Channel',
    numeric: true,
    options: Array.from({ length: 13 }, (_, i) => ({ value: i + 1, label: `Channel ${i + 1}` })),
  },
  hiddenSsid: { label: 'Hide AP SSID Broadcast' },
  apFallback: { label: 'Fallback to SoftAP if STA Fails' },
  connectTimeoutSec: { label: 'STA Connect Timeout (s)', min: 3, max: 60, step: 1 },
  wifiConnectTimeoutSec: { label: 'STA Connect Timeout (s)', min: 3, max: 60, step: 1 },
  hostname: { label: 'mDNS Hostname (.local)', placeholder: 'grove-vision' },
  port: { label: 'HTTP Port', min: 1, max: 65535, step: 1 },
  route: { label: 'Stream JSON Route', placeholder: '/api/stream' },
  refreshIntervalMs: {
    label: 'Dashboard Poll Interval',
    numeric: true,
    options: [
      { value: 80, label: '80 ms (~12 FPS)' },
      { value: 120, label: '120 ms (~8 FPS)' },
      { value: 160, label: '160 ms (~6 FPS Default)' },
      { value: 250, label: '250 ms (4 FPS)' },
      { value: 500, label: '500 ms (2 FPS)' },
      { value: 1000, label: '1000 ms (1 FPS)' },
    ],
  },
  enableCors: { label: 'Enable CORS Header (*)' },
  dashboardTitle: { label: 'Dashboard Page Title', placeholder: 'Grove Vision Live Preview' },
  drawBoxes: { label: 'Draw Bounding Boxes' },
  drawTrackIds: { label: 'Draw Track IDs' },
  drawTrails: { label: 'Draw Motion Trails' },
  drawTripwire: { label: 'Draw Tripwire Line' },
  drawRoiZone: { label: 'Draw ROI Zone' },
  strokeWidth: {
    label: 'Box Stroke Width',
    numeric: true,
    options: [
      { value: 1, label: '1 px' },
      { value: 2, label: '2 px (Default)' },
      { value: 3, label: '3 px' },
      { value: 4, label: '4 px' },
      { value: 5, label: '5 px' },
      { value: 6, label: '6 px' },
    ],
  },
  boxColor: {
    label: 'Box / Accent Color',
    options: [
      { value: '#0078D4', label: 'Blue (#0078D4)' },
      { value: '#008272', label: 'Teal (#008272)' },
      { value: '#107C10', label: 'Green (#107C10)' },
      { value: '#D97706', label: 'Amber (#D97706)' },
      { value: '#D13438', label: 'Red (#D13438)' },
    ],
  },
  initialAngle: { label: 'Initial Angle (deg)', min: 0, max: 180, step: 1 },
  minAngle: { label: 'Min Angle (deg)', min: 0, max: 180, step: 1 },
  maxAngle: { label: 'Max Angle (deg)', min: 0, max: 180, step: 1 },
  deadbandPx: { label: 'Center Deadband (px)', min: 0, max: 240, step: 1 },
  stepGain: { label: 'Proportional Gain', min: 0.01, max: 5, step: 0.02 },
  invertDirection: { label: 'Invert Pan Direction' },
  useTone: { label: 'Use Buzzer tone() PWM' },
  freqHz: { label: 'Buzzer Frequency (Hz)', min: 50, max: 20000, step: 50 },
  durationMs: { label: 'Alert Duration (ms)', min: 20, max: 10000, step: 20 },
  activeHigh: { label: 'Active HIGH Polarity' },
  triggerOn: {
    label: 'Trigger Condition',
    options: [
      { value: 'auto', label: 'Auto (Crossing / ROI / Detection)' },
      { value: 'detection', label: 'Any Detection' },
      { value: 'crossing', label: 'Tripwire Crossing' },
      { value: 'roi', label: 'ROI Intrusion Dwell' },
    ],
  },
  filePath: { label: 'CSV File Path', placeholder: '/detections.csv' },
  logIntervalMs: { label: 'Log Interval (ms)', min: 50, max: 3600000, step: 50 },
  includeHeader: { label: 'Write CSV Header Row' },
  intervalMs: { label: 'Output Throttle (ms, 0 = every frame)', min: 0, max: 60000, step: 50 },
  includePerf: { label: 'Include NPU Perf Timing' },
  url: { label: 'Webhook URL', placeholder: 'http://192.168.4.2:3000/api/webhook' },
  method: {
    label: 'HTTP Method',
    options: [
      { value: 'POST', label: 'POST' },
      { value: 'PUT', label: 'PUT' },
    ],
  },
  authHeader: {
    label: 'Authorization Header (Optional)',
    secret: true,
    placeholder: 'Bearer <token>',
  },
  cooldownMs: { label: 'Cooldown (ms)', min: 100, max: 3600000, step: 100 },
  timeoutMs: {
    label: 'HTTP Timeout',
    numeric: true,
    options: [
      { value: 1000, label: '1000 ms (1s)' },
      { value: 1500, label: '1500 ms (1.5s Default)' },
      { value: 3000, label: '3000 ms (3s)' },
      { value: 5000, label: '5000 ms (5s)' },
      { value: 10000, label: '10000 ms (10s)' },
    ],
  },
};

function formatParamLabel(key: string): string {
  const custom = PARAM_META[key]?.label;
  if (custom) return custom;
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (c) => c.toUpperCase())
    .trim();
}

const POSE_LINKS: Array<[number, number]> = [
  [5, 6],
  [5, 7],
  [7, 9],
  [6, 8],
  [8, 10],
  [5, 11],
  [6, 12],
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
];

type RawBox = [number, number, number, number, number, number];

function boxIoU(a: RawBox, b: RawBox): number {
  const ax1 = a[0] - a[2] / 2;
  const ay1 = a[1] - a[3] / 2;
  const ax2 = a[0] + a[2] / 2;
  const ay2 = a[1] + a[3] / 2;

  const bx1 = b[0] - b[2] / 2;
  const by1 = b[1] - b[3] / 2;
  const bx2 = b[0] + b[2] / 2;
  const by2 = b[1] + b[3] / 2;

  const ix1 = Math.max(ax1, bx1);
  const iy1 = Math.max(ay1, by1);
  const ix2 = Math.min(ax2, bx2);
  const iy2 = Math.min(ay2, by2);

  const iw = Math.max(0, ix2 - ix1);
  const ih = Math.max(0, iy2 - iy1);
  const inter = iw * ih;
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

function applyClientNms(boxes: RawBox[], confMin: number, iouThresholdPct: number): RawBox[] {
  const filtered = boxes
    .filter(
      (b) =>
        b[4] >= confMin &&
        Number.isFinite(b[2]) &&
        Number.isFinite(b[3]) &&
        b[2] >= 2 &&
        b[3] >= 2,
    )
    .sort((a, b) => b[4] - a[4]);
  const iouThresh = iouThresholdPct / 100;
  const kept: RawBox[] = [];
  for (const cand of filtered) {
    const suppresses = kept.some((k) => k[5] === cand[5] && boxIoU(k, cand) > iouThresh);
    if (!suppresses) kept.push(cand);
  }
  return kept;
}

interface ClientTrack {
  id: number;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  w: number;
  h: number;
  target: number;
  age: number;
  missed: number;
  countedIn: boolean;
  countedOut: boolean;
  trail: Array<[number, number]>;
}

export const RightDebugPane: React.FC<RightDebugPaneProps> = ({
  groveConnected,
  xiaoConnected,
  latestPayload,
  classNames,
  classNamesSourceLabel,
  deviceModelInfo,
  trainedModels = [],
  selectedNode,
  selectedEdge,
  graph,
  onConnectGrove,
  onDisconnectGrove,
  onConnectXiao,
  onDisconnectXiao,
  onCaptureSample,
  onRefreshDeviceModel,
  onOpenTrainMl,
  onFlashModel,
  onSetScoreThreshold,
  onSetIouThreshold,
  readOnly = false,
  onRequestSaveAs,
  onUpdateNodeParam,
  onUpdateNodeParams,
  onUpdateEdge,
  onDeleteEdge,
  onDeleteNode,
}) => {
  const [activeTab, setActiveTab] = useState<'stream' | 'properties'>('stream');
  const [confidenceThreshold, setConfidenceThreshold] = useState(65);
  const [iouNms, setIouNms] = useState(45);
  const [showBoxes, setShowBoxes] = useState(true);
  const [showFps, setShowFps] = useState(true);
  const [showHistogram, setShowHistogram] = useState(true);
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});
  const [pendingLocalFile, setPendingLocalFile] = useState<File | null>(null);
  const localModelInputRef = useRef<HTMLInputElement | null>(null);

  const commitNodeParams = (nodeId: string, patch: Record<string, string | number | boolean>) => {
    if (onUpdateNodeParams) {
      onUpdateNodeParams(nodeId, patch);
      return;
    }
    for (const [k, v] of Object.entries(patch)) {
      onUpdateNodeParam(nodeId, k, v);
    }
  };

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const histCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastFrameTimeRef = useRef<number>(0);
  const fpsRef = useRef<number>(0);
  const lastTrackedPayloadRef = useRef<SscmaInferencePayload | null>(null);
  const lastTimedPayloadRef = useRef<SscmaInferencePayload | null>(null);
  const trackerGraphSigRef = useRef<string>('');
  const trackerStateRef = useRef<{
    nextId: number;
    tracks: ClientTrack[];
    countIn: number;
    countOut: number;
  }>({ nextId: 1, tracks: [], countIn: 0, countOut: 0 });

  // Automatically switch to Properties when user selects a node or wire
  useEffect(() => {
    if (selectedNode || selectedEdge) {
      setActiveTab('properties');
    }
  }, [selectedNode?.id, selectedEdge?.id]);

  // Render live Base64 JPEG frame (or Result-Only telemetry overlays) + FPS + RGB histogram
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cancelled = false;
    const data = latestPayload?.data;
    const defaultW = data?.resolution?.[0] || 240;
    const defaultH = data?.resolution?.[1] || 240;

    const trackerNode = graph?.nodes.find((n) => n.data.kind === 'object_tracker_sort');
    const counterNode = graph?.nodes.find((n) => n.data.kind === 'object_counter_line');
    const roiNode = graph?.nodes.find((n) => n.data.kind === 'roi_zone_filter');
    const drawerNode = graph?.nodes.find((n) => n.data.kind === 'web_canvas_drawer');

    const trackerSig = `${trackerNode?.id ?? ''}|${counterNode?.id ?? ''}`;
    if ((!trackerNode && !counterNode) || trackerGraphSigRef.current !== trackerSig) {
      trackerGraphSigRef.current = trackerSig;
      trackerStateRef.current = { nextId: 1, tracks: [], countIn: 0, countOut: 0 };
      lastTrackedPayloadRef.current = null;
    }

    const drawOverlays = (width: number, height: number) => {
      const boxes = applyClientNms(data?.boxes ?? [], confidenceThreshold, iouNms);

      // Update client-side tracker & tripwire counter ONLY once per newly received inference frame
      const isNewFrame = Boolean(latestPayload && lastTrackedPayloadRef.current !== latestPayload);
      if ((trackerNode || counterNode) && isNewFrame) {
        lastTrackedPayloadRef.current = latestPayload;
        const st = trackerStateRef.current;
        const maxDist = Number(trackerNode?.data.params.maxDistPx ?? 55);
        const maxMissed = Number(trackerNode?.data.params.maxMissedFrames ?? 6);
        const used = new Set<number>();

        for (const t of st.tracks) {
          let bestIdx = -1;
          let bestDist = Infinity;
          for (let i = 0; i < boxes.length; i++) {
            if (used.has(i) || boxes[i][5] !== t.target) continue;
            const d = Math.hypot(boxes[i][0] - t.x, boxes[i][1] - t.y);
            if (d <= maxDist && d < bestDist) {
              bestDist = d;
              bestIdx = i;
            }
          }
          if (bestIdx >= 0) {
            used.add(bestIdx);
            const [cx, cy, bw, bh] = boxes[bestIdx];
            t.prevX = t.x;
            t.prevY = t.y;
            t.x = cx;
            t.y = cy;
            t.w = bw;
            t.h = bh;
            t.age++;
            t.missed = 0;
            t.trail = [...t.trail.slice(-9), [cx, cy]];
          } else {
            t.missed++;
          }
        }
        st.tracks = st.tracks.filter((t) => t.missed <= maxMissed);

        for (let i = 0; i < boxes.length; i++) {
          if (used.has(i)) continue;
          const [cx, cy, bw, bh, _s, target] = boxes[i];
          st.tracks.push({
            id: st.nextId++,
            x: cx,
            y: cy,
            prevX: cx,
            prevY: cy,
            w: bw,
            h: bh,
            target,
            age: 1,
            missed: 0,
            countedIn: false,
            countedOut: false,
            trail: [[cx, cy]],
          });
        }

        if (counterNode) {
          const isVert = String(counterNode.data.params.orientation ?? 'vertical') === 'vertical';
          const linePct = Number(counterNode.data.params.linePosPct ?? 50);
          const linePx = ((isVert ? width : height) * linePct) / 100;
          const minAge = Number(counterNode.data.params.minTrackAge ?? 2);
          const biDir = Boolean(counterNode.data.params.bidirectional ?? true);

          for (const t of st.tracks) {
            if (t.missed > 0 || t.age < minAge) continue;
            const prevV = isVert ? t.prevX : t.prevY;
            const currV = isVert ? t.x : t.y;
            if (prevV < linePx && currV >= linePx && !t.countedIn) {
              t.countedIn = true;
              st.countIn++;
            } else if (biDir && prevV > linePx && currV <= linePx && !t.countedOut) {
              t.countedOut = true;
              st.countOut++;
            }
          }
        }
      }

      if (showBoxes) {
        // Draw ROI zone overlay if roi_zone_filter block is active
        if (roiNode && (drawerNode ? Boolean(drawerNode.data.params.drawRoiZone ?? true) : true)) {
          const rx = (Number(roiNode.data.params.xPct ?? 20) * width) / 100;
          const ry = (Number(roiNode.data.params.yPct ?? 20) * height) / 100;
          const rw = (Number(roiNode.data.params.wPct ?? 60) * width) / 100;
          const rh = (Number(roiNode.data.params.hPct ?? 60) * height) / 100;
          const insideAny = boxes.some(([cx, cy]) => cx >= rx && cx <= rx + rw && cy >= ry && cy <= ry + rh);
          ctx.fillStyle = insideAny ? 'rgba(209, 52, 56, 0.16)' : 'rgba(0, 120, 212, 0.08)';
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeStyle = insideAny ? '#D13438' : '#0078D4';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(rx, ry, rw, rh);
        }

        // Draw Virtual Counting Tripwire if object_counter_line block is active
        if (counterNode && (drawerNode ? Boolean(drawerNode.data.params.drawTripwire ?? true) : true)) {
          const isVert = String(counterNode.data.params.orientation ?? 'vertical') === 'vertical';
          const linePx = ((isVert ? width : height) * Number(counterNode.data.params.linePosPct ?? 50)) / 100;
          ctx.save();
          ctx.strokeStyle = '#FFB900';
          ctx.lineWidth = 2;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          if (isVert) {
            ctx.moveTo(linePx, 0);
            ctx.lineTo(linePx, height);
          } else {
            ctx.moveTo(0, linePx);
            ctx.lineTo(width, linePx);
          }
          ctx.stroke();
          ctx.restore();
        }

        for (const [cx, cy, bw, bh, score, target] of boxes) {
          const x = cx - bw / 2;
          const y = cy - bh / 2;
          const color = BOX_PALETTE[target % BOX_PALETTE.length];
          const label = `${classNames[target] || `class_${target}`} ${score}%`;

          ctx.strokeStyle = color;
          ctx.lineWidth = Number(drawerNode?.data.params.strokeWidth ?? 2);
          ctx.strokeRect(x, y, bw, bh);

          ctx.font = 'bold 10px "Plus Jakarta Sans", sans-serif';
          const tw = ctx.measureText(label).width + 8;
          ctx.fillStyle = color;
          ctx.fillRect(x, Math.max(0, y - 14), tw, 14);
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(label, x + 4, Math.max(10, y - 3));
        }

        // Draw Track IDs & Trajectory Trails
        if (trackerNode || counterNode) {
          const showTrails = drawerNode ? Boolean(drawerNode.data.params.drawTrails ?? true) : true;
          const showIds = drawerNode ? Boolean(drawerNode.data.params.drawTrackIds ?? true) : true;
          for (const t of trackerStateRef.current.tracks) {
            if (t.missed > 0) continue;
            if (showTrails && t.trail.length > 1) {
              ctx.beginPath();
              t.trail.forEach(([tx, ty], idx) => (idx === 0 ? ctx.moveTo(tx, ty) : ctx.lineTo(tx, ty)));
              ctx.strokeStyle = '#107C10';
              ctx.lineWidth = 1.5;
              ctx.stroke();
            }
            if (showIds) {
              ctx.fillStyle = '#107C10';
              ctx.fillRect(t.x - 13, Math.min(height - 13, t.y + 4), 26, 12);
              ctx.fillStyle = '#FFFFFF';
              ctx.font = 'bold 9px "JetBrains Mono", monospace';
              ctx.fillText(`#${t.id}`, t.x - 10, Math.min(height - 4, t.y + 13));
            }
          }
        }

        // Render standalone points (SSCMA AI.points() / FOMO centroids)
        const points = data?.points ?? [];
        for (const pt of points) {
          const [px, py, _pz = 0, score = 100, target = 0] = pt;
          if (score < confidenceThreshold) continue;
          const color = BOX_PALETTE[target % BOX_PALETTE.length];
          ctx.beginPath();
          ctx.arc(px, py, 4, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }

        // Render classification top badges
        const classes = (data?.classes ?? []).filter((c) => c[0] >= confidenceThreshold);
        if (classes.length > 0) {
          classes.slice(0, 3).forEach(([score, target], idx) => {
            const label = `${classNames[target] || `class_${target}`}: ${score}%`;
            const color = BOX_PALETTE[target % BOX_PALETTE.length];
            ctx.fillStyle = color;
            ctx.fillRect(6, height - 22 - idx * 18, 128, 16);
            ctx.fillStyle = '#FFFFFF';
            ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
            ctx.fillText(label, 10, height - 10 - idx * 18);
          });
        }

        // Render pose keypoints + skeleton if present
        const keypoints = data?.keypoints ?? [];
        for (const kp of keypoints) {
          const [cx, cy, bw, bh, score, target] = kp.box;
          if (score < confidenceThreshold) continue;
          ctx.strokeStyle = '#0078D4';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(cx - bw / 2, cy - bh / 2, bw, bh);

          for (const [a, b] of POSE_LINKS) {
            const pA = kp.points[a];
            const pB = kp.points[b];
            if (pA && pB) {
              ctx.beginPath();
              ctx.moveTo(pA[0], pA[1]);
              ctx.lineTo(pB[0], pB[1]);
              ctx.strokeStyle = '#10B981';
              ctx.lineWidth = 1.5;
              ctx.stroke();
            }
          }
          for (const pt of kp.points) {
            ctx.beginPath();
            ctx.arc(pt[0], pt[1], 2.5, 0, Math.PI * 2);
            ctx.fillStyle = BOX_PALETTE[target % BOX_PALETTE.length];
            ctx.fill();
          }
        }
      }

      if (showFps) {
        const inferMs = data?.perf?.[1] ?? 0;
        const st = trackerStateRef.current;
        const hudText = counterNode
          ? `${fpsRef.current}FPS ${inferMs}ms | IN:${st.countIn} OUT:${st.countOut}`
          : `${fpsRef.current} FPS | ${inferMs}ms NPU`;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.fillRect(6, 6, counterNode ? 184 : 118, 18);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillText(hudText, 11, 18);
      }

      // Compute luminance histogram from live rendered frame
      if (showHistogram && histCanvasRef.current) {
        const hCanvas = histCanvasRef.current;
        const hCtx = hCanvas.getContext('2d');
        if (hCtx) {
          const imgData = ctx.getImageData(0, 0, width, height).data;
          const bins = new Uint32Array(32);
          for (let i = 0; i < imgData.length; i += 16) {
            const lum = Math.round((imgData[i] * 0.299 + imgData[i + 1] * 0.587 + imgData[i + 2] * 0.114) / 8);
            bins[Math.min(31, lum)]++;
          }
          const maxBin = Math.max(1, ...bins);
          hCtx.clearRect(0, 0, hCanvas.width, hCanvas.height);
          hCtx.fillStyle = '#FAF9F8';
          hCtx.fillRect(0, 0, hCanvas.width, hCanvas.height);
          const barW = hCanvas.width / 32;
          for (let i = 0; i < 32; i++) {
            const barH = (bins[i] / maxBin) * (hCanvas.height - 4);
            hCtx.fillStyle = '#0078D4';
            hCtx.fillRect(i * barW, hCanvas.height - barH, barW - 0.5, barH);
          }
        }
      }
    };

    const hasInferenceData = Boolean(
      data && (data.boxes || data.points || data.classes || data.keypoints || data.perf),
    );

    const recordFrameTiming = () => {
      if (!latestPayload || lastTimedPayloadRef.current === latestPayload) return;
      lastTimedPayloadRef.current = latestPayload;
      const now = performance.now();
      if (lastFrameTimeRef.current > 0) {
        const dt = now - lastFrameTimeRef.current;
        if (dt > 0) fpsRef.current = Math.min(60, Math.round(1000 / dt));
      }
      lastFrameTimeRef.current = now;
    };

    if (data?.image) {
      recordFrameTiming();
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        const w = data?.resolution?.[0] || img.naturalWidth || defaultW;
        const h = data?.resolution?.[1] || img.naturalHeight || defaultH;
        canvas.width = w;
        canvas.height = h;
        ctx.drawImage(img, 0, 0, w, h);
        drawOverlays(w, h);
      };
      img.src = data.image.startsWith('data:')
        ? data.image
        : `data:image/jpeg;base64,${data.image}`;
    } else if (hasInferenceData) {
      recordFrameTiming();
      canvas.width = defaultW;
      canvas.height = defaultH;
      ctx.fillStyle = '#1B1A19';
      ctx.fillRect(0, 0, defaultW, defaultH);
      ctx.fillStyle = '#605E5C';
      ctx.font = '400 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('Result-Only Mode (No JPEG Frame)', defaultW / 2, defaultH - 8);
      ctx.textAlign = 'start';
      drawOverlays(defaultW, defaultH);
    } else {
      canvas.width = defaultW;
      canvas.height = defaultH;
      ctx.fillStyle = '#1B1A19';
      ctx.fillRect(0, 0, defaultW, defaultH);
      ctx.fillStyle = '#A19F9D';
      ctx.font = '500 11px "Public Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        groveConnected ? 'Press Run (AT+INVOKE=-1,0,0) to stream' : 'Grove Vision AI V2 Not Connected',
        defaultW / 2,
        defaultH / 2 - 6,
      );
      ctx.font = '400 9px "JetBrains Mono", monospace';
      ctx.fillText('WebSerial @ 921600 bps', defaultW / 2, defaultH / 2 + 12);
      ctx.textAlign = 'start';
    }

    return () => {
      cancelled = true;
    };
  }, [latestPayload, confidenceThreshold, iouNms, showBoxes, showFps, showHistogram, groveConnected, classNames, graph]);

  const resLabel = latestPayload?.data?.resolution
    ? `${latestPayload.data.resolution[0]}x${latestPayload.data.resolution[1]}`
    : '240x240';

  return (
    <div className="flex flex-col h-full bg-white border-l border-[#E1DFDD]">
      {/* Tab Header */}
      <div className="flex items-center border-b border-[#E1DFDD] bg-[#FAF9F8] px-2 pt-1.5 gap-1">
        <button
          type="button"
          onClick={() => setActiveTab('stream')}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-t border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'stream'
              ? 'border-[#0078D4] text-[#0078D4] bg-white'
              : 'border-transparent text-[#605E5C] hover:text-[#201F1E]'
          }`}
        >
          <Video className="w-3.5 h-3.5" />
          <span>Video Stream</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('properties')}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-t border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'properties'
              ? 'border-[#0078D4] text-[#0078D4] bg-white'
              : 'border-transparent text-[#605E5C] hover:text-[#201F1E]'
          }`}
        >
          <Sliders className="w-3.5 h-3.5" />
          <span>{selectedEdge && !selectedNode ? 'Wire Properties' : 'Properties'}</span>
        </button>
      </div>

      {activeTab === 'stream' ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {/* WebSerial Connection Buttons */}
          <div>
            <div className="text-[12px] font-semibold text-[#201F1E] mb-2">
              USB Debug Stream
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {groveConnected ? (
                <button
                  type="button"
                  onClick={onDisconnectGrove}
                  className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded border border-[#D2D0CE] bg-white hover:border-[#A4262C] text-[#323130] text-[11px] font-medium whitespace-nowrap"
                >
                  <Unplug className="w-3.5 h-3.5 text-[#A4262C]" />
                  <span>Disconnect V2</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onConnectGrove}
                  className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[11px] font-medium whitespace-nowrap"
                >
                  <Usb className="w-3.5 h-3.5" />
                  <span>Connect Grove V2</span>
                </button>
              )}

              {xiaoConnected ? (
                <button
                  type="button"
                  onClick={onDisconnectXiao}
                  className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded border border-[#D2D0CE] bg-white hover:border-[#A4262C] text-[#323130] text-[11px] font-medium whitespace-nowrap"
                >
                  <Unplug className="w-3.5 h-3.5 text-[#A4262C]" />
                  <span>Disconnect XIAO</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onConnectXiao}
                  className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[11px] font-medium whitespace-nowrap"
                >
                  <Usb className="w-3.5 h-3.5" />
                  <span>Connect XIAO S3</span>
                </button>
              )}
            </div>
          </div>

          {/* Active Grove V2 Model & Labels Metadata */}
          {groveConnected && (
            <div className="p-2 rounded border border-[#E1DFDD] bg-[#FAF9F8] space-y-1 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#201F1E] truncate">
                  {deviceModelInfo?.name ||
                    (deviceModelInfo?.address !== undefined
                      ? `Model @ 0x${deviceModelInfo.address.toString(16)}`
                      : 'Grove V2 Active Model')}
                </span>
                {onRefreshDeviceModel && (
                  <button
                    type="button"
                    onClick={onRefreshDeviceModel}
                    title="Query AT+MODEL? & AT+INFO?"
                    className="p-1 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[#323130] shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                )}
              </div>
              <div className="text-[10px] text-[#605E5C] leading-snug">
                <span>Labels ({classNamesSourceLabel || 'Generic'}): </span>
                <span className="font-mono-tabular text-[#201F1E]">
                  {classNames.length > 0 ? classNames.join(', ') : 'class_0, class_1, ...'}
                </span>
              </div>
            </div>
          )}

          {/* Live Inference Canvas */}
          <div className="relative rounded border border-[#E1DFDD] bg-[#1B1A19] overflow-hidden">
            <canvas ref={canvasRef} className="w-full aspect-square block object-contain" />
            <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-mono-tabular">
              {resLabel}
            </div>
          </div>

          {groveConnected && (
            <button
              type="button"
              onClick={onCaptureSample}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded border border-[#0078D4] bg-[#EFF6FC] hover:bg-[#DEECF9] text-[#005A9E] text-[12px] font-medium"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Capture Sample to Dataset</span>
            </button>
          )}

          {/* Live Camera & Inference Controls (synced with AT+TSCORE / AT+TIOU + Client NMS) */}
          <div className="p-3 rounded border border-[#E1DFDD] bg-[#FAF9F8] space-y-3">
            <div className="text-[12px] font-semibold text-[#201F1E]">
              Live Inference Controls
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-[#323130]">Confidence (AT+TSCORE)</span>
                <span className="font-mono-tabular font-medium text-[#201F1E]">
                  {confidenceThreshold}%
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={95}
                value={confidenceThreshold}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setConfidenceThreshold(val);
                  if (groveConnected) onSetScoreThreshold?.(val);
                }}
                className="w-full accent-[#0078D4]"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-[#323130]">IoU NMS (AT+TIOU)</span>
                <span className="font-mono-tabular font-medium text-[#201F1E]">
                  {iouNms}%
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={90}
                value={iouNms}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setIouNms(val);
                  if (groveConnected) onSetIouThreshold?.(val);
                }}
                className="w-full accent-[#0078D4]"
              />
            </div>

            <div className="space-y-2 pt-1 text-[11px]">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[#323130]">Detection Overlay</span>
                <input
                  type="checkbox"
                  checked={showBoxes}
                  onChange={(e) => setShowBoxes(e.target.checked)}
                  className="accent-[#0078D4]"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[#323130]">FPS & NPU Latency HUD</span>
                <input
                  type="checkbox"
                  checked={showFps}
                  onChange={(e) => setShowFps(e.target.checked)}
                  className="accent-[#0078D4]"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[#323130]">Color Histogram</span>
                <input
                  type="checkbox"
                  checked={showHistogram}
                  onChange={(e) => setShowHistogram(e.target.checked)}
                  className="accent-[#0078D4]"
                />
              </label>
            </div>

            {showHistogram && (
              <canvas
                ref={histCanvasRef}
                width={220}
                height={42}
                className="w-full h-10 rounded border border-[#E1DFDD] bg-white"
              />
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-3">
          {selectedNode ? (
            (() => {
              const target = getNodeRuntimeTarget(selectedNode.data.kind);
              const aiContract = getAiOutputContract(selectedNode.data.kind);
              const mergedParams: Record<string, string | number | boolean> = {
                ...(NODE_CATALOG.find((c) => c.kind === selectedNode.data.kind)?.defaultParams ?? {}),
                ...selectedNode.data.params,
              };
              // Backwards-compat migration display for older saved projects with legacy ssid/password
              if (
                selectedNode.data.kind === 'wifi_ap_station' ||
                selectedNode.data.kind === 'async_webserver'
              ) {
                if (mergedParams.ssid !== undefined) {
                  if (selectedNode.data.params.apSsid === undefined) {
                    mergedParams.apSsid = String(mergedParams.ssid);
                  }
                  if (selectedNode.data.params.staSsid === undefined) {
                    mergedParams.staSsid = String(mergedParams.ssid);
                  }
                }
                if (mergedParams.password !== undefined) {
                  if (selectedNode.data.params.apPassword === undefined) {
                    mergedParams.apPassword = String(mergedParams.password);
                  }
                  if (selectedNode.data.params.staPassword === undefined) {
                    mergedParams.staPassword = String(mergedParams.password);
                  }
                }
              }

              const hasWifiNodeOnCanvas = Boolean(
                graph?.nodes.some((n) => n.data.kind === 'wifi_ap_station'),
              );
              const isWebWithExternalWifi =
                selectedNode.data.kind === 'async_webserver' && hasWifiNodeOnCanvas;
              const activeWifiMode = String(
                selectedNode.data.kind === 'wifi_ap_station'
                  ? mergedParams.mode ?? 'AP'
                  : mergedParams.wifiMode ?? 'AP',
              ).toUpperCase();

              const hiddenKeys = new Set<string>([
                'fps',
                'pixelFormat',
                'targetClass',
                'iouNms',
                'inputSize',
                'modelSource',
                'modelFile',
                'modelJobId',
                'modelSizeBytes',
                'ssid',
                'password',
              ]);

              if (isWebWithExternalWifi) {
                [
                  'wifiMode',
                  'apSsid',
                  'apPassword',
                  'staSsid',
                  'staPassword',
                  'apFallback',
                  'wifiConnectTimeoutSec',
                ].forEach((k) => hiddenKeys.add(k));
              } else if (
                selectedNode.data.kind === 'wifi_ap_station' ||
                selectedNode.data.kind === 'async_webserver'
              ) {
                if (activeWifiMode === 'STA') {
                  hiddenKeys.add('channel');
                  hiddenKeys.add('hiddenSsid');
                  if (!mergedParams.apFallback) {
                    hiddenKeys.add('apSsid');
                    hiddenKeys.add('apPassword');
                  }
                } else if (activeWifiMode === 'AP') {
                  hiddenKeys.add('staSsid');
                  hiddenKeys.add('staPassword');
                  hiddenKeys.add('apFallback');
                  hiddenKeys.add('connectTimeoutSec');
                  hiddenKeys.add('wifiConnectTimeoutSec');
                }
              }

              const modelSource = String(mergedParams.modelSource ?? 'device');
              const modelFile = String(mergedParams.modelFile ?? '');
              const modelJobId = String(mergedParams.modelJobId ?? '');
              const modelSizeBytes = Number(mergedParams.modelSizeBytes ?? 0);
              const completedJobs = trainedModels.filter(
                (j) => j.status === 'completed' && Boolean(j.tfliteVelaKey),
              );
              const devName = deviceModelInfo?.name?.trim() || '';
              const isMismatch =
                groveConnected &&
                modelSource !== 'device' &&
                Boolean(modelFile) &&
                Boolean(devName) &&
                !devName.toLowerCase().includes(modelFile.replace(/\.tflite$/i, '').toLowerCase()) &&
                !modelFile.replace(/\.tflite$/i, '').toLowerCase().includes(devName.toLowerCase());

              const scopeClasses =
                target.scope === 'grove-ref'
                  ? 'bg-[#FFF9E6] border-[#F3D878] text-[#664500]'
                  : target.scope === 'transport'
                    ? 'bg-[#E6F7F5] border-[#9CE0D8] text-[#0B5D56]'
                    : 'bg-[#EFF6FC] border-[#B8D8F3] text-[#004E8C]';

              return (
                <div className="space-y-3">
                  {readOnly && (
                    <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded border border-[#F3D878] bg-[#FFF9E6] text-[10px] text-[#7A5300]">
                      <span className="leading-snug">Read-only preset. Save a project copy to edit.</span>
                      {onRequestSaveAs && (
                        <button
                          type="button"
                          onClick={onRequestSaveAs}
                          className="px-2 py-0.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white font-medium shrink-0"
                        >
                          Save As
                        </button>
                      )}
                    </div>
                  )}
                  <div className="pb-2 border-b border-[#E1DFDD] space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[#201F1E] truncate">
                          {selectedNode.data.title}
                        </div>
                        <div className="text-[10px] font-mono-tabular text-[#605E5C] truncate">
                          Node ID: {selectedNode.id}
                        </div>
                      </div>
                      {!readOnly && onDeleteNode && (
                        <button
                          type="button"
                          onClick={() => onDeleteNode(selectedNode.id)}
                          title="Delete block (Del)"
                          className="flex items-center gap-1 px-2 py-1 rounded border border-[#E1DFDD] hover:border-[#A4262C] hover:bg-[#FDE7E9] hover:text-[#A4262C] text-[10px] font-medium text-[#605E5C] shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                    <div className={`p-2 rounded border text-[10px] leading-snug ${scopeClasses}`}>
                      <div className="font-semibold mb-0.5">{target.label}</div>
                      <div>{target.description}</div>
                    </div>
                  </div>
                  <fieldset disabled={readOnly} className={readOnly ? 'space-y-3 opacity-75' : 'space-y-3'}>

                  {/* Dedicated Model Picker for AI Output Reader blocks */}
                  {aiContract && (
                    <div className="p-2.5 rounded border border-[#E1DFDD] bg-[#FAF9F8] space-y-2.5">
                      <div className="space-y-0.5">
                        <div className="text-[10px] font-semibold text-[#605E5C] uppercase tracking-wide">
                          SSCMA Output Contract
                        </div>
                        <div className="text-[11px] font-mono-tabular font-semibold text-[#005A9E]">
                          {aiContract.api}
                        </div>
                        <div className="text-[10px] text-[#605E5C]">{aiContract.label}</div>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-[#323130]">
                          Model Reference Source
                        </label>
                        <select
                          value={modelSource}
                          onChange={(e) => {
                            const nextSrc = e.target.value;
                            if (nextSrc === 'device') {
                              commitNodeParams(selectedNode.id, {
                                modelSource: 'device',
                                modelFile: deviceModelInfo?.name || '',
                                modelJobId: '',
                                modelSizeBytes: 0,
                              });
                            } else if (nextSrc === 'trained') {
                              const first = completedJobs[0];
                              commitNodeParams(selectedNode.id, {
                                modelSource: 'trained',
                                modelJobId: first?.id ?? '',
                                modelFile: first ? `${first.id}_${first.modelArch}.tflite` : '',
                                modelSizeBytes: first ? Math.round((first.metrics.modelSizeKb || 0) * 1024) : 0,
                              });
                            } else {
                              commitNodeParams(selectedNode.id, {
                                modelSource: 'local',
                                modelJobId: '',
                              });
                            }
                          }}
                          className="w-full px-2 py-1.5 rounded border border-[#D2D0CE] bg-white text-[11px] focus:border-[#0078D4] focus:outline-none"
                        >
                          <option value="device">Currently Flashed on Grove V2 (AT+INFO)</option>
                          <option value="trained">Trained Model (from Train ML)</option>
                          <option value="local">Local .tflite File (Reference)</option>
                        </select>
                      </div>

                      {modelSource === 'device' && (
                        <div className="p-2 rounded border border-[#E1DFDD] bg-white text-[10px] space-y-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-semibold text-[#201F1E] truncate">
                              {groveConnected
                                ? deviceModelInfo?.name || 'No AT+INFO name reported'
                                : 'Connect Grove V2 to read'}
                            </span>
                            {groveConnected && onRefreshDeviceModel && (
                              <button
                                type="button"
                                onClick={onRefreshDeviceModel}
                                className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#D2D0CE] hover:border-[#0078D4] text-[#323130] shrink-0"
                              >
                                <RefreshCw className="w-2.5 h-2.5" />
                                <span>Read</span>
                              </button>
                            )}
                          </div>
                          {groveConnected && (
                            <div className="text-[#605E5C]">
                              Classes:{' '}
                              <span className="font-mono-tabular text-[#201F1E]">
                                {deviceModelInfo?.classes?.length
                                  ? deviceModelInfo.classes.join(', ')
                                  : '(none reported — using class_0..N)'}
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {modelSource === 'trained' && (
                        <div className="space-y-1.5">
                          {completedJobs.length > 0 ? (
                            (() => {
                              const activeSelectedJob =
                                completedJobs.find((j) => j.id === modelJobId) ?? completedJobs[0];
                              return (
                                <>
                                  <select
                                    value={activeSelectedJob.id}
                                    onChange={(e) => {
                                      const job = completedJobs.find((j) => j.id === e.target.value);
                                      if (!job) return;
                                      commitNodeParams(selectedNode.id, {
                                        modelSource: 'trained',
                                        modelJobId: job.id,
                                        modelFile: `${job.id}_${job.modelArch}.tflite`,
                                        modelSizeBytes: Math.round((job.metrics.modelSizeKb || 0) * 1024),
                                      });
                                    }}
                                    className="w-full px-2 py-1.5 rounded border border-[#D2D0CE] bg-white text-[11px] font-mono-tabular focus:border-[#0078D4] focus:outline-none"
                                  >
                                    {completedJobs.map((job) => (
                                      <option key={job.id} value={job.id}>
                                        {job.id} · {job.modelArch} ({job.hyperparams.inputSize}px · mAP50 {(job.metrics.latestMap50 * 100).toFixed(0)}%)
                                      </option>
                                    ))}
                                  </select>
                                  {activeSelectedJob.classNames && activeSelectedJob.classNames.length > 0 && (
                                    <div className="text-[10px] text-[#605E5C] truncate">
                                      Saved labels:{' '}
                                      <span className="font-mono-tabular text-[#201F1E]">
                                        {activeSelectedJob.classNames.join(', ')}
                                      </span>
                                    </div>
                                  )}
                                  {onFlashModel && activeSelectedJob.tfliteVelaKey && (
                                    <button
                                      type="button"
                                      disabled={!groveConnected}
                                      onClick={() =>
                                        onFlashModel({
                                          modelKey: activeSelectedJob.tfliteVelaKey!,
                                          modelName: `${activeSelectedJob.id}_${activeSelectedJob.modelArch}`,
                                          classNames: activeSelectedJob.classNames,
                                        })
                                      }
                                      className="w-full flex items-center justify-center gap-1.5 px-2 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[11px] font-medium disabled:opacity-50"
                                    >
                                      <Zap className="w-3.5 h-3.5" />
                                      <span>
                                        {groveConnected
                                          ? 'Flash Selected Model to Grove V2'
                                          : 'Connect Grove V2 to Flash'}
                                      </span>
                                    </button>
                                  )}
                                </>
                              );
                            })()
                          ) : (
                            <div className="p-2 rounded border border-[#E1DFDD] bg-white text-[10px] text-[#605E5C]">
                              No completed Vela `.tflite` models yet. Train or flash one in Train ML.
                            </div>
                          )}
                          {onOpenTrainMl && (
                            <button
                              type="button"
                              onClick={onOpenTrainMl}
                              className="w-full px-2 py-1 rounded border border-[#0078D4] bg-[#EFF6FC] hover:bg-[#DEECF9] text-[#005A9E] text-[10px] font-medium"
                            >
                              Open Train ML Workspace
                            </button>
                          )}
                        </div>
                      )}

                      {modelSource === 'local' && (
                        <div className="space-y-1.5">
                          <input
                            ref={localModelInputRef}
                            type="file"
                            accept=".tflite"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              setPendingLocalFile(file);
                              commitNodeParams(selectedNode.id, {
                                modelSource: 'local',
                                modelFile: file.name,
                                modelJobId: '',
                                modelSizeBytes: file.size,
                              });
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => localModelInputRef.current?.click()}
                            className="w-full flex items-center justify-center gap-1.5 px-2 py-1.5 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[#201F1E] text-[11px] font-medium"
                          >
                            <Upload className="w-3.5 h-3.5 text-[#0078D4]" />
                            <span>Choose Local .tflite File</span>
                          </button>
                          {modelFile && (
                            <div className="text-[10px] font-mono-tabular text-[#323130] truncate">
                              {modelFile}
                              {modelSizeBytes > 0 ? ` (${(modelSizeBytes / 1024).toFixed(1)} KB)` : ''}
                            </div>
                          )}
                          {onFlashModel && pendingLocalFile && pendingLocalFile.name === modelFile && (
                            <button
                              type="button"
                              disabled={!groveConnected}
                              onClick={() =>
                                onFlashModel({
                                  localFile: pendingLocalFile,
                                  modelName: pendingLocalFile.name.replace(/\.tflite$/i, ''),
                                })
                              }
                              className="w-full flex items-center justify-center gap-1.5 px-2 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[11px] font-medium disabled:opacity-50"
                            >
                              <Zap className="w-3.5 h-3.5" />
                              <span>
                                {groveConnected
                                  ? 'Flash Local .tflite to Grove V2'
                                  : 'Connect Grove V2 to Flash'}
                              </span>
                            </button>
                          )}
                          {onOpenTrainMl && (
                            <button
                              type="button"
                              onClick={onOpenTrainMl}
                              className="w-full px-2 py-1 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[#323130] text-[10px]"
                            >
                              Open Train ML Flasher →
                            </button>
                          )}
                        </div>
                      )}

                      {/* Pre-flight Check when Grove V2 is connected */}
                      {groveConnected && modelSource !== 'device' && modelFile && (
                        <div
                          className={`flex items-start gap-1.5 p-1.5 rounded border text-[10px] leading-snug ${
                            isMismatch
                              ? 'bg-[#FFF4CE] border-[#F3D878] text-[#664500]'
                              : devName
                                ? 'bg-[#DFF6DD] border-[#9FD89F] text-[#107C10]'
                                : 'bg-[#F3F2F1] border-[#D2D0CE] text-[#323130]'
                          }`}
                        >
                          {isMismatch ? (
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          ) : devName ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          ) : (
                            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#605E5C]" />
                          )}
                          <span>
                            {isMismatch
                              ? `Mismatch: Grove V2 currently runs "${devName}". Flash the selected model before deploying.`
                              : devName
                                ? `Matches connected Grove V2 ("${devName}").`
                                : 'Unverified: connected Grove V2 has no AT+INFO name to compare.'}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {isWebWithExternalWifi && (
                    <div className="flex items-start gap-1.5 p-2 rounded border border-[#B8D8F3] bg-[#EFF6FC] text-[10px] leading-snug text-[#004E8C]">
                      <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        WiFi mode, SSID, and password are managed by the <strong>WiFi AP / Station</strong> block on the canvas.
                      </span>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {Object.entries(mergedParams)
                      .filter(([key]) => !hiddenKeys.has(key))
                      .map(([key, val]) => {
                        const meta = PARAM_META[key];
                        const secretId = `${selectedNode.id}:${key}`;
                        const isRevealed = Boolean(revealedSecrets[secretId]);
                        const selectOptions = meta?.options
                          ? key === 'triggerOn' && selectedNode.data.kind !== 'http_webhook_post'
                            ? meta.options.filter((opt) => opt.value !== 'auto')
                            : meta.options
                          : null;
                        const valStr = String(val);
                        const hasCurrentInOptions = selectOptions
                          ? selectOptions.some((opt) => String(opt.value) === valStr)
                          : true;

                        return (
                          <div key={key} className="space-y-1">
                            <label className="block text-[11px] font-medium text-[#323130]">
                              {formatParamLabel(key)}
                            </label>
                            {typeof val === 'boolean' ? (
                              <label className="flex items-center gap-2 text-[12px]">
                                <input
                                  type="checkbox"
                                  checked={val}
                                  onChange={(e) =>
                                    onUpdateNodeParam(selectedNode.id, key, e.target.checked)
                                  }
                                  className="accent-[#0078D4]"
                                />
                                <span>{val ? 'Enabled' : 'Disabled'}</span>
                              </label>
                            ) : selectOptions ? (
                              <select
                                value={valStr}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const nextVal = meta?.numeric || typeof val === 'number' ? Number(raw) : raw;
                                  onUpdateNodeParam(selectedNode.id, key, nextVal);
                                }}
                                className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] bg-white text-[12px] font-mono-tabular focus:border-[#0078D4] focus:outline-none"
                              >
                                {!hasCurrentInOptions && (
                                  <option value={valStr}>{valStr} (Custom)</option>
                                )}
                                {selectOptions.map((opt) => (
                                  <option key={String(opt.value)} value={String(opt.value)}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            ) : typeof val === 'number' ? (
                              <NumericParamInput
                                value={val}
                                min={meta?.min}
                                max={meta?.max}
                                step={meta?.step}
                                onCommit={(parsed) => onUpdateNodeParam(selectedNode.id, key, parsed)}
                              />
                            ) : meta?.secret ? (
                              <div className="relative flex items-center">
                                <input
                                  type={isRevealed ? 'text' : 'password'}
                                  value={valStr}
                                  placeholder={meta.placeholder}
                                  onChange={(e) =>
                                    onUpdateNodeParam(selectedNode.id, key, e.target.value)
                                  }
                                  className="w-full pl-2.5 pr-8 py-1.5 rounded border border-[#D2D0CE] text-[12px] font-mono-tabular focus:border-[#0078D4] focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevealedSecrets((prev) => ({
                                      ...prev,
                                      [secretId]: !prev[secretId],
                                    }))
                                  }
                                  aria-label={isRevealed ? 'Hide value' : 'Show value'}
                                  className="absolute right-1.5 p-1 text-[#605E5C] hover:text-[#201F1E]"
                                >
                                  {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                </button>
                              </div>
                            ) : (
                              <input
                                type="text"
                                value={valStr}
                                placeholder={meta?.placeholder}
                                onChange={(e) =>
                                  onUpdateNodeParam(selectedNode.id, key, e.target.value)
                                }
                                className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] text-[12px] font-mono-tabular focus:border-[#0078D4] focus:outline-none"
                              />
                            )}
                            {meta?.hint && (
                              <p className="text-[10px] leading-snug text-[#605E5C]">{meta.hint}</p>
                            )}
                          </div>
                        );
                      })}
                  </div>
                  </fieldset>
                </div>
              );
            })()
          ) : selectedEdge ? (
            (() => {
              const srcNode = graph?.nodes.find((n) => n.id === selectedEdge.source);
              const dstNode = graph?.nodes.find((n) => n.id === selectedEdge.target);
              const inferred =
                srcNode && dstNode
                  ? inferEdgeContract(srcNode.data.kind, dstNode.data.kind)
                  : { signalType: 'data' as EdgeSignalType, label: 'Signal' };
              const enabled = selectedEdge.enabled !== false;
              const signalType = selectedEdge.signalType ?? inferred.signalType;
              return (
                <div className="space-y-3">
                  {readOnly && (
                    <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded border border-[#F3D878] bg-[#FFF9E6] text-[10px] text-[#7A5300]">
                      <span className="leading-snug">Read-only preset. Save a project copy to edit.</span>
                      {onRequestSaveAs && (
                        <button
                          type="button"
                          onClick={onRequestSaveAs}
                          className="px-2 py-0.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white font-medium shrink-0"
                        >
                          Save As
                        </button>
                      )}
                    </div>
                  )}
                  <div className="pb-2 border-b border-[#E1DFDD] space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[#201F1E]">
                          Wire Connection
                        </div>
                        <div className="text-[10px] font-mono-tabular text-[#605E5C] truncate">
                          {selectedEdge.id}
                        </div>
                      </div>
                      {!readOnly && onDeleteEdge && (
                        <button
                          type="button"
                          onClick={() => onDeleteEdge(selectedEdge.id)}
                          title="Delete wire (Del)"
                          className="flex items-center gap-1 px-2 py-1 rounded border border-[#E1DFDD] hover:border-[#A4262C] hover:bg-[#FDE7E9] hover:text-[#A4262C] text-[10px] font-medium text-[#605E5C] shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                    <div className="p-2 rounded border border-[#C7E0F4] bg-[#EFF6FC] text-[10px] text-[#004E8C] space-y-0.5">
                      <div className="font-semibold truncate">
                        {srcNode?.data.title || selectedEdge.source} → {dstNode?.data.title || selectedEdge.target}
                      </div>
                      <div className="font-mono-tabular text-[9px] text-[#005A9E] truncate">
                        {selectedEdge.source} → {selectedEdge.target}
                      </div>
                    </div>
                  </div>

                  <fieldset disabled={readOnly} className={readOnly ? 'space-y-2.5 opacity-75' : 'space-y-2.5'}>
                    <label className="flex items-center gap-2 text-[12px] text-[#201F1E]">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) =>
                          onUpdateEdge?.(selectedEdge.id, { enabled: e.target.checked })
                        }
                        className="accent-[#0078D4]"
                      />
                      <span>Active (Enabled in validation &amp; C++ codegen)</span>
                    </label>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-[#323130]">
                        Signal Type
                      </label>
                      <select
                        value={signalType}
                        onChange={(e) =>
                          onUpdateEdge?.(selectedEdge.id, {
                            signalType: e.target.value as EdgeSignalType,
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] bg-white text-[12px] focus:border-[#0078D4] focus:outline-none"
                      >
                        <option value="csi_frame">CSI-2 Camera Frame</option>
                        <option value="sscma_stream">SSCMA JSON Stream (UART / I2C)</option>
                        <option value="detections">Detections / Filtered Boxes</option>
                        <option value="tracks">Tracks / Line Counts</option>
                        <option value="trigger">Event Trigger</option>
                        <option value="network">WiFi / mDNS Network</option>
                        <option value="data">Generic Data Signal</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-[#323130]">
                        Wire Label
                      </label>
                      <input
                        type="text"
                        value={selectedEdge.label ?? ''}
                        placeholder={inferred.label}
                        onChange={(e) =>
                          onUpdateEdge?.(selectedEdge.id, { label: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] text-[12px] focus:border-[#0078D4] focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-[#323130]">
                        Notes
                      </label>
                      <textarea
                        rows={3}
                        value={selectedEdge.notes ?? ''}
                        placeholder="Optional protocol, timing, or wiring note..."
                        onChange={(e) =>
                          onUpdateEdge?.(selectedEdge.id, { notes: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] text-[11px] focus:border-[#0078D4] focus:outline-none resize-none"
                      />
                    </div>

                    {!readOnly && onDeleteEdge && (
                      <button
                        type="button"
                        onClick={() => onDeleteEdge(selectedEdge.id)}
                        className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded border border-[#F1707B] bg-[#FDE7E9] hover:bg-[#FBD1D5] text-[#A4262C] text-[11px] font-medium"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Wire (Del)</span>
                      </button>
                    )}
                  </fieldset>
                </div>
              );
            })()
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center p-4 text-[12px] text-[#605E5C]">
              <Sliders className="w-7 h-7 text-[#C8C6C4] mb-2" />
              <p className="font-medium text-[#201F1E]">Nothing Selected</p>
              <p className="text-[11px] mt-1">
                Click any block or wire on the visual flow canvas to edit its properties or press Delete to remove it.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
