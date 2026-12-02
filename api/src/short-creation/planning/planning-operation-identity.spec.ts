import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RejectedPlanStore } from './planning-rejections';
import { replayRejectedPlan } from './planning-replay';
import { z } from 'zod';
import {
  compileOperationIdentity,
  compileLegacyOperationIdentity,
  operationGroups,
} from './planning-operation-identity';
import {
  planningProviderDraftSchemaForContext,
  normalizeProviderResponse,
} from './planning-model.schema';
import {
  fixturePlan,
  fixtureInput,
  fixtureCapabilities,
  fixtureProviderDraftResponse,
  op,
} from './planning.fixtures';
import { buildPlanningContext } from './planning-context';
import { validatePlanningResponse } from './planning-validator';
import { diagnoseOperationIdentity } from './planning-identity-diagnostics';
import { EditorialPlanningService } from './planning.service';
import { LlmPlanningAdapter } from './planning-ai.adapter';
const authority = {
  authorizedAssetIds: new Set([
    'video1',
    'video2',
    'voice1',
    'music1',
    'effect1',
    'image1',
  ]),
  capabilities: fixtureCapabilities,
};
const context = (kind: Parameters<typeof fixtureInput>[0] = 'gameplay') =>
  buildPlanningContext(fixtureInput(kind), authority);
const draft = (kind: Parameters<typeof fixtureInput>[0] = 'gameplay') =>
  normalizeProviderResponse(
    fixtureProviderDraftResponse(fixturePlan(kind)),
  ) as any;
describe('Backend-owned operation identity, no network', () => {
  test.each([
    'ranking',
    'narrated',
    'gameplay',
    'horror',
    'insufficient',
  ] as const)(
    'strict wire/parser/compiler/domain accepted fixture %s',
    async (kind) => {
      const c = context(kind),
        wire = fixtureProviderDraftResponse(fixturePlan(kind));
      const schema = planningProviderDraftSchemaForContext(c);
      const p = compileOperationIdentity(
        normalizeProviderResponse(schema.parse(wire)),
      );
      expect(
        validatePlanningResponse(p, c).diagnostics.filter(
          (d) => d.level === 'ERROR',
        ),
      ).toEqual([]);
      const provider = {
        generateStructuredOutput: jest.fn().mockResolvedValue({ data: wire }),
      };
      const r = await new EditorialPlanningService(
        new LlmPlanningAdapter(provider as never, 'fixture', {
          allowPaidPlanning: true,
        }),
        authority,
      ).plan(fixtureInput(kind));
      expect(r.ok).toBe(true);
      expect(provider.generateStructuredOutput).toHaveBeenCalledTimes(1);
      expect(operationGroups.flatMap((g) => p[g].map((o) => o.id))).toEqual(
        expect.arrayContaining(['visual_001']),
      );
    },
  );
  test('multiple CUT and ORIGINAL_AUDIO instances compile and validate without merging their identities', () => {
    const p = fixturePlan();
    p.clips.push({ clipId: 'clip2', sourceId: 'video1' });
    p.visualOperations = [
      op('first', 'CUT', {
        scope: 'SOURCE_INTERVAL',
        sourceId: 'clip1',
        start: 0,
        end: 3,
      }),
      op('second', 'CUT', {
        scope: 'SOURCE_INTERVAL',
        sourceId: 'clip2',
        start: 3,
        end: 6,
      }),
      op('join', 'CONCAT', {
        scope: 'COMPOSITION',
        clipIds: ['clip1', 'clip2'],
      }),
    ];
    p.audioOperations = [
      op(
        'sound1',
        'ORIGINAL_AUDIO',
        { scope: 'COMPOSITION', clipId: 'track1' },
        {
          clipId: 'a1',
          sourceId: 'video1',
          sourceStart: 0,
          sourceEnd: 3,
          timelineStart: 0,
          timelineEnd: 3,
        },
      ),
      op(
        'sound2',
        'ORIGINAL_AUDIO',
        { scope: 'COMPOSITION', clipId: 'track2' },
        {
          clipId: 'a2',
          sourceId: 'video1',
          sourceStart: 3,
          sourceEnd: 6,
          timelineStart: 3,
          timelineEnd: 6,
        },
      ),
    ];
    const d = normalizeProviderResponse(fixtureProviderDraftResponse(p));
    const result = compileOperationIdentity(d);
    expect(result.visualOperations.map((o) => o.id)).toEqual([
      'visual_001',
      'visual_002',
      'visual_003',
    ]);
    expect(result.audioOperations.map((o) => o.id)).toEqual([
      'audio_001',
      'audio_002',
    ]);
    expect(
      validatePlanningResponse(result, context()).diagnostics.filter(
        (d) => d.level === 'ERROR',
      ),
    ).toEqual([]);
  });
  test('same resource multiple times; globally unique categories; order and parameters preserved', () => {
    const d = draft();
    d.visualOperations.push(structuredClone(d.visualOperations[0]));
    d.graphicOperations = [{ ...structuredClone(d.visualOperations[0]) }];
    const before = JSON.stringify(d),
      p = compileOperationIdentity(d);
    expect(p.visualOperations.map((o) => o.id)).toEqual([
      'visual_001',
      'visual_002',
    ]);
    expect(p.graphicOperations[0].id).toBe('graphic_001');
    for (const g of operationGroups)
      expect(p[g].map(({ id, ...o }) => o)).toEqual(d[g]);
    expect(JSON.stringify(d)).toBe(before);
    expect(compileOperationIdentity(d)).toEqual(p);
    expect(compileOperationIdentity(p)).toEqual(p);
  });
  test('typed cross-category references resolve by position, never by resource/alias', () => {
    const d = draft('ranking');
    const p = compileOperationIdentity(d);
    expect(p.events[0].operationIds).toEqual(['graphic_002', 'audio_001']);
    expect(p.events[0].kind).toBe(d.events[0].kind);
    expect(p.clips).toEqual(d.clips);
    expect(p.ruleDecisions.map((d) => d.explanation)).toEqual(
      d.ruleDecisions.map((d: any) => d.explanation),
    );
  });
  test('nonexistent indexed reference rejected specifically', () => {
    const d = draft('ranking');
    d.events[0].operationRefs = [{ category: 'AUDIO', index: 63 }];
    expect(() => compileOperationIdentity(d)).toThrow(
      expect.objectContaining({ code: 'OPERATION_REFERENCE_INVALID' }),
    );
  });
  test.each([
    'bad category',
    'fraction',
    'negative',
    'string reference',
    'old id',
  ])('invalid wire %s', (kind) => {
    const d = fixtureProviderDraftResponse(fixturePlan('ranking')) as any;
    if (kind === 'old id') d.visualOperations[0].id = 'CUT';
    else
      d.events[0].operationRefs =
        kind === 'string reference'
          ? ['CUT']
          : [
              {
                category: kind === 'bad category' ? 'CUT' : 'VISUAL',
                index: kind === 'negative' ? -1 : kind === 'fraction' ? 0.5 : 0,
              },
            ];
    expect(
      planningProviderDraftSchemaForContext(context('ranking')).safeParse(d)
        .success,
    ).toBe(false);
  });
  test.each(['within', 'across'])(
    'legacy duplicated IDs %s categories remain rejected by production',
    (kind) => {
      const p = fixturePlan();
      if (kind === 'within')
        p.visualOperations.push(structuredClone(p.visualOperations[0]));
      else p.audioOperations[0].id = p.visualOperations[0].id;
      expect(() => compileOperationIdentity(p)).toThrow(
        expect.objectContaining({ code: 'DUPLICATE_REFERENCE' }),
      );
      expect(() => validatePlanningResponse(p, context())).toThrow(
        expect.objectContaining({ code: 'DUPLICATE_REFERENCE' }),
      );
    },
  );
  test('legacy ambiguity is rejected, not resolved by timing or wording', () => {
    const p = fixturePlan('ranking');
    p.visualOperations.push(structuredClone(p.visualOperations[0]));
    p.events[0].operationIds = ['cut1'];
    expect(() => compileLegacyOperationIdentity(p)).toThrow(
      expect.objectContaining({ code: 'OPERATION_REFERENCE_AMBIGUOUS' }),
    );
    p.events[0].operationIds = ['missing'];
    expect(() => compileLegacyOperationIdentity(p)).toThrow(
      expect.objectContaining({ code: 'OPERATION_REFERENCE_INVALID' }),
    );
  });
  test('legacy technical duplicates without ambiguous references can be investigated deterministically', () => {
    const p = fixturePlan();
    p.visualOperations.push(structuredClone(p.visualOperations[0]));
    const before = JSON.stringify(p),
      out = compileLegacyOperationIdentity(p);
    expect(out.visualOperations.map((o) => o.id)).toEqual([
      'visual_001',
      'visual_002',
    ]);
    expect(JSON.stringify(p)).toBe(before);
  });
  test('existing persisted plans keep their IDs and reference semantics', () => {
    const p = fixturePlan('ranking');
    expect(compileOperationIdentity(p)).toEqual(p);
  });
  test('global combined budget is still enforced after identity compilation', () => {
    const d = draft();
    d.visualOperations = Array.from({ length: 12 }, () =>
      structuredClone(d.visualOperations[0]),
    );
    d.graphicOperations = [structuredClone(d.visualOperations[0])];
    const p = compileOperationIdentity(d);
    expect(() => validatePlanningResponse(p, context())).toThrow();
    expect(
      JSON.stringify(diagnoseOperationIdentity(p, context()).diagnostics),
    ).toContain('LIMIT_EXCEEDED');
  });
  test('correct IDs cannot authorize an invalid timeline', () => {
    const d = draft();
    d.durationSeconds = 30;
    expect(() =>
      validatePlanningResponse(compileOperationIdentity(d), context()),
    ).toThrow();
  });
  test('correct IDs cannot authorize an invented ranking', () => {
    const d = draft('ranking');
    d.graphicOperations.find(
      (o: any) => o.usage.resourceId === 'RANKING_PANEL',
    ).usage.parameters.items[0].label = 'invented';
    expect(() =>
      validatePlanningResponse(compileOperationIdentity(d), context('ranking')),
    ).toThrow();
  });
  test('diagnostic mode reports independent failures and never returns or approves a repaired plan', () => {
    const p = fixturePlan('ranking');
    p.visualOperations.push(structuredClone(p.visualOperations[0]));
    p.events[0].operationIds = ['cut1'];
    p.graphicOperations.find(
      (o) => o.usage.resourceId === 'RANKING_PANEL',
    )!.usage.parameters.items[0].label = 'invented';
    const before = JSON.stringify(p),
      report = diagnoseOperationIdentity(p, context('ranking'));
    expect(report.approved).toBe(false);
    expect(report).not.toHaveProperty('plan');
    expect(report.safeLegacyIdentityCompilation).toBe(false);
    expect(report.ambiguousReferences).toHaveLength(1);
    expect(report.diagnostics.map((d) => d.code)).toEqual(
      expect.arrayContaining([
        'DUPLICATE_REFERENCE',
        'OPERATION_REFERENCE_AMBIGUOUS',
        'RANKING_INVALID',
      ]),
    );
    expect(JSON.stringify(p)).toBe(before);
  });
  test('rule decisions use the same typed mapping as events', () => {
    const d = draft('ranking');
    d.ruleDecisions[0].operationRefs = [
      { category: 'VISUAL', index: 0 },
      { category: 'GRAPHIC', index: 1 },
      { category: 'AUDIO', index: 0 },
    ];
    expect(compileOperationIdentity(d).ruleDecisions[0].operationIds).toEqual([
      'visual_001',
      'graphic_002',
      'audio_001',
    ]);
  });
  test.each([false, true])(
    'private synthetic replay accepts matching compilation and rejects drift: %s',
    async (drift) => {
      const directory = await mkdtemp(join(tmpdir(), 'operation-identity-'));
      try {
        const projectId = '11111111-1111-4111-8111-111111111111',
          jobId = '22222222-2222-4222-8222-222222222222';
        const input = fixtureInput();
        input.planningId = jobId;
        const source = fixturePlan();
        source.planningId = jobId;
        const wire = fixtureProviderDraftResponse(source);
        const plan = compileOperationIdentity(normalizeProviderResponse(wire));
        if (drift) plan.visualOperations[0].reason = 'Changed independently';
        const store = new RejectedPlanStore(directory, true);
        await store.save(projectId, jobId, {
          plan,
          providerResponse: wire,
          input,
          authority,
          diagnostics: [],
        });
        const replay = await replayRejectedPlan(store, projectId, jobId);
        expect(replay.valid).toBe(!drift);
        expect(replay.paidCalls).toBe(0);
        if (drift)
          expect(replay.firstFailure?.code).toBe('OPERATION_IDENTITY_MISMATCH');
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );
  test('SDK projection remains strict and omits operation IDs', () => {
    const json = z.toJSONSchema(
      planningProviderDraftSchemaForContext(context()),
      { io: 'input' },
    ) as any;
    expect(
      json.properties.visualOperations.items.properties.id,
    ).toBeUndefined();
    expect(
      json.properties.events.anyOf
        ? JSON.stringify(json.properties.events)
        : JSON.stringify(json),
    ).toContain('operationRefs');
    expect(json.properties.operationIdentityVersion.const).toBe(1);
  });
});
