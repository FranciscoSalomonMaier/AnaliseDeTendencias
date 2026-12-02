import { EditorialPlanningService } from './planning.service';
import {
  fixtureInput,
  fixturePlan,
  fixtureCapabilities,
} from './planning.fixtures';
import {
  hasActivePlanningAdapters,
  waitForPlanningAdapters,
} from './planning-telemetry';
import { ShortSettings } from '../short.settings';
jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
const authority = {
  authorizedAssetIds: new Set([
    'video1',
    'video2',
    'music1',
    'effect1',
    'voice1',
    'image1',
  ]),
  capabilities: fixtureCapabilities,
};
describe('Finite planning deadlines without paid calls', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  test.each([undefined, '45000', '120000', '180000', '300000'])(
    'settings %s',
    (value) => {
      expect(
        new ShortSettings({ get: () => value } as never)
          .intelligentPlanningTimeoutMs,
      ).toBe(Number(value ?? 45000));
    },
  );
  test.each(['', 'NaN', 'Infinity', '-1', '0', '999', '300001', '45000.1'])(
    'rejects configuration %s',
    (value) => {
      expect(
        () =>
          new ShortSettings({ get: () => value } as never)
            .intelligentPlanningTimeoutMs,
      ).toThrow();
    },
  );
  test.each([
    [20000, 45000, 'valid', true],
    [60000, 120000, 'valid', true],
    [181000, 180000, 'valid', false],
    [Infinity, 45000, 'valid', false],
    [60000, 180000, 'invalid', false],
    [60000, 180000, 'interrupted', false],
  ] as const)(
    'delay %s budget %s response %s',
    async (delay, budget, kind, ok) => {
      const generate = jest.fn(
        (_prompt, signal: AbortSignal) =>
          new Promise<any>((resolve, reject) => {
            const timer = Number.isFinite(delay)
              ? setTimeout(() => {
                  signal.removeEventListener('abort', abort);
                  if (kind === 'interrupted')
                    reject(Error('CONNECTION_INTERRUPTED'));
                  else
                    resolve({
                      data: kind === 'invalid' ? { bad: true } : fixturePlan(),
                    });
                }, delay)
              : undefined;
            function abort() {
              clearTimeout(timer);
              reject(Error('ABORTED'));
            }
            signal.addEventListener('abort', abort, { once: true });
          }),
      );
      const resultPromise = new EditorialPlanningService(
        { mode: 'AI', generate },
        authority,
        budget,
      ).plan(fixtureInput());
      await jest.advanceTimersByTimeAsync(0);
      await jest.advanceTimersByTimeAsync(Math.min(delay, budget) + 10);
      const result = await resultPromise;
      expect(result.ok).toBe(ok);
      if (!ok && delay > budget)
        expect(JSON.stringify(result)).toContain('PLANNING_TIMEOUT');
      expect(generate).toHaveBeenCalledTimes(1);
      expect(generate.mock.calls[0][2]).toMatchObject({ timeoutMs: budget });
      await waitForPlanningAdapters();
      expect(hasActivePlanningAdapters()).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
    },
  );
  test.each(['user cancel', 'shutdown'])(
    '%s aborts and waits for local settlement',
    async () => {
      const controller = new AbortController();
      const generate = jest.fn(
        (_p, signal: AbortSignal) =>
          new Promise<any>((_resolve, reject) =>
            signal.addEventListener('abort', () => reject(Error('ABORTED')), {
              once: true,
            }),
          ),
      );
      const pending = new EditorialPlanningService(
        { mode: 'AI', generate },
        authority,
        180000,
      ).plan(fixtureInput(), controller.signal);
      await jest.advanceTimersByTimeAsync(0);
      expect(hasActivePlanningAdapters()).toBe(true);
      controller.abort();
      await jest.advanceTimersByTimeAsync(0);
      expect((await pending).ok).toBe(false);
      await waitForPlanningAdapters();
      expect(hasActivePlanningAdapters()).toBe(false);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(jest.getTimerCount()).toBe(0);
    },
  );
});
