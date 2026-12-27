import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Send,
  Sparkles,
  Copy,
  Check,
  GitBranch,
  Play,
  Undo2,
  Redo2,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  Square,
  ChevronDown,
  ChevronRight,
  Hammer,
  Zap,
  Search,
  Wrench,
  Code2,
  Lock,
  Loader2,
  ShieldCheck,
  Bot,
} from 'lucide-react';
import type {
  AiAgentStepResponse,
  AiAgentStepTrace,
  AiAgentToolCall,
  AiAgentToolResultPayload,
  AiChatTurn,
  AiCompileResult,
  AiDryRunResult,
  AiFlashResult,
  ConsoleLogEntry,
  GraphActionProposal,
} from '../types/studio';

interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  steps?: AiAgentStepTrace[];
  statusLabel?: string;
}

type AgentMode = 'auto' | 'review';

export interface AiAgentToolHandlers {
  inspectWorkspace: (sections?: string[]) => Record<string, unknown>;
  getNextBlockSuggestions: (nodeId: string) => Record<string, unknown>;
  dryRunGraphActions: (actions: GraphActionProposal[]) => AiDryRunResult;
  applyGraphActions: (
    actions: GraphActionProposal[],
    summary?: string,
  ) => { applied: number; skipped: string[]; ok: boolean; error?: string };
  patchInoCode: (
    search: string,
    replace: string,
    reason?: string,
  ) => { ok: boolean; message: string };
  compileFirmwareAndWait: (signal?: AbortSignal) => Promise<AiCompileResult>;
  flashXiaoAndWait: () => Promise<AiFlashResult>;
  undoLastChange: () => { ok: boolean; message: string };
  redoLastChange: () => { ok: boolean; message: string };
}

interface AiAssistantDrawerProps {
  open: boolean;
  hardwareSummary: string;
  isPresetMode?: boolean;
  xiaoConnected?: boolean;
  groveConnected?: boolean;
  latestBuildStatus?: string | null;
  graphStats?: { nodes: number; activeEdges: number; problems: number };
  canUndo?: boolean;
  canRedo?: boolean;
  undoLabel?: string;
  redoLabel?: string;
  onUndo?: () => void;
  onRedo?: () => void;
  onRequestSaveAs?: () => void;
  onRunningChange?: (running: boolean) => void;
  toolHandlers: AiAgentToolHandlers;
  onLog?: (message: string, level: ConsoleLogEntry['level']) => void;
  onClose: () => void;
}

const MAX_AGENT_ITERATIONS = 6;

const QUICK_PROMPTS = [
  'Inspect my canvas, validation issues, and build logs then suggest fixes',
  'Build firmware via arduino-cli; if it fails, diagnose and fix the error',
  'Check what next blocks logically fit after my active detection node',
];

function toolDisplayMeta(name: string): { label: string; icon: React.ReactNode } {
  switch (name) {
    case 'inspect_workspace':
      return { label: 'Inspect Workspace', icon: <Search className="w-3 h-3" /> };
    case 'get_next_block_suggestions':
      return { label: 'Next-Block Rules', icon: <Sparkles className="w-3 h-3" /> };
    case 'dry_run_graph_actions':
      return { label: 'Dry-Run Graph', icon: <GitBranch className="w-3 h-3" /> };
    case 'apply_graph_actions':
      return { label: 'Apply to Canvas', icon: <Wrench className="w-3 h-3" /> };
    case 'patch_ino_code':
      return { label: 'Patch .ino Code', icon: <Code2 className="w-3 h-3" /> };
    case 'compile_firmware':
      return { label: 'Compile Firmware', icon: <Hammer className="w-3 h-3" /> };
    case 'request_flash_xiao':
      return { label: 'Flash XIAO ESP32S3', icon: <Zap className="w-3 h-3" /> };
    case 'undo_last_change':
      return { label: 'Undo Canvas', icon: <Undo2 className="w-3 h-3" /> };
    case 'redo_last_change':
      return { label: 'Redo Canvas', icon: <Redo2 className="w-3 h-3" /> };
    default:
      return { label: name, icon: <Bot className="w-3 h-3" /> };
  }
}

function summarizeToolArgs(name: string, args: Record<string, unknown>): string {
  if (name === 'inspect_workspace') {
    const secs = Array.isArray(args.sections) ? args.sections.join(', ') : 'all';
    return `sections: ${secs}`;
  }
  if (name === 'get_next_block_suggestions') {
    return `from node: ${String(args.nodeId || '?')}`;
  }
  if (name === 'dry_run_graph_actions' || name === 'apply_graph_actions') {
    const actions = Array.isArray(args.actions) ? (args.actions as GraphActionProposal[]) : [];
    const preview = actions
      .slice(0, 3)
      .map((a) =>
        a.type === 'add_node'
          ? `+${a.kind}`
          : a.type === 'add_edge'
            ? `${a.source}→${a.target}`
            : a.type === 'update_node_params'
              ? `~${a.nodeId}`
              : a.type,
      )
      .join(', ');
    return `${actions.length} action(s)${preview ? `: ${preview}` : ''}${actions.length > 3 ? ', ...' : ''}`;
  }
  if (name === 'patch_ino_code') {
    return String(args.reason || 'Update C++ snippet');
  }
  if (name === 'compile_firmware') {
    return String(args.reason || 'Verify sketch with arduino-cli');
  }
  if (name === 'request_flash_xiao') {
    return String(args.reason || 'Flash compiled .bin to XIAO ESP32S3');
  }
  if (name === 'undo_last_change' || name === 'redo_last_change') {
    return String(args.reason || 'Requested by agent');
  }
  return '';
}

function normalizeGraphActions(raw: unknown): GraphActionProposal[] {
  if (!Array.isArray(raw)) return [];
  const validTypes = new Set([
    'add_node',
    'update_node_params',
    'remove_node',
    'add_edge',
    'remove_edge',
    'set_edge_enabled',
  ]);
  return raw.filter(
    (item): item is GraphActionProposal =>
      Boolean(item) &&
      typeof item === 'object' &&
      'type' in item &&
      validTypes.has(String((item as { type?: unknown }).type)),
  );
}

function needsUserApproval(toolName: string, mode: AgentMode): boolean {
  // Flashing real hardware ALWAYS requires explicit user click.
  if (toolName === 'request_flash_xiao') return true;
  if (mode === 'review') {
    return (
      toolName === 'apply_graph_actions' ||
      toolName === 'patch_ino_code' ||
      toolName === 'compile_firmware' ||
      toolName === 'undo_last_change' ||
      toolName === 'redo_last_change'
    );
  }
  return false;
}

export const AiAssistantDrawer: React.FC<AiAssistantDrawerProps> = ({
  open,
  hardwareSummary,
  isPresetMode = false,
  xiaoConnected = false,
  groveConnected = false,
  latestBuildStatus = null,
  graphStats,
  canUndo = false,
  canRedo = false,
  undoLabel,
  redoLabel,
  onUndo,
  onRedo,
  onRequestSaveAs,
  onRunningChange,
  toolHandlers,
  onLog,
  onClose,
}) => {
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [input, setInput] = useState('');
  const [agentMode, setAgentMode] = useState<AgentMode>('auto');
  const [running, setRunning] = useState(false);
  const [loopStatus, setLoopStatus] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [pendingApproval, setPendingApproval] = useState<{
    stepId: string;
    toolName: string;
    argsSummary: string;
    rawArgs: Record<string, unknown>;
    resolve: (approved: boolean) => void;
  } | null>(null);

  const activeAbortRef = useRef<AbortController | null>(null);
  const cancelLoopRef = useRef(false);
  const pendingResolverRef = useRef<((approved: boolean) => void) | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const toolHandlersRef = useRef(toolHandlers);
  toolHandlersRef.current = toolHandlers;

  useEffect(() => {
    onRunningChange?.(running);
  }, [running, onRunningChange]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, running, pendingApproval]);

  useEffect(() => {
    return () => {
      cancelLoopRef.current = true;
      activeAbortRef.current?.abort();
      pendingResolverRef.current?.(false);
    };
  }, []);

  if (!open) return null;

  const stopAgentRun = () => {
    cancelLoopRef.current = true;
    activeAbortRef.current?.abort();
    if (pendingResolverRef.current) {
      pendingResolverRef.current(false);
      pendingResolverRef.current = null;
    }
    setPendingApproval(null);
    setLoopStatus('Stopped by user');
    setRunning(false);
  };

  const requestApproval = (
    stepId: string,
    call: AiAgentToolCall,
    argsSummary: string,
  ): Promise<boolean> => {
    return new Promise((resolve) => {
      pendingResolverRef.current = resolve;
      setPendingApproval({
        stepId,
        toolName: call.name,
        argsSummary,
        rawArgs: call.arguments,
        resolve: (approved: boolean) => {
          pendingResolverRef.current = null;
          setPendingApproval(null);
          resolve(approved);
        },
      });
    });
  };

  const updateStepInMessage = (
    msgId: string,
    stepId: string,
    patch: Partial<AiAgentStepTrace>,
  ) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== msgId) return m;
        const steps = m.steps || [];
        const exists = steps.some((s) => s.id === stepId);
        return {
          ...m,
          steps: exists
            ? steps.map((s) => (s.id === stepId ? { ...s, ...patch } : s))
            : [
                ...steps,
                {
                  id: stepId,
                  toolName: patch.toolName || 'tool',
                  argsSummary: patch.argsSummary || '',
                  rawArgs: patch.rawArgs || {},
                  status: patch.status || 'running',
                  ...patch,
                },
              ],
        };
      }),
    );
  };

  const executeToolCall = async (
    msgId: string,
    call: AiAgentToolCall,
    modeSnapshot: AgentMode,
    signal: AbortSignal,
  ): Promise<AiAgentToolResultPayload> => {
    const stepId = `${msgId}_${call.id}_${Math.random().toString(36).slice(2, 6)}`;
    const argsSummary = summarizeToolArgs(call.name, call.arguments);
    const requiresConfirmation = needsUserApproval(call.name, modeSnapshot);

    updateStepInMessage(msgId, stepId, {
      id: stepId,
      toolName: call.name,
      argsSummary,
      rawArgs: call.arguments,
      status: requiresConfirmation ? 'awaiting_approval' : 'running',
      requiresConfirmation,
    });

    if (requiresConfirmation) {
      setLoopStatus(
        call.name === 'request_flash_xiao'
          ? 'Waiting for your confirmation to flash XIAO ESP32S3...'
          : `Waiting for approval: ${toolDisplayMeta(call.name).label}...`,
      );
      const approved = await requestApproval(stepId, call, argsSummary);
      if (!approved) {
        const msg =
          call.name === 'request_flash_xiao'
            ? 'User declined flashing XIAO ESP32S3.'
            : `User rejected ${call.name}.`;
        updateStepInMessage(msgId, stepId, {
          status: 'rejected',
          resultSummary: msg,
          rawResult: JSON.stringify({ ok: false, rejectedByUser: true, message: msg }),
        });
        return {
          call_id: call.id,
          name: call.name,
          result: JSON.stringify({ ok: false, rejectedByUser: true, message: msg }),
        };
      }
      updateStepInMessage(msgId, stepId, { status: 'running' });
    }

    const handlers = toolHandlersRef.current;
    try {
      let output: unknown;
      let summary = 'Done';
      let isError = false;

      switch (call.name) {
        case 'inspect_workspace': {
          const sections = Array.isArray(call.arguments.sections)
            ? call.arguments.sections.map(String)
            : undefined;
          output = handlers.inspectWorkspace(sections);
          summary = 'Read live canvas, logs & hardware status';
          break;
        }
        case 'get_next_block_suggestions': {
          const nodeId = String(call.arguments.nodeId || '');
          const res = handlers.getNextBlockSuggestions(nodeId);
          output = res;
          const count = Array.isArray(res.suggestions) ? res.suggestions.length : 0;
          summary = `${count} compatible block(s)`;
          break;
        }
        case 'dry_run_graph_actions': {
          const actions = normalizeGraphActions(call.arguments.actions);
          const res = handlers.dryRunGraphActions(actions);
          output = res;
          summary = `${res.applied} valid, ${res.skipped.length} blocked · ${
            res.resultingValid ? 'Valid DAG' : `${res.resultingProblems.length} issue(s)`
          }`;
          if (res.applied === 0 && actions.length > 0) isError = true;
          break;
        }
        case 'apply_graph_actions': {
          const actions = normalizeGraphActions(call.arguments.actions);
          const label =
            typeof call.arguments.summary === 'string' ? call.arguments.summary : undefined;
          const res = handlers.applyGraphActions(actions, label);
          output = res;
          isError = !res.ok;
          summary = res.ok
            ? `Applied ${res.applied} change(s)${res.skipped.length ? ` (${res.skipped.length} skipped)` : ''}`
            : res.error || 'No changes applied';
          if (res.ok) {
            onLog?.(`[AI Agent] Applied ${res.applied} graph change(s).`, 'success');
          }
          break;
        }
        case 'patch_ino_code': {
          const search = typeof call.arguments.search === 'string' ? call.arguments.search : '';
          const replace = typeof call.arguments.replace === 'string' ? call.arguments.replace : '';
          const reason = typeof call.arguments.reason === 'string' ? call.arguments.reason : undefined;
          const res = handlers.patchInoCode(search, replace, reason);
          output = res;
          isError = !res.ok;
          summary = res.message;
          break;
        }
        case 'compile_firmware': {
          setLoopStatus('Compiling sketch via arduino-cli...');
          const res = await handlers.compileFirmwareAndWait(signal);
          output = res;
          isError = res.status !== 'succeeded';
          summary =
            res.status === 'succeeded'
              ? `Build succeeded${res.flashSizeBytes ? ` (${Math.round(res.flashSizeBytes / 1024)} KB)` : ''}`
              : `Build failed (${res.errors.length} error line(s))`;
          break;
        }
        case 'request_flash_xiao': {
          setLoopStatus('Flashing XIAO ESP32S3 via WebSerial...');
          const res = await handlers.flashXiaoAndWait();
          output = res;
          isError = !res.ok;
          summary = res.message;
          break;
        }
        case 'undo_last_change': {
          const res = handlers.undoLastChange();
          output = res;
          isError = !res.ok;
          summary = res.message;
          break;
        }
        case 'redo_last_change': {
          const res = handlers.redoLastChange();
          output = res;
          isError = !res.ok;
          summary = res.message;
          break;
        }
        default: {
          output = { error: `Unknown tool: ${call.name}` };
          isError = true;
          summary = `Unknown tool: ${call.name}`;
        }
      }

      const rawResult = JSON.stringify(output);
      updateStepInMessage(msgId, stepId, {
        status: isError ? 'failed' : 'succeeded',
        resultSummary: summary,
        rawResult,
      });
      return {
        call_id: call.id,
        name: call.name,
        result: rawResult,
        ...(isError ? { is_error: true } : {}),
      };
    } catch (err) {
      const msg = (err as Error).message || 'Tool execution failed';
      updateStepInMessage(msgId, stepId, {
        status: 'failed',
        resultSummary: msg,
        rawResult: JSON.stringify({ ok: false, error: msg }),
      });
      return {
        call_id: call.id,
        name: call.name,
        result: JSON.stringify({ ok: false, error: msg }),
        is_error: true,
      };
    }
  };

  const callAgentStep = async (
    payload: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<AiAgentStepResponse> => {
    const resp = await fetch('/api/ai/agent/step', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify(payload),
    });
    const rawText = await resp.text();
    let data: (AiAgentStepResponse & { error?: string; requestId?: string }) | null = null;
    try {
      data = JSON.parse(rawText) as AiAgentStepResponse & { error?: string; requestId?: string };
    } catch {
      throw new Error(
        resp.ok
          ? 'Server returned unexpected non-JSON response.'
          : `Agent step failed (HTTP ${resp.status}).`,
      );
    }
    if (!resp.ok) {
      const ref = data.requestId ? ` [ref: ${data.requestId}]` : '';
      throw new Error(`${data.error || `Agent step failed (HTTP ${resp.status})`}${ref}`);
    }
    return data;
  };

  const runAgentLoop = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || running) return;

    const modeSnapshot = agentMode;
    const history: AiChatTurn[] = messages.slice(-6).map((m) => ({
      role: m.role,
      text: m.text.slice(0, 600),
    }));

    const userMsg: AiMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: clean,
    };
    const assistantMsgId = `a_${Date.now() + 1}`;
    const assistantPlaceholder: AiMessage = {
      id: assistantMsgId,
      role: 'assistant',
      text: '',
      steps: [],
      statusLabel: 'Thinking...',
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setInput('');
    setRunning(true);
    setError(null);
    setLoopStatus('Starting agent loop...');
    cancelLoopRef.current = false;

    const controller = new AbortController();
    activeAbortRef.current = controller;

    try {
      let previousInteractionId: string | undefined;
      let nextToolResults: AiAgentToolResultPayload[] | undefined;
      let collectedText: string[] = [];

      for (let iter = 1; iter <= MAX_AGENT_ITERATIONS; iter++) {
        if (cancelLoopRef.current) break;

        setLoopStatus(
          iter === 1
            ? 'Agent planning (step 1)...'
            : `Agent observing results & deciding (step ${iter}/${MAX_AGENT_ITERATIONS})...`,
        );

        const stepResp = await callAgentStep(
          previousInteractionId && nextToolResults
            ? {
                previousInteractionId,
                toolResults: nextToolResults,
              }
            : {
                prompt: clean,
                initialContext: {
                  hardwareSummary,
                  isPresetMode,
                  xiaoConnected,
                  groveConnected,
                  latestBuildStatus,
                  graphStats,
                  history,
                },
              },
          controller.signal,
        );

        previousInteractionId = stepResp.interactionId || previousInteractionId;
        if (stepResp.assistantText) {
          collectedText = [...collectedText, stepResp.assistantText];
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? { ...m, text: collectedText.join('\n\n') }
                : m,
            ),
          );
        }

        if (stepResp.done || stepResp.toolCalls.length === 0) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    text:
                      collectedText.join('\n\n').trim() ||
                      'Done (no additional explanation returned).',
                    statusLabel: `Completed in ${iter} step(s)`,
                  }
                : m,
            ),
          );
          break;
        }

        const results: AiAgentToolResultPayload[] = [];
        for (const call of stepResp.toolCalls) {
          if (cancelLoopRef.current) break;
          setLoopStatus(`Running ${toolDisplayMeta(call.name).label}...`);
          const res = await executeToolCall(assistantMsgId, call, modeSnapshot, controller.signal);
          results.push(res);
        }

        if (cancelLoopRef.current) break;
        nextToolResults = results;

        if (iter === MAX_AGENT_ITERATIONS) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    text:
                      collectedText.join('\n\n').trim() ||
                      `Reached max agent step limit (${MAX_AGENT_ITERATIONS}). Send a follow-up to continue.`,
                    statusLabel: `Stopped at step limit (${MAX_AGENT_ITERATIONS})`,
                  }
                : m,
            ),
          );
        }
      }
    } catch (err) {
      if (cancelLoopRef.current || (err instanceof DOMException && err.name === 'AbortError')) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  text: m.text || 'Agent run stopped.',
                  statusLabel: 'Stopped',
                }
              : m,
          ),
        );
      } else {
        const msg = (err as Error).message || 'AI Agent failed.';
        setError(msg);
        onLog?.(`[AI Agent] ${msg}`, 'error');
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? { ...m, text: m.text || `Error: ${msg}`, statusLabel: 'Failed' }
              : m,
          ),
        );
      }
    } finally {
      if (activeAbortRef.current === controller) activeAbortRef.current = null;
      setRunning(false);
      setLoopStatus('');
    }
  };

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-[440px] max-w-full bg-white border-l border-[#E1DFDD] shadow-xl flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[#E1DFDD] bg-[#FAF9F8]">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-[#0078D4] shrink-0" />
          <span className="text-[13px] font-semibold text-[#201F1E] truncate">
            AI Engineering Agent
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {messages.length > 0 && !running && (
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                setError(null);
              }}
              title="Clear chat history"
              className="p-1 rounded hover:bg-[#EDEBE9] text-[#605E5C]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
          {onUndo && (
            <button
              type="button"
              disabled={!canUndo || isPresetMode}
              onClick={onUndo}
              title={undoLabel ? `Undo: ${undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
              className="flex items-center gap-1 px-1.5 py-1 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[10px] font-medium text-[#323130] disabled:opacity-40"
            >
              <Undo2 className="w-3 h-3" />
            </button>
          )}
          {onRedo && (
            <button
              type="button"
              disabled={!canRedo || isPresetMode}
              onClick={onRedo}
              title={redoLabel ? `Redo: ${redoLabel} (Ctrl+Y)` : 'Redo (Ctrl+Y)'}
              className="flex items-center gap-1 px-1.5 py-1 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[10px] font-medium text-[#323130] disabled:opacity-40"
            >
              <Redo2 className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-[#EDEBE9] text-[#605E5C]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Status + Agent Mode Bar */}
      <div className="px-3 py-1.5 border-b border-[#E1DFDD] bg-[#EFF6FC] flex items-center justify-between gap-2 text-[10px]">
        <div className="flex items-center gap-2 min-w-0 text-[#004E8C]">
          {graphStats && (
            <span className="flex items-center gap-1 font-medium truncate">
              <GitBranch className="w-3 h-3 text-[#0078D4] shrink-0" />
              <span>
                {graphStats.nodes}n · {graphStats.activeEdges}w
              </span>
              <span
                className={
                  graphStats.problems > 0 ? 'text-[#7A5300] font-semibold' : 'text-[#107C10] font-semibold'
                }
              >
                ({graphStats.problems > 0 ? `${graphStats.problems} issue` : 'DAG OK'})
              </span>
            </span>
          )}
          <span
            className={`font-semibold shrink-0 ${
              xiaoConnected ? 'text-[#107C10]' : 'text-[#605E5C]'
            }`}
          >
            {xiaoConnected ? 'XIAO●' : 'XIAO○'}
          </span>
        </div>

        <div className="inline-flex rounded border border-[#C7E0F4] bg-white p-0.5 shrink-0">
          <button
            type="button"
            disabled={running}
            onClick={() => setAgentMode('auto')}
            title="Auto-run inspect, dry-run, graph edits & compile loop (flash always asks confirmation)"
            className={`px-1.5 py-0.5 rounded text-[9px] font-semibold transition-colors ${
              agentMode === 'auto'
                ? 'bg-[#0078D4] text-white'
                : 'text-[#323130] hover:bg-[#EFF6FC]'
            }`}
          >
            Auto Loop
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => setAgentMode('review')}
            title="Ask approval before applying edits, patching code, compiling, or flashing"
            className={`px-1.5 py-0.5 rounded text-[9px] font-semibold transition-colors ${
              agentMode === 'review'
                ? 'bg-[#0078D4] text-white'
                : 'text-[#323130] hover:bg-[#EFF6FC]'
            }`}
          >
            Review
          </button>
        </div>
      </div>

      {/* Read-only Preset Warning */}
      {isPresetMode && (
        <div className="px-3 py-1.5 border-b border-[#F3D878] bg-[#FFF9E6] flex items-center justify-between gap-2 text-[10px] text-[#7A5300]">
          <span className="flex items-center gap-1 min-w-0 truncate">
            <Lock className="w-3 h-3 shrink-0" />
            <span className="truncate">Read-only preset — inspect works, edits locked</span>
          </span>
          {onRequestSaveAs && (
            <button
              type="button"
              onClick={onRequestSaveAs}
              className="px-2 py-0.5 rounded bg-[#0078D4] text-white font-medium shrink-0 hover:bg-[#106EBE]"
            >
              Save As
            </button>
          )}
        </div>
      )}

      {/* Messages & Step Traces */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {messages.length === 0 && (
          <div className="space-y-2.5">
            <p className="text-[11px] leading-relaxed text-[#605E5C]">
              Multi-step tool agent powered by Interactions API. Can{' '}
              <span className="font-semibold text-[#323130]">inspect</span> canvas &amp; live
              build/serial logs, <span className="font-semibold text-[#323130]">dry-run &amp; edit</span>{' '}
              nodes, <span className="font-semibold text-[#323130]">compile &amp; self-debug</span>{' '}
              via <span className="font-mono-tabular">arduino-cli</span>,{' '}
              <span className="font-semibold text-[#323130]">Undo/Redo</span>, and request{' '}
              <span className="font-semibold text-[#323130]">confirmed XIAO flashing</span>.
            </p>
            <div className="space-y-1.5">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void runAgentLoop(q)}
                  className="w-full text-left px-3 py-2 rounded border border-[#E1DFDD] bg-[#FAF9F8] hover:border-[#0078D4] hover:bg-[#EFF6FC] text-[11px] text-[#201F1E] transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`p-3 rounded border text-[12px] leading-relaxed ${
              m.role === 'user'
                ? 'bg-[#EFF6FC] border-[#C7E0F4] text-[#005A9E] ml-6'
                : 'bg-[#FAF9F8] border-[#E1DFDD] text-[#201F1E] mr-1'
            }`}
          >
            <div className="flex items-center justify-between mb-1 text-[10px] font-semibold text-[#605E5C]">
              <span className="flex items-center gap-1.5">
                <span>{m.role === 'user' ? 'You' : 'Agent'}</span>
                {m.statusLabel && m.role === 'assistant' && (
                  <span className="font-normal text-[#8A8886]">· {m.statusLabel}</span>
                )}
              </span>
              {m.role === 'assistant' && m.text && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(m.text);
                      setCopiedId(m.id);
                      setTimeout(() => setCopiedId(null), 1500);
                    } catch {
                      // Clipboard blocked in restricted iframe
                    }
                  }}
                  className="flex items-center gap-1 hover:text-[#0078D4]"
                >
                  {copiedId === m.id ? (
                    <Check className="w-3 h-3 text-[#107C10]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedId === m.id ? 'Copied' : 'Copy'}</span>
                </button>
              )}
            </div>

            {/* Agent Step Trace */}
            {m.steps && m.steps.length > 0 && (
              <div className="mb-2 space-y-1">
                {m.steps.map((step) => {
                  const meta = toolDisplayMeta(step.toolName);
                  const expanded = Boolean(expandedSteps[step.id]);
                  const isPending = pendingApproval?.stepId === step.id;
                  const badgeClasses =
                    step.status === 'succeeded'
                      ? 'border-[#9FD89F] bg-[#DFF6DD]/60 text-[#107C10]'
                      : step.status === 'failed' || step.status === 'rejected'
                        ? 'border-[#F1707B] bg-[#FDE7E9]/70 text-[#A4262C]'
                        : step.status === 'awaiting_approval'
                          ? 'border-[#E6C257] bg-[#FFF4CE] text-[#7A5300]'
                          : 'border-[#C7E0F4] bg-[#EFF6FC] text-[#005A9E]';
                  return (
                    <div
                      key={step.id}
                      className={`rounded border text-[10px] overflow-hidden ${badgeClasses}`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedSteps((prev) => ({ ...prev, [step.id]: !prev[step.id] }))
                        }
                        className="w-full px-2 py-1 flex items-center justify-between gap-2 text-left"
                      >
                        <span className="flex items-center gap-1.5 min-w-0 font-semibold">
                          {step.status === 'running' ? (
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          ) : step.status === 'succeeded' ? (
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                          ) : step.status === 'failed' || step.status === 'rejected' ? (
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                          ) : (
                            <ShieldCheck className="w-3 h-3 shrink-0" />
                          )}
                          {meta.icon}
                          <span className="truncate">{meta.label}</span>
                        </span>
                        <span className="flex items-center gap-1 shrink-0 font-normal opacity-80">
                          {step.resultSummary && (
                            <span className="max-w-[140px] truncate">{step.resultSummary}</span>
                          )}
                          {expanded ? (
                            <ChevronDown className="w-3 h-3" />
                          ) : (
                            <ChevronRight className="w-3 h-3" />
                          )}
                        </span>
                      </button>

                      {step.argsSummary && !expanded && (
                        <div className="px-2 pb-1 text-[9px] opacity-80 truncate font-mono-tabular">
                          {step.argsSummary}
                        </div>
                      )}

                      {expanded && (
                        <div className="px-2 py-1.5 bg-white/85 border-t border-current/15 text-[#201F1E] space-y-1 font-mono-tabular text-[9px] max-h-36 overflow-y-auto">
                          <div className="font-semibold text-[#605E5C]">Args:</div>
                          <pre className="whitespace-pre-wrap break-all">
                            {JSON.stringify(step.rawArgs, null, 2)}
                          </pre>
                          {step.rawResult && (
                            <>
                              <div className="font-semibold text-[#605E5C] pt-1">Result:</div>
                              <pre className="whitespace-pre-wrap break-all">
                                {step.rawResult.slice(0, 1500)}
                                {step.rawResult.length > 1500 ? '\n...(truncated)' : ''}
                              </pre>
                            </>
                          )}
                        </div>
                      )}

                      {isPending && (
                        <div className="px-2 py-1.5 bg-white border-t border-[#E6C257] flex items-center justify-between gap-2">
                          <span className="text-[10px] text-[#7A5300] font-medium truncate">
                            {step.toolName === 'request_flash_xiao'
                              ? 'Confirm real USB flash?'
                              : 'Approve this step?'}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => pendingApproval.resolve(false)}
                              className="px-2 py-0.5 rounded border border-[#D2D0CE] bg-white hover:bg-[#FDE7E9] text-[#323130] font-medium"
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => pendingApproval.resolve(true)}
                              className="px-2 py-0.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white font-medium flex items-center gap-1"
                            >
                              <Play className="w-2.5 h-2.5" />
                              <span>
                                {step.toolName === 'request_flash_xiao' ? 'Flash Now' : 'Approve'}
                              </span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {m.text && <div className="whitespace-pre-wrap break-words">{m.text}</div>}
          </div>
        ))}

        {running && (
          <div className="px-3 py-2 rounded border border-[#C7E0F4] bg-[#EFF6FC] text-[11px] text-[#005A9E] flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 min-w-0">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span className="truncate">{loopStatus || 'Agent working...'}</span>
            </span>
            <button
              type="button"
              onClick={stopAgentRun}
              className="flex items-center gap-1 px-2 py-0.5 rounded border border-[#F1707B] bg-white text-[#A4262C] text-[10px] font-semibold shrink-0 hover:bg-[#FDE7E9]"
            >
              <Square className="w-2.5 h-2.5" />
              <span>Stop</span>
            </button>
          </div>
        )}

        {error && (
          <div className="p-2.5 rounded border border-[#F1707B] bg-[#FDE7E9] text-[11px] text-[#A4262C]">
            {error}
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Prompt Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runAgentLoop(input);
        }}
        className="p-3 border-t border-[#E1DFDD] bg-[#FAF9F8] flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          disabled={running}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            agentMode === 'auto'
              ? 'Ask agent to inspect, edit, build & debug...'
              : 'Ask agent (you approve each action)...'
          }
          className="flex-1 px-2.5 py-1.5 rounded border border-[#D2D0CE] bg-white text-[12px] focus:outline-none focus:border-[#0078D4] disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={running || !input.trim()}
          className="px-3 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-medium disabled:opacity-50"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
};
