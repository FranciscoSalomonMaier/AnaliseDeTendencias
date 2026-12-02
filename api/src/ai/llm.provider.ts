import { z } from 'zod';

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface StructuredOutputRequest<T> {
  /** Planner-only transport milestones; never carries payloads or headers. */
  planningTransportTrace?: (
    phase:
      | 'REQUEST_PREPARATION'
      | 'TRANSPORT'
      | 'RESPONSE_HEADERS'
      | 'RESPONSE_FIRST_CHUNK'
      | 'RESPONSE_BODY',
    state: 'START' | 'END' | 'FAILED',
  ) => void;
  disableRetries?: boolean;
  timeoutMs?: number;
  diagnosticErrors?: boolean;
  signal?: AbortSignal;
  maxOutputTokens?: number;
  images?: Array<{ dataUrl: string; detail: 'low' | 'high' }>;
  model: string;
  schemaName: string;
  schema: z.ZodType<T>;
  systemPrompt: string;
  userPrompt: string;
}

export interface StructuredOutputResult<T> {
  data: T;
  requestId?: string;
  provider: string;
  model: string;
  usage: LlmUsage;
}

export interface EmbeddingRequest {
  model: string;
  inputs: string[];
  dimensions: number;
}
export interface EmbeddingResult {
  vectors: number[][];
  model: string;
  usage: LlmUsage;
}

export abstract class LlmProvider {
  generateEmbeddings(_request: EmbeddingRequest): Promise<EmbeddingResult> {
    void _request;
    return Promise.reject(
      new Error('Embedding generation is not supported by this provider'),
    );
  }

  abstract generateStructuredOutput<T>(
    request: StructuredOutputRequest<T>,
  ): Promise<StructuredOutputResult<T>>;
}

/** Internal diagnostics for explicitly opted-in callers; contains no provider payload. */
export class LlmOperationError extends Error {
  constructor(
    readonly code:
      | 'PROVIDER_TIMEOUT'
      | 'CANCELLED'
      | 'TRANSPORT_FAILURE'
      | 'PROVIDER_ERROR'
      | 'PROVIDER_RESPONSE_INVALID',
    readonly requestId?: string,
    readonly usage?: LlmUsage,
  ) {
    super(code);
  }
}
