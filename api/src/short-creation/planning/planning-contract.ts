import type { PlanningInput } from './planning.schema';
import { RESOURCE_COMPOSITION_MAX_OPERATIONS } from '../resources/editing-resource.schema';
/** A projection of existing inputs and contracts, never a second editorial rule system. */
export function planningContract(input: PlanningInput) {
  const exactTexts = [
    ...input.displayTexts.map((t) => ({ origin: 'USER', text: t.text })),
    ...Object.entries(input.script ?? {}).map(([field, text]) => ({
      origin: 'APPROVED_SCRIPT',
      field,
      text,
    })),
    ...input.observations.map((o) => ({
      origin: 'EVIDENCE',
      observationId: o.id,
      text: o.description,
    })),
    ...(input.ranking
      ? [{ origin: 'RANKING_CRITERION', text: input.ranking.criterion }]
      : []),
  ];
  return {
    operationBudget: {
      combinedVisualGraphic: RESOURCE_COMPOSITION_MAX_OPERATIONS,
      formula:
        'visualOperations.length + graphicOperations.length <= ' +
        RESOURCE_COMPOSITION_MAX_OPERATIONS,
      audioSeparate: true,
    },
    identifiers: {
      operationIdentity:
        'Backend owns operation IDs. Do not return operation.id. Use operationIdentityVersion=1; events and ruleDecisions use operationRefs [{category:VISUAL|GRAPHIC|AUDIO,index:zero-based position}]. Array order is authoritative. usage.resourceId remains the registered resource type. Never reference operations by resource name, clip alias or source ID. Prose is explanatory and is never parsed as a reference.',
      authorizedVideoIds: input.videos.map((v) => v.metadata.id),
      clipAliasCandidates: Array.from({ length: 8 }, (_, i) => `clip${i + 1}`),
      declaration:
        'Every used video alias must be declared in plan.clips, with its authorized sourceId. Multiple aliases may refer to one source for different CUT intervals.',
      cut: 'CUT.target.sourceId is a declared clip alias, not a file ID; start/end use original source time.',
      composition:
        'CONCAT and transitions consume their inputs and preserve their FIRST alias. Never use consumed aliases again. Graphics use the final surviving alias.',
      audio:
        'Audio parameters.sourceId is a real authorized audio/video ID. Audio target.clipId and parameters.clipId are logical track/clip IDs, not video aliases.',
    },
    timing: {
      durationSeconds: input.target.durationSeconds,
      fps: 30,
      audioSampleRate: 48000,
      rule: 'Compile original CUT intervals, speed, repetition and transition overlap before assigning final times. Match final duration exactly within frame tolerance. Original audio follows each transformed visual span; no independent loop, invented padding or silent truncation.',
    },
    text: {
      exactTexts,
      rankingLabels: input.ranking?.items ?? [],
      rule: 'Static text must equal one permitted text exactly. Ranking panel labels/positions/observation IDs must equal the supplied ranking; do not shorten, prefix or paraphrase labels. Ranking labels belong to the panel; they are not automatically authorized as arbitrary standalone text. New text needs explicit authorization outside planning.',
    },
  };
}
