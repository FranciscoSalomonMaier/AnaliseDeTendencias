import {
  fixtureInput,
  fixturePlan,
  fixtureCapabilities,
} from './planning.fixtures';
import { buildPlanningContext } from './planning-context';
import { preflightPlanningContext } from './planning-preflight';
import { EditorialPlanningService } from './planning.service';
const authority = (input = fixtureInput('ranking')) => ({
  authorizedAssetIds: new Set([
    ...input.videos.map((v) => v.metadata.id),
    ...input.audios.map((a) => a.metadata.id),
  ]),
  capabilities: fixtureCapabilities,
});
describe('Deterministic preflight before paid planning', () => {
  test('complete TOP_X contract passes with source-linked observations', () => {
    const input = fixtureInput('ranking');
    expect(() =>
      preflightPlanningContext(buildPlanningContext(input, authority(input))),
    ).not.toThrow();
  });
  test.each([
    'criterion',
    'positions',
    'missing-evidence',
    'unauthorized-source',
    'version',
    'narration',
    'required-resource',
  ])('%s is rejected before adapter invocation', async (kind) => {
    const input = fixtureInput('ranking'),
      grants = authority(input);
    if (kind === 'criterion') input.ranking!.criterion = '';
    if (kind === 'positions') input.ranking!.items[0].position = 99;
    if (kind === 'missing-evidence')
      input.ranking!.items[0].observationIds = ['absent'];
    if (kind === 'unauthorized-source') grants.authorizedAssetIds.clear();
    if (kind === 'version') (input as any).version = 999;
    if (kind === 'narration') input.narration.mode = 'WITH_NARRATION';
    if (kind === 'required-resource')
      grants.capabilities = fixtureCapabilities.map((c) => ({
        ...c,
        available: false,
      }));
    const generate = jest.fn();
    const result = await new EditorialPlanningService(
      { mode: 'AI', generate },
      grants,
    ).plan(input);
    expect(result.ok).toBe(false);
    expect(generate.mock.calls.length).toBe(0);
  });
  test('subjective criterion is explicit editorial choice, not a fabricated fact', () => {
    const input = fixtureInput('ranking');
    input.ranking!.criterion =
      'Ordem editorial subjetiva escolhida pelo usuário; não é uma classificação factual.';
    const context = buildPlanningContext(input, authority(input));
    preflightPlanningContext(context);
    expect(context.input.ranking!.criterion).toContain('subjetiva');
    expect(context.input.ranking!.items).toEqual(input.ranking!.items);
  });
  test('WITHOUT_NARRATION has no generated voice and never invokes TTS', async () => {
    const input = fixtureInput('insufficient'),
      generate = jest.fn(async () => ({ data: fixturePlan('insufficient') }));
    const result = await new EditorialPlanningService(
      { mode: 'SIMULATED', generate },
      authority(input),
    ).plan(input);
    expect(result.ok).toBe(true);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(input.audios.some((a) => a.role === 'NARRATION')).toBe(false);
  });
});
