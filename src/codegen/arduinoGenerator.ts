import type {
  EdgeSignalType,
  HardwareConfig,
  SerializedGraph,
  StudioNodeCategory,
  StudioNodeData,
  StudioNodeKind,
} from '../types/studio';

export interface NodeCatalogItem {
  kind: StudioNodeKind;
  title: string;
  category: StudioNodeCategory;
  description: string;
  defaultParams: Record<string, string | number | boolean>;
}

export const NODE_CATALOG: NodeCatalogItem[] = [
  // ================= SOURCES =================
  {
    kind: 'camera_ov5647',
    title: 'Camera OV5647 Input',
    category: 'sources',
    description: 'MIPI CSI-2 sensor on Grove Vision AI V2 (frame coordinate scale reference for ESP32-S3)',
    defaultParams: {
      resolution: '240x240',
    },
  },

  // ================= AI & EDGE ML (GROVE V2 REFERENCE) =================
  {
    kind: 'yolo_swift_detector',
    title: 'YOLO-Swift Object Detector',
    category: 'ai-ml',
    description: 'Reads bounding boxes from the model flashed on Grove Vision AI V2 (AI.boxes())',
    defaultParams: {
      modelSource: 'device',
      modelFile: '',
      modelJobId: '',
      confidenceMin: 65,
    },
  },
  {
    kind: 'fomo_detector',
    title: 'FOMO Centroid Detector',
    category: 'ai-ml',
    description: 'Reads object centroids/boxes from the model flashed on Grove Vision AI V2 (AI.boxes())',
    defaultParams: {
      modelSource: 'device',
      modelFile: '',
      modelJobId: '',
      confidenceMin: 60,
    },
  },
  {
    kind: 'pose_estimation',
    title: 'Pose / Point Estimation',
    category: 'ai-ml',
    description: 'Reads landmarks & keypoints from Grove Vision AI V2 (AI.keypoints() + AI.points())',
    defaultParams: {
      modelSource: 'device',
      modelFile: '',
      modelJobId: '',
      confidenceMin: 60,
      drawSkeleton: true,
    },
  },
  {
    kind: 'image_classification',
    title: 'Image Classification',
    category: 'ai-ml',
    description: 'Reads class scores from Grove Vision AI V2 (AI.classes())',
    defaultParams: {
      modelSource: 'device',
      modelFile: '',
      modelJobId: '',
      topK: 3,
      confidenceMin: 70,
    },
  },

  // ================= TRANSPORT & PROTOCOLS =================
  {
    kind: 'sscma_uart_client',
    title: 'SSCMA UART Client',
    category: 'transport',
    description: 'High-speed UART AT+INVOKE frame & JSON stream (GPIO43/44)',
    defaultParams: {
      baudRate: 921600,
      rxPin: 44,
      txPin: 43,
      rxBufferBytes: 16384,
      includeImage: true,
    },
  },
  {
    kind: 'sscma_i2c_client',
    title: 'SSCMA I2C Client',
    category: 'transport',
    description: 'Wire I2C bus (0x62) inference metadata transport (GPIO5/6)',
    defaultParams: {
      sdaPin: 5,
      sclPin: 6,
      i2cAddress: '0x62',
      clockHz: 400000,
    },
  },

  // ================= VISION LOGIC & TRACKING (ESP32-S3 C++) =================
  {
    kind: 'detection_filter',
    title: 'Class & Score Filter',
    category: 'vision-logic',
    description: 'Filter AI.boxes() by class target ID (-1 = all), score %, and top-N limit',
    defaultParams: {
      targetClassId: -1,
      minScore: 60,
      maxDetections: 10,
    },
  },
  {
    kind: 'roi_zone_filter',
    title: 'ROI Zone Intrusion',
    category: 'vision-logic',
    description: 'Monitor spatial Region-of-Interest (%) with dwell-time intrusion trigger',
    defaultParams: {
      xPct: 20,
      yPct: 20,
      wPct: 60,
      hPct: 60,
      minDwellMs: 800,
      filterOutside: false,
    },
  },
  {
    kind: 'object_tracker_sort',
    title: 'Object Tracker (IoU + ID)',
    category: 'vision-logic',
    description: 'Persistent Multi-Object Tracking by Track ID, velocity & trajectory trail on ESP32-S3',
    defaultParams: {
      maxTracks: 16,
      iouThresholdPct: 25,
      maxDistPx: 55,
      maxMissedFrames: 6,
    },
  },
  {
    kind: 'object_counter_line',
    title: 'Object Counter & Tripwire',
    category: 'vision-logic',
    description: 'Virtual tripwire IN/OUT crossing & occupancy counter from Track IDs',
    defaultParams: {
      orientation: 'vertical',
      linePosPct: 50,
      minTrackAge: 2,
      bidirectional: true,
    },
  },
  {
    kind: 'temporal_debounce',
    title: 'Debounce / Hysteresis Gate',
    category: 'vision-logic',
    description: 'Require consecutive matched frames & latch output holdMs to avoid flicker',
    defaultParams: {
      minFrames: 3,
      holdMs: 1200,
    },
  },

  // ================= XIAO ESP32S3 OUTPUTS & WEB =================
  {
    kind: 'wifi_ap_station',
    title: 'WiFi AP / Station',
    category: 'outputs',
    description: 'Configure XIAO ESP32S3 WiFi radio (AP or STA)',
    defaultParams: {
      mode: 'AP',
      apSsid: 'Grove_Studio_AP',
      apPassword: '12345678',
      staSsid: '',
      staPassword: '',
      channel: 1,
      hiddenSsid: false,
      apFallback: true,
      connectTimeoutSec: 10,
    },
  },
  {
    kind: 'mdns_responder',
    title: 'mDNS (.local Discovery)',
    category: 'outputs',
    description: 'Advertise ESP32-S3 web dashboard via http://<hostname>.local',
    defaultParams: {
      hostname: 'grove-vision',
    },
  },
  {
    kind: 'async_webserver',
    title: 'XIAO ESP32S3 WebServer',
    category: 'outputs',
    description: 'HTTP live JPEG + JSON /api/stream & /api/counts server on ESP32S3',
    defaultParams: {
      wifiMode: 'AP',
      apSsid: 'Grove_Studio_AP',
      apPassword: '12345678',
      staSsid: '',
      staPassword: '',
      port: 80,
      route: '/api/stream',
      refreshIntervalMs: 160,
      enableCors: true,
      apFallback: true,
      wifiConnectTimeoutSec: 10,
      dashboardTitle: 'Grove Vision V2 + XIAO ESP32S3 Live Preview',
    },
  },
  {
    kind: 'web_canvas_drawer',
    title: 'Web Preview Canvas Drawer',
    category: 'outputs',
    description: 'Draw boxes, Track IDs, trails, tripwire line & ROI zone onto WebServer HTML5 Canvas',
    defaultParams: {
      drawBoxes: true,
      drawTrackIds: true,
      drawTrails: true,
      drawTripwire: true,
      drawRoiZone: true,
      strokeWidth: 2,
      boxColor: '#0078D4',
    },
  },
  {
    kind: 'pwm_servo_tracker',
    title: 'PWM Servo Pan Tracker',
    category: 'outputs',
    description: 'Aim 50Hz LEDC pan servo toward primary tracked object centroid X',
    defaultParams: {
      gpioPin: 2,
      initialAngle: 90,
      minAngle: 20,
      maxAngle: 160,
      deadbandPx: 14,
      stepGain: 0.28,
      invertDirection: false,
    },
  },
  {
    kind: 'buzzer_led_alert',
    title: 'LED / Buzzer Alert',
    category: 'outputs',
    description: 'Drive buzzer tone() or status LED on detection, line crossing, or ROI dwell',
    defaultParams: {
      gpioPin: 1,
      useTone: false,
      freqHz: 2400,
      durationMs: 120,
      activeHigh: true,
      triggerOn: 'detection',
    },
  },
  {
    kind: 'gpio_trigger',
    title: 'GPIO Relay / Pin Trigger',
    category: 'outputs',
    description: 'Drive XIAO ESP32S3 GPIO high/low when vision rule triggers',
    defaultParams: {
      gpioPin: 3,
      activeHigh: true,
      minScore: 70,
      holdMs: 0,
    },
  },
  {
    kind: 'sd_card_logger',
    title: 'microSD CSV Logger',
    category: 'outputs',
    description: 'Log timestamped detections, Track IDs & IN/OUT counts to /detections.csv via SD.h',
    defaultParams: {
      csPin: 21,
      filePath: '/detections.csv',
      logIntervalMs: 1000,
      includeHeader: true,
    },
  },
  {
    kind: 'serial_telemetry_bridge',
    title: 'USB Serial Telemetry (JSON)',
    category: 'outputs',
    description: 'Emit structured inference, tracks & counter JSON telemetry over XIAO USB Serial',
    defaultParams: {
      baudRate: 115200,
      intervalMs: 0,
      includePerf: true,
    },
  },
  {
    kind: 'http_webhook_post',
    title: 'HTTP Webhook Alert',
    category: 'outputs',
    description: 'POST JSON alert via WiFi HTTPClient on detection, crossing, or ROI match',
    defaultParams: {
      url: 'http://192.168.4.2:3000/api/webhook',
      method: 'POST',
      authHeader: '',
      cooldownMs: 3000,
      timeoutMs: 1500,
      minScore: 75,
      triggerOn: 'auto',
    },
  },
];

export function createNodeDataFromKind(kind: StudioNodeKind): StudioNodeData {
  const item = NODE_CATALOG.find((c) => c.kind === kind) ?? NODE_CATALOG[0];
  return {
    kind: item.kind,
    title: item.title,
    category: item.category,
    params: { ...item.defaultParams },
    showPreview: item.kind === 'camera_ov5647',
  };
}

export function getNodeRuntimeTarget(kind: StudioNodeKind): {
  scope: 'grove-ref' | 'transport' | 'esp32';
  label: string;
  description: string;
} {
  switch (kind) {
    case 'camera_ov5647':
    case 'yolo_swift_detector':
    case 'fomo_detector':
    case 'pose_estimation':
    case 'image_classification':
      return {
        scope: 'grove-ref',
        label: 'Grove V2 · Ref',
        description:
          'Reference only: the model actually runs on Grove Vision AI V2 (flashed via Train ML or SenseCraft). This block only tells XIAO ESP32S3 how to read and filter the output.',
      };
    case 'sscma_uart_client':
    case 'sscma_i2c_client':
      return {
        scope: 'transport',
        label: 'ESP32 ↔ Grove',
        description: 'Physical UART/I2C link between XIAO ESP32S3 and Grove Vision AI V2 SSCMA firmware.',
      };
    default:
      return {
        scope: 'esp32',
        label: 'XIAO ESP32S3',
        description: 'Compiled directly into Arduino C++ running on the XIAO ESP32S3.',
      };
  }
}

export function getAiOutputContract(kind: StudioNodeKind): { api: string; label: string } | null {
  switch (kind) {
    case 'yolo_swift_detector':
      return { api: 'AI.boxes()', label: 'Bounding Boxes (x, y, w, h, score, target)' };
    case 'fomo_detector':
      return { api: 'AI.boxes()', label: 'Object Centroids / Boxes (x, y, w, h, score, target)' };
    case 'pose_estimation':
      return { api: 'AI.keypoints() + AI.points()', label: 'Pose Keypoints & Landmarks' };
    case 'image_classification':
      return { api: 'AI.classes()', label: 'Top-K Class Scores (target, score)' };
    default:
      return null;
  }
}

export const PRESET_NAMES = [
  'YOLO-Swift',
  'Object Tracking & Counting',
  'ROI Smart Surveillance',
  'Auto Pan-Tilt Gimbal',
  'People Flow + SD Audit',
  'Factory Defect Webhook',
  'LAN Vision Station (.local)',
  'FOMO Tiny Object',
  'Pose Keypoints',
  'Edge Image Classifier',
] as const;

export function getPresetGraph(presetName: string): {
  hardwareConfig: HardwareConfig;
  graph: SerializedGraph;
} {
  const baseConfig: HardwareConfig = {
    boardTarget: 'XIAO_ESP32S3',
    visionModule: 'Grove_Vision_AI_V2',
    sensor: 'OV5647',
    transport: 'uart',
    baudRate: 921600,
    uartRxPin: 44,
    uartTxPin: 43,
    i2cSdaPin: 5,
    i2cSclPin: 6,
    wifiMode: 'AP',
    wifiSsid: 'Grove_Studio_AP',
    wifiPassword: '12345678',
    webServerPort: 80,
    selectedModelName: 'swift_yolo_tiny_int8_vela.tflite',
    inputResolution: '240x240',
  };

  if (presetName === 'Object Tracking & Counting') {
    return {
      hardwareConfig: baseConfig,
      graph: {
        nodes: [
          {
            id: 'node_cam',
            type: 'studioNode',
            position: { x: 20, y: 80 },
            data: createNodeDataFromKind('camera_ov5647'),
          },
          {
            id: 'node_yolo',
            type: 'studioNode',
            position: { x: 270, y: 80 },
            data: createNodeDataFromKind('yolo_swift_detector'),
          },
          {
            id: 'node_uart',
            type: 'studioNode',
            position: { x: 270, y: 280 },
            data: createNodeDataFromKind('sscma_uart_client'),
          },
          {
            id: 'node_tracker',
            type: 'studioNode',
            position: { x: 540, y: 80 },
            data: createNodeDataFromKind('object_tracker_sort'),
          },
          {
            id: 'node_counter',
            type: 'studioNode',
            position: { x: 540, y: 280 },
            data: createNodeDataFromKind('object_counter_line'),
          },
          {
            id: 'node_web',
            type: 'studioNode',
            position: { x: 820, y: 60 },
            data: createNodeDataFromKind('async_webserver'),
          },
          {
            id: 'node_drawer',
            type: 'studioNode',
            position: { x: 820, y: 230 },
            data: createNodeDataFromKind('web_canvas_drawer'),
          },
          {
            id: 'node_serial',
            type: 'studioNode',
            position: { x: 820, y: 400 },
            data: createNodeDataFromKind('serial_telemetry_bridge'),
          },
        ],
        edges: [
          { id: 'e1', source: 'node_cam', target: 'node_yolo' },
          { id: 'e2', source: 'node_yolo', target: 'node_uart' },
          { id: 'e3', source: 'node_uart', target: 'node_tracker' },
          { id: 'e4', source: 'node_tracker', target: 'node_counter' },
          { id: 'e5', source: 'node_counter', target: 'node_web' },
          { id: 'e6', source: 'node_web', target: 'node_drawer' },
          { id: 'e7', source: 'node_counter', target: 'node_serial' },
        ],
      },
    };
  }

  if (presetName === 'ROI Smart Surveillance') {
    return {
      hardwareConfig: baseConfig,
      graph: {
        nodes: [
          {
            id: 'node_cam',
            type: 'studioNode',
            position: { x: 20, y: 80 },
            data: createNodeDataFromKind('camera_ov5647'),
          },
          {
            id: 'node_yolo',
            type: 'studioNode',
            position: { x: 270, y: 80 },
            data: createNodeDataFromKind('yolo_swift_detector'),
          },
          {
            id: 'node_uart',
            type: 'studioNode',
            position: { x: 270, y: 280 },
            data: createNodeDataFromKind('sscma_uart_client'),
          },
          {
            id: 'node_roi',
            type: 'studioNode',
            position: { x: 540, y: 80 },
            data: createNodeDataFromKind('roi_zone_filter'),
          },
          {
            id: 'node_debounce',
            type: 'studioNode',
            position: { x: 540, y: 280 },
            data: createNodeDataFromKind('temporal_debounce'),
          },
          {
            id: 'node_alert',
            type: 'studioNode',
            position: { x: 820, y: 60 },
            data: {
              ...createNodeDataFromKind('buzzer_led_alert'),
              params: { gpioPin: 1, useTone: false, freqHz: 2400, triggerOn: 'roi' },
            },
          },
          {
            id: 'node_web',
            type: 'studioNode',
            position: { x: 820, y: 230 },
            data: createNodeDataFromKind('async_webserver'),
          },
          {
            id: 'node_drawer',
            type: 'studioNode',
            position: { x: 820, y: 390 },
            data: createNodeDataFromKind('web_canvas_drawer'),
          },
        ],
        edges: [
          { id: 'e1', source: 'node_cam', target: 'node_yolo' },
          { id: 'e2', source: 'node_yolo', target: 'node_uart' },
          { id: 'e3', source: 'node_uart', target: 'node_roi' },
          { id: 'e4', source: 'node_roi', target: 'node_debounce' },
          { id: 'e5', source: 'node_debounce', target: 'node_alert' },
          { id: 'e6', source: 'node_roi', target: 'node_web' },
          { id: 'e7', source: 'node_web', target: 'node_drawer' },
        ],
      },
    };
  }

  if (presetName === 'Auto Pan-Tilt Gimbal') {
    return {
      hardwareConfig: baseConfig,
      graph: {
        nodes: [
          { id: 'node_cam', type: 'studioNode', position: { x: 20, y: 80 }, data: createNodeDataFromKind('camera_ov5647') },
          { id: 'node_yolo', type: 'studioNode', position: { x: 270, y: 80 }, data: createNodeDataFromKind('yolo_swift_detector') },
          { id: 'node_uart', type: 'studioNode', position: { x: 270, y: 270 }, data: createNodeDataFromKind('sscma_uart_client') },
          { id: 'node_filter', type: 'studioNode', position: { x: 540, y: 80 }, data: createNodeDataFromKind('detection_filter') },
          { id: 'node_tracker', type: 'studioNode', position: { x: 540, y: 270 }, data: createNodeDataFromKind('object_tracker_sort') },
          { id: 'node_servo', type: 'studioNode', position: { x: 820, y: 80 }, data: createNodeDataFromKind('pwm_servo_tracker') },
          { id: 'node_web', type: 'studioNode', position: { x: 820, y: 250 }, data: createNodeDataFromKind('async_webserver') },
          { id: 'node_drawer', type: 'studioNode', position: { x: 820, y: 410 }, data: createNodeDataFromKind('web_canvas_drawer') },
        ],
        edges: [
          { id: 'e1', source: 'node_cam', target: 'node_yolo' },
          { id: 'e2', source: 'node_yolo', target: 'node_uart' },
          { id: 'e3', source: 'node_uart', target: 'node_filter' },
          { id: 'e4', source: 'node_filter', target: 'node_tracker' },
          { id: 'e5', source: 'node_tracker', target: 'node_servo' },
          { id: 'e6', source: 'node_tracker', target: 'node_web' },
          { id: 'e7', source: 'node_web', target: 'node_drawer' },
        ],
      },
    };
  }

  if (presetName === 'People Flow + SD Audit') {
    return {
      hardwareConfig: baseConfig,
      graph: {
        nodes: [
          { id: 'node_cam', type: 'studioNode', position: { x: 20, y: 80 }, data: createNodeDataFromKind('camera_ov5647') },
          { id: 'node_yolo', type: 'studioNode', position: { x: 270, y: 80 }, data: createNodeDataFromKind('yolo_swift_detector') },
          { id: 'node_uart', type: 'studioNode', position: { x: 270, y: 270 }, data: createNodeDataFromKind('sscma_uart_client') },
          { id: 'node_filter', type: 'studioNode', position: { x: 540, y: 80 }, data: createNodeDataFromKind('detection_filter') },
          { id: 'node_tracker', type: 'studioNode', position: { x: 540, y: 240 }, data: createNodeDataFromKind('object_tracker_sort') },
          { id: 'node_counter', type: 'studioNode', position: { x: 540, y: 400 }, data: createNodeDataFromKind('object_counter_line') },
          { id: 'node_sd', type: 'studioNode', position: { x: 820, y: 150 }, data: createNodeDataFromKind('sd_card_logger') },
          { id: 'node_serial', type: 'studioNode', position: { x: 820, y: 330 }, data: createNodeDataFromKind('serial_telemetry_bridge') },
        ],
        edges: [
          { id: 'e1', source: 'node_cam', target: 'node_yolo' },
          { id: 'e2', source: 'node_yolo', target: 'node_uart' },
          { id: 'e3', source: 'node_uart', target: 'node_filter' },
          { id: 'e4', source: 'node_filter', target: 'node_tracker' },
          { id: 'e5', source: 'node_tracker', target: 'node_counter' },
          { id: 'e6', source: 'node_counter', target: 'node_sd' },
          { id: 'e7', source: 'node_counter', target: 'node_serial' },
        ],
      },
    };
  }

  if (presetName === 'Factory Defect Webhook') {
    return {
      hardwareConfig: { ...baseConfig, wifiMode: 'STA' },
      graph: {
        nodes: [
          { id: 'node_cam', type: 'studioNode', position: { x: 20, y: 80 }, data: createNodeDataFromKind('camera_ov5647') },
          { id: 'node_yolo', type: 'studioNode', position: { x: 270, y: 80 }, data: createNodeDataFromKind('yolo_swift_detector') },
          { id: 'node_uart', type: 'studioNode', position: { x: 270, y: 270 }, data: createNodeDataFromKind('sscma_uart_client') },
          { id: 'node_filter', type: 'studioNode', position: { x: 540, y: 80 }, data: createNodeDataFromKind('detection_filter') },
          { id: 'node_debounce', type: 'studioNode', position: { x: 540, y: 270 }, data: createNodeDataFromKind('temporal_debounce') },
          {
            id: 'node_wifi',
            type: 'studioNode',
            position: { x: 820, y: 60 },
            data: {
              ...createNodeDataFromKind('wifi_ap_station'),
              params: {
                ...createNodeDataFromKind('wifi_ap_station').params,
                mode: 'STA',
                staSsid: 'Factory_WiFi',
                staPassword: 'changeme',
              },
            },
          },
          { id: 'node_webhook', type: 'studioNode', position: { x: 820, y: 230 }, data: createNodeDataFromKind('http_webhook_post') },
          { id: 'node_gpio', type: 'studioNode', position: { x: 820, y: 400 }, data: createNodeDataFromKind('gpio_trigger') },
        ],
        edges: [
          { id: 'e1', source: 'node_cam', target: 'node_yolo' },
          { id: 'e2', source: 'node_yolo', target: 'node_uart' },
          { id: 'e3', source: 'node_uart', target: 'node_filter' },
          { id: 'e4', source: 'node_filter', target: 'node_debounce' },
          { id: 'e5', source: 'node_debounce', target: 'node_webhook' },
          { id: 'e6', source: 'node_debounce', target: 'node_gpio' },
          { id: 'e7', source: 'node_wifi', target: 'node_webhook' },
        ],
      },
    };
  }

  if (presetName === 'LAN Vision Station (.local)') {
    return {
      hardwareConfig: baseConfig,
      graph: {
        nodes: [
          { id: 'node_cam', type: 'studioNode', position: { x: 20, y: 80 }, data: createNodeDataFromKind('camera_ov5647') },
          { id: 'node_yolo', type: 'studioNode', position: { x: 270, y: 80 }, data: createNodeDataFromKind('yolo_swift_detector') },
          { id: 'node_uart', type: 'studioNode', position: { x: 270, y: 270 }, data: createNodeDataFromKind('sscma_uart_client') },
          { id: 'node_tracker', type: 'studioNode', position: { x: 540, y: 170 }, data: createNodeDataFromKind('object_tracker_sort') },
          { id: 'node_wifi', type: 'studioNode', position: { x: 540, y: 350 }, data: createNodeDataFromKind('wifi_ap_station') },
          { id: 'node_mdns', type: 'studioNode', position: { x: 820, y: 60 }, data: createNodeDataFromKind('mdns_responder') },
          { id: 'node_web', type: 'studioNode', position: { x: 820, y: 220 }, data: createNodeDataFromKind('async_webserver') },
          { id: 'node_drawer', type: 'studioNode', position: { x: 820, y: 380 }, data: createNodeDataFromKind('web_canvas_drawer') },
        ],
        edges: [
          { id: 'e1', source: 'node_cam', target: 'node_yolo' },
          { id: 'e2', source: 'node_yolo', target: 'node_uart' },
          { id: 'e3', source: 'node_uart', target: 'node_tracker' },
          { id: 'e4', source: 'node_tracker', target: 'node_web' },
          { id: 'e5', source: 'node_wifi', target: 'node_web' },
          { id: 'e6', source: 'node_web', target: 'node_mdns' },
          { id: 'e7', source: 'node_web', target: 'node_drawer' },
        ],
      },
    };
  }

  if (presetName === 'FOMO Tiny Object') {
    return {
      hardwareConfig: {
        ...baseConfig,
        transport: 'i2c',
        selectedModelName: 'fomo_mobilenetv2_int8_vela.tflite',
      },
      graph: {
        nodes: [
          {
            id: 'node_cam',
            type: 'studioNode',
            position: { x: 40, y: 60 },
            data: createNodeDataFromKind('camera_ov5647'),
          },
          {
            id: 'node_fomo',
            type: 'studioNode',
            position: { x: 320, y: 60 },
            data: createNodeDataFromKind('fomo_detector'),
          },
          {
            id: 'node_i2c',
            type: 'studioNode',
            position: { x: 320, y: 260 },
            data: createNodeDataFromKind('sscma_i2c_client'),
          },
          {
            id: 'node_gpio',
            type: 'studioNode',
            position: { x: 600, y: 120 },
            data: createNodeDataFromKind('gpio_trigger'),
          },
          {
            id: 'node_serial',
            type: 'studioNode',
            position: { x: 600, y: 290 },
            data: createNodeDataFromKind('serial_telemetry_bridge'),
          },
        ],
        edges: [
          { id: 'e1', source: 'node_cam', target: 'node_fomo' },
          { id: 'e2', source: 'node_fomo', target: 'node_i2c' },
          { id: 'e3', source: 'node_i2c', target: 'node_gpio' },
          { id: 'e4', source: 'node_i2c', target: 'node_serial' },
        ],
      },
    };
  }

  if (presetName === 'Pose Keypoints') {
    return {
      hardwareConfig: {
        ...baseConfig,
        selectedModelName: 'yolo_pose_192_int8_vela.tflite',
      },
      graph: {
        nodes: [
          {
            id: 'node_cam',
            type: 'studioNode',
            position: { x: 40, y: 60 },
            data: createNodeDataFromKind('camera_ov5647'),
          },
          {
            id: 'node_pose',
            type: 'studioNode',
            position: { x: 310, y: 60 },
            data: createNodeDataFromKind('pose_estimation'),
          },
          {
            id: 'node_uart',
            type: 'studioNode',
            position: { x: 310, y: 270 },
            data: createNodeDataFromKind('sscma_uart_client'),
          },
          {
            id: 'node_web',
            type: 'studioNode',
            position: { x: 600, y: 80 },
            data: createNodeDataFromKind('async_webserver'),
          },
          {
            id: 'node_drawer',
            type: 'studioNode',
            position: { x: 600, y: 250 },
            data: createNodeDataFromKind('web_canvas_drawer'),
          },
          {
            id: 'node_alert',
            type: 'studioNode',
            position: { x: 600, y: 410 },
            data: createNodeDataFromKind('buzzer_led_alert'),
          },
        ],
        edges: [
          { id: 'e1', source: 'node_cam', target: 'node_pose' },
          { id: 'e2', source: 'node_pose', target: 'node_uart' },
          { id: 'e3', source: 'node_uart', target: 'node_web' },
          { id: 'e4', source: 'node_web', target: 'node_drawer' },
          { id: 'e5', source: 'node_uart', target: 'node_alert' },
        ],
      },
    };
  }

  if (presetName === 'Edge Image Classifier') {
    return {
      hardwareConfig: {
        ...baseConfig,
        transport: 'i2c',
        selectedModelName: 'cls_mobilenet_int8_vela.tflite',
      },
      graph: {
        nodes: [
          { id: 'node_cam', type: 'studioNode', position: { x: 20, y: 80 }, data: createNodeDataFromKind('camera_ov5647') },
          { id: 'node_cls', type: 'studioNode', position: { x: 270, y: 80 }, data: createNodeDataFromKind('image_classification') },
          { id: 'node_i2c', type: 'studioNode', position: { x: 270, y: 270 }, data: createNodeDataFromKind('sscma_i2c_client') },
          { id: 'node_debounce', type: 'studioNode', position: { x: 540, y: 170 }, data: createNodeDataFromKind('temporal_debounce') },
          { id: 'node_wifi', type: 'studioNode', position: { x: 540, y: 350 }, data: createNodeDataFromKind('wifi_ap_station') },
          { id: 'node_sd', type: 'studioNode', position: { x: 820, y: 80 }, data: createNodeDataFromKind('sd_card_logger') },
          { id: 'node_webhook', type: 'studioNode', position: { x: 820, y: 260 }, data: createNodeDataFromKind('http_webhook_post') },
        ],
        edges: [
          { id: 'e1', source: 'node_cam', target: 'node_cls' },
          { id: 'e2', source: 'node_cls', target: 'node_i2c' },
          { id: 'e3', source: 'node_i2c', target: 'node_debounce' },
          { id: 'e4', source: 'node_debounce', target: 'node_sd' },
          { id: 'e5', source: 'node_debounce', target: 'node_webhook' },
          { id: 'e6', source: 'node_wifi', target: 'node_webhook' },
        ],
      },
    };
  }

  // Default: YOLO-Swift
  return {
    hardwareConfig: baseConfig,
    graph: {
      nodes: [
        {
          id: 'node_cam',
          type: 'studioNode',
          position: { x: 40, y: 60 },
          data: createNodeDataFromKind('camera_ov5647'),
        },
        {
          id: 'node_yolo',
          type: 'studioNode',
          position: { x: 320, y: 60 },
          data: createNodeDataFromKind('yolo_swift_detector'),
        },
        {
          id: 'node_uart',
          type: 'studioNode',
          position: { x: 320, y: 270 },
          data: createNodeDataFromKind('sscma_uart_client'),
        },
        {
          id: 'node_web',
          type: 'studioNode',
          position: { x: 610, y: 180 },
          data: createNodeDataFromKind('async_webserver'),
        },
      ],
      edges: [
        { id: 'e1', source: 'node_cam', target: 'node_yolo' },
        { id: 'e2', source: 'node_yolo', target: 'node_uart' },
        { id: 'e3', source: 'node_uart', target: 'node_web' },
      ],
    },
  };
}

const PURE_SOURCE_KINDS = new Set<StudioNodeKind>([
  'camera_ov5647',
  'wifi_ap_station',
]);

const PURE_SINK_KINDS = new Set<StudioNodeKind>([
  'serial_telemetry_bridge',
  'sd_card_logger',
  'http_webhook_post',
  'buzzer_led_alert',
  'gpio_trigger',
  'pwm_servo_tracker',
  'web_canvas_drawer',
  'mdns_responder',
]);

const NETWORK_PROVIDER_KINDS = new Set<StudioNodeKind>([
  'wifi_ap_station',
]);

const NETWORK_CONSUMER_KINDS = new Set<StudioNodeKind>([
  'async_webserver',
  'http_webhook_post',
  'mdns_responder',
]);

const BOX_CONSUMER_KINDS = new Set<StudioNodeKind>([
  'object_tracker_sort',
  'object_counter_line',
  'roi_zone_filter',
  'pwm_servo_tracker',
]);

const ALLOWED_PARAM_EXTRA_KEYS = new Set<string>(['modelSizeBytes']);

const PARAM_NUMERIC_BOUNDS: Record<string, [number, number]> = {
  baudRate: [9600, 4000000],
  rxPin: [0, 48],
  txPin: [0, 48],
  sdaPin: [0, 48],
  sclPin: [0, 48],
  gpioPin: [0, 48],
  csPin: [0, 48],
  rxBufferBytes: [2048, 65536],
  clockHz: [50000, 1000000],
  confidenceMin: [1, 99],
  minScore: [1, 100],
  topK: [1, 10],
  targetClassId: [-1, 1000],
  maxDetections: [1, 64],
  xPct: [0, 95],
  yPct: [0, 95],
  wPct: [5, 100],
  hPct: [5, 100],
  minDwellMs: [0, 600000],
  maxTracks: [4, 32],
  iouThresholdPct: [5, 95],
  maxDistPx: [5, 500],
  maxMissedFrames: [1, 60],
  linePosPct: [5, 95],
  minTrackAge: [1, 30],
  minFrames: [1, 60],
  holdMs: [0, 600000],
  channel: [1, 13],
  connectTimeoutSec: [3, 60],
  wifiConnectTimeoutSec: [3, 60],
  port: [1, 65535],
  refreshIntervalMs: [50, 5000],
  strokeWidth: [1, 6],
  initialAngle: [0, 180],
  minAngle: [0, 180],
  maxAngle: [0, 180],
  deadbandPx: [0, 240],
  stepGain: [0.01, 5],
  freqHz: [50, 20000],
  durationMs: [20, 10000],
  logIntervalMs: [50, 3600000],
  intervalMs: [0, 60000],
  cooldownMs: [100, 3600000],
  timeoutMs: [250, 30000],
};

export function nodeAcceptsIncoming(kind: StudioNodeKind): boolean {
  return !PURE_SOURCE_KINDS.has(kind);
}

export function nodeAllowsOutgoing(kind: StudioNodeKind): boolean {
  return !PURE_SINK_KINDS.has(kind);
}

export function getAllowedConnectionRule(kind: StudioNodeKind): string {
  if (kind === 'camera_ov5647') return 'source -> ai-ml only';
  if (kind === 'wifi_ap_station') return 'provider -> async_webserver | http_webhook_post | mdns_responder';
  if (kind === 'mdns_responder') return 'sink <- async_webserver | wifi_ap_station';
  if (kind === 'web_canvas_drawer') return 'sink <- async_webserver';
  if (kind === 'async_webserver') return 'output <- transport | vision-logic | wifi_ap_station; may wire -> web_canvas_drawer | mdns_responder';
  const cat = NODE_CATALOG.find((c) => c.kind === kind)?.category;
  if (cat === 'ai-ml') return 'ai-ml <- camera_ov5647; -> transport (uart/i2c) only';
  if (cat === 'transport') return 'transport <- ai-ml; -> vision-logic | outputs';
  if (cat === 'vision-logic') return 'logic <- transport | vision-logic; -> vision-logic | outputs';
  return 'sink <- transport | vision-logic (http_webhook_post also accepts wifi_ap_station)';
}

export function sanitizeNodeParams(
  kind: StudioNodeKind,
  rawParams: Record<string, unknown> | undefined,
): { sanitized: Record<string, string | number | boolean>; warnings: string[] } {
  const item = NODE_CATALOG.find((c) => c.kind === kind);
  if (!item || !rawParams || typeof rawParams !== 'object') {
    return { sanitized: {}, warnings: [] };
  }
  const sanitized: Record<string, string | number | boolean> = {};
  const warnings: string[] = [];

  for (const [key, val] of Object.entries(rawParams)) {
    const isKnown = key in item.defaultParams || ALLOWED_PARAM_EXTRA_KEYS.has(key);
    if (!isKnown) {
      warnings.push(`ignored unknown param "${key}" on ${kind}`);
      continue;
    }
    const defaultVal = item.defaultParams[key];
    const expectedType = key === 'modelSizeBytes' ? 'number' : typeof defaultVal;

    if (expectedType === 'boolean') {
      if (typeof val === 'boolean') {
        sanitized[key] = val;
      } else if (val === 'true' || val === 'false') {
        sanitized[key] = val === 'true';
      } else {
        warnings.push(`ignored non-boolean "${key}" on ${kind}`);
      }
    } else if (expectedType === 'number') {
      const n = Number(val);
      if (!Number.isFinite(n)) {
        warnings.push(`ignored non-numeric "${key}"="${String(val)}" on ${kind}`);
        continue;
      }
      const bounds = PARAM_NUMERIC_BOUNDS[key];
      if (bounds) {
        const clamped = Math.min(bounds[1], Math.max(bounds[0], n));
        if (clamped !== n) {
          warnings.push(`clamped "${key}" from ${n} to ${clamped} on ${kind}`);
        }
        sanitized[key] = Number.isInteger(defaultVal) || key === 'modelSizeBytes' ? Math.round(clamped) : clamped;
      } else {
        sanitized[key] = n;
      }
    } else {
      const s = String(val ?? '');
      // Guard against AI overwriting secret fields with placeholder redaction text
      if (
        (key === 'apPassword' || key === 'staPassword' || key === 'authHeader') &&
        (s === '***redacted***' || s.includes('redacted'))
      ) {
        warnings.push(`preserved existing secret "${key}" on ${kind}`);
        continue;
      }
      sanitized[key] = s;
    }
  }
  return { sanitized, warnings };
}

export function suggestNodePosition(
  graph: SerializedGraph,
  kind: StudioNodeKind,
): { x: number; y: number } {
  const cat = NODE_CATALOG.find((c) => c.kind === kind)?.category ?? 'outputs';
  const colX =
    cat === 'sources'
      ? 20
      : cat === 'ai-ml' || cat === 'transport'
        ? 290
        : cat === 'vision-logic'
          ? 560
          : 830;
  const occupiedYs = graph.nodes
    .filter((n) => Math.abs(n.position.x - colX) < 150)
    .map((n) => n.position.y);
  let y = 80;
  while (occupiedYs.some((oy) => Math.abs(oy - y) < 140) && y < 1200) {
    y += 170;
  }
  return { x: colX, y };
}

export function redactSecretsInIno(code: string): string {
  return code
    .replace(
      /(#define\s+(?:WIFI_AP_PASSWORD|WIFI_STA_PASSWORD|WIFI_PASSWORD|WEBHOOK_AUTH_HEADER)\s+")([^"]*)(")/g,
      (_m, p1, val, p3) => (val ? `${p1}***redacted***${p3}` : `${p1}${p3}`),
    )
    .replace(
      /(const\s+char\*\s+(?:AP_PASS|STA_PASS|WIFI_PASS|AUTH_HEADER|WEBHOOK_AUTH|WEBHOOK_AUTH_HEADER)\s*=\s*")([^"]*)(")/g,
      (_m, p1, val, p3) => (val ? `${p1}***redacted***${p3}` : `${p1}${p3}`),
    )
    .replace(
      /(WiFi\.(?:softAP|begin)\(\s*"[^"]*"\s*,\s*")((?:\\.|[^"\\])*)(")/g,
      (_m, p1, val, p3) => (val ? `${p1}***redacted***${p3}` : `${p1}${p3}`),
    )
    .replace(/(Authorization["']?\s*,\s*["'])([^"']+)(["'])/gi, '$1***redacted***$3')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1***redacted***');
}

export function inferEdgeContract(
  sourceKind: StudioNodeKind,
  targetKind: StudioNodeKind,
): { signalType: EdgeSignalType; label: string } {
  if (sourceKind === 'camera_ov5647') {
    return { signalType: 'csi_frame', label: 'CSI-2 Frame' };
  }
  if (sourceKind === 'wifi_ap_station') {
    return { signalType: 'network', label: 'WiFi Net' };
  }
  if (
    sourceKind === 'yolo_swift_detector' ||
    sourceKind === 'fomo_detector' ||
    sourceKind === 'pose_estimation' ||
    sourceKind === 'image_classification'
  ) {
    return { signalType: 'sscma_stream', label: 'SSCMA Model' };
  }
  if (sourceKind === 'sscma_uart_client' || sourceKind === 'sscma_i2c_client') {
    return {
      signalType: 'sscma_stream',
      label: sourceKind === 'sscma_i2c_client' ? 'I2C JSON' : 'UART JSON',
    };
  }
  if (sourceKind === 'object_tracker_sort' || sourceKind === 'object_counter_line') {
    return { signalType: 'tracks', label: sourceKind === 'object_counter_line' ? 'Counts' : 'Tracks' };
  }
  if (sourceKind === 'temporal_debounce' || sourceKind === 'roi_zone_filter') {
    if (
      targetKind === 'buzzer_led_alert' ||
      targetKind === 'gpio_trigger' ||
      targetKind === 'http_webhook_post'
    ) {
      return { signalType: 'trigger', label: 'Trigger' };
    }
    return { signalType: 'detections', label: sourceKind === 'roi_zone_filter' ? 'ROI Filtered' : 'Debounced' };
  }
  if (sourceKind === 'detection_filter') {
    return { signalType: 'detections', label: 'Detections' };
  }
  if (sourceKind === 'async_webserver' && targetKind === 'web_canvas_drawer') {
    return { signalType: 'data', label: 'Canvas UI' };
  }
  if (sourceKind === 'async_webserver' && targetKind === 'mdns_responder') {
    return { signalType: 'network', label: 'mDNS Host' };
  }
  return { signalType: 'data', label: 'Signal' };
}

export function canConnectNodes(
  graph: SerializedGraph,
  sourceId: string,
  targetId: string,
  sourceHandle?: string | null,
  targetHandle?: string | null,
): { ok: boolean; reason?: string } {
  if (!sourceId || !targetId) return { ok: false, reason: 'Invalid connection endpoints.' };
  if (sourceId === targetId) return { ok: false, reason: 'Cannot connect a block to itself.' };

  const sourceNode = graph.nodes.find((n) => n.id === sourceId);
  const targetNode = graph.nodes.find((n) => n.id === targetId);
  if (!sourceNode || !targetNode) return { ok: false, reason: 'Endpoint block not found.' };

  const duplicate = graph.edges.some(
    (e) =>
      e.source === sourceId &&
      e.target === targetId &&
      (e.sourceHandle ?? null) === (sourceHandle ?? null) &&
      (e.targetHandle ?? null) === (targetHandle ?? null),
  );
  if (duplicate) return { ok: false, reason: 'Wire already exists between these blocks.' };

  const srcKind = sourceNode.data.kind;
  const dstKind = targetNode.data.kind;
  const srcCat = sourceNode.data.category;
  const dstCat = targetNode.data.category;

  if (!nodeAcceptsIncoming(dstKind)) {
    return { ok: false, reason: `"${targetNode.data.title}" is a source/provider and cannot accept incoming wires.` };
  }
  if (!nodeAllowsOutgoing(srcKind)) {
    return { ok: false, reason: `"${sourceNode.data.title}" is a terminal output and cannot wire to another block.` };
  }

  // Semantic pipeline stage guardrails
  if (srcKind === 'camera_ov5647' && dstCat !== 'ai-ml') {
    return {
      ok: false,
      reason: 'Camera OV5647 must connect to an AI Inference block (YOLO-Swift, FOMO, Pose, or Classification).',
    };
  }
  if (srcCat === 'ai-ml' && dstCat !== 'transport') {
    return {
      ok: false,
      reason: 'AI Inference blocks must connect to an SSCMA Transport block (UART or I2C Client).',
    };
  }
  if (NETWORK_PROVIDER_KINDS.has(srcKind) && !NETWORK_CONSUMER_KINDS.has(dstKind)) {
    return {
      ok: false,
      reason: 'WiFi AP/Station can only connect to network outputs (WebServer, HTTP Webhook, or mDNS).',
    };
  }
  if (srcCat === 'transport' && dstCat !== 'vision-logic' && dstCat !== 'outputs') {
    return {
      ok: false,
      reason: 'SSCMA Transport must connect forward to a Logic/Tracking or Output block.',
    };
  }
  if (srcCat === 'transport' && dstKind === 'mdns_responder') {
    return {
      ok: false,
      reason: 'Connect mDNS (.local) to XIAO ESP32S3 WebServer or WiFi AP/Station instead of raw transport.',
    };
  }
  if (srcCat === 'transport' && dstKind === 'web_canvas_drawer') {
    return {
      ok: false,
      reason: 'Connect Web Preview Canvas Drawer from XIAO ESP32S3 WebServer.',
    };
  }
  if (srcCat === 'vision-logic' && dstCat !== 'vision-logic' && dstCat !== 'outputs') {
    return {
      ok: false,
      reason: 'Logic/Tracking blocks must wire forward to another Logic block or an Output block.',
    };
  }
  if (srcCat === 'vision-logic' && (dstKind === 'mdns_responder' || dstKind === 'web_canvas_drawer')) {
    return {
      ok: false,
      reason: `"${targetNode.data.title}" attaches to XIAO ESP32S3 WebServer, not a Logic block.`,
    };
  }
  if (srcKind === 'async_webserver' && dstKind !== 'web_canvas_drawer' && dstKind !== 'mdns_responder') {
    return {
      ok: false,
      reason: 'WebServer can only wire out to Web Preview Canvas Drawer or mDNS (.local).',
    };
  }

  // Prevent cycles across enabled edges (must remain a DAG)
  const adj = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (e.enabled === false) continue;
    if (!adj.has(e.source)) adj.set(e.source, []);
    adj.get(e.source)!.push(e.target);
  }
  const visited = new Set<string>();
  const queue = [targetId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === sourceId) {
      return { ok: false, reason: 'Connection would create a feedback cycle in the execution graph.' };
    }
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const nxt of adj.get(cur) || []) queue.push(nxt);
  }

  return { ok: true };
}

export interface SuggestedNextBlock {
  kind: StudioNodeKind;
  title: string;
  category: StudioNodeCategory;
  description: string;
  signalType: EdgeSignalType;
  signalLabel: string;
  runtimeLabel: string;
  reason: string;
  recommended: boolean;
  alreadyInGraph: boolean;
  dataCompatWarning?: string;
}

const BOX_ONLY_KINDS = new Set<StudioNodeKind>([
  'object_tracker_sort',
  'object_counter_line',
  'roi_zone_filter',
  'pwm_servo_tracker',
]);

const SINGLETON_KINDS = new Set<StudioNodeKind>([
  'camera_ov5647',
  'sscma_uart_client',
  'sscma_i2c_client',
  'wifi_ap_station',
  'mdns_responder',
  'async_webserver',
  'web_canvas_drawer',
  'serial_telemetry_bridge',
]);

const NEXT_BLOCK_PREFERENCES: Partial<
  Record<StudioNodeKind, Array<{ kind: StudioNodeKind; reason: string; score: number }>>
> = {
  camera_ov5647: [
    { kind: 'yolo_swift_detector', reason: 'Detect bounding boxes & classes (AI.boxes)', score: 100 },
    { kind: 'fomo_detector', reason: 'Fast tiny-object centroids (AI.boxes)', score: 90 },
    { kind: 'pose_estimation', reason: 'Track skeleton keypoints & landmarks', score: 80 },
    { kind: 'image_classification', reason: 'Whole-frame class scores (AI.classes)', score: 70 },
  ],
  yolo_swift_detector: [
    { kind: 'sscma_uart_client', reason: 'High-speed 921600 bps UART link (recommended)', score: 100 },
    { kind: 'sscma_i2c_client', reason: 'Shared I2C bus (lower FPS, saves UART pins)', score: 70 },
  ],
  fomo_detector: [
    { kind: 'sscma_uart_client', reason: 'High-speed 921600 bps UART link (recommended)', score: 100 },
    { kind: 'sscma_i2c_client', reason: 'Shared I2C bus (lower FPS, saves UART pins)', score: 70 },
  ],
  pose_estimation: [
    { kind: 'sscma_uart_client', reason: 'High-speed 921600 bps UART for keypoint JSON', score: 100 },
    { kind: 'sscma_i2c_client', reason: 'I2C transport fallback', score: 65 },
  ],
  image_classification: [
    { kind: 'sscma_uart_client', reason: 'High-speed 921600 bps UART for class scores', score: 100 },
    { kind: 'sscma_i2c_client', reason: 'Compact I2C transport for class scores', score: 80 },
  ],
  sscma_uart_client: [
    { kind: 'detection_filter', reason: 'Filter classes & confidence before downstream logic', score: 98 },
    { kind: 'object_tracker_sort', reason: 'Assign persistent IDs across frames (AI.boxes)', score: 94 },
    { kind: 'roi_zone_filter', reason: 'Detect intrusions inside a normalized ROI zone', score: 90 },
    { kind: 'async_webserver', reason: 'Expose WiFi AP/STA live stream & detection API', score: 86 },
    { kind: 'temporal_debounce', reason: 'Eliminate flicker using N-frame hysteresis', score: 80 },
    { kind: 'serial_telemetry_bridge', reason: 'Stream JSON telemetry over USB serial', score: 72 },
    { kind: 'buzzer_led_alert', reason: 'Trigger local buzzer/LED on detection', score: 66 },
    { kind: 'sd_card_logger', reason: 'Record detections to microSD CSV', score: 60 },
    { kind: 'http_webhook_post', reason: 'POST detection events to remote API', score: 56 },
  ],
  sscma_i2c_client: [
    { kind: 'detection_filter', reason: 'Filter classes & confidence before downstream logic', score: 98 },
    { kind: 'object_tracker_sort', reason: 'Assign persistent IDs across frames (AI.boxes)', score: 94 },
    { kind: 'roi_zone_filter', reason: 'Detect intrusions inside a normalized ROI zone', score: 90 },
    { kind: 'async_webserver', reason: 'Expose WiFi AP/STA live stream & detection API', score: 86 },
    { kind: 'temporal_debounce', reason: 'Eliminate flicker using N-frame hysteresis', score: 80 },
    { kind: 'serial_telemetry_bridge', reason: 'Stream JSON telemetry over USB serial', score: 72 },
    { kind: 'buzzer_led_alert', reason: 'Trigger local buzzer/LED on detection', score: 66 },
  ],
  detection_filter: [
    { kind: 'object_tracker_sort', reason: 'Track filtered boxes with persistent IDs', score: 98 },
    { kind: 'roi_zone_filter', reason: 'Check if filtered boxes enter a zone', score: 92 },
    { kind: 'temporal_debounce', reason: 'Hold trigger stable across N frames', score: 88 },
    { kind: 'buzzer_led_alert', reason: 'Beep/blink immediately on matched class', score: 80 },
    { kind: 'gpio_trigger', reason: 'Switch relay/output pin on match', score: 76 },
    { kind: 'async_webserver', reason: 'Serve filtered detections via Web UI', score: 74 },
    { kind: 'http_webhook_post', reason: 'Send filtered alert via HTTP POST', score: 70 },
    { kind: 'sd_card_logger', reason: 'Log filtered hits to microSD CSV', score: 66 },
    { kind: 'serial_telemetry_bridge', reason: 'Print filtered JSON to USB serial', score: 62 },
  ],
  roi_zone_filter: [
    { kind: 'temporal_debounce', reason: 'Prevent false intrusion alarms with hysteresis', score: 98 },
    { kind: 'buzzer_led_alert', reason: 'Sound alarm / blink LED on zone intrusion', score: 92 },
    { kind: 'gpio_trigger', reason: 'Fire relay/siren pin when zone is occupied', score: 88 },
    { kind: 'http_webhook_post', reason: 'POST intrusion webhook to cloud/server', score: 84 },
    { kind: 'sd_card_logger', reason: 'Audit zone intrusion timestamps to microSD', score: 78 },
    { kind: 'async_webserver', reason: 'Overlay ROI status in Web Preview UI', score: 74 },
    { kind: 'serial_telemetry_bridge', reason: 'Emit ROI events over USB serial', score: 66 },
  ],
  object_tracker_sort: [
    { kind: 'object_counter_line', reason: 'Count IN/OUT crossings using track IDs', score: 100 },
    { kind: 'pwm_servo_tracker', reason: 'Pan servo toward the active tracked target', score: 92 },
    { kind: 'async_webserver', reason: 'Stream track IDs & trails to Web Preview', score: 86 },
    { kind: 'sd_card_logger', reason: 'Log tracked IDs & dwell info to microSD', score: 78 },
    { kind: 'serial_telemetry_bridge', reason: 'Output track JSON over USB serial', score: 72 },
    { kind: 'http_webhook_post', reason: 'Send tracking updates to remote endpoint', score: 66 },
  ],
  object_counter_line: [
    { kind: 'async_webserver', reason: 'Show live IN/OUT counts on Web Preview', score: 96 },
    { kind: 'sd_card_logger', reason: 'Persist tripwire crossing counts to microSD CSV', score: 92 },
    { kind: 'serial_telemetry_bridge', reason: 'Stream crossing counts as JSON over USB', score: 86 },
    { kind: 'http_webhook_post', reason: 'Report crossing counts via HTTP POST', score: 82 },
    { kind: 'buzzer_led_alert', reason: 'Chime/flash when an object crosses the line', score: 74 },
    { kind: 'gpio_trigger', reason: 'Pulse external counter/relay on crossing', score: 70 },
  ],
  temporal_debounce: [
    { kind: 'buzzer_led_alert', reason: 'Trigger reliable debounced LED/buzzer alert', score: 98 },
    { kind: 'gpio_trigger', reason: 'Actuate relay/valve safely without chatter', score: 94 },
    { kind: 'http_webhook_post', reason: 'Send debounced alert webhook once per event', score: 90 },
    { kind: 'sd_card_logger', reason: 'Log confirmed events to microSD CSV', score: 82 },
    { kind: 'serial_telemetry_bridge', reason: 'Emit confirmed trigger state over USB', score: 74 },
    { kind: 'async_webserver', reason: 'Publish debounced alert state to Web UI', score: 70 },
  ],
  wifi_ap_station: [
    { kind: 'async_webserver', reason: 'Bind HTTP server to this WiFi AP/STA config', score: 100 },
    { kind: 'mdns_responder', reason: 'Advertise .local hostname on the LAN', score: 90 },
    { kind: 'http_webhook_post', reason: 'Provide WiFi STA/AP link for outbound POST', score: 82 },
  ],
  async_webserver: [
    { kind: 'web_canvas_drawer', reason: 'Draw boxes, labels, trails & ROI on Web UI', score: 100 },
    { kind: 'mdns_responder', reason: 'Reach dashboard at http://<host>.local', score: 90 },
  ],
};

function findUpstreamAiKind(graph: SerializedGraph, startNodeId: string): StudioNodeKind | null {
  const nodesById = new Map(graph.nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (e.enabled === false) continue;
    if (!incoming.has(e.target)) incoming.set(e.target, []);
    incoming.get(e.target)!.push(e.source);
  }
  const visited = new Set<string>();
  const queue = [startNodeId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const node = nodesById.get(cur);
    if (node && node.data.category === 'ai-ml') {
      return node.data.kind;
    }
    for (const prev of incoming.get(cur) || []) {
      queue.push(prev);
    }
  }
  return null;
}

export function getSuggestedNextBlocks(
  graph: SerializedGraph,
  sourceId: string,
  sourceHandle?: string | null,
): SuggestedNextBlock[] {
  const sourceNode = graph.nodes.find((n) => n.id === sourceId);
  if (!sourceNode || !nodeAllowsOutgoing(sourceNode.data.kind)) {
    return [];
  }

  const upstreamAiKind = findUpstreamAiKind(graph, sourceId);
  const isClassifierPipeline = upstreamAiKind === 'image_classification';
  const isPosePipeline = upstreamAiKind === 'pose_estimation';
  const hasAnyTransport = graph.nodes.some((n) => n.data.category === 'transport');

  const prefMap = new Map<StudioNodeKind, { reason: string; score: number }>();
  for (const pref of NEXT_BLOCK_PREFERENCES[sourceNode.data.kind] || []) {
    prefMap.set(pref.kind, { reason: pref.reason, score: pref.score });
  }

  const results: Array<SuggestedNextBlock & { _rank: number }> = [];

  for (const item of NODE_CATALOG) {
    const syntheticId = `__suggest_target_${item.kind}`;
    const syntheticNode = {
      id: syntheticId,
      type: 'studioNode',
      position: { x: 0, y: 0 },
      data: {
        kind: item.kind,
        title: item.title,
        category: item.category,
        params: { ...item.defaultParams },
      },
    };
    const syntheticGraph: SerializedGraph = {
      nodes: [...graph.nodes, syntheticNode],
      edges: graph.edges,
    };

    const check = canConnectNodes(syntheticGraph, sourceId, syntheticId, sourceHandle, null);
    if (!check.ok) continue;

    const contract = inferEdgeContract(sourceNode.data.kind, item.kind);
    const runtime = getNodeRuntimeTarget(item.kind);
    const pref = prefMap.get(item.kind);
    const alreadyInGraph = graph.nodes.some((n) => n.data.kind === item.kind);

    let dataCompatWarning: string | undefined;
    let rank = pref?.score ?? (item.category === 'vision-logic' ? 45 : 35);
    let reason = pref?.reason ?? item.description;

    // Data-contract awareness: image_classification emits AI.classes(), not AI.boxes()
    if (isClassifierPipeline && BOX_ONLY_KINDS.has(item.kind)) {
      dataCompatWarning = 'Requires AI.boxes() — incompatible with Image Classification (AI.classes()).';
      rank -= 80;
    } else if (isClassifierPipeline && item.kind === 'temporal_debounce') {
      reason = 'Smooth top-1 class predictions across N frames';
      rank += 12;
    } else if (isClassifierPipeline && item.kind === 'detection_filter') {
      reason = 'Filter target class & minimum confidence score';
      rank += 10;
    }

    if (isPosePipeline && item.kind === 'object_tracker_sort') {
      dataCompatWarning = 'Tracks bounding box of pose detections (keypoints stay attached).';
    }

    if (SINGLETON_KINDS.has(item.kind) && alreadyInGraph) {
      rank -= 40;
    }
    if (item.category === 'transport' && hasAnyTransport) {
      rank -= 35;
    }
    if (alreadyInGraph && !SINGLETON_KINDS.has(item.kind)) {
      rank -= 8;
    }

    // Also skip suggesting the exact same kind as source unless it's useful (e.g. rarely chaining two identical filters)
    if (item.kind === sourceNode.data.kind) {
      rank -= 55;
    }

    const recommended = !dataCompatWarning && rank >= 70 && !(SINGLETON_KINDS.has(item.kind) && alreadyInGraph);

    results.push({
      kind: item.kind,
      title: item.title,
      category: item.category,
      description: item.description,
      signalType: contract.signalType,
      signalLabel: contract.label,
      runtimeLabel: runtime.label,
      reason,
      recommended,
      alreadyInGraph,
      ...(dataCompatWarning ? { dataCompatWarning } : {}),
      _rank: rank,
    });
  }

  return results
    .sort((a, b) => b._rank - a._rank)
    .map(({ _rank: _r, ...clean }) => clean);
}

export function validateExecutionGraph(graph: SerializedGraph): {
  valid: boolean;
  linkCount: number;
  problems: string[];
} {
  const problems: string[] = [];
  const activeEdges = graph.edges.filter((e) => e.enabled !== false);
  const camNodes = graph.nodes.filter((n) => n.data.kind === 'camera_ov5647');
  const modelNodes = graph.nodes.filter((n) => n.data.category === 'ai-ml');
  const transportNodes = graph.nodes.filter((n) => n.data.category === 'transport');
  const sourceNode = camNodes[0];
  const modelNode = modelNodes[0];
  const transportNode = transportNodes[0];

  if (!sourceNode) problems.push('Missing input source node (Camera OV5647 Input).');
  if (camNodes.length > 1) problems.push('Multiple Camera OV5647 blocks found; keep only one.');
  if (!modelNode) problems.push('Missing AI / Edge ML inference node (YOLO-Swift, FOMO, or Pose).');
  if (!transportNode) problems.push('Missing SSCMA transport node (UART Client or I2C Client).');
  if (transportNodes.length > 1) {
    problems.push('Multiple SSCMA Transport blocks found; keep either UART or I2C active to avoid bus conflicts.');
  }

  const adj = new Map<string, string[]>();
  for (const edge of activeEdges) {
    if (!adj.has(edge.source)) adj.set(edge.source, []);
    adj.get(edge.source)!.push(edge.target);
  }
  const reaches = (startId: string, targetId: string): boolean => {
    const visited = new Set<string>();
    const queue = [startId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur === targetId) return true;
      if (visited.has(cur)) continue;
      visited.add(cur);
      for (const nxt of adj.get(cur) || []) {
        queue.push(nxt);
      }
    }
    return false;
  };

  if (sourceNode && modelNode && transportNode) {
    if (!reaches(sourceNode.id, modelNode.id)) {
      problems.push('Connect Camera OV5647 Input → AI Inference node.');
    }
    if (!reaches(modelNode.id, transportNode.id)) {
      problems.push('Connect AI Inference node → SSCMA Transport (UART or I2C).');
    }

    for (const node of graph.nodes) {
      if (
        (node.data.category === 'vision-logic' || node.data.category === 'outputs') &&
        node.data.kind !== 'wifi_ap_station' &&
        node.data.kind !== 'mdns_responder' &&
        !reaches(transportNode.id, node.id)
      ) {
        problems.push(`Connect SSCMA Transport → ${node.data.title}.`);
      }
    }
  }

  // AI output contract compatibility check (e.g. classification has no bounding boxes)
  if (modelNode?.data.kind === 'image_classification') {
    const badDownstream = graph.nodes.filter((n) => BOX_CONSUMER_KINDS.has(n.data.kind));
    for (const bad of badDownstream) {
      problems.push(
        `${modelNode.data.title} outputs AI.classes() (scores only), which is incompatible with ${bad.data.title} (requires AI.boxes()).`,
      );
    }
  }

  // Hardware GPIO pin conflict check across XIAO ESP32S3 peripherals
  const pinOwners = new Map<number, string[]>();
  const claimPin = (pin: number, owner: string) => {
    if (!Number.isFinite(pin)) return;
    if (!Number.isInteger(pin) || pin < 0 || pin > 48) {
      problems.push(`Invalid GPIO pin (${pin}) on ${owner}; ESP32-S3 supports GPIO 0..48.`);
      return;
    }
    const list = pinOwners.get(pin) ?? [];
    list.push(owner);
    pinOwners.set(pin, list);
  };
  for (const n of graph.nodes) {
    if (n.data.kind === 'sscma_uart_client') {
      claimPin(Number(n.data.params.rxPin ?? 44), 'SSCMA UART RX');
      claimPin(Number(n.data.params.txPin ?? 43), 'SSCMA UART TX');
    } else if (n.data.kind === 'sscma_i2c_client') {
      claimPin(Number(n.data.params.sdaPin ?? 5), 'SSCMA I2C SDA');
      claimPin(Number(n.data.params.sclPin ?? 6), 'SSCMA I2C SCL');
    } else if (n.data.kind === 'pwm_servo_tracker') {
      claimPin(Number(n.data.params.gpioPin ?? 2), n.data.title);
    } else if (n.data.kind === 'buzzer_led_alert') {
      claimPin(Number(n.data.params.gpioPin ?? 1), n.data.title);
    } else if (n.data.kind === 'gpio_trigger') {
      claimPin(Number(n.data.params.gpioPin ?? 3), n.data.title);
    } else if (n.data.kind === 'sd_card_logger') {
      claimPin(Number(n.data.params.csPin ?? 21), n.data.title);
      claimPin(7, 'microSD SPI SCK (D8)');
      claimPin(8, 'microSD SPI MISO (D9)');
      claimPin(9, 'microSD SPI MOSI (D10)');
    }
  }
  const rstOwners = pinOwners.get(4);
  if (rstOwners && rstOwners.length > 0) {
    problems.push(
      `GPIO 4 (D3) is wired to Grove Vision AI V2's active-low WE2 RST pin (${rstOwners.join(', ')}). Driving it LOW holds Grove Vision V2 in reset — move to GPIO 1 (D0), 2 (D1), or 3 (D2).`,
    );
  }
  for (const [pin, owners] of pinOwners.entries()) {
    if (owners.length > 1) {
      problems.push(`GPIO ${pin} conflict between: ${owners.join(' and ')}.`);
    }
  }

  // Cross-parameter sanity checks (WiFi, Webhook, ROI, Servo)
  const wifiNode = graph.nodes.find((n) => n.data.kind === 'wifi_ap_station');
  const webNode = graph.nodes.find((n) => n.data.kind === 'async_webserver');
  const wifiParams = wifiNode?.data.params ?? webNode?.data.params;
  if (wifiParams) {
    const mode = String(
      wifiNode ? wifiParams.mode ?? 'AP' : wifiParams.wifiMode ?? 'AP',
    ).toUpperCase();
    const apPass = String(wifiParams.apPassword ?? wifiParams.password ?? '');
    const staSsid = String(wifiParams.staSsid ?? wifiParams.ssid ?? '').trim();
    const apFallback = Boolean(wifiParams.apFallback ?? true);
    if ((mode === 'AP' || mode === 'AP_STA' || apFallback) && apPass.length > 0 && apPass.length < 8) {
      problems.push('WiFi AP password must be at least 8 characters (or empty for an open hotspot).');
    }
    if ((mode === 'STA' || mode === 'AP_STA') && !staSsid) {
      problems.push('WiFi STA mode requires a non-empty Router (STA) SSID.');
    }
  }

  for (const n of graph.nodes) {
    if (n.data.kind === 'http_webhook_post') {
      const url = String(n.data.params.url ?? '').trim();
      if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
        problems.push(`${n.data.title} needs a valid http:// or https:// URL.`);
      }
    } else if (n.data.kind === 'roi_zone_filter') {
      const x = Number(n.data.params.xPct ?? 20);
      const y = Number(n.data.params.yPct ?? 20);
      const w = Number(n.data.params.wPct ?? 60);
      const h = Number(n.data.params.hPct ?? 60);
      if (x + w > 100 || y + h > 100) {
        problems.push(`${n.data.title} ROI exceeds 100% bounds (x+w=${x + w}%, y+h=${y + h}%).`);
      }
    } else if (n.data.kind === 'pwm_servo_tracker') {
      const minA = Number(n.data.params.minAngle ?? 20);
      const maxA = Number(n.data.params.maxAngle ?? 160);
      const initA = Number(n.data.params.initialAngle ?? 90);
      if (minA >= maxA) {
        problems.push(`${n.data.title} minAngle (${minA}) must be smaller than maxAngle (${maxA}).`);
      } else if (initA < minA || initA > maxA) {
        problems.push(`${n.data.title} initialAngle (${initA}) is outside [${minA}, ${maxA}].`);
      }
    }
  }

  // Cycle detection across enabled edges (guards legacy/imported graphs)
  {
    const state = new Map<string, 1 | 2>();
    let hasCycle = false;
    const dfs = (id: string) => {
      if (hasCycle) return;
      state.set(id, 1);
      for (const nxt of adj.get(id) || []) {
        const s = state.get(nxt);
        if (s === 1) {
          hasCycle = true;
          return;
        }
        if (!s) dfs(nxt);
      }
      state.set(id, 2);
    };
    for (const n of graph.nodes) {
      if (!state.has(n.id)) dfs(n.id);
    }
    if (hasCycle) {
      problems.push('Execution graph contains a cycle. Remove the loop wire to keep a valid DAG.');
    }
  }

  return {
    valid: problems.length === 0,
    linkCount: activeEdges.length,
    problems,
  };
}

function escapeCppString(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

function escapeHtmlText(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeInt(raw: unknown, fallback: number, min = -1000000, max = 10000000): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function safeFloat(raw: unknown, fallback: number, min = -1000000, max = 1000000): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function parseResolution(resStr: string): [number, number] {
  const parts = resStr.split('x').map((n) => parseInt(n.trim(), 10));
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1]) && parts[0] > 0 && parts[1] > 0) {
    return [parts[0], parts[1]];
  }
  return [240, 240];
}

export function generateArduinoSketch(
  graph: SerializedGraph,
  hardware: HardwareConfig,
  resolvedClassNames: string[] = [],
): string {
  const camNode = graph.nodes.find((n) => n.data.kind === 'camera_ov5647');
  const aiNode = graph.nodes.find((n) => n.data.category === 'ai-ml');
  const uartNode = graph.nodes.find((n) => n.data.kind === 'sscma_uart_client');
  const i2cNode = graph.nodes.find((n) => n.data.kind === 'sscma_i2c_client');
  const activeTransportNode =
    hardware.transport === 'i2c' && i2cNode ? i2cNode : uartNode ?? i2cNode;

  // Determine graph reachability from active transport so unwired nodes do not silently execute
  const reachableFromTransport = new Set<string>();
  if (activeTransportNode) {
    const adj = new Map<string, string[]>();
    for (const edge of graph.edges) {
      if (edge.enabled === false) continue;
      if (!adj.has(edge.source)) adj.set(edge.source, []);
      adj.get(edge.source)!.push(edge.target);
    }
    const queue = [activeTransportNode.id];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (reachableFromTransport.has(cur)) continue;
      reachableFromTransport.add(cur);
      for (const nxt of adj.get(cur) || []) queue.push(nxt);
    }
  } else {
    for (const n of graph.nodes) reachableFromTransport.add(n.id);
  }

  const findActive = (kind: StudioNodeKind) =>
    graph.nodes.find(
      (n) =>
        n.data.kind === kind &&
        (reachableFromTransport.has(n.id) ||
          kind === 'wifi_ap_station' ||
          kind === 'mdns_responder'),
    );

  // Vision Logic Nodes
  const filterNode = findActive('detection_filter');
  const roiNode = findActive('roi_zone_filter');
  const trackerNode = findActive('object_tracker_sort');
  const counterNode = findActive('object_counter_line');
  const debounceNode = findActive('temporal_debounce');

  // Output & Web Nodes
  const wifiNode = findActive('wifi_ap_station');
  const mdnsNode = findActive('mdns_responder');
  const webNode = findActive('async_webserver');
  const drawerNode = findActive('web_canvas_drawer');
  const servoNode = findActive('pwm_servo_tracker');
  const alertNode = findActive('buzzer_led_alert');
  const gpioNode = findActive('gpio_trigger');
  const sdNode = findActive('sd_card_logger');
  const serialNode = findActive('serial_telemetry_bridge');
  const webhookNode = findActive('http_webhook_post');

  const enableTracker = Boolean(trackerNode || counterNode);
  const enableWeb = Boolean(webNode || drawerNode);

  const useI2c = (!uartNode && Boolean(i2cNode)) || (hardware.transport === 'i2c' && Boolean(i2cNode));
  const baudRate = safeInt(uartNode?.data.params.baudRate ?? hardware.baudRate ?? 921600, 921600, 9600, 4000000);
  const rxPin = safeInt(uartNode?.data.params.rxPin ?? hardware.uartRxPin ?? 44, 44, 0, 48);
  const txPin = safeInt(uartNode?.data.params.txPin ?? hardware.uartTxPin ?? 43, 43, 0, 48);
  const uartRxBufferBytes = safeInt(uartNode?.data.params.rxBufferBytes ?? 16384, 16384, 2048, 65536);
  const includeImage = !useI2c && Boolean(uartNode?.data.params.includeImage ?? true);

  const sdaPin = safeInt(i2cNode?.data.params.sdaPin ?? hardware.i2cSdaPin ?? 5, 5, 0, 48);
  const sclPin = safeInt(i2cNode?.data.params.sclPin ?? hardware.i2cSclPin ?? 6, 6, 0, 48);
  const i2cClock = safeInt(i2cNode?.data.params.clockHz ?? 400000, 400000, 50000, 1000000);
  const rawI2cAddr = String(i2cNode?.data.params.i2cAddress ?? '0x62').trim();
  const parsedI2cAddr =
    rawI2cAddr.startsWith('0x') || rawI2cAddr.startsWith('0X')
      ? parseInt(rawI2cAddr, 16)
      : parseInt(rawI2cAddr, 10);
  const i2cAddrHex = `0x${(
    Number.isFinite(parsedI2cAddr) && parsedI2cAddr > 0 && parsedI2cAddr <= 127
      ? parsedI2cAddr
      : 0x62
  ).toString(16)}`;

  const pickNonEmptyParam = (...vals: unknown[]): string | undefined => {
    for (const v of vals) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        return String(v);
      }
    }
    return undefined;
  };
  // WiFi single source of truth: wifi_ap_station overrides async_webserver when present
  const wifiSource = wifiNode?.data.params ?? webNode?.data.params ?? {};
  const wifiModeRaw = String(
    wifiNode
      ? wifiNode.data.params.mode ?? hardware.wifiMode ?? 'AP'
      : webNode?.data.params.wifiMode ?? hardware.wifiMode ?? 'AP',
  ).toUpperCase();
  const wifiMode: 'AP' | 'STA' | 'AP_STA' =
    wifiModeRaw === 'STA' || wifiModeRaw === 'AP_STA' ? wifiModeRaw : 'AP';

  const rawApSsid = pickNonEmptyParam(
    wifiSource.apSsid,
    wifiSource.ssid,
    hardware.wifiSsid,
    'Grove_Studio_AP',
  )!;
  const rawApPass = String(
    wifiSource.apPassword !== undefined
      ? wifiSource.apPassword
      : wifiSource.password !== undefined
        ? wifiSource.password
        : hardware.wifiPassword ?? '12345678',
  );
  const rawStaSsid = pickNonEmptyParam(
    wifiSource.staSsid,
    wifiSource.ssid,
    hardware.wifiSsid,
    '',
  ) ?? '';
  const rawStaPass = String(
    wifiSource.staPassword !== undefined
      ? wifiSource.staPassword
      : wifiSource.password !== undefined
        ? wifiSource.password
        : hardware.wifiPassword ?? '',
  );
  const apSsid = escapeCppString(rawApSsid);
  const apPass = escapeCppString(rawApPass);
  const staSsid = escapeCppString(rawStaSsid);
  const staPass = escapeCppString(rawStaPass);

  const wifiChannel = safeInt(wifiNode?.data.params.channel ?? 1, 1, 1, 13);
  const wifiHiddenSsid = Boolean(wifiNode?.data.params.hiddenSsid ?? false);
  const wifiApFallback = Boolean(
    wifiNode
      ? wifiNode.data.params.apFallback ?? true
      : webNode?.data.params.apFallback ?? true,
  );
  const wifiConnectTimeoutMs =
    safeInt(
      wifiNode
        ? wifiNode.data.params.connectTimeoutSec ?? 10
        : webNode?.data.params.wifiConnectTimeoutSec ?? 10,
      10,
      3,
      60,
    ) * 1000;
  const port = safeInt(webNode?.data.params.port ?? hardware.webServerPort ?? 80, 80, 1, 65535);
  const streamRouteRaw = String(webNode?.data.params.route ?? '/api/stream').trim() || '/api/stream';
  const streamRoute = escapeCppString(streamRouteRaw.startsWith('/') ? streamRouteRaw : `/${streamRouteRaw}`);
  const webRefreshIntervalMs = safeInt(webNode?.data.params.refreshIntervalMs ?? 160, 160, 50, 5000);
  const webEnableCors = Boolean(webNode?.data.params.enableCors ?? true);
  const dashboardTitleRaw =
    String(webNode?.data.params.dashboardTitle ?? 'Grove Vision V2 + XIAO ESP32S3 Live Preview').trim() ||
    'Grove Vision V2 + XIAO ESP32S3 Live Preview';
  const dashboardTitleHtml = escapeHtmlText(dashboardTitleRaw);

  const modelSource = String(aiNode?.data.params.modelSource ?? 'device');
  const modelFileRaw = String(aiNode?.data.params.modelFile ?? '').trim();
  const modelRefLabel =
    modelFileRaw ||
    (modelSource === 'device' ? 'On-device model (Grove Vision AI V2 slot)' : hardware.selectedModelName || 'unspecified');
  const cleanClassNames = resolvedClassNames
    .map((c) => String(c).trim())
    .filter(Boolean);
  const confMin = safeInt(filterNode?.data.params.minScore ?? aiNode?.data.params.confidenceMin ?? 65, 65, 0, 100);
  const defaultIouNms = safeInt(aiNode?.data.params.iouNms ?? 45, 45, 10, 90);
  const gpioMinScore = safeInt(gpioNode?.data.params.minScore ?? confMin, confMin, 0, 100);
  const serialBaud = safeInt(serialNode?.data.params.baudRate ?? 115200, 115200, 9600, 2000000);
  const serialIntervalMs = safeInt(serialNode?.data.params.intervalMs ?? 0, 0, 0, 60000);
  const resolution = String(camNode?.data.params.resolution ?? hardware.inputResolution ?? '240x240');
  const [frameW, frameH] = parseResolution(resolution);

  // Tracker & Counter params
  const maxTracks = safeInt(trackerNode?.data.params.maxTracks ?? 16, 16, 4, 32);
  const trackerIouPct = safeInt(trackerNode?.data.params.iouThresholdPct ?? 25, 25, 5, 95);
  const trackerMaxDistPx = safeInt(trackerNode?.data.params.maxDistPx ?? 55, 55, 5, 500);
  const trackerMaxMissed = safeInt(trackerNode?.data.params.maxMissedFrames ?? 6, 6, 1, 60);
  const lineOrientation = String(counterNode?.data.params.orientation ?? 'vertical');
  const linePosPct = safeInt(counterNode?.data.params.linePosPct ?? 50, 50, 5, 95);
  const minTrackAge = safeInt(counterNode?.data.params.minTrackAge ?? 2, 2, 1, 30);
  const bidirectional = Boolean(counterNode?.data.params.bidirectional ?? true);

  // ROI params
  const roiXPct = safeInt(roiNode?.data.params.xPct ?? 20, 20, 0, 95);
  const roiYPct = safeInt(roiNode?.data.params.yPct ?? 20, 20, 0, 95);
  const roiWPct = safeInt(roiNode?.data.params.wPct ?? 60, 60, 5, 100);
  const roiHPct = safeInt(roiNode?.data.params.hPct ?? 60, 60, 5, 100);
  const roiMinDwellMs = safeInt(roiNode?.data.params.minDwellMs ?? 800, 800, 0, 600000);
  const roiFilterOutside = Boolean(roiNode?.data.params.filterOutside ?? false);

  // Drawer params
  const drawBoxes = Boolean(drawerNode?.data.params.drawBoxes ?? true);
  const drawTrackIds = Boolean(drawerNode?.data.params.drawTrackIds ?? enableTracker);
  const drawTrails = Boolean(drawerNode?.data.params.drawTrails ?? enableTracker);
  const drawTripwire = Boolean(drawerNode?.data.params.drawTripwire ?? Boolean(counterNode));
  const drawRoiZone = Boolean(drawerNode?.data.params.drawRoiZone ?? Boolean(roiNode));
  const strokeWidth = safeInt(drawerNode?.data.params.strokeWidth ?? 2, 2, 1, 6);
  const rawBoxColor = String(drawerNode?.data.params.boxColor ?? '#0078D4').trim();
  const boxColor = /^#[0-9a-fA-F]{6}$/.test(rawBoxColor) ? rawBoxColor : '#0078D4';

  const lines: string[] = [
    '// Generated deterministically by Grove Vision Studio',
    `// Target Board: Seeed Studio XIAO ESP32S3 + Grove Vision AI Module V2 (${frameW}x${frameH})`,
    `// Model Reference (runs on Grove Vision AI V2): ${modelRefLabel}`,
    `// Class Labels: ${cleanClassNames.length > 0 ? cleanClassNames.join(', ') : '(generic class_N)'}`,
    '',
    '#include <Arduino.h>',
    '#include <Seeed_Arduino_SSCMA.h>',
    '#include <vector>',
    '#include <algorithm>',
    '#include <math.h>',
  ];

  if (useI2c) {
    lines.push('#include <Wire.h>');
  }
  if (enableWeb || wifiNode || webhookNode || mdnsNode) {
    lines.push('#include <WiFi.h>');
  }
  if (mdnsNode) {
    lines.push('#include <ESPmDNS.h>');
  }
  if (enableWeb) {
    lines.push('#include <WebServer.h>');
  }
  if (webhookNode) {
    lines.push('#include <HTTPClient.h>');
  }
  if (sdNode) {
    lines.push('#include <SPI.h>');
    lines.push('#include <SD.h>');
  }

  lines.push('');
  lines.push(`const int FRAME_W = ${frameW};`);
  lines.push(`const int FRAME_H = ${frameH};`);
  if (cleanClassNames.length > 0) {
    lines.push(
      `const char* const CLASS_NAMES[] = { ${cleanClassNames.map((n) => `"${escapeCppString(n)}"`).join(', ')} };`,
    );
    lines.push(`const int NUM_CLASS_NAMES = ${cleanClassNames.length};`);
  } else {
    lines.push('const char* const CLASS_NAMES[] = { nullptr };');
    lines.push('const int NUM_CLASS_NAMES = 0;');
  }
  lines.push('struct DetectedObj {');
  lines.push('  int x;');
  lines.push('  int y;');
  lines.push('  int w;');
  lines.push('  int h;');
  lines.push('  int score;');
  lines.push('  int target;');
  lines.push('};');
  if (enableTracker) {
    lines.push('struct TrackedObj {');
    lines.push('  bool active = false;');
    lines.push('  uint32_t id = 0;');
    lines.push('  float x = 0, y = 0;');
    lines.push('  float prevX = 0, prevY = 0;');
    lines.push('  float w = 0, h = 0;');
    lines.push('  float vx = 0, vy = 0;');
    lines.push('  int target = 0;');
    lines.push('  int score = 0;');
    lines.push('  uint16_t age = 0;');
    lines.push('  uint16_t missed = 0;');
    lines.push('  bool countedIn = false;');
    lines.push('  bool countedOut = false;');
    lines.push('  int16_t trailX[8];');
    lines.push('  int16_t trailY[8];');
    lines.push('  uint8_t trailLen = 0;');
    lines.push('};');
  }
  lines.push('std::vector<String> runtimeClassNames;');
  lines.push('String classLabel(int target) {');
  lines.push('  if (target >= 0 && target < (int)runtimeClassNames.size() && runtimeClassNames[target].length() > 0) return runtimeClassNames[target];');
  lines.push('  if (target >= 0 && target < NUM_CLASS_NAMES && CLASS_NAMES[target] != nullptr) return String(CLASS_NAMES[target]);');
  lines.push('  return "class_" + String(target);');
  lines.push('}');
  lines.push('String jsonEscape(const String& s) {');
  lines.push('  String out; out.reserve(s.length() + 4);');
  lines.push('  for (size_t i = 0; i < s.length(); i++) {');
  lines.push('    char c = s[i];');
  lines.push('    if (c == \'\\\\\' || c == \'\\"\') { out += \'\\\\\'; out += c; }');
  lines.push('    else if (c == \'\\n\') out += "\\\\n";');
  lines.push('    else if (c == \'\\r\') out += "\\\\r";');
  lines.push('    else if (c == \'\\t\') out += "\\\\t";');
  lines.push('    else out += c;');
  lines.push('  }');
  lines.push('  return out;');
  lines.push('}');
  lines.push('String csvEscape(const String& s) {');
  lines.push('  String out = "\\"";');
  lines.push('  for (size_t i = 0; i < s.length(); i++) {');
  lines.push('    if (s[i] == \'\\"\') out += "\\"\\"";');
  lines.push('    else out += s[i];');
  lines.push('  }');
  lines.push('  out += "\\"";');
  lines.push('  return out;');
  lines.push('}');
  lines.push('SSCMA AI;');

  lines.push('');
  lines.push(`int liveConfMin = ${confMin};`);
  lines.push(`int liveIouNms = ${defaultIouNms};`);
  lines.push('bool pendingAtCfgSync = false;');
  lines.push('struct DetFilter {');
  lines.push('  static float iou(const DetectedObj& a, const DetectedObj& b) {');
  lines.push('    float ax1 = a.x - a.w * 0.5f, ay1 = a.y - a.h * 0.5f;');
  lines.push('    float ax2 = a.x + a.w * 0.5f, ay2 = a.y + a.h * 0.5f;');
  lines.push('    float bx1 = b.x - b.w * 0.5f, by1 = b.y - b.h * 0.5f;');
  lines.push('    float bx2 = b.x + b.w * 0.5f, by2 = b.y + b.h * 0.5f;');
  lines.push('    float ix1 = ax1 > bx1 ? ax1 : bx1;');
  lines.push('    float iy1 = ay1 > by1 ? ay1 : by1;');
  lines.push('    float ix2 = ax2 < bx2 ? ax2 : bx2;');
  lines.push('    float iy2 = ay2 < by2 ? ay2 : by2;');
  lines.push('    float iw = ix2 - ix1; if (iw <= 0.0f) return 0.0f;');
  lines.push('    float ih = iy2 - iy1; if (ih <= 0.0f) return 0.0f;');
  lines.push('    float inter = iw * ih;');
  lines.push('    float areaA = (float)a.w * (float)a.h;');
  lines.push('    float areaB = (float)b.w * (float)b.h;');
  lines.push('    float uni = areaA + areaB - inter;');
  lines.push('    return uni > 0.0f ? (inter / uni) : 0.0f;');
  lines.push('  }');
  lines.push('  static void applyNms(std::vector<DetectedObj>& dets, int iouPct) {');
  lines.push('    if (dets.size() <= 1) return;');
  lines.push('    float thresh = iouPct / 100.0f;');
  lines.push('    std::sort(dets.begin(), dets.end(), [](const DetectedObj& a, const DetectedObj& b) { return a.score > b.score; });');
  lines.push('    std::vector<DetectedObj> kept; kept.reserve(dets.size());');
  lines.push('    for (size_t i = 0; i < dets.size(); i++) {');
  lines.push('      bool suppress = false;');
  lines.push('      for (size_t j = 0; j < kept.size(); j++) {');
  lines.push('        if (dets[i].target == kept[j].target && iou(dets[i], kept[j]) > thresh) { suppress = true; break; }');
  lines.push('      }');
  lines.push('      if (!suppress) kept.push_back(dets[i]);');
  lines.push('    }');
  lines.push('    dets.swap(kept);');
  lines.push('  }');
  lines.push('};');

  if (!useI2c) {
    lines.push(`// @node ${uartNode?.id ?? 'transport_uart'}`);
    lines.push('HardwareSerial GroveSerial(1);');
    lines.push('int b64Val(char c) {');
    lines.push("  if (c >= 'A' && c <= 'Z') return c - 'A';");
    lines.push("  if (c >= 'a' && c <= 'z') return c - 'a' + 26;");
    lines.push("  if (c >= '0' && c <= '9') return c - '0' + 52;");
    lines.push("  if (c == '+' || c == '-') return 62;");
    lines.push("  if (c == '/' || c == '_') return 63;");
    lines.push('  return -1;');
    lines.push('}');
    lines.push('String decodeBase64Str(const String& in) {');
    lines.push('  String out; out.reserve((in.length() * 3) / 4 + 4);');
    lines.push('  int val = 0, valb = -8;');
    lines.push('  for (size_t i = 0; i < in.length(); i++) {');
    lines.push('    char c = in[i];');
    lines.push("    if (c == '=') break;");
    lines.push('    int d = b64Val(c);');
    lines.push('    if (d < 0) continue;');
    lines.push('    val = (val << 6) + d; valb += 6;');
    lines.push('    if (valb >= 0) { out += (char)((val >> valb) & 0xFF); valb -= 8; }');
    lines.push('  }');
    lines.push('  return out;');
    lines.push('}');
    lines.push('bool extractJsonStringField(const String& json, const char* key, String& out) {');
    lines.push('  String needle = String("\\"") + key + "\\"";');
    lines.push('  int pos = json.indexOf(needle);');
    lines.push('  if (pos < 0) return false;');
    lines.push('  pos += needle.length();');
    lines.push("  while (pos < (int)json.length() && (json[pos] == ' ' || json[pos] == '\\t' || json[pos] == '\\r' || json[pos] == '\\n')) pos++;");
    lines.push("  if (pos >= (int)json.length() || json[pos] != ':') return false;");
    lines.push('  pos++;');
    lines.push("  while (pos < (int)json.length() && (json[pos] == ' ' || json[pos] == '\\t' || json[pos] == '\\r' || json[pos] == '\\n')) pos++;");
    lines.push('  if (pos >= (int)json.length() || json[pos] != \'\\"\') return false;');
    lines.push('  pos++; out = "";');
    lines.push('  while (pos < (int)json.length()) {');
    lines.push('    char c = json[pos++];');
    lines.push("    if (c == '\\\\' && pos < (int)json.length()) {");
    lines.push('      char n = json[pos++];');
    lines.push("      if (n == '\"' || n == '\\\\' || n == '/') out += n;");
    lines.push("      else if (n == 'n') out += '\\n';");
    lines.push("      else if (n == 'r') out += '\\r';");
    lines.push("      else if (n == 't') out += '\\t';");
    lines.push('      else out += n;');
    lines.push('    } else if (c == \'\\"\') { return true; }');
    lines.push('    else { out += c; }');
    lines.push('  }');
    lines.push('  return false;');
    lines.push('}');
    lines.push('void parseJsonClassesArray(const String& json, const char* key, std::vector<String>& dst) {');
    lines.push('  String needle = String("\\"") + key + "\\"";');
    lines.push('  int pos = json.indexOf(needle);');
    lines.push('  if (pos < 0) return;');
    lines.push('  pos += needle.length();');
    lines.push("  while (pos < (int)json.length() && (json[pos] == ' ' || json[pos] == '\\t' || json[pos] == '\\r' || json[pos] == '\\n')) pos++;");
    lines.push("  if (pos >= (int)json.length() || json[pos] != ':') return;");
    lines.push('  pos++;');
    lines.push("  while (pos < (int)json.length() && (json[pos] == ' ' || json[pos] == '\\t' || json[pos] == '\\r' || json[pos] == '\\n')) pos++;");
    lines.push("  if (pos >= (int)json.length() || json[pos] != '[') return;");
    lines.push('  pos++;');
    lines.push('  while (pos < (int)json.length()) {');
    lines.push("    while (pos < (int)json.length() && (json[pos] == ' ' || json[pos] == '\\t' || json[pos] == '\\r' || json[pos] == '\\n' || json[pos] == ',')) pos++;");
    lines.push("    if (pos >= (int)json.length() || json[pos] == ']') break;");
    lines.push('    if (json[pos] == \'\\"\') {');
    lines.push('      pos++; String item;');
    lines.push('      while (pos < (int)json.length()) {');
    lines.push('        char c = json[pos++];');
    lines.push("        if (c == '\\\\' && pos < (int)json.length()) {");
    lines.push('          char n = json[pos++];');
    lines.push("          if (n == '\"' || n == '\\\\' || n == '/') item += n;");
    lines.push("          else if (n == 'n' || n == 't') item += ' ';");
    lines.push('          else item += n;');
    lines.push('        } else if (c == \'\\"\') { break; }');
    lines.push('        else { item += c; }');
    lines.push('      }');
    lines.push('      item.trim();');
    lines.push('      if (item.length() > 0) dst.push_back(item);');
    lines.push('    } else { break; }');
    lines.push('  }');
    lines.push('}');
    lines.push('void loadRuntimeClassNames() {');
    lines.push('  delay(80);');
    lines.push('  while (GroveSerial.available()) GroveSerial.read();');
    lines.push('  GroveSerial.print("AT+INFO?\\r");');
    lines.push('  String line; line.reserve(512);');
    lines.push('  unsigned long startMs = millis();');
    lines.push('  while (millis() - startMs < 1000) {');
    lines.push('    while (GroveSerial.available()) {');
    lines.push('      char c = (char)GroveSerial.read();');
    lines.push("      if (c == '\\r' || c == '\\n') {");
    lines.push('        line.trim();');
    lines.push('        if (line.startsWith("{") && line.endsWith("}") && (line.indexOf("\\"INFO?\\"") >= 0 || line.indexOf("\\"INFO\\"") >= 0)) {');
    lines.push('          String rawInfo;');
    lines.push('          if (extractJsonStringField(line, "info", rawInfo) && rawInfo.length() > 0) {');
    lines.push('            String metaJson = rawInfo; metaJson.trim();');
    lines.push('            if (!metaJson.startsWith("{")) metaJson = decodeBase64Str(metaJson);');
    lines.push('            std::vector<String> parsed;');
    lines.push('            parseJsonClassesArray(metaJson, "classes", parsed);');
    lines.push('            if (parsed.empty()) parseJsonClassesArray(metaJson, "labels", parsed);');
    lines.push('            if (!parsed.empty()) {');
    lines.push('              runtimeClassNames.swap(parsed);');
    lines.push('              Serial.print("[SSCMA] Loaded ");');
    lines.push('              Serial.print((int)runtimeClassNames.size());');
    lines.push('              Serial.print(" runtime label(s) from AT+INFO?: ");');
    lines.push('              for (size_t i = 0; i < runtimeClassNames.size(); i++) {');
    lines.push('                if (i > 0) Serial.print(", ");');
    lines.push('                Serial.print(runtimeClassNames[i]);');
    lines.push('              }');
    lines.push('              Serial.println();');
    lines.push('              return;');
    lines.push('            }');
    lines.push('          }');
    lines.push('          Serial.println("[SSCMA] AT+INFO? returned no classes; using baked CLASS_NAMES[].");');
    lines.push('          return;');
    lines.push('        }');
    lines.push('        line = "";');
    lines.push('      } else if (line.length() < 4096) {');
    lines.push('        line += c;');
    lines.push('      }');
    lines.push('    }');
    lines.push('    delay(2);');
    lines.push('  }');
    lines.push('  Serial.println("[SSCMA] AT+INFO? timeout; using baked CLASS_NAMES[].");');
    lines.push('}');
  }

  if (enableTracker) {
    lines.push(`// @node ${trackerNode?.id ?? counterNode?.id ?? 'tracker'}`);
    lines.push(`static const int MAX_TRACKS = ${maxTracks};`);
    lines.push('TrackedObj tracks[MAX_TRACKS];');
    lines.push('uint32_t nextTrackId = 1;');
    lines.push(`const float TRACKER_IOU_MIN = ${(trackerIouPct / 100).toFixed(2)}f;`);
    lines.push(`const float TRACKER_DIST_MAX = ${trackerMaxDistPx}.0f;`);
    lines.push(`const uint16_t TRACKER_MAX_MISSED = ${trackerMaxMissed};`);
  }

  if (counterNode) {
    lines.push(`// @node ${counterNode.id}`);
    lines.push('uint32_t totalCountIn = 0;');
    lines.push('uint32_t totalCountOut = 0;');
    lines.push('int activeTrackedCount = 0;');
    lines.push(`const bool LINE_VERTICAL = ${lineOrientation === 'vertical' ? 'true' : 'false'};`);
    lines.push(
      `const float LINE_POS_PX = ${
        lineOrientation === 'vertical'
          ? ((linePosPct * frameW) / 100).toFixed(1)
          : ((linePosPct * frameH) / 100).toFixed(1)
      }f;`,
    );
    lines.push(`const uint16_t MIN_TRACK_AGE = ${minTrackAge};`);
    lines.push(`const bool BIDIRECTIONAL_COUNT = ${bidirectional ? 'true' : 'false'};`);
  }

  if (roiNode) {
    lines.push(`// @node ${roiNode.id}`);
    lines.push(`const int ROI_X = ${Math.round((roiXPct * frameW) / 100)};`);
    lines.push(`const int ROI_Y = ${Math.round((roiYPct * frameH) / 100)};`);
    lines.push(`const int ROI_W = ${Math.round((roiWPct * frameW) / 100)};`);
    lines.push(`const int ROI_H = ${Math.round((roiHPct * frameH) / 100)};`);
    lines.push(`const unsigned long ROI_MIN_DWELL_MS = ${roiMinDwellMs};`);
    lines.push('unsigned long roiDwellStartMs = 0;');
    lines.push('bool roiOccupied = false;');
    lines.push('bool roiTriggered = false;');
  }

  if (debounceNode) {
    lines.push(`// @node ${debounceNode.id}`);
    lines.push(`const int DEBOUNCE_MIN_FRAMES = ${safeInt(debounceNode.data.params.minFrames ?? 3, 3, 1, 60)};`);
    lines.push(`const unsigned long DEBOUNCE_HOLD_MS = ${safeInt(debounceNode.data.params.holdMs ?? 1200, 1200, 0, 600000)};`);
    lines.push('int consecutiveHitFrames = 0;');
    lines.push('unsigned long debounceLatchUntilMs = 0;');
    lines.push('bool debouncedActive = false;');
  }

  if (enableWeb) {
    lines.push(`// @node ${webNode?.id ?? drawerNode?.id ?? 'web_server'}`);
    lines.push(`WebServer server(${port});`);
    lines.push('String latestPayloadJson;');
    lines.push('String latestCountsJson = "{\\"in\\":0,\\"out\\":0,\\"active\\":0,\\"roi\\":false,\\"infer_ms\\":0}";');
  }

  if (servoNode) {
    const servoMinDeg = safeInt(servoNode.data.params.minAngle ?? 20, 20, 0, 180);
    const servoMaxDeg = safeInt(servoNode.data.params.maxAngle ?? 160, 160, 0, 180);
    const servoInitDeg = safeInt(
      servoNode.data.params.initialAngle ?? 90,
      90,
      Math.min(servoMinDeg, servoMaxDeg),
      Math.max(servoMinDeg, servoMaxDeg),
    );
    const servoInvert = Boolean(servoNode.data.params.invertDirection ?? false);
    lines.push(`// @node ${servoNode.id}`);
    lines.push(`const int SERVO_PIN = ${safeInt(servoNode.data.params.gpioPin ?? 2, 2, 0, 48)};`);
    lines.push(`const int SERVO_MIN_DEG = ${servoMinDeg};`);
    lines.push(`const int SERVO_MAX_DEG = ${servoMaxDeg};`);
    lines.push(`const int SERVO_DEADBAND_PX = ${safeInt(servoNode.data.params.deadbandPx ?? 14, 14, 0, 240)};`);
    lines.push(`const float SERVO_STEP_GAIN = ${safeFloat(servoNode.data.params.stepGain ?? 0.28, 0.28, 0.01, 5.0).toFixed(3)}f;`);
    lines.push(`const bool SERVO_INVERT = ${servoInvert ? 'true' : 'false'};`);
    lines.push(`float currentServoDeg = ${servoInitDeg}.0f;`);
    lines.push('void writeServoAngle(float deg) {');
    lines.push('  float clamped = constrain(deg, (float)SERVO_MIN_DEG, (float)SERVO_MAX_DEG);');
    lines.push('  uint32_t us = (uint32_t)(500.0f + (clamped / 180.0f) * 2000.0f);');
    lines.push('  uint32_t duty = (us * 16384UL) / 20000UL;');
    lines.push('#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3');
    lines.push('  ledcWrite(SERVO_PIN, duty);');
    lines.push('#else');
    lines.push('  ledcWrite(0, duty);');
    lines.push('#endif');
    lines.push('}');
  }

  if (alertNode) {
    lines.push(`// @node ${alertNode.id}`);
    lines.push(`const int ALERT_PIN = ${safeInt(alertNode.data.params.gpioPin ?? 1, 1, 0, 48)};`);
    lines.push(`const bool ALERT_USE_TONE = ${Boolean(alertNode.data.params.useTone ?? false) ? 'true' : 'false'};`);
    lines.push(`const int ALERT_FREQ_HZ = ${safeInt(alertNode.data.params.freqHz ?? 2400, 2400, 50, 20000)};`);
    lines.push(`const unsigned long ALERT_DURATION_MS = ${safeInt(alertNode.data.params.durationMs ?? 120, 120, 20, 10000)};`);
    lines.push(`const bool ALERT_ACTIVE_HIGH = ${Boolean(alertNode.data.params.activeHigh ?? true) ? 'true' : 'false'};`);
    lines.push('unsigned long alertOffAtMs = 0;');
  }

  if (gpioNode) {
    const gpioHoldMs = safeInt(gpioNode.data.params.holdMs ?? 0, 0, 0, 600000);
    lines.push(`// @node ${gpioNode.id}`);
    lines.push(`const int TRIGGER_PIN = ${safeInt(gpioNode.data.params.gpioPin ?? 3, 3, 0, 48)};`);
    lines.push(`const unsigned long TRIGGER_HOLD_MS = ${gpioHoldMs};`);
    if (gpioHoldMs > 0) {
      lines.push('unsigned long triggerHoldUntilMs = 0;');
    }
  }

  if (sdNode) {
    lines.push(`// @node ${sdNode.id}`);
    lines.push(`const int SD_CS_PIN = ${safeInt(sdNode.data.params.csPin ?? 21, 21, 0, 48)};`);
    lines.push(`const char* SD_LOG_PATH = "${escapeCppString(String(sdNode.data.params.filePath ?? '/detections.csv'))}";`);
    lines.push(`const unsigned long SD_LOG_INTERVAL_MS = ${safeInt(sdNode.data.params.logIntervalMs ?? 1000, 1000, 50, 3600000)};`);
    lines.push('bool sdReady = false;');
    lines.push('unsigned long lastSdLogMs = 0;');
  }

  if (serialNode && serialIntervalMs > 0) {
    lines.push(`// @node ${serialNode.id}`);
    lines.push(`const unsigned long SERIAL_LOG_INTERVAL_MS = ${serialIntervalMs};`);
    lines.push('unsigned long lastSerialLogMs = 0;');
  }

  if (webhookNode) {
    lines.push(`// @node ${webhookNode.id}`);
    lines.push(`const char* WEBHOOK_URL = "${escapeCppString(String(webhookNode.data.params.url ?? ''))}";`);
    lines.push(`const char* WEBHOOK_AUTH_HEADER = "${escapeCppString(String(webhookNode.data.params.authHeader ?? '').trim())}";`);
    lines.push('unsigned long lastWebhookMs = 0;');
    lines.push(`const unsigned long WEBHOOK_COOLDOWN_MS = ${safeInt(webhookNode.data.params.cooldownMs ?? 3000, 3000, 100, 3600000)};`);
    lines.push(`const int WEBHOOK_TIMEOUT_MS = ${safeInt(webhookNode.data.params.timeoutMs ?? 1500, 1500, 200, 15000)};`);
  }

  if (enableTracker) {
    lines.push('');
    lines.push('float computeBoxIoU(const TrackedObj& t, const DetectedObj& d) {');
    lines.push('  float ax1 = t.x - t.w * 0.5f, ay1 = t.y - t.h * 0.5f;');
    lines.push('  float ax2 = t.x + t.w * 0.5f, ay2 = t.y + t.h * 0.5f;');
    lines.push('  float bx1 = d.x - d.w * 0.5f, by1 = d.y - d.h * 0.5f;');
    lines.push('  float bx2 = d.x + d.w * 0.5f, by2 = d.y + d.h * 0.5f;');
    lines.push('  float ix1 = ax1 > bx1 ? ax1 : bx1;');
    lines.push('  float iy1 = ay1 > by1 ? ay1 : by1;');
    lines.push('  float ix2 = ax2 < bx2 ? ax2 : bx2;');
    lines.push('  float iy2 = ay2 < by2 ? ay2 : by2;');
    lines.push('  float iw = ix2 > ix1 ? (ix2 - ix1) : 0.0f;');
    lines.push('  float ih = iy2 > iy1 ? (iy2 - iy1) : 0.0f;');
    lines.push('  float inter = iw * ih;');
    lines.push('  float areaA = t.w * t.h, areaB = (float)d.w * (float)d.h;');
    lines.push('  float uni = areaA + areaB - inter;');
    lines.push('  return uni > 0.0f ? (inter / uni) : 0.0f;');
    lines.push('}');
    lines.push('');
    lines.push('void updateTracker(const std::vector<DetectedObj>& dets) {');
    lines.push('  bool detUsed[64] = {false};');
    lines.push('  for (int ti = 0; ti < MAX_TRACKS; ti++) {');
    lines.push('    if (!tracks[ti].active) continue;');
    lines.push('    int bestDi = -1;');
    lines.push('    float bestScore = -1.0f;');
    lines.push('    for (int di = 0; di < (int)dets.size() && di < 64; di++) {');
    lines.push('      if (detUsed[di] || dets[di].target != tracks[ti].target) continue;');
    lines.push('      float iou = computeBoxIoU(tracks[ti], dets[di]);');
    lines.push('      float dx = dets[di].x - tracks[ti].x;');
    lines.push('      float dy = dets[di].y - tracks[ti].y;');
    lines.push('      float dist = sqrtf(dx * dx + dy * dy);');
    lines.push('      if (iou >= TRACKER_IOU_MIN || dist <= TRACKER_DIST_MAX) {');
    lines.push('        float matchScore = iou * 100.0f - dist * 0.25f;');
    lines.push('        if (matchScore > bestScore) { bestScore = matchScore; bestDi = di; }');
    lines.push('      }');
    lines.push('    }');
    lines.push('    if (bestDi >= 0) {');
    lines.push('      detUsed[bestDi] = true;');
    lines.push('      const auto& d = dets[bestDi];');
    lines.push('      tracks[ti].prevX = tracks[ti].x;');
    lines.push('      tracks[ti].prevY = tracks[ti].y;');
    lines.push('      tracks[ti].vx = (float)d.x - tracks[ti].x;');
    lines.push('      tracks[ti].vy = (float)d.y - tracks[ti].y;');
    lines.push('      tracks[ti].x = (float)d.x;');
    lines.push('      tracks[ti].y = (float)d.y;');
    lines.push('      tracks[ti].w = (float)d.w;');
    lines.push('      tracks[ti].h = (float)d.h;');
    lines.push('      tracks[ti].score = d.score;');
    lines.push('      tracks[ti].age++;');
    lines.push('      tracks[ti].missed = 0;');
    lines.push('      if (tracks[ti].trailLen < 8) {');
    lines.push('        tracks[ti].trailX[tracks[ti].trailLen] = (int16_t)d.x;');
    lines.push('        tracks[ti].trailY[tracks[ti].trailLen] = (int16_t)d.y;');
    lines.push('        tracks[ti].trailLen++;');
    lines.push('      } else {');
    lines.push('        for (int k = 0; k < 7; k++) {');
    lines.push('          tracks[ti].trailX[k] = tracks[ti].trailX[k + 1];');
    lines.push('          tracks[ti].trailY[k] = tracks[ti].trailY[k + 1];');
    lines.push('        }');
    lines.push('        tracks[ti].trailX[7] = (int16_t)d.x;');
    lines.push('        tracks[ti].trailY[7] = (int16_t)d.y;');
    lines.push('      }');
    lines.push('    } else {');
    lines.push('      tracks[ti].missed++;');
    lines.push('      if (tracks[ti].missed > TRACKER_MAX_MISSED) tracks[ti].active = false;');
    lines.push('    }');
    lines.push('  }');
    lines.push('  for (int di = 0; di < (int)dets.size() && di < 64; di++) {');
    lines.push('    if (detUsed[di]) continue;');
    lines.push('    for (int ti = 0; ti < MAX_TRACKS; ti++) {');
    lines.push('      if (!tracks[ti].active) {');
    lines.push('        const auto& d = dets[di];');
    lines.push('        tracks[ti] = TrackedObj();');
    lines.push('        tracks[ti].active = true;');
    lines.push('        tracks[ti].id = nextTrackId++;');
    lines.push('        tracks[ti].x = tracks[ti].prevX = (float)d.x;');
    lines.push('        tracks[ti].y = tracks[ti].prevY = (float)d.y;');
    lines.push('        tracks[ti].w = (float)d.w;');
    lines.push('        tracks[ti].h = (float)d.h;');
    lines.push('        tracks[ti].target = d.target;');
    lines.push('        tracks[ti].score = d.score;');
    lines.push('        tracks[ti].age = 1;');
    lines.push('        tracks[ti].trailX[0] = (int16_t)d.x;');
    lines.push('        tracks[ti].trailY[0] = (int16_t)d.y;');
    lines.push('        tracks[ti].trailLen = 1;');
    lines.push('        break;');
    lines.push('      }');
    lines.push('    }');
    lines.push('  }');
    lines.push('}');
  }

  lines.push('');
  lines.push('void setup() {');
  lines.push(`  Serial.begin(${serialBaud});`);
  lines.push('  delay(200);');

  if (enableWeb) {
    lines.push('  latestPayloadJson.reserve(16384);');
    lines.push('  latestPayloadJson = "{\\"boxes\\":[],\\"tracks\\":[],\\"counts\\":{\\"in\\":0,\\"out\\":0,\\"active\\":0},\\"infer_ms\\":0,\\"image\\":\\"\\"}";');
  }

  if (gpioNode) {
    const activeHigh = Boolean(gpioNode.data.params.activeHigh ?? true);
    lines.push(`  // @node ${gpioNode.id}`);
    lines.push('  pinMode(TRIGGER_PIN, OUTPUT);');
    lines.push(`  digitalWrite(TRIGGER_PIN, ${activeHigh ? 'LOW' : 'HIGH'});`);
  }

  if (alertNode) {
    const alertActiveHigh = Boolean(alertNode.data.params.activeHigh ?? true);
    lines.push(`  // @node ${alertNode.id}`);
    lines.push('  pinMode(ALERT_PIN, OUTPUT);');
    lines.push(`  digitalWrite(ALERT_PIN, ${alertActiveHigh ? 'LOW' : 'HIGH'});`);
  }

  if (servoNode) {
    lines.push(`  // @node ${servoNode.id}`);
    lines.push('#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3');
    lines.push('  ledcAttach(SERVO_PIN, 50, 14);');
    lines.push('#else');
    lines.push('  ledcSetup(0, 50, 14);');
    lines.push('  ledcAttachPin(SERVO_PIN, 0);');
    lines.push('#endif');
    lines.push('  writeServoAngle(currentServoDeg);');
  }

  if (sdNode) {
    const sdIncludeHeader = Boolean(sdNode.data.params.includeHeader ?? true);
    lines.push(`  // @node ${sdNode.id}`);
    lines.push('  sdReady = SD.begin(SD_CS_PIN);');
    if (sdIncludeHeader) {
      lines.push('  if (sdReady && !SD.exists(SD_LOG_PATH)) {');
      lines.push('    File f = SD.open(SD_LOG_PATH, FILE_WRITE);');
      lines.push('    if (f) { f.println("millis,detections,count_in,count_out,roi_triggered,top_class,top_score,top_x,top_y"); f.close(); }');
      lines.push('  }');
    }
  }

  if (useI2c && i2cNode) {
    lines.push(`  // @node ${i2cNode.id}`);
    lines.push(`  Wire.begin(${sdaPin}, ${sclPin});`);
    lines.push(`  Wire.setClock(${i2cClock});`);
    lines.push(`  while (!AI.begin(&Wire, -1, ${i2cAddrHex}, 2, ${i2cClock})) {`);
    lines.push('    Serial.println("[SSCMA] Waiting for Grove Vision V2 over I2C...");');
    lines.push('    delay(500);');
    lines.push('  }');
  } else {
    lines.push(`  // @node ${uartNode?.id ?? 'transport_uart'}`);
    lines.push(`  GroveSerial.setRxBufferSize(${uartRxBufferBytes});`);
    lines.push(`  GroveSerial.begin(${baudRate}, SERIAL_8N1, ${rxPin}, ${txPin});`);
    lines.push('  while (!AI.begin(&GroveSerial, -1, ' + baudRate + ')) {');
    lines.push('    Serial.println("[SSCMA] Waiting for Grove Vision V2 over UART...");');
    lines.push('    delay(500);');
    lines.push('  }');
    lines.push('  loadRuntimeClassNames();');
  }

  if (enableWeb || wifiNode || webhookNode || mdnsNode) {
    const apPassArg = rawApPass.length >= 8 ? `"${apPass}"` : 'NULL';
    lines.push(`  // @node ${wifiNode?.id ?? webNode?.id ?? webhookNode?.id ?? 'wifi'}`);
    if (wifiMode === 'AP_STA') {
      lines.push('  WiFi.mode(WIFI_AP_STA);');
      lines.push(`  WiFi.softAP("${apSsid}", ${apPassArg}, ${wifiChannel}, ${wifiHiddenSsid ? 1 : 0});`);
      lines.push('  Serial.print("[WiFi AP] IP: ");');
      lines.push('  Serial.println(WiFi.softAPIP());');
      if (rawStaSsid) {
        lines.push(`  WiFi.begin("${staSsid}", "${staPass}");`);
        lines.push('  unsigned long wifiWaitStart = millis();');
        lines.push(`  while (WiFi.status() != WL_CONNECTED && millis() - wifiWaitStart < ${wifiConnectTimeoutMs}) {`);
        lines.push('    delay(250);');
        lines.push('  }');
        lines.push('  if (WiFi.status() == WL_CONNECTED) {');
        lines.push('    Serial.print("[WiFi STA] IP: ");');
        lines.push('    Serial.println(WiFi.localIP());');
        lines.push('  } else {');
        lines.push('    Serial.println("[WiFi STA] Not connected; AP remains active.");');
        lines.push('  }');
      } else {
        lines.push('  Serial.println("[WiFi STA] staSsid is empty; AP remains active.");');
      }
    } else if (wifiMode === 'STA') {
      lines.push('  WiFi.mode(WIFI_STA);');
      lines.push(`  WiFi.begin("${staSsid}", "${staPass}");`);
      lines.push('  unsigned long wifiWaitStart = millis();');
      lines.push(`  while (WiFi.status() != WL_CONNECTED && millis() - wifiWaitStart < ${wifiConnectTimeoutMs}) {`);
      lines.push('    delay(250);');
      lines.push('  }');
      if (wifiApFallback) {
        lines.push('  if (WiFi.status() == WL_CONNECTED) {');
        lines.push('    Serial.print("[WiFi STA] IP: ");');
        lines.push('    Serial.println(WiFi.localIP());');
        lines.push('  } else {');
        lines.push('    Serial.println("[WiFi STA] Timeout -> starting fallback SoftAP...");');
        lines.push('    WiFi.mode(WIFI_AP);');
        lines.push(`    WiFi.softAP("${apSsid}", ${apPassArg}, ${wifiChannel}, ${wifiHiddenSsid ? 1 : 0});`);
        lines.push('    Serial.print("[WiFi AP] IP: ");');
        lines.push('    Serial.println(WiFi.softAPIP());');
        lines.push('  }');
      } else {
        lines.push('  Serial.print("[WiFi STA] IP: ");');
        lines.push('  Serial.println(WiFi.localIP());');
      }
    } else {
      lines.push('  WiFi.mode(WIFI_AP);');
      lines.push(`  WiFi.softAP("${apSsid}", ${apPassArg}, ${wifiChannel}, ${wifiHiddenSsid ? 1 : 0});`);
      lines.push('  Serial.print("[WiFi AP] IP: ");');
      lines.push('  Serial.println(WiFi.softAPIP());');
    }
  }

  if (mdnsNode) {
    const mdnsHost = escapeCppString(String(mdnsNode.data.params.hostname ?? 'grove-vision'));
    lines.push(`  // @node ${mdnsNode.id}`);
    lines.push(`  if (MDNS.begin("${mdnsHost}")) {`);
    lines.push(`    Serial.println("[mDNS] http://${mdnsHost}.local");`);
    lines.push('  }');
  }

  if (enableWeb) {
    lines.push(`  // @node ${webNode?.id ?? drawerNode?.id ?? 'web_server'}`);
    lines.push(`  server.on("${streamRoute}", HTTP_GET, []() {`);
    if (webEnableCors) {
      lines.push('    server.sendHeader("Access-Control-Allow-Origin", "*");');
    }
    lines.push('    server.send(200, "application/json", latestPayloadJson);');
    lines.push('  });');
    lines.push('  server.on("/api/counts", HTTP_GET, []() {');
    if (webEnableCors) {
      lines.push('    server.sendHeader("Access-Control-Allow-Origin", "*");');
    }
    lines.push('    server.send(200, "application/json", latestCountsJson);');
    lines.push('  });');
    lines.push('  server.on("/api/config", HTTP_GET, []() {');
    if (webEnableCors) {
      lines.push('    server.sendHeader("Access-Control-Allow-Origin", "*");');
    }
    lines.push('    bool changed = false;');
    lines.push('    if (server.hasArg("tscore")) { int v = server.arg("tscore").toInt(); if (v < 10) v = 10; if (v > 95) v = 95; liveConfMin = v; changed = true; }');
    lines.push('    if (server.hasArg("tiou")) { int v = server.arg("tiou").toInt(); if (v < 10) v = 10; if (v > 90) v = 90; liveIouNms = v; changed = true; }');
    lines.push('    if (changed) pendingAtCfgSync = true;');
    lines.push('    String cfg = "{\\"tscore\\":" + String(liveConfMin) + ",\\"tiou\\":" + String(liveIouNms) + "}";');
    lines.push('    server.send(200, "application/json", cfg);');
    lines.push('  });');
    lines.push('  server.on("/", HTTP_GET, []() {');

    const roiJsCfg = roiNode
      ? `{x:${Math.round((roiXPct * frameW) / 100)},y:${Math.round((roiYPct * frameH) / 100)},w:${Math.round((roiWPct * frameW) / 100)},h:${Math.round((roiHPct * frameH) / 100)}}`
      : 'null';
    const lineJsCfg = counterNode
      ? `{vert:${lineOrientation === 'vertical' ? 'true' : 'false'},pos:${
          lineOrientation === 'vertical'
            ? Math.round((linePosPct * frameW) / 100)
            : Math.round((linePosPct * frameH) / 100)
        }}`
      : 'null';

    const drawSkeleton = Boolean(aiNode?.data.params.drawSkeleton ?? true);
    const classNamesJs = JSON.stringify(cleanClassNames).replace(/</g, '\\u003c');
    const dashboardHtml =
      `<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>${dashboardTitleHtml}</title></head><body style='margin:0;padding:16px;font-family:Segoe UI,sans-serif;background:#faf9f8;color:#201f1e'><h3 style='margin:0 0 8px'>${dashboardTitleHtml}</h3><div id='hud' style='font:600 13px monospace;margin-bottom:8px;color:${boxColor}'>Waiting for stream...</div><canvas id='c' width='${frameW}' height='${frameH}' style='width:360px;max-width:100%;height:auto;aspect-ratio:${frameW}/${frameH};background:#fff;border:1px solid #d2d0ce;border-radius:6px;display:block'></canvas><div style='margin-top:10px;width:360px;max-width:100%;box-sizing:border-box;padding:10px 12px;background:#fff;border:1px solid #d2d0ce;border-radius:6px;font-size:12px'><div style='display:flex;justify-content:space-between;margin-bottom:4px'><span>Confidence (AT+TSCORE)</span><b id='tsv' style='font-family:monospace'>${confMin}%</b></div><input id='ts' type='range' min='10' max='95' value='${confMin}' style='width:100%;accent-color:${boxColor}'><div style='display:flex;justify-content:space-between;margin:8px 0 4px'><span>IoU NMS (AT+TIOU)</span><b id='tiv' style='font-family:monospace'>${defaultIouNms}%</b></div><input id='ti' type='range' min='10' max='90' value='${defaultIouNms}' style='width:100%;accent-color:${boxColor}'></div><script>const cv=document.getElementById('c'),cx=cv.getContext('2d'),hud=document.getElementById('hud'),ts=document.getElementById('ts'),ti=document.getElementById('ti'),tsv=document.getElementById('tsv'),tiv=document.getElementById('tiv'),img=new Image();const CN=${classNamesJs},LBL=(t,l)=>(l&&l.length)?l:(CN[t]||('class_'+t));const ROI=${roiJsCfg},LINE=${lineJsCfg},D_BOX=${drawBoxes},D_SKEL=${drawSkeleton},D_ID=${drawTrackIds},D_TR=${drawTrails},D_LN=${drawTripwire},D_ROI=${drawRoiZone},LW=${strokeWidth},BC='${boxColor}';const PL=[[5,6],[5,7],[7,9],[6,8],[8,10],[5,11],[6,12],[11,12],[11,13],[13,15],[12,14],[14,16]];let cfgDirty=false,cfgT=null,lastData=null;function iou(a,b){const x1=Math.max(a.x-a.w/2,b.x-b.w/2),y1=Math.max(a.y-a.h/2,b.y-b.h/2),x2=Math.min(a.x+a.w/2,b.x+b.w/2),y2=Math.min(a.y+a.h/2,b.y+b.h/2),iw=x2-x1,ih=y2-y1;if(iw<=0||ih<=0)return 0;const it=iw*ih,un=a.w*a.h+b.w*b.h-it;return un>0?it/un:0;}function fbox(arr){const sc=+ts.value,th=+ti.value/100;const s=(arr||[]).filter(b=>Number.isFinite(b.w)&&Number.isFinite(b.h)&&b.w>=2&&b.h>=2&&b.score>=sc).sort((a,b)=>b.score-a.score);const k=[];for(const b of s){if(!k.some(o=>o.target===b.target&&iou(o,b)>th))k.push(b);}return k;}function pushCfg(){cfgDirty=true;tsv.textContent=ts.value+'%';tiv.textContent=ti.value+'%';if(lastData){if(img.complete&&img.src)cx.drawImage(img,0,0,cv.width,cv.height);else cx.clearRect(0,0,cv.width,cv.height);draw();}clearTimeout(cfgT);cfgT=setTimeout(async()=>{try{await fetch('/api/config?tscore='+ts.value+'&tiou='+ti.value);}catch(e){}finally{cfgDirty=false;}},160);}ts.oninput=pushCfg;ti.oninput=pushCfg;img.onload=()=>{cx.drawImage(img,0,0,cv.width,cv.height);draw();};function draw(){if(!lastData)return;if(D_ROI&&ROI){cx.fillStyle=lastData.roi?'rgba(209,52,56,0.18)':'rgba(0,120,212,0.10)';cx.fillRect(ROI.x,ROI.y,ROI.w,ROI.h);cx.strokeStyle=lastData.roi?'#d13438':BC;cx.lineWidth=1.5;cx.strokeRect(ROI.x,ROI.y,ROI.w,ROI.h);}if(D_LN&&LINE){cx.strokeStyle='#ffb900';cx.lineWidth=2;cx.setLineDash([5,4]);cx.beginPath();if(LINE.vert){cx.moveTo(LINE.pos,0);cx.lineTo(LINE.pos,cv.height);}else{cx.moveTo(0,LINE.pos);cx.lineTo(cv.width,LINE.pos);}cx.stroke();cx.setLineDash([]);}const vb=fbox(lastData.boxes);if(D_BOX){vb.forEach(b=>{const tx=LBL(b.target,b.label)+' '+b.score+'%';cx.strokeStyle=BC;cx.lineWidth=LW;cx.strokeRect(b.x-b.w/2,b.y-b.h/2,b.w,b.h);cx.font='bold 10px monospace';const tw=cx.measureText(tx).width+8;cx.fillStyle=BC;cx.fillRect(b.x-b.w/2,Math.max(0,b.y-b.h/2-14),tw,14);cx.fillStyle='#fff';cx.fillText(tx,b.x-b.w/2+4,Math.max(10,b.y-b.h/2-3));});(lastData.points||[]).forEach(pt=>{cx.beginPath();cx.arc(pt.x,pt.y,3.5,0,Math.PI*2);cx.fillStyle='#008272';cx.fill();});if(D_SKEL){(lastData.keypoints||[]).forEach(kp=>{PL.forEach(([a,b])=>{const p=kp[a],q=kp[b];if(p&&q){cx.beginPath();cx.moveTo(p[0],p[1]);cx.lineTo(q[0],q[1]);cx.strokeStyle='#10b981';cx.lineWidth=1.5;cx.stroke();}});kp.forEach(p=>{cx.beginPath();cx.arc(p[0],p[1],2.5,0,Math.PI*2);cx.fillStyle=BC;cx.fill();});});}(lastData.classes||[]).slice(0,3).forEach((cl,idx)=>{cx.fillStyle='#8764b8';cx.fillRect(6,cv.height-22-idx*18,128,16);cx.fillStyle='#fff';cx.font='bold 10px monospace';cx.fillText(LBL(cl.target,cl.label)+': '+cl.score+'%',10,cv.height-10-idx*18);});}(lastData.tracks||[]).forEach(t=>{if(D_TR&&t.trail&&t.trail.length>1){cx.strokeStyle='#107c10';cx.lineWidth=1.5;cx.beginPath();t.trail.forEach((p,i)=>i?cx.lineTo(p[0],p[1]):cx.moveTo(p[0],p[1]));cx.stroke();}if(D_ID){cx.fillStyle='#107c10';cx.fillRect(t.x-14,Math.min(cv.height-14,t.y+4),30,13);cx.fillStyle='#fff';cx.font='bold 10px monospace';cx.fillText('#'+t.id,t.x-11,Math.min(cv.height-4,t.y+14));}});}setInterval(async()=>{try{const r=await fetch('${streamRoute}');lastData=await r.json();if(!cfgDirty){if(lastData.tscore!==undefined){ts.value=lastData.tscore;tsv.textContent=lastData.tscore+'%';}if(lastData.tiou!==undefined){ti.value=lastData.tiou;tiv.textContent=lastData.tiou+'%';}}const c=lastData.counts||{};const cl=(lastData.classes||[])[0];const vb=fbox(lastData.boxes);hud.textContent='NPU:'+(lastData.infer_ms||0)+'ms | Det:'+vb.length+(cl?' | Top '+LBL(cl.target,cl.label)+':'+cl.score+'%':'')+(c.in!==undefined?' | IN:'+c.in+' OUT:'+c.out+' Active:'+c.active:'');if(lastData.image){img.src='data:image/jpeg;base64,'+lastData.image;}else{cx.clearRect(0,0,cv.width,cv.height);draw();}}catch(e){}},${webRefreshIntervalMs});</script></body></html>`;

    lines.push(`    String html = "${escapeCppString(dashboardHtml)}";`);
    lines.push('    server.send(200, "text/html", html);');
    lines.push('  });');
    lines.push('  server.begin();');
  }

  lines.push('}');
  lines.push('');
  lines.push('void loop() {');
  if (enableWeb) {
    lines.push(`  // @node ${webNode?.id ?? drawerNode?.id ?? 'web_server'}`);
    lines.push('  server.handleClient();');
  }

  if (!useI2c) {
    lines.push('  if (pendingAtCfgSync) {');
    lines.push('    pendingAtCfgSync = false;');
    lines.push('    GroveSerial.print("AT+TSCORE=" + String(liveConfMin) + "\\r");');
    lines.push('    delay(20);');
    lines.push('    GroveSerial.print("AT+TIOU=" + String(liveIouNms) + "\\r");');
    lines.push('    delay(20);');
    lines.push('    while (GroveSerial.available()) GroveSerial.read();');
    lines.push('  }');
  }
  lines.push(`  // @node ${aiNode?.id ?? camNode?.id ?? 'ai_invoke'}`);
  lines.push(`  if (!AI.invoke(1, false, ${includeImage ? 'true' : 'false'})) {`);
  lines.push('    std::vector<DetectedObj> dets;');

  if (aiNode?.data.kind === 'pose_estimation') {
    lines.push('    for (int i = 0; i < (int)AI.keypoints().size(); i++) {');
    lines.push('      auto &kp = AI.keypoints()[i];');
    lines.push('      if ((int)kp.box.w < 2 || (int)kp.box.h < 2) continue;');
    lines.push('      dets.push_back({(int)kp.box.x, (int)kp.box.y, (int)kp.box.w, (int)kp.box.h, (int)kp.box.score, (int)kp.box.target});');
    lines.push('    }');
    lines.push('    for (int i = 0; i < (int)AI.points().size(); i++) {');
    lines.push('      auto &pt = AI.points()[i];');
    lines.push('      dets.push_back({(int)pt.x, (int)pt.y, 12, 12, (int)pt.score, (int)pt.target});');
    lines.push('    }');
  } else if (aiNode?.data.kind === 'image_classification') {
    lines.push('    // Classification uses AI.classes() directly (no synthetic bounding boxes)');
  } else {
    lines.push('    for (int i = 0; i < (int)AI.boxes().size(); i++) {');
    lines.push('      auto &box = AI.boxes()[i];');
    lines.push('      if ((int)box.w < 2 || (int)box.h < 2) continue;');
    lines.push('      dets.push_back({(int)box.x, (int)box.y, (int)box.w, (int)box.h, (int)box.score, (int)box.target});');
    lines.push('    }');
  }

  if (filterNode) {
    const targetClsId = safeInt(filterNode.data.params.targetClassId ?? -1, -1, -1, 1000);
    const maxDets = safeInt(filterNode.data.params.maxDetections ?? 10, 10, 1, 64);
    lines.push(`    // @node ${filterNode.id}`);
    lines.push('    {');
    lines.push('      std::vector<DetectedObj> kept;');
    lines.push('      for (const auto& d : dets) {');
    lines.push('        if (d.w < 2 || d.h < 2) continue;');
    lines.push(`        if (${targetClsId} >= 0 && d.target != ${targetClsId}) continue;`);
    lines.push('        if (d.score < liveConfMin) continue;');
    lines.push('        kept.push_back(d);');
    lines.push('      }');
    lines.push('      DetFilter::applyNms(kept, liveIouNms);');
    lines.push(`      if ((int)kept.size() > ${maxDets}) kept.resize(${maxDets});`);
    lines.push('      dets.swap(kept);');
    lines.push('    }');
  } else {
    lines.push('    {');
    lines.push('      std::vector<DetectedObj> kept;');
    lines.push('      for (const auto& d : dets) {');
    lines.push('        if (d.w < 2 || d.h < 2) continue;');
    lines.push('        if (d.score >= liveConfMin) kept.push_back(d);');
    lines.push('      }');
    lines.push('      DetFilter::applyNms(kept, liveIouNms);');
    lines.push('      dets.swap(kept);');
    lines.push('    }');
  }

  if (roiNode) {
    lines.push(`    // @node ${roiNode.id}`);
    lines.push('    roiOccupied = false;');
    lines.push('    {');
    lines.push('      std::vector<DetectedObj> roiFiltered;');
    lines.push('      for (const auto& d : dets) {');
    lines.push('        bool inside = (d.x >= ROI_X && d.x <= ROI_X + ROI_W && d.y >= ROI_Y && d.y <= ROI_Y + ROI_H);');
    lines.push('        if (inside) { roiOccupied = true; roiFiltered.push_back(d); }');
    lines.push('      }');
    if (roiFilterOutside) {
      lines.push('      dets.swap(roiFiltered);');
    }
    lines.push('    }');
    lines.push('    if (roiOccupied) {');
    lines.push('      if (roiDwellStartMs == 0) roiDwellStartMs = millis();');
    lines.push('      roiTriggered = (millis() - roiDwellStartMs >= ROI_MIN_DWELL_MS);');
    lines.push('    } else {');
    lines.push('      roiDwellStartMs = 0;');
    lines.push('      roiTriggered = false;');
    lines.push('    }');
  }

  if (enableTracker) {
    lines.push(`    // @node ${trackerNode?.id ?? counterNode?.id ?? 'tracker'}`);
    lines.push('    updateTracker(dets);');
  }

  if (counterNode) {
    lines.push(`    // @node ${counterNode.id}`);
    lines.push('    bool lineCrossEvent = false;');
    lines.push('    activeTrackedCount = 0;');
    lines.push('    for (int ti = 0; ti < MAX_TRACKS; ti++) {');
    lines.push('      if (!tracks[ti].active || tracks[ti].missed > 0) continue;');
    lines.push('      activeTrackedCount++;');
    lines.push('      if (tracks[ti].age < MIN_TRACK_AGE) continue;');
    lines.push('      float prevVal = LINE_VERTICAL ? tracks[ti].prevX : tracks[ti].prevY;');
    lines.push('      float currVal = LINE_VERTICAL ? tracks[ti].x : tracks[ti].y;');
    lines.push('      if (prevVal < LINE_POS_PX && currVal >= LINE_POS_PX && !tracks[ti].countedIn) {');
    lines.push('        tracks[ti].countedIn = true;');
    lines.push('        totalCountIn++;');
    lines.push('        lineCrossEvent = true;');
    lines.push('      } else if (BIDIRECTIONAL_COUNT && prevVal > LINE_POS_PX && currVal <= LINE_POS_PX && !tracks[ti].countedOut) {');
    lines.push('        tracks[ti].countedOut = true;');
    lines.push('        totalCountOut++;');
    lines.push('        lineCrossEvent = true;');
    lines.push('      }');
    lines.push('    }');
    lines.push('    (void)lineCrossEvent;');
  }

  if (aiNode?.data.kind === 'image_classification') {
    const topK = Math.max(1, Math.min(10, Number(aiNode.data.params.topK ?? 3)));
    lines.push('    bool clsMatch = false;');
    lines.push('    String classesJson = "[";');
    lines.push(`    for (int i = 0; i < (int)AI.classes().size() && i < ${topK}; i++) {`);
    lines.push('      auto &cls = AI.classes()[i];');
    lines.push(`      if ((int)cls.score >= ${confMin}) clsMatch = true;`);
    lines.push('      if (i > 0) classesJson += ",";');
    lines.push('      classesJson += "{\\"target\\":" + String((int)cls.target) + ",\\"label\\":\\"" + jsonEscape(classLabel((int)cls.target)) + "\\",\\"score\\":" + String((int)cls.score) + "}";');
    lines.push('    }');
    lines.push('    classesJson += "]";');
    lines.push('    bool triggerMatch = clsMatch || !dets.empty();');
    lines.push('    bool gpioMatch = false;');
    lines.push(`    for (int i = 0; i < (int)AI.classes().size() && i < ${topK}; i++) if ((int)AI.classes()[i].score >= ${gpioMinScore}) gpioMatch = true;`);
    lines.push('    (void)triggerMatch; (void)gpioMatch;');
  } else {
    lines.push('    bool triggerMatch = !dets.empty();');
    lines.push('    bool gpioMatch = false;');
    lines.push(`    for (const auto& d : dets) if (d.score >= ${gpioMinScore}) gpioMatch = true;`);
    lines.push('    (void)triggerMatch; (void)gpioMatch;');
  }

  if (debounceNode) {
    lines.push(`    // @node ${debounceNode.id}`);
    lines.push(`    bool rawCondition = ${roiNode ? 'roiTriggered' : 'triggerMatch'};`);
    lines.push('    if (rawCondition) {');
    lines.push('      consecutiveHitFrames++;');
    lines.push('      if (consecutiveHitFrames >= DEBOUNCE_MIN_FRAMES) {');
    lines.push('        debounceLatchUntilMs = millis() + DEBOUNCE_HOLD_MS;');
    lines.push('      }');
    lines.push('    } else {');
    lines.push('      consecutiveHitFrames = 0;');
    lines.push('    }');
    lines.push('    debouncedActive = (millis() < debounceLatchUntilMs);');
    lines.push('    triggerMatch = debouncedActive;');
    lines.push('    gpioMatch = debouncedActive;');
  }

  // Serialize boxes + tracks JSON
  lines.push('    String boxesJson; boxesJson.reserve(1024); boxesJson = "[";');
  lines.push('    for (int i = 0; i < (int)dets.size(); i++) {');
  lines.push('      const auto& d = dets[i];');
  lines.push('      if (i > 0) boxesJson += ",";');
  lines.push('      boxesJson += "{\\"x\\":" + String(d.x) + ",\\"y\\":" + String(d.y) + ",\\"w\\":" + String(d.w) + ",\\"h\\":" + String(d.h) + ",\\"score\\":" + String(d.score) + ",\\"target\\":" + String(d.target) + ",\\"label\\":\\"" + jsonEscape(classLabel(d.target)) + "\\"}";');
  lines.push('    }');
  lines.push('    boxesJson += "]";');

  if (enableTracker) {
    lines.push('    String tracksJson; tracksJson.reserve(1024); tracksJson = "[";');
    lines.push('    bool firstT = true;');
    lines.push('    for (int ti = 0; ti < MAX_TRACKS; ti++) {');
    lines.push('      if (!tracks[ti].active || tracks[ti].missed > 0) continue;');
    lines.push('      if (!firstT) tracksJson += ",";');
    lines.push('      firstT = false;');
    lines.push('      tracksJson += "{\\"id\\":" + String(tracks[ti].id) + ",\\"x\\":" + String((int)tracks[ti].x) + ",\\"y\\":" + String((int)tracks[ti].y) + ",\\"vx\\":" + String(tracks[ti].vx, 1) + ",\\"vy\\":" + String(tracks[ti].vy, 1) + ",\\"age\\":" + String(tracks[ti].age) + ",\\"trail\\":[";');
    lines.push('      for (int k = 0; k < tracks[ti].trailLen; k++) {');
    lines.push('        if (k > 0) tracksJson += ",";');
    lines.push('        tracksJson += "[" + String(tracks[ti].trailX[k]) + "," + String(tracks[ti].trailY[k]) + "]";');
    lines.push('      }');
    lines.push('      tracksJson += "]}";');
    lines.push('    }');
    lines.push('    tracksJson += "]";');
  }

  if (servoNode) {
    lines.push(`    // @node ${servoNode.id}`);
    lines.push('    if (!dets.empty()) {');
    lines.push('      float targetX = (float)dets[0].x;');
    if (enableTracker) {
      lines.push('      for (int ti = 0; ti < MAX_TRACKS; ti++) {');
      lines.push('        if (tracks[ti].active && tracks[ti].missed == 0) { targetX = tracks[ti].x; break; }');
      lines.push('      }');
    }
    lines.push('      float errPx = targetX - (FRAME_W * 0.5f);');
    lines.push('      if (fabsf(errPx) > (float)SERVO_DEADBAND_PX) {');
    lines.push('        float deltaDeg = errPx * SERVO_STEP_GAIN * 0.25f;');
    lines.push('        currentServoDeg = constrain(currentServoDeg + (SERVO_INVERT ? deltaDeg : -deltaDeg), (float)SERVO_MIN_DEG, (float)SERVO_MAX_DEG);');
    lines.push('        writeServoAngle(currentServoDeg);');
    lines.push('      }');
    lines.push('    }');
  }

  if (gpioNode) {
    const activeHigh = Boolean(gpioNode.data.params.activeHigh ?? true);
    const gpioHoldMs = safeInt(gpioNode.data.params.holdMs ?? 0, 0, 0, 600000);
    lines.push(`    // @node ${gpioNode.id}`);
    if (gpioHoldMs > 0) {
      lines.push('    if (gpioMatch) triggerHoldUntilMs = millis() + TRIGGER_HOLD_MS;');
      lines.push(
        `    digitalWrite(TRIGGER_PIN, (millis() < triggerHoldUntilMs) ? ${activeHigh ? 'HIGH' : 'LOW'} : ${
          activeHigh ? 'LOW' : 'HIGH'
        });`,
      );
    } else {
      lines.push(
        `    digitalWrite(TRIGGER_PIN, gpioMatch ? ${activeHigh ? 'HIGH' : 'LOW'} : ${
          activeHigh ? 'LOW' : 'HIGH'
        });`,
      );
    }
  }

  if (alertNode) {
    const trigMode = String(alertNode.data.params.triggerOn ?? 'detection');
    let alertCond = 'triggerMatch';
    if (trigMode === 'crossing' && counterNode) alertCond = 'lineCrossEvent';
    else if (trigMode === 'roi' && roiNode) alertCond = 'roiTriggered';
    lines.push(`    // @node ${alertNode.id}`);
    lines.push(`    if (${alertCond}) {`);
    if (servoNode) {
      // Avoid tone() LEDC timer collision with 50Hz servo LEDC timer when both are active
      lines.push('      digitalWrite(ALERT_PIN, ALERT_ACTIVE_HIGH ? HIGH : LOW);');
      lines.push('      alertOffAtMs = millis() + ALERT_DURATION_MS;');
      lines.push('    } else if (alertOffAtMs > 0 && alertOffAtMs <= millis()) {');
      lines.push('      digitalWrite(ALERT_PIN, ALERT_ACTIVE_HIGH ? LOW : HIGH);');
      lines.push('      alertOffAtMs = 0;');
      lines.push('    }');
    } else {
      lines.push('      if (ALERT_USE_TONE) tone(ALERT_PIN, ALERT_FREQ_HZ, ALERT_DURATION_MS);');
      lines.push('      else {');
      lines.push('        digitalWrite(ALERT_PIN, ALERT_ACTIVE_HIGH ? HIGH : LOW);');
      lines.push('        alertOffAtMs = millis() + ALERT_DURATION_MS;');
      lines.push('      }');
      lines.push('    } else if (!ALERT_USE_TONE && alertOffAtMs > 0 && alertOffAtMs <= millis()) {');
      lines.push('      digitalWrite(ALERT_PIN, ALERT_ACTIVE_HIGH ? LOW : HIGH);');
      lines.push('      alertOffAtMs = 0;');
      lines.push('    }');
    }
  }

  if (sdNode) {
    lines.push(`    // @node ${sdNode.id}`);
    lines.push('    if (sdReady && triggerMatch && (millis() - lastSdLogMs >= SD_LOG_INTERVAL_MS)) {');
    lines.push('      lastSdLogMs = millis();');
    lines.push('      File f = SD.open(SD_LOG_PATH, FILE_APPEND);');
    lines.push('      if (f) {');
    if (aiNode?.data.kind === 'image_classification') {
      lines.push(
        `        int topCls = AI.classes().size() > 0 ? (int)AI.classes()[0].target : -1; int topScr = AI.classes().size() > 0 ? (int)AI.classes()[0].score : 0;`,
      );
      lines.push('        String topLbl = csvEscape(topCls >= 0 ? classLabel(topCls) : String("none"));');
      lines.push(
        `        f.printf("%lu,%u,%lu,%lu,%d,%s,%d,0,0\\n", millis(), (unsigned)AI.classes().size(), ${
          counterNode ? 'totalCountIn' : '0UL'
        }, ${counterNode ? 'totalCountOut' : '0UL'}, ${roiNode ? '(roiTriggered ? 1 : 0)' : '0'}, topLbl.c_str(), topScr);`,
      );
    } else {
      lines.push(
        `        int tCls = dets.empty() ? -1 : dets[0].target; int tScr = dets.empty() ? 0 : dets[0].score; int tX = dets.empty() ? 0 : dets[0].x; int tY = dets.empty() ? 0 : dets[0].y;`,
      );
      lines.push('        String tLbl = csvEscape(tCls >= 0 ? classLabel(tCls) : String("none"));');
      lines.push(
        `        f.printf("%lu,%u,%lu,%lu,%d,%s,%d,%d,%d\\n", millis(), (unsigned)dets.size(), ${
          counterNode ? 'totalCountIn' : '0UL'
        }, ${counterNode ? 'totalCountOut' : '0UL'}, ${roiNode ? '(roiTriggered ? 1 : 0)' : '0'}, tLbl.c_str(), tScr, tX, tY);`,
      );
    }
    lines.push('        f.close();');
    lines.push('      }');
    lines.push('    }');
  }

  if (enableWeb) {
    lines.push(`    // @node ${webNode?.id ?? drawerNode?.id ?? 'web_server'}`);
    lines.push('    latestPayloadJson = "{\\"boxes\\":";');
    lines.push('    latestPayloadJson += boxesJson;');
    if (aiNode?.data.kind === 'image_classification') {
      lines.push('    latestPayloadJson += ",\\"classes\\":";');
      lines.push('    latestPayloadJson += classesJson;');
    }
    if (aiNode?.data.kind === 'pose_estimation') {
      lines.push('    {');
      lines.push('      String ptsJson = "[";');
      lines.push('      for (int i = 0; i < (int)AI.points().size(); i++) {');
      lines.push('        if (i > 0) ptsJson += ",";');
      lines.push('        ptsJson += "{\\"x\\":" + String((int)AI.points()[i].x) + ",\\"y\\":" + String((int)AI.points()[i].y) + "}";');
      lines.push('      }');
      lines.push('      ptsJson += "]";');
      lines.push('      String kpJson = "[";');
      lines.push('      for (int i = 0; i < (int)AI.keypoints().size(); i++) {');
      lines.push('        if (i > 0) kpJson += ",";');
      lines.push('        kpJson += "[";');
      lines.push('        for (int j = 0; j < (int)AI.keypoints()[i].points.size(); j++) {');
      lines.push('          if (j > 0) kpJson += ",";');
      lines.push('          kpJson += "[" + String((int)AI.keypoints()[i].points[j].x) + "," + String((int)AI.keypoints()[i].points[j].y) + "]";');
      lines.push('        }');
      lines.push('        kpJson += "]";');
      lines.push('      }');
      lines.push('      kpJson += "]";');
      lines.push('      latestPayloadJson += ",\\"points\\":" + ptsJson + ",\\"keypoints\\":" + kpJson;');
      lines.push('    }');
    }
    if (enableTracker) {
      lines.push('    latestPayloadJson += ",\\"tracks\\":";');
      lines.push('    latestPayloadJson += tracksJson;');
    }
    if (counterNode) {
      lines.push(
        `    latestCountsJson = "{\\"in\\":" + String(totalCountIn) + ",\\"out\\":" + String(totalCountOut) + ",\\"active\\":" + String(activeTrackedCount) + ",\\"roi\\":" + ${
          roiNode ? 'String(roiTriggered ? "true" : "false")' : 'String("false")'
        } + ",\\"infer_ms\\":" + String(AI.perf().inference) + "}";`,
      );
      lines.push('    latestPayloadJson += ",\\"counts\\":";');
      lines.push('    latestPayloadJson += latestCountsJson;');
    }
    if (roiNode) {
      lines.push('    latestPayloadJson += ",\\"roi\\":";');
      lines.push('    latestPayloadJson += (roiTriggered ? "true" : "false");');
    }
    lines.push('    latestPayloadJson += ",\\"prepocess_ms\\":";');
    lines.push('    latestPayloadJson += String(AI.perf().prepocess);');
    lines.push('    latestPayloadJson += ",\\"infer_ms\\":";');
    lines.push('    latestPayloadJson += String(AI.perf().inference);');
    lines.push('    latestPayloadJson += ",\\"postprocess_ms\\":";');
    lines.push('    latestPayloadJson += String(AI.perf().postprocess);');
    lines.push('    latestPayloadJson += ",\\"tscore\\":";');
    lines.push('    latestPayloadJson += String(liveConfMin);');
    lines.push('    latestPayloadJson += ",\\"tiou\\":";');
    lines.push('    latestPayloadJson += String(liveIouNms);');
    lines.push('    latestPayloadJson += ",\\"image\\":\\"";');
    if (includeImage) {
      lines.push('    latestPayloadJson += AI.last_image();');
    }
    lines.push('    latestPayloadJson += "\\"}";');
  }

  if (serialNode) {
    const includePerf = Boolean(serialNode.data.params.includePerf ?? true);
    lines.push(`    // @node ${serialNode.id}`);
    if (serialIntervalMs > 0) {
      lines.push('    if (millis() - lastSerialLogMs >= SERIAL_LOG_INTERVAL_MS) {');
      lines.push('      lastSerialLogMs = millis();');
    } else {
      lines.push('    {');
    }
    lines.push('      String outJson = "{";');
    if (includePerf) {
      lines.push('      outJson += "\\"prepocess_ms\\":" + String(AI.perf().prepocess) + ",\\"infer_ms\\":" + String(AI.perf().inference) + ",\\"postprocess_ms\\":" + String(AI.perf().postprocess) + ",";');
    }
    if (counterNode) {
      lines.push('      outJson += "\\"count_in\\":" + String(totalCountIn) + ",\\"count_out\\":" + String(totalCountOut) + ",\\"active_tracks\\":" + String(activeTrackedCount) + ",";');
    }
    if (roiNode) {
      lines.push('      outJson += "\\"roi_triggered\\":" + String(roiTriggered ? "true" : "false") + ",";');
    }
    if (enableTracker) {
      lines.push('      outJson += "\\"tracks\\":" + tracksJson + ",";');
    }
    if (aiNode?.data.kind === 'image_classification') {
      lines.push('      outJson += "\\"classes\\":" + classesJson + ",";');
    }
    lines.push('      outJson += "\\"detections\\":" + boxesJson + "}";');
    lines.push('      Serial.println(outJson);');
    lines.push('    }');
  }

  if (webhookNode) {
    const hookMinScore = safeInt(webhookNode.data.params.minScore ?? confMin, confMin, 0, 100);
    const hookMethod = String(webhookNode.data.params.method ?? 'POST').toUpperCase() === 'PUT' ? 'PUT' : 'POST';
    const hookTriggerOn = String(webhookNode.data.params.triggerOn ?? 'auto');
    lines.push(`    // @node ${webhookNode.id}`);
    lines.push('    bool hookCondition = false;');
    if (hookTriggerOn === 'crossing' && counterNode) {
      lines.push('    hookCondition = lineCrossEvent;');
    } else if (hookTriggerOn === 'roi' && roiNode) {
      lines.push('    hookCondition = roiTriggered;');
    } else if (hookTriggerOn === 'detection') {
      if (aiNode?.data.kind === 'image_classification') {
        lines.push(`    for (int i = 0; i < (int)AI.classes().size(); i++) if ((int)AI.classes()[i].score >= ${hookMinScore}) hookCondition = true;`);
      } else {
        lines.push(`    for (const auto& d : dets) if (d.score >= ${hookMinScore}) hookCondition = true;`);
      }
      if (debounceNode) lines.push('    hookCondition = hookCondition && debouncedActive;');
    } else if (counterNode && !roiNode) {
      lines.push('    hookCondition = lineCrossEvent;');
    } else if (aiNode?.data.kind === 'image_classification') {
      lines.push(`    for (int i = 0; i < (int)AI.classes().size(); i++) if ((int)AI.classes()[i].score >= ${hookMinScore}) hookCondition = true;`);
      if (debounceNode) lines.push('    hookCondition = hookCondition && debouncedActive;');
    } else {
      lines.push(`    for (const auto& d : dets) if (d.score >= ${hookMinScore}) hookCondition = true;`);
      if (debounceNode) lines.push('    hookCondition = hookCondition && debouncedActive;');
      if (roiNode) lines.push('    hookCondition = hookCondition && roiTriggered;');
    }
    lines.push('    if (hookCondition && WiFi.status() == WL_CONNECTED && (millis() - lastWebhookMs >= WEBHOOK_COOLDOWN_MS)) {');
    lines.push('      lastWebhookMs = millis();');
    lines.push('      HTTPClient http;');
    lines.push('      http.setTimeout(WEBHOOK_TIMEOUT_MS);');
    lines.push('      http.begin(WEBHOOK_URL);');
    lines.push('      http.addHeader("Content-Type", "application/json");');
    lines.push('      if (WEBHOOK_AUTH_HEADER[0] != \'\\0\') http.addHeader("Authorization", WEBHOOK_AUTH_HEADER);');
    lines.push(
      `      String hookBody = "{\\"infer_ms\\":" + String(AI.perf().inference)${
        counterNode ? ' + ",\\"count_in\\":" + String(totalCountIn) + ",\\"count_out\\":" + String(totalCountOut)' : ''
      }${roiNode ? ' + ",\\"roi_triggered\\":" + String(roiTriggered ? "true" : "false")' : ''}${
        aiNode?.data.kind === 'image_classification' ? ' + ",\\"classes\\":" + classesJson' : ''
      } + ",\\"detections\\":" + boxesJson + "}";`,
    );
    lines.push(`      http.${hookMethod}(hookBody);`);
    lines.push('      http.end();');
    lines.push('    }');
  }

  lines.push('  }');
  lines.push('}');
  lines.push('');

  return lines.join('\n');
}
