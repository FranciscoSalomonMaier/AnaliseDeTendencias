jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import { diagnosePlanningComposition } from './planning-composition-diagnostics';
import { compileExecutionVisual } from '../execution/execution-compiler';
import { compareVideoMetadata } from '../execution/execution-preflight';
import { mkdtemp, rm, readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  executableVideoClock,
  temporalFeasibility,
  temporalResourceContracts,
} from './planning-temporal-contract';
import {
  fixtureInput,
  fixturePlan,
  fixtureCapabilities,
  op,
  fixtureProviderDraftResponse,
} from './planning.fixtures';
import { buildPlanningContext } from './planning-context';
import {
  planningProviderDraftSchemaForContext,
  normalizeProviderResponse,
} from './planning-model.schema';
import { compileOperationIdentity } from './planning-operation-identity';
import { validatePlanningResponse } from './planning-validator';
import { preflightPlanningContext } from './planning-preflight';
import {
  resourceDuration,
  resourceInterval,
  toFrames,
  toSeconds,
} from '../resources/editing-resource.duration';
import { validateResourceUsage } from '../resources/editing-resource.validator';
import { RejectedPlanStore, captureRetentionMs } from './planning-rejections';
import { diagnoseOperationIdentity } from './planning-identity-diagnostics';
const ctx = (input = fixtureInput()) =>
  buildPlanningContext(input, {
    authorizedAssetIds: new Set([
      ...input.videos.map((v) => v.metadata.id),
      ...input.audios.map((a) => a.metadata.id),
    ]),
    capabilities: fixtureCapabilities,
  });
function ranking30() {
  const input = fixtureInput('ranking');
  input.target.durationSeconds = 30;
  input.audios = [];
  input.videos = [0, 1, 2].map((i) => ({
    ...structuredClone(input.videos[0]),
    metadata: {
      ...input.videos[0].metadata,
      id: `video${i + 1}`,
      duration: 10,
    },
    audio: { ...input.videos[0].audio!, id: `video${i + 1}`, duration: 10 },
    usableIntervals: [{ start: 0, end: 10 }],
  }));
  input.observations = input.videos.map((v, i) => ({
    id: `ob${i + 1}`,
    sourceId: v.metadata.id,
    interval: { start: 1, end: 9 },
    description: `Movimento sintético ${i + 1}.`,
    origin: 'USER',
    confidence: 1,
  }));
  input.ranking!.items = input.observations.map((o, i) => ({
    position: i + 1,
    label: `Item ${i + 1}`,
    observationIds: [o.id],
  }));
  const p = fixturePlan('ranking');
  p.durationSeconds = 30;
  p.clips = input.videos.map((v, i) => ({
    clipId: `clip${i + 1}`,
    sourceId: v.metadata.id,
  }));
  p.visualOperations = p.clips.map((c, i) =>
    op(
      `cut${i + 1}`,
      'CUT',
      {
        scope: 'SOURCE_INTERVAL',
        sourceId: c.clipId,
        start: 0,
        end: 10,
      },
      {},
      { observationIds: [`ob${i + 1}`] },
    ),
  );
  p.visualOperations.push(
    op('concat', 'CONCAT', {
      scope: 'COMPOSITION',
      clipIds: p.clips.map((c) => c.clipId),
    }),
  );
  p.graphicOperations = [
    op(
      'panel',
      'RANKING_PANEL',
      { scope: 'COMPOSITION', clipId: 'clip1' },
      {
        panelId: 'rank1',
        items: input.ranking!.items.map(({ position, label }) => ({
          position,
          label,
        })),
        start: 0,
        end: 30,
      },
    ),
    op(
      'criterion',
      'FIXED_TITLE',
      { scope: 'COMPOSITION', clipId: 'clip1' },
      { text: input.ranking!.criterion, start: 0, end: 3 },
    ),
  ];
  p.audioOperations = input.videos.map((v, i) =>
    op(
      `audio${i}`,
      'ORIGINAL_AUDIO',
      {
        scope: 'COMPOSITION',
        clipId: `track${i}`,
      },
      {
        clipId: `audioClip${i}`,
        sourceId: v.metadata.id,
        sourceStart: 0,
        sourceEnd: 10,
        timelineStart: i * 10,
        timelineEnd: (i + 1) * 10,
        rate: 1,
        repeat: 1,
        freeze: 'NONE',
        endBehavior: 'STOP',
      },
    ),
  );
  p.events = input.observations.map((o, i) => ({
    id: `event${i}`,
    kind: 'OBSERVED',
    at: i * 10 + 1,
    observationId: o.id,
    operationIds: [`cut${i + 1}`],
  }));
  return { input, p, context: ctx(input) };
}
describe('Shared temporal clocks and integral editorial pipeline (offline)', () => {
  test.each([5.148, 7.148, 1.001, 10])(
    'source duration %s uses executor 30fps, not source FPS',
    (duration) => {
      const v = fixtureInput().videos[0];
      v.metadata.duration = duration;
      v.metadata.fps = 23.976;
      v.usableIntervals = [{ start: 0, end: duration }];
      const c = executableVideoClock(v);
      expect(c.frames).toBe(Math.round(duration * 30));
      expect(c.selectionLimits[0].end).toBe(
        Math.min(duration, c.executableSeconds),
      );
      const u = validateResourceUsage(
        op('x', 'CUT', {
          scope: 'SOURCE_INTERVAL',
          sourceId: 'clip1',
          start: 0,
          end: c.selectionLimits[0].end,
        }).usage,
        fixtureCapabilities,
      );
      expect(resourceDuration(u, [duration]).outputSeconds).toBe(
        c.executableSeconds,
      );
      if (duration > c.executableSeconds) {
        u.target = {
          scope: 'SOURCE_INTERVAL',
          sourceId: 'clip1',
          start: 0,
          end: duration,
        };
        expect(() => resourceDuration(u, [duration])).toThrow();
      }
    },
  );
  test('quantized CUT followed by whole-clip effect preserves the existing target tolerance', () => {
    const input = fixtureInput();
    input.target.durationSeconds = 5.148;
    input.videos[0].metadata.duration = 5.148;
    input.videos[0].audio!.duration = 5.148;
    input.videos[0].usableIntervals = [{ start: 0, end: 5.148 }];
    input.observations = [];
    const p = fixturePlan('insufficient');
    p.planningId = input.planningId;
    p.durationSeconds = 5.148;
    p.visualOperations[0].usage.target.end = 154 / 30;
    p.visualOperations.push(
      op(
        'zoom',
        'DYNAMIC_ZOOM',
        { scope: 'CLIP', clipId: 'clip1' },
        { startScale: 1, endScale: 1.2 },
      ),
    );
    const before = structuredClone(p);
    const r = validatePlanningResponse(p, ctx(input));
    expect(r.visual.frames).toBe(154);
    expect(p).toEqual(before);
    expect(input.target.durationSeconds).toBe(5.148);
  });
  test('exact bounds, immediately below and above preserve existing tolerance', () => {
    for (const delta of [-0.000002, 0, 0.000002]) {
      const u = validateResourceUsage(
        op(
          'x',
          'DYNAMIC_ZOOM',
          {
            scope: 'CLIP_INTERVAL',
            clipId: 'clip1',
            start: 0,
            end: 10 + delta,
          },
          { startScale: 1, endScale: 1.2 },
        ).usage,
        fixtureCapabilities,
      );
      if (delta > 0) expect(() => resourceInterval(u, 300)).toThrow();
      else expect(resourceInterval(u, 300).end).toBe(300);
    }
  });
  test.each(['CROSSFADE', 'ZOOM_TRANSITION', 'SLIDE_TRANSITION'])(
    'transition %s subtracts overlap in the authority compiler',
    (id) => {
      const u = validateResourceUsage(
        op(
          'transition',
          id,
          { scope: 'BETWEEN_CLIPS', fromClipId: 'clip1', toClipId: 'clip2' },
          { duration: 0.5 },
        ).usage,
        fixtureCapabilities,
      );
      const impact = resourceDuration(u, [10, 10]);
      expect(impact.outputSeconds).toBe(19.5);
      expect(impact.overlapSeconds).toBe(0.5);
    },
  );
  test('speed, repeat and freeze change the clock explicitly; never inferred by feasibility', () => {
    const usage = (id: string, parameters: Record<string, unknown>) =>
      validateResourceUsage(
        op(
          'x',
          id,
          id === 'FREEZE_FRAME'
            ? { scope: 'CLIP', clipId: 'clip1' }
            : { scope: 'CLIP_INTERVAL', clipId: 'clip1', start: 0, end: 6 },
          parameters,
        ).usage,
        fixtureCapabilities,
      );
    expect(
      resourceDuration(usage('SPEED_CHANGE', { factor: 2 }), [6]).outputSeconds,
    ).toBe(3);
    expect(
      resourceDuration(usage('REPEAT_SEGMENT', { count: 2 }), [6])
        .outputSeconds,
    ).toBe(12);
    expect(
      resourceDuration(usage('FREEZE_FRAME', { at: 1, duration: 3 }), [6])
        .outputSeconds,
    ).toBe(3);
  });
  test('selected duration shortfall cannot be repaired by future graphics', () => {
    const { p, context } = ranking30();
    p.visualOperations[0].usage.target.end = 8;
    expect(() => validatePlanningResponse(p, context)).toThrow();
    const r = diagnoseOperationIdentity(p, context);
    expect(
      r.diagnostics.some((d) => d.code === 'SELECTION_DURATION_SHORTFALL'),
    ).toBe(true);
    expect(r.blocked).toContain('AUDIO_VIDEO_SYNCHRONIZATION');
  });
  test('all 55 resources have a clock map', () =>
    expect(temporalResourceContracts()).toHaveLength(55));
  test('duration witness, conditional extension and impossible evidence are distinguished', () => {
    expect(temporalFeasibility(ctx()).status).toBe('VIABLE');
    const x = ranking30();
    expect(temporalFeasibility(x.context).status).toBe('CONDITIONAL');
    x.input.videos[0].metadata.duration = 9.981;
    x.input.videos[0].audio!.duration = 9.981;
    x.input.videos[0].usableIntervals = [{ start: 0, end: 9.981 }];
    x.input.observations[0].interval = { start: 9.97, end: 9.98 };
    // 299 frames = 9.966..., observation exists in metadata but not executable input.
    const c = ctx(x.input);
    expect(temporalFeasibility(c).status).toBe('INFEASIBLE');
    expect(() => preflightPlanningContext(c)).toThrow('frames executáveis');
  });
  test('30 seconds, three sources, TOP_X/HUMOR/DYNAMIC, original audio pass real provider/domain stages', () => {
    const { p, context } = ranking30();
    preflightPlanningContext(context);
    const raw = fixtureProviderDraftResponse(p);
    const parsed = planningProviderDraftSchemaForContext(context).parse(raw);
    const compiled = compileOperationIdentity(
      normalizeProviderResponse(parsed),
    );
    const result = validatePlanningResponse(compiled, context);
    expect(result.diagnostics.filter((d) => d.level === 'ERROR')).toEqual([]);
    expect(result.visual.frames).toBe(900);
    const execution = compileExecutionVisual(
      result.plan,
      context.input,
      context.capabilities,
    );
    expect(execution.expectedFrames).toBe(result.visual.frames);
    expect(execution.expectedDuration).toBe(result.visual.duration);
    for (const video of context.input.videos) {
      expect(() =>
        compareVideoMetadata(
          {
            ...video.metadata,
            hasAudio: true,
            videoCodec: 'h264',
            audioCodec: video.audio!.codec,
            sampleRate: 48000,
            channels: 2,
          } as never,
          video,
        ),
      ).not.toThrow();
    }
    expect(result.visual.spans.map((s) => s.timelineStart)).toEqual([
      0, 10, 20,
    ]);
    expect(result.audio.tracks).toHaveLength(3);
    expect(JSON.stringify(p)).not.toContain('visual_001'); // caller immutable
  });
  test('SATISFIED does not prove criterion; partial evidence is rejected', () => {
    const { p, context } = ranking30();
    p.graphicOperations.pop();
    const r = validatePlanningResponse(p, context);
    expect(
      r.diagnostics.some((d) => d.code === 'RANKING_CRITERION_NOT_PRESENTED'),
    ).toBe(true);
    const x = ranking30();
    x.input.observations[1].interval = { start: 0, end: 10 };
    x.p.visualOperations[1].usage.target = {
      scope: 'SOURCE_INTERVAL',
      sourceId: 'clip2',
      start: 1,
      end: 10,
    };
    x.p.durationSeconds = 29;
    x.input.target.durationSeconds = 29;
    x.p.graphicOperations[0].usage.parameters.end = 29;
    x.p.audioOperations = [];
    x.p.events = [];
    expect(
      validatePlanningResponse(x.p, ctx(x.input)).diagnostics.some(
        (d) => d.code === 'RANKING_SOURCE_MISSING',
      ),
    ).toBe(true);
  });
  test.each(['graphics', 'zoom', 'audio', 'reference'])(
    'invalid %s never becomes an executable plan',
    (kind) => {
      const { p, context } = ranking30();
      if (kind === 'graphics') p.graphicOperations[0].usage.parameters.end = 31;
      if (kind === 'zoom')
        p.visualOperations.splice(
          1,
          0,
          op(
            'zoom',
            'DYNAMIC_ZOOM',
            { scope: 'CLIP_INTERVAL', clipId: 'clip1', start: 6, end: 12.3 },
            { startScale: 1, endScale: 1.2 },
          ),
        );
      if (kind === 'audio')
        p.audioOperations[1].usage.parameters.timelineStart = 11;
      if (kind === 'reference') p.events[0].operationIds = ['absent'];
      expect(() => validatePlanningResponse(p, context)).toThrow();
    },
  );
  test('independent validators expose audio, graphics, editorial failures together', () => {
    const { p, context } = ranking30();
    p.graphicOperations.pop();
    p.graphicOperations[0].usage.parameters.end = 31;
    p.audioOperations[1].usage.parameters.timelineStart = 11;
    const r = diagnosePlanningComposition(p, context);
    expect(
      r.checks.filter((c) => c.status === 'FAILED').map((c) => c.phase),
    ).toEqual(expect.arrayContaining(['GRAPHICS', 'AUDIO', 'EDITORIAL']));
    expect(r).not.toHaveProperty('plan');
    expect(r.approved).toBe(false);
  });
  test('independent diagnostics report multiple faults without returning a repair', () => {
    const { p, context } = ranking30();
    p.graphicOperations.pop();
    p.visualOperations[0].usage.target.end = 8;
    const r = diagnoseOperationIdentity(p, context);
    expect(r.approved).toBe(false);
    expect(r).not.toHaveProperty('plan');
    expect(r.diagnostics.length).toBeGreaterThan(1);
  });
});

describe('Capture expiry is immutable, local fixtures only', () => {
  test.each([undefined, '24', 24, '168', '720'])('valid retention %s', (h) =>
    expect(captureRetentionMs(h)).toBe(Number(h ?? 24) * 3600000),
  );
  test.each(['', 0, -1, 1.5, NaN, Infinity, '721', '1e2', 'abc', null])(
    'invalid retention %s',
    (h) => expect(() => captureRetentionMs(h)).toThrow(),
  );
  test.each([168, 720])(
    'retention %s hours persists expiry and private permissions',
    async (hours) => {
      const directory = await mkdtemp(join(tmpdir(), 'planning-retention-'));
      const input = fixtureInput();
      input.planningId = '00000000-0000-4000-8000-000000000002';
      const project = '00000000-0000-4000-8000-000000000001',
        now = Date.now();
      try {
        const data = {
          plan: fixturePlan(),
          input,
          authority: {
            authorizedAssetIds: new Set(['video1', 'music1', 'effect1']),
            capabilities: fixtureCapabilities,
          },
          diagnostics: [],
        };
        await new RejectedPlanStore(directory, true, () => now, hours).save(
          project,
          input.planningId,
          data,
        );
        const path = join(directory, `${project}_${input.planningId}.json`);
        expect((await stat(path)).mode & 0o777).toBe(0o600);
        expect((await stat(directory)).mode & 0o777).toBe(0o700);
        const shorter = new RejectedPlanStore(
          directory,
          false,
          () => now + 25 * 3600000,
          24,
        );
        await shorter.cleanup();
        expect((await shorter.load(project, input.planningId)).expiresAt).toBe(
          new Date(now + hours * 3600000).toISOString(),
        );
        const expired = new RejectedPlanStore(
          directory,
          false,
          () => now + hours * 3600000,
          24,
        );
        await expect(expired.load(project, input.planningId)).rejects.toThrow(
          'ARTIFACT_EXPIRED',
        );
        await expired.cleanup();
        expect(await readdir(directory)).toEqual([]);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );
  test('new config cannot extend older capture; cleanup respects original expiry', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'planning-retention-'));
    const input = fixtureInput();
    input.planningId = '00000000-0000-4000-8000-000000000002';
    const project = '00000000-0000-4000-8000-000000000001';
    const now = Date.now();
    try {
      const data = {
        plan: fixturePlan(),
        input,
        authority: {
          authorizedAssetIds: new Set(['video1', 'music1', 'effect1']),
          capabilities: fixtureCapabilities,
        },
        diagnostics: [],
      };
      await new RejectedPlanStore(directory, true, () => now, 24).save(
        project,
        input.planningId,
        data,
      );
      const before = await readFile(
        join(directory, `${project}_${input.planningId}.json`),
        'utf8',
      );
      const newStore = new RejectedPlanStore(
        directory,
        false,
        () => now + 25 * 3600000,
        720,
      );
      await expect(newStore.load(project, input.planningId)).rejects.toThrow(
        'ARTIFACT_EXPIRED',
      );
      expect(
        await readFile(
          join(directory, `${project}_${input.planningId}.json`),
          'utf8',
        ),
      ).toBe(before);
      await newStore.cleanup();
      expect(await readdir(directory)).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
