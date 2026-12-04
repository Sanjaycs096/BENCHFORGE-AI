import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const strict = process.argv.includes('--strict');
  const services = createBenchforgeServices();
  const readiness = await services.releaseReadiness.evaluateAndPersist();
  const check = await services.submissionExporter.checkSubmissionReadiness();

  console.log('=== BENCHFORGE AI Submission Readiness Check ===');
  console.log(`Overall Status   : ${check.overallStatus}`);
  console.log(`Classifications  : ${readiness.classifications.join(', ')}`);
  console.log(`Secret Scan Clean: ${check.secretScanClean ? 'YES' : 'NO'}`);
  console.log(`Official Harbor  : ${check.officialValidatedCount}/${check.requiredTaskCount}`);
  console.log(`Certified Tasks  : ${check.certifiedCount}/${check.requiredTaskCount}`);
  console.log(`Submission Ready : ${check.submissionReady ? 'YES' : 'NO'}`);

  for (const item of check.checks) {
    console.log(`  [${item.status}] ${item.label}: ${item.detail}`);
  }
  if (check.blockers.length > 0) {
    console.log('Blockers:');
    for (const b of check.blockers) {
      console.log(`  - ${b}`);
    }
  }

  if (!check.secretScanClean || (strict && !check.submissionReady)) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('submission:check failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
