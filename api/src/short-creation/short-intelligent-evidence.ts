import type {
  PlanningInput,
  PlanningDiagnostic,
} from './planning/planning.schema';
import type { ShortData } from './short.schema';
import { activeEditing } from './short-editing.schema';

// Lexical overlap is an explainable retrieval hint, never proof of a visual claim.
const stop = new Set(
  'a o os as um uma de do da dos das e em no na nos nas por para com que se ao à é são foi está nas'.split(
    ' ',
  ),
);
export function concepts(text: string) {
  return new Set(
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.filter((w) => w.length > 2 && !stop.has(w)) ?? [],
  );
}
export function sceneRelevance(
  text: string,
  description: string,
  confidence: number,
) {
  const query = concepts(text),
    observed = concepts(description);
  const overlap = [...query].filter((w) => observed.has(w)).length;
  return query.size
    ? Math.round(((100 * overlap) / query.size) * confidence)
    : 0;
}
export function evidenceInstructions(context: PlanningInput, data: ShortData) {
  const units =
    context.timedText.find((t) => t.kind === 'CAPTION')?.tokens ??
    (data.narrationText ?? '')
      .split(/(?<=[.!?])\s+/)
      .slice(0, 16)
      .map((text) => ({ text }));
  const matches = units.slice(0, 12).map((u, index) => ({
    segment: index + 1,
    ...('start' in u && 'end' in u ? { start: u.start, end: u.end } : {}),
    candidates: context.observations
      .map((o) => ({
        id: o.id,
        score: sceneRelevance(u.text, o.description, o.confidence ?? 0),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 2),
  }));
  return (
    '\nPreferências de referências aprovadas (somente estilo, sem copiar conteúdo): ' +
    JSON.stringify(activeEditing(data) ?? null) +
    '\nSugestões de busca lexical ponderadas por confiança, 0–100; não são garantia semântica/artística. Compare as descrições e a frase original, não invente correspondência: ' +
    JSON.stringify(matches)
  );
}
export function evidenceDiagnostics(
  context: PlanningInput,
  data: ShortData,
): PlanningDiagnostic[] {
  const diagnostics: PlanningDiagnostic[] = [];
  const warn = (code: string, message: string) =>
    diagnostics.push({ level: 'WARNING', code, message });
  if (context.observations.some((o) => (o.confidence ?? 0) < 0.6))
    warn(
      'LOW_VISUAL_CONFIDENCE',
      'Algumas descrições visuais possuem baixa confiança. Revise as amostras antes de aprovar.',
    );
  if (!context.observations.length)
    warn(
      'SEMANTIC_EVIDENCE_MISSING',
      'Sem evidências visuais: seleção técnica conservadora; revise a relação entre cenas e roteiro.',
    );
  else if (
    data.narrationText &&
    !context.observations.some(
      (o) =>
        sceneRelevance(data.narrationText!, o.description, o.confidence ?? 0) >=
        20,
    )
  )
    warn(
      'LOW_SCENE_CORRESPONDENCE',
      'Correspondência lexical baixa entre a narração e as cenas analisadas; revisão visual necessária.',
    );
  const voice = context.audios.find((a) => a.role === 'NARRATION');
  if (
    voice &&
    Math.abs(voice.metadata.duration - context.target.durationSeconds) > 0.5
  )
    warn(
      'NARRATION_DURATION_DIFFERENCE',
      'A duração real da narração difere da duração solicitada; preserve a fala e revise o início e o final da timeline.',
    );
  if (voice && !context.timedText.length)
    warn(
      'SPEECH_TIMESTAMPS_MISSING',
      'Sem timestamps reais da fala: não criar legendas sincronizadas nem destaque artificial de palavras.',
    );
  if (activeEditing(data))
    warn(
      'REFERENCE_REVIEW',
      'Características das referências são preferências; confira os recursos efetivamente presentes no plano. Música, efeitos e entonação não são inferidos dos frames.',
    );
  return diagnostics;
}

export interface EditingQualityReview {
  version: 1;
  criteria: Array<{
    criterion: string;
    status: 'REVIEW' | 'PREFLIGHT' | 'NOT_APPLICABLE';
    note: string;
  }>;
  diagnostics: PlanningDiagnostic[];
}
export function assessEditingQuality(
  context: PlanningInput,
  plan: import('./planning/planning.schema').PlanningResponse,
  spans: import('./planning/planning-temporal').PlannedSpan[],
  data: ShortData = {},
): EditingQualityReview {
  const diagnostics: PlanningDiagnostic[] = [];
  const warn = (code: string, message: string) =>
    diagnostics.push({ level: 'WARNING', code, message });
  const repeated = spans.some((a, i) =>
    spans
      .slice(0, i)
      .some(
        (b) =>
          a.sourceId === b.sourceId &&
          Math.min(a.sourceEnd, b.sourceEnd) -
            Math.max(a.sourceStart, b.sourceStart) >
            0.5,
      ),
  );
  if (repeated)
    warn(
      'REPEATED_SCENE_REVIEW',
      'Há reutilização de intervalos da mesma fonte. Confirme se a repetição é intencional.',
    );
  if (
    spans.length > 2 &&
    Math.max(...spans.map((s) => s.duration)) -
      Math.min(...spans.map((s) => s.duration)) <
      0.05
  )
    warn(
      'UNIFORM_PACING_REVIEW',
      'Os planos têm duração uniforme. Revise mudanças de assunto e pausas da narração.',
    );
  const voice = context.audios.find((a) => a.role === 'NARRATION');
  const hasCaptions = plan.graphicOperations.some((o) =>
    ['CAPTIONS', 'WORD_HIGHLIGHT'].includes(o.usage.resourceId),
  );
  if (voice && context.timedText.length && !hasCaptions)
    warn(
      'CAPTIONS_NOT_SELECTED',
      'Há timestamps de fala disponíveis, mas o plano não utiliza legendas.',
    );
  // Compare actual selected source/time windows with the phrase played in each timeline window.
  const sourcePhrases =
    context.timedText.find(
      (t) => t.kind === 'CAPTION' && t.sourceId === voice?.metadata.id,
    )?.tokens ?? [];
  const voiceClips = plan.audioOperations.filter(
    (o) =>
      o.usage.resourceId === 'NARRATION' &&
      o.usage.parameters.sourceId === voice?.metadata.id,
  );
  const complexVoiceClock = voiceClips.some(
    (o) =>
      Number(o.usage.parameters.rate ?? 1) !== 1 ||
      Number(o.usage.parameters.repeat ?? 1) !== 1 ||
      o.usage.parameters.endBehavior === 'LOOP',
  );
  if (complexVoiceClock)
    warn(
      'VOICE_CLOCK_REVIEW',
      'A narração foi acelerada, repetida ou colocada em loop. Preserve a voz original e revise a sincronização; a associação simples por frase não foi aplicada.',
    );
  const phrases = (complexVoiceClock ? [] : sourcePhrases).flatMap((t) =>
    voiceClips.flatMap((o) => {
      const p = o.usage.parameters;
      const start = Number(p.sourceStart ?? 0),
        end = Number(p.sourceEnd ?? voice?.metadata.duration ?? 0);
      if (t.start < start || t.end > end) return [];
      const offset = Number(p.timelineStart ?? 0) - start;
      return [{ ...t, start: t.start + offset, end: t.end + offset }];
    }),
  );
  if (
    sourcePhrases.some(
      (t) =>
        !voiceClips.some(
          (o) =>
            t.start >= Number(o.usage.parameters.sourceStart ?? 0) &&
            t.end <=
              Number(
                o.usage.parameters.sourceEnd ?? voice?.metadata.duration ?? 0,
              ),
        ),
    )
  )
    warn(
      'NARRATION_PHRASE_TRIM_REVIEW',
      'Há frases que não cabem integralmente nos recortes da narração. Revise se alguma informação foi interrompida.',
    );
  const low = phrases.filter(
    (t) =>
      !spans.some(
        (s) =>
          s.timelineStart < t.end &&
          s.timelineStart + s.duration > t.start &&
          context.observations.some(
            (o) =>
              o.sourceId === s.sourceId &&
              o.interval.start < s.sourceEnd &&
              o.interval.end > s.sourceStart &&
              sceneRelevance(t.text, o.description, o.confidence ?? 0) >= 20,
          ),
      ),
  );
  if (phrases.length && low.length)
    warn(
      'SELECTED_SCENES_LOW_MATCH',
      `${low.length} de ${phrases.length} frases sem correspondência lexical suficiente nos trechos selecionados; revise as imagens. A pontuação não comprova ausência ou presença semântica.`,
    );
  const ops = [
    ...plan.visualOperations,
    ...plan.graphicOperations,
    ...plan.audioOperations,
  ];
  if (
    ops.filter((o) =>
      ['GLITCH', 'CAMERA_SHAKE', 'ZOOM_TRANSITION', 'SOUND_EFFECT'].includes(
        o.usage.resourceId,
      ),
    ).length > 4
  )
    warn(
      'EFFECT_DENSITY_REVIEW',
      'Vários efeitos foram selecionados. Revise clareza da fala, continuidade e excesso visual.',
    );
  const reference = activeEditing(data);
  const used = new Set(ops.map((o) => o.usage.resourceId));
  if (reference) {
    const missing = [
      reference.captions.enabled && !hasCaptions ? 'legendas' : '',
      reference.captions.highlightWord &&
      context.timedText.some((t) => t.kind === 'WORD') &&
      !used.has('WORD_HIGHLIGHT')
        ? 'destaque de palavras'
        : '',
      reference.overlays.enabled &&
      !plan.graphicOperations.some((o) =>
        ['FIXED_TITLE', 'TEMPORARY_TEXT', 'STYLED_TEXT'].includes(
          o.usage.resourceId,
        ),
      )
        ? 'textos informativos'
        : '',
      reference.zoom !== 'NONE' &&
      !used.has('STATIC_ZOOM') &&
      !used.has('DYNAMIC_ZOOM')
        ? 'zoom'
        : '',
      reference.transition === 'FADE' &&
      !used.has('FADE_IN') &&
      !used.has('FADE_OUT')
        ? 'fades'
        : '',
    ].filter(Boolean);
    if (missing.length)
      warn(
        'REFERENCE_FEATURE_NOT_SELECTED',
        'Preferências aprovadas não utilizadas no plano: ' +
          missing.join(', ') +
          '. Revise antes de aprovar.',
      );
  }
  if (
    data.musicSettings &&
    voice &&
    context.audios.some((a) => a.role === 'MUSIC') &&
    data.musicSettings.ducking &&
    !used.has('AUDIO_DUCKING')
  )
    warn(
      'DUCKING_NOT_SELECTED',
      'Ducking solicitado, mas não selecionado no plano. Revise o volume da música durante a fala.',
    );
  return {
    version: 1,
    diagnostics,
    criteria: [
      {
        criterion: 'Coerência entre narração e imagens',
        status: 'REVIEW',
        note: context.observations.length
          ? 'Amostras e pontuação de busca disponíveis; confirmar visualmente.'
          : 'Sem observações; planejamento técnico.',
      },
      {
        criterion: 'Ritmo dos cortes',
        status: 'REVIEW',
        note: 'Comparar duração dos planos com frases, pausas e acontecimentos.',
      },
      {
        criterion: 'Continuidade visual',
        status: 'REVIEW',
        note: repeated
          ? 'Reutilização detectada; confirmar intenção.'
          : 'Revisar transições e continuidade; ausência de repetição não garante coerência.',
      },
      {
        criterion: 'Sincronização do áudio',
        status: voice ? 'PREFLIGHT' : 'NOT_APPLICABLE',
        note: 'Duração real, relógios e cobertura validados na execução; escuta manual necessária.',
      },
      {
        criterion: 'Legibilidade das legendas',
        status: hasCaptions ? 'PREFLIGHT' : 'NOT_APPLICABLE',
        note: 'Layout e margens verificados na rasterização; revisar leitura no vídeo.',
      },
      {
        criterion: 'Qualidade dos textos informativos',
        status: plan.graphicOperations.length ? 'REVIEW' : 'NOT_APPLICABLE',
        note: 'Proveniência limitada ao roteiro/evidências; não equivale a checagem factual externa.',
      },
      {
        criterion: 'Equilíbrio de áudio',
        status: plan.audioOperations.length ? 'REVIEW' : 'NOT_APPLICABLE',
        note: 'Ganhos, ducking e limiter explícitos; ouvir o resultado para julgar inteligibilidade.',
      },
      {
        criterion: 'Qualidade técnica do arquivo',
        status: 'PREFLIGHT',
        note: 'FFprobe, decodificação integral e detecção de intervalos escuros/silenciosos na execução.',
      },
    ],
  };
}
