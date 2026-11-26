jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import { ShortService } from './short.service';
import { patchShortSchema } from './short.schema';
import { rankingSchema } from './planning/planning.schema';
import { fixtureInput } from './planning/planning.fixtures';
import { PlanningValidationError } from './planning/planning-diagnostics';
import { canonicalHash, intelligentDependencies } from './short-engine.schema';
describe('Existing ranking contract in the project, owner access and no automatic job', () => {
  test('project patch reuses exactly the existing stage9 ranking schema', () => {
    const ranking = fixtureInput('ranking').ranking!;
    expect(patchShortSchema.parse({ revision: 1, ranking }).ranking).toEqual(
      rankingSchema.parse(ranking),
    );
    expect(
      patchShortSchema.safeParse({
        revision: 1,
        ranking: { ...ranking, sourceIds: ['untrusted'] },
      }).success,
    ).toBe(false);
    expect(canonicalHash(intelligentDependencies({ ranking }))).not.toBe(
      canonicalHash(intelligentDependencies({})),
    );
  });
  test('read evidence checks project ownership before touching the engine or files', async () => {
    const engine = { rankingEvidence: jest.fn() },
      service = new ShortService(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        engine as never,
      );
    jest.spyOn(service, 'project').mockRejectedValue(Error('not owner'));
    await expect(service.rankingEvidence('id')).rejects.toThrow('not owner');
    expect(engine.rankingEvidence.mock.calls.length).toBe(0);
  });
  test('cache absence is actionable HTTP failure and never enqueues a job', async () => {
    const engine = {
      rankingEvidence: jest.fn(async () => {
        throw new PlanningValidationError(
          'CACHE_EVIDENCE_REQUIRED',
          'Não há evidência compatível em cache.',
        );
      }),
    };
    const service = new ShortService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      engine as never,
    );
    jest.spyOn(service, 'project').mockResolvedValue({
      id: 'p',
      status: 'DRAFT',
      data: { editingEngine: { version: 1, mode: 'INTELLIGENT' } },
    } as never);
    jest.spyOn(service, 'files').mockResolvedValue([]);
    const enqueue = jest.spyOn(service, 'enqueue');
    await expect(service.rankingEvidence('p')).rejects.toMatchObject({
      response: { code: 'CACHE_EVIDENCE_REQUIRED' },
    });
    expect(enqueue.mock.calls.length).toBe(0);
  });
  test('saving a ranking validates evidence and persists only through an explicit owner patch', async () => {
    const ranking = fixtureInput('ranking').ranking!,
      queries: any[] = [];
    const engine = { validateRanking: jest.fn(async () => {}) };
    const service = new ShortService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      engine as never,
    );
    const p = {
      id: 'p',
      revision: 1,
      status: 'FAILED',
      step: 6,
      data: {
        scriptApproved: true,
        editingEngine: { version: 1, mode: 'INTELLIGENT' },
        classification: {
          version: 1,
          videoType: 'TOP_X',
          videoTopic: 'HUMOR',
          editingStyle: 'DYNAMIC',
        },
      },
    };
    const client = {
      query: jest.fn(async (...args: any[]) => {
        queries.push(args);
        return { rows: [] };
      }),
    };
    jest
      .spyOn(service, 'locked')
      .mockImplementation(async (_id, work: any) => work(p, client));
    jest.spyOn(service, 'files').mockResolvedValue([]);
    jest.spyOn(service, 'cleanupData').mockResolvedValue(undefined);
    jest.spyOn(service, 'get').mockResolvedValue(p as never);
    const enqueue = jest.spyOn(service, 'enqueue');
    await service.patch('p', { revision: 1, ranking });
    expect(engine.validateRanking.mock.calls.length).toBe(1);
    expect(
      queries.find((q) => q[0].startsWith('UPDATE short_projects'))[1][1]
        .ranking,
    ).toEqual(ranking);
    expect(enqueue.mock.calls.length).toBe(0);
  });
});
