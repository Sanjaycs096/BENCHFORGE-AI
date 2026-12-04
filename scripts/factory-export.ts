import 'dotenv/config';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const services = createBenchforgeServices();
  const exportDir = services.storage.resolveInWorkspace('exports');
  await fsp.mkdir(exportDir, { recursive: true });

  const tasks = await services.tasks.listTasks();
  console.log('=== BENCHFORGE AI Factory Export ===');
  for (const t of tasks) {
    const zip = await services.tasks.exportTaskZip(t.taskId);
    if (zip) {
      const outPath = path.join(exportDir, zip.filename);
      await fsp.writeFile(outPath, zip.buffer);
      console.log(`Exported task ZIP  : ${outPath} (${zip.buffer.length} bytes, sha256=${zip.sha256.slice(0, 12)})`);
    }
  }

  const runs = await services.orchestrator.listRuns();
  if (runs.length > 0) {
    const batch = await services.tasks.exportRunBatchZip(runs[0].runId);
    if (batch) {
      const outPath = path.join(exportDir, batch.filename);
      await fsp.writeFile(outPath, batch.buffer);
      console.log(`Exported batch ZIP : ${outPath} (${batch.buffer.length} bytes, sha256=${batch.sha256.slice(0, 12)})`);
    }
  }
}

main().catch((err) => {
  console.error('factory:export failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
