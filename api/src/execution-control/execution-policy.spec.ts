jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
jest.mock('openai/helpers/zod.mjs', () => ({ zodTextFormat: jest.fn() }));
import * as policy from './execution-policy';
import { guardedFetch } from '../diagnostic/diagnostic-policy';
import { ShortWorker } from '../short-creation/short.worker';
import { ShortIntelligentService } from '../short-creation/short-intelligent.service';
import { YoutubeCollector } from '../sources/youtube/youtube-collector';
import { SemanticTopicsProcessor } from '../../trends/semantic/semantic-topics.processor';
import { ContentAssetsService } from '../content-assets/content-assets.service';
import { ContentNarrationService } from '../content-narration/content-narration.service';
import { SubtitleService } from '../content-subtitles/subtitle.service';
import { VideoRenderService } from '../video-render/video-render.service';
import { RemixAnalysisWorker } from '../video-remix/remix-analysis.worker';
import { RemixStoryWorker } from '../video-remix/remix-story.worker';
import { RemixAssemblyWorker } from '../video-remix/remix-assembly.worker';
import { RemixReviewWorker } from '../video-remix/remix-review.worker';
import { RemixFilesService } from '../video-remix/remix-files.service';
import { EditingAnalysisWorker } from '../content-intelligent-editing/editing-analysis.worker';
import { YoutubePublicationWorker } from '../youtube-publishing/youtube-publication.worker';
const projectId = '987661bb-7914-4335-9696-b34a5f9a18f4';
const requestId = 'abcdefab-1234-4321-9876-123456789abc';
const isolation = {
  SHORT_PLANNING_ISOLATION_PROJECT_ID: projectId,
  SHORT_PLANNING_ISOLATION_REQUEST_ID: requestId,
};
const baseline = { ...process.env };
beforeEach(() => {
  process.env = {};
});
afterEach(() => {
  process.env = { ...baseline };
  jest.restoreAllMocks();
});
const flags = {
  collection: 'YOUTUBE_COLLECTION_ENABLED',
  semantic: 'SEMANTIC_AUTO_PROCESSING_ENABLED',
  workers: 'BACKGROUND_WORKERS_ENABLED',
  recovery: 'BACKGROUND_JOB_RECOVERY_ENABLED',
  publication: 'YOUTUBE_PUBLICATION_WORKER_ENABLED',
} as const;
test('normal defaults preserve all automatic processes', () => {
  for (const kind of Object.keys(flags))
    expect(policy.executionEnabled(kind as keyof typeof flags, {})).toBe(true);
});
test.each(Object.entries(flags))(
  'independent explicit switch %s',
  (kind, flag) => {
    const env = { [flag]: 'false' };
    expect(policy.executionEnabled(kind as keyof typeof flags, env)).toBe(
      false,
    );
    expect(
      policy.executionEnabled('collection', kind === 'collection' ? {} : env),
    ).toBe(true);
    expect(
      policy.executionEnabled('semantic', kind === 'semantic' ? {} : env),
    ).toBe(true);
    expect(() => policy.executionSummary({ [flag]: 'yes' })).toThrow(
      'true ou false',
    );
  },
);
test('recovery pause also pauses auxiliary consumers safely', () => {
  expect(
    policy.executionEnabled('workers', {
      BACKGROUND_JOB_RECOVERY_ENABLED: 'false',
    }),
  ).toBe(false);
  expect(
    policy.executionEnabled('publication', {
      BACKGROUND_JOB_RECOVERY_ENABLED: 'false',
    }),
  ).toBe(false);
});
test('isolation requires both UUIDs and overrides enabled auxiliary flags', () => {
  expect(() =>
    policy.planningIsolation({
      SHORT_PLANNING_ISOLATION_PROJECT_ID: projectId,
    }),
  ).toThrow();
  const summary = policy.executionSummary({
    ...isolation,
    YOUTUBE_COLLECTION_ENABLED: 'true',
  });
  expect(summary.collection).toBe(false);
  expect(summary.planningCallBudget).toBe(1);
  expect(
    policy.executionEnabled('semantic', { API_DIAGNOSTIC_MODE: 'true' }),
  ).toBe(false);
});
test('HTTP and job scope deny other writes, old IDs, projects, analysis and rendering', () => {
  process.env = isolation;
  expect(policy.isolationHttpAllowed('POST', `/shorts/${projectId}/jobs`)).toBe(
    true,
  );
  expect(policy.isolationHttpAllowed('PATCH', `/shorts/${projectId}`)).toBe(
    false,
  );
  expect(policy.isolationHttpAllowed('POST', '/youtube/connect')).toBe(false);
  policy.assertIsolatedJob(projectId, {
    requestId,
    kind: 'PLAN',
    semantic: false,
  });
  for (const input of [
    { requestId: projectId, kind: 'PLAN' },
    { requestId, kind: 'RENDER' },
    { requestId, kind: 'PLAN', semantic: true },
    { requestId, kind: 'PLAN', engine: 'LEGACY' },
  ])
    expect(() => policy.assertIsolatedJob(projectId, input)).toThrow('DENIED');
  expect(() =>
    policy.assertIsolatedJob(requestId, { requestId, kind: 'PLAN' }),
  ).toThrow('DENIED');
});
const hooks = [
  YoutubeCollector,
  SemanticTopicsProcessor,
  ContentAssetsService,
  ContentNarrationService,
  SubtitleService,
  VideoRenderService,
  RemixAnalysisWorker,
  RemixStoryWorker,
  RemixAssemblyWorker,
  RemixReviewWorker,
  RemixFilesService,
  EditingAnalysisWorker,
  YoutubePublicationWorker,
];
test.each(hooks.map((type) => [type.name, type] as const))(
  'isolated bootstrap never schedules %s',
  async (_, type) => {
    process.env = isolation;
    const timer = jest.spyOn(globalThis, 'setInterval');
    await Object.create(type.prototype).onApplicationBootstrap();
    expect(timer).not.toHaveBeenCalled();
  },
);
test.each(['YOUTUBE_COLLECTION_ENABLED', 'SEMANTIC_AUTO_PROCESSING_ENABLED'])(
  'planner remains callable when %s is false',
  async (flag) => {
    process.env[flag] = 'false';
    const planAuthorized = jest.fn().mockResolvedValue('mock-plan');
    const obj = { settings: { model: 'mock-model' }, planAuthorized };
    await expect(
      ShortIntelligentService.prototype.plan.call(
        obj as any,
        { id: projectId } as any,
        [],
        requestId,
        new AbortController().signal,
      ),
    ).resolves.toBe('mock-plan');
    expect(planAuthorized).toHaveBeenCalledTimes(1);
  },
);
test('isolated ShortWorker keeps admission and lock; only exact queued job may be claimed, no recovery/cleanup', async () => {
  process.env = isolation;
  const query = jest.fn(async (sql: string) => ({
    rows: sql.includes('pg_try_advisory_lock') ? [{ ok: true }] : [],
  }));
  const withClient = jest.fn(async (work) => work({ query }));
  const worker = new ShortWorker(
    { db: { withClient } } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  await worker.work();
  expect(query).toHaveBeenCalledTimes(3);
  expect(query.mock.calls[1][0]).toContain("kind='PLAN' AND status='QUEUED'");
  expect((query.mock.calls[1] as any)[1]).toEqual([requestId, projectId]);
  expect(query.mock.calls[2][0]).toContain('pg_advisory_unlock');
  expect(withClient.mock.calls[0][1]).toBe('short-worker');
  expect(typeof withClient.mock.calls[0][2]).toBe('function');
  expect(withClient.mock.calls[0][3]).toBeInstanceOf(AbortSignal);
});
test('isolated bootstrap refuses an already persisted request UUID', async () => {
  process.env = isolation;
  const worker = new ShortWorker(
    {
      db: { query: jest.fn().mockResolvedValue({ rows: [{ id: requestId }] }) },
    } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  await expect(worker.onApplicationBootstrap()).rejects.toThrow(
    'ALREADY_EXISTS',
  );
});
test('one process budget, no auxiliary calls, no retry or redirect, no late transport after scope ends', async () => {
  process.env = isolation;
  const fetchMock = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue({ ok: true } as Response);
  expect(() => guardedFetch('https://example.com')).toThrow('TRANSPORT_DENIED');
  expect(() => policy.assertAuxiliaryExternalAllowed()).toThrow('AUXILIARY');
  const request = {
    model: 'mock-model',
    schemaName: 'short_editorial_plan_v1',
    disableRetries: true,
  };
  let late!: () => Promise<unknown>;
  await policy.withPlanningAuthorization(
    projectId,
    requestId,
    'mock-model',
    async () => {
      expect(() =>
        policy.reservePlanningProviderRequest({
          ...request,
          disableRetries: false,
        }),
      ).toThrow('DENIED');
      expect(() =>
        policy.reservePlanningProviderRequest({
          ...request,
          images: ['frame'],
        }),
      ).toThrow('DENIED');
      policy.reservePlanningProviderRequest(request);
      await guardedFetch('https://api.openai.com/v1/responses', {
        method: 'POST',
      });
      expect(() =>
        guardedFetch('https://api.openai.com/v1/responses', { method: 'POST' }),
      ).toThrow('TRANSPORT_DENIED');
      late = () =>
        Promise.resolve().then(() =>
          guardedFetch('https://api.openai.com/v1/responses', {
            method: 'POST',
          }),
        );
    },
  );
  await expect(late()).rejects.toThrow('TRANSPORT_DENIED');
  await policy.withPlanningAuthorization(
    projectId,
    requestId,
    'mock-model',
    async () => {
      expect(() => policy.reservePlanningProviderRequest(request)).toThrow(
        'BUDGET_EXHAUSTED',
      );
    },
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][1]?.redirect).toBe('error');
});

test('semantic listeners and scheduled callbacks cannot bypass an explicit pause', () => {
  jest.useFakeTimers();
  const processor = new SemanticTopicsProcessor(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  const processMock = jest
    .spyOn(processor, 'process')
    .mockResolvedValue(undefined);
  try {
    processor.onApplicationBootstrap();
    expect(processMock).toHaveBeenCalledTimes(1);
    process.env.SEMANTIC_AUTO_PROCESSING_ENABLED = 'false';
    (processor as any).onCollected();
    jest.advanceTimersByTime(120000);
    expect(processMock).toHaveBeenCalledTimes(1);
  } finally {
    processor.onModuleDestroy();
    jest.useRealTimers();
  }
});
test('isolation refuses visual analysis before preparation or provider access', async () => {
  process.env = isolation;
  const planAuthorized = jest.fn();
  await expect(
    ShortIntelligentService.prototype.plan.call(
      { settings: {}, planAuthorized } as any,
      { id: projectId } as any,
      [],
      requestId,
      new AbortController().signal,
      true,
    ),
  ).rejects.toThrow('CACHE_ONLY');
  expect(planAuthorized).not.toHaveBeenCalled();
});
