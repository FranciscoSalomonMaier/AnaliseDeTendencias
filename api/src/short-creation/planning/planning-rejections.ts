import { constants, readdirSync, readFileSync } from 'node:fs';
import { mkdir, lstat, chmod, open, readdir, unlink } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { buildPlanningContext } from './planning-context';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { PlanningAuthority } from './planning-context';
import type { PlanningInput, PlanningDiagnostic } from './planning.schema';
import { planningModelResponseSchema } from './planning-model.schema';
export function rejectionCaptureEnabled(
  environment: unknown,
  enabled: unknown,
  diagnostic: unknown,
) {
  return (
    enabled === 'true' &&
    (environment !== 'production' || diagnostic === 'true')
  );
}
export const rejectionLimits = Object.freeze({
  bytes: 2 * 1024 ** 2,
  retentionMs: 24 * 60 * 60 * 1000,
  files: 32,
  cleanupMs: 60000,
});
export function captureRetentionMs(value: unknown = undefined) {
  if (value === undefined) return rejectionLimits.retentionMs;
  if (
    (typeof value !== 'string' && typeof value !== 'number') ||
    !/^\d+$/.test(String(value)) ||
    !Number.isInteger(Number(value)) ||
    Number(value) < 1 ||
    Number(value) > 720
  )
    throw Error('SHORT_PLANNING_CAPTURE_RETENTION_HOURS_INVALID');
  return Number(value) * 3600000;
}
export function rejectionContractHash() {
  return createHash('sha256')
    .update(
      JSON.stringify(
        z.toJSONSchema(planningModelResponseSchema, { io: 'input' }),
      ),
    )
    .digest('hex');
}
let cachedBuildHash: string | undefined;
/** Bind replay to the same validator implementation, resource library and knowledge. */
export function rejectionBuildHash() {
  if (cachedBuildHash) return cachedBuildHash;
  const hash = createHash('sha256'),
    extension = extname(__filename);
  const walk = (directory: string, prefix: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
      (a, b) => a.name.localeCompare(b.name),
    )) {
      const relative = prefix + '/' + entry.name;
      if (entry.isDirectory()) walk(join(directory, entry.name), relative);
      else if (
        entry.isFile() &&
        entry.name.endsWith(extension) &&
        !entry.name.endsWith('.d.ts') &&
        !entry.name.includes('.spec.') &&
        !entry.name.includes('fixtures')
      )
        hash.update(relative).update(readFileSync(join(directory, entry.name)));
    }
  };
  // These trees contain contracts and pure validation code; no configuration files.
  walk(__dirname, 'planning');
  walk(join(__dirname, '../resources'), 'resources');
  walk(join(__dirname, '../knowledge'), 'knowledge');
  return (cachedBuildHash = hash.digest('hex'));
}
function contextHash(input: PlanningInput, authority: PlanningAuthority) {
  return createHash('sha256')
    .update(JSON.stringify(buildPlanningContext(input, authority)))
    .digest('hex');
}
export interface RejectedPlanningInput {
  plan: unknown;
  providerResponse?: unknown;
  input: PlanningInput;
  authority: PlanningAuthority;
  diagnostics: PlanningDiagnostic[];
  requestId?: string;
  usage?: unknown;
}
export interface RejectedPlanningArtifact {
  artifactVersion: 1;
  validatorVersion: 1;
  contractHash: string;
  buildHash: string;
  contextHash: string;
  projectId: string;
  jobId: string;
  createdAt: string;
  expiresAt: string;
  plan: unknown;
  providerResponse?: unknown;
  input: PlanningInput;
  authorizedAssetIds: string[];
  capabilities: PlanningAuthority['capabilities'];
  diagnostics: PlanningDiagnostic[];
  requestId?: string;
  model?: string;
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const artifactName = /^[a-f0-9-]{36}_[a-f0-9-]{36}\.json$/;
/** Private operator-only spool. It is never registered as an HTTP storage provider. */
export class RejectedPlanStore {
  private timer?: ReturnType<typeof setInterval>;
  private cleaning = false;
  constructor(
    readonly directory: string,
    readonly enabled = false,
    readonly now = () => Date.now(),
    retentionHours: unknown = undefined,
  ) {
    this.retentionMs = captureRetentionMs(retentionHours);
  }
  private readonly retentionMs: number;
  private async directoryReady() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const s = await lstat(this.directory);
    if (
      !s.isDirectory() ||
      s.isSymbolicLink() ||
      (process.getuid && s.uid !== process.getuid())
    )
      throw Error('PRIVATE_STORE_UNSAFE');
    await chmod(this.directory, 0o700);
  }
  async start() {
    // Cleanup runs even with capture disabled so old diagnostic captures still expire.
    await this.cleanup().catch(() => {});
    this.timer = setInterval(() => {
      void this.cleanup().catch(() => {});
    }, rejectionLimits.cleanupMs);
    this.timer.unref();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
  }
  private name(projectId: string, jobId: string) {
    if (!uuid.test(projectId) || !uuid.test(jobId))
      throw Error('ARTIFACT_ID_INVALID');
    return join(this.directory, `${projectId}_${jobId}.json`);
  }
  async save(
    projectId: string,
    jobId: string,
    data: RejectedPlanningInput,
    model?: string,
  ) {
    if (!this.enabled) return;
    const path = this.name(projectId, jobId);
    await this.directoryReady();
    await this.cleanup();
    if (
      (await readdir(this.directory)).filter((n) => artifactName.test(n))
        .length >= rejectionLimits.files
    )
      throw Error('ARTIFACT_QUOTA');
    const at = this.now();
    const artifact: RejectedPlanningArtifact = {
      artifactVersion: 1,
      validatorVersion: 1,
      contractHash: rejectionContractHash(),
      buildHash: rejectionBuildHash(),
      contextHash: contextHash(data.input, data.authority),
      projectId,
      jobId,
      createdAt: new Date(at).toISOString(),
      expiresAt: new Date(at + this.retentionMs).toISOString(),
      plan: data.plan,
      ...(data.providerResponse !== undefined
        ? { providerResponse: data.providerResponse }
        : {}),
      input: data.input,
      authorizedAssetIds: [...data.authority.authorizedAssetIds],
      capabilities: data.authority.capabilities,
      diagnostics: data.diagnostics,
      ...(data.requestId ? { requestId: data.requestId } : {}),
      ...(model ? { model } : {}),
    };
    const json = JSON.stringify(artifact);
    if (Buffer.byteLength(json) > rejectionLimits.bytes)
      throw Error('ARTIFACT_SIZE_LIMIT');
    const file = await open(
      path,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await file.writeFile(json);
    } catch (error) {
      await unlink(path).catch(() => {});
      throw error;
    } finally {
      await file.close();
    }
  }
  async load(
    projectId: string,
    jobId: string,
  ): Promise<RejectedPlanningArtifact> {
    const path = this.name(projectId, jobId);
    const dir = await lstat(this.directory);
    if (
      !dir.isDirectory() ||
      dir.isSymbolicLink() ||
      (dir.mode & 0o077) !== 0 ||
      (process.getuid && dir.uid !== process.getuid())
    )
      throw Error('PRIVATE_STORE_UNSAFE');
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await file.stat();
      if (
        !stat.isFile() ||
        stat.size > rejectionLimits.bytes ||
        (stat.mode & 0o077) !== 0 ||
        (process.getuid && stat.uid !== process.getuid())
      )
        throw Error('ARTIFACT_ACCESS_DENIED');
      const data = JSON.parse(
        await file.readFile('utf8'),
      ) as RejectedPlanningArtifact;
      if (
        data.artifactVersion !== 1 ||
        data.validatorVersion !== 1 ||
        data.projectId !== projectId ||
        data.jobId !== jobId ||
        data.input?.planningId !== jobId ||
        data.contractHash !== rejectionContractHash() ||
        data.buildHash !== rejectionBuildHash() ||
        data.contextHash !==
          contextHash(data.input, {
            authorizedAssetIds: new Set(data.authorizedAssetIds),
            capabilities: data.capabilities,
          })
      )
        throw Error('ARTIFACT_INCOMPATIBLE');
      if (
        !Number.isFinite(Date.parse(data.expiresAt)) ||
        Date.parse(data.expiresAt) <= this.now()
      )
        throw Error('ARTIFACT_EXPIRED');
      return data;
    } finally {
      await file.close();
    }
  }
  async cleanup() {
    if (this.cleaning) return;
    this.cleaning = true;
    try {
      let names: string[];
      try {
        const dir = await lstat(this.directory);
        if (
          !dir.isDirectory() ||
          dir.isSymbolicLink() ||
          (process.getuid && dir.uid !== process.getuid())
        )
          return;
        names = await readdir(this.directory);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw e;
      }
      for (const name of names.filter((n) => artifactName.test(n))) {
        const path = join(this.directory, name);
        const stat = await lstat(path);
        if (stat.isSymbolicLink() || !stat.isFile()) continue;
        // Expiry is frozen at creation, never recalculated from current config.
        // Legacy artifacts already contain expiresAt. Invalid spools are removed.
        let expires = NaN;
        try {
          if (stat.size <= rejectionLimits.bytes) {
            const file = await open(
              path,
              constants.O_RDONLY | constants.O_NOFOLLOW,
            );
            try {
              expires = Date.parse(
                JSON.parse(await file.readFile('utf8')).expiresAt,
              );
            } finally {
              await file.close();
            }
          }
        } catch {
          /* malformed private spool */
        }
        if (
          !Number.isFinite(expires) ||
          expires <= this.now() ||
          stat.size > rejectionLimits.bytes
        )
          await unlink(path);
      }
    } finally {
      this.cleaning = false;
    }
  }
}
