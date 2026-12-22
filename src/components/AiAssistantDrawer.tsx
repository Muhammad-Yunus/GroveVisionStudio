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
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
} from 'lucide-react';
import { redactSecretsInIno } from '../codegen/arduinoGenerator';
import type {
  AiChatTurn,
  AiDryRunResult,
  ConsoleLogEntry,
  GraphActionProposal,
} from '../types/studio';

interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  actions?: GraphActionProposal[];
  parseWarning?: string;
  appliedCount?: number;
}

interface AiAssistantDrawerProps {
  open: boolean;
  currentIno: string;
  hardwareSummary: string;
  knowledgeGraph?: Record<string, unknown>;
  graphStats?: { nodes: number; activeEdges: number; problems: number };
  canUndo?: boolean;
  onUndo?: () => void;
  onPreviewGraphActions?: (actions: GraphActionProposal[]) => AiDryRunResult;
  onApplyGraphActions?: (actions: GraphActionProposal[]) => { applied: number; skipped: string[] };
  onLog?: (message: string, level: ConsoleLogEntry['level']) => void;
  onClose: () => void;
}

const QUICK_PROMPTS = [
  'Audit my current node graph, edges, and validation issues',
  'Suggest missing connections or parameter fixes for my ESP32-S3 pipeline',
  'Check my Seeed_Arduino_SSCMA sketch for 921600 bps UART reliability',
];

function extractGraphActions(rawReply: string): {
  cleanText: string;
  actions: GraphActionProposal[];
  parseWarning?: string;
} {
  const re = /```grove_graph_actions\s*([\s\S]*?)```/i;
  const match = rawReply.match(re);
  if (!match) {
    return { cleanText: rawReply, actions: [] };
  }
  const cleanText = rawReply.replace(re, '').trim();
  const rawJson = match[1].trim();
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) {
      return {
        cleanText,
        actions: [],
        parseWarning: 'AI returned graph actions that are not a JSON array. Please retry.',
      };
    }
    const validTypes = new Set([
      'add_node',
      'update_node_params',
      'remove_node',
      'add_edge',
      'remove_edge',
      'set_edge_enabled',
    ]);
    const actions = parsed.filter(
      (item): item is GraphActionProposal =>
        Boolean(item) &&
        typeof item === 'object' &&
        'type' in item &&
        validTypes.has(String((item as { type?: unknown }).type)),
    );
    const dropped = parsed.length - actions.length;
    return {
      cleanText,
      actions,
      parseWarning:
        dropped > 0 ? `Ignored ${dropped} malformed action(s) from AI response.` : undefined,
    };
  } catch {
    return {
      cleanText,
      actions: [],
      parseWarning: 'Failed to parse AI graph action block (invalid JSON). No changes applied.',
    };
  }
}

function describeAction(action: GraphActionProposal): string {
  switch (action.type) {
    case 'add_node':
      return `Add ${action.title || action.kind}${action.id ? ` [${action.id}]` : ''}`;
    case 'update_node_params':
      return `Update ${action.nodeId} (${Object.keys(action.params || {}).join(', ')})`;
    case 'remove_node':
      return `Remove ${action.nodeId}`;
    case 'add_edge':
      return `Wire ${action.source} → ${action.target}`;
    case 'remove_edge':
      return `Remove wire ${action.edgeId || `${action.source || '?'} → ${action.target || '?'}`}`;
    case 'set_edge_enabled':
      return `${action.enabled ? 'Enable' : 'Disable'} wire ${action.edgeId}`;
  }
}

export const AiAssistantDrawer: React.FC<AiAssistantDrawerProps> = ({
  open,
  currentIno,
  hardwareSummary,
  knowledgeGraph,
  graphStats,
  canUndo = false,
  onUndo,
  onPreviewGraphActions,
  onApplyGraphActions,
  onLog,
  onClose,
}) => {
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  const sendPrompt = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || loading) return;

    const history: AiChatTurn[] = messages.slice(-8).map((m) => ({
      role: m.role,
      text: m.text.slice(0, 1200),
    }));

    const userMsg: AiMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: clean,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);
    setError(null);

    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 45000);

    try {
      const resp = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          prompt: clean,
          currentIno: redactSecretsInIno(currentIno),
          hardwareSummary,
          knowledgeGraph,
          history,
        }),
      });
      const rawText = await resp.text();
      let data: { reply?: string; error?: string; requestId?: string } = {};
      try {
        data = JSON.parse(rawText) as { reply?: string; error?: string; requestId?: string };
      } catch {
        throw new Error(
          resp.ok
            ? 'Server returned an unexpected non-JSON response.'
            : `Assistant request failed (HTTP ${resp.status}).`,
        );
      }
      if (!resp.ok) {
        const ref = data.requestId ? ` [ref: ${data.requestId}]` : '';
        throw new Error(`${data.error || `Assistant request failed (HTTP ${resp.status})`}${ref}`);
      }
      const { cleanText, actions, parseWarning } = extractGraphActions(data.reply || '');
      if (parseWarning) {
        onLog?.(`[AI Assistant] ${parseWarning}`, 'warn');
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: cleanText || (actions.length > 0 ? 'Proposed canvas updates ready below.' : ''),
          actions,
          parseWarning,
          appliedCount: 0,
        },
      ]);
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'AbortError'
          ? 'AI request timed out after 45s. Please retry.'
          : (err as Error).message;
      setError(msg);
      onLog?.(`[AI Assistant] ${msg}`, 'error');
    } finally {
      window.clearTimeout(timeoutId);
      if (activeAbortRef.current === controller) activeAbortRef.current = null;
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-[410px] max-w-full bg-white border-l border-[#E1DFDD] shadow-xl flex flex-col">
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#E1DFDD] bg-[#FAF9F8]">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#0078D4]" />
          <span className="text-[13px] font-semibold text-[#201F1E]">
            Embedded Edge AI Assistant
          </span>
        </div>
        <div className="flex items-center gap-1">
          {messages.length > 0 && (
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
              disabled={!canUndo}
              onClick={onUndo}
              title="Undo last graph change (Ctrl+Z)"
              className="flex items-center gap-1 px-2 py-1 rounded border border-[#D2D0CE] bg-white hover:border-[#0078D4] text-[10px] font-medium text-[#323130] disabled:opacity-40"
            >
              <Undo2 className="w-3 h-3" />
              <span>Undo</span>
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

      {graphStats && (
        <div className="px-3 py-1.5 border-b border-[#E1DFDD] bg-[#EFF6FC] flex items-center justify-between text-[10px] text-[#004E8C]">
          <span className="flex items-center gap-1.5 font-medium">
            <GitBranch className="w-3 h-3 text-[#0078D4]" />
            <span>
              Knowledge Graph: {graphStats.nodes} blocks · {graphStats.activeEdges} active wires
            </span>
          </span>
          <span
            className={`font-semibold ${
              graphStats.problems > 0 ? 'text-[#7A5300]' : 'text-[#107C10]'
            }`}
          >
            {graphStats.problems > 0 ? `${graphStats.problems} issue(s)` : 'Valid DAG'}
          </span>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {messages.length === 0 && (
          <div className="space-y-2">
            <p className="text-[12px] text-[#605E5C]">
              Grounded in your live node graph, wire contracts, active Grove V2{' '}
              <span className="font-mono-tabular">AT+INFO</span> metadata, and redacted{' '}
              <span className="font-mono-tabular">Seeed_Arduino_SSCMA</span> sketch. Supports
              multi-turn follow-ups and dry-run checks before applying graph edits.
            </p>
            <div className="space-y-1.5">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void sendPrompt(q)}
                  className="w-full text-left px-3 py-2 rounded border border-[#E1DFDD] bg-[#FAF9F8] hover:border-[#0078D4] hover:bg-[#EFF6FC] text-[11px] text-[#201F1E] transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => {
          const dryRun =
            m.actions && m.actions.length > 0 && onPreviewGraphActions
              ? onPreviewGraphActions(m.actions)
              : null;

          return (
            <div
              key={m.id}
              className={`p-3 rounded border text-[12px] leading-relaxed ${
                m.role === 'user'
                  ? 'bg-[#EFF6FC] border-[#C7E0F4] text-[#005A9E] ml-6'
                  : 'bg-[#FAF9F8] border-[#E1DFDD] text-[#201F1E] mr-2'
              }`}
            >
              <div className="flex items-center justify-between mb-1 text-[10px] font-semibold text-[#605E5C]">
                <span>{m.role === 'user' ? 'You' : 'Assistant'}</span>
                {m.role === 'assistant' && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(m.text);
                        setCopiedId(m.id);
                        setTimeout(() => setCopiedId(null), 1500);
                      } catch {
                        // Clipboard blocked in restricted iframe context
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
              <div className="whitespace-pre-wrap break-words">{m.text}</div>

              {m.parseWarning && (
                <div className="mt-2 p-2 rounded border border-[#F7E08A] bg-[#FFF4CE] text-[10px] text-[#7A5300] flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{m.parseWarning}</span>
                </div>
              )}

              {m.actions && m.actions.length > 0 && onApplyGraphActions && (
                <div className="mt-2.5 p-2 rounded border border-[#C7E0F4] bg-white space-y-1.5">
                  <div className="text-[10px] font-semibold text-[#005A9E]">
                    Proposed Graph Changes ({m.actions.length})
                  </div>
                  <ul className="space-y-0.5 text-[10px] font-mono-tabular text-[#323130]">
                    {m.actions.map((act, idx) => (
                      <li key={idx} className="truncate">
                        • {describeAction(act)}
                      </li>
                    ))}
                  </ul>

                  {dryRun && (
                    <div
                      className={`p-1.5 rounded border text-[10px] space-y-0.5 ${
                        dryRun.skipped.length > 0 || dryRun.newProblems.length > 0
                          ? 'bg-[#FFF4CE] border-[#F7E08A] text-[#7A5300]'
                          : dryRun.resultingValid
                            ? 'bg-[#DFF6DD] border-[#9FD89F] text-[#107C10]'
                            : 'bg-[#FAF9F8] border-[#E1DFDD] text-[#323130]'
                      }`}
                    >
                      <div className="flex items-center gap-1 font-semibold">
                        {dryRun.skipped.length > 0 || dryRun.newProblems.length > 0 ? (
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                        ) : dryRun.resultingValid ? (
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                        ) : (
                          <GitBranch className="w-3 h-3 shrink-0" />
                        )}
                        <span>
                          Dry-run: {dryRun.applied} valid
                          {dryRun.skipped.length > 0 ? `, ${dryRun.skipped.length} blocked` : ''}
                          {' · '}
                          {dryRun.resultingValid
                            ? 'Result: Valid DAG'
                            : `${dryRun.resultingProblems.length} issue(s) after apply`}
                        </span>
                      </div>
                      {dryRun.resolvedProblems.length > 0 && (
                        <div className="text-[#107C10]">
                          Fixes {dryRun.resolvedProblems.length} existing issue(s)
                        </div>
                      )}
                      {dryRun.newProblems.map((p, i) => (
                        <div key={`np_${i}`}>New issue: {p}</div>
                      ))}
                      {dryRun.skipped.map((s, i) => (
                        <div key={`sk_${i}`}>Blocked: {s}</div>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={dryRun ? dryRun.applied === 0 : false}
                      onClick={() => {
                        const res = onApplyGraphActions(m.actions!);
                        setMessages((prev) =>
                          prev.map((item) =>
                            item.id === m.id
                              ? { ...item, appliedCount: (item.appliedCount ?? 0) + 1 }
                              : item,
                          ),
                        );
                        if (res.skipped.length > 0) {
                          setError(
                            `Applied ${res.applied}; skipped/adjusted: ${res.skipped.join('; ')}`,
                          );
                        } else {
                          setError(null);
                        }
                      }}
                      className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[11px] font-medium disabled:opacity-50"
                    >
                      {(m.appliedCount ?? 0) > 0 ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Apply Again</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3" />
                          <span>Apply Changes to Canvas</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {loading && (
          <div className="p-3 rounded border border-[#E1DFDD] bg-[#FAF9F8] text-[12px] text-[#605E5C]">
            Analyzing knowledge graph, redacted sketch, and hardware context...
          </div>
        )}

        {error && (
          <div className="p-2.5 rounded border border-[#F1707B] bg-[#FDE7E9] text-[11px] text-[#A4262C]">
            {error}
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendPrompt(input);
        }}
        className="p-3 border-t border-[#E1DFDD] bg-[#FAF9F8] flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask to inspect, fix, or wire your graph..."
          className="flex-1 px-2.5 py-1.5 rounded border border-[#D2D0CE] bg-white text-[12px] focus:outline-none focus:border-[#0078D4]"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="px-3 py-1.5 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-medium disabled:opacity-50"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
};
