import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  APPROVED_REPOSITORY,
  HARBOR_PINNED_VERSION,
  MINIMUM_DISK_FREE_BYTES,
  PYTHON_MINIMUM_VERSION,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  DiskSpaceStatus,
  DockerCapabilityStatus,
  EnvironmentCheckItem,
  EnvironmentDiagnostics,
  ToolCapabilityStatus,
} from '../../shared/types/index.ts';
import { FactoryConfigService, isConfiguredSecretValue } from '../config/FactoryConfigService.ts';
import { AtomicStorage } from '../storage/AtomicStorage.ts';

const execFileAsync = promisify(execFile);

interface ExecResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  error: string | null;
}

async function runSafeProbe(command: string, args: string[], timeoutMs = 4000, envExtras?: Record<string, string>): Promise<ExecResult> {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      timeout: timeoutMs,
      windowsHide: true,
      env: {
        PATH: process.env.PATH ?? '',
        HOME: process.env.HOME ?? '',
        LANG: process.env.LANG ?? 'C.UTF-8',
        ...envExtras,
      },
    });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim(), error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, stdout: '', stderr: '', error: msg };
  }
}

async function whichCommand(name: string): Promise<string | null> {
  const res = await runSafeProbe('which', [name], 2000);
  return res.ok && res.stdout ? res.stdout.split('\n')[0].trim() : null;
}

function parseSemverTuple(text: string): [number, number, number] | null {
  const match = text.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

export function detectHostedPreviewPolicy(): {
  runtimeEnvironment: 'HOSTED_PREVIEW' | 'LOCAL_NODE';
  localExecutionAllowed: boolean;
  reason: string;
} {
  const appUrl = process.env.APP_URL?.trim() ?? '';
  const explicitOverride = process.env.BENCHFORGE_ALLOW_LOCAL_EXECUTION === 'true';

  const isCloudAppUrl =
    Boolean(appUrl) &&
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(appUrl);

  if (isCloudAppUrl && !explicitOverride) {
    return {
      runtimeEnvironment: 'HOSTED_PREVIEW',
      localExecutionAllowed: false,
      reason:
        'Hosted preview environment detected (non-loopback APP_URL). Privileged local Git/Python/Docker HTTP execution controls are disabled; use Remote Inspection Mode or run CLI workflows locally.',
    };
  }

  return {
    runtimeEnvironment: isCloudAppUrl ? 'HOSTED_PREVIEW' : 'LOCAL_NODE',
    localExecutionAllowed: true,
    reason:
      'Local Node runtime policy allows loopback-restricted repository preparation, Python AST analysis, and baseline verification.',
  };
}

export class EnvironmentDetector {
  private readonly storage: AtomicStorage;
  private readonly configService: FactoryConfigService;

  constructor(storage: AtomicStorage, configService: FactoryConfigService) {
    this.storage = storage;
    this.configService = configService;
  }

  public async detectAndPersist(): Promise<EnvironmentDiagnostics> {
    const settings = await this.configService.getSettings();
    const policy = detectHostedPreviewPolicy();
    const workspaceWritable = await this.storage.isWorkspaceWritable();

    const venvPython = path.join(this.storage.paths.repository, '.venv', 'bin', 'python');
    const pythonCmd = fs.existsSync(venvPython) ? venvPython : 'python3';

    const [gitPath, gitVer, pyPath, pyVer, pipVer, dockerPath, dockerVer, harborPath, harborVer] =
      await Promise.all([
        whichCommand('git'),
        runSafeProbe('git', ['--version']),
        fs.existsSync(venvPython) ? Promise.resolve(venvPython) : whichCommand('python3'),
        runSafeProbe(pythonCmd, ['--version']),
        runSafeProbe(pythonCmd, ['-m', 'pip', '--version']),
        whichCommand('docker'),
        runSafeProbe('docker', ['--version']),
        whichCommand('harbor'),
        runSafeProbe('harbor', ['--version']),
      ]);

    const gitStatus: ToolCapabilityStatus = {
      available: gitVer.ok,
      version: gitVer.ok ? gitVer.stdout.replace(/^git version\s+/i, '') : null,
      executablePath: gitPath,
      meetsRequirement: gitVer.ok,
      requirementNote: 'Git CLI required for deterministic detached-HEAD local baseline clone.',
      error: gitVer.ok ? null : gitVer.error ?? 'git not found on PATH',
    };

    const pyTuple = pyVer.ok ? parseSemverTuple(pyVer.stdout) : null;
    const pyMeets = Boolean(pyTuple && (pyTuple[0] > 3 || (pyTuple[0] === 3 && pyTuple[1] >= 12)));
    const pythonStatus: ToolCapabilityStatus = {
      available: pyVer.ok,
      version: pyVer.ok ? pyVer.stdout.replace(/^Python\s+/i, '') : null,
      executablePath: pyPath,
      meetsRequirement: pyMeets,
      requirementNote: `Python >= ${PYTHON_MINIMUM_VERSION} required for target baseline & AST tooling.`,
      error: pyVer.ok
        ? pyMeets
          ? null
          : `Installed Python ${pyVer.stdout} is below required ${PYTHON_MINIMUM_VERSION}+ for final baseline parity.`
        : pyVer.error ?? 'python3 not found on PATH',
    };

    const pipStatus: ToolCapabilityStatus = {
      available: pipVer.ok,
      version: pipVer.ok ? pipVer.stdout.split('\n')[0] : null,
      executablePath: pyPath,
      meetsRequirement: pipVer.ok,
      requirementNote: 'pip required for editable baseline dependency checks and Harbor container builds.',
      error: pipVer.ok ? null : pipVer.error ?? 'pip module unavailable',
    };

    const pytestProbe = pyVer.ok
      ? await runSafeProbe(pythonCmd, ['-m', 'pytest', '--version'])
      : { ok: false, stdout: '', stderr: '', error: 'python3 unavailable' };

    const pytestStatus: ToolCapabilityStatus = {
      available: pytestProbe.ok,
      version: pytestProbe.ok ? pytestProbe.stdout.split('\n')[0] : null,
      executablePath: pyPath,
      meetsRequirement: pytestProbe.ok,
      requirementNote: 'pytest required for baseline regression verification of pallets/click.',
      error: pytestProbe.ok ? null : pytestProbe.error ?? 'pytest module unavailable',
    };

    const cloneDir = path.join(this.storage.paths.repository, APPROVED_REPOSITORY.name);
    const cloneExists = fs.existsSync(path.join(cloneDir, '.git'));
    const repoDepsProbe = pyVer.ok && cloneExists
      ? await runSafeProbe(
          pythonCmd,
          ['-c', 'import click, pytest; print(getattr(click, "__version__", "editable"))'],
          5000,
          { PYTHONPATH: path.join(cloneDir, 'src') },
        )
      : {
          ok: false,
          stdout: '',
          stderr: '',
          error: cloneExists ? 'click or pytest import failed in local clone' : 'Local repository clone not present yet',
        };

    const repoDepsStatus: ToolCapabilityStatus = {
      available: repoDepsProbe.ok,
      version: repoDepsProbe.ok ? `click ${repoDepsProbe.stdout}` : null,
      executablePath: pyPath,
      meetsRequirement: repoDepsProbe.ok,
      requirementNote: 'Editable click + pytest importable against local clone for baseline verification.',
      error: repoDepsProbe.ok ? null : repoDepsProbe.error ?? 'Baseline Python dependencies unavailable',
    };

    let dockerDaemonConnected = false;
    let dockerDaemonError: string | null = null;
    if (dockerVer.ok) {
      const infoProbe = await runSafeProbe('docker', ['info', '--format', '{{.ServerVersion}}'], 5000);
      dockerDaemonConnected = infoProbe.ok;
      dockerDaemonError = infoProbe.ok ? null : infoProbe.error ?? 'Docker daemon unreachable';
    }

    const dockerStatus: DockerCapabilityStatus = {
      available: dockerVer.ok,
      version: dockerVer.ok ? dockerVer.stdout : null,
      executablePath: dockerPath,
      daemonConnected: dockerDaemonConnected,
      meetsRequirement: dockerVer.ok && dockerDaemonConnected,
      requirementNote: 'Docker CLI and running daemon required for isolated container validation.',
      error: dockerVer.ok ? dockerDaemonError : dockerVer.error ?? 'docker CLI not found',
    };

    const harborText = harborVer.ok ? `${harborVer.stdout} ${harborVer.stderr}`.trim() : '';
    const harborMeets = Boolean(harborVer.ok && harborText.includes('0.25.'));
    const harborStatus: ToolCapabilityStatus = {
      available: harborVer.ok,
      version: harborVer.ok ? harborText || 'installed' : null,
      executablePath: harborPath,
      meetsRequirement: harborMeets,
      requirementNote: `Harbor == ${HARBOR_PINNED_VERSION} (0.25.x) required for Phase 3 NOP/Oracle task validation.`,
      error: harborVer.ok
        ? harborMeets
          ? null
          : `Harbor version mismatch; expected 0.25.x (pinned ${HARBOR_PINNED_VERSION}).`
        : harborVer.error ?? 'harbor CLI not found',
    };

    let diskSpace: DiskSpaceStatus;
    try {
      const statfsRes = await fsp.statfs(this.storage.paths.root);
      const freeBytes = Number(statfsRes.bavail) * Number(statfsRes.bsize);
      const meetsReq = freeBytes >= MINIMUM_DISK_FREE_BYTES;
      diskSpace = {
        available: true,
        freeBytes,
        requiredBytes: MINIMUM_DISK_FREE_BYTES,
        meetsRequirement: meetsReq,
        error: meetsReq
          ? null
          : `Low free disk space (${(freeBytes / (1024 ** 3)).toFixed(2)} GiB free, recommend >= ${(MINIMUM_DISK_FREE_BYTES / (1024 ** 3)).toFixed(1)} GiB for Docker builds).`,
      };
    } catch (err) {
      diskSpace = {
        available: false,
        freeBytes: null,
        requiredBytes: MINIMUM_DISK_FREE_BYTES,
        meetsRequirement: false,
        error: err instanceof Error ? err.message : 'Unable to probe workspace disk space',
      };
    }

    const blockers: string[] = [];
    if (!policy.localExecutionAllowed) {
      blockers.push('Hosted preview policy disables local execution controls; local CLI execution required.');
    }
    if (!isConfiguredSecretValue(process.env.GEMINI_API_KEY)) {
      blockers.push('GEMINI_API_KEY is not configured in server environment.');
    }
    if (!gitStatus.available) blockers.push('Git CLI unavailable.');
    if (!pythonStatus.meetsRequirement) {
      blockers.push(`Python ${PYTHON_MINIMUM_VERSION}+ not met (found ${pythonStatus.version ?? 'none'}).`);
    }
    if (!pipStatus.available) blockers.push('pip unavailable in active Python environment.');
    if (!pytestStatus.available) blockers.push('pytest unavailable in current Python environment.');
    if (!dockerStatus.meetsRequirement) blockers.push('Docker daemon unavailable.');
    if (!harborStatus.meetsRequirement) blockers.push(`Harbor ${HARBOR_PINNED_VERSION} unavailable.`);
    if (diskSpace.available && !diskSpace.meetsRequirement) {
      blockers.push(diskSpace.error ?? 'Insufficient free disk space for container images.');
    }

    const checks: EnvironmentCheckItem[] = [
      {
        id: 'runtime-policy',
        label: 'Runtime Policy',
        category: 'RUNTIME',
        installed: true,
        operational: policy.localExecutionAllowed,
        version: policy.runtimeEnvironment,
        detail: policy.reason,
        remediationCommand: policy.localExecutionAllowed ? null : 'npm run dev # run locally on http://127.0.0.1:3000',
      },
      {
        id: 'git',
        label: 'Git CLI',
        category: 'TOOLCHAIN',
        installed: gitStatus.available,
        operational: gitStatus.meetsRequirement,
        version: gitStatus.version,
        detail: gitStatus.error ?? 'Git CLI operational.',
        remediationCommand: gitStatus.available ? null : 'Install Git 2.40+ and ensure git is on PATH.',
      },
      {
        id: 'python',
        label: 'Python Interpreter',
        category: 'TOOLCHAIN',
        installed: pythonStatus.available,
        operational: pythonStatus.meetsRequirement,
        version: pythonStatus.version,
        detail: pythonStatus.error ?? `Python ${pythonStatus.version} meets >= ${PYTHON_MINIMUM_VERSION}.`,
        remediationCommand: pythonStatus.meetsRequirement ? null : 'python3.12 -m venv workspace/repository/.venv',
      },
      {
        id: 'pip',
        label: 'Python pip',
        category: 'TOOLCHAIN',
        installed: pipStatus.available,
        operational: pipStatus.meetsRequirement,
        version: pipStatus.version,
        detail: pipStatus.error ?? 'pip operational.',
        remediationCommand: pipStatus.available ? null : `${pythonCmd} -m ensurepip --upgrade`,
      },
      {
        id: 'pytest',
        label: 'pytest Runner',
        category: 'TOOLCHAIN',
        installed: pytestStatus.available,
        operational: pytestStatus.meetsRequirement,
        version: pytestStatus.version,
        detail: pytestStatus.error ?? 'pytest operational.',
        remediationCommand: pytestStatus.available ? null : `${pythonCmd} -m pip install pytest==8.3.5`,
      },
      {
        id: 'repo-deps',
        label: 'Baseline Clone Dependencies',
        category: 'TOOLCHAIN',
        installed: repoDepsStatus.available,
        operational: repoDepsStatus.meetsRequirement,
        version: repoDepsStatus.version,
        detail: repoDepsStatus.error ?? 'Editable click + pytest import succeeded.',
        remediationCommand: repoDepsStatus.available ? null : 'npm run repo:prepare && npm run baseline:verify',
      },
      {
        id: 'docker',
        label: 'Docker Engine & Daemon',
        category: 'CONTAINER',
        installed: dockerStatus.available,
        operational: dockerStatus.meetsRequirement,
        version: dockerStatus.version,
        detail: dockerStatus.error ?? 'Docker daemon responsive.',
        remediationCommand: dockerStatus.meetsRequirement ? null : 'Start Docker Desktop or dockerd daemon and verify with `docker info`.',
      },
      {
        id: 'harbor',
        label: 'Harbor CLI (0.25.0)',
        category: 'CONTAINER',
        installed: harborStatus.available,
        operational: harborStatus.meetsRequirement,
        version: harborStatus.version,
        detail: harborStatus.error ?? `Harbor ${harborStatus.version} matches pinned ${HARBOR_PINNED_VERSION}.`,
        remediationCommand: harborStatus.meetsRequirement ? null : `python3.12 -m pip install "harbor==${HARBOR_PINNED_VERSION}"`,
      },
      {
        id: 'disk-space',
        label: 'Workspace Disk Space',
        category: 'STORAGE',
        installed: diskSpace.available,
        operational: diskSpace.meetsRequirement && workspaceWritable,
        version: diskSpace.freeBytes !== null ? `${(diskSpace.freeBytes / (1024 ** 3)).toFixed(2)} GiB free` : null,
        detail: workspaceWritable
          ? diskSpace.error ?? 'Workspace writable with adequate disk headroom.'
          : 'Workspace path is not writable.',
        remediationCommand: diskSpace.meetsRequirement ? null : 'Free at least 2 GiB on the workspace volume and prune stale Docker images.',
      },
      {
        id: 'gemini-key',
        label: 'Gemini API Credential',
        category: 'CREDENTIALS',
        installed: isConfiguredSecretValue(process.env.GEMINI_API_KEY),
        operational: isConfiguredSecretValue(process.env.GEMINI_API_KEY),
        version: settings.geminiModel,
        detail: isConfiguredSecretValue(process.env.GEMINI_API_KEY)
          ? `Server-side GEMINI_API_KEY configured (model=${settings.geminiModel}).`
          : 'GEMINI_API_KEY missing or set to example placeholder in server environment.',
        remediationCommand: isConfiguredSecretValue(process.env.GEMINI_API_KEY)
          ? null
          : 'Configure GEMINI_API_KEY in server environment or .env.',
      },
    ];

    const validationReady =
      policy.localExecutionAllowed &&
      gitStatus.meetsRequirement &&
      pythonStatus.meetsRequirement &&
      pytestStatus.meetsRequirement &&
      dockerStatus.meetsRequirement &&
      harborStatus.meetsRequirement &&
      workspaceWritable &&
      diskSpace.meetsRequirement;

    const diagnostics: EnvironmentDiagnostics = {
      schemaVersion: SCHEMA_VERSION,
      checkedAt: new Date().toISOString(),
      runtimeEnvironment: policy.runtimeEnvironment,
      localExecutionAllowed: policy.localExecutionAllowed,
      localExecutionPolicyReason: policy.reason,
      nodeVersion: process.version,
      platform: `${process.platform} ${process.arch}`,
      workspacePath: this.storage.paths.root,
      workspaceWritable,
      geminiConfigured: isConfiguredSecretValue(process.env.GEMINI_API_KEY),
      geminiModel: settings.geminiModel,
      githubTokenConfigured: isConfiguredSecretValue(process.env.GITHUB_TOKEN),
      git: gitStatus,
      python: pythonStatus,
      pip: pipStatus,
      pytest: pytestStatus,
      docker: dockerStatus,
      harbor: harborStatus,
      diskSpace,
      repoDeps: repoDepsStatus,
      checks,
      overallReady: validationReady,
      blockedReason: blockers.length > 0 ? 'BLOCKED_ENVIRONMENT' : null,
      blockers,
    };

    assertValidContract('EnvironmentDiagnostics', diagnostics);
    await this.storage.writeJsonAtomic('evidence/environment-diagnostics.json', diagnostics);
    return diagnostics;
  }

  public async getLatest(): Promise<EnvironmentDiagnostics | null> {
    return this.storage.readJson<EnvironmentDiagnostics>('evidence/environment-diagnostics.json');
  }
}
