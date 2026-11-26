jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import {
  cooperativeSort,
  cooperativeCentroid,
  cooperativeStringify,
} from './cooperative';
import { centroid } from './semantic-math';
import {
  consolidateTopics,
  consolidateTopicsCooperatively,
} from './topic-consolidation';
import { TopicEntitiesService } from './topic-entities.service';
import { entitiesForRun } from './semantic-run-cache';
describe('Semantic cooperative primitives', () => {
  it('preserves stable sort including ties', async () => {
    const v = Array.from({ length: 757 }, (_, i) => ({ id: i, score: i % 7 }));
    expect(await cooperativeSort(v, (a, b) => a.score - b.score)).toEqual(
      [...v].sort((a, b) => a.score - b.score),
    );
  });
  it('preserves centroid floating-point order exactly', async () => {
    const v = Array.from({ length: 350 }, (_, i) =>
      Array.from(
        { length: 128 },
        (_, j) => Math.sin(i * j) * 1e-9 + Math.cos(i + j),
      ),
    );
    expect(await cooperativeCentroid(v)).toEqual(centroid(v));
  });
  it('preserves bytes of persisted DTO JSON including dates, escaping and optional fields', async () => {
    const value = {
      missing: undefined,
      date: new Date('2026-11-22T00:00:00Z'),
      numbers: [0, -0, NaN, Infinity, 1e-8],
      text: 'Unicode ç \n " \\',
      nested: { '2': 2, '1': 1, a: [undefined, null] },
      cache: Array.from({ length: 350 }, (_, i) => ({
        id: i,
        vector: [Math.sin(i), Math.cos(i)],
      })),
    };
    expect(await cooperativeStringify(value)).toBe(JSON.stringify(value));
    const cyclic: any = {};
    cyclic.self = cyclic;
    await expect(cooperativeStringify(cyclic)).rejects.toThrow('circular');
  });
  it('preserves consolidation with run-local memoization', async () => {
    const entities = new TopicEntitiesService(),
      run = entitiesForRun(entities);
    const groups = Array.from({ length: 30 }, (_, i) => ({
      cluster: {
        members: [
          {
            video: {
              id: String(i),
              snippet: {
                title: 'GTA 5 gameplay',
                channelTitle: 'Fixture',
                publishedAt: '2026-01-01',
              },
            },
            vector: [1, (i % 2) * 0.1],
            sourceHash: String(i),
            entities: ['GTA 5'],
          },
        ],
        centroid: [1, (i % 2) * 0.1],
      },
      description: {
        name: 'GTA 5',
        primaryTopic: 'GTA 5',
        confidence: 1,
        source: 'entity' as const,
        entities: ['GTA 5'],
        keywords: ['GTA 5'],
      },
    }));
    expect(await consolidateTopicsCooperatively(groups, run)).toEqual(
      consolidateTopics(groups, entities),
    );
    expect(run.primary(groups[0].cluster.members[0].video)).toBe(
      run.primary(groups[0].cluster.members[0].video),
    );
    expect(entitiesForRun(entities)).not.toBe(run);
  });
});
