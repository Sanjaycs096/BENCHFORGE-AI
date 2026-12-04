import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const taskIdx = args.indexOf('--task');
  const taskId = taskIdx !== -1 ? args[taskIdx + 1] : args[0];
  if (!taskId) {
    console.error('Usage: npm run validate:task -- --task <taskId>');
    process.exit(1);
  }
  const skipMutation = args.includes('--skip-mutation');

  const services = createBenchforgeServices();
  const manifest = await services.validationOrchestrator.startValidationRun({
    taskIds: [taskId],
    runMutation: !skipMutation,
    awaitCompletion: true,
  });

  const res = manifest.resultsByTask[taskId];
  console.log('=== BENCHFORGE AI Single-Task Harbor Validation ===');
  console.log(`Validation Run   : ${manifest.validationRunId}`);
  console.log(`Status           : ${manifest.status}`);
  if (res) {
    console.log(`Task             : ${res.taskId}`);
    console.log(`Task Status      : ${res.status}`);
    console.log(`Certification    : ${res.certificationState}`);
    console.log(`NOP Reward       : ${res.nopReward ?? 'N/A'}`);
    console.log(`Oracle Reward    : ${res.oracleReward ?? 'N/A'}`);
    console.log(`Mutation Score   : ${res.mutationScore ?? 'N/A'}`);
    console.log(`Quality Index    : ${res.qualityIndex ?? 'N/A'}`);
    console.log(`Reproducible     : ${res.reproducible}`);
    if (res.errorMessage) console.log(`Message          : ${res.errorMessage}`);
  }
}

main().catch((err) => {
  console.error('validate:task failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
