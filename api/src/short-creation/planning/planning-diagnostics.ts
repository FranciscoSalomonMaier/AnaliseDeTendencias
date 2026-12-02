import { z } from 'zod';
import type { PlanningDiagnostic } from './planning.schema';
type Location = Pick<
  PlanningDiagnostic,
  'phase' | 'path' | 'operationId' | 'resourceId' | 'jobId'
>;
/** Messages in these errors must be authored constants, never provider strings. */
export class PlanningValidationError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly location: Location = {},
  ) {
    super(message);
    this.name = 'PlanningValidationError';
  }
}
const safeToken = (v: unknown) =>
  typeof v === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(v) ? v : undefined;
/** Zod paths may contain arbitrary keys from rejected input; never copy unknown keys. */
export function safePath(parts: readonly PropertyKey[]): string {
  const known = new Set([
    'operationIdentityVersion',
    'operationRefs',
    'operationIds',
    'category',
    'index',
    'version',
    'libraryVersion',
    'planningId',
    'durationSeconds',
    'intent',
    'clips',
    'clipId',
    'sourceId',
    'visualOperations',
    'graphicOperations',
    'audioOperations',
    'usage',
    'contractVersion',
    'resourceId',
    'resourceVersion',
    'target',
    'scope',
    'clipIds',
    'fromClipId',
    'toClipId',
    'start',
    'end',
    'parameters',
    'reason',
    'observationIds',
    'timedTextId',
    'events',
    'ruleDecisions',
    'ranking',
    'items',
    'position',
    'criterion',
  ]);
  return parts
    .slice(0, 12)
    .map((p) =>
      typeof p === 'number' ? `[${p}]` : known.has(String(p)) ? String(p) : '?',
    )
    .join('.')
    .replace(/\.\[/g, '[');
}
const compilerErrors: Record<string, [string, string]> = {
  'Origens de áudio duplicadas ou excessivas.': [
    'LIMIT_EXCEEDED',
    'Origens de áudio duplicadas ou excessivas.',
  ],
  'Buffer de loop acima de 90 segundos.': [
    'LIMIT_EXCEEDED',
    'Buffer de loop acima de 90 segundos.',
  ],
  'AUDIO_MIX deve ser a última operação.': [
    'AUDIO_SYNC_INVALID',
    'AUDIO_MIX deve ser a última operação.',
  ],
  'Fonte de áudio não encontrada.': [
    'AUDIO_SYNC_INVALID',
    'Fonte de áudio não encontrada.',
  ],
  'Clipes duplicados ou acima de 32.': [
    'LIMIT_EXCEEDED',
    'Clipes duplicados ou acima de 32.',
  ],
  'Declare todos os clipes de uma faixa antes de processá-la.': [
    'AUDIO_SYNC_INVALID',
    'Declare todos os clipes de uma faixa antes de processá-la.',
  ],
  'Uma faixa deve manter o mesmo tipo de fonte.': [
    'AUDIO_SYNC_INVALID',
    'Uma faixa deve manter o mesmo tipo de fonte.',
  ],
  'Limite de oito faixas.': ['AUDIO_SYNC_INVALID', 'Limite de oito faixas.'],
  'Mixagem exige faixas existentes e posição final.': [
    'AUDIO_SYNC_INVALID',
    'Mixagem exige faixas existentes e posição final.',
  ],
  'A mixagem deve listar todas as faixas; silencie explicitamente as indesejadas.':
    [
      'AUDIO_SYNC_INVALID',
      'A mixagem deve listar todas as faixas; silencie explicitamente as indesejadas.',
    ],
  'Faixa inexistente.': ['AUDIO_SYNC_INVALID', 'Faixa inexistente.'],
  'Volume fora da composição.': [
    'AUDIO_SYNC_INVALID',
    'Volume fora da composição.',
  ],
  'Ganho acumulado de uma fonte excede 4.': [
    'AUDIO_SYNC_INVALID',
    'Ganho acumulado de uma fonte excede 4.',
  ],
  'Fade excede a faixa disponível.': [
    'AUDIO_SYNC_INVALID',
    'Fade excede a faixa disponível.',
  ],
  'Excesso de janelas de ducking.': [
    'LIMIT_EXCEEDED',
    'Excesso de janelas de ducking.',
  ],
  'Faixa de gatilho inválida.': [
    'AUDIO_SYNC_INVALID',
    'Faixa de gatilho inválida.',
  ],
  'Ducking fora da composição.': [
    'AUDIO_SYNC_INVALID',
    'Ducking fora da composição.',
  ],
  'Loop excede a faixa, a quantidade ou a duração final.': [
    'AUDIO_SYNC_INVALID',
    'Loop excede a faixa, a quantidade ou a duração final.',
  ],
  'Mais de oito efeitos simultâneos.': [
    'LIMIT_EXCEEDED',
    'Mais de oito efeitos simultâneos.',
  ],
  'Grafo de áudio acima do limite técnico.': [
    'LIMIT_EXCEEDED',
    'Grafo de áudio acima do limite técnico.',
  ],
  'Intervalo fora da fonte de áudio.': [
    'AUDIO_SYNC_INVALID',
    'Intervalo fora da fonte de áudio.',
  ],
  'ORIGINAL_AUDIO exige um vídeo com áudio.': [
    'AUDIO_SYNC_INVALID',
    'ORIGINAL_AUDIO exige um vídeo com áudio.',
  ],
  'Alteração de velocidade exige pelo menos 100 ms de origem.': [
    'AUDIO_SYNC_INVALID',
    'Alteração de velocidade exige pelo menos 100 ms de origem.',
  ],
  'Áudio ambiente insuficiente para o congelamento.': [
    'AUDIO_SYNC_INVALID',
    'Áudio ambiente insuficiente para o congelamento.',
  ],
  'Repetições de áudio excedidas.': [
    'AUDIO_SYNC_INVALID',
    'Repetições de áudio excedidas.',
  ],
  'Duração, posicionamento ou fades fora da composição.': [
    'AUDIO_SYNC_INVALID',
    'Duração, posicionamento ou fades fora da composição.',
  ],
  'Offsets originais diferentes ou desconhecidos exigem alinhamento explícito prévio.':
    [
      'AUDIO_SYNC_INVALID',
      'Offsets originais diferentes ou desconhecidos exigem alinhamento explícito prévio.',
    ],
  'Utilize AudioResourceExecutor para operações sonoras.': [
    'TEMPORAL_INVALID',
    'Utilize AudioResourceExecutor para operações sonoras.',
  ],
  'Recursos gráficos exigem preparação de assets pelo EditingResourceExecutor.':
    [
      'TEMPORAL_INVALID',
      'Recursos gráficos exigem preparação de assets pelo EditingResourceExecutor.',
    ],
  'Executor visual não registrado para o recurso.': [
    'TEMPORAL_INVALID',
    'Executor visual não registrado para o recurso.',
  ],
  'A sobreposição deve ser menor que ambos os trechos.': [
    'OVERLAP_INVALID',
    'Sobreposição incompatível com a duração dos trechos.',
  ],
  'A transição requer exatamente dois trechos.': [
    'TEMPORAL_INVALID',
    'Transição exige dois trechos.',
  ],
  'Trecho já consumido por uma combinação.': [
    'TEMPORAL_INVALID',
    'Uma operação referencia um trecho já consumido.',
  ],
  'Origem de vídeo desconhecida.': [
    'REFERENCE_INVALID',
    'Alias de vídeo inexistente.',
  ],
  'Intervalo fora dos limites da origem ou do trecho processado.': [
    'TEMPORAL_INVALID',
    'Intervalo fora dos limites do trecho.',
  ],
  'Intervalo fora dos limites do arquivo original.': [
    'TEMPORAL_INVALID',
    'Corte fora dos limites da origem.',
  ],
  'O intervalo deve conter ao menos um frame.': [
    'DURATION_INVALID',
    'Intervalo inferior a um frame.',
  ],
  'Duração de entrada inválida.': [
    'DURATION_INVALID',
    'Duração de entrada inválida.',
  ],
  'O instante congelado deve estar dentro do trecho.': [
    'TEMPORAL_INVALID',
    'Congelamento fora do trecho.',
  ],
  'O fade excede o intervalo.': [
    'TEMPORAL_INVALID',
    'Fade excede o intervalo.',
  ],
  'A operação deve produzir entre um frame e 90 segundos.': [
    'DURATION_INVALID',
    'Duração fora dos limites técnicos.',
  ],
  'Origens duplicadas ou acima do limite.': [
    'SOURCE_LIMIT_EXCEEDED',
    'Origens duplicadas ou acima do limite.',
  ],
  'CUT usa o relógio original e deve preceder outras operações sobre essa origem.':
    ['TEMPORAL_INVALID', 'CUT deve preceder as transformações da origem.'],
  'A composição local deve resultar em um único trecho; concatene as saídas independentes.':
    ['TEMPORAL_INVALID', 'A composição deve resultar em um único trecho.'],
};
export function validationError(
  error: unknown,
  location: Location = {},
): PlanningValidationError {
  if (error instanceof PlanningValidationError)
    return new PlanningValidationError(error.code, error.message, {
      ...location,
      ...error.location,
      path:
        error.location.path &&
        /^(visualOperations|graphicOperations|audioOperations|clips|events|ruleDecisions)(\[|\.|$)/.test(
          error.location.path,
        )
          ? error.location.path
          : [location.path, error.location.path].filter(Boolean).join('.'),
    });
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    const code =
      issue?.code === 'too_big'
        ? 'LIMIT_EXCEEDED'
        : issue?.path.some(
              (p) =>
                p === 'version' ||
                p === 'libraryVersion' ||
                p === 'contractVersion' ||
                p === 'resourceVersion',
            )
          ? 'VERSION_INCOMPATIBLE'
          : issue?.path.includes('target')
            ? 'RESOURCE_TARGET_INVALID'
            : 'SCHEMA_INVALID';
    return new PlanningValidationError(
      code,
      'Estrutura incompatível com o contrato de validação.',
      {
        ...location,
        path: [location.path, safePath(issue?.path ?? [])]
          .filter(Boolean)
          .join('.'),
      },
    );
  }
  const known =
    error instanceof Error ? compilerErrors[error.message] : undefined;
  return new PlanningValidationError(
    known?.[0] ?? 'UNEXPECTED_VALIDATION_ERROR',
    known?.[1] ??
      'Falha inesperada na validação local; consulte o diagnóstico interno.',
    location,
  );
}
export function validationStep<T>(location: Location, work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw validationError(error, location);
  }
}
export function diagnosticFromError(
  error: unknown,
  location: Location = {},
): PlanningDiagnostic {
  const e = validationError(error, location);
  return {
    level: 'ERROR',
    code: e.code,
    message: e.message,
    ...e.location,
    operationId: safeToken(e.location.operationId),
    resourceId: safeToken(e.location.resourceId),
    jobId: safeToken(e.location.jobId),
  };
}
