import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Play, Upload, X } from 'lucide-react';
import type { DecisionModelAdapter, ProxyResponse } from '../types/decisions';

type CodeTab = 'curl' | 'raw_json' | 'response';

interface ViewCodeModalProps {
  open: boolean;
  onClose: () => void;
  modelAdapter: DecisionModelAdapter;
  builtPayload: Record<string, unknown>;
  activeResponse: ProxyResponse | null;
  onApplyRawJsonToBuilder: (raw: unknown) => string | null;
  onRunRawPayload: (payload: Record<string, unknown>) => void;
}

export const ViewCodeModal: React.FC<ViewCodeModalProps> = ({
  open,
  onClose,
  modelAdapter,
  builtPayload,
  activeResponse,
  onApplyRawJsonToBuilder,
  onRunRawPayload,
}) => {
  const [tab, setTab] = useState<CodeTab>('curl');
  const [abbreviateBase64, setAbbreviateBase64] = useState(true);
  const [rawText, setRawText] = useState('');
  const [rawError, setRawError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setRawText(JSON.stringify(builtPayload, null, 2));
      setRawError(null);
    }
  }, [open, builtPayload]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const displayCurl = useMemo(
    () => modelAdapter.buildCurl(builtPayload, { abbreviateBase64 }),
    [modelAdapter, builtPayload, abbreviateBase64]
  );

  const fullCurl = useMemo(
    () => modelAdapter.buildCurl(builtPayload, { abbreviateBase64: false }),
    [modelAdapter, builtPayload]
  );

  const hasMedia = useMemo(
    () => modelAdapter.hasEmbeddedMedia(builtPayload),
    [modelAdapter, builtPayload]
  );

  const responseText = useMemo(() => {
    if (!activeResponse) return 'No response recorded yet.';
    if (activeResponse.parsedBody !== null) {
      return JSON.stringify(activeResponse.parsedBody, null, 2);
    }
    return activeResponse.rawBody || JSON.stringify(activeResponse, null, 2);
  }, [activeResponse]);

  if (!open) return null;

  const handleCopy = async () => {
    const text = tab === 'curl' ? fullCurl : tab === 'raw_json' ? rawText : responseText;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setRawError('Clipboard write failed in this browser context.');
    }
  };

  const parseRawObject = (): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(rawText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setRawError('Root JSON payload must be an object.');
        return null;
      }
      setRawError(null);
      return parsed as Record<string, unknown>;
    } catch (err) {
      setRawError(err instanceof Error ? err.message : 'Invalid JSON.');
      return null;
    }
  };

  const handleApplyToBuilder = () => {
    const parsed = parseRawObject();
    if (!parsed) return;
    const err = onApplyRawJsonToBuilder(parsed);
    if (err) {
      setRawError(err);
    } else {
      onClose();
    }
  };

  const handleRunRaw = () => {
    const parsed = parseRawObject();
    if (!parsed) return;
    onClose();
    onRunRawPayload(parsed);
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const err = onApplyRawJsonToBuilder(parsed);
      if (err) {
        setRawError(err);
      } else {
        setRawText(JSON.stringify(parsed, null, 2));
        setRawError(null);
      }
    } catch (err) {
      setRawError(err instanceof Error ? err.message : 'Invalid JSON file.');
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2 sm:p-4 text-[18px]"
    >
      <div className="w-full max-w-4xl max-h-[92dvh] sm:max-h-[88dvh] rounded-2xl bg-[#161616] border border-neutral-800 shadow-2xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-3.5 sm:px-5 pt-3.5 sm:pt-4 pb-2">
          <h2 className="text-[18px] font-semibold text-white">View code</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-md text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="px-3.5 sm:px-5 pb-3 text-[18px] text-neutral-400 break-words">
          Direct POST payload for{' '}
          <span className="font-mono text-neutral-200">{modelAdapter.displayModelName}</span> with
          gateway header{' '}
          <span className="font-mono text-neutral-200">cf-aig-gateway-id: roasttid-way</span>.
        </p>

        {/* Code Window */}
        <div className="mx-3 sm:mx-5 flex-1 min-h-0 rounded-xl bg-[#0D0D0D] border border-neutral-800 flex flex-col overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-3.5 py-2 border-b border-neutral-800 bg-[#121212] shrink-0">
            <span className="text-[18px] font-mono text-neutral-400 truncate max-w-full">
              {modelAdapter.endpointDisplay}
            </span>

            <div className="flex flex-wrap items-center gap-2 max-w-full">
              <div className="flex items-center rounded-lg bg-[#0D0D0D] border border-neutral-800 p-0.5 max-w-full overflow-x-auto">
                {(
                  [
                    { id: 'curl', label: 'cURL' },
                    { id: 'raw_json', label: 'Raw JSON' },
                    { id: 'response', label: 'Response' },
                  ] as Array<{ id: CodeTab; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`px-2.5 sm:px-3 py-1 rounded-md text-[18px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      tab === item.id
                        ? 'bg-white text-black'
                        : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void handleImportFile(file);
                    e.target.value = '';
                  }
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Import JSON payload file"
                className="p-2 rounded-md text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
              >
                <Upload className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => void handleCopy()}
                title="Copy to clipboard"
                className="p-2 rounded-md text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
              >
                {copied ? <Check className="w-4 h-4 text-white" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {tab === 'curl' && (
            <div className="flex-1 min-h-0 flex flex-col">
              <pre className="flex-1 overflow-auto p-4 text-[18px] leading-snug font-mono text-neutral-200 whitespace-pre-wrap break-all">
                {displayCurl}
              </pre>
              {hasMedia && (
                <label className="flex items-center gap-2 px-4 py-2 border-t border-neutral-800 text-[18px] text-neutral-400 cursor-pointer select-none shrink-0">
                  <input
                    type="checkbox"
                    checked={abbreviateBase64}
                    onChange={(e) => setAbbreviateBase64(e.target.checked)}
                    className="accent-white w-4 h-4"
                  />
                  Abbreviate embedded media base64 in view (Copy always copies full payload)
                </label>
              )}
            </div>
          )}

          {tab === 'raw_json' && (
            <textarea
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                setRawError(null);
              }}
              spellCheck={false}
              className="flex-1 min-h-[320px] w-full resize-none bg-transparent p-4 text-[18px] leading-snug font-mono text-white focus:outline-none"
            />
          )}

          {tab === 'response' && (
            <pre className="flex-1 overflow-auto p-4 text-[18px] leading-snug font-mono text-neutral-200 whitespace-pre-wrap break-all">
              {responseText}
            </pre>
          )}
        </div>

        {rawError && (
          <div className="px-5 pt-2.5 text-[18px] font-mono text-neutral-200">{rawError}</div>
        )}

        {/* Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 sm:px-5 py-3 sm:py-4">
          <div className="flex flex-wrap items-center gap-2">
            {tab === 'raw_json' && (
              <>
                <button
                  type="button"
                  onClick={handleApplyToBuilder}
                  className="rounded-lg bg-[#111111] border border-neutral-700 hover:border-white px-3.5 sm:px-4 py-1.5 text-[18px] font-medium text-neutral-200 hover:text-white transition-colors"
                >
                  Sync to Builder
                </button>
                <button
                  type="button"
                  onClick={handleRunRaw}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white text-black hover:bg-neutral-200 px-3.5 sm:px-4 py-1.5 text-[18px] font-semibold transition-colors"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Run Raw JSON
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded-lg bg-neutral-800 hover:bg-neutral-700 px-4 py-1.5 text-[18px] font-medium text-white transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
