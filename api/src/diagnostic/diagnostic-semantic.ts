import type { ConfigService } from '@nestjs/config';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { SemanticTopicsProcessor } from '../../trends/semantic/semantic-topics.processor';
import { SemanticTopicsRepository } from '../../trends/semantic/semantic-topics.repository';
import { SemanticTextBuilder } from '../../trends/semantic/semantic-text.builder';
import { TopicEntitiesService } from '../../trends/semantic/topic-entities.service';
import { TopicClusteringService } from '../../trends/topic-clustering.service';
import { TopicNamingService } from '../../trends/semantic/topic-naming.service';
import { LlmProvider } from '../ai/llm.provider';
import { diagnosticMode } from './diagnostic-policy';

/** Uses the production processor, with isolated memory persistence and cached fixture embeddings. */
export async function diagnosticSemantic(
  count: 350 | 757,
  signal: AbortSignal,
) {
  if (!diagnosticMode() || ![350, 757].includes(count))
    throw Error('DIAGNOSTIC_ONLY');
  const check = () => {
    if (signal.aborted) throw Error('DIAGNOSTIC_CANCELLED');
  };
  const builder = new SemanticTextBuilder(),
    entities = new TopicEntitiesService();
  const videos = Array.from({ length: count }, (_, i) => ({
    id: `fixture-${i}`,
    snippet: {
      title: `GTA 5 synthetic gameplay ${i}`,
      description: 'Memory fixture only',
      channelTitle: 'Fixture',
      publishedAt: '2026-01-01',
      tags: [],
    },
  }));
  const cache: Array<{
    video_id: string;
    source_hash: string;
    vector: number[];
  }> = [];
  for (let i = 0; i < videos.length; i++) {
    check();
    cache.push({
      video_id: videos[i].id,
      source_hash: builder.build(videos[i]).hash,
      vector: Array.from({ length: 1536 }, (_, j) =>
        Math.sin((i + 1) * (j + 1)),
      ),
    });
    if (i % 8 === 0) await new Promise<void>((r) => setImmediate(r));
  }
  const phases: unknown[] = [];
  let publications = 0,
    memberships = 0,
    serializedBytes = 0,
    externalAttempts = 0;
  const forbidden = new Proxy(
    {},
    {
      get: () => () => {
        externalAttempts++;
        throw Error('EXTERNAL_CALL_FORBIDDEN');
      },
    },
  ) as LlmProvider;
  const config = { get: () => undefined } as unknown as ConfigService;
  const naming = new TopicNamingService(entities, forbidden, config);
  // Explicit deterministic fixture naming: no model and no fabricated provider response.
  naming.nameAmbiguous = async (pending) => ({
    names: new Map(
      pending.map(({ id, cluster }) => [id, naming.fallback(cluster)]),
    ),
    calls: 0,
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  });
  const memoryClient = {
    query: async (_sql: string, params?: unknown[]) => {
      check();
      if (params) serializedBytes += Buffer.byteLength(String(params[0]));
      return { rows: [] };
    },
  };
  const memoryRepository = {
    exclusive: async (fn: (client: unknown) => unknown) => {
      check();
      return fn(memoryClient);
    },
    regions: async () => ['FIXTURE'],
    videos: async () => videos,
    embeddings: async () => cache,
    existing: async () => [],
    record: async () => {},
    publish: async (client, region, model, topics, members) => {
      check();
      publications = topics.length;
      memberships = members.length;
      await SemanticTopicsRepository.prototype.publish.call(
        { logger: { debug: () => {} } },
        client,
        region,
        model,
        topics,
        members,
      );
    },
  };
  const processor = new SemanticTopicsProcessor(
    memoryRepository as unknown as SemanticTopicsRepository,
    builder,
    entities,
    new TopicClusteringService(),
    naming,
    forbidden,
    config,
  );
  const logger = {
    debug: (line: string) => {
      check();
      const entry = JSON.parse(line);
      if (entry.event === 'semantic-phase') phases.push(entry);
    },
    error: () => {
      throw Error('SYNTHETIC_PIPELINE_FAILED');
    },
  };
  Object.defineProperty(processor, 'logger', { value: logger });
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  histogram.enable();
  await new Promise((r) => setTimeout(r, 20));
  const begin = performance.now();
  try {
    const result = await processor.process();
    check();
    if (!result || externalAttempts || memberships !== count)
      throw Error('SYNTHETIC_PIPELINE_INCOMPLETE');
    await new Promise((r) => setTimeout(r, 20));
    return {
      videos: count,
      durationMs: Math.round(performance.now() - begin),
      phases,
      publications,
      memberships,
      serializedBytes,
      externalAttempts,
      eventLoop: {
        maxDelayMs: Math.round(histogram.max / 1e6),
        p99DelayMs: Math.round(histogram.percentile(99) / 1e6),
      },
    };
  } finally {
    histogram.disable();
  }
}
