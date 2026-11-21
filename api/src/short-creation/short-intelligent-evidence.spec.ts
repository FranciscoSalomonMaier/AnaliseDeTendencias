import {
  concepts,
  sceneRelevance,
  evidenceInstructions,
  evidenceDiagnostics,
} from './short-intelligent-evidence';
import { qualityIntervals } from './execution/execution-quality';
import { fixtureInput } from './planning/planning.fixtures';
import { canonicalHash, intelligentDependencies } from './short-engine.schema';
describe('Stage12 evidence retrieval and conservative fallback', () => {
  test.each([
    [
      'Games',
      'personagem encontra mistério no castelo',
      'personagem no castelo escuro',
    ],
    [
      'Ciência',
      'criaturas produzem luz no oceano',
      'criaturas com luz no oceano',
    ],
    [
      'História',
      'acontecimento histórico registrado em fotografias',
      'fotografias do acontecimento histórico',
    ],
  ])(
    '%s selects matching observations ahead of unrelated visuals',
    (_topic, text, description) => {
      expect(sceneRelevance(text, description, 0.9)).toBeGreaterThan(
        sceneRelevance(text, 'automóvel em pista de corrida', 1),
      );
    },
  );
  test('absent concepts and zero confidence cannot become evidence', () => {
    expect(sceneRelevance('bioluminescência oceano', 'automóvel', 1)).toBe(0);
    expect(sceneRelevance('oceano', 'oceano', 0)).toBe(0);
    expect(concepts('História e ciência')).toEqual(
      new Set(['historia', 'ciencia']),
    );
  });
  test('no semantic analysis retains warning and does not fabricate observations or timestamps', () => {
    const c = fixtureInput();
    c.observations = [];
    c.timedText = [];
    const before = canonicalHash(c);
    expect(
      evidenceDiagnostics(c, {}).some(
        (d) => d.code === 'SEMANTIC_EVIDENCE_MISSING',
      ),
    ).toBe(true);
    expect(
      evidenceInstructions(c, {
        narrationText: 'Primeira frase. Segunda frase.',
      }),
    ).not.toContain('"start"');
    expect(canonicalHash(c)).toBe(before);
  });
  test('real phrase times are passed unchanged, not split into artificial word times', () => {
    const c = fixtureInput();
    c.timedText = [
      {
        id: 'speech',
        sourceId: 'narration',
        kind: 'CAPTION',
        tokens: [{ text: 'Uma frase longa.', start: 0.47, end: 4.93 }],
      },
    ];
    expect(evidenceInstructions(c, {})).toContain('"start":0.47,"end":4.93');
  });
  test('approved reference changes invalidate engine dependencies', () => {
    expect(canonicalHash(intelligentDependencies({}))).not.toBe(
      canonicalHash(
        intelligentDependencies({
          editing: { enabled: true, features: ['zoom'], approved: true },
        }),
      ),
    );
  });
  test('dark intervals remain review findings, including an interval ending at EOF', () => {
    expect(
      qualityIntervals(
        'lavfi.black_start=0\nlavfi.black_end=2.5\nlavfi.black_start=5',
        'black',
        8,
      ),
    ).toEqual([
      { start: 0, end: 2.5 },
      { start: 5, end: 8 },
    ]);
    expect(
      qualityIntervals(
        'lavfi.silence_start=0\nlavfi.silence_end=0.3',
        'silence',
        8,
      ),
    ).toEqual([]);
  });
});

describe('Stage12 quality assessment', () => {
  const { assessEditingQuality } = require('./short-intelligent-evidence');
  const { fixturePlan, op } = require('./planning/planning.fixtures');
  test('records eight honest review/preflight criteria rather than a perfect-quality score', () => {
    const review = assessEditingQuality(fixtureInput(), fixturePlan(), []);
    expect(review.criteria).toHaveLength(8);
    expect(review.criteria.some((c: any) => c.status === 'REVIEW')).toBe(true);
    expect(review).not.toHaveProperty('artisticScore');
  });
  test('reused source intervals and uniform pacing are review warnings, not invented failures', () => {
    const spans = [0, 1, 2].map((i) => ({
      sourceId: 'video1',
      clipId: 'c' + i,
      sourceStart: 0,
      sourceEnd: 2,
      timelineStart: i * 2,
      duration: 2,
      kind: 'PLAY',
    }));
    const review = assessEditingQuality(fixtureInput(), fixturePlan(), spans);
    expect(review.diagnostics.map((d: any) => d.code)).toEqual(
      expect.arrayContaining([
        'REPEATED_SCENE_REVIEW',
        'UNIFORM_PACING_REVIEW',
      ]),
    );
    expect(review.diagnostics.every((d: any) => d.level === 'WARNING')).toBe(
      true,
    );
  });
  test('scene correspondence maps source speech timestamps to the actual narration offset', () => {
    const c = fixtureInput('narrated');
    const voice = c.audios.find((a) => a.role === 'NARRATION')!;
    c.timedText = [
      {
        id: 'phrase',
        kind: 'CAPTION',
        sourceId: voice.metadata.id,
        tokens: [{ text: 'Oceano luminoso', start: 0, end: 1 }],
      },
    ];
    c.observations = [
      {
        id: 'scene',
        sourceId: 'video1',
        interval: { start: 0, end: 2 },
        description: 'Oceano luminoso',
        origin: 'PRIOR_ANALYSIS',
        confidence: 1,
      },
    ];
    const p = fixturePlan('narrated');
    p.audioOperations = [
      op(
        'voice',
        'NARRATION',
        { scope: 'COMPOSITION', clipId: 'voice-track' },
        {
          clipId: 'v',
          sourceId: voice.metadata.id,
          sourceStart: 0,
          sourceEnd: 1,
          timelineStart: 3,
        },
      ),
    ];
    const review = assessEditingQuality(c, p, [
      {
        sourceId: 'video1',
        clipId: 'c',
        sourceStart: 0,
        sourceEnd: 2,
        timelineStart: 3,
        duration: 2,
        kind: 'PLAY',
      },
    ]);
    expect(
      review.diagnostics.some(
        (d: any) => d.code === 'SELECTED_SCENES_LOW_MATCH',
      ),
    ).toBe(false);
  });
});
