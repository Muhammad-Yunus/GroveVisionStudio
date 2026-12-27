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
  Folder,
  Pencil,
  CircuitBoard,
  Wrench,
  HelpCircle,
  FileArchive,
  RotateCcw,
  RefreshCw,
  Trash2,
  ArrowLeftRight,
  Hammer,
  Cloud,
  BookOpen,
  Undo2,
  Redo2,
  History,
  ChevronDown,
  ChevronRight,
  Zap,
  Lock,
  FolderOpen,
  CopyPlus,
} from 'lucide-react';
import { DeviceDigitalTwin } from './components/DeviceDigitalTwin';
import { NodeFlowEditor } from './components/NodeFlowEditor';
import { CodeEditorPane } from './components/CodeEditorPane';
import { TrainMlWorkspace } from './components/TrainMlWorkspace';
import { RightDebugPane } from './components/RightDebugPane';
import { BottomConsole } from './components/BottomConsole';
import { AiAssistantDrawer, type AiAgentToolHandlers } from './components/AiAssistantDrawer';
import { VersionHistoryModal } from './components/VersionHistoryModal';
import {
  NODE_CATALOG,
  PRESET_NAMES,
  canConnectNodes,
  createNodeDataFromKind,
  generateArduinoSketch,
  getAllowedConnectionRule,
  getNodeRuntimeTarget,
  getPresetGraph,
  getSuggestedNextBlocks,
  inferEdgeContract,
  nodeAcceptsIncoming,
  nodeAllowsOutgoing,
  redactSecretsInIno,
  sanitizeNodeParams,
  suggestNodePosition,
  validateExecutionGraph,
} from './codegen/arduinoGenerator';
import { EspSerialMonitor, SscmaSerialClient, sleepMs } from './hardware/sscmaSerial';
import {
  DEFAULT_WE2_MODEL_ADDRESS,
  flashTfliteViaXmodem,
  formatHexAddress,
  isRawTfliteFlatbuffer,
} from './hardware/xmodemFlasher';
import { flashXiaoEsp32S3, type EspBinaryPart } from './hardware/espFlasher';
import type {
  AiCompileResult,
  AiDryRunResult,
  AiFlashResult,
  ConsoleLogEntry,
  ConsoleTabId,
  DatasetRecord,
  DeviceModelInfo,
  EnvironmentCapabilities,
  ActiveModelWorkspaceRef,
  FirmwareBuildRecord,
  GraphActionProposal,
  HardwareConfig,
  LineEnding,
  ProjectRecord,
  ProjectVersionRecord,
  ProjectVersionSummary,
  SerializedGraph,
  SerializedGraphEdge,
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
const ACTIVE_PROJECT_STORAGE_KEY = 'grove_active_project_id';

function slugifyProjectId(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const rand = Math.random().toString(36).slice(2, 6);
  return `proj_${base || 'sketch'}_${rand}`;
}

function nowTime(): string {
  return new Date().toTimeString().slice(0, 8);
}

function computeSketchClassNames(
  targetGraph: SerializedGraph,
  deviceInfo: DeviceModelInfo | null,
  datasetClassNames: string[],
  jobs: TrainingJobRecord[] = [],
  cachedDeviceClasses: string[] = [],
): string[] {
  const aiNode = targetGraph.nodes.find((n) => n.data.category === 'ai-ml');
  const modelSource = String(aiNode?.data.params.modelSource || 'device');
  if (modelSource === 'device') {
    if (deviceInfo !== null) {
      return deviceInfo.hasInfoMetadata && deviceInfo.classes.length > 0 ? deviceInfo.classes : [];
    }
    return cachedDeviceClasses;
  }
  if (modelSource === 'trained') {
    const selectedJobId = String(aiNode?.data.params.modelJobId || '');
    const matchedJob = selectedJobId ? jobs.find((j) => j.id === selectedJobId) : undefined;
    if (matchedJob?.classNames && matchedJob.classNames.length > 0) {
      return matchedJob.classNames;
    }
    return datasetClassNames;
  }
  if (deviceInfo?.hasInfoMetadata && deviceInfo.classes.length > 0) {
    return deviceInfo.classes;
  }
  return datasetClassNames;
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
  const [activeProjectId, setActiveProjectId] = useState<string>(DEFAULT_PROJECT_ID);
  const [savedProjects, setSavedProjects] = useState<ProjectRecord[]>([]);
  const [isPresetMode, setIsPresetMode] = useState<boolean>(false);
  const [activePresetName, setActivePresetName] = useState<string>('YOLO-Swift');
  const [saveAsModalOpen, setSaveAsModalOpen] = useState<boolean>(false);
  const [saveAsName, setSaveAsName] = useState<string>('');
  const [saveAsError, setSaveAsError] = useState<string | null>(null);
  const [saveAsSubmitting, setSaveAsSubmitting] = useState<boolean>(false);
  const [saveAsReason, setSaveAsReason] = useState<string>('');
  const [saveAsPendingAction, setSaveAsPendingAction] = useState<'compile' | 'deploy' | 'flash' | null>(null);
  const [saveAsReturnToProjectId, setSaveAsReturnToProjectId] = useState<string>(DEFAULT_PROJECT_ID);
  const [filePresetsSubOpen, setFilePresetsSubOpen] = useState<boolean>(false);
  const [renamingProjectId, setRenamingProjectId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>('');
  const [deletingProjectId, setDeletingProjectId] = useState<string | null>(null);
  const [projectActionBusy, setProjectActionBusy] = useState<boolean>(false);

  const hasManualCodeEditRef = useRef(false);
  const applyGeneratedIno = useCallback((code: string) => {
    hasManualCodeEditRef.current = false;
    setInoCode(code);
  }, []);
  const handleManualCodeChange = useCallback((code: string) => {
    if (isPresetMode) return;
    hasManualCodeEditRef.current = true;
    setInoCode(code);
    setHasUnsavedChanges(true);
  }, [isPresetMode]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [selectedPin, setSelectedPin] = useState<string | null>('D6_TX');

  type HistorySnapshot = {
    graph: SerializedGraph;
    hardwareConfig: HardwareConfig;
    label: string;
    inoCode?: string;
  };
  const [historyPast, setHistoryPast] = useState<HistorySnapshot[]>([]);
  const [historyFuture, setHistoryFuture] = useState<HistorySnapshot[]>([]);
  const lastHistoryPushRef = useRef<{ key: string; at: number } | null>(null);

  // Backend Capabilities & Persistence
  const [capabilities, setCapabilities] = useState<EnvironmentCapabilities | null>(null);
  const [savingProject, setSavingProject] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Dataset & ML Training
  const [dataset, setDataset] = useState<DatasetRecord>({
    id: DEFAULT_DATASET_ID,
    projectId: DEFAULT_PROJECT_ID,
    name: 'YOLO-Swift Custom Dataset',
    classNames: ['Person', 'Object'],
    createdAt: new Date().toISOString(),
    samples: [],
  });
  const [trainingJobs, setTrainingJobs] = useState<TrainingJobRecord[]>([]);
  const [activeTrainingJob, setActiveTrainingJob] = useState<TrainingJobRecord | null>(null);
  const [activeModelWorkspace, setActiveModelWorkspace] = useState<ActiveModelWorkspaceRef | null>(
    () => {
      try {
        const raw = localStorage.getItem('grove_active_model_workspace');
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<ActiveModelWorkspaceRef>;
        if (parsed && parsed.taskType && parsed.projectSlug && parsed.projectName) {
          return {
            taskType: parsed.taskType,
            projectSlug: parsed.projectSlug,
            projectName: parsed.projectName,
            relativePath:
              parsed.relativePath || `workspace_models/${parsed.taskType}/${parsed.projectSlug}`,
            updatedAt: parsed.updatedAt || new Date().toISOString(),
          };
        }
        return null;
      } catch {
        return null;
      }
    },
  );
  const [isSubmittingTraining, setIsSubmittingTraining] = useState(false);
  const isSubmittingTrainingRef = useRef(false);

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
  const [deviceModelInfo, setDeviceModelInfo] = useState<DeviceModelInfo | null>(null);
  const [lastKnownDeviceClasses, setLastKnownDeviceClasses] = useState<string[]>([]);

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
  const [aiAgentRunning, setAiAgentRunning] = useState(false);
  const [colabModalOpen, setColabModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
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
  const trainPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  if (!sscmaRef.current) {
    sscmaRef.current = new SscmaSerialClient({
      onLog: (msg, lvl = 'info') => appendLog('serial', msg, lvl),
      onInference: (payload) => {
        setLatestPayload(payload);
      },
      onDeviceModelInfo: (partial) => {
        setDeviceModelInfo((prev) => ({
          classes: prev?.classes ?? [],
          hasInfoMetadata: prev?.hasInfoMetadata ?? false,
          ...prev,
          ...partial,
          updatedAt: new Date().toISOString(),
        }));
        if (partial.hasInfoMetadata !== undefined) {
          setLastKnownDeviceClasses(
            partial.hasInfoMetadata && Array.isArray(partial.classes) ? partial.classes : [],
          );
        }
      },
      onDisconnect: () => {
        setGroveConnected(false);
        setIsInvoking(false);
        setDeviceModelInfo(null);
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

        let allProjects: ProjectRecord[] = [];
        const listResp = await fetch('/api/projects');
        if (listResp.ok) {
          const listData = (await listResp.json()) as { projects: ProjectRecord[] };
          allProjects = Array.isArray(listData.projects) ? listData.projects : [];
        }

        let storedActiveId: string | null = null;
        try {
          storedActiveId = localStorage.getItem(ACTIVE_PROJECT_STORAGE_KEY);
        } catch {
          storedActiveId = null;
        }

        const matchedStored =
          storedActiveId && allProjects.find((p) => p.id === storedActiveId);
        const targetId = matchedStored
          ? matchedStored.id
          : allProjects.find((p) => p.id === DEFAULT_PROJECT_ID)
            ? DEFAULT_PROJECT_ID
            : allProjects[0]?.id || DEFAULT_PROJECT_ID;

        const projResp = await fetch(`/api/projects/${targetId}`);
        if (projResp.ok) {
          const pData = (await projResp.json()) as { project: ProjectRecord };
          setActiveProjectId(pData.project.id);
          setSaveAsReturnToProjectId(pData.project.id);
          setProjectName(pData.project.name);
          setPreset(pData.project.preset);
          setHardwareConfig(pData.project.hardwareConfig);
          setGraph(pData.project.nodeGraph);
          setInoCode(pData.project.generatedIno);
          setIsPresetMode(false);
          setHasUnsavedChanges(false);
          setSavedProjects(allProjects.length > 0 ? allProjects : [pData.project]);
          try {
            localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, pData.project.id);
          } catch {
            // ignore
          }
        } else {
          // Initialize default project in persistence
          const createdResp = await fetch(`/api/projects/${DEFAULT_PROJECT_ID}`, {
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
          if (createdResp.ok) {
            const cData = (await createdResp.json()) as { project: ProjectRecord };
            setSavedProjects([cData.project]);
            setActiveProjectId(cData.project.id);
            setSaveAsReturnToProjectId(cData.project.id);
          }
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
          setTrainingJobs(jData.jobs);
          if (jData.jobs.length > 0) setActiveTrainingJob(jData.jobs[0]);
        }

        const buildsResp = await fetch(`/api/projects/${targetId}/builds`);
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
      const uartActive =
        hasUart &&
        nextGraph.edges.some((e) => {
          if (e.enabled === false) return false;
          const s = nextGraph.nodes.find((n) => n.id === e.source);
          const t = nextGraph.nodes.find((n) => n.id === e.target);
          return s?.data.kind === 'sscma_uart_client' || t?.data.kind === 'sscma_uart_client';
        });
      const i2cActive =
        hasI2c &&
        nextGraph.edges.some((e) => {
          if (e.enabled === false) return false;
          const s = nextGraph.nodes.find((n) => n.id === e.source);
          const t = nextGraph.nodes.find((n) => n.id === e.target);
          return s?.data.kind === 'sscma_i2c_client' || t?.data.kind === 'sscma_i2c_client';
        });
      const nextTransport =
        !uartActive && i2cActive
          ? 'i2c'
          : uartActive && !i2cActive
            ? 'uart'
            : !hasUart && hasI2c
              ? 'i2c'
              : hasUart
                ? 'uart'
                : curConfig.transport;
      return nextTransport !== curConfig.transport
        ? { ...curConfig, transport: nextTransport }
        : curConfig;
    },
    [],
  );

  const handleSelectNode = useCallback((nodeId: string | null) => {
    setSelectedNodeId(nodeId);
    if (nodeId) setSelectedEdgeId(null);
  }, []);

  const handleSelectEdge = useCallback((edgeId: string | null) => {
    setSelectedEdgeId(edgeId);
    if (edgeId) setSelectedNodeId(null);
  }, []);

  const commitGraphState = useCallback(
    (
      nextGraph: SerializedGraph,
      nextConfig: HardwareConfig,
      label: string,
      coalesceKey?: string,
    ) => {
      const now = Date.now();
      const shouldCoalesce =
        Boolean(coalesceKey) &&
        lastHistoryPushRef.current?.key === coalesceKey &&
        now - (lastHistoryPushRef.current?.at ?? 0) < 600;

      if (!shouldCoalesce) {
        setHistoryPast((prev) => [
          ...prev.slice(-49),
          { graph, hardwareConfig, label },
        ]);
      }
      lastHistoryPushRef.current = coalesceKey ? { key: coalesceKey, at: now } : null;
      setHistoryFuture([]);

      setGraph(nextGraph);
      setHasUnsavedChanges(true);
      if (nextConfig !== hardwareConfig) setHardwareConfig(nextConfig);
      applyGeneratedIno(
        generateArduinoSketch(
          nextGraph,
          nextConfig,
          computeSketchClassNames(nextGraph, deviceModelInfo, dataset.classNames, trainingJobs, lastKnownDeviceClasses),
        ),
      );
    },
    [graph, hardwareConfig, applyGeneratedIno, deviceModelInfo, dataset.classNames, trainingJobs, lastKnownDeviceClasses],
  );

  const handleUndo = useCallback(() => {
    if (historyPast.length === 0) return;
    const prevSnap = historyPast[historyPast.length - 1];
    lastHistoryPushRef.current = null;
    setHistoryPast((p) => p.slice(0, -1));
    setHistoryFuture((f) => [
      ...f.slice(-49),
      { graph, hardwareConfig, label: prevSnap.label, inoCode },
    ]);
    setGraph(prevSnap.graph);
    setHasUnsavedChanges(true);
    setHardwareConfig(prevSnap.hardwareConfig);
    setSelectedNodeId((cur) =>
      cur && prevSnap.graph.nodes.some((n) => n.id === cur) ? cur : null,
    );
    setSelectedEdgeId((cur) =>
      cur && prevSnap.graph.edges.some((e) => e.id === cur) ? cur : null,
    );
    const nextIno =
      prevSnap.inoCode !== undefined
        ? prevSnap.inoCode
        : generateArduinoSketch(
            prevSnap.graph,
            prevSnap.hardwareConfig,
            computeSketchClassNames(
              prevSnap.graph,
              deviceModelInfo,
              dataset.classNames,
              trainingJobs,
              lastKnownDeviceClasses,
            ),
          );
    applyGeneratedIno(nextIno);
    appendLog('system', `Undo: ${prevSnap.label}`, 'info');
  }, [historyPast, graph, hardwareConfig, inoCode, applyGeneratedIno, deviceModelInfo, dataset.classNames, trainingJobs, lastKnownDeviceClasses, appendLog]);

  const handleRedo = useCallback(() => {
    if (historyFuture.length === 0) return;
    const nextSnap = historyFuture[historyFuture.length - 1];
    lastHistoryPushRef.current = null;
    setHistoryFuture((f) => f.slice(0, -1));
    setHistoryPast((p) => [
      ...p.slice(-49),
      { graph, hardwareConfig, label: nextSnap.label, inoCode },
    ]);
    setGraph(nextSnap.graph);
    setHasUnsavedChanges(true);
    setHardwareConfig(nextSnap.hardwareConfig);
    setSelectedNodeId((cur) =>
      cur && nextSnap.graph.nodes.some((n) => n.id === cur) ? cur : null,
    );
    setSelectedEdgeId((cur) =>
      cur && nextSnap.graph.edges.some((e) => e.id === cur) ? cur : null,
    );
    const nextIno =
      nextSnap.inoCode !== undefined
        ? nextSnap.inoCode
        : generateArduinoSketch(
            nextSnap.graph,
            nextSnap.hardwareConfig,
            computeSketchClassNames(
              nextSnap.graph,
              deviceModelInfo,
              dataset.classNames,
              trainingJobs,
              lastKnownDeviceClasses,
            ),
          );
    applyGeneratedIno(nextIno);
    appendLog('system', `Redo: ${nextSnap.label}`, 'info');
  }, [historyFuture, graph, hardwareConfig, inoCode, applyGeneratedIno, deviceModelInfo, dataset.classNames, trainingJobs, lastKnownDeviceClasses, appendLog]);

  const handleGraphChange = (nextGraph: SerializedGraph, label = 'Edit Graph') => {
    if (isPresetMode) return;
    const syncedConfig = syncTransportFromGraph(nextGraph, hardwareConfig);
    const coalesceKey = label === 'Move Block' ? 'move_block' : undefined;
    commitGraphState(nextGraph, syncedConfig, label, coalesceKey);
  };

  const handleUpdateNodeParam = (
    nodeId: string,
    key: string,
    value: string | number | boolean,
  ) => {
    if (isPresetMode) return;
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
    commitGraphState(nextGraph, hardwareConfig, `Edit ${key}`, `param:${nodeId}:${key}`);
  };

  const handleUpdateNodeParams = (
    nodeId: string,
    patch: Record<string, string | number | boolean>,
  ) => {
    if (isPresetMode) return;
    const nextNodes = graph.nodes.map((n) =>
      n.id === nodeId
        ? {
            ...n,
            data: {
              ...n.data,
              params: { ...n.data.params, ...patch },
            },
          }
        : n,
    );
    const nextGraph = { ...graph, nodes: nextNodes };
    commitGraphState(nextGraph, hardwareConfig, 'Update Block Config');
  };

  const handleUpdateEdge = (edgeId: string, patch: Partial<SerializedGraphEdge>) => {
    if (isPresetMode) return;
    const nextEdges = graph.edges.map((e) =>
      e.id === edgeId ? { ...e, ...patch } : e,
    );
    const label =
      'enabled' in patch
        ? patch.enabled
          ? 'Enable Wire'
          : 'Disable Wire'
        : 'Edit Wire Properties';
    const coalesceKey =
      'label' in patch
        ? `edge_label:${edgeId}`
        : 'notes' in patch
          ? `edge_notes:${edgeId}`
          : undefined;
    commitGraphState({ ...graph, edges: nextEdges }, hardwareConfig, label, coalesceKey);
  };

  const handleDeleteEdge = useCallback(
    (edgeId: string) => {
      if (isPresetMode) return;
      if (!graph.edges.some((e) => e.id === edgeId)) return;
      commitGraphState(
        { ...graph, edges: graph.edges.filter((e) => e.id !== edgeId) },
        hardwareConfig,
        'Delete Wire',
      );
      setSelectedEdgeId((cur) => (cur === edgeId ? null : cur));
    },
    [isPresetMode, graph, hardwareConfig, commitGraphState],
  );

  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      if (isPresetMode) return;
      const target = graph.nodes.find((n) => n.id === nodeId);
      if (!target) return;
      commitGraphState(
        {
          nodes: graph.nodes.filter((n) => n.id !== nodeId),
          edges: graph.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
        },
        hardwareConfig,
        `Delete ${target.data.title}`,
      );
      setSelectedNodeId((cur) => (cur === nodeId ? null : cur));
    },
    [isPresetMode, graph, hardwareConfig, commitGraphState],
  );

  const simulateAiGraphActions = useCallback(
    (
      baseGraph: SerializedGraph,
      actions: GraphActionProposal[],
    ): AiDryRunResult & { nextGraph: SerializedGraph } => {
      const beforeValidation = validateExecutionGraph(baseGraph);
      let nextNodes = [...baseGraph.nodes];
      let nextEdges = [...baseGraph.edges];
      let applied = 0;
      const skipped: string[] = [];

      for (const action of actions) {
        if (action.type === 'add_node') {
          const catalogItem = NODE_CATALOG.find((c) => c.kind === action.kind);
          if (!catalogItem) {
            skipped.push(`Unknown block kind "${action.kind}"`);
            continue;
          }
          const tempGraph: SerializedGraph = { nodes: nextNodes, edges: nextEdges };
          const id =
            action.id && !nextNodes.some((n) => n.id === action.id)
              ? action.id
              : `node_${action.kind}_${Date.now().toString(36).slice(-4)}_${applied}`;
          const { sanitized, warnings } = sanitizeNodeParams(action.kind, action.params);
          for (const w of warnings) skipped.push(w);
          const data = createNodeDataFromKind(action.kind);
          const pos =
            action.position &&
            Number.isFinite(action.position.x) &&
            Number.isFinite(action.position.y)
              ? action.position
              : suggestNodePosition(tempGraph, action.kind);
          nextNodes.push({
            id,
            type: 'studioNode',
            position: pos,
            data: {
              ...data,
              title: action.title?.trim() || data.title,
              params: { ...data.params, ...sanitized },
            },
          });
          applied++;
        } else if (action.type === 'update_node_params') {
          const idx = nextNodes.findIndex((n) => n.id === action.nodeId);
          if (idx === -1) {
            skipped.push(`Block "${action.nodeId}" not found`);
            continue;
          }
          const { sanitized, warnings } = sanitizeNodeParams(
            nextNodes[idx].data.kind,
            action.params,
          );
          for (const w of warnings) skipped.push(w);
          if (Object.keys(sanitized).length === 0) {
            skipped.push(`No valid parameter changes for "${action.nodeId}"`);
            continue;
          }
          nextNodes[idx] = {
            ...nextNodes[idx],
            data: {
              ...nextNodes[idx].data,
              params: { ...nextNodes[idx].data.params, ...sanitized },
            },
          };
          applied++;
        } else if (action.type === 'remove_node') {
          if (!nextNodes.some((n) => n.id === action.nodeId)) {
            skipped.push(`Block "${action.nodeId}" not found`);
            continue;
          }
          nextNodes = nextNodes.filter((n) => n.id !== action.nodeId);
          nextEdges = nextEdges.filter(
            (e) => e.source !== action.nodeId && e.target !== action.nodeId,
          );
          applied++;
        } else if (action.type === 'add_edge') {
          const tempGraph: SerializedGraph = { nodes: nextNodes, edges: nextEdges };
          const check = canConnectNodes(tempGraph, action.source, action.target);
          if (!check.ok) {
            skipped.push(`Wire ${action.source}→${action.target}: ${check.reason}`);
            continue;
          }
          const src = nextNodes.find((n) => n.id === action.source)!;
          const dst = nextNodes.find((n) => n.id === action.target)!;
          const inferred = inferEdgeContract(src.data.kind, dst.data.kind);
          let edgeId = `e_${action.source}_${action.target}`;
          let suffix = 1;
          while (nextEdges.some((e) => e.id === edgeId)) {
            edgeId = `e_${action.source}_${action.target}_${suffix++}`;
          }
          nextEdges.push({
            id: edgeId,
            source: action.source,
            target: action.target,
            sourceHandle: null,
            targetHandle: null,
            signalType: action.signalType ?? inferred.signalType,
            label: action.label ?? inferred.label,
            enabled: true,
          });
          applied++;
        } else if (action.type === 'remove_edge') {
          if (!action.edgeId && !(action.source && action.target)) {
            skipped.push('remove_edge missing edgeId or source/target');
            continue;
          }
          const before = nextEdges.length;
          nextEdges = nextEdges.filter((e) => {
            if (action.edgeId && e.id === action.edgeId) return false;
            if (action.source && action.target && e.source === action.source && e.target === action.target) return false;
            return true;
          });
          if (nextEdges.length === before) {
            skipped.push('Wire to remove not found');
            continue;
          }
          applied++;
        } else if (action.type === 'set_edge_enabled') {
          const idx = nextEdges.findIndex((e) => e.id === action.edgeId);
          if (idx === -1) {
            skipped.push(`Wire "${action.edgeId}" not found`);
            continue;
          }
          nextEdges[idx] = { ...nextEdges[idx], enabled: Boolean(action.enabled) };
          applied++;
        }
      }

      const nextGraph: SerializedGraph = { nodes: nextNodes, edges: nextEdges };
      const afterValidation = validateExecutionGraph(nextGraph);
      const beforeSet = new Set(beforeValidation.problems);
      const afterSet = new Set(afterValidation.problems);
      const newProblems = afterValidation.problems.filter((p) => !beforeSet.has(p));
      const resolvedProblems = beforeValidation.problems.filter((p) => !afterSet.has(p));

      return {
        nextGraph,
        applied,
        skipped,
        resultingValid: afterValidation.valid,
        resultingProblems: afterValidation.problems,
        newProblems,
        resolvedProblems,
      };
    },
    [],
  );

  // Global Undo/Redo + Delete shortcuts (skipped while typing in inputs, Monaco, or read-only preset mode)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isEditingText =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        Boolean(target?.isContentEditable) ||
        Boolean(target?.closest('.monaco-editor'));
      if (isEditingText || isPresetMode || saveAsModalOpen) return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((mod && e.key.toLowerCase() === 'y') || (mod && e.key.toLowerCase() === 'z' && e.shiftKey)) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        (mode === 'node-graph' || mode === 'split') &&
        !aiDrawerOpen &&
        !colabModalOpen &&
        !historyModalOpen
      ) {
        if (selectedNodeId) {
          e.preventDefault();
          handleDeleteNode(selectedNodeId);
        } else if (selectedEdgeId) {
          e.preventDefault();
          handleDeleteEdge(selectedEdgeId);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPresetMode, saveAsModalOpen, handleUndo, handleRedo, handleDeleteNode, handleDeleteEdge, mode, selectedNodeId, selectedEdgeId, aiDrawerOpen, colabModalOpen, historyModalOpen]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedChanges]);

  const suggestSaveAsName = (baseName: string): string => {
    const existingNames = new Set(savedProjects.map((p) => p.name.trim().toLowerCase()));
    const candidate = `${baseName} Copy`;
    if (!existingNames.has(candidate.toLowerCase())) return candidate;
    let idx = 2;
    while (existingNames.has(`${candidate} ${idx}`.toLowerCase())) idx++;
    return `${candidate} ${idx}`;
  };

  const openSaveAsModal = (
    afterAction: 'compile' | 'deploy' | 'flash' | null = null,
    reason?: string,
  ) => {
    setSaveAsPendingAction(afterAction);
    setSaveAsReason(
      reason ||
        (afterAction === 'compile'
          ? `Presets are read-only examples. Save "${activePresetName}" as your own project copy to compile it.`
          : afterAction === 'deploy'
            ? `Presets are read-only examples. Save "${activePresetName}" as your own project copy to compile & flash it.`
            : afterAction === 'flash'
              ? `Presets are read-only examples. Save "${activePresetName}" as your own project copy before flashing.`
              : isPresetMode
                ? `Presets are read-only examples so the original template stays unchanged. Save a project copy to edit, build, or flash.`
                : 'Duplicate the current graph and sketch into a new saved project.'),
    );
    const defaultName = suggestSaveAsName(isPresetMode ? activePresetName : projectName);
    setSaveAsName(defaultName);
    setSaveAsError(null);
    setSaveAsModalOpen(true);
  };

  const handleOpenSavedProject = async (targetId: string) => {
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(targetId)}`);
      if (!resp.ok) throw new Error('Failed to open saved project.');
      const data = (await resp.json()) as { project: ProjectRecord };
      const p = data.project;
      setActiveProjectId(p.id);
      setSaveAsReturnToProjectId(p.id);
      setProjectName(p.name);
      setPreset(p.preset);
      setHardwareConfig(p.hardwareConfig);
      setGraph(p.nodeGraph);
      setInoCode(p.generatedIno);
      hasManualCodeEditRef.current = false;
      setIsPresetMode(false);
      setHasUnsavedChanges(false);
      setHistoryPast([]);
      setHistoryFuture([]);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      try {
        localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, p.id);
      } catch {
        // ignore
      }
      setSavedProjects((prev) => {
        const exists = prev.some((x) => x.id === p.id);
        return exists ? prev.map((x) => (x.id === p.id ? p : x)) : [p, ...prev];
      });
      const bResp = await fetch(`/api/projects/${encodeURIComponent(p.id)}/builds`).catch(() => null);
      if (bResp?.ok) {
        const bData = (await bResp.json()) as { builds: FirmwareBuildRecord[] };
        setLatestBuild(bData.builds.length > 0 ? bData.builds[0] : null);
      } else {
        setLatestBuild(null);
      }
      appendLog('system', `Opened saved project "${p.name}".`, 'info');
    } catch (err) {
      appendLog('system', (err as Error).message, 'error');
    }
  };

  const handleRenameProject = async (targetId: string, rawName: string) => {
    const trimmed = rawName.trim().slice(0, 120);
    if (!trimmed) {
      setRenamingProjectId(null);
      return;
    }
    setProjectActionBusy(true);
    try {
      let record: ProjectRecord | null = null;
      if (!isPresetMode && targetId === activeProjectId) {
        record = {
          id: activeProjectId,
          name: trimmed,
          preset,
          hardwareConfig,
          nodeGraph: graph,
          generatedIno: inoCode,
          updatedAt: new Date().toISOString(),
        };
      } else {
        const getResp = await fetch(`/api/projects/${encodeURIComponent(targetId)}`);
        if (!getResp.ok) throw new Error('Failed to load project for rename.');
        const getData = (await getResp.json()) as { project: ProjectRecord };
        record = { ...getData.project, name: trimmed };
      }

      const resp = await fetch(`/api/projects/${encodeURIComponent(targetId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: record.name,
          preset: record.preset,
          hardwareConfig: record.hardwareConfig,
          nodeGraph: record.nodeGraph,
          generatedIno: record.generatedIno,
        }),
      });
      if (!resp.ok) throw new Error('Failed to rename project.');
      const data = (await resp.json()) as { project: ProjectRecord };
      setSavedProjects((prev) =>
        prev.map((p) => (p.id === data.project.id ? data.project : p)),
      );
      if (targetId === activeProjectId) {
        setProjectName(data.project.name);
      }
      setRenamingProjectId(null);
      appendLog('system', `Renamed project to "${data.project.name}".`, 'success');
    } catch (err) {
      appendLog('system', (err as Error).message, 'error');
    } finally {
      setProjectActionBusy(false);
    }
  };

  const handleDeleteProject = async (targetId: string) => {
    const target = savedProjects.find((p) => p.id === targetId);
    setProjectActionBusy(true);
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(targetId)}`, {
        method: 'DELETE',
      });
      if (!resp.ok) throw new Error('Failed to delete project.');
      const remaining = savedProjects.filter((p) => p.id !== targetId);
      setSavedProjects(remaining);
      setDeletingProjectId(null);
      setRenamingProjectId((cur) => (cur === targetId ? null : cur));
      appendLog('system', `Deleted project "${target?.name || targetId}".`, 'info');

      if (saveAsReturnToProjectId === targetId) {
        setSaveAsReturnToProjectId(remaining[0]?.id || DEFAULT_PROJECT_ID);
      }

      if (!isPresetMode && activeProjectId === targetId) {
        if (remaining.length > 0) {
          await handleOpenSavedProject(remaining[0].id);
        } else {
          try {
            localStorage.removeItem(ACTIVE_PROJECT_STORAGE_KEY);
          } catch {
            // ignore
          }
          handleSelectPreset('YOLO-Swift');
        }
      }
    } catch (err) {
      appendLog('system', (err as Error).message, 'error');
    } finally {
      setProjectActionBusy(false);
    }
  };

  const handleSelectPreset = (nextPreset: string) => {
    if (!nextPreset) return;
    if (!isPresetMode) {
      setSaveAsReturnToProjectId(activeProjectId);
    }
    const loaded = getPresetGraph(nextPreset);
    const freshIno = generateArduinoSketch(
      loaded.graph,
      loaded.hardwareConfig,
      computeSketchClassNames(
        loaded.graph,
        deviceModelInfo,
        dataset.classNames,
        trainingJobs,
        lastKnownDeviceClasses,
      ),
    );
    setPreset(nextPreset);
    setActivePresetName(nextPreset);
    setIsPresetMode(true);
    setHasUnsavedChanges(false);
    setHistoryPast([]);
    setHistoryFuture([]);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setHardwareConfig(loaded.hardwareConfig);
    setGraph(loaded.graph);
    applyGeneratedIno(freshIno);
    appendLog(
      'system',
      `Opened read-only preset example "${nextPreset}". Original saved projects are untouched — click "Save As Project..." to edit or build.`,
      'info',
    );
  };

  const handleSaveProject = async () => {
    if (isPresetMode) {
      openSaveAsModal(null);
      return;
    }
    setSavingProject(true);
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(activeProjectId)}`, {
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
      const data = (await resp.json()) as { project: ProjectRecord };
      setSavedProjects((prev) => {
        const exists = prev.some((p) => p.id === data.project.id);
        return exists
          ? prev.map((p) => (p.id === data.project.id ? data.project : p))
          : [data.project, ...prev];
      });
      setHasUnsavedChanges(false);
      appendLog('system', `Project "${projectName}" saved to database.`, 'success');
    } catch (err) {
      appendLog('system', (err as Error).message, 'error');
    } finally {
      setSavingProject(false);
    }
  };

  const handleConfirmSaveAs = async () => {
    const trimmed = saveAsName.trim().slice(0, 120);
    if (!trimmed) {
      setSaveAsError('Please enter a project name.');
      return;
    }
    setSaveAsSubmitting(true);
    setSaveAsError(null);
    const newId = slugifyProjectId(trimmed);
    const pendingAction = saveAsPendingAction;
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(newId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmed,
          preset: isPresetMode ? activePresetName : preset,
          hardwareConfig,
          nodeGraph: graph,
          generatedIno: inoCode,
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        throw new Error(`Failed to save new project (${resp.status})${errText ? `: ${errText.slice(0, 100)}` : ''}`);
      }
      const data = (await resp.json()) as { project: ProjectRecord };
      const created = data.project;
      setSavedProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
      setActiveProjectId(created.id);
      setSaveAsReturnToProjectId(created.id);
      setProjectName(created.name);
      setPreset(created.preset);
      setIsPresetMode(false);
      setHasUnsavedChanges(false);
      setHistoryPast([]);
      setHistoryFuture([]);
      setLatestBuild(null);
      try {
        localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, created.id);
      } catch {
        // ignore
      }
      setSaveAsModalOpen(false);
      setSaveAsPendingAction(null);
      appendLog(
        'system',
        `Saved editable project copy "${created.name}" (from preset "${created.preset}").`,
        'success',
      );
      if (pendingAction === 'compile') {
        void compileFirmware(false, created.id);
      } else if (pendingAction === 'deploy') {
        if (!xiaoConnected || !espMonitorRef.current) {
          appendLog('build', 'Project saved. Connect XIAO ESP32S3 via USB to deploy & flash.', 'warn');
          setConsoleTab('build');
        } else {
          void compileFirmware(true, created.id);
        }
      } else if (pendingAction === 'flash') {
        appendLog('build', 'Project saved. Compile this new project first before flashing.', 'warn');
        setConsoleTab('build');
      }
    } catch (err) {
      setSaveAsError((err as Error).message);
    } finally {
      setSaveAsSubmitting(false);
    }
  };

  const handleSaveVersion = async (
    label: string,
    notes: string,
  ): Promise<ProjectVersionSummary> => {
    if (isPresetMode) {
      throw new Error('Presets are read-only examples. Use "Save As Project..." first to save version snapshots.');
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    try {
      // Ensure parent project row exists in SQLite before creating snapshot
      const ensureResp = await fetch(`/api/projects/${encodeURIComponent(activeProjectId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          name: projectName,
          preset,
          hardwareConfig,
          nodeGraph: graph,
          generatedIno: inoCode,
        }),
      });
      if (!ensureResp.ok) {
        const errText = await ensureResp.text().catch(() => '');
        throw new Error(
          `Failed to sync project before saving version (HTTP ${ensureResp.status})${
            errText ? `: ${errText.slice(0, 120)}` : ''
          }`,
        );
      }
      setHasUnsavedChanges(false);

      const resp = await fetch(`/api/projects/${encodeURIComponent(activeProjectId)}/versions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          label,
          notes,
          preset,
          hardwareConfig,
          nodeGraph: graph,
          generatedIno: inoCode,
        }),
      });
      const rawText = await resp.text();
      let data: { version?: ProjectVersionSummary; error?: string; requestId?: string } = {};
      try {
        data = JSON.parse(rawText) as {
          version?: ProjectVersionSummary;
          error?: string;
          requestId?: string;
        };
      } catch {
        throw new Error(`Unexpected server response (HTTP ${resp.status}).`);
      }
      if (!resp.ok || !data.version) {
        const ref = data.requestId ? ` [ref: ${data.requestId}]` : '';
        throw new Error(`${data.error || `Failed to save version (HTTP ${resp.status})`}${ref}`);
      }
      appendLog(
        'system',
        `Saved version "${data.version.label}" (${data.version.nodeCount} blocks, ${data.version.edgeCount} wires).`,
        'success',
      );
      return data.version;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('Save version timed out after 15s. Please retry.');
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
  };

  const normalizeImportedGraphAndHw = (
    rawGraph: SerializedGraph,
    rawHw: unknown,
    fallbackPreset: string,
  ): {
    graph: SerializedGraph;
    hardwareConfig: HardwareConfig;
    droppedNodes: number;
    droppedEdges: number;
  } => {
    const basePreset = getPresetGraph(fallbackPreset);
    const hwObj =
      rawHw && typeof rawHw === 'object' && !Array.isArray(rawHw)
        ? (rawHw as Partial<HardwareConfig>)
        : {};
    const mergedHw: HardwareConfig = {
      ...basePreset.hardwareConfig,
      ...hwObj,
      boardTarget: 'XIAO_ESP32S3',
      visionModule: 'Grove_Vision_AI_V2',
      sensor: 'OV5647',
      transport: hwObj.transport === 'i2c' ? 'i2c' : 'uart',
      baudRate:
        typeof hwObj.baudRate === 'number' && Number.isFinite(hwObj.baudRate)
          ? hwObj.baudRate
          : basePreset.hardwareConfig.baudRate,
    };

    const catalogByKind = new Map(NODE_CATALOG.map((c) => [c.kind, c]));
    const seenNodeIds = new Set<string>();
    const cleanNodes: SerializedGraph['nodes'] = [];
    for (const n of rawGraph.nodes) {
      if (
        !n ||
        typeof n.id !== 'string' ||
        !n.id.trim() ||
        seenNodeIds.has(n.id) ||
        !n.data ||
        !catalogByKind.has(n.data.kind) ||
        !n.position ||
        !Number.isFinite(n.position.x) ||
        !Number.isFinite(n.position.y)
      ) {
        continue;
      }
      const cat = catalogByKind.get(n.data.kind)!;
      const safeParams =
        n.data.params && typeof n.data.params === 'object' && !Array.isArray(n.data.params)
          ? { ...cat.defaultParams, ...n.data.params }
          : { ...cat.defaultParams };
      seenNodeIds.add(n.id);
      cleanNodes.push({
        id: n.id,
        type: 'studioNode',
        position: { x: Number(n.position.x), y: Number(n.position.y) },
        data: {
          ...n.data,
          kind: cat.kind,
          category: cat.category,
          title: typeof n.data.title === 'string' && n.data.title.trim() ? n.data.title : cat.title,
          params: safeParams,
        },
      });
    }

    const seenEdgeIds = new Set<string>();
    const cleanEdges: SerializedGraphEdge[] = [];
    for (const e of rawGraph.edges) {
      if (
        !e ||
        typeof e.id !== 'string' ||
        !e.id.trim() ||
        seenEdgeIds.has(e.id) ||
        !seenNodeIds.has(e.source) ||
        !seenNodeIds.has(e.target)
      ) {
        continue;
      }
      seenEdgeIds.add(e.id);
      cleanEdges.push({
        ...e,
        enabled: e.enabled !== false,
      });
    }

    return {
      graph: { nodes: cleanNodes, edges: cleanEdges },
      hardwareConfig: mergedHw,
      droppedNodes: rawGraph.nodes.length - cleanNodes.length,
      droppedEdges: rawGraph.edges.length - cleanEdges.length,
    };
  };

  const handleRestoreVersion = (version: ProjectVersionRecord) => {
    if (isPresetMode) {
      openSaveAsModal(null, 'Presets are read-only examples. Save As a project copy before restoring versions.');
      return;
    }
    const nextPreset = version.preset || preset;
    const normalized = normalizeImportedGraphAndHw(
      version.nodeGraph,
      version.hardwareConfig,
      nextPreset,
    );
    if (normalized.graph.nodes.length === 0) {
      appendLog(
        'system',
        `[VersionHistory] Version "${version.label}" has no valid blocks; restore aborted.`,
        'error',
      );
      return;
    }
    setPreset(nextPreset);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    commitGraphState(normalized.graph, normalized.hardwareConfig, `Load: ${version.label}`);
    if (typeof version.generatedIno === 'string' && version.generatedIno.trim()) {
      const regenerated = generateArduinoSketch(
        normalized.graph,
        normalized.hardwareConfig,
        computeSketchClassNames(
          normalized.graph,
          deviceModelInfo,
          dataset.classNames,
          trainingJobs,
          lastKnownDeviceClasses,
        ),
      );
      setInoCode(version.generatedIno);
      // Preserve custom restored sketch from automatic class-label regeneration overwrite
      hasManualCodeEditRef.current = version.generatedIno !== regenerated;
    }
    const dropNote =
      normalized.droppedNodes > 0 || normalized.droppedEdges > 0
        ? ` (sanitized: skipped ${normalized.droppedNodes} block(s), ${normalized.droppedEdges} wire(s))`
        : '';
    appendLog(
      'system',
      `Loaded version "${version.label}" (${normalized.graph.nodes.length} blocks, ${normalized.graph.edges.length} wires)${dropNote}. Press Ctrl+Z to undo.`,
      normalized.droppedNodes > 0 || normalized.droppedEdges > 0 ? 'warn' : 'info',
    );
  };

  const handleExportProjectJson = () => {
    try {
      const slug =
        projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
      const payload = {
        format: 'grove-vision-studio-project-v1',
        exportedAt: new Date().toISOString(),
        name: projectName,
        preset,
        hardwareConfig,
        nodeGraph: graph,
        generatedIno: inoCode,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `grove-studio-${slug}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      appendLog(
        'system',
        `Exported project backup JSON (${graph.nodes.length} blocks, ${graph.edges.length} wires).`,
        'success',
      );
    } catch (err) {
      appendLog('system', `Export JSON failed: ${(err as Error).message}`, 'error');
    }
  };

  const handleImportProjectJson = async (file: File): Promise<string> => {
    if (isPresetMode) {
      throw new Error('Presets are read-only examples. Click "Save As Project..." or "Back to Project" before importing JSON.');
    }
    const text = await file.text();
    let parsed: Record<string, unknown>;
    try {
      const raw = JSON.parse(text) as unknown;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('Root JSON value must be an object.');
      }
      parsed = raw as Record<string, unknown>;
    } catch {
      throw new Error('Invalid JSON file.');
    }
    const rawGraph = parsed.nodeGraph as SerializedGraph | undefined;
    if (!rawGraph || !Array.isArray(rawGraph.nodes) || !Array.isArray(rawGraph.edges)) {
      throw new Error('JSON file is missing nodeGraph (nodes/edges arrays).');
    }
    if (!parsed.hardwareConfig || typeof parsed.hardwareConfig !== 'object' || Array.isArray(parsed.hardwareConfig)) {
      throw new Error('JSON file is missing a valid hardwareConfig object.');
    }
    const nextPreset =
      typeof parsed.preset === 'string' && parsed.preset.trim() ? parsed.preset.trim() : preset;
    const normalized = normalizeImportedGraphAndHw(rawGraph, parsed.hardwareConfig, nextPreset);
    if (normalized.graph.nodes.length === 0) {
      throw new Error('No valid Grove Vision Studio blocks found in JSON.');
    }
    if (typeof parsed.name === 'string' && parsed.name.trim()) {
      setProjectName(parsed.name.trim().slice(0, 120));
    }
    setPreset(nextPreset);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    commitGraphState(normalized.graph, normalized.hardwareConfig, `Import: ${file.name}`);
    if (typeof parsed.generatedIno === 'string' && parsed.generatedIno.trim()) {
      const regenerated = generateArduinoSketch(
        normalized.graph,
        normalized.hardwareConfig,
        computeSketchClassNames(
          normalized.graph,
          deviceModelInfo,
          dataset.classNames,
          trainingJobs,
          lastKnownDeviceClasses,
        ),
      );
      setInoCode(parsed.generatedIno);
      hasManualCodeEditRef.current = parsed.generatedIno !== regenerated;
    }
    const summary = `Imported "${file.name}" (${normalized.graph.nodes.length} blocks, ${normalized.graph.edges.length} wires)${
      normalized.droppedNodes > 0 || normalized.droppedEdges > 0
        ? ` — skipped ${normalized.droppedNodes} invalid/duplicate block(s), ${normalized.droppedEdges} dangling/duplicate wire(s)`
        : ''
    }. Press Ctrl+Z to undo.`;
    appendLog(
      'system',
      summary,
      normalized.droppedNodes > 0 || normalized.droppedEdges > 0 ? 'warn' : 'success',
    );
    return summary;
  };

  const handleToggleTransport = () => {
    if (isPresetMode) {
      openSaveAsModal(null, 'Presets are read-only examples. Save As Project to switch UART / I2C transport.');
      return;
    }
    const nextTransport = hardwareConfig.transport === 'uart' ? 'i2c' : 'uart';
    const nextConfig: HardwareConfig = { ...hardwareConfig, transport: nextTransport };
    const nextKind = nextTransport === 'i2c' ? 'sscma_i2c_client' : 'sscma_uart_client';
    const oldKind = nextTransport === 'i2c' ? 'sscma_uart_client' : 'sscma_i2c_client';
    const nextNodes = graph.nodes.map((n) =>
      n.data.kind === oldKind ? { ...n, data: createNodeDataFromKind(nextKind) } : n,
    );
    const nextGraph = { ...graph, nodes: nextNodes };
    commitGraphState(nextGraph, nextConfig, `Switch Transport to ${nextTransport.toUpperCase()}`);
    appendLog(
      'system',
      `Switched Grove Vision V2 ↔ XIAO ESP32S3 transport to ${nextTransport.toUpperCase()}.`,
      'info',
    );
  };

  // WebSerial connections
  const handleConnectGrove = async () => {
    try {
      await sscmaRef.current?.connect(hardwareConfig.baudRate, {
        getConflictReason: (port) =>
          espMonitorRef.current?.getPort() === port
            ? 'Port ini sedang dipakai oleh monitor XIAO ESP32S3. Klik Disconnect pada XIAO terlebih dahulu sebelum Connect Grove V2.'
            : null,
      });
      setGroveConnected(true);
      setConsoleTab('serial');
      appendLog(
        'serial',
        'Waiting briefly for Grove Vision V2 boot window before querying AT+ID? / AT+MODEL? / AT+INFO?...',
        'info',
      );
      await sscmaRef.current?.waitForBootAndQueryInfo();
    } catch (err) {
      const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
      if (name === 'NotFoundError') {
        appendLog('serial', 'Pemilihan port serial dibatalkan.', 'info');
      } else {
        appendLog('serial', (err as Error).message, 'error');
      }
      setConsoleTab('serial');
    }
  };

  const handleDisconnectGrove = async () => {
    await sscmaRef.current?.disconnect();
    setGroveConnected(false);
    setIsInvoking(false);
    setDeviceModelInfo(null);
  };

  const handleRefreshDeviceModel = async () => {
    if (!groveConnected || !sscmaRef.current) {
      appendLog('serial', 'Connect Grove Vision AI V2 before refreshing model metadata.', 'warn');
      return;
    }
    try {
      if (sscmaRef.current.isInBootloaderMenu()) {
        await sscmaRef.current.waitForBootAndQueryInfo();
      } else {
        await sscmaRef.current.queryDeviceInfo();
      }
    } catch (err) {
      appendLog('serial', `Failed to query device model info: ${(err as Error).message}`, 'warn');
    }
  };

  const handleConnectXiao = async () => {
    try {
      await espMonitorRef.current?.selectAndConnect(115200, {
        getConflictReason: (port) =>
          sscmaRef.current?.getPort() === port
            ? 'Port ini sedang dipakai oleh Grove Vision V2. Putuskan koneksi Grove V2 terlebih dahulu sebelum Connect XIAO.'
            : null,
      });
      setXiaoConnected(true);
      setConsoleTab('serial');
    } catch (err) {
      const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
      if (name === 'NotFoundError') {
        appendLog('serial', 'Pemilihan port serial XIAO dibatalkan.', 'info');
      } else {
        appendLog('serial', (err as Error).message, 'error');
      }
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
      const upper = cmd.trim().toUpperCase();
      if (/^AT\+INVOKE=-1\b/.test(upper)) {
        setIsInvoking(true);
      } else if (/^AT\+BREAK\b/.test(upper)) {
        setIsInvoking(false);
      }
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
      if (trainPollRef.current !== null) {
        clearInterval(trainPollRef.current);
        trainPollRef.current = null;
      }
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
  const compileFirmware = async (flashAfterBuild = false, overrideProjectId?: string) => {
    if (isPresetMode && !overrideProjectId) {
      openSaveAsModal(flashAfterBuild ? 'deploy' : 'compile');
      return;
    }
    if (isCompiling || isFlashingXiaoRef.current) {
      appendLog('build', 'A firmware compile or flash operation is already in progress.', 'warn');
      return;
    }
    const targetProjectId = overrideProjectId || activeProjectId;
    buildEsRef.current?.close();
    buildEsRef.current = null;
    setIsCompiling(true);
    setConsoleTab('build');
    appendLog(
      'build',
      `Class labels baked into sketch: ${
        sketchClassNames.length > 0
          ? sketchClassNames.join(', ')
          : 'none (XIAO will auto-read AT+INFO? from Grove V2 over UART on boot)'
      }`,
      'info',
    );
    appendLog('build', 'Submitting sketch to arduino-cli compiler...', 'info');

    try {
      const resp = await fetch('/api/firmware/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: targetProjectId,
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

  const handleFlashXiaoOnly = async () => {
    if (isPresetMode) {
      openSaveAsModal('flash');
      return;
    }
    if (isCompiling || isFlashingXiaoRef.current) {
      appendLog('build', 'A firmware compile or flash operation is already in progress.', 'warn');
      return;
    }
    if (!xiaoConnected || !espMonitorRef.current) {
      appendLog('build', 'Connect XIAO ESP32S3 via USB before flashing firmware.', 'warn');
      setConsoleTab('build');
      return;
    }
    if (latestBuild?.status !== 'succeeded' || !latestBuild.appBinKey) {
      appendLog('build', 'No compiled firmware artifact yet. Run Compile first.', 'warn');
      setConsoleTab('build');
      return;
    }
    setConsoleTab('build');
    await flashCompiledBuildToXiao({
      bootloaderKey: latestBuild.bootloaderKey,
      partitionsKey: latestBuild.partitionsKey,
      appBinKey: latestBuild.appBinKey,
    });
  };

  const handleDeployAndFlash = async () => {
    if (isPresetMode) {
      openSaveAsModal('deploy');
      return;
    }
    if (isCompiling || isFlashingXiaoRef.current) {
      appendLog('build', 'Firmware deploy is already running.', 'warn');
      return;
    }
    if (!xiaoConnected || !espMonitorRef.current) {
      appendLog('build', 'Connect XIAO ESP32S3 via USB before deploying & flashing firmware.', 'warn');
      setConsoleTab('build');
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
    if (
      isSubmittingTrainingRef.current ||
      activeTrainingJob?.status === 'queued' ||
      activeTrainingJob?.status === 'running' ||
      activeTrainingJob?.status === 'compiling_vela'
    ) {
      appendLog('training', 'A training/Vela job is already running. Wait for it to finish before starting another.', 'warn');
      return;
    }

    isSubmittingTrainingRef.current = true;
    setIsSubmittingTraining(true);
    trainEsRef.current?.close();
    trainEsRef.current = null;
    if (trainPollRef.current !== null) {
      clearInterval(trainPollRef.current);
      trainPollRef.current = null;
    }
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

      const upsertTrainingJob = (job: TrainingJobRecord) => {
        setActiveTrainingJob(job);
        setTrainingJobs((prev) => {
          const idx = prev.findIndex((item) => item.id === job.id);
          if (idx === -1) return [job, ...prev];
          const next = [...prev];
          next[idx] = job;
          return next;
        });
      };

      const jobId = data.jobId;
      const jobResp = await fetch(`/api/training/jobs/${encodeURIComponent(jobId)}`);
      if (jobResp.ok) {
        const j = (await jobResp.json()) as { job: TrainingJobRecord };
        upsertTrainingJob(j.job);
      }

      const es = new EventSource(`/api/events/${encodeURIComponent(data.channel)}`);
      trainEsRef.current = es;
      let completed = false;
      let notifiedDisconnect = false;

      const stopFallbackPolling = () => {
        if (trainPollRef.current !== null) {
          clearInterval(trainPollRef.current);
          trainPollRef.current = null;
        }
      };

      const syncJobSnapshot = async (): Promise<TrainingJobRecord | null> => {
        const finalResp = await fetch(`/api/training/jobs/${encodeURIComponent(jobId)}`).catch(() => null);
        if (!finalResp?.ok) return null;
        const j = (await finalResp.json()) as { job: TrainingJobRecord };
        upsertTrainingJob(j.job);
        if (j.job.status === 'completed' || j.job.status === 'failed') {
          completed = true;
          stopFallbackPolling();
          es.close();
          if (trainEsRef.current === es) trainEsRef.current = null;
        }
        return j.job;
      };

      const startFallbackPolling = () => {
        if (trainPollRef.current !== null || completed) return;
        trainPollRef.current = setInterval(() => {
          if (completed) {
            stopFallbackPolling();
            return;
          }
          void syncJobSnapshot();
        }, 2500);
      };

      es.addEventListener('ready', () => {
        if (notifiedDisconnect && !completed) {
          notifiedDisconnect = false;
          stopFallbackPolling();
          appendLog('training', 'Training event stream reconnected.', 'info');
        }
      });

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
        stopFallbackPolling();
        es.close();
        if (trainEsRef.current === es) trainEsRef.current = null;
        await syncJobSnapshot();
      });

      es.onerror = async () => {
        if (completed) return;
        if (!notifiedDisconnect) {
          notifiedDisconnect = true;
          appendLog(
            'training',
            'Training event stream interrupted — syncing job status & reconnecting...',
            'warn',
          );
        }
        const snap = await syncJobSnapshot();
        if (!completed && (!snap || snap.status === 'queued' || snap.status === 'running' || snap.status === 'compiling_vela')) {
          if (es.readyState === EventSource.CLOSED && trainEsRef.current === es) {
            trainEsRef.current = null;
          }
          startFallbackPolling();
        }
      };
    } catch (err) {
      appendLog('training', (err as Error).message, 'error');
    } finally {
      isSubmittingTrainingRef.current = false;
      setIsSubmittingTraining(false);
    }
  };

  // Flash Vela .tflite (direct WE2 model slot @ 0x400000) or combined .img (@ 0x000000) via WebSerial XMODEM
  const handleFlashVelaModel = async (opts: {
    modelKey?: string;
    localFile?: File;
    flashAddress?: number;
    modelName?: string;
    classNames?: string[];
  }) => {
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
    let flashSucceeded = false;
    let isModelSlot = false;
    let flashedLabel = 'model_int8_vela.tflite';
    let flashedBytesLen = 0;
    let flashedAddress = DEFAULT_WE2_MODEL_ADDRESS;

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

      const rawTflite = isRawTfliteFlatbuffer(bytes);
      const targetAddress = rawTflite ? (opts.flashAddress ?? DEFAULT_WE2_MODEL_ADDRESS) : 0;
      flashedLabel = label;
      flashedBytesLen = bytes.byteLength;
      flashedAddress = targetAddress;

      setConsoleTab('serial');
      setXmodemProgress({
        active: true,
        percent: 0,
        label: rawTflite
          ? `Preparing ${label} → ${formatHexAddress(targetAddress)}`
          : `Flashing firmware ${label} → 0x000000`,
      });
      const port = await sscmaRef.current.pauseReaderForFlash();
      let flashResult: { targetAddress: number; bytesSent: number; isModelSlot: boolean; rebootSent: boolean } | null = null;
      try {
        let currentPhase: 'bootloader' | 'preamble' | 'model' | 'reboot' = 'bootloader';
        flashResult = await flashTfliteViaXmodem({
          port,
          tfliteBytes: bytes,
          fileName: label,
          modelAddress: targetAddress,
          autoReset: true,
          onLog: (m) => appendLog('serial', m, 'info'),
          onPhase: (phase) => {
            currentPhase = phase;
            if (phase === 'bootloader') {
              setXmodemProgress({ active: true, percent: 0, label: 'Entering WE2 bootloader (RTS / press RST)...' });
            } else if (phase === 'preamble') {
              setXmodemProgress({
                active: true,
                percent: 1,
                label: `Sending 128B preamble (${formatHexAddress(targetAddress)})...`,
              });
            } else if (phase === 'reboot') {
              setXmodemProgress({ active: true, percent: 100, label: 'Rebooting Grove Vision AI V2...' });
            }
          },
          onProgress: (percent, sent, total) => {
            if (currentPhase === 'model') {
              setXmodemProgress({
                active: true,
                percent,
                label: `${rawTflite ? 'XMODEM-CRC' : 'XMODEM-1K'} ${label} (${sent}/${total} packets)`,
              });
            }
          },
        });
        flashSucceeded = true;
        isModelSlot = flashResult.isModelSlot;
        appendLog(
          'serial',
          isModelSlot
            ? `Successfully flashed ${label} to Grove Vision AI V2 slot ${formatHexAddress(flashedAddress)}!`
            : `Successfully flashed ${label} to Grove Vision AI V2!`,
          'success',
        );
      } finally {
        if (sscmaRef.current.isStreamAlive()) {
          sscmaRef.current.resumeReaderAfterFlash();
        } else {
          await sscmaRef.current.disconnect();
          setGroveConnected(false);
        }
        setTimeout(() => setXmodemProgress({ active: false, percent: 0, label: '' }), 1500);
      }

      // Match SenseCraft Web Toolkit: wait for WE2 reboot into SSCMA, then sync AT+INFO (only when we have known labels) & query slot metadata
      if (flashSucceeded && isModelSlot && sscmaRef.current?.isStreamAlive()) {
        const modelDisplayName = (opts.modelName || flashedLabel).replace(/\.tflite$/i, '');
        const explicitClassNames =
          opts.classNames && opts.classNames.length > 0 ? opts.classNames : undefined;
        const isLocalUnlabeledFlash = Boolean(opts.localFile) && !explicitClassNames;
        const classNamesToSync = explicitClassNames ?? (dataset.classNames.length > 0 ? dataset.classNames : ['object']);
        void (async () => {
          await sleepMs(2200);
          if (!sscmaRef.current?.isStreamAlive() || isFlashingGroveRef.current) return;
          try {
            if (isLocalUnlabeledFlash) {
              appendLog(
                'serial',
                `[WE2 Flasher] Skipped overwriting AT+INFO classes for local file "${modelDisplayName}" (keeps generic labels instead of project dataset).`,
                'info',
              );
              await sscmaRef.current.setModelInfo({
                name: modelDisplayName,
                classes: [],
                sizeBytes: flashedBytesLen,
              });
            } else {
              appendLog(
                'serial',
                `[WE2 Flasher] Syncing AT+INFO metadata (model: ${modelDisplayName}, classes: ${classNamesToSync.join(', ')})...`,
                'info',
              );
              await sscmaRef.current.setModelInfo({
                name: modelDisplayName,
                classes: classNamesToSync,
                sizeBytes: flashedBytesLen,
              });
            }
            await sleepMs(150);
            await sscmaRef.current.queryDeviceInfo();
          } catch (syncErr) {
            appendLog(
              'serial',
              `Post-flash AT+INFO sync skipped (board may still be rebooting): ${(syncErr as Error).message}`,
              'warn',
            );
          }
        })();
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
  const selectedEdge = useMemo(
    () => graph.edges.find((e) => e.id === selectedEdgeId) ?? null,
    [graph.edges, selectedEdgeId],
  );

  const livePreviewClassInfo = useMemo(() => {
    if (groveConnected) {
      if (deviceModelInfo?.hasInfoMetadata && deviceModelInfo.classes.length > 0) {
        return {
          names: deviceModelInfo.classes,
          source: 'Device AT+INFO',
        };
      }
      return {
        names: [] as string[],
        source: 'Generic (no AT+INFO)',
      };
    }
    return {
      names: dataset.classNames,
      source: 'Project Dataset',
    };
  }, [groveConnected, deviceModelInfo, dataset.classNames]);

  const sketchClassNames = useMemo(
    () => computeSketchClassNames(graph, deviceModelInfo, dataset.classNames, trainingJobs, lastKnownDeviceClasses),
    [graph, deviceModelInfo, dataset.classNames, trainingJobs, lastKnownDeviceClasses],
  );
  const sketchClassKey = sketchClassNames.join('\u0001');

  const lastSyncedClassKeyRef = useRef<string | null>(null);
  // Auto-sync CLASS_NAMES[] in generated sketch whenever resolved labels change (unless user hand-edited .ino)
  useEffect(() => {
    if (lastSyncedClassKeyRef.current === null) {
      lastSyncedClassKeyRef.current = sketchClassKey;
      return;
    }
    if (lastSyncedClassKeyRef.current === sketchClassKey) return;
    lastSyncedClassKeyRef.current = sketchClassKey;
    if (hasManualCodeEditRef.current) return;
    setInoCode(generateArduinoSketch(graph, hardwareConfig, sketchClassNames));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sketchClassKey]);

  const knowledgeGraph = useMemo(() => {
    const SECRET_PARAM_KEYS = new Set(['password', 'apPassword', 'staPassword', 'authHeader']);
    const redactParams = (params: Record<string, string | number | boolean>) => {
      const out: Record<string, string | number | boolean> = {};
      for (const [k, v] of Object.entries(params || {})) {
        out[k] = SECRET_PARAM_KEYS.has(k) && String(v).trim() ? '***redacted***' : v;
      }
      return out;
    };
    const nodesById = new Map(graph.nodes.map((n) => [n.id, n]));
    return {
      projectName,
      preset,
      transport: hardwareConfig.transport,
      baudRate: hardwareConfig.baudRate,
      validation: graphValidation,
      activeGroveV2Model: {
        connected: groveConnected,
        name: deviceModelInfo?.name ?? null,
        size: deviceModelInfo?.size ?? null,
        address: deviceModelInfo?.address ?? null,
        hasInfoMetadata: deviceModelInfo?.hasInfoMetadata ?? false,
        liveLabels: livePreviewClassInfo.names,
        labelSource: livePreviewClassInfo.source,
      },
      dataset: {
        name: dataset.name,
        classNames: dataset.classNames,
        sampleCount: dataset.samples?.length ?? 0,
      },
      trainedModels: trainingJobs
        .filter((j) => j.status === 'completed' && Boolean(j.tfliteVelaKey))
        .slice(0, 10)
        .map((j) => ({
          id: j.id,
          modelArch: j.modelArch,
          inputSize: j.hyperparams.inputSize,
          map50: j.metrics.latestMap50,
          modelSizeKb: j.metrics.modelSizeKb,
          npuSramKb: j.metrics.npuSramKb,
          classNames: j.classNames ?? null,
        })),
      nodes: graph.nodes.map((n) => ({
        id: n.id,
        kind: n.data.kind,
        title: n.data.title,
        category: n.data.category,
        runtimeTarget: getNodeRuntimeTarget(n.data.kind).label,
        params: redactParams(n.data.params),
      })),
      edges: graph.edges.map((e) => {
        const src = nodesById.get(e.source);
        const dst = nodesById.get(e.target);
        const inferred =
          src && dst ? inferEdgeContract(src.data.kind, dst.data.kind) : { signalType: 'data', label: 'Signal' };
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          signalType: e.signalType ?? inferred.signalType,
          label: e.label ?? inferred.label,
          enabled: e.enabled !== false,
          ...(e.notes ? { notes: e.notes } : {}),
        };
      }),
      availableCatalogKinds: NODE_CATALOG.map((c) => ({
        kind: c.kind,
        category: c.category,
        title: c.title,
        acceptsIncoming: nodeAcceptsIncoming(c.kind),
        allowsOutgoing: nodeAllowsOutgoing(c.kind),
        rule: getAllowedConnectionRule(c.kind),
        defaultParams: c.defaultParams,
      })),
    };
  }, [
    projectName,
    preset,
    hardwareConfig.transport,
    hardwareConfig.baudRate,
    graph,
    graphValidation,
    groveConnected,
    deviceModelInfo,
    livePreviewClassInfo,
    dataset,
    trainingJobs,
  ]);

  const liveAgentStateRef = useRef({
    graph,
    hardwareConfig,
    inoCode,
    knowledgeGraph,
    logs,
    graphValidation,
    isPresetMode,
    xiaoConnected,
    groveConnected,
    latestBuild,
    historyPast,
    historyFuture,
    activeProjectId,
    isCompiling,
    deviceModelInfo,
    datasetClassNames: dataset.classNames,
    trainingJobs,
    lastKnownDeviceClasses,
  });
  liveAgentStateRef.current = {
    graph,
    hardwareConfig,
    inoCode,
    knowledgeGraph,
    logs,
    graphValidation,
    isPresetMode,
    xiaoConnected,
    groveConnected,
    latestBuild,
    historyPast,
    historyFuture,
    activeProjectId,
    isCompiling,
    deviceModelInfo,
    datasetClassNames: dataset.classNames,
    trainingJobs,
    lastKnownDeviceClasses,
  };

  const compileFirmwareForAgent = useCallback(async (signal?: AbortSignal): Promise<AiCompileResult> => {
    const st = liveAgentStateRef.current;
    if (st.isPresetMode) {
      return {
        status: 'failed',
        compilerLogTail: 'Read-only preset mode is active. Save As Project first before compiling.',
        errors: ['Read-only preset mode is active.'],
      };
    }
    if (signal?.aborted) {
      return {
        status: 'failed',
        compilerLogTail: 'Compile cancelled by user.',
        errors: ['Cancelled by user.'],
      };
    }
    if (st.isCompiling || isFlashingXiaoRef.current) {
      return {
        status: 'failed',
        compilerLogTail: 'Another compile or flash operation is already in progress.',
        errors: ['Build or flash already in progress.'],
      };
    }

    buildEsRef.current?.close();
    buildEsRef.current = null;
    setIsCompiling(true);
    liveAgentStateRef.current.isCompiling = true;
    setConsoleTab('build');
    const classLabels = computeSketchClassNames(
      st.graph,
      st.deviceModelInfo,
      st.datasetClassNames,
      st.trainingJobs,
      st.lastKnownDeviceClasses,
    );
    appendLog(
      'build',
      `[AI Agent] Class labels baked into sketch: ${
        classLabels.length > 0
          ? classLabels.join(', ')
          : 'none (XIAO will auto-read AT+INFO? from Grove V2 over UART on boot)'
      }`,
      'info',
    );
    appendLog('build', '[AI Agent] Submitting sketch to arduino-cli compiler...', 'info');

    const collectedLines: string[] = [];
    const errorLines: string[] = [];
    const SSE_TIMEOUT_MS = 10 * 60 * 1000 + 15_000;
    try {
      const resp = await fetch('/api/firmware/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          projectId: st.activeProjectId,
          sourceIno: st.inoCode,
        }),
      });
      const data = (await resp.json()) as { buildId?: string; channel?: string; error?: string };
      if (!resp.ok || !data.buildId || !data.channel) {
        throw new Error(data.error || 'Compilation request failed');
      }

      const buildId = data.buildId;
      return await new Promise<AiCompileResult>((resolve) => {
        const es = new EventSource(`/api/events/${encodeURIComponent(data.channel!)}`);
        buildEsRef.current = es;
        let finished = false;
        let timeoutId: number | undefined;

        const onAbort = () => {
          if (finished) return;
          appendLog('build', '[AI Agent] Stopped waiting for build stream (user cancelled).', 'warn');
          errorLines.push('Cancelled by user.');
          void finish('failed');
        };

        const finish = async (status: 'succeeded' | 'failed') => {
          if (finished) return;
          finished = true;
          if (timeoutId !== undefined) window.clearTimeout(timeoutId);
          signal?.removeEventListener('abort', onAbort);
          es.close();
          if (buildEsRef.current === es) buildEsRef.current = null;
          setIsCompiling(false);
          liveAgentStateRef.current.isCompiling = false;
          let flashSizeBytes: number | undefined;
          let serverLog = '';
          const bResp = await fetch(`/api/firmware/builds/${encodeURIComponent(buildId)}`).catch(() => null);
          if (bResp?.ok) {
            const bData = (await bResp.json()) as { build: FirmwareBuildRecord };
            setLatestBuild(bData.build);
            liveAgentStateRef.current.latestBuild = bData.build;
            flashSizeBytes = bData.build.flashSizeBytes;
            serverLog = bData.build.compilerLog || '';
          }
          const combined = (collectedLines.join('\n') || serverLog).slice(-3500);
          const derivedErrors =
            errorLines.length > 0
              ? errorLines.slice(-15)
              : status === 'failed'
                ? combined
                    .split('\n')
                    .filter((l) => /error:|fatal error:|undefined reference|does not name/i.test(l))
                    .slice(-15)
                : [];
          resolve({
            status,
            buildId,
            compilerLogTail: combined,
            errors: derivedErrors,
            flashSizeBytes,
          });
        };

        timeoutId = window.setTimeout(() => {
          if (finished) return;
          appendLog('build', '[AI Agent] Timed out waiting for arduino-cli build stream.', 'error');
          errorLines.push('Timed out waiting for arduino-cli build completion.');
          void finish('failed');
        }, SSE_TIMEOUT_MS);

        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort, { once: true });

        es.addEventListener('log', (evt) => {
          const parsed = JSON.parse((evt as MessageEvent).data) as {
            line: string;
            level?: 'info' | 'error' | 'success';
          };
          collectedLines.push(parsed.line);
          if (
            parsed.level === 'error' ||
            /error:|fatal error:|undefined reference|does not name/i.test(parsed.line)
          ) {
            errorLines.push(parsed.line);
          }
          appendLog('build', parsed.line, parsed.level || 'info');
        });

        es.addEventListener('done', (evt) => {
          const parsed = JSON.parse((evt as MessageEvent).data) as { status: 'succeeded' | 'failed' };
          void finish(parsed.status);
        });

        es.onerror = () => {
          if (finished) return;
          appendLog('build', 'Build event stream disconnected before completion.', 'error');
          errorLines.push('Build event stream disconnected before completion.');
          void finish('failed');
        };
      });
    } catch (err) {
      setIsCompiling(false);
      liveAgentStateRef.current.isCompiling = false;
      const msg = (err as Error).message || 'Compilation request failed';
      appendLog('build', msg, 'error');
      return {
        status: 'failed',
        compilerLogTail: msg,
        errors: [msg],
      };
    }
  }, [appendLog]);

  const flashXiaoForAgent = useCallback(async (): Promise<AiFlashResult> => {
    const st = liveAgentStateRef.current;
    if (st.isPresetMode) {
      return { ok: false, message: 'Read-only preset mode is active. Save As Project first.' };
    }
    if (!st.xiaoConnected || !espMonitorRef.current) {
      return { ok: false, message: 'XIAO ESP32S3 is not connected via WebSerial USB.' };
    }
    if (st.latestBuild?.status !== 'succeeded' || !st.latestBuild.appBinKey) {
      return { ok: false, message: 'No succeeded firmware build available yet. Run compile_firmware first.' };
    }
    if (st.latestBuild.sourceIno !== st.inoCode) {
      return {
        ok: false,
        message:
          'Current .ino sketch changed since the last succeeded compile. Run compile_firmware first so stale firmware is not flashed.',
      };
    }
    if (isFlashingXiaoRef.current || st.isCompiling) {
      return { ok: false, message: 'A compile or flash operation is already running.' };
    }

    isFlashingXiaoRef.current = true;
    setIsFlashingXiao(true);
    setConsoleTab('build');
    try {
      const fetchBin = async (key: string) => {
        const r = await fetch(`/api/storage/object?key=${encodeURIComponent(key)}`);
        if (!r.ok) throw new Error(`Failed to fetch ${key}`);
        return new Uint8Array(await r.arrayBuffer());
      };
      const parts: EspBinaryPart[] = [];
      if (st.latestBuild.bootloaderKey) {
        parts.push({
          address: 0x0,
          data: await fetchBin(st.latestBuild.bootloaderKey),
          name: 'bootloader.bin',
        });
      }
      if (st.latestBuild.partitionsKey) {
        parts.push({
          address: 0x8000,
          data: await fetchBin(st.latestBuild.partitionsKey),
          name: 'partitions.bin',
        });
      }
      parts.push({
        address: 0x10000,
        data: await fetchBin(st.latestBuild.appBinKey),
        name: 'sketch.ino.bin',
      });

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
      return { ok: true, message: 'XIAO ESP32S3 flashed & verified successfully!' };
    } catch (err) {
      const msg = (err as Error).message || 'Flash failed';
      appendLog('build', `Flash error: ${msg}`, 'error');
      return { ok: false, message: `Flash error: ${msg}` };
    } finally {
      isFlashingXiaoRef.current = false;
      setIsFlashingXiao(false);
    }
  }, [appendLog]);

  const aiToolHandlers = useMemo<AiAgentToolHandlers>(
    () => ({
      inspectWorkspace: (sections) => {
        const st = liveAgentStateRef.current;
        const wantAll = !sections || sections.length === 0;
        const set = new Set((sections || []).map((s) => s.toLowerCase()));
        const include = (key: string) => wantAll || set.has(key);
        const kg = st.knowledgeGraph as Record<string, unknown>;
        const SECRET_PARAM_KEYS = new Set(['password', 'apPassword', 'staPassword', 'authHeader']);
        const redactParams = (params: Record<string, string | number | boolean>) => {
          const clean: Record<string, string | number | boolean> = {};
          for (const [k, v] of Object.entries(params || {})) {
            clean[k] = SECRET_PARAM_KEYS.has(k) && String(v).trim() ? '***redacted***' : v;
          }
          return clean;
        };
        const out: Record<string, unknown> = {
          isPresetMode: st.isPresetMode,
          xiaoConnected: st.xiaoConnected,
          groveConnected: st.groveConnected,
          latestBuildStatus: st.latestBuild?.status ?? null,
          latestBuildMatchesCurrentIno: st.latestBuild ? st.latestBuild.sourceIno === st.inoCode : false,
        };
        if (include('graph')) {
          const nodesById = new Map(st.graph.nodes.map((n) => [n.id, n]));
          out.nodes = st.graph.nodes.map((n) => ({
            id: n.id,
            kind: n.data.kind,
            title: n.data.title,
            category: n.data.category,
            runtimeTarget: getNodeRuntimeTarget(n.data.kind).label,
            params: redactParams(n.data.params),
          }));
          out.edges = st.graph.edges.map((e) => {
            const src = nodesById.get(e.source);
            const dst = nodesById.get(e.target);
            const inferred =
              src && dst
                ? inferEdgeContract(src.data.kind, dst.data.kind)
                : { signalType: 'data', label: 'Signal' };
            return {
              id: e.id,
              source: e.source,
              target: e.target,
              signalType: e.signalType ?? inferred.signalType,
              label: e.label ?? inferred.label,
              enabled: e.enabled !== false,
            };
          });
        }
        if (include('validation')) {
          out.validation = validateExecutionGraph(st.graph);
        }
        if (include('hardware')) {
          out.transport = st.hardwareConfig.transport;
          out.baudRate = st.hardwareConfig.baudRate;
          out.activeGroveV2Model = kg.activeGroveV2Model;
          out.dataset = kg.dataset;
        }
        if (include('models')) {
          out.trainedModels = kg.trainedModels;
        }
        if (include('catalog')) {
          out.availableCatalogKinds = kg.availableCatalogKinds;
        }
        if (include('history')) {
          out.undoCount = st.historyPast.length;
          out.redoCount = st.historyFuture.length;
          out.nextUndoLabel = st.historyPast[st.historyPast.length - 1]?.label ?? null;
          out.nextRedoLabel = st.historyFuture[st.historyFuture.length - 1]?.label ?? null;
        }
        if (include('console_build')) {
          out.recentBuildLogs = st.logs
            .filter((l) => l.tab === 'build')
            .slice(-25)
            .map((l) => `[${l.level}] ${l.message}`);
        }
        if (include('console_serial')) {
          out.recentSerialLogs = st.logs
            .filter((l) => l.tab === 'serial')
            .slice(-20)
            .map((l) => `[${l.level}] ${l.message}`);
        }
        if (include('console_system')) {
          out.recentSystemLogs = st.logs
            .filter((l) => l.tab === 'system')
            .slice(-15)
            .map((l) => `[${l.level}] ${l.message}`);
        }
        if (include('ino')) {
          out.redactedIno = redactSecretsInIno(st.inoCode).slice(0, 7500);
        }
        return out;
      },
      getNextBlockSuggestions: (nodeId) => {
        const st = liveAgentStateRef.current;
        const node = st.graph.nodes.find((n) => n.id === nodeId);
        if (!node) {
          return { ok: false, error: `Node "${nodeId}" not found.`, suggestions: [] };
        }
        return {
          ok: true,
          sourceNode: { id: node.id, kind: node.data.kind, title: node.data.title },
          suggestions: getSuggestedNextBlocks(st.graph, nodeId),
        };
      },
      dryRunGraphActions: (actions) => {
        const st = liveAgentStateRef.current;
        const { nextGraph: _ng, ...summary } = simulateAiGraphActions(st.graph, actions);
        return summary;
      },
      applyGraphActions: (actions, summary) => {
        const st = liveAgentStateRef.current;
        if (st.isPresetMode) {
          appendLog('system', 'Read-only preset cannot be modified. Save As Project first.', 'warn');
          return {
            ok: false,
            applied: 0,
            skipped: ['Read-only preset mode is active.'],
            error: 'Read-only preset mode is active. Ask user to click Save As Project first.',
          };
        }
        const result = simulateAiGraphActions(st.graph, actions);
        if (result.applied > 0) {
          const syncedConfig = syncTransportFromGraph(result.nextGraph, st.hardwareConfig);
          const actionLabel = summary?.trim() || 'AI Agent Update';
          const nextIno = generateArduinoSketch(
            result.nextGraph,
            syncedConfig,
            computeSketchClassNames(
              result.nextGraph,
              st.deviceModelInfo,
              st.datasetClassNames,
              st.trainingJobs,
              st.lastKnownDeviceClasses,
            ),
          );
          const nextValidation = validateExecutionGraph(result.nextGraph);
          const nextPast = [
            ...st.historyPast.slice(-49),
            { graph: st.graph, hardwareConfig: st.hardwareConfig, label: actionLabel, inoCode: st.inoCode },
          ];
          lastHistoryPushRef.current = null;
          setHistoryPast(nextPast);
          setHistoryFuture([]);
          setGraph(result.nextGraph);
          setHasUnsavedChanges(true);
          if (syncedConfig !== st.hardwareConfig) setHardwareConfig(syncedConfig);
          applyGeneratedIno(nextIno);

          // Update live ref synchronously so chained tool calls in the same turn see fresh state
          liveAgentStateRef.current.graph = result.nextGraph;
          liveAgentStateRef.current.hardwareConfig = syncedConfig;
          liveAgentStateRef.current.inoCode = nextIno;
          liveAgentStateRef.current.graphValidation = nextValidation;
          liveAgentStateRef.current.historyPast = nextPast;
          liveAgentStateRef.current.historyFuture = [];

          return {
            ok: true,
            applied: result.applied,
            skipped: result.skipped,
          };
        }
        return {
          ok: false,
          applied: 0,
          skipped: result.skipped,
          error: result.skipped.join('; ') || 'No valid graph changes to apply.',
        };
      },
      patchInoCode: (search, replace, reason) => {
        const st = liveAgentStateRef.current;
        if (st.isPresetMode) {
          return { ok: false, message: 'Read-only preset mode is active. Save As Project first.' };
        }
        if (!search) {
          return { ok: false, message: 'Search snippet cannot be empty.' };
        }
        if (search === replace) {
          return { ok: false, message: 'Replacement code is identical to search snippet (no change).' };
        }
        if (replace.includes('***redacted***')) {
          return {
            ok: false,
            message: 'Refused to write "***redacted***" placeholder into sketch code.',
          };
        }
        const firstIdx = st.inoCode.indexOf(search);
        if (firstIdx === -1) {
          return { ok: false, message: 'Exact search snippet not found in current .ino sketch.' };
        }
        const secondIdx = st.inoCode.indexOf(search, firstIdx + 1);
        if (secondIdx !== -1) {
          return {
            ok: false,
            message: 'Search snippet matched multiple places in .ino sketch; include more surrounding lines.',
          };
        }
        const nextCode =
          st.inoCode.slice(0, firstIdx) + replace + st.inoCode.slice(firstIdx + search.length);
        const label = reason?.trim() ? `AI Patch: ${reason.trim()}` : 'AI Patch .ino';
        const nextPast = [
          ...st.historyPast.slice(-49),
          { graph: st.graph, hardwareConfig: st.hardwareConfig, label, inoCode: st.inoCode },
        ];
        lastHistoryPushRef.current = null;
        setHistoryPast(nextPast);
        setHistoryFuture([]);
        setInoCode(nextCode);
        setHasUnsavedChanges(true);
        liveAgentStateRef.current.inoCode = nextCode;
        liveAgentStateRef.current.historyPast = nextPast;
        liveAgentStateRef.current.historyFuture = [];
        appendLog('system', `[AI Agent] Patched .ino code${reason ? `: ${reason}` : ''}`, 'info');
        return {
          ok: true,
          message: `Patched .ino sketch${reason ? ` (${reason})` : ''} (Undo/Redo supported). Note: future graph edits will regenerate from nodes.`,
        };
      },
      compileFirmwareAndWait: compileFirmwareForAgent,
      flashXiaoAndWait: flashXiaoForAgent,
      undoLastChange: () => {
        const st = liveAgentStateRef.current;
        if (st.isPresetMode) {
          return { ok: false, message: 'Read-only preset mode is active.' };
        }
        if (st.historyPast.length === 0) {
          return { ok: false, message: 'Undo history is empty.' };
        }
        const prevSnap = st.historyPast[st.historyPast.length - 1];
        const nextPast = st.historyPast.slice(0, -1);
        const nextFuture = [
          ...st.historyFuture.slice(-49),
          { graph: st.graph, hardwareConfig: st.hardwareConfig, label: prevSnap.label, inoCode: st.inoCode },
        ];
        const nextIno =
          prevSnap.inoCode !== undefined
            ? prevSnap.inoCode
            : generateArduinoSketch(
                prevSnap.graph,
                prevSnap.hardwareConfig,
                computeSketchClassNames(
                  prevSnap.graph,
                  st.deviceModelInfo,
                  st.datasetClassNames,
                  st.trainingJobs,
                  st.lastKnownDeviceClasses,
                ),
              );
        lastHistoryPushRef.current = null;
        setHistoryPast(nextPast);
        setHistoryFuture(nextFuture);
        setGraph(prevSnap.graph);
        setHardwareConfig(prevSnap.hardwareConfig);
        setHasUnsavedChanges(true);
        applyGeneratedIno(nextIno);
        appendLog('system', `Undo: ${prevSnap.label}`, 'info');

        liveAgentStateRef.current.graph = prevSnap.graph;
        liveAgentStateRef.current.hardwareConfig = prevSnap.hardwareConfig;
        liveAgentStateRef.current.inoCode = nextIno;
        liveAgentStateRef.current.graphValidation = validateExecutionGraph(prevSnap.graph);
        liveAgentStateRef.current.historyPast = nextPast;
        liveAgentStateRef.current.historyFuture = nextFuture;
        return { ok: true, message: `Undid: ${prevSnap.label}` };
      },
      redoLastChange: () => {
        const st = liveAgentStateRef.current;
        if (st.isPresetMode) {
          return { ok: false, message: 'Read-only preset mode is active.' };
        }
        if (st.historyFuture.length === 0) {
          return { ok: false, message: 'Redo history is empty.' };
        }
        const nextSnap = st.historyFuture[st.historyFuture.length - 1];
        const nextFuture = st.historyFuture.slice(0, -1);
        const nextPast = [
          ...st.historyPast.slice(-49),
          { graph: st.graph, hardwareConfig: st.hardwareConfig, label: nextSnap.label, inoCode: st.inoCode },
        ];
        const nextIno =
          nextSnap.inoCode !== undefined
            ? nextSnap.inoCode
            : generateArduinoSketch(
                nextSnap.graph,
                nextSnap.hardwareConfig,
                computeSketchClassNames(
                  nextSnap.graph,
                  st.deviceModelInfo,
                  st.datasetClassNames,
                  st.trainingJobs,
                  st.lastKnownDeviceClasses,
                ),
              );
        lastHistoryPushRef.current = null;
        setHistoryFuture(nextFuture);
        setHistoryPast(nextPast);
        setGraph(nextSnap.graph);
        setHardwareConfig(nextSnap.hardwareConfig);
        setHasUnsavedChanges(true);
        applyGeneratedIno(nextIno);
        appendLog('system', `Redo: ${nextSnap.label}`, 'info');

        liveAgentStateRef.current.graph = nextSnap.graph;
        liveAgentStateRef.current.hardwareConfig = nextSnap.hardwareConfig;
        liveAgentStateRef.current.inoCode = nextIno;
        liveAgentStateRef.current.graphValidation = validateExecutionGraph(nextSnap.graph);
        liveAgentStateRef.current.historyPast = nextPast;
        liveAgentStateRef.current.historyFuture = nextFuture;
        return { ok: true, message: `Redid: ${nextSnap.label}` };
      },
    }),
    [
      simulateAiGraphActions,
      syncTransportFromGraph,
      applyGeneratedIno,
      appendLog,
      compileFirmwareForAgent,
      flashXiaoForAgent,
    ],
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
                icon: <Folder className="w-3.5 h-3.5 shrink-0 opacity-90" />,
                items: [
                  {
                    label: isPresetMode ? 'Save As Project...' : 'Save Project',
                    icon: <Save className="w-3.5 h-3.5 shrink-0" />,
                    action: () => void handleSaveProject(),
                  },
                  {
                    label: 'Save As New Project...',
                    icon: <CopyPlus className="w-3.5 h-3.5 shrink-0" />,
                    action: () => openSaveAsModal(null),
                  },
                  {
                    label: 'Version History & Backup...',
                    icon: <History className="w-3.5 h-3.5 shrink-0" />,
                    action: () => setHistoryModalOpen(true),
                  },
                  {
                    label: 'Export Sketch & Graph (.zip)',
                    icon: <FileArchive className="w-3.5 h-3.5 shrink-0" />,
                    action: () => void handleExportProjectZip(),
                  },
                ],
              },
              {
                id: 'edit',
                label: 'Edit',
                icon: <Pencil className="w-3.5 h-3.5 shrink-0 opacity-90" />,
                items: [
                  {
                    label: 'Regenerate C++ from Nodes',
                    icon: <RefreshCw className="w-3.5 h-3.5 shrink-0" />,
                    action: () =>
                      applyGeneratedIno(generateArduinoSketch(graph, hardwareConfig, sketchClassNames)),
                  },
                  {
                    label: 'Clear Active Console',
                    icon: <Trash2 className="w-3.5 h-3.5 shrink-0" />,
                    action: () => setLogs([]),
                  },
                ],
              },
              {
                id: 'board',
                label: 'Board',
                icon: <CircuitBoard className="w-3.5 h-3.5 shrink-0 opacity-90" />,
                items: [
                  {
                    label: 'Target: XIAO ESP32S3 + Grove Vision V2',
                    icon: <Cpu className="w-3.5 h-3.5 shrink-0" />,
                    action: () => {},
                  },
                  {
                    label: `Switch Transport (${hardwareConfig.transport === 'uart' ? 'I2C' : 'UART'})`,
                    icon: <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />,
                    action: handleToggleTransport,
                  },
                ],
              },
              {
                id: 'tools',
                label: 'Tools',
                icon: <Wrench className="w-3.5 h-3.5 shrink-0 opacity-90" />,
                items: [
                  {
                    label: 'Compile Firmware (arduino-cli)',
                    icon: <Hammer className="w-3.5 h-3.5 shrink-0" />,
                    action: () => void compileFirmware(false),
                  },
                  {
                    label: 'Google Colab T4 Setup Guide',
                    icon: <Cloud className="w-3.5 h-3.5 shrink-0" />,
                    action: () => setColabModalOpen(true),
                  },
                ],
              },
              {
                id: 'help',
                label: 'Help',
                icon: <HelpCircle className="w-3.5 h-3.5 shrink-0 opacity-90" />,
                items: [
                  {
                    label: 'SSCMA AT Protocol & Colab Setup',
                    icon: <BookOpen className="w-3.5 h-3.5 shrink-0" />,
                    action: () => setColabModalOpen(true),
                  },
                  {
                    label: 'Open AI Engineering Assistant',
                    icon: <Sparkles className="w-3.5 h-3.5 shrink-0" />,
                    action: () => setAiDrawerOpen(true),
                  },
                ],
              },
            ].map((menu) => (
              <div key={menu.id} className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const next = openMenu === menu.id ? null : menu.id;
                    setOpenMenu(next);
                    setFilePresetsSubOpen(false);
                    setRenamingProjectId(null);
                    setDeletingProjectId(null);
                  }}
                  className="flex items-center gap-1.5 px-2 py-1 rounded hover:bg-white/15 transition-colors whitespace-nowrap"
                >
                  {menu.icon}
                  <span>{menu.label}</span>
                </button>
                {openMenu === menu.id && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute left-0 top-full mt-1 w-64 bg-white border border-[#E1DFDD] rounded shadow-lg py-1 z-50"
                  >
                    {menu.items.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          setFilePresetsSubOpen(false);
                          item.action();
                        }}
                        className="group w-full flex items-center gap-2 text-left px-3 py-1.5 text-[12px] text-[#201F1E] hover:bg-[#EFF6FC] hover:text-[#005A9E] whitespace-nowrap"
                      >
                        <span className="text-[#605E5C] group-hover:text-[#005A9E] transition-colors">
                          {item.icon}
                        </span>
                        <span>{item.label}</span>
                      </button>
                    ))}
                    {menu.id === 'file' && (
                      <>
                        <div className="my-1 border-t border-[#EDEBE9]" />
                        <div
                          className="relative"
                          onMouseEnter={() => setFilePresetsSubOpen(true)}
                          onMouseLeave={() => setFilePresetsSubOpen(false)}
                        >
                          <button
                            type="button"
                            onClick={() => setFilePresetsSubOpen((prev) => !prev)}
                            className={`group w-full flex items-center justify-between gap-2 text-left px-3 py-1.5 text-[12px] hover:bg-[#EFF6FC] hover:text-[#005A9E] whitespace-nowrap ${
                              filePresetsSubOpen ? 'bg-[#EFF6FC] text-[#005A9E]' : 'text-[#201F1E]'
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <RotateCcw
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  filePresetsSubOpen ? 'text-[#005A9E]' : 'text-[#605E5C] group-hover:text-[#005A9E]'
                                }`}
                              />
                              <span>Presets</span>
                            </span>
                            <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-70" />
                          </button>

                          {filePresetsSubOpen && (
                            <div className="absolute left-full top-0 ml-0.5 w-64 bg-white border border-[#E1DFDD] rounded shadow-lg py-1 z-50">
                              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#605E5C]">
                                Example Presets (Read-Only)
                              </div>
                              {PRESET_NAMES.map((p) => {
                                const isActivePreset = isPresetMode && activePresetName === p;
                                return (
                                  <button
                                    key={p}
                                    type="button"
                                    onClick={() => {
                                      setOpenMenu(null);
                                      setFilePresetsSubOpen(false);
                                      handleSelectPreset(p);
                                    }}
                                    className={`w-full flex items-center gap-2 text-left px-3 py-1.5 text-[12px] hover:bg-[#EFF6FC] hover:text-[#005A9E] ${
                                      isActivePreset
                                        ? 'bg-[#FFF9E6] text-[#7A5300] font-medium'
                                        : 'text-[#201F1E]'
                                    }`}
                                  >
                                    <span className="w-3.5 shrink-0">
                                      {isActivePreset ? (
                                        <Check className="w-3.5 h-3.5 text-[#7A5300]" />
                                      ) : (
                                        <Lock className="w-3 h-3 text-[#8A8886]" />
                                      )}
                                    </span>
                                    <span className="truncate">{p}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </>
                    )}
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
              { id: 'node-graph', label: 'Node', icon: <GitBranch className="w-3.5 h-3.5" /> },
              { id: 'split', label: 'Split', icon: <Columns2 className="w-3.5 h-3.5" /> },
              { id: 'code', label: 'Code', icon: <Code2 className="w-3.5 h-3.5" /> },
              { id: 'train-ml', label: 'Models', icon: <BrainCircuit className="w-3.5 h-3.5" /> },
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

        {/* Right: Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Active Project Dropdown (switch, rename, delete, Save As) */}
          <div className="relative hidden lg:block">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const next = openMenu === 'projects' ? null : 'projects';
                setOpenMenu(next);
                setFilePresetsSubOpen(false);
                setRenamingProjectId(null);
                setDeletingProjectId(null);
              }}
              title={
                isPresetMode
                  ? `Read-Only Preset: ${activePresetName} — click to switch saved project`
                  : `Active Project: ${projectName} — click to switch, rename, or delete`
              }
              className={`flex items-center gap-1.5 max-w-[220px] px-2.5 py-1 rounded border text-[12px] transition-colors ${
                isPresetMode
                  ? 'border-[#FFE599] bg-[#FFF4CE] text-[#7A5300] font-medium hover:bg-[#FFECAD]'
                  : 'border-white/25 bg-white/15 text-white hover:bg-white/25'
              }`}
            >
              {isPresetMode ? (
                <Lock className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="truncate">{isPresetMode ? activePresetName : projectName}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 shrink-0 opacity-80 transition-transform ${
                  openMenu === 'projects' ? 'rotate-180' : ''
                }`}
              />
            </button>

            {openMenu === 'projects' && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-1 w-80 bg-white border border-[#E1DFDD] rounded shadow-xl z-50 overflow-hidden text-[#201F1E]"
              >
                <div className="flex items-center justify-between px-3 py-2 bg-[#FAF9F8] border-b border-[#E1DFDD]">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#605E5C]">
                    Projects ({savedProjects.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      setRenamingProjectId(null);
                      setDeletingProjectId(null);
                      openSaveAsModal(null);
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[11px] font-medium"
                  >
                    <CopyPlus className="w-3 h-3" />
                    <span>Save As</span>
                  </button>
                </div>

                <div className="max-h-64 overflow-y-auto divide-y divide-[#F3F2F1]">
                  {savedProjects.length === 0 ? (
                    <div className="px-3 py-4 text-center text-[11px] text-[#605E5C]">
                      No saved projects yet. Click <strong>Save As</strong> to create one.
                    </div>
                  ) : (
                    savedProjects.map((p) => {
                      const isActive = !isPresetMode && p.id === activeProjectId;
                      const isRenaming = renamingProjectId === p.id;
                      const isDeleting = deletingProjectId === p.id;

                      if (isRenaming) {
                        return (
                          <form
                            key={p.id}
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleRenameProject(p.id, renameDraft);
                            }}
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-[#EFF6FC]"
                          >
                            <input
                              type="text"
                              autoFocus
                              maxLength={120}
                              disabled={projectActionBusy}
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  e.stopPropagation();
                                  setRenamingProjectId(null);
                                }
                              }}
                              className="flex-1 min-w-0 px-2 py-1 rounded border border-[#0078D4] bg-white text-[12px] text-[#201F1E] focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={projectActionBusy || !renameDraft.trim()}
                              title="Save new name"
                              className="p-1 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white disabled:opacity-45"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={projectActionBusy}
                              onClick={() => setRenamingProjectId(null)}
                              title="Cancel rename"
                              className="p-1 rounded border border-[#D2D0CE] bg-white hover:bg-[#EDEBE9] text-[#605E5C]"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </form>
                        );
                      }

                      if (isDeleting) {
                        return (
                          <div
                            key={p.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 bg-[#FDE7E9] text-[11px]"
                          >
                            <span className="text-[#A4262C] font-medium truncate">
                              Delete &ldquo;{p.name}&rdquo;?
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={projectActionBusy}
                                onClick={() => setDeletingProjectId(null)}
                                className="px-2 py-0.5 rounded border border-[#D2D0CE] bg-white text-[#323130] hover:bg-[#F3F2F1]"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={projectActionBusy}
                                onClick={() => void handleDeleteProject(p.id)}
                                className="px-2 py-0.5 rounded bg-[#A4262C] hover:bg-[#8E1F24] text-white font-medium disabled:opacity-50"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={p.id}
                          className={`group flex items-center justify-between gap-1 px-2.5 py-1.5 hover:bg-[#EFF6FC] ${
                            isActive ? 'bg-[#EFF6FC]/65' : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenu(null);
                              void handleOpenSavedProject(p.id);
                            }}
                            className="flex-1 min-w-0 flex items-center gap-2 text-left text-[12px]"
                          >
                            <span className="w-3.5 shrink-0">
                              {isActive ? (
                                <Check className="w-3.5 h-3.5 text-[#0078D4]" />
                              ) : (
                                <FolderOpen className="w-3.5 h-3.5 text-[#605E5C] group-hover:text-[#005A9E]" />
                              )}
                            </span>
                            <span
                              className={`truncate ${
                                isActive ? 'font-semibold text-[#005A9E]' : 'text-[#201F1E]'
                              }`}
                            >
                              {p.name}
                            </span>
                          </button>
                          <div className="flex items-center gap-0.5 opacity-70 group-hover:opacity-100 shrink-0">
                            <button
                              type="button"
                              title="Rename project"
                              onClick={() => {
                                setDeletingProjectId(null);
                                setRenamingProjectId(p.id);
                                setRenameDraft(p.name);
                              }}
                              className="p-1 rounded hover:bg-white text-[#605E5C] hover:text-[#0078D4]"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              title="Delete project"
                              onClick={() => {
                                setRenamingProjectId(null);
                                setDeletingProjectId(p.id);
                              }}
                              className="p-1 rounded hover:bg-white text-[#605E5C] hover:text-[#A4262C]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              disabled={isPresetMode || historyPast.length === 0}
              onClick={handleUndo}
              title={
                isPresetMode
                  ? 'Read-only preset — Save As Project to edit'
                  : historyPast.length > 0
                    ? `Undo: ${historyPast[historyPast.length - 1].label} (Ctrl+Z)`
                    : 'Undo (Ctrl+Z)'
              }
              className="p-1.5 rounded border border-white/25 bg-white/15 hover:bg-white/25 text-white disabled:opacity-40"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={isPresetMode || historyFuture.length === 0}
              onClick={handleRedo}
              title={
                isPresetMode
                  ? 'Read-only preset — Save As Project to edit'
                  : historyFuture.length > 0
                    ? `Redo: ${historyFuture[historyFuture.length - 1].label} (Ctrl+Y)`
                    : 'Redo (Ctrl+Y)'
              }
              className="p-1.5 rounded border border-white/25 bg-white/15 hover:bg-white/25 text-white disabled:opacity-40"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            disabled={savingProject}
            onClick={() => void handleSaveProject()}
            aria-label={savingProject ? 'Saving' : isPresetMode ? 'Save As Project' : 'Save Project'}
            title={
              savingProject
                ? 'Saving...'
                : isPresetMode
                  ? 'Presets are read-only — click to Save As Project copy'
                  : hasUnsavedChanges
                    ? 'Unsaved changes — click to save'
                    : 'Save Project (saved)'
            }
            className="relative p-1.5 rounded border border-white/25 bg-white/15 hover:bg-white/25 text-white disabled:opacity-50"
          >
            {isPresetMode ? <CopyPlus className="w-3.5 h-3.5 text-white" /> : <Save className="w-3.5 h-3.5 text-white" />}
            {!isPresetMode && hasUnsavedChanges && !savingProject && (
              <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#FFE599] border border-[#005A9E]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setHistoryModalOpen(true)}
            aria-label="Version History"
            title="Version History & JSON Backup"
            className="p-1.5 rounded border border-white/25 bg-white/15 hover:bg-white/25 text-white"
          >
            <History className="w-3.5 h-3.5 text-white" />
          </button>

          <button
            type="button"
            onClick={() => setAiDrawerOpen(true)}
            title={aiAgentRunning ? 'AI Agent is running...' : 'AI Assistant'}
            className="relative flex items-center gap-1.5 px-2.5 py-1 rounded border border-white/25 bg-white/15 hover:bg-white/25 text-[12px] text-white whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#FFE599]" />
            <span>AI</span>
            {aiAgentRunning && !aiDrawerOpen && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#FFE599] animate-pulse" />
            )}
          </button>

          {/* Split Deploy button: main Deploy & Flash + dropdown (Compile / Flash) */}
          <div className="relative flex items-center shrink-0">
            <div className="flex items-stretch rounded overflow-hidden shadow-xs">
              <button
                type="button"
                disabled={!xiaoConnected || isCompiling || isFlashingXiao}
                onClick={() => {
                  setOpenMenu(null);
                  void handleDeployAndFlash();
                }}
                title={
                  !xiaoConnected
                    ? 'Connect XIAO ESP32S3 first to Deploy & Flash'
                    : isPresetMode
                      ? 'Save preset as a project copy, compile, and flash to XIAO ESP32S3'
                      : 'Compile (if needed) & Flash firmware to XIAO ESP32S3'
                }
                className="flex items-center gap-1.5 pl-3 pr-2.5 py-1 bg-white hover:bg-[#EFF6FC] active:bg-[#DEECF9] text-[#005A9E] text-[12px] font-semibold disabled:opacity-55 disabled:cursor-not-allowed whitespace-nowrap"
              >
                <Rocket className="w-3.5 h-3.5" />
                <span>
                  {isCompiling
                    ? 'Compiling...'
                    : isFlashingXiao
                      ? 'Flashing...'
                      : isPresetMode
                        ? 'Save As & Deploy'
                        : 'Deploy'}
                </span>
              </button>
              <button
                type="button"
                aria-label="Deploy options"
                title="More firmware actions (Compile / Flash)"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenu(openMenu === 'deploy' ? null : 'deploy');
                }}
                className="flex items-center justify-center px-1.5 py-1 bg-white hover:bg-[#EFF6FC] active:bg-[#DEECF9] text-[#005A9E] border-l border-[#C7E0F4]"
              >
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${openMenu === 'deploy' ? 'rotate-180' : ''}`}
                />
              </button>
            </div>

            {openMenu === 'deploy' && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-1 w-60 bg-white border border-[#E1DFDD] rounded shadow-lg py-1 z-50"
              >
                <button
                  type="button"
                  disabled={isCompiling || isFlashingXiao}
                  onClick={() => {
                    setOpenMenu(null);
                    void compileFirmware(false);
                  }}
                  className="group w-full flex items-start gap-2.5 text-left px-3 py-2 text-[12px] text-[#201F1E] hover:bg-[#EFF6FC] hover:text-[#005A9E] disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Hammer className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#605E5C] group-hover:text-[#005A9E]" />
                  <div className="min-w-0">
                    <div className="font-medium leading-tight">
                      {isPresetMode ? 'Save As & Compile' : 'Compile'}
                    </div>
                    <div className="text-[10px] text-[#605E5C] leading-tight mt-0.5">
                      {isPresetMode ? 'Save preset copy, then build .bin' : 'Build .bin only (arduino-cli)'}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={
                    !xiaoConnected ||
                    latestBuild?.status !== 'succeeded' ||
                    !latestBuild.appBinKey ||
                    isCompiling ||
                    isFlashingXiao
                  }
                  onClick={() => {
                    setOpenMenu(null);
                    void handleFlashXiaoOnly();
                  }}
                  className="group w-full flex items-start gap-2.5 text-left px-3 py-2 text-[12px] text-[#201F1E] hover:bg-[#EFF6FC] hover:text-[#005A9E] disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Zap className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#605E5C] group-hover:text-[#005A9E]" />
                  <div className="min-w-0">
                    <div className="font-medium leading-tight">Flash</div>
                    <div className="text-[10px] text-[#605E5C] leading-tight mt-0.5">
                      {!xiaoConnected
                        ? 'Connect XIAO ESP32S3 first'
                        : latestBuild?.status !== 'succeeded' || !latestBuild.appBinKey
                          ? 'Compile firmware first'
                          : latestBuild.sourceIno !== inoCode
                            ? 'Flash last compiled build (sketch changed)'
                            : 'Flash compiled .bin to XIAO ESP32S3'}
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={!groveConnected || xmodemProgress.active}
            onClick={() => void handleRunToggle()}
            title={
              !groveConnected
                ? 'Connect Grove Vision AI V2 to start/stop inference'
                : xmodemProgress.active
                  ? 'Wait for Grove Vision V2 XMODEM flash to finish'
                  : isInvoking
                    ? 'Stop live inference (AT+BREAK)'
                    : 'Start live inference (AT+INVOKE=-1,0,0)'
            }
            className={`flex items-center gap-1 px-2.5 py-1 rounded border text-[12px] font-medium whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
              isInvoking
                ? 'border-[#F1707B] bg-[#FDE7E9] text-[#A4262C]'
                : 'border-white/25 bg-white/15 hover:bg-white/25 text-white'
            }`}
          >
            {isInvoking ? <Square className="w-3 h-3" /> : <Play className="w-3.5 h-3.5 text-[#A7F3D0]" />}
            <span>{isInvoking ? 'Stop' : 'Run'}</span>
          </button>
        </div>
      </header>

      {/* Show compact banner ONLY when previewing a Read-Only Preset Example */}
      {isPresetMode && (
        <div className="h-[32px] shrink-0 px-3 bg-[#FFF9E6] border-b border-[#F3D878] flex items-center justify-between gap-3 text-[11px] text-[#7A5300]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#FFF4CE] border border-[#E6C257] font-semibold uppercase tracking-wide text-[10px] shrink-0">
              <Lock className="w-3 h-3" />
              Read-Only Preset
            </span>
            <span className="font-semibold text-[#5C3D00] truncate">
              {activePresetName}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {savedProjects.length > 0 && (
              <button
                type="button"
                onClick={() => void handleOpenSavedProject(saveAsReturnToProjectId || savedProjects[0].id)}
                className="flex items-center gap-1 px-2 py-0.5 rounded border border-[#E6C257] bg-white hover:bg-[#FFF4CE] text-[#5C3D00] font-medium whitespace-nowrap"
              >
                <FolderOpen className="w-3 h-3" />
                <span>Back to Project</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => openSaveAsModal(null)}
              className="flex items-center gap-1 px-2.5 py-0.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white font-medium whitespace-nowrap"
            >
              <CopyPlus className="w-3 h-3" />
              <span>Save As Project...</span>
            </button>
          </div>
        </div>
      )}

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
                selectedEdgeId={selectedEdgeId}
                showLibrary={true}
                readOnly={isPresetMode}
                livePreviewFrameUrl={livePreviewFrameUrl}
                canUndo={!isPresetMode && historyPast.length > 0}
                canRedo={!isPresetMode && historyFuture.length > 0}
                undoLabel={historyPast[historyPast.length - 1]?.label}
                redoLabel={historyFuture[historyFuture.length - 1]?.label}
                onChangeGraph={handleGraphChange}
                onSelectNode={handleSelectNode}
                onSelectEdge={handleSelectEdge}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onSaveGraph={() => void handleSaveProject()}
                onRequestSaveAs={() => openSaveAsModal(null)}
              />
            )}

            {mode === 'split' && (
              <div className="grid grid-cols-2 h-full w-full overflow-hidden">
                <NodeFlowEditor
                  graph={graph}
                  selectedNodeId={selectedNodeId}
                  selectedEdgeId={selectedEdgeId}
                  showLibrary={false}
                  readOnly={isPresetMode}
                  livePreviewFrameUrl={livePreviewFrameUrl}
                  canUndo={!isPresetMode && historyPast.length > 0}
                  canRedo={!isPresetMode && historyFuture.length > 0}
                  undoLabel={historyPast[historyPast.length - 1]?.label}
                  redoLabel={historyFuture[historyFuture.length - 1]?.label}
                  onChangeGraph={handleGraphChange}
                  onSelectNode={handleSelectNode}
                  onSelectEdge={handleSelectEdge}
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                  onSaveGraph={() => void handleSaveProject()}
                  onRequestSaveAs={() => openSaveAsModal(null)}
                />
                <CodeEditorPane
                  code={inoCode}
                  fileName={isPresetMode ? activePresetName : projectName}
                  isCompiling={isCompiling}
                  readOnly={isPresetMode}
                  onChangeCode={handleManualCodeChange}
                  onRegenerateFromNodes={() =>
                    applyGeneratedIno(generateArduinoSketch(graph, hardwareConfig, sketchClassNames))
                  }
                  onCompileArduino={() => void compileFirmware(false)}
                  onRequestSaveAs={() => openSaveAsModal(null)}
                />
              </div>
            )}

            {mode === 'code' && (
              <CodeEditorPane
                code={inoCode}
                fileName={isPresetMode ? activePresetName : projectName}
                isCompiling={isCompiling}
                readOnly={isPresetMode}
                onChangeCode={handleManualCodeChange}
                onRegenerateFromNodes={() =>
                  applyGeneratedIno(generateArduinoSketch(graph, hardwareConfig, sketchClassNames))
                }
                onCompileArduino={() => void compileFirmware(false)}
                onRequestSaveAs={() => openSaveAsModal(null)}
              />
            )}

            {mode === 'train-ml' && (
              <TrainMlWorkspace
                projectId={DEFAULT_PROJECT_ID}
                dataset={dataset}
                activeJob={activeTrainingJob}
                trainingJobs={trainingJobs}
                isSubmittingTraining={isSubmittingTraining}
                capabilities={capabilities}
                groveConnected={groveConnected}
                latestFrameBase64={livePreviewFrameUrl}
                xmodemProgress={xmodemProgress}
                onUpdateDataset={setDataset}
                onRefreshDataset={async () => {
                  await refreshDataset();
                }}
                onGrabUsbFrame={handleGrabUsbFrame}
                onSelectJob={setActiveTrainingJob}
                onStartTraining={handleStartTraining}
                onFlashVelaModel={handleFlashVelaModel}
                activeModelWorkspace={activeModelWorkspace}
                onSavedModelWorkspace={(ws, warns) => {
                  setActiveModelWorkspace(ws);
                  try {
                    localStorage.setItem('grove_active_model_workspace', JSON.stringify(ws));
                  } catch {
                    // ignore storage quota errors
                  }
                  appendLog(
                    'training',
                    `Saved model project to ${ws.relativePath}/${warns.length > 0 ? ` (${warns.length} warning(s))` : ''}`,
                    warns.length > 0 ? 'warn' : 'success',
                  );
                }}
                onLoadedModelWorkspace={({ workspace, dataset: nextDs, jobs: nextJobs, warnings }) => {
                  setActiveModelWorkspace(workspace);
                  try {
                    localStorage.setItem('grove_active_model_workspace', JSON.stringify(workspace));
                  } catch {
                    // ignore storage quota errors
                  }
                  setDataset(nextDs);
                  setTrainingJobs(nextJobs);
                  setActiveTrainingJob(nextJobs[0] ?? null);
                  appendLog(
                    'training',
                    `Loaded model project ${workspace.relativePath} (${nextDs.samples?.length ?? 0} images, ${nextJobs.length} run(s)). Flow Canvas project unchanged.`,
                    warnings.length > 0 ? 'warn' : 'success',
                  );
                  for (const w of warnings) {
                    appendLog('training', `[Workspace Warning] ${w}`, 'warn');
                  }
                }}
                onCreatedBlankModelWorkspace={(blankDs) => {
                  setActiveModelWorkspace(null);
                  try {
                    localStorage.removeItem('grove_active_model_workspace');
                  } catch {
                    // ignore
                  }
                  setDataset(blankDs);
                  setTrainingJobs([]);
                  setActiveTrainingJob(null);
                  appendLog(
                    'training',
                    `Started blank model dataset "${blankDs.name}". Saved workspace_models/ folders and Flow Canvas project unchanged.`,
                    'info',
                  );
                }}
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
            classNames={livePreviewClassInfo.names}
            classNamesSourceLabel={livePreviewClassInfo.source}
            deviceModelInfo={deviceModelInfo}
            trainedModels={trainingJobs}
            selectedNode={selectedNode}
            selectedEdge={selectedEdge}
            graph={graph}
            onConnectGrove={() => void handleConnectGrove()}
            onDisconnectGrove={() => void handleDisconnectGrove()}
            onConnectXiao={() => void handleConnectXiao()}
            onDisconnectXiao={() => void handleDisconnectXiao()}
            onCaptureSample={() => void handleGrabUsbFrame(0)}
            onRefreshDeviceModel={() => void handleRefreshDeviceModel()}
            onOpenTrainMl={() => setMode('train-ml')}
            onFlashModel={(opts) => void handleFlashVelaModel(opts)}
            onSetScoreThreshold={handleSetScoreThreshold}
            onSetIouThreshold={handleSetIouThreshold}
            readOnly={isPresetMode}
            onRequestSaveAs={() => openSaveAsModal(null)}
            onUpdateNodeParam={handleUpdateNodeParam}
            onUpdateNodeParams={handleUpdateNodeParams}
            onUpdateEdge={handleUpdateEdge}
            onDeleteEdge={handleDeleteEdge}
            onDeleteNode={handleDeleteNode}
          />
        </aside>
      </div>

      {/* AI Engineering Agent Drawer */}
      <AiAssistantDrawer
        open={aiDrawerOpen}
        hardwareSummary={`Board: ${hardwareConfig.boardTarget}, Vision: ${hardwareConfig.visionModule}, Transport: ${hardwareConfig.transport.toUpperCase()} (${hardwareConfig.baudRate} bps)`}
        isPresetMode={isPresetMode}
        xiaoConnected={xiaoConnected}
        groveConnected={groveConnected}
        latestBuildStatus={latestBuild?.status ?? null}
        graphStats={{
          nodes: graph.nodes.length,
          activeEdges: graph.edges.filter((e) => e.enabled !== false).length,
          problems: graphValidation.problems.length,
        }}
        canUndo={!isPresetMode && historyPast.length > 0}
        canRedo={!isPresetMode && historyFuture.length > 0}
        undoLabel={historyPast[historyPast.length - 1]?.label}
        redoLabel={historyFuture[historyFuture.length - 1]?.label}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onRequestSaveAs={() => openSaveAsModal(null)}
        onRunningChange={setAiAgentRunning}
        toolHandlers={aiToolHandlers}
        onLog={(msg, level) => appendLog('system', msg, level)}
        onClose={() => setAiDrawerOpen(false)}
      />

      {/* Version History & Backup Modal */}
      <VersionHistoryModal
        open={historyModalOpen}
        projectId={activeProjectId}
        currentNodeCount={graph.nodes.length}
        currentEdgeCount={graph.edges.length}
        currentPreset={preset}
        onClose={() => setHistoryModalOpen(false)}
        onSaveVersion={handleSaveVersion}
        onRestoreVersion={handleRestoreVersion}
        onExportCurrentJson={handleExportProjectJson}
        onImportJsonFile={handleImportProjectJson}
        onLog={(msg, level) => appendLog('system', msg, level)}
      />

      {/* Save As Project Modal (Arduino IDE Example Copy flow) */}
      {saveAsModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleConfirmSaveAs();
            }}
            className="bg-white rounded-md border border-[#E1DFDD] shadow-xl w-full max-w-[460px] overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#E1DFDD] bg-[#FAF9F8]">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[#201F1E]">
                <CopyPlus className="w-4 h-4 text-[#0078D4]" />
                <span>Save As Project Copy</span>
              </div>
              <button
                type="button"
                disabled={saveAsSubmitting}
                onClick={() => {
                  setSaveAsModalOpen(false);
                  setSaveAsPendingAction(null);
                }}
                className="p-1 rounded hover:bg-[#EDEBE9] text-[#605E5C] disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-[12px] text-[#323130]">
              <p className="leading-relaxed">{saveAsReason}</p>
              <div className="space-y-1">
                <label
                  htmlFor="save-as-project-name"
                  className="block text-[11px] font-semibold text-[#201F1E]"
                >
                  New Project Name
                </label>
                <input
                  id="save-as-project-name"
                  type="text"
                  autoFocus
                  maxLength={120}
                  value={saveAsName}
                  onChange={(e) => {
                    setSaveAsName(e.target.value);
                    if (saveAsError) setSaveAsError(null);
                  }}
                  placeholder="e.g. My ROI Smart Surveillance"
                  className="w-full px-3 py-1.5 rounded border border-[#D2D0CE] text-[12px] text-[#201F1E] focus:border-[#0078D4] focus:outline-none"
                />
                {saveAsError && (
                  <p className="text-[11px] text-[#A4262C]">{saveAsError}</p>
                )}
              </div>
              <div className="px-2.5 py-2 rounded bg-[#FAF9F8] border border-[#E1DFDD] text-[11px] text-[#605E5C]">
                Source template:{' '}
                <span className="font-mono-tabular font-medium text-[#201F1E]">
                  {isPresetMode ? activePresetName : preset}
                </span>
                {isPresetMode && <span> (Read-Only Example — stays untouched)</span>}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={saveAsSubmitting}
                  onClick={() => {
                    setSaveAsModalOpen(false);
                    setSaveAsPendingAction(null);
                  }}
                  className="px-3 py-1.5 rounded border border-[#D2D0CE] text-[12px] text-[#201F1E] hover:border-[#8A8886] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saveAsSubmitting}
                  className="px-3.5 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-medium disabled:opacity-55"
                >
                  {saveAsSubmitting
                    ? 'Saving...'
                    : saveAsPendingAction === 'compile'
                      ? 'Save & Compile'
                      : saveAsPendingAction === 'deploy'
                        ? 'Save & Deploy'
                        : 'Save Project Copy'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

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
