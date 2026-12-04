import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const resumeIdx = args.indexOf('--resume');
  const resumeRunId = resumeIdx !== -1 ? args[resumeIdx + 1] : undefined;
  const countIdx = args.indexOf('--count');
  const targetTaskCount = countIdx !== -1 ? Number(args[countIdx + 1]) || 5 : 5;
  const modelIdx = args.indexOf('--model');
  const aiModel = modelIdx !== -1 ? args[modelIdx + 1] : undefined;
  const draftPreview = args.includes('--draft-preview');

  const services = createBenchforgeServices();
  const baseline = await services.repository.getBaselineManifest();
  console.log('=== BENCHFORGE AI Feature Task Factory ===');
  console.log(`Baseline Status : ${baseline.verificationStatus} (${baseline.commitHash ?? 'none'})`);

  const manifest = resumeRunId
    ? await (async () => {
        console.log(`Resuming Run    : ${resumeRunId}`);
        return services.orchestrator.resumeRun(resumeRunId, { awaitCompletion: true });
      })()
    : await (async () => {
        console.log(`Target Count    : ${targetTaskCount}`);
        console.log(`Requested Mode  : ${draftPreview ? 'HOSTED_PREVIEW_DRAFT (explicit flag)' : 'LOCAL_VERIFIED'}`);
        return services.orchestrator.startRun({
          targetTaskCount,
          aiModel,
          generationMode: draftPreview ? 'HOSTED_PREVIEW_DRAFT' : 'LOCAL_VERIFIED',
          awaitCompletion: true,
        });
      })();

  console.log(`\nRun ID          : ${manifest.runId}`);
  console.log(`Final Status    : ${manifest.status}`);
  console.log(`Accepted Tasks  : ${manifest.acceptedCount}/${manifest.targetTaskCount}`);
  console.log(`Rejected        : ${manifest.rejectedCount}`);
  console.log(`Failed          : ${manifest.failedCount}`);
  console.log(`Requests/Tokens : ${manifest.requestsUsedInRun} reqs / ${manifest.tokensUsedInRun} tokens`);
  console.log(`Models Used     : ${manifest.actualModelsUsed.join(', ') || 'none'}`);
  if (manifest.errorMessage) {
    console.log(`Error           : ${manifest.errorMessage}`);
  }
  for (const cand of manifest.candidates) {
    console.log(` - [${cand.lifecycleState}] ${cand.candidateId} (${cand.taskId ?? 'no-task'}): ${cand.title}`);
  }

  if (manifest.status === 'FAILED' || manifest.status === 'BLOCKED') {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('factory:generate failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
