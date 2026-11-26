jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import { WorkerAdmission, WorkerAdmissionDeferred } from './worker-admission';
import { EditingAnalysisWorker } from '../content-intelligent-editing/editing-analysis.worker';
describe('Local FIFO worker admission', () => {
  it.each([2, 1])(
    'serves six consumers without starvation with %i slots',
    (capacity) => {
      const a = new WorkerAdmission(capacity),
        names = ['analysis', 'story', 'assembly', 'review', 'short', 'editing'],
        granted: string[] = [];
      for (let round = 0; round < 6; round++) {
        const permits: Array<() => void> = [];
        for (const name of names) {
          const permit = a.tryAcquire(name);
          if (permit) {
            granted.push(name);
            permits.push(permit);
          }
        }
        expect(a.metrics().active).toBeLessThanOrEqual(capacity);
        permits.forEach((release) => {
          release();
          release();
        });
      }
      expect(granted.slice(0, 6)).toEqual(names);
      expect(new Set(granted)).toEqual(new Set(names));
      expect(a.metrics().active).toBe(0);
    },
  );
  it('removes cancelled and abandoned heads; live polls retain their position', () => {
    let now = 0;
    const a = new WorkerAdmission(1, 5000, () => now),
      stop = new AbortController();
    const release = a.tryAcquire('active')!;
    a.tryAcquire('cancelled', stop.signal);
    a.tryAcquire('abandoned');
    a.tryAcquire('live');
    stop.abort();
    now = 4000;
    a.tryAcquire('live');
    now = 6000;
    release();
    const permit = a.tryAcquire('live');
    expect(permit).toBeDefined();
    permit!();
    expect(a.metrics().waiting).toEqual([]);
  });
  it('closes pending admission and lets running callbacks release', () => {
    const a = new WorkerAdmission(1),
      release = a.tryAcquire('active')!;
    a.tryAcquire('waiting');
    a.close();
    expect(a.metrics().waiting).toEqual([]);
    expect(a.tryAcquire('other')).toBeUndefined();
    release();
    expect(a.metrics().active).toBe(0);
  });
  it('editing worker recovers after 60 seconds; capacity deferral does not set failure backoff', async () => {
    jest.useFakeTimers();
    const next = jest.fn().mockResolvedValue(null),
      repo = {
        next,
        worker: jest
          .fn()
          .mockRejectedValueOnce(Error('fixture unavailable'))
          .mockImplementation(async (fn) => fn({})),
      };
    const worker = new EditingAnalysisWorker(
      repo as any,
      { owner: 'fixture' } as any,
      {} as any,
      {} as any,
    );
    try {
      await worker.drain();
      jest.advanceTimersByTime(59999);
      await worker.drain();
      expect(repo.worker).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(1);
      await worker.drain();
      expect(next).toHaveBeenCalledTimes(1);
      repo.worker.mockRejectedValueOnce(new WorkerAdmissionDeferred());
      await worker.drain();
      await worker.drain();
      expect(next).toHaveBeenCalledTimes(2);
      await worker.onModuleDestroy();
    } finally {
      jest.useRealTimers();
    }
  });
});
