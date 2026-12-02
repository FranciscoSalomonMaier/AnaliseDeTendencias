import {
  planningResponseSchema,
  type PlanningDiagnostic,
} from './planning.schema';
import type { PlanningContext } from './planning-context';
import { validateVisualTimeline } from './planning-temporal';
import {
  validateGraphics,
  validateAudio,
  validateEvents,
  validateEditorial,
} from './planning-validator';
import { diagnoseOperationIdentity } from './planning-identity-diagnostics';
import { diagnosticFromError } from './planning-diagnostics';

/** Operator-only, read-only report. Independent checks use the SAME domain
 * validators. A blocked clock is never replaced by a guessed/repaired timeline. */
export function diagnosePlanningComposition(
  raw: unknown,
  context: PlanningContext,
) {
  const plan = planningResponseSchema.parse(raw);
  const base = diagnoseOperationIdentity(plan, context);
  const diagnostics: PlanningDiagnostic[] = [...base.diagnostics];
  const checks: Array<{
    phase: string;
    status: 'PASSED' | 'FAILED' | 'BLOCKED';
  }> = [];
  const add = (
    level: PlanningDiagnostic['level'],
    code: string,
    message: string,
    reference?: string,
  ) =>
    diagnostics.push({
      level,
      code,
      message,
      phase: 'EDITORIAL',
      ...(reference ? { reference } : {}),
    });
  function check<T>(phase: string, run: () => T): T | undefined {
    const start = diagnostics.length;
    try {
      const value = run();
      checks.push({
        phase,
        status: diagnostics.slice(start).some((d) => d.level === 'ERROR')
          ? 'FAILED'
          : 'PASSED',
      });
      return value;
    } catch (error) {
      diagnostics.push(diagnosticFromError(error, { phase }));
      checks.push({ phase, status: 'FAILED' });
    }
  }
  const visual = check('TIMELINE', () => validateVisualTimeline(plan, context));
  // Graphics require the final surviving alias; no guessed alias on compilation failure.
  if (visual) {
    check('GRAPHICS', () =>
      validateGraphics(plan, context, visual.outputClipId, add),
    );
    check('AUDIO', () => validateAudio(plan, context, visual.spans));
    check('EVENTS', () => validateEvents(plan, context, visual.spans));
    check('EDITORIAL', () =>
      validateEditorial(plan, context, visual.spans, add),
    );
  } else {
    for (const phase of ['GRAPHICS', 'AUDIO', 'EVENTS', 'EDITORIAL'])
      checks.push({ phase, status: 'BLOCKED' });
  }
  return {
    diagnosticOnly: true,
    approved: false,
    persisted: false,
    rendered: false,
    diagnostics,
    checks,
    blocked: checks.filter((c) => c.status === 'BLOCKED').map((c) => c.phase),
    independent: base,
  };
}
