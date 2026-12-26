import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Terminal,
  Hammer,
  AlertTriangle,
  Trash2,
  Send,
  Monitor,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type { ConsoleLogEntry, ConsoleTabId, LineEnding } from '../types/studio';

const DEFAULT_DOCK_HEIGHT = 196;
const MIN_DOCK_HEIGHT = 112;

interface BottomConsoleProps {
  activeTab: ConsoleTabId;
  logs: ConsoleLogEntry[];
  problems: string[];
  groveConnected: boolean;
  onSelectTab: (tab: ConsoleTabId) => void;
  onClearTab: (tab: ConsoleTabId) => void;
  onSendAtCommand: (cmd: string, ending: LineEnding) => void;
}

export const BottomConsole: React.FC<BottomConsoleProps> = ({
  activeTab,
  logs,
  problems,
  groveConnected,
  onSelectTab,
  onClearTab,
  onSendAtCommand,
}) => {
  const [autoScroll, setAutoScroll] = useState(true);
  const [commandInput, setCommandInput] = useState('');
  const [lineEnding, setLineEnding] = useState<LineEnding>('nlcr');
  const [dockHeight, setDockHeight] = useState(DEFAULT_DOCK_HEIGHT);
  const [collapsed, setCollapsed] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ y: number; height: number } | null>(null);

  // If the hidden "training" tab is ever passed, fall back gracefully to "system"
  const effectiveTab: ConsoleTabId = activeTab === 'training' ? 'system' : activeTab;
  const filteredLogs = logs.filter((l) => l.tab === effectiveTab);

  useEffect(() => {
    if (!collapsed && autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [filteredLogs.length, autoScroll, effectiveTab, collapsed]);

  useEffect(() => {
    if (!isDragging) return;

    const handlePointerMove = (e: PointerEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      const deltaY = start.y - e.clientY;
      const maxHeight = Math.max(280, Math.round(window.innerHeight * 0.65));
      const nextHeight = Math.min(maxHeight, Math.max(MIN_DOCK_HEIGHT, start.height + deltaY));
      setDockHeight(nextHeight);
    };

    const handlePointerUp = () => {
      dragStartRef.current = null;
      setIsDragging(false);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'row-resize';

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, [isDragging]);

  const handleResizeStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      if (collapsed) {
        setCollapsed(false);
      }
      dragStartRef.current = { y: e.clientY, height: collapsed ? DEFAULT_DOCK_HEIGHT : dockHeight };
      setIsDragging(true);
    },
    [collapsed, dockHeight],
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = commandInput.trim();
    if (!cmd) return;
    onSendAtCommand(cmd, lineEnding);
    setCommandInput('');
  };

  const tabs: Array<{ id: ConsoleTabId; label: string; icon: React.ReactNode }> = [
    { id: 'system', label: 'System Log', icon: <Terminal className="w-3.5 h-3.5" /> },
    { id: 'serial', label: 'Serial Monitor', icon: <Monitor className="w-3.5 h-3.5" /> },
    { id: 'build', label: 'Arduino CLI Build', icon: <Hammer className="w-3.5 h-3.5" /> },
    {
      id: 'problems',
      label: `Problems [${problems.length}]`,
      icon: <AlertTriangle className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <div
      className="flex flex-col shrink-0 bg-white border-t border-[#E1DFDD] relative"
      style={collapsed ? undefined : { height: `${dockHeight}px` }}
    >
      {/* Top Drag Resize Handle */}
      {!collapsed && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize bottom console dock"
          title="Drag to resize console (double-click to reset height)"
          onPointerDown={handleResizeStart}
          onDoubleClick={() => setDockHeight(DEFAULT_DOCK_HEIGHT)}
          className={`absolute -top-[3px] left-0 right-0 h-[6px] cursor-row-resize z-20 transition-colors ${
            isDragging ? 'bg-[#0078D4]/70' : 'hover:bg-[#0078D4]/45'
          }`}
        />
      )}

      {/* Tab Header */}
      <div className="flex items-center justify-between px-3 border-b border-[#E1DFDD] bg-[#FAF9F8] shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const active = effectiveTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  onSelectTab(tab.id);
                  if (collapsed) setCollapsed(false);
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium border-b-2 transition-colors whitespace-nowrap ${
                  active && !collapsed
                    ? 'border-[#0078D4] text-[#0078D4] bg-white'
                    : 'border-transparent text-[#605E5C] hover:text-[#201F1E]'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 shrink-0 pl-2">
          {!collapsed && (
            <>
              <button
                type="button"
                onClick={() => onClearTab(effectiveTab)}
                className="flex items-center gap-1 text-[11px] text-[#605E5C] hover:text-[#201F1E] whitespace-nowrap"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>

              <label className="flex items-center gap-1.5 text-[11px] text-[#323130] cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={autoScroll}
                  onChange={(e) => setAutoScroll(e.target.checked)}
                  className="accent-[#0078D4]"
                />
                <span>Auto-scroll</span>
              </label>
            </>
          )}

          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            title={collapsed ? 'Expand console dock' : 'Collapse console dock'}
            aria-label={collapsed ? 'Expand console dock' : 'Collapse console dock'}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[#EDEBE9] text-[#605E5C] hover:text-[#201F1E]"
          >
            {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Collapsible Content */}
      {!collapsed && (
        <>
          {/* Log Stream Body */}
          <div
            ref={scrollRef}
            className="flex-1 min-h-0 overflow-y-auto px-3 py-2 font-mono-tabular text-[11px] leading-[1.55] bg-white text-[#201F1E]"
          >
            {effectiveTab === 'problems' ? (
              problems.length === 0 ? (
                <div className="text-[#605E5C]">No execution graph or compiler problems detected.</div>
              ) : (
                problems.map((prob, idx) => (
                  <div key={idx} className="text-[#A4262C]">
                    [PROBLEM] {prob}
                  </div>
                ))
              )
            ) : filteredLogs.length === 0 ? (
              <div className="text-[#8A8886]">
                Waiting for events on {tabs.find((t) => t.id === effectiveTab)?.label}...
              </div>
            ) : (
              filteredLogs.map((entry) => {
                const colorClass =
                  entry.level === 'error'
                    ? 'text-[#A4262C]'
                    : entry.level === 'success'
                      ? 'text-[#107C10]'
                      : entry.level === 'tx'
                        ? 'text-[#0078D4]'
                        : entry.level === 'warn'
                          ? 'text-[#9A6700]'
                          : 'text-[#323130]';
                return (
                  <div key={entry.id} className={`${colorClass} whitespace-pre-wrap break-all`}>
                    <span className="text-[#8A8886] mr-2">[{entry.timestamp}]</span>
                    {entry.message}
                  </div>
                );
              })
            )}
          </div>

          {/* SSCMA AT Command Input Bar */}
          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 px-3 py-2 border-t border-[#E1DFDD] bg-[#FAF9F8] shrink-0 min-w-0 overflow-hidden"
          >
            <input
              type="text"
              value={commandInput}
              disabled={!groveConnected}
              onChange={(e) => setCommandInput(e.target.value)}
              placeholder={
                groveConnected
                  ? 'Send AT Command (e.g. AT+INVOKE=-1,0,0)...'
                  : 'Connect Grove Vision AI V2 to send AT commands...'
              }
              className="w-[180px] sm:w-[220px] xl:w-[240px] h-7 shrink-0 px-2.5 rounded border border-[#D2D0CE] bg-white text-[12px] font-mono-tabular focus:outline-none focus:border-[#0078D4] disabled:opacity-55 disabled:cursor-not-allowed"
            />

            <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto thin-x-scrollbar pb-[2px] -mb-[5px]">
              {[
                { cmd: 'AT+ID?', tip: 'Query device ID' },
                { cmd: 'AT+MODEL?', tip: 'Query active model' },
                { cmd: 'AT+INVOKE=-1,0,0', tip: 'Start continuous video stream' },
                { cmd: 'AT+INVOKE=1,0,0', tip: 'Capture 1 single frame' },
                { cmd: 'AT+TSCORE?', tip: 'Query score threshold' },
                { cmd: 'AT+TIOU?', tip: 'Query IoU threshold' },
                { cmd: 'AT+BREAK', tip: 'Stop active stream' },
              ].map(({ cmd: presetCmd, tip }) => (
                <button
                  key={presetCmd}
                  type="button"
                  title={groveConnected ? tip : 'Connect Grove Vision AI V2 first'}
                  disabled={!groveConnected}
                  onClick={() => onSendAtCommand(presetCmd, lineEnding)}
                  className="h-7 shrink-0 inline-flex items-center px-2 rounded border border-[#E1DFDD] bg-white hover:border-[#0078D4] text-[10px] font-mono-tabular text-[#323130] disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {presetCmd}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 shrink-0 pl-2 border-l border-[#E1DFDD] bg-[#FAF9F8]">
              <select
                value={lineEnding}
                disabled={!groveConnected}
                onChange={(e) => setLineEnding(e.target.value as LineEnding)}
                className="h-7 px-2 rounded border border-[#D2D0CE] bg-white text-[11px] text-[#323130] disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                <option value="nlcr">NL & CR</option>
                <option value="nl">Newline</option>
                <option value="cr">CR</option>
                <option value="none">No line ending</option>
              </select>

              <button
                type="submit"
                disabled={!groveConnected}
                title={groveConnected ? 'Send AT command' : 'Connect Grove Vision AI V2 first'}
                className="h-7 flex items-center gap-1.5 px-3 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-medium disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                <Send className="w-3 h-3" />
                <span>Send</span>
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  );
};
