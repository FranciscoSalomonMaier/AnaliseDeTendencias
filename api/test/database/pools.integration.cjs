// Read-only PostgreSQL integration: SELECT, test-owned advisory locks and sessions only.
// Does not bootstrap Nest (which would run startup DDL/workers).
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { Logger } = require('@nestjs/common');
const {
  PostgresDatabaseService: Database,
} = require('../../dist/src/database/postgres-database.service');
Logger.overrideLogger(false);
const password = execFileSync(
  'docker',
  ['compose', 'exec', '-T', 'postgres', 'printenv', 'POSTGRES_PASSWORD'],
  {
    cwd: require('node:path').resolve(__dirname, '../../..'),
    encoding: 'utf8',
  },
).trim();
const url = new URL('postgresql://trend_app@127.0.0.1:5433/trend_analysis');
url.password = password;
const config = { get: () => url.toString() };
const results = {};
const services = [],
  pools = [],
  held = new Set();
const make = () => {
  const db = new Database(config);
  services.push(db);
  return db;
};
const hold = async (db, label) => {
  const c = await db.acquireClient(label);
  held.add(c);
  return c;
};
const release = (c) => {
  c.release(true);
  held.delete(c);
};
const key = String(BigInt(Date.now()) * 1000n + BigInt(process.pid % 1000));
(async () => {
  // Reproduce original shared-pool starvation without touching application tables.
  const original = new Pool({
    connectionString: url.toString(),
    max: 10,
    connectionTimeoutMillis: 5000,
  });
  pools.push(original);
  const locks = await Promise.all(
    Array.from({ length: 10 }, () => original.connect()),
  );
  try {
    for (let i = 0; i < locks.length; i++)
      await locks[i].query('SELECT pg_advisory_lock($1::bigint)', [
        String(BigInt(key) + BigInt(i)),
      ]);
    const start = performance.now();
    await assert.rejects(original.query('SELECT 1'), /timeout/i);
    results.originalSharedPoolTimeoutMs = Math.round(performance.now() - start);
  } finally {
    locks.forEach((c) => c.release(true));
  }
  const db = make();
  const leaders = await Promise.all(
    Array.from({ length: 5 }, (_, i) => hold(db, `synthetic-leader-${i}`)),
  );
  const transient = await hold(db, 'synthetic-transient');
  assert.equal(db.metrics().workers.busy, 6);
  const start = performance.now();
  await Promise.all(
    Array.from({ length: 24 }, () =>
      db.query('SELECT pg_sleep(0.01), 1 AS ok'),
    ),
  );
  results.concurrentQueries = {
    count: 24,
    ms: Math.round(performance.now() - start),
    metrics: db.metrics(),
  };
  assert.equal(db.metrics().queries.busy, 0);
  assert.ok(db.metrics().queries.total <= 4);
  const blocked = db.acquireClient('synthetic-blocked');
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(db.metrics().workers.waiting, 1);
  await assert.rejects(blocked, /timeout/i);
  assert.equal(db.metrics().workers.timeouts, 1);
  release(transient);
  leaders.forEach(release);
  // Mutually exclusive session locks, transfer after physical connection release.
  const a = await hold(db, 'synthetic-lock-a'),
    b = await hold(db, 'synthetic-lock-b');
  const lock = (c) =>
    c.query('SELECT pg_try_advisory_lock($1::bigint) AS ok', [key]);
  assert.equal((await lock(a)).rows[0].ok, true);
  assert.equal((await lock(b)).rows[0].ok, false);
  release(a);
  // Closing a TCP session is asynchronous on server; wait only for this test lock.
  let acquired = false;
  for (let i = 0; i < 50 && !acquired; i++) {
    acquired = (await lock(b)).rows[0].ok;
    if (!acquired) await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(acquired, true);
  release(b);
  results.lockExclusionAndTransfer = true;
  // Failed callback must destroy session, releasing its lock even without explicit unlock.
  await assert.rejects(
    db.withClient(async (c) => {
      await lock(c);
      throw Error('fixture failure');
    }, 'synthetic-failure'),
    /fixture failure/,
  );
  const next = await hold(db, 'synthetic-next');
  acquired = false;
  for (let i = 0; i < 50 && !acquired; i++) {
    acquired = (await lock(next)).rows[0].ok;
    if (!acquired) await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(acquired, true);
  release(next);
  results.failedCallbackReleasesLock = true;
  // Simulate lost DB connection by terminating ONLY this fixture's checked-out session.
  let lost = false;
  const victim = await db.acquireClient('synthetic-disconnect', () => {
    lost = true;
  });
  held.add(victim);
  const pid = (await victim.query('SELECT pg_backend_pid() AS pid')).rows[0]
    .pid;
  await db.query('SELECT pg_terminate_backend($1)', [pid]);
  for (let i = 0; i < 50 && !lost; i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.equal(lost, true);
  assert.equal(db.workerClientAlive(victim), false);
  release(victim);
  const replacement = await hold(db, 'synthetic-reconnected');
  assert.equal(db.workerClientAlive(replacement), true);
  assert.equal((await replacement.query('SELECT 1 AS ok')).rows[0].ok, 1);
  release(replacement);
  results.connectionLossAndRecovery = true;
  assert.equal(db.metrics().leases.length, 0);
  for (const service of services) {
    service.onModuleDestroy();
    await service.onApplicationShutdown();
    assert.equal(service.metrics().workers.total, 0);
    assert.equal(service.metrics().queries.total, 0);
  }
  results.shutdownAndNoLeases = true;
  console.log(JSON.stringify(results, null, 2));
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
    for (const c of held) c.release(true);
    await Promise.allSettled(services.map((s) => s.onApplicationShutdown()));
    await Promise.allSettled(pools.map((p) => p.end()));
  });
