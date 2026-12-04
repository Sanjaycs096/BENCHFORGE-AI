import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';
import { QUALITY_POLICY_DEFAULTS } from '../src/shared/constants/index.ts';
import { deriveTaskCertificationState } from '../src/shared/schemas/index.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const taskIdx = args.indexOf('--task');
  const targetTaskId = taskIdx !== -1 ? args[taskIdx + 1] : undefined;

  const services = createBenchforgeServices();
  const [settings, baseline, allTasks] = await Promise.all([
    services.config.getSettings(),
    services.repository.getBaselineManifest(),
    services.tasks.listTasks(),
  ]);

  const tasksToAssess = targetTaskId ? allTasks.filter((t) => t.taskId === targetTaskId) : allTasks;
  if (tasksToAssess.length === 0) {
    console.log('No matching tasks found to evaluate.');
    return;
  }

  const mutThreshold = settings.mutationScoreThreshold ?? QUALITY_POLICY_DEFAULTS.mutationScoreThreshold;
  const qualityThreshold = settings.qualityThreshold ?? QUALITY_POLICY_DEFAULTS.qualityThreshold;

  console.log('=== BENCHFORGE AI Quality & Gate Assessment ===');
  for (const task of tasksToAssess) {
    const qEval = services.qualityEvaluator.evaluateTask({
      task,
      baselineVerified: baseline.verificationStatus === 'VERIFIED' || task.baselineVerificationStatus === 'VERIFIED',
      mutationThreshold: mutThreshold,
      qualityThreshold,
    });
    const updated = { ...task, qualityEvaluation: qEval, updatedAt: new Date().toISOString() };
    const certState = deriveTaskCertificationState(updated, mutThreshold, qualityThreshold);
    const passport = await services.passportService.generateAndPersist({
      task: updated,
      mutationThreshold: mutThreshold,
      qualityThreshold,
      generationModel: settings.geminiModel,
    });
    updated.passportPath = passport.storedPath ?? null;
    updated.passportStatus = certState === 'CERTIFIED' ? 'CERTIFIED' : 'ASSESSMENT_ONLY';
    await services.tasks.registerTask(updated);

    console.log(
      ` - [${certState}] ${task.taskId} | qualityIndex=${qEval.qualityIndex ?? 'N/A'} | failedGates=${qEval.failedMandatoryGateIds.length}/15 | passport=${passport.reportKind}`,
    );
  }
  await services.collectionValidator.validateAndPersist();
}

main().catch((err) => {
  console.error('quality:assess failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
