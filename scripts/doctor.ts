import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const services = createBenchforgeServices();
  const [diag, compat] = await Promise.all([
    services.environment.detectAndPersist(),
    services.harborCompat.checkAndPersist(),
  ]);

  await services.activity.log({
    operation: 'cli.doctor',
    component: 'ENVIRONMENT',
    severity: diag.blockers.length > 0 ? 'WARN' : 'INFO',
    status: 'PASSED',
    message: `CLI doctor completed (${diag.blockers.length} blocker(s), overallReady=${Boolean(diag.overallReady)}).`,
  });

  console.log('=== BENCHFORGE AI Environment Doctor (Phase 3) ===');
  console.log(`Checked At       : ${diag.checkedAt}`);
  console.log(`Runtime Mode     : ${diag.runtimeEnvironment} (localExecutionAllowed=${diag.localExecutionAllowed})`);
  console.log(`Overall Ready    : ${diag.overallReady ? 'READY' : `BLOCKED (${diag.blockedReason ?? 'CHECKS_FAILED'})`}`);
  console.log(`Node.js          : ${diag.nodeVersion}`);
  console.log(`Platform         : ${diag.platform}`);
  console.log(`Workspace        : ${diag.workspacePath} (writable=${diag.workspaceWritable})`);
  console.log(`GEMINI_API_KEY   : ${diag.geminiConfigured ? 'configured' : 'NOT SET'}`);
  console.log(`GEMINI_MODEL     : ${diag.geminiModel}`);
  console.log(`Git              : ${diag.git.available ? diag.git.version : `UNAVAILABLE (${diag.git.error})`}`);
  console.log(`Python           : ${diag.python.available ? `${diag.python.version} (meets >=3.12: ${diag.python.meetsRequirement})` : 'UNAVAILABLE'}`);
  console.log(`pip              : ${diag.pip?.available ? diag.pip.version : 'UNAVAILABLE'}`);
  console.log(`pytest           : ${diag.pytest.available ? diag.pytest.version : 'UNAVAILABLE'}`);
  console.log(`Repo Deps        : ${diag.repoDeps ? `${diag.repoDeps.available} (${diag.repoDeps.requirementNote})` : 'UNAVAILABLE'}`);
  console.log(`Docker           : ${diag.docker.available ? `${diag.docker.version} (daemon=${diag.docker.daemonConnected})` : 'UNAVAILABLE'}`);
  console.log(`Harbor (0.25.x)  : ${diag.harbor.available ? `${diag.harbor.version} (compatible=${compat.overallCompatible})` : 'UNAVAILABLE'}`);
  if (diag.diskSpace) {
    const freeGb = diag.diskSpace.freeBytes !== null ? (diag.diskSpace.freeBytes / (1024 ** 3)).toFixed(2) : 'unknown';
    const reqGb = (diag.diskSpace.requiredBytes / (1024 ** 3)).toFixed(2);
    console.log(`Disk Space       : ${freeGb} GiB free (min ${reqGb} GiB, meets=${diag.diskSpace.meetsRequirement})`);
  }

  if (diag.checks && diag.checks.length > 0) {
    console.log('\nStructured Readiness Checks:');
    for (const c of diag.checks) {
      const icon = c.operational ? 'PASS' : c.installed ? 'WARN' : 'FAIL';
      console.log(` - [${icon}] ${c.label}: ${c.detail}`);
      if (!c.operational && c.remediationCommand) {
        console.log(`     Remediation: ${c.remediationCommand}`);
      }
    }
  }

  if (diag.blockers.length > 0) {
    console.log('\nBlockers for local Harbor 0.25.0 validation & Phase 3 certification:');
    for (const b of diag.blockers) {
      console.log(` - ${b}`);
    }
  } else {
    console.log('\nAll environment prerequisites satisfied.');
  }
}

main().catch((err) => {
  console.error('Doctor failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
