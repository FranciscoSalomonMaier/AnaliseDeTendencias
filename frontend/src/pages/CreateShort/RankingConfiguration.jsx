import { useState } from "react";
import { shorts } from "../../services/shortCreationService";
import { rankingPayload, SUBJECTIVE_RANKING } from "./rankingConfiguration";
const field =
  "mt-1 block w-full rounded-lg border border-border bg-background p-2 text-white";
export function RankingConfiguration({ project, locked, onSave, onDirty }) {
  const saved = project.data.ranking;
  const [criterion, setCriterion] = useState(
    saved?.criterion?.replace(SUBJECTIVE_RANKING, "") ?? "",
  );
  const [confirmed, setConfirmed] = useState(false);
  const [evidence, setEvidence] = useState(null);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  if (project.data.classification?.videoType !== "TOP_X") return null;
  const change = (index, patch) => {
    setRows(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
    onDirty?.();
  };
  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await shorts.rankingEvidence(project.id);
      setEvidence(data);
      setRows(
        data.sources.map((source) => {
          const old = saved?.items.find((item) =>
            item.observationIds.some((id) =>
              data.observations.some(
                (o) => o.id === id && o.sourceId === source.id,
              ),
            ),
          );
          return {
            sourceId: source.id,
            name: source.name,
            position: old?.position ?? "",
            label: old?.label ?? source.name,
            observationId: old?.observationIds[0] ?? "",
          };
        }),
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  async function save() {
    setError("");
    try {
      await onSave(
        rankingPayload(
          criterion,
          rows,
          evidence?.observations ?? [],
          confirmed,
        ),
      );
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <h3 className="font-semibold">Ranking editorial</h3>
      <p>
        Informe o critério e escolha as posições. A ordem é uma decisão
        editorial subjetiva; os acontecimentos precisam ter evidências nas
        fontes enviadas.
      </p>
      <p>
        {saved
          ? "Há um ranking salvo. Recarregue as evidências para revisá-lo."
          : "Configure o ranking antes de gerar o plano. Sem ele, nenhuma chamada paga será iniciada."}
      </p>
      <button disabled={locked || loading} onClick={load}>
        {loading
          ? "Consultando cache…"
          : "Carregar evidências em cache (sem consumir API)"}
      </button>
      {error && <p role="alert">{error}</p>}
      {evidence && (
        <>
          <label className="block">
            Critério editorial
            <input
              className={field}
              disabled={locked}
              maxLength={800}
              value={criterion}
              onChange={(e) => {
                setCriterion(e.target.value);
                onDirty?.();
              }}
            />
          </label>
          {rows.map((row, index) => (
            <div
              className="space-y-2 border-t border-border pt-3"
              key={row.sourceId}
            >
              <p>{row.name}</p>
              <label className="block">
                Posição
                <input
                  className={field}
                  aria-label={`Posição de ${row.name}`}
                  type="number"
                  min={1}
                  max={rows.length}
                  value={row.position}
                  disabled={locked}
                  onChange={(e) => change(index, { position: e.target.value })}
                />
              </label>
              <label className="block">
                Identificação do item
                <input
                  className={field}
                  value={row.label}
                  maxLength={1000}
                  disabled={locked}
                  onChange={(e) => change(index, { label: e.target.value })}
                />
              </label>
              <label className="block">
                Evidência visual
                <select
                  className={field}
                  value={row.observationId}
                  disabled={locked}
                  onChange={(e) =>
                    change(index, { observationId: e.target.value })
                  }
                >
                  <option value="">Selecione um trecho analisado</option>
                  {evidence.observations
                    .filter((o) => o.sourceId === row.sourceId)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.interval.start.toFixed(2)}–
                        {o.interval.end.toFixed(2)}s ·{" "}
                        {o.description.slice(0, 100)}
                      </option>
                    ))}
                </select>
              </label>
              {row.observationId && (
                <p className="text-sm text-muted-foreground">
                  {
                    evidence.observations.find(
                      (o) => o.id === row.observationId,
                    )?.description
                  }
                </p>
              )}
            </div>
          ))}
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={locked}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            Confirmo que esta ordem é uma escolha editorial subjetiva, não uma
            classificação factual comprovada.
          </label>
          <button disabled={locked || loading || !confirmed} onClick={save}>
            Salvar ranking editorial
          </button>
        </>
      )}
    </div>
  );
}
