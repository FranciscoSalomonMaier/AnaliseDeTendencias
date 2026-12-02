import { compileAudioComposition } from '../resources/audio/audio-compiler';
import { isDeepStrictEqual } from 'node:util';
import {
  planningResponseSchema,
  planningLimits,
  type PlanningDiagnostic,
} from './planning.schema';
import type { PlanningContext } from './planning-context';
import {
  compileLegacyOperationIdentity,
  deterministicOperationId,
  operationGroups,
} from './planning-operation-identity';
import { diagnosticFromError } from './planning-diagnostics';
import { validatePlanningResponse } from './planning-validator';
import { validatePlanningResource } from './planning-resource-validation';
import { validateVisualTimeline } from './planning-temporal';
import {
  resourceDuration,
  resourceInterval,
  toFrames,
  toSeconds,
} from '../resources/editing-resource.duration';

/** Operator-only pure investigation. No corrected plan is returned, persisted or approved.
 * Independent necessary checks are not a replacement for the production validator. */
export function diagnoseOperationIdentity(
  raw: unknown,
  context: PlanningContext,
) {
  const plan = planningResponseSchema.parse(raw);
  const diagnostics: PlanningDiagnostic[] = [];
  const check = (phase: string, work: () => unknown, path?: string) => {
    try {
      return { ok: true, value: work() };
    } catch (error) {
      diagnostics.push(
        diagnosticFromError(error, {
          phase,
          path,
          jobId: context.input.planningId,
        }),
      );
      return { ok: false };
    }
  };
  const add = (code: string, message: string, path: string) =>
    diagnostics.push({
      level: 'ERROR',
      code,
      message,
      path,
      phase: 'OFFLINE_INDEPENDENT',
      jobId: context.input.planningId,
    });
  const original = check('VALIDATION', () =>
    validatePlanningResponse(plan, context),
  );
  const identity = check('IDENTITY', () =>
    compileLegacyOperationIdentity(plan),
  );
  const positions = new Map<
    string,
    Array<{ group: (typeof operationGroups)[number]; index: number }>
  >();
  for (const group of operationGroups)
    plan[group].forEach((o, index) =>
      positions.set(o.id, [...(positions.get(o.id) ?? []), { group, index }]),
    );
  const ambiguousReferences = ['events', 'ruleDecisions'].flatMap((g) =>
    plan[g as 'events' | 'ruleDecisions'].flatMap((e, i) =>
      e.operationIds.flatMap((id) => {
        const matches = positions.get(id) ?? [];
        return matches.length === 1
          ? []
          : [{ path: `${g}[${i}].operationIds`, candidates: matches.length }];
      }),
    ),
  );
  // Technical projection ONLY: string references remain unresolved. Never feed it to an executor.
  const projected = {
    ...structuredClone(plan),
    ...Object.fromEntries(
      operationGroups.map((g) => [
        g,
        plan[g].map((o, i) => ({
          ...structuredClone(o),
          id: deterministicOperationId(g, i),
        })),
      ]),
    ),
  };
  const afterIdentityProjection = check('VALIDATION', () =>
    validatePlanningResponse(projected, context),
  );
  const resourceChecks = operationGroups.flatMap((g) =>
    plan[g].map((op, i) => ({
      path: `${g}[${i}].usage`,
      ...check(
        'RESOURCE',
        () => validatePlanningResource(op.usage, context.capabilities),
        `${g}[${i}].usage`,
      ),
    })),
  );
  const visual = check('TIMELINE', () =>
    validateVisualTimeline(projected, context),
  );
  if (
    plan.visualOperations.length + plan.graphicOperations.length >
    planningLimits.combinedVisualGraphicOperations
  )
    add(
      'LIMIT_EXCEEDED',
      'Limite visual e gráfico combinado excedido.',
      'visualOperations + graphicOperations',
    );
  for (const [i, clip] of plan.clips.entries())
    if (!context.input.videos.some((v) => v.metadata.id === clip.sourceId))
      add(
        'SOURCE_UNAUTHORIZED',
        'Fonte de vídeo não autorizada.',
        `clips[${i}].sourceId`,
      );
  // An exact CUT-only clock is known only for this explicitly restricted resource set.
  // Invalid non-clock effects do not authorize execution; no missing parameters are supplied.
  let selectedOriginalSeconds: number | null = null;
  let cutOnlySeconds: number | null = null;
  if (
    plan.visualOperations.every((o) =>
      ['CUT', 'DYNAMIC_ZOOM', 'CONCAT'].includes(o.usage.resourceId),
    )
  ) {
    const cuts = plan.visualOperations.filter(
      (o) => o.usage.resourceId === 'CUT',
    );
    selectedOriginalSeconds = cuts.reduce(
      (n, o) =>
        n +
        ('start' in o.usage.target
          ? o.usage.target.end - o.usage.target.start
          : 0),
      0,
    );
    const concatTargets = plan.visualOperations
      .filter((o) => o.usage.resourceId === 'CONCAT')
      .map((o) => o.usage.target);
    const complete =
      cuts.length === plan.clips.length &&
      new Set(
        cuts.map((o) =>
          o.usage.target.scope === 'SOURCE_INTERVAL'
            ? o.usage.target.sourceId
            : '',
        ),
      ).size === cuts.length &&
      concatTargets.length === 1 &&
      concatTargets[0].scope === 'COMPOSITION' &&
      concatTargets[0].clipIds?.length === cuts.length &&
      new Set(concatTargets[0].clipIds).size === cuts.length;
    if (complete && selectedOriginalSeconds < plan.durationSeconds - 1 / 30) {
      add(
        'SELECTION_DURATION_SHORTFALL',
        'Intervalos selecionados somam menos que o alvo sem recurso que estenda a duração; a compilação integral permanece bloqueada.',
        'visualOperations',
      );
      for (const [i, o] of plan.graphicOperations.entries())
        if (
          typeof o.usage.parameters.end === 'number' &&
          o.usage.parameters.end > selectedOriginalSeconds + 1 / 30
        )
          add(
            'GRAPHICS_EXCEEDS_SELECTED_DURATION',
            'Gráfico ultrapassa a soma bruta dos intervalos selecionados.',
            'graphicOperations[' + i + ']',
          );
    }
    const clocks = new Map<string, number>();
    for (const [i, op] of plan.visualOperations.entries()) {
      const u = op.usage,
        t = u.target;
      if (u.resourceId === 'CUT' && t.scope === 'SOURCE_INTERVAL') {
        const sourceId = plan.clips.find(
          (c) => c.clipId === t.sourceId,
        )?.sourceId;
        const v = context.input.videos.find((v) => v.metadata.id === sourceId);
        if (v) {
          const duration = check(
            'TIMELINE',
            () =>
              resourceDuration(
                validatePlanningResource(u, context.capabilities),
                [v.metadata.duration],
              ),
            `visualOperations[${i}]`,
          );
          if (duration.ok)
            clocks.set(
              t.sourceId,
              (duration.value as { outputSeconds: number }).outputSeconds,
            );
        }
      } else if (t.scope === 'CLIP_INTERVAL' && clocks.has(t.clipId))
        check(
          'TIMELINE',
          () =>
            resourceInterval(
              validatePlanningResource(u, context.capabilities),
              toFrames(clocks.get(t.clipId)!),
            ),
          `visualOperations[${i}].usage.target`,
        );
    }
    const concats = plan.visualOperations.filter(
      (o) => o.usage.resourceId === 'CONCAT',
    );
    const target = concats[0]?.usage.target;
    if (
      concats.length === 1 &&
      target?.scope === 'COMPOSITION' &&
      target.clipIds &&
      new Set(target.clipIds).size === target.clipIds.length &&
      target.clipIds.every((id) => clocks.has(id))
    ) {
      cutOnlySeconds = toSeconds(
        target.clipIds.reduce((n, id) => n + toFrames(clocks.get(id)!), 0),
      );
      if (Math.abs(cutOnlySeconds - plan.durationSeconds) > 1 / 60)
        add(
          'DURATION_INVALID',
          'Soma dos CUTs não atende à duração solicitada; não houve preenchimento ou ajuste.',
          'visualOperations',
        );
      for (const [i, o] of plan.graphicOperations.entries()) {
        const end = o.usage.parameters.end;
        if (typeof end === 'number' && end > cutOnlySeconds + 1 / 60)
          add(
            'GRAPHICS_INVALID',
            'Elemento excede a duração conhecida da composição de CUTs.',
            `graphicOperations[${i}].usage.parameters.end`,
          );
      }
    }
  }
  const permittedTexts = [
    ...context.input.displayTexts.map((t) => t.text),
    ...Object.values(context.input.script ?? {}),
    ...context.input.observations.map((o) => o.description),
    ...(context.input.ranking ? [context.input.ranking.criterion] : []),
  ];
  for (const [i, op] of plan.graphicOperations.entries()) {
    const p = op.usage.parameters;
    if (typeof p.text === 'string' && !permittedTexts.includes(p.text))
      add(
        'TEXT_EVIDENCE_INVALID',
        'Texto sem autorização literal no contexto.',
        `graphicOperations[${i}].usage.parameters.text`,
      );
    if (op.usage.resourceId === 'RANKING_PANEL') {
      const items = p.items as Array<{ position: number; label: string }>;
      if (
        !context.input.ranking ||
        !isDeepStrictEqual(
          items
            .map((i) => ({ position: i.position, label: i.label }))
            .sort((a, b) => a.position - b.position),
          context.input.ranking.items
            .map((i) => ({ position: i.position, label: i.label }))
            .sort((a, b) => a.position - b.position),
        )
      )
        add(
          'RANKING_INVALID',
          'Itens do painel divergem do ranking autorizado.',
          `graphicOperations[${i}]`,
        );
    }
  }
  for (const rule of context.knowledge.guidance.filter((r) =>
    ['REQUIRED', 'FORBIDDEN'].includes(r.level),
  )) {
    if (
      !plan.ruleDecisions.some(
        (d) => d.guidanceId === rule.id && d.status === 'SATISFIED',
      )
    )
      add(
        'HARD_RULE_UNSATISFIED',
        'Obrigação sem decisão explícita satisfeita.',
        `ruleDecisions.${rule.id}`,
      );
    if (
      rule.level === 'REQUIRED' &&
      rule.target === 'ranking.criterion' &&
      context.input.ranking &&
      !plan.graphicOperations.some(
        (o) => o.usage.parameters.text === context.input.ranking!.criterion,
      )
    )
      add(
        'RANKING_CRITERION_NOT_PRESENTED',
        'Critério editorial literal ausente dos gráficos.',
        'graphicOperations',
      );
  }
  // Necessary source-coverage check only; processed-span proof remains blocked if the timeline fails.
  if (context.input.ranking)
    for (const [index, item] of context.input.ranking.items.entries()) {
      const supported = item.observationIds.some((id) => {
        const evidence = context.input.observations.find((o) => o.id === id);
        return (
          evidence &&
          plan.visualOperations.some((o) => {
            const target = o.usage.target;
            return (
              o.usage.resourceId === 'CUT' &&
              target.scope === 'SOURCE_INTERVAL' &&
              plan.clips.find((c) => c.clipId === target.sourceId)?.sourceId ===
                evidence.sourceId &&
              target.start <= evidence.interval.start &&
              target.end >= evidence.interval.end
            );
          })
        );
      });
      if (!supported)
        add(
          'RANKING_SELECTION_EVIDENCE_GAP',
          'Nenhum CUT contém integralmente uma observação exigida para este item; não se inventou cobertura.',
          'ranking.items[' + index + ']',
        );
    }
  if (
    context.input.narration.mode === 'WITHOUT_NARRATION' &&
    plan.audioOperations.some((o) => o.usage.resourceId === 'NARRATION')
  )
    add(
      'NARRATION_INVALID',
      'Narração presente em modo sem narração.',
      'audioOperations',
    );
  const audioSources = [
    ...context.input.audios.map((a) => a.metadata),
    ...context.input.videos.flatMap((v) => (v.audio ? [v.audio] : [])),
  ];
  const audioCompilation = check('AUDIO_INDEPENDENT', () =>
    compileAudioComposition(
      {
        contractVersion: 1,
        duration: plan.durationSeconds,
        operations: plan.audioOperations.map((o) => o.usage),
        silentOutput: 'SILENT_TRACK',
      },
      audioSources,
    ),
  );
  const blocked = [] as string[];
  if (!visual.ok)
    blocked.push(
      'AUDIO_VIDEO_SYNCHRONIZATION',
      'EVENT_TEMPORAL_ALIGNMENT',
      'RANKING_SPAN_COVERAGE',
      'EXECUTOR_PREFLIGHT',
    );
  if (ambiguousReferences.length) blocked.push('EVENT_OPERATION_IDENTITY');
  return {
    diagnosticOnly: true,
    approved: false,
    persisted: false,
    rendered: false,
    originalValidatorPassed:
      original.ok &&
      !(
        original.value as
          ReturnType<typeof validatePlanningResponse> | undefined
      )?.diagnostics.some((d) => d.level === 'ERROR'),
    safeLegacyIdentityCompilation: identity.ok,
    identityProjectionValidatorPassed:
      afterIdentityProjection.ok &&
      !(
        afterIdentityProjection.value as
          ReturnType<typeof validatePlanningResponse> | undefined
      )?.diagnostics.some((d) => d.level === 'ERROR'),
    ambiguousReferences,
    counts: Object.fromEntries(operationGroups.map((g) => [g, plan[g].length])),
    mapping: operationGroups.flatMap((g) =>
      plan[g].map((_, i) => ({
        group: g,
        index: i,
        id: deterministicOperationId(g, i),
      })),
    ),
    resourcesChecked: resourceChecks.length,
    resourcesPassed: resourceChecks.filter((r) => r.ok).length,
    selectedOriginalSeconds,
    cutOnlySeconds,
    audioCompilationPassed: audioCompilation.ok,
    diagnostics,
    blocked,
  };
}
