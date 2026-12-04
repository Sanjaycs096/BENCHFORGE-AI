import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const taskIdx = args.indexOf('--task');
  const targetTaskId = taskIdx !== -1 ? args[taskIdx + 1] : undefined;

  const services = createBenchforgeServices();
  const tasks = await services.tasks.listTasks();
  const targets = targetTaskId ? tasks.filter((t) => t.taskId === targetTaskId) : tasks;

  console.log('=== BENCHFORGE AI Quality Passport Cryptographic Verification ===');
  if (targets.length === 0) {
    console.log('No tasks found.');
    return;
  }

  let staleOrInvalid = 0;
  for (const t of targets) {
    const check = await services.passportService.verifyPassport(t.taskId);
    if (!check.found) {
      console.log(` - [MISSING] ${t.taskId}: No quality_passport.json generated yet.`);
      continue;
    }
    if (check.stale || (!check.valid && check.passport?.certificationState === 'CERTIFIED')) {
      staleOrInvalid += 1;
    }
    console.log(
      ` - [${check.stale ? 'STALE' : check.passport?.status ?? 'UNKNOWN'}] ${t.taskId} | kind=${check.passport?.reportKind} | digest=${check.passport?.canonicalDigestSha256?.slice(0, 12)} | validCert=${check.valid}`,
    );
    for (const r of check.reasons) console.log(`     * ${r}`);
  }

  if (staleOrInvalid > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('passport:verify failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
