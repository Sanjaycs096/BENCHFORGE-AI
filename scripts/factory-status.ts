import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const services = createBenchforgeServices();
  const [runs, tasks, usage] = await Promise.all([
    services.orchestrator.listRuns(),
    services.tasks.listTasks(),
    services.gemini.getUsageStats(),
  ]);

  console.log('=== BENCHFORGE AI Factory Status ===');
  console.log(`Registered Tasks : ${tasks.length}`);
  console.log(`Total Runs       : ${runs.length}`);
  console.log(`Gemini Budgets   : ${usage.requestsUsed}/${usage.requestBudget} reqs, ${usage.totalTokensUsed}/${usage.tokenBudget} tokens`);

  if (runs.length > 0) {
    const latest = runs[0];
    console.log(`\nLatest Run       : ${latest.runId}`);
    console.log(`  Mode/Status    : ${latest.generationMode} / ${latest.status}`);
    console.log(`  Stage          : ${latest.currentStage}`);
    console.log(`  Counts         : accepted=${latest.acceptedCount}/${latest.targetTaskCount}, rejected=${latest.rejectedCount}, failed=${latest.failedCount}`);
    console.log(`  Started At     : ${latest.startedAt}`);
    console.log(`  Finished At    : ${latest.finishedAt ?? 'running/incomplete'}`);
  }

  if (tasks.length > 0) {
    console.log('\nRegistered Tasks:');
    for (const t of tasks) {
      console.log(
        ` - ${t.taskId} | state=${t.lifecycleState ?? 'LEGACY'} | cert=${t.certificationState} | static=${t.staticValidation?.overallStatus ?? 'N/A'} | ${t.title}`,
      );
    }
  }
}

main().catch((err) => {
  console.error('factory:status failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
