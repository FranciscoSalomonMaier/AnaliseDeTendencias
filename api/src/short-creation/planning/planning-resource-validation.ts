import { z } from 'zod';
import { resourceUsageSchema } from '../resources/editing-resource.schema';
import { editingResourceRegistry } from '../resources/editing-resource.registry';
import { validateResourceUsage } from '../resources/editing-resource.validator';
import type { ResourceCapability } from '../resources/editing-resource.types';
import {
  PlanningValidationError,
  safePath,
  validationStep,
} from './planning-diagnostics';
/** Planning-only boundary. The shared executor and LEGACY are unchanged. */
export function validatePlanningResource(
  input: unknown,
  capabilities: readonly ResourceCapability[],
) {
  const value = validationStep({ phase: 'RESOURCE' }, () =>
    resourceUsageSchema.parse(input),
  );
  const fail = (code: string, message: string, path: string): never => {
    throw new PlanningValidationError(code, message, {
      phase: 'RESOURCE',
      path,
      resourceId: value.resourceId,
    });
  };
  const def = editingResourceRegistry.find((d) => d.id === value.resourceId);
  if (!def)
    return fail(
      'RESOURCE_UNKNOWN',
      'Recurso inexistente no catálogo.',
      'resourceId',
    );
  if (value.resourceVersion !== def.version)
    return fail(
      'VERSION_INCOMPATIBLE',
      'Versão de recurso incompatível.',
      'resourceVersion',
    );
  if (
    !capabilities.some(
      (c) => c.id === def.id && c.version === def.version && c.available,
    )
  )
    return fail(
      'RESOURCE_UNAVAILABLE',
      'Recurso indisponível neste ambiente.',
      'resourceId',
    );
  if (!def.scopes.includes(value.target.scope))
    return fail(
      'RESOURCE_SCOPE_INVALID',
      'Escopo incompatível com o recurso.',
      'target.scope',
    );
  if (
    (def.id === 'CONCAT' &&
      (value.target.scope !== 'COMPOSITION' || !value.target.clipIds)) ||
    (['COMPOSITION', 'TEXT_AND_GRAPHICS', 'AUDIO'].includes(def.category) &&
      def.id !== 'CONCAT' &&
      (value.target.scope !== 'COMPOSITION' || !value.target.clipId))
  )
    return fail(
      'RESOURCE_TARGET_INVALID',
      'Alvo incompatível com o recurso.',
      'target',
    );
  if (!def.parametersSchema)
    return fail(
      'RESOURCE_UNAVAILABLE',
      'Recurso sem contrato executável.',
      'parameters',
    );
  try {
    def.parametersSchema.parse(value.parameters);
  } catch (e) {
    if (e instanceof z.ZodError)
      return fail(
        'RESOURCE_PARAMETERS_INVALID',
        'Parâmetros incompatíveis com o recurso.',
        'parameters' +
          (e.issues[0]?.path.length ? '.' + safePath(e.issues[0].path) : ''),
      );
    throw e;
  }
  return validateResourceUsage(value, capabilities);
}
