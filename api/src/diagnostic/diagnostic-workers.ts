import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { PoolClient } from 'pg';
import { PostgresDatabaseService } from '../database/postgres-database.service';
import { WorkerAdmission } from '../database/worker-admission';
import { diagnosticMode } from './diagnostic-policy';

export async function diagnosticWorkers(
  db: PostgresDatabaseService,
  leaders: 4 | 5,
  signal: AbortSignal,
) {
  if (!diagnosticMode() || ![4, 5].includes(leaders))
    throw Error('DIAGNOSTIC_ONLY');
  const check = () => {
    if (signal.aborted) throw Error('DIAGNOSTIC_CANCELLED');
  };
  const reserved: PoolClient[] = [],
    admission = new WorkerAdmission(6 - leaders);
  const namespace = `diagnostic:${randomUUID()}`;
  let completed = 0,
    maxBusy = 0,
    maxWaiting = 0;
  const before = db.metrics();
  let acquisition: Array<{ consumer: number; elapsedMs: number } | null> = [];
  const observe = () => {
    const m = db.metrics();
    maxBusy = Math.max(maxBusy, m.workers.busy);
    maxWaiting = Math.max(maxWaiting, m.workers.waiting);
  };
  try {
    for (let i = 0; i < leaders; i++) {
      check();
      const c = await db.acquireClient(`diagnostic-leader-${i}`);
      reserved.push(c);
      await c.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [
        `${namespace}:${i}`,
      ]);
      observe();
    }
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, async (_, i) => {
        let release: (() => void) | undefined;
        let client: PoolClient | undefined;
        const started = performance.now();
        try {
          while (
            !(release = admission.tryAcquire(
              `diagnostic-consumer-${i}`,
              signal,
            ))
          ) {
            check();
            await delay(10, undefined, { signal });
          }
          check();
          client = await db.acquireClient(`diagnostic-consumer-${i}`);
          check();
          observe();
          await client.query('SELECT pg_sleep(0.01)');
          completed++;
          return {
            consumer: i,
            elapsedMs: Math.round(performance.now() - started),
          };
        } finally {
          client?.release();
          release?.();
        }
      }),
    );
    const failure = results.find((r) => r.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    acquisition = results.map((r) =>
      r.status === 'fulfilled' ? r.value : null,
    );
  } finally {
    admission.close();
    for (let i = 0; i < reserved.length; i++) {
      const c = reserved[i];
      try {
        await c.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [
          `${namespace}:${i}`,
        ]);
        c.release();
      } catch {
        c.release(true);
      }
    }
  }
  return {
    leaders,
    consumers: 6,
    completed,
    maxBusy,
    maxWaiting,
    admission: admission.metrics(),
    acquisition,
    before,
    after: db.metrics(),
  };
}
