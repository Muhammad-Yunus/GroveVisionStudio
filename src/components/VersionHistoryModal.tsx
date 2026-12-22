import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  History,
  Save,
  RotateCcw,
  Trash2,
  Download,
  Upload,
  GitBranch,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import type { ConsoleLogEntry, ProjectVersionRecord, ProjectVersionSummary } from '../types/studio';

interface VersionHistoryModalProps {
  open: boolean;
  projectId: string;
  currentNodeCount: number;
  currentEdgeCount: number;
  currentPreset: string;
  onClose: () => void;
  onSaveVersion: (label: string, notes: string) => Promise<ProjectVersionSummary>;
  onRestoreVersion: (version: ProjectVersionRecord) => void;
  onExportCurrentJson: () => void;
  onImportJsonFile: (file: File) => Promise<string>;
  onLog?: (message: string, level: ConsoleLogEntry['level']) => void;
}

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15000;

function formatDateTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

async function fetchJsonSafe<T>(
  url: string,
  init: RequestInit = {},
  parentSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const resp = await fetch(url, { ...init, signal: controller.signal });
    const text = await resp.text();
    let parsed: (T & { error?: string; requestId?: string }) | null = null;
    try {
      parsed = JSON.parse(text) as T & { error?: string; requestId?: string };
    } catch {
      throw new Error(
        resp.ok
          ? 'Server returned an unexpected non-JSON response.'
          : `Request failed (HTTP ${resp.status}).`,
      );
    }
    if (!resp.ok) {
      const ref = parsed?.requestId ? ` [ref: ${parsed.requestId}]` : '';
      throw new Error(`${parsed?.error || `Request failed (HTTP ${resp.status})`}${ref}`);
    }
    return parsed;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(
        parentSignal?.aborted ? 'Request cancelled.' : 'Request timed out. Please retry.',
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  open,
  projectId,
  currentNodeCount,
  currentEdgeCount,
  currentPreset,
  onClose,
  onSaveVersion,
  onRestoreVersion,
  onExportCurrentJson,
  onImportJsonFile,
  onLog,
}) => {
  const [versions, setVersions] = useState<ProjectVersionSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [notes, setNotes] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      listAbortRef.current?.abort();
    };
  }, []);

  const isBusy = saving || busyId !== null;

  const loadVersions = async () => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    setLoadingList(true);
    try {
      const data = await fetchJsonSafe<{ versions?: ProjectVersionSummary[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/versions`,
        {},
        controller.signal,
      );
      if (!mountedRef.current || controller.signal.aborted) return;
      setVersions(Array.isArray(data.versions) ? data.versions : []);
    } catch (err) {
      if (!mountedRef.current || controller.signal.aborted) return;
      const msg = (err as Error).message;
      setFeedback({ kind: 'error', text: msg });
      onLog?.(`[VersionHistory] Failed to list versions: ${msg}`, 'error');
    } finally {
      if (mountedRef.current && !controller.signal.aborted) {
        setLoadingList(false);
      }
    }
  };

  useEffect(() => {
    if (!open) {
      listAbortRef.current?.abort();
      return;
    }
    setFeedback(null);
    setConfirmDeleteId(null);
    void loadVersions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, projectId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isBusy, onClose]);

  if (!open) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLabel = label.trim();
    if (!cleanLabel || isBusy) return;
    setSaving(true);
    setFeedback(null);
    try {
      const created = await onSaveVersion(cleanLabel, notes.trim());
      if (!mountedRef.current) return;
      setVersions((prev) => [created, ...prev]);
      setLabel('');
      setNotes('');
      setFeedback({ kind: 'success', text: `Saved version "${created.label}".` });
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = (err as Error).message;
      setFeedback({ kind: 'error', text: msg });
      onLog?.(`[VersionHistory] Save failed: ${msg}`, 'error');
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const fetchFullVersion = async (versionId: string): Promise<ProjectVersionRecord> => {
    const data = await fetchJsonSafe<{ version?: ProjectVersionRecord }>(
      `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}`,
    );
    if (!data.version) {
      throw new Error('Version snapshot payload was empty.');
    }
    return data.version;
  };

  const handleLoadVersion = async (versionId: string) => {
    if (isBusy) return;
    setBusyId(versionId);
    setFeedback(null);
    try {
      const full = await fetchFullVersion(versionId);
      if (!mountedRef.current) return;
      onRestoreVersion(full);
      setFeedback({
        kind: 'success',
        text: `Loaded "${full.label}" (press Ctrl+Z to undo).`,
      });
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = (err as Error).message;
      setFeedback({ kind: 'error', text: msg });
      onLog?.(`[VersionHistory] Load failed (${versionId}): ${msg}`, 'error');
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleDownloadVersion = async (versionId: string) => {
    if (isBusy) return;
    setBusyId(versionId);
    setFeedback(null);
    try {
      const full = await fetchFullVersion(versionId);
      if (!mountedRef.current) return;
      const safeName =
        full.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'version';
      const payload = {
        format: 'grove-vision-studio-project-v1',
        exportedAt: new Date().toISOString(),
        label: full.label,
        notes: full.notes,
        preset: full.preset,
        hardwareConfig: full.hardwareConfig,
        nodeGraph: full.nodeGraph,
        generatedIno: full.generatedIno,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `grove-studio-${safeName}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      onLog?.(`[VersionHistory] Exported version "${full.label}" to JSON.`, 'info');
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = (err as Error).message;
      setFeedback({ kind: 'error', text: msg });
      onLog?.(`[VersionHistory] Download failed (${versionId}): ${msg}`, 'error');
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleDeleteVersion = async (versionId: string) => {
    if (isBusy) return;
    setBusyId(versionId);
    setFeedback(null);
    try {
      await fetchJsonSafe<{ ok: boolean }>(
        `/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}`,
        { method: 'DELETE' },
      );
      if (!mountedRef.current) return;
      setVersions((prev) => prev.filter((v) => v.id !== versionId));
      setConfirmDeleteId(null);
      setFeedback({ kind: 'success', text: 'Version deleted.' });
      onLog?.(`[VersionHistory] Deleted version ${versionId}.`, 'info');
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = (err as Error).message;
      setFeedback({ kind: 'error', text: msg });
      onLog?.(`[VersionHistory] Delete failed (${versionId}): ${msg}`, 'error');
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div className="bg-white rounded-md border border-[#E1DFDD] shadow-xl w-full max-w-[640px] max-h-[85vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#E1DFDD] bg-[#FAF9F8]">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#0078D4]" />
            <span className="text-[13px] font-semibold text-[#201F1E]">
              Version History &amp; Backup
            </span>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="p-1 rounded hover:bg-[#EDEBE9] text-[#605E5C] disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Save New Version Snapshot */}
          <form
            onSubmit={(e) => void handleCreate(e)}
            className="p-3 rounded border border-[#E1DFDD] bg-[#FAF9F8] space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-[#201F1E]">
                Save New Version Snapshot
              </span>
              <span className="text-[10px] font-mono-tabular text-[#605E5C]">
                Current: {currentPreset} · {currentNodeCount} blocks · {currentEdgeCount} wires
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Version name (e.g. v1.2 Tracking Stable)"
                maxLength={100}
                className="px-2.5 py-1.5 rounded border border-[#D2D0CE] bg-white text-[12px] focus:outline-none focus:border-[#0078D4]"
              />
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional note..."
                maxLength={500}
                className="px-2.5 py-1.5 rounded border border-[#D2D0CE] bg-white text-[12px] focus:outline-none focus:border-[#0078D4]"
              />
            </div>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onExportCurrentJson}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[11px] font-medium text-[#323130] disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export JSON</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => importInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[11px] font-medium text-[#323130] disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import JSON</span>
                </button>
                <input
                  ref={importInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    if (file.size > MAX_IMPORT_BYTES) {
                      const msg = `JSON file is too large (${Math.round(file.size / 1024)} KB). Max allowed is 2 MB.`;
                      setFeedback({ kind: 'error', text: msg });
                      onLog?.(`[VersionHistory] Import rejected: ${msg}`, 'warn');
                      return;
                    }
                    setFeedback(null);
                    try {
                      const msg = await onImportJsonFile(file);
                      if (!mountedRef.current) return;
                      setFeedback({ kind: 'success', text: msg });
                    } catch (err) {
                      if (!mountedRef.current) return;
                      const msg = (err as Error).message;
                      setFeedback({ kind: 'error', text: msg });
                      onLog?.(`[VersionHistory] Import failed: ${msg}`, 'error');
                    }
                  }}
                />
              </div>
              <button
                type="submit"
                disabled={isBusy || !label.trim()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-medium disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Version'}</span>
              </button>
            </div>
          </form>

          {feedback && (
            <div
              className={`p-2.5 rounded border text-[11px] flex items-start gap-1.5 ${
                feedback.kind === 'success'
                  ? 'bg-[#DFF6DD] border-[#9FD89F] text-[#107C10]'
                  : 'bg-[#FDE7E9] border-[#F1707B] text-[#A4262C]'
              }`}
            >
              {feedback.kind === 'success' ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Saved Versions List */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold text-[#605E5C] uppercase tracking-wide">
              Saved Versions ({versions.length})
            </div>
            {loadingList ? (
              <div className="p-4 rounded border border-[#E1DFDD] text-[12px] text-[#605E5C] text-center">
                Loading saved versions...
              </div>
            ) : versions.length === 0 ? (
              <div className="p-5 rounded border border-dashed border-[#D2D0CE] text-center space-y-1">
                <GitBranch className="w-5 h-5 text-[#A19F9D] mx-auto" />
                <p className="text-[12px] font-medium text-[#323130]">No saved versions yet</p>
                <p className="text-[11px] text-[#605E5C]">
                  Save a named snapshot above before trying major graph or firmware changes.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {versions.map((v) => {
                  const rowBusy = busyId === v.id;
                  const confirming = confirmDeleteId === v.id;
                  return (
                    <div
                      key={v.id}
                      className="p-3 rounded border border-[#E1DFDD] bg-white hover:border-[#C7E0F4] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[12px] font-semibold text-[#201F1E] truncate">
                            {v.label}
                          </span>
                          <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-[#FAF9F8] border border-[#E1DFDD] text-[#605E5C]">
                            {v.nodeCount} blocks · {v.edgeCount} wires
                          </span>
                        </div>
                        <div className="text-[10px] text-[#605E5C]">
                          {v.preset} · {formatDateTime(v.createdAt)}
                        </div>
                        {v.notes && (
                          <div className="text-[11px] text-[#323130] break-words">{v.notes}</div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleLoadVersion(v.id)}
                          className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#EFF6FC] border border-[#C7E0F4] hover:bg-[#DEECF9] text-[#005A9E] text-[11px] font-medium disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{rowBusy ? 'Busy...' : 'Load'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDownloadVersion(v.id)}
                          title="Download JSON backup"
                          className="p-1.5 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[#323130] disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        {confirming ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDeleteVersion(v.id)}
                              className="px-2 py-1 rounded bg-[#A4262C] text-white text-[10px] font-medium"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded border border-[#D2D0CE] text-[10px] text-[#323130]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(v.id)}
                            title="Delete version"
                            className="p-1.5 rounded border border-[#D2D0CE] bg-white hover:border-[#A4262C] hover:text-[#A4262C] text-[#605E5C] disabled:opacity-50"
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
        </div>
      </div>
    </div>
  );
};
