import {
  fixtureInput,
  fixturePlan,
  fixtureCapabilities,
  fixtureProviderResponse,
  op,
} from './planning.fixtures';
import { buildPlanningContext } from './planning-context';
import { validatePlanningResponse } from './planning-validator';
import {
  planningProviderSchemaForContext,
  normalizeProviderResponse,
} from './planning-model.schema';
import { planningLimits } from './planning.schema';
import { diagnosticFromError } from './planning-diagnostics';
import { compileExecutionVisual } from '../execution/execution-compiler';
import { buildPlanningPrompt } from './planning-prompt';
import { RESOURCE_COMPOSITION_MAX_OPERATIONS } from '../resources/editing-resource.schema';
function threeSources(audio = true, extraFits = 0) {
  const input = fixtureInput('ranking');
  input.target.durationSeconds = 30;
  input.audios = [];
  const source = input.videos[0];
  input.videos = [1, 2, 3].map((i) => ({
    ...structuredClone(source),
    metadata: { ...source.metadata, id: `video${i}` },
    audio: { ...source.audio!, id: `video${i}` },
    usableIntervals: [{ start: 0, end: 12 }],
  }));
  input.observations = [1, 2, 3].map((i) => ({
    id: `ob${i}`,
    sourceId: `video${i}`,
    interval: { start: 0, end: 10 },
    origin: 'USER' as const,
    description: `Acontecimento autorizado ${i}.`,
    confidence: 1,
  }));
  input.ranking = {
    criterion: 'Ordem editorial subjetiva: seleção de momentos.',
    items: [1, 2, 3].map((i) => ({
      position: i,
      label: `Item ${i}`,
      observationIds: [`ob${i}`],
    })),
  };
  const plan = fixturePlan('ranking');
  plan.durationSeconds = 30;
  plan.clips = [1, 2, 3].map((i) => ({
    clipId: `clip${i}`,
    sourceId: `video${i}`,
  }));
  plan.visualOperations = [
    ...[1, 2, 3].map((i) =>
      op(`cut${i}`, 'CUT', {
        scope: 'SOURCE_INTERVAL',
        sourceId: `clip${i}`,
        start: 0,
        end: 10,
      }),
    ),
    op('concat', 'CONCAT', {
      scope: 'COMPOSITION',
      clipIds: ['clip3', 'clip2', 'clip1'],
    }),
    ...Array.from({ length: extraFits }, (_, i) =>
      op(`fit${i}`, 'FIT', { scope: 'COMPOSITION', clipId: 'clip3' }),
    ),
  ];
  for (const g of plan.graphicOperations) {
    g.usage.target = { scope: 'COMPOSITION', clipId: 'clip3' };
    if (g.usage.resourceId === 'RANKING_PANEL') {
      g.usage.parameters.items = input.ranking.items.map((i) => ({
        position: i.position,
        label: i.label,
      }));
      g.usage.parameters.end = 30;
    } else if (g.usage.resourceId === 'RANKING_REVEAL') {
      g.usage.parameters.reveals = [
        { position: 3, revealAt: 0 },
        { position: 2, revealAt: 10 },
        { position: 1, revealAt: 20 },
      ];
    } else {
      g.usage.parameters.text = input.ranking.criterion;
      g.usage.parameters.end = 30;
    }
  }
  plan.events = [];
  plan.audioOperations = audio
    ? [3, 2, 1].map((i, j) =>
        op(
          `audio${i}`,
          'ORIGINAL_AUDIO',
          { scope: 'COMPOSITION', clipId: `track${i}` },
          {
            clipId: `audio_clip${i}`,
            sourceId: `video${i}`,
            sourceStart: 0,
            sourceEnd: 10,
            timelineStart: j * 10,
            timelineEnd: (j + 1) * 10,
            rate: 1,
            repeat: 1,
            freeze: 'NONE',
            endBehavior: 'STOP',
          },
        ),
      )
    : [];
  const authority = {
    authorizedAssetIds: new Set(input.videos.map((v) => v.metadata.id)),
    capabilities: fixtureCapabilities,
  };
  const context = buildPlanningContext(input, authority);
  return { input, plan, authority, context };
}
function reject(change: (s: ReturnType<typeof threeSources>) => void) {
  const s = threeSources();
  change(s);
  try {
    const result = validatePlanningResponse(s.plan, s.context);
    return result.diagnostics.filter((d) => d.level === 'ERROR');
  } catch (e) {
    return [diagnosticFromError(e)];
  }
}
describe('AI contract, domain and executor compatibility without external calls', () => {
  test.each([true, false])(
    'three-source TOP_X/HUMOR/DYNAMIC complete plan, original audio=%s',
    (audio) => {
      const s = threeSources(audio),
        schema = planningProviderSchemaForContext(s.context);
      const parsed = normalizeProviderResponse(
        schema.parse(fixtureProviderResponse(s.plan)),
      );
      const valid = validatePlanningResponse(parsed, s.context);
      expect(valid.diagnostics.filter((d) => d.level === 'ERROR')).toEqual([]);
      expect(valid.visual.duration).toBe(30);
      expect(valid.audio.duration).toBe(30);
      expect(valid.visual.spans.map((s) => s.sourceId)).toEqual([
        'video3',
        'video2',
        'video1',
      ]);
      expect(
        compileExecutionVisual(valid.plan, s.input, fixtureCapabilities)
          .expectedDuration,
      ).toBe(30);
    },
  );
  test('12 combined accepted, 3 original audio tracks excluded from budget', () => {
    const s = threeSources(true, 5);
    expect(
      s.plan.visualOperations.length + s.plan.graphicOperations.length,
    ).toBe(12);
    const valid = validatePlanningResponse(s.plan, s.context);
    expect(valid.diagnostics.filter((d) => d.level === 'ERROR')).toEqual([]);
    expect(s.plan.audioOperations).toHaveLength(3);
    expect(
      compileExecutionVisual(valid.plan, s.input, fixtureCapabilities)
        .expectedDuration,
    ).toBe(30);
  });
  test('13 combined rejected with budget path and no repair', () => {
    const s = threeSources(true, 6),
      before = JSON.stringify(s.plan);
    let d;
    try {
      validatePlanningResponse(s.plan, s.context);
    } catch (e) {
      d = diagnosticFromError(e);
    }
    expect(d).toMatchObject({
      code: 'LIMIT_EXCEEDED',
      phase: 'BUDGET',
      path: 'visualOperations + graphicOperations',
    });
    expect(JSON.stringify(s.plan)).toBe(before);
  });
  test.each([
    [
      'file ID in CUT alias',
      (s: any) => {
        s.plan.visualOperations[0].usage.target.sourceId = 'video1';
      },
      'REFERENCE_INVALID',
    ],
    [
      'undeclared alias',
      (s: any) => {
        s.plan.visualOperations[0].usage.target.sourceId = 'clip_missing';
      },
      'REFERENCE_INVALID',
    ],
    [
      'CONCAT nonexistent input',
      (s: any) => {
        s.plan.visualOperations[3].usage.target.clipIds = [
          'clip3',
          'clip_missing',
        ];
      },
      'REFERENCE_INVALID',
    ],
    [
      'unauthorized cut interval',
      (s: any) => {
        s.plan.visualOperations[0].usage.target.end = 13;
      },
      'SOURCE_UNAUTHORIZED',
    ],
    [
      'timeline over target',
      (s: any) => {
        s.plan.visualOperations[0].usage.target.end = 11;
      },
      'DURATION_INVALID',
    ],
    [
      'audio over target',
      (s: any) => {
        s.plan.audioOperations[2].usage.parameters.timelineEnd = 31;
      },
      'AUDIO_SYNC_INVALID',
    ],
    [
      'unapproved text',
      (s: any) => {
        s.plan.graphicOperations[2].usage.parameters.text = 'Texto inventado';
      },
      'TEXT_EVIDENCE_INVALID',
    ],
    [
      'ranking label modified',
      (s: any) => {
        s.plan.graphicOperations[0].usage.parameters.items[0].label = 'Mudou';
      },
      'RANKING_INVALID',
    ],
  ])('%s remains rejected', (_name, change, code) =>
    expect(reject(change as any)[0].code).toBe(code),
  );
  test('criterion omission remains a hard editorial failure', () =>
    expect(
      reject((s) => {
        s.plan.graphicOperations = s.plan.graphicOperations.filter(
          (o) => o.id !== 'criterion',
        );
      }).some((d) => d.code === 'RANKING_CRITERION_NOT_PRESENTED'),
    ).toBe(true));
  test.each(['missing', 'unsatisfied'])(
    'COMEDIC_FABRICATION %s remains binding',
    (mode) => {
      expect(
        reject((s) => {
          if (mode === 'missing')
            s.plan.ruleDecisions = s.plan.ruleDecisions.filter(
              (d) => d.guidanceId !== 'COMEDIC_FABRICATION',
            );
          else
            s.plan.ruleDecisions.find(
              (d) => d.guidanceId === 'COMEDIC_FABRICATION',
            )!.status = 'UNSATISFIED';
        }).some((d) => d.code === 'HARD_RULE_UNSATISFIED'),
      ).toBe(true);
    },
  );
  test('contextual provider schema blocks real IDs as aliases, unknown sources, changed labels/text, overflow audio and NARRATION', () => {
    const s = threeSources(),
      schema = planningProviderSchemaForContext(s.context),
      original = fixtureProviderResponse(s.plan) as any;
    const variants = [
      (p: any) => (p.visualOperations[0].observationIds = ['unknown_evidence']),
      (p: any) => (p.visualOperations[0].usage.target.sourceId = 'video1'),
      (p: any) => (p.clips[0].sourceId = 'unknown_source'),
      (p: any) =>
        (p.graphicOperations[0].usage.parameters.items[0].label = 'other'),
      (p: any) => (p.graphicOperations[2].usage.parameters.text = 'other'),
      (p: any) => (p.audioOperations[2].usage.parameters.timelineEnd = 31),
      (p: any) => (p.audioOperations[0].usage.resourceId = 'NARRATION'),
    ];
    for (const change of variants) {
      const p = structuredClone(original);
      change(p);
      expect(schema.safeParse(p).success).toBe(false);
    }
  });
  test('prompt projects official budgets, clocks, exact texts and binding decisions', () => {
    const s = threeSources(),
      p = buildPlanningPrompt(s.context),
      json = JSON.parse(p.userPrompt);
    expect(planningLimits.combinedVisualGraphicOperations).toBe(
      RESOURCE_COMPOSITION_MAX_OPERATIONS,
    );
    expect(json.context.plannerContract.operationBudget.formula).toBe(
      'visualOperations.length + graphicOperations.length <= 12',
    );
    expect(p.systemPrompt).toContain('SATISFIED em uma proibição');
    expect(p.systemPrompt).toContain('COMEDIC_FABRICATION');
    expect(json.context.plannerContract.bindingDecisions).toContainEqual(
      expect.objectContaining({
        guidanceId: 'COMEDIC_FABRICATION',
        level: 'FORBIDDEN',
      }),
    );
    expect(p.systemPrompt).toContain('só depois');
    expect(
      json.context.knowledge.guidance.find(
        (r: any) => r.id === 'COMEDIC_FABRICATION',
      ).level,
    ).toBe('FORBIDDEN');
  });
});
