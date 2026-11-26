// Synthetic CPU + PostgreSQL SELECTs only. Never bootstraps the API or its workers.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { Logger } = require('@nestjs/common');
const {
  PostgresDatabaseService,
} = require('../../dist/src/database/postgres-database.service');
const {
  TopicClusteringService,
} = require('../../dist/trends/topic-clustering.service');
Logger.overrideLogger(false);
const url = new URL('postgresql://trend_app@127.0.0.1:5433/trend_analysis');
url.password = execFileSync(
  'docker',
  ['compose', 'exec', '-T', 'postgres', 'printenv', 'POSTGRES_PASSWORD'],
  {
    cwd: require('node:path').resolve(__dirname, '../../..'),
    encoding: 'utf8',
  },
).trim();
const db = new PostgresDatabaseService({ get: () => url.toString() });
const held = [];
let timer,
  pending,
  calls = 0,
  maxQueryMs = 0,
  maxTimerGapMs = 0,
  previous = performance.now();
(async () => {
  for (let i = 0; i < 6; i++)
    held.push(await db.acquireClient(`synthetic-semantic-${i}`));
  previous = performance.now();
  timer = setInterval(() => {
    const now = performance.now();
    maxTimerGapMs = Math.max(maxTimerGapMs, now - previous);
    previous = now;
    if (pending) return;
    const start = performance.now();
    pending = db
      .query('SELECT 1 AS ok')
      .then((r) => {
        assert.equal(r.rows[0].ok, 1);
        calls++;
        maxQueryMs = Math.max(maxQueryMs, performance.now() - start);
      })
      .finally(() => {
        pending = undefined;
      });
  }, 20);
  const input = Array.from({ length: 757 }, (_, i) => ({
    video: { id: String(i).padStart(4, '0') },
    sourceHash: 'fixture',
    entities: [],
    vector: Array.from(
      { length: 256 },
      (_, j) => Math.sin((i + 1) * (j + 1)) * 0.04 + (i % 8 === j % 8 ? 1 : 0),
    ),
  }));
  const start = performance.now();
  const groups =
    await new TopicClusteringService().groupSemanticallyCooperatively(
      input,
      0.75,
    );
  const totalMs = Math.round(performance.now() - start);
  clearInterval(timer);
  await pending;
  assert.equal(groups.length, 8);
  assert.equal(groups.flatMap((g) => g.members).length, 757);
  assert.ok(calls > 10, 'DB callbacks should run during grouping');
  assert.ok(
    maxQueryMs < 5000,
    'Synthetic SELECT latency must stay within acquisition timeout',
  );
  assert.equal(db.metrics().queries.timeouts, 0);
  console.log(
    JSON.stringify({
      videos: 757,
      dimensions: 256,
      totalMs,
      clusters: groups.length,
      queriesDuringClustering: calls,
      maxQueryMs: Math.round(maxQueryMs),
      maxTimerGapMs: Math.round(maxTimerGapMs),
      queryTimeouts: db.metrics().queries.timeouts,
    }),
  );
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
    clearInterval(timer);
    await pending;
    held.forEach((c) => c.release(true));
    await db.onApplicationShutdown();
  });
