import type {
  DecisionModelAdapter,
  DecisionModelId,
  ExtractedResponseData,
  ImportedBuilderState,
} from '../types/decisions';
import { clefOmniModel } from './clefOmni';
import { geminiDecision1Model } from './geminiDecision1';
import { openaiDecisionsModel } from './openaiDecisions';

export const DECISION_MODELS: readonly DecisionModelAdapter[] = [
  clefOmniModel,
  openaiDecisionsModel,
  geminiDecision1Model,
];

const MODEL_MAP: Record<DecisionModelId, DecisionModelAdapter> = {
  'clef-omni': clefOmniModel,
  'openai/decisions': openaiDecisionsModel,
  'google/gemini-decision-1': geminiDecision1Model,
};

export function getDecisionModel(id: DecisionModelId): DecisionModelAdapter {
  return MODEL_MAP[id];
}

export function detectModelFromPayload(
  raw: Record<string, unknown>,
  currentModel: DecisionModelId
): DecisionModelId {
  for (const adapter of DECISION_MODELS) {
    if (adapter.matchesPayload(raw)) {
      return adapter.id;
    }
  }
  return currentModel;
}

export function importPayloadToBuilder(raw: unknown): {
  data: ImportedBuilderState | null;
  error: string | null;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { data: null, error: 'Root payload must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  for (const adapter of DECISION_MODELS) {
    if (adapter.matchesPayload(obj)) {
      return { data: adapter.importPayload(obj), error: null };
    }
  }
  return { data: clefOmniModel.importPayload(obj), error: null };
}

export function extractDecisionResponse(parsedBody: unknown): ExtractedResponseData {
  if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    return { result: null, cfSuccess: null, cfErrors: [], cfMessages: [] };
  }

  const env = parsedBody as Record<string, unknown>;
  const cfSuccess = typeof env.success === 'boolean' ? env.success : null;
  const cfErrors = Array.isArray(env.errors)
    ? (env.errors as Array<{ code?: number; message?: string; [key: string]: unknown }>)
    : [];
  const cfMessages = Array.isArray(env.messages)
    ? (env.messages as Array<{ code?: number; message?: string; [key: string]: unknown }>)
    : [];

  let candidate: Record<string, unknown> =
    env.result && typeof env.result === 'object' && !Array.isArray(env.result)
      ? (env.result as Record<string, unknown>)
      : env;

  if (
    !candidate.answers &&
    candidate.result &&
    typeof candidate.result === 'object' &&
    !Array.isArray(candidate.result)
  ) {
    candidate = candidate.result as Record<string, unknown>;
  }

  // Check more specific schemas before generic object-map clef-omni fallback
  const parseOrder: DecisionModelAdapter[] = [
    openaiDecisionsModel,
    geminiDecision1Model,
    clefOmniModel,
  ];

  for (const adapter of parseOrder) {
    const parsed = adapter.parseResult(candidate);
    if (parsed) {
      return { result: parsed, cfSuccess, cfErrors, cfMessages };
    }
  }

  return { result: null, cfSuccess, cfErrors, cfMessages };
}
