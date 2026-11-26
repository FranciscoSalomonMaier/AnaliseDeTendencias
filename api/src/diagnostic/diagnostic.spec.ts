jest.mock('@nestjs/config', () => ({
  ConfigService: class {
    skipProcessEnv = false;
    constructor(private readonly data: Record<string, unknown> = {}) {}
    get(key: string) {
      return (
        this.data[key] ?? (this.skipProcessEnv ? undefined : process.env[key])
      );
    }
  },
}));
jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn(),
  APIError: class extends Error {},
}));
jest.mock('openai/helpers/zod.mjs', () => ({ zodTextFormat: jest.fn() }));
import { ConfigService } from '@nestjs/config';
import {
  diagnosticMode,
  diagnosticHttpAllowed,
  assertNormalOperation,
  guardedFetch,
} from './diagnostic-policy';
import { DiagnosticControl, DiagnosticHttpGuard } from './diagnostic.module';
import { diagnosticSemantic } from './diagnostic-semantic';
import { diagnosticWorkers } from './diagnostic-workers';
import { LocalStorageProvider } from '../content-assets/local-storage.provider';
import { MediaProcess } from '../video-render/media-process';
import { OpenAiLlmProvider } from '../ai/openai-llm.provider';
import { OpenAiTtsProvider } from '../content-narration/openai-tts.provider';
import { OpenAiImageProvider } from '../content-assets/openai-image.provider';
import { OpenAiSpeechAlignmentProvider } from '../content-subtitles/openai-speech-alignment.provider';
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
import { ShortWorker } from '../short-creation/short.worker';
import { EditingAnalysisWorker } from '../content-intelligent-editing/editing-analysis.worker';
import { YoutubePublicationWorker } from '../youtube-publishing/youtube-publication.worker';
import { ShortIntelligentService } from '../short-creation/short-intelligent.service';
import { shortUploadOptions } from '../short-creation/short.module';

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
  ShortWorker,
  EditingAnalysisWorker,
  YoutubePublicationWorker,
];
const env = { ...process.env };
afterEach(() => {
  process.env = { ...env };
  jest.restoreAllMocks();
});
const enable = () => {
  process.env.API_DIAGNOSTIC_MODE = 'true';
  process.env.NODE_ENV = 'test';
};

describe('diagnostic policy and production safety', () => {
  it.each([undefined, '', 'false', 'TRUE', '1', 'true '])(
    'defaults to normal operation for %s',
    (value) => {
      expect(diagnosticMode({ API_DIAGNOSTIC_MODE: value })).toBe(false);
    },
  );
  it('only enables explicitly outside production', () => {
    expect(diagnosticMode({ API_DIAGNOSTIC_MODE: 'true' })).toBe(true);
    expect(() =>
      diagnosticMode({ API_DIAGNOSTIC_MODE: 'true', NODE_ENV: 'production' }),
    ).toThrow('produção');
    expect(() =>
      diagnosticMode({ API_DIAGNOSTIC_MODE: 'true', NODE_ENV: ' Production ' }),
    ).toThrow('produção');
    expect(
      diagnosticMode({ API_DIAGNOSTIC_MODE: 'false', NODE_ENV: 'production' }),
    ).toBe(false);
  });
  it('blocks transports before any HTTP attempt; normal transport unchanged', async () => {
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue({ ok: true } as Response);
    enable();
    expect(() => guardedFetch('https://invalid.test')).toThrow('bloqueada');
    expect(transport).not.toHaveBeenCalled();
    process.env.API_DIAGNOSTIC_MODE = 'false';
    await guardedFetch('https://invalid.test');
    expect(transport).toHaveBeenCalledTimes(1);
    expect(() => assertNormalOperation()).not.toThrow();
  });
  it('blocks all provider entry points, storage mutations and media execution', async () => {
    enable();
    const config = new ConfigService({ OPENAI_API_KEY: 'unused' });
    const llm = new OpenAiLlmProvider(config);
    expect(() => (llm as any).createClient()).toThrow('bloqueada');
    await expect(
      new OpenAiTtsProvider(config, {} as any).generateSpeech({} as any),
    ).rejects.toThrow('bloqueada');
    await expect(
      new OpenAiImageProvider(config, {} as any).generate({} as any),
    ).rejects.toThrow('bloqueada');
    await expect(
      new OpenAiSpeechAlignmentProvider(config).align({} as any),
    ).rejects.toThrow('bloqueada');
    const storage = new LocalStorageProvider(config);
    for (const action of [
      () => storage.save('never.mp4', Buffer.alloc(0)),
      () => storage.delete('never.mp4'),
      () => storage.saveFile('never.mp4', 'never'),
      () => storage.copyTo('never.mp4', 'never'),
    ])
      await expect(action()).rejects.toThrow('bloqueada');
    await expect(
      new MediaProcess().run('not-a-binary', [], { timeoutMs: 1 } as any),
    ).rejects.toThrow('bloqueada');
  });
  it.each(hooks.map((type) => [type.name, type] as const))(
    'does not schedule/bootstrap %s',
    async (_name, type) => {
      enable();
      const timer = jest.spyOn(globalThis, 'setInterval');
      const object = Object.create(type.prototype);
      await object.onApplicationBootstrap();
      expect(timer).not.toHaveBeenCalled();
      expect(Object.keys(object)).toHaveLength(0);
    },
  );
  it('does not start rejection cleanup or create upload directories', async () => {
    enable();
    const start = jest.fn();
    await ShortIntelligentService.prototype.onModuleInit.call({
      rejectedPlans: { start },
    } as any);
    expect(start).not.toHaveBeenCalled();
    const options = await shortUploadOptions(
      new ConfigService({
        SHORT_CREATION_TEMP_DIR: '/does-not-exist/diagnostic-never-create',
      }),
    );
    expect(options.limits.files).toBe(1);
  });
});

describe('safe reads only, before HTTP interceptors', () => {
  it.each([
    '/status',
    '/shorts',
    '/shorts/options',
    '/shorts/987661bb-7914-4335-9696-b34a5f9a18f4',
  ])('allows audited GET %s', (path) => {
    expect(diagnosticHttpAllowed('GET', path)).toBe(true);
    expect(diagnosticHttpAllowed('POST', path)).toBe(false);
  });
  it.each([
    '/youtube',
    '/youtube/oauth/callback',
    '/shorts/987661bb-7914-4335-9696-b34a5f9a18f4/ranking-evidence',
    '/trends',
    '/shorts/options/extra',
  ])('denies side-effecting or unaudited GET %s', (path) =>
    expect(diagnosticHttpAllowed('GET', path)).toBe(false),
  );
  it('guard denies writes and unknown routes but does not change normal mode', () => {
    const guard = new DiagnosticHttpGuard();
    const ctx = {
      switchToHttp: () => ({
        getRequest: () => ({ method: 'DELETE', path: '/shorts' }),
      }),
    } as any;
    enable();
    expect(() => guard.canActivate(ctx)).toThrow('bloqueada');
    process.env.API_DIAGNOSTIC_MODE = 'false';
    expect(guard.canActivate(ctx)).toBe(true);
  });
});

describe('explicit synthetic control only', () => {
  it('normal startup never opens control or runs fixtures', async () => {
    process.env.API_DIAGNOSTIC_MODE = 'false';
    const control = new DiagnosticControl({} as any);
    await control.onApplicationBootstrap();
    await expect(control.execute('metrics')).rejects.toThrow('DIAGNOSTIC_ONLY');
    await expect(
      diagnosticWorkers({} as any, 4, new AbortController().signal),
    ).rejects.toThrow('DIAGNOSTIC_ONLY');
    await expect(
      diagnosticSemantic(350, new AbortController().signal),
    ).rejects.toThrow('DIAGNOSTIC_ONLY');
    await control.onModuleDestroy();
  });
  it('metrics and cancellation do not access persistent jobs', async () => {
    enable();
    const metrics = jest.fn().mockReturnValue({ event: 'postgres-pools' });
    const control = new DiagnosticControl({ metrics } as any);
    expect(await control.execute('metrics')).toEqual({
      event: 'postgres-pools',
    });
    expect(await control.execute('cancel')).toEqual({ cancelling: false });
    await expect(control.execute('bad')).rejects.toThrow('COMMAND_INVALID');
    await control.onModuleDestroy();
    await expect(control.execute('workers4')).rejects.toThrow(
      'DIAGNOSTIC_ONLY',
    );
  });
  it.each([4, 5] as const)(
    'exercises six consumers and releases all %s leader leases without writes',
    async (leaders) => {
      enable();
      let active = 0;
      const sql: string[] = [];
      const db = {
        metrics: () => ({ workers: { busy: active, waiting: 0 } }),
        acquireClient: jest.fn(async () => {
          active++;
          let released = false;
          return {
            query: async (query: string) => {
              sql.push(query);
              await new Promise((r) => setTimeout(r, 1));
              return { rows: [] };
            },
            release: () => {
              if (!released) {
                active--;
                released = true;
              }
            },
          };
        }),
      };
      const result = await diagnosticWorkers(
        db as any,
        leaders,
        new AbortController().signal,
      );
      expect(result.completed).toBe(6);
      expect(result.maxBusy).toBeLessThanOrEqual(6);
      expect(active).toBe(0);
      expect(sql.every((q) => q.startsWith('SELECT '))).toBe(true);
      expect(sql.some((q) => /jobs|projects/.test(q))).toBe(false);
    },
  );
  it('releases reservations after cancellation and connection failures', async () => {
    enable();
    const stop = new AbortController();
    let calls = 0,
      releases = 0;
    const db = {
      metrics: () => ({ workers: { busy: calls - releases, waiting: 0 } }),
      acquireClient: async () => {
        if (++calls === 3) {
          stop.abort();
          throw Error('fixture-down');
        }
        return {
          query: async () => ({ rows: [] }),
          release: () => {
            releases++;
          },
        };
      },
    };
    await expect(diagnosticWorkers(db as any, 5, stop.signal)).rejects.toThrow(
      'fixture-down',
    );
    expect(releases).toBe(2);
  });
  it('cancels an in-memory semantic fixture before starting work', async () => {
    enable();
    const abort = new AbortController();
    abort.abort();
    await expect(diagnosticSemantic(350, abort.signal)).rejects.toThrow(
      'CANCELLED',
    );
  });
});

describe('private IPC and real Nest guard with an in-memory database double', () => {
  it('opens only a private local socket, starts no synthetic jobs, rejects HTTP writes and cleans up', async () => {
    enable();
    const { Test } = require('@nestjs/testing');
    const { Controller, Get, Post } = require('@nestjs/common');
    const {
      PostgresDatabaseService,
    } = require('../database/postgres-database.service');
    const { DiagnosticModule } = require('./diagnostic.module');
    const { lstat, access } = require('node:fs/promises');
    const { createConnection } = require('node:net');
    const request = require('supertest');
    let writes = 0;
    @Controller()
    class FixtureController {
      @Get('status') status() {
        return { ok: true };
      }
      @Post('shorts') write() {
        writes++;
        return {};
      }
      @Get('youtube/oauth/callback') callback() {
        writes++;
        return {};
      }
    }
    const metrics = jest
      .fn()
      .mockReturnValue({ event: 'postgres-pools', queries: { timeouts: 0 } });
    const module = await Test.createTestingModule({
      imports: [DiagnosticModule],
      controllers: [FixtureController],
    })
      .overrideProvider(PostgresDatabaseService)
      .useValue({ metrics })
      .compile();
    const app = module.createNestApplication();
    let directory: string;
    try {
      await app.init();
      const control = app.get(DiagnosticControl);
      directory = (control as any).directory;
      const path = require('node:path').join(directory, 'control.sock');
      expect((await lstat(directory)).mode & 0o777).toBe(0o700);
      expect((await lstat(path)).mode & 0o777).toBe(0o600);
      expect(metrics).not.toHaveBeenCalled();
      const response = await new Promise<any>((resolve, reject) => {
        const socket = createConnection(path);
        let output = '';
        socket.on('connect', () => socket.write('metrics\n'));
        socket.on('data', (data) => {
          output += data;
        });
        socket.on('end', () => resolve(JSON.parse(output)));
        socket.on('error', reject);
      });
      expect(response.ok).toBe(true);
      expect(response.result.event).toBe('postgres-pools');
      await request(app.getHttpServer()).get('/status').expect(200);
      await request(app.getHttpServer()).post('/shorts').send({}).expect(403);
      await request(app.getHttpServer())
        .get('/youtube/oauth/callback')
        .expect(403);
      expect(writes).toBe(0);
    } finally {
      await app.close();
    }
    await expect(access(directory!)).rejects.toThrow();
  });
  it('serializes synthetic tests, supports cancel and waits for release on shutdown', async () => {
    enable();
    const control = new DiagnosticControl({ metrics: jest.fn() } as any);
    const pending = control.execute('semantic757');
    const rejected = expect(pending).rejects.toThrow('CANCELLED');
    await expect(control.execute('workers4')).rejects.toThrow('BUSY');
    expect(await control.execute('cancel')).toEqual({ cancelling: true });
    await control.onModuleDestroy();
    await rejected;
  });
});
