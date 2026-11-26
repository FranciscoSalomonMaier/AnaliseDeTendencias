export const SUBJECTIVE_RANKING = "Ordem editorial subjetiva: ";
export function rankingPayload(criterion, rows, observations, confirmed) {
  if (!confirmed)
    throw Error("Confirme que a ordem é uma escolha editorial subjetiva.");
  const text = criterion.trim();
  if (!text || text.length > 800 || !rows.length || rows.length > 20)
    throw Error("Informe o critério e os itens do ranking.");
  const positions = rows.map((r) => Number(r.position)).sort((a, b) => a - b);
  if (positions.some((p, i) => !Number.isInteger(p) || p !== i + 1))
    throw Error(
      "Informe posições únicas e consecutivas de 1 até a quantidade de itens.",
    );
  const items = rows.map((r) => {
    const observation = observations.find(
      (o) => o.id === r.observationId && o.sourceId === r.sourceId,
    );
    if (!observation || !r.label.trim() || r.label.trim().length > 1000)
      throw Error(
        "Identifique cada item e escolha uma evidência existente da fonte correta.",
      );
    return {
      position: Number(r.position),
      label: r.label.trim(),
      observationIds: [observation.id],
    };
  });
  return { ranking: { criterion: SUBJECTIVE_RANKING + text, items } };
}
