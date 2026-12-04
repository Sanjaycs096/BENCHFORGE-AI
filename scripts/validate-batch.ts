import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const skipMutation = args.includes('--skip-mutation');
  const services = createBenchforgeServices();

  const manifest = await services.validationOrchestrator.startValidationRun({
    runMutation: !skipMutation,
    awaitCompletion: true,
  });

  console.log('=== BENCHFORGE AI Batch Validation Pipeline ===');
  console.log(`Validation Run   : ${manifest.validationRunId}`);
  console.log(`Final Status     : ${manifest.status}`);
  console.log(`Tasks Processed  : ${manifest.taskIds.length}`);
  for (const taskId of manifest.taskIds) {
    const r = manifest.resultsByTask[taskId];
    if (!r) continue;
    console.log(
      ` - [${r.status}] ${taskId} | cert=${r.certificationState} | nop=${r.nopReward ?? 'N/A'} | oracle=${r.oracleReward ?? 'N/A'} | mut=${r.mutationScore ?? 'N/A'} | qi=${r.qualityIndex ?? 'N/A'}`,
    );
  }
}

main().catch((err) => {
  console.error('validate:batch failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
