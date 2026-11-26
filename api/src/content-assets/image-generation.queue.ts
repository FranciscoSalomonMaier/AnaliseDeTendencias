import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ImageSettings } from './image-settings';

@Injectable()
export class ImageGenerationQueue {
  private active = 0;
  private stopping = false;
  private readonly running = new Set<Promise<void>>();
  get busy() {
    return this.active + this.jobs.length > 0;
  }
  async shutdown() {
    this.stopping = true;
    this.jobs = [];
    await Promise.allSettled([...this.running]);
  }
  private jobs: Array<() => Promise<void>> = [];
  private readonly logger = new Logger(ImageGenerationQueue.name);
  constructor(private readonly settings: ImageSettings) {}
  ensureCapacity(count: number) {
    if (this.stopping)
      throw new ServiceUnavailableException('Fila de imagens encerrando.');
    if (this.active + this.jobs.length + count > this.settings.maxQueued)
      throw new ServiceUnavailableException(
        'Fila de imagens cheia. Aguarde e tente novamente.',
      );
  }
  enqueue(job: () => Promise<void>) {
    if (this.stopping)
      throw new ServiceUnavailableException('Fila de imagens encerrando.');
    this.jobs.push(job);
    this.drain();
  }
  private drain() {
    while (
      !this.stopping &&
      this.active < this.settings.concurrency &&
      this.jobs.length
    ) {
      const job = this.jobs.shift()!;
      this.active++;
      const work = job()
        .catch(() =>
          this.logger.error(
            'Falha ao persistir o resultado de uma geração de imagem.',
          ),
        )
        .finally(() => {
          this.running.delete(work);
          this.active--;
          this.drain();
        });
      this.running.add(work);
    }
  }
}
