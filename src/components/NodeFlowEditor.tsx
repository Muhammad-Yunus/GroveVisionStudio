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
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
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
} from 'lucide-react';
import {
  NODE_CATALOG,
  createNodeDataFromKind,
  validateExecutionGraph,
} from '../codegen/arduinoGenerator';
import type {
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

const StudioNodeCard: React.FC<NodeProps<Node<StudioNodeData>>> = ({
  data,
  selected,
}) => {
  const entries = Object.entries(data.params || {}).slice(0, 4);

  return (
    <div
      className={`min-w-[205px] max-w-[240px] rounded-md bg-white border transition-shadow ${
        selected
          ? 'border-[#0078D4] ring-2 ring-[#C7E0F4] shadow-md'
          : 'border-[#D2D0CE] shadow-xs hover:border-[#0078D4]/60'
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!w-2.5 !h-2.5 !bg-[#0078D4] !border-2 !border-white"
      />
      <div className="flex items-center gap-2 px-2.5 py-2 border-b border-[#EDEBE9] bg-[#FAF9F8] rounded-t-md">
        {getNodeIcon(data.kind)}
        <span className="text-[12px] font-semibold text-[#201F1E] truncate">
          {data.title}
        </span>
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
                {String(data.params.resolution || '240x240')} @ {String(data.params.fps || 30)}fps
              </span>
            </div>
          )}
        </div>
      )}

      <div className="px-2.5 py-2 space-y-1 text-[11px]">
        {entries.map(([key, val]) => (
          <div key={key} className="flex items-center justify-between gap-2">
            <span className="text-[#605E5C] truncate">{key}:</span>
            <span className="font-mono-tabular text-[#201F1E] font-medium truncate max-w-[120px]">
              {String(val)}
            </span>
          </div>
        ))}
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!w-2.5 !h-2.5 !bg-[#0078D4] !border-2 !border-white"
      />
    </div>
  );
};

const nodeTypes = {
  studioNode: StudioNodeCard,
};

const AutoFitHandler: React.FC<{ signature: string }> = ({ signature }) => {
  const { fitView } = useReactFlow();
  useEffect(() => {
    const id = window.setTimeout(() => {
      void fitView({ padding: 0.16, duration: 150 });
    }, 60);
    return () => window.clearTimeout(id);
  }, [signature, fitView]);
  return null;
};

interface NodeFlowEditorProps {
  graph: SerializedGraph;
  selectedNodeId: string | null;
  showLibrary: boolean;
  livePreviewFrameUrl?: string | null;
  onChangeGraph: (next: SerializedGraph) => void;
  onSelectNode: (nodeId: string | null) => void;
  onSaveGraph: () => void;
}

const CATEGORY_LABELS: Record<StudioNodeCategory, string> = {
  sources: 'Sources',
  'ai-ml': 'AI & Edge ML',
  transport: 'Transport & Protocols',
  'vision-logic': 'Tracking, Counting & Logic',
  outputs: 'XIAO ESP32S3 & Web',
};

export const NodeFlowEditor: React.FC<NodeFlowEditorProps> = ({
  graph,
  selectedNodeId,
  showLibrary,
  livePreviewFrameUrl,
  onChangeGraph,
  onSelectNode,
  onSaveGraph,
}) => {
  const [search, setSearch] = useState('');
  const [nodePreviews, setNodePreviews] = useState(true);
  const [collapsedCats, setCollapsedCats] = useState<Record<string, boolean>>({});
  const [measuredById, setMeasuredById] = useState<
    Record<string, { width?: number; height?: number }>
  >({});

  const validation = useMemo(() => validateExecutionGraph(graph), [graph]);

  const rfNodes: Array<Node<StudioNodeData>> = useMemo(
    () =>
      graph.nodes.map((n) => ({
        id: n.id,
        type: 'studioNode',
        position: n.position,
        selected: n.id === selectedNodeId,
        ...(measuredById[n.id]?.width && measuredById[n.id]?.height
          ? { measured: measuredById[n.id] }
          : {}),
        data: {
          ...n.data,
          showPreview: nodePreviews && n.data.kind === 'camera_ov5647',
          previewImageUrl: livePreviewFrameUrl || n.data.previewImageUrl,
        },
      })),
    [graph.nodes, selectedNodeId, nodePreviews, livePreviewFrameUrl, measuredById],
  );

  const rfEdges: Edge[] = useMemo(
    () =>
      graph.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? undefined,
        targetHandle: e.targetHandle ?? undefined,
        animated: true,
        style: { stroke: '#0078D4', strokeWidth: 1.8 },
      })),
    [graph.edges],
  );

  const handleNodesChange: OnNodesChange<Node<StudioNodeData>> = (changes) => {
    const applied = changes.applyTo(rfNodes);

    let measuredChanged = false;
    const measuredUpdates: Record<string, { width?: number; height?: number }> = {};
    for (const n of applied) {
      if (n.measured?.width && n.measured?.height) {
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

    const nextNodes = applied.map((n: Node<StudioNodeData>) => {
      const { showPreview: _sp, previewImageUrl: _piu, ...cleanData } = n.data;
      return {
        id: n.id,
        type: n.type || 'studioNode',
        position: n.position,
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

    if (graphTopologyOrPosChanged) {
      const validIds = new Set(nextNodes.map((n) => n.id));
      const cleanEdges = graph.edges.filter(
        (e) => validIds.has(e.source) && validIds.has(e.target),
      );
      onChangeGraph({ ...graph, nodes: nextNodes, edges: cleanEdges });
    }
  };

  const handleEdgesChange: OnEdgesChange<Edge> = (changes) => {
    const applied = changes.applyTo(rfEdges);
    const nextEdges = applied.map((e: Edge) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? null,
      targetHandle: e.targetHandle ?? null,
    }));
    const edgesChanged =
      nextEdges.length !== graph.edges.length ||
      nextEdges.some(
        (e, idx) =>
          e.id !== graph.edges[idx]?.id ||
          e.source !== graph.edges[idx]?.source ||
          e.target !== graph.edges[idx]?.target,
      );
    if (edgesChanged) {
      onChangeGraph({ ...graph, edges: nextEdges });
    }
  };

  const handleConnect = (conn: Connection) => {
    if (!conn.source || !conn.target || conn.source === conn.target) return;
    const duplicate = rfEdges.some(
      (e) =>
        e.source === conn.source &&
        e.target === conn.target &&
        (e.sourceHandle ?? null) === (conn.sourceHandle ?? null) &&
        (e.targetHandle ?? null) === (conn.targetHandle ?? null),
    );
    if (duplicate) return;

    const updated = addEdge(conn, rfEdges).map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? null,
      targetHandle: e.targetHandle ?? null,
    }));
    onChangeGraph({ ...graph, edges: updated });
  };

  const handleAddNode = (kind: StudioNodeKind) => {
    const id = `node_${kind}_${Date.now().toString(36).slice(-4)}`;
    const offset = (graph.nodes.length % 5) * 35;
    const newNode = {
      id,
      type: 'studioNode',
      position: { x: 180 + offset, y: 120 + offset },
      data: createNodeDataFromKind(kind),
    };
    onChangeGraph({
      ...graph,
      nodes: [...graph.nodes, newNode],
    });
    onSelectNode(id);
  };

  const handleDeleteSelected = () => {
    if (!selectedNodeId) return;
    onChangeGraph({
      nodes: graph.nodes.filter((n) => n.id !== selectedNodeId),
      edges: graph.edges.filter(
        (e) => e.source !== selectedNodeId && e.target !== selectedNodeId,
      ),
    });
    onSelectNode(null);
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
                          onClick={() => handleAddNode(item.kind)}
                          title={`${item.description} (Click to add to canvas)`}
                          className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-left text-[12px] text-[#201F1E] bg-white border border-[#E1DFDD] hover:border-[#0078D4] hover:bg-[#EFF6FC] transition-colors"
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
      <div className="relative flex-1 min-w-0 min-h-0 h-full bg-white overflow-hidden">
        {/* Top Overlay Bar inside Canvas */}
        <div className="absolute top-2.5 left-3 right-3 z-10 flex items-center justify-between gap-2 pointer-events-none">
          <div
            className={`pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-medium shadow-xs ${
              validation.valid
                ? 'bg-[#EFF6FC] border-[#C7E0F4] text-[#005A9E]'
                : 'bg-[#FFF4CE] border-[#F7E08A] text-[#7A5300]'
            }`}
          >
            {validation.valid ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#0078D4]" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-[#D97706]" />
            )}
            <span className="whitespace-nowrap">
              {validation.valid
                ? `Execution Graph Valid (${validation.linkCount} links)`
                : validation.problems[0]}
            </span>
          </div>

          <div className="pointer-events-auto flex items-center gap-1.5">
            {selectedNodeId && (
              <button
                type="button"
                onClick={handleDeleteSelected}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-white border border-[#D2D0CE] hover:border-[#A4262C] hover:text-[#A4262C] text-[11px] font-medium text-[#323130] shadow-xs whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Node</span>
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
              onClick={onSaveGraph}
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-white border border-[#D2D0CE] hover:border-[#0078D4] hover:text-[#0078D4] text-[11px] font-medium text-[#323130] shadow-xs whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Graph</span>
            </button>
          </div>
        </div>

        <ReactFlowProvider>
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={nodeTypes}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={handleConnect}
            onNodeClick={(_e, node) => onSelectNode(node.id)}
            onPaneClick={() => onSelectNode(null)}
            fitView
            fitViewOptions={{ padding: 0.16 }}
            proOptions={{ hideAttribution: true }}
            style={{ backgroundColor: '#FFFFFF' }}
            className="bg-white"
          >
            <AutoFitHandler
              signature={`${graph.nodes.map((n) => n.id).join(',')}|${showLibrary}`}
            />
            <Background
              id="grove-canvas-grid"
              bgColor="#FFFFFF"
              variant={BackgroundVariant.Lines}
              gap={24}
              lineWidth={1}
              color="#E2E8F0"
            />
            <Controls className="!bg-white !border !border-[#E1DFDD] !shadow-xs" />
          </ReactFlow>
        </ReactFlowProvider>
      </div>
    </div>
  );
};
