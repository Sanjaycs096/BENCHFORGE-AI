import 'dotenv/config';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const forceOverwrite = args.includes('--force');
  const zipArg = args.find((a) => !a.startsWith('--'));
  if (!zipArg) {
    console.error('Usage: npm run workspace:restore -- <path-to-snapshot.zip> [--force]');
    process.exit(1);
  }
  const resolvedZip = path.resolve(process.cwd(), zipArg);
  if (!fs.existsSync(resolvedZip)) {
    console.error(`Snapshot ZIP file not found: ${resolvedZip}`);
    process.exit(1);
  }

  const services = createBenchforgeServices();
  const buffer = await fsp.readFile(resolvedZip);
  const restored = await services.snapshot.restoreSnapshot(buffer, { forceOverwrite });
  console.log('=== BENCHFORGE AI Workspace Snapshot Restored ===');
  console.log(`Snapshot ID   : ${restored.snapshotId}`);
  console.log(`Restored Files: ${restored.restoredFiles}`);
  console.log(`Baseline SHA  : ${restored.manifest.baselineCommitSha ?? 'none'}`);
}

main().catch((err) => {
  console.error('workspace:restore failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
