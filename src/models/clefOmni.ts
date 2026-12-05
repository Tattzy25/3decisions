import type {
  AudioClipItem,
  AudioWireFormat,
  BuildPayloadResult,
  BuilderStateSnapshot,
  ChoiceCriterionDraft,
  DecisionModelAdapter,
  ImportedBuilderState,
  NormalizedDecisionAnswer,
  NormalizedDecisionResult,
  QuestionDraft,
  QuestionType,
  ScoreLevelDraft,
  ValueMode,
} from '../types/decisions';
import {
  EMPTY_OPENAI_OPTIONS,
  MAX_CHOICE_OPTIONS,
  MIN_CHOICE_OPTIONS,
  MIN_SCORE_LEVELS,
  abbreviateMediaForDisplay,
  base64ToObjectUrl,
  createQuestionDraft,
  createUid,
  escapeSingleQuotesForBash,
  estimateBase64Bytes,
  formatBytes,
  formatLegendLabel,
  normalizeUsage,
} from './shared';

export const CLEF_QUESTION_ID_REGEX = /^[A-Za-z0-9_.-]{1,100}$/;
export const MAX_CLEF_QUESTIONS = 64;
export const MAX_AUDIO_CLIPS = 4;
export const MAX_AUDIO_CLIP_BYTES = 8 * 1024 * 1024;
export const MAX_AUDIO_TOTAL_BYTES = 16 * 1024 * 1024;
export const MAX_AUDIO_DURATION_SEC = 300;
export const MAX_CLEF_SCORE_LEVELS = 10;

export interface ClefOmniPayload {
  model: 'clef-omni';
  state: unknown;
  questions: Record<string, unknown>;
  audio?: Array<string | { content_type: string; base64: string }>;
}

function tryParseJsonIfStructured(raw: string): unknown {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return raw;
    }
  }
  return raw;
}

export function buildClefOmniPayload(state: BuilderStateSnapshot): BuildPayloadResult {
  const { stateMode, stateInput, questions, audioClips, audioWireFormat } = state;
  const errors: string[] = [];
  const questionErrors: Record<string, string> = {};
  const dockErrors: string[] = [];

  let resolvedState: unknown = stateInput;
  if (stateMode === 'json') {
    if (!stateInput.trim()) {
      const msg = 'State (JSON mode) is empty.';
      errors.push(msg);
      dockErrors.push(msg);
      resolvedState = {};
    } else {
      try {
        resolvedState = JSON.parse(stateInput);
      } catch (err) {
        const msg = `State JSON is invalid: ${err instanceof Error ? err.message : 'parse error'}`;
        errors.push(msg);
        dockErrors.push(msg);
        resolvedState = stateInput;
      }
    }
  }

  const questionsMap: Record<string, unknown> = {};
  if (questions.length < 1) {
    errors.push('At least 1 decision is required.');
  } else if (questions.length > MAX_CLEF_QUESTIONS) {
    errors.push(`Maximum ${MAX_CLEF_QUESTIONS} decisions allowed for clef-omni.`);
  }

  const seenIds = new Set<string>();
  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i];
    const key = q.id.trim() || `decision_${i + 1}`;
    const setQErr = (msg: string) => {
      errors.push(msg);
      if (!questionErrors[q.uid]) questionErrors[q.uid] = msg;
    };

    if (!CLEF_QUESTION_ID_REGEX.test(key)) {
      setQErr("Decision ID may only use letters, digits, '_', '.', '-' (max 100 chars).");
    } else if (seenIds.has(key)) {
      setQErr(`Duplicate decision ID "${key}".`);
    }
    seenIds.add(key);

    let parsedInstructions: unknown = q.instructions;
    if (q.instructionsMode === 'json') {
      try {
        parsedInstructions = JSON.parse(q.instructions);
      } catch (err) {
        setQErr(`Invalid JSON in instructions (${err instanceof Error ? err.message : 'parse error'}).`);
      }
    } else if (q.instructions.trim().length === 0) {
      setQErr('Instructions are required.');
    }

    if (q.type === 'noul') {
      const entry: Record<string, unknown> = {
        type: 'noul',
        instructions: parsedInstructions,
      };
      if (q.noulUseCriteria) {
        const criteriaObj: Record<string, unknown> = {};
        if (q.noulTrueValue.trim().length > 0) {
          criteriaObj.true = tryParseJsonIfStructured(q.noulTrueValue);
        }
        if (q.noulFalseValue.trim().length > 0) {
          criteriaObj.false = tryParseJsonIfStructured(q.noulFalseValue);
        }
        if (Object.keys(criteriaObj).length > 0) {
          entry.criteria = criteriaObj;
        }
      }
      questionsMap[key] = entry;
    } else if (q.type === 'choice') {
      if (q.choiceCriteria.length < MIN_CHOICE_OPTIONS) {
        setQErr(`At least ${MIN_CHOICE_OPTIONS} choices are required.`);
      } else if (q.choiceCriteria.length > MAX_CHOICE_OPTIONS) {
        setQErr(`At most ${MAX_CHOICE_OPTIONS} choices are allowed.`);
      }
      const criteriaMap: Record<string, unknown> = {};
      const seenOptions = new Set<string>();
      let hasEmpty = false;
      for (const opt of q.choiceCriteria) {
        const optId = opt.optionId.trim();
        if (!optId) {
          hasEmpty = true;
          continue;
        }
        if (seenOptions.has(optId)) {
          setQErr(`Duplicate option "${optId}".`);
        }
        seenOptions.add(optId);
        const desc = opt.description.trim();
        criteriaMap[optId] = desc.length > 0 ? tryParseJsonIfStructured(desc) : null;
      }
      if (hasEmpty) {
        setQErr('All choices must have non-empty labels.');
      }
      questionsMap[key] = {
        type: 'choice',
        instructions: parsedInstructions,
        criteria: criteriaMap,
      };
    } else {
      if (q.scoreCriteria.length < MIN_SCORE_LEVELS) {
        setQErr(`At least ${MIN_SCORE_LEVELS} levels are required.`);
      } else if (q.scoreCriteria.length > MAX_CLEF_SCORE_LEVELS) {
        setQErr(`At most ${MAX_CLEF_SCORE_LEVELS} levels are allowed for clef-omni.`);
      }
      const levels: unknown[] = [];
      let hasEmpty = false;
      for (const lvl of q.scoreCriteria) {
        const label = lvl.label.trim();
        const desc = lvl.description.trim();
        if (!label) {
          hasEmpty = true;
          levels.push('');
          continue;
        }
        if (!desc) {
          levels.push(tryParseJsonIfStructured(label));
        } else {
          levels.push(`${label}: ${desc}`);
        }
      }
      if (hasEmpty) {
        setQErr('All levels must have non-empty labels.');
      }
      questionsMap[key] = {
        type: 'score',
        instructions: parsedInstructions,
        criteria: levels,
      };
    }
  }

  const payload: ClefOmniPayload = {
    model: 'clef-omni',
    state: resolvedState,
    questions: questionsMap,
  };

  if (audioClips.length > 0) {
    if (audioClips.length > MAX_AUDIO_CLIPS) {
      const msg = `Maximum ${MAX_AUDIO_CLIPS} audio clips allowed.`;
      errors.push(msg);
      dockErrors.push(msg);
    }
    let totalBytes = 0;
    for (const clip of audioClips) {
      totalBytes += clip.decodedBytes;
      if (clip.decodedBytes > MAX_AUDIO_CLIP_BYTES) {
        const msg = `Audio "${clip.name}" exceeds 8 MiB limit (${formatBytes(clip.decodedBytes)}).`;
        errors.push(msg);
        dockErrors.push(msg);
      }
      if (clip.durationSec !== null && clip.durationSec > MAX_AUDIO_DURATION_SEC) {
        const msg = `Audio "${clip.name}" exceeds 300s limit (${clip.durationSec.toFixed(1)}s).`;
        errors.push(msg);
        dockErrors.push(msg);
      }
    }
    if (totalBytes > MAX_AUDIO_TOTAL_BYTES) {
      const msg = `Combined audio exceeds 16 MiB limit (${formatBytes(totalBytes)}).`;
      errors.push(msg);
      dockErrors.push(msg);
    }

    payload.audio = audioClips.map((clip) =>
      audioWireFormat === 'data_url'
        ? `data:${clip.contentType};base64,${clip.base64}`
        : { content_type: clip.contentType, base64: clip.base64 }
    );
  }

  return {
    payload: payload as unknown as Record<string, unknown>,
    errors,
    questionErrors,
    dockErrors,
  };
}

export function buildClefOmniCurl(
  payload: Record<string, unknown>,
  options?: { abbreviateBase64?: boolean }
): string {
  const effectivePayload = options?.abbreviateBase64
    ? abbreviateMediaForDisplay(payload)
    : payload;
  const formattedJson = JSON.stringify(effectivePayload, null, 2);
  const escaped = escapeSingleQuotesForBash(formattedJson);

  return [
    'curl https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/ai/run/@cf/cloudflare/clef-omni \\',
    '  -X POST \\',
    '  -H "Authorization: Bearer $CLOUDFLARE_AUTH_TOKEN" \\',
    '  -H "Content-Type: application/json" \\',
    '  --header "cf-aig-gateway-id: roasttid-way" \\',
    `  -d '${escaped}'`,
  ].join('\n');
}

export function importClefOmniPayload(obj: Record<string, unknown>): ImportedBuilderState {
  let stateMode: ValueMode = 'text';
  let stateInput = '';
  if (typeof obj.state === 'string') {
    stateMode = 'text';
    stateInput = obj.state;
  } else if (obj.state !== undefined) {
    stateMode = 'json';
    stateInput = JSON.stringify(obj.state, null, 2);
  }

  const questions: QuestionDraft[] = [];
  if (obj.questions && typeof obj.questions === 'object' && !Array.isArray(obj.questions)) {
    for (const [qId, qVal] of Object.entries(obj.questions as Record<string, unknown>)) {
      if (!qVal || typeof qVal !== 'object' || Array.isArray(qVal)) continue;
      const qRec = qVal as Record<string, unknown>;
      const qType: QuestionType =
        qRec.type === 'choice' || qRec.type === 'score' || qRec.type === 'noul'
          ? qRec.type
          : 'choice';

      const instructionsMode: ValueMode = typeof qRec.instructions === 'string' ? 'text' : 'json';
      const instructions =
        typeof qRec.instructions === 'string'
          ? qRec.instructions
          : JSON.stringify(qRec.instructions ?? '', null, 2);

      let noulUseCriteria = false;
      let noulTrueValue = '';
      let noulFalseValue = '';

      if (qType === 'noul' && qRec.criteria && typeof qRec.criteria === 'object' && !Array.isArray(qRec.criteria)) {
        const c = qRec.criteria as Record<string, unknown>;
        if (c.true !== undefined || c.false !== undefined) {
          noulUseCriteria = true;
          if (c.true !== undefined) {
            noulTrueValue = typeof c.true === 'string' ? c.true : JSON.stringify(c.true);
          }
          if (c.false !== undefined) {
            noulFalseValue = typeof c.false === 'string' ? c.false : JSON.stringify(c.false);
          }
        }
      }

      const choiceCriteria: ChoiceCriterionDraft[] = [];
      if (qType === 'choice' && qRec.criteria && typeof qRec.criteria === 'object' && !Array.isArray(qRec.criteria)) {
        for (const [optKey, optVal] of Object.entries(qRec.criteria as Record<string, unknown>)) {
          const desc =
            optVal === null || optVal === undefined
              ? ''
              : typeof optVal === 'string'
                ? optVal
                : JSON.stringify(optVal);
          choiceCriteria.push({
            uid: createUid(),
            optionId: optKey,
            description: desc,
          });
        }
      }
      if (choiceCriteria.length === 0) {
        choiceCriteria.push(
          { uid: createUid(), optionId: '', description: '' },
          { uid: createUid(), optionId: '', description: '' }
        );
      }

      const scoreCriteria: ScoreLevelDraft[] = [];
      if (qType === 'score' && Array.isArray(qRec.criteria)) {
        for (const lvl of qRec.criteria) {
          if (typeof lvl === 'string') {
            const sepIdx = lvl.indexOf(': ');
            if (sepIdx > 0 && sepIdx < 60) {
              scoreCriteria.push({
                uid: createUid(),
                label: lvl.slice(0, sepIdx),
                description: lvl.slice(sepIdx + 2),
              });
            } else {
              scoreCriteria.push({ uid: createUid(), label: lvl, description: '' });
            }
          } else {
            scoreCriteria.push({ uid: createUid(), label: JSON.stringify(lvl), description: '' });
          }
        }
      }
      if (scoreCriteria.length === 0) {
        scoreCriteria.push(
          { uid: createUid(), label: '', description: '' },
          { uid: createUid(), label: '', description: '' }
        );
      }

      questions.push({
        uid: createUid(),
        id: qId,
        type: qType,
        instructionsMode,
        instructions,
        noulUseCriteria,
        noulTrueValue,
        noulFalseValue,
        choiceCriteria,
        scoreCriteria,
      });
    }
  }

  let audioWireFormat: AudioWireFormat = 'data_url';
  const audioClips: AudioClipItem[] = [];
  if (Array.isArray(obj.audio)) {
    obj.audio.forEach((entry, idx) => {
      if (typeof entry === 'string') {
        const match = /^data:(audio\/[^;]+);base64,(.+)$/i.exec(entry.trim());
        if (match) {
          audioWireFormat = 'data_url';
          const contentType = match[1];
          const base64 = match[2];
          audioClips.push({
            id: createUid(),
            name: `audio_${idx + 1}.${contentType.split('/')[1]?.split('+')[0] || 'bin'}`,
            contentType,
            base64,
            decodedBytes: estimateBase64Bytes(base64),
            durationSec: null,
            objectUrl: base64ToObjectUrl(base64, contentType),
          });
        }
      } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const rec = entry as Record<string, unknown>;
        if (typeof rec.content_type === 'string' && typeof rec.base64 === 'string') {
          audioWireFormat = 'base64_object';
          audioClips.push({
            id: createUid(),
            name: `audio_${idx + 1}.${rec.content_type.split('/')[1]?.split('+')[0] || 'bin'}`,
            contentType: rec.content_type,
            base64: rec.base64,
            decodedBytes: estimateBase64Bytes(rec.base64),
            durationSec: null,
            objectUrl: base64ToObjectUrl(rec.base64, rec.content_type),
          });
        }
      }
    });
  }

  return {
    model: 'clef-omni',
    stateMode,
    stateInput,
    questions: questions.length > 0 ? questions : [createQuestionDraft('choice', [])],
    audioClips,
    audioWireFormat,
    imageAttachments: [],
    geminiMedia: [],
    openAIOptions: { ...EMPTY_OPENAI_OPTIONS },
  };
}

export function parseClefOmniResponse(
  candidate: Record<string, unknown>
): NormalizedDecisionResult | null {
  if (!candidate.answers || typeof candidate.answers !== 'object' || Array.isArray(candidate.answers)) {
    return null;
  }

  const normalized: NormalizedDecisionAnswer[] = [];
  for (const [qId, rawAns] of Object.entries(candidate.answers as Record<string, unknown>)) {
    if (!rawAns || typeof rawAns !== 'object' || Array.isArray(rawAns)) continue;
    const a = rawAns as Record<string, unknown>;

    if (a.type === 'noul' && typeof a.noul === 'number') {
      normalized.push({
        id: qId,
        kind: 'binary',
        rawType: 'noul',
        probability: a.noul,
        confidence: typeof a.confidence === 'number' ? a.confidence : undefined,
      });
    } else if (a.type === 'choice') {
      const rawProbs =
        a.probabilities && typeof a.probabilities === 'object' && !Array.isArray(a.probabilities)
          ? (a.probabilities as Record<string, unknown>)
          : {};
      const probs = Object.entries(rawProbs).map(([optId, prob]) => ({
        label: optId,
        probability: typeof prob === 'number' ? prob : 0,
      }));
      normalized.push({
        id: qId,
        kind: 'choice',
        choice: String(a.choice ?? ''),
        confidence: typeof a.confidence === 'number' ? a.confidence : 0,
        probabilities: probs,
      });
    } else if (a.type === 'score') {
      const legend =
        a.legend && typeof a.legend === 'object' && !Array.isArray(a.legend)
          ? (a.legend as Record<string, unknown>)
          : {};
      const rawProbs =
        a.probabilities && typeof a.probabilities === 'object' && !Array.isArray(a.probabilities)
          ? (a.probabilities as Record<string, unknown>)
          : {};
      const probs = Object.entries(legend)
        .sort((x, y) => Number(x[0]) - Number(y[0]))
        .map(([lvlKey, desc]) => ({
          value: Number(lvlKey),
          label: formatLegendLabel(desc),
          probability: typeof rawProbs[lvlKey] === 'number' ? (rawProbs[lvlKey] as number) : 0,
        }));
      normalized.push({
        id: qId,
        kind: 'score',
        score: typeof a.score === 'number' ? a.score : 0,
        confidence: typeof a.confidence === 'number' ? a.confidence : 0,
        probabilities: probs,
      });
    }
  }

  return {
    model: typeof candidate.model === 'string' ? candidate.model : 'clef-omni',
    answers: normalized,
    usage: normalizeUsage(candidate.usage),
  };
}

export const clefOmniModel: DecisionModelAdapter = {
  id: 'clef-omni',
  label: 'clef-omni',
  displayModelName: '@cf/cloudflare/clef-omni',
  apiRoute: '/api/clef-omni',
  endpointDisplay: 'POST /ai/run/@cf/cloudflare/clef-omni',
  binaryTypeLabel: 'Noul',
  maxQuestions: MAX_CLEF_QUESTIONS,
  maxScoreLevels: MAX_CLEF_SCORE_LEVELS,
  supportsJsonInstructions: true,
  supportsNoulCriteria: true,
  supportsAudio: true,
  supportsImages: false,
  supportsGeminiMedia: false,
  supportsOpenAIOptions: false,
  jsonInputPlaceholder: '{\n  "event": "...",\n  "data": {}\n}',
  matchesPayload: (obj) =>
    obj.model === 'clef-omni' ||
    (Boolean(obj.questions) && typeof obj.questions === 'object' && !Array.isArray(obj.questions)),
  buildPayload: buildClefOmniPayload,
  buildCurl: buildClefOmniCurl,
  hasEmbeddedMedia: (payload) => Array.isArray(payload.audio) && payload.audio.length > 0,
  importPayload: importClefOmniPayload,
  parseResult: parseClefOmniResponse,
};
