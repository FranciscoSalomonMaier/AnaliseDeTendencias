import { z } from 'zod';
import { observationSchema } from './planning/planning.schema';
import { sceneResult, frameTimes } from '../video-remix/remix-analysis.schema';
import { PlanningValidationError } from './planning/planning-diagnostics';
import {
  planningEvent,
  noPlanningTrace,
  type PlanningTrace,
} from './planning/planning-telemetry';
import { Injectable } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { PostgresDatabaseService } from '../database/postgres-database.service';
import { RemixAnalysisMedia } from '../video-remix/remix-analysis.media';
import { RemixAnalysisSettings } from '../video-remix/remix-analysis.settings';
import { VideoSceneAnalysisService } from '../video-remix/video-scene-analysis.service';
import {
  segmentVideo,
  validSceneResult,
} from '../video-remix/remix-analysis.schema';
import { SpeechAlignmentProvider } from '../content-subtitles/speech-alignment.provider';
import {
  prepareAlignment,
  matchText,
} from '../content-subtitles/subtitle.builder';
import { SubtitleSettingsSchema } from '../content-subtitles/subtitle.schema';
import { ShortSettings } from './short.settings';
import { canonicalHash } from './short-engine.schema';
import {
  contextInputSchema,
  type PlanningInput,
} from './planning/planning.schema';
import type { ShortProject } from './short.schema';

@Injectable()
export class ShortSemanticService {
  constructor(
    readonly db: PostgresDatabaseService,
    readonly settings: ShortSettings,
    readonly media: RemixAnalysisMedia,
    readonly analysisSettings: RemixAnalysisSettings,
    readonly vision: VideoSceneAnalysisService,
    readonly aligner: SpeechAlignmentProvider,
  ) {}
  async enrich(
    p: ShortProject,
    context: PlanningInput,
    paths: Map<string, string>,
    hashes: Record<string, string>,
    dir: string,
    signal: AbortSignal,
    consume: (usage: unknown) => Promise<void>,
    trace: PlanningTrace = noPlanningTrace,
    cacheOnly = false,
  ) {
    // Scope cache to project (owner checked by worker); actual bytes, model and version are dependencies.
    const cached = async <T>(
      key: unknown,
      work: () => Promise<T>,
    ): Promise<T> => {
      signal.throwIfAborted();
      const hash = canonicalHash(key);
      const cacheStart = performance.now();
      const rows = await this.db.query<{ result: T }>(
        'SELECT result FROM short_intelligent_evidence WHERE project_id=$1 AND cache_key=$2',
        [p.id, hash],
      );
      await trace(
        planningEvent('CACHE', rows.rows[0] ? 'HIT' : 'MISS', {
          elapsedMs: performance.now() - cacheStart,
        }),
      );
      if (rows.rows[0]) {
        try {
          const value = rows.rows[0].result;
          const parts = key as any[];
          if (parts[1] === 'visual') {
            const observations = z
              .array(observationSchema)
              .min(1)
              .max(this.settings.maxScenes)
              .parse(value);
            const duration = context.videos.find(
              (v) => hashes[v.metadata.id] === parts[2],
            )?.metadata.duration;
            if (
              !duration ||
              observations.some(
                (o, i) =>
                  o.interval.end >
                    Math.min(duration, this.settings.scanSeconds, 600) ||
                  (i > 0 &&
                    o.interval.start < observations[i - 1].interval.end),
              )
            )
              throw Error('invalid intervals');
          } else if (parts[1] === 'scene') {
            const scene = sceneResult
              .extend({
                sampledTimestamps: z.array(z.number().finite()).min(1).max(3),
              })
              .parse(value);
            const expected = frameTimes(parts[4], 3);
            if (
              scene.sampledTimestamps.some(
                (t) => !expected.some((e) => Math.abs(t - e) < 0.000001),
              )
            )
              throw Error('invalid frames');
            validSceneResult(scene, parts[4], scene.sampledTimestamps);
          } else if (parts[1] === 'alignment') {
            const voice = context.audios.find((a) => a.role === 'NARRATION');
            const v = value as any;
            if (!voice || !Array.isArray(v.segments))
              throw Error('invalid alignment');
            prepareAlignment(
              {
                segments: v.segments,
                words: v.words,
                text: p.data.narrationText ?? '',
                granularity: v.granularity,
                provider: 'cached',
                model: 'cached',
              },
              SubtitleSettingsSchema.parse({}),
              voice.metadata.duration,
            );
          }
        } catch {
          throw new PlanningValidationError(
            'CACHE_EVIDENCE_INVALID',
            'Evidências em cache incompatíveis ou inválidas. Revise os materiais e o diagnóstico; nenhuma reanálise paga foi iniciada para substituir esse registro.',
          );
        }
      }
      if (rows.rows[0]) {
        await consume({ kind: 'intelligent-cache-hit', cached: true });
        return rows.rows[0].result;
      }
      if (cacheOnly)
        throw new PlanningValidationError(
          'CACHE_EVIDENCE_REQUIRED',
          'Não há evidência compatível em cache. Confirme uma análise visual separadamente; nenhuma reanálise automática foi iniciada.',
        );
      const result = await work();
      signal.throwIfAborted();
      await this.db.query(
        'INSERT INTO short_intelligent_evidence(project_id,cache_key,result) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [p.id, hash, JSON.stringify(result)],
      );
      return result;
    };
    const observations: PlanningInput['observations'] = [];
    context.observations = observations;
    const count = Math.max(
      1,
      Math.floor(this.settings.maxScenes / context.videos.length),
    );
    for (const [index, video] of context.videos.entries()) {
      const id = video.metadata.id;
      const config = {
        ...this.analysisSettings.profile('ECONOMIC'),
        model: this.settings.model,
        maxSegments: count,
        maxFrames: count * 3,
        framesPerSegment: 3,
        maxDuration: Math.min(600, this.settings.scanSeconds),
      };
      const scenes = await cached(
        [1, 'visual', hashes[id], config],
        async () => {
          const duration = Math.min(
            video.metadata.duration,
            config.maxDuration,
          );
          const cuts = await this.media.cuts(
            paths.get(id)!,
            duration,
            config,
            signal,
          );
          const scenes: PlanningInput['observations'] = [];
          for (const [i, interval] of segmentVideo(
            duration,
            cuts,
            config,
          ).entries()) {
            signal.throwIfAborted();
            const result = await cached(
              [1, 'scene', hashes[id], config, interval],
              async () => {
                const frames = await this.media.frames(
                  paths.get(id)!,
                  dir,
                  interval,
                  config,
                  signal,
                );
                await trace(planningEvent('VISUAL_REQUEST', 'START'));
                const visualStart = performance.now();
                try {
                  const response = await this.vision.scene(
                    'Descreva apenas o conteúdo visual observado; a análise será reutilizada para diferentes roteiros.',
                    'pt-BR',
                    interval,
                    frames,
                    config,
                    signal,
                  );
                  const completed = planningEvent('VISUAL_REQUEST', 'END', {
                    elapsedMs: performance.now() - visualStart,
                    requestId: response.requestId,
                    usage: response.usage,
                  });
                  await trace(completed);
                  await consume({
                    kind: 'intelligent-scene',
                    ...response.usage,
                    ...(completed.requestId
                      ? { requestId: completed.requestId }
                      : {}),
                  });
                  return {
                    ...validSceneResult(
                      response.data,
                      interval,
                      frames.map((f) => f.timestamp),
                    ),
                    sampledTimestamps: frames.map((f) => f.timestamp),
                  };
                } catch (error) {
                  await trace(
                    planningEvent('VISUAL_REQUEST', 'FAILED', {
                      elapsedMs: performance.now() - visualStart,
                      code: 'VISUAL_REQUEST_FAILED',
                    }),
                  );
                  throw error;
                }
              },
            );
            // Only directly observed events are admitted. Uncertainty remains explicit.
            const description = [
              'Amostras visuais; não comprovam todos os instantes do intervalo.',
              'Frames nos segundos: ' +
                result.sampledTimestamps.join(', ') +
                '.',
              result.uncertainty
                ? 'Incertezas: ' + result.uncertainty.slice(0, 200)
                : '',
              result.description.slice(0, 550),
              ...result.events
                .filter((e) => e.evidence === 'OBSERVED')
                .map((e) => `[${e.timestamp}s] ${e.description}`),
            ]
              .join(' ')
              .slice(0, 1000);
            scenes.push({
              id: `observation-${i}`,
              sourceId: id,
              interval,
              description,
              origin: 'PRIOR_ANALYSIS',
              confidence: result.confidence,
            });
          }
          return scenes;
        },
      );
      observations.push(
        ...scenes.map((o, i) => ({
          ...o,
          id: `scene-${index}-${i}`,
          sourceId: id,
        })),
      );
    }
    const voice = context.audios.find((a) => a.role === 'NARRATION');
    if (voice && voice.metadata.duration <= 90) {
      const result = await cached(
        [
          1,
          'alignment',
          hashes.narration,
          p.data.narrationText,
          'openai/whisper-1',
        ],
        async () => {
          const aligned = await this.aligner.align({
            audioAssetId: p.id,
            audio: await readFile(paths.get('narration')!),
            signal,
            filename:
              'narration.' + (p.data.audio?.key.split('.').at(-1) ?? 'mp3'),
            referenceText: p.data.narrationText,
            language: 'pt',
            durationSeconds: voice.metadata.duration,
          });
          await consume({
            kind: 'intelligent-alignment',
            seconds: voice.metadata.duration,
            provider: aligned.provider,
            model: aligned.model,
          });
          signal.throwIfAborted();
          if ((matchText(p.data.narrationText ?? '', aligned.text) ?? 0) < 0.7)
            throw Error('Transcrição incompatível com narração.');
          return prepareAlignment(
            aligned,
            SubtitleSettingsSchema.parse({}),
            voice.metadata.duration,
          );
        },
      );
      const tokens = result.segments.map((s) => ({
        text: s.text,
        start: s.startSeconds,
        end: s.endSeconds,
      }));
      if (
        tokens.length &&
        tokens.length <= 160 &&
        tokens.every((t) => t.text.length <= 1000)
      )
        context.timedText.push({
          id: 'narration-segments',
          kind: 'CAPTION',
          sourceId: 'narration',
          tokens,
        });
      if (result.words?.length && result.words.length <= 160)
        context.timedText.push({
          id: 'narration-words',
          kind: 'WORD',
          sourceId: 'narration',
          tokens: result.words.map((w) => ({
            text: w.text,
            start: w.startSeconds,
            end: w.endSeconds,
          })),
        });
    }
    return contextInputSchema.parse(context);
  }
}
