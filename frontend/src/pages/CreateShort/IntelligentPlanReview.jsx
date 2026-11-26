export function IntelligentPlanReview({
  record,
  generationBlocked,
  locked,
  onReview,
  onGenerate,
  enabled,
  analysisLimits,
  semantic,
  onSemanticChange,
}) {
  const operations = record
    ? [
        ...record.plan.visualOperations,
        ...record.plan.graphicOperations,
        ...record.plan.audioOperations,
      ]
    : [];
  return (
    <div className="space-y-4">
      <p>
        Edição inteligente: revise o plano antes de renderizar. Sem evidências
        semânticas, o planejamento deve ser técnico e conservador.
      </p>
      {onSemanticChange && (
        <label className="flex gap-2">
          <input
            type="checkbox"
            checked={!!semantic}
            disabled={locked || !enabled}
            onChange={(e) => onSemanticChange(e.target.checked)}
          />
          Analisar cenas e timestamps da narração (consome API; reutiliza cache)
        </label>
      )}
      {semantic && (
        <p className="text-sm text-muted-foreground">
          Até {analysisLimits?.scenes ?? 18} chamadas visuais,{" "}
          {analysisLimits?.frames ?? 54} frames e uma transcrição da narração,
          além do planejamento. O cache reduz chamadas repetidas. Estimativa em
          dólares indisponível sem preços e tokenização confiáveis.
        </p>
      )}
      <button
        disabled={locked || !enabled || !!generationBlocked}
        onClick={onGenerate}
      >
        Gerar novo plano com IA (consome API)
      </button>
      {generationBlocked && <p role="status">{generationBlocked}</p>}
      {!enabled && (
        <p role="status">Planejamento pago desabilitado no servidor.</p>
      )}
      {record && (
        <>
          <p>
            Estado: {record.status} · {record.plan.durationSeconds}s ·{" "}
            {record.plan.clips.length} trechos ·{" "}
            {record.context.narration.mode === "WITHOUT_NARRATION"
              ? "Sem narração"
              : "Com narração"}
          </p>
          <ol>
            {record.plan.clips.map((c) => (
              <li key={c.clipId}>
                Trecho {c.clipId} · fonte {c.sourceId}
              </li>
            ))}
          </ol>
          <ul>
            {operations.map((op) => (
              <li key={op.id}>
                {op.usage.resourceId}: {op.reason}
                {op.usage.parameters.text
                  ? ` · ${op.usage.parameters.text}`
                  : ""}
              </li>
            ))}
          </ul>
          {record.quality && (
            <details>
              <summary>Revisão de qualidade</summary>
              <p>
                Validações técnicas não substituem a revisão visual e a escuta
                do resultado.
              </p>
              <ul>
                {record.quality.criteria.map((c) => (
                  <li key={c.criterion}>
                    {c.criterion}: {c.note}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {record.diagnostics.map((d, i) => (
            <p role={d.level === "ERROR" ? "alert" : "status"} key={i}>
              {d.code}: {d.message}
            </p>
          ))}
          {record.status === "READY_FOR_REVIEW" && (
            <div className="flex gap-4">
              <button disabled={locked} onClick={() => onReview("APPROVE")}>
                Aprovar plano
              </button>
              <button disabled={locked} onClick={() => onReview("REJECT")}>
                Rejeitar plano
              </button>
            </div>
          )}
          <details>
            <summary>Detalhes técnicos do plano</summary>
            <pre className="overflow-auto text-xs">
              {JSON.stringify(record.plan, null, 2)}
            </pre>
          </details>
        </>
      )}
    </div>
  );
}
