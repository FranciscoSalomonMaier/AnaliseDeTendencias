import type { MediaProcess } from '../../video-render/media-process';
import type { ExecutionBinaries } from './execution-preflight';
import type {
  PlanningDiagnostic,
  PlanningResponse,
} from '../planning/planning.schema';

export function qualityIntervals(
  output: string,
  kind: 'black' | 'silence',
  duration: number,
) {
  const starts = [
    ...output.matchAll(new RegExp(`lavfi\\.${kind}_start=([0-9.]+)`, 'g')),
  ].map((m) => Number(m[1]));
  const ends = [
    ...output.matchAll(new RegExp(`lavfi\\.${kind}_end=([0-9.]+)`, 'g')),
  ].map((m) => Number(m[1]));
  return starts
    .map((start, i) => ({ start, end: ends[i] ?? duration }))
    .filter(
      (i) =>
        Number.isFinite(i.start) &&
        i.end - i.start >= 1.5 &&
        i.end <= duration + 0.1,
    );
}
export async function inspectOutputQuality(
  process: MediaProcess,
  binaries: ExecutionBinaries,
  path: string,
  duration: number,
  hasAudio: boolean,
  plan: PlanningResponse,
  signal: AbortSignal,
) {
  const diagnostics: PlanningDiagnostic[] = [];
  const args = [
    '-hide_banner',
    '-v',
    'error',
    '-nostdin',
    '-threads',
    '1',
    '-filter_threads',
    '1',
    '-protocol_whitelist',
    'file,pipe',
    '-i',
    path,
    '-t',
    String(duration),
    '-vf',
    'scale=160:-2,blackdetect=d=1.5:pix_th=0.1:pic_th=0.98,metadata=mode=print:file=-',
  ];
  if (hasAudio)
    args.push('-af', 'silencedetect=n=-50dB:d=1.5,ametadata=mode=print:file=-');
  else args.push('-an');
  args.push('-f', 'null', '-');
  const output = await process.run(binaries.ffmpegPath, args, 30000, signal);
  const black = qualityIntervals(output, 'black', duration);
  const silence = hasAudio ? qualityIntervals(output, 'silence', duration) : [];
  const resources = [...plan.visualOperations, ...plan.audioOperations].map(
    (o) => o.usage.resourceId,
  );
  if (black.length)
    diagnostics.push({
      level: 'WARNING',
      code: 'DARK_INTERVAL_REVIEW',
      message: `Detectados ${black.length} intervalos escuros de pelo menos 1,5s. Revise se pertencem ao material original ou a escolhas criativas; não são automaticamente erros.`,
    });
  if (silence.length)
    diagnostics.push({
      level: 'WARNING',
      code: 'SILENT_INTERVAL_REVIEW',
      message: `Detectados ${silence.length} intervalos abaixo de -50 dB por pelo menos 1,5s. Revise pausas e sincronização; não são automaticamente erros.`,
    });
  return {
    diagnostics,
    black,
    silence,
    creativeResources: resources.filter((r) =>
      [
        'FADE_IN',
        'FADE_OUT',
        'SOLID_BACKGROUND',
        'FREEZE_FRAME',
        'ORIGINAL_AUDIO',
      ].includes(r),
    ),
  };
}
