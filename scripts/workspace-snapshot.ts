import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const services = createBenchforgeServices();
  const result = await services.snapshot.createSnapshot({ persistToDisk: true });
  console.log('=== BENCHFORGE AI Workspace Snapshot Created ===');
  console.log(`Snapshot ID   : ${result.manifest.snapshotId}`);
  console.log(`Files Included: ${result.manifest.fileCount}`);
  console.log(`Archive Bytes : ${result.buffer.length}`);
  console.log(`ZIP SHA-256   : ${result.sha256}`);
  console.log(`Saved Path    : workspace/${result.savedRelativePath}`);
}

main().catch((err) => {
  console.error('workspace:snapshot failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
