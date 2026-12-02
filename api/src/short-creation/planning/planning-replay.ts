import { diagnosePlanningComposition } from './planning-composition-diagnostics';
import { isDeepStrictEqual } from 'node:util';
import { PlanningValidationError } from './planning-diagnostics';
import { compileOperationIdentity } from './planning-operation-identity';
import { normalizeProviderResponse } from './planning-model.schema';
import {
  planningProviderSchemaForContext,
  planningProviderDraftSchemaForContext,
} from './planning-model.schema';
import { buildPlanningContext } from './planning-context';
import { validatePlanningResponse } from './planning-validator';
import { validatePlanningResource } from './planning-resource-validation';
import { diagnosticFromError } from './planning-diagnostics';
import {
  planningResponseSchema,
  type PlanningDiagnostic,
} from './planning.schema';
import { RejectedPlanStore } from './planning-rejections';
/** No application bootstrap, database, providers, subprocesses or media execution. */
export async function replayRejectedPlan(
  store: RejectedPlanStore,
  projectId: string,
  jobId: string,
) {
  const artifact = await store.load(projectId, jobId);
  const diagnostics: PlanningDiagnostic[] = [];
  let valid = false;
  let blocked: string[] = [];
  try {
    const context = buildPlanningContext(artifact.input, {
      authorizedAssetIds: new Set(artifact.authorizedAssetIds),
      capabilities: artifact.capabilities,
    });
    if (artifact.providerResponse !== undefined) {
      try {
        const draft =
          typeof artifact.providerResponse === 'object' &&
          artifact.providerResponse !== null &&
          Object.hasOwn(artifact.providerResponse, 'operationIdentityVersion');
        const parsed = (
          draft
            ? planningProviderDraftSchemaForContext(context)
            : planningProviderSchemaForContext(context)
        ).parse(artifact.providerResponse);
        if (
          draft &&
          !isDeepStrictEqual(
            compileOperationIdentity(normalizeProviderResponse(parsed)),
            artifact.plan,
          )
        )
          throw new PlanningValidationError(
            'OPERATION_IDENTITY_MISMATCH',
            'Captura incompatível com a compilação determinística da resposta.',
            { phase: 'IDENTITY' },
          );
      } catch (e) {
        return {
          reportVersion: 1,
          projectId,
          jobId,
          valid: false,
          firstFailure: diagnosticFromError(e, { phase: 'PARSING', jobId }),
          diagnostics: [diagnosticFromError(e, { phase: 'PARSING', jobId })],
          contractHash: artifact.contractHash,
          originalDiagnosticCodes: artifact.diagnostics.map((d) => d.code),
          paidCalls: 0,
          rendered: false,
        };
      }
    }
    try {
      const result = validatePlanningResponse(artifact.plan, context);
      diagnostics.push(...result.diagnostics);
      valid = !result.diagnostics.some((d) => d.level === 'ERROR');
    } catch (e) {
      diagnostics.push(diagnosticFromError(e, { phase: 'VALIDATION', jobId }));
    }
    // Only independent checks are collected after a first failure. Never continue a
    // temporal compiler with invalid graph state or mutate the captured plan.
    if (!valid) {
      const structure = planningResponseSchema.safeParse(artifact.plan);
      if (structure.success) {
        const report = diagnosePlanningComposition(structure.data, context);
        diagnostics.push(...report.diagnostics);
        blocked = report.blocked;
      }
      if (structure.success)
        for (const group of [
          'visualOperations',
          'graphicOperations',
          'audioOperations',
        ] as const) {
          for (const [index, operation] of structure.data[group].entries()) {
            const location = {
              phase: 'RESOURCE',
              path: `${group}[${index}].usage`,
              operationId: operation.id,
              resourceId: operation.usage.resourceId,
              jobId,
            };
            try {
              validatePlanningResource(operation.usage, context.capabilities);
            } catch (e) {
              diagnostics.push(diagnosticFromError(e, location));
            }
            if (
              operation.observationIds.some(
                (id) => !context.input.observations.some((o) => o.id === id),
              )
            )
              diagnostics.push({
                ...location,
                level: 'ERROR',
                code: 'REFERENCE_INVALID',
                path: `${group}[${index}].observationIds`,
                message: 'Referência de observação inexistente.',
              });
          }
        }
    }
  } catch (e) {
    diagnostics.push(diagnosticFromError(e, { phase: 'CONTEXT', jobId }));
  }
  const unique = diagnostics
    .filter(
      (d, i, all) =>
        all.findIndex(
          (x) =>
            x.code === d.code &&
            x.path === d.path &&
            x.operationId === d.operationId,
        ) === i,
    )
    .map((d) => ({ ...d, jobId }));
  return {
    reportVersion: 1,
    projectId,
    jobId,
    valid,
    blocked,
    firstFailure: unique.find((d) => d.level === 'ERROR') ?? null,
    diagnostics: unique,
    contractHash: artifact.contractHash,
    originalDiagnosticCodes: artifact.diagnostics.map((d) => d.code),
    paidCalls: 0,
    rendered: false,
  };
}
