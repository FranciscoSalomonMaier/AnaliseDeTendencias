// Offline only. Input is a private full PlanningContext snapshot, never a provider call.
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  const file = process.argv[2];
  if (!file)
    throw Error(
      'Use: node scripts/measure-planning-context.cjs <private-context.json> [private-output.json]',
    );
  const base = path.resolve(__dirname, '../dist/src/short-creation/planning');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { buildPlanningContext } = require(base + '/planning-context');
  const ids = [
    ...saved.input.videos.map((v) => v.metadata.id),
    ...saved.input.audios.map((a) => a.metadata.id),
    ...saved.input.images.map((i) => i.id),
  ];
  const context = buildPlanningContext(saved.input, {
    authorizedAssetIds: new Set(ids),
    capabilities: saved.capabilities,
  });
  const { planningWireContext } = require(base + '/planning-wire-context');
  const { planningResourceInventory } = require(base + '/planning-eligibility');
  const { buildPlanningPrompt } = require(base + '/planning-prompt');
  const { planningProviderDraftSchemaForContext } = require(
    base + '/planning-model.schema',
  );
  const { zodTextFormat } = await import('openai/helpers/zod.mjs');
  const prompt = buildPlanningPrompt(context),
    wire = planningWireContext(context);
  const measure = (value) => {
    const raw = typeof value === 'string' ? value : JSON.stringify(value);
    const characters = [...raw].length;
    return {
      bytes: Buffer.byteLength(raw, 'utf8'),
      characters,
      heuristicTokens: [Math.ceil(characters / 5), Math.ceil(characters / 3)],
    };
  };
  const metrics = {
    method:
      'Offline UTF-8/Unicode; heuristic 3–5 characters/token, not billed usage',
    system: measure(prompt.systemPrompt),
    user: measure(prompt.userPrompt),
    format: measure(
      zodTextFormat(
        planningProviderDraftSchemaForContext(context),
        'short_editorial_plan_v1',
      ),
    ),
    knowledge: measure(wire.knowledge),
    plannerContract: measure(wire.plannerContract),
    resourceSemantics: measure(wire.resourceSemantics),
    evidence: measure(wire.input.observations),
    ranking: measure(wire.input.ranking ?? null),
    preferences: measure(wire.input.editorialPreferences),
    catalogs: Object.fromEntries(
      ['VISUAL', 'TEXT_AND_GRAPHICS', 'AUDIO'].map((category) => [
        category,
        measure(
          wire.catalog.filter((r) => {
            const def = context.catalog.find((c) => c.id === r.id);
            return category === 'VISUAL'
              ? !['TEXT_AND_GRAPHICS', 'AUDIO'].includes(def.category)
              : def.category === category;
          }),
        ),
      ]),
    ),
    resources: planningResourceInventory(context),
    guidanceCount: wire.knowledge.guidance.length,
    inputPreserved: JSON.stringify(saved.input) === JSON.stringify(wire.input),
  };
  metrics.total = {
    bytes: metrics.system.bytes + metrics.user.bytes + metrics.format.bytes,
    characters:
      metrics.system.characters +
      metrics.user.characters +
      metrics.format.characters,
  };
  metrics.total.heuristicTokens = [
    Math.ceil(metrics.total.characters / 5),
    Math.ceil(metrics.total.characters / 3),
  ];
  const output = JSON.stringify(metrics, null, 2);
  if (process.argv[3])
    fs.writeFileSync(process.argv[3], output + '\n', { mode: 0o600 });
  else process.stdout.write(output + '\n');
})().catch((error) => {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
});
