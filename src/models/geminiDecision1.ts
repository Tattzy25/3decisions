import type {
  BuildPayloadResult,
  BuilderStateSnapshot,
  ChoiceCriterionDraft,
  DecisionModelAdapter,
  GeminiImageResolution,
  GeminiMediaItem,
  GeminiMediaType,
  GeminiVideoResolution,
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
  createQuestionDraft,
  createUid,
  escapeSingleQuotesForBash,
  estimateBase64Bytes,
  formatLegendLabel,
  normalizeUsage,
} from './shared';

export const GEMINI_QUESTION_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
export const GEMINI_MAX_CHOICE_KEY_LEN = 128;
export const GEMINI_MAX_SCORE_LEVELS = 255;
export const GEMINI_HTTPS_URI_REGEX = /^https:\/\/.+/;

export interface GeminiDecision1Payload {
  model: 'google/gemini-decision-1';
  input: {
    input: unknown;
    questions: Record<string, unknown>;
  };
}

function serializeMediaBlock(item: GeminiMediaItem, addDockError: (msg: string) => void): Record<string, unknown> {
  const mimeType = item.type === 'document' ? 'application/pdf' : item.mimeType.trim();
  if (!mimeType) {
    addDockError(`Media "${item.name}" is missing a mime_type.`);
  }

  const block: Record<string, unknown> = {
    type: item.type,
    mime_type: mimeType,
  };

  if (item.source === 'uri') {
    const uri = (item.uri ?? '').trim();
    if (!GEMINI_HTTPS_URI_REGEX.test(uri)) {
      addDockError(`Media "${item.name}" URI must start with https://`);
    }
    block.uri = uri;
  } else {
    const data = (item.data ?? '').trim();
    if (!data) {
      addDockError(`Media "${item.name}" is missing base64 data.`);
    }
    block.data = data;
  }

  if (item.type === 'image' && item.resolution) {
    if (
      item.resolution === 'low' ||
      item.resolution === 'medium' ||
      item.resolution === 'high' ||
      item.resolution === 'ultra_high'
    ) {
      block.resolution = item.resolution;
    }
  } else if (item.type === 'video' && item.resolution) {
    if (
      item.resolution === 'low' ||
      item.resolution === 'medium' ||
      item.resolution === 'high'
    ) {
      block.resolution = item.resolution;
    }
  }

  return block;
}

export function buildGeminiDecision1Payload(state: BuilderStateSnapshot): BuildPayloadResult {
  const { stateMode, stateInput, questions, geminiMedia } = state;
  const errors: string[] = [];
  const questionErrors: Record<string, string> = {};
  const dockErrors: string[] = [];

  const addDockError = (msg: string) => {
    errors.push(msg);
    dockErrors.push(msg);
  };

  let resolvedInput: unknown = stateInput;
  if (stateMode === 'json') {
    if (!stateInput.trim()) {
      addDockError('Input (JSON mode) is empty.');
      resolvedInput = '';
    } else {
      try {
        resolvedInput = JSON.parse(stateInput);
      } catch (err) {
        addDockError(`Input JSON is invalid: ${err instanceof Error ? err.message : 'parse error'}`);
        resolvedInput = stateInput;
      }
    }
  } else if (geminiMedia.length > 0) {
    const mediaBlocks = geminiMedia.map((m) => serializeMediaBlock(m, addDockError));
    const hasText = stateInput.length > 0;
    if (!hasText && mediaBlocks.length === 1) {
      resolvedInput = mediaBlocks[0];
    } else {
      const blocks: Array<Record<string, unknown>> = [];
      if (hasText) {
        blocks.push({ type: 'text', text: stateInput });
      }
      blocks.push(...mediaBlocks);
      resolvedInput = blocks;
    }
  } else if (stateInput.length === 0) {
    addDockError('Input text or at least one media item is required.');
  }

  const questionsMap: Record<string, unknown> = {};
  if (questions.length < 1) {
    errors.push('At least 1 decision is required.');
  }

  const seenIds = new Set<string>();
  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i];
    const key = q.id.trim() || `decision_${i + 1}`;
    const setQErr = (msg: string) => {
      errors.push(msg);
      if (!questionErrors[q.uid]) questionErrors[q.uid] = msg;
    };

    if (!GEMINI_QUESTION_ID_REGEX.test(key)) {
      setQErr("Decision ID may only use letters, digits, '_', '-' (max 64 chars).");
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
      if (q.noulUseCriteria && (q.noulTrueValue.trim().length > 0 || q.noulFalseValue.trim().length > 0)) {
        entry.criteria = {
          true_description: q.noulTrueValue,
          false_description: q.noulFalseValue,
        };
      }
      questionsMap[key] = entry;
    } else if (q.type === 'choice') {
      if (q.choiceCriteria.length < MIN_CHOICE_OPTIONS) {
        setQErr(`At least ${MIN_CHOICE_OPTIONS} choices are required.`);
      } else if (q.choiceCriteria.length > MAX_CHOICE_OPTIONS) {
        setQErr(`At most ${MAX_CHOICE_OPTIONS} choices are allowed.`);
      }
      const criteriaMap: Record<string, string> = {};
      const seenOptions = new Set<string>();
      let hasEmpty = false;
      for (const opt of q.choiceCriteria) {
        const optId = opt.optionId.trim();
        if (!optId) {
          hasEmpty = true;
          continue;
        }
        if (optId.length > GEMINI_MAX_CHOICE_KEY_LEN) {
          setQErr(`Choice label "${optId.slice(0, 24)}..." exceeds 128 characters.`);
        }
        if (seenOptions.has(optId)) {
          setQErr(`Duplicate option "${optId}".`);
        }
        seenOptions.add(optId);
        criteriaMap[optId] = opt.description.trim();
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
      } else if (q.scoreCriteria.length > GEMINI_MAX_SCORE_LEVELS) {
        setQErr(`At most ${GEMINI_MAX_SCORE_LEVELS} levels are allowed.`);
      }
      const levels: string[] = [];
      let hasEmpty = false;
      for (const lvl of q.scoreCriteria) {
        const label = lvl.label.trim();
        const desc = lvl.description.trim();
        if (!label) {
          hasEmpty = true;
          levels.push('');
          continue;
        }
        levels.push(desc ? `${label}: ${desc}` : label);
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

  const payload: GeminiDecision1Payload = {
    model: 'google/gemini-decision-1',
    input: {
      input: resolvedInput,
      questions: questionsMap,
    },
  };

  return {
    payload: payload as unknown as Record<string, unknown>,
    errors,
    questionErrors,
    dockErrors,
  };
}

export function buildGeminiDecision1Curl(
  payload: Record<string, unknown>,
  options?: { abbreviateBase64?: boolean }
): string {
  const effectivePayload = options?.abbreviateBase64
    ? abbreviateMediaForDisplay(payload)
    : payload;
  const formattedJson = JSON.stringify(effectivePayload, null, 2);
  const escaped = escapeSingleQuotesForBash(formattedJson);

  return [
    'curl https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/ai/run \\',
    '  -X POST \\',
    '  -H "Authorization: Bearer $CLOUDFLARE_AUTH_TOKEN" \\',
    '  -H "Content-Type: application/json" \\',
    '  --header "cf-aig-gateway-id: roasttid-way" \\',
    `  -d '${escaped}'`,
  ].join('\n');
}

function parseMediaBlock(raw: Record<string, unknown>, idx: number): GeminiMediaItem | null {
  const t = raw.type;
  if (t !== 'image' && t !== 'audio' && t !== 'video' && t !== 'document') {
    return null;
  }
  const type = t as GeminiMediaType;
  const mimeType =
    typeof raw.mime_type === 'string' && raw.mime_type.trim()
      ? raw.mime_type.trim()
      : type === 'document'
        ? 'application/pdf'
        : `${type}/octet-stream`;

  const hasUri = typeof raw.uri === 'string' && raw.uri.trim().length > 0;
  const hasData = typeof raw.data === 'string' && raw.data.trim().length > 0;

  let resolution: GeminiImageResolution | GeminiVideoResolution | undefined;
  if (
    type === 'image' &&
    (raw.resolution === 'low' ||
      raw.resolution === 'medium' ||
      raw.resolution === 'high' ||
      raw.resolution === 'ultra_high')
  ) {
    resolution = raw.resolution;
  } else if (
    type === 'video' &&
    (raw.resolution === 'low' || raw.resolution === 'medium' || raw.resolution === 'high')
  ) {
    resolution = raw.resolution;
  }

  if (hasUri) {
    const uri = (raw.uri as string).trim();
    const lastSeg = uri.split('/').pop()?.split('?')[0] || `${type}_${idx + 1}`;
    return {
      id: createUid(),
      type,
      source: 'uri',
      name: lastSeg,
      mimeType,
      uri,
      resolution,
      previewUrl: type === 'image' ? uri : undefined,
    };
  }

  const data = hasData ? (raw.data as string).trim() : '';
  return {
    id: createUid(),
    type,
    source: 'data',
    name: `${type}_${idx + 1}.${mimeType.split('/')[1]?.split('+')[0] || 'bin'}`,
    mimeType,
    data,
    decodedBytes: data ? estimateBase64Bytes(data) : 0,
    resolution,
    previewUrl: type === 'image' && data ? `data:${mimeType};base64,${data}` : undefined,
  };
}

export function importGeminiDecision1Payload(obj: Record<string, unknown>): ImportedBuilderState {
  const inner = (obj.input && typeof obj.input === 'object' && !Array.isArray(obj.input)
    ? obj.input
    : obj) as Record<string, unknown>;

  let stateMode: ValueMode = 'text';
  let stateInput = '';
  const geminiMedia: GeminiMediaItem[] = [];

  if (typeof inner.input === 'string') {
    stateMode = 'text';
    stateInput = inner.input;
  } else if (inner.input && typeof inner.input === 'object' && !Array.isArray(inner.input)) {
    const rec = inner.input as Record<string, unknown>;
    if (rec.type === 'text' && typeof rec.text === 'string') {
      stateMode = 'text';
      stateInput = rec.text;
    } else {
      const parsed = parseMediaBlock(rec, 0);
      if (parsed) {
        stateMode = 'text';
        stateInput = '';
        geminiMedia.push(parsed);
      } else {
        stateMode = 'json';
        stateInput = JSON.stringify(inner.input, null, 2);
      }
    }
  } else if (Array.isArray(inner.input)) {
    const textParts: string[] = [];
    let allRecognized = true;
    inner.input.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        allRecognized = false;
        return;
      }
      const rec = entry as Record<string, unknown>;
      if (rec.type === 'text' && typeof rec.text === 'string') {
        textParts.push(rec.text);
      } else {
        const parsed = parseMediaBlock(rec, idx);
        if (parsed) {
          geminiMedia.push(parsed);
        } else {
          allRecognized = false;
        }
      }
    });

    if (allRecognized && textParts.length <= 1) {
      stateMode = 'text';
      stateInput = textParts[0] ?? '';
    } else {
      stateMode = 'json';
      stateInput = JSON.stringify(inner.input, null, 2);
      geminiMedia.length = 0;
    }
  }

  const questions: QuestionDraft[] = [];
  if (inner.questions && typeof inner.questions === 'object' && !Array.isArray(inner.questions)) {
    for (const [qId, qVal] of Object.entries(inner.questions as Record<string, unknown>)) {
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
        if (typeof c.true_description === 'string' || typeof c.false_description === 'string') {
          noulUseCriteria = true;
          noulTrueValue = typeof c.true_description === 'string' ? c.true_description : '';
          noulFalseValue = typeof c.false_description === 'string' ? c.false_description : '';
        }
      }

      const choiceCriteria: ChoiceCriterionDraft[] = [];
      if (qType === 'choice' && qRec.criteria && typeof qRec.criteria === 'object' && !Array.isArray(qRec.criteria)) {
        for (const [optKey, optVal] of Object.entries(qRec.criteria as Record<string, unknown>)) {
          choiceCriteria.push({
            uid: createUid(),
            optionId: optKey,
            description: typeof optVal === 'string' ? optVal : '',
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

  return {
    model: 'google/gemini-decision-1',
    stateMode,
    stateInput,
    questions: questions.length > 0 ? questions : [createQuestionDraft('choice', [])],
    audioClips: [],
    audioWireFormat: 'data_url',
    imageAttachments: [],
    geminiMedia,
    openAIOptions: { ...EMPTY_OPENAI_OPTIONS },
  };
}

export function parseGeminiDecision1Response(
  candidate: Record<string, unknown>
): NormalizedDecisionResult | null {
  if (!candidate.answers || typeof candidate.answers !== 'object' || Array.isArray(candidate.answers)) {
    return null;
  }

  const rawUsage =
    candidate.usage && typeof candidate.usage === 'object' && !Array.isArray(candidate.usage)
      ? (candidate.usage as Record<string, unknown>)
      : null;

  const looksLikeGemini =
    candidate.model === 'google/gemini-decision-1' ||
    typeof rawUsage?.total_input_tokens === 'number' ||
    Array.isArray(rawUsage?.input_tokens_by_modality);

  if (!looksLikeGemini) {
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
    model: typeof candidate.model === 'string' ? candidate.model : 'google/gemini-decision-1',
    answers: normalized,
    usage: normalizeUsage(candidate.usage),
  };
}

export const geminiDecision1Model: DecisionModelAdapter = {
  id: 'google/gemini-decision-1',
  label: 'gemini-decision-1',
  displayModelName: 'google/gemini-decision-1',
  apiRoute: '/api/gemini-decision-1',
  endpointDisplay: 'POST /ai/run (google/gemini-decision-1)',
  binaryTypeLabel: 'Noul',
  maxQuestions: Infinity,
  maxScoreLevels: GEMINI_MAX_SCORE_LEVELS,
  supportsJsonInstructions: true,
  supportsNoulCriteria: true,
  supportsAudio: false,
  supportsImages: false,
  supportsGeminiMedia: true,
  supportsOpenAIOptions: false,
  jsonInputPlaceholder:
    '[\n  { "type": "text", "text": "..." },\n  { "type": "audio", "uri": "https://...", "mime_type": "audio/wav" }\n]',
  matchesPayload: (obj) =>
    obj.model === 'google/gemini-decision-1' ||
    Boolean(
      obj.input &&
        typeof obj.input === 'object' &&
        !Array.isArray(obj.input) &&
        (obj.input as Record<string, unknown>).questions &&
        typeof (obj.input as Record<string, unknown>).questions === 'object' &&
        !Array.isArray((obj.input as Record<string, unknown>).questions)
    ),
  buildPayload: buildGeminiDecision1Payload,
  buildCurl: buildGeminiDecision1Curl,
  hasEmbeddedMedia: (payload) => {
    const inner = payload.input as Record<string, unknown> | undefined;
    if (!inner || !inner.input) return false;
    const raw = JSON.stringify(inner.input);
    return raw.includes('"data":"');
  },
  importPayload: importGeminiDecision1Payload,
  parseResult: parseGeminiDecision1Response,
};
