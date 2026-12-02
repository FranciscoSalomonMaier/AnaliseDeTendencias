import {
  mkdtemp,
  rm,
  stat,
  readdir,
  chmod,
  symlink,
  utimes,
  readFile,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fixtureInput,
  fixturePlan,
  fixtureCapabilities,
  fixtureProviderResponse,
} from './planning.fixtures';
import { buildPlanningContext } from './planning-context';
import { validatePlanningResponse } from './planning-validator';
import * as validators from './planning-validator';
import { diagnosticFromError, validationError } from './planning-diagnostics';
import {
  planningProviderResponseSchema,
  normalizeProviderResponse,
} from './planning-model.schema';
import { EditorialPlanningService } from './planning.service';
import {
  SimulatedPlanningAdapter,
  LlmPlanningAdapter,
} from './planning-ai.adapter';
import {
  RejectedPlanStore,
  rejectionLimits,
  rejectionCaptureEnabled,
} from './planning-rejections';
import { replayRejectedPlan } from './planning-replay';
const project = '11111111-1111-4111-8111-111111111111',
  job = '22222222-2222-4222-8222-222222222222';
function setup(kind: Parameters<typeof fixtureInput>[0] = 'gameplay') {
  const input = fixtureInput(kind),
    plan = fixturePlan(kind);
  input.planningId = job;
  plan.planningId = job;
  const authority = {
    authorizedAssetIds: new Set([
      'video1',
      'music1',
      'effect1',
      'voice1',
      'image1',
    ]),
    capabilities: structuredClone(fixtureCapabilities),
  };
  return {
    input,
    plan,
    authority,
    context: buildPlanningContext(input, authority),
  };
}
function failure(
  change: (s: ReturnType<typeof setup>) => void,
  kind: Parameters<typeof fixtureInput>[0] = 'gameplay',
) {
  const s = setup(kind);
  change(s);
  try {
    validatePlanningResponse(s.plan, s.context);
    throw Error('EXPECTED_FAILURE');
  } catch (e) {
    return diagnosticFromError(e, { jobId: job, phase: 'VALIDATION' });
  }
}
describe('Typed planning diagnostics and strict targets', () => {
  test('incompatible scope includes safe operation location', () => {
    const d = failure((s) => {
      s.plan.visualOperations[0].usage.target = {
        scope: 'CLIP',
        clipId: 'clip1',
      };
    });
    expect(d).toMatchObject({
      code: 'RESOURCE_SCOPE_INVALID',
      phase: 'RESOURCE',
      path: 'visualOperations[0].usage.target.scope',
      operationId: 'cut1',
      resourceId: 'CUT',
      jobId: job,
    });
  });
  test('unavailable resource', () =>
    expect(
      failure((s) => {
        s.context.capabilities.find((c) => c.id === 'CUT')!.available = false;
      }).code,
    ).toBe('RESOURCE_UNAVAILABLE'));
  test('unknown resource', () =>
    expect(
      failure((s) => {
        s.plan.visualOperations[0].usage.resourceId = 'DOES_NOT_EXIST';
      }).code,
    ).toBe('RESOURCE_UNKNOWN'));
  test('incompatible version', () =>
    expect(
      failure((s) => {
        s.plan.visualOperations[0].usage.resourceVersion = 99;
      }).code,
    ).toBe('VERSION_INCOMPATIBLE'));
  test('unknown parameter', () =>
    expect(
      failure((s) => {
        s.plan.visualOperations[0].usage.parameters = { unknown: 'secret' };
      }).code,
    ).toBe('RESOURCE_PARAMETERS_INVALID'));
  test('invalid composition target', () =>
    expect(
      failure((s) => {
        s.plan.visualOperations[0].usage.target = {
          scope: 'COMPOSITION',
          clipId: 'clip1',
          clipIds: ['clip1', 'clip2'],
        };
      }).code,
    ).toBe('RESOURCE_TARGET_INVALID'));
  test('uncombined independent clips are a temporal failure', () =>
    expect(
      failure((s) => {
        s.plan.clips.push({ clipId: 'clip2', sourceId: 'video1' });
        s.plan.visualOperations.push({
          ...structuredClone(s.plan.visualOperations[0]),
          id: 'cut2',
          usage: {
            ...structuredClone(s.plan.visualOperations[0].usage),
            target: {
              scope: 'SOURCE_INTERVAL',
              sourceId: 'clip2',
              start: 0,
              end: 3,
            },
          },
        });
      }).code,
    ).toBe('TEMPORAL_INVALID'));
  test('unauthorized source', () =>
    expect(
      failure((s) => {
        s.plan.clips[0].sourceId = 'unauthorized';
      }).code,
    ).toBe('SOURCE_UNAUTHORIZED'));
  test('nonexistent evidence', () =>
    expect(
      failure((s) => {
        s.plan.visualOperations[0].observationIds = ['missing'];
      }).code,
    ).toBe('REFERENCE_INVALID'));
  test('ranking differs from supplied items', () =>
    expect(
      failure((s) => {
        s.plan.graphicOperations.find(
          (o) => o.usage.resourceId === 'RANKING_PANEL',
        )!.usage.parameters.items[0].label = 'invented';
      }, 'ranking').code,
    ).toBe('RANKING_INVALID'));
  test('narration forbidden independently of whether voice exists', () =>
    expect(
      failure((s) => {
        s.context.input.narration.mode = 'WITHOUT_NARRATION';
      }, 'narrated').code,
    ).toBe('NARRATION_INVALID'));
  test('editorial hard rule diagnostic remains specific', () => {
    const s = setup('ranking');
    s.plan.ruleDecisions = [];
    expect(
      validatePlanningResponse(s.plan, s.context).diagnostics.some(
        (d) => d.code === 'HARD_RULE_UNSATISFIED' && d.level === 'ERROR',
      ),
    ).toBe(true);
  });
  test('duration mismatch', () =>
    expect(
      failure((s) => {
        s.plan.durationSeconds = 5;
      }).code,
    ).toBe('DURATION_INVALID'));
  test('overlap code and unknown errors sanitized', () => {
    expect(
      validationError(
        Error('A sobreposição deve ser menor que ambos os trechos.'),
      ).code,
    ).toBe('OVERLAP_INVALID');
    const d = diagnosticFromError(
      Error(
        'Bearer private-key /home/private/file https://private.invalid/prompt',
      ),
    );
    expect(d.code).toBe('UNEXPECTED_VALIDATION_ERROR');
    expect(JSON.stringify(d)).not.toMatch(/private-key|\/home|https:|prompt/);
  });
  test('provider no longer accepts scope mismatch or ambiguous composition', () => {
    const s = setup();
    const raw = fixtureProviderResponse(s.plan) as any;
    raw.visualOperations[0].usage.target = { scope: 'CLIP', clipId: 'clip1' };
    expect(planningProviderResponseSchema.safeParse(raw).success).toBe(false);
    const ranking = fixtureProviderResponse(fixturePlan('ranking')) as any;
    ranking.graphicOperations[0].usage.target = {
      scope: 'COMPOSITION',
      clipId: 'clip1',
      clipIds: ['clip1', 'clip2'],
    };
    expect(planningProviderResponseSchema.safeParse(ranking).success).toBe(
      false,
    );
  });
  test.each([
    'ranking',
    'narrated',
    'gameplay',
    'horror',
    'insufficient',
  ] as const)('valid contract roundtrip %s', (kind) => {
    const s = setup(kind);
    const p = normalizeProviderResponse(
      planningProviderResponseSchema.parse(fixtureProviderResponse(s.plan)),
    );
    expect(
      validatePlanningResponse(p, s.context).diagnostics.filter(
        (d) => d.level === 'ERROR',
      ),
    ).toEqual([]);
  });
  test('service preserves code, captures rejection once and never retries adapter', async () => {
    const s = setup();
    s.plan.visualOperations[0].usage.target = {
      scope: 'CLIP',
      clipId: 'clip1',
    };
    const adapter = new SimulatedPlanningAdapter(s.plan),
      capture = jest.fn().mockResolvedValue(undefined),
      generate = jest.spyOn(adapter, 'generate');
    const result = await new EditorialPlanningService(
      adapter,
      s.authority,
      45000,
      undefined,
      capture,
    ).plan(s.input);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0].code).toBe('RESOURCE_SCOPE_INVALID');
    expect(capture).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls[0][0].input.planningId).toBe(job);
  });
  test('capture failure cannot approve or conceal invalid plan', async () => {
    const s = setup();
    s.plan.visualOperations[0].usage.parameters = { invalid: 1 };
    const result = await new EditorialPlanningService(
      new SimulatedPlanningAdapter(s.plan),
      s.authority,
      45000,
      undefined,
      async () => {
        throw Error('private path');
      },
    ).plan(s.input);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((d) => d.code)).toEqual([
      'RESOURCE_PARAMETERS_INVALID',
      'REJECTED_CAPTURE_FAILED',
    ]);
  });
  test('unexpected validator exception does not leak original message', async () => {
    const s = setup();
    const spy = jest
      .spyOn(validators, 'validatePlanningResponse')
      .mockImplementationOnce(() => {
        throw Error('sk-private /home/private/prompt');
      });
    try {
      const result = await new EditorialPlanningService(
        new SimulatedPlanningAdapter(s.plan),
        s.authority,
      ).plan(s.input);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).toContain('UNEXPECTED_VALIDATION_ERROR');
      expect(JSON.stringify(result)).not.toMatch(/sk-private|\/home/);
    } finally {
      spy.mockRestore();
    }
  });
});
describe('Additional diagnostic boundaries', () => {
  test('forbidden editorial resource has its own code', () => {
    const s = setup('ranking');
    const rule = s.context.knowledge.guidance.find(
      (r) => r.level === 'FORBIDDEN',
    )!;
    s.context.knowledgeMapping.find(
      (r) => r.guidanceId === rule.id,
    )!.resources = [
      {
        intent: 'CUT',
        resources: [
          { id: 'CUT', version: 1, registered: true, available: true },
        ],
      },
    ];
    expect(
      validatePlanningResponse(s.plan, s.context).diagnostics.some(
        (d) => d.code === 'FORBIDDEN_RESOURCE',
      ),
    ).toBe(true);
  });
  test('provider parsing failure preserves raw structured response, usage and safe diagnostics', async () => {
    const s = setup(),
      capture = jest.fn().mockResolvedValue(undefined);
    const provider = {
      generateStructuredOutput: jest.fn().mockResolvedValue({
        data: { bad: 'SECRET /home/private' },
        requestId: 'req_fixture',
        usage: { inputTokens: 4, outputTokens: 3, totalTokens: 7 },
      }),
    };
    const result = await new EditorialPlanningService(
      new LlmPlanningAdapter(provider as never, 'fixture', {
        allowPaidPlanning: true,
      }),
      s.authority,
      45000,
      undefined,
      capture,
    ).plan(s.input);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0].phase).toBe('PARSING');
    expect(result.usage).toEqual({
      inputTokens: 4,
      outputTokens: 3,
      totalTokens: 7,
    });
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls[0][0].providerResponse).toEqual({
      bad: 'SECRET /home/private',
    });
    expect(JSON.stringify(result)).not.toMatch(/SECRET|\/home/);
    expect(provider.generateStructuredOutput).toHaveBeenCalledTimes(1);
  });
});
describe('Private rejection store and offline replay', () => {
  test.each([
    ['production', undefined, undefined, false],
    ['production', 'true', undefined, false],
    ['production', 'true', 'true', true],
    ['development', undefined, undefined, false],
    ['development', 'true', undefined, true],
  ])('capture gate %s/%s/%s', (environment, enabled, diagnostic, expected) => {
    expect(rejectionCaptureEnabled(environment, enabled, diagnostic)).toBe(
      expected,
    );
  });

  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'planning-recovery-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const data = () => {
    const s = setup();
    return {
      plan: s.plan,
      input: s.input,
      authority: s.authority,
      diagnostics: [],
    };
  };
  test('disabled by default writes nothing', async () => {
    await new RejectedPlanStore(directory).save(project, job, data());
    expect(await readdir(directory)).toEqual([]);
  });
  test('private capture associates only necessary context, never config or prompts', async () => {
    const store = new RejectedPlanStore(directory, true);
    await store.save(
      project,
      job,
      { ...data(), unnecessarySecret: 'sk-private' } as any,
      'fixture',
    );
    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    expect(
      (await stat(join(directory, `${project}_${job}.json`))).mode & 0o777,
    ).toBe(0o600);
    const a = await store.load(project, job);
    expect(a).toMatchObject({
      projectId: project,
      jobId: job,
      artifactVersion: 1,
      validatorVersion: 1,
    });
    expect(JSON.stringify(a)).not.toMatch(/sk-private|systemPrompt|userPrompt/);
  });
  test('oversize capture refused', async () => {
    const d = data();
    d.plan = { text: 'x'.repeat(rejectionLimits.bytes) };
    await expect(
      new RejectedPlanStore(directory, true).save(project, job, d),
    ).rejects.toThrow('ARTIFACT_SIZE_LIMIT');
  });
  test('retention removes only private artifacts and also runs with capture disabled', async () => {
    const store = new RejectedPlanStore(directory, true);
    await store.save(project, job, data());
    const path = join(directory, `${project}_${job}.json`);
    const old = new Date(Date.now() - rejectionLimits.retentionMs - 5000);
    await utimes(path, old, old);
    await writeFile(join(directory, 'unrelated.txt'), 'keep');
    // Creation-time expiry, rather than mtime or a new retention setting, is authoritative.
    await new RejectedPlanStore(
      directory,
      false,
      () => Date.now() + rejectionLimits.retentionMs + 5000,
    ).cleanup();
    expect(await readdir(directory)).toEqual(['unrelated.txt']);
  });
  test('automatic startup cleanup and stopped timer', async () => {
    const store = new RejectedPlanStore(directory);
    const cleanup = jest.spyOn(store, 'cleanup');
    await store.start();
    store.stop();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
  test('offline replay reproduces provider parsing failure without exposing response', async () => {
    const store = new RejectedPlanStore(directory, true);
    await store.save(project, job, {
      ...data(),
      providerResponse: { bad: 'SECRET /private/response' },
    });
    const report = await replayRejectedPlan(store, project, job);
    expect(report.valid).toBe(false);
    expect(report.firstFailure?.phase).toBe('PARSING');
    expect(JSON.stringify(report)).not.toMatch(/SECRET|private|response/);
  });
  test('expired artifacts cannot be replayed', async () => {
    const now = Date.now();
    const store = new RejectedPlanStore(directory, true, () => now);
    await store.save(project, job, data());
    await expect(
      new RejectedPlanStore(
        directory,
        false,
        () => now + rejectionLimits.retentionMs + 1,
      ).load(project, job),
    ).rejects.toThrow('ARTIFACT_EXPIRED');
  });
  test('broad file permissions and symlinks refused', async () => {
    const store = new RejectedPlanStore(directory, true);
    await store.save(project, job, data());
    const path = join(directory, `${project}_${job}.json`);
    await chmod(path, 0o644);
    await expect(store.load(project, job)).rejects.toThrow(
      'ARTIFACT_ACCESS_DENIED',
    );
    await rm(path);
    await symlink('/dev/null', path);
    await expect(store.load(project, job)).rejects.toThrow();
  });
  test('mismatched contract and traversal refused', async () => {
    const store = new RejectedPlanStore(directory, true);
    await store.save(project, job, data());
    const path = join(directory, `${project}_${job}.json`),
      artifact = JSON.parse(await readFile(path, 'utf8'));
    artifact.contractHash = 'wrong';
    await writeFile(path, JSON.stringify(artifact));
    await expect(store.load(project, job)).rejects.toThrow(
      'ARTIFACT_INCOMPATIBLE',
    );
    await expect(store.load('../private', job)).rejects.toThrow(
      'ARTIFACT_ID_INVALID',
    );
  });
  test('replay collects safe independent failures without network or modifying artifact', async () => {
    const fetch = jest.spyOn(global, 'fetch').mockImplementation(() => {
      throw Error('NETWORK_FORBIDDEN');
    });
    try {
      const store = new RejectedPlanStore(directory, true),
        d = data();
      (d.plan as any).visualOperations[0].usage.parameters = { invalid: 1 };
      (d.plan as any).visualOperations[0].observationIds = ['missing'];
      await store.save(project, job, d);
      const path = join(directory, `${project}_${job}.json`),
        before = await readFile(path, 'utf8');
      const report = await replayRejectedPlan(store, project, job);
      expect(report.valid).toBe(false);
      expect(report.firstFailure?.code).toBe('RESOURCE_PARAMETERS_INVALID');
      expect(
        report.diagnostics.some((d) => d.code === 'REFERENCE_INVALID'),
      ).toBe(true);
      expect(report.paidCalls).toBe(0);
      expect(fetch).not.toHaveBeenCalled();
      expect(await readFile(path, 'utf8')).toBe(before);
      expect(report).not.toHaveProperty('plan');
      expect(report).not.toHaveProperty('input');
      expect(report).not.toHaveProperty('capabilities');
    } finally {
      fetch.mockRestore();
    }
  });
});
