// Full-pipeline equivalence against frozen pre-change source; fixtures only.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  Module = require('node:module');
const ts = require('typescript'),
  crypto = require('node:crypto'),
  { monitorEventLoopDelay } = require('node:perf_hooks');
const root = path.resolve(__dirname, '../..');
const { Logger } = require('@nestjs/common');
Logger.overrideLogger(false);
const { SemanticTopicsProcessor } = require(
  root + '/dist/trends/semantic/semantic-topics.processor',
);
const { SemanticTopicsRepository } = require(
  root + '/dist/trends/semantic/semantic-topics.repository',
);
const { SemanticTextBuilder } = require(
  root + '/dist/trends/semantic/semantic-text.builder',
);
const { TopicEntitiesService } = require(
  root + '/dist/trends/semantic/topic-entities.service',
);
const { TopicClusteringService } = require(
  root + '/dist/trends/topic-clustering.service',
);
const { TopicNamingService } = require(
  root + '/dist/trends/semantic/topic-naming.service',
);
function reference(name, filename) {
  const source = fs.readFileSync(path.join(__dirname, name), 'utf8'),
    file = root + '/dist/trends/' + filename;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(
    ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
      },
    }).outputText,
    file,
  );
  return m.exports;
}
const Before = reference(
  'processor-before.fixture',
  'semantic/processor-before.js',
).SemanticTopicsProcessor;
const ClusteringBefore = reference(
  'clustering-before.fixture',
  'clustering-before.js',
).TopicClusteringService;
function fixture(count, ambiguous = false) {
  const videos = Array.from({ length: count }, (_, i) => ({
    id: String(i).padStart(5, '0'),
    snippet: {
      title:
        (ambiguous ? 'Synthetic subject ' : 'GTA 5 synthetic gameplay ') + i,
      description: 'Synthetic fixture only.',
      channelTitle: 'Fixture',
      publishedAt: '2026-01-01',
      tags: [],
    },
  }));
  const builder = new SemanticTextBuilder(),
    entities = new TopicEntitiesService();
  const vectors = videos.map((_, i) =>
    Array.from({ length: 1536 }, (_, j) => Math.sin((i + 1) * (j + 1))),
  );
  const cache = videos.map((v, i) => ({
    video_id: v.id,
    source_hash: builder.build(v).hash,
    vector: vectors[i],
  }));
  const topics = videos
    .filter((_, i) => i % 5 !== 0)
    .map((v) => {
      const i = Number(v.id);
      return {
        id: 'topic-' + i,
        member_ids: [v.id],
        centroid: vectors[i],
        entities: [],
        primary_topic: 'GTA 5',
        canonical_key: entities.key('GTA 5'),
        confidence: 1,
        naming_hash: 'fixture',
        naming_source: 'entity',
        classification_cache: {},
        retry_after: null,
        name: 'Fixture',
        keywords: [],
      };
    });
  return { videos, cache, topics: ambiguous ? [] : topics, ambiguous };
}
async function run(Processor, data, changed, query) {
  const captured = {
    publications: null,
    memberships: null,
    serialized: [],
    clusters: [],
    phases: [],
  };
  let externalCalls = 0;
  const provider = new Proxy(
    {},
    {
      get: () => () => {
        externalCalls++;
        throw Error('EXTERNAL_CALL_FORBIDDEN');
      },
    },
  );
  const builder = new SemanticTextBuilder(),
    entities = new TopicEntitiesService(),
    clustering = changed
      ? new TopicClusteringService()
      : new ClusteringBefore();
  const original = clustering.groupSemanticallyCooperatively.bind(clustering);
  clustering.groupSemanticallyCooperatively = async (...args) => {
    const result = await original(...args);
    captured.clusters = [...result];
    return result;
  };
  const naming = new TopicNamingService(entities, provider, {
    get: () => undefined,
  });
  // Local deterministic fallback; never invoke an AI provider, even a mock HTTP client.
  naming.nameAmbiguous = async (pending) => ({
    names: new Map(
      pending.map(({ id, cluster }) => [id, naming.fallback(cluster)]),
    ),
    calls: 0,
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  });
  const client = {
    query: async (sql, params) => {
      if (params) captured.serialized.push(params[0]);
      return { rows: [] };
    },
  };
  const repository = {
    exclusive: async (fn) => fn(client),
    regions: async () => ['SYNTHETIC'],
    videos: async () => data.videos,
    embeddings: async () => data.cache,
    existing: async () => data.topics,
    publish: async (c, region, model, publications, memberships) => {
      captured.publications = publications;
      captured.memberships = memberships;
      if (changed)
        await SemanticTopicsRepository.prototype.publish.call(
          { logger: { debug: () => {} } },
          c,
          region,
          model,
          publications,
          memberships,
        );
      else
        captured.serialized = [
          JSON.stringify(publications),
          JSON.stringify(memberships),
        ];
    },
    record: async () => {},
  };
  const processor = new Processor(
    repository,
    builder,
    entities,
    clustering,
    naming,
    provider,
    { get: () => undefined },
  );
  processor.logger.debug = (value) => {
    const entry = JSON.parse(value);
    if (entry.event === 'semantic-phase') captured.phases.push(entry);
  };
  processor.logger.error = (message) => {
    throw Error(message);
  };
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  histogram.enable();
  let ticks = 0,
    maxGap = 0,
    last = performance.now(),
    cancelMs = null,
    queries = 0,
    maxQueryMs = 0,
    pending,
    started;
  const controller = new AbortController();
  controller.signal.addEventListener('abort', () => {
    cancelMs = Math.round(performance.now() - started);
  });
  const timer = setInterval(() => {
    const now = performance.now();
    maxGap = Math.max(maxGap, now - last);
    last = now;
    ticks++;
    if (query && !pending) {
      const begin = performance.now();
      pending = query()
        .then(() => {
          queries++;
          maxQueryMs = Math.max(maxQueryMs, performance.now() - begin);
        })
        .finally(() => {
          pending = undefined;
        });
    }
  }, 10);
  await new Promise((r) => setTimeout(r, 20));
  started = performance.now();
  const cancel = setTimeout(() => controller.abort(), 100);
  const realNow = Date.now,
    realUuid = crypto.randomUUID;
  let uuid = 0;
  Date.now = () => 1795305600000;
  crypto.randomUUID = () =>
    `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`;
  let result;
  try {
    result = await processor.process();
  } finally {
    Date.now = realNow;
    crypto.randomUUID = realUuid;
  }
  const ms = performance.now() - started;
  await new Promise((r) => setTimeout(r, 20));
  clearInterval(timer);
  clearTimeout(cancel);
  await pending;
  histogram.disable();
  assert.ok(result);
  assert.equal(externalCalls, 0);
  return {
    captured,
    summary: {
      ms: Math.round(ms),
      eventLoopMaxMs: Math.round(histogram.max / 1e6),
      p50Ms: Math.round(histogram.percentile(50) / 1e6),
      p95Ms: Math.round(histogram.percentile(95) / 1e6),
      p99Ms: Math.round(histogram.percentile(99) / 1e6),
      maxTimerGapMs: Math.round(maxGap),
      ticks,
      cancelMs,
      queries,
      maxQueryMs: Math.round(maxQueryMs),
      externalCalls,
    },
  };
}
function startPollers(db) {
  const { temporaryWorkers, WorkerAdmissionDeferred } = require(
    root + '/dist/src/database/worker-admission',
  );
  const stop = new AbortController(),
    running = new Set(),
    busy = new Set(),
    served = new Set(),
    errors = [];
  let maxWorkers = 0,
    maxWaiting = 0;
  const tick = () => {
    for (const name of temporaryWorkers) {
      if (busy.has(name)) continue;
      busy.add(name);
      const work = db
        .withClient(
          async (client) => {
            maxWorkers = Math.max(maxWorkers, db.metrics().workers.busy);
            maxWaiting = Math.max(maxWaiting, db.metrics().workers.waiting);
            // Only synthetic SQL; never call a worker implementation or its job queue.
            await client.query('SELECT pg_sleep(0.001)');
            served.add(name);
          },
          name,
          undefined,
          stop.signal,
        )
        .catch((error) => {
          if (!(error instanceof WorkerAdmissionDeferred)) errors.push(error);
        })
        .finally(() => {
          busy.delete(name);
          running.delete(work);
        });
      running.add(work);
    }
  };
  const timer = setInterval(tick, 20);
  tick();
  return async () => {
    clearInterval(timer);
    stop.abort();
    await Promise.all([...running]);
    if (errors.length) throw errors[0];
    assert.equal(db.metrics().admission.active, 0);
    assert.deepEqual(db.metrics().admission.waiting, []);
    assert.equal(db.metrics().workers.timeouts, 0);
    assert.equal(maxWaiting, 0);
    return {
      consumersServed: served.size,
      maxWorkers,
      maxWaiting,
      pools: db.metrics(),
    };
  };
}
(async () => {
  let pool, database;
  const held = [];
  try {
    if (process.env.SYNTHETIC_POSTGRES === '1') {
      const { execFileSync } = require('node:child_process'),
        { Pool } = require('pg');
      const url = new URL(
        'postgresql://trend_app@127.0.0.1:5433/trend_analysis',
      );
      url.password = execFileSync(
        'docker',
        ['compose', 'exec', '-T', 'postgres', 'printenv', 'POSTGRES_PASSWORD'],
        { cwd: path.resolve(root, '..'), encoding: 'utf8' },
      ).trim();
      const leaders = Number(process.env.SYNTHETIC_WORKER_LEADERS || 0);
      if (leaders) {
        assert.ok([4, 5].includes(leaders));
        const { PostgresDatabaseService } = require(
          root + '/dist/src/database/postgres-database.service',
        );
        database = new PostgresDatabaseService({
          get: (key) =>
            key === 'DATABASE_URL'
              ? url.toString()
              : leaders === 5
                ? 'configured'
                : undefined,
        });
        for (let i = 0; i < leaders; i++)
          held.push(
            await database.acquireClient('synthetic-pipeline-leader-' + i),
          );
        pool = database;
      } else {
        pool = new Pool({
          connectionString: url.toString(),
          max: 1,
          connectionTimeoutMillis: 5000,
          application_name: 'semantic-fixture-readonly',
          options: '-c default_transaction_read_only=on',
        });
      }
    }
    const report = [];
    for (const [count, ambiguous] of [
      [350, false],
      [757, false],
      [8, true],
    ]) {
      const data = fixture(count, ambiguous);
      const before = await run(Before, data, false);
      const stopPollers = database ? startPollers(database) : undefined;
      let concurrentWorkers;
      const after = await run(
        SemanticTopicsProcessor,
        data,
        true,
        pool
          ? () => pool.query('SELECT 1')
          : async () => new Promise((r) => setImmediate(r)),
      );
      if (stopPollers) concurrentWorkers = await stopPollers();
      if (count >= 350 && concurrentWorkers)
        assert.equal(concurrentWorkers.consumersServed, 6);
      assert.deepEqual(
        after.captured.clusters,
        before.captured.clusters,
        'clusters/order/centroids',
      );
      assert.deepEqual(
        after.captured.publications,
        before.captured.publications,
        'associations/IDs/cache/publications',
      );
      assert.deepEqual(
        after.captured.memberships,
        before.captured.memberships,
        'memberships/order',
      );
      assert.deepEqual(
        after.captured.serialized,
        before.captured.serialized,
        'persisted JSON bytes',
      );
      if (count >= 350) {
        assert.ok(after.summary.cancelMs !== null, 'cancellation delivery');
        assert.ok(after.summary.queries > 0, 'query responsiveness');
        assert.ok(
          after.summary.eventLoopMaxMs < 500,
          'prolonged event-loop stall',
        );
      }
      report.push({
        count,
        ambiguous,
        equivalent: true,
        before: before.summary,
        after: after.summary,
        phases: after.captured.phases,
        concurrentWorkers,
      });
    }
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (database) {
      held.forEach((c) => c.release(true));
      database.onModuleDestroy();
      await database.onApplicationShutdown();
      assert.equal(database.metrics().leases.length, 0);
      assert.equal(database.metrics().workers.total, 0);
    } else if (pool) await pool.end();
  }
})().catch((e) => {
  console.error(e.name, e.message);
  process.exitCode = 1;
});
