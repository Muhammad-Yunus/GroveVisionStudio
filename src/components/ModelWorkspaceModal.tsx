import React, { useEffect, useMemo, useState } from 'react';
import {
  FolderOpen,
  Save,
  Trash2,
  X,
  RefreshCw,
  Plus,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Database,
  Layers,
} from 'lucide-react';
import type {
  ActiveModelWorkspaceRef,
  DatasetRecord,
  ModelWorkspaceSummary,
  TrainingHyperparams,
  TrainingJobRecord,
  VisionTaskType,
} from '../types/studio';

const TASK_TYPE_OPTIONS: Array<{ value: VisionTaskType; label: string }> = [
  { value: 'object_detections', label: 'object_detections (Object Detection)' },
  { value: 'fomo_centroid', label: 'fomo_centroid (FOMO Centroid)' },
  { value: 'image_classification', label: 'image_classification (Classification)' },
  { value: 'pose_estimation', label: 'pose_estimation (Pose / Keypoints)' },
  { value: 'custom', label: 'custom (Other)' },
];

function previewSlug(raw: string): string {
  const s = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 64);
  return s || 'model_project';
}

function defaultTaskForArch(arch: TrainingJobRecord['modelArch']): VisionTaskType {
  return arch === 'fomo_mobilenetv2' ? 'fomo_centroid' : 'object_detections';
}

function formatDateTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString();
  } catch {
    return iso;
  }
}

interface ModelWorkspaceModalProps {
  open: boolean;
  initialTab: 'save' | 'load';
  projectId: string;
  activeWorkspace: ActiveModelWorkspaceRef | null;
  dataset: DatasetRecord;
  trainingJobs: TrainingJobRecord[];
  modelArch: TrainingJobRecord['modelArch'];
  hyperparams: TrainingHyperparams;
  isTrainingActive: boolean;
  onClose: () => void;
  onSaved: (workspace: ActiveModelWorkspaceRef, warnings: string[]) => void;
  onLoaded: (payload: {
    workspace: ActiveModelWorkspaceRef;
    dataset: DatasetRecord;
    jobs: TrainingJobRecord[];
    modelArch: TrainingJobRecord['modelArch'];
    hyperparams: TrainingHyperparams;
    warnings: string[];
  }) => void;
  onCreatedBlank: (dataset: DatasetRecord) => void;
}

export const ModelWorkspaceModal: React.FC<ModelWorkspaceModalProps> = ({
  open,
  initialTab,
  projectId,
  activeWorkspace,
  dataset,
  trainingJobs,
  modelArch,
  hyperparams,
  isTrainingActive,
  onClose,
  onSaved,
  onLoaded,
  onCreatedBlank,
}) => {
  const [tab, setTab] = useState<'save' | 'load'>(initialTab);
  const [rootPath, setRootPath] = useState('./workspace_models');
  const [workspaces, setWorkspaces] = useState<ModelWorkspaceSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  // Save form state
  const [taskType, setTaskType] = useState<VisionTaskType>(defaultTaskForArch(modelArch));
  const [projectName, setProjectName] = useState('');
  const [description, setDescription] = useState('');

  // Load / filter / delete state
  const [filterTask, setFilterTask] = useState<string>('all');
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [showNewBlank, setShowNewBlank] = useState(false);
  const [blankName, setBlankName] = useState('');
  const [blankClasses, setBlankClasses] = useState('Person, Object');

  const fetchList = async () => {
    setLoadingList(true);
    setErrorMsg(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    try {
      const resp = await fetch('/api/model-workspaces', { signal: controller.signal });
      const data = (await resp.json().catch(() => ({}))) as {
        rootPath?: string;
        workspaces?: ModelWorkspaceSummary[];
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || 'Failed to load model workspaces.');
      setRootPath(data.rootPath || './workspace_models');
      setWorkspaces(Array.isArray(data.workspaces) ? data.workspaces : []);
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.name === 'AbortError'
          ? 'Request timed out while scanning workspace_models/.'
          : (err as Error).message,
      );
    } finally {
      window.clearTimeout(timer);
      setLoadingList(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setErrorMsg(null);
    setStatusMsg(null);
    setWarnings([]);
    setConfirmDeleteKey(null);
    setShowNewBlank(false);
    setTaskType(activeWorkspace?.taskType ?? defaultTaskForArch(modelArch));
    setProjectName(activeWorkspace?.projectName ?? dataset.name ?? '');
    setDescription('');
    void fetchList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyAction) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busyAction, onClose]);

  const targetSlug = previewSlug(projectName);
  const existingMatch = useMemo(
    () =>
      workspaces.find(
        (w) => w.taskType === taskType && w.projectSlug === targetSlug,
      ) ?? null,
    [workspaces, taskType, targetSlug],
  );

  const filteredWorkspaces = useMemo(
    () =>
      filterTask === 'all'
        ? workspaces
        : workspaces.filter((w) => w.taskType === filterTask),
    [workspaces, filterTask],
  );

  const handleSave = async () => {
    if (!projectName.trim()) {
      setErrorMsg('Please enter a model project name.');
      return;
    }
    if (isTrainingActive) {
      setErrorMsg('Wait for the active training job to finish before saving.');
      return;
    }
    setBusyAction('save');
    setErrorMsg(null);
    setStatusMsg(null);
    setWarnings([]);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 30000);
    try {
      const resp = await fetch('/api/model-workspaces/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          projectId,
          taskType,
          projectName: projectName.trim(),
          projectSlug: targetSlug,
          description: description.trim(),
          modelArch,
          hyperparams,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        workspace?: ModelWorkspaceSummary;
        warnings?: string[];
        error?: string;
      };
      if (!resp.ok || !data.workspace) {
        throw new Error(data.error || 'Failed to save model project.');
      }
      const wsRef: ActiveModelWorkspaceRef = {
        taskType: data.workspace.taskType,
        projectSlug: data.workspace.projectSlug,
        projectName: data.workspace.projectName,
        relativePath: data.workspace.relativePath,
        updatedAt: data.workspace.updatedAt,
      };
      const warnList = Array.isArray(data.warnings) ? data.warnings : [];
      setWarnings(warnList);
      setStatusMsg(`Saved to ${wsRef.relativePath}/`);
      onSaved(wsRef, warnList);
      await fetchList();
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.name === 'AbortError'
          ? 'Save timed out. Check disk space or dataset size.'
          : (err as Error).message,
      );
    } finally {
      window.clearTimeout(timer);
      setBusyAction(null);
    }
  };

  const handleLoad = async (ws: ModelWorkspaceSummary) => {
    if (isTrainingActive) {
      setErrorMsg('Wait for the active training job to finish before switching.');
      return;
    }
    const key = `${ws.taskType}/${ws.projectSlug}`;
    setBusyAction(`load:${key}`);
    setErrorMsg(null);
    setStatusMsg(null);
    setWarnings([]);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 30000);
    try {
      const resp = await fetch('/api/model-workspaces/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          projectId,
          taskType: ws.taskType,
          projectSlug: ws.projectSlug,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        workspace?: ActiveModelWorkspaceRef;
        dataset?: DatasetRecord;
        jobs?: TrainingJobRecord[];
        modelArch?: TrainingJobRecord['modelArch'];
        hyperparams?: TrainingHyperparams;
        warnings?: string[];
        error?: string;
      };
      if (!resp.ok || !data.workspace || !data.dataset) {
        throw new Error(data.error || 'Failed to load model project.');
      }
      onLoaded({
        workspace: data.workspace,
        dataset: data.dataset,
        jobs: Array.isArray(data.jobs) ? data.jobs : [],
        modelArch: data.modelArch ?? modelArch,
        hyperparams: data.hyperparams ?? hyperparams,
        warnings: Array.isArray(data.warnings) ? data.warnings : [],
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.name === 'AbortError'
          ? 'Load timed out while copying model/dataset files.'
          : (err as Error).message,
      );
    } finally {
      window.clearTimeout(timer);
      setBusyAction(null);
    }
  };

  const handleDelete = async (ws: ModelWorkspaceSummary) => {
    const key = `${ws.taskType}/${ws.projectSlug}`;
    setBusyAction(`del:${key}`);
    setErrorMsg(null);
    try {
      const resp = await fetch(
        `/api/model-workspaces/${encodeURIComponent(ws.taskType)}/${encodeURIComponent(ws.projectSlug)}`,
        { method: 'DELETE' },
      );
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) throw new Error(data.error || 'Failed to delete model project.');
      setConfirmDeleteKey(null);
      setStatusMsg(`Deleted ${ws.relativePath}`);
      await fetchList();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateBlank = async () => {
    if (isTrainingActive) {
      setErrorMsg('Wait for the active training job to finish first.');
      return;
    }
    setBusyAction('new');
    setErrorMsg(null);
    try {
      const classNames = blankClasses
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      const resp = await fetch('/api/model-workspaces/new', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          datasetName: blankName.trim() || 'Untitled Model Dataset',
          classNames: classNames.length > 0 ? classNames : ['Object'],
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        dataset?: DatasetRecord;
        error?: string;
      };
      if (!resp.ok || !data.dataset) {
        throw new Error(data.error || 'Failed to create blank model project.');
      }
      onCreatedBlank(data.dataset);
      onClose();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  if (!open) return null;

  const samplesCount = dataset.samples?.length ?? 0;
  const boxesCount = (dataset.samples ?? []).reduce(
    (sum, s) => sum + (s.yoloAnnotations?.length ?? 0),
    0,
  );
  const completedModelsCount = trainingJobs.filter((j) => Boolean(j.tfliteVelaKey)).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busyAction) onClose();
      }}
    >
      <div className="bg-white rounded-md border border-[#E1DFDD] shadow-xl w-full max-w-[760px] max-h-[86vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#E1DFDD] bg-[#FAF9F8]">
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-[#201F1E]">
              Model Training Workspaces
            </div>
            <div className="text-[10px] text-[#605E5C] font-mono-tabular truncate">
              {rootPath}/&lt;vision_task_type&gt;/&lt;project_name&gt;/ (separate from XIAO Flow Canvas)
            </div>
          </div>
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={onClose}
            className="p-1 rounded hover:bg-[#EDEBE9] text-[#605E5C] disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 px-4 pt-2 border-b border-[#E1DFDD] bg-white">
          <button
            type="button"
            onClick={() => {
              setTab('load');
              setErrorMsg(null);
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium border-b-2 transition-colors ${
              tab === 'load'
                ? 'border-[#0078D4] text-[#0078D4]'
                : 'border-transparent text-[#605E5C] hover:text-[#201F1E]'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Switch / Load ({workspaces.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('save');
              setErrorMsg(null);
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium border-b-2 transition-colors ${
              tab === 'save'
                ? 'border-[#0078D4] text-[#0078D4]'
                : 'border-transparent text-[#605E5C] hover:text-[#201F1E]'
            }`}
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Current Model</span>
          </button>
        </div>

        {/* Alerts */}
        <div className="px-4 pt-3 space-y-2">
          {errorMsg && (
            <div className="px-3 py-2 rounded border border-[#F1707B] bg-[#FDE7E9] text-[11px] text-[#A4262C] flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
          {statusMsg && (
            <div className="px-3 py-2 rounded border border-[#9FD89F] bg-[#DFF6DD] text-[11px] text-[#107C10] flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{statusMsg}</span>
            </div>
          )}
          {warnings.length > 0 && (
            <div className="px-3 py-2 rounded border border-[#F7E08A] bg-[#FFF4CE] text-[11px] text-[#7A5300] space-y-0.5">
              {warnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {tab === 'save' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[#605E5C]">
                    Vision Task Type (Folder)
                  </span>
                  <select
                    value={taskType}
                    onChange={(e) => setTaskType(e.target.value as VisionTaskType)}
                    className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] bg-white text-[12px] focus:outline-none focus:border-[#0078D4]"
                  >
                    {TASK_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[#605E5C]">
                    Model Project Name
                  </span>
                  <input
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="e.g. person_detection_project"
                    className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] bg-white text-[12px] focus:outline-none focus:border-[#0078D4]"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-[12px]">
                <span className="text-[11px] font-medium text-[#605E5C]">
                  Description / Notes (optional)
                </span>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="e.g. Indoor hallway dataset, Swift-YOLO 192x192 INT8"
                  className="w-full px-2.5 py-1.5 rounded border border-[#D2D0CE] bg-white text-[12px] focus:outline-none focus:border-[#0078D4]"
                />
              </label>

              <div className="p-3 rounded border border-[#E1DFDD] bg-[#FAF9F8] space-y-2 text-[11px]">
                <div className="font-mono-tabular text-[#005A9E] font-medium break-all">
                  Target: workspace_models/{taskType}/{targetSlug}/
                </div>
                {existingMatch && (
                  <div className="text-[#7A5300] bg-[#FFF4CE] border border-[#F7E08A] rounded px-2 py-1">
                    Folder already exists — saving will update/overwrite this model workspace.
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 text-[#323130]">
                  <div className="flex items-center gap-1.5">
                    <Database className="w-3.5 h-3.5 text-[#0078D4]" />
                    <span>{samplesCount} images · {boxesCount} boxes</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[#0078D4]" />
                    <span>{trainingJobs.length} runs · {completedModelsCount} .tflite</span>
                  </div>
                  <div className="font-mono-tabular text-[#605E5C] truncate">
                    Arch: {modelArch}
                  </div>
                </div>
                <div className="text-[10px] text-[#605E5C] font-mono-tabular pt-1">
                  Saves: project.json · dataset/(images, dataset.json, annotations.json) · training/(config.json, jobs.json, logs/) · results/summary.json · models/*.tflite
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={onClose}
                  className="px-3 py-1.5 rounded border border-[#D2D0CE] text-[12px] text-[#201F1E] hover:bg-[#F3F2F1] disabled:opacity-50"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyAction) || !projectName.trim() || isTrainingActive}
                  onClick={() => void handleSave()}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-medium disabled:opacity-50"
                >
                  {busyAction === 'save' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>{existingMatch ? 'Update Saved Project' : 'Save Model Project'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Filter + Actions toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setFilterTask('all')}
                    className={`px-2 py-1 rounded text-[11px] border ${
                      filterTask === 'all'
                        ? 'bg-[#EFF6FC] border-[#0078D4] text-[#005A9E] font-medium'
                        : 'bg-white border-[#E1DFDD] text-[#605E5C] hover:border-[#0078D4]'
                    }`}
                  >
                    All ({workspaces.length})
                  </button>
                  {Array.from(new Set(workspaces.map((w) => w.taskType))).map((tt) => (
                    <button
                      key={tt}
                      type="button"
                      onClick={() => setFilterTask(tt)}
                      className={`px-2 py-1 rounded text-[11px] font-mono-tabular border ${
                        filterTask === tt
                          ? 'bg-[#EFF6FC] border-[#0078D4] text-[#005A9E] font-medium'
                          : 'bg-white border-[#E1DFDD] text-[#605E5C] hover:border-[#0078D4]'
                      }`}
                    >
                      {tt}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowNewBlank((v) => !v)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[11px] text-[#201F1E]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Blank</span>
                  </button>
                  <button
                    type="button"
                    disabled={loadingList}
                    onClick={() => void fetchList()}
                    className="flex items-center gap-1 px-2 py-1 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[11px] text-[#201F1E] disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {showNewBlank && (
                <div className="p-3 rounded border border-[#C7E0F4] bg-[#EFF6FC] space-y-2 text-[11px]">
                  <div className="font-semibold text-[#005A9E]">
                    Start a Blank Model Training Dataset
                  </div>
                  <div className="text-[#323130]">
                    Resets only the active Train ML dataset/runs (saved folders in{' '}
                    <span className="font-mono-tabular">workspace_models/</span> and your XIAO Flow Canvas stay untouched).
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={blankName}
                      onChange={(e) => setBlankName(e.target.value)}
                      placeholder="Dataset name (e.g. Bottle Detector)"
                      className="px-2 py-1 rounded border border-[#D2D0CE] bg-white text-[12px]"
                    />
                    <input
                      type="text"
                      value={blankClasses}
                      onChange={(e) => setBlankClasses(e.target.value)}
                      placeholder="Classes, comma-separated"
                      className="px-2 py-1 rounded border border-[#D2D0CE] bg-white text-[12px]"
                    />
                  </div>
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowNewBlank(false)}
                      className="px-2.5 py-1 rounded border border-[#D2D0CE] bg-white text-[#323130]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyAction) || isTrainingActive}
                      onClick={() => void handleCreateBlank()}
                      className="px-2.5 py-1 rounded bg-[#0078D4] text-white font-medium disabled:opacity-50"
                    >
                      {busyAction === 'new' ? 'Creating…' : 'Create Blank Dataset'}
                    </button>
                  </div>
                </div>
              )}

              {loadingList && workspaces.length === 0 ? (
                <div className="py-8 text-center text-[12px] text-[#605E5C] flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Scanning workspace_models/…</span>
                </div>
              ) : filteredWorkspaces.length === 0 ? (
                <div className="py-8 text-center rounded border border-dashed border-[#D2D0CE] text-[12px] text-[#605E5C] space-y-2">
                  <div>No saved model projects found in <span className="font-mono-tabular">workspace_models/</span>.</div>
                  <button
                    type="button"
                    onClick={() => setTab('save')}
                    className="px-3 py-1 rounded bg-[#0078D4] text-white text-[11px] font-medium"
                  >
                    Save Current Model Project
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredWorkspaces.map((ws) => {
                    const key = `${ws.taskType}/${ws.projectSlug}`;
                    const isActive =
                      activeWorkspace?.taskType === ws.taskType &&
                      activeWorkspace?.projectSlug === ws.projectSlug;
                    const isLoadingThis = busyAction === `load:${key}`;
                    const isDeletingThis = busyAction === `del:${key}`;
                    return (
                      <div
                        key={key}
                        className={`p-3 rounded border text-[11px] flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                          isActive
                            ? 'border-[#0078D4] bg-[#F3F9FD]'
                            : 'border-[#E1DFDD] bg-white hover:border-[#C8C6C4]'
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[12px] font-semibold text-[#201F1E]">
                              {ws.projectName}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[#F3F2F1] text-[#605E5C] font-mono-tabular text-[10px]">
                              {ws.taskType}
                            </span>
                            {isActive && (
                              <span className="px-1.5 py-0.5 rounded bg-[#DFF6DD] text-[#107C10] text-[10px] font-medium">
                                Active
                              </span>
                            )}
                          </div>
                          <div className="font-mono-tabular text-[10px] text-[#605E5C] truncate">
                            {ws.relativePath}
                          </div>
                          {ws.description && (
                            <div className="text-[#323130]">{ws.description}</div>
                          )}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[#605E5C]">
                            <span>{ws.sampleCount} imgs ({ws.annotatedCount} ann, {ws.boxCount} boxes)</span>
                            <span>{ws.jobCount} runs · {ws.modelFileCount} .tflite</span>
                            {ws.bestMap50 > 0 && (
                              <span className="text-[#107C10] font-medium">
                                mAP@50: {(ws.bestMap50 * 100).toFixed(1)}%
                              </span>
                            )}
                            <span>{ws.modelArch}</span>
                            <span>{formatDateTime(ws.updatedAt)}</span>
                          </div>
                          {ws.classNames.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {ws.classNames.slice(0, 8).map((c) => (
                                <span
                                  key={c}
                                  className="px-1.5 py-0.5 rounded bg-[#EFF6FC] text-[#005A9E] text-[10px]"
                                >
                                  {c}
                                </span>
                              ))}
                              {ws.classNames.length > 8 && (
                                <span className="text-[10px] text-[#605E5C]">
                                  +{ws.classNames.length - 8}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={Boolean(busyAction) || isTrainingActive}
                            onClick={() => void handleLoad(ws)}
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[11px] font-medium disabled:opacity-50"
                          >
                            {isLoadingThis ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <FolderOpen className="w-3.5 h-3.5" />
                            )}
                            <span>Load</span>
                          </button>

                          {confirmDeleteKey === key ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={Boolean(busyAction)}
                                onClick={() => void handleDelete(ws)}
                                className="px-2 py-1.5 rounded bg-[#A4262C] text-white text-[11px] font-medium disabled:opacity-50"
                              >
                                {isDeletingThis ? '…' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteKey(null)}
                                className="px-1.5 py-1.5 rounded border border-[#D2D0CE] text-[#605E5C] text-[11px]"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={Boolean(busyAction)}
                              onClick={() => setConfirmDeleteKey(key)}
                              title="Delete saved model workspace"
                              className="p-1.5 rounded border border-[#E1DFDD] text-[#605E5C] hover:text-[#A4262C] hover:border-[#F1707B] disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
