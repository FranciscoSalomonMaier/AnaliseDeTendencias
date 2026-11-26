import { TopicClusteringService } from '../topic-clustering.service';
import type { SemanticVideo } from './semantic-topic.interface';
const fixture = (count: number): SemanticVideo[] =>
  Array.from({ length: count }, (_, i) => ({
    video: { id: String(i).padStart(4, '0') },
    sourceHash: 'synthetic',
    entities: i % 2 ? ['GTA 5'] : ['Batman'],
    vector: Array.from(
      { length: 16 },
      (_, j) => Math.sin((i + 1) * (j + 1)) * 0.04 + (i % 4 === j % 4 ? 1 : 0),
    ),
  }));
describe('Semantic clustering cooperative scheduling (offline)', () => {
  const service = new TopicClusteringService();
  it.each([0, 1, 16, 80])(
    'preserves exact clusters, ordering and centroids for %i inputs',
    async (count) => {
      const input = fixture(count);
      expect(await service.groupSemanticallyCooperatively(input, 0.75)).toEqual(
        service.groupSemantically(input, 0.75),
      );
      expect(
        await service.groupSemanticallyCooperatively(
          [...input].reverse(),
          0.75,
        ),
      ).toEqual(service.groupSemantically(input, 0.75));
    },
  );
  it('allows I/O callbacks to run before a large grouping finishes', async () => {
    let completed = false;
    let servicedBeforeCompletion = false;
    const callback = new Promise<void>((resolve) =>
      setImmediate(() => {
        servicedBeforeCompletion = !completed;
        resolve();
      }),
    );
    const input = fixture(240);
    const result = await service.groupSemanticallyCooperatively(input, 0.75);
    completed = true;
    await callback;
    expect(result.flatMap((g) => g.members)).toHaveLength(240);
    expect(servicedBeforeCompletion).toBe(true);
  });
  it('preserves invalid-vector and threshold rejection', async () => {
    await expect(
      service.groupSemanticallyCooperatively(fixture(1), 0.1),
    ).rejects.toThrow('threshold');
    await expect(
      service.groupSemanticallyCooperatively(
        [{ ...fixture(1)[0], vector: [] }],
        0.75,
      ),
    ).rejects.toThrow('vectors');
  });
});
