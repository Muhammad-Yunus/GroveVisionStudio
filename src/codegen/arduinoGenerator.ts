import type {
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
    description: 'MIPI CSI-2 sensor connected to Grove Vision AI Module V2',
    defaultParams: {
      resolution: '240x240',
      fps: 30,
      pixelFormat: 'JPEG_BASE64',
    },
  },

  // ================= AI & EDGE ML =================
  {
    kind: 'yolo_swift_detector',
    title: 'YOLO-Swift Object Detector',
    category: 'ai-ml',
    description: 'Ethos-U55 Vela INT8 object detection (AI.boxes())',
    defaultParams: {
      modelFile: 'swift_yolo_tiny_int8_vela.tflite',
      targetClass: 'object',
      inputSize: '192x192',
      confidenceMin: 65,
      iouNms: 45,
    },
  },
  {
    kind: 'fomo_detector',
    title: 'FOMO Centroid Detector',
    category: 'ai-ml',
    description: 'MobileNetV2 FOMO fast object centroids (AI.boxes())',
    defaultParams: {
      modelFile: 'fomo_mobilenetv2_int8_vela.tflite',
      targetClass: 'object',
      inputSize: '96x96',
      confidenceMin: 60,
    },
  },
  {
    kind: 'pose_estimation',
    title: 'Pose / Point Estimation',
    category: 'ai-ml',
    description: 'Landmark / point inference via SSCMA (AI.points() + AI.boxes())',
    defaultParams: {
      modelFile: 'yolo_pose_192_int8_vela.tflite',
      confidenceMin: 60,
      drawSkeleton: true,
    },
  },
  {
    kind: 'image_classification',
    title: 'Image Classification',
    category: 'ai-ml',
    description: 'MobileNetV2 / EfficientNet-Lite INT8 classifier (AI.classes())',
    defaultParams: {
      modelFile: 'cls_mobilenet_int8_vela.tflite',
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
      ssid: 'Grove_Studio_AP',
      password: '12345678',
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
      ssid: 'Grove_Studio_AP',
      port: 80,
      route: '/api/stream',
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
    },
  },
  {
    kind: 'pwm_servo_tracker',
    title: 'PWM Servo Pan Tracker',
    category: 'outputs',
    description: 'Aim 50Hz LEDC pan servo toward primary tracked object centroid X',
    defaultParams: {
      gpioPin: 2,
      minAngle: 20,
      maxAngle: 160,
      deadbandPx: 14,
      stepGain: 0.28,
    },
  },
  {
    kind: 'buzzer_led_alert',
    title: 'LED / Buzzer Alert',
    category: 'outputs',
    description: 'Drive buzzer tone() or status LED on detection, line crossing, or ROI dwell',
    defaultParams: {
      gpioPin: 4,
      useTone: false,
      freqHz: 2400,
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
    },
  },
  {
    kind: 'serial_telemetry_bridge',
    title: 'USB Serial Telemetry (JSON)',
    category: 'outputs',
    description: 'Emit structured inference, tracks & counter JSON telemetry over XIAO USB Serial',
    defaultParams: {
      baudRate: 115200,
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
      cooldownMs: 3000,
      minScore: 75,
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
              params: { gpioPin: 4, useTone: false, freqHz: 2400, triggerOn: 'roi' },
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
            data: { ...createNodeDataFromKind('wifi_ap_station'), params: { mode: 'STA', ssid: 'Factory_WiFi', password: 'changeme' } },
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

export function validateExecutionGraph(graph: SerializedGraph): {
  valid: boolean;
  linkCount: number;
  problems: string[];
} {
  const problems: string[] = [];
  const sourceNode = graph.nodes.find((n) => n.data.kind === 'camera_ov5647');
  const modelNode = graph.nodes.find((n) => n.data.category === 'ai-ml');
  const transportNode = graph.nodes.find((n) => n.data.category === 'transport');

  if (!sourceNode) problems.push('Missing input source node (Camera OV5647 Input).');
  if (!modelNode) problems.push('Missing AI / Edge ML inference node (YOLO-Swift, FOMO, or Pose).');
  if (!transportNode) problems.push('Missing SSCMA transport node (UART Client or I2C Client).');

  if (sourceNode && modelNode && transportNode) {
    const adj = new Map<string, string[]>();
    for (const edge of graph.edges) {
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
      claimPin(Number(n.data.params.gpioPin ?? 4), n.data.title);
    } else if (n.data.kind === 'gpio_trigger') {
      claimPin(Number(n.data.params.gpioPin ?? 3), n.data.title);
    } else if (n.data.kind === 'sd_card_logger') {
      claimPin(Number(n.data.params.csPin ?? 21), n.data.title);
      claimPin(7, 'microSD SPI SCK (D8)');
      claimPin(8, 'microSD SPI MISO (D9)');
      claimPin(9, 'microSD SPI MOSI (D10)');
    }
  }
  for (const [pin, owners] of pinOwners.entries()) {
    if (owners.length > 1) {
      problems.push(`GPIO ${pin} conflict between: ${owners.join(' and ')}.`);
    }
  }

  return {
    valid: problems.length === 0,
    linkCount: graph.edges.length,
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

  const ssid = escapeCppString(
    String(webNode?.data.params.ssid ?? wifiNode?.data.params.ssid ?? hardware.wifiSsid ?? 'Grove_Studio_AP'),
  );
  const wifiPass = escapeCppString(
    String(wifiNode?.data.params.password ?? hardware.wifiPassword ?? '12345678'),
  );
  const wifiMode = String(wifiNode?.data.params.mode ?? hardware.wifiMode ?? 'AP');
  const port = safeInt(webNode?.data.params.port ?? hardware.webServerPort ?? 80, 80, 1, 65535);
  const streamRouteRaw = String(webNode?.data.params.route ?? '/api/stream').trim() || '/api/stream';
  const streamRoute = escapeCppString(streamRouteRaw.startsWith('/') ? streamRouteRaw : `/${streamRouteRaw}`);

  const modelFile = String(aiNode?.data.params.modelFile ?? hardware.selectedModelName);
  const confMin = safeInt(filterNode?.data.params.minScore ?? aiNode?.data.params.confidenceMin ?? 65, 65, 0, 100);
  const gpioMinScore = safeInt(gpioNode?.data.params.minScore ?? confMin, confMin, 0, 100);
  const serialBaud = safeInt(serialNode?.data.params.baudRate ?? 115200, 115200, 9600, 2000000);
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

  const lines: string[] = [
    '// Generated deterministically by Grove Vision Studio',
    `// Target Board: Seeed Studio XIAO ESP32S3 + Grove Vision AI Module V2 (${frameW}x${frameH})`,
    `// Active Vela Model: ${modelFile}`,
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
  lines.push('SSCMA AI;');

  lines.push('');
  lines.push('struct DetectedObj {');
  lines.push('  int x;');
  lines.push('  int y;');
  lines.push('  int w;');
  lines.push('  int h;');
  lines.push('  int score;');
  lines.push('  int target;');
  lines.push('};');

  if (!useI2c) {
    lines.push(`// @node ${uartNode?.id ?? 'transport_uart'}`);
    lines.push('HardwareSerial GroveSerial(1);');
  }

  if (enableTracker) {
    lines.push(`// @node ${trackerNode?.id ?? counterNode?.id ?? 'tracker'}`);
    lines.push(`static const int MAX_TRACKS = ${maxTracks};`);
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
    lines.push(`// @node ${servoNode.id}`);
    lines.push(`const int SERVO_PIN = ${safeInt(servoNode.data.params.gpioPin ?? 2, 2, 0, 48)};`);
    lines.push(`const int SERVO_MIN_DEG = ${safeInt(servoNode.data.params.minAngle ?? 20, 20, 0, 180)};`);
    lines.push(`const int SERVO_MAX_DEG = ${safeInt(servoNode.data.params.maxAngle ?? 160, 160, 0, 180)};`);
    lines.push(`const int SERVO_DEADBAND_PX = ${safeInt(servoNode.data.params.deadbandPx ?? 14, 14, 0, 240)};`);
    lines.push(`const float SERVO_STEP_GAIN = ${safeFloat(servoNode.data.params.stepGain ?? 0.28, 0.28, 0.01, 5.0).toFixed(3)}f;`);
    lines.push('float currentServoDeg = 90.0f;');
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
    lines.push(`const int ALERT_PIN = ${safeInt(alertNode.data.params.gpioPin ?? 4, 4, 0, 48)};`);
    lines.push(`const bool ALERT_USE_TONE = ${Boolean(alertNode.data.params.useTone ?? false) ? 'true' : 'false'};`);
    lines.push(`const int ALERT_FREQ_HZ = ${safeInt(alertNode.data.params.freqHz ?? 2400, 2400, 50, 20000)};`);
    lines.push('unsigned long alertOffAtMs = 0;');
  }

  if (gpioNode) {
    lines.push(`// @node ${gpioNode.id}`);
    lines.push(`const int TRIGGER_PIN = ${safeInt(gpioNode.data.params.gpioPin ?? 3, 3, 0, 48)};`);
  }

  if (sdNode) {
    lines.push(`// @node ${sdNode.id}`);
    lines.push(`const int SD_CS_PIN = ${safeInt(sdNode.data.params.csPin ?? 21, 21, 0, 48)};`);
    lines.push(`const char* SD_LOG_PATH = "${escapeCppString(String(sdNode.data.params.filePath ?? '/detections.csv'))}";`);
    lines.push(`const unsigned long SD_LOG_INTERVAL_MS = ${safeInt(sdNode.data.params.logIntervalMs ?? 1000, 1000, 50, 3600000)};`);
    lines.push('bool sdReady = false;');
    lines.push('unsigned long lastSdLogMs = 0;');
  }

  if (webhookNode) {
    lines.push(`// @node ${webhookNode.id}`);
    lines.push(`const char* WEBHOOK_URL = "${escapeCppString(String(webhookNode.data.params.url ?? ''))}";`);
    lines.push('unsigned long lastWebhookMs = 0;');
    lines.push(`const unsigned long WEBHOOK_COOLDOWN_MS = ${safeInt(webhookNode.data.params.cooldownMs ?? 3000, 3000, 100, 3600000)};`);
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
    lines.push(`  // @node ${gpioNode.id}`);
    lines.push('  pinMode(TRIGGER_PIN, OUTPUT);');
    lines.push('  digitalWrite(TRIGGER_PIN, LOW);');
  }

  if (alertNode) {
    lines.push(`  // @node ${alertNode.id}`);
    lines.push('  pinMode(ALERT_PIN, OUTPUT);');
    lines.push('  digitalWrite(ALERT_PIN, LOW);');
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
    lines.push(`  // @node ${sdNode.id}`);
    lines.push('  sdReady = SD.begin(SD_CS_PIN);');
    lines.push('  if (sdReady && !SD.exists(SD_LOG_PATH)) {');
    lines.push('    File f = SD.open(SD_LOG_PATH, FILE_WRITE);');
    lines.push('    if (f) { f.println("millis,detections,count_in,count_out,roi_triggered,top_class,top_score,top_x,top_y"); f.close(); }');
    lines.push('  }');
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
    lines.push('  GroveSerial.setRxBufferSize(16384);');
    lines.push(`  GroveSerial.begin(${baudRate}, SERIAL_8N1, ${rxPin}, ${txPin});`);
    lines.push(`  while (!AI.begin(&GroveSerial, -1, ${baudRate})) {`);
    lines.push('    Serial.println("[SSCMA] Waiting for Grove Vision V2 over UART...");');
    lines.push('    delay(500);');
    lines.push('  }');
  }

  if (enableWeb || wifiNode || webhookNode || mdnsNode) {
    lines.push(`  // @node ${wifiNode?.id ?? webNode?.id ?? webhookNode?.id ?? 'wifi'}`);
    if (wifiMode === 'STA') {
      lines.push('  WiFi.mode(WIFI_STA);');
      lines.push(`  WiFi.begin("${ssid}", "${wifiPass}");`);
      lines.push('  unsigned long wifiWaitStart = millis();');
      lines.push('  while (WiFi.status() != WL_CONNECTED && millis() - wifiWaitStart < 10000) {');
      lines.push('    delay(250);');
      lines.push('  }');
      lines.push('  Serial.print("[WiFi STA] IP: ");');
      lines.push('  Serial.println(WiFi.localIP());');
    } else {
      lines.push('  WiFi.mode(WIFI_AP);');
      lines.push(`  WiFi.softAP("${ssid}", "${wifiPass}");`);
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
    lines.push('    server.sendHeader("Access-Control-Allow-Origin", "*");');
    lines.push('    server.send(200, "application/json", latestPayloadJson);');
    lines.push('  });');
    lines.push('  server.on("/api/counts", HTTP_GET, []() {');
    lines.push('    server.sendHeader("Access-Control-Allow-Origin", "*");');
    lines.push('    server.send(200, "application/json", latestCountsJson);');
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
    const dashboardHtml =
      `<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>XIAO ESP32S3 Vision Preview</title></head><body style='margin:0;padding:16px;font-family:Segoe UI,sans-serif;background:#faf9f8;color:#201f1e'><h3 style='margin:0 0 8px'>Grove Vision V2 + XIAO ESP32S3 Live Preview</h3><div id='hud' style='font:600 13px monospace;margin-bottom:8px;color:#0078d4'>Waiting for stream...</div><canvas id='c' width='${frameW}' height='${frameH}' style='width:360px;height:360px;background:#fff;border:1px solid #d2d0ce;border-radius:6px'></canvas><script>const cv=document.getElementById('c'),cx=cv.getContext('2d'),hud=document.getElementById('hud'),img=new Image();const ROI=${roiJsCfg},LINE=${lineJsCfg},D_BOX=${drawBoxes},D_SKEL=${drawSkeleton},D_ID=${drawTrackIds},D_TR=${drawTrails},D_LN=${drawTripwire},D_ROI=${drawRoiZone},LW=${strokeWidth};const PL=[[5,6],[5,7],[7,9],[6,8],[8,10],[5,11],[6,12],[11,12],[11,13],[13,15],[12,14],[14,16]];img.onload=()=>{cx.drawImage(img,0,0,cv.width,cv.height);draw();};let lastData=null;function draw(){if(!lastData)return;if(D_ROI&&ROI){cx.fillStyle=lastData.roi?'rgba(209,52,56,0.18)':'rgba(0,120,212,0.10)';cx.fillRect(ROI.x,ROI.y,ROI.w,ROI.h);cx.strokeStyle=lastData.roi?'#d13438':'#0078d4';cx.lineWidth=1.5;cx.strokeRect(ROI.x,ROI.y,ROI.w,ROI.h);}if(D_LN&&LINE){cx.strokeStyle='#ffb900';cx.lineWidth=2;cx.setLineDash([5,4]);cx.beginPath();if(LINE.vert){cx.moveTo(LINE.pos,0);cx.lineTo(LINE.pos,cv.height);}else{cx.moveTo(0,LINE.pos);cx.lineTo(cv.width,LINE.pos);}cx.stroke();cx.setLineDash([]);}if(D_BOX){(lastData.boxes||[]).forEach(b=>{cx.strokeStyle='#0078d4';cx.lineWidth=LW;cx.strokeRect(b.x-b.w/2,b.y-b.h/2,b.w,b.h);cx.fillStyle='#0078d4';cx.fillRect(b.x-b.w/2,Math.max(0,b.y-b.h/2-14),68,14);cx.fillStyle='#fff';cx.font='bold 10px monospace';cx.fillText('C'+b.target+' '+b.score+'%',b.x-b.w/2+3,Math.max(10,b.y-b.h/2-3));});(lastData.points||[]).forEach(pt=>{cx.beginPath();cx.arc(pt.x,pt.y,3.5,0,Math.PI*2);cx.fillStyle='#008272';cx.fill();});if(D_SKEL){(lastData.keypoints||[]).forEach(kp=>{PL.forEach(([a,b])=>{const p=kp[a],q=kp[b];if(p&&q){cx.beginPath();cx.moveTo(p[0],p[1]);cx.lineTo(q[0],q[1]);cx.strokeStyle='#10b981';cx.lineWidth=1.5;cx.stroke();}});kp.forEach(p=>{cx.beginPath();cx.arc(p[0],p[1],2.5,0,Math.PI*2);cx.fillStyle='#0078d4';cx.fill();});});}(lastData.classes||[]).slice(0,3).forEach((cl,idx)=>{cx.fillStyle='#8764b8';cx.fillRect(6,cv.height-22-idx*18,120,16);cx.fillStyle='#fff';cx.font='bold 10px monospace';cx.fillText('C'+cl.target+': '+cl.score+'%',10,cv.height-10-idx*18);});}(lastData.tracks||[]).forEach(t=>{if(D_TR&&t.trail&&t.trail.length>1){cx.strokeStyle='#107c10';cx.lineWidth=1.5;cx.beginPath();t.trail.forEach((p,i)=>i?cx.lineTo(p[0],p[1]):cx.moveTo(p[0],p[1]));cx.stroke();}if(D_ID){cx.fillStyle='#107c10';cx.fillRect(t.x-14,Math.min(cv.height-14,t.y+4),30,13);cx.fillStyle='#fff';cx.font='bold 10px monospace';cx.fillText('#'+t.id,t.x-11,Math.min(cv.height-4,t.y+14));}});}setInterval(async()=>{try{const r=await fetch('${streamRoute}');lastData=await r.json();const c=lastData.counts||{};const cl=(lastData.classes||[])[0];hud.textContent='NPU:'+(lastData.infer_ms||0)+'ms | Det:'+(lastData.boxes||[]).length+(cl?' | Top C'+cl.target+':'+cl.score+'%':'')+(c.in!==undefined?' | IN:'+c.in+' OUT:'+c.out+' Active:'+c.active:'');if(lastData.image){img.src='data:image/jpeg;base64,'+lastData.image;}else{cx.clearRect(0,0,cv.width,cv.height);draw();}}catch(e){}},160);</script></body></html>`;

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

  lines.push(`  // @node ${aiNode?.id ?? camNode?.id ?? 'ai_invoke'}`);
  lines.push(`  if (!AI.invoke(1, false, ${includeImage ? 'true' : 'false'})) {`);
  lines.push('    std::vector<DetectedObj> dets;');

  if (aiNode?.data.kind === 'pose_estimation') {
    lines.push('    for (int i = 0; i < (int)AI.keypoints().size(); i++) {');
    lines.push('      auto &kp = AI.keypoints()[i];');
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
    lines.push(`        if (${targetClsId} >= 0 && d.target != ${targetClsId}) continue;`);
    lines.push(`        if (d.score < ${confMin}) continue;`);
    lines.push('        kept.push_back(d);');
    lines.push('      }');
    lines.push('      std::sort(kept.begin(), kept.end(), [](const DetectedObj& a, const DetectedObj& b) { return a.score > b.score; });');
    lines.push(`      if ((int)kept.size() > ${maxDets}) kept.resize(${maxDets});`);
    lines.push('      dets.swap(kept);');
    lines.push('    }');
  } else {
    lines.push('    {');
    lines.push('      std::vector<DetectedObj> kept;');
    lines.push(`      for (const auto& d : dets) if (d.score >= ${confMin}) kept.push_back(d);`);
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
    lines.push('      classesJson += "{\\"target\\":" + String((int)cls.target) + ",\\"score\\":" + String((int)cls.score) + "}";');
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
  lines.push('      boxesJson += "{\\"x\\":" + String(d.x) + ",\\"y\\":" + String(d.y) + ",\\"w\\":" + String(d.w) + ",\\"h\\":" + String(d.h) + ",\\"score\\":" + String(d.score) + ",\\"target\\":" + String(d.target) + "}";');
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
    lines.push('        currentServoDeg = constrain(currentServoDeg - errPx * SERVO_STEP_GAIN * 0.25f, (float)SERVO_MIN_DEG, (float)SERVO_MAX_DEG);');
    lines.push('        writeServoAngle(currentServoDeg);');
    lines.push('      }');
    lines.push('    }');
  }

  if (gpioNode) {
    const activeHigh = Boolean(gpioNode.data.params.activeHigh ?? true);
    lines.push(`    // @node ${gpioNode.id}`);
    lines.push(
      `    digitalWrite(TRIGGER_PIN, gpioMatch ? ${activeHigh ? 'HIGH' : 'LOW'} : ${
        activeHigh ? 'LOW' : 'HIGH'
      });`,
    );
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
      lines.push('      digitalWrite(ALERT_PIN, HIGH);');
      lines.push('      alertOffAtMs = millis() + 120;');
      lines.push('    } else if (alertOffAtMs > 0 && alertOffAtMs <= millis()) {');
      lines.push('      digitalWrite(ALERT_PIN, LOW);');
      lines.push('      alertOffAtMs = 0;');
      lines.push('    }');
    } else {
      lines.push('      if (ALERT_USE_TONE) tone(ALERT_PIN, ALERT_FREQ_HZ, 120);');
      lines.push('      else digitalWrite(ALERT_PIN, HIGH);');
      lines.push('    } else if (!ALERT_USE_TONE) {');
      lines.push('      digitalWrite(ALERT_PIN, LOW);');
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
      lines.push(
        `        f.printf("%lu,%u,%lu,%lu,%d,%d,%d,0,0\\n", millis(), (unsigned)AI.classes().size(), ${
          counterNode ? 'totalCountIn' : '0UL'
        }, ${counterNode ? 'totalCountOut' : '0UL'}, ${roiNode ? '(roiTriggered ? 1 : 0)' : '0'}, topCls, topScr);`,
      );
    } else {
      lines.push(
        `        int tCls = dets.empty() ? -1 : dets[0].target; int tScr = dets.empty() ? 0 : dets[0].score; int tX = dets.empty() ? 0 : dets[0].x; int tY = dets.empty() ? 0 : dets[0].y;`,
      );
      lines.push(
        `        f.printf("%lu,%u,%lu,%lu,%d,%d,%d,%d,%d\\n", millis(), (unsigned)dets.size(), ${
          counterNode ? 'totalCountIn' : '0UL'
        }, ${counterNode ? 'totalCountOut' : '0UL'}, ${roiNode ? '(roiTriggered ? 1 : 0)' : '0'}, tCls, tScr, tX, tY);`,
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
    lines.push('    latestPayloadJson += ",\\"image\\":\\"";');
    if (includeImage) {
      lines.push('    latestPayloadJson += AI.last_image();');
    }
    lines.push('    latestPayloadJson += "\\"}";');
  }

  if (serialNode) {
    const includePerf = Boolean(serialNode.data.params.includePerf ?? true);
    lines.push(`    // @node ${serialNode.id}`);
    lines.push('    {');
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
    lines.push(`    // @node ${webhookNode.id}`);
    lines.push('    bool hookCondition = false;');
    if (counterNode && !roiNode) {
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
    lines.push('      http.setTimeout(1500);');
    lines.push('      http.begin(WEBHOOK_URL);');
    lines.push('      http.addHeader("Content-Type", "application/json");');
    lines.push(
      `      String hookBody = "{\\"infer_ms\\":" + String(AI.perf().inference)${
        counterNode ? ' + ",\\"count_in\\":" + String(totalCountIn) + ",\\"count_out\\":" + String(totalCountOut)' : ''
      }${roiNode ? ' + ",\\"roi_triggered\\":" + String(roiTriggered ? "true" : "false")' : ''}${
        aiNode?.data.kind === 'image_classification' ? ' + ",\\"classes\\":" + classesJson' : ''
      } + ",\\"detections\\":" + boxesJson + "}";`,
    );
    lines.push('      http.POST(hookBody);');
    lines.push('      http.end();');
    lines.push('    }');
  }

  lines.push('  }');
  lines.push('}');
  lines.push('');

  return lines.join('\n');
}
