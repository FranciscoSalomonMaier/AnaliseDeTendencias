import { planningProviderSchemaForContext } from './planning-model.schema';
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
  try {
    const context = buildPlanningContext(artifact.input, {
      authorizedAssetIds: new Set(artifact.authorizedAssetIds),
      capabilities: artifact.capabilities,
    });
    if (artifact.providerResponse !== undefined) {
      try {
        planningProviderSchemaForContext(context).parse(
          artifact.providerResponse,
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
    firstFailure: unique.find((d) => d.level === 'ERROR') ?? null,
    diagnostics: unique,
    contractHash: artifact.contractHash,
    originalDiagnosticCodes: artifact.diagnostics.map((d) => d.code),
    paidCalls: 0,
    rendered: false,
  };
}
