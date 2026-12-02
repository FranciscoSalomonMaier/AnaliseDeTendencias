jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import { ShortWorker } from '../short.worker';
import { EditorialPlanningService } from './planning.service';
import { fixtureInput, fixtureCapabilities } from './planning.fixtures';
import { hasActivePlanningAdapters } from './planning-telemetry';

describe('Real worker lifecycle with synthetic queue and delayed adapter', () => {
  const originalEnv = process.env;
  beforeEach(() => {
    jest.useFakeTimers();
    process.env = {
      ...originalEnv,
      API_DIAGNOSTIC_MODE: 'false',
      SHORT_PLANNING_ISOLATION_PROJECT_ID:
        '11111111-1111-4111-8111-111111111111',
      SHORT_PLANNING_ISOLATION_REQUEST_ID:
        '22222222-2222-4222-8222-222222222222',
    };
  });
  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
  });
  test.each(['deadline', 'shutdown'])(
    '%s releases the existing lock/lease only after settlement and fails once',
    async (kind) => {
      const input = fixtureInput('insufficient');
      const p = {
        id: process.env.SHORT_PLANNING_ISOLATION_PROJECT_ID,
        owner_id: 'fixture',
        revision: 1,
        data: { editingEngine: { version: 1, mode: 'INTELLIGENT' } },
      };
      const job = {
        id: process.env.SHORT_PLANNING_ISOLATION_REQUEST_ID,
        project_id: p.id,
        kind: 'PLAN',
        input: { engine: 'INTELLIGENT', semantic: false, project: p },
      };
      let status = 'QUEUED',
        leased = false,
        locked = false,
        claims = 0;
      const query = jest.fn(async (sql: string) => {
        if (sql.includes('pg_try_advisory_lock')) {
          locked = true;
          return { rows: [{ ok: true }] };
        }
        if (sql.includes('pg_advisory_unlock')) {
          expect(hasActivePlanningAdapters()).toBe(false);
          locked = false;
        }
        if (sql.includes('RETURNING *') && status === 'QUEUED') {
          status = 'RUNNING';
          claims++;
          return { rows: [job] };
        }
        if (sql.includes("UPDATE short_jobs SET status='FAILED'"))
          status = 'FAILED';
        if (sql.startsWith('SELECT status')) return { rows: [{ status }] };
        return { rows: [] };
      });
      const generate = jest.fn(
        (_prompt, signal: AbortSignal) =>
          new Promise<any>((_resolve, reject) =>
            signal.addEventListener(
              'abort',
              () => setTimeout(() => reject(Error('ABORTED')), 10),
              { once: true },
            ),
          ),
      );
      const dispose = jest.fn(async () => {});
      const engine = {
        assertEnabled: jest.fn(),
        plan: jest.fn(
          async (_p, _f, _j, signal, _analyze, _consume, trace) => ({
            result: await new EditorialPlanningService(
              { mode: 'AI', generate },
              {
                authorizedAssetIds: new Set([
                  ...input.videos.map((v) => v.metadata.id),
                  ...input.audios.map((a) => a.metadata.id),
                ]),
                capabilities: fixtureCapabilities,
              },
              180000,
              trace,
            ).plan(input, signal),
            prepared: { dispose },
          }),
        ),
      };
      const db = {
        query,
        withClient: jest.fn(async (work) => {
          leased = true;
          try {
            return await work({ query });
          } finally {
            expect(locked).toBe(false);
            leased = false;
          }
        }),
      };
      const worker = new ShortWorker(
        {
          db,
          intelligent: engine,
          project: jest.fn(async () => p),
          files: jest.fn(async () => []),
        } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      const running = worker.tick();
      await jest.advanceTimersByTimeAsync(1000);
      expect(leased && locked && hasActivePlanningAdapters()).toBe(true);
      await worker.tick(); // No second claim while the first tick owns the operation.
      if (kind === 'shutdown') {
        const stopped = worker.onModuleDestroy();
        expect(leased && locked).toBe(true);
        await jest.advanceTimersByTimeAsync(20);
        await stopped;
      } else await jest.advanceTimersByTimeAsync(180020);
      await running;
      expect(status).toBe('FAILED');
      expect(claims).toBe(1);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(dispose).toHaveBeenCalledTimes(1);
      expect(locked || leased || hasActivePlanningAdapters()).toBe(false);
      expect(
        query.mock.calls.filter(([sql]) =>
          sql.includes("UPDATE short_jobs SET status='FAILED'"),
        ),
      ).toHaveLength(1);
      expect(jest.getTimerCount()).toBe(0);
    },
  );
});
