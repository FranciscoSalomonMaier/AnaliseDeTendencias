import {
  withPlanningAuthorization,
  planningIsolation,
} from '../execution-control/execution-policy';
import { diagnosticMode } from '../diagnostic/diagnostic-policy';
import {
  RejectedPlanStore,
  rejectionCaptureEnabled,
} from './planning/planning-rejections';
import { preflightPlanningContext } from './planning/planning-preflight';
import {
  preflightMaterials,
  preflightRankingMetadata,
} from './planning/planning-preflight';
import {
  planningEvent,
  noPlanningTrace,
  hasActivePlanningAdapters,
  type PlanningTrace,
} from './planning/planning-telemetry';
import { PlanningValidationError } from './planning/planning-diagnostics';
import { ShortSemanticService } from './short-semantic.service';
import {
  evidenceInstructions,
  evidenceDiagnostics,
} from './short-intelligent-evidence';
import ffmpeg from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';
import {
  Injectable,
  Optional,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { mkdir, mkdtemp, rm, stat, statfs } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, extname } from 'node:path';
import { StorageProvider } from '../content-assets/storage.provider';
import { MediaProcess } from '../video-render/media-process';
import { LlmProvider } from '../ai/llm.provider';
import { ShortSettings } from './short.settings';
import { ShortProject, ShortFile } from './short.schema';
import {
  canonicalHash,
  intelligentDependencies,
  IntelligentPlan,
} from './short-engine.schema';
import { resolveNarrationMode } from './short-narration.schema';
import { editorialPreferencesSchema } from './short-editorial.schema';
import {
  contextInputSchema,
  type PlanningInput,
} from './planning/planning.schema';
import { buildPlanningContext } from './planning/planning-context';
import { validatePlanningResponse } from './planning/planning-validator';
import { EditorialPlanningService } from './planning/planning.service';
import { LlmPlanningAdapter } from './planning/planning-ai.adapter';
import {
  inspectResourceEnvironment,
  resourceCapabilities,
} from './resources/editing-resource.capabilities';
import { probeMedia, readVideoMetadata } from './execution/execution-preflight';
import { EditingPlanExecutor } from './execution/execution.service';
export async function fileDigest(path: string) {
  const h = createHash('sha256');
  for await (const b of createReadStream(path)) h.update(b);
  return h.digest('hex');
}
@Injectable()
export class ShortIntelligentService {
  private readonly rejectedPlans: RejectedPlanStore;
  constructor(
    readonly settings: ShortSettings,
    readonly storage: StorageProvider,
    readonly process: MediaProcess,
    readonly llm: LlmProvider,
    @Optional() readonly semantic?: ShortSemanticService,
  ) {
    this.rejectedPlans = new RejectedPlanStore(
      join(settings.tempDir, 'planning-rejections'),
      rejectionCaptureEnabled(
        settings.config.get('NODE_ENV'),
        settings.config.get('SHORT_PLANNING_CAPTURE_REJECTED'),
        settings.config.get('SHORT_PLANNING_DIAGNOSTIC_MODE'),
      ),
      undefined,
      settings.config.get('SHORT_PLANNING_CAPTURE_RETENTION_HOURS'),
    );
  }
  async onModuleInit() {
    if (diagnosticMode()) return;
    if (!planningIsolation()) await this.rejectedPlans.start();
  }
  onModuleDestroy() {
    this.rejectedPlans.stop();
  }
  get binaries() {
    return {
      ffmpegPath:
        this.settings.config.get<string>('FFMPEG_PATH') || ffmpeg || 'ffmpeg',
      ffprobePath:
        this.settings.config.get<string>('FFPROBE_PATH') || ffprobe.path,
    };
  }
  assertEnabled(p?: ShortProject) {
    if (!this.settings.intelligentEnabled)
      throw new ServiceUnavailableException(
        'Edição inteligente desabilitada no servidor.',
      );
    if (p && !this.settings.intelligentCombination(p.data.classification))
      throw new BadRequestException(
        'Combinação editorial não autorizada para teste neste ambiente.',
      );
  }
  async prepare(
    p: ShortProject,
    files: ShortFile[],
    planningId: string,
    signal: AbortSignal,
    activationChecked = false,
    analyze = false,
    consume: (usage: unknown) => Promise<void> = async () => {},
    trace: PlanningTrace = noPlanningTrace,
  ) {
    if (!activationChecked) this.assertEnabled(p);
    if (!files.length || files.length > 8 || !p.data.scriptApproved)
      throw new BadRequestException(
        'Aprove o roteiro e envie até oito vídeos autorizados.',
      );
    if (!this.storage.copyTo || !this.storage.stat)
      throw Error('Storage incompatível.');
    await mkdir(this.settings.tempDir, { recursive: true, mode: 0o700 });
    const disk = await statfs(this.settings.tempDir);
    const bytes =
      files.reduce((n, f) => n + Number(f.bytes), 0) +
      (p.data.audio?.bytes ?? 0) +
      (p.data.music?.bytes ?? 0) +
      (p.data.soundEffects ?? []).reduce((n, e) => n + e.bytes, 0);
    if (Number(disk.bavail) * Number(disk.bsize) < bytes * 2 + 512 * 1024 ** 2)
      throw new BadRequestException(
        'Espaço em disco insuficiente para os materiais e as cópias de execução.',
      );
    const dir = await mkdtemp(
      join(this.settings.tempDir, 'short-intelligent-'),
    );
    try {
      const paths = new Map<string, string>(),
        hashes: Record<string, string> = {};
      const copy = async (
        id: string,
        key: string,
        bytes: number,
        max: number,
      ) => {
        signal.throwIfAborted();
        if (
          !Number.isFinite(bytes) ||
          bytes <= 0 ||
          bytes > max ||
          (await this.storage.stat!(key)).size !== bytes
        )
          throw new BadRequestException(
            'Material ausente, alterado ou acima dos limites do motor.',
          );
        const path = join(dir, id + extname(key));
        await this.storage.copyTo!(key, path);
        if ((await stat(path)).size !== bytes) throw Error('Cópia incompleta.');
        hashes[id] = await fileDigest(path);
        paths.set(id, path);
        return path;
      };
      const videos: PlanningInput['videos'] = [];
      for (const f of files) {
        if (f.project_id !== p.id || f.role === 'REFERENCE')
          throw Error('Fonte não autorizada.');
        const path = await copy(
          f.id,
          f.storage_key,
          Number(f.bytes),
          512 * 1024 ** 2,
        );
        const m = readVideoMetadata(
          await probeMedia(this.process, this.binaries, path, signal),
        );
        if (
          m.duration > 600 ||
          Math.abs(m.duration - f.duration) > 1 / 30 ||
          m.width !== f.width ||
          m.height !== f.height ||
          Math.abs(m.fps - f.fps) > 0.01
        )
          throw new BadRequestException(
            'Vídeo incompatível com os metadados ou acima de dez minutos.',
          );
        videos.push({
          metadata: {
            id: f.id,
            duration: m.duration,
            width: m.width,
            height: m.height,
            fps: m.fps,
          },
          codec: m.videoCodec,
          hasAudio: m.hasAudio,
          ...(m.hasAudio
            ? {
                audio: {
                  id: f.id,
                  duration: m.duration,
                  sampleRate: m.sampleRate!,
                  channels: m.channels,
                  codec: m.audioCodec!,
                  kind: 'VIDEO' as const,
                },
              }
            : {}),
          usableIntervals: [{ start: 0, end: m.duration }],
          description: null,
        });
      }
      const audios: PlanningInput['audios'] = [];
      const addAudio = async (
        id: string,
        key: string,
        bytes: number,
        role: 'NARRATION' | 'MUSIC' | 'EFFECT',
      ) => {
        const path = await copy(id, key, bytes, 64 * 1024 ** 2),
          probe = await probeMedia(this.process, this.binaries, path, signal);
        const a = probe.streams?.filter((x) => x.codec_type === 'audio');
        if (a?.length !== 1) throw Error('Áudio inválido.');
        const duration = Number(a[0].duration ?? probe.format?.duration);
        audios.push({
          metadata: {
            id,
            duration,
            sampleRate: Number(a[0].sample_rate),
            channels: a[0].channels!,
            codec: a[0].codec_name!,
            kind: 'AUDIO' as const,
          },
          role,
          usableIntervals: [{ start: 0, end: duration }],
        });
      };
      if (resolveNarrationMode(p.data) === 'WITH_NARRATION') {
        if (!p.data.audio || !p.data.textApproved)
          throw new BadRequestException(
            'Aprove o texto e gere a narração primeiro.',
          );
        await addAudio(
          'narration',
          p.data.audio.key,
          p.data.audio.bytes,
          'NARRATION',
        );
      }
      if (p.data.music && p.data.musicEnabled !== false)
        await addAudio(
          p.data.music.id,
          p.data.music.key,
          p.data.music.bytes,
          'MUSIC',
        );
      for (const effect of p.data.soundEffects ?? [])
        await addAudio(effect.id, effect.key, effect.bytes, 'EFFECT');
      await trace(planningEvent('CONTEXT', 'START'));
      const contextStart = performance.now();
      let context = contextInputSchema.parse({
        version: 1,
        planningId,
        classification: p.data.classification,
        editorialPreferences:
          p.data.editorialPreferences ??
          editorialPreferencesSchema.parse({ version: 1 }),
        narration: { version: 1, mode: resolveNarrationMode(p.data) },
        script: p.data.script,
        target: {
          width: 1080,
          height: 1920,
          fps: 30,
          durationSeconds: p.target_seconds,
        },
        videos,
        audios,
        images: [],
        observations: [],
        timedText: [],
        displayTexts: [],
        ...(p.data.ranking
          ? {
              ranking: p.data.ranking,
            }
          : {}),
        additionalInstructions: '',
      });
      await trace(
        planningEvent('CONTEXT', 'END', {
          elapsedMs: performance.now() - contextStart,
        }),
      );
      const capabilities = resourceCapabilities(
        await inspectResourceEnvironment(this.process, this.binaries, signal),
      );
      const authority = {
        authorizedAssetIds: new Set(paths.keys()),
        capabilities,
      };
      await trace(planningEvent('PREFLIGHT', 'START'));
      preflightMaterials(
        buildPlanningContext({ ...context, ranking: undefined }, authority),
      );
      await trace(planningEvent('PREFLIGHT', 'END'));
      const snapshot =
        p.data.intelligentPlan?.id === planningId
          ? p.data.intelligentPlan.context
          : undefined;
      if (snapshot) {
        context.observations = snapshot.observations;
        context.timedText = snapshot.timedText;
      } else if (
        (analyze || p.data.classification?.videoType === 'TOP_X') &&
        this.semantic
      ) {
        if (
          analyze &&
          (!this.settings.intelligentPaidPlanning || !this.settings.enabled)
        )
          throw new ServiceUnavailableException('Análise paga não autorizada.');
        const analysisStart = performance.now();
        await trace(planningEvent('SEMANTIC_ANALYSIS', 'START'));
        try {
          context = await this.semantic.enrich(
            p,
            context,
            paths,
            hashes,
            dir,
            signal,
            consume,
            trace,
            !analyze || p.data.classification?.videoType === 'TOP_X',
          );
          await trace(
            planningEvent('SEMANTIC_ANALYSIS', 'END', {
              elapsedMs: performance.now() - analysisStart,
            }),
          );
        } catch (error) {
          await trace(
            planningEvent('SEMANTIC_ANALYSIS', 'FAILED', {
              elapsedMs: performance.now() - analysisStart,
              code: 'SEMANTIC_EVIDENCE_UNAVAILABLE',
            }),
          );
          signal.throwIfAborted();
          if (error instanceof PlanningValidationError) throw error;
          // Partial observations remain usable; absent alignment never gets fabricated.
          await consume({
            kind: 'intelligent-evidence-unavailable',
            status: 'PARTIAL_OR_UNAVAILABLE',
          });
        }
      }
      context.additionalInstructions = (
        (context.observations.length
          ? '\nUse somente evidências fornecidas; reconheça suas incertezas.'
          : '\nSem análise semântica: somente plano técnico conservador; não invente eventos ou fatos.') +
        '\nConfiguração sonora autorizada: ' +
        JSON.stringify(p.data.musicSettings ?? {}) +
        evidenceInstructions(context, p.data)
      ).slice(0, 3000);
      context = contextInputSchema.parse(context);
      const fingerprint = canonicalHash({
        dependencies: intelligentDependencies(p.data),
        target: p.target_seconds,
        files: files.map((f) => ({
          id: f.id,
          key: f.storage_key,
          bytes: f.bytes,
        })),
        hashes,
        context: { ...context, planningId: undefined },
        libraryVersion: 3,
      });
      return {
        dir,
        paths,
        context,
        authority,
        fingerprint,
        dispose: () => rm(dir, { recursive: true, force: true }),
      };
    } catch (e) {
      await rm(dir, { recursive: true, force: true });
      throw e;
    }
  }
  async rankingEvidence(
    p: ShortProject,
    files: ShortFile[],
    signal: AbortSignal,
  ) {
    if (p.data.classification?.videoType !== 'TOP_X')
      throw new PlanningValidationError(
        'RANKING_CONFIGURATION_INVALID',
        'A seleção de ranking exige classificação TOP_X.',
      );
    const prepared = await this.prepare(p, files, 'ranking-evidence', signal);
    try {
      return {
        sources: files.map((f) => ({ id: f.id, name: f.original_name })),
        observations: prepared.context.observations,
      };
    } finally {
      await prepared.dispose();
    }
  }
  async validateRanking(
    p: ShortProject,
    files: ShortFile[],
    signal: AbortSignal,
  ) {
    preflightRankingMetadata({
      classification: p.data.classification,
      ranking: p.data.ranking,
    });
    const prepared = await this.prepare(p, files, 'ranking-preflight', signal);
    try {
      preflightPlanningContext(
        buildPlanningContext(prepared.context, prepared.authority),
      );
    } finally {
      await prepared.dispose();
    }
  }
  async validate(
    p: ShortProject,
    files: ShortFile[],
    record: IntelligentPlan,
    signal: AbortSignal,
    activationChecked = false,
  ) {
    const prepared = await this.prepare(
      p,
      files,
      record.id,
      signal,
      activationChecked,
    );
    try {
      if (
        (record.status === 'APPROVED' &&
          record.approvedPlanHash !== canonicalHash(record.plan)) ||
        record.fingerprint !== prepared.fingerprint ||
        canonicalHash(record.context) !== canonicalHash(prepared.context)
      )
        throw new BadRequestException(
          'Plano obsoleto: os materiais ou a configuração mudaram. Gere um novo plano.',
        );
      const v = validatePlanningResponse(
        record.plan,
        buildPlanningContext(prepared.context, prepared.authority),
      );
      if (v.diagnostics.some((d) => d.level === 'ERROR'))
        throw new BadRequestException(
          'Plano inválido: revise os diagnósticos.',
        );
      return v;
    } finally {
      await prepared.dispose();
    }
  }
  async plan(
    p: ShortProject,
    files: ShortFile[],
    jobId: string,
    signal: AbortSignal,
    analyze = false,
    consume: (usage: unknown) => Promise<void> = async () => {},
    trace: PlanningTrace = noPlanningTrace,
  ) {
    if (planningIsolation() && analyze)
      throw new Error('ISOLATED_PLANNING_CACHE_ONLY');
    return withPlanningAuthorization(p.id, jobId, this.settings.model, () =>
      this.planAuthorized(p, files, jobId, signal, analyze, consume, trace),
    );
  }
  private async planAuthorized(
    p: ShortProject,
    files: ShortFile[],
    jobId: string,
    signal: AbortSignal,
    analyze = false,
    consume: (usage: unknown) => Promise<void> = async () => {},
    trace: PlanningTrace = noPlanningTrace,
  ) {
    await trace(planningEvent('PREFLIGHT', 'START'));
    const independentStart = performance.now();
    let planningTimeoutMs: number;
    try {
      planningTimeoutMs = this.settings.intelligentPlanningTimeoutMs;
      this.assertEnabled(p);
      preflightRankingMetadata({
        classification: p.data.classification,
        ranking: p.data.ranking,
      });
      if (hasActivePlanningAdapters())
        throw new PlanningValidationError(
          'ADAPTER_SETTLEMENT_PENDING',
          'Aguarde o encerramento controlado da chamada anterior antes de iniciar uma nova operação paga.',
        );
      if (!this.settings.intelligentPaidPlanning || !this.settings.enabled)
        throw new ServiceUnavailableException(
          'Planejamento pago não autorizado no servidor.',
        );
    } catch (error) {
      await trace(
        planningEvent('PREFLIGHT', 'FAILED', {
          elapsedMs: performance.now() - independentStart,
          code:
            error instanceof PlanningValidationError
              ? error.code
              : 'ACTIVATION_OR_POLICY_INVALID',
        }),
      );
      throw error;
    }
    await trace(
      planningEvent('PREFLIGHT', 'END', {
        elapsedMs: performance.now() - independentStart,
      }),
    );
    await trace(planningEvent('PREPARATION', 'START'));
    const preparationStart = performance.now();
    const prepared = await this.prepare(
      p,
      files,
      jobId,
      signal,
      true,
      analyze,
      consume,
      trace,
    );
    try {
      await trace(
        planningEvent('PREPARATION', 'END', {
          elapsedMs: performance.now() - preparationStart,
        }),
      );
      const result = await new EditorialPlanningService(
        new LlmPlanningAdapter(this.llm, this.settings.model, {
          allowPaidPlanning: true,
        }),
        prepared.authority,
        planningTimeoutMs!,
        trace,
        (data) =>
          this.rejectedPlans.save(p.id, jobId, data, this.settings.model),
      ).plan(prepared.context, signal);
      if (result.ok)
        result.validation.diagnostics.push(
          ...evidenceDiagnostics(prepared.context, p.data),
        );
      return { result, prepared };
    } catch (e) {
      await prepared.dispose();
      throw e;
    }
  }
  async render(
    p: ShortProject,
    files: ShortFile[],
    record: IntelligentPlan,
    executionId: string,
    signal: AbortSignal,
    onPhase: (phase: string) => Promise<void>,
  ) {
    if (
      record.status !== 'APPROVED' ||
      !record.approvalId ||
      record.approvedPlanHash !== canonicalHash(record.plan)
    )
      throw new BadRequestException('Aprove o plano antes de renderizar.');
    this.assertEnabled(p);
    await this.validate(p, files, record, signal, true);
    const prepared = await this.prepare(p, files, record.id, signal, true);
    let updates = Promise.resolve();
    try {
      const result = await new EditingPlanExecutor(this.process, {
        ...this.binaries,
        tempDir: this.settings.tempDir,
        sourceRoot: prepared.dir,
        onPhase: (phase) => {
          updates = updates.then(() => onPhase(phase));
          updates.catch(() => {});
        },
      }).execute(
        {
          version: 1,
          executionId,
          context: prepared.context,
          plan: record.plan,
        },
        {
          authorizedAssetIds: prepared.authority.authorizedAssetIds,
          resolve: async (id) => {
            const path = prepared.paths.get(id);
            if (!path) throw Error('Fonte não autorizada.');
            return path;
          },
        },
        signal,
      );
      try {
        await updates;
      } catch (e) {
        if (result.status === 'SUCCESS') await result.dispose();
        throw e;
      }
      return result;
    } finally {
      await prepared.dispose();
    }
  }
}
