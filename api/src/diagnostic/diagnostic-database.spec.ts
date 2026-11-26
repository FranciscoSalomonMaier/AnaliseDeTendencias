import { PostgresDatabaseService } from '../database/postgres-database.service';
import { EventEmitter } from 'node:events';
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
const env = { ...process.env };
afterEach(() => {
  process.env = { ...env };
  pools.length = 0;
});
it('keeps telemetry and real pool limits, sets read-only on both pools and skips all schema writes', async () => {
  process.env.API_DIAGNOSTIC_MODE = 'true';
  process.env.NODE_ENV = 'test';
  const db = new PostgresDatabaseService({
    get: (k: string) =>
      k === 'DATABASE_URL'
        ? 'postgresql://fixture@localhost/fixture?options=-c%20default_transaction_read_only%3Doff'
        : process.env[k],
  } as any);
  const query = jest.fn().mockResolvedValue({ rows: [] });
  pools[0].connect.mockResolvedValue(
    Object.assign(new EventEmitter(), { query, release: jest.fn() }),
  );
  await db.onModuleInit();
  expect(query.mock.calls.map((c) => c[0])).toEqual(['SELECT 1']);
  expect(pools.map((p) => p.options.max)).toEqual([4, 6]);
  for (const pool of pools) {
    expect(pool.options.options).toBe('-c default_transaction_read_only=on');
    expect(
      new URL(pool.options.connectionString).searchParams.get('options'),
    ).toBe('-c default_transaction_read_only=on');
  }
  expect(db.metrics()).toMatchObject({
    event: 'postgres-pools',
    queries: { acquisitions: 1, timeouts: 0 },
    eventLoop: {
      maxDelayMs: expect.any(Number),
      p99DelayMs: expect.any(Number),
    },
  });
  db.onModuleDestroy();
  await db.onApplicationShutdown();
  expect(pools.every((p) => p.end.mock.calls.length === 1)).toBe(true);
});
it('normal database initialization remains unchanged', async () => {
  delete process.env.API_DIAGNOSTIC_MODE;
  const db = new PostgresDatabaseService({
    get: (k: string) =>
      k === 'DATABASE_URL'
        ? 'postgresql://fixture@localhost/fixture'
        : undefined,
  } as any);
  const query = jest.fn().mockResolvedValue({ rows: [] });
  pools[0].connect.mockResolvedValue(
    Object.assign(new EventEmitter(), { query, release: jest.fn() }),
  );
  await db.onModuleInit();
  expect(query.mock.calls.some(([sql]) => sql.includes('CREATE TABLE'))).toBe(
    true,
  );
  expect(pools.every((p) => p.options.options === undefined)).toBe(true);
  db.onModuleDestroy();
  await db.onApplicationShutdown();
});
it('rejects production diagnosis before constructing any pool', () => {
  expect(
    () =>
      new PostgresDatabaseService({
        get: (k: string) =>
          ({ API_DIAGNOSTIC_MODE: 'true', NODE_ENV: 'production' })[k],
      } as any),
  ).toThrow('produção');
  expect(pools).toHaveLength(0);
});
