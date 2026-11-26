jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import { WorkerAdmissionDeferred } from './worker-admission';
import { RemixAnalysisWorker } from '../video-remix/remix-analysis.worker';
import { RemixStoryWorker } from '../video-remix/remix-story.worker';
import { RemixAssemblyWorker } from '../video-remix/remix-assembly.worker';
import { RemixReviewWorker } from '../video-remix/remix-review.worker';
import { ShortWorker } from '../short-creation/short.worker';
describe('Temporary consumer polling recovery', () => {
  it.each([
    RemixAnalysisWorker,
    RemixStoryWorker,
    RemixAssemblyWorker,
    RemixReviewWorker,
    ShortWorker,
  ])(
    '%p keeps polling after connection failure and capacity deferral',
    async (Type) => {
      jest.useFakeTimers();
      const worker: any = new (Type as any)(
        ...Array.from({ length: 6 }, () => ({})),
      );
      const work = jest
        .spyOn(worker, 'work')
        .mockRejectedValueOnce(Error('synthetic database unavailable'))
        .mockResolvedValue(undefined);
      const warn = jest
        .spyOn(worker.logger, 'warn')
        .mockImplementation(() => {});
      const flush = async () => {
        for (let i = 0; i < 8; i++) await Promise.resolve();
      };
      try {
        worker.onApplicationBootstrap();
        await flush();
        expect(work).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1500);
        await flush();
        expect(work).toHaveBeenCalledTimes(2);
        work.mockRejectedValueOnce(new WorkerAdmissionDeferred());
        jest.advanceTimersByTime(1500);
        await flush();
        expect(work).toHaveBeenCalledTimes(3);
        expect(warn).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1500);
        await flush();
        expect(work).toHaveBeenCalledTimes(4);
        await worker.onModuleDestroy();
        expect(worker.admissionStop.signal.aborted).toBe(true);
        jest.advanceTimersByTime(3000);
        await flush();
        expect(work).toHaveBeenCalledTimes(4);
      } finally {
        jest.useRealTimers();
      }
    },
  );
});
