import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const services = createBenchforgeServices();
  const report = await services.harborCompat.checkAndPersist();

  console.log('=== BENCHFORGE AI Harbor 0.25.0 Compatibility Probe ===');
  console.log(`Checked At       : ${report.checkedAt}`);
  console.log(`Harbor CLI       : ${report.harborAvailable ? `INSTALLED (${report.installedVersion})` : 'NOT INSTALLED'}`);
  console.log(`Pinned Version   : ${report.pinnedVersion}`);
  console.log(`Overall Compat   : ${report.overallCompatible ? 'COMPATIBLE' : 'BLOCKED'}`);
  console.log(`NOP Template     : ${report.resolvedNopCommandTemplate}`);
  console.log(`Oracle Template  : ${report.resolvedOracleCommandTemplate}`);
  if (report.cliDeltas.length > 0) {
    console.log('\nCLI Deltas:');
    for (const d of report.cliDeltas) console.log(` - ${d}`);
  }
  if (report.blockers.length > 0) {
    console.log('\nBlockers:');
    for (const b of report.blockers) console.log(` - ${b}`);
  }
}

main().catch((err) => {
  console.error('harbor:check failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
