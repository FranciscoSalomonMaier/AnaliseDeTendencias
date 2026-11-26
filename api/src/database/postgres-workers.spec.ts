import { EventEmitter } from 'node:events';
import { PostgresDatabaseService } from './postgres-database.service';
import { NarrationRepository } from '../content-narration/narration.repository';
import { RenderRepository } from '../video-render/render.repository';
import { SubtitleRepository } from '../content-subtitles/subtitle.repository';
import { ContentAssetRepository } from '../content-assets/content-asset.repository';
import { ImageGenerationQueue } from '../content-assets/image-generation.queue';
import { ContentNarrationService } from '../content-narration/content-narration.service';
import { VideoRenderService } from '../video-render/video-render.service';

jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
const pools: any[] = [];
jest.mock('pg', () => ({
  Pool: jest.fn().mockImplementation((options) => {
    const pool = {
      options,
      totalCount: 0,
      idleCount: 0,
      waitingCount: 0,
      on: jest.fn(),
      connect: jest.fn(),
      end: jest.fn().mockResolvedValue(undefined),
    };
    pools.push(pool);
    return pool;
  }),
}));
const fixtureClient = () =>
  Object.assign(new EventEmitter(), {
    query: jest
      .fn()
      .mockResolvedValue({ rows: [{ acquired: true, ok: true }] }),
    release: jest.fn(),
  });
describe('PostgreSQL pools and worker lifecycle (offline)', () => {
  beforeEach(() => {
    pools.length = 0;
  });
  afterEach(() => jest.useRealTimers());
  const database = () =>
    new PostgresDatabaseService({
      get: () => 'postgresql://fixture@localhost/fixture',
    } as any);
  it('keeps the ten-connection budget split into 4 query and 6 worker slots', async () => {
    const db = database();
    const a = fixtureClient(),
      b = fixtureClient();
    pools[0].connect.mockResolvedValue(a);
    pools[1].connect.mockResolvedValue(b);
    await db.query('SELECT 1');
    const lease = await db.acquireClient('fixture-worker');
    expect(pools.map((p) => p.options.max)).toEqual([4, 6]);
    expect(pools[0].connect).toHaveBeenCalledTimes(1);
    expect(db.metrics().leases.map((l) => l.label)).toEqual(['fixture-worker']);
    lease.release();
    expect(db.metrics().leases).toHaveLength(0);
    await db.onApplicationShutdown();
    expect(pools.every((p) => p.end.mock.calls.length === 1)).toBe(true);
    await expect(db.acquireClient()).rejects.toThrow('DATABASE_SHUTTING_DOWN');
  });
  it.each([false, true])(
    'reserves four/five leaders before temporary admission (%s)',
    async (publication) => {
      const db = new PostgresDatabaseService({
        get: (key: string) =>
          key === 'DATABASE_URL'
            ? 'postgresql://fixture@localhost/fixture'
            : publication
              ? 'configured'
              : undefined,
      } as any);
      pools[1].connect.mockImplementation(async () => fixtureClient());
      let finish!: () => void;
      const gate = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const first = db.withClient(async () => gate, 'short-worker');
      for (let i = 0; i < 4; i++) await Promise.resolve();
      expect(db.metrics().admission.capacity).toBe(publication ? 1 : 2);
      if (publication) {
        await expect(
          db.withClient(async () => {}, 'remix-analysis-worker'),
        ).rejects.toThrow('WORKER_ADMISSION_DEFERRED');
        expect(pools[1].connect).toHaveBeenCalledTimes(1);
      }
      finish();
      await first;
      if (publication)
        await db.withClient(async () => {}, 'remix-analysis-worker');
      expect(db.metrics().admission.active).toBe(0);
    },
  );
  it('releases permits on acquisition failure, callback failure, cancellation and shutdown', async () => {
    const db = database();
    pools[1].connect
      .mockRejectedValueOnce(Error('fixture down'))
      .mockImplementation(async () => fixtureClient());
    await expect(db.withClient(async () => {}, 'short-worker')).rejects.toThrow(
      'fixture down',
    );
    expect(db.metrics().admission.active).toBe(0);
    await expect(
      db.withClient(async () => {
        throw Error('fixture work');
      }, 'short-worker'),
    ).rejects.toThrow('fixture work');
    expect(db.metrics().admission.active).toBe(0);
    const stop = new AbortController();
    stop.abort();
    const count = pools[1].connect.mock.calls.length;
    await expect(
      db.withClient(async () => {}, 'short-worker', undefined, stop.signal),
    ).rejects.toThrow('WORKER_ADMISSION_DEFERRED');
    expect(pools[1].connect).toHaveBeenCalledTimes(count);
    db.onModuleDestroy();
    await expect(db.withClient(async () => {}, 'short-worker')).rejects.toThrow(
      'WORKER_ADMISSION_DEFERRED',
    );
    await db.onApplicationShutdown();
    expect(db.metrics().admission.active).toBe(0);
  });
  it('counts acquisition timeouts and allows a subsequent acquisition', async () => {
    const db = database();
    pools[1].connect
      .mockRejectedValueOnce(Error('timeout exceeded when trying to connect'))
      .mockResolvedValueOnce(fixtureClient());
    await expect(db.acquireClient('fixture-worker')).rejects.toThrow('timeout');
    expect(db.metrics().workers).toMatchObject({ timeouts: 1, failures: 1 });
    (await db.acquireClient('fixture-worker')).release();
    expect(db.metrics().workers.acquisitions).toBe(1);
  });
  it('marks a lost lease, notifies cancellation and destroys it exactly once', async () => {
    const db = database(),
      c = fixtureClient(),
      released = c.release,
      lost = jest.fn();
    pools[1].connect.mockResolvedValue(c);
    const lease = await db.acquireClient('fixture-worker', lost);
    c.emit('error', Error('fixture disconnect'));
    expect(db.workerClientAlive(lease)).toBe(false);
    expect(lost).toHaveBeenCalledTimes(1);
    lease.release();
    lease.release();
    expect(released).toHaveBeenCalledTimes(1);
    expect(released).toHaveBeenCalledWith(true);
  });
  it('destroys a failed callback lease rather than returning session locks to the pool', async () => {
    const db = database(),
      c = fixtureClient(),
      released = c.release;
    pools[1].connect.mockResolvedValue(c);
    await expect(
      db.withClient(async () => {
        throw Error('fixture');
      }, 'fixture-worker'),
    ).rejects.toThrow('fixture');
    expect(released).toHaveBeenCalledTimes(1);
    expect(released).toHaveBeenCalledWith(true);
  });
  it.each([
    NarrationRepository,
    RenderRepository,
    SubtitleRepository,
    ContentAssetRepository,
  ])(
    '%p releases a leader after recovery SQL failure and can restart',
    async (Repository) => {
      const c = fixtureClient();
      const db = {
        acquireClient: jest.fn().mockResolvedValue(c),
        query: jest
          .fn()
          .mockRejectedValueOnce(Error('fixture outage'))
          .mockResolvedValue({ rows: [] }),
        workerClientAlive: () => true,
      };
      const repo: any = new (Repository as any)(db, {});
      const start = () =>
        repo.startWorker ? repo.startWorker() : repo.recoverInterrupted();
      await expect(start()).rejects.toThrow('fixture outage');
      expect(c.release).toHaveBeenCalledWith(true);
      expect(repo.workerReady).toBe(false);
      await start();
      expect(repo.workerReady).toBe(true);
      await start();
      expect(db.acquireClient).toHaveBeenCalledTimes(2);
      c.query.mockRejectedValueOnce(Error('fixture lost during shutdown'));
      await (repo.stopWorker ? repo.stopWorker() : repo.releaseWorker());
      expect(repo.workerReady).toBe(false);
    },
  );
  it('image shutdown waits for started work and does not start queued work', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((r) => {
      finish = r;
    });
    const queue = new ImageGenerationQueue({
      concurrency: 1,
      maxQueued: 10,
    } as any);
    const pending = jest.fn(async () => {});
    queue.enqueue(() => gate);
    queue.enqueue(pending);
    let ended = false;
    const stop = queue.shutdown().then(() => {
      ended = true;
    });
    await Promise.resolve();
    expect(ended).toBe(false);
    finish();
    await stop;
    expect(pending).not.toHaveBeenCalled();
    expect(queue.busy).toBe(false);
    expect(() => queue.enqueue(pending)).toThrow();
  });
  it.each([ContentNarrationService, VideoRenderService])(
    '%p recovers from startup acquisition failure without calling a provider',
    async (Service) => {
      jest.useFakeTimers();
      const repo: any = {
        workerReady: false,
        startWorker: jest
          .fn()
          .mockRejectedValueOnce(Error('fixture unavailable'))
          .mockImplementation(async () => {
            repo.workerReady = true;
          }),
        claim: jest.fn().mockResolvedValue(null),
        stopWorker: jest.fn().mockResolvedValue(undefined),
      };
      const renderer = {
        cleanupInterrupted: jest.fn().mockResolvedValue(undefined),
      };
      const args =
        Service === VideoRenderService
          ? [{}, {}, {}, repo, {}, renderer, {}, { concurrency: 1 }]
          : [{}, {}, repo, {}, {}, {}, { concurrency: 1 }];
      const service: any = new (Service as any)(...args);
      await service.onApplicationBootstrap();
      // Initial drain is asynchronous; subsequent ticks must remain single-flight.
      for (let i = 0; i < 10; i++) await Promise.resolve();
      await service.drain();
      expect(repo.startWorker).toHaveBeenCalledTimes(2);
      expect(repo.workerReady).toBe(true);
      expect(repo.claim).toHaveBeenCalled();
      await service.onModuleDestroy();
      expect(repo.stopWorker).toHaveBeenCalledTimes(1);
    },
  );
});
