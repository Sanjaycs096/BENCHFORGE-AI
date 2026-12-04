import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';
import { resolveSafePath } from '../src/core/storage/AtomicStorage.ts';
import type { StructuredFeatureContract } from '../src/shared/types/index.ts';

async function main(): Promise<void> {
  const services = createBenchforgeServices();
  const [tasks, baseline] = await Promise.all([
    services.tasks.listTasks(),
    services.repository.getBaselineManifest(),
  ]);

  console.log('=== BENCHFORGE AI Task Static & Certification Check ===');
  if (tasks.length === 0) {
    console.log('No registered tasks found in workspace/tasks.');
    return;
  }

  let failedCount = 0;
  for (const t of tasks) {
    if (!t.novelty || !t.testManifest || !t.solutionProposal || !t.traceability) {
      console.log(` - [SKIP] ${t.taskId}: missing full Phase 2 metadata.`);
      continue;
    }
    const report = await services.staticValidator.validatePackage({
      taskAbsDir: resolveSafePath(services.storage.paths.tasks, t.taskId),
      expectedCommitSha: baseline.commitHash ?? t.baselineCommitSha,
      contract: t.contract as StructuredFeatureContract,
      novelty: t.novelty,
      diversityDecision: null,
      testManifest: t.testManifest,
      solutionProposal: t.solutionProposal,
      traceability: t.traceability,
    });
    if (report.overallStatus !== 'PASSED') {
      failedCount += 1;
    }
    const mutScore =
      t.mutation?.mutationScore !== null && t.mutation?.mutationScore !== undefined
        ? `${Math.round(t.mutation.mutationScore * 100)}%`
        : t.mutation?.evaluationState ?? 'NOT_RUN';
    const qIdx = t.qualityEvaluation?.qualityIndex ?? 'N/A';
    const passportCheck = await services.passportService.verifyPassport(t.taskId);

    console.log(
      ` - [STATIC=${report.overallStatus} | CERT=${t.certificationState}] ${t.taskId} | mutation=${mutScore} | qualityIndex=${qIdx} | passport=${passportCheck.found ? (passportCheck.stale ? 'STALE' : passportCheck.passport?.status) : 'NONE'}`,
    );
    for (const err of report.blockingFailures) {
      console.log(`     BLOCKING: ${err}`);
    }
  }

  if (failedCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('tasks:check failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
