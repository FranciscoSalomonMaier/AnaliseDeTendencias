import {
  reservePlanningProviderRequest,
  assertAuxiliaryExternalAllowed,
} from '../execution-control/execution-policy';
import {
  assertNormalOperation,
  guardedFetch,
} from '../diagnostic/diagnostic-policy';
import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
  AuthenticationError,
  BadRequestError,
  InternalServerError,
  NotFoundError,
  PermissionDeniedError,
  RateLimitError,
  UnprocessableEntityError,
} from 'openai';
import { zodTextFormat } from 'openai/helpers/zod.mjs';
import {
  LlmProvider,
  LlmOperationError,
  EmbeddingRequest,
  EmbeddingResult,
  StructuredOutputRequest,
  StructuredOutputResult,
} from './llm.provider';

@Injectable()
export class OpenAiLlmProvider extends LlmProvider {
  private readonly logger = new Logger(OpenAiLlmProvider.name);
  private readonly timeoutMs: number;

  constructor(private readonly configService: ConfigService) {
    super();
    const configuredTimeout = Number(
      this.configService.get<string>('OPENAI_TIMEOUT_MS') ?? 120_000,
    );
    this.timeoutMs = Number.isFinite(configuredTimeout)
      ? Math.min(Math.max(configuredTimeout, 30_000), 300_000)
      : 120_000;
  }

  async generateEmbeddings(
    request: EmbeddingRequest,
  ): Promise<EmbeddingResult> {
    assertAuxiliaryExternalAllowed();
    if (!request.inputs.length)
      return {
        vectors: [],
        model: request.model,
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      };
    const openai = this.createClient();
    try {
      const response = await openai.embeddings.create({
        model: request.model,
        input: request.inputs,
        dimensions: request.dimensions,
        encoding_format: 'float',
      });
      const rows = [...response.data].sort((a, b) => a.index - b.index);
      if (
        rows.length !== request.inputs.length ||
        rows.some(
          (row, i) =>
            row.index !== i ||
            row.embedding.length !== request.dimensions ||
            row.embedding.some((v) => !Number.isFinite(v)) ||
            !row.embedding.some((v) => v !== 0),
        )
      ) {
        throw new BadGatewayException(
          'A OpenAI retornou embeddings inválidos ou incompletos',
        );
      }
      return {
        vectors: rows.map((row) => row.embedding),
        model: request.model,
        usage: {
          inputTokens: response.usage.prompt_tokens,
          outputTokens: 0,
          totalTokens: response.usage.total_tokens,
        },
      };
    } catch (error) {
      this.handleProviderError(error, request.model);
    }
  }

  private createClient(
    maxRetries = 1,
    fetcher: typeof guardedFetch = guardedFetch,
  ) {
    assertNormalOperation();
    const apiKey = this.configService.get<string>('OPENAI_API_KEY');
    if (!apiKey)
      throw new ServiceUnavailableException(
        'A análise com IA não está configurada',
      );
    return new OpenAI({
      fetch: fetcher,
      apiKey,
      timeout: this.timeoutMs,
      maxRetries,
    });
  }

  async generateStructuredOutput<T>(
    request: StructuredOutputRequest<T>,
  ): Promise<StructuredOutputResult<T>> {
    reservePlanningProviderRequest(request);
    const planner =
      request.schemaName === 'short_editorial_plan_v1' &&
      request.disableRetries === true;
    if (
      planner &&
      request.timeoutMs !== undefined &&
      (!Number.isInteger(request.timeoutMs) ||
        request.timeoutMs < 1 ||
        request.timeoutMs > 300000)
    )
      throw Error('Timeout de planejamento inválido.');
    const emit = (
      phase: Parameters<NonNullable<typeof request.planningTransportTrace>>[0],
      state: 'START' | 'END' | 'FAILED',
    ) => {
      if (planner) {
        try {
          request.planningTransportTrace?.(phase, state);
        } catch {}
      }
    };
    emit('REQUEST_PREPARATION', 'START');
    const fetcher: typeof guardedFetch = async (...args) => {
      emit('TRANSPORT', 'START');
      try {
        const response = await guardedFetch(args[0], args[1]);
        emit('RESPONSE_HEADERS', 'END');
        if (!response.body) {
          emit('RESPONSE_BODY', 'END');
          return response;
        }
        const reader = response.body.getReader();
        let first = true;
        const body = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const chunk = await reader.read();
              if (chunk.done) {
                emit('RESPONSE_BODY', 'END');
                controller.close();
                reader.releaseLock();
              } else {
                if (first && chunk.value.byteLength) {
                  first = false;
                  emit('RESPONSE_FIRST_CHUNK', 'END');
                }
                controller.enqueue(chunk.value);
              }
            } catch (error) {
              emit('RESPONSE_BODY', 'FAILED');
              controller.error(error);
              reader.releaseLock();
            }
          },
          async cancel(reason) {
            try {
              await reader.cancel(reason);
            } finally {
              reader.releaseLock();
            }
          },
        });
        return new Response(body, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      } catch (error) {
        emit('TRANSPORT', 'FAILED');
        throw error;
      }
    };
    const openai = this.createClient(
      request.disableRetries ? 0 : 1,
      planner ? fetcher : guardedFetch,
    );

    let requestId: string | undefined;
    let usage: StructuredOutputResult<T>['usage'] | undefined;
    try {
      const format = zodTextFormat(request.schema, request.schemaName);
      emit('REQUEST_PREPARATION', 'END');
      const response = await openai.responses.parse(
        {
          model: request.model,
          ...(request.maxOutputTokens
            ? { max_output_tokens: request.maxOutputTokens }
            : {}),
          input: [
            { role: 'system', content: request.systemPrompt },
            {
              role: 'user',
              content: request.images?.length
                ? [
                    { type: 'input_text' as const, text: request.userPrompt },
                    ...request.images.map((image) => ({
                      type: 'input_image' as const,
                      image_url: image.dataUrl,
                      detail: image.detail,
                    })),
                  ]
                : request.userPrompt,
            },
          ],
          text: {
            format,
          },
        },
        {
          signal: request.signal,
          ...(request.timeoutMs === undefined
            ? {}
            : {
                timeout: planner
                  ? request.timeoutMs
                  : Math.min(this.timeoutMs, Math.max(1, request.timeoutMs)),
              }),
        },
      );
      requestId = response._request_id ?? undefined;
      usage = {
        inputTokens: response.usage?.input_tokens ?? 0,
        outputTokens: response.usage?.output_tokens ?? 0,
        totalTokens: response.usage?.total_tokens ?? 0,
      };
      const data = response.output_parsed;
      if (!data) {
        throw new BadGatewayException('A IA não retornou uma resposta válida');
      }

      return {
        data: data,
        ...(requestId ? { requestId } : {}),
        provider: 'openai',
        model: request.model,
        usage: {
          inputTokens: response.usage?.input_tokens ?? 0,
          outputTokens: response.usage?.output_tokens ?? 0,
          totalTokens: response.usage?.total_tokens ?? 0,
        },
      };
    } catch (error) {
      if (request.diagnosticErrors) {
        this.logProviderError(error);
        const code =
          request.signal?.aborted || error instanceof APIUserAbortError
            ? 'CANCELLED'
            : error instanceof APIConnectionTimeoutError
              ? 'PROVIDER_TIMEOUT'
              : error instanceof APIConnectionError
                ? 'TRANSPORT_FAILURE'
                : error instanceof APIError
                  ? 'PROVIDER_ERROR'
                  : 'PROVIDER_RESPONSE_INVALID';
        throw new LlmOperationError(
          code,
          error instanceof APIError
            ? (error.requestID ?? undefined)
            : requestId,
          usage,
        );
      }
      this.handleProviderError(error, request.model);
    }
  }

  private handleProviderError(error: unknown, model: string): never {
    if (error instanceof HttpException) throw error;
    this.logProviderError(error);

    if (error instanceof AuthenticationError) {
      throw new ServiceUnavailableException(
        'A chave da OpenAI foi rejeitada. Verifique OPENAI_API_KEY',
      );
    }
    if (error instanceof PermissionDeniedError) {
      throw new ServiceUnavailableException(
        'A chave da OpenAI não tem permissão para usar o modelo configurado',
      );
    }
    if (error instanceof RateLimitError) {
      throw new HttpException(
        'Limite de requisições ou saldo da OpenAI atingido',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (error instanceof APIConnectionTimeoutError) {
      throw new GatewayTimeoutException(
        `A OpenAI não respondeu dentro de ${Math.round(this.timeoutMs / 1000)} segundos`,
      );
    }
    if (error instanceof APIConnectionError) {
      throw new ServiceUnavailableException(
        'Não foi possível conectar à OpenAI',
      );
    }
    if (error instanceof NotFoundError) {
      throw new BadGatewayException(
        `O modelo ${model} não foi encontrado ou não está disponível para este projeto`,
      );
    }
    if (
      error instanceof BadRequestError ||
      error instanceof UnprocessableEntityError
    ) {
      throw new BadGatewayException(
        'A OpenAI rejeitou os dados enviados para análise',
      );
    }
    if (error instanceof InternalServerError) {
      throw new BadGatewayException('A OpenAI apresentou uma falha temporária');
    }
    throw new ServiceUnavailableException(
      'Não foi possível realizar a análise com IA',
    );
  }

  private logProviderError(error: unknown): void {
    if (error instanceof APIError) {
      this.logger.error(
        `OpenAI request failed: type=${error.constructor.name} status=${error.status ?? 'network'} code=${error.code ?? 'unknown'} requestId=${error.requestID ?? 'unknown'}`,
      );
      return;
    }
    const message =
      error instanceof Error ? error.constructor.name : 'UnknownError';
    this.logger.error(`Unexpected AI analysis error: ${message}`);
  }
}
