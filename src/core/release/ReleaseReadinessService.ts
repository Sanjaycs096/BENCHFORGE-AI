import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  HARBOR_PINNED_VERSION,
  QUALITY_POLICY_DEFAULTS,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  ReadinessDimensionStatus,
  ReadinessStatus,
  ReleaseReadinessReport,
  TaskWithDerivedCertification,
} from '../../shared/types/index.ts';
import { FactoryConfigService } from '../config/FactoryConfigService.ts';
import { EnvironmentDetector } from '../environment/EnvironmentDetector.ts';
import { GeminiProvider } from '../gemini/GeminiProvider.ts';
import { RepositoryManager } from '../repository/RepositoryManager.ts';
import { AtomicStorage } from '../storage/AtomicStorage.ts';
import { TaskRegistryService } from '../tasks/TaskRegistryService.ts';
import { CollectionValidator } from '../validation/CollectionValidator.ts';
import { HarborCompatibilityService } from '../validation/HarborCompatibilityService.ts';

const SECRET_SCAN_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'Google API key literal', regex: /AIza[0-9A-Za-z_-]{25,}/ },
  { label: 'GitHub PAT literal', regex: /ghp_[0-9A-Za-z]{25,}/ },
  { label: 'GitHub fine-grained PAT literal', regex: /github_pat_[0-9A-Za-z_]{30,}/ },
  { label: 'Secret token literal', regex: /\bsk-[0-9A-Za-z_-]{25,}\b/ },
  {
    label: 'Assigned GEMINI_API_KEY value',
    regex: /GEMINI_API_KEY\s*=\s*["']?(?!MY_GEMINI_API_KEY|\$\{|process\.env)[A-Za-z0-9_-]{20,}["']?/,
  },
];

export async function scanRepositoryForSecrets(projectRoot: string): Promise<{
  clean: boolean;
  findings: string[];
}> {
  const findings: string[] = [];
  const scanTargets = ['src', 'scripts', 'config', 'docs', 'README.md', '.env.example', 'package.json'];
  const skipDirs = new Set(['node_modules', 'dist', 'workspace', '.git', 'submission', '.venv']);

  const scanFile = async (absFile: string): Promise<void> => {
    const ext = path.extname(absFile).toLowerCase();
    if (ext && !['.ts', '.tsx', '.js', '.mjs', '.cjs', '.py', '.json', '.md', '.txt', '.example', '.toml', '.sh', '.css', '.html'].includes(ext)) {
      return;
    }
    const content = await fsp.readFile(absFile, 'utf8');
    const rel = path.relative(projectRoot, absFile).split(path.sep).join('/');
    for (const pat of SECRET_SCAN_PATTERNS) {
      if (pat.regex.test(content)) {
        findings.push(`${rel}: detected ${pat.label}`);
      }
    }
  };

  const walk = async (absTarget: string): Promise<void> => {
    if (!fs.existsSync(absTarget)) return;
    const stat = await fsp.lstat(absTarget);
    if (stat.isSymbolicLink()) return;
    if (stat.isFile()) {
      await scanFile(absTarget);
      return;
    }
    if (!stat.isDirectory()) return;
    const base = path.basename(absTarget);
    if (skipDirs.has(base)) return;

    const entries = await fsp.readdir(absTarget, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === '.env' || entry.name.startsWith('.env.local')) {
        continue;
      }
      await walk(path.join(absTarget, entry.name));
    }
  };

  for (const relTarget of scanTargets) {
    await walk(path.join(projectRoot, relTarget));
  }

  return {
    clean: findings.length === 0,
    findings,
  };
}

export class ReleaseReadinessService {
  private readonly storage: AtomicStorage;
  private readonly config: FactoryConfigService;
  private readonly environment: EnvironmentDetector;
  private readonly gemini: GeminiProvider;
  private readonly repository: RepositoryManager;
  private readonly tasks: TaskRegistryService;
  private readonly harborCompat: HarborCompatibilityService;
  private readonly collectionValidator: CollectionValidator;
  private readonly projectRoot: string;

  constructor(deps: {
    storage: AtomicStorage;
    config: FactoryConfigService;
    environment: EnvironmentDetector;
    gemini: GeminiProvider;
    repository: RepositoryManager;
    tasks: TaskRegistryService;
    harborCompat: HarborCompatibilityService;
    collectionValidator: CollectionValidator;
    projectRoot?: string;
  }) {
    this.storage = deps.storage;
    this.config = deps.config;
    this.environment = deps.environment;
    this.gemini = deps.gemini;
    this.repository = deps.repository;
    this.tasks = deps.tasks;
    this.harborCompat = deps.harborCompat;
    this.collectionValidator = deps.collectionValidator;
    this.projectRoot = deps.projectRoot ?? process.cwd();
  }

  public async evaluateAndPersist(options?: { runCompatProbe?: boolean }): Promise<ReleaseReadinessReport> {
    const [
      settings,
      genConfig,
      envDiag,
      baseline,
      allTasks,
      latestConn,
      latestStruct,
      compatCached,
      secretScan,
    ] = await Promise.all([
      this.config.getSettings(),
      this.config.getGenerationConfig(),
      this.environment.detectAndPersist(),
      this.repository.getBaselineManifest(),
      this.tasks.listTasks(),
      this.gemini.getLatestConnectionTest(),
      this.gemini.getLatestStructuredTest(),
      this.harborCompat.getLatest(),
      scanRepositoryForSecrets(this.projectRoot),
    ]);

    const compat = options?.runCompatProbe ? await this.harborCompat.checkAndPersist() : compatCached;
    const collection = await this.collectionValidator.validateAndPersist(
      genConfig.targetTaskCount || QUALITY_POLICY_DEFAULTS.targetCollectionCount,
    );

    const distReady =
      fs.existsSync(path.join(this.projectRoot, 'dist', 'index.html')) &&
      fs.existsSync(path.join(this.projectRoot, 'dist', 'assets'));
    const lockfilePresent = fs.existsSync(path.join(this.projectRoot, 'package-lock.json'));
    const targetCount = genConfig.targetTaskCount || QUALITY_POLICY_DEFAULTS.targetCollectionCount;

    const baselineVerified = baseline.verificationStatus === 'VERIFIED';
    const geminiConfigured = envDiag.geminiConfigured;
    const geminiProbed =
      geminiConfigured &&
      latestConn?.status === 'PASSED' &&
      latestStruct?.status === 'PASSED';

    const dockerReady = envDiag.docker.meetsRequirement;
    const harborReady = envDiag.harbor.meetsRequirement && Boolean(compat ? compat.overallCompatible : true);

    const generatedTaskCount = allTasks.length;
    const officialValidatedCount =
      collection.officialValidatedCount ??
      allTasks.filter(
        (t: TaskWithDerivedCertification) =>
          t.officialStatus === 'HARBOR_VALIDATED' ||
          t.officialStatus === 'QUALITY_ASSESSED' ||
          t.officialStatus === 'INTERNALLY_CERTIFIED',
      ).length;
    const certifiedCount = collection.certifiedCount;
    const collectionComplete = collection.status === 'COMPLETE';
    const submissionReady =
      distReady &&
      lockfilePresent &&
      secretScan.clean &&
      baselineVerified &&
      officialValidatedCount >= targetCount &&
      certifiedCount >= targetCount &&
      collectionComplete;

    const dimensions: ReadinessDimensionStatus[] = [
      {
        id: 'source_build',
        label: 'Production Frontend/Backend Build (dist/)',
        status: distReady ? 'READY' : 'NOT_RUN',
        detail: distReady
          ? 'Compiled Vite frontend bundle present under dist/.'
          : 'dist/ production build artifacts have not been generated yet.',
        remediationCommand: distReady ? null : 'npm run build',
      },
      {
        id: 'lockfile',
        label: 'Deterministic Dependency Lockfile',
        status: lockfilePresent ? 'READY' : 'FAILED',
        detail: lockfilePresent
          ? 'package-lock.json present for reproducible npm ci installs.'
          : 'package-lock.json missing.',
        remediationCommand: lockfilePresent ? null : 'npm install --package-lock-only',
      },
      {
        id: 'secret_scan',
        label: 'Secret Hygiene Scan',
        status: secretScan.clean ? 'READY' : 'FAILED',
        detail: secretScan.clean
          ? 'Zero hardcoded API keys or tokens detected in source, scripts, config, or docs.'
          : `${secretScan.findings.length} secret finding(s): ${secretScan.findings[0]}`,
        remediationCommand: secretScan.clean ? null : 'Remove hardcoded secrets and use environment variables.',
      },
      {
        id: 'gemini_credentials',
        label: 'Gemini API Credential & Probes',
        status: !geminiConfigured ? 'NOT_RUN' : geminiProbed ? 'READY' : 'PENDING',
        detail: !geminiConfigured
          ? 'GEMINI_API_KEY missing or placeholder; configure a live key to enable model discovery and Phase 2 generation.'
          : geminiProbed
            ? `Model ${settings.geminiModel} passed live text and structured JSON probes.`
            : `GEMINI_API_KEY configured (${settings.geminiModel}); run live probe check.`,
        remediationCommand: !geminiConfigured || !geminiProbed ? 'npm run gemini:check' : null,
      },
      {
        id: 'baseline_repo',
        label: 'Approved Upstream Baseline (pallets/click 8.5.1)',
        status:
          baseline.verificationStatus === 'VERIFIED'
            ? 'READY'
            : baseline.verificationStatus === 'FAILED'
              ? 'FAILED'
              : baseline.verificationStatus === 'BLOCKED'
                ? 'BLOCKED'
                : 'NOT_RUN',
        detail: `Status=${baseline.verificationStatus}; commit=${baseline.commitHash ?? 'unresolved'}.`,
        remediationCommand: baselineVerified ? null : 'npm run repo:prepare && npm run baseline:verify',
      },
      {
        id: 'docker_harbor',
        label: `Docker Engine & Harbor ${HARBOR_PINNED_VERSION}`,
        status: dockerReady && harborReady ? 'READY' : 'BLOCKED',
        detail:
          dockerReady && harborReady
            ? `Docker daemon responsive and Harbor ${envDiag.harbor.version ?? HARBOR_PINNED_VERSION} operational.`
            : `Blocked in ${envDiag.runtimeEnvironment}: Docker=${envDiag.docker.available}, Harbor=${envDiag.harbor.version ?? 'missing'}.`,
        remediationCommand: dockerReady && harborReady ? null : 'npm run doctor && npm run harbor:check',
      },
      {
        id: 'generated_tasks',
        label: 'Packaged Harbor Task Candidates',
        status:
          generatedTaskCount >= targetCount
            ? 'READY'
            : generatedTaskCount > 0
              ? 'INCOMPLETE'
              : 'NOT_RUN',
        detail: `${generatedTaskCount} task package(s) registered in workspace/tasks (target >= ${targetCount}).`,
        remediationCommand: generatedTaskCount >= targetCount ? null : 'npm run factory:generate -- --count 5',
      },
      {
        id: 'official_validation',
        label: 'Official Harbor Acceptance (NOP 0.0 / Oracle 1.0 / Regression)',
        status:
          officialValidatedCount >= targetCount
            ? 'READY'
            : !dockerReady || !harborReady
              ? 'BLOCKED'
              : officialValidatedCount > 0
                ? 'INCOMPLETE'
                : 'NOT_RUN',
        detail: `${officialValidatedCount}/${targetCount} tasks passed official Harbor NOP=0.0, Oracle=1.0, and regression integrity checks.`,
        remediationCommand: officialValidatedCount >= targetCount ? null : 'npm run validate:batch',
      },
      {
        id: 'internal_certification',
        label: 'Internal Policy Certification & Quality Passports',
        status:
          certifiedCount >= targetCount
            ? 'READY'
            : !dockerReady || !harborReady
              ? 'BLOCKED'
              : certifiedCount > 0
                ? 'INCOMPLETE'
                : 'NOT_RUN',
        detail: `${certifiedCount}/${targetCount} tasks hold non-stale internal Quality Passports (Quality >= ${genConfig.qualityThreshold ?? 85}, Mutation >= ${Math.round(genConfig.mutationScoreThreshold * 100)}%).`,
        remediationCommand: certifiedCount >= targetCount ? null : 'npm run validate:batch && npm run collection:check',
      },
      {
        id: 'submission_bundle',
        label: 'Submission Export Readiness',
        status: submissionReady ? 'READY' : 'INCOMPLETE',
        detail: submissionReady
          ? `All gates satisfied for ${targetCount}-task submission export.`
          : 'Source release bundle can be inspected; certified benchmark submission requires local execution completion.',
        remediationCommand: submissionReady ? 'npm run submission:export' : 'npm run pipeline:full -- --count 5',
      },
    ];

    const classifications: string[] = ['SOURCE_IMPLEMENTATION_COMPLETE'];
    if (distReady && lockfilePresent && secretScan.clean) {
      classifications.push('RELEASE_SOURCE_READY');
    }
    if (!envDiag.localExecutionAllowed || !dockerReady || !harborReady || !baselineVerified) {
      classifications.push('LOCAL_EXECUTION_REQUIRED');
    }
    if (officialValidatedCount >= targetCount && baselineVerified) {
      classifications.push('OFFICIAL_COLLECTION_READY');
    }
    if (submissionReady) {
      classifications.push('CERTIFIED_COLLECTION_COMPLETE', 'SUBMISSION_READY');
    }

    const blockers: string[] = [];
    if (!distReady) blockers.push('Production build output dist/ has not been built (`npm run build`).');
    if (!lockfilePresent) blockers.push('Missing package-lock.json lockfile.');
    if (!secretScan.clean) blockers.push(...secretScan.findings);
    if (!geminiConfigured) blockers.push('GEMINI_API_KEY is not configured.');
    if (!baselineVerified) {
      blockers.push(`Baseline verification status is ${baseline.verificationStatus} (requires local VERIFIED clone).`);
    }
    if (!dockerReady || !harborReady) {
      blockers.push(`Docker / Harbor ${HARBOR_PINNED_VERSION} execution requires local runtime.`);
    }
    if (officialValidatedCount < targetCount) {
      blockers.push(`Only ${officialValidatedCount}/${targetCount} task(s) passed official Harbor acceptance.`);
    }
    if (certifiedCount < targetCount) {
      blockers.push(`Only ${certifiedCount}/${targetCount} task(s) achieved full internal Quality Passport certification.`);
    }

    const remediationCommands = Array.from(
      new Set(dimensions.map((d) => d.remediationCommand).filter((c): c is string => Boolean(c))),
    );

    const overallStatus: ReadinessStatus = submissionReady
      ? 'READY'
      : secretScan.clean === false
        ? 'FAILED'
        : !envDiag.localExecutionAllowed || !dockerReady || !harborReady
          ? 'BLOCKED'
          : generatedTaskCount === 0 && !baselineVerified
            ? 'NOT_RUN'
            : 'INCOMPLETE';

    const report: ReleaseReadinessReport = {
      schemaVersion: SCHEMA_VERSION,
      evaluatedAt: new Date().toISOString(),
      runtimeEnvironment: envDiag.runtimeEnvironment,
      classifications,
      overallStatus,
      sourceBuildReady: distReady,
      lockfilePresent,
      secretScanPassed: secretScan.clean,
      geminiReady: geminiConfigured,
      baselineVerified,
      dockerReady,
      harborReady,
      generatedTaskCount,
      officialValidatedCount,
      certifiedCount,
      targetCollectionCount: targetCount,
      collectionComplete,
      submissionReady,
      dimensions,
      blockers,
      remediationCommands,
    };

    assertValidContract('ReleaseReadinessReport', report);
    await this.storage.writeJsonAtomic('evidence/release-readiness.json', report);
    return report;
  }

  public async getLatest(): Promise<ReleaseReadinessReport | null> {
    return this.storage.readJson<ReleaseReadinessReport>('evidence/release-readiness.json');
  }
}
