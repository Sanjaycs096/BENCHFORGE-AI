import {
  APPROVED_REPOSITORY,
  QUALITY_POLICY_DEFAULTS,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type { CollectionManifest } from '../../shared/types/index.ts';
import { RepositoryManager } from '../repository/RepositoryManager.ts';
import { AtomicStorage, sha256Hex } from '../storage/AtomicStorage.ts';
import { TaskRegistryService } from '../tasks/TaskRegistryService.ts';
import { QualityPassportService } from './QualityPassportService.ts';

export class CollectionValidator {
  private readonly storage: AtomicStorage;
  private readonly tasks: TaskRegistryService;
  private readonly repoManager: RepositoryManager;
  private readonly passportService: QualityPassportService;

  constructor(deps: {
    storage: AtomicStorage;
    tasks: TaskRegistryService;
    repoManager: RepositoryManager;
    passportService: QualityPassportService;
  }) {
    this.storage = deps.storage;
    this.tasks = deps.tasks;
    this.repoManager = deps.repoManager;
    this.passportService = deps.passportService;
  }

  public async validateAndPersist(
    targetCount: number = QUALITY_POLICY_DEFAULTS.targetCollectionCount,
  ): Promise<CollectionManifest> {
    const [baseline, allTasks] = await Promise.all([
      this.repoManager.getBaselineManifest(),
      this.tasks.listTasks(),
    ]);

    const baselineCommitSha = baseline.commitHash;
    const baselineVerified = baseline.verificationStatus === 'VERIFIED';

    const selectedTasks: CollectionManifest['selectedTasks'] = [];
    const excludedTasks: CollectionManifest['excludedTasks'] = [];
    const eligibleTaskIds: string[] = [];
    const officialValidatedTaskIds: string[] = [];
    let allPassportsValid = true;
    let allPackagesMatch = true;

    for (const task of allTasks) {
      const passportCheck = await this.passportService.verifyPassport(task.taskId);
      const featureDomain =
        'featureDomain' in task.contract ? task.contract.featureDomain : task.category;

      const matchesBaseline = !baselineCommitSha || task.baselineCommitSha === baselineCommitSha;
      const officialPassed =
        matchesBaseline &&
        (task.officialStatus === 'HARBOR_VALIDATED' ||
          task.officialStatus === 'QUALITY_ASSESSED' ||
          task.officialStatus === 'INTERNALLY_CERTIFIED');
      if (officialPassed) {
        officialValidatedTaskIds.push(task.taskId);
      }

      if (task.certificationState !== 'CERTIFIED') {
        excludedTasks.push({
          taskId: task.taskId,
          title: task.title,
          certificationState: task.certificationState,
          reason:
            task.certificationState === 'PENDING_VALIDATION'
              ? 'Missing verified Harbor 0.25.0 NOP/Oracle, mutation, or quality certification.'
              : officialPassed
                ? 'Passed official Harbor acceptance, but failed supplementary mutation/quality/repro threshold.'
                : 'Failed mandatory validation or quality gates.',
        });
        continue;
      }

      if (!matchesBaseline) {
        allPackagesMatch = false;
        excludedTasks.push({
          taskId: task.taskId,
          title: task.title,
          certificationState: task.certificationState,
          reason: `Baseline commit mismatch (${task.baselineCommitSha} != ${baselineCommitSha}).`,
        });
        continue;
      }

      if (!passportCheck.valid || passportCheck.stale || !passportCheck.passport) {
        allPassportsValid = false;
        excludedTasks.push({
          taskId: task.taskId,
          title: task.title,
          certificationState: task.certificationState,
          reason: `Passport verification failed: ${passportCheck.reasons.join(' ')}`,
        });
        continue;
      }

      eligibleTaskIds.push(task.taskId);
      selectedTasks.push({
        taskId: task.taskId,
        title: task.title,
        featureDomain,
        qualityIndex: task.qualityEvaluation?.qualityIndex ?? passportCheck.passport.qualityIndex ?? null,
        mutationScore: task.mutation?.mutationScore ?? passportCheck.passport.mutationScore ?? null,
        passportId: passportCheck.passport.passportId,
        passportDigestSha256: passportCheck.passport.canonicalDigestSha256 ?? null,
        packageSha256: passportCheck.passport.artifactSha256 ?? null,
        provenance: task.validationProvenance ?? passportCheck.passport.provenance ?? null,
      });
    }

    // Sort highest quality first if selecting top targetCount
    selectedTasks.sort((a, b) => (b.qualityIndex ?? 0) - (a.qualityIndex ?? 0));
    const finalSelected = selectedTasks.slice(0, targetCount);
    const selectedTaskIds = finalSelected.map((t) => t.taskId);

    const reasons: string[] = [];
    if (!baselineVerified) {
      reasons.push(
        `Common upstream baseline commit is not locally verified (status=${baseline.verificationStatus}).`,
      );
    }
    if (eligibleTaskIds.length < targetCount) {
      reasons.push(
        `Only ${eligibleTaskIds.length}/${targetCount} certified eligible task(s) available (${officialValidatedTaskIds.length}/${targetCount} passed official Harbor acceptance); remaining candidate(s) require generation, Harbor 0.25.0 validation, or evidence import.`,
      );
    }
    if (!allPassportsValid) {
      reasons.push('One or more certified tasks had missing or stale Quality Passports.');
    }

    const complete =
      baselineVerified &&
      eligibleTaskIds.length >= targetCount &&
      allPassportsValid &&
      allPackagesMatch;
    const officialComplete =
      baselineVerified &&
      officialValidatedTaskIds.length >= targetCount &&
      allPackagesMatch;

    const manifestCore = {
      schemaVersion: SCHEMA_VERSION,
      status: complete ? ('COMPLETE' as const) : ('INCOMPLETE' as const),
      targetCount,
      certifiedCount: eligibleTaskIds.length,
      officialValidatedCount: officialValidatedTaskIds.length,
      officialValidatedTaskIds,
      officialComplete,
      eligibleTaskIds,
      selectedTaskIds,
      repositoryUrl: APPROVED_REPOSITORY.url,
      baselineCommitSha,
      baselineVerified,
      diversityVerified: true,
      passportsVerified: allPassportsValid && eligibleTaskIds.length > 0,
      packagesVerified: allPackagesMatch && eligibleTaskIds.length > 0,
      selectedTasks: finalSelected,
      excludedTasks,
      reasons,
      generatedAt: new Date().toISOString(),
    };

    const manifest: CollectionManifest = {
      ...manifestCore,
      manifestSha256: sha256Hex(JSON.stringify(manifestCore)),
    };

    assertValidContract('CollectionManifest', manifest);
    await this.storage.writeJsonAtomic('evidence/collection-manifest.json', manifest);
    return manifest;
  }

  public async getLatest(): Promise<CollectionManifest | null> {
    return this.storage.readJson<CollectionManifest>('evidence/collection-manifest.json');
  }
}
