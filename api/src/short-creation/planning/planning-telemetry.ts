export interface PlanningEvent {
  phase:
    | 'PREPARATION'
    | 'SEMANTIC_ANALYSIS'
    | 'VISUAL_REQUEST'
    | 'CACHE'
    | 'CONTEXT'
    | 'PREFLIGHT'
    | 'PROMPT'
    | 'MODEL'
    | 'REQUEST_PREPARATION'
    | 'TRANSPORT'
    | 'RESPONSE_HEADERS'
    | 'RESPONSE_FIRST_CHUNK'
    | 'RESPONSE_BODY'
    | 'PARSING'
    | 'VALIDATION'
    | 'PERSISTENCE'
    | 'CANCELLATION'
    | 'ADAPTER';
  state:
    | 'START'
    | 'END'
    | 'HIT'
    | 'MISS'
    | 'FAILED'
    | 'REQUESTED'
    | 'SETTLED'
    | 'PENDING';
  at: string;
  elapsedMs?: number;
  code?: string;
  requestId?: string;
  bytes?: number;
  usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
}
export type PlanningTrace = (event: PlanningEvent) => void | Promise<void>;
export const noPlanningTrace: PlanningTrace = () => {};
export function planningEvent(
  phase: PlanningEvent['phase'],
  state: PlanningEvent['state'],
  extra: Omit<Partial<PlanningEvent>, 'phase' | 'state' | 'at'> = {},
): PlanningEvent {
  const event: PlanningEvent = { phase, state, at: new Date().toISOString() };
  if (Number.isFinite(extra.elapsedMs) && extra.elapsedMs! >= 0)
    event.elapsedMs = extra.elapsedMs;
  if (Number.isSafeInteger(extra.bytes) && extra.bytes! >= 0)
    event.bytes = extra.bytes;
  if (extra.code && /^[A-Z0-9_]{1,80}$/.test(extra.code))
    event.code = extra.code;
  if (extra.requestId && /^req_[a-zA-Z0-9_-]{1,160}$/.test(extra.requestId))
    event.requestId = extra.requestId;
  if (
    extra.usage &&
    Object.values(extra.usage).every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    event.usage = {
      inputTokens: extra.usage.inputTokens,
      outputTokens: extra.usage.outputTokens,
      totalTokens: extra.usage.totalTokens,
    };
  return event;
}
// Real adapters remain tracked after a bounded cancellation acknowledgement wait.
// The worker retains its existing PostgreSQL lock until all local adapters settle.
const active = new Set<Promise<unknown>>();
export function trackPlanningAdapter<T>(operation: Promise<T>) {
  active.add(operation);
  void operation.then(
    () => active.delete(operation),
    () => active.delete(operation),
  );
}
export async function waitForPlanningAdapters() {
  while (active.size) await Promise.allSettled([...active]);
}
export function hasActivePlanningAdapters() {
  return active.size > 0;
}
