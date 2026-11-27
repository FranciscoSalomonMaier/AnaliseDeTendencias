import { z } from 'zod';
import {
  fixtureInput,
  fixtureCapabilities,
  fixturePlan,
  fixtureProviderResponse,
  op,
} from './planning.fixtures';
import { buildPlanningContext } from './planning-context';
import { buildPlanningPrompt } from './planning-prompt';
import {
  planningResourceInventory,
  eligibleParameterVariants,
} from './planning-eligibility';
import { planningWireContext } from './planning-wire-context';
import {
  planningModelSchemaForContext,
  planningProviderSchemaForContext,
} from './planning-model.schema';
import { editingResourceRegistry } from '../resources/editing-resource.registry';
import { validatePlanningResponse } from './planning-validator';
import { consolidateReferences } from '../short-editing.schema';
import { evidenceInstructions } from '../short-intelligent-evidence';
import { preflightPlanningContext } from './planning-preflight';
const make = (
  input = fixtureInput('ranking'),
  capabilities = fixtureCapabilities,
) =>
  buildPlanningContext(input, {
    authorizedAssetIds: new Set([
      ...input.videos.map((v) => v.metadata.id),
      ...input.audios.map((a) => a.metadata.id),
      ...input.images.map((i) => i.id),
    ]),
    capabilities,
  });
const entry = (c: ReturnType<typeof make>, id: string) =>
  planningResourceInventory(c).find((r) => r.id === id)!;
function schemas(c: ReturnType<typeof make>) {
  return JSON.stringify(
    z.toJSONSchema(planningProviderSchemaForContext(c), { io: 'input' }),
  );
}
function ids(c: ReturnType<typeof make>) {
  return planningWireContext(c).catalog.map((r) => r.id);
}

test('55 official contracts and all resolved guidance survive an immutable deterministic projection', () => {
  const c = make();
  const before = JSON.stringify(c);
  const first = planningWireContext(c);
  expect(planningWireContext(c)).toEqual(first);
  expect(JSON.stringify(c)).toBe(before);
  expect(editingResourceRegistry).toHaveLength(55);
  expect(c.knowledge.guidance).toHaveLength(63);
  expect(first.knowledge.guidance).toHaveLength(63);
  expect(first.input).toBe(c.input);
  expect(first.plannerContract).toBe(c.plannerContract);
  for (const projected of first.knowledge.guidance) {
    const { originRef, resourceBindings, ...body } = projected;
    expect({ ...body, origin: first.knowledge.profiles[originRef] }).toEqual(
      c.knowledge.guidance.find((r) => r.id === body.id),
    );
    expect(resourceBindings.flatMap((m) => m.resourceIds)).toEqual(
      c.knowledgeMapping
        .find((r) => r.guidanceId === body.id)!
        .resources.flatMap((m) => m.resources.map((r) => r.id)),
    );
  }
  expect(first.catalog.every((r) => !('parameters' in r))).toBe(true);
  for (const resource of first.catalog) {
    const original = editingResourceRegistry.find((r) => r.id === resource.id)!;
    const expanded = [
      ...resource.restrictions,
      ...resource.sharedRestrictionIds.map(
        (i) => first.resourceSemantics.sharedRestrictions[i],
      ),
    ];
    expect(expanded.sort()).toEqual([...original.restrictions].sort());
  }
  expect(first.catalog.some((r) => r.whenUse.length)).toBe(true);
  expect(
    first.catalog.every((r) =>
      r.whenAvoid.every((id) => c.knowledge.guidance.some((g) => g.id === id)),
    ),
  ).toBe(true);
  const p = buildPlanningPrompt(c);
  expect(p.context).toBe(c);
  expect(JSON.parse(p.userPrompt).context).toEqual(first);
});
test('TOP_X without narration excludes impossible resources but retains STATIC words, TEXT watermark, original audio and ranking', () => {
  const input = fixtureInput('ranking');
  input.audios = [];
  const c = make(input);
  for (const id of [
    'NARRATION',
    'CAPTIONS',
    'IMAGE_OVERLAY',
    'LOGO',
    'BACKGROUND_MUSIC',
    'SOUND_EFFECT',
  ]) {
    expect(entry(c, id).eligible).toBe(false);
    expect(ids(c)).not.toContain(id);
    expect(schemas(c)).not.toContain(`"const":"${id}"`);
  }
  for (const id of [
    'WORD_HIGHLIGHT',
    'WATERMARK',
    'ORIGINAL_AUDIO',
    'RANKING_PANEL',
    'RANKING_REVEAL',
    'DYNAMIC_ZOOM',
    'AUDIO_DUCKING',
  ])
    expect(ids(c)).toContain(id);
  const word = eligibleParameterVariants(
    editingResourceRegistry.find((r) => r.id === 'WORD_HIGHLIGHT')!,
    c,
  )[0] as z.ZodObject;
  expect(word.shape.mode.safeParse('SYNC').success).toBe(false);
  expect(word.shape.mode.safeParse(undefined).success).toBe(false);
  expect(word.shape.mode.parse('STATIC')).toBe('STATIC');
  const watermark = eligibleParameterVariants(
    editingResourceRegistry.find((r) => r.id === 'WATERMARK')!,
    c,
  );
  expect(watermark).toHaveLength(1);
  expect((watermark[0] as z.ZodObject).shape.kind.parse('TEXT')).toBe('TEXT');
});
test('TOP_X with voice and real timestamps restores CAPTIONS and synchronized words, not by narration mode alone', () => {
  const input = fixtureInput('ranking'),
    voiced = fixtureInput('narrated');
  input.narration = voiced.narration;
  input.audios = voiced.audios;
  input.timedText = voiced.timedText;
  input.timedText.push({
    ...input.timedText[0],
    id: 'word-timing',
    kind: 'WORD',
  });
  const c = make(input);
  expect(entry(c, 'NARRATION').eligible).toBe(true);
  expect(entry(c, 'CAPTIONS').eligible).toBe(true);
  const word = eligibleParameterVariants(
    editingResourceRegistry.find((r) => r.id === 'WORD_HIGHLIGHT')!,
    c,
  )[0] as z.ZodObject;
  expect(word.shape.mode.safeParse('SYNC').success).toBe(true);
  input.audios = input.audios.filter((a) => a.role !== 'NARRATION');
  input.timedText = [];
  expect(entry(make(input), 'CAPTIONS').eligible).toBe(false);
});
test('authorized images restore image/logo and IMAGE watermark variants; schema limits asset IDs', () => {
  const input = fixtureInput('ranking');
  input.images = [{ id: 'image1', width: 640, height: 480 }];
  const c = make(input);
  for (const id of ['IMAGE_OVERLAY', 'LOGO', 'WATERMARK'])
    expect(entry(c, id).eligible).toBe(true);
  expect(
    eligibleParameterVariants(
      editingResourceRegistry.find((r) => r.id === 'WATERMARK')!,
      c,
    ),
  ).toHaveLength(2);
  expect(schemas(c)).toContain('image1');
  const response = fixturePlan('ranking');
  response.graphicOperations.push(
    op(
      'logo',
      'LOGO',
      { scope: 'COMPOSITION', clipId: 'clip1' },
      { assetId: 'missing-image' },
    ) as any,
  );
  expect(planningModelSchemaForContext(c).safeParse(response).success).toBe(
    false,
  );
});
test('music and SFX restore only with their authorized source roles; audio transforms survive using video audio', () => {
  const input = fixtureInput('ranking');
  input.audios = [];
  expect(entry(make(input), 'BACKGROUND_MUSIC').eligible).toBe(false);
  expect(entry(make(input), 'SOUND_EFFECT').eligible).toBe(false);
  const audio = fixtureInput().audios[0];
  input.audios = [
    { ...audio, role: 'MUSIC' },
    {
      ...audio,
      metadata: { ...audio.metadata, id: 'effect1' },
      role: 'EFFECT',
    },
  ];
  for (const id of [
    'BACKGROUND_MUSIC',
    'SOUND_EFFECT',
    'AUDIO_VOLUME',
    'AUDIO_LOOP',
  ])
    expect(entry(make(input), id).eligible).toBe(true);
  input.audios = [];
  input.videos = input.videos.map(({ audio: _, ...v }) => ({
    ...v,
    hasAudio: false,
  }));
  for (const id of ['ORIGINAL_AUDIO', 'AUDIO_VOLUME', 'AUDIO_MIX'])
    expect(entry(make(input), id).eligible).toBe(false);
});
test('technical availability filters context and schema and reverses without deleting the registered resource', () => {
  const unavailable = fixtureCapabilities.map((c) =>
    c.id === 'DYNAMIC_ZOOM' ? { ...c, available: false } : c,
  );
  const c = make(fixtureInput('ranking'), unavailable);
  expect(entry(c, 'DYNAMIC_ZOOM').reasons).toContain('TECHNICALLY_UNAVAILABLE');
  expect(ids(c)).not.toContain('DYNAMIC_ZOOM');
  expect(schemas(c)).not.toContain('"const":"DYNAMIC_ZOOM"');
  expect(ids(make())).toContain('DYNAMIC_ZOOM');
});
test('explicit AVOID and discouraged guidance never remove a technically possible creative resource', () => {
  const input = fixtureInput();
  input.editorialPreferences.resources.dynamicZoom = 'AVOID';
  input.editorialPreferences.additionalInstructions =
    'Referência editorial aprovada: preservar o enquadramento e usar movimentos somente com intenção.';
  const c = make(input);
  expect(ids(c)).toContain('DYNAMIC_ZOOM');
  expect(planningWireContext(c).input.editorialPreferences).toEqual(
    input.editorialPreferences,
  );
  expect(entry(c, 'DYNAMIC_ZOOM').editorial).toBe('PERMITTED_DISCOURAGED');
});
test('explicit domain FORBIDDEN resource is excluded; REQUIRED resource group and decisions remain intact', () => {
  const c = make();
  const rule = {
    ...c.knowledge.guidance[0],
    id: 'FIXTURE_ZOOM_FORBIDDEN',
    level: 'FORBIDDEN' as const,
    kind: 'TECHNICAL' as const,
    target: 'effects.zoom',
    resourceIntents: ['DYNAMIC_ZOOM'],
    conditions: [],
  };
  c.knowledge.guidance.push(rule);
  c.knowledgeMapping.push({
    guidanceId: rule.id,
    origin: rule.origin,
    level: rule.level,
    resources: [
      {
        intent: 'DYNAMIC_ZOOM',
        resources: [
          { id: 'DYNAMIC_ZOOM', version: 1, registered: true, available: true },
        ],
      },
    ],
  });
  expect(entry(c, 'DYNAMIC_ZOOM').reasons).toContain('FORBIDDEN_RESOURCE');
  expect(ids(c)).not.toContain('DYNAMIC_ZOOM');
  expect(
    planningWireContext(c).knowledge.guidance.find((r) => r.id === rule.id),
  ).toMatchObject({ level: 'FORBIDDEN' });
});
test.each(['ranking', 'narrated', 'gameplay', 'horror'] as const)(
  'existing accepted %s fixture still validates in domain',
  (kind) => {
    const c = make(fixtureInput(kind));
    expect(
      planningModelSchemaForContext(c).safeParse(fixturePlan(kind)).success,
    ).toBe(true);
    const result = validatePlanningResponse(fixturePlan(kind), c);
    expect(result.diagnostics.filter((d) => d.level === 'ERROR')).toEqual([]);
  },
);
test('provider JSON Schema remains strict for optional/default/null fields and typed variants', () => {
  const schema = z.toJSONSchema(planningProviderSchemaForContext(make()), {
    io: 'input',
  });
  const walk = (v: any) => {
    if (!v || typeof v !== 'object') return;
    if (v.type === 'object') {
      expect(v.additionalProperties).toBe(false);
      expect(v.required ?? []).toEqual(Object.keys(v.properties));
    }
    for (const value of Object.values(v))
      if (Array.isArray(value)) value.forEach(walk);
      else walk(value);
  };
  walk(schema);
});

test('approved reference style passes through the same reference adapter without becoming facts or a resource whitelist', () => {
  const input = fixtureInput('ranking');
  const profile = {
    speech: { averageWpm: null },
    cuts: { median: 3 },
    visual: {
      confidence: 1,
      captions: { present: false },
      overlays: { present: false },
      zoom: { mode: 'IN' },
      transition: 'CUT',
    },
  };
  const config = consolidateReferences([profile as any], ['zoom']).config;
  input.additionalInstructions = evidenceInstructions(input, {
    editing: {
      enabled: true,
      approved: true,
      features: ['zoom'],
      config,
      profiles: [],
    },
  });
  const c = make(input);
  expect(planningWireContext(c).input.additionalInstructions).toBe(
    input.additionalInstructions,
  );
  expect(input.additionalInstructions).toContain('"zoom":"IN"');
  expect(input.additionalInstructions).toContain(
    'somente estilo, sem copiar conteúdo',
  );
  expect(ids(c)).toContain('DYNAMIC_ZOOM');
  expect(c.input.observations).toEqual(input.observations);
});
test('ignoring the provider schema cannot authorize images without grants', () => {
  const c = make();
  const plan = fixturePlan('ranking');
  plan.graphicOperations.push(
    op(
      'bad-image',
      'IMAGE_OVERLAY',
      { scope: 'COMPOSITION', clipId: 'clip1' },
      { assetId: 'unauthorized' },
    ) as any,
  );
  expect(() => validatePlanningResponse(plan, c)).toThrow(
    expect.objectContaining({ code: 'SOURCE_UNAUTHORIZED' }),
  );
});

test('mandatory resource without eligible inputs rejects full preflight before any provider request', () => {
  const input = fixtureInput('ranking');
  input.audios = [];
  const c = make(input);
  c.knowledgeMapping.find((r) => r.level === 'REQUIRED')!.resources = [
    {
      intent: 'SOUND_EFFECT',
      resources: [
        { id: 'SOUND_EFFECT', version: 1, registered: true, available: true },
      ],
    },
  ];
  expect(() => preflightPlanningContext(c)).toThrow(
    expect.objectContaining({ code: 'REQUIRED_RESOURCE_UNAVAILABLE' }),
  );
});

test('STATIC word mode must cross the provider boundary explicitly, never null/default back to domain SYNC', () => {
  const c = make();
  const plan = fixturePlan('ranking');
  plan.graphicOperations.push(
    op(
      'static-words',
      'WORD_HIGHLIGHT',
      { scope: 'COMPOSITION', clipId: 'clip1' },
      {
        mode: 'STATIC',
        words: [{ text: c.plannerContract.text.exactTexts[0].text }],
      },
    ) as any,
  );
  const provider = fixtureProviderResponse(plan) as any;
  const schema = planningProviderSchemaForContext(c);
  expect(schema.safeParse(provider).success).toBe(true);
  expect(
    validatePlanningResponse(plan, c).diagnostics.filter(
      (d) => d.level === 'ERROR',
    ),
  ).toEqual([]);
  provider.graphicOperations.at(-1).usage.parameters.mode = null;
  expect(schema.safeParse(provider).success).toBe(false);
  delete provider.graphicOperations.at(-1).usage.parameters.mode;
  expect(schema.safeParse(provider).success).toBe(false);
});
