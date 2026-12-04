import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const services = createBenchforgeServices();
  const manifest = await services.repository.verifyLocalBaseline();
  console.log('=== BENCHFORGE AI Baseline Verification ===');
  console.log(`Commit Hash      : ${manifest.commitHash}`);
  console.log(`Acquisition Mode : ${manifest.acquisitionMode}`);
  console.log(`Status           : ${manifest.verificationStatus}`);
  console.log(`Clean Tree       : ${manifest.workingTreeClean}`);
  console.log(`Test Status      : ${manifest.testResult.status} (exit=${manifest.testResult.exitCode})`);
  console.log(`Passed / Failed  : ${manifest.testResult.passedCount ?? 0} / ${manifest.testResult.failedCount ?? 0}`);
  console.log(`Verified At      : ${manifest.verifiedAt ?? 'NOT VERIFIED'}`);
}

main().catch((err) => {
  console.error('baseline:verify failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
