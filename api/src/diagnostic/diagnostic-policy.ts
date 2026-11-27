import { ForbiddenException } from '@nestjs/common';

type Environment = Record<string, unknown>;
/** One policy for hooks, transports, HTTP and persistence. Exact opt-in only. */
export function diagnosticMode(env: Environment = process.env): boolean {
  const enabled = env.API_DIAGNOSTIC_MODE === 'true';
  if (enabled && String(env.NODE_ENV).trim().toLowerCase() === 'production')
    throw Error('API_DIAGNOSTIC_MODE não é permitido em produção.');
  return enabled;
}
export function assertNormalOperation() {
  if (diagnosticMode())
    throw new ForbiddenException('API_DIAGNOSTIC_MODE: operação bloqueada.');
}
/** All HTTP integrations, including SDK fetch, use this boundary. */
export const guardedFetch: typeof fetch = (...args) => {
  assertNormalOperation();
  const { authorizeIsolatedTransport, planningIsolation } =
    require('../execution-control/execution-policy') as typeof import('../execution-control/execution-policy');
  authorizeIsolatedTransport(args[0], args[1]);
  return globalThis.fetch(
    args[0],
    planningIsolation() ? { ...args[1], redirect: 'error' } : args[1],
  );
};
const uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}';
const safeRead = new RegExp(
  `^(?:/status|/shorts|/shorts/options|/shorts/${uuid})/?$`,
  'i',
);
export function diagnosticHttpAllowed(method: string, path: string) {
  return method === 'GET' && safeRead.test(path);
}
