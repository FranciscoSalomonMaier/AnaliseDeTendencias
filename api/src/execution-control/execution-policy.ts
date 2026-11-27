import { AsyncLocalStorage } from 'node:async_hooks';
import { ForbiddenException } from '@nestjs/common';
import {
  diagnosticMode,
  diagnosticHttpAllowed,
} from '../diagnostic/diagnostic-policy';

type Env = Record<string, unknown>;
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
export function planningIsolation(env: Env = process.env) {
  const projectId = env.SHORT_PLANNING_ISOLATION_PROJECT_ID;
  const requestId = env.SHORT_PLANNING_ISOLATION_REQUEST_ID;
  if (!projectId && !requestId) return undefined;
  if (
    typeof projectId !== 'string' ||
    typeof requestId !== 'string' ||
    !uuid.test(projectId) ||
    !uuid.test(requestId)
  )
    throw Error(
      'SHORT_PLANNING_ISOLATION exige projectId e requestId UUID válidos.',
    );
  return { projectId, requestId };
}
const flags = {
  collection: 'YOUTUBE_COLLECTION_ENABLED',
  semantic: 'SEMANTIC_AUTO_PROCESSING_ENABLED',
  workers: 'BACKGROUND_WORKERS_ENABLED',
  recovery: 'BACKGROUND_JOB_RECOVERY_ENABLED',
  publication: 'YOUTUBE_PUBLICATION_WORKER_ENABLED',
} as const;
export function executionEnabled(
  kind: keyof typeof flags,
  env: Env = process.env,
) {
  if (diagnosticMode(env) || planningIsolation(env)) return false;
  const value = env[flags[kind]];
  if (value !== undefined && value !== 'true' && value !== 'false')
    throw Error(`${flags[kind]} exige true ou false.`);
  if (value === 'false') return false;
  // Pausing recovery also pauses auxiliary consumers: do not consume a queue without its safe initialization.
  return (
    !['workers', 'publication'].includes(kind) ||
    env.BACKGROUND_JOB_RECOVERY_ENABLED !== 'false'
  );
}
export function executionSummary(env: Env = process.env) {
  const isolation = planningIsolation(env);
  for (const name of Object.values(flags))
    if (
      env[name] !== undefined &&
      env[name] !== 'true' &&
      env[name] !== 'false'
    )
      throw Error(`${name} exige true ou false.`);
  return {
    event: 'execution-controls',
    ...Object.fromEntries(
      Object.keys(flags).map((k) => [
        k,
        executionEnabled(k as keyof typeof flags, env),
      ]),
    ),
    diagnostic: diagnosticMode(env),
    isolation: isolation ?? null,
    planningCallBudget: isolation ? 1 : null,
  };
}
export function assertIsolatedJob(
  projectId: string,
  input: {
    kind?: unknown;
    requestId?: unknown;
    semantic?: unknown;
    engine?: unknown;
  },
) {
  const scope = planningIsolation();
  if (!scope) return;
  if (
    diagnosticMode() ||
    projectId !== scope.projectId ||
    input.requestId !== scope.requestId ||
    input.kind !== 'PLAN' ||
    input.semantic === true ||
    (input.engine !== undefined && input.engine !== 'INTELLIGENT')
  )
    throw new ForbiddenException('ISOLATED_PLANNING_JOB_DENIED');
}
export function isolationHttpAllowed(method: string, path: string) {
  const scope = planningIsolation();
  return (
    !scope ||
    diagnosticHttpAllowed(method, path) ||
    (method === 'POST' && path === `/shorts/${scope.projectId}/jobs`)
  );
}
interface Permit {
  projectId: string;
  requestId: string;
  model: string;
  active: boolean;
  reserved: boolean;
  sent: boolean;
}
const scopes = new AsyncLocalStorage<Permit>();
let spent = false;
export async function withPlanningAuthorization<T>(
  projectId: string,
  requestId: string,
  model: string,
  work: () => Promise<T>,
) {
  if (!planningIsolation()) return work();
  assertIsolatedJob(projectId, {
    kind: 'PLAN',
    requestId,
    semantic: false,
    engine: 'INTELLIGENT',
  });
  const permit: Permit = {
    projectId,
    requestId,
    model,
    active: true,
    reserved: false,
    sent: false,
  };
  return scopes.run(permit, async () => {
    try {
      return await work();
    } finally {
      permit.active = false;
    }
  });
}
export function reservePlanningProviderRequest(request: {
  model: string;
  schemaName: string;
  disableRetries?: boolean;
  images?: unknown[];
}) {
  if (!planningIsolation()) return;
  const permit = scopes.getStore();
  if (
    diagnosticMode() ||
    !permit?.active ||
    permit.model !== request.model ||
    request.schemaName !== 'short_editorial_plan_v1' ||
    request.disableRetries !== true ||
    request.images?.length ||
    spent ||
    permit.reserved
  )
    throw new ForbiddenException(
      'ISOLATED_PLANNING_CALL_DENIED_OR_BUDGET_EXHAUSTED',
    );
  spent = true;
  permit.reserved = true; // No refund, including failure/timeout before a response.
}
export function assertAuxiliaryExternalAllowed() {
  if (planningIsolation())
    throw new ForbiddenException('ISOLATED_PLANNING_AUXILIARY_CALL_DENIED');
}
export function authorizeIsolatedTransport(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
) {
  if (!planningIsolation()) return;
  const permit = scopes.getStore();
  const url = new URL(
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url,
  );
  const method =
    init?.method ??
    (typeof input === 'object' && 'method' in input ? input.method : 'GET');
  if (
    !permit?.active ||
    !permit.reserved ||
    permit.sent ||
    url.href !== 'https://api.openai.com/v1/responses' ||
    method !== 'POST'
  )
    throw new ForbiddenException('ISOLATED_PLANNING_TRANSPORT_DENIED');
  permit.sent = true; // Physical request fence: even an accidental SDK retry cannot cross it.
}
