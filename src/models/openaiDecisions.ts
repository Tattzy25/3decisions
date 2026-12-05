import type {
  BuildPayloadResult,
  BuilderStateSnapshot,
  ChoiceCriterionDraft,
  DecisionModelAdapter,
  ImageAttachmentItem,
  ImageDetailLevel,
  ImportedBuilderState,
  NormalizedDecisionAnswer,
  NormalizedDecisionResult,
  OpenAIRequestOptions,
  QuestionDraft,
  QuestionType,
  ScoreLevelDraft,
  ValueMode,
} from '../types/decisions';
import {
  MAX_CHOICE_OPTIONS,
  MIN_CHOICE_OPTIONS,
  MIN_SCORE_LEVELS,
  abbreviateMediaForDisplay,
  createQuestionDraft,
  createUid,
  escapeSingleQuotesForBash,
  estimateBase64Bytes,
  normalizeUsage,
} from './shared';

export const MAX_OPENAI_QUESTIONS = 200;

export interface OpenAIDecisionsPayload {
  model: 'openai/decisions';
  input: {
    input: unknown;
    questions: Array<Record<string, unknown>>;
    prompt_cache_key?: string;
    prompt_cache_options?: {
      mode?: 'implicit' | 'explicit';
      ttl?: '30m';
    };
    safety_identifier?: string;
  };
}

export function buildOpenAIDecisionsPayload(state: BuilderStateSnapshot): BuildPayloadResult {
  const { stateMode, stateInput, questions, imageAttachments, openAIOptions } = state;
  const errors: string[] = [];
  const questionErrors: Record<string, string> = {};
  const dockErrors: string[] = [];

  let resolvedInput: unknown = stateInput;
  if (stateMode === 'json') {
    if (!stateInput.trim()) {
      const msg = 'Input (JSON mode) is empty.';
      errors.push(msg);
      dockErrors.push(msg);
      resolvedInput = '';
    } else {
      try {
        resolvedInput = JSON.parse(stateInput);
      } catch (err) {
        const msg = `Input JSON is invalid: ${err instanceof Error ? err.message : 'parse error'}`;
        errors.push(msg);
        dockErrors.push(msg);
        resolvedInput = stateInput;
      }
    }
  } else if (imageAttachments.length > 0) {
    const contentBlocks: Array<Record<string, unknown>> = [];
    if (stateInput.length > 0) {
      contentBlocks.push({
        type: 'input_text',
        text: stateInput,
      });
    }
    for (const img of imageAttachments) {
      contentBlocks.push({
        type: 'input_image',
        image_url: img.dataUrl,
        detail: img.detail,
      });
    }
    resolvedInput = [
      {
        role: 'user',
        type: 'message',
        content: contentBlocks,
      },
    ];
  }

  if (questions.length < 1) {
    errors.push('At least 1 decision is required.');
  } else if (questions.length > MAX_OPENAI_QUESTIONS) {
    errors.push(`Maximum ${MAX_OPENAI_QUESTIONS} decisions allowed for openai/decisions.`);
  }

  const questionsArray: Array<Record<string, unknown>> = [];

  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i];
    const name = q.id.trim();
    const setQErr = (msg: string) => {
      errors.push(msg);
      if (!questionErrors[q.uid]) questionErrors[q.uid] = msg;
    };

    if (q.instructions.trim().length === 0) {
      setQErr('Instructions are required.');
    }

    if (q.type === 'noul') {
      const entry: Record<string, unknown> = {
        instructions: q.instructions,
        type: 'predicate',
      };
      if (name) entry.name = name;
      questionsArray.push(entry);
    } else if (q.type === 'choice') {
      if (q.choiceCriteria.length < MIN_CHOICE_OPTIONS) {
        setQErr(`At least ${MIN_CHOICE_OPTIONS} choices are required.`);
      } else if (q.choiceCriteria.length > MAX_CHOICE_OPTIONS) {
        setQErr(`At most ${MAX_CHOICE_OPTIONS} choices are allowed.`);
      }

      const choices: Array<{ value: string; description?: string }> = [];
      let hasEmpty = false;
      for (const opt of q.choiceCriteria) {
        const val = opt.optionId.trim();
        if (!val) {
          hasEmpty = true;
          continue;
        }
        const desc = opt.description.trim();
        const item: { value: string; description?: string } = { value: val };
        if (desc.length > 0) item.description = desc;
        choices.push(item);
      }
      if (hasEmpty) {
        setQErr('All choices must have non-empty labels.');
      }

      const entry: Record<string, unknown> = {
        instructions: q.instructions,
        type: 'choice',
        choices,
      };
      if (name) entry.name = name;
      questionsArray.push(entry);
    } else {
      if (q.scoreCriteria.length < MIN_SCORE_LEVELS) {
        setQErr(`At least ${MIN_SCORE_LEVELS} levels are required.`);
      }

      const levels: Array<{ label: string; description?: string }> = [];
      let hasEmpty = false;
      for (const lvl of q.scoreCriteria) {
        const label = lvl.label.trim();
        if (!label) {
          hasEmpty = true;
          continue;
        }
        const desc = lvl.description.trim();
        const item: { label: string; description?: string } = { label };
        if (desc.length > 0) item.description = desc;
        levels.push(item);
      }
      if (hasEmpty) {
        setQErr('All levels must have non-empty labels.');
      }

      const entry: Record<string, unknown> = {
        instructions: q.instructions,
        type: 'score',
        levels,
      };
      if (name) entry.name = name;
      questionsArray.push(entry);
    }
  }

  const innerInput: OpenAIDecisionsPayload['input'] = {
    input: resolvedInput,
    questions: questionsArray,
  };

  if (openAIOptions.promptCacheKey.trim()) {
    innerInput.prompt_cache_key = openAIOptions.promptCacheKey.trim();
  }

  const cacheOpts: { mode?: 'implicit' | 'explicit'; ttl?: '30m' } = {};
  if (openAIOptions.promptCacheMode) cacheOpts.mode = openAIOptions.promptCacheMode;
  if (openAIOptions.promptCacheTtl) cacheOpts.ttl = openAIOptions.promptCacheTtl;
  if (Object.keys(cacheOpts).length > 0) {
    innerInput.prompt_cache_options = cacheOpts;
  }

  if (openAIOptions.safetyIdentifier.trim()) {
    innerInput.safety_identifier = openAIOptions.safetyIdentifier.trim();
  }

  const payload: OpenAIDecisionsPayload = {
    model: 'openai/decisions',
    input: innerInput,
  };

  return {
    payload: payload as unknown as Record<string, unknown>,
    errors,
    questionErrors,
    dockErrors,
  };
}

export function buildOpenAIDecisionsCurl(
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

export function importOpenAIDecisionsPayload(obj: Record<string, unknown>): ImportedBuilderState {
  const inner = (obj.input && typeof obj.input === 'object' && !Array.isArray(obj.input)
    ? obj.input
    : obj) as Record<string, unknown>;

  let stateMode: ValueMode = 'text';
  let stateInput = '';
  const imageAttachments: ImageAttachmentItem[] = [];

  if (typeof inner.input === 'string') {
    stateMode = 'text';
    stateInput = inner.input;
  } else if (Array.isArray(inner.input)) {
    const singleMsg =
      inner.input.length === 1 &&
      inner.input[0] &&
      typeof inner.input[0] === 'object' &&
      (inner.input[0] as Record<string, unknown>).role === 'user' &&
      Array.isArray((inner.input[0] as Record<string, unknown>).content);

    if (singleMsg) {
      const blocks = (inner.input[0] as Record<string, unknown>).content as Array<
        Record<string, unknown>
      >;
      const textParts: string[] = [];
      let hasCacheBreakpoint = false;
      blocks.forEach((b, idx) => {
        if (b && typeof b === 'object') {
          if (b.prompt_cache_breakpoint) hasCacheBreakpoint = true;
          if (b.type === 'input_text' && typeof b.text === 'string') {
            textParts.push(b.text);
          } else if (b.type === 'input_image' && typeof b.image_url === 'string') {
            const match = /^data:(image\/[^;]+);base64,(.+)$/i.exec(b.image_url.trim());
            const contentType = match ? match[1] : 'image/png';
            const b64 = match ? match[2] : '';
            const detailVal = b.detail;
            const detail: ImageDetailLevel =
              detailVal === 'low' ||
              detailVal === 'high' ||
              detailVal === 'original' ||
              detailVal === 'auto'
                ? detailVal
                : 'auto';
            imageAttachments.push({
              id: createUid(),
              name: `image_${idx + 1}.${contentType.split('/')[1] || 'png'}`,
              contentType,
              dataUrl: b.image_url,
              decodedBytes: b64 ? estimateBase64Bytes(b64) : 0,
              detail,
            });
          }
        }
      });

      if (hasCacheBreakpoint) {
        stateMode = 'json';
        stateInput = JSON.stringify(inner.input, null, 2);
        imageAttachments.length = 0;
      } else {
        stateMode = 'text';
        stateInput = textParts.join('\n');
      }
    } else {
      stateMode = 'json';
      stateInput = JSON.stringify(inner.input, null, 2);
    }
  }

  const questions: QuestionDraft[] = [];
  if (Array.isArray(inner.questions)) {
    inner.questions.forEach((qVal, idx) => {
      if (!qVal || typeof qVal !== 'object' || Array.isArray(qVal)) return;
      const qRec = qVal as Record<string, unknown>;
      const qType: QuestionType =
        qRec.type === 'choice'
          ? 'choice'
          : qRec.type === 'score'
            ? 'score'
            : 'noul';

      const choiceCriteria: ChoiceCriterionDraft[] = [];
      if (qType === 'choice' && Array.isArray(qRec.choices)) {
        for (const c of qRec.choices) {
          if (c && typeof c === 'object') {
            const cRec = c as Record<string, unknown>;
            choiceCriteria.push({
              uid: createUid(),
              optionId: cRec.value !== undefined ? String(cRec.value) : '',
              description: typeof cRec.description === 'string' ? cRec.description : '',
            });
          }
        }
      }
      if (choiceCriteria.length === 0) {
        choiceCriteria.push(
          { uid: createUid(), optionId: '', description: '' },
          { uid: createUid(), optionId: '', description: '' }
        );
      }

      const scoreCriteria: ScoreLevelDraft[] = [];
      if (qType === 'score' && Array.isArray(qRec.levels)) {
        for (const l of qRec.levels) {
          if (l && typeof l === 'object') {
            const lRec = l as Record<string, unknown>;
            scoreCriteria.push({
              uid: createUid(),
              label: typeof lRec.label === 'string' ? lRec.label : '',
              description: typeof lRec.description === 'string' ? lRec.description : '',
            });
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
        id: typeof qRec.name === 'string' && qRec.name.trim() ? qRec.name : `decision_${idx + 1}`,
        type: qType,
        instructionsMode: 'text',
        instructions: typeof qRec.instructions === 'string' ? qRec.instructions : '',
        noulUseCriteria: false,
        noulTrueValue: '',
        noulFalseValue: '',
        choiceCriteria,
        scoreCriteria,
      });
    });
  }

  const rawCacheOpts =
    inner.prompt_cache_options &&
    typeof inner.prompt_cache_options === 'object' &&
    !Array.isArray(inner.prompt_cache_options)
      ? (inner.prompt_cache_options as Record<string, unknown>)
      : null;

  const openAIOptions: OpenAIRequestOptions = {
    promptCacheKey: typeof inner.prompt_cache_key === 'string' ? inner.prompt_cache_key : '',
    promptCacheMode:
      rawCacheOpts?.mode === 'implicit' || rawCacheOpts?.mode === 'explicit'
        ? rawCacheOpts.mode
        : '',
    promptCacheTtl: rawCacheOpts?.ttl === '30m' ? '30m' : '',
    safetyIdentifier: typeof inner.safety_identifier === 'string' ? inner.safety_identifier : '',
  };

  return {
    model: 'openai/decisions',
    stateMode,
    stateInput,
    questions: questions.length > 0 ? questions : [createQuestionDraft('choice', [])],
    audioClips: [],
    audioWireFormat: 'data_url',
    imageAttachments,
    geminiMedia: [],
    openAIOptions,
  };
}

export function parseOpenAIDecisionsResponse(
  candidate: Record<string, unknown>
): NormalizedDecisionResult | null {
  if (!Array.isArray(candidate.answers)) {
    return null;
  }

  const normalized: NormalizedDecisionAnswer[] = [];
  candidate.answers.forEach((rawAns, idx) => {
    if (!rawAns || typeof rawAns !== 'object' || Array.isArray(rawAns)) return;
    const a = rawAns as Record<string, unknown>;
    const id =
      typeof a.name === 'string' && a.name.trim().length > 0 ? a.name : `decision_${idx + 1}`;

    if (a.type === 'predicate' && typeof a.probability === 'number') {
      normalized.push({
        id,
        kind: 'binary',
        rawType: 'predicate',
        probability: a.probability,
      });
    } else if (a.type === 'choice') {
      const probs = Array.isArray(a.probabilities)
        ? a.probabilities
            .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
            .map((p) => ({
              label: String(p.value ?? ''),
              probability: typeof p.probability === 'number' ? p.probability : 0,
            }))
        : [];
      normalized.push({
        id,
        kind: 'choice',
        choice: String(a.choice ?? ''),
        confidence: typeof a.confidence === 'number' ? a.confidence : 0,
        probabilities: probs,
      });
    } else if (a.type === 'score') {
      const probs = Array.isArray(a.probabilities)
        ? a.probabilities
            .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
            .map((p, pIdx) => ({
              value: typeof p.value === 'number' ? p.value : pIdx,
              label: typeof p.label === 'string' ? p.label : String(p.value ?? pIdx),
              probability: typeof p.probability === 'number' ? p.probability : 0,
            }))
            .sort((x, y) => x.value - y.value)
        : [];
      normalized.push({
        id,
        kind: 'score',
        score: typeof a.score === 'number' ? a.score : 0,
        confidence: typeof a.confidence === 'number' ? a.confidence : 0,
        probabilities: probs,
      });
    } else if (a.type === 'refusal') {
      normalized.push({
        id,
        kind: 'refusal',
      });
    }
  });

  return {
    model: typeof candidate.model === 'string' ? candidate.model : 'openai/decisions',
    answers: normalized,
    usage: normalizeUsage(candidate.usage),
  };
}

export const openaiDecisionsModel: DecisionModelAdapter = {
  id: 'openai/decisions',
  label: 'openai/decisions',
  displayModelName: 'openai/decisions',
  apiRoute: '/api/openai-decisions',
  endpointDisplay: 'POST /ai/run (openai/decisions)',
  binaryTypeLabel: 'Predicate',
  maxQuestions: MAX_OPENAI_QUESTIONS,
  maxScoreLevels: Infinity,
  supportsJsonInstructions: false,
  supportsNoulCriteria: false,
  supportsAudio: false,
  supportsImages: true,
  supportsGeminiMedia: false,
  supportsOpenAIOptions: true,
  jsonInputPlaceholder: '[\n  { "role": "user", "type": "message", "content": "..." }\n]',
  matchesPayload: (obj) =>
    obj.model === 'openai/decisions' ||
    Boolean(
      obj.input &&
        typeof obj.input === 'object' &&
        !Array.isArray(obj.input) &&
        Array.isArray((obj.input as Record<string, unknown>).questions)
    ),
  buildPayload: buildOpenAIDecisionsPayload,
  buildCurl: buildOpenAIDecisionsCurl,
  hasEmbeddedMedia: (payload) => {
    const inner = payload.input as Record<string, unknown> | undefined;
    if (inner && Array.isArray(inner.input)) {
      return JSON.stringify(inner.input).includes('data:image/');
    }
    return false;
  },
  importPayload: importOpenAIDecisionsPayload,
  parseResult: parseOpenAIDecisionsResponse,
};
