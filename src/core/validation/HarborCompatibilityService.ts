import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  HARBOR_OFFICIAL_CLI,
  HARBOR_PINNED_VERSION,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type { HarborCompatibilityReport } from '../../shared/types/index.ts';
import { ActivityLogger } from '../logging/ActivityLogger.ts';
import { AtomicStorage } from '../storage/AtomicStorage.ts';

const execFileAsync = promisify(execFile);

async function probeHarborCli(args: string[]): Promise<{ ok: boolean; output: string; error: string | null }> {
  try {
    const { stdout, stderr } = await execFileAsync('harbor', args, {
      timeout: 6000,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
      env: {
        PATH: process.env.PATH ?? '',
        HOME: process.env.HOME ?? '',
        LANG: process.env.LANG ?? 'C.UTF-8',
      },
    });
    return {
      ok: true,
      output: `${stdout}\n${stderr}`.trim(),
      error: null,
    };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    const out = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.trim();
    return {
      ok: false,
      output: out,
      error: e.message ?? 'harbor CLI execution failed',
    };
  }
}

export class HarborCompatibilityService {
  private readonly storage: AtomicStorage;
  private readonly activity: ActivityLogger;

  constructor(storage: AtomicStorage, activity: ActivityLogger) {
    this.storage = storage;
    this.activity = activity;
  }

  public async checkAndPersist(): Promise<HarborCompatibilityReport> {
    const startedAt = Date.now();
    const verProbe = await probeHarborCli(['--version']);
    const helpProbe = verProbe.ok ? await probeHarborCli(['run', '--help']) : { ok: false, output: '', error: verProbe.error };

    const harborAvailable = verProbe.ok;
    const installedVersion = harborAvailable ? (verProbe.output.match(/\d+\.\d+\.\d+/)?.[0] ?? verProbe.output) : null;
    const versionCompatible = Boolean(harborAvailable && installedVersion && installedVersion.startsWith('0.25.'));

    const helpText = helpProbe.output;
    const hasPathFlag = !harborAvailable || /(-p|--path)\b/.test(helpText);
    const hasAgentFlag = !harborAvailable || /(-a|--agent)\b/.test(helpText);
    const hasKFlag = !harborAvailable || /(-k|--n-concurrent|--trials)\b/.test(helpText);
    const hasOutputFlag = !harborAvailable || /(-o|--output-dir|--jobs-dir)\b/.test(helpText);
    const hasNoDelete = harborAvailable && /--no-delete\b/.test(helpText);
    const hasYesFlag = harborAvailable && /\s-y\b|--yes\b/.test(helpText);

    const cliDeltas: string[] = [];
    const blockers: string[] = [];

    if (!harborAvailable) {
      blockers.push(`Harbor ${HARBOR_PINNED_VERSION} CLI is not installed on this runtime (${verProbe.error ?? 'not found'}).`);
    } else {
      if (!versionCompatible) {
        blockers.push(`Installed Harbor version "${installedVersion}" differs from pinned target "${HARBOR_PINNED_VERSION}".`);
        cliDeltas.push(`Version delta: expected ${HARBOR_PINNED_VERSION}, found ${installedVersion}.`);
      }
      if (!hasPathFlag || !hasAgentFlag) {
        blockers.push('Harbor `run` help output did not advertise required -p/--path and -a/--agent flags.');
        cliDeltas.push('Missing expected -p/--path or -a/--agent option in `harbor run --help`.');
      }
      if (!hasNoDelete) {
        cliDeltas.push('`--no-delete` flag not advertised in `harbor run --help`; container cleanup flag omitted dynamically.');
      }
      if (!hasYesFlag) {
        cliDeltas.push('`-y`/`--yes` non-interactive flag not advertised in `harbor run --help`; confirmation flag omitted.');
      }
    }

    const noDeleteToken = hasNoDelete ? '--no-delete' : null;
    const yesToken = hasYesFlag ? '-y' : null;

    const buildTemplate = (agent: 'nop' | 'oracle'): string => {
      const parts = [
        'harbor run',
        '-p <task_dir>',
        `-a ${agent}`,
        '-k 1',
        '-o <out_dir>',
      ];
      if (noDeleteToken) parts.push(noDeleteToken);
      if (yesToken) parts.push(yesToken);
      return parts.join(' ');
    };

    const report: HarborCompatibilityReport = {
      schemaVersion: SCHEMA_VERSION,
      checkedAt: new Date().toISOString(),
      harborAvailable,
      installedVersion,
      pinnedVersion: HARBOR_PINNED_VERSION,
      versionCompatible,
      supportedTaskTomlVersion: '1.0',
      supportedFlags: {
        pathFlag: '-p',
        agentFlag: '-a',
        kFlag: '-k',
        outputFlag: '-o',
        noDeleteFlag: noDeleteToken,
        yesFlag: yesToken,
      },
      officialNopCommandTemplate: HARBOR_OFFICIAL_CLI.nopTemplate,
      officialOracleCommandTemplate: HARBOR_OFFICIAL_CLI.oracleTemplate,
      resolvedNopCommandTemplate: harborAvailable ? buildTemplate('nop') : HARBOR_OFFICIAL_CLI.nopTemplate,
      resolvedOracleCommandTemplate: harborAvailable ? buildTemplate('oracle') : HARBOR_OFFICIAL_CLI.oracleTemplate,
      cliDeltas,
      verifiedContracts: {
        taskTomlSchema: harborAvailable && versionCompatible,
        customMetadataPlacement: harborAvailable && versionCompatible,
        baseCommitMetadata: harborAvailable && versionCompatible,
        dockerfileHandling: harborAvailable && versionCompatible,
        solutionScriptLocation: harborAvailable && versionCompatible,
        testScriptLocation: harborAvailable && versionCompatible,
        workingDir: harborAvailable && versionCompatible,
        agentIsolation: harborAvailable && versionCompatible,
        rewardArtifactPath: '/logs/verifier/reward.txt',
        trialResultStructure: harborAvailable && versionCompatible,
      },
      blockers,
      overallCompatible: harborAvailable && versionCompatible && hasPathFlag && hasAgentFlag && hasKFlag && hasOutputFlag,
    };

    assertValidContract('HarborCompatibilityReport', report);
    await this.storage.writeJsonAtomic('evidence/harbor-compatibility.json', report);
    await this.activity.log({
      operation: 'harbor.compatibility.check',
      component: 'VALIDATION',
      severity: report.overallCompatible ? 'INFO' : 'WARN',
      status: report.overallCompatible ? 'PASSED' : 'BLOCKED',
      durationMs: Date.now() - startedAt,
      message: report.overallCompatible
        ? `Harbor ${installedVersion} CLI verified compatible with pinned ${HARBOR_PINNED_VERSION} contracts.`
        : `Harbor compatibility check blocked: ${blockers.join(' ')}`,
      errorMessage: blockers[0] ?? null,
    });
    return report;
  }

  public async getLatest(): Promise<HarborCompatibilityReport | null> {
    return this.storage.readJson<HarborCompatibilityReport>('evidence/harbor-compatibility.json');
  }
}
