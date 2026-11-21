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
  ) {
    // Scope cache to project (owner checked by worker); actual bytes, model and version are dependencies.
    const cached = async <T>(
      key: unknown,
      work: () => Promise<T>,
    ): Promise<T> => {
      signal.throwIfAborted();
      const hash = canonicalHash(key);
      const rows = await this.db.query<{ result: T }>(
        'SELECT result FROM short_intelligent_evidence WHERE project_id=$1 AND cache_key=$2',
        [p.id, hash],
      );
      if (rows.rows[0]) {
        await consume({ kind: 'intelligent-cache-hit', cached: true });
        return rows.rows[0].result;
      }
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
                const response = await this.vision.scene(
                  'Descreva apenas o conteúdo visual observado; a análise será reutilizada para diferentes roteiros.',
                  'pt-BR',
                  interval,
                  frames,
                  config,
                  signal,
                );
                await consume({ kind: 'intelligent-scene', ...response.usage });
                return {
                  ...validSceneResult(
                    response.data,
                    interval,
                    frames.map((f) => f.timestamp),
                  ),
                  sampledTimestamps: frames.map((f) => f.timestamp),
                };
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
