import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FluentProvider, createLightTheme, type BrandVariants } from '@fluentui/react-components';
import JSZip from 'jszip';
import {
  Cpu,
  GitBranch,
  Columns2,
  Code2,
  BrainCircuit,
  Save,
  Sparkles,
  Rocket,
  Play,
  Square,
  X,
  Copy,
  Check,
  Download,
} from 'lucide-react';
import { DeviceDigitalTwin } from './components/DeviceDigitalTwin';
import { NodeFlowEditor } from './components/NodeFlowEditor';
import { CodeEditorPane } from './components/CodeEditorPane';
import { TrainMlWorkspace } from './components/TrainMlWorkspace';
import { RightDebugPane } from './components/RightDebugPane';
import { BottomConsole } from './components/BottomConsole';
import { AiAssistantDrawer } from './components/AiAssistantDrawer';
import {
  PRESET_NAMES,
  createNodeDataFromKind,
  generateArduinoSketch,
  getPresetGraph,
  validateExecutionGraph,
} from './codegen/arduinoGenerator';
import { EspSerialMonitor, SscmaSerialClient } from './hardware/sscmaSerial';
import { flashTfliteViaXmodem } from './hardware/xmodemFlasher';
import { flashXiaoEsp32S3, type EspBinaryPart } from './hardware/espFlasher';
import type {
  ConsoleLogEntry,
  ConsoleTabId,
  DatasetRecord,
  EnvironmentCapabilities,
  FirmwareBuildRecord,
  HardwareConfig,
  LineEnding,
  ProjectRecord,
  SerializedGraph,
  SscmaInferencePayload,
  TrainingHyperparams,
  TrainingJobRecord,
  WorkbenchMode,
} from './types/studio';

const fluentBlueRamp: BrandVariants = {
  10: '#020305',
  20: '#111723',
  30: '#16263D',
  40: '#193253',
  50: '#1B3F6A',
  60: '#1B4C82',
  70: '#18599B',
  80: '#0078D4',
  90: '#106EBE',
  100: '#2B88D8',
  110: '#4AA0E4',
  120: '#6BB5ED',
  130: '#8EC9F4',
  140: '#B1DCF9',
  150: '#D4EDFD',
  160: '#EFF6FC',
};

const groveFluentTheme = createLightTheme(fluentBlueRamp);

const DEFAULT_PROJECT_ID = 'proj_grove_vision_default';
const DEFAULT_DATASET_ID = 'ds_grove_vision_default';

function nowTime(): string {
  return new Date().toTimeString().slice(0, 8);
}

export default function App() {
  const initialPreset = useMemo(() => getPresetGraph('YOLO-Swift'), []);
  const [mode, setMode] = useState<WorkbenchMode>('split');
  const [preset, setPreset] = useState<string>('YOLO-Swift');
  const [projectName, setProjectName] = useState<string>('Grove Vision Studio Project');
  const [hardwareConfig, setHardwareConfig] = useState<HardwareConfig>(initialPreset.hardwareConfig);
  const [graph, setGraph] = useState<SerializedGraph>(initialPreset.graph);
  const [inoCode, setInoCode] = useState<string>(() =>
    generateArduinoSketch(initialPreset.graph, initialPreset.hardwareConfig),
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedPin, setSelectedPin] = useState<string | null>('D6_TX');

  // Backend Capabilities & Persistence
  const [capabilities, setCapabilities] = useState<EnvironmentCapabilities | null>(null);
  const [savingProject, setSavingProject] = useState(false);

  // Dataset & ML Training
  const [dataset, setDataset] = useState<DatasetRecord>({
    id: DEFAULT_DATASET_ID,
    projectId: DEFAULT_PROJECT_ID,
    name: 'YOLO-Swift Custom Dataset',
    classNames: ['Person', 'Object'],
    createdAt: new Date().toISOString(),
    samples: [],
  });
  const [activeTrainingJob, setActiveTrainingJob] = useState<TrainingJobRecord | null>(null);

  // Firmware Build & Flash
  const [isCompiling, setIsCompiling] = useState(false);
  const [isFlashingXiao, setIsFlashingXiao] = useState(false);
  const isFlashingXiaoRef = useRef(false);
  const isFlashingGroveRef = useRef(false);
  const [latestBuild, setLatestBuild] = useState<FirmwareBuildRecord | null>(null);
  const [xmodemProgress, setXmodemProgress] = useState({
    active: false,
    percent: 0,
    label: '',
  });

  // WebSerial Hardware State
  const [groveConnected, setGroveConnected] = useState(false);
  const [xiaoConnected, setXiaoConnected] = useState(false);
  const [isInvoking, setIsInvoking] = useState(false);
  const [latestPayload, setLatestPayload] = useState<SscmaInferencePayload | null>(null);

  // Console Logs
  const [consoleTab, setConsoleTab] = useState<ConsoleTabId>('system');
  const [logs, setLogs] = useState<ConsoleLogEntry[]>([
    {
      id: 'boot_1',
      tab: 'system',
      timestamp: nowTime(),
      level: 'info',
      message: 'Grove Vision Studio initialized for Himax HX6538 (Ethos-U55) + XIAO ESP32S3.',
    },
  ]);

  // Menus & Drawers
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [colabModalOpen, setColabModalOpen] = useState(false);
  const [copiedColabCmd, setCopiedColabCmd] = useState(false);

  const appendLog = useCallback(
    (tab: ConsoleTabId, message: string, level: ConsoleLogEntry['level'] = 'info') => {
      setLogs((prev) => [
        ...prev.slice(-400),
        {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          tab,
          timestamp: nowTime(),
          level,
          message,
        },
      ]);
    },
    [],
  );

  // WebSerial & SSE Clients (persisted in refs)
  const sscmaRef = useRef<SscmaSerialClient | null>(null);
  const espMonitorRef = useRef<EspSerialMonitor | null>(null);
  const buildEsRef = useRef<EventSource | null>(null);
  const trainEsRef = useRef<EventSource | null>(null);

  if (!sscmaRef.current) {
    sscmaRef.current = new SscmaSerialClient({
      onLog: (msg, lvl = 'info') => appendLog('serial', msg, lvl),
      onInference: (payload) => {
        setLatestPayload(payload);
      },
      onDisconnect: () => {
        setGroveConnected(false);
        setIsInvoking(false);
        appendLog('serial', 'Grove Vision AI V2 disconnected.', 'warn');
      },
    });
  }

  if (!espMonitorRef.current) {
    espMonitorRef.current = new EspSerialMonitor({
      onLog: (msg, lvl = 'info') => appendLog('serial', msg, lvl),
      onDisconnect: () => {
        setXiaoConnected(false);
        appendLog('serial', 'XIAO ESP32S3 disconnected.', 'warn');
      },
    });
  }

  const refreshDataset = useCallback(async (): Promise<boolean> => {
    try {
      const resp = await fetch(`/api/projects/${DEFAULT_PROJECT_ID}/datasets`);
      if (!resp.ok) return false;
      const data = (await resp.json()) as { datasets: DatasetRecord[] };
      if (data.datasets.length > 0) {
        setDataset(data.datasets[0]);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, []);

  // Boot: load capabilities, persisted project, dataset, and latest job/build
  useEffect(() => {
    const boot = async () => {
      try {
        const healthResp = await fetch('/api/health');
        if (healthResp.ok) {
          const h = (await healthResp.json()) as { capabilities: EnvironmentCapabilities };
          setCapabilities(h.capabilities);
          appendLog(
            'system',
            `Backend ready · SQLite (Drizzle): ${
              h.capabilities.sqliteConnected ? 'Connected' : 'Error'
            } · Project Folder Storage: ${
              h.capabilities.storageReady ? `Ready (${h.capabilities.projectsRoot})` : 'Unavailable'
            }`,
            'info',
          );
        }

        const projResp = await fetch(`/api/projects/${DEFAULT_PROJECT_ID}`);
        if (projResp.ok) {
          const pData = (await projResp.json()) as { project: ProjectRecord };
          setProjectName(pData.project.name);
          setPreset(pData.project.preset);
          setHardwareConfig(pData.project.hardwareConfig);
          setGraph(pData.project.nodeGraph);
          setInoCode(pData.project.generatedIno);
        } else {
          // Initialize default project in persistence
          await fetch(`/api/projects/${DEFAULT_PROJECT_ID}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: 'Grove Vision Studio Project',
              preset: 'YOLO-Swift',
              hardwareConfig: initialPreset.hardwareConfig,
              nodeGraph: initialPreset.graph,
              generatedIno: generateArduinoSketch(
                initialPreset.graph,
                initialPreset.hardwareConfig,
              ),
            }),
          });
        }

        const hasDataset = await refreshDataset();
        if (!hasDataset) {
          await fetch(`/api/datasets/${DEFAULT_DATASET_ID}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              projectId: DEFAULT_PROJECT_ID,
              name: 'YOLO-Swift Custom Dataset',
              classNames: ['Person', 'Object'],
            }),
          });
          await refreshDataset();
        }

        const jobsResp = await fetch(`/api/projects/${DEFAULT_PROJECT_ID}/training-jobs`);
        if (jobsResp.ok) {
          const jData = (await jobsResp.json()) as { jobs: TrainingJobRecord[] };
          if (jData.jobs.length > 0) setActiveTrainingJob(jData.jobs[0]);
        }

        const buildsResp = await fetch(`/api/projects/${DEFAULT_PROJECT_ID}/builds`);
        if (buildsResp.ok) {
          const bData = (await buildsResp.json()) as { builds: FirmwareBuildRecord[] };
          if (bData.builds.length > 0) setLatestBuild(bData.builds[0]);
        }
      } catch {
        // ignore transient boot error
      }
    };
    void boot();
  }, [appendLog, initialPreset, refreshDataset]);

  // 1:1 Bidirectional Sync: Graph -> .ino (and transport bus sync)
  const syncTransportFromGraph = useCallback(
    (nextGraph: SerializedGraph, curConfig: HardwareConfig): HardwareConfig => {
      const hasUart = nextGraph.nodes.some((n) => n.data.kind === 'sscma_uart_client');
      const hasI2c = nextGraph.nodes.some((n) => n.data.kind === 'sscma_i2c_client');
      const nextTransport = !hasUart && hasI2c ? 'i2c' : hasUart ? 'uart' : curConfig.transport;
      return nextTransport !== curConfig.transport
        ? { ...curConfig, transport: nextTransport }
        : curConfig;
    },
    [],
  );

  const handleGraphChange = (nextGraph: SerializedGraph) => {
    const syncedConfig = syncTransportFromGraph(nextGraph, hardwareConfig);
    if (syncedConfig !== hardwareConfig) setHardwareConfig(syncedConfig);
    setGraph(nextGraph);
    setInoCode(generateArduinoSketch(nextGraph, syncedConfig));
  };

  const handleUpdateNodeParam = (
    nodeId: string,
    key: string,
    value: string | number | boolean,
  ) => {
    const nextNodes = graph.nodes.map((n) =>
      n.id === nodeId
        ? {
            ...n,
            data: {
              ...n.data,
              params: { ...n.data.params, [key]: value },
            },
          }
        : n,
    );
    const nextGraph = { ...graph, nodes: nextNodes };
    setGraph(nextGraph);
    setInoCode(generateArduinoSketch(nextGraph, hardwareConfig));
  };

  const handleSelectPreset = (nextPreset: string) => {
    setPreset(nextPreset);
    const loaded = getPresetGraph(nextPreset);
    setHardwareConfig(loaded.hardwareConfig);
    setGraph(loaded.graph);
    setInoCode(generateArduinoSketch(loaded.graph, loaded.hardwareConfig));
    setSelectedNodeId(null);
    appendLog('system', `Loaded preset "${nextPreset}" and regenerated Arduino sketch.`, 'info');
  };

  const handleSaveProject = async () => {
    setSavingProject(true);
    try {
      const resp = await fetch(`/api/projects/${DEFAULT_PROJECT_ID}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: projectName,
          preset,
          hardwareConfig,
          nodeGraph: graph,
          generatedIno: inoCode,
        }),
      });
      if (!resp.ok) throw new Error('Failed to save project');
      appendLog('system', 'Project saved to database.', 'success');
    } catch (err) {
      appendLog('system', (err as Error).message, 'error');
    } finally {
      setSavingProject(false);
    }
  };

  const handleToggleTransport = () => {
    const nextTransport = hardwareConfig.transport === 'uart' ? 'i2c' : 'uart';
    const nextConfig: HardwareConfig = { ...hardwareConfig, transport: nextTransport };
    const nextKind = nextTransport === 'i2c' ? 'sscma_i2c_client' : 'sscma_uart_client';
    const oldKind = nextTransport === 'i2c' ? 'sscma_uart_client' : 'sscma_i2c_client';
    const nextNodes = graph.nodes.map((n) =>
      n.data.kind === oldKind ? { ...n, data: createNodeDataFromKind(nextKind) } : n,
    );
    const nextGraph = { ...graph, nodes: nextNodes };
    setHardwareConfig(nextConfig);
    setGraph(nextGraph);
    setInoCode(generateArduinoSketch(nextGraph, nextConfig));
    appendLog(
      'system',
      `Switched Grove Vision V2 ↔ XIAO ESP32S3 transport to ${nextTransport.toUpperCase()}.`,
      'info',
    );
  };

  // WebSerial connections
  const handleConnectGrove = async () => {
    try {
      await sscmaRef.current?.connect(hardwareConfig.baudRate);
      setGroveConnected(true);
      setConsoleTab('serial');
      await sscmaRef.current?.queryDeviceInfo();
    } catch (err) {
      appendLog('serial', (err as Error).message, 'error');
      setConsoleTab('serial');
    }
  };

  const handleDisconnectGrove = async () => {
    await sscmaRef.current?.disconnect();
    setGroveConnected(false);
    setIsInvoking(false);
  };

  const handleConnectXiao = async () => {
    try {
      await espMonitorRef.current?.selectAndConnect(115200);
      setXiaoConnected(true);
      setConsoleTab('serial');
    } catch (err) {
      appendLog('serial', (err as Error).message, 'error');
      setConsoleTab('serial');
    }
  };

  const handleDisconnectXiao = async () => {
    await espMonitorRef.current?.disconnect();
    setXiaoConnected(false);
  };

  const handleRunToggle = async () => {
    if (!groveConnected || !sscmaRef.current) {
      appendLog('serial', 'Connect Grove Vision AI V2 via WebSerial before running inference.', 'warn');
      setConsoleTab('serial');
      return;
    }
    try {
      if (isInvoking) {
        await sscmaRef.current.stopInvoke();
        setIsInvoking(false);
      } else {
        await sscmaRef.current.startContinuousInvoke();
        setIsInvoking(true);
      }
    } catch (err) {
      appendLog('serial', (err as Error).message, 'error');
    }
  };

  const handleSendAtCommand = async (cmd: string, ending: LineEnding) => {
    if (!groveConnected || !sscmaRef.current) {
      appendLog('serial', 'Cannot send AT command: Grove Vision V2 is not connected.', 'warn');
      setConsoleTab('serial');
      return;
    }
    try {
      await sscmaRef.current.sendCommand(cmd, ending);
    } catch (err) {
      appendLog('serial', (err as Error).message, 'error');
    }
  };

  const thresholdTimerRef = useRef<number | null>(null);
  const handleSetScoreThreshold = useCallback((score: number) => {
    if (!sscmaRef.current?.isConnected()) return;
    if (thresholdTimerRef.current) window.clearTimeout(thresholdTimerRef.current);
    thresholdTimerRef.current = window.setTimeout(() => {
      void sscmaRef.current?.setScoreThreshold(score).catch((err: Error) => {
        appendLog('serial', `Failed to set AT+TSCORE: ${err.message}`, 'warn');
      });
    }, 150);
  }, [appendLog]);

  const iouTimerRef = useRef<number | null>(null);
  const handleSetIouThreshold = useCallback((iou: number) => {
    if (!sscmaRef.current?.isConnected()) return;
    if (iouTimerRef.current) window.clearTimeout(iouTimerRef.current);
    iouTimerRef.current = window.setTimeout(() => {
      void sscmaRef.current?.setIouThreshold(iou).catch((err: Error) => {
        appendLog('serial', `Failed to set AT+TIOU: ${err.message}`, 'warn');
      });
    }, 150);
  }, [appendLog]);

  useEffect(() => {
    return () => {
      if (thresholdTimerRef.current) window.clearTimeout(thresholdTimerRef.current);
      if (iouTimerRef.current) window.clearTimeout(iouTimerRef.current);
      buildEsRef.current?.close();
      buildEsRef.current = null;
      trainEsRef.current?.close();
      trainEsRef.current = null;
      void sscmaRef.current?.disconnect();
      void espMonitorRef.current?.disconnect();
    };
  }, []);

  const handleGrabUsbFrame = async (classIdx = 0) => {
    const img = latestPayload?.data?.image;
    if (!img) {
      appendLog(
        'serial',
        'No live USB frame available yet. Connect Grove Vision V2 and run AT+INVOKE first.',
        'warn',
      );
      return;
    }
    const base64Data = img.startsWith('data:') ? img : `data:image/jpeg;base64,${img}`;
    const res = latestPayload?.data?.resolution || [240, 240];
    const boxes = (latestPayload?.data?.boxes || []).map(([cx, cy, bw, bh], idx) => ({
      id: `box_${Date.now()}_${idx}`,
      classId: classIdx,
      className: dataset.classNames[classIdx] || 'object',
      x: cx / res[0],
      y: cy / res[1],
      w: bw / res[0],
      h: bh / res[1],
    }));

    try {
      const resp = await fetch(`/api/datasets/${encodeURIComponent(dataset.id)}/samples`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: DEFAULT_PROJECT_ID,
          filename: `grove_usb_${Date.now()}.jpg`,
          base64Image: base64Data,
          width: res[0],
          height: res[1],
          split: 'train',
          yoloAnnotations: boxes,
        }),
      });
      if (resp.ok) {
        await refreshDataset();
        appendLog('system', 'Captured USB frame and saved to local project dataset folder.', 'success');
      } else {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        appendLog('system', errData.error || 'Failed to save captured USB frame.', 'error');
      }
    } catch (err) {
      appendLog('system', `Failed to save captured USB frame: ${(err as Error).message}`, 'error');
    }
  };

  // Compile Firmware via Backend arduino-cli + SSE
  const compileFirmware = async (flashAfterBuild = false) => {
    if (isCompiling || isFlashingXiaoRef.current) {
      appendLog('build', 'A firmware compile or flash operation is already in progress.', 'warn');
      return;
    }
    buildEsRef.current?.close();
    buildEsRef.current = null;
    setIsCompiling(true);
    setConsoleTab('build');
    appendLog('build', 'Submitting sketch to arduino-cli compiler...', 'info');

    try {
      const resp = await fetch('/api/firmware/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: DEFAULT_PROJECT_ID,
          sourceIno: inoCode,
        }),
      });
      const data = (await resp.json()) as { buildId?: string; channel?: string; error?: string };
      if (!resp.ok || !data.buildId || !data.channel) {
        throw new Error(data.error || 'Compilation request failed');
      }

      const buildId = data.buildId;
      const es = new EventSource(`/api/events/${encodeURIComponent(data.channel)}`);
      buildEsRef.current = es;
      let completed = false;

      es.addEventListener('log', (evt) => {
        const parsed = JSON.parse((evt as MessageEvent).data) as {
          line: string;
          level?: 'info' | 'error' | 'success';
        };
        appendLog('build', parsed.line, parsed.level || 'info');
      });

      es.addEventListener('done', async (evt) => {
        completed = true;
        es.close();
        if (buildEsRef.current === es) buildEsRef.current = null;
        setIsCompiling(false);
        const parsed = JSON.parse((evt as MessageEvent).data) as {
          status: 'succeeded' | 'failed';
          bootloaderKey?: string;
          partitionsKey?: string;
          appBinKey?: string;
        };

        const bResp = await fetch(`/api/firmware/builds/${encodeURIComponent(buildId)}`).catch(() => null);
        if (bResp?.ok) {
          const bData = (await bResp.json()) as { build: FirmwareBuildRecord };
          setLatestBuild(bData.build);
        }

        if (parsed.status === 'succeeded' && flashAfterBuild && parsed.appBinKey) {
          await flashCompiledBuildToXiao({
            bootloaderKey: parsed.bootloaderKey,
            partitionsKey: parsed.partitionsKey,
            appBinKey: parsed.appBinKey,
          });
        }
      });

      es.onerror = async () => {
        if (completed) return;
        es.close();
        if (buildEsRef.current === es) buildEsRef.current = null;
        setIsCompiling(false);
        appendLog('build', 'Build event stream disconnected before completion.', 'error');
        const bResp = await fetch(`/api/firmware/builds/${encodeURIComponent(buildId)}`).catch(() => null);
        if (bResp?.ok) {
          const bData = (await bResp.json()) as { build: FirmwareBuildRecord };
          setLatestBuild(bData.build);
        }
      };
    } catch (err) {
      setIsCompiling(false);
      appendLog('build', (err as Error).message, 'error');
    }
  };

  const flashCompiledBuildToXiao = async (keys: {
    bootloaderKey?: string | null;
    partitionsKey?: string | null;
    appBinKey?: string | null;
  }) => {
    if (isFlashingXiaoRef.current) {
      appendLog('build', 'XIAO ESP32S3 flash is already in progress.', 'warn');
      return;
    }
    if (!keys.appBinKey) {
      appendLog('build', 'No compiled sketch.ino.bin artifact available to flash.', 'warn');
      return;
    }
    isFlashingXiaoRef.current = true;
    setIsFlashingXiao(true);
    try {
      const fetchBin = async (key: string) => {
        const r = await fetch(`/api/storage/object?key=${encodeURIComponent(key)}`);
        if (!r.ok) throw new Error(`Failed to fetch ${key}`);
        return new Uint8Array(await r.arrayBuffer());
      };

      const parts: EspBinaryPart[] = [];
      if (keys.bootloaderKey) {
        parts.push({
          address: 0x0,
          data: await fetchBin(keys.bootloaderKey),
          name: 'bootloader.bin',
        });
      }
      if (keys.partitionsKey) {
        parts.push({
          address: 0x8000,
          data: await fetchBin(keys.partitionsKey),
          name: 'partitions.bin',
        });
      }
      parts.push({
        address: 0x10000,
        data: await fetchBin(keys.appBinKey),
        name: 'sketch.ino.bin',
      });

      if (!espMonitorRef.current) {
        throw new Error('XIAO serial monitor is not initialized.');
      }
      const port = await espMonitorRef.current.releaseForEsptool();
      await flashXiaoEsp32S3({
        port,
        parts,
        onLog: (m) => appendLog('build', m, 'info'),
        onProgress: (pct, file) => {
          if (pct % 25 === 0 || pct === 100) {
            appendLog('build', `[esptool-js] Flashing ${file}: ${pct}%`, 'info');
          }
        },
      });
      appendLog('build', 'XIAO ESP32S3 firmware flashed & verified successfully!', 'success');
    } catch (err) {
      appendLog('build', `Flash error: ${(err as Error).message}`, 'error');
    } finally {
      isFlashingXiaoRef.current = false;
      setIsFlashingXiao(false);
    }
  };

  const handleDeployAndFlash = async () => {
    if (isCompiling || isFlashingXiaoRef.current) {
      appendLog('build', 'Firmware deploy is already running.', 'warn');
      return;
    }
    if (
      latestBuild?.status === 'succeeded' &&
      latestBuild.appBinKey &&
      latestBuild.sourceIno === inoCode
    ) {
      await flashCompiledBuildToXiao({
        bootloaderKey: latestBuild.bootloaderKey,
        partitionsKey: latestBuild.partitionsKey,
        appBinKey: latestBuild.appBinKey,
      });
      return;
    }
    await compileFirmware(true);
  };

  // Start Colab T4 SSCMA Training
  const handleStartTraining = async (
    modelArch: TrainingJobRecord['modelArch'],
    hyperparams: TrainingHyperparams,
  ) => {
    trainEsRef.current?.close();
    trainEsRef.current = null;
    setConsoleTab('training');
    appendLog('training', `Submitting ${modelArch} job to Colab T4 SSCMA worker...`, 'info');

    try {
      const resp = await fetch('/api/training/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: DEFAULT_PROJECT_ID,
          datasetId: dataset.id,
          modelArch,
          hyperparams,
        }),
      });
      const data = (await resp.json()) as { jobId?: string; channel?: string; error?: string };
      if (!resp.ok || !data.jobId || !data.channel) {
        throw new Error(data.error || 'Failed to start training job');
      }

      const jobId = data.jobId;
      const jobResp = await fetch(`/api/training/jobs/${encodeURIComponent(jobId)}`);
      if (jobResp.ok) {
        const j = (await jobResp.json()) as { job: TrainingJobRecord };
        setActiveTrainingJob(j.job);
      }

      const es = new EventSource(`/api/events/${encodeURIComponent(data.channel)}`);
      trainEsRef.current = es;
      let completed = false;

      es.addEventListener('log', (evt) => {
        const parsed = JSON.parse((evt as MessageEvent).data) as {
          line: string;
          level?: 'info' | 'error';
        };
        appendLog('training', parsed.line, parsed.level || 'info');
        setActiveTrainingJob((prev) =>
          prev
            ? {
                ...prev,
                logs: [...prev.logs.slice(-149), parsed.line],
              }
            : prev,
        );
      });

      es.addEventListener('metric', (evt) => {
        const parsed = JSON.parse((evt as MessageEvent).data) as {
          epoch: number;
          metrics: TrainingJobRecord['metrics'];
        };
        setActiveTrainingJob((prev) =>
          prev ? { ...prev, currentEpoch: parsed.epoch, metrics: parsed.metrics } : prev,
        );
      });

      es.addEventListener('status', (evt) => {
        const parsed = JSON.parse((evt as MessageEvent).data) as {
          status: TrainingJobRecord['status'];
        };
        setActiveTrainingJob((prev) => (prev ? { ...prev, status: parsed.status } : prev));
      });

      es.addEventListener('done', async () => {
        completed = true;
        es.close();
        if (trainEsRef.current === es) trainEsRef.current = null;
        const finalResp = await fetch(`/api/training/jobs/${encodeURIComponent(jobId)}`).catch(() => null);
        if (finalResp?.ok) {
          const j = (await finalResp.json()) as { job: TrainingJobRecord };
          setActiveTrainingJob(j.job);
        }
      });

      es.onerror = async () => {
        if (completed) return;
        es.close();
        if (trainEsRef.current === es) trainEsRef.current = null;
        appendLog('training', 'Training event stream disconnected. Syncing job status...', 'warn');
        const finalResp = await fetch(`/api/training/jobs/${encodeURIComponent(jobId)}`).catch(() => null);
        if (finalResp?.ok) {
          const j = (await finalResp.json()) as { job: TrainingJobRecord };
          setActiveTrainingJob(j.job);
        }
      };
    } catch (err) {
      appendLog('training', (err as Error).message, 'error');
    }
  };

  // Flash Vela .tflite/.img via WebSerial XMODEM-1K
  const handleFlashVelaModel = async (opts: { modelKey?: string; localFile?: File }) => {
    if (isFlashingGroveRef.current) {
      appendLog('serial', 'Grove Vision V2 XMODEM transfer is already active.', 'warn');
      return;
    }
    if (!groveConnected || !sscmaRef.current) {
      appendLog(
        'serial',
        'Connect Grove Vision AI Module V2 via WebSerial before flashing a firmware/model.',
        'warn',
      );
      setConsoleTab('serial');
      return;
    }

    isFlashingGroveRef.current = true;
    setIsInvoking(false);
    try {
      let bytes: Uint8Array;
      let label = 'model_int8_vela.tflite';
      if (opts.localFile) {
        bytes = new Uint8Array(await opts.localFile.arrayBuffer());
        label = opts.localFile.name;
      } else if (opts.modelKey) {
        const r = await fetch(`/api/storage/object?key=${encodeURIComponent(opts.modelKey)}`);
        if (!r.ok) throw new Error('Failed to load Vela artifact from local project folder');
        bytes = new Uint8Array(await r.arrayBuffer());
      } else {
        return;
      }

      setConsoleTab('serial');
      setXmodemProgress({ active: true, percent: 0, label: `Flashing ${label}` });
      const port = await sscmaRef.current.pauseReaderForFlash();
      try {
        await flashTfliteViaXmodem({
          port,
          tfliteBytes: bytes,
          fileName: label,
          onLog: (m) => appendLog('serial', m, 'info'),
          onProgress: (percent, sent, total) => {
            setXmodemProgress({
              active: true,
              percent,
              label: `XMODEM-1K ${label} (${sent}/${total} packets)`,
            });
          },
        });
        appendLog('serial', `Successfully flashed ${label} to Grove Vision AI V2!`, 'success');
      } finally {
        if (sscmaRef.current.isStreamAlive()) {
          sscmaRef.current.resumeReaderAfterFlash();
        } else {
          await sscmaRef.current.disconnect();
          setGroveConnected(false);
        }
        setTimeout(() => setXmodemProgress({ active: false, percent: 0, label: '' }), 1500);
      }
    } catch (err) {
      setXmodemProgress({ active: false, percent: 0, label: '' });
      appendLog('serial', `XMODEM flash error: ${(err as Error).message}`, 'error');
    } finally {
      isFlashingGroveRef.current = false;
    }
  };

  const handleExportProjectZip = async () => {
    const zip = new JSZip();
    zip.file('xiao_esp32s3_sscma_server/xiao_esp32s3_sscma_server.ino', inoCode);
    zip.file('grove_vision_graph.json', JSON.stringify({ hardwareConfig, graph }, null, 2));
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'grove_vision_studio_bundle.zip';
    a.click();
    URL.revokeObjectURL(url);
  };

  const graphValidation = useMemo(() => validateExecutionGraph(graph), [graph]);
  const selectedNode = useMemo(
    () => graph.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [graph.nodes, selectedNodeId],
  );

  const livePreviewFrameUrl = latestPayload?.data?.image
    ? latestPayload.data.image.startsWith('data:')
      ? latestPayload.data.image
      : `data:image/jpeg;base64,${latestPayload.data.image}`
    : null;

  return (
    <FluentProvider theme={groveFluentTheme} className="h-screen w-screen flex flex-col overflow-hidden bg-[#FAF9F8]">
      {/* Top Command Bar (Fluent Blue) */}
      <header
        className="h-[48px] shrink-0 bg-[#0078D4] text-white border-b border-[#005A9E] px-2.5 flex items-center justify-between gap-2 select-none relative z-30 shadow-xs"
        onClick={() => openMenu && setOpenMenu(null)}
      >
        {/* Left: Brand & Menus */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-2 whitespace-nowrap">
            <div className="w-7 h-7 rounded bg-white/15 border border-white/25 flex items-center justify-center text-white">
              <Cpu className="w-4 h-4" />
            </div>
            <span className="font-display font-semibold text-[14px] text-white tracking-tight">
              Grove Vision Studio
            </span>
          </div>

          <nav className="hidden xl:flex items-center gap-0.5 text-[12px] text-white/95">
            {[
              {
                id: 'file',
                label: 'File',
                items: [
                  { label: 'Save Project', action: () => void handleSaveProject() },
                  { label: 'Export Sketch & Graph (.zip)', action: () => void handleExportProjectZip() },
                  { label: 'Reset to YOLO-Swift Preset', action: () => handleSelectPreset('YOLO-Swift') },
                ],
              },
              {
                id: 'edit',
                label: 'Edit',
                items: [
                  {
                    label: 'Regenerate C++ from Nodes',
                    action: () => setInoCode(generateArduinoSketch(graph, hardwareConfig)),
                  },
                  { label: 'Clear Active Console', action: () => setLogs([]) },
                ],
              },
              {
                id: 'board',
                label: 'Board',
                items: [
                  { label: 'Target: XIAO ESP32S3 + Grove Vision V2', action: () => {} },
                  {
                    label: `Switch Transport (${hardwareConfig.transport === 'uart' ? 'I2C' : 'UART'})`,
                    action: handleToggleTransport,
                  },
                ],
              },
              {
                id: 'tools',
                label: 'Tools',
                items: [
                  { label: 'Compile Firmware (arduino-cli)', action: () => void compileFirmware(false) },
                  { label: 'Google Colab T4 Setup Guide', action: () => setColabModalOpen(true) },
                ],
              },
              {
                id: 'help',
                label: 'Help',
                items: [
                  { label: 'SSCMA AT Protocol & Colab Setup', action: () => setColabModalOpen(true) },
                  { label: 'Open AI Engineering Assistant', action: () => setAiDrawerOpen(true) },
                ],
              },
            ].map((menu) => (
              <div key={menu.id} className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenu(openMenu === menu.id ? null : menu.id);
                  }}
                  className="px-2 py-1 rounded hover:bg-white/15 transition-colors whitespace-nowrap"
                >
                  {menu.label}
                </button>
                {openMenu === menu.id && (
                  <div className="absolute left-0 top-full mt-1 w-60 bg-white border border-[#E1DFDD] rounded shadow-lg py-1 z-50">
                    {menu.items.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          item.action();
                        }}
                        className="w-full text-left px-3 py-1.5 text-[12px] text-[#201F1E] hover:bg-[#EFF6FC] hover:text-[#005A9E]"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </nav>
        </div>

        {/* Center: Mode Switcher */}
        <div className="flex items-center p-0.5 rounded bg-[#005A9E]/75 border border-white/20 shrink-0">
          {(
            [
              { id: 'node-graph', label: 'Node Graph', icon: <GitBranch className="w-3.5 h-3.5" /> },
              { id: 'split', label: 'Split', icon: <Columns2 className="w-3.5 h-3.5" /> },
              { id: 'code', label: 'Code', icon: <Code2 className="w-3.5 h-3.5" /> },
              { id: 'train-ml', label: 'Train ML', icon: <BrainCircuit className="w-3.5 h-3.5" /> },
            ] as const
          ).map((tab) => {
            const active = mode === tab.id;
            return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMode(tab.id)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-[#0078D4] font-semibold shadow-xs'
                      : 'text-white/90 hover:bg-white/15'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

        {/* Right: Actions & Colab Status */}
        <div className="flex items-center gap-1.5 shrink-0">
          <select
            value={preset}
            onChange={(e) => handleSelectPreset(e.target.value)}
            aria-label="Preset selector"
            className="hidden lg:block max-w-[196px] truncate px-2 py-1 rounded border border-white/25 bg-white/15 text-[12px] text-white hover:bg-white/20 focus:bg-white focus:text-[#201F1E] focus:outline-none"
          >
            {PRESET_NAMES.map((p) => (
              <option key={p} value={p} className="text-[#201F1E] bg-white">
                Preset: {p}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={savingProject}
            onClick={() => void handleSaveProject()}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-white/25 bg-white/15 hover:bg-white/25 text-[12px] text-white whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5 text-white" />
            <span className="hidden sm:inline">{savingProject ? 'Saving...' : 'Save Project'}</span>
          </button>

          <button
            type="button"
            onClick={() => setAiDrawerOpen(true)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-white/25 bg-white/15 hover:bg-white/25 text-[12px] text-white whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#FFE599]" />
            <span className="hidden md:inline">AI Assistant</span>
          </button>

          <button
            type="button"
            disabled={isCompiling || isFlashingXiao}
            onClick={() => void handleDeployAndFlash()}
            className="flex items-center gap-1.5 px-3 py-1 rounded bg-white hover:bg-[#EFF6FC] active:bg-[#DEECF9] text-[#005A9E] text-[12px] font-semibold disabled:opacity-60 whitespace-nowrap shadow-xs"
          >
            <Rocket className="w-3.5 h-3.5" />
            <span>{isCompiling ? 'Compiling...' : isFlashingXiao ? 'Flashing...' : 'Deploy & Flash'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRunToggle()}
            className={`flex items-center gap-1 px-2.5 py-1 rounded border text-[12px] font-medium whitespace-nowrap ${
              isInvoking
                ? 'border-[#F1707B] bg-[#FDE7E9] text-[#A4262C]'
                : 'border-white/25 bg-white/15 hover:bg-white/25 text-white'
            }`}
          >
            {isInvoking ? <Square className="w-3 h-3" /> : <Play className="w-3.5 h-3.5 text-[#A7F3D0]" />}
            <span>{isInvoking ? 'Stop' : 'Run'}</span>
          </button>

          <button
            type="button"
            onClick={() => setColabModalOpen(true)}
            className="hidden 2xl:flex items-center gap-1.5 px-2.5 py-1 rounded border border-white/25 bg-[#005A9E]/75 hover:bg-[#004E8C] text-[11px] font-medium text-white whitespace-nowrap"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                capabilities?.colabGpuAvailable ? 'bg-[#4ADE80]' : 'bg-[#BAE6FD]'
              }`}
            />
            <span>
              {capabilities?.colabGpuAvailable
                ? `Colab (${capabilities.gpuName || 'T4 GPU'})`
                : 'Colab Setup'}
            </span>
          </button>
        </div>
      </header>

      {/* Main 4-Pane Workbench Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Pane: 3D Device Digital Twin & Pinout Configurator */}
        <aside className="w-[276px] shrink-0 h-full overflow-hidden">
          <DeviceDigitalTwin
            config={hardwareConfig}
            graph={graph}
            selectedPin={selectedPin}
            onSelectPin={(pinId) => setSelectedPin(pinId)}
            onToggleTransport={handleToggleTransport}
          />
        </aside>

        {/* Center Pane + Bottom Console */}
        <main className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
          <div className="flex-1 min-h-0 overflow-hidden">
            {mode === 'node-graph' && (
              <NodeFlowEditor
                graph={graph}
                selectedNodeId={selectedNodeId}
                showLibrary={true}
                livePreviewFrameUrl={livePreviewFrameUrl}
                onChangeGraph={handleGraphChange}
                onSelectNode={setSelectedNodeId}
                onSaveGraph={() => void handleSaveProject()}
              />
            )}

            {mode === 'split' && (
              <div className="grid grid-cols-2 h-full w-full overflow-hidden">
                <NodeFlowEditor
                  graph={graph}
                  selectedNodeId={selectedNodeId}
                  showLibrary={false}
                  livePreviewFrameUrl={livePreviewFrameUrl}
                  onChangeGraph={handleGraphChange}
                  onSelectNode={setSelectedNodeId}
                  onSaveGraph={() => void handleSaveProject()}
                />
                <CodeEditorPane
                  code={inoCode}
                  isCompiling={isCompiling}
                  onChangeCode={setInoCode}
                  onRegenerateFromNodes={() =>
                    setInoCode(generateArduinoSketch(graph, hardwareConfig))
                  }
                  onCompileArduino={() => void compileFirmware(false)}
                />
              </div>
            )}

            {mode === 'code' && (
              <CodeEditorPane
                code={inoCode}
                isCompiling={isCompiling}
                onChangeCode={setInoCode}
                onRegenerateFromNodes={() =>
                  setInoCode(generateArduinoSketch(graph, hardwareConfig))
                }
                onCompileArduino={() => void compileFirmware(false)}
              />
            )}

            {mode === 'train-ml' && (
              <TrainMlWorkspace
                projectId={DEFAULT_PROJECT_ID}
                dataset={dataset}
                activeJob={activeTrainingJob}
                capabilities={capabilities}
                groveConnected={groveConnected}
                latestFrameBase64={livePreviewFrameUrl}
                xmodemProgress={xmodemProgress}
                onUpdateDataset={setDataset}
                onRefreshDataset={async () => {
                  await refreshDataset();
                }}
                onGrabUsbFrame={handleGrabUsbFrame}
                onStartTraining={handleStartTraining}
                onFlashVelaModel={handleFlashVelaModel}
              />
            )}
          </div>

          <BottomConsole
            activeTab={consoleTab}
            logs={logs}
            problems={graphValidation.problems}
            groveConnected={groveConnected}
            onSelectTab={setConsoleTab}
            onClearTab={(tab) => setLogs((prev) => prev.filter((l) => l.tab !== tab))}
            onSendAtCommand={(cmd, ending) => void handleSendAtCommand(cmd, ending)}
          />
        </main>

        {/* Right Pane: USB Debug Stream & Block Properties */}
        <aside className="w-[296px] shrink-0 h-full overflow-hidden">
          <RightDebugPane
            groveConnected={groveConnected}
            xiaoConnected={xiaoConnected}
            latestPayload={latestPayload}
            classNames={dataset.classNames}
            selectedNode={selectedNode}
            graph={graph}
            onConnectGrove={() => void handleConnectGrove()}
            onDisconnectGrove={() => void handleDisconnectGrove()}
            onConnectXiao={() => void handleConnectXiao()}
            onDisconnectXiao={() => void handleDisconnectXiao()}
            onCaptureSample={() => void handleGrabUsbFrame(0)}
            onSetScoreThreshold={handleSetScoreThreshold}
            onSetIouThreshold={handleSetIouThreshold}
            onUpdateNodeParam={handleUpdateNodeParam}
          />
        </aside>
      </div>

      {/* AI Assistant Drawer */}
      <AiAssistantDrawer
        open={aiDrawerOpen}
        currentIno={inoCode}
        hardwareSummary={`Board: ${hardwareConfig.boardTarget}, Vision: ${hardwareConfig.visionModule}, Transport: ${hardwareConfig.transport.toUpperCase()} (${hardwareConfig.baudRate} bps)`}
        onClose={() => setAiDrawerOpen(false)}
      />

      {/* Google Colab T4 Setup & Cloudflare Tunnel Modal */}
      {colabModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-md border border-[#E1DFDD] shadow-xl w-full max-w-[640px] overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#E1DFDD] bg-[#FAF9F8]">
              <span className="text-[13px] font-semibold text-[#201F1E]">
                Google Colab T4 GPU & Cloudflare HTTPS Tunnel Setup
              </span>
              <button
                type="button"
                onClick={() => setColabModalOpen(false)}
                className="p-1 rounded hover:bg-[#EDEBE9] text-[#605E5C]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-[12px] text-[#323130]">
              <p>
                Run <span className="font-mono-tabular font-semibold">colab_setup.sh</span> inside a Google Colab T4 GPU notebook to install{' '}
                <span className="font-mono-tabular">arduino-cli</span>, <span className="font-mono-tabular">Seeed_Arduino_SSCMA</span>,{' '}
                <span className="font-mono-tabular">Seeed-Studio/ModelAssistant</span>, <span className="font-mono-tabular">ethos-u-vela</span>, and expose port 3000 over HTTPS via Cloudflare Tunnel so browser WebSerial works seamlessly.
              </p>

              <div className="grid grid-cols-2 gap-2 p-2.5 rounded bg-[#FAF9F8] border border-[#E1DFDD] text-[11px] font-mono-tabular">
                <div>SQLite (Drizzle): {capabilities?.sqliteConnected ? 'Connected' : 'Error'}</div>
                <div>Project Storage: {capabilities?.storageReady ? 'Local Folder' : 'Unavailable'}</div>
                <div>arduino-cli: {capabilities?.arduinoCliAvailable ? 'Ready' : 'Not Installed'}</div>
                <div>Ethos-U Vela: {capabilities?.velaAvailable ? 'Ready' : 'Not Installed'}</div>
              </div>

              <div className="relative p-3 rounded bg-[#1E1E1E] text-[#D4D4D4] font-mono-tabular text-[11px] overflow-x-auto">
                <pre>{`!chmod +x colab_setup.sh && ./colab_setup.sh`}</pre>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText('!chmod +x colab_setup.sh && ./colab_setup.sh');
                      setCopiedColabCmd(true);
                      setTimeout(() => setCopiedColabCmd(false), 1500);
                    } catch {
                      // Clipboard blocked in restricted iframe context
                    }
                  }}
                  className="absolute top-2 right-2 flex items-center gap-1 px-2 py-1 rounded bg-[#323130] text-white text-[10px]"
                >
                  {copiedColabCmd ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedColabCmd ? 'Copied' : 'Copy'}</span>
                </button>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleExportProjectZip()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#D2D0CE] text-[12px] text-[#201F1E] hover:border-[#0078D4]"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Sketch Bundle</span>
                </button>
                <button
                  type="button"
                  onClick={() => setColabModalOpen(false)}
                  className="px-3.5 py-1.5 rounded bg-[#0078D4] text-white text-[12px] font-medium"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </FluentProvider>
  );
}
