import React, { useMemo, useRef, useState } from 'react';
import {
  Code2,
  FileText,
  Film,
  GitFork,
  Image as ImageIcon,
  Link2,
  Mic,
  Plus,
  SlidersHorizontal,
  Square,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { MAX_AUDIO_CLIPS } from '../models/clefOmni';
import { GEMINI_HTTPS_URI_REGEX } from '../models/geminiDecision1';
import { DECISION_MODELS, extractDecisionResponse } from '../models/registry';
import { createUid, formatBytes, formatDuration } from '../models/shared';
import type {
  AudioClipItem,
  AudioWireFormat,
  DecisionModelAdapter,
  DecisionModelId,
  GeminiImageResolution,
  GeminiMediaItem,
  GeminiMediaType,
  GeminiVideoResolution,
  ImageAttachmentItem,
  ImageDetailLevel,
  NormalizedDecisionAnswer,
  OpenAIRequestOptions,
  ProxyResponse,
  QuestionDraft,
  ValueMode,
} from '../types/decisions';
import { AutoGrowTextarea } from './AutoGrowTextarea';

interface DecisionOutputCanvasProps {
  modelAdapter: DecisionModelAdapter;
  onModelChange: (model: DecisionModelId) => void;
  questions: QuestionDraft[];
  stateMode: ValueMode;
  onStateModeChange: (mode: ValueMode) => void;
  stateInput: string;
  onStateInputChange: (value: string) => void;
  audioClips: AudioClipItem[];
  onAddAudioClips: (clips: AudioClipItem[]) => void;
  onRemoveAudioClip: (id: string) => void;
  audioWireFormat: AudioWireFormat;
  onAudioWireFormatChange: (format: AudioWireFormat) => void;
  imageAttachments: ImageAttachmentItem[];
  onAddImages: (images: ImageAttachmentItem[]) => void;
  onRemoveImage: (id: string) => void;
  onUpdateImageDetail: (id: string, detail: ImageDetailLevel) => void;
  geminiMedia: GeminiMediaItem[];
  onAddGeminiMedia: (items: GeminiMediaItem[]) => void;
  onRemoveGeminiMedia: (id: string) => void;
  onUpdateGeminiMediaResolution: (
    id: string,
    resolution: GeminiImageResolution | GeminiVideoResolution
  ) => void;
  openAIOptions: OpenAIRequestOptions;
  onOpenAIOptionsChange: (next: OpenAIRequestOptions) => void;
  isExecuting: boolean;
  elapsedMs: number;
  activeResponse: ProxyResponse | null;
  dockErrors: string[];
  onExecute: () => void;
  onAbort: () => void;
  onOpenCodeModal: () => void;
}

function inferMimeFromUrl(url: string, fallbackType: GeminiMediaType): string {
  const lower = url.toLowerCase().split('?')[0];
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return fallbackType === 'audio' ? 'audio/webm' : 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (fallbackType === 'document') return 'application/pdf';
  if (fallbackType === 'image') return 'image/png';
  if (fallbackType === 'video') return 'video/mp4';
  return 'audio/wav';
}

function inferTypeFromUrl(url: string): GeminiMediaType | null {
  const lower = url.toLowerCase().split('?')[0];
  if (/\.(wav|mp3|ogg|flac|m4a|aac)$/.test(lower)) return 'audio';
  if (/\.(png|jpe?g|webp|gif|bmp)$/.test(lower)) return 'image';
  if (/\.(mp4|mov|webm|mkv|avi)$/.test(lower)) return 'video';
  if (/\.pdf$/.test(lower)) return 'document';
  return null;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Failed to read file as Data URL.'));
        return;
      }
      resolve(reader.result);
    };
    reader.onerror = () => reject(new Error('File read failed.'));
    reader.readAsDataURL(blob);
  });
}

function readBlobAsBase64(blob: Blob): Promise<string> {
  return readBlobAsDataUrl(blob).then((dataUrl) => {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) throw new Error('Failed to encode file as base64.');
    return dataUrl.slice(commaIdx + 1);
  });
}

function probeAudioDuration(objectUrl: string): Promise<number | null> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      const dur = Number.isFinite(audio.duration) ? audio.duration : null;
      audio.src = '';
      resolve(dur);
    };
    audio.onerror = () => {
      audio.src = '';
      resolve(null);
    };
    audio.src = objectUrl;
  });
}

function formatPct(p: number): string {
  const clamped = Math.max(0, Math.min(1, p));
  return `${Math.round(clamped * 100)}%`;
}

function formatScoreNumber(score: number): string {
  if (Math.abs(score - Math.round(score)) < 0.005) {
    return String(Math.round(score));
  }
  return score.toFixed(2);
}

function SingleDecisionView({ answer }: { answer: NormalizedDecisionAnswer }) {
  if (answer.kind === 'refusal') {
    return (
      <div className="space-y-3 text-[18px]">
        <div className="text-[18px] text-neutral-400">Result</div>
        <div className="text-3xl font-semibold tracking-tight text-white">Refusal</div>
        <div className="text-[18px] text-neutral-400">
          The model returned a refusal for <span className="font-mono text-neutral-200">{answer.id}</span>.
        </div>
      </div>
    );
  }

  if (answer.kind === 'choice') {
    return (
      <div className="space-y-8 text-[18px]">
        <div className="space-y-1.5">
          <div className="text-[18px] text-neutral-400">Selected outcome</div>
          <div className="text-3xl font-semibold tracking-tight text-white">{answer.choice}</div>
          <div className="text-[18px] text-neutral-400 tabular-nums">
            Confidence: {formatPct(answer.confidence)}
          </div>
        </div>

        <div className="space-y-4">
          <div className="text-[18px] font-medium text-neutral-400">Probability by option</div>
          <div className="space-y-3.5">
            {answer.probabilities.map((entry) => {
              const clamped = Math.max(0, Math.min(1, entry.probability));
              return (
                <div
                  key={entry.label}
                  className="flex flex-col gap-1.5 sm:grid sm:grid-cols-[minmax(140px,38%)_1fr_64px] sm:items-center sm:gap-4 text-[18px] tabular-nums"
                >
                  <div className="flex items-baseline justify-between gap-2 sm:contents">
                    <span className="text-neutral-200 truncate" title={entry.label}>
                      {entry.label}
                    </span>
                    <span className="text-right text-neutral-200 font-mono shrink-0 sm:order-3">
                      {formatPct(clamped)}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-neutral-800 overflow-hidden sm:order-2">
                    <div
                      className="h-full rounded-full bg-white transition-all duration-200"
                      style={{ width: `${clamped * 100}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  if (answer.kind === 'score') {
    const maxIndex =
      answer.probabilities.length > 0
        ? Math.max(...answer.probabilities.map((p) => p.value))
        : 1;
    const minIndex =
      answer.probabilities.length > 0
        ? Math.min(...answer.probabilities.map((p) => p.value))
        : 0;

    return (
      <div className="space-y-8 text-[18px]">
        <div className="space-y-1.5">
          <div className="text-[18px] text-neutral-400">Score</div>
          <div className="flex items-baseline gap-2.5 tabular-nums">
            <span className="text-3xl font-semibold tracking-tight text-white">
              {formatScoreNumber(answer.score)}
            </span>
            <span className="text-[18px] text-neutral-400">
              on a {minIndex}–{maxIndex} scale
            </span>
          </div>
          <div className="text-[18px] text-neutral-400 tabular-nums">
            Confidence: {formatPct(answer.confidence)}
          </div>
        </div>

        <div className="space-y-4">
          <div className="text-[18px] font-medium text-neutral-400">Probability by level</div>
          <div className="space-y-3.5">
            {answer.probabilities.map((entry) => {
              const prob = Math.max(0, Math.min(1, entry.probability));
              return (
                <div
                  key={`${entry.value}-${entry.label}`}
                  className="flex flex-col gap-1.5 sm:grid sm:grid-cols-[minmax(160px,42%)_1fr_64px] sm:items-center sm:gap-4 text-[18px] tabular-nums"
                >
                  <div className="flex items-baseline justify-between gap-2 sm:contents">
                    <span className="text-neutral-200 truncate" title={`${entry.value} · ${entry.label}`}>
                      {entry.value} · {entry.label}
                    </span>
                    <span className="text-right text-neutral-200 font-mono shrink-0 sm:order-3">
                      {formatPct(prob)}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-neutral-800 overflow-hidden sm:order-2">
                    <div
                      className="h-full rounded-full bg-white transition-all duration-200"
                      style={{ width: `${prob * 100}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <p className="text-[18px] text-neutral-500 pt-1">
            The score is the probability-weighted average of the level values.
          </p>
        </div>
      </div>
    );
  }

  // binary (noul / predicate)
  const prob = Math.max(0, Math.min(1, answer.probability));
  return (
    <div className="space-y-8 text-[18px]">
      <div className="space-y-1.5">
        <div className="text-[18px] text-neutral-400">Probability</div>
        <div className="flex items-baseline gap-3 tabular-nums">
          <span className="text-3xl font-semibold tracking-tight text-white">
            {(prob * 100).toFixed(1)}%
          </span>
          <span className="text-[18px] text-neutral-400">{prob >= 0.5 ? 'Yes' : 'No'}</span>
        </div>
        <div className="text-[18px] text-neutral-400 font-mono tabular-nums">
          Raw {answer.rawType}: {prob.toFixed(4)}
          {typeof answer.confidence === 'number'
            ? ` · Confidence: ${formatPct(answer.confidence)}`
            : ''}
        </div>
      </div>

      <div className="space-y-2">
        <div className="relative h-2.5 w-full rounded-full bg-neutral-800 overflow-hidden">
          <div
            className="h-full rounded-full bg-white transition-all duration-200"
            style={{ width: `${prob * 100}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[18px] font-mono text-neutral-500 tabular-nums">
          <span>0%</span>
          <span>50%</span>
          <span>100%</span>
        </div>
      </div>
    </div>
  );
}

function MultiDecisionCard({
  index,
  instructionPreview,
  answer,
}: {
  index: number;
  instructionPreview: string;
  answer: NormalizedDecisionAnswer;
}) {
  return (
    <div className="space-y-2.5 pb-5 border-b border-neutral-800/80 last:border-b-0 text-[18px]">
      <div>
        <div className="flex items-baseline gap-2">
          <span className="text-[18px] font-semibold text-white">Decision {index + 1}</span>
          <span className="text-[18px] font-mono text-neutral-500">{answer.id}</span>
        </div>
        {instructionPreview && (
          <p className="mt-0.5 text-[18px] text-neutral-400 truncate">{instructionPreview}</p>
        )}
      </div>

      <div className="rounded-xl bg-[#141414] border border-neutral-800/90 p-4 space-y-3">
        {answer.kind === 'refusal' && (
          <div className="text-[18px] font-semibold text-neutral-300">Refusal</div>
        )}

        {answer.kind === 'choice' && (
          <>
            <div className="text-[18px] font-semibold text-white">{answer.choice}</div>
            <div className="space-y-2.5">
              {answer.probabilities.map((entry) => {
                const clamped = Math.max(0, Math.min(1, entry.probability));
                return (
                  <div
                    key={entry.label}
                    className="flex flex-col gap-1 sm:grid sm:grid-cols-[minmax(140px,38%)_1fr_64px] sm:items-center sm:gap-3 text-[18px] tabular-nums"
                  >
                    <div className="flex items-baseline justify-between gap-2 sm:contents">
                      <span className="text-neutral-300 truncate">{entry.label}</span>
                      <span className="text-right text-neutral-300 font-mono shrink-0 sm:order-3">
                        {formatPct(clamped)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-neutral-800 overflow-hidden sm:order-2">
                      <div
                        className="h-full rounded-full bg-white"
                        style={{ width: `${clamped * 100}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {answer.kind === 'score' && (
          <>
            <div className="text-[18px] font-semibold text-white tabular-nums">
              Score: {formatScoreNumber(answer.score)}
            </div>
            <div className="space-y-2.5">
              {answer.probabilities.map((entry) => {
                const prob = Math.max(0, Math.min(1, entry.probability));
                return (
                  <div
                    key={`${entry.value}-${entry.label}`}
                    className="flex flex-col gap-1 sm:grid sm:grid-cols-[minmax(160px,42%)_1fr_64px] sm:items-center sm:gap-3 text-[18px] tabular-nums"
                  >
                    <div className="flex items-baseline justify-between gap-2 sm:contents">
                      <span className="text-neutral-300 truncate">
                        {entry.value} · {entry.label}
                      </span>
                      <span className="text-right text-neutral-300 font-mono shrink-0 sm:order-3">
                        {formatPct(prob)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-neutral-800 overflow-hidden sm:order-2">
                      <div
                        className="h-full rounded-full bg-white"
                        style={{ width: `${prob * 100}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {answer.kind === 'binary' && (
          <>
            <div className="flex items-baseline justify-between gap-2 tabular-nums">
              <span className="text-[18px] font-semibold text-white">
                {answer.probability >= 0.5 ? 'Yes' : 'No'}
              </span>
              <span className="text-[18px] font-mono text-neutral-300">
                {(Math.max(0, Math.min(1, answer.probability)) * 100).toFixed(1)}% (
                {answer.probability.toFixed(4)})
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-neutral-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-white"
                style={{ width: `${Math.max(0, Math.min(1, answer.probability)) * 100}%` }}
              />
            </div>
          </>
        )}
      </div>

      {(answer.kind === 'choice' || answer.kind === 'score') && (
        <div className="text-[18px] text-neutral-400 tabular-nums">
          Confidence: {formatPct(answer.confidence)}
        </div>
      )}
      {answer.kind === 'binary' && typeof answer.confidence === 'number' && (
        <div className="text-[18px] text-neutral-400 tabular-nums">
          Confidence: {formatPct(answer.confidence)}
        </div>
      )}
    </div>
  );
}

export const DecisionOutputCanvas: React.FC<DecisionOutputCanvasProps> = ({
  modelAdapter,
  onModelChange,
  questions,
  stateMode,
  onStateModeChange,
  stateInput,
  onStateInputChange,
  audioClips,
  onAddAudioClips,
  onRemoveAudioClip,
  audioWireFormat,
  onAudioWireFormatChange,
  imageAttachments,
  onAddImages,
  onRemoveImage,
  onUpdateImageDetail,
  geminiMedia,
  onAddGeminiMedia,
  onRemoveGeminiMedia,
  onUpdateGeminiMediaResolution,
  openAIOptions,
  onOpenAIOptionsChange,
  isExecuting,
  elapsedMs,
  activeResponse,
  dockErrors,
  onExecute,
  onAbort,
  onOpenCodeModal,
}) => {
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const geminiFileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [showOpenAIOptions, setShowOpenAIOptions] = useState(false);
  const [showGeminiUriBar, setShowGeminiUriBar] = useState(false);
  const [geminiUriInput, setGeminiUriInput] = useState('');
  const [geminiUriType, setGeminiUriType] = useState<GeminiMediaType>('audio');
  const [geminiUriMime, setGeminiUriMime] = useState('audio/wav');

  const extracted = useMemo(
    () => (activeResponse ? extractDecisionResponse(activeResponse.parsedBody) : null),
    [activeResponse]
  );

  let stateJsonError: string | null = null;
  if (stateMode === 'json' && stateInput.trim().length > 0) {
    try {
      JSON.parse(stateInput);
    } catch (err) {
      stateJsonError = err instanceof Error ? err.message : 'Invalid JSON';
    }
  }

  const ingestAudioFiles = async (files: FileList | File[]) => {
    setMediaError(null);
    const list = Array.from(files);
    if (list.length === 0) return;

    const remaining = MAX_AUDIO_CLIPS - audioClips.length;
    if (remaining <= 0) {
      setMediaError(`Maximum ${MAX_AUDIO_CLIPS} audio clips attached.`);
      return;
    }

    const added: AudioClipItem[] = [];
    const errors: string[] = [];

    for (const file of list.slice(0, remaining)) {
      if (file.type && !file.type.startsWith('audio/')) {
        errors.push(`"${file.name}" is not an audio file (${file.type}).`);
        continue;
      }
      const mime = file.type || 'audio/mpeg';
      try {
        const base64 = await readBlobAsBase64(file);
        const objectUrl = URL.createObjectURL(file);
        const durationSec = await probeAudioDuration(objectUrl);
        added.push({
          id: createUid(),
          name: file.name,
          contentType: mime,
          base64,
          decodedBytes: file.size,
          durationSec,
          objectUrl,
        });
      } catch (err) {
        errors.push(`"${file.name}": ${err instanceof Error ? err.message : 'Failed to load'}`);
      }
    }

    if (errors.length > 0) setMediaError(errors.join(' '));
    if (added.length > 0) onAddAudioClips(added);
  };

  const ingestImageFiles = async (files: FileList | File[]) => {
    setMediaError(null);
    const list = Array.from(files);
    if (list.length === 0) return;

    const added: ImageAttachmentItem[] = [];
    const errors: string[] = [];

    for (const file of list) {
      if (file.type && !file.type.startsWith('image/')) {
        errors.push(`"${file.name}" is not an image file (${file.type}).`);
        continue;
      }
      try {
        const dataUrl = await readBlobAsDataUrl(file);
        if (!dataUrl.startsWith('data:image/')) {
          errors.push(`"${file.name}" did not produce a data:image/* URL.`);
          continue;
        }
        added.push({
          id: createUid(),
          name: file.name,
          contentType: file.type || 'image/png',
          dataUrl,
          decodedBytes: file.size,
          detail: 'auto',
        });
      } catch (err) {
        errors.push(`"${file.name}": ${err instanceof Error ? err.message : 'Failed to load'}`);
      }
    }

    if (errors.length > 0) setMediaError(errors.join(' '));
    if (added.length > 0) onAddImages(added);
  };

  const ingestGeminiFiles = async (files: FileList | File[]) => {
    setMediaError(null);
    const list = Array.from(files);
    if (list.length === 0) return;

    const added: GeminiMediaItem[] = [];
    const errors: string[] = [];

    for (const file of list) {
      let type: GeminiMediaType | null = null;
      let mime = file.type;
      if (mime.startsWith('image/')) {
        type = 'image';
      } else if (mime.startsWith('audio/')) {
        type = 'audio';
      } else if (mime.startsWith('video/')) {
        type = 'video';
      } else if (mime === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        type = 'document';
        mime = 'application/pdf';
      } else {
        const guessed = inferTypeFromUrl(file.name);
        if (guessed) {
          type = guessed;
          mime = inferMimeFromUrl(file.name, guessed);
        }
      }

      if (!type) {
        errors.push(`"${file.name}" is not a supported image, audio, video, or PDF file.`);
        continue;
      }

      try {
        const base64 = await readBlobAsBase64(file);
        added.push({
          id: createUid(),
          type,
          source: 'data',
          name: file.name,
          mimeType: mime,
          data: base64,
          decodedBytes: file.size,
          resolution: '',
          previewUrl: type === 'image' ? `data:${mime};base64,${base64}` : undefined,
        });
      } catch (err) {
        errors.push(`"${file.name}": ${err instanceof Error ? err.message : 'Failed to load'}`);
      }
    }

    if (errors.length > 0) setMediaError(errors.join(' '));
    if (added.length > 0) onAddGeminiMedia(added);
  };

  const handleAddGeminiUri = () => {
    setMediaError(null);
    const uri = geminiUriInput.trim();
    if (!GEMINI_HTTPS_URI_REGEX.test(uri)) {
      setMediaError('Media URI must start with https://');
      return;
    }
    const mimeType =
      geminiUriType === 'document'
        ? 'application/pdf'
        : geminiUriMime.trim() || inferMimeFromUrl(uri, geminiUriType);
    const lastSeg = uri.split('/').pop()?.split('?')[0] || `${geminiUriType}_uri`;
    onAddGeminiMedia([
      {
        id: createUid(),
        type: geminiUriType,
        source: 'uri',
        name: lastSeg,
        mimeType,
        uri,
        resolution: '',
        previewUrl: geminiUriType === 'image' ? uri : undefined,
      },
    ]);
    setGeminiUriInput('');
    setShowGeminiUriBar(false);
  };

  const toggleRecording = async (target: 'clef' | 'gemini') => {
    setMediaError(null);
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }

    if (target === 'clef' && audioClips.length >= MAX_AUDIO_CLIPS) {
      setMediaError(`Maximum ${MAX_AUDIO_CLIPS} audio clips attached.`);
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMediaError('Microphone capture is unavailable in this browser context.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordChunksRef.current = [];
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
      const mime = preferred.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const cleanMime = (recorder.mimeType || 'audio/webm').split(';')[0] || 'audio/webm';
        const blob = new Blob(recordChunksRef.current, { type: cleanMime });
        if (blob.size === 0) {
          setMediaError('Recorded audio clip was empty.');
          return;
        }
        try {
          const base64 = await readBlobAsBase64(blob);
          const ext = cleanMime.split('/')[1] || 'webm';
          const clipName = `audio_${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${ext}`;
          if (target === 'gemini') {
            onAddGeminiMedia([
              {
                id: createUid(),
                type: 'audio',
                source: 'data',
                name: clipName,
                mimeType: cleanMime,
                data: base64,
                decodedBytes: blob.size,
              },
            ]);
          } else {
            const objectUrl = URL.createObjectURL(blob);
            const durationSec = await probeAudioDuration(objectUrl);
            onAddAudioClips([
              {
                id: createUid(),
                name: clipName,
                contentType: cleanMime,
                base64,
                decodedBytes: blob.size,
                durationSec,
                objectUrl,
              },
            ]);
          }
        } catch (err) {
          setMediaError(err instanceof Error ? err.message : 'Failed to encode recording.');
        }
      };

      recorder.start();
      setIsRecording(true);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Microphone access denied.');
    }
  };

  const hasErrorState =
    Boolean(activeResponse?.error) ||
    (activeResponse?.httpStatus !== null &&
      activeResponse?.httpStatus !== undefined &&
      activeResponse.httpStatus >= 400) ||
    extracted?.cfSuccess === false ||
    (extracted?.cfErrors.length ?? 0) > 0;

  const answers = extracted?.result?.answers ?? [];
  const usage = extracted?.result?.usage;

  const instructionById = useMemo(() => {
    const map = new Map<string, string>();
    questions.forEach((q, idx) => {
      const key = q.id.trim() || `decision_${idx + 1}`;
      map.set(key, q.instructions);
    });
    return map;
  }, [questions]);

  const hasActiveOpenAIOptions = Boolean(
    openAIOptions.promptCacheKey.trim() ||
      openAIOptions.promptCacheMode ||
      openAIOptions.promptCacheTtl ||
      openAIOptions.safetyIdentifier.trim()
  );

  return (
    <section className="flex-1 min-w-0 w-full max-w-full h-full bg-[#0D0D0D] flex flex-col relative text-[18px] overflow-hidden">
      {/* Quiet top bar: model selector left, telemetry + Code button right */}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 px-3 sm:px-6 pt-3 sm:pt-4 pb-2 shrink-0 min-w-0">
        <div className="max-w-full overflow-x-auto rounded-lg bg-[#161616] border border-neutral-800 p-0.5">
          <div className="inline-flex items-center flex-nowrap">
            {DECISION_MODELS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMediaError(null);
                  onModelChange(item.id);
                }}
                className={`px-2.5 sm:px-3 py-1 rounded-md text-[18px] font-mono transition-colors whitespace-nowrap shrink-0 ${
                  modelAdapter.id === item.id
                    ? 'bg-white text-black font-semibold'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3 ml-auto max-w-full min-w-0">
          {activeResponse && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[18px] text-neutral-400 font-mono tabular-nums min-w-0">
              <Zap className="w-4 h-4 text-neutral-400 shrink-0" />
              <span>{activeResponse.durationMs}ms</span>
              {usage && (
                <>
                  <span className="text-neutral-700">·</span>
                  <span>
                    {(usage.totalTokens ?? usage.inputTokens).toLocaleString()} tok
                    {usage.cachedTokens ? ` (${usage.cachedTokens.toLocaleString()} cached)` : ''}
                    {usage.inputTokensByModality && usage.inputTokensByModality.length > 0
                      ? ` (${usage.inputTokensByModality
                          .map((m) => `${m.modality} ${m.tokens.toLocaleString()}`)
                          .join(', ')})`
                      : ''}
                  </span>
                </>
              )}
              {activeResponse.httpStatus !== null && (
                <>
                  <span className="text-neutral-700">·</span>
                  <span>HTTP {activeResponse.httpStatus}</span>
                </>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onOpenCodeModal}
            className="inline-flex items-center gap-2 rounded-lg bg-white text-black hover:bg-neutral-200 px-3 sm:px-3.5 py-1.5 text-[18px] font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <Code2 className="w-4 h-4" />
            Code
          </button>
        </div>
      </div>

      {/* Main Decision Output Viewport */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3.5 sm:px-6 lg:px-12 py-4 sm:py-6">
        <div className="max-w-3xl mx-auto h-full flex flex-col">
          {isExecuting ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center">
              <div className="w-7 h-7 rounded-full border-2 border-neutral-700 border-t-white animate-spin" />
              <p className="mt-4 text-[18px] font-medium text-white">Running decisions</p>
              <p className="mt-1 text-[18px] font-mono text-neutral-500 tabular-nums">
                {(elapsedMs / 1000).toFixed(2)}s
              </p>
            </div>
          ) : !activeResponse ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center">
              <GitFork className="w-7 h-7 text-neutral-400 rotate-90" />
              <p className="mt-3.5 text-[18px] font-medium text-neutral-200">
                Your decision will appear here
              </p>
              <p className="mt-1 text-[18px] text-neutral-500">
                Add your instructions on the left and input below, then run decisions.
              </p>
            </div>
          ) : (
            <div className="space-y-6 pb-4">
              {hasErrorState && (
                <div className="rounded-xl bg-[#161616] border border-neutral-700 p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-[18px] font-semibold text-white">
                    <span>Request failed</span>
                    {activeResponse.httpStatus !== null && (
                      <span className="font-mono text-neutral-400">
                        HTTP {activeResponse.httpStatus}
                      </span>
                    )}
                  </div>
                  {activeResponse.error && (
                    <pre className="text-[18px] font-mono text-neutral-200 whitespace-pre-wrap break-words bg-[#0D0D0D] border border-neutral-800 rounded-lg p-3">
                      {activeResponse.error}
                    </pre>
                  )}
                  {extracted && extracted.cfErrors.length > 0 && (
                    <pre className="text-[18px] font-mono text-neutral-200 whitespace-pre-wrap break-words bg-[#0D0D0D] border border-neutral-800 rounded-lg p-3">
                      {JSON.stringify(extracted.cfErrors, null, 2)}
                    </pre>
                  )}
                  {!activeResponse.error &&
                    (!extracted || extracted.cfErrors.length === 0) &&
                    activeResponse.rawBody && (
                      <pre className="text-[18px] font-mono text-neutral-200 whitespace-pre-wrap break-words bg-[#0D0D0D] border border-neutral-800 rounded-lg p-3">
                        {activeResponse.rawBody}
                      </pre>
                    )}
                </div>
              )}

              {answers.length === 1 ? (
                <SingleDecisionView answer={answers[0]} />
              ) : answers.length > 1 ? (
                <div className="space-y-5">
                  {answers.map((ans, idx) => (
                    <MultiDecisionCard
                      key={`${ans.id}-${idx}`}
                      index={idx}
                      instructionPreview={
                        instructionById.get(ans.id) ?? questions[idx]?.instructions ?? ''
                      }
                      answer={ans}
                    />
                  ))}
                </div>
              ) : (
                !hasErrorState && (
                  <pre className="text-[18px] font-mono text-neutral-300 whitespace-pre-wrap break-words bg-[#141414] border border-neutral-800 rounded-xl p-4">
                    {activeResponse.rawBody || '(empty response body)'}
                  </pre>
                )
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Pinned Input Dock */}
      <div className="shrink-0 px-3 sm:px-5 lg:px-10 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-5">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            if (e.dataTransfer.files?.length) {
              if (modelAdapter.supportsGeminiMedia) {
                void ingestGeminiFiles(e.dataTransfer.files);
              } else if (modelAdapter.supportsImages) {
                void ingestImageFiles(e.dataTransfer.files);
              } else if (modelAdapter.supportsAudio) {
                void ingestAudioFiles(e.dataTransfer.files);
              }
            }
          }}
          className={`max-w-3xl mx-auto rounded-2xl bg-[#161616] border transition-colors ${
            isDragOver
              ? 'border-white'
              : 'border-neutral-800 focus-within:border-neutral-600'
          }`}
        >
          <AutoGrowTextarea
            minRows={2}
            maxHeightPx={200}
            value={stateInput}
            onChange={(e) => onStateInputChange(e.target.value)}
            spellCheck={stateMode === 'text'}
            placeholder={
              stateMode === 'json'
                ? modelAdapter.jsonInputPlaceholder
                : 'Add the text you want to make a decision about...'
            }
            className={`w-full bg-transparent px-3 sm:px-4 pt-3 pb-1.5 sm:pb-2 text-[18px] leading-snug text-white placeholder:text-neutral-500 focus:outline-none ${
              stateMode === 'json' ? 'font-mono' : 'font-sans'
            }`}
          />

          {/* Attached audio clips strip */}
          {modelAdapter.supportsAudio && audioClips.length > 0 && (
            <div className="px-3 sm:px-4 pb-2 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                {audioClips.map((clip) => (
                  <div
                    key={clip.id}
                    className="flex flex-wrap items-center gap-2 rounded-lg bg-[#111111] border border-neutral-800 px-2.5 sm:px-3 py-1.5 text-[18px] text-neutral-200 max-w-full min-w-0"
                  >
                    <Volume2 className="w-4 h-4 text-neutral-400 shrink-0" />
                    <span className="truncate max-w-[160px] sm:max-w-[180px]">{clip.name}</span>
                    <span className="text-neutral-500 font-mono tabular-nums shrink-0">
                      {formatBytes(clip.decodedBytes)} · {formatDuration(clip.durationSec)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRemoveAudioClip(clip.id)}
                      aria-label={`Remove ${clip.name}`}
                      className="text-neutral-500 hover:text-white transition-colors shrink-0 ml-auto"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}

                <button
                  type="button"
                  onClick={() =>
                    onAudioWireFormatChange(
                      audioWireFormat === 'data_url' ? 'base64_object' : 'data_url'
                    )
                  }
                  title="Switch audio serialization format"
                  className="text-[18px] font-mono text-neutral-400 hover:text-white transition-colors sm:ml-auto"
                >
                  {audioWireFormat === 'data_url' ? 'Format: Data URL' : 'Format: Base64 Obj'}
                </button>
              </div>
            </div>
          )}

          {/* Attached images strip */}
          {modelAdapter.supportsImages && imageAttachments.length > 0 && (
            <div className="px-3 sm:px-4 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                {imageAttachments.map((img) => (
                  <div
                    key={img.id}
                    className="flex flex-wrap items-center gap-2 rounded-lg bg-[#111111] border border-neutral-800 px-2.5 py-1.5 text-[18px] text-neutral-200 max-w-full min-w-0"
                  >
                    <img
                      src={img.dataUrl}
                      alt={img.name}
                      className="w-8 h-8 rounded object-cover border border-neutral-800 shrink-0"
                    />
                    <span className="truncate max-w-[140px]">{img.name}</span>
                    <select
                      value={img.detail}
                      onChange={(e) =>
                        onUpdateImageDetail(img.id, e.target.value as ImageDetailLevel)
                      }
                      aria-label={`Detail level for ${img.name}`}
                      className="bg-[#161616] border border-neutral-700 rounded px-1.5 py-0.5 text-[18px] font-mono text-neutral-200 focus:outline-none"
                    >
                      <option value="auto">auto</option>
                      <option value="low">low</option>
                      <option value="high">high</option>
                      <option value="original">original</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => onRemoveImage(img.id)}
                      aria-label={`Remove ${img.name}`}
                      className="text-neutral-500 hover:text-white transition-colors shrink-0 ml-auto"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Attached Gemini multimodal items strip */}
          {modelAdapter.supportsGeminiMedia && geminiMedia.length > 0 && (
            <div className="px-3 sm:px-4 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                {geminiMedia.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center gap-2 rounded-lg bg-[#111111] border border-neutral-800 px-2.5 py-1.5 text-[18px] text-neutral-200 max-w-full min-w-0"
                  >
                    {item.type === 'image' && item.previewUrl ? (
                      <img
                        src={item.previewUrl}
                        alt={item.name}
                        className="w-8 h-8 rounded object-cover border border-neutral-800 shrink-0"
                      />
                    ) : item.type === 'audio' ? (
                      <Volume2 className="w-4 h-4 text-neutral-400 shrink-0" />
                    ) : item.type === 'video' ? (
                      <Film className="w-4 h-4 text-neutral-400 shrink-0" />
                    ) : item.type === 'document' ? (
                      <FileText className="w-4 h-4 text-neutral-400 shrink-0" />
                    ) : (
                      <ImageIcon className="w-4 h-4 text-neutral-400 shrink-0" />
                    )}

                    <span className="truncate max-w-[140px] sm:max-w-[160px]" title={item.uri ?? item.name}>
                      {item.name}
                    </span>

                    <span className="text-neutral-500 font-mono truncate max-w-full">
                      {item.source === 'uri'
                        ? item.mimeType
                        : `${item.mimeType}${item.decodedBytes ? ` · ${formatBytes(item.decodedBytes)}` : ''}`}
                    </span>

                    {(item.type === 'image' || item.type === 'video') && (
                      <select
                        value={item.resolution ?? ''}
                        onChange={(e) =>
                          onUpdateGeminiMediaResolution(
                            item.id,
                            e.target.value as GeminiImageResolution | GeminiVideoResolution
                          )
                        }
                        aria-label={`Resolution for ${item.name}`}
                        className="bg-[#161616] border border-neutral-700 rounded px-1.5 py-0.5 text-[18px] font-mono text-neutral-200 focus:outline-none"
                      >
                        <option value="">res: default</option>
                        <option value="low">low</option>
                        <option value="medium">medium</option>
                        <option value="high">high</option>
                        {item.type === 'image' && <option value="ultra_high">ultra_high</option>}
                      </select>
                    )}

                    <button
                      type="button"
                      onClick={() => onRemoveGeminiMedia(item.id)}
                      aria-label={`Remove ${item.name}`}
                      className="text-neutral-500 hover:text-white transition-colors shrink-0 ml-auto"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Optional https:// media URI bar (gemini-decision-1) */}
          {modelAdapter.supportsGeminiMedia && showGeminiUriBar && (
            <div className="px-3 sm:px-4 pb-3 pt-2 border-t border-neutral-800/80 flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2">
              <input
                type="url"
                value={geminiUriInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setGeminiUriInput(val);
                  const guessed = inferTypeFromUrl(val);
                  if (guessed) {
                    setGeminiUriType(guessed);
                    setGeminiUriMime(inferMimeFromUrl(val, guessed));
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddGeminiUri();
                  }
                }}
                placeholder="https://... (audio, image, video, or PDF)"
                className="w-full sm:flex-1 sm:min-w-[200px] min-w-0 rounded-lg bg-[#111111] border border-neutral-800 focus:border-neutral-600 px-3 py-1.5 text-[18px] font-mono text-white placeholder:text-neutral-600 focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={geminiUriType}
                  onChange={(e) => {
                    const nextType = e.target.value as GeminiMediaType;
                    setGeminiUriType(nextType);
                    setGeminiUriMime(inferMimeFromUrl(geminiUriInput, nextType));
                  }}
                  aria-label="Media type"
                  className="rounded-lg bg-[#111111] border border-neutral-800 focus:border-neutral-600 px-2.5 py-1.5 text-[18px] font-mono text-neutral-200 focus:outline-none"
                >
                  <option value="audio">audio</option>
                  <option value="image">image</option>
                  <option value="video">video</option>
                  <option value="document">document</option>
                </select>
                <input
                  type="text"
                  value={geminiUriType === 'document' ? 'application/pdf' : geminiUriMime}
                  disabled={geminiUriType === 'document'}
                  onChange={(e) => setGeminiUriMime(e.target.value)}
                  placeholder="mime_type"
                  aria-label="Media MIME type"
                  className="flex-1 min-w-[120px] sm:w-44 sm:flex-none rounded-lg bg-[#111111] border border-neutral-800 focus:border-neutral-600 px-2.5 py-1.5 text-[18px] font-mono text-neutral-200 disabled:opacity-60 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddGeminiUri}
                  className="rounded-lg bg-white text-black hover:bg-neutral-200 px-3.5 py-1.5 text-[18px] font-semibold transition-colors shrink-0"
                >
                  Add
                </button>
              </div>
            </div>
          )}

          {/* Optional cache & safety parameters */}
          {modelAdapter.supportsOpenAIOptions && showOpenAIOptions && (
            <div className="px-4 pb-3 pt-1 border-t border-neutral-800/80 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={openAIOptions.promptCacheKey}
                onChange={(e) =>
                  onOpenAIOptionsChange({ ...openAIOptions, promptCacheKey: e.target.value })
                }
                placeholder="prompt_cache_key (optional)"
                className="rounded-lg bg-[#111111] border border-neutral-800 focus:border-neutral-600 px-3 py-1.5 text-[18px] font-mono text-white placeholder:text-neutral-600 focus:outline-none"
              />
              <input
                type="text"
                value={openAIOptions.safetyIdentifier}
                onChange={(e) =>
                  onOpenAIOptionsChange({ ...openAIOptions, safetyIdentifier: e.target.value })
                }
                placeholder="safety_identifier (optional)"
                className="rounded-lg bg-[#111111] border border-neutral-800 focus:border-neutral-600 px-3 py-1.5 text-[18px] font-mono text-white placeholder:text-neutral-600 focus:outline-none"
              />
              <select
                value={openAIOptions.promptCacheMode}
                onChange={(e) =>
                  onOpenAIOptionsChange({
                    ...openAIOptions,
                    promptCacheMode: e.target.value as OpenAIRequestOptions['promptCacheMode'],
                  })
                }
                aria-label="Prompt cache mode"
                className="rounded-lg bg-[#111111] border border-neutral-800 focus:border-neutral-600 px-3 py-1.5 text-[18px] font-mono text-neutral-200 focus:outline-none"
              >
                <option value="">cache mode: none</option>
                <option value="implicit">cache mode: implicit</option>
                <option value="explicit">cache mode: explicit</option>
              </select>
              <select
                value={openAIOptions.promptCacheTtl}
                onChange={(e) =>
                  onOpenAIOptionsChange({
                    ...openAIOptions,
                    promptCacheTtl: e.target.value as OpenAIRequestOptions['promptCacheTtl'],
                  })
                }
                aria-label="Prompt cache TTL"
                className="rounded-lg bg-[#111111] border border-neutral-800 focus:border-neutral-600 px-3 py-1.5 text-[18px] font-mono text-neutral-200 focus:outline-none"
              >
                <option value="">cache ttl: default</option>
                <option value="30m">cache ttl: 30m</option>
              </select>
            </div>
          )}

          {(mediaError || stateJsonError || dockErrors.length > 0) && (
            <div className="px-4 pb-2 text-[18px] font-mono text-neutral-300 space-y-0.5">
              {mediaError && <div>{mediaError}</div>}
              {stateJsonError && <div>Invalid JSON: {stateJsonError}</div>}
              {dockErrors
                .filter((msg) => !(stateJsonError && msg.includes('JSON is invalid:')))
                .map((msg) => (
                  <div key={msg}>{msg}</div>
                ))}
            </div>
          )}

          {/* Dock bottom action row */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 sm:px-3.5 pb-2.5 sm:pb-3 pt-1">
            <div className="flex items-center gap-1 sm:gap-2">
              {modelAdapter.supportsAudio && (
                <>
                  <input
                    ref={audioInputRef}
                    type="file"
                    accept="audio/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void ingestAudioFiles(e.target.files);
                        e.target.value = '';
                      }
                    }}
                  />

                  <button
                    type="button"
                    onClick={() => audioInputRef.current?.click()}
                    disabled={audioClips.length >= MAX_AUDIO_CLIPS}
                    title={`Attach audio clip (${audioClips.length}/${MAX_AUDIO_CLIPS})`}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-800 disabled:opacity-30 transition-colors"
                  >
                    <Plus className="w-5 h-5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void toggleRecording('clef')}
                    disabled={!isRecording && audioClips.length >= MAX_AUDIO_CLIPS}
                    title={isRecording ? 'Stop audio recording' : 'Record audio clip'}
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                      isRecording
                        ? 'bg-white text-black'
                        : 'text-neutral-400 hover:text-white hover:bg-neutral-800 disabled:opacity-30'
                    }`}
                  >
                    {isRecording ? (
                      <Square className="w-4 h-4 fill-current" />
                    ) : (
                      <Mic className="w-5 h-5" />
                    )}
                  </button>
                </>
              )}

              {modelAdapter.supportsImages && (
                <>
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void ingestImageFiles(e.target.files);
                        e.target.value = '';
                      }
                    }}
                  />

                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    disabled={stateMode === 'json'}
                    title="Attach image (data:image/*)"
                    className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-800 disabled:opacity-30 transition-colors"
                  >
                    <ImageIcon className="w-5 h-5" />
                  </button>
                </>
              )}

              {modelAdapter.supportsGeminiMedia && (
                <>
                  <input
                    ref={geminiFileInputRef}
                    type="file"
                    accept="image/*,audio/*,video/*,application/pdf"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void ingestGeminiFiles(e.target.files);
                        e.target.value = '';
                      }
                    }}
                  />

                  <button
                    type="button"
                    onClick={() => geminiFileInputRef.current?.click()}
                    disabled={stateMode === 'json'}
                    title="Attach image, audio, video, or PDF"
                    className="w-9 h-9 rounded-full flex items-center justify-center text-neutral-400 hover:text-white hover:bg-neutral-800 disabled:opacity-30 transition-colors"
                  >
                    <Plus className="w-5 h-5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void toggleRecording('gemini')}
                    disabled={stateMode === 'json'}
                    title={isRecording ? 'Stop audio recording' : 'Record audio clip'}
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                      isRecording
                        ? 'bg-white text-black'
                        : 'text-neutral-400 hover:text-white hover:bg-neutral-800 disabled:opacity-30'
                    }`}
                  >
                    {isRecording ? (
                      <Square className="w-4 h-4 fill-current" />
                    ) : (
                      <Mic className="w-5 h-5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowGeminiUriBar((prev) => !prev)}
                    disabled={stateMode === 'json'}
                    title="Attach https:// media URL (audio, image, video, PDF)"
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                      showGeminiUriBar
                        ? 'bg-white text-black'
                        : 'text-neutral-400 hover:text-white hover:bg-neutral-800 disabled:opacity-30'
                    }`}
                  >
                    <Link2 className="w-5 h-5" />
                  </button>
                </>
              )}

              {modelAdapter.supportsOpenAIOptions && (
                <button
                  type="button"
                  onClick={() => setShowOpenAIOptions((prev) => !prev)}
                  title="Toggle prompt_cache_key, prompt_cache_options, safety_identifier"
                  className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                    showOpenAIOptions || hasActiveOpenAIOptions
                      ? 'bg-white text-black'
                      : 'text-neutral-400 hover:text-white hover:bg-neutral-800'
                  }`}
                >
                  <SlidersHorizontal className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => onStateModeChange(stateMode === 'text' ? 'json' : 'text')}
                title="Parse input as raw JSON instead of plain text"
                className={`px-2.5 py-1 rounded-md text-[18px] font-mono transition-colors ${
                  stateMode === 'json'
                    ? 'bg-white text-black font-semibold'
                    : 'text-neutral-500 hover:text-neutral-200'
                }`}
              >
                JSON
              </button>
            </div>

            {isExecuting ? (
              <button
                type="button"
                onClick={onAbort}
                className="ml-auto rounded-full bg-neutral-800 border border-neutral-600 text-white hover:bg-neutral-700 px-4 sm:px-5 py-1.5 text-[18px] font-semibold transition-colors whitespace-nowrap"
              >
                Stop
              </button>
            ) : (
              <button
                type="button"
                onClick={onExecute}
                disabled={Boolean(stateJsonError)}
                className="ml-auto rounded-full bg-white text-black hover:bg-neutral-200 disabled:opacity-35 disabled:pointer-events-none px-4 sm:px-5 py-1.5 text-[18px] font-semibold transition-colors whitespace-nowrap"
              >
                {questions.length > 1 ? 'Run decisions' : 'Run decision'}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
