import { LlmOperationError } from '../../ai/llm.provider';
import { preflightPlanningContext } from './planning-preflight';
import {
  planningEvent,
  noPlanningTrace,
  trackPlanningAdapter,
  type PlanningEvent,
  type PlanningTrace,
} from './planning-telemetry';
import {
  PlanningValidationError,
  diagnosticFromError,
  validationStep,
} from './planning-diagnostics';
import type { RejectedPlanningInput } from './planning-rejections';
import {
  buildPlanningContext,
  type PlanningAuthority,
} from './planning-context';
import { buildPlanningPrompt } from './planning-prompt';
import { validatePlanningResponse } from './planning-validator';
import { planningLimits, type PlanningDiagnostic } from './planning.schema';
import {
  PlanningProviderResponseError,
  type PlanningAdapter,
} from './planning-ai.adapter';
import { normalizeProviderResponse } from './planning-model.schema';
export type PlanningResult =
  | {
      ok: true;
      mode: 'SIMULATED' | 'AI';
      validation: ReturnType<typeof validatePlanningResponse>;
      compatibility: {
        contractVersion: 1;
        productionEnabled: false;
        executionPreflightRequired: true;
      };
      usage?: unknown;
    }
  | { ok: false; diagnostics: PlanningDiagnostic[]; usage?: unknown };
/** Stateless planner. Paid calls have a finite configurable budget and explicit local settlement tracking. */
export class EditorialPlanningService {
  constructor(
    private readonly adapter: PlanningAdapter,
    private readonly authority: PlanningAuthority,
    private readonly timeoutMs: number = planningLimits.modelTimeoutMs,
    private readonly trace: PlanningTrace = noPlanningTrace,
    private readonly captureRejected?: (
      data: RejectedPlanningInput,
    ) => Promise<void>,
  ) {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000)
      throw Error('Timeout de planejamento inválido.');
  }
  async plan(raw: unknown, signal?: AbortSignal): Promise<PlanningResult> {
    let rejectedPlan: unknown;
    let providerResponse: unknown;
    let context: ReturnType<typeof buildPlanningContext> | undefined;
    let captureWarning = false;
    const capture = async (diagnostics: PlanningDiagnostic[]) => {
      if (!context || rejectedPlan === undefined || !this.captureRejected)
        return;
      try {
        await this.captureRejected({
          plan: rejectedPlan,
          providerResponse,
          input: context.input,
          authority: this.authority,
          diagnostics,
          requestId,
        });
      } catch {
        captureWarning = true;
      }
    };
    let usage: import('../../ai/llm.provider').LlmUsage | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let operation:
      | Promise<{
          data: unknown;
          usage?: import('../../ai/llm.provider').LlmUsage;
          requestId?: string;
        }>
      | undefined;
    let settled = false,
      timedOut = false,
      requestId: string | undefined;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) controller.abort();
    let phase: PlanningEvent['phase'] = 'CONTEXT';
    const stage = async <T>(
      name: PlanningEvent['phase'],
      work: () => T | Promise<T>,
    ) => {
      phase = name;
      await this.trace(planningEvent(name, 'START'));
      const start = performance.now();
      const value = await work();
      await this.trace(
        planningEvent(name, 'END', { elapsedMs: performance.now() - start }),
      );
      return value;
    };
    try {
      controller.signal.throwIfAborted();
      context = await stage('CONTEXT', () =>
        validationStep({ phase: 'CONTEXT' }, () =>
          buildPlanningContext(raw, this.authority),
        ),
      );
      await stage('PREFLIGHT', () => preflightPlanningContext(context!));
      const prompt = await stage('PROMPT', () => buildPlanningPrompt(context!));
      await this.trace(
        planningEvent('PROMPT', 'END', {
          bytes: Buffer.byteLength(prompt.userPrompt),
        }),
      );
      controller.signal.throwIfAborted();
      phase = 'MODEL';
      await this.trace(planningEvent('MODEL', 'START'));
      controller.signal.throwIfAborted();
      const start = performance.now();
      const expired = new Promise<never>((_, reject) => {
        controller.signal.addEventListener(
          'abort',
          () => reject(Error('LOCAL_ABORT')),
          { once: true },
        );
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, this.timeoutMs);
      });
      operation = Promise.resolve().then(() =>
        this.adapter.generate(prompt, controller.signal, {
          timeoutMs: this.timeoutMs,
          trace: this.trace,
          onResponse: (data) => {
            providerResponse = data;
            rejectedPlan = normalizeProviderResponse(data);
          },
        }),
      );
      operation = operation.then(
        async (response) => {
          usage = response.usage;
          requestId = response.requestId;
          settled = true;
          await this.trace(
            planningEvent('ADAPTER', 'SETTLED', {
              elapsedMs: performance.now() - start,
              requestId,
              usage,
            }),
          );
          return response;
        },
        async (error) => {
          settled = true;
          if (error instanceof LlmOperationError) {
            usage = error.usage;
            requestId = error.requestId;
          }
          await this.trace(
            planningEvent('ADAPTER', 'SETTLED', {
              elapsedMs: performance.now() - start,
              requestId,
              usage,
            }),
          );
          throw error;
        },
      );
      if (this.adapter.mode === 'AI') trackPlanningAdapter(operation);
      const response = await Promise.race([operation, expired]);
      if (timer) clearTimeout(timer);
      controller.signal.throwIfAborted();
      await this.trace(
        planningEvent('MODEL', 'END', {
          elapsedMs: performance.now() - start,
          requestId,
          usage,
        }),
      );
      rejectedPlan = response.data;
      const validation = await stage('VALIDATION', () =>
        validatePlanningResponse(response.data, context!),
      );
      if (validation.diagnostics.some((d) => d.level === 'ERROR')) {
        const diagnostics = validation.diagnostics.map((d) => ({
          ...d,
          phase: d.phase ?? 'EDITORIAL',
          jobId: context!.input.planningId,
        }));
        await capture(diagnostics);
        if (captureWarning)
          diagnostics.push({
            level: 'WARNING',
            code: 'REJECTED_CAPTURE_FAILED',
            message: 'Não foi possível preservar o plano rejeitado.',
            phase: 'PERSISTENCE',
            jobId: context!.input.planningId,
          });
        return { ok: false, diagnostics, usage };
      }
      return {
        ok: true,
        mode: this.adapter.mode,
        validation,
        compatibility: {
          contractVersion: 1,
          productionEnabled: false,
          executionPreflightRequired: true,
        },
        usage,
      };
    } catch (error) {
      if (error instanceof PlanningProviderResponseError) phase = 'PARSING';
      const failedPhase = phase as PlanningEvent['phase'];
      const detail =
        error instanceof PlanningProviderResponseError
          ? { ...error.diagnostic, jobId: context?.input.planningId }
          : failedPhase === 'VALIDATION'
            ? diagnosticFromError(error, {
                phase: 'VALIDATION',
                jobId: context?.input.planningId,
              })
            : undefined;
      const code = timedOut
        ? 'PLANNING_TIMEOUT'
        : signal?.aborted
          ? 'PLANNING_CANCELLED'
          : detail
            ? detail.code
            : error instanceof PlanningValidationError
              ? error.code
              : error instanceof LlmOperationError
                ? error.code
                : failedPhase === 'CONTEXT' || failedPhase === 'PREFLIGHT'
                  ? 'CONTEXT_INVALID'
                  : failedPhase === 'PROMPT'
                    ? 'PROMPT_INVALID'
                    : 'PROVIDER_FAILURE';
      if (operation && !settled) {
        controller.abort();
        await this.trace(planningEvent('CANCELLATION', 'REQUESTED', { code }));
        let grace: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          operation.then(
            () => {},
            () => {},
          ),
          new Promise<void>((resolve) => {
            grace = setTimeout(resolve, 1000);
          }),
        ]);
        if (grace) clearTimeout(grace);
        await this.trace(
          planningEvent('CANCELLATION', settled ? 'SETTLED' : 'PENDING', {
            code,
          }),
        );
      }
      await this.trace(
        planningEvent(phase, 'FAILED', { code, requestId, usage }),
      );
      if (detail) await capture([detail]);
      const message = detail
        ? detail.message
        : error instanceof PlanningValidationError
          ? error.message
          : code === 'PLANNING_TIMEOUT'
            ? `Tempo limite de ${this.timeoutMs / 1000}s do planejamento atingido; nenhuma nova tentativa automática.`
            : code === 'PLANNING_CANCELLED' || code === 'CANCELLED'
              ? 'Cancelamento solicitado; o estado remoto não é confirmado.'
              : code === 'TRANSPORT_FAILURE'
                ? 'Falha de transporte na chamada de planejamento; revise a conexão antes de repetir.'
                : code === 'PROVIDER_TIMEOUT'
                  ? 'O transporte do provedor atingiu o deadline da chamada; nenhuma nova tentativa automática.'
                  : code === 'PROVIDER_ERROR'
                    ? 'O provedor rejeitou ou não concluiu a chamada; revise o diagnóstico antes de repetir.'
                    : code === 'PROVIDER_RESPONSE_INVALID'
                      ? 'Resposta do provedor inválida para o contrato de planejamento.'
                      : code === 'PLAN_INVALID'
                        ? 'Plano rejeitado: contrato, fontes, regras ou timeline incompatíveis.'
                        : 'Contexto ou planejamento inválido; revise os pré-requisitos antes de consumir API.';
      return {
        ok: false,
        usage,
        diagnostics: [
          detail ?? { level: 'ERROR', code, message },
          ...(captureWarning
            ? [
                {
                  level: 'WARNING' as const,
                  code: 'REJECTED_CAPTURE_FAILED',
                  message: 'Não foi possível preservar o plano rejeitado.',
                  phase: 'PERSISTENCE',
                  jobId: context?.input.planningId,
                },
              ]
            : []),
          ...(operation && !settled
            ? [
                {
                  level: 'WARNING' as const,
                  code: 'ADAPTER_SETTLEMENT_PENDING',
                  message:
                    'Adaptador local ainda em encerramento controlado; o worker mantém o bloqueio e não inicia novas operações pagas até o encerramento.',
                },
              ]
            : []),
        ],
      };
    } finally {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
}
