import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  APPROVED_REPOSITORY,
  CLICK_BEHAVIOR_DOMAINS,
  FULL_COMMIT_SHA_REGEX,
  SAFE_REQ_ID_REGEX,
  SAFE_TASK_ID_REGEX,
  SCHEMA_VERSION,
  STALE_RUN_HEARTBEAT_MS,
} from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  BaselineManifest,
  CandidateArtifactManifest,
  CandidateLifecycleState,
  CandidateRecord,
  DiversityMatrix,
  GeminiRoleInvocationRecord,
  GenerationConfig,
  GenerationMode,
  GenerationRunManifest,
  NoveltyEvidence,
  PipelineStage,
  RejectedCandidateRecord,
  RepositoryAnalysis,
  RepositoryContextBundle,
  RequirementTraceability,
  RunStageEvent,
  SolutionProposal,
  StaticValidationReport,
  StructuredFeatureContract,
  TaskArtifact,
  TestManifest,
} from '../../shared/types/index.ts';
import { FactoryConfigService } from '../config/FactoryConfigService.ts';
import { detectHostedPreviewPolicy } from '../environment/EnvironmentDetector.ts';
import { GeminiProvider, GeminiProviderError } from '../gemini/GeminiProvider.ts';
import { ActivityLogger } from '../logging/ActivityLogger.ts';
import { RepositoryAnalyzer } from '../repository/RepositoryAnalyzer.ts';
import { RepositoryManager } from '../repository/RepositoryManager.ts';
import { AtomicStorage, resolveSafePath } from '../storage/AtomicStorage.ts';
import { TaskRegistryService } from '../tasks/TaskRegistryService.ts';
import { StaticTaskValidator, computeContractDigest } from '../validation/StaticTaskValidator.ts';
import { AiRolesService, type ProposedFeatureIdea } from './AiRolesService.ts';
import { DiversityEngine, type DiversityCandidateInput } from './DiversityEngine.ts';
import { HarborTaskPackager } from './HarborTaskPackager.ts';
import { NoveltyGuard } from './NoveltyGuard.ts';
import { RepositoryContextBuilder } from './RepositoryContextBuilder.ts';
import { PatchValidationError, SolutionGenerationService } from './SolutionGenerationService.ts';
import { TestGenerationService, TestGenerationValidationError } from './TestGenerationService.ts';
import { TraceabilityService } from './TraceabilityService.ts';

export class OrchestratorError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface StartGenerationRunOptions {
  targetTaskCount?: number;
  aiModel?: string;
  fallbackModel?: string | null;
  generationMode?: GenerationMode;
  maxCandidateAttempts?: number;
  maxRepairAttempts?: number;
  maxConcurrentGeminiRequests?: number;
  apiRequestBudget?: number;
  tokenBudget?: number;
  randomSeed?: number;
  diversityThreshold?: number;
  awaitCompletion?: boolean;
}

function slugifyTaskId(slug: string, candidateIndex: number, usedIds: Set<string>): string {
  const cleaned = slug
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const base = cleaned.length >= 3 ? `click-${cleaned}` : `click-feature-${candidateIndex}`;
  let candidate = base.slice(0, 60);
  if (!SAFE_TASK_ID_REGEX.test(candidate)) {
    candidate = `click-feature-${candidateIndex}-${crypto.randomBytes(2).toString('hex')}`;
  }
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${base.slice(0, 52)}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function seededDomainOrder(seed: number): typeof CLICK_BEHAVIOR_DOMAINS[number][] {
  const items = [...CLICK_BEHAVIOR_DOMAINS];
  let s = (seed >>> 0) || 1;
  for (let i = items.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

export class GenerationOrchestrator {
  private readonly storage: AtomicStorage;
  private readonly configService: FactoryConfigService;
  private readonly activity: ActivityLogger;
  private readonly repoManager: RepositoryManager;
  private readonly analyzer: RepositoryAnalyzer;
  private readonly gemini: GeminiProvider;
  private readonly contextBuilder: RepositoryContextBuilder;
  private readonly noveltyGuard: NoveltyGuard;
  private readonly diversityEngine: DiversityEngine;
  private readonly aiRoles: AiRolesService;
  private readonly testGenerator: TestGenerationService;
  private readonly solutionGenerator: SolutionGenerationService;
  private readonly traceability: TraceabilityService;
  private readonly packager: HarborTaskPackager;
  private readonly staticValidator: StaticTaskValidator;
  private readonly tasks: TaskRegistryService;

  private activeRunId: string | null = null;
  private readonly abortControllers = new Map<string, AbortController>();
  private readonly activePromises = new Map<string, Promise<GenerationRunManifest>>();

  constructor(deps: {
    storage: AtomicStorage;
    config: FactoryConfigService;
    activity: ActivityLogger;
    repository: RepositoryManager;
    analyzer: RepositoryAnalyzer;
    gemini: GeminiProvider;
    contextBuilder: RepositoryContextBuilder;
    noveltyGuard: NoveltyGuard;
    diversityEngine: DiversityEngine;
    aiRoles: AiRolesService;
    testGenerator: TestGenerationService;
    solutionGenerator: SolutionGenerationService;
    traceability: TraceabilityService;
    packager: HarborTaskPackager;
    staticValidator: StaticTaskValidator;
    tasks: TaskRegistryService;
  }) {
    this.storage = deps.storage;
    this.configService = deps.config;
    this.activity = deps.activity;
    this.repoManager = deps.repository;
    this.analyzer = deps.analyzer;
    this.gemini = deps.gemini;
    this.contextBuilder = deps.contextBuilder;
    this.noveltyGuard = deps.noveltyGuard;
    this.diversityEngine = deps.diversityEngine;
    this.aiRoles = deps.aiRoles;
    this.testGenerator = deps.testGenerator;
    this.solutionGenerator = deps.solutionGenerator;
    this.traceability = deps.traceability;
    this.packager = deps.packager;
    this.staticValidator = deps.staticValidator;
    this.tasks = deps.tasks;
  }

  public getActiveRunId(): string | null {
    return this.activeRunId;
  }

  public async awaitRun(runId: string): Promise<GenerationRunManifest | null> {
    const active = this.activePromises.get(runId);
    if (active) {
      return active;
    }
    return this.getRun(runId);
  }

  private async appendStageEvent(
    runId: string,
    event: Omit<RunStageEvent, 'schemaVersion' | 'eventId' | 'runId' | 'timestamp'>,
  ): Promise<void> {
    const full: RunStageEvent = {
      schemaVersion: SCHEMA_VERSION,
      eventId: `evt-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      runId,
      timestamp: new Date().toISOString(),
      ...event,
    };
    const filePath = this.storage.resolveInWorkspace(`runs/${runId}/stage-events.jsonl`);
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    await fsp.appendFile(filePath, JSON.stringify(full) + '\n', 'utf8');
  }

  private currentOwnerId(): string {
    return `${os.hostname()}-pid-${process.pid}`;
  }

  private async saveRunManifest(manifest: GenerationRunManifest): Promise<void> {
    manifest.ownerId = this.activeRunId === manifest.runId ? this.currentOwnerId() : manifest.ownerId ?? null;
    if (manifest.status === 'RUNNING') {
      manifest.heartbeatAt = new Date().toISOString();
    }
    assertValidContract('GenerationRunManifest', manifest);
    await this.storage.writeJsonAtomic(`runs/${manifest.runId}/run-manifest.json`, manifest);
  }

  private async saveRejections(runId: string, rejections: RejectedCandidateRecord[]): Promise<void> {
    await this.storage.writeJsonAtomic(`runs/${runId}/rejected-candidates.json`, {
      schemaVersion: SCHEMA_VERSION,
      runId,
      rejectedCount: rejections.length,
      rejections,
      updatedAt: new Date().toISOString(),
    });
  }

  private async saveGenerationSummary(
    manifest: GenerationRunManifest,
    rejections: RejectedCandidateRecord[],
    diversityMatrix: DiversityMatrix | null,
  ): Promise<void> {
    await this.storage.writeJsonAtomic(`runs/${manifest.runId}/generation-summary.json`, {
      schemaVersion: SCHEMA_VERSION,
      runId: manifest.runId,
      status: manifest.status,
      generationMode: manifest.generationMode,
      baselineCommitSha: manifest.baselineCommitSha,
      baselineVerificationStatus: manifest.baselineVerificationStatus,
      requestedModel: manifest.requestedModel,
      fallbackModel: manifest.fallbackModel,
      actualModelsUsed: manifest.actualModelsUsed,
      targetTaskCount: manifest.targetTaskCount,
      acceptedCount: manifest.acceptedCount,
      rejectedCount: manifest.rejectedCount,
      failedCount: manifest.failedCount,
      requestsUsedInRun: manifest.requestsUsedInRun,
      tokensUsedInRun: manifest.tokensUsedInRun,
      durationMs: manifest.durationMs,
      acceptedTaskIds: manifest.candidates
        .filter((c) => c.taskId && (c.lifecycleState === 'DRAFT_UNVERIFIED_BASELINE' || c.lifecycleState === 'AWAITING_HARBOR_VALIDATION' || c.lifecycleState === 'PACKAGED_UNVALIDATED'))
        .map((c) => c.taskId),
      rejectionBreakdown: rejections.map((r) => ({
        candidateId: r.candidateId,
        title: r.title,
        stage: r.stage,
        lifecycleState: r.lifecycleState,
        reason: r.reason,
      })),
      diversityAcceptedCount: diversityMatrix?.acceptedCandidateIds.length ?? manifest.acceptedCount,
      generatedAt: new Date().toISOString(),
    });
  }

  private async reconcileStaleRun(manifest: GenerationRunManifest): Promise<GenerationRunManifest> {
    const isLocallyActive =
      this.activeRunId === manifest.runId && this.activePromises.has(manifest.runId);
    if ((manifest.status === 'RUNNING' || manifest.status === 'QUEUED') && !isLocallyActive) {
      const lastHeartbeatMs = manifest.heartbeatAt ? Date.parse(manifest.heartbeatAt) : Date.parse(manifest.startedAt);
      const heartbeatExpired = Number.isNaN(lastHeartbeatMs) || Date.now() - lastHeartbeatMs > STALE_RUN_HEARTBEAT_MS;
      const differentOwner = manifest.ownerId && manifest.ownerId !== this.currentOwnerId();

      if (differentOwner || heartbeatExpired || !manifest.ownerId) {
        manifest.status = manifest.cancellationRequested ? 'CANCELLED' : 'INTERRUPTED';
        manifest.finishedAt = manifest.finishedAt ?? new Date().toISOString();
        manifest.durationMs = manifest.durationMs ?? Date.now() - Date.parse(manifest.startedAt);
        manifest.resumable = true;
        manifest.ownerId = null;
        manifest.errorMessage =
          manifest.errorMessage ??
          (manifest.cancellationRequested
            ? 'Run cancelled during execution.'
            : 'Run interrupted by server restart or stale lock recovery; checkpoint resume preserves existing candidate artifacts.');
        await this.saveRunManifest(manifest);
      }
    }
    return manifest;
  }

  public async listRuns(): Promise<GenerationRunManifest[]> {
    await this.storage.ensureWorkspaceDirs();
    const runsDir = this.storage.paths.runs;
    if (!fs.existsSync(runsDir)) return [];
    const entries = await fsp.readdir(runsDir, { withFileTypes: true });
    const manifests: GenerationRunManifest[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const manifest = await this.storage.readJson<GenerationRunManifest>(
        `runs/${entry.name}/run-manifest.json`,
      );
      if (manifest) {
        manifests.push(await this.reconcileStaleRun(manifest));
      }
    }
    manifests.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return manifests;
  }

  public async getRun(runId: string): Promise<GenerationRunManifest | null> {
    if (!/^[a-z0-9-]+$/i.test(runId)) {
      throw new OrchestratorError('INVALID_RUN_ID', 'Invalid generation run ID.', 400);
    }
    const manifest = await this.storage.readJson<GenerationRunManifest>(`runs/${runId}/run-manifest.json`);
    return manifest ? this.reconcileStaleRun(manifest) : null;
  }

  public async getRunEvents(runId: string, limit = 200): Promise<RunStageEvent[]> {
    if (!/^[a-z0-9-]+$/i.test(runId)) {
      throw new OrchestratorError('INVALID_RUN_ID', 'Invalid generation run ID.', 400);
    }
    const filePath = this.storage.resolveInWorkspace(`runs/${runId}/stage-events.jsonl`);
    if (!fs.existsSync(filePath)) return [];
    const raw = await fsp.readFile(filePath, 'utf8');
    const lines = raw.trim().split('\n').filter(Boolean);
    const sliced = lines.slice(-Math.max(1, Math.min(1000, limit)));
    const events: RunStageEvent[] = [];
    for (const line of sliced) {
      try {
        events.push(JSON.parse(line) as RunStageEvent);
      } catch {
        // Ignore malformed trailing line
      }
    }
    return events;
  }

  public async getRunCandidates(runId: string): Promise<CandidateRecord[]> {
    const run = await this.getRun(runId);
    if (!run) return [];
    return run.candidates;
  }

  public async getRunDiversity(runId: string): Promise<DiversityMatrix | null> {
    if (!/^[a-z0-9-]+$/i.test(runId)) {
      throw new OrchestratorError('INVALID_RUN_ID', 'Invalid generation run ID.', 400);
    }
    return this.storage.readJson<DiversityMatrix>(`runs/${runId}/diversity-matrix.json`);
  }

  private resolveGenerationModeOrThrow(
    requestedMode: GenerationMode | undefined,
    baseline: BaselineManifest,
  ): GenerationMode {
    const policy = detectHostedPreviewPolicy();
    const effectiveMode =
      requestedMode ??
      (policy.localExecutionAllowed && baseline.verificationStatus === 'VERIFIED'
        ? 'LOCAL_VERIFIED'
        : null);

    if (!effectiveMode) {
      throw new OrchestratorError(
        'GENERATION_MODE_PRECONDITION_FAILED',
        policy.localExecutionAllowed
          ? `Baseline pytest verification is not VERIFIED (current=${baseline.verificationStatus}). Run local baseline verification first or explicitly request mode='HOSTED_PREVIEW_DRAFT'.`
          : `Hosted preview runtime restricts local Python/Git execution. Explicitly pass generationMode='HOSTED_PREVIEW_DRAFT' to generate draft task packages.`,
        412,
      );
    }

    if (effectiveMode === 'LOCAL_VERIFIED') {
      if (!policy.localExecutionAllowed) {
        throw new OrchestratorError(
          'LOCAL_EXECUTION_DISABLED_IN_HOSTED_PREVIEW',
          'LOCAL_VERIFIED generation cannot run inside hosted preview. Use HOSTED_PREVIEW_DRAFT mode or run in Local Verified CLI/Node mode.',
          412,
        );
      }
      if (baseline.verificationStatus !== 'VERIFIED') {
        throw new OrchestratorError(
          'BASELINE_NOT_VERIFIED',
          `LOCAL_VERIFIED generation requires VERIFIED baseline status (current=${baseline.verificationStatus}). Run npm run baseline:verify first.`,
          412,
        );
      }
    }

    return effectiveMode;
  }

  public async startRun(options: StartGenerationRunOptions = {}): Promise<GenerationRunManifest> {
    if (this.activeRunId) {
      throw new OrchestratorError(
        'GENERATION_RUN_IN_PROGRESS',
        `Generation run ${this.activeRunId} is already active in this workspace. Wait for completion or cancel it first.`,
        409,
      );
    }

    const [baseline, savedGenCfg, settings] = await Promise.all([
      this.repoManager.getBaselineManifest(),
      this.configService.getGenerationConfig(),
      this.configService.getSettings(),
    ]);

    if (!baseline.commitHash || !FULL_COMMIT_SHA_REGEX.test(baseline.commitHash)) {
      throw new OrchestratorError(
        'BASELINE_COMMIT_MISSING',
        'No pinned 40-character baseline commit SHA resolved. Resolve or prepare baseline pallets/click first.',
        412,
      );
    }

    if (!this.gemini.isConfigured()) {
      throw new OrchestratorError(
        'GEMINI_API_KEY_MISSING',
        'GEMINI_API_KEY is not configured in the server environment. Configure it in AI Studio Secrets or .env before starting generation.',
        412,
      );
    }

    const requestedMode = options.generationMode ?? savedGenCfg.generationMode;
    const generationMode = this.resolveGenerationModeOrThrow(requestedMode, baseline);

    const config: GenerationConfig = await this.configService.updateGenerationConfig({
      targetTaskCount: options.targetTaskCount ?? savedGenCfg.targetTaskCount,
      aiModel: options.aiModel ?? savedGenCfg.aiModel ?? settings.geminiModel,
      fallbackModel:
        options.fallbackModel !== undefined
          ? options.fallbackModel
          : (savedGenCfg.fallbackModel ?? settings.fallbackGeminiModel ?? null),
      generationMode,
      maxCandidateAttempts: options.maxCandidateAttempts ?? savedGenCfg.maxCandidateAttempts,
      maxRepairAttempts: options.maxRepairAttempts ?? savedGenCfg.maxRepairAttempts,
      maxConcurrentGeminiRequests:
        options.maxConcurrentGeminiRequests ?? savedGenCfg.maxConcurrentGeminiRequests ?? 2,
      apiRequestBudget: options.apiRequestBudget ?? savedGenCfg.apiRequestBudget,
      tokenBudget: options.tokenBudget ?? savedGenCfg.tokenBudget,
      randomSeed: options.randomSeed ?? savedGenCfg.randomSeed,
      diversityThreshold: options.diversityThreshold ?? savedGenCfg.diversityThreshold,
    });

    // Ensure Settings mirror model/budget preferences cleanly for GeminiProvider
    if (
      settings.geminiModel !== config.aiModel ||
      settings.fallbackGeminiModel !== (config.fallbackModel ?? null) ||
      settings.apiRequestBudget !== config.apiRequestBudget ||
      settings.tokenBudget !== config.tokenBudget
    ) {
      await this.configService.updateSettings({
        geminiModel: config.aiModel,
        fallbackGeminiModel: config.fallbackModel ?? null,
        maxConcurrentGeminiRequests: config.maxConcurrentGeminiRequests ?? 2,
        apiRequestBudget: config.apiRequestBudget,
        tokenBudget: config.tokenBudget,
      });
    }

    const runId = `run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const manifest: GenerationRunManifest = {
      schemaVersion: SCHEMA_VERSION,
      runId,
      generationMode,
      status: 'RUNNING',
      currentStage: 'PRE_FLIGHT',
      completedStages: [],
      baselineCommitSha: baseline.commitHash,
      baselineVerificationStatus: baseline.verificationStatus,
      config,
      provider: 'google-genai',
      requestedModel: config.aiModel,
      fallbackModel: config.fallbackModel ?? null,
      actualModelsUsed: [],
      targetTaskCount: config.targetTaskCount,
      acceptedCount: 0,
      rejectedCount: 0,
      failedCount: 0,
      candidates: [],
      roleInvocations: [],
      requestsUsedInRun: 0,
      tokensUsedInRun: 0,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      durationMs: null,
      cancellationRequested: false,
      errorMessage: null,
      resumable: false,
      checkpointStage: 'PRE_FLIGHT',
      ownerId: this.currentOwnerId(),
      heartbeatAt: new Date().toISOString(),
      checkpointData: {
        attemptCount: 0,
        domainCursor: 0,
        lastCandidateId: null,
        recoveryNotes: [],
      },
    };

    const controller = new AbortController();
    this.activeRunId = runId;
    this.abortControllers.set(runId, controller);

    await this.saveRunManifest(manifest);
    await this.saveRejections(runId, []);
    await this.appendStageEvent(runId, {
      candidateId: null,
      stage: 'PRE_FLIGHT',
      status: 'STARTED',
      message: `Started generation run ${runId} (${generationMode}, target=${config.targetTaskCount}, model=${config.aiModel}).`,
      durationMs: null,
    });
    await this.activity.log({
      runId,
      operation: 'generation.run.start',
      component: 'GENERATION',
      status: 'RUNNING',
      message: `Started feature generation run ${runId} (mode=${generationMode}, target=${config.targetTaskCount}).`,
    });

    const promise = this.executeRunPipeline(manifest, baseline, controller.signal, []).finally(() => {
      if (this.activeRunId === runId) {
        this.activeRunId = null;
      }
      this.abortControllers.delete(runId);
      this.activePromises.delete(runId);
    });
    this.activePromises.set(runId, promise);

    if (options.awaitCompletion) {
      return promise;
    }
    return manifest;
  }

  public async cancelRun(runId: string): Promise<GenerationRunManifest> {
    const manifest = await this.getRun(runId);
    if (!manifest) {
      throw new OrchestratorError('RUN_NOT_FOUND', `Generation run "${runId}" does not exist.`, 404);
    }

    const controller = this.abortControllers.get(runId);
    manifest.cancellationRequested = true;

    if (controller) {
      controller.abort(new Error(`Generation run ${runId} cancelled by user.`));
      await this.saveRunManifest(manifest);
      await this.appendStageEvent(runId, {
        candidateId: null,
        stage: manifest.currentStage,
        status: 'CANCELLED',
        message: 'Cancellation requested; aborting active Gemini requests cleanly.',
        durationMs: null,
      });
    } else if (manifest.status === 'RUNNING' || manifest.status === 'QUEUED') {
      manifest.status = 'CANCELLED';
      manifest.finishedAt = new Date().toISOString();
      manifest.durationMs = Date.now() - Date.parse(manifest.startedAt);
      manifest.resumable = true;
      await this.saveRunManifest(manifest);
    }

    await this.activity.log({
      runId,
      operation: 'generation.run.cancel',
      component: 'GENERATION',
      severity: 'WARN',
      status: 'CANCELLED',
      message: `Cancellation requested for run ${runId}.`,
    });

    return manifest;
  }

  public async resumeRun(
    runId: string,
    options: { awaitCompletion?: boolean } = {},
  ): Promise<GenerationRunManifest> {
    if (this.activeRunId) {
      throw new OrchestratorError(
        'GENERATION_RUN_IN_PROGRESS',
        `Generation run ${this.activeRunId} is currently active.`,
        409,
      );
    }

    const existing = await this.getRun(runId);
    if (!existing) {
      throw new OrchestratorError('RUN_NOT_FOUND', `Generation run "${runId}" does not exist.`, 404);
    }
    if (existing.status === 'GENERATION_COMPLETE' && existing.acceptedCount >= existing.targetTaskCount) {
      throw new OrchestratorError(
        'RUN_ALREADY_COMPLETE',
        `Generation run "${runId}" already reached its target (${existing.acceptedCount}/${existing.targetTaskCount}).`,
        409,
      );
    }

    const baseline = await this.repoManager.getBaselineManifest();
    this.resolveGenerationModeOrThrow(existing.generationMode, baseline);
    if (!this.gemini.isConfigured()) {
      throw new OrchestratorError(
        'GEMINI_API_KEY_MISSING',
        'GEMINI_API_KEY is missing; cannot resume generation run.',
        412,
      );
    }

    // Rehydrate already accepted diversity inputs from persisted contracts so we don't duplicate
    const priorDiversityInputs: DiversityCandidateInput[] = [];
    for (const cand of existing.candidates) {
      if (cand.artifactPaths.contractPath) {
        const contract = await this.storage.readJson<StructuredFeatureContract>(
          cand.artifactPaths.contractPath.replace(/^workspace\//, ''),
        );
        if (contract) {
          priorDiversityInputs.push({
            candidateId: cand.candidateId,
            title: contract.title,
            summary: contract.summary,
            signature: contract.behavioralSignature,
            requirementTexts: contract.functionalRequirements.map((r) => r.description),
          });
        }
      }
    }

    existing.status = 'RUNNING';
    existing.cancellationRequested = false;
    existing.errorMessage = null;
    existing.finishedAt = null;
    existing.resumable = false;
    existing.ownerId = this.currentOwnerId();
    existing.heartbeatAt = new Date().toISOString();
    if (!existing.checkpointData) {
      existing.checkpointData = {
        attemptCount: Math.max(0, existing.candidates.length),
        domainCursor: Math.max(0, existing.candidates.length),
        lastCandidateId: existing.candidates.at(-1)?.candidateId ?? null,
        recoveryNotes: [`Resumed from ${existing.checkpointStage} preserving ${existing.acceptedCount} accepted draft(s).`],
      };
    } else {
      existing.checkpointData.recoveryNotes.push(
        `Resumed at ${new Date().toISOString()} from ${existing.checkpointStage} preserving ${existing.acceptedCount} accepted draft(s).`,
      );
    }

    // Reconcile any orphaned GENERATING candidate left mid-flight when process crashed
    for (const cand of existing.candidates) {
      if (cand.lifecycleState === 'GENERATING' || cand.lifecycleState === 'DISCOVERED') {
        cand.lifecycleState = 'GENERATION_FAILED';
        cand.rejectionReason =
          cand.rejectionReason ?? 'Interrupted before candidate package registration; preserved on disk for audit.';
        cand.updatedAt = new Date().toISOString();
        existing.failedCount += 1;
      }
    }

    const controller = new AbortController();
    this.activeRunId = runId;
    this.abortControllers.set(runId, controller);

    await this.saveRunManifest(existing);
    await this.appendStageEvent(runId, {
      candidateId: null,
      stage: existing.checkpointStage,
      status: 'STARTED',
      message: `Resuming run ${runId} from checkpoint ${existing.checkpointStage} (${existing.acceptedCount}/${existing.targetTaskCount} already accepted).`,
      durationMs: null,
    });

    const promise = this.executeRunPipeline(
      existing,
      baseline,
      controller.signal,
      priorDiversityInputs,
    ).finally(() => {
      if (this.activeRunId === runId) {
        this.activeRunId = null;
      }
      this.abortControllers.delete(runId);
      this.activePromises.delete(runId);
    });
    this.activePromises.set(runId, promise);

    if (options.awaitCompletion) {
      return promise;
    }
    return existing;
  }

  private markStage(manifest: GenerationRunManifest, stage: PipelineStage): void {
    manifest.currentStage = stage;
    manifest.checkpointStage = stage;
    if (!manifest.completedStages.includes(stage)) {
      manifest.completedStages.push(stage);
    }
  }

  private recordInvocation(
    manifest: GenerationRunManifest,
    inv: GeminiRoleInvocationRecord,
  ): void {
    manifest.roleInvocations.push(inv);
    manifest.requestsUsedInRun += 1;
    manifest.tokensUsedInRun += inv.totalTokens ?? 0;
    if (inv.actualModel && !manifest.actualModelsUsed.includes(inv.actualModel)) {
      manifest.actualModelsUsed.push(inv.actualModel);
    }
  }

  private async executeRunPipeline(
    manifest: GenerationRunManifest,
    baseline: BaselineManifest,
    signal: AbortSignal,
    initialAcceptedDiversity: DiversityCandidateInput[],
  ): Promise<GenerationRunManifest> {
    const runStartMs = Date.now();
    const runId = manifest.runId;
    const policy = detectHostedPreviewPolicy();

    const rejectionsData =
      (await this.storage.readJson<{ rejections: RejectedCandidateRecord[] }>(
        `runs/${runId}/rejected-candidates.json`,
      )) ?? { rejections: [] };
    const rejections: RejectedCandidateRecord[] = rejectionsData.rejections ?? [];
    const diversityPool: DiversityCandidateInput[] = [...initialAcceptedDiversity];
    const existingTasks = await this.tasks.listTasks();
    const usedTaskIds = new Set(existingTasks.map((t) => t.taskId));
    const priorSignatures: Array<{ candidateId: string; title: string; signature: StructuredFeatureContract['behavioralSignature'] }> =
      initialAcceptedDiversity.map((d) => ({
        candidateId: d.candidateId,
        title: d.title,
        signature: d.signature,
      }));
    const acceptedSummaries: Array<{ title: string; domain: string; apis: string[] }> =
      initialAcceptedDiversity.map((d) => ({
        title: d.title,
        domain: d.signature.behavioralDomain,
        apis: d.signature.affectedPublicApis,
      }));
    const rejectedTitles: string[] = rejections.map((r) => r.title);

    const pushRejection = async (
      candidate: CandidateRecord,
      stage: PipelineStage,
      lifecycleState: CandidateLifecycleState,
      reason: string,
    ): Promise<void> => {
      candidate.lifecycleState = lifecycleState;
      candidate.rejectionReason = reason;
      candidate.updatedAt = new Date().toISOString();
      if (lifecycleState === 'GENERATION_FAILED') {
        manifest.failedCount += 1;
      } else {
        manifest.rejectedCount += 1;
      }
      rejections.push({
        candidateId: candidate.candidateId,
        title: candidate.title,
        featureDomain: candidate.featureDomain,
        stage,
        lifecycleState,
        reason,
        timestamp: new Date().toISOString(),
      });
      await this.saveRejections(runId, rejections);
      await this.saveRunManifest(manifest);
    };

    try {
      // Stage 1: PRE_FLIGHT & Analysis verification
      this.markStage(manifest, 'PRE_FLIGHT');
      let analysis: RepositoryAnalysis | null = await this.analyzer.getLatestAnalysis();
      if (!analysis || analysis.commitHash !== baseline.commitHash) {
        analysis = await this.analyzer.analyzeCurrentBaseline();
      }
      await this.appendStageEvent(runId, {
        candidateId: null,
        stage: 'PRE_FLIGHT',
        status: 'COMPLETED',
        message: `Pre-flight passed (${analysis.sourceFiles.length} source files, ${analysis.symbols.length} symbols at ${analysis.commitHash.slice(0, 12)}).`,
        durationMs: Date.now() - runStartMs,
      });

      if (signal.aborted) {
        throw new GeminiProviderError('GEMINI_CANCELLED', 'Cancelled after PRE_FLIGHT.', 499);
      }

      // Stage 2: BASELINE_CONTEXT
      this.markStage(manifest, 'BASELINE_CONTEXT');
      await this.appendStageEvent(runId, {
        candidateId: null,
        stage: 'BASELINE_CONTEXT',
        status: 'STARTED',
        message: 'Constructing deterministic commit-pinned domain context bundles.',
        durationMs: null,
      });
      const orderedDomains = seededDomainOrder(manifest.config.randomSeed);
      const contextBundles = new Map<string, RepositoryContextBundle>();
      for (const dom of orderedDomains) {
        const bundle = await this.contextBuilder.buildBundleForDomain(analysis, dom.id);
        contextBundles.set(dom.id, bundle);
      }
      await this.storage.writeJsonAtomic(`runs/${runId}/context-bundles.json`, {
        schemaVersion: SCHEMA_VERSION,
        runId,
        baselineCommitSha: baseline.commitHash,
        bundles: Array.from(contextBundles.values()).map((b) => ({
          bundleId: b.bundleId,
          domainId: b.domainId,
          domainLabel: b.domainLabel,
          contextSha256: b.contextSha256,
          relevantModules: b.relevantModules,
          totalEstimatedBytes: b.totalEstimatedBytes,
        })),
      });
      await this.appendStageEvent(runId, {
        candidateId: null,
        stage: 'BASELINE_CONTEXT',
        status: 'COMPLETED',
        message: `Built ${contextBundles.size} deterministic context bundles.`,
        durationMs: null,
      });

      const baselineFileCache = new Map<string, { content: string; sha256: string }>();
      const loadBaselineFile = async (relPath: string): Promise<{ content: string; sha256: string } | null> => {
        if (baselineFileCache.has(relPath)) return baselineFileCache.get(relPath)!;
        try {
          const loaded = await this.repoManager.getFileContent(relPath, baseline.commitHash!);
          const item = { content: loaded.content, sha256: loaded.sha256 };
          baselineFileCache.set(relPath, item);
          return item;
        } catch {
          return null;
        }
      };

      let candidateSeq = manifest.candidates.length;
      let domainCursor = manifest.checkpointData?.domainCursor ?? manifest.candidates.length;
      let attemptCount = manifest.checkpointData?.attemptCount ?? 0;

      while (
        manifest.acceptedCount < manifest.targetTaskCount &&
        attemptCount < manifest.config.maxCandidateAttempts &&
        !signal.aborted
      ) {
        // Enforce run-level request and token budgets cleanly
        if (
          manifest.requestsUsedInRun >= manifest.config.apiRequestBudget ||
          manifest.tokensUsedInRun >= manifest.config.tokenBudget
        ) {
          await this.appendStageEvent(runId, {
            candidateId: null,
            stage: manifest.currentStage,
            status: 'BLOCKED',
            message: `Run budget exhausted (requests=${manifest.requestsUsedInRun}/${manifest.config.apiRequestBudget}, tokens=${manifest.tokensUsedInRun}/${manifest.config.tokenBudget}). Stopping cleanly.`,
            durationMs: null,
          });
          break;
        }

        const dom = orderedDomains[domainCursor % orderedDomains.length];
        domainCursor += 1;
        attemptCount += 1;
        manifest.checkpointData = {
          attemptCount,
          domainCursor,
          lastCandidateId: manifest.candidates.at(-1)?.candidateId ?? null,
          recoveryNotes: manifest.checkpointData?.recoveryNotes ?? [],
        };
        const contextBundle = contextBundles.get(dom.id)!;

        // Stage 3: FEATURE_DISCOVERY
        this.markStage(manifest, 'FEATURE_DISCOVERY');
        await this.appendStageEvent(runId, {
          candidateId: null,
          stage: 'FEATURE_DISCOVERY',
          status: 'STARTED',
          message: `Discovering candidate feature ideas for domain "${dom.label}" (attempt ${attemptCount}/${manifest.config.maxCandidateAttempts}).`,
          durationMs: null,
        });

        let proposals: ProposedFeatureIdea[] = [];
        try {
          const remainingNeeded = manifest.targetTaskCount - manifest.acceptedCount;
          const discovery = await this.aiRoles.runFeatureArchitect({
            context: contextBundle,
            existingAcceptedSummary: acceptedSummaries,
            rejectedTitles,
            proposalCount: Math.min(2, Math.max(1, remainingNeeded)),
            model: manifest.requestedModel,
            seed: manifest.config.randomSeed + attemptCount,
            runId,
            signal,
          });
          this.recordInvocation(manifest, discovery.invocation);
          proposals = discovery.proposals;
          await this.saveRunManifest(manifest);
          await this.appendStageEvent(runId, {
            candidateId: null,
            stage: 'FEATURE_DISCOVERY',
            status: 'COMPLETED',
            message: `FeatureArchitect proposed ${proposals.length} idea(s) in "${dom.label}".`,
            durationMs: discovery.invocation.durationMs,
          });
        } catch (err) {
          const classified = this.gemini.classifyError(err);
          await this.appendStageEvent(runId, {
            candidateId: null,
            stage: 'FEATURE_DISCOVERY',
            status: classified.code === 'GEMINI_CANCELLED' ? 'CANCELLED' : 'FAILED',
            message: `Feature discovery error (${classified.code}): ${classified.message}`,
            durationMs: null,
          });
          if (
            classified.code === 'GEMINI_CANCELLED' ||
            classified.code === 'GEMINI_API_KEY_MISSING' ||
            classified.code === 'GEMINI_AUTH_INVALID' ||
            classified.code === 'API_REQUEST_BUDGET_EXCEEDED' ||
            classified.code === 'TOKEN_BUDGET_EXCEEDED'
          ) {
            manifest.errorMessage = classified.message;
            break;
          }
          continue;
        }

        for (const idea of proposals) {
          if (manifest.acceptedCount >= manifest.targetTaskCount || signal.aborted) break;
          if (
            manifest.requestsUsedInRun >= manifest.config.apiRequestBudget ||
            manifest.tokensUsedInRun >= manifest.config.tokenBudget
          ) {
            break;
          }

          candidateSeq += 1;
          const candidateId = `cand-${String(candidateSeq).padStart(3, '0')}`;
          const candidateDirRel = `runs/${runId}/candidates/${candidateId}`;
          const candidateRecord: CandidateRecord = {
            schemaVersion: SCHEMA_VERSION,
            runId,
            candidateId,
            taskId: null,
            title: idea.title || `Candidate ${candidateId}`,
            featureDomain: idea.featureDomain || dom.id,
            lifecycleState: 'DISCOVERED',
            repairAttempts: 0,
            rejectionReason: null,
            gateOutcomes: {
              baselineStatus: baseline.verificationStatus,
              noveltyStatus: 'NOT_RUN',
              diversityStatus: 'NOT_RUN',
              contractStatus: 'NOT_RUN',
              staticIntegrityStatus: 'NOT_RUN',
              patchApplicabilityStatus: 'NOT_RUN',
              harborValidationStatus: 'NOT_RUN',
            },
            artifactPaths: {
              contractPath: null,
              noveltyPath: null,
              signaturePath: null,
              traceabilityPath: null,
              staticValidationPath: null,
              manifestPath: null,
              packageDir: null,
            },
            updatedAt: new Date().toISOString(),
          };
          manifest.candidates.push(candidateRecord);
          await this.saveRunManifest(manifest);

          try {
            // Stage 4: NOVELTY_SCREENING
            this.markStage(manifest, 'NOVELTY_SCREENING');
            const novelty = await this.noveltyGuard.screenCandidate({
              candidate: {
                candidateId,
                title: idea.title,
                featureDomain: idea.featureDomain || dom.id,
                proposedBehavior: idea.proposedBehavior,
                publicApiExpectations: idea.publicApiExpectations,
                targetModules: idea.targetModules,
                behavioralSignature: idea.behavioralSignature,
              },
              analysis,
              contextBundle,
              priorSignatures,
              useGeminiSemanticReview: true,
              model: manifest.requestedModel,
              runId,
              signal,
            });
            const noveltyPath = `workspace/${candidateDirRel}/novelty-evidence.json`;
            await this.storage.writeJsonAtomic(`${candidateDirRel}/novelty-evidence.json`, novelty);
            candidateRecord.artifactPaths.noveltyPath = noveltyPath;
            candidateRecord.gateOutcomes.noveltyStatus = novelty.outcome;

            if (novelty.outcome !== 'NO_MATCH_FOUND') {
              rejectedTitles.push(idea.title);
              await pushRejection(candidateRecord, 'NOVELTY_SCREENING', 'NOVELTY_REJECTED', novelty.rationale);
              await this.appendStageEvent(runId, {
                candidateId,
                stage: 'NOVELTY_SCREENING',
                status: 'COMPLETED',
                message: `Rejected "${idea.title}" by NoveltyGuard (${novelty.outcome}).`,
                durationMs: null,
              });
              continue;
            }

            // Stage 5: DIVERSITY_SCREENING
            this.markStage(manifest, 'DIVERSITY_SCREENING');
            const normalizedSig = this.diversityEngine.normalizeSignature(idea.behavioralSignature);
            const signaturePath = `workspace/${candidateDirRel}/behavioral-signature.json`;
            await this.storage.writeJsonAtomic(`${candidateDirRel}/behavioral-signature.json`, normalizedSig);
            candidateRecord.artifactPaths.signaturePath = signaturePath;

            const candDiversityInput: DiversityCandidateInput = {
              candidateId,
              title: idea.title,
              summary: idea.summary,
              signature: normalizedSig,
              requirementTexts: idea.functionalRequirements.map((r) => r.description),
            };
            const divEval = this.diversityEngine.evaluateAgainstAccepted(
              candDiversityInput,
              diversityPool,
              manifest.config.diversityThreshold,
            );
            candidateRecord.gateOutcomes.diversityStatus = divEval.accepted ? 'ACCEPTED' : 'REJECTED';

            if (!divEval.accepted) {
              rejectedTitles.push(idea.title);
              await pushRejection(candidateRecord, 'DIVERSITY_SCREENING', 'DIVERSITY_REJECTED', divEval.reason);
              await this.appendStageEvent(runId, {
                candidateId,
                stage: 'DIVERSITY_SCREENING',
                status: 'COMPLETED',
                message: `Rejected "${idea.title}" by DiversityEngine (maxSim=${divEval.maxSimilarity}).`,
                durationMs: null,
              });
              continue;
            }

            // Stage 6 & 7: CONTRACT_GENERATION & CONTRACT_REVIEW
            this.markStage(manifest, 'CONTRACT_GENERATION');
            const taskId = slugifyTaskId(idea.taskSlug || idea.title, candidateSeq, usedTaskIds);
            usedTaskIds.add(taskId);
            candidateRecord.taskId = taskId;
            candidateRecord.lifecycleState = 'GENERATING';

            const sanitizedReqs = (idea.functionalRequirements.length >= 2
              ? idea.functionalRequirements
              : [
                  ...idea.functionalRequirements,
                  {
                    id: 'REQ-002',
                    description: 'Preserve baseline Click CLI and API compatibility across existing options.',
                    priority: 'MUST' as const,
                    observableOutcome: 'Existing Click commands continue functioning identically.',
                  },
                ]
            ).map((r, idx) => ({
              id: SAFE_REQ_ID_REGEX.test(r.id) ? r.id : `REQ-${String(idx + 1).padStart(3, '0')}`,
              description: r.description,
              priority: r.priority,
              observableOutcome: r.observableOutcome,
            }));

            const excerptById = new Map(contextBundle.sourceExcerpts.map((e) => [e.sourceRefId, e]));
            const sourceRefs = idea.sourceRefIds
              .map((id) => excerptById.get(id))
              .filter((e): e is NonNullable<typeof e> => Boolean(e))
              .map((e) => ({
                sourceRefId: e.sourceRefId,
                path: e.path,
                sha256: e.sha256,
                rationale: `Grounded baseline reference for ${idea.title}`,
              }));
            if (sourceRefs.length === 0 && contextBundle.sourceExcerpts[0]) {
              const e = contextBundle.sourceExcerpts[0];
              sourceRefs.push({
                sourceRefId: e.sourceRefId,
                path: e.path,
                sha256: e.sha256,
                rationale: `Primary module excerpt for ${dom.label}`,
              });
            }

            const safeTargetModules = idea.targetModules.filter(
              (m) => m.startsWith('src/click/') && m.endsWith('.py') && analysis.sourceFiles.includes(m),
            );
            const targetModules =
              safeTargetModules.length > 0
                ? safeTargetModules
                : contextBundle.relevantModules.filter((m) => m.startsWith('src/click/')).slice(0, 2);

            const nowIso = new Date().toISOString();
            const draftContractCore = {
              schemaVersion: SCHEMA_VERSION,
              contractId: `contract-${taskId}`,
              taskId,
              repositoryFullName: APPROVED_REPOSITORY.fullName,
              repositoryUrl: APPROVED_REPOSITORY.url,
              baselineCommitSha: baseline.commitHash!,
              title: idea.title,
              summary: idea.summary,
              category: 'feature-development',
              featureDomain: idea.featureDomain || dom.id,
              problemDescription: idea.problemDescription,
              existingBehavior: idea.existingBehavior,
              proposedBehavior: idea.proposedBehavior,
              targetModules,
              publicApiChanges: idea.publicApiExpectations,
              publicApiExpectations: idea.publicApiExpectations,
              functionalRequirements: sanitizedReqs,
              acceptanceCriteria: idea.acceptanceCriteria,
              edgeCases: idea.edgeCases.length > 0 ? idea.edgeCases : ['Handles empty or default arguments cleanly.'],
              negativeCases: idea.negativeCases.length > 0 ? idea.negativeCases : ['Raises Click usage error on invalid input.'],
              backwardCompatibility:
                idea.backwardCompatibility.length > 0
                  ? idea.backwardCompatibility
                  : ['Existing Click commands and parameter defaults remain unchanged.'],
              outOfScope: idea.outOfScope,
              nonGoals: idea.outOfScope,
              sourceReferences: sourceRefs,
              noveltyEvidenceRef: noveltyPath,
              noveltyEvidence: {
                checkedModules: novelty.searchedFiles,
                checkedTests: analysis.discoveredTestIdentifiers.slice(0, 20),
                duplicateRiskScore: novelty.duplicateRiskScore,
              },
              behavioralSignature: normalizedSig,
              createdAt: nowIso,
            };

            this.markStage(manifest, 'CONTRACT_REVIEW');
            const critic = await this.aiRoles.runRequirementCritic({
              draftContract: draftContractCore,
              context: contextBundle,
              model: manifest.requestedModel,
              seed: manifest.config.randomSeed + candidateSeq,
              runId,
              candidateId,
              signal,
            });
            this.recordInvocation(manifest, critic.invocation);
            await this.saveRunManifest(manifest);

            if (critic.review.verdict === 'REJECTED') {
              candidateRecord.gateOutcomes.contractStatus = 'REJECTED';
              rejectedTitles.push(idea.title);
              await pushRejection(
                candidateRecord,
                'CONTRACT_REVIEW',
                'CONTRACT_REJECTED',
                critic.review.rejectionReason || 'RequirementCritic rejected draft contract.',
              );
              continue;
            }

            candidateRecord.gateOutcomes.contractStatus = 'APPROVED';
            const finalReqs =
              critic.review.refinedFunctionalRequirements && critic.review.refinedFunctionalRequirements.length >= 2
                ? critic.review.refinedFunctionalRequirements
                : draftContractCore.functionalRequirements;

            const preDigestContract: StructuredFeatureContract = {
              ...draftContractCore,
              functionalRequirements: finalReqs,
              edgeCases:
                critic.review.refinedEdgeCases && critic.review.refinedEdgeCases.length > 0
                  ? critic.review.refinedEdgeCases
                  : draftContractCore.edgeCases,
              negativeCases:
                critic.review.refinedNegativeCases && critic.review.refinedNegativeCases.length > 0
                  ? critic.review.refinedNegativeCases
                  : draftContractCore.negativeCases,
              backwardCompatibility:
                critic.review.refinedBackwardCompatibility && critic.review.refinedBackwardCompatibility.length > 0
                  ? critic.review.refinedBackwardCompatibility
                  : draftContractCore.backwardCompatibility,
              contractSha256: '0'.repeat(64),
              frozenAt: new Date().toISOString(),
              reviewSummary: {
                reviewedByRole: 'RequirementCritic',
                issuesFound: critic.review.issues.length,
                refinementsApplied: critic.review.refinementsApplied,
                verdict: critic.review.verdict,
              },
            };
            const frozenContract: StructuredFeatureContract = {
              ...preDigestContract,
              contractSha256: computeContractDigest(preDigestContract),
            };
            assertValidContract('StructuredFeatureContract', frozenContract);
            const contractPath = `workspace/${candidateDirRel}/feature-contract.json`;
            await this.storage.writeJsonAtomic(`${candidateDirRel}/feature-contract.json`, frozenContract);
            candidateRecord.artifactPaths.contractPath = contractPath;

            // Load target source files for isolated Role D
            const targetFilesFullContent: Array<{ path: string; sha256: string; content: string }> = [];
            const baselineFilesMap = new Map<string, { content: string; sha256: string }>();
            for (const modPath of frozenContract.targetModules) {
              const loaded = await loadBaselineFile(modPath);
              if (loaded) {
                baselineFilesMap.set(modPath, loaded);
                targetFilesFullContent.push({ path: modPath, sha256: loaded.sha256, content: loaded.content });
              }
            }
            if (targetFilesFullContent.length === 0) {
              throw new Error(`Could not load baseline source file(s) for ${frozenContract.targetModules.join(', ')}`);
            }

            // Stages 8..10: Independent Test Author (C) + Independent Solution Author (D) + Traceability + QualityCritic (E) + bounded repair loop
            let testArtifact: Awaited<ReturnType<TestGenerationService['buildValidatedTestArtifact']>> | null = null;
            let solutionArtifact: Awaited<ReturnType<SolutionGenerationService['buildValidatedSolution']>> | null = null;
            let traceMatrix: RequirementTraceability | null = null;
            let repairGuidance: string | undefined;
            let qualityPassed = false;

            const maxRounds = 1 + Math.max(0, manifest.config.maxRepairAttempts);
            for (let round = 1; round <= maxRounds; round++) {
              if (signal.aborted) break;
              if (round > 1) {
                candidateRecord.repairAttempts += 1;
              }

              this.markStage(manifest, 'TEST_GENERATION');
              this.markStage(manifest, 'SOLUTION_GENERATION');

              const [testsRes, solRes] = await Promise.all([
                this.aiRoles.runIndependentTestAuthor({
                  frozenContract,
                  context: contextBundle,
                  repairGuidance,
                  model: manifest.requestedModel,
                  seed: manifest.config.randomSeed + candidateSeq + round,
                  runId,
                  candidateId,
                  signal,
                }),
                this.aiRoles.runIndependentSolutionAuthor({
                  frozenContract,
                  context: contextBundle,
                  targetFilesFullContent,
                  repairGuidance,
                  model: manifest.requestedModel,
                  seed: manifest.config.randomSeed + candidateSeq + round + 100,
                  runId,
                  candidateId,
                  signal,
                }),
              ]);
              this.recordInvocation(manifest, testsRes.invocation);
              this.recordInvocation(manifest, solRes.invocation);
              await this.saveRunManifest(manifest);

              const roundIssues: string[] = [];
              try {
                testArtifact = await this.testGenerator.buildValidatedTestArtifact({
                  contract: frozenContract,
                  authored: testsRes.output,
                  analysis,
                  localPytestReconciled:
                    manifest.generationMode === 'LOCAL_VERIFIED' && policy.localExecutionAllowed,
                });
              } catch (err) {
                if (err instanceof TestGenerationValidationError) {
                  roundIssues.push(...err.issues);
                } else {
                  roundIssues.push(err instanceof Error ? err.message : String(err));
                }
              }

              try {
                solutionArtifact = await this.solutionGenerator.buildValidatedSolution({
                  contract: frozenContract,
                  authored: solRes.output,
                  baseline,
                  baselineFiles: baselineFilesMap,
                  allowPatchCheckExecution:
                    manifest.generationMode === 'LOCAL_VERIFIED' && policy.localExecutionAllowed,
                });
              } catch (err) {
                if (err instanceof PatchValidationError) {
                  roundIssues.push(...err.issues);
                } else {
                  roundIssues.push(err instanceof Error ? err.message : String(err));
                }
              }

              if (roundIssues.length > 0 || !testArtifact || !solutionArtifact) {
                repairGuidance = `Fix deterministic validation issues:\n- ${roundIssues.join('\n- ')}`;
                if (round === maxRounds) {
                  throw new Error(repairGuidance);
                }
                continue;
              }

              this.markStage(manifest, 'TRACEABILITY_REVIEW');
              traceMatrix = this.traceability.buildTraceabilityMatrix({
                contract: frozenContract,
                testManifest: testArtifact.manifest,
                solutionProposal: solutionArtifact.proposal,
              });

              const criticRes = await this.aiRoles.runQualityCritic({
                frozenContract,
                testFileContent: testArtifact.testFileContent,
                patchPreview: solutionArtifact.patchContent,
                traceability: traceMatrix,
                model: manifest.requestedModel,
                seed: manifest.config.randomSeed + candidateSeq + round,
                runId,
                candidateId,
                signal,
              });
              this.recordInvocation(manifest, criticRes.invocation);
              await this.saveRunManifest(manifest);

              if (criticRes.output.verdict === 'PASS') {
                qualityPassed = true;
                break;
              }
              if (criticRes.output.verdict === 'REJECT') {
                throw new Error(`QualityCritic rejected candidate: ${criticRes.output.summary}`);
              }

              const blockingIssues = criticRes.output.issues.filter((i) => i.severity === 'BLOCKING');
              if (blockingIssues.length === 0 && (traceMatrix.unmappedRequirements?.length ?? 0) === 0) {
                qualityPassed = true;
                break;
              }
              repairGuidance = blockingIssues
                .map((i) => `[${i.category}] ${i.description} -> ${i.repairInstruction}`)
                .join('\n');
              if (round === maxRounds) {
                throw new Error(`Exhausted repair attempts (${maxRounds}). Remaining critic issues: ${repairGuidance}`);
              }
            }

            if (signal.aborted) break;
            if (!qualityPassed || !testArtifact || !solutionArtifact || !traceMatrix) {
              throw new Error('Candidate did not pass QualityCritic within bounded repair attempts.');
            }

            await this.storage.writeJsonAtomic(`${candidateDirRel}/test-manifest.json`, testArtifact.manifest);
            await this.storage.writeJsonAtomic(`${candidateDirRel}/solution-proposal.json`, solutionArtifact.proposal);
            const tracePath = `workspace/${candidateDirRel}/traceability.json`;
            await this.storage.writeJsonAtomic(`${candidateDirRel}/traceability.json`, traceMatrix);
            candidateRecord.artifactPaths.traceabilityPath = tracePath;
            candidateRecord.gateOutcomes.patchApplicabilityStatus = solutionArtifact.proposal.patchApplicability;

            // Stage 11 & 12: PATCH_CONSTRUCTION & PACKAGE_BUILD
            this.markStage(manifest, 'PATCH_CONSTRUCTION');
            this.markStage(manifest, 'PACKAGE_BUILD');

            const finalLifecycleState: CandidateLifecycleState =
              manifest.generationMode === 'LOCAL_VERIFIED'
                ? 'AWAITING_HARBOR_VALIDATION'
                : 'DRAFT_UNVERIFIED_BASELINE';

            const packaged = await this.packager.packageTask({
              runId,
              candidateId,
              contract: frozenContract,
              baseline,
              contextSha256: contextBundle.contextSha256,
              testFileContent: testArtifact.testFileContent,
              testManifest: testArtifact.manifest,
              failToPass: testArtifact.failToPass,
              passToPass: testArtifact.passToPass,
              patchContent: solutionArtifact.patchContent,
              lifecycleState: finalLifecycleState,
            });
            const manifestPath = `workspace/${candidateDirRel}/artifact-manifest.json`;
            await this.storage.writeJsonAtomic(`${candidateDirRel}/artifact-manifest.json`, packaged.manifest);
            candidateRecord.artifactPaths.manifestPath = manifestPath;
            candidateRecord.artifactPaths.packageDir = packaged.packageDirRel;

            // Stage 13: STATIC_VALIDATION
            this.markStage(manifest, 'STATIC_VALIDATION');
            const staticReport: StaticValidationReport = await this.staticValidator.validatePackage({
              taskAbsDir: resolveSafePath(this.storage.paths.tasks, frozenContract.taskId),
              expectedCommitSha: baseline.commitHash!,
              contract: frozenContract,
              novelty,
              diversityDecision: {
                candidateId,
                title: frozenContract.title,
                domain: frozenContract.featureDomain,
                decision: 'ACCEPTED',
                maxSimilarityToAccepted: divEval.maxSimilarity,
                mostSimilarCandidateId: divEval.mostSimilarCandidateId,
                reason: divEval.reason,
              },
              testManifest: testArtifact.manifest,
              solutionProposal: solutionArtifact.proposal,
              traceability: traceMatrix,
            });
            const staticPath = `workspace/${candidateDirRel}/static-validation.json`;
            await this.storage.writeJsonAtomic(`${candidateDirRel}/static-validation.json`, staticReport);
            candidateRecord.artifactPaths.staticValidationPath = staticPath;
            candidateRecord.gateOutcomes.staticIntegrityStatus = staticReport.overallStatus;

            if (staticReport.overallStatus !== 'PASSED') {
              // Remove unaccepted package directory from tasks registry so only valid tasks remain registered
              await fsp
                .rm(resolveSafePath(this.storage.paths.tasks, frozenContract.taskId), { recursive: true, force: true })
                .catch(() => {});
              await pushRejection(
                candidateRecord,
                'STATIC_VALIDATION',
                'STATIC_VALIDATION_FAILED',
                staticReport.blockingFailures.join('; '),
              );
              continue;
            }

            // Stage 14: CANDIDATE_REGISTRATION
            this.markStage(manifest, 'CANDIDATE_REGISTRATION');
            const taskArtifact: TaskArtifact = {
              schemaVersion: SCHEMA_VERSION,
              taskId: frozenContract.taskId,
              title: frozenContract.title,
              category: 'feature-development',
              baselineCommitSha: baseline.commitHash!,
              contract: frozenContract,
              packageDir: packaged.packageDirRel,
              files: packaged.files,
              runId,
              candidateId,
              lifecycleState: finalLifecycleState,
              generationMode: manifest.generationMode,
              baselineVerificationStatus: baseline.verificationStatus,
              novelty,
              behavioralSignature: normalizedSig,
              staticValidation: staticReport,
              testManifest: testArtifact.manifest,
              solutionProposal: solutionArtifact.proposal,
              artifactManifest: packaged.manifest,
              validation: null,
              mutation: null,
              traceability: traceMatrix,
              createdAt: nowIso,
              updatedAt: new Date().toISOString(),
            };
            await this.tasks.registerTask(taskArtifact);

            candidateRecord.lifecycleState = finalLifecycleState;
            candidateRecord.updatedAt = new Date().toISOString();
            manifest.acceptedCount += 1;
            diversityPool.push(candDiversityInput);
            priorSignatures.push({
              candidateId,
              title: frozenContract.title,
              signature: normalizedSig,
            });
            acceptedSummaries.push({
              title: frozenContract.title,
              domain: frozenContract.featureDomain,
              apis: frozenContract.publicApiExpectations,
            });
            await this.saveRunManifest(manifest);
            await this.appendStageEvent(runId, {
              candidateId,
              stage: 'CANDIDATE_REGISTRATION',
              status: 'COMPLETED',
              message: `Registered task ${frozenContract.taskId} (${finalLifecycleState}, accepted=${manifest.acceptedCount}/${manifest.targetTaskCount}).`,
              durationMs: null,
            });
          } catch (candErr) {
            const msg = candErr instanceof Error ? candErr.message : String(candErr);
            await pushRejection(candidateRecord, manifest.currentStage, 'GENERATION_FAILED', msg);
            await this.appendStageEvent(runId, {
              candidateId,
              stage: manifest.currentStage,
              status: 'FAILED',
              message: `Candidate ${candidateId} failed: ${msg}`,
              durationMs: null,
            });
            if (candErr instanceof GeminiProviderError && candErr.code === 'GEMINI_CANCELLED') {
              break;
            }
          }
        }
      }

      // Stage 15: GENERATION_COMPLETE
      this.markStage(manifest, 'GENERATION_COMPLETE');
      const diversityMatrix =
        diversityPool.length > 0
          ? this.diversityEngine.buildMatrix(runId, diversityPool, manifest.config.diversityThreshold)
          : this.diversityEngine.buildMatrix(runId, [], manifest.config.diversityThreshold);
      await this.storage.writeJsonAtomic(`runs/${runId}/diversity-matrix.json`, diversityMatrix);

      manifest.finishedAt = new Date().toISOString();
      manifest.durationMs = Date.now() - runStartMs;
      if (signal.aborted || manifest.cancellationRequested) {
        manifest.status = 'CANCELLED';
        manifest.resumable = true;
      } else if (manifest.acceptedCount >= manifest.targetTaskCount) {
        manifest.status = 'GENERATION_COMPLETE';
        manifest.resumable = false;
      } else if (manifest.acceptedCount > 0) {
        manifest.status = 'PARTIAL_SUCCESS';
        manifest.resumable = true;
      } else {
        manifest.status = 'FAILED';
        manifest.resumable = true;
        if (!manifest.errorMessage) {
          manifest.errorMessage = 'No candidate tasks passed all Phase 2 generation and validation gates.';
        }
      }

      await this.saveRunManifest(manifest);
      await this.saveGenerationSummary(manifest, rejections, diversityMatrix);
      await this.appendStageEvent(runId, {
        candidateId: null,
        stage: 'GENERATION_COMPLETE',
        status: manifest.status === 'CANCELLED' ? 'CANCELLED' : manifest.status === 'FAILED' ? 'FAILED' : 'COMPLETED',
        message: `Run ${runId} finished with status=${manifest.status} (accepted=${manifest.acceptedCount}/${manifest.targetTaskCount}, rejected=${manifest.rejectedCount}, failed=${manifest.failedCount}).`,
        durationMs: manifest.durationMs,
      });
      await this.activity.log({
        runId,
        operation: 'generation.run.finish',
        component: 'GENERATION',
        severity: manifest.status === 'GENERATION_COMPLETE' ? 'INFO' : 'WARN',
        status: manifest.status === 'CANCELLED' ? 'CANCELLED' : manifest.status === 'FAILED' ? 'FAILED' : 'PASSED',
        durationMs: manifest.durationMs,
        message: `Finished generation run ${runId} (${manifest.status}, ${manifest.acceptedCount}/${manifest.targetTaskCount} tasks).`,
        errorMessage: manifest.errorMessage,
      });

      return manifest;
    } catch (fatalErr) {
      const msg = fatalErr instanceof Error ? fatalErr.message : String(fatalErr);
      manifest.finishedAt = new Date().toISOString();
      manifest.durationMs = Date.now() - runStartMs;
      manifest.status = signal.aborted || manifest.cancellationRequested ? 'CANCELLED' : 'FAILED';
      manifest.errorMessage = msg;
      manifest.resumable = true;
      await this.saveRunManifest(manifest);
      await this.saveGenerationSummary(manifest, rejections, null);
      await this.appendStageEvent(runId, {
        candidateId: null,
        stage: manifest.currentStage,
        status: manifest.status === 'CANCELLED' ? 'CANCELLED' : 'FAILED',
        message: msg,
        durationMs: manifest.durationMs,
      });
      await this.activity.log({
        runId,
        operation: 'generation.run.error',
        component: 'GENERATION',
        severity: 'ERROR',
        status: manifest.status === 'CANCELLED' ? 'CANCELLED' : 'FAILED',
        durationMs: manifest.durationMs,
        message: `Generation run ${runId} halted (${manifest.status}).`,
        errorMessage: msg,
      });
      return manifest;
    }
  }
}
