import React, { useEffect, useMemo, useState } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  addEdge,
  useReactFlow,
  useViewport,
  useViewportStore,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
  type OnConnectEnd,
  type OnConnectStart,
  type OnEdgesChange,
  type OnNodesChange,
} from '@xyflow/react';
import {
  Camera,
  Cpu,
  ArrowLeftRight,
  Globe,
  Wifi,
  Zap,
  Terminal,
  Send,
  Scan,
  Activity,
  Tag,
  Search,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  AlertTriangle,
  Eye,
  Save,
  Trash2,
  Crosshair,
  Milestone,
  SquareDashedMousePointer,
  Filter,
  Timer,
  Paintbrush,
  Compass,
  BellRing,
  HardDrive,
  Radio,
  Undo2,
  Redo2,
  Lock,
  Sparkles,
  X,
} from 'lucide-react';
import {
  NODE_CATALOG,
  canConnectNodes,
  createNodeDataFromKind,
  getNodeRuntimeTarget,
  getSuggestedNextBlocks,
  inferEdgeContract,
  nodeAcceptsIncoming,
  nodeAllowsOutgoing,
  validateExecutionGraph,
  type SuggestedNextBlock,
} from '../codegen/arduinoGenerator';
import type {
  EdgeSignalType,
  SerializedGraph,
  StudioNodeCategory,
  StudioNodeData,
  StudioNodeKind,
} from '../types/studio';

function getNodeIcon(kind: StudioNodeKind) {
  switch (kind) {
    case 'camera_ov5647':
      return <Camera className="w-3.5 h-3.5 text-[#0078D4]" />;
    case 'yolo_swift_detector':
      return <Scan className="w-3.5 h-3.5 text-[#0078D4]" />;
    case 'fomo_detector':
      return <Cpu className="w-3.5 h-3.5 text-[#0078D4]" />;
    case 'pose_estimation':
      return <Activity className="w-3.5 h-3.5 text-[#0078D4]" />;
    case 'image_classification':
      return <Tag className="w-3.5 h-3.5 text-[#0078D4]" />;
    case 'sscma_uart_client':
    case 'sscma_i2c_client':
      return <ArrowLeftRight className="w-3.5 h-3.5 text-[#0F766E]" />;
    case 'object_tracker_sort':
      return <Crosshair className="w-3.5 h-3.5 text-[#8764B8]" />;
    case 'object_counter_line':
      return <Milestone className="w-3.5 h-3.5 text-[#8764B8]" />;
    case 'roi_zone_filter':
      return <SquareDashedMousePointer className="w-3.5 h-3.5 text-[#8764B8]" />;
    case 'detection_filter':
      return <Filter className="w-3.5 h-3.5 text-[#8764B8]" />;
    case 'temporal_debounce':
      return <Timer className="w-3.5 h-3.5 text-[#8764B8]" />;
    case 'wifi_ap_station':
      return <Wifi className="w-3.5 h-3.5 text-[#0078D4]" />;
    case 'mdns_responder':
      return <Radio className="w-3.5 h-3.5 text-[#0078D4]" />;
    case 'async_webserver':
      return <Globe className="w-3.5 h-3.5 text-[#0078D4]" />;
    case 'web_canvas_drawer':
      return <Paintbrush className="w-3.5 h-3.5 text-[#0078D4]" />;
    case 'pwm_servo_tracker':
      return <Compass className="w-3.5 h-3.5 text-[#D97706]" />;
    case 'buzzer_led_alert':
      return <BellRing className="w-3.5 h-3.5 text-[#D13438]" />;
    case 'gpio_trigger':
      return <Zap className="w-3.5 h-3.5 text-[#D97706]" />;
    case 'sd_card_logger':
      return <HardDrive className="w-3.5 h-3.5 text-[#107C10]" />;
    case 'serial_telemetry_bridge':
      return <Terminal className="w-3.5 h-3.5 text-[#323130]" />;
    case 'http_webhook_post':
      return <Send className="w-3.5 h-3.5 text-[#0078D4]" />;
  }
}

const HIDDEN_NODE_CARD_KEYS = new Set([
  'fps',
  'pixelFormat',
  'targetClass',
  'iouNms',
  'inputSize',
  'modelJobId',
  'modelSizeBytes',
  'password',
  'apPassword',
  'staPassword',
  'authHeader',
  'ssid',
]);

const EDGE_SIGNAL_COLORS: Record<EdgeSignalType, string> = {
  csi_frame: '#0284C7',
  sscma_stream: '#0F766E',
  detections: '#0078D4',
  tracks: '#8764B8',
  trigger: '#D97706',
  network: '#107C10',
  data: '#605E5C',
};

const StudioNodeCard: React.FC<NodeProps<Node<StudioNodeData & { hasIncomingEdge?: boolean; hasOutgoingEdge?: boolean }>>> = ({
  data,
  selected,
}) => {
  const target = getNodeRuntimeTarget(data.kind);
  const badgeStyle =
    target.scope === 'grove-ref'
      ? 'bg-[#FFF4CE] text-[#7A5100] border-[#F3D878]'
      : target.scope === 'transport'
        ? 'bg-[#E6F7F5] text-[#0B5D56] border-[#9CE0D8]'
        : 'bg-[#EFF6FC] text-[#005A9E] border-[#B8D8F3]';
  const showTargetHandle = nodeAcceptsIncoming(data.kind) || Boolean(data.hasIncomingEdge);
  const showSourceHandle = nodeAllowsOutgoing(data.kind) || Boolean(data.hasOutgoingEdge);

  const entries = Object.entries(data.params || {})
    .filter(([key, val]) => {
      if (HIDDEN_NODE_CARD_KEYS.has(key)) return false;
      if (key === 'modelFile' && !String(val).trim()) return false;
      if (key === 'staSsid' && !String(val).trim()) return false;
      return true;
    })
    .slice(0, 4);

  return (
    <div
      className={`min-w-[205px] max-w-[240px] rounded-md bg-white border transition-shadow ${
        selected
          ? 'border-[#0078D4] ring-2 ring-[#C7E0F4] shadow-md'
          : 'border-[#D2D0CE] shadow-xs hover:border-[#0078D4]/60'
      }`}
    >
      {showTargetHandle && (
        <Handle
          type="target"
          position={Position.Left}
          title="Input port"
          className="!w-2.5 !h-2.5 !bg-[#0078D4] !border-2 !border-white"
        />
      )}
      <div className="px-2.5 py-2 border-b border-[#EDEBE9] bg-[#FAF9F8] rounded-t-md space-y-1">
        <div className="flex items-center gap-2">
          {getNodeIcon(data.kind)}
          <span className="text-[12px] font-semibold text-[#201F1E] truncate">
            {data.title}
          </span>
        </div>
        <div className="flex items-center">
          <span className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold tracking-tight ${badgeStyle}`}>
            {target.label}
          </span>
        </div>
      </div>

      {data.showPreview && data.kind === 'camera_ov5647' && (
        <div className="px-2.5 pt-2">
          {data.previewImageUrl ? (
            <img
              src={data.previewImageUrl}
              alt="OV5647 Live Preview"
              referrerPolicy="no-referrer"
              className="w-full h-24 object-cover rounded border border-[#E1DFDD]"
            />
          ) : (
            <div className="w-full h-20 rounded border border-[#E1DFDD] bg-[#F3F2F1] flex flex-col items-center justify-center text-[10px] text-[#605E5C]">
              <Camera className="w-4 h-4 text-[#0078D4] mb-1" />
              <span>OV5647 CSI-2 Feed</span>
              <span className="font-mono-tabular text-[9px]">
                Scale: {String(data.params.resolution || '240x240')}
              </span>
            </div>
          )}
        </div>
      )}

      <div className="px-2.5 py-2 space-y-1 text-[11px]">
        {entries.map(([key, val]) => (
          <div key={key} className="flex items-center justify-between gap-2">
            <span className="text-[#605E5C] truncate">
              {key === 'modelSource' ? 'model:' : `${key}:`}
            </span>
            <span className="font-mono-tabular text-[#201F1E] font-medium truncate max-w-[120px]">
              {key === 'modelSource'
                ? val === 'device'
                  ? 'On Device'
                  : val === 'trained'
                    ? 'Train ML'
                    : 'Local .tflite'
                : String(val)}
            </span>
          </div>
        ))}
      </div>

      {showSourceHandle && (
        <Handle
          type="source"
          position={Position.Right}
          title="Output port"
          className="!w-2.5 !h-2.5 !bg-[#0078D4] !border-2 !border-white"
        />
      )}
    </div>
  );
};

const nodeTypes = {
  studioNode: StudioNodeCard,
};

const SafeGridBackground: React.FC = () => {
  const { x, y, zoom } = useViewport();
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom) || zoom <= 0) {
    return null;
  }
  return (
    <Background
      id="grove-canvas-grid"
      bgColor="#FFFFFF"
      variant={BackgroundVariant.Lines}
      gap={24}
      lineWidth={1}
      color="#E2E8F0"
    />
  );
};

const AutoFitHandler: React.FC<{
  nodeIdsKey: string;
  showLibrary: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
}> = ({ nodeIdsKey, showLibrary, containerRef }) => {
  const { fitView } = useReactFlow();
  const hasViewportSize = useViewportStore(
    (s) => Number.isFinite(s.width) && s.width > 0 && Number.isFinite(s.height) && s.height > 0,
  );
  const prevRef = React.useRef<{ ids: Set<string>; showLibrary: boolean } | null>(null);
  useEffect(() => {
    // Never trigger d3-zoom animated transitions while the container has 0x0 extent
    // (d3-zoom computes k = w / l[2] = 0 / 0 = NaN, which propagates NaN x/y to SVG pattern).
    if (!hasViewportSize) return;
    const nextIds = new Set(nodeIdsKey ? nodeIdsKey.split(',') : []);
    const prev = prevRef.current;

    const runSafeFit = (duration: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      void fitView({ padding: '16%', duration });
    };

    if (!prev) {
      prevRef.current = { ids: nextIds, showLibrary };
      const id = window.setTimeout(() => runSafeFit(0), 60);
      return () => window.clearTimeout(id);
    }

    prevRef.current = { ids: nextIds, showLibrary };
    const layoutChanged = prev.showLibrary !== showLibrary;
    // Only auto-fit on preset/project swaps where most nodes change, not on single add/delete/undo
    let overlap = 0;
    for (const nid of nextIds) {
      if (prev.ids.has(nid)) overlap++;
    }
    const isMajorSwap =
      nextIds.size > 0 &&
      prev.ids.size > 0 &&
      overlap / Math.max(nextIds.size, prev.ids.size) < 0.5;

    if (layoutChanged || isMajorSwap) {
      const id = window.setTimeout(() => runSafeFit(150), 60);
      return () => window.clearTimeout(id);
    }
  }, [nodeIdsKey, showLibrary, hasViewportSize, fitView, containerRef]);
  return null;
};

const WireDropBridge: React.FC<{
  converterRef: React.MutableRefObject<
    ((pos: { x: number; y: number }) => { x: number; y: number }) | null
  >;
}> = ({ converterRef }) => {
  const { screenToFlowPosition } = useReactFlow();
  useEffect(() => {
    converterRef.current = screenToFlowPosition;
    return () => {
      converterRef.current = null;
    };
  }, [screenToFlowPosition, converterRef]);
  return null;
};

interface NodeFlowEditorProps {
  graph: SerializedGraph;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  showLibrary: boolean;
  readOnly?: boolean;
  livePreviewFrameUrl?: string | null;
  canUndo?: boolean;
  canRedo?: boolean;
  undoLabel?: string;
  redoLabel?: string;
  onChangeGraph: (next: SerializedGraph, label?: string) => void;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onSaveGraph: () => void;
  onRequestSaveAs?: () => void;
}

const CATEGORY_LABELS: Record<StudioNodeCategory, string> = {
  sources: 'Sources (Grove V2 · Ref)',
  'ai-ml': 'AI Output Readers (Grove V2 · Ref)',
  transport: 'Transport (ESP32 ↔ Grove)',
  'vision-logic': 'Logic & Counting (XIAO ESP32S3)',
  outputs: 'Outputs & Web (XIAO ESP32S3)',
};

export const NodeFlowEditor: React.FC<NodeFlowEditorProps> = ({
  graph,
  selectedNodeId,
  selectedEdgeId,
  showLibrary,
  readOnly = false,
  livePreviewFrameUrl,
  canUndo = false,
  canRedo = false,
  undoLabel,
  redoLabel,
  onChangeGraph,
  onSelectNode,
  onSelectEdge,
  onUndo,
  onRedo,
  onSaveGraph,
  onRequestSaveAs,
}) => {
  const [search, setSearch] = useState('');
  const [nodePreviews, setNodePreviews] = useState(true);
  const [collapsedCats, setCollapsedCats] = useState<Record<string, boolean>>({});
  const [connectError, setConnectError] = useState<string | null>(null);
  const canvasContainerRef = React.useRef<HTMLDivElement | null>(null);
  const screenToFlowRef = React.useRef<
    ((pos: { x: number; y: number }) => { x: number; y: number }) | null
  >(null);
  const connectStartRef = React.useRef<{
    nodeId: string;
    handleId: string | null;
    handleType: 'source' | 'target';
  } | null>(null);
  const didConnectRef = React.useRef(false);
  const [wireMenu, setWireMenu] = useState<{
    sourceId: string;
    sourceHandle: string | null;
    screenX: number;
    screenY: number;
    flowPos: { x: number; y: number };
  } | null>(null);
  const [wireMenuSearch, setWireMenuSearch] = useState('');
  const [wireMenuIndex, setWireMenuIndex] = useState(0);
  const [measuredById, setMeasuredById] = useState<
    Record<string, { width?: number; height?: number }>
  >({});

  useEffect(() => {
    if (!connectError) return;
    const t = window.setTimeout(() => setConnectError(null), 3500);
    return () => window.clearTimeout(t);
  }, [connectError]);

  useEffect(() => {
    if (readOnly && wireMenu) {
      setWireMenu(null);
    }
  }, [readOnly, wireMenu]);

  useEffect(() => {
    if (!wireMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWireMenu(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [wireMenu]);

  const validation = useMemo(() => validateExecutionGraph(graph), [graph]);
  const nodesById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);

  const rfNodes: Array<Node<StudioNodeData & { hasIncomingEdge?: boolean; hasOutgoingEdge?: boolean }>> = useMemo(
    () =>
      graph.nodes.map((n) => {
        const measured = measuredById[n.id];
        const hasValidMeasured =
          measured?.width !== undefined &&
          measured?.height !== undefined &&
          Number.isFinite(measured.width) &&
          Number.isFinite(measured.height) &&
          measured.width > 0 &&
          measured.height > 0;
        const safePos = {
          x: Number.isFinite(n.position?.x) ? n.position.x : 0,
          y: Number.isFinite(n.position?.y) ? n.position.y : 0,
        };
        return {
          id: n.id,
          type: 'studioNode',
          position: safePos,
          selected: n.id === selectedNodeId,
          ...(hasValidMeasured ? { measured } : {}),
          data: {
            ...n.data,
            hasIncomingEdge: graph.edges.some((e) => e.target === n.id),
            hasOutgoingEdge: graph.edges.some((e) => e.source === n.id),
            showPreview: nodePreviews && n.data.kind === 'camera_ov5647',
            previewImageUrl: livePreviewFrameUrl || n.data.previewImageUrl,
          },
        };
      }),
    [graph.nodes, graph.edges, selectedNodeId, nodePreviews, livePreviewFrameUrl, measuredById],
  );

  const rfEdges: Edge[] = useMemo(
    () =>
      graph.edges.map((e) => {
        const src = nodesById.get(e.source);
        const dst = nodesById.get(e.target);
        const inferred = src && dst ? inferEdgeContract(src.data.kind, dst.data.kind) : { signalType: 'data' as EdgeSignalType, label: 'Signal' };
        const signalType = e.signalType ?? inferred.signalType;
        const isDisabled = e.enabled === false;
        const isSelected = e.id === selectedEdgeId;
        const baseColor = isDisabled ? '#A19F9D' : EDGE_SIGNAL_COLORS[signalType] || '#0078D4';
        const displayLabel = e.label?.trim()
          ? isDisabled
            ? `${e.label} (off)`
            : e.label
          : isDisabled
            ? `${inferred.label} (off)`
            : isSelected
              ? inferred.label
              : undefined;
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle: e.sourceHandle ?? undefined,
          targetHandle: e.targetHandle ?? undefined,
          selected: isSelected,
          animated: !isDisabled,
          interactionWidth: 22,
          label: displayLabel,
          labelStyle: {
            fontSize: 10,
            fontWeight: 600,
            fill: isDisabled ? '#605E5C' : isSelected ? '#005A9E' : '#323130',
          },
          labelBgStyle: {
            fill: isSelected ? '#EFF6FC' : '#FFFFFF',
            fillOpacity: 0.94,
            stroke: isSelected ? '#0078D4' : '#E1DFDD',
            strokeWidth: 1,
          },
          labelBgPadding: [4, 2] as [number, number],
          labelBgBorderRadius: 3,
          style: {
            stroke: isSelected ? '#005A9E' : baseColor,
            strokeWidth: isSelected ? 3.2 : 1.9,
            strokeDasharray: isDisabled ? '5 4' : undefined,
          },
        };
      }),
    [graph.edges, nodesById, selectedEdgeId],
  );

  const handleNodesChange: OnNodesChange<Node<StudioNodeData & { hasIncomingEdge?: boolean; hasOutgoingEdge?: boolean }>> = (changes) => {
    const applied = changes.applyTo(rfNodes);

    let measuredChanged = false;
    const measuredUpdates: Record<string, { width?: number; height?: number }> = {};
    for (const n of applied) {
      if (
        typeof n.measured?.width === 'number' &&
        typeof n.measured?.height === 'number' &&
        Number.isFinite(n.measured.width) &&
        Number.isFinite(n.measured.height) &&
        n.measured.width > 0 &&
        n.measured.height > 0
      ) {
        const prev = measuredById[n.id];
        if (
          !prev ||
          prev.width !== n.measured.width ||
          prev.height !== n.measured.height
        ) {
          measuredUpdates[n.id] = {
            width: n.measured.width,
            height: n.measured.height,
          };
          measuredChanged = true;
        }
      }
    }
    if (measuredChanged) {
      setMeasuredById((prev) => ({ ...prev, ...measuredUpdates }));
    }

    const nextNodes = applied.map((n) => {
      const {
        showPreview: _sp,
        previewImageUrl: _piu,
        hasIncomingEdge: _hi,
        hasOutgoingEdge: _ho,
        ...cleanData
      } = n.data;
      return {
        id: n.id,
        type: n.type || 'studioNode',
        position: {
          x: Number.isFinite(n.position?.x) ? n.position.x : 0,
          y: Number.isFinite(n.position?.y) ? n.position.y : 0,
        },
        data: cleanData,
      };
    });

    if (selectedNodeId && !nextNodes.some((n) => n.id === selectedNodeId)) {
      onSelectNode(null);
    }

    const graphTopologyOrPosChanged =
      nextNodes.length !== graph.nodes.length ||
      nextNodes.some(
        (n, idx) =>
          n.id !== graph.nodes[idx]?.id ||
          n.position.x !== graph.nodes[idx]?.position.x ||
          n.position.y !== graph.nodes[idx]?.position.y,
      );

    if (graphTopologyOrPosChanged && !readOnly) {
      const validIds = new Set(nextNodes.map((n) => n.id));
      const cleanEdges = graph.edges.filter(
        (e) => validIds.has(e.source) && validIds.has(e.target),
      );
      const label = nextNodes.length < graph.nodes.length ? 'Delete Block' : 'Move Block';
      onChangeGraph({ ...graph, nodes: nextNodes, edges: cleanEdges }, label);
    }
  };

  const handleEdgesChange: OnEdgesChange<Edge> = (changes) => {
    const applied = changes.applyTo(rfEdges);
    const metaById = new Map(graph.edges.map((e) => [e.id, e]));
    const nextEdges = applied.map((e: Edge) => {
      const prev = metaById.get(e.id);
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? null,
        targetHandle: e.targetHandle ?? null,
        ...(prev?.label !== undefined ? { label: prev.label } : {}),
        ...(prev?.signalType !== undefined ? { signalType: prev.signalType } : {}),
        ...(prev?.enabled !== undefined ? { enabled: prev.enabled } : {}),
        ...(prev?.notes !== undefined ? { notes: prev.notes } : {}),
      };
    });

    if (selectedEdgeId && !nextEdges.some((e) => e.id === selectedEdgeId)) {
      onSelectEdge(null);
    }

    const edgesChanged =
      nextEdges.length !== graph.edges.length ||
      nextEdges.some(
        (e, idx) =>
          e.id !== graph.edges[idx]?.id ||
          e.source !== graph.edges[idx]?.source ||
          e.target !== graph.edges[idx]?.target,
      );
    if (edgesChanged && !readOnly) {
      const label = nextEdges.length < graph.edges.length ? 'Delete Wire' : 'Update Wire';
      onChangeGraph({ ...graph, edges: nextEdges }, label);
    }
  };

  const handleConnect = (conn: Connection) => {
    didConnectRef.current = true;
    if (readOnly) {
      onRequestSaveAs?.();
      return;
    }
    if (!conn.source || !conn.target) return;
    const check = canConnectNodes(
      graph,
      conn.source,
      conn.target,
      conn.sourceHandle,
      conn.targetHandle,
    );
    if (!check.ok) {
      setConnectError(check.reason || 'Invalid connection.');
      return;
    }

    const src = nodesById.get(conn.source);
    const dst = nodesById.get(conn.target);
    const contract =
      src && dst
        ? inferEdgeContract(src.data.kind, dst.data.kind)
        : { signalType: 'data' as EdgeSignalType, label: 'Signal' };

    const metaById = new Map(graph.edges.map((e) => [e.id, e]));
    const updated = addEdge(conn, rfEdges).map((e) => {
      const prev = metaById.get(e.id);
      if (prev) return prev;
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? null,
        targetHandle: e.targetHandle ?? null,
        signalType: contract.signalType,
        label: contract.label,
        enabled: true,
      };
    });
    const added = updated.find((e) => !metaById.has(e.id));
    onChangeGraph({ ...graph, edges: updated }, `Connect ${contract.label}`);
    setWireMenu(null);
    if (added) {
      onSelectNode(null);
      onSelectEdge(added.id);
    }
  };

  const handleConnectStart: OnConnectStart = (_event, params) => {
    didConnectRef.current = false;
    setWireMenu(null);
    if (readOnly || params.handleType !== 'source' || !params.nodeId) {
      connectStartRef.current = null;
      return;
    }
    connectStartRef.current = {
      nodeId: params.nodeId,
      handleId: params.handleId ?? null,
      handleType: params.handleType,
    };
  };

  const handleConnectEnd: OnConnectEnd = (event, connectionState) => {
    const start = connectStartRef.current;
    connectStartRef.current = null;
    if (readOnly || !start || start.handleType !== 'source') return;
    if (didConnectRef.current || connectionState.isValid) return;

    const targetEl = event.target as HTMLElement | null;
    // Ignore drops directly onto another node handle (invalid handle attempts already show errors)
    if (targetEl?.closest('.react-flow__handle')) return;

    const point =
      'changedTouches' in event && event.changedTouches.length > 0
        ? { x: event.changedTouches[0].clientX, y: event.changedTouches[0].clientY }
        : { x: (event as MouseEvent).clientX, y: (event as MouseEvent).clientY };

    const containerRect = canvasContainerRef.current?.getBoundingClientRect();
    if (!containerRect) return;
    if (
      point.x < containerRect.left ||
      point.x > containerRect.right ||
      point.y < containerRect.top ||
      point.y > containerRect.bottom
    ) {
      return;
    }

    const suggestions = getSuggestedNextBlocks(graph, start.nodeId, start.handleId);
    if (suggestions.length === 0) {
      setConnectError('No valid downstream blocks can connect from this output.');
      return;
    }

    const rawFlow = screenToFlowRef.current?.(point) ?? { x: 420, y: 180 };
    const menuWidth = Math.min(286, Math.max(220, containerRect.width - 24));
    const menuHeight = Math.min(330, Math.max(180, containerRect.height - 64));
    const relX = point.x - containerRect.left;
    const relY = point.y - containerRect.top;
    const clampedX = Math.max(12, Math.min(relX, containerRect.width - menuWidth - 12));
    const clampedY = Math.max(48, Math.min(relY, containerRect.height - menuHeight - 12));

    setWireMenuSearch('');
    setWireMenuIndex(0);
    setWireMenu({
      sourceId: start.nodeId,
      sourceHandle: start.handleId,
      screenX: clampedX,
      screenY: clampedY,
      flowPos: { x: Math.round(rawFlow.x), y: Math.round(rawFlow.y - 36) },
    });
  };

  const handleSpawnSuggestedNode = (suggestion: SuggestedNextBlock) => {
    if (!wireMenu) return;
    if (readOnly) {
      setWireMenu(null);
      onRequestSaveAs?.();
      return;
    }
    const sourceNode = nodesById.get(wireMenu.sourceId);
    if (!sourceNode) {
      setWireMenu(null);
      return;
    }

    const newNodeId = `node_${suggestion.kind}_${Date.now().toString(36).slice(-4)}`;
    const newNodeData = createNodeDataFromKind(suggestion.kind);
    const newNode = {
      id: newNodeId,
      type: 'studioNode',
      position: wireMenu.flowPos,
      data: newNodeData,
    };

    const candidateGraph: SerializedGraph = {
      ...graph,
      nodes: [...graph.nodes, newNode],
    };
    const check = canConnectNodes(
      candidateGraph,
      wireMenu.sourceId,
      newNodeId,
      wireMenu.sourceHandle,
      null,
    );
    if (!check.ok) {
      setConnectError(check.reason || 'Connection is no longer valid.');
      setWireMenu(null);
      return;
    }

    const contract = inferEdgeContract(sourceNode.data.kind, suggestion.kind);
    let edgeId = `e_${wireMenu.sourceId}_${newNodeId}`;
    let suffix = 1;
    while (graph.edges.some((e) => e.id === edgeId)) {
      edgeId = `e_${wireMenu.sourceId}_${newNodeId}_${suffix++}`;
    }
    const newEdge = {
      id: edgeId,
      source: wireMenu.sourceId,
      target: newNodeId,
      sourceHandle: wireMenu.sourceHandle,
      targetHandle: null,
      signalType: contract.signalType,
      label: contract.label,
      enabled: true,
    };

    onChangeGraph(
      {
        ...graph,
        nodes: [...graph.nodes, newNode],
        edges: [...graph.edges, newEdge],
      },
      `Add & Connect ${suggestion.title}`,
    );
    setWireMenu(null);
    onSelectEdge(null);
    onSelectNode(newNodeId);
  };

  const wireSuggestions = useMemo(() => {
    if (!wireMenu) return [];
    const all = getSuggestedNextBlocks(graph, wireMenu.sourceId, wireMenu.sourceHandle);
    const q = wireMenuSearch.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.reason.toLowerCase().includes(q) ||
        s.signalLabel.toLowerCase().includes(q) ||
        s.kind.toLowerCase().includes(q),
    );
  }, [wireMenu, graph, wireMenuSearch]);

  const wireSourceNode = wireMenu ? nodesById.get(wireMenu.sourceId) ?? null : null;

  const handleAddNode = (kind: StudioNodeKind) => {
    if (readOnly) {
      onRequestSaveAs?.();
      return;
    }
    const id = `node_${kind}_${Date.now().toString(36).slice(-4)}`;
    const offset = (graph.nodes.length % 5) * 35;
    const data = createNodeDataFromKind(kind);
    const newNode = {
      id,
      type: 'studioNode',
      position: { x: 180 + offset, y: 120 + offset },
      data,
    };
    onChangeGraph(
      {
        ...graph,
        nodes: [...graph.nodes, newNode],
      },
      `Add ${data.title}`,
    );
    onSelectEdge(null);
    onSelectNode(id);
  };

  const handleDeleteSelected = () => {
    if (readOnly) {
      onRequestSaveAs?.();
      return;
    }
    if (selectedNodeId) {
      const nodeTitle = nodesById.get(selectedNodeId)?.data.title || 'Block';
      onChangeGraph(
        {
          nodes: graph.nodes.filter((n) => n.id !== selectedNodeId),
          edges: graph.edges.filter(
            (e) => e.source !== selectedNodeId && e.target !== selectedNodeId,
          ),
        },
        `Delete ${nodeTitle}`,
      );
      onSelectNode(null);
      return;
    }
    if (selectedEdgeId) {
      onChangeGraph(
        {
          ...graph,
          edges: graph.edges.filter((e) => e.id !== selectedEdgeId),
        },
        'Delete Wire',
      );
      onSelectEdge(null);
    }
  };

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return NODE_CATALOG;
    return NODE_CATALOG.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q),
    );
  }, [search]);

  const categories: StudioNodeCategory[] = [
    'sources',
    'ai-ml',
    'transport',
    'vision-logic',
    'outputs',
  ];

  return (
    <div className="flex h-full w-full min-w-0 min-h-0 bg-white overflow-hidden">
      {/* Node Library Sidebar (shown in Node Graph mode) */}
      {showLibrary && (
        <aside className="w-[228px] shrink-0 border-r border-[#E1DFDD] bg-[#FAF9F8] flex flex-col h-full">
          <div className="px-3 py-2.5 border-b border-[#E1DFDD]">
            <div className="text-[11px] font-semibold text-[#323130] tracking-wide mb-2">
              Node Library ({NODE_CATALOG.length})
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#605E5C] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search nodes..."
                className="w-full pl-8 pr-2.5 py-1.5 text-[12px] bg-white border border-[#D2D0CE] rounded focus:outline-none focus:border-[#0078D4]"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            {categories.map((cat) => {
              const items = filteredCatalog.filter((c) => c.category === cat);
              if (items.length === 0) return null;
              const collapsed = Boolean(collapsedCats[cat]);
              return (
                <div key={cat}>
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedCats((prev) => ({ ...prev, [cat]: !prev[cat] }))
                    }
                    className="w-full flex items-center gap-1.5 px-1.5 py-1 text-[11px] font-semibold text-[#605E5C] hover:text-[#201F1E]"
                  >
                    {collapsed ? (
                      <ChevronRight className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                    <span>{CATEGORY_LABELS[cat]}</span>
                  </button>
                  {!collapsed && (
                    <div className="mt-1 space-y-1">
                      {items.map((item) => (
                        <button
                          key={item.kind}
                          type="button"
                          disabled={readOnly}
                          onClick={() => handleAddNode(item.kind)}
                          title={
                            readOnly
                              ? 'Read-only preset — Save As Project to add blocks'
                              : `${item.description} (Click to add to canvas)`
                          }
                          className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-left text-[12px] text-[#201F1E] bg-white border border-[#E1DFDD] hover:border-[#0078D4] hover:bg-[#EFF6FC] disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                        >
                          {getNodeIcon(item.kind)}
                          <span className="truncate">{item.title}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>
      )}

      {/* React Flow Grid-Line Canvas */}
      <div
        ref={canvasContainerRef}
        className="relative flex-1 min-w-0 min-h-0 h-full bg-white overflow-hidden"
      >
        {/* Top Overlay Bar inside Canvas */}
        <div className="absolute top-2.5 left-3 right-3 z-10 flex items-center justify-between gap-2 pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-2 min-w-0">
            <div
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-medium shadow-xs min-w-0 ${
                connectError
                  ? 'bg-[#FDE7E9] border-[#F1707B] text-[#A4262C]'
                  : validation.valid
                    ? 'bg-[#EFF6FC] border-[#C7E0F4] text-[#005A9E]'
                    : 'bg-[#FFF4CE] border-[#F7E08A] text-[#7A5300]'
              }`}
            >
              {connectError || !validation.valid ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#D97706]" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[#0078D4]" />
              )}
              <span className="truncate">
                {connectError
                  ? connectError
                  : validation.valid
                    ? `Execution Graph Valid (${validation.linkCount} links)`
                    : validation.problems[0]}
              </span>
            </div>
            {readOnly && (
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#FFF4CE] border border-[#F3D878] text-[#7A5300] text-[11px] font-medium shadow-xs shrink-0">
                <Lock className="w-3 h-3" />
                Read-Only Preset
              </span>
            )}
          </div>

          <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
            {!readOnly && onUndo && (
              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                title={undoLabel ? `Undo: ${undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
                className="flex items-center gap-1 px-2 py-1 rounded bg-white border border-[#D2D0CE] hover:border-[#0078D4] hover:text-[#0078D4] text-[11px] font-medium text-[#323130] shadow-xs disabled:opacity-40 whitespace-nowrap"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
            )}
            {!readOnly && onRedo && (
              <button
                type="button"
                disabled={!canRedo}
                onClick={onRedo}
                title={redoLabel ? `Redo: ${redoLabel} (Ctrl+Y)` : 'Redo (Ctrl+Y)'}
                className="flex items-center gap-1 px-2 py-1 rounded bg-white border border-[#D2D0CE] hover:border-[#0078D4] hover:text-[#0078D4] text-[11px] font-medium text-[#323130] shadow-xs disabled:opacity-40 whitespace-nowrap"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            )}
            {!readOnly && (selectedNodeId || selectedEdgeId) && (
              <button
                type="button"
                onClick={handleDeleteSelected}
                title="Delete selected item (Del / Backspace)"
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-white border border-[#D2D0CE] hover:border-[#A4262C] hover:text-[#A4262C] text-[11px] font-medium text-[#323130] shadow-xs whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{selectedNodeId ? 'Delete Block' : 'Delete Wire'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setNodePreviews((p) => !p)}
              className={`flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium shadow-xs whitespace-nowrap transition-colors ${
                nodePreviews
                  ? 'bg-[#EFF6FC] border-[#0078D4] text-[#005A9E]'
                  : 'bg-white border-[#D2D0CE] text-[#323130]'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Node Previews</span>
            </button>
            <button
              type="button"
              onClick={readOnly && onRequestSaveAs ? onRequestSaveAs : onSaveGraph}
              className={`flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium shadow-xs whitespace-nowrap ${
                readOnly
                  ? 'bg-[#0078D4] border-[#005A9E] hover:bg-[#106EBE] text-white'
                  : 'bg-white border-[#D2D0CE] hover:border-[#0078D4] hover:text-[#0078D4] text-[#323130]'
              }`}
            >
              <Save className="w-3.5 h-3.5" />
              <span>{readOnly ? 'Save As Project...' : 'Save Graph'}</span>
            </button>
          </div>
        </div>

        <ReactFlowProvider>
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={nodeTypes}
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            edgesReconnectable={!readOnly}
            elementsSelectable={true}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={handleConnect}
            onConnectStart={handleConnectStart}
            onConnectEnd={handleConnectEnd}
            isValidConnection={(conn) =>
              !readOnly &&
              canConnectNodes(
                graph,
                conn.source || '',
                conn.target || '',
                conn.sourceHandle,
                conn.targetHandle,
              ).ok
            }
            onNodeClick={(_e, node) => {
              setWireMenu(null);
              onSelectEdge(null);
              onSelectNode(node.id);
            }}
            onEdgeClick={(_e, edge) => {
              setWireMenu(null);
              onSelectNode(null);
              onSelectEdge(edge.id);
            }}
            onPaneClick={() => {
              setWireMenu(null);
              onSelectNode(null);
              onSelectEdge(null);
            }}
            onMoveStart={() => {
              if (wireMenu) setWireMenu(null);
            }}
            onNodeDragStart={() => {
              if (wireMenu) setWireMenu(null);
            }}
            deleteKeyCode={null}
            fitView
            fitViewOptions={{ padding: '16%' }}
            proOptions={{ hideAttribution: true }}
            style={{ backgroundColor: '#FFFFFF' }}
            className="bg-white"
          >
            <WireDropBridge converterRef={screenToFlowRef} />
            <AutoFitHandler
              nodeIdsKey={graph.nodes.map((n) => n.id).join(',')}
              showLibrary={showLibrary}
              containerRef={canvasContainerRef}
            />
            <SafeGridBackground />
            <Controls
              fitViewOptions={{ padding: '16%' }}
              className="!bg-white !border !border-[#E1DFDD] !shadow-xs"
            />
          </ReactFlow>
        </ReactFlowProvider>

        {/* Smart Wire-Drop Next-Block Suggestions Popover */}
        {wireMenu && wireSourceNode && (
          <div
            style={{ left: wireMenu.screenX, top: wireMenu.screenY }}
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute z-30 w-[286px] max-h-[330px] flex flex-col bg-white border border-[#C7E0F4] rounded-md shadow-xl overflow-hidden"
          >
            <div className="px-2.5 py-2 bg-[#EFF6FC] border-b border-[#C7E0F4] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#005A9E]">
                  <Sparkles className="w-3.5 h-3.5 shrink-0 text-[#0078D4]" />
                  <span className="truncate">Next Block Suggestion</span>
                </div>
                <div className="text-[10px] text-[#323130] truncate">
                  From: <span className="font-semibold">{wireSourceNode.data.title}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setWireMenu(null)}
                className="p-0.5 rounded hover:bg-[#C7E0F4]/60 text-[#005A9E] shrink-0"
                title="Close (Esc)"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="px-2 py-1.5 border-b border-[#EDEBE9] bg-[#FAF9F8]">
              <div className="relative">
                <Search className="w-3 h-3 text-[#605E5C] absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  autoFocus
                  value={wireMenuSearch}
                  onChange={(e) => {
                    setWireMenuSearch(e.target.value);
                    setWireMenuIndex(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setWireMenuIndex((i) =>
                        wireSuggestions.length === 0 ? 0 : (i + 1) % wireSuggestions.length,
                      );
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setWireMenuIndex((i) =>
                        wireSuggestions.length === 0
                          ? 0
                          : (i - 1 + wireSuggestions.length) % wireSuggestions.length,
                      );
                    } else if (e.key === 'Enter' && wireSuggestions[wireMenuIndex]) {
                      e.preventDefault();
                      handleSpawnSuggestedNode(wireSuggestions[wireMenuIndex]);
                    }
                  }}
                  placeholder="Filter compatible blocks..."
                  className="w-full pl-6 pr-2 py-1 text-[11px] bg-white border border-[#D2D0CE] rounded focus:outline-none focus:border-[#0078D4]"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
              {wireSuggestions.length === 0 ? (
                <div className="px-2 py-4 text-center text-[11px] text-[#605E5C]">
                  No compatible block matches &ldquo;{wireMenuSearch}&rdquo;
                </div>
              ) : (
                wireSuggestions.map((item, idx) => {
                  const prev = wireSuggestions[idx - 1];
                  const showRecHeader = idx === 0 && item.recommended;
                  const showOtherHeader =
                    !item.recommended && (idx === 0 || prev?.recommended);
                  const signalColor = EDGE_SIGNAL_COLORS[item.signalType] || '#0078D4';
                  const isActive = idx === wireMenuIndex;
                  return (
                    <React.Fragment key={item.kind}>
                      {showRecHeader && (
                        <div className="px-1.5 pt-0.5 pb-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#005A9E]">
                          Recommended Next
                        </div>
                      )}
                      {showOtherHeader && (
                        <div className="px-1.5 pt-1.5 pb-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#605E5C] border-t border-[#EDEBE9] mt-1">
                          Other Compatible
                        </div>
                      )}
                      <button
                        type="button"
                        onMouseEnter={() => setWireMenuIndex(idx)}
                        onClick={() => handleSpawnSuggestedNode(item)}
                        className={`w-full text-left px-2 py-1.5 rounded border transition-colors ${
                          item.dataCompatWarning
                            ? isActive
                              ? 'bg-[#FFF4CE] border-[#E6C257]'
                              : 'bg-[#FFFDF5] border-[#F3D878]/60 hover:bg-[#FFF4CE]'
                            : isActive
                              ? 'bg-[#EFF6FC] border-[#0078D4]'
                              : 'bg-white border-transparent hover:bg-[#FAF9F8] hover:border-[#E1DFDD]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {getNodeIcon(item.kind)}
                            <span className="text-[11px] font-semibold text-[#201F1E] truncate">
                              {item.title}
                            </span>
                          </div>
                          <span
                            className="px-1.5 py-0.5 rounded text-[9px] font-semibold shrink-0 border"
                            style={{
                              color: signalColor,
                              borderColor: `${signalColor}44`,
                              backgroundColor: `${signalColor}12`,
                            }}
                          >
                            {item.signalLabel}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-[#605E5C] leading-snug line-clamp-2">
                          {item.dataCompatWarning ? (
                            <span className="text-[#7A5300] flex items-start gap-1">
                              <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                              <span>{item.dataCompatWarning}</span>
                            </span>
                          ) : (
                            item.reason
                          )}
                        </div>
                        {item.alreadyInGraph && (
                          <div className="mt-0.5 text-[9px] text-[#8A8886]">
                            Already on canvas · click to add another instance
                          </div>
                        )}
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
