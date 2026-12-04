import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const services = createBenchforgeServices();
  const manifest = await services.collectionValidator.validateAndPersist();

  console.log('=== BENCHFORGE AI Certified Benchmark Collection Check ===');
  console.log(`Status           : ${manifest.status}`);
  console.log(`Certified Count  : ${manifest.certifiedCount} / ${manifest.targetCount}`);
  console.log(`Eligible Tasks   : ${manifest.eligibleTaskIds.length}`);
  console.log(`Baseline Commit  : ${manifest.baselineCommitSha ?? 'none'} (verified=${manifest.baselineVerified})`);
  console.log(`Diversity Passed : ${manifest.diversityVerified}`);
  console.log(`Collection Digest: ${manifest.manifestSha256.slice(0, 16)}...`);

  if (manifest.selectedTasks.length > 0) {
    console.log('\nSelected Certified Tasks:');
    for (const t of manifest.selectedTasks) {
      console.log(` - [CERTIFIED] ${t.taskId} | QI=${t.qualityIndex ?? 'N/A'} | mut=${t.mutationScore ?? 'N/A'} | prov=${t.provenance}`);
    }
  }
  if (manifest.excludedTasks.length > 0) {
    console.log('\nExcluded / Uncertified Tasks:');
    for (const t of manifest.excludedTasks) {
      console.log(` - [${t.certificationState}] ${t.taskId}: ${t.reason}`);
    }
  }
  if (manifest.reasons.length > 0) {
    console.log('\nCollection Completion Blockers:');
    for (const r of manifest.reasons) console.log(` - ${r}`);
  }
}

main().catch((err) => {
  console.error('collection:check failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
