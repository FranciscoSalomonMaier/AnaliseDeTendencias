import { temporalFeasibility } from './planning-temporal-contract';
import { planningResourceInventory } from './planning-eligibility';
import { contextInputSchema, type PlanningInput } from './planning.schema';
import type { PlanningContext } from './planning-context';
import { PlanningValidationError } from './planning-diagnostics';
/** Deterministic prerequisites. No model invocation, media mutation or paid analysis. */
export function preflightMaterials(context: PlanningContext) {
  const feasibility = temporalFeasibility(context);
  if (feasibility.status === 'INFEASIBLE')
    throw new PlanningValidationError(
      feasibility.code,
      'Duração ou evidência obrigatória sem frames executáveis; revise os materiais antes de consumir API.',
    );
  const { input } = context;
  if (
    !context.capabilities.some((c) => c.id === 'CUT' && c.available) ||
    (input.classification.videoType === 'TOP_X' &&
      !context.capabilities.some(
        (c) => c.id === 'RANKING_PANEL' && c.available,
      ))
  )
    throw new PlanningValidationError(
      'REQUIRED_RESOURCE_UNAVAILABLE',
      'Recursos obrigatórios de corte ou apresentação do ranking indisponíveis. Revise o ambiente antes de consumir API.',
    );
  if (
    input.narration.mode === 'WITH_NARRATION' &&
    !input.audios.some((a) => a.role === 'NARRATION')
  )
    throw new PlanningValidationError(
      'NARRATION_REQUIRED',
      'Gere ou forneça a narração aprovada antes de planejar.',
    );
  if (
    input.narration.mode === 'WITHOUT_NARRATION' &&
    input.audios.some((a) => a.role === 'NARRATION')
  )
    throw new PlanningValidationError(
      'NARRATION_FORBIDDEN',
      'O modo sem narração não pode fornecer uma faixa NARRATION.',
    );
  for (const rule of context.knowledgeMapping.filter(
    (r) => r.level === 'REQUIRED',
  ))
    for (const intent of rule.resources)
      if (!intent.resources.some((r) => r.available))
        throw new PlanningValidationError(
          'REQUIRED_RESOURCE_UNAVAILABLE',
          'Um recurso obrigatório para esta configuração está indisponível. Revise a classificação ou o ambiente antes de consumir API.',
        );
}

export function preflightRankingMetadata(input: {
  classification?: PlanningInput['classification'];
  ranking?: unknown;
}) {
  if (input.classification?.videoType !== 'TOP_X') return;
  const result = contextInputSchema.shape.ranking.safeParse(input.ranking);
  if (!result.success || !result.data)
    throw new PlanningValidationError(
      'RANKING_EVIDENCE_REQUIRED',
      'TOP_X exige critério editorial, posições, itens e referências a evidências. Configure o ranking antes de consumir API.',
    );
  const positions = result.data.items
    .map((i) => i.position)
    .sort((a, b) => a - b);
  if (positions.some((p, i) => p !== i + 1))
    throw new PlanningValidationError(
      'RANKING_POSITIONS_INVALID',
      'Informe posições únicas e consecutivas de 1 até a quantidade de itens.',
    );
}

export function preflightPlanningContext(context: PlanningContext) {
  preflightMaterials(context);
  preflightRankingMetadata(context.input);
  const eligible = new Set(
    planningResourceInventory(context)
      .filter((r) => r.eligible)
      .map((r) => r.id),
  );
  if (
    !eligible.has('CUT') ||
    (context.input.classification.videoType === 'TOP_X' &&
      !eligible.has('RANKING_PANEL')) ||
    context.knowledgeMapping
      .filter((r) => r.level === 'REQUIRED')
      .some((rule) =>
        rule.resources.some(
          (intent) => !intent.resources.some((r) => eligible.has(r.id)),
        ),
      )
  )
    throw new PlanningValidationError(
      'REQUIRED_RESOURCE_UNAVAILABLE',
      'Recurso obrigatório sem pré-requisitos elegíveis para este projeto; revise os materiais antes de consumir API.',
    );
  const { input } = context;
  if (input.classification.videoType === 'TOP_X') {
    if (!input.ranking)
      throw new PlanningValidationError(
        'RANKING_EVIDENCE_REQUIRED',
        'TOP_X exige critério editorial, posições, itens e evidências vinculadas às fontes. Configure o ranking antes de consumir API.',
      );
    const positions = input.ranking.items
      .map((i) => i.position)
      .sort((a, b) => a - b);
    if (positions.some((p, i) => p !== i + 1))
      throw new PlanningValidationError(
        'RANKING_POSITIONS_INVALID',
        'Informe posições únicas e consecutivas de 1 até a quantidade de itens.',
      );
    for (const item of input.ranking.items) {
      if (
        !item.observationIds.length ||
        item.observationIds.some(
          (id) =>
            !input.observations.some(
              (o) =>
                o.id === id && (o.confidence === undefined || o.confidence > 0),
            ),
        )
      )
        throw new PlanningValidationError(
          'RANKING_EVIDENCE_REQUIRED',
          'Cada item do ranking precisa de evidência existente e utilizável de uma fonte autorizada.',
        );
    }
  }
}
