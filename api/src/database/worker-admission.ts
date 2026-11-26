export const temporaryWorkers = new Set([
  'remix-analysis-worker',
  'remix-story-worker',
  'remix-assembly-worker',
  'remix-review-worker',
  'short-worker',
  'editing-plan-repository',
]);
export class WorkerAdmissionDeferred extends Error {
  constructor() {
    super('WORKER_ADMISSION_DEFERRED');
  }
}
interface Ticket {
  label: string;
  seen: number;
  signal?: AbortSignal;
  cancel: () => void;
}
// Process-local FIFO of consumer identities. Polls never wait for a permit or hold
// a DB connection while queued. Live polls renew their place; stopped polls expire.
export class WorkerAdmission {
  private active = new Set<string>();
  private queue: Ticket[] = [];
  private closed = false;
  private deferred = 0;
  private grants = 0;
  private maxWaitMs = 0;
  private enqueuedAt = new Map<string, number>();
  constructor(
    readonly capacity: number,
    private readonly staleMs = 5000,
    private readonly now = () => performance.now(),
  ) {
    if (!Number.isInteger(capacity) || capacity < 1)
      throw Error('INVALID_ADMISSION_CAPACITY');
  }
  private remove(ticket: Ticket) {
    this.queue = this.queue.filter((t) => t !== ticket);
    ticket.signal?.removeEventListener('abort', ticket.cancel);
    this.enqueuedAt.delete(ticket.label);
  }
  tryAcquire(label: string, signal?: AbortSignal): (() => void) | undefined {
    const now = this.now();
    for (const ticket of [...this.queue])
      if (ticket.signal?.aborted || now - ticket.seen > this.staleMs)
        this.remove(ticket);
    if (this.closed || signal?.aborted) {
      this.deferred++;
      return;
    }
    if (this.active.has(label)) throw Error('WORKER_ADMISSION_ALREADY_ACTIVE');
    let ticket = this.queue.find((t) => t.label === label);
    if (!ticket) {
      ticket = { label, seen: now, signal, cancel: () => this.remove(ticket!) };
      this.queue.push(ticket);
      this.enqueuedAt.set(label, now);
      signal?.addEventListener('abort', ticket.cancel, { once: true });
    }
    ticket.seen = now;
    if (this.active.size >= this.capacity || this.queue[0] !== ticket) {
      this.deferred++;
      return;
    }
    this.maxWaitMs = Math.max(
      this.maxWaitMs,
      now - this.enqueuedAt.get(label)!,
    );
    this.remove(ticket);
    this.active.add(label);
    this.grants++;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.active.delete(label);
      }
    };
  }
  close() {
    this.closed = true;
    for (const ticket of [...this.queue]) this.remove(ticket);
  }
  metrics() {
    return {
      capacity: this.capacity,
      active: this.active.size,
      waiting: this.queue.map((t) => t.label),
      deferred: this.deferred,
      grants: this.grants,
      maxWaitMs: Math.round(this.maxWaitMs),
      closed: this.closed,
    };
  }
}
