import {
  APPROVED_REPOSITORY,
  QUALITY_POLICY_DEFAULTS,
} from '../../shared/constants/index.ts';
import type {
  CollectionManifest,
  ReleaseReadinessReport,
  SubmissionCheckReport,
} from '../../shared/types/index.ts';
import { FactoryConfigService } from '../config/FactoryConfigService.ts';
import { EnvironmentDetector } from '../environment/EnvironmentDetector.ts';
import { GeminiProvider } from '../gemini/GeminiProvider.ts';
import { GenerationOrchestrator } from '../generation/GenerationOrchestrator.ts';
import { ActivityLogger } from '../logging/ActivityLogger.ts';
import { RepositoryAnalyzer } from '../repository/RepositoryAnalyzer.ts';
import { RepositoryManager } from '../repository/RepositoryManager.ts';
import { TaskRegistryService } from '../tasks/TaskRegistryService.ts';
import { CollectionValidator } from '../validation/CollectionValidator.ts';
import { HarborCompatibilityService } from '../validation/HarborCompatibilityService.ts';
import { ValidationOrchestrator } from '../validation/ValidationOrchestrator.ts';
import { ReleaseReadinessService } from '../release/ReleaseReadinessService.ts';
import { SubmissionExporter } from '../release/SubmissionExporter.ts';

export interface FullPipelineOptions {
  targetCount?: number;
  releaseTag?: string;
  resume?: boolean;
  skipBaselineVerifyIfVerified?: boolean;
  exportSubmission?: boolean;
}

export interface FullPipelineResult {
  success: boolean;
  baselineCommitSha: string | null;
  generationRunId: string;
  validationRunId: string;
  collection: CollectionManifest;
  readiness: ReleaseReadinessReport;
  submissionCheck: SubmissionCheckReport;
  errors: string[];
}

export class FullPipelineRunner {
  private readonly config: FactoryConfigService;
  private readonly activity: ActivityLogger;
  private readonly environment: EnvironmentDetector;
  private readonly gemini: GeminiProvider;
  private readonly repository: RepositoryManager;
  private readonly analyzer: RepositoryAnalyzer;
  private readonly orchestrator: GenerationOrchestrator;
  private readonly harborCompat: HarborCompatibilityService;
  private readonly validationOrchestrator: ValidationOrchestrator;
  private readonly collectionValidator: CollectionValidator;
  private readonly tasks: TaskRegistryService;
  private readonly readiness: ReleaseReadinessService;
  private readonly submissionExporter: SubmissionExporter;

  constructor(deps: {
    config: FactoryConfigService;
    activity: ActivityLogger;
    environment: EnvironmentDetector;
    gemini: GeminiProvider;
    repository: RepositoryManager;
    analyzer: RepositoryAnalyzer;
    orchestrator: GenerationOrchestrator;
    harborCompat: HarborCompatibilityService;
    validationOrchestrator: ValidationOrchestrator;
    collectionValidator: CollectionValidator;
    tasks: TaskRegistryService;
    readiness: ReleaseReadinessService;
    submissionExporter: SubmissionExporter;
  }) {
    this.config = deps.config;
    this.activity = deps.activity;
    this.environment = deps.environment;
    this.gemini = deps.gemini;
    this.repository = deps.repository;
    this.analyzer = deps.analyzer;
    this.orchestrator = deps.orchestrator;
    this.harborCompat = deps.harborCompat;
    this.validationOrchestrator = deps.validationOrchestrator;
    this.collectionValidator = deps.collectionValidator;
    this.tasks = deps.tasks;
    this.readiness = deps.readiness;
    this.submissionExporter = deps.submissionExporter;
  }

  public async run(options: FullPipelineOptions = {}): Promise<FullPipelineResult> {
    const startedAt = Date.now();
    const targetCount = options.targetCount ?? QUALITY_POLICY_DEFAULTS.targetCollectionCount;
    const releaseTag = options.releaseTag ?? APPROVED_REPOSITORY.defaultRelease;
    const errors: string[] = [];

    // Step 1: Environment preflight
    const env = await this.environment.detectAndPersist();
    if (!env.localExecutionAllowed) {
      throw new Error(
        'Full autonomous pipeline blocked by hosted preview runtime policy. Run locally on Node.js with Docker and Harbor 0.25.0.',
      );
    }
    if (!env.geminiConfigured && !this.gemini.isConfigured()) {
      throw new Error('GEMINI_API_KEY is missing or set to a placeholder template value.');
    }

    // Step 2: Gemini model discovery & live structured probe
    const probe = await this.gemini.verifyModelAndProbe({ runStructured: true });
    if (!probe.ready) {
      throw new Error(`Gemini pre-pipeline verification failed: ${probe.errors.join(' ')}`);
    }

    // Step 3: Repository baseline preparation & clean-tree verification
    let baseline = await this.repository.getBaselineManifest();
    const needsPrepare =
      baseline.acquisitionMode !== 'LOCAL_GIT_CLONE' ||
      (options.releaseTag && baseline.selectedRelease !== options.releaseTag);
    if (needsPrepare) {
      baseline = await this.repository.prepareLocalClone({ releaseTag });
    }
    if (!options.skipBaselineVerifyIfVerified || baseline.verificationStatus !== 'VERIFIED') {
      baseline = await this.repository.verifyLocalBaseline();
    }
    if (baseline.verificationStatus !== 'VERIFIED' || !baseline.commitHash) {
      throw new Error(`Baseline verification failed with status=${baseline.verificationStatus}.`);
    }

    // Step 4: Deterministic AST analysis
    const existingAnalysis = await this.analyzer.getLatestAnalysis();
    if (!existingAnalysis || existingAnalysis.commitHash !== baseline.commitHash) {
      await this.analyzer.analyzeCurrentBaseline();
    }

    // Step 5: Phase 2 Generation (with optional --resume checkpoint recovery)
    let generationRunId: string;
    if (options.resume) {
      const runs = await this.orchestrator.listRuns();
      const resumable = runs.find(
        (r) =>
          r.resumable &&
          r.baselineCommitSha === baseline.commitHash &&
          (r.status === 'INTERRUPTED' || r.status === 'PARTIAL_SUCCESS' || r.status === 'FAILED' || r.status === 'CANCELLED'),
      );
      if (resumable) {
        const started = await this.orchestrator.resumeRun(resumable.runId);
        generationRunId = started.runId;
      } else {
        const started = await this.orchestrator.startRun({
          targetTaskCount: targetCount,
          generationMode: 'LOCAL_VERIFIED',
        });
        generationRunId = started.runId;
      }
    } else {
      const started = await this.orchestrator.startRun({
        targetTaskCount: targetCount,
        generationMode: 'LOCAL_VERIFIED',
      });
      generationRunId = started.runId;
    }

    const genManifest = await this.orchestrator.awaitRun(generationRunId);
    if (!genManifest) {
      throw new Error(`Generation run ${generationRunId} did not persist a manifest.`);
    }
    if (genManifest.acceptedCount === 0) {
      errors.push(`Generation run ${generationRunId} ended with status=${genManifest.status} and 0 accepted tasks.`);
    }

    // Step 6: Harbor compatibility check & Phase 3 validation
    await this.harborCompat.checkAndPersist();
    const allTasks = await this.tasks.listTasks();
    const taskIds = allTasks
      .filter((t) => t.baselineCommitSha === baseline.commitHash)
      .map((t) => t.taskId);

    if (taskIds.length === 0) {
      throw new Error('No packaged tasks match verified baseline commit for validation.');
    }

    const valManifest = await this.validationOrchestrator.startValidationRun({
      taskIds,
      awaitCompletion: true,
    });
    if (!valManifest) {
      throw new Error('Validation run did not complete.');
    }

    // Step 7: Collection, Release Readiness & Optional Submission Export
    const collection = await this.collectionValidator.validateAndPersist(targetCount);
    const readiness = await this.readiness.evaluateAndPersist({ runCompatProbe: false });
    const submissionCheck = await this.submissionExporter.checkSubmissionReadiness();

    if (options.exportSubmission) {
      await this.submissionExporter.exportSubmission({ requireComplete: false });
    }

    const officialCount = collection.officialValidatedCount ?? 0;
    if (officialCount < targetCount) {
      errors.push(
        `Collection has ${officialCount}/${targetCount} officially validated Harbor tasks (certified=${collection.certifiedCount}/${targetCount}).`,
      );
    }

    const success = errors.length === 0 && officialCount >= targetCount;
    await this.activity.log({
      operation: 'pipeline.full.run',
      component: 'RELEASE',
      status: success ? 'PASSED' : 'FAILED',
      durationMs: Date.now() - startedAt,
      message: `Full pipeline finished (${generationRunId} -> ${valManifest.validationRunId}): official=${officialCount}/${targetCount}, certified=${collection.certifiedCount}/${targetCount}.`,
      errorMessage: errors.length > 0 ? errors.join(' ') : null,
    });

    return {
      success,
      baselineCommitSha: baseline.commitHash,
      generationRunId,
      validationRunId: valManifest.validationRunId,
      collection,
      readiness,
      submissionCheck,
      errors,
    };
  }
}
