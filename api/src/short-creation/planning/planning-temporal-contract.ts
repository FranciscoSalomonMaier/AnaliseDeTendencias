import {
  RESOURCE_FPS,
  toFrames,
  toSeconds,
} from '../resources/editing-resource.duration';
import { editingResourceRegistry } from '../resources/editing-resource.registry';
import type { PlanningContext } from './planning-context';
import type { PlanningInput } from './planning.schema';

/** Same input quantization and output clock as compileResourceComposition. No edits
 * to metadata, grants or creative selections. Intersections only describe limits. */
export function executableVideoClock(video: PlanningInput['videos'][number]) {
  const frames = toFrames(video.metadata.duration);
  const duration = toSeconds(frames);
  return {
    sourceId: video.metadata.id,
    originalSeconds: video.metadata.duration,
    executableSeconds: duration,
    frames,
    fps: RESOURCE_FPS,
    sourceFps: video.metadata.fps,
    selectionLimits: video.usableIntervals.flatMap((i) => {
      const end = Math.min(i.end, duration);
      return end > i.start ? [{ start: i.start, end }] : [];
    }),
  };
}

/** Complete resource map derived from the registry; seconds are preserved for
 * legacy plans and sound. These are contracts, not a second duration compiler. */
export function temporalResourceContracts() {
  return editingResourceRegistry.map((r) => ({
    id: r.id,
    clock:
      r.category === 'AUDIO'
        ? 'AUDIO_SOURCE_AND_COMPOSITION'
        : r.category === 'TEXT_AND_GRAPHICS'
          ? 'FINAL_COMPOSITION'
          : r.id === 'CUT'
            ? 'ORIGINAL_SOURCE_WITH_EXECUTABLE_LIMIT'
            : [
                  'CONCAT',
                  'HARD_CUT',
                  'CROSSFADE',
                  'ZOOM_TRANSITION',
                  'SLIDE_TRANSITION',
                ].includes(r.id)
              ? 'CURRENT_INPUT_CLIPS'
              : 'CURRENT_PROCESSED_CLIP',
    unit: 'SECONDS',
    quantization:
      r.category === 'AUDIO'
        ? '48000_HZ_SAMPLES'
        : r.category === 'TEXT_AND_GRAPHICS'
          ? 'SECONDS_EVALUATED_AT_30_FPS'
          : '30_FPS_NEAREST_FRAME',
    scopes: r.scopes,
    changesDuration: r.changesDuration,
    endpoints:
      'start inclusive, end exclusive; positive interval; within current clock',
  }));
}

export function temporalPlanningContract(input: PlanningInput) {
  return {
    sources: input.videos.map(executableVideoClock),
    rules: {
      visualFps: RESOURCE_FPS,
      interval:
        'Seconds, [start,end). CUT must fit both authorized original interval and executable input. Effects use current processed clip, never original offsets. CONCAT consumes inputs in specified order; backend derives frames, duration and spans. Transitions subtract overlap. No automatic padding, loop, speed change or freeze.',
      graphics:
        'Final composition seconds. End <= compiled duration, not merely requested duration. No extension of composition by graphics.',
      audio:
        'Source seconds and final composition seconds at 48000 Hz. ORIGINAL_AUDIO must follow compiled PLAY/FREEZE spans, including source interval, rate and timeline offset.',
      evidence:
        'Ranking requires at least one complete PLAY observation per item, not a partial overlap or FREEZE. OBSERVED event must occur while that source observation is visible. SATISFIED is a claim, not proof.',
    },
    requiredEvidence:
      input.ranking?.items.map((item) => ({
        position: item.position,
        coverage: 'AT_LEAST_ONE_COMPLETE_PLAY_OBSERVATION',
        alternatives: item.observationIds.map((id) => {
          const o = input.observations.find((o) => o.id === id);
          return o
            ? { id: o.id, sourceId: o.sourceId, interval: o.interval }
            : { id };
        }),
      })) ?? [],
  };
}

export type TemporalFeasibility = {
  status: 'VIABLE' | 'INFEASIBLE' | 'CONDITIONAL';
  code: string;
  availableFrames: number;
  targetFrames: number;
};
/** Conservative proof only. Creative extension/reuse is never assumed allowed.
 * With such choices unresolved the result is CONDITIONAL, not a false rejection.
 * VIABLE here is a duration witness, never an approved editorial plan. */
export function temporalFeasibility(
  context: PlanningContext,
): TemporalFeasibility {
  const clocks = context.input.videos.map(executableVideoClock);
  const targetFrames = toFrames(context.input.target.durationSeconds);
  const availableFrames = clocks.reduce(
    (n, c) =>
      n +
      c.selectionLimits.reduce(
        (n, i) => n + Math.max(0, toFrames(i.end) - toFrames(i.start)),
        0,
      ),
    0,
  );
  const result = (status: TemporalFeasibility['status'], code: string) => ({
    status,
    code,
    availableFrames,
    targetFrames,
  });
  if (targetFrames > 2700)
    return result('INFEASIBLE', 'TARGET_EXCEEDS_EXECUTOR_DURATION');
  if (!availableFrames)
    return result('INFEASIBLE', 'NO_EXECUTABLE_VIDEO_FRAMES');
  // A required observation outside the executable source cannot be restored by
  // slowing/repeating/freezing: those operations cannot invent source frames.
  for (const item of context.input.ranking?.items ?? []) {
    if (
      !item.observationIds.some((id) => {
        const o = context.input.observations.find((o) => o.id === id);
        const c = clocks.find((c) => c.sourceId === o?.sourceId);
        return (
          o &&
          c &&
          c.selectionLimits.some(
            (i) => o.interval.start >= i.start && o.interval.end <= i.end,
          )
        );
      })
    )
      return result(
        'INFEASIBLE',
        'REQUIRED_EVIDENCE_OUTSIDE_EXECUTABLE_SOURCE',
      );
  }
  // A single continuous authorized interval witnesses duration, only when no
  // required evidence/narration/combination decision remains to be proved.
  if (
    !context.input.ranking &&
    context.input.narration.mode === 'WITHOUT_NARRATION' &&
    clocks.some((c) =>
      c.selectionLimits.some(
        (i) => toFrames(i.end) - toFrames(i.start) >= targetFrames,
      ),
    )
  )
    return result('VIABLE', 'CONTINUOUS_SELECTION_DURATION_WITNESS');
  return result(
    'CONDITIONAL',
    availableFrames < targetFrames
      ? 'DURATION_REQUIRES_EXPLICIT_AUTHORIZED_EXTENSION_OR_REUSE'
      : 'EDITORIAL_TIMELINE_DECISIONS_REQUIRED',
  );
}
