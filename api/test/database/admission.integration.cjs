// Synthetic sessions/locks only. No Nest bootstrap, DDL, project writes or providers.
const assert = require('node:assert/strict'),
  { execFileSync } = require('node:child_process'),
  path = require('node:path');
const { Logger } = require('@nestjs/common');
Logger.overrideLogger(false);
const {
  PostgresDatabaseService: Database,
} = require('../../dist/src/database/postgres-database.service');
const {
  temporaryWorkers,
  WorkerAdmissionDeferred,
} = require('../../dist/src/database/worker-admission');
const url = new URL('postgresql://trend_app@127.0.0.1:5433/trend_analysis');
url.password = execFileSync(
  'docker',
  ['compose', 'exec', '-T', 'postgres', 'printenv', 'POSTGRES_PASSWORD'],
  { cwd: path.resolve(__dirname, '../../..'), encoding: 'utf8' },
).trim();
const names = [...temporaryWorkers],
  owned = new Set(),
  databases = [];
const create = (leaders) => {
  const db = new Database({
    get: (key) =>
      key === 'DATABASE_URL'
        ? url.toString()
        : leaders === 5
          ? 'configured'
          : undefined,
  });
  databases.push(db);
  return db;
};
const key = String(BigInt(Date.now()) * 1000n + BigInt(process.pid % 1000));
(async () => {
  const report = [];
  for (const leaders of [4, 5]) {
    const db = create(leaders),
      held = [];
    for (let i = 0; i < leaders; i++) {
      const c = await db.acquireClient('synthetic-leader-' + i);
      held.push(c);
      owned.add(c);
    }
    const completed = new Set(),
      latencies = [];
    let critical = 0,
      maxCritical = 0,
      deferrals = 0,
      maxWorkers = 0;
    const normal = Promise.all(
      Array.from({ length: 24 }, async () => {
        const t = performance.now();
        await db.query('SELECT pg_sleep(0.001)');
        latencies.push(performance.now() - t);
      }),
    );
    for (let round = 0; completed.size < names.length && round < 200; round++) {
      await Promise.all(
        names
          .filter((name) => !completed.has(name))
          .map(async (name) => {
            try {
              await db.withClient(async (c) => {
                maxWorkers = Math.max(maxWorkers, db.metrics().workers.busy);
                assert.equal(db.metrics().workers.waiting, 0);
                const lock = (
                  await c.query(
                    'SELECT pg_try_advisory_lock($1::bigint) AS ok',
                    [key],
                  )
                ).rows[0].ok;
                if (!lock) return;
                try {
                  critical++;
                  maxCritical = Math.max(maxCritical, critical);
                  assert.equal(critical, 1);
                  assert.ok(!completed.has(name));
                  await c.query('SELECT pg_sleep(0.005)');
                  completed.add(name);
                } finally {
                  critical--;
                  await c.query('SELECT pg_advisory_unlock($1::bigint)', [key]);
                }
              }, name);
            } catch (e) {
              if (e instanceof WorkerAdmissionDeferred) deferrals++;
              else throw e;
            }
          }),
      );
      await new Promise((r) => setTimeout(r, 2));
    }
    await normal;
    assert.equal(completed.size, 6);
    assert.equal(maxCritical, 1);
    assert.equal(db.metrics().admission.active, 0);
    assert.equal(db.metrics().workers.timeouts, 0);
    assert.equal(db.metrics().queries.timeouts, 0);
    assert.ok(maxWorkers <= 6);
    // Destroy only a synthetic session to simulate an actual lost connection.
    const abort = new AbortController();
    let pid, entered;
    const ready = new Promise((r) => {
      entered = r;
    });
    const lost = db.withClient(
      async (c) => {
        pid = (await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
        entered();
        await new Promise((_, reject) =>
          abort.signal.addEventListener(
            'abort',
            () => reject(Error('synthetic disconnect')),
            { once: true },
          ),
        );
      },
      'short-worker',
      () => abort.abort(),
    );
    const handled = lost.then(
      () => {
        throw Error('expected disconnect');
      },
      (e) => assert.match(e.message, /synthetic disconnect/),
    );
    await ready;
    await db.query('SELECT pg_terminate_backend($1)', [pid]);
    await handled;
    assert.equal(db.metrics().admission.active, 0);
    await db.withClient(
      async (c) =>
        assert.equal((await c.query('SELECT 1 AS ok')).rows[0].ok, 1),
      'short-worker',
    );
    // Cancellation of a queued poll removes its ticket immediately.
    let finish, activeEntered;
    const gate = new Promise((r) => {
        finish = r;
      }),
      activeReady = new Promise((r) => {
        activeEntered = r;
      });
    const active = db.withClient(async () => {
      activeEntered();
      await gate;
    }, 'short-worker');
    await activeReady;
    let second;
    if (leaders === 4) {
      let secondEntered;
      const secondReady = new Promise((resolve) => {
        secondEntered = resolve;
      });
      second = db.withClient(async () => {
        secondEntered();
        await gate;
      }, 'remix-review-worker');
      await secondReady;
    }
    const stop = new AbortController();
    try {
      await db.withClient(
        async () => {},
        'remix-story-worker',
        undefined,
        stop.signal,
      );
    } catch (e) {
      assert.ok(e instanceof WorkerAdmissionDeferred);
    }
    stop.abort();
    assert.ok(!db.metrics().admission.waiting.includes('remix-story-worker'));
    // Shutdown waits for the checked-out callback; it never admits another poll.
    db.onModuleDestroy();
    held.forEach((c) => {
      c.release(true);
      owned.delete(c);
    });
    let ended = false;
    const closing = db.onApplicationShutdown().then(() => {
      ended = true;
    });
    await Promise.resolve();
    assert.equal(ended, false);
    finish();
    await active;
    await second;
    await closing;
    assert.equal(db.metrics().leases.length, 0);
    assert.equal(db.metrics().workers.total, 0);
    assert.equal(db.metrics().queries.total, 0);
    report.push({
      leaders,
      temporaryCapacity: 6 - leaders,
      consumersCompleted: completed.size,
      maxCritical,
      maxWorkers,
      deferrals,
      maxQueryMs: Math.round(Math.max(...latencies)),
      timeouts: 0,
      reconnected: true,
      shutdown: true,
    });
  }
  // Independent local admissions must still respect PostgreSQL's global lock.
  const peers = [create(4), create(4)];
  let claims = 0;
  await Promise.all(
    peers.map((db) =>
      db.withClient(async (c) => {
        const acquired = (
          await c.query('SELECT pg_try_advisory_lock($1::bigint) AS ok', [key])
        ).rows[0].ok;
        if (!acquired) return;
        try {
          await c.query('SELECT pg_sleep(0.01)');
          claims++;
          assert.equal(claims, 1);
        } finally {
          await c.query('SELECT pg_advisory_unlock($1::bigint)', [key]);
        }
      }, 'short-worker'),
    ),
  );
  assert.equal(claims, 1);
  await Promise.all(
    peers.map(async (db) => {
      db.onModuleDestroy();
      await db.onApplicationShutdown();
    }),
  );
  report.push({
    independentAdmissions: 2,
    syntheticClaims: claims,
    globalLockPreserved: true,
  });
  console.log(JSON.stringify(report, null, 2));
})()
  .catch((e) => {
    console.error(
      e.name,
      e.code || '',
      e.message.replace(/postgres(?:ql)?:\/\/\S+/g, '[redacted]'),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const c of owned) c.release(true);
    await Promise.allSettled(databases.map((db) => db.onApplicationShutdown()));
  });
