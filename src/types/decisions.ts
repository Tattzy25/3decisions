export type DecisionModelId = 'clef-omni' | 'openai/decisions' | 'google/gemini-decision-1';
export type QuestionType = 'noul' | 'choice' | 'score';
export type ValueMode = 'text' | 'json';
export type AudioWireFormat = 'data_url' | 'base64_object';
export type ImageDetailLevel = 'auto' | 'low' | 'high' | 'original';

export type GeminiMediaType = 'image' | 'audio' | 'video' | 'document';
export type GeminiImageResolution = '' | 'low' | 'medium' | 'high' | 'ultra_high';
export type GeminiVideoResolution = '' | 'low' | 'medium' | 'high';

export interface AudioClipItem {
  id: string;
  name: string;
  contentType: string;
  base64: string;
  decodedBytes: number;
  durationSec: number | null;
  objectUrl: string;
}

export interface ImageAttachmentItem {
  id: string;
  name: string;
  contentType: string;
  dataUrl: string;
  decodedBytes: number;
  detail: ImageDetailLevel;
}

export interface GeminiMediaItem {
  id: string;
  type: GeminiMediaType;
  source: 'data' | 'uri';
  name: string;
  mimeType: string;
  data?: string;
  uri?: string;
  decodedBytes?: number;
  resolution?: GeminiImageResolution | GeminiVideoResolution;
  previewUrl?: string;
}

export interface OpenAIRequestOptions {
  promptCacheKey: string;
  promptCacheMode: '' | 'implicit' | 'explicit';
  promptCacheTtl: '' | '30m';
  safetyIdentifier: string;
}

export interface ChoiceCriterionDraft {
  uid: string;
  optionId: string;
  description: string;
}

export interface ScoreLevelDraft {
  uid: string;
  label: string;
  description: string;
}

export interface QuestionDraft {
  uid: string;
  id: string;
  type: QuestionType;
  instructionsMode: ValueMode;
  instructions: string;
  noulUseCriteria: boolean;
  noulTrueValue: string;
  noulFalseValue: string;
  choiceCriteria: ChoiceCriterionDraft[];
  scoreCriteria: ScoreLevelDraft[];
}

export interface NormalizedBinaryAnswer {
  id: string;
  kind: 'binary';
  rawType: 'noul' | 'predicate';
  probability: number;
  confidence?: number;
}

export interface NormalizedChoiceAnswer {
  id: string;
  kind: 'choice';
  choice: string;
  confidence: number;
  probabilities: Array<{ label: string; probability: number }>;
}

export interface NormalizedScoreAnswer {
  id: string;
  kind: 'score';
  score: number;
  confidence: number;
  probabilities: Array<{ value: number; label: string; probability: number }>;
}

export interface NormalizedRefusalAnswer {
  id: string;
  kind: 'refusal';
}

export type NormalizedDecisionAnswer =
  | NormalizedBinaryAnswer
  | NormalizedChoiceAnswer
  | NormalizedScoreAnswer
  | NormalizedRefusalAnswer;

export interface NormalizedUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens?: number;
  cachedTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  inputTokensByModality?: Array<{ modality: string; tokens: number }>;
}

export interface NormalizedDecisionResult {
  model: string;
  answers: NormalizedDecisionAnswer[];
  usage?: NormalizedUsage;
}

export interface ProxyResponse {
  error: string | null;
  missing?: string[];
  httpStatus: number | null;
  curlExitCode: number | null;
  curlStderr: string | null;
  durationMs: number;
  sizeDownload?: number | null;
  contentType?: string | null;
  rawBody: string | null;
  parsedBody: unknown;
}

export interface BuildPayloadResult {
  payload: Record<string, unknown>;
  errors: string[];
  questionErrors: Record<string, string>;
  dockErrors: string[];
}

export interface BuilderStateSnapshot {
  stateMode: ValueMode;
  stateInput: string;
  questions: QuestionDraft[];
  audioClips: AudioClipItem[];
  audioWireFormat: AudioWireFormat;
  imageAttachments: ImageAttachmentItem[];
  geminiMedia: GeminiMediaItem[];
  openAIOptions: OpenAIRequestOptions;
}

export interface ImportedBuilderState extends BuilderStateSnapshot {
  model: DecisionModelId;
}

export interface ExtractedResponseData {
  result: NormalizedDecisionResult | null;
  cfSuccess: boolean | null;
  cfErrors: Array<{ code?: number; message?: string; [key: string]: unknown }>;
  cfMessages: Array<{ code?: number; message?: string; [key: string]: unknown }>;
}

export interface DecisionModelAdapter {
  id: DecisionModelId;
  label: string;
  displayModelName: string;
  apiRoute: string;
  endpointDisplay: string;
  binaryTypeLabel: string;
  maxQuestions: number;
  maxScoreLevels: number;
  supportsJsonInstructions: boolean;
  supportsNoulCriteria: boolean;
  supportsAudio: boolean;
  supportsImages: boolean;
  supportsGeminiMedia: boolean;
  supportsOpenAIOptions: boolean;
  jsonInputPlaceholder: string;
  matchesPayload: (obj: Record<string, unknown>) => boolean;
  buildPayload: (state: BuilderStateSnapshot) => BuildPayloadResult;
  buildCurl: (payload: Record<string, unknown>, options?: { abbreviateBase64?: boolean }) => string;
  hasEmbeddedMedia: (payload: Record<string, unknown>) => boolean;
  importPayload: (obj: Record<string, unknown>) => ImportedBuilderState;
  parseResult: (candidate: Record<string, unknown>) => NormalizedDecisionResult | null;
}
