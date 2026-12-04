import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  HARBOR_PINNED_VERSION,
  QUALITY_POLICY_DEFAULTS,
  SCHEMA_VERSION,
  STALE_RUN_HEARTBEAT_MS,
  VALIDATION_STAGES,
} from '../../shared/constants/index.ts';
import {
  assertValidContract,
  deriveOfficialTaskLifecycleState,
  deriveTaskCertificationState,
} from '../../shared/schemas/index.ts';
import type {
  HarborTrialRecord,
  MutationResult,
  TaskArtifact,
  ValidationResult,
  ValidationRunManifest,
  ValidationStage,
  ValidationStageEvent,
} from '../../shared/types/index.ts';
import { FactoryConfigService } from '../config/FactoryConfigService.ts';
import { EnvironmentDetector } from '../environment/EnvironmentDetector.ts';
import { ActivityLogger } from '../logging/ActivityLogger.ts';
import { RepositoryManager } from '../repository/RepositoryManager.ts';
import { AtomicStorage, resolveSafePath } from '../storage/AtomicStorage.ts';
import { TaskRegistryService } from '../tasks/TaskRegistryService.ts';
import { AlternativeImplementationEvaluator } from './AlternativeImplementationEvaluator.ts';
import { CollectionValidator } from './CollectionValidator.ts';
import { HarborCompatibilityService } from './HarborCompatibilityService.ts';
import { HarborRunner } from './HarborRunner.ts';
import { MutationEngine } from './MutationEngine.ts';
import { QualityEvaluationService } from './QualityEvaluationService.ts';
import { QualityPassportService } from './QualityPassportService.ts';
import { RegressionIntegrityService } from './RegressionIntegrityService.ts';
import { RepairOrchestrator } from './RepairOrchestrator.ts';
import { ReproducibilityService } from './ReproducibilityService.ts';

export class ValidationOrchestratorError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class ValidationOrchestrator {
  private readonly storage: AtomicStorage;
  private readonly configService: FactoryConfigService;
  private readonly activity: ActivityLogger;
  private readonly envDetector: EnvironmentDetector;
  private readonly repoManager: RepositoryManager;
  private readonly tasks: TaskRegistryService;
  private readonly compatibility: HarborCompatibilityService;
  private readonly harborRunner: HarborRunner;
  private readonly regressionIntegrity: RegressionIntegrityService;
  private readonly mutationEngine: MutationEngine;
  private readonly altImplEvaluator: AlternativeImplementationEvaluator;
  private readonly repairOrchestrator: RepairOrchestrator;
  private readonly reproducibility: ReproducibilityService;
  private readonly qualityEvaluator: QualityEvaluationService;
  private readonly passportService: QualityPassportService;
  private readonly collectionValidator: CollectionValidator;

  private activeRunId: string | null = null;
  private readonly abortControllers = new Map<string, AbortController>();
  private readonly activePromises = new Map<string, Promise<ValidationRunManifest>>();

  constructor(deps: {
    storage: AtomicStorage;
    config: FactoryConfigService;
    activity: ActivityLogger;
    environment: EnvironmentDetector;
    repository: RepositoryManager;
    tasks: TaskRegistryService;
    compatibility: HarborCompatibilityService;
    harborRunner: HarborRunner;
    regressionIntegrity: RegressionIntegrityService;
    mutationEngine: MutationEngine;
    altImplEvaluator: AlternativeImplementationEvaluator;
    repairOrchestrator: RepairOrchestrator;
    reproducibility: ReproducibilityService;
    qualityEvaluator: QualityEvaluationService;
    passportService: QualityPassportService;
    collectionValidator: CollectionValidator;
  }) {
    this.storage = deps.storage;
    this.configService = deps.config;
    this.activity = deps.activity;
    this.envDetector = deps.environment;
    this.repoManager = deps.repository;
    this.tasks = deps.tasks;
    this.compatibility = deps.compatibility;
    this.harborRunner = deps.harborRunner;
    this.regressionIntegrity = deps.regressionIntegrity;
    this.mutationEngine = deps.mutationEngine;
    this.altImplEvaluator = deps.altImplEvaluator;
    this.repairOrchestrator = deps.repairOrchestrator;
    this.reproducibility = deps.reproducibility;
    this.qualityEvaluator = deps.qualityEvaluator;
    this.passportService = deps.passportService;
    this.collectionValidator = deps.collectionValidator;
  }

  public getActiveRunId(): string | null {
    return this.activeRunId;
  }

  private ownerId(): string {
    return `${os.hostname()}-pid-${process.pid}`;
  }

  private async saveRun(manifest: ValidationRunManifest): Promise<void> {
    if (manifest.status === 'RUNNING') {
      manifest.heartbeatAt = new Date().toISOString();
    }
    assertValidContract('ValidationRunManifest', manifest);
    await this.storage.writeJsonAtomic(
      `evidence/validation-runs/${manifest.validationRunId}/manifest.json`,
      manifest,
    );
  }

  private async appendEvent(
    validationRunId: string,
    event: Omit<ValidationStageEvent, 'schemaVersion' | 'eventId' | 'validationRunId' | 'timestamp'>,
  ): Promise<void> {
    const full: ValidationStageEvent = {
      schemaVersion: SCHEMA_VERSION,
      eventId: `vevt-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      validationRunId,
      timestamp: new Date().toISOString(),
      ...event,
    };
    const file = this.storage.resolveInWorkspace(
      `evidence/validation-runs/${validationRunId}/events.jsonl`,
    );
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.appendFile(file, JSON.stringify(full) + '\n', 'utf8');
  }

  private async reconcileStale(manifest: ValidationRunManifest): Promise<ValidationRunManifest> {
    const active =
      this.activeRunId === manifest.validationRunId && this.activePromises.has(manifest.validationRunId);
    if ((manifest.status === 'RUNNING' || manifest.status === 'QUEUED') && !active) {
      const hb = manifest.heartbeatAt ? Date.parse(manifest.heartbeatAt) : Date.parse(manifest.startedAt);
      const expired = Number.isNaN(hb) || Date.now() - hb > STALE_RUN_HEARTBEAT_MS;
      const deadOwner = manifest.ownerId && manifest.ownerId !== this.ownerId();
      if (deadOwner || expired || !manifest.ownerId) {
        manifest.status = manifest.cancellationRequested ? 'CANCELLED' : 'INTERRUPTED';
        manifest.finishedAt = manifest.finishedAt ?? new Date().toISOString();
        manifest.durationMs = manifest.durationMs ?? Date.now() - Date.parse(manifest.startedAt);
        manifest.resumable = true;
        manifest.ownerId = null;
        manifest.errorMessage =
          manifest.errorMessage ?? 'Validation run interrupted by process restart; resume available from checkpoint.';
        await this.saveRun(manifest);
      }
    }
    return manifest;
  }

  public async listRuns(): Promise<ValidationRunManifest[]> {
    const root = this.storage.resolveInWorkspace('evidence/validation-runs');
    if (!fs.existsSync(root)) return [];
    const entries = await fsp.readdir(root, { withFileTypes: true });
    const runs: ValidationRunManifest[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const m = await this.storage.readJson<ValidationRunManifest>(
        `evidence/validation-runs/${entry.name}/manifest.json`,
      );
      if (m) runs.push(await this.reconcileStale(m));
    }
    runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return runs;
  }

  public async getRun(validationRunId: string): Promise<ValidationRunManifest | null> {
    if (!/^[a-z0-9-]+$/i.test(validationRunId)) {
      throw new ValidationOrchestratorError('INVALID_VALIDATION_RUN_ID', 'Invalid validationRunId.', 400);
    }
    const m = await this.storage.readJson<ValidationRunManifest>(
      `evidence/validation-runs/${validationRunId}/manifest.json`,
    );
    return m ? this.reconcileStale(m) : null;
  }

  public async getRunEvents(validationRunId: string): Promise<ValidationStageEvent[]> {
    const file = this.storage.resolveInWorkspace(`evidence/validation-runs/${validationRunId}/events.jsonl`);
    if (!fs.existsSync(file)) return [];
    const raw = await fsp.readFile(file, 'utf8');
    return raw
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line) as ValidationStageEvent;
        } catch {
          return null;
        }
      })
      .filter((x): x is ValidationStageEvent => Boolean(x));
  }

  public async listTrialsForTask(taskId: string): Promise<HarborTrialRecord[]> {
    const valRoot = this.storage.resolveInWorkspace('evidence/validations');
    if (!fs.existsSync(valRoot)) return [];
    const trials: HarborTrialRecord[] = [];
    const scanDir = async (dir: string, depth: number): Promise<void> => {
      if (depth > 4 || !fs.existsSync(dir)) return;
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isFile() && e.name === 'trial-record.json') {
          try {
            const parsed = JSON.parse(await fsp.readFile(full, 'utf8')) as HarborTrialRecord;
            if (parsed.taskId === taskId) trials.push(parsed);
          } catch {
            // ignore
          }
        } else if (e.isDirectory()) {
          await scanDir(full, depth + 1);
        }
      }
    };
    await scanDir(valRoot, 0);
    trials.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return trials;
  }

  public async cancelRun(validationRunId: string): Promise<ValidationRunManifest> {
    const m = await this.getRun(validationRunId);
    if (!m) {
      throw new ValidationOrchestratorError(
        'VALIDATION_RUN_NOT_FOUND',
        `Validation run "${validationRunId}" not found.`,
        404,
      );
    }
    m.cancellationRequested = true;
    const ctrl = this.abortControllers.get(validationRunId);
    if (ctrl) ctrl.abort(new Error('Validation run cancelled by user.'));
    if (m.status === 'RUNNING' && !ctrl) {
      m.status = 'CANCELLED';
      m.finishedAt = new Date().toISOString();
      m.resumable = true;
    }
    await this.saveRun(m);
    return m;
  }

  public async startValidationRun(options: {
    taskIds?: string[];
    runMutation?: boolean;
    runAlternativeCheck?: boolean;
    awaitCompletion?: boolean;
  } = {}): Promise<ValidationRunManifest> {
    if (this.activeRunId) {
      throw new ValidationOrchestratorError(
        'VALIDATION_RUN_ALREADY_ACTIVE',
        `Validation run ${this.activeRunId} is already running.`,
        409,
      );
    }
    const allTasks = await this.tasks.listTasks();
    const targetIds =
      options.taskIds && options.taskIds.length > 0
        ? options.taskIds
        : allTasks.map((t) => t.taskId);

    if (targetIds.length === 0) {
      throw new ValidationOrchestratorError(
        'NO_TASKS_TO_VALIDATE',
        'No registered tasks found in workspace/tasks to validate. Generate or register Phase 2 tasks before running validation.',
        412,
      );
    }

    const settings = await this.configService.getSettings();
    const validationRunId = `val-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const completedStagesByTask: Record<string, ValidationStage[]> = {};
    const resultsByTask: ValidationRunManifest['resultsByTask'] = {};

    for (const id of targetIds) {
      completedStagesByTask[id] = [];
      resultsByTask[id] = {
        taskId: id,
        status: 'QUEUED',
        certificationState: 'PENDING_VALIDATION',
        failureClassification: 'NONE',
        nopReward: null,
        oracleReward: null,
        mutationScore: null,
        qualityIndex: null,
        reproducible: false,
        trialIds: [],
        errorMessage: null,
      };
    }

    const manifest: ValidationRunManifest = {
      schemaVersion: SCHEMA_VERSION,
      validationRunId,
      mode: targetIds.length === 1 ? 'SINGLE_TASK' : 'BATCH',
      provenance: 'LOCAL_EXECUTION',
      taskIds: targetIds,
      status: 'RUNNING',
      currentTaskId: targetIds[0],
      currentStage: VALIDATION_STAGES[0],
      completedStagesByTask,
      resultsByTask,
      concurrency: settings.maxValidationConcurrency ?? 1,
      timeoutMs: settings.validationTimeoutMs ?? QUALITY_POLICY_DEFAULTS.validationTimeoutMs,
      ownerId: this.ownerId(),
      heartbeatAt: new Date().toISOString(),
      cancellationRequested: false,
      resumable: false,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      durationMs: null,
      errorMessage: null,
    };

    const ctrl = new AbortController();
    this.activeRunId = validationRunId;
    this.abortControllers.set(validationRunId, ctrl);
    await this.saveRun(manifest);

    const promise = this.executePipeline(manifest, {
      runMutation: options.runMutation ?? true,
      runAlternativeCheck:
        options.runAlternativeCheck ?? settings.allowAlternativeImplementationCheck ?? true,
      signal: ctrl.signal,
    }).finally(() => {
      if (this.activeRunId === validationRunId) this.activeRunId = null;
      this.abortControllers.delete(validationRunId);
      this.activePromises.delete(validationRunId);
    });
    this.activePromises.set(validationRunId, promise);

    if (options.awaitCompletion) {
      return promise;
    }
    return manifest;
  }

  public async resumeValidationRun(
    validationRunId: string,
    options: { awaitCompletion?: boolean } = {},
  ): Promise<ValidationRunManifest> {
    if (this.activeRunId) {
      throw new ValidationOrchestratorError(
        'VALIDATION_RUN_ALREADY_ACTIVE',
        `Validation run ${this.activeRunId} is already active.`,
        409,
      );
    }
    const existing = await this.getRun(validationRunId);
    if (!existing) {
      throw new ValidationOrchestratorError(
        'VALIDATION_RUN_NOT_FOUND',
        `Validation run "${validationRunId}" not found.`,
        404,
      );
    }
    if (existing.status === 'COMPLETED') {
      throw new ValidationOrchestratorError(
        'VALIDATION_RUN_ALREADY_COMPLETED',
        `Validation run "${validationRunId}" is already completed.`,
        409,
      );
    }

    existing.status = 'RUNNING';
    existing.cancellationRequested = false;
    existing.finishedAt = null;
    existing.errorMessage = null;
    existing.ownerId = this.ownerId();
    const ctrl = new AbortController();
    this.activeRunId = validationRunId;
    this.abortControllers.set(validationRunId, ctrl);
    await this.saveRun(existing);

    const settings = await this.configService.getSettings();
    const promise = this.executePipeline(existing, {
      runMutation: true,
      runAlternativeCheck: settings.allowAlternativeImplementationCheck ?? true,
      signal: ctrl.signal,
    }).finally(() => {
      if (this.activeRunId === validationRunId) this.activeRunId = null;
      this.abortControllers.delete(validationRunId);
      this.activePromises.delete(validationRunId);
    });
    this.activePromises.set(validationRunId, promise);
    return options.awaitCompletion ? promise : existing;
  }

  private async executePipeline(
    manifest: ValidationRunManifest,
    opts: { runMutation: boolean; runAlternativeCheck: boolean; signal: AbortSignal },
  ): Promise<ValidationRunManifest> {
    const runStart = Date.now();
    const valRunId = manifest.validationRunId;
    const settings = await this.configService.getSettings();
    const mutationBudget = settings.mutationBudget ?? QUALITY_POLICY_DEFAULTS.mutationBudget;
    const mutationThreshold = settings.mutationScoreThreshold ?? QUALITY_POLICY_DEFAULTS.mutationScoreThreshold;
    const reproCount = settings.reproducibilityCount ?? QUALITY_POLICY_DEFAULTS.reproducibilityTrials;
    const qualityThreshold = settings.qualityThreshold ?? QUALITY_POLICY_DEFAULTS.qualityThreshold;

    try {
      const env = await this.envDetector.detectAndPersist();
      const compat = await this.compatibility.checkAndPersist();
      const baseline = await this.repoManager.getBaselineManifest();

      const envBlocked = !env.localExecutionAllowed || !env.docker.meetsRequirement || !compat.overallCompatible;

      for (const taskId of manifest.taskIds) {
        if (opts.signal.aborted) break;
        const alreadyDone = manifest.resultsByTask[taskId];
        if (alreadyDone && alreadyDone.status === 'COMPLETED') continue;

        manifest.currentTaskId = taskId;
        const task = await this.tasks.getTask(taskId);
        if (!task) {
          manifest.resultsByTask[taskId] = {
            ...manifest.resultsByTask[taskId],
            status: 'FAILED',
            errorMessage: `Task ${taskId} missing from workspace/tasks registry.`,
          };
          continue;
        }

        const completed = manifest.completedStagesByTask[taskId] ?? [];
        const mark = async (stage: ValidationStage, msg: string, status: 'STARTED' | 'COMPLETED' | 'BLOCKED' | 'FAILED' = 'COMPLETED') => {
          manifest.currentStage = stage;
          if (status === 'COMPLETED' && !completed.includes(stage)) {
            completed.push(stage);
            manifest.completedStagesByTask[taskId] = completed;
          }
          await this.saveRun(manifest);
          await this.appendEvent(valRunId, {
            taskId,
            stage,
            status,
            message: msg,
            durationMs: null,
          });
        };

        await mark('VALIDATION_PREFLIGHT', `Preflight env ready=${Boolean(env.overallReady)}.`, envBlocked ? 'BLOCKED' : 'COMPLETED');
        await mark(
          'BASELINE_INTEGRITY',
          `Baseline status=${baseline.verificationStatus}, commit=${baseline.commitHash ?? 'null'}.`,
          baseline.verificationStatus === 'VERIFIED' ? 'COMPLETED' : 'BLOCKED',
        );
        await mark(
          'HARBOR_COMPATIBILITY',
          compat.overallCompatible
            ? `Harbor ${compat.installedVersion} compatible.`
            : `Harbor blocked: ${compat.blockers.join(' ')}`,
          compat.overallCompatible ? 'COMPLETED' : 'BLOCKED',
        );

        const taskDir = resolveSafePath(this.storage.paths.tasks, taskId);
        const beforeSnap = await this.regressionIntegrity.snapshotBefore(task);
        await mark('PACKAGE_INTEGRITY', `Verified task package files & SHA-256 snapshot for ${taskId}.`);
        await mark(
          'PATCH_APPLICABILITY',
          `Solution applicability=${task.solutionProposal?.patchApplicability ?? 'UNVERIFIED'}.`,
        );
        await mark('TEST_COLLECTION', `Fail-to-pass count=${task.testManifest?.failToPassIds.length ?? 0}.`);

        if (envBlocked || baseline.verificationStatus !== 'VERIFIED') {
          // Still safely run AST mutant construction (does NOT execute untrusted code) & evaluate quality honestly
          let mutationReport: MutationResult = task.mutation ?? {
            schemaVersion: SCHEMA_VERSION,
            mutationId: `mut-${taskId}-pending`,
            taskId,
            status: 'BLOCKED',
            provenance: 'LOCAL_EXECUTION',
            evaluationState: 'CONSTRUCTED_ONLY',
            categories: [],
            generatedMutants: 0,
            killedMutants: 0,
            survivingMutants: 0,
            invalidMutants: 0,
            equivalentMutants: 0,
            unresolvedMutants: 0,
            timeoutMutants: 0,
            mutationScore: null,
            thresholdUsed: mutationThreshold,
            meetsThreshold: false,
            blockingReasons: ['Docker runtime required for container mutation execution.'],
            testToMutantMap: [],
            executedAt: null,
          };

          if (opts.runMutation) {
            await mark('MUTATION_GENERATION', `Constructing non-executing Python AST mutants (budget=${mutationBudget}).`);
            mutationReport = await this.mutationEngine.runMutationAnalysis({
              task,
              budget: mutationBudget,
              threshold: mutationThreshold,
              timeoutMs: manifest.timeoutMs,
              signal: opts.signal,
            });
            await mark(
              'MUTATION_EXECUTION',
              `Mutation execution blocked in current runtime; constructed ${mutationReport.generatedMutants} AST mutant(s).`,
              'BLOCKED',
            );
          }

          const blockerList = [
            ...env.blockers,
            ...compat.blockers,
            ...(baseline.verificationStatus !== 'VERIFIED'
              ? [`Baseline pallets/click verification is ${baseline.verificationStatus} (requires local VERIFIED baseline).`]
              : []),
          ];

          const valResult: ValidationResult = {
            schemaVersion: SCHEMA_VERSION,
            validationId: valRunId,
            taskId,
            harborVersion: compat.installedVersion ?? HARBOR_PINNED_VERSION,
            provenance: 'LOCAL_EXECUTION',
            baselineIntegrity: baseline.verificationStatus === 'VERIFIED' ? 'PASSED' : 'BLOCKED',
            nopReward: null,
            nopStatus: 'BLOCKED',
            oracleReward: null,
            oracleStatus: 'BLOCKED',
            regressionStatus: 'BLOCKED',
            failureClassification: 'ENVIRONMENT_CONFIGURATION',
            environmentFailures: Array.from(new Set(blockerList)),
            durationMs: null,
            logPath: null,
            executedAt: null,
          };

          const updatedTask: TaskArtifact = {
            ...task,
            validation: valResult,
            mutation: mutationReport,
            updatedAt: new Date().toISOString(),
          };
          const qEval = this.qualityEvaluator.evaluateTask({
            task: updatedTask,
            baselineVerified: baseline.verificationStatus === 'VERIFIED',
            qualityThreshold,
            mutationThreshold,
          });
          updatedTask.qualityEvaluation = qEval;
          const passport = await this.passportService.generateAndPersist({
            task: updatedTask,
            mutationThreshold,
            qualityThreshold,
            generationModel: settings.geminiModel,
          });
          updatedTask.passportPath = passport.storedPath ?? null;
          updatedTask.passportStatus = 'ASSESSMENT_ONLY';
          await this.tasks.registerTask(updatedTask);

          await mark('QUALITY_EVALUATION', 'Evaluated 15 certification gates (blocked pending local Harbor trials).');
          await mark('PASSPORT_GENERATION', `Generated assessment report at ${passport.storedPath}.`);
          await mark('CERTIFICATION_DECISION', `Certification remained PENDING_VALIDATION (${blockerList[0] ?? 'BLOCKED_ENVIRONMENT'}).`, 'BLOCKED');

          manifest.resultsByTask[taskId] = {
            taskId,
            status: 'BLOCKED_ENVIRONMENT',
            certificationState: 'PENDING_VALIDATION',
            officialStatus: 'GENERATED_UNVALIDATED',
            failureClassification: 'ENVIRONMENT_CONFIGURATION',
            nopReward: null,
            oracleReward: null,
            mutationScore: mutationReport.mutationScore,
            qualityIndex: qEval.qualityIndex,
            reproducible: false,
            trialIds: [],
            errorMessage: Array.from(new Set(blockerList)).join(' '),
          };
          continue;
        }

        // Full local Docker + Harbor 0.25.0 execution path!
        await mark('ENVIRONMENT_BUILD', `Building/validating Harbor container from ${path.join(taskDir, 'environment/Dockerfile')}.`);
        const nopTrials: HarborTrialRecord[] = [];
        const oracleTrials: HarborTrialRecord[] = [];

        for (let i = 1; i <= reproCount; i++) {
          if (opts.signal.aborted) break;
          await mark('NOP_EXECUTION', `Executing Harbor NOP trial #${i}/${reproCount}.`, 'STARTED');
          const t = await this.harborRunner.runTrial({
            validationRunId: valRunId,
            task,
            agentType: 'nop',
            trialIndex: i,
            compatibility: compat,
            timeoutMs: manifest.timeoutMs,
            signal: opts.signal,
          });
          nopTrials.push(t);
        }
        await mark(
          'NOP_RESULT_ANALYSIS',
          `Completed ${nopTrials.length} NOP trial(s): rewards=${nopTrials.map((t) => t.reward ?? 'null').join(',')}.`,
        );

        for (let i = 1; i <= reproCount; i++) {
          if (opts.signal.aborted) break;
          await mark('ORACLE_EXECUTION', `Executing Harbor Oracle trial #${i}/${reproCount}.`, 'STARTED');
          const t = await this.harborRunner.runTrial({
            validationRunId: valRunId,
            task,
            agentType: 'oracle',
            trialIndex: i,
            compatibility: compat,
            timeoutMs: manifest.timeoutMs,
            signal: opts.signal,
          });
          oracleTrials.push(t);
        }
        await mark(
          'ORACLE_RESULT_ANALYSIS',
          `Completed ${oracleTrials.length} Oracle trial(s): rewards=${oracleTrials.map((t) => t.reward ?? 'null').join(',')}.`,
        );

        const allTrials = [...nopTrials, ...oracleTrials];
        const regReport = await this.regressionIntegrity.verifyAfter({
          task,
          beforeSnapshot: beforeSnap,
          trials: allTrials,
        });
        await mark(
          'REGRESSION_INTEGRITY',
          regReport.integrityPassed
            ? `Regression integrity passed (${regReport.executedRegressionIds.length} tests executed).`
            : `Regression integrity failed: ${regReport.tamperingFindings.join(' ')}`,
          regReport.integrityPassed ? 'COMPLETED' : 'FAILED',
        );

        const nopOk = nopTrials.length > 0 && nopTrials.every((t) => t.rewardValid && t.reward === 0 && t.failureClassification === 'NONE');
        const oracleOk = oracleTrials.length > 0 && oracleTrials.every((t) => t.rewardValid && t.reward === 1 && t.failureClassification === 'NONE');
        const regOk = regReport.integrityPassed && allTrials.every((t) => t.regressionReport && t.regressionReport.failedCount === 0);
        const officialAccepted = nopOk && oracleOk && regOk;

        let mutResult = task.mutation;
        if (opts.runMutation) {
          await mark('MUTATION_GENERATION', `Constructing AST mutants (budget=${mutationBudget}).`);
          mutResult = await this.mutationEngine.runMutationAnalysis({
            task,
            budget: mutationBudget,
            threshold: mutationThreshold,
            timeoutMs: manifest.timeoutMs,
            signal: opts.signal,
          });
          await mark(
            'MUTATION_EXECUTION',
            `Mutation score=${mutResult.mutationScore ?? 'N/A'} (${mutResult.killedMutants}/${mutResult.killedMutants + mutResult.survivingMutants}).`,
            mutResult.status === 'PASSED' ? 'COMPLETED' : 'FAILED',
          );
        }

        const altReport = await this.altImplEvaluator.evaluate({
          task,
          baseline,
          model: settings.geminiModel,
          enabled: opts.runAlternativeCheck && officialAccepted,
          signal: opts.signal,
        });
        await mark(
          'ALTERNATIVE_IMPLEMENTATION_CHECK',
          `Alternative implementation cross-check: ${altReport.findingClassification}.`,
        );

        const reproReport = await this.reproducibility.evaluate({
          taskId,
          requiredTrialsPerMode: reproCount,
          nopTrials,
          oracleTrials,
        });
        await mark(
          'REPRODUCIBILITY_CHECK',
          reproReport.consistent
            ? `Deterministic across ${nopTrials.length} NOP + ${oracleTrials.length} Oracle trials.`
            : `Reproducibility inconsistencies: ${reproReport.inconsistencies.join(' ')}`,
          reproReport.consistent ? 'COMPLETED' : 'FAILED',
        );

        const failureClass = this.repairOrchestrator.classifyValidationFailure({
          nopTrials,
          oracleTrials,
          mutation: mutResult ?? null,
          infraErrors: allTrials.flatMap((t) => t.infraErrors),
        });

        const valResult: ValidationResult = {
          schemaVersion: SCHEMA_VERSION,
          validationId: valRunId,
          taskId,
          harborVersion: compat.installedVersion ?? HARBOR_PINNED_VERSION,
          provenance: 'LOCAL_EXECUTION',
          baselineIntegrity: 'PASSED',
          nopReward: nopTrials[0]?.reward ?? null,
          nopStatus: nopOk ? 'PASSED' : 'FAILED',
          oracleReward: oracleTrials[0]?.reward ?? null,
          oracleStatus: oracleOk ? 'PASSED' : 'FAILED',
          regressionStatus: regOk ? 'PASSED' : 'FAILED',
          failureClassification: failureClass,
          nopTrialIds: nopTrials.map((t) => t.trialId),
          oracleTrialIds: oracleTrials.map((t) => t.trialId),
          environmentFailures: allTrials.flatMap((t) => t.infraErrors),
          durationMs: allTrials.reduce((s, t) => s + (t.durationMs ?? 0), 0),
          logPath: oracleTrials[0]?.verifierLogPath ?? nopTrials[0]?.verifierLogPath ?? null,
          executedAt: new Date().toISOString(),
        };

        const updatedTask: TaskArtifact = {
          ...task,
          baselineVerificationStatus: baseline.verificationStatus,
          validation: valResult,
          mutation: mutResult ?? null,
          regressionIntegrity: regReport,
          reproducibility: reproReport,
          alternativeImplementation: altReport,
          validationProvenance: 'LOCAL_EXECUTION',
          updatedAt: new Date().toISOString(),
        };

        const qEval = this.qualityEvaluator.evaluateTask({
          task: updatedTask,
          baselineVerified: true,
          qualityThreshold,
          mutationThreshold,
        });
        updatedTask.qualityEvaluation = qEval;

        const derived = deriveTaskCertificationState(updatedTask, mutationThreshold, qualityThreshold);
        const officialStatus = deriveOfficialTaskLifecycleState(updatedTask, mutationThreshold, qualityThreshold);
        const passport = await this.passportService.generateAndPersist({
          task: updatedTask,
          mutationThreshold,
          qualityThreshold,
          alternativeImplementation: altReport,
          generationModel: settings.geminiModel,
        });
        updatedTask.passportPath = passport.storedPath ?? null;
        updatedTask.passportStatus = derived === 'CERTIFIED' ? 'CERTIFIED' : 'ASSESSMENT_ONLY';

        await this.tasks.registerTask(updatedTask);
        await mark('QUALITY_EVALUATION', `Quality Index=${qEval.qualityIndex ?? 'N/A'} (${qEval.failedMandatoryGateIds.length} failed gates).`);
        await mark('PASSPORT_GENERATION', `Issued ${passport.reportKind} (${passport.passportId}).`);
        await mark('CERTIFICATION_DECISION', `Official=${officialStatus}; Internal=${derived}.`);

        manifest.resultsByTask[taskId] = {
          taskId,
          status: officialAccepted ? 'COMPLETED' : 'FAILED',
          certificationState: derived,
          officialStatus,
          failureClassification: failureClass,
          nopReward: valResult.nopReward,
          oracleReward: valResult.oracleReward,
          mutationScore: mutResult?.mutationScore ?? null,
          qualityIndex: qEval.qualityIndex,
          reproducible: reproReport.consistent,
          trialIds: allTrials.map((t) => t.trialId),
          errorMessage: failureClass === 'NONE' ? null : `Validation failed (${failureClass})`,
        };
      }

      await this.collectionValidator.validateAndPersist();

      const taskStatuses = Object.values(manifest.resultsByTask).map((r) => r.status);
      if (opts.signal.aborted || manifest.cancellationRequested) {
        manifest.status = 'CANCELLED';
        manifest.resumable = true;
      } else if (taskStatuses.every((s) => s === 'BLOCKED_ENVIRONMENT')) {
        manifest.status = 'BLOCKED_ENVIRONMENT';
        manifest.resumable = true;
        manifest.errorMessage = 'Docker & Harbor 0.25.0 local environment required for runtime execution.';
      } else if (taskStatuses.some((s) => s === 'FAILED')) {
        manifest.status = 'COMPLETED';
        manifest.resumable = false;
      } else {
        manifest.status = 'COMPLETED';
        manifest.resumable = false;
      }

      manifest.finishedAt = new Date().toISOString();
      manifest.durationMs = Date.now() - runStart;
      await this.saveRun(manifest);
      return manifest;
    } catch (err) {
      manifest.status = opts.signal.aborted ? 'CANCELLED' : 'FAILED';
      manifest.errorMessage = err instanceof Error ? err.message : String(err);
      manifest.finishedAt = new Date().toISOString();
      manifest.durationMs = Date.now() - runStart;
      manifest.resumable = true;
      await this.saveRun(manifest);
      return manifest;
    }
  }
}
