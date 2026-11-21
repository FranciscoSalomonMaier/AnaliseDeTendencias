jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import { ShortSemanticService } from './short-semantic.service';
import { fixtureInput } from './planning/planning.fixtures';
import type { ShortProject } from './short.schema';
describe('Intelligent semantic analysis uses bounded existing services and cached evidence', () => {
  const setup = () => {
    const cache = new Map<string, unknown>();
    const db = {
      query: jest.fn(async (sql: string, params: any[]) => {
        const k = params[0] + ':' + params[1];
        if (sql.startsWith('SELECT'))
          return { rows: cache.has(k) ? [{ result: cache.get(k) }] : [] };
        cache.set(k, JSON.parse(params[2]));
        return { rows: [] };
      }),
    };
    const settings = { model: 'mock-only', maxScenes: 6, scanSeconds: 600 };
    const media = {
      cuts: jest.fn(async () => []),
      frames: jest.fn(async (_p: any, _d: any, s: any) => [
        { timestamp: (s.start + s.end) / 2, data: Buffer.from('synthetic') },
      ]),
    };
    const vision = {
      scene: jest.fn(async () => ({
        data: {
          description: 'Criaturas emitem luz no oceano.',
          narrativeRole: 'DETAIL',
          environment: 'oceano',
          characters: [],
          objects: [],
          actions: [],
          events: [],
          visibleText: [],
          changes: '',
          keywords: [],
          uncertainty: 'Amostras limitadas.',
          confidence: 0.9,
          relevance: 80,
          justification: 'Visível.',
        },
        usage: { totalTokens: 10 },
      })),
    };
    const service = new ShortSemanticService(
      db as never,
      settings as never,
      media as never,
      {
        profile: () => ({ interval: 2, minSegment: 1, maxOutputTokens: 400 }),
      } as never,
      vision as never,
      { align: jest.fn() } as never,
    );
    const context = fixtureInput();
    context.audios = [];
    context.timedText = [];
    context.observations = [];
    context.videos = context.videos.slice(0, 1);
    context.videos[0].metadata.duration = 6;
    context.videos[0].usableIntervals = [{ start: 0, end: 6 }];
    const p = { id: 'project-a', data: {} } as ShortProject;
    const consume = jest.fn(async () => {});
    const run = () =>
      service.enrich(
        p,
        structuredClone(context),
        new Map([[context.videos[0].metadata.id, '/private/source.mp4']]),
        { [context.videos[0].metadata.id]: 'bytehash' },
        '/private/tmp',
        new AbortController().signal,
        consume,
      );
    return {
      service,
      cache,
      settings,
      media,
      vision,
      context,
      p,
      consume,
      run,
    };
  };
  test('bounded scene intervals carry actual timestamps, confidence and uncertainty', async () => {
    const s = setup();
    const c = await s.run();
    expect(c.observations).toHaveLength(3);
    expect(s.vision.scene).toHaveBeenCalledTimes(3);
    expect(c.observations[0]).toMatchObject({
      interval: { start: 0, end: 2 },
      confidence: 0.9,
      origin: 'PRIOR_ANALYSIS',
    });
    expect(c.observations[0].description).toContain('Incertezas');
    expect(c.timedText).toEqual([]);
  });
  test('repeat analysis reuses cache, model/version change causes reanalysis', async () => {
    const s = setup();
    await s.run();
    await s.run();
    expect(s.vision.scene).toHaveBeenCalledTimes(3);
    expect(s.consume).toHaveBeenCalledWith({
      kind: 'intelligent-cache-hit',
      cached: true,
    });
    s.settings.model = 'another-mock';
    await s.run();
    expect(s.vision.scene).toHaveBeenCalledTimes(6);
  });
  test('completed scene calls survive a subsequent failure and are not billed twice on explicit retry', async () => {
    const s = setup();
    const original = s.vision.scene.getMockImplementation()!;
    s.vision.scene
      .mockImplementationOnce(original)
      .mockRejectedValueOnce(Error('mock failure'));
    await expect(s.run()).rejects.toThrow('mock failure');
    await s.run();
    expect(s.vision.scene).toHaveBeenCalledTimes(4);
  });
  test('unobserved timestamps cannot be accepted as observed events', async () => {
    const s = setup();
    const original = s.vision.scene.getMockImplementation()!;
    s.vision.scene.mockImplementation(async () => {
      const r = await original();
      (r.data.events as any[]).push({
        description: 'invenção',
        timestamp: 999,
        evidence: 'OBSERVED',
      });
      return r;
    });
    await expect(s.run()).rejects.toThrow('timestamps sem evidência');
  });
  test('alignment preserves real irregular word times and reuses the audio cache', async () => {
    const fs = require('node:fs/promises') as typeof import('node:fs/promises');
    const dir = await fs.mkdtemp('/tmp/intelligent-alignment-test-');
    const s = setup();
    const voice = fixtureInput('narrated').audios.find(
      (a) => a.role === 'NARRATION',
    )!;
    voice.metadata.id = 'narration';
    voice.metadata.duration = 6;
    voice.usableIntervals = [{ start: 0, end: 6 }];
    s.context.audios = [voice];
    s.p.data.narrationText = 'Criaturas produzem luz';
    const align = jest.fn(async () => ({
      text: 'Criaturas produzem luz',
      provider: 'mock',
      model: 'mock',
      granularity: 'WORD',
      words: [
        { text: 'Criaturas', startSeconds: 0.23, endSeconds: 0.9 },
        { text: 'produzem', startSeconds: 1.07, endSeconds: 1.4 },
        { text: 'luz', startSeconds: 1.66, endSeconds: 1.89 },
      ],
      segments: [
        {
          text: 'Criaturas produzem luz',
          startSeconds: 0.23,
          endSeconds: 1.89,
        },
      ],
    }));
    (s.service.aligner as any).align = align;
    try {
      const path = dir + '/voice.wav';
      await fs.writeFile(path, 'mock audio bytes');
      const run = () =>
        s.service.enrich(
          s.p,
          structuredClone(s.context),
          new Map([
            ['video1', '/private/video'],
            ['narration', path],
          ]),
          { video1: 'v', narration: 'a' },
          dir,
          new AbortController().signal,
          s.consume,
        );
      const first = await run();
      const second = await run();
      expect(
        first.timedText
          .find((t) => t.kind === 'WORD')!
          .tokens.map((t) => [t.start, t.end]),
      ).toEqual([
        [0.23, 0.9],
        [1.07, 1.4],
        [1.66, 1.89],
      ]);
      expect(second.timedText).toEqual(first.timedText);
      expect(align).toHaveBeenCalledTimes(1);
      expect(align.mock.calls[0]).toHaveLength(1);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
  test('cancellation before start performs no DB, frame or provider operation', async () => {
    const s = setup();
    const abort = new AbortController();
    abort.abort();
    await expect(
      s.service.enrich(
        s.p,
        s.context,
        new Map(),
        {},
        '/private',
        abort.signal,
        s.consume,
      ),
    ).rejects.toThrow();
    expect(s.vision.scene).not.toHaveBeenCalled();
    expect(s.media.frames).not.toHaveBeenCalled();
  });
});
