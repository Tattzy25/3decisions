import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DecisionOutputCanvas } from './components/DecisionOutputCanvas';
import { DecisionsSidebar } from './components/DecisionsSidebar';
import { ViewCodeModal } from './components/ViewCodeModal';
import {
  detectModelFromPayload,
  getDecisionModel,
  importPayloadToBuilder,
} from './models/registry';
import { EMPTY_OPENAI_OPTIONS, createQuestionDraft } from './models/shared';
import type {
  AudioClipItem,
  AudioWireFormat,
  DecisionModelId,
  GeminiImageResolution,
  GeminiMediaItem,
  GeminiVideoResolution,
  ImageAttachmentItem,
  ImageDetailLevel,
  OpenAIRequestOptions,
  ProxyResponse,
  QuestionDraft,
  ValueMode,
} from './types/decisions';

type MobilePane = 'decisions' | 'output';

export default function App() {
  const [model, setModel] = useState<DecisionModelId>('clef-omni');
  const [stateMode, setStateMode] = useState<ValueMode>('text');
  const [stateInput, setStateInput] = useState<string>('');
  const [audioClips, setAudioClips] = useState<AudioClipItem[]>([]);
  const [audioWireFormat, setAudioWireFormat] = useState<AudioWireFormat>('data_url');
  const [imageAttachments, setImageAttachments] = useState<ImageAttachmentItem[]>([]);
  const [geminiMedia, setGeminiMedia] = useState<GeminiMediaItem[]>([]);
  const [openAIOptions, setOpenAIOptions] = useState<OpenAIRequestOptions>(() => ({
    ...EMPTY_OPENAI_OPTIONS,
  }));

  const [questions, setQuestions] = useState<QuestionDraft[]>(() => [
    createQuestionDraft('choice', []),
  ]);
  const [showValidationErrors, setShowValidationErrors] = useState(false);

  const [isExecuting, setIsExecuting] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [activeResponse, setActiveResponse] = useState<ProxyResponse | null>(null);
  const [codeModalOpen, setCodeModalOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<MobilePane>('output');

  const abortControllerRef = useRef<AbortController | null>(null);
  const audioClipsRef = useRef<AudioClipItem[]>(audioClips);
  audioClipsRef.current = audioClips;

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      audioClipsRef.current.forEach((clip) => {
        if (clip.objectUrl) URL.revokeObjectURL(clip.objectUrl);
      });
    };
  }, []);

  // Live timer during in-flight POST execution
  useEffect(() => {
    if (!isExecuting) return;
    const started = performance.now();
    setElapsedMs(0);
    const interval = window.setInterval(() => {
      setElapsedMs(Math.round(performance.now() - started));
    }, 50);
    return () => window.clearInterval(interval);
  }, [isExecuting]);

  const modelAdapter = useMemo(() => getDecisionModel(model), [model]);

  const built = useMemo(
    () =>
      modelAdapter.buildPayload({
        stateMode,
        stateInput,
        questions,
        audioClips,
        audioWireFormat,
        imageAttachments,
        geminiMedia,
        openAIOptions,
      }),
    [
      modelAdapter,
      stateMode,
      stateInput,
      questions,
      audioClips,
      audioWireFormat,
      imageAttachments,
      geminiMedia,
      openAIOptions,
    ]
  );

  const handleModelChange = useCallback((nextModel: DecisionModelId) => {
    setModel(nextModel);
    setShowValidationErrors(false);
  }, []);

  const handleAddQuestion = useCallback(() => {
    setQuestions((prev) => [...prev, createQuestionDraft('choice', prev.map((q) => q.id))]);
  }, []);

  const handleUpdateQuestion = useCallback(
    (uid: string, updater: (prev: QuestionDraft) => QuestionDraft) => {
      setQuestions((prev) => prev.map((q) => (q.uid === uid ? updater(q) : q)));
    },
    []
  );

  const handleDeleteQuestion = useCallback((uid: string) => {
    setQuestions((prev) => (prev.length > 1 ? prev.filter((q) => q.uid !== uid) : prev));
  }, []);

  const handleAddAudioClips = useCallback((clips: AudioClipItem[]) => {
    setAudioClips((prev) => [...prev, ...clips].slice(0, 4));
  }, []);

  const handleRemoveAudioClip = useCallback((id: string) => {
    setAudioClips((prev) => {
      const target = prev.find((c) => c.id === id);
      if (target?.objectUrl) URL.revokeObjectURL(target.objectUrl);
      return prev.filter((c) => c.id !== id);
    });
  }, []);

  const handleAddImages = useCallback((images: ImageAttachmentItem[]) => {
    setImageAttachments((prev) => [...prev, ...images]);
  }, []);

  const handleRemoveImage = useCallback((id: string) => {
    setImageAttachments((prev) => prev.filter((img) => img.id !== id));
  }, []);

  const handleUpdateImageDetail = useCallback((id: string, detail: ImageDetailLevel) => {
    setImageAttachments((prev) =>
      prev.map((img) => (img.id === id ? { ...img, detail } : img))
    );
  }, []);

  const handleAddGeminiMedia = useCallback((items: GeminiMediaItem[]) => {
    setGeminiMedia((prev) => [...prev, ...items]);
  }, []);

  const handleRemoveGeminiMedia = useCallback((id: string) => {
    setGeminiMedia((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleUpdateGeminiMediaResolution = useCallback(
    (id: string, resolution: GeminiImageResolution | GeminiVideoResolution) => {
      setGeminiMedia((prev) =>
        prev.map((item) => (item.id === id ? { ...item, resolution } : item))
      );
    },
    []
  );

  const handleApplyRawJsonToBuilder = useCallback((raw: unknown): string | null => {
    const result = importPayloadToBuilder(raw);
    if (result.error || !result.data) {
      return result.error ?? 'Failed to import JSON payload.';
    }
    setAudioClips((prev) => {
      prev.forEach((c) => {
        if (c.objectUrl) URL.revokeObjectURL(c.objectUrl);
      });
      return result.data!.audioClips;
    });
    setModel(result.data.model);
    setStateMode(result.data.stateMode);
    setStateInput(result.data.stateInput);
    setQuestions(result.data.questions);
    setAudioWireFormat(result.data.audioWireFormat);
    setImageAttachments(result.data.imageAttachments);
    setGeminiMedia(result.data.geminiMedia);
    setOpenAIOptions(result.data.openAIOptions);
    setShowValidationErrors(false);
    return null;
  }, []);

  const handleAbort = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const executePayload = useCallback(
    async (targetModel: DecisionModelId, payloadToSend: Record<string, unknown>) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const startedAt = performance.now();
      setIsExecuting(true);
      setMobilePane('output');

      const route = getDecisionModel(targetModel).apiRoute;

      try {
        const resp = await fetch(route, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payload: payloadToSend }),
          signal: controller.signal,
        });

        const rawText = await resp.text();
        let data: ProxyResponse;
        try {
          data = JSON.parse(rawText) as ProxyResponse;
        } catch {
          data = {
            error: `Server returned non-JSON response (HTTP ${resp.status}).`,
            httpStatus: resp.status,
            curlExitCode: null,
            curlStderr: null,
            durationMs: Math.round(performance.now() - startedAt),
            rawBody: rawText,
            parsedBody: null,
          };
        }

        setActiveResponse(data);
      } catch (err) {
        const durationMs = Math.round(performance.now() - startedAt);
        if (err instanceof DOMException && err.name === 'AbortError') {
          setActiveResponse({
            error: 'Request aborted by user.',
            httpStatus: null,
            curlExitCode: null,
            curlStderr: null,
            durationMs,
            rawBody: null,
            parsedBody: null,
          });
        } else {
          setActiveResponse({
            error: err instanceof Error ? err.message : `Network request to ${route} failed.`,
            httpStatus: null,
            curlExitCode: null,
            curlStderr: null,
            durationMs,
            rawBody: null,
            parsedBody: null,
          });
        }
      } finally {
        setIsExecuting(false);
        abortControllerRef.current = null;
      }
    },
    []
  );

  const handleExecuteFromBuilder = useCallback(() => {
    if (built.errors.length > 0) {
      setShowValidationErrors(true);
      if (Object.keys(built.questionErrors).length > 0) {
        setMobilePane('decisions');
      }
      return;
    }
    setShowValidationErrors(false);
    void executePayload(model, built.payload);
  }, [built, executePayload, model]);

  const handleRunRawPayload = useCallback(
    (payload: Record<string, unknown>) => {
      setShowValidationErrors(false);
      const targetModel = detectModelFromPayload(payload, model);
      void executePayload(targetModel, payload);
    },
    [executePayload, model]
  );

  // Global Cmd/Ctrl + Enter shortcut to run decisions
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isExecuting && !codeModalOpen) {
        e.preventDefault();
        handleExecuteFromBuilder();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleExecuteFromBuilder, isExecuting, codeModalOpen]);

  return (
    <main className="h-[100dvh] w-full max-w-full overflow-hidden bg-[#0D0D0D] text-white flex flex-col">
      {/* Compact pane toggle strictly below lg breakpoint */}
      <div className="lg:hidden grid grid-cols-2 border-b border-neutral-800 bg-[#111111] shrink-0 pt-[env(safe-area-inset-top)]">
        <button
          type="button"
          onClick={() => setMobilePane('decisions')}
          className={`min-h-[48px] px-2 py-2.5 text-[18px] font-medium transition-colors truncate ${
            mobilePane === 'decisions' ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
          }`}
        >
          Decisions ({questions.length})
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('output')}
          className={`min-h-[48px] px-2 py-2.5 text-[18px] font-medium transition-colors truncate ${
            mobilePane === 'output' ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
          }`}
        >
          Run & Output
        </button>
      </div>

      {/* 2-pane studio — no top navbar, no landing page, no footer */}
      <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden">
        <div
          className={`h-full min-h-0 min-w-0 w-full lg:w-[400px] xl:w-[460px] shrink-0 ${
            mobilePane === 'decisions' ? 'block' : 'hidden lg:block'
          }`}
        >
          <DecisionsSidebar
            modelAdapter={modelAdapter}
            questions={questions}
            questionErrors={built.questionErrors}
            showValidationErrors={showValidationErrors}
            onAddQuestion={handleAddQuestion}
            onUpdateQuestion={handleUpdateQuestion}
            onDeleteQuestion={handleDeleteQuestion}
          />
        </div>

        <div
          className={`h-full min-h-0 flex-1 min-w-0 overflow-hidden ${
            mobilePane === 'output' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <DecisionOutputCanvas
            modelAdapter={modelAdapter}
            onModelChange={handleModelChange}
            questions={questions}
            stateMode={stateMode}
            onStateModeChange={setStateMode}
            stateInput={stateInput}
            onStateInputChange={setStateInput}
            audioClips={audioClips}
            onAddAudioClips={handleAddAudioClips}
            onRemoveAudioClip={handleRemoveAudioClip}
            audioWireFormat={audioWireFormat}
            onAudioWireFormatChange={setAudioWireFormat}
            imageAttachments={imageAttachments}
            onAddImages={handleAddImages}
            onRemoveImage={handleRemoveImage}
            onUpdateImageDetail={handleUpdateImageDetail}
            geminiMedia={geminiMedia}
            onAddGeminiMedia={handleAddGeminiMedia}
            onRemoveGeminiMedia={handleRemoveGeminiMedia}
            onUpdateGeminiMediaResolution={handleUpdateGeminiMediaResolution}
            openAIOptions={openAIOptions}
            onOpenAIOptionsChange={setOpenAIOptions}
            isExecuting={isExecuting}
            elapsedMs={elapsedMs}
            activeResponse={activeResponse}
            dockErrors={showValidationErrors ? built.dockErrors : []}
            onExecute={handleExecuteFromBuilder}
            onAbort={handleAbort}
            onOpenCodeModal={() => setCodeModalOpen(true)}
          />
        </div>
      </div>

      <ViewCodeModal
        open={codeModalOpen}
        onClose={() => setCodeModalOpen(false)}
        modelAdapter={modelAdapter}
        builtPayload={built.payload}
        activeResponse={activeResponse}
        onApplyRawJsonToBuilder={handleApplyRawJsonToBuilder}
        onRunRawPayload={handleRunRawPayload}
      />
    </main>
  );
}
