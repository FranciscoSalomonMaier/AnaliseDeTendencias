import {
  temporalPlanningContract,
  temporalFeasibility,
} from './planning-temporal-contract';
import type { PlanningContext } from './planning-context';
import { editingResourceRegistry } from '../resources/editing-resource.registry';
import {
  planningResourceInventory,
  resourceGuidance,
} from './planning-eligibility';
/** Provider projection only. Full authority, contracts, knowledge and catalog remain
 * unchanged in PlanningContext for local validation, fingerprints and replay. */
export function planningWireContext(context: PlanningContext) {
  const inventory = planningResourceInventory(context);
  const eligible = new Set(
    inventory.filter((r) => r.eligible).map((r) => r.id),
  );
  const definitions = editingResourceRegistry.filter((d) => eligible.has(d.id));
  const restrictionCounts = new Map<string, number>();
  for (const d of definitions)
    for (const restriction of d.restrictions)
      restrictionCounts.set(
        restriction,
        (restrictionCounts.get(restriction) ?? 0) + 1,
      );
  const sharedRestrictions = [...restrictionCounts]
    .filter(([, n]) => n > 1)
    .map(([text]) => text);
  const catalog = definitions.map((d) => {
    const row = inventory.find((r) => r.id === d.id)!;
    const rules = resourceGuidance(context, d.id);
    const preferenceRefs = context.preferenceMapping
      .filter((p) => p.resources.some((r) => r.id === d.id))
      .map((p) => p.preference);
    return {
      id: d.id,
      version: d.version,
      purpose: d.name,
      description: d.description,
      scopes: d.scopes,
      changesDuration: d.changesDuration,
      prerequisites: row.prerequisites,
      restrictions: d.restrictions.filter(
        (t) => !sharedRestrictions.includes(t),
      ),
      sharedRestrictionIds: d.restrictions
        .filter((t) => sharedRestrictions.includes(t))
        .map((t) => sharedRestrictions.indexOf(t)),
      whenUse: rules
        .filter((r) =>
          ['RECOMMENDED', 'OPTIONAL', 'REQUIRED'].includes(r.level),
        )
        .map((r) => r.id),
      whenAvoid: rules
        .filter((r) => ['FORBIDDEN', 'DISCOURAGED'].includes(r.level))
        .map((r) => r.id),
      preferences: preferenceRefs,
    };
  });
  const origins: PlanningContext['knowledge']['guidance'][number]['origin'][] =
    [...context.knowledge.profiles];
  const guidance = context.knowledge.guidance.map((rule) => {
    let origin = origins.findIndex(
      (o) => JSON.stringify(o) === JSON.stringify(rule.origin),
    );
    if (origin === -1) {
      origin = origins.length;
      origins.push(rule.origin);
    }
    const { origin: _origin, ...body } = rule;
    const mapping = context.knowledgeMapping.find(
      (m) => m.guidanceId === rule.id,
    )!;
    return {
      ...body,
      originRef: origin,
      resourceBindings: mapping.resources.map((m) => ({
        intent: m.intent,
        resourceIds: m.resources.map((r) => r.id),
      })),
    };
  });
  const {
    guidance: _guidance,
    profiles: _profiles,
    ...knowledge
  } = context.knowledge;
  return {
    input: context.input, // Evidence, literal texts, ranking, script, preferences unchanged.
    plannerContract: context.plannerContract,
    temporal: {
      ...temporalPlanningContract(context.input),
      feasibility: temporalFeasibility(context),
    },
    knowledge: { ...knowledge, profiles: origins, guidance },
    resourceSemantics: {
      parameters:
        'Canonical structural contracts are supplied once by the API structured output schema; domain checks remain mandatory.',
      rules:
        'originRef indexes knowledge.profiles; whenUse/whenAvoid reference complete guidance IDs; preserve conditions, exceptions, conflicts and precedence. REQUIRED_OPTION means a choice in a required group, never every mapped option.',
      preferences:
        'Resource preference keys reference input.editorialPreferences.resources. PREFER/AVOID are editorial preferences, never hard permissions.',
      sharedRestrictions,
    },
    catalog,
    unavailableResources: inventory
      .filter((r) => !r.eligible)
      .map((r) => ({ id: r.id, reasons: r.reasons })),
  };
}
