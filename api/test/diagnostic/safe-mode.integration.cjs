// Isolated PostgreSQL only. Never reads .env, boots AppModule, or accepts a project DB.
const assert = require('node:assert/strict');
const path = require('node:path');
const url = new URL(process.env.DIAGNOSTIC_TEST_DATABASE_URL || 'missing:');
if (
  !['127.0.0.1', 'localhost'].includes(url.hostname) ||
  url.pathname !== '/diagnostic_fixture' ||
  !url.port ||
  url.port === '5433'
)
  throw Error('ISOLATED_DIAGNOSTIC_DATABASE_REQUIRED');
process.env.API_DIAGNOSTIC_MODE = 'true';
process.env.NODE_ENV = 'test';
const root = path.resolve(__dirname, '../..');
const { PostgresDatabaseService } = require(
  root + '/dist/src/database/postgres-database.service',
);
const { diagnosticWorkers } = require(
  root + '/dist/src/diagnostic/diagnostic-workers',
);
const { diagnosticSemantic } = require(
  root + '/dist/src/diagnostic/diagnostic-semantic',
);
const { DiagnosticControl } = require(
  root + '/dist/src/diagnostic/diagnostic.module',
);
const { guardedFetch } = require(
  root + '/dist/src/diagnostic/diagnostic-policy',
);
const db = new PostgresDatabaseService({
  get: (key) =>
    ({
      DATABASE_URL: url.toString(),
      API_DIAGNOSTIC_MODE: 'true',
      NODE_ENV: 'test',
    })[key],
});
const { createConnection } = require('node:net');
const { lstat, access } = require('node:fs/promises');
let networkAttempts = 0;
const previousFetch = globalThis.fetch;
globalThis.fetch = () => {
  networkAttempts++;
  throw Error('NO_HTTP_ALLOWED');
};
const control = new DiagnosticControl(db);
const call = (socketPath, command) =>
  new Promise((resolve, reject) => {
    const socket = createConnection(socketPath);
    let data = '';
    socket.setTimeout(60000, () =>
      socket.destroy(new Error('FIXTURE_TIMEOUT')),
    );
    socket.on('connect', () => socket.write(command + '\n'));
    socket.on('data', (chunk) => {
      data += chunk;
    });
    socket.on('end', () => {
      try {
        const response = JSON.parse(data);
        assert.equal(response.ok, true);
        resolve(response.result);
      } catch (error) {
        reject(error);
      }
    });
    socket.on('error', reject);
  });
(async () => {
  const watchdog = setTimeout(() => {
    console.error('FIXTURE_STALLED');
    process.exit(1);
  }, 120000);
  const report = { workers: [], semantic: [] };
  try {
    console.log('stage: read-only bootstrap');
    await db.onModuleInit();
    const tablesBefore = (
      await db.query(
        "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
      )
    ).rows;
    assert.deepEqual(tablesBefore, []); // ensures no bootstrap-created application schema
    assert.equal(
      (await db.query('SHOW default_transaction_read_only')).rows[0]
        .default_transaction_read_only,
      'on',
    );
    for (const worker of [false, true]) {
      const client = await db.acquireClient(
        worker ? 'diagnostic-proof' : undefined,
      );
      try {
        assert.equal(
          (await client.query('SHOW transaction_read_only')).rows[0]
            .transaction_read_only,
          'on',
        );
        await assert.rejects(
          client.query('CREATE TABLE diagnostic_write_must_fail (id int)'),
          (error) => error.code === '25006',
        );
      } finally {
        client.release();
      }
    }
    assert.throws(() => guardedFetch('https://invalid.test'), /bloqueada/);
    console.log('stage: private IPC');
    await control.onApplicationBootstrap();
    const directory = control.directory,
      socketPath = path.join(directory, 'control.sock');
    assert.equal((await lstat(directory)).mode & 0o777, 0o700);
    assert.equal((await lstat(socketPath)).mode & 0o777, 0o600);
    assert.equal(db.metrics().workers.busy, 0); // no automatic synthetic test
    for (const leaders of [4, 5]) {
      console.log('stage: workers', leaders);
      const result = await call(socketPath, 'workers' + leaders);
      assert.equal(result.completed, 6);
      assert.equal(result.maxWaiting, 0);
      assert.ok(result.maxBusy <= 6);
      assert.equal(result.after.workers.busy, 0);
      assert.equal(result.admission.active, 0);
      assert.deepEqual(result.admission.waiting, []);
      assert.equal(result.after.workers.timeouts, 0);
      report.workers.push({
        leaders,
        completed: result.completed,
        maxBusy: result.maxBusy,
        maxWaiting: result.maxWaiting,
        admission: result.admission,
        after: result.after,
      });
    }
    // Connection loss affects a test-owned idle lease only, not the server or other sessions.
    console.log('stage: reconnect');
    const lease = await db.acquireClient('diagnostic-reconnect');
    const pid = (await lease.query('SELECT pg_backend_pid() AS pid')).rows[0]
      .pid;
    await db.query('SELECT pg_terminate_backend($1)', [pid]);
    await new Promise((r) => setTimeout(r, 50));
    lease.release(true);
    assert.equal((await db.query('SELECT 1 AS ok')).rows[0].ok, 1);
    const newLease = await db.acquireClient('diagnostic-reconnect');
    assert.equal((await newLease.query('SELECT 1 AS ok')).rows[0].ok, 1);
    newLease.release();
    report.reconnection = true;
    const cancelled = new AbortController();
    cancelled.abort();
    await assert.rejects(
      diagnosticWorkers(db, 5, cancelled.signal),
      /CANCELLED/,
    );
    for (const count of [350, 757]) {
      console.log('stage: semantic', count);
      const result = await call(socketPath, 'semantic' + count);
      assert.equal(result.externalAttempts, 0);
      assert.equal(result.memberships, count);
      assert.ok(result.phases.length >= 9);
      report.semantic.push(result);
    }
    const pending = control.execute('semantic757');
    const caught = assert.rejects(pending, /CANCELLED/);
    await control.execute('cancel');
    await caught;
    report.cancellation = true;
    assert.deepEqual(
      (
        await db.query(
          "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
        )
      ).rows,
      tablesBefore,
    );
    const held = await db.query(
      "SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory'",
    );
    assert.equal(held.rows[0].n, 0);
    assert.equal(db.metrics().leases.length, 0);
    assert.equal(networkAttempts, 0);
    report.metrics = await call(socketPath, 'metrics');
    report.externalCalls = networkAttempts;
    report.tablesUnchanged = true;
    await control.onModuleDestroy();
    await assert.rejects(access(directory));
    report.privateSocketRemoved = true;
  } catch (error) {
    console.error('FIXTURE_FAILURE', error);
    throw error;
  } finally {
    console.log('stage: shutdown', JSON.stringify(db.metrics()));
    await control.onModuleDestroy();
    db.onModuleDestroy();
    await db.onApplicationShutdown();
    globalThis.fetch = previousFetch;
  }
  clearTimeout(watchdog);
  console.log(JSON.stringify(report));
})().catch((error) => {
  console.error(error.name, error.message);
  process.exitCode = 1;
});
