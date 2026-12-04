import 'dotenv/config';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--out');
  const outDir = path.resolve(process.cwd(), outIdx !== -1 ? args[outIdx + 1] : 'workspace/evidence/exports');
  await fsp.mkdir(outDir, { recursive: true });

  const services = createBenchforgeServices();
  const artifacts = await services.evidence.listArtifacts();

  console.log('=== BENCHFORGE AI Evidence Bundle Export ===');
  console.log(`Output Directory : ${outDir}`);
  let exported = 0;

  for (const item of artifacts) {
    if (!item.available || !item.formats.includes('json')) {
      console.log(` - [SKIP] ${item.id}: ${item.unavailableReason ?? 'unavailable'}`);
      continue;
    }
    const payload = await services.evidence.getDownloadPayload(item.id, 'json');
    if (!payload) continue;
    const target = path.join(outDir, payload.filename);
    await fsp.writeFile(target, payload.body, 'utf8');
    exported += 1;
    console.log(` - [SAVED] ${payload.filename} (sha256=${payload.sha256.slice(0, 12)})`);
  }

  console.log(`\nExported ${exported} JSON evidence artifact(s) to ${outDir}.`);
}

main().catch((err) => {
  console.error('evidence:export failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
