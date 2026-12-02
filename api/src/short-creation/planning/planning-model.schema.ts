import { planningDraftEnvelopeSchema } from './planning-operation-identity';
import {
  eligibleParameterVariants,
  planningResourceInventory,
} from './planning-eligibility';
import type { PlanningContext } from './planning-context';
import { RESOURCE_COMPOSITION_MAX_OPERATIONS } from '../resources/editing-resource.schema';
import { z } from 'zod';
import { editingResourceRegistry } from '../resources/editing-resource.registry';
import {
  resourceUsageSchema,
  resourceTargetSchema,
  assetIdSchema,
} from '../resources/editing-resource.schema';
import {
  planningResponseSchema,
  type PlanningResponse,
} from './planning.schema';
/** Provider-facing strict alternatives derived from the central registry. No free-form
 * parameter record is sent to a structured-output provider. Domain checks still run. */
/** Derive allowed targets from each official resource; do not send the full target
 * union for every resource. Cross-field/time refinements still belong to the domain. */
function resourceTarget(
  definition: (typeof editingResourceRegistry)[number],
  context?: PlanningContext,
) {
  const alternatives: z.ZodType[] = resourceTargetSchema.options.filter(
    (target) => definition.scopes.includes(target.shape.scope.value),
  );
  const targets = alternatives.map((raw) => {
    let target = raw;
    if (
      context &&
      raw instanceof z.ZodObject &&
      definition.category !== 'AUDIO'
    ) {
      const alias = z.enum(
        context.plannerContract.identifiers.clipAliasCandidates as [
          string,
          ...string[],
        ],
      );
      const shape = Object.fromEntries(
        Object.entries(raw.shape).map(([key, value]) => [
          key,
          ['sourceId', 'clipId', 'fromClipId', 'toClipId'].includes(key)
            ? (value as z.ZodType).isOptional()
              ? alias.optional()
              : alias
            : key === 'clipIds'
              ? z.array(alias).min(2).max(8).optional()
              : value,
        ]),
      );
      target = z.object(shape).strict();
    }
    if (
      !(target instanceof z.ZodObject) ||
      target.shape.scope.value !== 'COMPOSITION'
    )
      return target;
    return definition.id === 'CONCAT'
      ? z
          .object({
            scope: z.literal('COMPOSITION'),
            clipIds: z
              .array(
                context
                  ? z.enum(
                      context.plannerContract.identifiers
                        .clipAliasCandidates as [string, ...string[]],
                    )
                  : assetIdSchema,
              )
              .min(2)
              .max(8),
          })
          .strict()
      : z
          .object({
            scope: z.literal('COMPOSITION'),
            clipId:
              context && definition.category !== 'AUDIO'
                ? z.enum(
                    context.plannerContract.identifiers.clipAliasCandidates as [
                      string,
                      ...string[],
                    ],
                  )
                : assetIdSchema,
          })
          .strict();
  });
  if (!targets.length) throw Error('Recurso sem alvo estruturado.');
  return targets.length === 1
    ? targets[0]
    : z.union(targets as [z.ZodType, z.ZodType, ...z.ZodType[]]);
}
function operations(
  category: 'VISUAL' | 'GRAPHICS' | 'AUDIO',
  max: number,
  context?: PlanningContext,
) {
  const definitions = editingResourceRegistry.filter((d) =>
    category === 'GRAPHICS'
      ? d.category === 'TEXT_AND_GRAPHICS'
      : category === 'AUDIO'
        ? d.category === 'AUDIO'
        : !['AUDIO', 'TEXT_AND_GRAPHICS'].includes(d.category),
  );
  const inventory = context ? planningResourceInventory(context) : undefined;
  const eligible = definitions.filter(
    (d) => !inventory || inventory.find((r) => r.id === d.id)!.eligible,
  );
  const alternatives = eligible.map((d) =>
    z
      .object({
        ...resourceUsageSchema.shape,
        target: resourceTarget(d, context),
        resourceId: z.literal(d.id),
        resourceVersion: z.literal(d.version),
        parameters: contextualParameters(d, context),
      })
      .strict(),
  );
  if (!alternatives.length)
    return z.array(z.object({ unavailable: z.literal(true) }).strict()).max(0);
  const usage =
    alternatives.length === 1
      ? alternatives[0]
      : z.union(
          alternatives as [
            (typeof alternatives)[number],
            (typeof alternatives)[number],
            ...(typeof alternatives)[number][],
          ],
        );
  return z
    .array(
      z
        .object({
          ...planningResponseSchema.shape.visualOperations.element.shape,
          ...(context
            ? {
                observationIds: context.input.observations.length
                  ? z
                      .array(
                        z.enum(
                          context.input.observations.map((o) => o.id) as [
                            string,
                            ...string[],
                          ],
                        ),
                      )
                      .max(16)
                      .default([])
                  : z.array(assetIdSchema).max(0).default([]),
              }
            : {}),
          usage,
        })
        .strict(),
    )
    .max(max);
}
function contextualParameters(
  definition: (typeof editingResourceRegistry)[number],
  context?: PlanningContext,
): z.ZodType {
  const original = definition.parametersSchema!;
  if (!context) return original;
  const variants = eligibleParameterVariants(definition, context).map((base) =>
    contextualObjectParameters(definition, base, context),
  );
  if (!variants.length) throw Error('Recurso sem variante elegível.');
  return variants.length === 1
    ? variants[0]
    : z.union(variants as [z.ZodType, z.ZodType, ...z.ZodType[]]);
}
function contextualObjectParameters(
  definition: (typeof editingResourceRegistry)[number],
  base: z.ZodType,
  context: PlanningContext,
): z.ZodType {
  if (!(base instanceof z.ZodObject)) return base;
  const shape = base.shape,
    patch: Record<string, z.ZodType> = {};
  const sourceIds =
    definition.id === 'ORIGINAL_AUDIO'
      ? context.input.videos.filter((v) => v.hasAudio).map((v) => v.metadata.id)
      : context.input.audios
          .filter((a) =>
            definition.id === 'NARRATION'
              ? a.role === 'NARRATION'
              : definition.id === 'BACKGROUND_MUSIC'
                ? ['MUSIC', 'AMBIENCE'].includes(a.role)
                : definition.id === 'SOUND_EFFECT'
                  ? a.role === 'EFFECT'
                  : true,
          )
          .map((a) => a.metadata.id);
  if (shape.assetId && context.input.images.length)
    patch.assetId = z.enum(
      context.input.images.map((i) => i.id) as [string, ...string[]],
    );
  if (shape.sourceId && sourceIds.length)
    patch.sourceId = z.enum(sourceIds as [string, ...string[]]);
  for (const key of [
    'timelineStart',
    'timelineEnd',
    ...(definition.category === 'TEXT_AND_GRAPHICS' ? ['start', 'end'] : []),
  ])
    if (shape[key]) {
      const bounded = z
        .number()
        .finite()
        .min(0)
        .max(context.input.target.durationSeconds);
      patch[key] = (shape[key] as z.ZodType).isOptional()
        ? bounded.optional()
        : bounded;
    }
  if (shape.text) {
    const texts = context.plannerContract.text.exactTexts
      .map((t) => t.text)
      .filter((t) => shape.text.safeParse(t).success);
    if (texts.length)
      patch.text = z.enum([...new Set(texts)] as [string, ...string[]]);
  }
  if (definition.id === 'RANKING_PANEL' && context.input.ranking) {
    const element = shape.items.element as z.ZodObject;
    const options = context.input.ranking.items.map((i) =>
      element.safeExtend({
        position: z.literal(i.position),
        label: z.literal(i.label),
      }),
    );
    patch.items = z
      .array(
        options.length === 1
          ? options[0]
          : z.union([options[0], options[1], ...options.slice(2)]),
      )
      .min(options.length)
      .max(options.length);
  }
  return base.safeExtend(patch);
}
export function planningModelSchemaForContext(
  context?: PlanningContext,
): z.ZodType<PlanningResponse> {
  const shape = {
    ...planningResponseSchema.shape,
    visualOperations: operations(
      'VISUAL',
      RESOURCE_COMPOSITION_MAX_OPERATIONS,
      context,
    ).min(1),
    graphicOperations: operations(
      'GRAPHICS',
      RESOURCE_COMPOSITION_MAX_OPERATIONS,
      context,
    ),
    audioOperations: operations('AUDIO', 64, context),
  };
  if (context) {
    const ids = context.input.videos.map((v) => v.metadata.id) as [
      string,
      ...string[],
    ];
    shape.clips = z
      .array(
        z
          .object({
            clipId: z.enum(
              context.plannerContract.identifiers.clipAliasCandidates as [
                string,
                ...string[],
              ],
            ),
            sourceId: z.enum(ids),
          })
          .strict(),
      )
      .min(1)
      .max(8) as unknown as typeof shape.clips;
  }
  return z
    .object({
      ...shape,
      ...(context
        ? {
            planningId: z.literal(context.input.planningId),
            durationSeconds: z.literal(context.input.target.durationSeconds),
          }
        : {}),
    })
    .strict() as unknown as z.ZodType<PlanningResponse>;
}
export const planningModelResponseSchema = planningModelSchemaForContext();

/** Strict structured-output dialect: every field is required; absent optional/default
 * values travel as null. This adapter projection does not replace domain validation. */
function providerNode(schema: z.ZodType): z.ZodType {
  if (schema instanceof z.ZodOptional)
    return providerNode(schema.unwrap() as z.ZodType).nullable();
  if (schema instanceof z.ZodDefault)
    return providerNode(schema.removeDefault() as z.ZodType).nullable();
  if (schema instanceof z.ZodNullable)
    return providerNode(schema.unwrap() as z.ZodType).nullable();
  if (schema instanceof z.ZodObject)
    return z
      .object(
        Object.fromEntries(
          Object.entries(schema.shape).map(([key, value]) => [
            key,
            providerNode(value as z.ZodType),
          ]),
        ),
      )
      .strict();
  if (schema instanceof z.ZodArray)
    return schema.clone({
      ...schema.def,
      element: providerNode(schema.element as z.ZodType),
    });
  if (schema instanceof z.ZodUnion)
    return z.union(
      schema.options.map((o) => providerNode(o as z.ZodType)) as [
        z.ZodType,
        z.ZodType,
        ...z.ZodType[],
      ],
    );
  return schema;
}
export function planningProviderSchemaForContext(context: PlanningContext) {
  return providerNode(planningModelSchemaForContext(context));
}
export const planningProviderResponseSchema = providerNode(
  planningModelResponseSchema,
);
/** Null represents omission only in the provider dialect; no domain field is nullable. */
export function normalizeProviderResponse(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeProviderResponse);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== null)
        .map(([k, v]) => [k, normalizeProviderResponse(v)]),
    );
  return value;
}

/** Wire revision for backend-owned IDs. Legacy provider schemas remain for replay only. */
export function planningProviderDraftSchemaForContext(
  context?: PlanningContext,
) {
  const model = planningModelSchemaForContext(
    context,
  ) as unknown as z.ZodObject;
  const shape = model.shape;
  return providerNode(
    z
      .object({
        ...shape,
        operationIdentityVersion:
          planningDraftEnvelopeSchema.shape.operationIdentityVersion,
        ...Object.fromEntries(
          ['visualOperations', 'graphicOperations', 'audioOperations'].map(
            (group) => {
              const array = shape[group] as z.ZodArray<z.ZodObject>;
              return [
                group,
                array.clone({
                  ...array.def,
                  element: array.element.omit({ id: true }),
                }),
              ];
            },
          ),
        ),
        events: planningDraftEnvelopeSchema.shape.events,
        ruleDecisions: planningDraftEnvelopeSchema.shape.ruleDecisions,
      })
      .strict(),
  );
}
