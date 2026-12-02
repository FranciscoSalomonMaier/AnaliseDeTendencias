import { ServiceUnavailableException } from '@nestjs/common';
import { OpenAiLlmProvider } from './openai-llm.provider';
import { z } from 'zod';

const mockClientOptions = jest.fn();
const mockRequestOptions = jest.fn();
const mockEmbed = jest.fn<Promise<unknown>, [unknown]>();
const mockParse = jest.fn<Promise<unknown>, [unknown]>();

jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
jest.mock('openai', () => {
  class APIError extends Error {
    status?: number;
    code?: string;
    requestID?: string;
    constructor(status?: number, _body?: unknown, message?: string) {
      super(message);
      this.status = status;
    }
  }
  class APIUserAbortError extends APIError {}
  class APIConnectionError extends APIError {}
  class APIConnectionTimeoutError extends APIConnectionError {}
  class AuthenticationError extends APIError {}
  class PermissionDeniedError extends APIError {}
  class RateLimitError extends APIError {}
  class BadRequestError extends APIError {}
  class NotFoundError extends APIError {}
  class UnprocessableEntityError extends APIError {}
  class InternalServerError extends APIError {}
  return {
    __esModule: true,
    default: class OpenAI {
      constructor(options: unknown) {
        mockClientOptions(options);
      }
      embeddings = {
        create: (request: unknown): Promise<unknown> => mockEmbed(request),
      };
      responses = {
        parse: (request: unknown, options: unknown): Promise<unknown> => {
          mockRequestOptions(options);
          return mockParse(request);
        },
      };
    },
    APIError,
    APIUserAbortError,
    APIConnectionError,
    APIConnectionTimeoutError,
    AuthenticationError,
    PermissionDeniedError,
    RateLimitError,
    BadRequestError,
    NotFoundError,
    UnprocessableEntityError,
    InternalServerError,
  };
});
jest.mock('openai/helpers/zod.mjs', () => ({
  zodTextFormat: jest.fn((_schema: unknown, name: string) => ({
    type: 'json_schema',
    name,
  })),
}));

describe('OpenAiLlmProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('uses structured outputs and preserves token usage', async () => {
    mockParse.mockResolvedValue({
      output_parsed: { answer: 'ok' },
      usage: { input_tokens: 14, output_tokens: 9, total_tokens: 23 },
    });
    const provider = new OpenAiLlmProvider({
      get: (key: string) => (key === 'OPENAI_API_KEY' ? 'test-key' : undefined),
    } as never);
    const result = await provider.generateStructuredOutput({
      model: 'test-model',
      schemaName: 'test_output',
      schema: z.object({ answer: z.string() }),
      systemPrompt: 'system',
      userPrompt: 'user',
    });

    expect(result).toEqual({
      data: { answer: 'ok' },
      provider: 'openai',
      model: 'test-model',
      usage: { inputTokens: 14, outputTokens: 9, totalTokens: 23 },
    });
  });

  it('sends resized image data with structured outputs and a bounded output budget', async () => {
    mockParse.mockResolvedValue({ output_parsed: { answer: 'ok' } });
    const provider = new OpenAiLlmProvider({ get: () => 'test-key' } as never);
    await provider.generateStructuredOutput({
      model: 'test-vision',
      schemaName: 'visual',
      schema: z.object({ answer: z.string() }),
      systemPrompt: 'trusted',
      userPrompt: 'untrusted context',
      disableRetries: true,
      maxOutputTokens: 1800,
      images: [{ dataUrl: 'data:image/jpeg;base64,fixture', detail: 'high' }],
    });
    expect(mockParse).toHaveBeenLastCalledWith(
      expect.objectContaining({
        model: 'test-vision',
        max_output_tokens: 1800,
        input: [
          { role: 'system', content: 'trusted' },
          {
            role: 'user',
            content: [
              { type: 'input_text', text: 'untrusted context' },
              {
                type: 'input_image',
                image_url: 'data:image/jpeg;base64,fixture',
                detail: 'high',
              },
            ],
          },
        ],
      }),
    );
  });

  it('allows publication calls to disable SDK retries while preserving the default', async () => {
    mockParse.mockResolvedValue({ output_parsed: { answer: 'ok' } });
    const provider = new OpenAiLlmProvider({ get: () => 'test-key' } as never);
    const request = {
      model: 'test-model',
      schemaName: 'test_output',
      schema: z.object({ answer: z.string() }),
      systemPrompt: 'system',
      userPrompt: 'user',
    };
    await provider.generateStructuredOutput(request);
    expect(mockClientOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ maxRetries: 1 }),
    );
    await provider.generateStructuredOutput({
      ...request,
      disableRetries: true,
    });
    expect(mockClientOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ maxRetries: 0 }),
    );
  });

  it('fails before making a request when no API key is configured', async () => {
    const provider = new OpenAiLlmProvider({ get: () => undefined } as never);
    await expect(
      provider.generateStructuredOutput({
        model: 'test-model',
        schemaName: 'test_output',
        schema: z.object({ answer: z.string() }),
        systemPrompt: 'system',
        userPrompt: 'user',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(mockParse).not.toHaveBeenCalled();
  });

  it('maps provider errors to an HTTP service error', async () => {
    mockParse.mockRejectedValue(new Error('provider unavailable'));
    const provider = new OpenAiLlmProvider({
      get: (key: string) => (key === 'OPENAI_API_KEY' ? 'test-key' : undefined),
    } as never);
    await expect(
      provider.generateStructuredOutput({
        model: 'test-model',
        schemaName: 'test_output',
        schema: z.object({ answer: z.string() }),
        systemPrompt: 'system',
        userPrompt: 'user',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
  it('batches embeddings, restores input order and preserves separate usage', async () => {
    mockEmbed.mockResolvedValue({
      data: [
        { index: 1, embedding: [0, 1] },
        { index: 0, embedding: [1, 0] },
      ],
      usage: { prompt_tokens: 20, total_tokens: 20 },
    });
    const provider = new OpenAiLlmProvider({
      get: (key: string) => (key === 'OPENAI_API_KEY' ? 'test-key' : undefined),
    } as never);
    const result = await provider.generateEmbeddings({
      model: 'test-model',
      inputs: ['Batman', 'Roblox'],
      dimensions: 2,
    });
    expect(result.vectors).toEqual([
      [1, 0],
      [0, 1],
    ]);
    expect(result.usage).toEqual({
      inputTokens: 20,
      outputTokens: 0,
      totalTokens: 20,
    });
    expect(mockEmbed).toHaveBeenCalledTimes(1);
    expect(mockEmbed).toHaveBeenCalledWith({
      model: 'test-model',
      input: ['Batman', 'Roblox'],
      dimensions: 2,
      encoding_format: 'float',
    });
  });
  it('rejects incomplete embeddings and wrong dimensions', async () => {
    const provider = new OpenAiLlmProvider({ get: () => 'test-key' } as never);
    for (const data of [
      [],
      [{ index: 0, embedding: [1] }],
      [{ index: 0, embedding: [0, 0] }],
    ]) {
      mockEmbed.mockResolvedValue({
        data,
        usage: { prompt_tokens: 1, total_tokens: 1 },
      });
      await expect(
        provider.generateEmbeddings({
          model: 'test-model',
          inputs: ['test'],
          dimensions: 2,
        }),
      ).rejects.toThrow();
    }
  });
  it('maps embedding failures and returns empty batch without a request', async () => {
    const provider = new OpenAiLlmProvider({
      get: (key: string) => (key === 'OPENAI_API_KEY' ? 'test-key' : undefined),
    } as never);
    mockEmbed.mockRejectedValue(new Error('provider unavailable'));
    await expect(
      provider.generateEmbeddings({
        model: 'test-model',
        inputs: ['test'],
        dimensions: 2,
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    mockEmbed.mockClear();
    expect(
      (
        await provider.generateEmbeddings({
          model: 'test-model',
          inputs: [],
          dimensions: 2,
        })
      ).vectors,
    ).toEqual([]);
    expect(mockEmbed).not.toHaveBeenCalled();
  });
});

describe('Opt-in planning provider deadlines and remote metadata', () => {
  beforeEach(() => jest.clearAllMocks());
  const request = {
    model: 'mock',
    schemaName: 'short_editorial_plan_v1',
    schema: z.object({ answer: z.string() }),
    systemPrompt: 'private',
    userPrompt: 'private',
    disableRetries: true,
    diagnosticErrors: true,
    timeoutMs: 45000,
  };
  const provider = () =>
    new OpenAiLlmProvider({
      get: (k: string) =>
        k === 'OPENAI_API_KEY'
          ? 'test-key'
          : k === 'OPENAI_TIMEOUT_MS'
            ? '120000'
            : undefined,
    } as never);
  test('per-operation deadline does not extend the configured client timeout and preserves request id', async () => {
    mockParse.mockResolvedValue({
      output_parsed: { answer: 'ok' },
      _request_id: 'req_test',
      usage: { input_tokens: 7, output_tokens: 3, total_tokens: 10 },
    });
    const result = await provider().generateStructuredOutput(request);
    expect(mockRequestOptions).toHaveBeenCalledWith(
      expect.objectContaining({ timeout: 45000 }),
    );
    expect(mockClientOptions).toHaveBeenCalledWith(
      expect.objectContaining({ maxRetries: 0 }),
    );
    expect(result.requestId).toBe('req_test');
    expect(result.usage.totalTokens).toBe(10);
  });
  test.each([
    ['APIConnectionError', 'TRANSPORT_FAILURE'],
    ['APIConnectionTimeoutError', 'PROVIDER_TIMEOUT'],
    ['APIUserAbortError', 'CANCELLED'],
    ['BadRequestError', 'PROVIDER_ERROR'],
  ])('%s stays distinct without retry', async (name, code) => {
    const ErrorType = require('openai')[name];
    mockParse.mockRejectedValue(new ErrorType());
    await expect(
      provider().generateStructuredOutput(request),
    ).rejects.toMatchObject({ code });
    expect(mockParse.mock.calls.length).toBe(1);
  });
  test('invalid provider response retains reported usage without leaking payload', async () => {
    mockParse.mockResolvedValue({
      _request_id: 'req_invalid',
      output_parsed: null,
      usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 },
    });
    await expect(
      provider().generateStructuredOutput(request),
    ).rejects.toMatchObject({
      code: 'PROVIDER_RESPONSE_INVALID',
      requestId: 'req_invalid',
      usage: { totalTokens: 3 },
    });
  });
});

test('isolated real provider adapter allows only one mocked planner request with SDK retries disabled', async () => {
  const { withPlanningAuthorization } =
    require('../execution-control/execution-policy') as typeof import('../execution-control/execution-policy');
  const previous = { ...process.env };
  process.env.SHORT_PLANNING_ISOLATION_PROJECT_ID =
    '987661bb-7914-4335-9696-b34a5f9a18f4';
  process.env.SHORT_PLANNING_ISOLATION_REQUEST_ID =
    'abcdefab-1234-4321-9876-123456789abc';
  const provider = new OpenAiLlmProvider({
    get: (key: string) =>
      key === 'OPENAI_API_KEY' ? 'synthetic-key' : undefined,
  } as any);
  mockParse.mockClear();
  mockClientOptions.mockClear();
  mockParse.mockResolvedValue({
    output_parsed: { ok: true },
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  });
  const request = {
    model: 'mock-model',
    schemaName: 'short_editorial_plan_v1',
    schema: z.object({ ok: z.boolean() }),
    systemPrompt: 'synthetic',
    userPrompt: 'synthetic',
    disableRetries: true,
  };
  try {
    await expect(provider.generateStructuredOutput(request)).rejects.toThrow(
      'DENIED',
    );
    await expect(
      provider.generateEmbeddings({
        model: 'mock-model',
        inputs: ['synthetic'],
        dimensions: 2,
      }),
    ).rejects.toThrow('AUXILIARY');
    await withPlanningAuthorization(
      process.env.SHORT_PLANNING_ISOLATION_PROJECT_ID!,
      process.env.SHORT_PLANNING_ISOLATION_REQUEST_ID!,
      'mock-model',
      async () => {
        await expect(
          provider.generateStructuredOutput(request),
        ).resolves.toMatchObject({ data: { ok: true } });
        await expect(
          provider.generateStructuredOutput(request),
        ).rejects.toThrow('BUDGET_EXHAUSTED');
      },
    );
    expect(mockParse).toHaveBeenCalledTimes(1);
    expect(mockClientOptions).toHaveBeenCalledWith(
      expect.objectContaining({ maxRetries: 0 }),
    );
  } finally {
    process.env = previous;
  }
});

describe('Planner scoped timeout and transport milestones (mock fetch)', () => {
  beforeEach(() => jest.clearAllMocks());
  const request = (timeoutMs = 180000) => ({
    model: 'fixture',
    schemaName: 'short_editorial_plan_v1',
    schema: z.object({ answer: z.string() }),
    systemPrompt: 'private system',
    userPrompt: 'private user',
    disableRetries: true,
    timeoutMs,
  });
  const provider = () =>
    new OpenAiLlmProvider({
      get: (key: string) =>
        key === 'OPENAI_API_KEY'
          ? 'fixture-key'
          : key === 'OPENAI_TIMEOUT_MS'
            ? '120000'
            : undefined,
    } as never);
  test.each([45000, 120000, 180000, 300000])(
    'planner SDK deadline %s is not clipped by generic timeout',
    async (timeout) => {
      mockParse.mockResolvedValue({ output_parsed: { answer: 'ok' } });
      await provider().generateStructuredOutput(request(timeout));
      expect(mockRequestOptions).toHaveBeenLastCalledWith(
        expect.objectContaining({ timeout }),
      );
      expect(mockClientOptions).toHaveBeenLastCalledWith(
        expect.objectContaining({ maxRetries: 0, timeout: 120000 }),
      );
      expect(mockParse).toHaveBeenCalledTimes(1);
    },
  );
  test('ordinary operations retain their generic ceiling', async () => {
    mockParse.mockResolvedValue({ output_parsed: { answer: 'ok' } });
    await provider().generateStructuredOutput({
      ...request(),
      schemaName: 'ordinary',
    });
    expect(mockRequestOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ timeout: 120000 }),
    );
  });
  test('observes headers, first consumed chunk and complete body without recording content', async () => {
    const trace = jest.fn();
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response('private response', {
          headers: { 'x-request-id': 'req_private', authorization: 'private' },
        }),
      );
    mockParse.mockImplementationOnce(async () => {
      const options = mockClientOptions.mock.calls.at(-1)![0] as any;
      const response = await options.fetch(
        'https://api.openai.com/v1/responses',
        { method: 'POST' },
      );
      expect(await response.text()).toBe('private response');
      return { output_parsed: { answer: 'ok' } };
    });
    try {
      await provider().generateStructuredOutput({
        ...request(),
        planningTransportTrace: trace,
      });
      expect(trace.mock.calls).toEqual([
        ['REQUEST_PREPARATION', 'START'],
        ['REQUEST_PREPARATION', 'END'],
        ['TRANSPORT', 'START'],
        ['RESPONSE_HEADERS', 'END'],
        ['RESPONSE_FIRST_CHUNK', 'END'],
        ['RESPONSE_BODY', 'END'],
      ]);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(trace.mock.calls)).not.toMatch(
        /private|authorization|fixture-key/,
      );
    } finally {
      fetch.mockRestore();
    }
  });
  test('body interruption emits failure and cannot yield a plan', async () => {
    const trace = jest.fn();
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        new ReadableStream({
          start(c) {
            c.error(Error('fixture interruption'));
          },
        }),
      ),
    );
    mockParse.mockImplementationOnce(async () => {
      const options = mockClientOptions.mock.calls.at(-1)![0] as any;
      return (
        await options.fetch('https://api.openai.com/v1/responses', {
          method: 'POST',
        })
      ).text();
    });
    try {
      await expect(
        provider().generateStructuredOutput({
          ...request(),
          planningTransportTrace: trace,
        }),
      ).rejects.toThrow();
      expect(trace).toHaveBeenCalledWith('RESPONSE_BODY', 'FAILED');
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      fetch.mockRestore();
    }
  });
});
