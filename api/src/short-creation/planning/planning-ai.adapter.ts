import { compileOperationIdentity } from './planning-operation-identity';
import { diagnosticFromError } from './planning-diagnostics';
import type { PlanningDiagnostic } from './planning.schema';
import { planningEvent, type PlanningTrace } from './planning-telemetry';
import {
  planningProviderDraftSchemaForContext,
  normalizeProviderResponse,
} from './planning-model.schema';
import {
  LlmOperationError,
  type LlmProvider,
  type LlmUsage,
} from '../../ai/llm.provider';
import { planningLimits } from './planning.schema';
import type { buildPlanningPrompt } from './planning-prompt';
export type PlanningPrompt = ReturnType<typeof buildPlanningPrompt>;
export class PlanningProviderResponseError extends LlmOperationError {
  constructor(
    readonly diagnostic: PlanningDiagnostic,
    requestId?: string,
    usage?: LlmUsage,
  ) {
    super('PROVIDER_RESPONSE_INVALID', requestId, usage);
  }
}
export interface PlanningAdapter {
  readonly mode: 'SIMULATED' | 'AI';
  generate(
    prompt: PlanningPrompt,
    signal: AbortSignal,
    options?: {
      timeoutMs: number;
      trace?: PlanningTrace;
      onResponse?: (data: unknown) => void;
    },
  ): Promise<{ data: unknown; usage?: LlmUsage; requestId?: string }>;
}
/** Fixture is caller-owned test data. It never selects an external provider. */
export class SimulatedPlanningAdapter implements PlanningAdapter {
  readonly mode = 'SIMULATED' as const;
  constructor(private readonly fixture: unknown) {}
  async generate(_prompt: PlanningPrompt, signal: AbortSignal) {
    signal.throwIfAborted();
    return { data: structuredClone(this.fixture) };
  }
}
/** Explicit opt-in per instance. Not registered in a Nest module or any production job. */
export class LlmPlanningAdapter implements PlanningAdapter {
  readonly mode = 'AI' as const;
  constructor(
    private readonly provider: LlmProvider,
    private readonly model: string,
    private readonly authorization: { allowPaidPlanning: true },
  ) {}
  async generate(
    prompt: PlanningPrompt,
    signal: AbortSignal,
    options?: {
      timeoutMs: number;
      trace?: PlanningTrace;
      onResponse?: (data: unknown) => void;
    },
  ) {
    if (this.authorization?.allowPaidPlanning !== true || !this.model?.trim())
      throw Error(
        'Planejamento real exige autorização explícita e modelo configurado.',
      );
    const responseSchema = planningProviderDraftSchemaForContext(
      prompt.context,
    );
    const transportEvents: Promise<unknown>[] = [];
    const result = await this.provider
      .generateStructuredOutput({
        model: this.model,
        schemaName: 'short_editorial_plan_v1',
        schema: responseSchema,
        systemPrompt: prompt.systemPrompt,
        userPrompt: prompt.userPrompt,
        signal,
        maxOutputTokens: planningLimits.maxOutputTokens,
        disableRetries: true,
        timeoutMs: options?.timeoutMs ?? planningLimits.modelTimeoutMs,
        diagnosticErrors: true,
        planningTransportTrace: (phase, state) => {
          // Transport observation must not delay consumption or produce unhandled rejections.
          try {
            transportEvents.push(
              Promise.resolve(
                options?.trace?.(planningEvent(phase, state)),
              ).catch(() => {}),
            );
          } catch {}
        },
      })
      .finally(async () => {
        await Promise.allSettled(transportEvents);
      });
    try {
      await options?.trace?.(
        planningEvent('PARSING', 'START', {
          requestId: result.requestId,
          usage: result.usage,
        }),
      );
      options?.onResponse?.(result.data);
      const start = performance.now();
      signal.throwIfAborted();
      const data = compileOperationIdentity(
        normalizeProviderResponse(responseSchema.parse(result.data)),
      );
      await options?.trace?.(
        planningEvent('PARSING', 'END', {
          elapsedMs: performance.now() - start,
          requestId: result.requestId,
        }),
      );
      return { data, usage: result.usage, requestId: result.requestId };
    } catch (error) {
      if (signal.aborted)
        throw new LlmOperationError(
          'CANCELLED',
          result.requestId,
          result.usage,
        );
      throw new PlanningProviderResponseError(
        diagnosticFromError(error, { phase: 'PARSING' }),
        result.requestId,
        result.usage,
      );
    }
  }
}
