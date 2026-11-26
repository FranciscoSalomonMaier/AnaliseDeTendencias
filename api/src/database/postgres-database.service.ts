import { diagnosticMode } from '../diagnostic/diagnostic-policy';
import {
  WorkerAdmission,
  WorkerAdmissionDeferred,
  temporaryWorkers,
} from './worker-admission';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  OnApplicationShutdown,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

@Injectable()
export class PostgresDatabaseService
  implements OnModuleInit, OnModuleDestroy, OnApplicationShutdown
{
  private readonly pool: Pool;
  private readonly workers: Pool;
  private readonly logger = new Logger(PostgresDatabaseService.name);
  private timer?: ReturnType<typeof setInterval>;
  private closing = false;
  private readonly admission: WorkerAdmission;
  private readonly eventLoopDelay = monitorEventLoopDelay({ resolution: 20 });
  private readonly leases = new Map<
    PoolClient,
    { label: string; since: number; lost: boolean }
  >();
  private readonly measurements = {
    queries: {
      acquisitions: 0,
      timeouts: 0,
      failures: 0,
      lastAcquireMs: 0,
      maxAcquireMs: 0,
    },
    workers: {
      acquisitions: 0,
      timeouts: 0,
      failures: 0,
      lastAcquireMs: 0,
      maxAcquireMs: 0,
    },
  };
  static readonly limits = {
    queries: 4,
    workers: 6,
    total: 10,
    acquireTimeoutMs: 5000,
  };

  constructor(configService: ConfigService) {
    const publicationConfigured = [
      'YOUTUBE_CLIENT_ID',
      'YOUTUBE_CLIENT_SECRET',
      'YOUTUBE_ENCRYPTION_KEY',
      'CONTENT_ACCESS_KEY',
    ].every((key) => Boolean(configService.get<string>(key)));
    this.admission = new WorkerAdmission(
      PostgresDatabaseService.limits.workers - (publicationConfigured ? 5 : 4),
    );
    const diagnostic = diagnosticMode({
      API_DIAGNOSTIC_MODE:
        configService.get('API_DIAGNOSTIC_MODE') ??
        process.env.API_DIAGNOSTIC_MODE,
      NODE_ENV: configService.get('NODE_ENV') ?? process.env.NODE_ENV,
    });
    let connectionString = configService.get<string>('DATABASE_URL');
    if (!connectionString) {
      throw new Error('DATABASE_URL não está configurada');
    }
    if (diagnostic) {
      // pg gives URL options precedence over the Pool config: replace them as well.
      const url = new URL(connectionString);
      url.searchParams.set('options', '-c default_transaction_read_only=on');
      connectionString = url.toString();
    }
    this.pool = new Pool({
      connectionString,
      ...(diagnostic ? { options: '-c default_transaction_read_only=on' } : {}),
      max: PostgresDatabaseService.limits.queries,
      connectionTimeoutMillis: PostgresDatabaseService.limits.acquireTimeoutMs,
      application_name: 'trends-api-queries',
    });
    this.workers = new Pool({
      connectionString,
      ...(diagnostic ? { options: '-c default_transaction_read_only=on' } : {}),
      max: PostgresDatabaseService.limits.workers,
      connectionTimeoutMillis: PostgresDatabaseService.limits.acquireTimeoutMs,
      application_name: 'trends-api-workers',
    });
    for (const [role, pool] of [
      ['queries', this.pool],
      ['workers', this.workers],
    ] as const)
      pool.on('error', () =>
        this.logger.warn(
          JSON.stringify({ event: 'postgres-pool-idle-error', role }),
        ),
      );
  }
  metrics() {
    const state = (pool: Pool, role: 'queries' | 'workers') => ({
      total: pool.totalCount,
      idle: pool.idleCount,
      busy: pool.totalCount - pool.idleCount,
      waiting: pool.waitingCount,
      ...this.measurements[role],
    });
    return {
      event: 'postgres-pools',
      admission: this.admission.metrics(),
      eventLoop: {
        maxDelayMs: Math.round(this.eventLoopDelay.max / 1e6),
        p99DelayMs: Math.round(this.eventLoopDelay.percentile(99) / 1e6),
      },
      queries: state(this.pool, 'queries'),
      workers: state(this.workers, 'workers'),
      leases: [...this.leases.values()].map((l) => ({
        label: l.label,
        ageMs: Math.round(performance.now() - l.since),
        lost: l.lost,
      })),
    };
  }
  workerClientAlive(client: PoolClient) {
    return this.leases.get(client)?.lost === false;
  }

  async onModuleInit(): Promise<void> {
    this.eventLoopDelay.enable();
    this.timer = setInterval(() => {
      this.logger.debug(JSON.stringify(this.metrics()));
      this.eventLoopDelay.reset();
    }, 30000);
    this.timer.unref();
    if (diagnosticMode()) {
      await this.query('SELECT 1');
      return;
    }
    await this.query(`
      CREATE TABLE IF NOT EXISTS ai_analyses (
        cache_key TEXT PRIMARY KEY,
        region_code CHAR(2) NOT NULL,
        fingerprint CHAR(64) NOT NULL,
        model TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'openai',
        usage JSONB NOT NULL DEFAULT '{"inputTokens":0,"outputTokens":0,"totalTokens":0}'::jsonb,
        generated_at TIMESTAMPTZ NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        last_accessed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        result JSONB NOT NULL
      )
    `);
    await this.query(`
      ALTER TABLE ai_analyses
      ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'openai',
      ADD COLUMN IF NOT EXISTS usage JSONB NOT NULL DEFAULT '{"inputTokens":0,"outputTokens":0,"totalTokens":0}'::jsonb
    `);
    await this.query(`
      CREATE INDEX IF NOT EXISTS ai_analyses_latest_idx
      ON ai_analyses (region_code, last_accessed_at DESC)
    `);
    await this.query(`
      CREATE TABLE IF NOT EXISTS content_generation_runs (
        generation_id UUID PRIMARY KEY,
        trend_id TEXT NOT NULL,
        region_code CHAR(2) NOT NULL,
        language TEXT NOT NULL,
        trend_snapshot JSONB NOT NULL,
        ideas JSONB NOT NULL,
        selected_idea JSONB,
        script JSONB,
        video_plan JSONB,
        production_approved BOOLEAN NOT NULL DEFAULT FALSE,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await this.query(`
      ALTER TABLE content_generation_runs
      ADD COLUMN IF NOT EXISTS production_approved BOOLEAN NOT NULL DEFAULT FALSE
    `);
    await this.query(`
      CREATE INDEX IF NOT EXISTS content_generation_runs_trend_idx
      ON content_generation_runs (trend_id, region_code, created_at DESC)
    `);
  }
  async withClient<T>(
    work: (client: PoolClient) => Promise<T>,
    workerLabel?: string,
    onLost?: () => void,
    signal?: AbortSignal,
  ): Promise<T> {
    let permit: (() => void) | undefined;
    if (workerLabel && temporaryWorkers.has(workerLabel)) {
      permit = this.admission.tryAcquire(workerLabel, signal);
      if (!permit) throw new WorkerAdmissionDeferred();
    }
    let client: PoolClient | undefined;
    try {
      client = await this.acquireClient(workerLabel, onLost);
      if (signal?.aborted) throw new WorkerAdmissionDeferred();
      return await work(client);
    } catch (error) {
      client?.release(true);
      throw error;
    } finally {
      client?.release();
      permit?.();
    }
  }

  async acquireClient(
    workerLabel?: string,
    onLost?: () => void,
  ): Promise<PoolClient> {
    if (this.closing) throw Error('DATABASE_SHUTTING_DOWN');
    const role = workerLabel ? 'workers' : 'queries',
      pool = workerLabel ? this.workers : this.pool;
    const start = performance.now(),
      m = this.measurements[role];
    let client: PoolClient;
    try {
      client = await pool.connect();
    } catch (error) {
      m.failures++;
      if (error instanceof Error && /timeout|timed out/i.test(error.message))
        m.timeouts++;
      this.logger.warn(
        JSON.stringify({
          ...this.metrics(),
          event: 'postgres-acquire-failed',
          role,
          elapsedMs: Math.round(performance.now() - start),
        }),
      );
      throw error;
    }
    m.acquisitions++;
    m.lastAcquireMs = performance.now() - start;
    m.maxAcquireMs = Math.max(m.maxAcquireMs, m.lastAcquireMs);
    if (this.closing) {
      client.release(true);
      throw Error('DATABASE_SHUTTING_DOWN');
    }
    const label =
      workerLabel && /^[a-z0-9:_-]{1,80}$/.test(workerLabel)
        ? workerLabel
        : 'query';
    const lease = { label, since: performance.now(), lost: false };
    this.leases.set(client, lease);
    let released = false;
    const release = client.release.bind(client);
    const lost = () => {
      lease.lost = true;
      try {
        onLost?.();
      } catch {
        this.logger.warn('Falha ao sinalizar perda de conexão do worker.');
      }
    };
    client.on('error', lost);
    client.release = (destroy?: boolean | Error) => {
      if (released) return;
      released = true;
      client.removeListener('error', lost);
      this.leases.delete(client);
      release(destroy || lease.lost);
    };
    return client;
  }

  async query<T extends QueryResultRow>(
    sql: string,
    values: unknown[] = [],
  ): Promise<QueryResult<T>> {
    const client = await this.acquireClient();
    try {
      return await client.query<T>(sql, values);
    } finally {
      client.release();
    }
  }
  onModuleDestroy() {
    this.admission.close();
    this.eventLoopDelay.disable();
    if (this.timer) clearInterval(this.timer);
  }
  async onApplicationShutdown() {
    this.admission.close();
    this.eventLoopDelay.disable();
    this.closing = true;
    if (this.timer) clearInterval(this.timer);
    await Promise.all([this.pool.end(), this.workers.end()]);
  }
}
