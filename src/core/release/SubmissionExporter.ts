import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  APPROVED_REPOSITORY,
  HARBOR_PINNED_VERSION,
  QUALITY_POLICY_DEFAULTS,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  ReadinessDimensionStatus,
  ReadinessStatus,
  SubmissionCheckReport,
  SubmissionManifest,
  TaskWithDerivedCertification,
} from '../../shared/types/index.ts';
import { FactoryConfigService } from '../config/FactoryConfigService.ts';
import { ActivityLogger } from '../logging/ActivityLogger.ts';
import { RepositoryManager } from '../repository/RepositoryManager.ts';
import { AtomicStorage, resolveSafePath, sha256Hex } from '../storage/AtomicStorage.ts';
import { TaskRegistryService } from '../tasks/TaskRegistryService.ts';
import { CollectionValidator } from '../validation/CollectionValidator.ts';
import { scanRepositoryForSecrets } from './ReleaseReadinessService.ts';

const REQUIRED_DOCS = [
  'README.md',
  'docs/QUICK_START.md',
  'docs/RELEASE_CHECKLIST.md',
  'docs/SUBMISSION_GUIDE.md',
  'docs/THREAT_MODEL.md',
];

function csvCell(value: string | number | boolean | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export class SubmissionExporter {
  private readonly storage: AtomicStorage;
  private readonly config: FactoryConfigService;
  private readonly activity: ActivityLogger;
  private readonly repository: RepositoryManager;
  private readonly tasks: TaskRegistryService;
  private readonly collectionValidator: CollectionValidator;
  private readonly projectRoot: string;

  constructor(deps: {
    storage: AtomicStorage;
    config: FactoryConfigService;
    activity: ActivityLogger;
    repository: RepositoryManager;
    tasks: TaskRegistryService;
    collectionValidator: CollectionValidator;
    projectRoot?: string;
  }) {
    this.storage = deps.storage;
    this.config = deps.config;
    this.activity = deps.activity;
    this.repository = deps.repository;
    this.tasks = deps.tasks;
    this.collectionValidator = deps.collectionValidator;
    this.projectRoot = deps.projectRoot ?? process.cwd();
  }

  public async checkSubmissionReadiness(): Promise<SubmissionCheckReport> {
    const [genConfig, baseline, allTasks, secretScan] = await Promise.all([
      this.config.getGenerationConfig(),
      this.repository.getBaselineManifest(),
      this.tasks.listTasks(),
      scanRepositoryForSecrets(this.projectRoot),
    ]);

    const requiredTaskCount = genConfig.targetTaskCount || QUALITY_POLICY_DEFAULTS.targetCollectionCount;
    const collection = await this.collectionValidator.validateAndPersist(requiredTaskCount);

    const buildOk = fs.existsSync(path.join(this.projectRoot, 'dist', 'index.html'));
    const lockfileOk = fs.existsSync(path.join(this.projectRoot, 'package-lock.json'));
    const missingDocs = REQUIRED_DOCS.filter((doc) => !fs.existsSync(path.join(this.projectRoot, doc)));

    const officialTasks = allTasks.filter(
      (t) =>
        (!baseline.commitHash || t.baselineCommitSha === baseline.commitHash) &&
        (t.officialStatus === 'HARBOR_VALIDATED' ||
          t.officialStatus === 'QUALITY_ASSESSED' ||
          t.officialStatus === 'INTERNALLY_CERTIFIED'),
    );
    const certifiedTasks = allTasks.filter(
      (t) =>
        (!baseline.commitHash || t.baselineCommitSha === baseline.commitHash) &&
        t.certificationState === 'CERTIFIED',
    );

    const baselineVerified = baseline.verificationStatus === 'VERIFIED';
    const officialCollectionReady =
      baselineVerified && officialTasks.length >= requiredTaskCount && collection.packagesVerified;
    const internalCertifiedCollectionReady =
      baselineVerified && certifiedTasks.length >= requiredTaskCount && collection.status === 'COMPLETE';

    const missingEvidence: string[] = [];
    if (!baselineVerified) missingEvidence.push('evidence/baseline-manifest.json (VERIFIED local pytest)');
    if (officialTasks.length < requiredTaskCount) {
      missingEvidence.push(`${requiredTaskCount - officialTasks.length} official Harbor NOP/Oracle task validations`);
    }
    if (certifiedTasks.length < requiredTaskCount) {
      missingEvidence.push(`${requiredTaskCount - certifiedTasks.length} certified Quality Passports`);
    }

    const checks: ReadinessDimensionStatus[] = [
      {
        id: 'secret_scan',
        label: 'Secret Hygiene Check',
        status: secretScan.clean ? 'READY' : 'FAILED',
        detail: secretScan.clean ? 'No secret leakage detected.' : secretScan.findings.join('; '),
        remediationCommand: secretScan.clean ? null : 'Remove exposed secrets from repository files.',
      },
      {
        id: 'build_lockfile_docs',
        label: 'Source Build, Lockfile & Release Docs',
        status: buildOk && lockfileOk && missingDocs.length === 0 ? 'READY' : 'INCOMPLETE',
        detail: `dist=${buildOk}, package-lock=${lockfileOk}, missingDocs=${missingDocs.length}`,
        remediationCommand: buildOk ? null : 'npm run build',
      },
      {
        id: 'baseline',
        label: 'Verified pallets/click Baseline',
        status: baselineVerified ? 'READY' : 'NOT_RUN',
        detail: `verificationStatus=${baseline.verificationStatus}, commit=${baseline.commitHash ?? 'none'}`,
        remediationCommand: baselineVerified ? null : 'npm run repo:prepare && npm run baseline:verify',
      },
      {
        id: 'official_acceptance',
        label: `Official Harbor Acceptance (${officialTasks.length}/${requiredTaskCount})`,
        status: officialCollectionReady ? 'READY' : officialTasks.length > 0 ? 'INCOMPLETE' : 'NOT_RUN',
        detail: `${officialTasks.length}/${requiredTaskCount} tasks passed Harbor NOP=0.0, Oracle=1.0, and regression integrity.`,
        remediationCommand: officialCollectionReady ? null : 'npm run pipeline:full -- --count 5',
      },
      {
        id: 'internal_certification',
        label: `Quality Passports & Collection (${certifiedTasks.length}/${requiredTaskCount})`,
        status: internalCertifiedCollectionReady ? 'READY' : certifiedTasks.length > 0 ? 'INCOMPLETE' : 'NOT_RUN',
        detail: `${certifiedTasks.length}/${requiredTaskCount} tasks certified; collection status=${collection.status}.`,
        remediationCommand: internalCertifiedCollectionReady ? null : 'npm run validate:batch && npm run collection:check',
      },
    ];

    const blockers: string[] = [];
    if (!secretScan.clean) blockers.push(...secretScan.findings);
    if (!buildOk) blockers.push('Missing production build output in dist/ (`npm run build`).');
    if (!lockfileOk) blockers.push('Missing package-lock.json.');
    if (missingDocs.length > 0) blockers.push(`Missing release documentation: ${missingDocs.join(', ')}`);
    if (!baselineVerified) blockers.push(`Baseline commit is ${baseline.verificationStatus} (expected VERIFIED).`);
    if (officialTasks.length < requiredTaskCount) {
      blockers.push(`Only ${officialTasks.length}/${requiredTaskCount} tasks passed mandatory Harbor NOP/Oracle acceptance.`);
    }
    if (certifiedTasks.length < requiredTaskCount) {
      blockers.push(`Only ${certifiedTasks.length}/${requiredTaskCount} tasks achieved full internal Quality Passport certification.`);
    }

    const submissionReady =
      secretScan.clean &&
      buildOk &&
      lockfileOk &&
      missingDocs.length === 0 &&
      officialCollectionReady &&
      internalCertifiedCollectionReady;

    const overallStatus: ReadinessStatus = submissionReady
      ? 'READY'
      : !secretScan.clean
        ? 'FAILED'
        : allTasks.length === 0 && !baselineVerified
          ? 'NOT_RUN'
          : 'INCOMPLETE';

    const report: SubmissionCheckReport = {
      schemaVersion: SCHEMA_VERSION,
      checkedAt: new Date().toISOString(),
      submissionReady,
      officialCollectionReady,
      internalCertifiedCollectionReady,
      overallStatus,
      secretScanClean: secretScan.clean,
      secretFindings: secretScan.findings,
      requiredTaskCount,
      generatedTaskCount: allTasks.length,
      officialValidatedCount: officialTasks.length,
      certifiedCount: certifiedTasks.length,
      checks,
      blockers,
      missingEvidence,
    };

    assertValidContract('SubmissionCheckReport', report);
    await this.storage.writeJsonAtomic('evidence/submission-check.json', report);
    return report;
  }

  private async copyDirSafe(srcDir: string, destDir: string): Promise<void> {
    if (!fs.existsSync(srcDir)) return;
    await fsp.mkdir(destDir, { recursive: true });
    const entries = await fsp.readdir(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.name.startsWith('.env') || entry.name === '.venv' || entry.name === '__pycache__') continue;
      const srcPath = path.join(srcDir, entry.name);
      const destPath = path.join(destDir, entry.name);
      if (entry.isDirectory()) {
        await this.copyDirSafe(srcPath, destPath);
      } else if (entry.isFile()) {
        await fsp.copyFile(srcPath, destPath);
      }
    }
  }

  private renderValidationCsv(tasks: TaskWithDerivedCertification[]): string {
    const header = [
      'taskId',
      'title',
      'featureDomain',
      'baselineCommitSha',
      'officialStatus',
      'certificationState',
      'nopReward',
      'oracleReward',
      'regressionStatus',
      'mutationScore',
      'qualityIndex',
      'reproducible',
      'provenance',
    ].join(',');

    const rows = tasks.map((t) => {
      const featureDomain = 'featureDomain' in t.contract ? t.contract.featureDomain : t.category;
      return [
        t.taskId,
        t.title,
        featureDomain,
        t.baselineCommitSha,
        t.officialStatus ?? 'GENERATED_UNVALIDATED',
        t.certificationState,
        t.validation?.nopReward ?? '',
        t.validation?.oracleReward ?? '',
        t.validation?.regressionStatus ?? '',
        t.mutation?.mutationScore ?? '',
        t.qualityEvaluation?.qualityIndex ?? '',
        t.reproducibility?.consistent ?? '',
        t.validationProvenance ?? '',
      ]
        .map(csvCell)
        .join(',');
    });
    return [header, ...rows].join('\n') + '\n';
  }

  private async collectChecksums(rootDir: string): Promise<string> {
    const lines: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(rootDir, full).split(path.sep).join('/');
          if (rel === 'checksums.sha256') continue;
          const buf = await fsp.readFile(full);
          lines.push(`${sha256Hex(buf)}  ${rel}`);
        }
      }
    };
    await walk(rootDir);
    return lines.join('\n') + (lines.length > 0 ? '\n' : '');
  }

  public async exportSubmission(options?: {
    outDir?: string;
    requireComplete?: boolean;
  }): Promise<{
    outputDir: string;
    manifest: SubmissionManifest;
    checkReport: SubmissionCheckReport;
    checksumsCount: number;
  }> {
    const startedAt = Date.now();
    const checkReport = await this.checkSubmissionReadiness();
    if (!checkReport.secretScanClean) {
      throw new Error(`Submission export aborted due to secret scan findings: ${checkReport.secretFindings.join('; ')}`);
    }
    if (options?.requireComplete && !checkReport.submissionReady) {
      throw new Error(`Submission export blocked: ${checkReport.blockers.join(' ')}`);
    }

    const outDir = options?.outDir
      ? path.resolve(this.projectRoot, options.outDir)
      : path.join(this.projectRoot, 'submission');

    // Clean and recreate submission root deterministically
    await fsp.rm(outDir, { recursive: true, force: true });
    await fsp.mkdir(path.join(outDir, 'reports'), { recursive: true });
    await fsp.mkdir(path.join(outDir, 'evidence'), { recursive: true });
    await fsp.mkdir(path.join(outDir, 'tasks'), { recursive: true });

    const [baseline, allTasks, collection] = await Promise.all([
      this.repository.getBaselineManifest(),
      this.tasks.listTasks(),
      this.collectionValidator.getLatest(),
    ]);

    const pkgJson = JSON.parse(fs.readFileSync(path.join(this.projectRoot, 'package.json'), 'utf8')) as {
      name?: string;
      version?: string;
    };

    const exportedTaskIds: string[] = [];
    for (const task of allTasks) {
      const taskSrc = resolveSafePath(this.storage.paths.tasks, task.taskId);
      if (fs.existsSync(taskSrc)) {
        await this.copyDirSafe(taskSrc, path.join(outDir, 'tasks', task.taskId));
        exportedTaskIds.push(task.taskId);
      }
    }

    const evidenceFilesToCopy = [
      'evidence/baseline-manifest.json',
      'evidence/environment-diagnostics.json',
      'evidence/harbor-compatibility.json',
      'evidence/collection-manifest.json',
      'evidence/release-readiness.json',
      'evidence/submission-check.json',
    ];
    const copiedEvidence: string[] = [];
    for (const rel of evidenceFilesToCopy) {
      const abs = this.storage.resolveInWorkspace(rel);
      if (fs.existsSync(abs)) {
        const destRel = rel;
        await fsp.mkdir(path.dirname(path.join(outDir, destRel)), { recursive: true });
        await fsp.copyFile(abs, path.join(outDir, destRel));
        copiedEvidence.push(destRel);
      }
    }

    await this.copyDirSafe(
      this.storage.resolveInWorkspace('evidence/passports'),
      path.join(outDir, 'evidence/passports'),
    );
    await this.copyDirSafe(
      this.storage.resolveInWorkspace('evidence/mutations'),
      path.join(outDir, 'evidence/mutations'),
    );

    const reportPaths = [
      'reports/collection-summary.json',
      'reports/validation-matrix.csv',
      'reports/technical-summary.md',
    ];
    await fsp.writeFile(
      path.join(outDir, 'reports/collection-summary.json'),
      JSON.stringify({ collection, submissionCheck: checkReport }, null, 2) + '\n',
      'utf8',
    );
    await fsp.writeFile(
      path.join(outDir, 'reports/validation-matrix.csv'),
      this.renderValidationCsv(allTasks),
      'utf8',
    );

    const exportStatus: SubmissionManifest['exportStatus'] =
      checkReport.submissionReady ? 'COMPLETE_COLLECTION' : 'INCOMPLETE_COLLECTION_SOURCE_BUNDLE';

    const limitations = [...checkReport.blockers];
    if (exportStatus !== 'COMPLETE_COLLECTION') {
      limitations.push(
        'This bundle reflects the current workspace state without fabricated tasks or Harbor trial outputs. Run `npm run pipeline:full -- --count 5` locally with Docker + Harbor 0.25.0 + GEMINI_API_KEY to produce a certified 5-task collection.',
      );
    }

    const technicalMd = [
      '# BENCHFORGE AI Technical Submission Summary',
      '',
      `- Export Status: \`${exportStatus}\``,
      `- Target Repository: \`${APPROVED_REPOSITORY.fullName}\` (${APPROVED_REPOSITORY.url})`,
      `- Pinned Harbor Version: \`${HARBOR_PINNED_VERSION}\``,
      `- Baseline Release / Commit: \`${baseline.selectedRelease ?? APPROVED_REPOSITORY.defaultRelease}\` / \`${baseline.commitHash ?? 'UNRESOLVED'}\` (\`${baseline.verificationStatus}\`)`,
      `- Generated Tasks: ${checkReport.generatedTaskCount}`,
      `- Official Harbor Validated: ${checkReport.officialValidatedCount} / ${checkReport.requiredTaskCount}`,
      `- Internally Certified Tasks: ${checkReport.certifiedCount} / ${checkReport.requiredTaskCount}`,
      '',
      '## Blockers / Limitations',
      ...(limitations.length > 0 ? limitations.map((l) => `- ${l}`) : ['- None. Collection meets all release and submission gates.']),
      '',
    ].join('\n');
    await fsp.writeFile(path.join(outDir, 'reports/technical-summary.md'), technicalMd, 'utf8');

    const readmeMd = [
      '# BENCHFORGE AI — Submission Package',
      '',
      `Export Status: **${exportStatus}**`,
      '',
      '## Contents',
      '- `SUBMISSION_MANIFEST.json` — machine-readable manifest with counts and baseline metadata',
      '- `reports/collection-summary.json` — collection validation and submission gate status',
      '- `reports/validation-matrix.csv` — per-task rewards, mutation scores, Quality Index, and lifecycle states',
      '- `reports/technical-summary.md` — concise engineering summary and limitations',
      '- `tasks/` — packaged Harbor task directories (present once tasks are generated)',
      '- `evidence/` — baseline verification, compatibility, Quality Passports, and mutation reports',
      '- `checksums.sha256` — SHA-256 verification file for every artifact in this folder',
      '',
      '## Verify Checksums',
      '```bash',
      'sha256sum -c checksums.sha256',
      '```',
      '',
    ].join('\n');
    await fsp.writeFile(path.join(outDir, 'README.md'), readmeMd, 'utf8');

    const manifest: SubmissionManifest = {
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      exportStatus,
      appName: pkgJson.name ?? 'benchforge-ai',
      appVersion: pkgJson.version ?? '1.0.0',
      repositoryUrl: APPROVED_REPOSITORY.url,
      baselineRelease: baseline.selectedRelease,
      baselineCommitSha: baseline.commitHash,
      baselineVerified: baseline.verificationStatus === 'VERIFIED',
      harborVersion: HARBOR_PINNED_VERSION,
      requiredTaskCount: checkReport.requiredTaskCount,
      officialValidatedCount: checkReport.officialValidatedCount,
      certifiedCount: checkReport.certifiedCount,
      exportedTaskIds,
      reportPaths,
      evidencePaths: copiedEvidence,
      checksumsFile: 'checksums.sha256',
      limitations,
    };
    assertValidContract('SubmissionManifest', manifest);
    await fsp.writeFile(
      path.join(outDir, 'SUBMISSION_MANIFEST.json'),
      JSON.stringify(manifest, null, 2) + '\n',
      'utf8',
    );
    await this.storage.writeJsonAtomic('evidence/submission-manifest.json', manifest);

    const checksumsText = await this.collectChecksums(outDir);
    await fsp.writeFile(path.join(outDir, 'checksums.sha256'), checksumsText, 'utf8');
    const checksumsCount = checksumsText.trim() ? checksumsText.trim().split('\n').length : 0;

    await this.activity.log({
      operation: 'submission.export',
      component: 'SUBMISSION',
      status: 'PASSED',
      durationMs: Date.now() - startedAt,
      message: `Exported submission bundle to ${outDir} (${exportStatus}, ${exportedTaskIds.length} tasks, ${checksumsCount} checksums).`,
    });

    return {
      outputDir: outDir,
      manifest,
      checkReport,
      checksumsCount,
    };
  }
}
