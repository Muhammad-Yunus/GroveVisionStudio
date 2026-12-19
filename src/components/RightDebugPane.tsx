import React, { useEffect, useRef, useState } from 'react';
import {
  Usb,
  Unplug,
  Camera,
  Video,
  Sliders,
} from 'lucide-react';
import type {
  SerializedGraph,
  SscmaInferencePayload,
  StudioNodeData,
} from '../types/studio';

interface RightDebugPaneProps {
  groveConnected: boolean;
  xiaoConnected: boolean;
  latestPayload: SscmaInferencePayload | null;
  classNames: string[];
  selectedNode: { id: string; data: StudioNodeData } | null;
  graph?: SerializedGraph;
  onConnectGrove: () => void;
  onDisconnectGrove: () => void;
  onConnectXiao: () => void;
  onDisconnectXiao: () => void;
  onCaptureSample: () => void;
  onSetScoreThreshold?: (score: number) => void;
  onSetIouThreshold?: (iou: number) => void;
  onUpdateNodeParam: (nodeId: string, key: string, value: string | number | boolean) => void;
}

const BOX_PALETTE = ['#0078D4', '#008272', '#D97706', '#8764B8', '#A4262C'];

const NumericParamInput: React.FC<{
  value: number;
  onCommit: (next: number) => void;
}> = ({ value, onCommit }) => {
  const [draft, setDraft] = useState<string>(Number.isFinite(value) ? String(value) : '0');

  useEffect(() => {
    setDraft(Number.isFinite(value) ? String(value) : '0');
  }, [value]);

  return (
    <input
      type="number"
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
  const filtered = boxes.filter((b) => b[4] >= confMin).sort((a, b) => b[4] - a[4]);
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
  selectedNode,
  graph,
  onConnectGrove,
  onDisconnectGrove,
  onConnectXiao,
  onDisconnectXiao,
  onCaptureSample,
  onSetScoreThreshold,
  onSetIouThreshold,
  onUpdateNodeParam,
}) => {
  const [activeTab, setActiveTab] = useState<'stream' | 'properties'>('stream');
  const [confidenceThreshold, setConfidenceThreshold] = useState(65);
  const [iouNms, setIouNms] = useState(45);
  const [showBoxes, setShowBoxes] = useState(true);
  const [showFps, setShowFps] = useState(true);
  const [showHistogram, setShowHistogram] = useState(true);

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

  // Automatically switch to Block Properties when user selects a node
  useEffect(() => {
    if (selectedNode) {
      setActiveTab('properties');
    }
  }, [selectedNode?.id]);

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
        groveConnected ? 'Press Run or Send AT+INVOKE=1,0,0' : 'Grove Vision AI V2 Not Connected',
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
          <span>Block Properties</span>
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
            <div className="space-y-3">
              <div className="pb-2 border-b border-[#E1DFDD]">
                <div className="text-[13px] font-semibold text-[#201F1E]">
                  {selectedNode.data.title}
                </div>
                <div className="text-[11px] font-mono-tabular text-[#605E5C]">
                  Node ID: {selectedNode.id}
                </div>
              </div>

              <div className="space-y-2.5">
                {Object.entries(selectedNode.data.params).map(([key, val]) => (
                  <div key={key} className="space-y-1">
                    <label className="block text-[11px] font-medium text-[#323130]">
                      {key}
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
                    ) : typeof val === 'number' ? (
                      <NumericParamInput
                        value={val}
                        onCommit={(parsed) => onUpdateNodeParam(selectedNode.id, key, parsed)}
                      />
                    ) : (
                      <input
                        type="text"
                        value={String(val)}
                        onChange={(e) =>
                          onUpdateNodeParam(selectedNode.id, key, e.target.value)
                        }
                        className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] text-[12px] font-mono-tabular focus:border-[#0078D4] focus:outline-none"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center p-4 text-[12px] text-[#605E5C]">
              <Sliders className="w-7 h-7 text-[#C8C6C4] mb-2" />
              <p className="font-medium text-[#201F1E]">No Node Selected</p>
              <p className="text-[11px] mt-1">
                Click any node on the visual flow canvas to edit its parameters and update the C++ sketch.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
