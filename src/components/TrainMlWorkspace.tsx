import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Upload,
  Pencil,
  Plus,
  Play,
  Cpu,
  CheckCircle2,
  Trash2,
  X,
  Download,
  Zap,
  ChevronLeft,
  ChevronRight,
  Loader2,
  FolderArchive,
  Save,
  FolderOpen,
} from 'lucide-react';
import type {
  ActiveModelWorkspaceRef,
  DatasetRecord,
  DatasetSampleRecord,
  EnvironmentCapabilities,
  TrainingHyperparams,
  TrainingJobRecord,
  YoloBox,
} from '../types/studio';
import { ModelWorkspaceModal } from './ModelWorkspaceModal';
import { DEFAULT_WE2_MODEL_ADDRESS, formatHexAddress } from '../hardware/xmodemFlasher';
import { parseDatasetArchive } from '../utils/datasetImport';

interface TrainMlWorkspaceProps {
  projectId: string;
  dataset: DatasetRecord;
  activeJob: TrainingJobRecord | null;
  trainingJobs?: TrainingJobRecord[];
  isSubmittingTraining?: boolean;
  capabilities: EnvironmentCapabilities | null;
  groveConnected: boolean;
  latestFrameBase64: string | null;
  xmodemProgress: { active: boolean; percent: number; label: string };
  onUpdateDataset: (next: DatasetRecord) => void;
  onRefreshDataset: () => Promise<void>;
  onGrabUsbFrame: (classIdx: number) => Promise<void>;
  onSelectJob?: (job: TrainingJobRecord) => void;
  onStartTraining: (
    arch: TrainingJobRecord['modelArch'],
    hyperparams: TrainingHyperparams,
  ) => Promise<void>;
  onFlashVelaModel: (opts: {
    modelKey?: string;
    localFile?: File;
    flashAddress?: number;
    modelName?: string;
    classNames?: string[];
  }) => Promise<void>;
  activeModelWorkspace?: ActiveModelWorkspaceRef | null;
  onSavedModelWorkspace?: (workspace: ActiveModelWorkspaceRef, warnings: string[]) => void;
  onLoadedModelWorkspace?: (payload: {
    workspace: ActiveModelWorkspaceRef;
    dataset: DatasetRecord;
    jobs: TrainingJobRecord[];
    warnings: string[];
  }) => void;
  onCreatedBlankModelWorkspace?: (dataset: DatasetRecord) => void;
}

const WE2_FLASH_SLOTS = [
  { value: 0x400000, label: '0x400000 (SSCMA Default / Grove V2)' },
  { value: 0x200000, label: '0x200000 (Alternate Slot 1)' },
  { value: 0xb7b000, label: '0xB7B000 (WE2 YOLO Example)' },
];

const CLASS_COLORS = ['#0078D4', '#008272', '#D97706', '#8764B8', '#A4262C'];

function renderSparklinePath(values: number[], width: number, height: number, minVal = 0, maxVal = 1): string {
  if (values.length === 0) return '';
  if (values.length === 1) {
    const y = height - ((values[0] - minVal) / (maxVal - minVal || 1)) * height;
    return `M 0 ${y.toFixed(1)} L ${width} ${y.toFixed(1)}`;
  }
  return values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * width;
      const norm = Math.max(0, Math.min(1, (v - minVal) / (maxVal - minVal || 1)));
      const y = height - norm * (height - 8) - 4;
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
}

function readImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.naturalWidth || 240, height: img.naturalHeight || 240 });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      resolve({ width: 240, height: 240 });
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });
}

export const TrainMlWorkspace: React.FC<TrainMlWorkspaceProps> = ({
  projectId,
  dataset,
  activeJob,
  trainingJobs = [],
  isSubmittingTraining = false,
  capabilities,
  groveConnected,
  latestFrameBase64,
  xmodemProgress,
  onUpdateDataset,
  onRefreshDataset,
  onGrabUsbFrame,
  onSelectJob,
  onStartTraining,
  onFlashVelaModel,
  activeModelWorkspace = null,
  onSavedModelWorkspace,
  onLoadedModelWorkspace,
  onCreatedBlankModelWorkspace,
}) => {
  const isTrainingActive =
    isSubmittingTraining ||
    activeJob?.status === 'queued' ||
    activeJob?.status === 'running' ||
    activeJob?.status === 'compiling_vela';
  const activeTrainingLabel = isSubmittingTraining
    ? 'Starting...'
    : activeJob?.status === 'compiling_vela'
      ? 'Compiling Vela...'
      : 'Running...';
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [newClassName, setNewClassName] = useState('');
  const [modelArch, setModelArch] = useState<TrainingJobRecord['modelArch']>('swift_yolo_tiny');
  const [hyperparams, setHyperparams] = useState<TrainingHyperparams>({
    epochs: 100,
    batchSize: 16,
    learningRate: 0.01,
    inputSize: 192,
    augmentFlip: true,
    augmentMosaic: true,
    pruneSparsity: 0.2,
    int8Quantize: true,
  });

  const [annotatingSample, setAnnotatingSample] = useState<DatasetSampleRecord | null>(null);
  const [annotCanvasDims, setAnnotCanvasDims] = useState<{ width: number; height: number }>({
    width: 480,
    height: 480,
  });
  const [activeAnnotClassIdx, setActiveAnnotClassIdx] = useState(0);
  const [draftBoxes, setDraftBoxes] = useState<YoloBox[]>([]);
  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(null);
  const [drawCurrent, setDrawCurrent] = useState<{ x: number; y: number } | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [deletingClassIdx, setDeletingClassIdx] = useState<number | null>(null);
  const [isDownloadingDataset, setIsDownloadingDataset] = useState(false);
  const [flashAddress, setFlashAddress] = useState<number>(DEFAULT_WE2_MODEL_ADDRESS);
  const [workspaceModal, setWorkspaceModal] = useState<{
    open: boolean;
    tab: 'save' | 'load';
  }>({ open: false, tab: 'load' });
  const [uploadProgress, setUploadProgress] = useState<{
    active: boolean;
    phase: 'parsing' | 'uploading';
    current: number;
    total: number;
    currentFile: string;
    currentBoxes: number;
    uploadedCount: number;
    backgroundCount: number;
    totalBoxes: number;
    failedCount: number;
    sourceLabel: string;
  } | null>(null);
  const [importSummary, setImportSummary] = useState<{
    formatLabel: string;
    uploadedCount: number;
    backgroundCount: number;
    totalBoxes: number;
    failedCount: number;
    addedClasses: string[];
    warnings: string[];
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const tfliteInputRef = useRef<HTMLInputElement | null>(null);
  const annotCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastAutoJumpedJobIdRef = useRef<string | null>(null);

  const samples = dataset.samples ?? [];
  const annotatedSamplesCount = samples.filter(
    (s) => (s.yoloAnnotations?.length ?? 0) > 0,
  ).length;
  const totalBoxesCount = samples.reduce(
    (sum, s) => sum + (s.yoloAnnotations?.length ?? 0),
    0,
  );

  useEffect(() => {
    if (
      activeJob &&
      activeJob.status === 'running' &&
      lastAutoJumpedJobIdRef.current !== activeJob.id
    ) {
      lastAutoJumpedJobIdRef.current = activeJob.id;
      setStep(3);
    }
  }, [activeJob]);

  // Draw Annotator Canvas whenever sample or draftBoxes changes (preserving natural aspect ratio)
  useEffect(() => {
    if (!annotatingSample || !annotCanvasRef.current) return;
    const canvas = annotCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      const nw = img.naturalWidth || 480;
      const nh = img.naturalHeight || 480;
      const targetW = 480;
      const targetH = Math.max(180, Math.min(480, Math.round(480 * (nh / nw))));
      if (annotCanvasDims.width !== targetW || annotCanvasDims.height !== targetH) {
        setAnnotCanvasDims({ width: targetW, height: targetH });
      }
      canvas.width = targetW;
      canvas.height = targetH;
      ctx.clearRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);

      for (const box of draftBoxes) {
        const bx = (box.x - box.w / 2) * targetW;
        const by = (box.y - box.h / 2) * targetH;
        const bw = box.w * targetW;
        const bh = box.h * targetH;
        const color = CLASS_COLORS[box.classId % CLASS_COLORS.length];

        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.strokeRect(bx, by, bw, bh);

        ctx.fillStyle = color;
        const label = box.className || dataset.classNames[box.classId] || `Class ${box.classId}`;
        const tw = ctx.measureText(label).width + 10;
        ctx.fillRect(bx, Math.max(0, by - 18), tw, 18);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 11px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(label, bx + 5, Math.max(13, by - 5));
      }

      if (drawStart && drawCurrent) {
        const rx = Math.min(drawStart.x, drawCurrent.x);
        const ry = Math.min(drawStart.y, drawCurrent.y);
        const rw = Math.abs(drawCurrent.x - drawStart.x);
        const rh = Math.abs(drawCurrent.y - drawStart.y);
        ctx.strokeStyle = '#0078D4';
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 2;
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.setLineDash([]);
      }
    };
    img.src = annotatingSample.imageUrl;
    return () => {
      cancelled = true;
    };
  }, [annotatingSample, annotCanvasDims.width, annotCanvasDims.height, draftBoxes, drawStart, drawCurrent, dataset.classNames]);

  const handleAddClass = async () => {
    const clean = newClassName.trim();
    if (!clean || dataset.classNames.includes(clean)) return;
    setApiError(null);
    const prev = dataset;
    const next = {
      ...dataset,
      classNames: [...dataset.classNames, clean],
    };
    onUpdateDataset(next);
    setNewClassName('');
    try {
      const resp = await fetch(`/api/datasets/${encodeURIComponent(dataset.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          name: next.name,
          classNames: next.classNames,
        }),
      });
      if (!resp.ok) {
        const payload = await resp.json().catch(() => ({}));
        onUpdateDataset(prev);
        setApiError(payload.error || `Failed to save class (${resp.status})`);
      }
    } catch (err) {
      onUpdateDataset(prev);
      setApiError((err as Error).message || 'Network error while saving class');
    }
  };

  const handleDeleteEmptyClass = async (classIndex: number) => {
    if (deletingClassIdx !== null) return;
    setApiError(null);
    setDeletingClassIdx(classIndex);
    try {
      const resp = await fetch(
        `/api/datasets/${encodeURIComponent(dataset.id)}/classes/${classIndex}`,
        { method: 'DELETE' },
      );
      const payload = (await resp.json().catch(() => ({}))) as {
        dataset?: DatasetRecord;
        error?: string;
      };
      if (!resp.ok || !payload.dataset) {
        setApiError(payload.error || `Failed to delete class (${resp.status})`);
        return;
      }
      const updated = payload.dataset;
      onUpdateDataset(updated);
      setActiveAnnotClassIdx((prev) =>
        prev > classIndex
          ? prev - 1
          : Math.min(prev, Math.max(0, updated.classNames.length - 1)),
      );
      if (annotatingSample) {
        const freshSample = (updated.samples ?? []).find((s) => s.id === annotatingSample.id);
        if (freshSample) {
          setAnnotatingSample(freshSample);
        }
        setDraftBoxes((prev) =>
          prev.map((b) => {
            const nextId = b.classId > classIndex ? b.classId - 1 : b.classId;
            return { ...b, classId: nextId, className: updated.classNames[nextId] ?? b.className };
          }),
        );
      }
    } catch (err) {
      setApiError((err as Error).message || 'Network error while deleting class');
    } finally {
      setDeletingClassIdx(null);
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    setApiError(null);
    setImportSummary(null);
    let uploadedCount = 0;
    let failedCount = 0;

    setUploadProgress({
      active: true,
      phase: 'uploading',
      current: 0,
      total: list.length,
      currentFile: list[0].name,
      currentBoxes: 0,
      uploadedCount: 0,
      backgroundCount: 0,
      totalBoxes: 0,
      failedCount: 0,
      sourceLabel: 'Batch Image Upload',
    });

    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      setUploadProgress((prev) =>
        prev ? { ...prev, current: i + 1, currentFile: file.name, currentBoxes: 0 } : prev,
      );
      try {
        const dims = await readImageDimensions(file);
        const fd = new FormData();
        fd.append('projectId', projectId);
        fd.append('split', 'train');
        fd.append('width', String(dims.width));
        fd.append('height', String(dims.height));
        fd.append('image', file);
        // Uploaded images start unannotated so the user draws exact bounding boxes in the Annotator
        fd.append('yoloAnnotations', '[]');
        const resp = await fetch(`/api/datasets/${encodeURIComponent(dataset.id)}/samples`, {
          method: 'POST',
          body: fd,
        });
        if (!resp.ok) {
          failedCount++;
          const payload = await resp.json().catch(() => ({}));
          setApiError(payload.error || `Failed to upload ${file.name} (${resp.status})`);
        } else {
          uploadedCount++;
        }
      } catch (err) {
        failedCount++;
        setApiError((err as Error).message || `Network error uploading ${file.name}`);
      }
      setUploadProgress((prev) =>
        prev
          ? {
              ...prev,
              uploadedCount,
              backgroundCount: uploadedCount,
              failedCount,
            }
          : prev,
      );
    }

    await onRefreshDataset();
    setUploadProgress(null);
    setImportSummary({
      formatLabel: 'Raw Images',
      uploadedCount,
      backgroundCount: uploadedCount,
      totalBoxes: 0,
      failedCount,
      addedClasses: [],
      warnings: [],
    });
  };

  const handleImportDatasetZip = async (zipFile: File | null) => {
    if (!zipFile) return;
    setApiError(null);
    setImportSummary(null);
    setUploadProgress({
      active: true,
      phase: 'parsing',
      current: 0,
      total: 0,
      currentFile: zipFile.name,
      currentBoxes: 0,
      uploadedCount: 0,
      backgroundCount: 0,
      totalBoxes: 0,
      failedCount: 0,
      sourceLabel: 'Roboflow / Dataset ZIP Import',
    });

    try {
      const parsed = await parseDatasetArchive(zipFile, dataset.classNames);

      // Persist any newly discovered classes BEFORE uploading samples
      if (parsed.classNamesToAdd.length > 0) {
        const nextDataset = { ...dataset, classNames: parsed.finalClassNames };
        const clsResp = await fetch(`/api/datasets/${encodeURIComponent(dataset.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId,
            name: nextDataset.name,
            classNames: nextDataset.classNames,
          }),
        });
        if (!clsResp.ok) {
          const payload = await clsResp.json().catch(() => ({}));
          throw new Error(payload.error || `Failed to save imported classes (${clsResp.status})`);
        }
        onUpdateDataset(nextDataset);
      }

      const total = parsed.items.length;
      let uploadedCount = 0;
      let backgroundCount = 0;
      let totalBoxes = 0;
      let failedCount = 0;
      const errors: string[] = [];

      setUploadProgress({
        active: true,
        phase: 'uploading',
        current: 0,
        total,
        currentFile: total > 0 ? parsed.items[0].fileName : '',
        currentBoxes: 0,
        uploadedCount: 0,
        backgroundCount: 0,
        totalBoxes: 0,
        failedCount: 0,
        sourceLabel:
          parsed.format === 'coco'
            ? 'COCO JSON ZIP Import'
            : parsed.format === 'yolo'
              ? 'YOLOv5 PyTorch ZIP Import'
              : 'Images ZIP Import',
      });

      for (let i = 0; i < total; i++) {
        const item = parsed.items[i];
        setUploadProgress((prev) =>
          prev
            ? {
                ...prev,
                current: i + 1,
                currentFile: item.fileName,
                currentBoxes: item.annotations.length,
              }
            : prev,
        );
        try {
          const blob = await item.zipEntry.async('blob');
          const file = new File([blob], item.fileName, { type: item.mimeType });
          const dims = await readImageDimensions(file);

          const fd = new FormData();
          fd.append('projectId', projectId);
          fd.append('split', item.split);
          fd.append('width', String(dims.width));
          fd.append('height', String(dims.height));
          fd.append('image', file);
          fd.append('yoloAnnotations', JSON.stringify(item.annotations));

          const resp = await fetch(`/api/datasets/${encodeURIComponent(dataset.id)}/samples`, {
            method: 'POST',
            body: fd,
          });
          if (!resp.ok) {
            failedCount++;
            const payload = await resp.json().catch(() => ({}));
            if (errors.length < 3) {
              errors.push(`${item.fileName}: ${payload.error || resp.status}`);
            }
          } else {
            uploadedCount++;
            totalBoxes += item.annotations.length;
            if (item.annotations.length === 0) backgroundCount++;
          }
        } catch (itemErr) {
          failedCount++;
          if (errors.length < 3) {
            errors.push(`${item.fileName}: ${(itemErr as Error).message}`);
          }
        }

        setUploadProgress((prev) =>
          prev
            ? {
                ...prev,
                uploadedCount,
                backgroundCount,
                totalBoxes,
                failedCount,
              }
            : prev,
        );
      }

      await onRefreshDataset();
      setUploadProgress(null);

      const allWarnings = [...parsed.warnings];
      if (errors.length > 0) {
        allWarnings.push(`Upload errors: ${errors.join(' | ')}`);
      }
      setImportSummary({
        formatLabel:
          parsed.format === 'coco'
            ? 'COCO JSON'
            : parsed.format === 'yolo'
              ? 'YOLOv5 PyTorch (.txt)'
              : 'Images only',
        uploadedCount,
        backgroundCount,
        totalBoxes,
        failedCount,
        addedClasses: parsed.classNamesToAdd,
        warnings: allWarnings,
      });
    } catch (err) {
      setUploadProgress(null);
      setApiError((err as Error).message || 'Failed to parse or import dataset ZIP archive.');
    }
  };

  const openAnnotator = (sample: DatasetSampleRecord, defaultClassIdx = 0) => {
    setAnnotatingSample(sample);
    setDraftBoxes(sample.yoloAnnotations || []);
    setActiveAnnotClassIdx(defaultClassIdx);
  };

  const saveCurrentAnnotation = async (): Promise<boolean> => {
    if (!annotatingSample) return false;
    setApiError(null);
    try {
      const resp = await fetch(`/api/samples/${encodeURIComponent(annotatingSample.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          yoloAnnotations: draftBoxes,
          split: annotatingSample.split,
        }),
      });
      if (!resp.ok) {
        const payload = await resp.json().catch(() => ({}));
        setApiError(payload.error || `Failed to save annotation (${resp.status})`);
        return false;
      }
      await onRefreshDataset();
      return true;
    } catch (err) {
      setApiError((err as Error).message || 'Network error saving annotation');
      return false;
    }
  };

  const handleSaveAndClose = async () => {
    const ok = await saveCurrentAnnotation();
    if (ok) setAnnotatingSample(null);
  };

  const handleNavigateSample = async (delta: number) => {
    if (!annotatingSample || samples.length === 0) return;
    const ok = await saveCurrentAnnotation();
    if (!ok) return;
    const curIdx = samples.findIndex((s) => s.id === annotatingSample.id);
    if (curIdx === -1) return;
    const nextIdx = (curIdx + delta + samples.length) % samples.length;
    const nextSample = samples[nextIdx];
    setAnnotatingSample(nextSample);
    setDraftBoxes(nextSample.yoloAnnotations || []);
  };

  const handleDeleteSample = async (sampleId: string) => {
    setApiError(null);
    try {
      const resp = await fetch(`/api/samples/${encodeURIComponent(sampleId)}`, { method: 'DELETE' });
      if (!resp.ok) {
        const payload = await resp.json().catch(() => ({}));
        setApiError(payload.error || `Failed to delete sample (${resp.status})`);
        return;
      }
      await onRefreshDataset();
    } catch (err) {
      setApiError((err as Error).message || 'Network error deleting sample');
    }
  };

  const history = activeJob?.metrics.history ?? [];
  const lossPoints = history.map((h) => h.loss);
  const mapPoints = history.map((h) => h.map50);

  const sramKb = activeJob?.metrics.npuSramKb ?? 0;
  const sramPct = Math.min(100, Math.round((sramKb / 512) * 100));

  const stepsMeta = [
    { num: 1 as const, label: '1. Data & Annotate' },
    { num: 2 as const, label: '2. ModelAssistant Config' },
    { num: 3 as const, label: '3. Train, Prune & INT8' },
    { num: 4 as const, label: '4. Vela & Flash' },
  ];

  const currentSampleIdx = annotatingSample
    ? samples.findIndex((s) => s.id === annotatingSample.id)
    : -1;

  return (
    <div className="flex flex-col h-full w-full bg-white overflow-y-auto">
      {/* Header & Specs Strip */}
      <div className="px-4 py-3 border-b border-[#E1DFDD] bg-[#FAF9F8]">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <h2 className="text-[14px] font-semibold text-[#201F1E]">
            Train ML (Seeed-Studio/ModelAssistant & Ethos-U55 Vela)
          </h2>
          <div className="flex items-center gap-2 text-[11px] font-medium">
            {(() => {
              const pythonOk = capabilities?.pythonAvailable !== false;
              const mlReady = Boolean(
                pythonOk && capabilities?.sscmaAvailable && capabilities?.velaAvailable,
              );
              const missing: string[] = [];
              if (capabilities) {
                if (capabilities.pythonAvailable === false) missing.push('Python');
                if (!capabilities.sscmaAvailable) missing.push('ModelAssistant');
                if (!capabilities.velaAvailable) missing.push('ethos-u-vela');
              }
              return (
                <>
                  <span
                    className={`inline-block w-2 h-2 rounded-full ${
                      mlReady
                        ? 'bg-[#107C10]'
                        : capabilities?.colabGpuAvailable
                          ? 'bg-[#CA5010]'
                          : 'bg-[#0078D4]'
                    }`}
                  />
                  <span
                    className="text-[#323130]"
                    title={
                      missing.length > 0
                        ? `Missing on server host (${capabilities?.hostPlatform || 'unknown'}): ${missing.join(', ')}`
                        : 'Training toolchain detected on server host'
                    }
                  >
                    {mlReady
                      ? `Training Ready (${capabilities?.gpuName || 'CPU Mode'})`
                      : capabilities?.colabGpuAvailable
                        ? `GPU Detected (${capabilities.gpuName || 'CUDA'}) · Missing: ${missing.join(', ')}`
                        : missing.length > 0
                          ? `Toolchain Missing: ${missing.join(', ')}`
                          : 'Checking Training Toolchain…'}
                  </span>
                </>
              );
            })()}
          </div>
        </div>

        {/* Separate Model Project Workspace Bar (workspace_models/<task_type>/<project_name>/) */}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 px-2.5 py-2 rounded bg-white border border-[#E1DFDD] text-[11px]">
          <div className="flex items-center gap-2 min-w-0">
            <FolderOpen className="w-3.5 h-3.5 text-[#0078D4] shrink-0" />
            <span className="text-[#605E5C] shrink-0">Model Project:</span>
            {activeModelWorkspace ? (
              <span
                className="font-mono-tabular font-medium text-[#005A9E] truncate"
                title={`Stored separately in ${activeModelWorkspace.relativePath}/`}
              >
                {activeModelWorkspace.taskType}/{activeModelWorkspace.projectSlug}
              </span>
            ) : (
              <span className="text-[#605E5C] italic truncate">
                Unsaved
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isTrainingActive}
              onClick={() => setWorkspaceModal({ open: true, tab: 'load' })}
              className="flex items-center gap-1 px-2.5 py-1 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[#201F1E] font-medium disabled:opacity-50"
            >
              <FolderOpen className="w-3 h-3" />
              <span>Switch / Load</span>
            </button>
            <button
              type="button"
              disabled={isTrainingActive}
              onClick={() => setWorkspaceModal({ open: true, tab: 'save' })}
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white font-medium disabled:opacity-50"
            >
              <Save className="w-3 h-3" />
              <span>Save Model</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 p-2.5 rounded bg-white border border-[#E1DFDD] text-[11px]">
          <div>
            <div className="text-[#605E5C]">Dataset Format:</div>
            <div className="font-medium text-[#201F1E]">
              COCO JSON ({annotatedSamplesCount}/{samples.length} annotated · {totalBoxesCount} boxes)
            </div>
          </div>
          <div>
            <div className="text-[#605E5C]">Model:</div>
            <div className="font-medium text-[#201F1E]">
              {modelArch === 'swift_yolo_tiny'
                ? 'Swift-YOLO Tiny (192x192 INT8)'
                : modelArch === 'swift_yolo_240'
                  ? 'Swift-YOLO S (240x240 INT8)'
                  : 'FOMO MobileNetV2 (96x96 INT8)'}
            </div>
          </div>
          <div>
            <div className="text-[#605E5C]">Target Hardware:</div>
            <div className="font-medium text-[#201F1E]">Himax HX6538 Ethos-U55 NPU</div>
          </div>
        </div>

        {/* 4-Step Pipeline Stepper */}
        <div className="grid grid-cols-4 gap-1.5 mt-3">
          {stepsMeta.map((s) => {
            const isActive = step === s.num;
            const isDone = step > s.num;
            return (
              <button
                key={s.num}
                type="button"
                onClick={() => setStep(s.num)}
                className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded text-[11px] font-medium border transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#0078D4] text-white border-[#005A9E]'
                    : isDone
                      ? 'bg-[#EFF6FC] text-[#005A9E] border-[#C7E0F4]'
                      : 'bg-white text-[#323130] border-[#E1DFDD] hover:border-[#0078D4]'
                }`}
              >
                {isDone && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                <span className="truncate">{s.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleUploadFiles(e.target.files);
          e.currentTarget.value = '';
        }}
      />
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          void handleImportDatasetZip(f);
          e.currentTarget.value = '';
        }}
      />
      <input
        ref={tfliteInputRef}
        type="file"
        accept=".img,.bin,.tflite"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onFlashVelaModel({ localFile: f, flashAddress });
          e.currentTarget.value = '';
        }}
      />

      {/* Step Content */}
      <div className="p-4 space-y-4 flex-1">
        {apiError && (
          <div className="flex items-center justify-between px-3 py-2 rounded border border-[#F1BBBC] bg-[#FDE7E9] text-[#A4262C] text-[11px]">
            <span>{apiError}</span>
            <button
              type="button"
              onClick={() => setApiError(null)}
              className="p-0.5 hover:bg-black/5 rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {step === 1 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13px] font-semibold text-[#201F1E]">
                  1. Data Acquisition & Bounding Box Annotation
                </h3>
                <p className="text-[11px] text-[#605E5C]">
                  Capture live frames from Grove Vision AI V2 over USB or upload local images, then draw ground-truth bounding boxes before training.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center border border-[#D2D0CE] rounded overflow-hidden bg-white">
                  <input
                    type="text"
                    value={newClassName}
                    onChange={(e) => setNewClassName(e.target.value)}
                    placeholder="New class name..."
                    className="px-2.5 py-1 text-[11px] focus:outline-none w-32"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddClass()}
                    className="flex items-center gap-1 px-2.5 py-1 bg-[#FAF9F8] border-l border-[#D2D0CE] hover:bg-[#EFF6FC] text-[11px] font-medium text-[#201F1E] whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Class</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[11px] font-medium whitespace-nowrap"
                >
                  <span>Next: Configure Training</span>
                </button>
              </div>
            </div>

            {/* Global Upload / USB Capture Bar */}
            <div className="flex flex-wrap items-center gap-2 p-2.5 rounded border border-[#E1DFDD] bg-[#FAF9F8]">
              <button
                type="button"
                disabled={!groveConnected}
                title={groveConnected ? 'Capture live frame from Grove Vision AI V2' : 'Connect Grove Vision AI V2 first'}
                onClick={() => void onGrabUsbFrame(0)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[11px] font-medium text-[#201F1E] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5 text-[#0078D4]" />
                <span>Grab Grove USB Frame</span>
              </button>

              <button
                type="button"
                disabled={Boolean(uploadProgress?.active)}
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[11px] font-medium text-[#201F1E] disabled:opacity-50 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-[#0078D4]" />
                <span>Upload Dataset Images</span>
              </button>

              <button
                type="button"
                disabled={Boolean(uploadProgress?.active)}
                onClick={() => zipInputRef.current?.click()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[11px] font-medium text-[#201F1E] disabled:opacity-50 whitespace-nowrap"
              >
                <FolderArchive className="w-3.5 h-3.5 text-[#0078D4]" />
                <span>Import Dataset (ZIP)</span>
              </button>

              {samples.length > 0 && (
                <>
                  <button
                    type="button"
                    disabled={Boolean(uploadProgress?.active)}
                    onClick={() => openAnnotator(samples[0], 0)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#EFF6FC] border border-[#C7E0F4] hover:bg-[#DEECF9] text-[#005A9E] text-[11px] font-medium disabled:opacity-50 whitespace-nowrap"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Open Batch Annotator ({samples.length} images)</span>
                  </button>

                  <button
                    type="button"
                    disabled={isDownloadingDataset || Boolean(uploadProgress?.active)}
                    onClick={async () => {
                      setApiError(null);
                      setIsDownloadingDataset(true);
                      try {
                        const resp = await fetch(`/api/datasets/${encodeURIComponent(dataset.id)}/export`);
                        if (!resp.ok) {
                          const errData = (await resp.json().catch(() => null)) as { error?: string } | null;
                          throw new Error(errData?.error || `Failed to download dataset (${resp.status})`);
                        }
                        const blob = await resp.blob();
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        const safeName =
                          dataset.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') ||
                          dataset.id;
                        a.download = `${safeName}_dataset.zip`;
                        a.click();
                        URL.revokeObjectURL(url);
                      } catch (err) {
                        setApiError((err as Error).message);
                      } finally {
                        setIsDownloadingDataset(false);
                      }
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[11px] font-medium text-[#201F1E] disabled:opacity-50 whitespace-nowrap"
                  >
                    {isDownloadingDataset ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0078D4]" />
                    ) : (
                      <Download className="w-3.5 h-3.5 text-[#0078D4]" />
                    )}
                    <span>{isDownloadingDataset ? 'Preparing ZIP...' : 'Download Dataset (ZIP)'}</span>
                  </button>
                </>
              )}
            </div>

            {uploadProgress?.active && (
              <div className="p-3 rounded border border-[#C7E0F4] bg-[#EFF6FC] space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-[#005A9E]">
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    {uploadProgress.phase === 'parsing'
                      ? `Reading ${uploadProgress.currentFile} (matching COCO JSON / YOLOv5 .txt)...`
                      : `${uploadProgress.sourceLabel}: ${uploadProgress.current}/${uploadProgress.total} — ${uploadProgress.currentFile}${uploadProgress.currentBoxes > 0 ? ` (${uploadProgress.currentBoxes} box${uploadProgress.currentBoxes === 1 ? '' : 'es'})` : ' (0 box)'}`}
                  </span>
                  <span className="font-mono-tabular">
                    {uploadProgress.total > 0
                      ? `${Math.round((uploadProgress.current / uploadProgress.total) * 100)}%`
                      : '—'}
                  </span>
                </div>
                <div className="w-full h-2 rounded bg-white border border-[#C7E0F4] overflow-hidden">
                  <div
                    className="h-full bg-[#0078D4] transition-all"
                    style={{
                      width:
                        uploadProgress.total > 0
                          ? `${Math.round((uploadProgress.current / uploadProgress.total) * 100)}%`
                          : '15%',
                    }}
                  />
                </div>
                <div className="flex flex-wrap gap-3 text-[10px] font-mono-tabular text-[#323130]">
                  <span>Uploaded: {uploadProgress.uploadedCount}</span>
                  <span>Boxes: {uploadProgress.totalBoxes}</span>
                  <span>Background (0 box): {uploadProgress.backgroundCount}</span>
                  {uploadProgress.failedCount > 0 && (
                    <span className="text-[#A4262C]">Failed: {uploadProgress.failedCount}</span>
                  )}
                </div>
              </div>
            )}

            {importSummary && !uploadProgress?.active && (
              <div className="flex items-start justify-between gap-2 px-3 py-2 rounded border border-[#C7E0F4] bg-[#F4F9FD] text-[11px] text-[#201F1E]">
                <div className="space-y-0.5">
                  <div className="font-medium text-[#005A9E]">
                    Import complete ({importSummary.formatLabel}): {importSummary.uploadedCount} images uploaded · {importSummary.totalBoxes} boxes · {importSummary.backgroundCount} background (0 box)
                    {importSummary.failedCount > 0 ? ` · ${importSummary.failedCount} failed` : ''}
                  </div>
                  {importSummary.addedClasses.length > 0 && (
                    <div className="text-[#323130]">
                      Added classes: <span className="font-mono-tabular">{importSummary.addedClasses.join(', ')}</span>
                    </div>
                  )}
                  {importSummary.warnings.map((w, idx) => (
                    <div key={idx} className="text-[#9A6700]">
                      • {w}
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setImportSummary(null)}
                  className="p-0.5 hover:bg-black/5 rounded shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Class Distribution & Sample Grid */}
            <div className="flex flex-wrap gap-2 text-[11px]">
              {dataset.classNames.map((clsName, clsIdx) => {
                const count = samples.filter((s) =>
                  s.yoloAnnotations?.some((b) => b.classId === clsIdx),
                ).length;
                const canDelete = count === 0 && dataset.classNames.length > 1;
                return (
                  <div
                    key={clsName}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#E1DFDD] bg-white"
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: CLASS_COLORS[clsIdx % CLASS_COLORS.length] }}
                    />
                    <span className="font-medium text-[#201F1E]">{clsName}</span>
                    <span className="font-mono-tabular text-[#605E5C]">({count})</span>
                    {canDelete && (
                      <button
                        type="button"
                        disabled={deletingClassIdx !== null}
                        onClick={() => void handleDeleteEmptyClass(clsIdx)}
                        title={`Delete empty class "${clsName}"`}
                        aria-label={`Delete empty class ${clsName}`}
                        className="ml-0.5 p-0.5 rounded text-[#8A8886] hover:text-[#A4262C] hover:bg-[#FDE7E9] transition-colors disabled:opacity-40"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {samples.length === 0 ? (
              <div className="h-32 rounded border border-dashed border-[#D2D0CE] bg-[#FAF9F8] flex items-center justify-center text-[12px] text-[#605E5C]">
                No dataset samples yet — upload local images or grab a USB frame from Grove Vision AI V2.
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-7 gap-2">
                {samples.map((sample) => {
                  const boxCount = sample.yoloAnnotations?.length || 0;
                  return (
                    <div
                      key={sample.id}
                      className="group relative aspect-square rounded overflow-hidden border border-[#E1DFDD] bg-[#F3F2F1] cursor-pointer hover:border-[#0078D4]"
                      onClick={() => openAnnotator(sample, 0)}
                    >
                      <img
                        src={sample.imageUrl}
                        alt={sample.filename}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <div
                        className={`absolute bottom-0.5 right-0.5 px-1 rounded text-white text-[9px] font-mono-tabular ${
                          boxCount > 0 ? 'bg-[#0078D4]/90' : 'bg-[#A4262C]/90'
                        }`}
                      >
                        {boxCount > 0 ? `${boxCount} box` : 'unlabeled'}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteSample(sample.id);
                        }}
                        className="opacity-0 group-hover:opacity-100 absolute top-0.5 right-0.5 p-0.5 rounded bg-black/70 text-white hover:bg-[#A4262C]"
                        title="Delete sample"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="rounded border border-[#E1DFDD] bg-white p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13px] font-semibold text-[#201F1E]">
                  2. Swift-YOLO Config, Pruning & INT8 Quantization
                </h3>
                <p className="text-[11px] text-[#605E5C]">
                  Generates COCO JSON + derived <span className="font-mono-tabular">Seeed-Studio/ModelAssistant</span> config, optional PyTorch Conv2d L1 pruning, INT8 TFLite export, and Arm Ethos-U55 Vela compilation.
                </p>
              </div>
              <button
                type="button"
                disabled={annotatedSamplesCount === 0 || isTrainingActive}
                onClick={() => void onStartTraining(modelArch, hyperparams)}
                title={
                  annotatedSamplesCount === 0
                    ? 'Annotate at least 1 sample in Step 1 first'
                    : isTrainingActive
                      ? 'Training job is currently running'
                      : 'Run ModelAssistant training on the connected server host (local GPU/CPU or Colab)'
                }
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-medium disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {isTrainingActive ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{activeTrainingLabel}</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    <span>Start Training (ModelAssistant)</span>
                  </>
                )}
              </button>
            </div>

            {capabilities &&
              (capabilities.pythonAvailable === false ||
                !capabilities.sscmaAvailable ||
                !capabilities.velaAvailable) && (
                <div className="px-3 py-2 rounded border border-[#F7E08A] bg-[#FFF4CE] text-[11px] text-[#7A5300]">
                  <span className="font-semibold">
                    Training toolchain not complete on host ({capabilities.hostPlatform || 'unknown'}):
                  </span>{' '}
                  {[
                    capabilities.pythonAvailable === false ? 'Python' : null,
                    !capabilities.sscmaAvailable ? 'Seeed-Studio/ModelAssistant' : null,
                    !capabilities.velaAvailable ? 'ethos-u-vela' : null,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  . Run{' '}
                  <span className="font-mono-tabular">
                    {capabilities.hostPlatform === 'win32'
                      ? '.\\setup-windows.ps1'
                      : './colab_setup.sh --setup-only'}
                  </span>{' '}
                  or configure <span className="font-mono-tabular">SSCMA_DIR</span> /{' '}
                  <span className="font-mono-tabular">SSCMA_PYTHON</span> in{' '}
                  <span className="font-mono-tabular">.env</span> and restart the server.
                </div>
              )}

            {annotatedSamplesCount === 0 && (
              <div className="px-3 py-2 rounded border border-[#F7E08A] bg-[#FFF4CE] text-[11px] text-[#7A5300]">
                No annotated samples yet. Go back to Step 1, upload or capture images, and draw bounding boxes before starting training.
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[12px]">
              <label className="block space-y-1">
                <span className="text-[#605E5C] text-[11px] font-medium">Model Architecture</span>
                <select
                  value={modelArch}
                  onChange={(e) => {
                    const nextArch = e.target.value as TrainingJobRecord['modelArch'];
                    setModelArch(nextArch);
                    setHyperparams((h) => ({
                      ...h,
                      inputSize:
                        nextArch === 'swift_yolo_240'
                          ? 240
                          : nextArch === 'fomo_mobilenetv2'
                            ? 96
                            : 192,
                    }));
                  }}
                  className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] bg-white focus:border-[#0078D4] focus:outline-none"
                >
                  <option value="swift_yolo_tiny">Swift-YOLO Tiny (192x192)</option>
                  <option value="swift_yolo_240">Swift-YOLO S (240x240)</option>
                  <option value="fomo_mobilenetv2">FOMO MobileNetV2 (96x96)</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[#605E5C] text-[11px] font-medium">Epochs</span>
                <input
                  type="number"
                  min={1}
                  max={300}
                  value={hyperparams.epochs}
                  onChange={(e) =>
                    setHyperparams((h) => ({ ...h, epochs: Number(e.target.value || 100) }))
                  }
                  className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] font-mono-tabular focus:border-[#0078D4] focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[#605E5C] text-[11px] font-medium">Batch Size</span>
                <select
                  value={hyperparams.batchSize}
                  onChange={(e) =>
                    setHyperparams((h) => ({ ...h, batchSize: Number(e.target.value) }))
                  }
                  className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] font-mono-tabular bg-white focus:border-[#0078D4] focus:outline-none"
                >
                  <option value={8}>8</option>
                  <option value={16}>16</option>
                  <option value={32}>32</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[#605E5C] text-[11px] font-medium">Learning Rate</span>
                <input
                  type="number"
                  step={0.001}
                  value={hyperparams.learningRate}
                  onChange={(e) =>
                    setHyperparams((h) => ({
                      ...h,
                      learningRate: Number(e.target.value || 0.01),
                    }))
                  }
                  className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] font-mono-tabular focus:border-[#0078D4] focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[#605E5C] text-[11px] font-medium">
                  PyTorch Conv2d L1 Pruning Sparsity
                </span>
                <select
                  value={hyperparams.pruneSparsity}
                  onChange={(e) =>
                    setHyperparams((h) => ({ ...h, pruneSparsity: Number(e.target.value) }))
                  }
                  className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] font-mono-tabular bg-white focus:border-[#0078D4] focus:outline-none"
                >
                  <option value={0}>0% (ModelAssistant Default)</option>
                  <option value={0.2}>20% L1 Magnitude Pruning</option>
                  <option value={0.3}>30% L1 Magnitude Pruning</option>
                  <option value={0.4}>40% L1 Magnitude Pruning</option>
                </select>
              </label>

              <div className="flex flex-wrap items-center gap-4 pt-5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hyperparams.int8Quantize}
                    onChange={(e) =>
                      setHyperparams((h) => ({ ...h, int8Quantize: e.target.checked }))
                    }
                    className="accent-[#0078D4]"
                  />
                  <span className="text-[12px] text-[#201F1E]">INT8 PTQ + Ethos-U55 Vela</span>
                </label>

                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hyperparams.augmentFlip}
                    onChange={(e) =>
                      setHyperparams((h) => ({ ...h, augmentFlip: e.target.checked }))
                    }
                    className="accent-[#0078D4]"
                  />
                  <span className="text-[11px] text-[#323130]">Flip</span>
                </label>

                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hyperparams.augmentMosaic}
                    onChange={(e) =>
                      setHyperparams((h) => ({ ...h, augmentMosaic: e.target.checked }))
                    }
                    className="accent-[#0078D4]"
                  />
                  <span className="text-[11px] text-[#323130]">Mosaic</span>
                </label>
              </div>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <div className="rounded border border-[#E1DFDD] bg-white p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="text-[13px] font-semibold text-[#201F1E]">
                  3. Live Training, L1 Pruning, INT8 Export & Ethos-U55 Vela Telemetry
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={annotatedSamplesCount === 0 || isTrainingActive}
                    onClick={() => void onStartTraining(modelArch, hyperparams)}
                    title={isTrainingActive ? 'Training job is currently running' : 'Start a new training job'}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[11px] font-medium disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    {isTrainingActive ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>{activeTrainingLabel}</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3" />
                        <span>Run Training Job</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep(4)}
                    className="px-2.5 py-1 rounded border border-[#D2D0CE] hover:border-[#0078D4] text-[11px] font-medium text-[#201F1E] whitespace-nowrap"
                  >
                    Next: Vela & Flash
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Loss Chart */}
                <div className="p-2.5 rounded border border-[#EDEBE9] bg-[#FAF9F8]">
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="text-[#605E5C]">Loss (ModelAssistant)</span>
                    <span className="font-mono-tabular font-semibold text-[#201F1E]">
                      {activeJob && lossPoints.length > 0 ? activeJob.metrics.latestLoss.toFixed(3) : '—'}
                    </span>
                  </div>
                  <svg viewBox="0 0 200 64" className="w-full h-16">
                    <path
                      d={renderSparklinePath(lossPoints, 200, 64, 0, Math.max(1, ...lossPoints))}
                      fill="none"
                      stroke="#0078D4"
                      strokeWidth="2"
                    />
                  </svg>
                </div>

                {/* mAP50 Chart */}
                <div className="p-2.5 rounded border border-[#EDEBE9] bg-[#FAF9F8]">
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="text-[#605E5C]">
                      {(activeJob?.modelArch ?? modelArch) === 'fomo_mobilenetv2'
                        ? 'FOMO Score (F1 / Prec)'
                        : 'coco/bbox_mAP_50'}
                    </span>
                    <span className="font-mono-tabular font-semibold text-[#201F1E]">
                      {activeJob && mapPoints.length > 0 ? activeJob.metrics.latestMap50.toFixed(3) : '—'}
                    </span>
                  </div>
                  <svg viewBox="0 0 200 64" className="w-full h-16">
                    <path
                      d={renderSparklinePath(mapPoints, 200, 64, 0, 1)}
                      fill="none"
                      stroke="#008272"
                      strokeWidth="2"
                    />
                  </svg>
                </div>

                {/* Ethos-U55 SRAM Budget */}
                <div className="p-2.5 rounded border border-[#EDEBE9] bg-[#FAF9F8] flex flex-col justify-between">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#605E5C]">
                      Epoch {activeJob?.currentEpoch ?? 0}/{activeJob?.hyperparams.epochs ?? hyperparams.epochs}
                    </span>
                    <span
                      className={`font-medium ${
                        activeJob?.metrics.velaOptimized
                          ? 'text-[#107C10]'
                          : activeJob?.status === 'failed'
                            ? 'text-[#A4262C]'
                            : 'text-[#005A9E]'
                      }`}
                    >
                      {activeJob?.status ?? 'Idle'}
                    </span>
                  </div>
                  <div className="my-2">
                    <div className="flex justify-between text-[11px] font-mono-tabular mb-1">
                      <span>Ethos-U55 Vela SRAM:</span>
                      <span>{sramKb > 0 ? `${sramKb} KB / 512 KB` : '—'}</span>
                    </div>
                    <div className="w-full h-2 rounded bg-[#E1DFDD] overflow-hidden">
                      <div
                        className="h-full bg-[#0078D4] transition-all"
                        style={{ width: `${sramPct}%` }}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#605E5C]">
                    <span>
                      Vela Infer:{' '}
                      {activeJob?.metrics.estimatedLatencyMs
                        ? `${activeJob.metrics.estimatedLatencyMs}ms`
                        : '—'}
                    </span>
                    <span>
                      Size: {activeJob?.metrics.modelSizeKb ? `${activeJob.metrics.modelSizeKb} KB` : '—'}
                    </span>
                  </div>
                </div>
              </div>

              {activeJob && (activeJob.logs.length > 0 || activeJob.status === 'failed') && (
                <div className="mt-3 rounded border border-[#E1DFDD] bg-[#FAF9F8] overflow-hidden">
                  <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[#E1DFDD] bg-white text-[11px]">
                    <span className="font-medium text-[#323130]">
                      Worker Execution Trace ({activeJob.id})
                    </span>
                    <span className="font-mono-tabular text-[#605E5C]">
                      {activeJob.logs.length} lines
                    </span>
                  </div>
                  <div className="max-h-40 overflow-y-auto p-2 font-mono-tabular text-[11px] leading-relaxed space-y-0.5 bg-[#FFFFFF]">
                    {activeJob.logs.slice(-60).map((line, i) => {
                      const isErr = line.includes('[ERROR]') || line.includes('Traceback') || line.includes('Error:');
                      const isStage = line.includes('[STAGE');
                      return (
                        <div
                          key={i}
                          className={
                            isErr
                              ? 'text-[#A4262C] font-medium'
                              : isStage
                                ? 'text-[#005A9E] font-semibold'
                                : 'text-[#323130]'
                          }
                        >
                          {line}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="rounded border border-[#E1DFDD] bg-white p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13px] font-semibold text-[#201F1E]">
                  4. Direct WebSerial Flash (*_vela.tflite / Combined .img) to Grove Vision AI V2
                </h3>
                <p className="text-[11px] text-[#605E5C]">
                  Flashes standalone <span className="font-mono-tabular">*_vela.tflite</span> models directly from the browser using the Seeed/Himax WE2 bootloader protocol (auto-RTS reset, 128B address preamble, XMODEM-CRC, reboot, and <span className="font-mono-tabular">AT+INFO</span> metadata sync). Firmware at <span className="font-mono-tabular">0x000000</span> stays protected.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="WE2 Flash Slot Address"
                  value={flashAddress}
                  onChange={(e) => setFlashAddress(Number(e.target.value))}
                  disabled={!groveConnected || xmodemProgress.active}
                  className="px-2 py-1.5 rounded border border-[#D2D0CE] bg-white text-[11px] font-mono-tabular text-[#201F1E] focus:outline-none focus:border-[#0078D4] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {WE2_FLASH_SLOTS.map((slot) => (
                    <option key={slot.value} value={slot.value}>
                      {slot.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!groveConnected || xmodemProgress.active}
                  title={
                    !groveConnected
                      ? 'Connect Grove Vision AI V2 first to flash a local model/firmware'
                      : 'Select a local *_vela.tflite or .img file to flash'
                  }
                  onClick={() => tfliteInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[11px] font-medium text-[#201F1E] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 text-[#0078D4]" />
                  <span>Flash Local .tflite / .img</span>
                </button>
                <button
                  type="button"
                  disabled={!groveConnected || !activeJob?.tfliteVelaKey || xmodemProgress.active}
                  title={
                    !groveConnected
                      ? 'Connect Grove Vision AI V2 first to flash model'
                      : !activeJob?.tfliteVelaKey
                        ? 'Train or select a compiled Vela model first'
                        : 'Flash active Vela model to Grove Vision AI V2'
                  }
                  onClick={() => {
                    if (activeJob?.tfliteVelaKey) {
                      void onFlashVelaModel({
                        modelKey: activeJob.tfliteVelaKey,
                        flashAddress,
                        modelName: `${activeJob.id}_${activeJob.modelArch}`,
                        classNames: activeJob.classNames,
                      });
                    }
                  }}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-medium disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>Flash Model to Grove V2</span>
                </button>
              </div>
            </div>

            {xmodemProgress.active && (
              <div className="p-3 rounded border border-[#C7E0F4] bg-[#EFF6FC] space-y-1.5">
                <div className="flex justify-between text-[11px] font-medium text-[#005A9E]">
                  <span>{xmodemProgress.label}</span>
                  <span className="font-mono-tabular">{xmodemProgress.percent}%</span>
                </div>
                <div className="w-full h-2 rounded bg-white border border-[#C7E0F4] overflow-hidden">
                  <div
                    className="h-full bg-[#0078D4] transition-all"
                    style={{ width: `${xmodemProgress.percent}%` }}
                  />
                </div>
              </div>
            )}

            {activeJob?.tfliteVelaKey ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between p-3 rounded border border-[#E1DFDD] bg-[#FAF9F8] text-[12px]">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-[#0078D4]" />
                    <div>
                      <div className="font-mono-tabular font-medium text-[#201F1E]">
                        {activeJob.tfliteVelaKey}
                      </div>
                      <div className="text-[11px] text-[#605E5C] font-mono-tabular">
                        SRAM: {activeJob.metrics.npuSramKb ? `${activeJob.metrics.npuSramKb} KB / 512 KB` : '—'} ·
                        Size: {activeJob.metrics.modelSizeKb} KB · mAP50: {activeJob.metrics.latestMap50.toFixed(3)} ·
                        Slot: {formatHexAddress(flashAddress)}
                      </div>
                    </div>
                  </div>
                  <a
                    href={`/api/storage/object?key=${encodeURIComponent(activeJob.tfliteVelaKey)}`}
                    download="model_int8_vela.tflite"
                    className="flex items-center gap-1 px-2.5 py-1 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[11px] text-[#201F1E]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download *_vela.tflite</span>
                  </a>
                </div>

                <div className="p-2.5 rounded bg-[#1E1E1E] text-[#D4D4D4] text-[11px] font-mono-tabular overflow-x-auto whitespace-pre">
                  {`# Optional CLI Equivalent (Slot ${formatHexAddress(flashAddress)}):\npython3 xmodem/xmodem_send.py --port=COMx --baudrate=921600 --protocol=xmodem --model="model_int8_vela.tflite ${formatHexAddress(flashAddress)} 0x00000"`}
                </div>
              </div>
            ) : (
              <div className="p-4 rounded border border-dashed border-[#D2D0CE] bg-[#FAF9F8] text-[12px] text-[#605E5C] text-center">
                No compiled Vela artifact yet. Run training in Step 3 or select a local{' '}
                <span className="font-mono-tabular">*_vela.tflite</span> / <span className="font-mono-tabular">.img</span> file above to flash directly via WE2 XMODEM.
              </div>
            )}

            {(() => {
              const completedHistory = trainingJobs.filter(
                (j) => j.status === 'completed' && Boolean(j.tfliteVelaKey),
              );
              if (completedHistory.length <= 1 && (!completedHistory.length || completedHistory[0]?.id === activeJob?.id)) {
                return null;
              }
              return (
                <div className="space-y-2 pt-2 border-t border-[#E1DFDD]">
                  <div className="text-[11px] font-semibold text-[#323130]">
                    Completed Trained Models ({completedHistory.length})
                  </div>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {completedHistory.map((job) => {
                      const isCurrent = job.id === activeJob?.id;
                      return (
                        <div
                          key={job.id}
                          onClick={() => onSelectJob?.(job)}
                          className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded border text-[11px] transition-colors ${
                            onSelectJob ? 'cursor-pointer' : ''
                          } ${
                            isCurrent
                              ? 'border-[#0078D4] bg-[#EFF6FC]'
                              : 'border-[#E1DFDD] bg-[#FAF9F8] hover:border-[#0078D4]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-mono-tabular font-medium text-[#201F1E] truncate">
                              {job.id} · {job.modelArch} ({job.hyperparams.inputSize}px)
                            </div>
                            <div className="text-[10px] text-[#605E5C] font-mono-tabular truncate">
                              mAP50: {job.metrics.latestMap50.toFixed(3)} · Size: {job.metrics.modelSizeKb} KB
                              {job.classNames && job.classNames.length > 0
                                ? ` · Labels: ${job.classNames.join(', ')}`
                                : ' · Labels: (legacy)'}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <a
                              href={`/api/storage/object?key=${encodeURIComponent(job.tfliteVelaKey!)}`}
                              download={`${job.id}_${job.modelArch}_vela.tflite`}
                              onClick={(e) => e.stopPropagation()}
                              className="px-2 py-1 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[10px] text-[#201F1E]"
                            >
                              Download
                            </a>
                            <button
                              type="button"
                              disabled={!groveConnected || xmodemProgress.active}
                              title={
                                !groveConnected
                                  ? 'Connect Grove Vision AI V2 first to flash model'
                                  : 'Flash this trained model to Grove Vision AI V2'
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectJob?.(job);
                                void onFlashVelaModel({
                                  modelKey: job.tfliteVelaKey!,
                                  flashAddress,
                                  modelName: `${job.id}_${job.modelArch}`,
                                  classNames: job.classNames,
                                });
                              }}
                              className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[10px] font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <Zap className="w-3 h-3" />
                              <span>Flash</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </div>

      {/* Bounding Box Canvas Annotator Modal */}
      {annotatingSample && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-md border border-[#E1DFDD] shadow-xl w-full max-w-[800px] overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#E1DFDD] bg-[#FAF9F8]">
              <span className="text-[13px] font-semibold text-[#201F1E]">
                COCO Bounding Box Annotator ({currentSampleIdx + 1}/{samples.length}) — {annotatingSample.filename}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleNavigateSample(-1)}
                  className="flex items-center gap-0.5 px-2 py-1 rounded border border-[#D2D0CE] bg-white text-[11px] hover:border-[#0078D4]"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleNavigateSample(1)}
                  className="flex items-center gap-0.5 px-2 py-1 rounded border border-[#D2D0CE] bg-white text-[11px] hover:border-[#0078D4]"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setAnnotatingSample(null)}
                  className="p-1 ml-1 rounded hover:bg-[#EDEBE9] text-[#605E5C]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 grid grid-cols-1 md:grid-cols-[480px_1fr] gap-4 items-start">
              <canvas
                ref={annotCanvasRef}
                onMouseDown={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const x = ((e.clientX - rect.left) / rect.width) * annotCanvasDims.width;
                  const y = ((e.clientY - rect.top) / rect.height) * annotCanvasDims.height;
                  setDrawStart({ x, y });
                  setDrawCurrent({ x, y });
                }}
                onMouseMove={(e) => {
                  if (!drawStart) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const x = Math.max(
                    0,
                    Math.min(annotCanvasDims.width, ((e.clientX - rect.left) / rect.width) * annotCanvasDims.width),
                  );
                  const y = Math.max(
                    0,
                    Math.min(annotCanvasDims.height, ((e.clientY - rect.top) / rect.height) * annotCanvasDims.height),
                  );
                  setDrawCurrent({ x, y });
                }}
                onMouseUp={() => {
                  if (!drawStart || !drawCurrent) return;
                  const rx = Math.min(drawStart.x, drawCurrent.x);
                  const ry = Math.min(drawStart.y, drawCurrent.y);
                  const rw = Math.abs(drawCurrent.x - drawStart.x);
                  const rh = Math.abs(drawCurrent.y - drawStart.y);
                  if (rw > 12 && rh > 12) {
                    const clsName = dataset.classNames[activeAnnotClassIdx] || `Class ${activeAnnotClassIdx}`;
                    setDraftBoxes((prev) => [
                      ...prev,
                      {
                        id: `box_${Date.now()}`,
                        classId: activeAnnotClassIdx,
                        className: clsName,
                        x: (rx + rw / 2) / annotCanvasDims.width,
                        y: (ry + rh / 2) / annotCanvasDims.height,
                        w: rw / annotCanvasDims.width,
                        h: rh / annotCanvasDims.height,
                      },
                    ]);
                  }
                  setDrawStart(null);
                  setDrawCurrent(null);
                }}
                className="w-full h-auto rounded border border-[#D2D0CE] cursor-crosshair bg-[#FAF9F8]"
              />

              <div className="flex flex-col justify-between space-y-3">
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] font-medium text-[#605E5C] mb-1">
                      Active Class Label
                    </label>
                    <select
                      value={activeAnnotClassIdx}
                      onChange={(e) => setActiveAnnotClassIdx(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] text-[12px]"
                    >
                      {dataset.classNames.map((name, idx) => (
                        <option key={name} value={idx}>
                          {idx}: {name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-[#605E5C] mb-1">
                      Dataset Split
                    </label>
                    <select
                      value={annotatingSample.split}
                      onChange={(e) =>
                        setAnnotatingSample({
                          ...annotatingSample,
                          split: e.target.value === 'val' ? 'val' : 'train',
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] text-[12px]"
                    >
                      <option value="train">train</option>
                      <option value="val">val</option>
                    </select>
                  </div>

                  <div>
                    <div className="text-[11px] font-medium text-[#605E5C] mb-1">
                      Boxes ({draftBoxes.length}) — Drag on image to add
                    </div>
                    <div className="max-h-48 overflow-y-auto space-y-1">
                      {draftBoxes.map((b) => (
                        <div
                          key={b.id}
                          className="flex items-center justify-between px-2 py-1 rounded border border-[#E1DFDD] bg-[#FAF9F8] text-[11px]"
                        >
                          <span className="font-medium truncate">{b.className}</span>
                          <div className="flex items-center gap-2">
                            <span className="font-mono-tabular text-[10px] text-[#605E5C]">
                              {Math.round(b.w * 100)}%×{Math.round(b.h * 100)}%
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setDraftBoxes((prev) => prev.filter((item) => item.id !== b.id))
                              }
                              className="text-[#A4262C] hover:underline"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E1DFDD]">
                  <button
                    type="button"
                    onClick={() => setAnnotatingSample(null)}
                    className="px-3 py-1.5 rounded border border-[#D2D0CE] text-[12px] text-[#323130]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveAndClose()}
                    className="px-3 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-medium"
                  >
                    Save & Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <ModelWorkspaceModal
        open={workspaceModal.open}
        initialTab={workspaceModal.tab}
        projectId={projectId}
        activeWorkspace={activeModelWorkspace}
        dataset={dataset}
        trainingJobs={trainingJobs}
        modelArch={modelArch}
        hyperparams={hyperparams}
        isTrainingActive={isTrainingActive}
        onClose={() => setWorkspaceModal((prev) => ({ ...prev, open: false }))}
        onSaved={(ws, warns) => {
          onSavedModelWorkspace?.(ws, warns);
        }}
        onLoaded={(payload) => {
          setModelArch(payload.modelArch);
          setHyperparams(payload.hyperparams);
          setAnnotatingSample(null);
          setDraftBoxes([]);
          setStep(1);
          onLoadedModelWorkspace?.({
            workspace: payload.workspace,
            dataset: payload.dataset,
            jobs: payload.jobs,
            warnings: payload.warnings,
          });
        }}
        onCreatedBlank={(blankDataset) => {
          setAnnotatingSample(null);
          setDraftBoxes([]);
          setStep(1);
          onCreatedBlankModelWorkspace?.(blankDataset);
        }}
      />
    </div>
  );
};
