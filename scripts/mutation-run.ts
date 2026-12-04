import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';
import { QUALITY_POLICY_DEFAULTS } from '../src/shared/constants/index.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const taskIdx = args.indexOf('--task');
  const taskId = taskIdx !== -1 ? args[taskIdx + 1] : args[0];
  const constructOnly = args.includes('--construct-only');
  const budgetIdx = args.indexOf('--budget');
  const budgetArg = budgetIdx !== -1 ? Number(args[budgetIdx + 1]) : undefined;

  if (!taskId) {
    console.error('Usage: npm run mutation:run -- --task <taskId> [--construct-only] [--budget 8]');
    process.exit(1);
  }

  const services = createBenchforgeServices();
  const task = await services.tasks.getTask(taskId);
  if (!task) {
    console.error(`Task "${taskId}" not found.`);
    process.exit(1);
  }

  const settings = await services.config.getSettings();
  const budget = budgetArg || settings.mutationBudget || QUALITY_POLICY_DEFAULTS.mutationBudget;

  if (constructOnly) {
    const res = await services.mutationEngine.constructMutants(task, budget);
    console.log('=== BENCHFORGE AI Static AST Mutant Construction ===');
    console.log(`Task ID          : ${taskId}`);
    console.log(`Constructed      : ${res.definitions.length}`);
    for (const d of res.definitions) {
      console.log(` - [${d.operator}] ${d.mutantId} @ ${d.sourceFile}:${d.lineStart}`);
    }
    if (res.errors.length > 0) {
      console.log('Errors:', res.errors.join('; '));
    }
    return;
  }

  const report = await services.mutationEngine.runMutationAnalysis({
    task,
    budget,
    threshold: settings.mutationScoreThreshold ?? QUALITY_POLICY_DEFAULTS.mutationScoreThreshold,
  });

  console.log('=== BENCHFORGE AI Mutation Analysis ===');
  console.log(`Task ID          : ${report.taskId}`);
  console.log(`Evaluation State : ${report.evaluationState}`);
  console.log(`Status           : ${report.status}`);
  console.log(`Generated        : ${report.generatedMutants}`);
  console.log(`Killed/Survived  : ${report.killedMutants} / ${report.survivingMutants}`);
  console.log(`Unresolved/T.O.  : ${report.unresolvedMutants ?? 0} / ${report.timeoutMutants ?? 0}`);
  console.log(`Mutation Score   : ${report.mutationScore !== null ? `${Math.round(report.mutationScore * 100)}%` : 'N/A'}`);
  if (report.blockingReasons && report.blockingReasons.length > 0) {
    console.log('Blocking Reasons :');
    for (const r of report.blockingReasons) console.log(` - ${r}`);
  }
}

main().catch((err) => {
  console.error('mutation:run failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
