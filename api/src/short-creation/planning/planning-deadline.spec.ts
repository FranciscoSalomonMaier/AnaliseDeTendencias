import { EditorialPlanningService } from './planning.service';
import { LlmPlanningAdapter } from './planning-ai.adapter';
import { LlmOperationError } from '../../ai/llm.provider';
import {
  fixtureInput,
  fixturePlan,
  fixtureCapabilities,
} from './planning.fixtures';
import {
  waitForPlanningAdapters,
  hasActivePlanningAdapters,
  type PlanningEvent,
} from './planning-telemetry';
const input = () => fixtureInput('insufficient');
const authority = () => ({
  authorizedAssetIds: new Set([
    ...input().videos.map((v) => v.metadata.id),
    ...input().audios.map((a) => a.metadata.id),
  ]),
  capabilities: fixtureCapabilities,
});
describe('Bounded generation, cancellation and no automatic retry', () => {
  test('timeout aborts and acknowledges adapter settlement before returning', async () => {
    let aborted = false;
    const events: PlanningEvent[] = [];
    const generate = jest.fn(
      (_p, signal: AbortSignal) =>
        new Promise<never>((_r, reject) =>
          signal.addEventListener(
            'abort',
            () => {
              aborted = true;
              setTimeout(() => reject(new LlmOperationError('CANCELLED')), 10);
            },
            { once: true },
          ),
        ),
    );
    const result = await new EditorialPlanningService(
      { mode: 'AI', generate },
      authority(),
      20,
      (e) => {
        events.push(e);
      },
    ).plan(input());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostics[0].code).toBe('PLANNING_TIMEOUT');
    expect(aborted).toBe(true);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(
      events.some((e) => e.phase === 'ADAPTER' && e.state === 'SETTLED'),
    ).toBe(true);
    await waitForPlanningAdapters();
    expect(hasActivePlanningAdapters()).toBe(false);
  });
  test('explicit cancellation is distinct from local timeout', async () => {
    const controller = new AbortController();
    const generate = jest.fn(
      (_p, signal: AbortSignal) =>
        new Promise<never>((_r, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new LlmOperationError('CANCELLED')),
            { once: true },
          );
          controller.abort();
        }),
    );
    const result = await new EditorialPlanningService(
      { mode: 'AI', generate },
      authority(),
    ).plan(input(), controller.signal);
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.diagnostics[0].code).toBe('PLANNING_CANCELLED');
    expect(generate).toHaveBeenCalledTimes(1);
  });
  test.each([
    'TRANSPORT_FAILURE',
    'PROVIDER_ERROR',
    'PROVIDER_TIMEOUT',
    'PROVIDER_RESPONSE_INVALID',
  ] as const)(
    '%s is diagnostic, with no retry and no payload leakage',
    async (code) => {
      const generate = jest.fn(async () => {
        throw new LlmOperationError(code, 'req_test');
      });
      const result = await new EditorialPlanningService(
        { mode: 'AI', generate },
        authority(),
      ).plan(input());
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.diagnostics[0].code).toBe(code);
      expect(generate).toHaveBeenCalledTimes(1);
    },
  );
  test('an uncooperative adapter stays tracked and no new operation is retried while settling', async () => {
    let finish!: (v: any) => void;
    const generate = jest.fn(
      () =>
        new Promise<any>((resolve) => {
          finish = resolve;
        }),
    );
    const result = await new EditorialPlanningService(
      { mode: 'AI', generate },
      authority(),
      10,
    ).plan(input());
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(
        result.diagnostics.some((d) => d.code === 'ADAPTER_SETTLEMENT_PENDING'),
      ).toBe(true);
    expect(hasActivePlanningAdapters()).toBe(true);
    let released = false;
    const drain = waitForPlanningAdapters().then(() => {
      released = true;
    });
    await Promise.resolve();
    expect(released).toBe(false);
    finish({ data: fixturePlan('insufficient') });
    await drain;
    expect(hasActivePlanningAdapters()).toBe(false);
    expect(generate.mock.calls.length).toBe(1);
  });
  test('adapter uses caller budget, disables retries and preserves usage on invalid response', async () => {
    const provider = {
      generateStructuredOutput: jest.fn(async () => ({
        data: { bad: 'SECRET /private/path' },
        usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
        requestId: 'req_test',
      })),
    };
    const result = await new EditorialPlanningService(
      new LlmPlanningAdapter(provider as never, 'mock', {
        allowPaidPlanning: true,
      }),
      authority(),
      1234,
    ).plan(input());
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.diagnostics[0]).toMatchObject({
        code: 'VERSION_INCOMPATIBLE',
        phase: 'PARSING',
      });
    expect(result.usage).toEqual({
      inputTokens: 3,
      outputTokens: 2,
      totalTokens: 5,
    });
    expect(provider.generateStructuredOutput.mock.calls[0][0]).toMatchObject({
      disableRetries: true,
      timeoutMs: 1234,
    });
    expect(JSON.stringify(result)).not.toContain('SECRET');
  });
});
