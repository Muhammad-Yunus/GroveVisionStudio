import React, { useState } from 'react';
import { X, Send, Sparkles, Copy, Check } from 'lucide-react';

interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

interface AiAssistantDrawerProps {
  open: boolean;
  currentIno: string;
  hardwareSummary: string;
  onClose: () => void;
}

const QUICK_PROMPTS = [
  'Check my Seeed_Arduino_SSCMA sketch for 921600 bps UART reliability',
  'How do I keep YOLO-Swift INT8 under the 512 KB Ethos-U55 SRAM limit?',
  'Explain AT+INVOKE=-1,0,1 JSON payload fields and Base64 JPEG decoding',
];

export const AiAssistantDrawer: React.FC<AiAssistantDrawerProps> = ({
  open,
  currentIno,
  hardwareSummary,
  onClose,
}) => {
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (!open) return null;

  const sendPrompt = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || loading) return;

    const userMsg: AiMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: clean,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);
    setError(null);

    try {
      const resp = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: clean,
          currentIno,
          hardwareSummary,
        }),
      });
      const data = (await resp.json()) as { reply?: string; error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'Assistant request failed');
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: data.reply || '',
        },
      ]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-[390px] max-w-full bg-white border-l border-[#E1DFDD] shadow-xl flex flex-col">
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#E1DFDD] bg-[#FAF9F8]">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#0078D4]" />
          <span className="text-[13px] font-semibold text-[#201F1E]">
            Embedded Edge AI Assistant
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-[#EDEBE9] text-[#605E5C]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {messages.length === 0 && (
          <div className="space-y-2">
            <p className="text-[12px] text-[#605E5C]">
              Ask about XIAO ESP32S3 pinouts, <span className="font-mono-tabular">Seeed_Arduino_SSCMA</span> code, Vela SRAM sizing, or SSCMA AT commands.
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

        {messages.map((m) => (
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
          </div>
        ))}

        {loading && (
          <div className="p-3 rounded border border-[#E1DFDD] bg-[#FAF9F8] text-[12px] text-[#605E5C]">
            Analyzing sketch and hardware context...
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
          placeholder="Ask about SSCMA, Vela, or ESP32-S3..."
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
