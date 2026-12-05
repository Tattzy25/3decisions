import type {
  NormalizedUsage,
  OpenAIRequestOptions,
  QuestionDraft,
  QuestionType,
} from '../types/decisions';

export const MIN_CHOICE_OPTIONS = 2;
export const MAX_CHOICE_OPTIONS = 255;
export const MIN_SCORE_LEVELS = 2;

export const EMPTY_OPENAI_OPTIONS: OpenAIRequestOptions = {
  promptCacheKey: '',
  promptCacheMode: '',
  promptCacheTtl: '',
  safetyIdentifier: '',
};

export function createUid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createQuestionDraft(type: QuestionType, existingIds: string[]): QuestionDraft {
  let index = 1;
  let candidate = `decision_${index}`;
  while (existingIds.includes(candidate)) {
    index += 1;
    candidate = `decision_${index}`;
  }

  return {
    uid: createUid(),
    id: candidate,
    type,
    instructionsMode: 'text',
    instructions: '',
    noulUseCriteria: false,
    noulTrueValue: '',
    noulFalseValue: '',
    choiceCriteria: [
      { uid: createUid(), optionId: '', description: '' },
      { uid: createUid(), optionId: '', description: '' },
    ],
    scoreCriteria: [
      { uid: createUid(), label: '', description: '' },
      { uid: createUid(), label: '', description: '' },
      { uid: createUid(), label: '', description: '' },
    ],
  };
}

export function escapeSingleQuotesForBash(input: string): string {
  return input.replace(/'/g, "'\\''");
}

function abbreviateDataUrl(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx !== -1 && dataUrl.length - commaIdx > 72) {
    const prefix = dataUrl.slice(0, commaIdx + 1);
    const b64 = dataUrl.slice(commaIdx + 1);
    return `${prefix}${b64.slice(0, 32)}...<${b64.length} base64 chars>...${b64.slice(-12)}`;
  }
  return dataUrl;
}

export function abbreviateMediaForDisplay(val: unknown): unknown {
  if (typeof val === 'string') {
    if (val.startsWith('data:audio/') || val.startsWith('data:image/')) {
      return abbreviateDataUrl(val);
    }
    return val;
  }
  if (Array.isArray(val)) {
    return val.map(abbreviateMediaForDisplay);
  }
  if (val && typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      if ((k === 'base64' || k === 'data') && typeof v === 'string' && v.length > 72) {
        out[k] = `${v.slice(0, 32)}...<${v.length} base64 chars>...${v.slice(-12)}`;
      } else {
        out[k] = abbreviateMediaForDisplay(v);
      }
    }
    return out;
  }
  return val;
}

export function estimateBase64Bytes(base64: string): number {
  const cleaned = base64.replace(/\s+/g, '');
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

export function base64ToObjectUrl(base64: string, contentType: string): string {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: contentType });
    return URL.createObjectURL(blob);
  } catch {
    return '';
  }
}

export function formatLegendLabel(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val === null || val === undefined) return '—';
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

export function normalizeUsage(rawUsage: unknown): NormalizedUsage | undefined {
  if (!rawUsage || typeof rawUsage !== 'object' || Array.isArray(rawUsage)) return undefined;
  const u = rawUsage as Record<string, unknown>;
  const inputTokens =
    typeof u.input_tokens === 'number'
      ? u.input_tokens
      : typeof u.total_input_tokens === 'number'
        ? u.total_input_tokens
        : 0;
  const outputTokens =
    typeof u.output_tokens === 'number'
      ? u.output_tokens
      : typeof u.total_output_tokens === 'number'
        ? u.total_output_tokens
        : 0;
  const totalTokens = typeof u.total_tokens === 'number' ? u.total_tokens : undefined;

  const inDetails =
    u.input_tokens_details && typeof u.input_tokens_details === 'object'
      ? (u.input_tokens_details as Record<string, unknown>)
      : null;
  const outDetails =
    u.output_tokens_details && typeof u.output_tokens_details === 'object'
      ? (u.output_tokens_details as Record<string, unknown>)
      : null;

  const inputTokensByModality = Array.isArray(u.input_tokens_by_modality)
    ? u.input_tokens_by_modality
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
        .filter((m) => typeof m.modality === 'string' && typeof m.tokens === 'number')
        .map((m) => ({ modality: m.modality as string, tokens: m.tokens as number }))
    : undefined;

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    cachedTokens: typeof inDetails?.cached_tokens === 'number' ? inDetails.cached_tokens : undefined,
    cacheWriteTokens:
      typeof inDetails?.cache_write_tokens === 'number' ? inDetails.cache_write_tokens : undefined,
    reasoningTokens:
      typeof outDetails?.reasoning_tokens === 'number' ? outDetails.reasoning_tokens : undefined,
    inputTokensByModality:
      inputTokensByModality && inputTokensByModality.length > 0
        ? inputTokensByModality
        : undefined,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null || Number.isNaN(seconds)) return '—';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds % 1) * 10);
  if (mins === 0) return `${secs}.${tenths}s`;
  return `${mins}m ${secs.toString().padStart(2, '0')}s`;
}
