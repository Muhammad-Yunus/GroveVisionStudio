import React, { useState } from 'react';
import Editor, { type Monaco } from '@monaco-editor/react';
import { Copy, Check, Download, RefreshCw, Hammer, Lock } from 'lucide-react';

interface CodeEditorPaneProps {
  code: string;
  fileName?: string;
  isCompiling: boolean;
  readOnly?: boolean;
  onChangeCode: (next: string) => void;
  onRegenerateFromNodes: () => void;
  onCompileArduino: () => void;
  onRequestSaveAs?: () => void;
}

function handleEditorBeforeMount(monaco: Monaco) {
  monaco.editor.defineTheme('grove-cpp-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: '', foreground: '201F1E', background: 'FFFFFF' },
      { token: 'comment', foreground: '008000', fontStyle: 'italic' },
      { token: 'comment.cpp', foreground: '008000', fontStyle: 'italic' },
      { token: 'keyword', foreground: '005A9E', fontStyle: 'bold' },
      { token: 'keyword.cpp', foreground: '005A9E', fontStyle: 'bold' },
      { token: 'keyword.directive', foreground: 'AF00DB', fontStyle: 'bold' },
      { token: 'keyword.directive.cpp', foreground: 'AF00DB', fontStyle: 'bold' },
      { token: 'keyword.directive.include.cpp', foreground: 'AF00DB', fontStyle: 'bold' },
      { token: 'type', foreground: '0F766E', fontStyle: 'bold' },
      { token: 'type.identifier', foreground: '0F766E' },
      { token: 'string', foreground: 'A31515' },
      { token: 'string.cpp', foreground: 'A31515' },
      { token: 'string.include.identifier.cpp', foreground: 'A31515' },
      { token: 'number', foreground: '098658' },
      { token: 'number.hex.cpp', foreground: '098658' },
      { token: 'number.float.cpp', foreground: '098658' },
      { token: 'delimiter', foreground: '323130' },
      { token: 'operator', foreground: '0078D4' },
      { token: 'identifier', foreground: '201F1E' },
    ],
    colors: {
      'editor.background': '#FFFFFF',
      'editor.foreground': '#201F1E',
      'editor.lineHighlightBackground': '#EFF6FC',
      'editor.lineHighlightBorder': '#E1DFDD00',
      'editor.selectionBackground': '#C7E0F4',
      'editor.inactiveSelectionBackground': '#DEECF9',
      'editorLineNumber.foreground': '#8A8886',
      'editorLineNumber.activeForeground': '#0078D4',
      'editorCursor.foreground': '#0078D4',
      'editorIndentGuide.background': '#EDEBE9',
      'editorIndentGuide.activeBackground': '#C7E0F4',
    },
  });
}

export const CodeEditorPane: React.FC<CodeEditorPaneProps> = ({
  code,
  fileName,
  isCompiling,
  readOnly = false,
  onChangeCode,
  onRegenerateFromNodes,
  onCompileArduino,
  onRequestSaveAs,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked in restricted iframe context
    }
  };

  const displayFileName = fileName?.trim()
    ? `${fileName.trim().replace(/\.ino$/i, '')}.ino`
    : 'xiao_esp32s3_sscma_server.ino';

  const handleDownloadIno = () => {
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = displayFileName.replace(/[^a-zA-Z0-9._-]+/g, '_');
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col h-full w-full min-w-0 min-h-0 overflow-hidden bg-white border-l border-[#E1DFDD]">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[#E1DFDD] bg-[#FAF9F8]">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#201F1E] truncate">
            <span className="truncate">Arduino Source Code</span>
            {readOnly && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#FFF4CE] border border-[#F3D878] text-[#7A5300] text-[10px] font-medium shrink-0">
                <Lock className="w-2.5 h-2.5" />
                Read-Only Preset
              </span>
            )}
          </div>
          <div className="text-[11px] font-mono-tabular text-[#605E5C] truncate">
            {displayFileName} · C++17
          </div>
        </div>
        {readOnly && onRequestSaveAs && (
          <button
            type="button"
            onClick={onRequestSaveAs}
            className="px-2 py-1 rounded bg-[#0078D4] hover:bg-[#106EBE] text-white text-[11px] font-medium whitespace-nowrap shrink-0"
          >
            Save As to Edit
          </button>
        )}
      </div>

      {/* Action Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-1.5 border-b border-[#E1DFDD] bg-white">
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1 px-2 py-1 rounded border border-[#E1DFDD] hover:border-[#0078D4] text-[11px] text-[#323130] whitespace-nowrap"
        >
          {copied ? <Check className="w-3 h-3 text-[#107C10]" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>

        <button
          type="button"
          onClick={handleDownloadIno}
          className="flex items-center gap-1 px-2 py-1 rounded border border-[#E1DFDD] hover:border-[#0078D4] text-[11px] text-[#323130] whitespace-nowrap"
        >
          <Download className="w-3 h-3" />
          <span>Save .ino</span>
        </button>

        <button
          type="button"
          disabled={readOnly}
          onClick={onRegenerateFromNodes}
          title={readOnly ? 'Read-only preset — Save As Project first to regenerate/edit' : 'Regenerate C++ code from nodes'}
          className="flex items-center gap-1 px-2 py-1 rounded border border-[#E1DFDD] hover:border-[#0078D4] text-[11px] text-[#323130] disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
        >
          <RefreshCw className="w-3 h-3" />
          <span>Generate From Nodes</span>
        </button>

        <button
          type="button"
          disabled={isCompiling}
          onClick={onCompileArduino}
          title={readOnly ? 'Prompts Save As Project before compiling this preset' : 'Compile firmware with arduino-cli'}
          className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#EFF6FC] border border-[#C7E0F4] hover:bg-[#DEECF9] text-[11px] font-medium text-[#005A9E] disabled:opacity-50 whitespace-nowrap"
        >
          <Hammer className="w-3 h-3" />
          <span>
            {isCompiling
              ? 'Compiling...'
              : readOnly
                ? 'Save As & Compile'
                : 'arduino-cli Compile (Colab)'}
          </span>
        </button>
      </div>

      {/* Monaco Light C++ Editor */}
      <div className={`flex-1 min-h-0 min-w-0 overflow-hidden ${readOnly ? 'bg-[#FAF9F8]' : 'bg-white'}`}>
        <Editor
          height="100%"
          defaultLanguage="cpp"
          language="cpp"
          theme="grove-cpp-light"
          beforeMount={handleEditorBeforeMount}
          value={code}
          onChange={(val) => {
            if (!readOnly) onChangeCode(val ?? '');
          }}
          options={{
            readOnly,
            domReadOnly: readOnly,
            minimap: { enabled: false },
            fontSize: 12,
            lineHeight: 19,
            fontFamily: "'JetBrains Mono', 'Cascadia Code', monospace",
            scrollBeyondLastLine: false,
            automaticLayout: true,
            lineNumbersMinChars: 3,
            padding: { top: 10, bottom: 10 },
            renderLineHighlight: 'line',
            bracketPairColorization: { enabled: true },
            smoothScrolling: true,
          }}
        />
      </div>
    </div>
  );
};
