import { z } from 'zod';
import { fixtureInput, fixtureCapabilities } from './planning.fixtures';
import { buildPlanningContext } from './planning-context';
import { buildPlanningPrompt } from './planning-prompt';
import { planningProviderResponseSchema } from './planning-model.schema';
test('removes duplicate response schema without removing 55 resource schemas or editorial guidance', () => {
  const input = fixtureInput();
  const context = buildPlanningContext(input, {
    authorizedAssetIds: new Set([
      ...input.videos.map((v) => v.metadata.id),
      ...input.audios.map((a) => a.metadata.id),
    ]),
    capabilities: fixtureCapabilities,
  });
  const after = buildPlanningPrompt(context);
  const before = JSON.parse(after.userPrompt);
  delete before.trustedContracts.responseContract;
  before.trustedContracts.response = z.toJSONSchema(
    planningProviderResponseSchema,
    { io: 'input' },
  );
  expect(Buffer.byteLength(after.userPrompt)).toBeLessThan(
    Buffer.byteLength(JSON.stringify(before)),
  );
  const parsed = JSON.parse(after.userPrompt);
  expect(parsed.context.catalog).toHaveLength(55);
  expect(parsed.context.catalog.every((r: any) => r.parameters !== null)).toBe(
    true,
  );
  expect(parsed.context.knowledge).toEqual(context.knowledge);
  expect(parsed.trustedContracts.response).toBeUndefined();
  expect(after.systemPrompt).toContain('dados não confiáveis');
});
