import React, { useEffect, useRef, useState } from 'react';
import {
  Terminal,
  Cpu,
  Hammer,
  AlertTriangle,
  Trash2,
  Send,
  Monitor,
} from 'lucide-react';
import type { ConsoleLogEntry, ConsoleTabId, LineEnding } from '../types/studio';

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
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const filteredLogs = logs.filter((l) => l.tab === activeTab);

  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [filteredLogs.length, autoScroll, activeTab]);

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
    { id: 'training', label: 'Colab Training Worker', icon: <Cpu className="w-3.5 h-3.5" /> },
    {
      id: 'problems',
      label: `Problems [${problems.length}]`,
      icon: <AlertTriangle className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <div className="flex flex-col h-[196px] shrink-0 bg-white border-t border-[#E1DFDD]">
      {/* Tab Header */}
      <div className="flex items-center justify-between px-3 border-b border-[#E1DFDD] bg-[#FAF9F8]">
        <div className="flex items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium border-b-2 transition-colors whitespace-nowrap ${
                  active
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
          <button
            type="button"
            onClick={() => onClearTab(activeTab)}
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
        </div>
      </div>

      {/* Log Stream Body */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-3 py-2 font-mono-tabular text-[11px] leading-[1.55] bg-white text-[#201F1E]"
      >
        {activeTab === 'problems' ? (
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
            Waiting for events on {tabs.find((t) => t.id === activeTab)?.label}...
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
        className="flex items-center gap-2 px-3 py-1.5 border-t border-[#E1DFDD] bg-[#FAF9F8]"
      >
        <input
          type="text"
          value={commandInput}
          onChange={(e) => setCommandInput(e.target.value)}
          placeholder="Send AT Command (e.g. AT+INVOKE=1,0,0, AT+TSCORE=65, AT+ID?)..."
          className="flex-1 px-2.5 py-1 rounded border border-[#D2D0CE] bg-white text-[12px] font-mono-tabular focus:outline-none focus:border-[#0078D4]"
        />

        <div className="hidden xl:flex items-center gap-1">
          {['AT+ID?', 'AT+MODEL?', 'AT+INVOKE=1,0,0', 'AT+TSCORE?', 'AT+TIOU?', 'AT+BREAK'].map(
            (presetCmd) => (
              <button
                key={presetCmd}
                type="button"
                disabled={!groveConnected}
                onClick={() => onSendAtCommand(presetCmd, lineEnding)}
                className="px-2 py-1 rounded border border-[#E1DFDD] bg-white hover:border-[#0078D4] text-[10px] font-mono-tabular text-[#323130] disabled:opacity-45 whitespace-nowrap"
              >
                {presetCmd}
              </button>
            ),
          )}
        </div>

        <select
          value={lineEnding}
          onChange={(e) => setLineEnding(e.target.value as LineEnding)}
          className="px-2 py-1 rounded border border-[#D2D0CE] bg-white text-[11px] text-[#323130]"
        >
          <option value="nlcr">NL & CR</option>
          <option value="nl">Newline</option>
          <option value="cr">CR</option>
          <option value="none">No line ending</option>
        </select>

        <button
          type="submit"
          className="flex items-center gap-1.5 px-3 py-1 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-medium whitespace-nowrap"
        >
          <Send className="w-3 h-3" />
          <span>Send</span>
        </button>
      </form>
    </div>
  );
};
