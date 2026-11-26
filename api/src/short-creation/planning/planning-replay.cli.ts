import { resolve } from 'node:path';
import { RejectedPlanStore } from './planning-rejections';
import { replayRejectedPlan } from './planning-replay';
async function main() {
  const args = process.argv.slice(2);
  const get = (key: string) => {
    const i = args.indexOf(key);
    if (i < 0 || !args[i + 1]) throw Error('ARGUMENT_REQUIRED');
    return args[i + 1];
  };
  const report = await replayRejectedPlan(
    new RejectedPlanStore(resolve(get('--directory'))),
    get('--project'),
    get('--job'),
  );
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exitCode = report.valid ? 0 : 2;
}
if (require.main === module)
  void main().catch(() => {
    process.stderr.write(
      'Não foi possível revalidar: confira argumentos, permissões, retenção e compatibilidade do artefato.\n',
    );
    process.exitCode = 1;
  });
