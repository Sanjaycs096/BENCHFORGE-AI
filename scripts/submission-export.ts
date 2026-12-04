import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const requireComplete = args.includes('--require-complete');
  const outIdx = args.indexOf('--out');
  const outDir = outIdx !== -1 && outIdx + 1 < args.length ? args[outIdx + 1] : undefined;

  const services = createBenchforgeServices();
  await services.releaseReadiness.evaluateAndPersist();
  const res = await services.submissionExporter.exportSubmission({
    outDir,
    requireComplete,
  });

  console.log('=== BENCHFORGE AI Submission Export ===');
  console.log(`Output Directory : ${res.outputDir}`);
  console.log(`Export Status    : ${res.manifest.exportStatus}`);
  console.log(`Exported Tasks   : ${res.manifest.exportedTaskIds.length}`);
  console.log(`Checksums Entries: ${res.checksumsCount}`);
  if (res.manifest.limitations.length > 0) {
    console.log('Notes / Blockers :');
    for (const l of res.manifest.limitations) {
      console.log(`  - ${l}`);
    }
  }
}

main().catch((err) => {
  console.error('submission:export failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
