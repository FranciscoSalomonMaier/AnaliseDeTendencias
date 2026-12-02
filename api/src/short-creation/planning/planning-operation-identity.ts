import { z } from 'zod';
import {
  planningResponseSchema,
  planningLimits,
  type PlanningResponse,
} from './planning.schema';
import { PlanningValidationError } from './planning-diagnostics';

export const operationGroups = [
  'visualOperations',
  'graphicOperations',
  'audioOperations',
] as const;
const categories = ['VISUAL', 'GRAPHIC', 'AUDIO'] as const;
const prefixes = ['visual', 'graphic', 'audio'] as const;
export const operationReferenceSchema = z
  .object({
    category: z.enum(categories),
    index: z.number().int().min(0).max(63),
  })
  .strict()
  .describe(
    'Zero-based position in the specified operation array; never a resource, clip or source ID.',
  );
/** Provider draft only. Domain/persisted plans retain their existing v1 contract. */
export const planningDraftEnvelopeSchema = planningResponseSchema
  .omit({
    visualOperations: true,
    graphicOperations: true,
    audioOperations: true,
    events: true,
    ruleDecisions: true,
  })
  .extend({
    operationIdentityVersion: z.literal(1),
    visualOperations: z
      .array(
        planningResponseSchema.shape.visualOperations.element.omit({
          id: true,
        }),
      )
      .min(1)
      .max(planningLimits.combinedVisualGraphicOperations),
    graphicOperations: z
      .array(
        planningResponseSchema.shape.graphicOperations.element.omit({
          id: true,
        }),
      )
      .max(planningLimits.combinedVisualGraphicOperations),
    audioOperations: z
      .array(
        planningResponseSchema.shape.audioOperations.element.omit({ id: true }),
      )
      .max(64),
    events: z
      .array(
        planningResponseSchema.shape.events
          .removeDefault()
          .element.omit({ operationIds: true })
          .extend({
            operationRefs: z.array(operationReferenceSchema).min(1).max(16),
          }),
      )
      .max(64)
      .default([]),
    ruleDecisions: z
      .array(
        planningResponseSchema.shape.ruleDecisions
          .removeDefault()
          .element.omit({ operationIds: true })
          .extend({ operationRefs: z.array(operationReferenceSchema).max(88) }),
      )
      .max(100)
      .default([]),
  })
  .strict();
export const deterministicOperationId = (
  group: (typeof operationGroups)[number],
  index: number,
) => {
  if (
    !operationGroups.includes(group) ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= 64
  )
    throw new PlanningValidationError(
      'OPERATION_REFERENCE_INVALID',
      'Posição de operação inválida.',
    );
  return `${prefixes[operationGroups.indexOf(group)]}_${String(index + 1).padStart(3, '0')}`;
};
/** Pure, repeatable compiler. Existing valid domain IDs are preserved, never repaired. */
export function compileOperationIdentity(raw: unknown): PlanningResponse {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !Object.hasOwn(raw, 'operationIdentityVersion')
  ) {
    const plan = planningResponseSchema.parse(raw);
    const ids = operationGroups.flatMap((g) => plan[g].map((o) => o.id));
    if (new Set(ids).size !== ids.length)
      throw new PlanningValidationError(
        'DUPLICATE_REFERENCE',
        'Identificador de operação duplicado.',
      );
    for (const item of [...plan.events, ...plan.ruleDecisions])
      if (item.operationIds.some((id) => !ids.includes(id)))
        throw new PlanningValidationError(
          'OPERATION_REFERENCE_INVALID',
          'Referência de operação inexistente.',
        );
    return plan;
  }
  const draft = planningDraftEnvelopeSchema.parse(raw);
  const resolve = (ref: z.infer<typeof operationReferenceSchema>) => {
    const group = operationGroups[categories.indexOf(ref.category)];
    if (!draft[group][ref.index])
      throw new PlanningValidationError(
        'OPERATION_REFERENCE_INVALID',
        'Referência de operação inexistente.',
        { phase: 'IDENTITY' },
      );
    return deterministicOperationId(group, ref.index);
  };
  const { operationIdentityVersion: _version, ...body } = draft;
  void _version;
  return planningResponseSchema.parse({
    ...body,
    ...Object.fromEntries(
      operationGroups.map((g) => [
        g,
        draft[g].map((o, i) => ({ ...o, id: deterministicOperationId(g, i) })),
      ]),
    ),
    events: draft.events.map(({ operationRefs, ...e }) => ({
      ...e,
      operationIds: operationRefs.map(resolve),
    })),
    ruleDecisions: draft.ruleDecisions.map(({ operationRefs, ...e }) => ({
      ...e,
      operationIds: operationRefs.map(resolve),
    })),
  });
}
/** Offline legacy investigation only; ambiguous names are never guessed from timing or prose. */
export function compileLegacyOperationIdentity(raw: unknown): PlanningResponse {
  const plan = planningResponseSchema.parse(raw);
  const locations = new Map<string, string[]>();
  for (const group of operationGroups)
    plan[group].forEach((o, i) =>
      locations.set(o.id, [
        ...(locations.get(o.id) ?? []),
        deterministicOperationId(group, i),
      ]),
    );
  const resolve = (id: string) => {
    const matches = locations.get(id) ?? [];
    if (matches.length !== 1)
      throw new PlanningValidationError(
        matches.length
          ? 'OPERATION_REFERENCE_AMBIGUOUS'
          : 'OPERATION_REFERENCE_INVALID',
        matches.length
          ? 'Referência de operação ambígua; resolução automática recusada.'
          : 'Referência de operação inexistente.',
        { phase: 'IDENTITY' },
      );
    return matches[0];
  };
  const events = plan.events.map((e) => ({
    ...e,
    operationIds: e.operationIds.map(resolve),
  }));
  const ruleDecisions = plan.ruleDecisions.map((e) => ({
    ...e,
    operationIds: e.operationIds.map(resolve),
  }));
  return {
    ...plan,
    ...Object.fromEntries(
      operationGroups.map((g) => [
        g,
        plan[g].map((o, i) => ({ ...o, id: deterministicOperationId(g, i) })),
      ]),
    ),
    events,
    ruleDecisions,
  };
}
