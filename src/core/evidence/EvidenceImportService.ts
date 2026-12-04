import crypto from 'node:crypto';
import {
  HARBOR_PINNED_VERSION,
  QUALITY_POLICY_DEFAULTS,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import {
  assertValidContract,
  deriveTaskCertificationState,
  validateContract,
} from '../../shared/schemas/index.ts';
import type {
  HarborTrialRecord,
  ImportedEvidenceManifest,
  MutationResult,
  RegressionIntegrityReport,
  ReproducibilityReport,
  TaskArtifact,
  ValidationResult,
} from '../../shared/types/index.ts';
import { FactoryConfigService } from '../config/FactoryConfigService.ts';
import { parseZipBuffer } from '../generation/ZipExporter.ts';
import { ActivityLogger } from '../logging/ActivityLogger.ts';
import { AtomicStorage, sha256Hex } from '../storage/AtomicStorage.ts';
import { TaskRegistryService } from '../tasks/TaskRegistryService.ts';
import { CollectionValidator } from '../validation/CollectionValidator.ts';
import { DeterministicRewardEngine } from '../validation/DeterministicRewardEngine.ts';
import { QualityEvaluationService } from '../validation/QualityEvaluationService.ts';
import { QualityPassportService } from '../validation/QualityPassportService.ts';
import { ReproducibilityService } from '../validation/ReproducibilityService.ts';

export class EvidenceImportError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface RawJsonEvidenceImportPayload {
  taskId: string;
  baselineCommitSha: string;
  packageSha256: string;
  contractSha256?: string;
  harborVersion?: string;
  baselineVerifiedOnRunner?: boolean;
  trials: HarborTrialRecord[];
  mutation?: MutationResult | null;
  regressionIntegrity?: RegressionIntegrityReport | null;
  reproducibility?: ReproducibilityReport | null;
}

export class EvidenceImportService {
  private readonly storage: AtomicStorage;
  private readonly configService: FactoryConfigService;
  private readonly tasks: TaskRegistryService;
  private readonly activity: ActivityLogger;
  private readonly rewardEngine: DeterministicRewardEngine;
  private readonly reproducibility: ReproducibilityService;
  private readonly qualityEvaluator: QualityEvaluationService;
  private readonly passportService: QualityPassportService;
  private readonly collectionValidator: CollectionValidator;

  constructor(deps: {
    storage: AtomicStorage;
    config: FactoryConfigService;
    tasks: TaskRegistryService;
    activity: ActivityLogger;
    rewardEngine: DeterministicRewardEngine;
    reproducibility: ReproducibilityService;
    qualityEvaluator: QualityEvaluationService;
    passportService: QualityPassportService;
    collectionValidator: CollectionValidator;
  }) {
    this.storage = deps.storage;
    this.configService = deps.config;
    this.tasks = deps.tasks;
    this.activity = deps.activity;
    this.rewardEngine = deps.rewardEngine;
    this.reproducibility = deps.reproducibility;
    this.qualityEvaluator = deps.qualityEvaluator;
    this.passportService = deps.passportService;
    this.collectionValidator = deps.collectionValidator;
  }

  public async importFromJson(payload: RawJsonEvidenceImportPayload): Promise<{
    importRecord: ImportedEvidenceManifest;
    task: TaskArtifact;
    certificationState: string;
  }> {
    return this.processImport(payload, 'JSON');
  }

  public async importFromZip(zipBuffer: Buffer): Promise<{
    importRecord: ImportedEvidenceManifest;
    task: TaskArtifact;
    certificationState: string;
  }> {
    const entries = parseZipBuffer(zipBuffer, {
      maxEntries: 500,
      maxTotalUncompressedBytes: 25 * 1024 * 1024,
    });

    const manifestEntry =
      entries.find((e) => e.archivePath.endsWith('import-manifest.json')) ??
      entries.find((e) => e.archivePath.endsWith('evidence-manifest.json')) ??
      entries.find((e) => e.archivePath.endsWith('validation-bundle.json'));

    if (!manifestEntry) {
      throw new EvidenceImportError(
        'MISSING_IMPORT_MANIFEST',
        'ZIP bundle must contain import-manifest.json (or evidence-manifest.json) with trial metadata and JUnit/verifier reports.',
      );
    }

    let parsed: RawJsonEvidenceImportPayload;
    try {
      parsed = JSON.parse(manifestEntry.content.toString('utf8')) as RawJsonEvidenceImportPayload;
    } catch (err) {
      throw new EvidenceImportError(
        'INVALID_MANIFEST_JSON',
        `Malformed JSON in ${manifestEntry.archivePath}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    // Attach/parse any raw JUnit XML files referenced inside ZIP entries if trial lacks parsed report
    const fileMap = new Map(entries.map((e) => [e.archivePath.replace(/^\/+/, ''), e.content]));
    for (const trial of parsed.trials ?? []) {
      const task = await this.tasks.getTask(parsed.taskId);
      const expectedFeat = task?.testManifest?.failToPassIds ?? [];
      const expectedReg = task?.testManifest?.passToPassIds ?? [];

      if (!trial.featureReport) {
        const featPath = entries.find(
          (e) =>
            e.archivePath.includes(trial.trialId) && e.archivePath.endsWith('feature_junit.xml'),
        )?.archivePath;
        if (featPath && fileMap.has(featPath)) {
          trial.featureReport = this.rewardEngine.parseJunitXml({
            xmlContent: fileMap.get(featPath)!.toString('utf8'),
            suiteType: 'FEATURE',
            junitXmlPath: featPath,
            exitCode: trial.exitCode ?? 0,
            expectedNodeIds: expectedFeat,
          });
        }
      }
      if (!trial.regressionReport) {
        const regPath = entries.find(
          (e) =>
            e.archivePath.includes(trial.trialId) && e.archivePath.endsWith('regression_junit.xml'),
        )?.archivePath;
        if (regPath && fileMap.has(regPath)) {
          trial.regressionReport = this.rewardEngine.parseJunitXml({
            xmlContent: fileMap.get(regPath)!.toString('utf8'),
            suiteType: 'REGRESSION',
            junitXmlPath: regPath,
            exitCode: trial.exitCode ?? 0,
            expectedNodeIds: expectedReg,
          });
        }
      }
    }

    return this.processImport(parsed, 'ZIP');
  }

  private async processImport(
    payload: RawJsonEvidenceImportPayload,
    sourceFormat: 'JSON' | 'ZIP',
  ): Promise<{
    importRecord: ImportedEvidenceManifest;
    task: TaskArtifact;
    certificationState: string;
  }> {
    if (!payload || typeof payload !== 'object' || !payload.taskId) {
      throw new EvidenceImportError('INVALID_PAYLOAD', 'Import payload missing required taskId.');
    }

    const task = await this.tasks.getTask(payload.taskId);
    if (!task) {
      throw new EvidenceImportError('TASK_NOT_FOUND', `Task "${payload.taskId}" is not registered.`, 404);
    }

    const expectedPkgSha = task.artifactManifest?.packageSha256;
    const expectedContractSha =
      'contractSha256' in task.contract ? task.contract.contractSha256 : undefined;

    if (payload.baselineCommitSha?.toLowerCase() !== task.baselineCommitSha.toLowerCase()) {
      throw new EvidenceImportError(
        'BASELINE_COMMIT_MISMATCH',
        `Imported commit SHA (${payload.baselineCommitSha}) does not match registered task baseline (${task.baselineCommitSha}).`,
        409,
      );
    }
    if (expectedPkgSha && payload.packageSha256 !== expectedPkgSha) {
      throw new EvidenceImportError(
        'PACKAGE_SHA_MISMATCH',
        `Imported packageSha256 (${payload.packageSha256}) does not match registered task package (${expectedPkgSha}).`,
        409,
      );
    }
    if (expectedContractSha && payload.contractSha256 && payload.contractSha256 !== expectedContractSha) {
      throw new EvidenceImportError(
        'CONTRACT_SHA_MISMATCH',
        `Imported contractSha256 (${payload.contractSha256}) does not match task contract (${expectedContractSha}).`,
        409,
      );
    }

    if (!Array.isArray(payload.trials) || payload.trials.length === 0) {
      throw new EvidenceImportError(
        'TRIALS_REQUIRED',
        'Imported evidence must include Harbor NOP and Oracle trial records with JUnit feature/regression results (raw pass/fail claims without logs are rejected).',
      );
    }

    const notes: string[] = [];
    const normalizedTrials: HarborTrialRecord[] = [];
    const expectedFeat = task.testManifest?.failToPassIds ?? [];

    for (const rawTrial of payload.trials) {
      const trial: HarborTrialRecord = {
        ...rawTrial,
        provenance: 'IMPORTED',
        taskId: task.taskId,
        baselineCommitSha: task.baselineCommitSha,
        packageSha256: expectedPkgSha ?? payload.packageSha256,
      };
      const check = validateContract('HarborTrialRecord', trial);
      if (!check.valid) {
        throw new EvidenceImportError(
          'INVALID_TRIAL_SCHEMA',
          `Trial ${trial.trialId ?? 'unknown'} failed schema validation: ${check.errors.join('; ')}`,
        );
      }
      if (!trial.featureReport || !trial.regressionReport) {
        throw new EvidenceImportError(
          'MISSING_JUNIT_EVIDENCE',
          `Trial ${trial.trialId} lacks parsed featureReport or regressionReport JUnit evidence; reward-only imports are rejected.`,
        );
      }

      // Deterministically recompute reward from parsed JUnit XML reports
      const recomputed = this.rewardEngine.evaluateTrialFromReports({
        expectedFeatureIds: expectedFeat,
        featureReport: trial.featureReport,
        regressionReport: trial.regressionReport,
        rewardTxtValue: trial.reward,
        infraFailureMessage: trial.infraErrors.length > 0 ? trial.infraErrors.join('; ') : null,
      });

      if (recomputed.consistencyIssues.length > 0) {
        throw new EvidenceImportError(
          'REWARD_TAMPERING_OR_MISMATCH',
          `Trial ${trial.trialId} failed reward verification: ${recomputed.consistencyIssues.join(' ')}`,
          409,
        );
      }

      trial.reward = recomputed.rewardComputation.reward;
      trial.rewardValid = recomputed.rewardComputation.validExecution;
      trial.rewardClassification = recomputed.rewardComputation.classification;
      normalizedTrials.push(trial);
    }

    const nopTrials = normalizedTrials.filter((t) => t.agentType === 'nop');
    const oracleTrials = normalizedTrials.filter((t) => t.agentType === 'oracle');
    if (nopTrials.length === 0 || oracleTrials.length === 0) {
      throw new EvidenceImportError(
        'INCOMPLETE_TRIAL_MODES',
        'Imported evidence must contain at least 1 NOP and 1 Oracle trial.',
      );
    }

    let importedMutation: MutationResult | null = null;
    if (payload.mutation) {
      importedMutation = {
        ...payload.mutation,
        taskId: task.taskId,
        provenance: 'IMPORTED',
      };
      assertValidContract('MutationResult', importedMutation);
    }

    const settings = await this.configService.getSettings();
    const reproCount = settings.reproducibilityCount ?? QUALITY_POLICY_DEFAULTS.reproducibilityTrials;
    const mutationThreshold = settings.mutationScoreThreshold ?? QUALITY_POLICY_DEFAULTS.mutationScoreThreshold;
    const qualityThreshold = settings.qualityThreshold ?? QUALITY_POLICY_DEFAULTS.qualityThreshold;

    const reproReport =
      payload.reproducibility ??
      (await this.reproducibility.evaluate({
        taskId: task.taskId,
        requiredTrialsPerMode: reproCount,
        nopTrials,
        oracleTrials,
      }));

    const nopOk = nopTrials.every((t) => t.rewardValid && t.reward === 0);
    const oracleOk = oracleTrials.every((t) => t.rewardValid && t.reward === 1);
    const regOk = normalizedTrials.every(
      (t) => t.regressionReport && t.regressionReport.failedCount === 0 && t.regressionReport.errorCount === 0,
    );

    const importId = `imp-${task.taskId}-${crypto.randomBytes(3).toString('hex')}`;
    const validationResult: ValidationResult = {
      schemaVersion: SCHEMA_VERSION,
      validationId: importId,
      taskId: task.taskId,
      harborVersion: payload.harborVersion || HARBOR_PINNED_VERSION,
      provenance: 'IMPORTED',
      baselineIntegrity:
        payload.baselineVerifiedOnRunner || task.baselineVerificationStatus === 'VERIFIED'
          ? 'PASSED'
          : 'BLOCKED',
      nopReward: nopTrials[0].reward,
      nopStatus: nopOk ? 'PASSED' : 'FAILED',
      oracleReward: oracleTrials[0].reward,
      oracleStatus: oracleOk ? 'PASSED' : 'FAILED',
      regressionStatus: regOk ? 'PASSED' : 'FAILED',
      failureClassification: nopOk && oracleOk && regOk ? 'NONE' : 'INFRA_ERROR',
      nopTrialIds: nopTrials.map((t) => t.trialId),
      oracleTrialIds: oracleTrials.map((t) => t.trialId),
      environmentFailures: normalizedTrials.flatMap((t) => t.infraErrors),
      durationMs: normalizedTrials.reduce((s, t) => s + (t.durationMs ?? 0), 0),
      logPath: `workspace/evidence/imports/${importId}/import-manifest.json`,
      executedAt: new Date().toISOString(),
    };

    const updatedTask: TaskArtifact = {
      ...task,
      baselineVerificationStatus: payload.baselineVerifiedOnRunner
        ? 'VERIFIED'
        : task.baselineVerificationStatus,
      validation: validationResult,
      mutation: importedMutation ?? task.mutation,
      regressionIntegrity: payload.regressionIntegrity ?? task.regressionIntegrity ?? null,
      reproducibility: reproReport,
      validationProvenance: 'IMPORTED',
      updatedAt: new Date().toISOString(),
    };

    const qEval = this.qualityEvaluator.evaluateTask({
      task: updatedTask,
      baselineVerified: updatedTask.baselineVerificationStatus === 'VERIFIED',
      qualityThreshold,
      mutationThreshold,
    });
    updatedTask.qualityEvaluation = qEval;

    const certState = deriveTaskCertificationState(updatedTask, mutationThreshold, qualityThreshold);
    const passport = await this.passportService.generateAndPersist({
      task: updatedTask,
      mutationThreshold,
      qualityThreshold,
      generationModel: settings.geminiModel,
    });
    updatedTask.passportPath = passport.storedPath ?? null;
    updatedTask.passportStatus = certState === 'CERTIFIED' ? 'CERTIFIED' : 'ASSESSMENT_ONLY';

    notes.push(
      `Verified baselineCommitSha=${task.baselineCommitSha}, packageSha256=${(expectedPkgSha ?? payload.packageSha256).slice(0, 12)}, and JUnit outcomes for ${normalizedTrials.length} trial(s).`,
    );

    const importRecord: ImportedEvidenceManifest = {
      schemaVersion: SCHEMA_VERSION,
      importId,
      provenance: 'IMPORTED',
      importedAt: new Date().toISOString(),
      sourceFormat,
      taskId: task.taskId,
      baselineCommitSha: task.baselineCommitSha,
      packageSha256: expectedPkgSha ?? payload.packageSha256,
      contractSha256: expectedContractSha ?? payload.contractSha256 ?? sha256Hex(JSON.stringify(task.contract)),
      harborVersion: payload.harborVersion || HARBOR_PINNED_VERSION,
      verificationPassed: true,
      verificationNotes: notes,
      trials: normalizedTrials,
      mutation: importedMutation,
      regressionIntegrity: payload.regressionIntegrity ?? null,
      reproducibility: reproReport,
    };

    assertValidContract('ImportedEvidenceManifest', importRecord);
    await this.storage.writeJsonAtomic(`evidence/imports/${importId}/import-manifest.json`, importRecord);
    for (const tr of normalizedTrials) {
      await this.storage.writeJsonAtomic(
        `evidence/validations/${importId}/${task.taskId}/${tr.agentType}-${tr.trialIndex}/trial-record.json`,
        tr,
      );
    }

    await this.tasks.registerTask(updatedTask);
    await this.collectionValidator.validateAndPersist();

    await this.activity.log({
      runId: importId,
      operation: 'evidence.import',
      component: 'EVIDENCE',
      status: 'PASSED',
      message: `Imported ${sourceFormat} external Harbor evidence for ${task.taskId} (${normalizedTrials.length} trials, provenance=IMPORTED, state=${certState}).`,
    });

    return { importRecord, task: updatedTask, certificationState: certState };
  }

  public async listImports(): Promise<ImportedEvidenceManifest[]> {
    const dir = this.storage.resolveInWorkspace('evidence/imports');
    const results: ImportedEvidenceManifest[] = [];
    try {
      const fsp = await import('node:fs/promises');
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        const item = await this.storage.readJson<ImportedEvidenceManifest>(
          `evidence/imports/${e.name}/import-manifest.json`,
        );
        if (item) results.push(item);
      }
    } catch {
      return [];
    }
    results.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
    return results;
  }
}
