import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';
import { APPROVED_REPOSITORY } from '../src/shared/constants/index.ts';

function readArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const countRaw = readArg(args, '--count');
  const targetCount = countRaw ? Number(countRaw) : 5;
  if (!Number.isInteger(targetCount) || targetCount < 1 || targetCount > 20) {
    console.error('Invalid --count value. Must be an integer between 1 and 20.');
    process.exit(1);
  }
  const releaseTag = readArg(args, '--release') ?? APPROVED_REPOSITORY.defaultRelease;
  const resume = args.includes('--resume');
  const exportSubmission = !args.includes('--no-export');

  const services = createBenchforgeServices();
  console.log('=== BENCHFORGE AI Full Autonomous Pipeline ===');
  console.log(`Target Repo   : ${APPROVED_REPOSITORY.fullName} (release=${releaseTag})`);
  console.log(`Target Count  : ${targetCount}`);
  console.log(`Resume Mode   : ${resume}`);

  const result = await services.fullPipeline.run({
    targetCount,
    releaseTag,
    resume,
    skipBaselineVerifyIfVerified: args.includes('--skip-baseline-if-verified'),
    exportSubmission,
  });

  console.log(`Baseline SHA  : ${result.baselineCommitSha ?? 'none'}`);
  console.log(`Generation Run: ${result.generationRunId}`);
  console.log(`Validation Run: ${result.validationRunId}`);
  console.log(
    `Collection    : official=${result.collection.officialValidatedCount ?? 0}/${result.collection.targetCount}, certified=${result.collection.certifiedCount}/${result.collection.targetCount} (${result.collection.status})`,
  );
  console.log(`Readiness     : ${result.readiness.overallStatus} (${result.readiness.classifications.join(', ')})`);

  if (!result.success) {
    console.error(`Pipeline incomplete: ${result.errors.join(' ')}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('pipeline:full failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
