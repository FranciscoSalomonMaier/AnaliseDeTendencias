jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import { ShortWorker } from '../short.worker';
import { PlanningValidationError } from './planning-diagnostics';
import { EditorialPlanningService } from './planning.service';
import { fixtureInput, fixtureCapabilities } from './planning.fixtures';
import { planningEvent } from './planning-telemetry';
describe('Offline worker integration: no real database, network or job replay', () => {
  const setup = () => {
    const db = {
      query: jest.fn(async () => ({ rows: [{ status: 'RUNNING' }] })),
    };
    const dispose = jest.fn(async () => {}),
      calls = jest.fn(async () => {});
    const engine = { assertEnabled: jest.fn(), plan: jest.fn() };
    const service = { db, intelligent: engine, files: jest.fn(async () => []) };
    const worker = new ShortWorker(
      service as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const p = {
      id: '00000000-0000-4000-8000-000000000001',
      data: {},
      revision: 1,
    };
    const job = {
      id: '00000000-0000-4000-8000-000000000002',
      kind: 'PLAN',
      input: { semantic: true },
    };
    return { db, dispose, calls, engine, worker, p, job };
  };
  test('deterministic preflight diagnostics are persisted and never call a paid adapter', async () => {
    const s = setup();
    s.engine.plan.mockRejectedValue(
      new PlanningValidationError(
        'RANKING_EVIDENCE_REQUIRED',
        'Configure o ranking antes de consumir API.',
      ),
    );
    await expect(
      s.worker.executeIntelligent(
        s.job as never,
        s.p as never,
        new AbortController(),
        [],
        s.calls,
      ),
    ).rejects.toThrow('Configure o ranking');
    const persisted = s.db.query.mock.calls.find((c: any) =>
      c[0].includes("'{diagnostics}'"),
    ) as any;
    expect(JSON.parse(persisted[1][1])[0].code).toBe(
      'RANKING_EVIDENCE_REQUIRED',
    );
    expect(s.engine.plan.mock.calls.length).toBe(1);
    expect(s.calls.mock.calls.length).toBe(0);
  });
  test('model failure records metrics and terminal diagnostics once, preserving workspace cleanup', async () => {
    const s = setup();
    const input = fixtureInput('insufficient');
    let invoked = 0;
    s.engine.plan.mockImplementation(
      async (_p, _f, _id, signal, _sem, _consume, trace) => {
        const result = await new EditorialPlanningService(
          {
            mode: 'SIMULATED',
            generate: async () => {
              invoked++;
              return { data: { invalid: true } };
            },
          },
          {
            authorizedAssetIds: new Set([
              ...input.videos.map((v) => v.metadata.id),
              ...input.audios.map((a) => a.metadata.id),
            ]),
            capabilities: fixtureCapabilities,
          },
          50,
          trace,
        ).plan(input, signal);
        return { result, prepared: { dispose: s.dispose } };
      },
    );
    await expect(
      s.worker.executeIntelligent(
        s.job as never,
        s.p as never,
        new AbortController(),
        [],
        s.calls,
      ),
    ).rejects.toThrow();
    expect(invoked).toBe(1);
    expect(s.dispose.mock.calls.length).toBe(1);
    const metrics = s.db.query.mock.calls.filter((c: any) =>
      c[0].includes('planningMetrics'),
    );
    expect(metrics.length).toBeGreaterThan(3);
    expect(
      s.db.query.mock.calls.some((c: any) => c[0].includes("'{diagnostics}'")),
    ).toBe(true);
  });
  test('telemetry strips paths, secrets and malformed request identifiers', () => {
    const e = planningEvent('MODEL', 'FAILED', {
      requestId: 'SECRET /private/file',
      code: 'secret api-key',
      elapsedMs: NaN,
    });
    expect(e).not.toHaveProperty('requestId');
    expect(e).not.toHaveProperty('code');
    expect(e).not.toHaveProperty('elapsedMs');
  });
});
