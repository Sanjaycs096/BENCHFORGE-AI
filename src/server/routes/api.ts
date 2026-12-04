import express, { Router, type Request, type Response, type NextFunction } from 'express';
import type { BenchforgeServices } from '../../core/BenchforgeContainer.ts';
import { isConfiguredSecretValue } from '../../core/config/FactoryConfigService.ts';
import { EvidenceImportError, type RawJsonEvidenceImportPayload } from '../../core/evidence/EvidenceImportService.ts';
import { WorkspaceSnapshotError } from '../../core/storage/WorkspaceSnapshotService.ts';
import {
  AVAILABLE_GEMINI_MODELS,
  CLICK_BEHAVIOR_DOMAINS,
  HARBOR_PINNED_VERSION,
  MUTATION_OPERATORS,
  QUALITY_POLICY_DEFAULTS,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { deriveTaskCertificationState } from '../../shared/schemas/index.ts';
import type {
  ActivitySeverity,
  ActivityEvent,
  GenerationMode,
  MutationExecutionRecord,
  MutationResult,
} from '../../shared/types/index.ts';
import { requireLocalPrivilegedRuntime } from '../middleware/security.ts';

function sendOk<T>(res: Response, data: T, status = 200): void {
  res.status(status).json({
    ok: true,
    data,
    timestamp: new Date().toISOString(),
  });
}

function asyncRoute(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

export function createApiRouter(services: BenchforgeServices): Router {
  const router = Router();

  router.get(
    '/health',
    asyncRoute(async (_req, res) => {
      const workspaceWritable = await services.storage.isWorkspaceWritable();
      sendOk(res, {
        status: workspaceWritable ? 'HEALTHY' : 'DEGRADED',
        service: 'BENCHFORGE AI',
        phase: 'PHASE_4',
        harborPinnedVersion: HARBOR_PINNED_VERSION,
        runtimeEnvironment: services.policy.runtimeEnvironment,
        localExecutionAllowed: services.policy.localExecutionAllowed,
        workspaceWritable,
        geminiConfigured: services.gemini.isConfigured(),
        activeGenerationRunId: services.orchestrator.getActiveRunId(),
        activeValidationRunId: services.validationOrchestrator.getActiveRunId(),
      });
    }),
  );

  router.get(
    '/settings',
    asyncRoute(async (_req, res) => {
      const [settings, usage, lastTest, lastStructuredTest, discoveredModels] = await Promise.all([
        services.config.getSettings(),
        services.gemini.getUsageStats(),
        services.gemini.getLatestConnectionTest(),
        services.gemini.getLatestStructuredTest(),
        services.gemini.getLatestDiscoveredModels(),
      ]);
      sendOk(res, {
        settings,
        availableModels: AVAILABLE_GEMINI_MODELS,
        discoveredModels,
        geminiConfigured: services.gemini.isConfigured(),
        githubTokenConfigured: isConfiguredSecretValue(process.env.GITHUB_TOKEN),
        usage,
        lastConnectionTest: lastTest,
        lastStructuredTest,
      });
    }),
  );

  router.put(
    '/settings',
    asyncRoute(async (req, res) => {
      const body = req.body as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      if (typeof body.geminiModel === 'string') patch.geminiModel = body.geminiModel.trim();
      if (body.fallbackGeminiModel === null || typeof body.fallbackGeminiModel === 'string') {
        patch.fallbackGeminiModel =
          typeof body.fallbackGeminiModel === 'string' && body.fallbackGeminiModel.trim().length > 0
            ? body.fallbackGeminiModel.trim()
            : null;
      }
      if (typeof body.maxConcurrentGeminiRequests === 'number') {
        patch.maxConcurrentGeminiRequests = body.maxConcurrentGeminiRequests;
      }
      if (typeof body.apiRequestBudget === 'number') patch.apiRequestBudget = body.apiRequestBudget;
      if (typeof body.tokenBudget === 'number') patch.tokenBudget = body.tokenBudget;
      if (typeof body.requestTimeoutMs === 'number') patch.requestTimeoutMs = body.requestTimeoutMs;
      if (typeof body.maxRetries === 'number') patch.maxRetries = body.maxRetries;
      if (typeof body.validationTimeoutMs === 'number') patch.validationTimeoutMs = body.validationTimeoutMs;
      if (typeof body.harborBuildTimeoutMs === 'number') patch.harborBuildTimeoutMs = body.harborBuildTimeoutMs;
      if (typeof body.mutationBudget === 'number') patch.mutationBudget = body.mutationBudget;
      if (typeof body.mutationScoreThreshold === 'number') patch.mutationScoreThreshold = body.mutationScoreThreshold;
      if (typeof body.repairBudget === 'number') patch.repairBudget = body.repairBudget;
      if (typeof body.reproducibilityCount === 'number') patch.reproducibilityCount = body.reproducibilityCount;
      if (typeof body.qualityThreshold === 'number') patch.qualityThreshold = body.qualityThreshold;
      if (typeof body.maxValidationConcurrency === 'number') patch.maxValidationConcurrency = body.maxValidationConcurrency;
      if (typeof body.allowAlternativeImplementationCheck === 'boolean') {
        patch.allowAlternativeImplementationCheck = body.allowAlternativeImplementationCheck;
      }

      const updated = await services.config.updateSettings(patch);
      await services.activity.log({
        operation: 'settings.update',
        component: 'CONFIG',
        status: 'PASSED',
        message: `Updated system settings (model=${updated.geminiModel}, fallback=${updated.fallbackGeminiModel ?? 'none'}, qualityThreshold=${updated.qualityThreshold}, mutationThreshold=${updated.mutationScoreThreshold}).`,
      });
      sendOk(res, updated);
    }),
  );

  router.post(
    '/settings/reset',
    asyncRoute(async (_req, res) => {
      const reset = await services.config.resetSettings();
      await services.activity.log({
        operation: 'settings.reset',
        component: 'CONFIG',
        status: 'PASSED',
        message: 'Reset application settings to factory defaults.',
      });
      sendOk(res, reset);
    }),
  );

  router.get(
    '/environment/diagnostics',
    asyncRoute(async (req, res) => {
      const refresh = req.query.refresh !== 'false';
      const diagnostics = refresh
        ? await services.environment.detectAndPersist()
        : (await services.environment.getLatest()) ?? (await services.environment.detectAndPersist());
      if (refresh) {
        await services.activity.log({
          operation: 'environment.diagnostics.check',
          component: 'ENVIRONMENT',
          severity: diagnostics.blockers.length > 0 ? 'WARN' : 'INFO',
          status: 'PASSED',
          message: `Completed environment diagnostics (${diagnostics.runtimeEnvironment}, ${diagnostics.blockers.length} blocker(s)).`,
        });
      }
      sendOk(res, diagnostics);
    }),
  );

  router.get(
    '/gemini/models',
    asyncRoute(async (req, res) => {
      const refresh = req.query.refresh !== 'false';
      const result = await services.gemini.discoverModels(refresh);
      sendOk(res, result);
    }),
  );

  router.post(
    '/gemini/test',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as { model?: unknown };
      const modelOverride = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined;
      const result = await services.gemini.testConnection(modelOverride);
      sendOk(res, result);
    }),
  );

  router.post(
    '/gemini/test-structured',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as { model?: unknown };
      const modelOverride = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined;
      const result = await services.gemini.testStructuredConnection(modelOverride);
      sendOk(res, result);
    }),
  );

  router.get(
    '/repository/metadata',
    asyncRoute(async (req, res) => {
      const refresh = req.query.refresh === 'true';
      const metadata = await services.repository.getMetadata(refresh);
      sendOk(res, metadata);
    }),
  );

  router.get(
    '/repository/releases',
    asyncRoute(async (req, res) => {
      const refresh = req.query.refresh === 'true';
      const releases = await services.repository.getStableReleases(refresh);
      sendOk(res, releases);
    }),
  );

  router.get(
    '/repository/baseline',
    asyncRoute(async (_req, res) => {
      const [manifest, repoConfig] = await Promise.all([
        services.repository.getBaselineManifest(),
        services.config.getRepositoryConfig(),
      ]);
      sendOk(res, { manifest, config: repoConfig });
    }),
  );

  router.post(
    '/repository/resolve-baseline',
    asyncRoute(async (req, res) => {
      const body = req.body as { releaseTag?: unknown; commitSha?: unknown };
      const manifest = await services.repository.resolveBaseline({
        releaseTag: typeof body.releaseTag === 'string' ? body.releaseTag : undefined,
        commitSha: typeof body.commitSha === 'string' ? body.commitSha : undefined,
      });
      sendOk(res, manifest);
    }),
  );

  router.post(
    '/repository/prepare',
    requireLocalPrivilegedRuntime,
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as { releaseTag?: unknown; commitSha?: unknown };
      const manifest = await services.repository.prepareLocalClone({
        releaseTag: typeof body.releaseTag === 'string' ? body.releaseTag : undefined,
        commitSha: typeof body.commitSha === 'string' ? body.commitSha : undefined,
      });
      sendOk(res, manifest);
    }),
  );

  router.post(
    '/repository/verify',
    requireLocalPrivilegedRuntime,
    asyncRoute(async (_req, res) => {
      const manifest = await services.repository.verifyLocalBaseline();
      sendOk(res, manifest);
    }),
  );

  router.post(
    '/repository/analyze',
    asyncRoute(async (_req, res) => {
      const analysis = await services.analyzer.analyzeCurrentBaseline();
      sendOk(res, analysis);
    }),
  );

  router.get(
    '/repository/analysis',
    asyncRoute(async (_req, res) => {
      const analysis = await services.analyzer.getLatestAnalysis();
      sendOk(res, analysis);
    }),
  );

  router.get(
    '/repository/domains',
    asyncRoute(async (_req, res) => {
      sendOk(res, CLICK_BEHAVIOR_DOMAINS);
    }),
  );

  router.get(
    '/repository/context-bundle',
    asyncRoute(async (req, res) => {
      const analysis = await services.analyzer.getLatestAnalysis();
      if (!analysis) {
        res.status(412).json({
          ok: false,
          error: {
            code: 'ANALYSIS_REQUIRED',
            message: 'Run deterministic repository analysis before inspecting domain context bundles.',
          },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      const domainId =
        typeof req.query.domain === 'string' && req.query.domain.trim()
          ? req.query.domain.trim()
          : CLICK_BEHAVIOR_DOMAINS[0].id;
      const bundle = await services.contextBuilder.buildBundleForDomain(analysis, domainId);
      sendOk(res, bundle);
    }),
  );

  router.post(
    '/repository/summarize',
    asyncRoute(async (_req, res) => {
      const metadata = await services.repository.getMetadata();
      const analysis = await services.analyzer.getLatestAnalysis();
      if (!analysis) {
        res.status(412).json({
          ok: false,
          error: {
            code: 'ANALYSIS_REQUIRED',
            message: 'Run deterministic repository analysis before generating a Gemini architectural summary.',
          },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      const summary = await services.gemini.summarizeRepository(metadata, analysis);
      sendOk(res, summary);
    }),
  );

  router.get(
    '/repository/summary',
    asyncRoute(async (_req, res) => {
      const summary = await services.gemini.getLatestSummary();
      sendOk(res, summary);
    }),
  );

  router.get(
    '/repository/tree',
    asyncRoute(async (req, res) => {
      const commitSha = typeof req.query.commit === 'string' ? req.query.commit : undefined;
      const tree = await services.repository.getTree(commitSha);
      sendOk(res, tree);
    }),
  );

  router.get(
    '/repository/file',
    asyncRoute(async (req, res) => {
      const filePath = typeof req.query.path === 'string' ? req.query.path : '';
      const commitSha = typeof req.query.commit === 'string' ? req.query.commit : undefined;
      if (!filePath) {
        res.status(400).json({
          ok: false,
          error: { code: 'MISSING_PATH', message: 'Query parameter "path" is required.' },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      const file = await services.repository.getFileContent(filePath, commitSha);
      sendOk(res, file);
    }),
  );

  router.get(
    '/generation/config',
    asyncRoute(async (_req, res) => {
      const config = await services.config.getGenerationConfig();
      sendOk(res, config);
    }),
  );

  router.put(
    '/generation/config',
    asyncRoute(async (req, res) => {
      const body = req.body as Record<string, unknown>;
      const updated = await services.config.updateGenerationConfig(body);
      await services.activity.log({
        operation: 'generation.config.update',
        component: 'CONFIG',
        status: 'PASSED',
        message: `Saved generation configuration (target=${updated.targetTaskCount}, seed=${updated.randomSeed}, model=${updated.aiModel}).`,
      });
      sendOk(res, updated);
    }),
  );

  router.post(
    '/generation/runs',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const generationMode =
        body.generationMode === 'LOCAL_VERIFIED' || body.generationMode === 'HOSTED_PREVIEW_DRAFT'
          ? (body.generationMode as GenerationMode)
          : undefined;
      const manifest = await services.orchestrator.startRun({
        targetTaskCount: typeof body.targetTaskCount === 'number' ? body.targetTaskCount : undefined,
        aiModel: typeof body.aiModel === 'string' && body.aiModel.trim() ? body.aiModel.trim() : undefined,
        fallbackModel:
          body.fallbackModel === null || typeof body.fallbackModel === 'string'
            ? body.fallbackModel
            : undefined,
        generationMode,
        maxCandidateAttempts:
          typeof body.maxCandidateAttempts === 'number' ? body.maxCandidateAttempts : undefined,
        maxRepairAttempts: typeof body.maxRepairAttempts === 'number' ? body.maxRepairAttempts : undefined,
        maxConcurrentGeminiRequests:
          typeof body.maxConcurrentGeminiRequests === 'number'
            ? body.maxConcurrentGeminiRequests
            : undefined,
        apiRequestBudget: typeof body.apiRequestBudget === 'number' ? body.apiRequestBudget : undefined,
        tokenBudget: typeof body.tokenBudget === 'number' ? body.tokenBudget : undefined,
        randomSeed: typeof body.randomSeed === 'number' ? body.randomSeed : undefined,
        diversityThreshold:
          typeof body.diversityThreshold === 'number' ? body.diversityThreshold : undefined,
        awaitCompletion: body.awaitCompletion === true,
      });
      sendOk(res, manifest, body.awaitCompletion === true ? 200 : 202);
    }),
  );

  router.get(
    '/generation/runs',
    asyncRoute(async (_req, res) => {
      const runs = await services.orchestrator.listRuns();
      sendOk(res, runs);
    }),
  );

  router.get(
    '/generation/runs/:runId',
    asyncRoute(async (req, res) => {
      const runId = String(req.params.runId ?? '');
      const run = await services.orchestrator.getRun(runId);
      if (!run) {
        res.status(404).json({
          ok: false,
          error: { code: 'RUN_NOT_FOUND', message: `Generation run "${runId}" was not found.` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      sendOk(res, run);
    }),
  );

  router.post(
    '/generation/runs/:runId/cancel',
    asyncRoute(async (req, res) => {
      const runId = String(req.params.runId ?? '');
      const run = await services.orchestrator.cancelRun(runId);
      sendOk(res, run);
    }),
  );

  router.post(
    '/generation/runs/:runId/resume',
    asyncRoute(async (req, res) => {
      const runId = String(req.params.runId ?? '');
      const body = (req.body ?? {}) as { awaitCompletion?: boolean };
      const run = await services.orchestrator.resumeRun(runId, {
        awaitCompletion: body.awaitCompletion === true,
      });
      sendOk(res, run, body.awaitCompletion === true ? 200 : 202);
    }),
  );

  router.get(
    '/generation/runs/:runId/events',
    asyncRoute(async (req, res) => {
      const runId = String(req.params.runId ?? '');
      const limit = Number(req.query.limit ?? 200) || 200;
      const events = await services.orchestrator.getRunEvents(runId, limit);
      sendOk(res, events);
    }),
  );

  router.get(
    '/generation/runs/:runId/candidates',
    asyncRoute(async (req, res) => {
      const runId = String(req.params.runId ?? '');
      const candidates = await services.orchestrator.getRunCandidates(runId);
      sendOk(res, candidates);
    }),
  );

  router.get(
    '/generation/runs/:runId/diversity',
    asyncRoute(async (req, res) => {
      const runId = String(req.params.runId ?? '');
      const matrix = await services.orchestrator.getRunDiversity(runId);
      sendOk(res, matrix);
    }),
  );

  router.get(
    '/generation/runs/:runId/download',
    asyncRoute(async (req, res) => {
      const runId = String(req.params.runId ?? '');
      const archive = await services.tasks.exportRunBatchZip(runId);
      if (!archive) {
        res.status(404).json({
          ok: false,
          error: { code: 'RUN_NOT_FOUND', message: `Generation run "${runId}" does not exist.` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      await services.activity.log({
        runId,
        operation: 'tasks.batch.export',
        component: 'TASKS',
        status: 'PASSED',
        message: `Exported batch ZIP ${archive.filename} (sha256=${archive.sha256.slice(0, 12)}).`,
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${archive.filename}"`);
      res.setHeader('X-Content-Sha256', archive.sha256);
      res.setHeader('X-Artifact-Audience', 'EVALUATOR_OR_DEVELOPER_NOT_AGENT_INPUT');
      res.status(200).send(archive.buffer);
    }),
  );

  router.get(
    '/tasks',
    asyncRoute(async (_req, res) => {
      const tasks = await services.tasks.listTasks();
      sendOk(res, tasks);
    }),
  );

  router.get(
    '/tasks/:taskId',
    asyncRoute(async (req, res) => {
      const taskId = String(req.params.taskId ?? '');
      const task = await services.tasks.getTask(taskId);
      if (!task) {
        res.status(404).json({
          ok: false,
          error: { code: 'TASK_NOT_FOUND', message: `Task "${taskId}" was not found.` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      sendOk(res, task);
    }),
  );

  router.get(
    '/tasks/:taskId/traceability',
    asyncRoute(async (req, res) => {
      const taskId = String(req.params.taskId ?? '');
      const trace = await services.tasks.getTaskTraceability(taskId);
      if (!trace) {
        res.status(404).json({
          ok: false,
          error: { code: 'TRACEABILITY_NOT_FOUND', message: `Traceability matrix for "${taskId}" not found.` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      sendOk(res, trace);
    }),
  );

  router.get(
    '/tasks/:taskId/novelty',
    asyncRoute(async (req, res) => {
      const taskId = String(req.params.taskId ?? '');
      const novelty = await services.tasks.getTaskNovelty(taskId);
      if (!novelty) {
        res.status(404).json({
          ok: false,
          error: { code: 'NOVELTY_NOT_FOUND', message: `Novelty report for "${taskId}" not found.` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      sendOk(res, novelty);
    }),
  );

  router.get(
    '/tasks/:taskId/static-validation',
    asyncRoute(async (req, res) => {
      const taskId = String(req.params.taskId ?? '');
      const report = await services.tasks.getTaskStaticValidation(taskId);
      if (!report) {
        res.status(404).json({
          ok: false,
          error: {
            code: 'STATIC_VALIDATION_NOT_FOUND',
            message: `Static validation report for "${taskId}" not found.`,
          },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      sendOk(res, report);
    }),
  );

  router.get(
    '/tasks/:taskId/download',
    asyncRoute(async (req, res) => {
      const taskId = String(req.params.taskId ?? '');
      const archive = await services.tasks.exportTaskZip(taskId);
      if (!archive) {
        res.status(404).json({
          ok: false,
          error: { code: 'TASK_NOT_FOUND', message: `Task "${taskId}" does not exist.` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      await services.activity.log({
        operation: 'tasks.export',
        component: 'TASKS',
        status: 'PASSED',
        message: `Exported task ZIP ${archive.filename} (sha256=${archive.sha256.slice(0, 12)}).`,
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${archive.filename}"`);
      res.setHeader('X-Content-Sha256', archive.sha256);
      res.setHeader('X-Artifact-Audience', 'EVALUATOR_OR_DEVELOPER_NOT_AGENT_INPUT');
      res.status(200).send(archive.buffer);
    }),
  );

  router.get(
    '/tasks/:taskId/file',
    asyncRoute(async (req, res) => {
      const taskId = String(req.params.taskId ?? '');
      const relPath = typeof req.query.path === 'string' ? req.query.path : '';
      if (!relPath) {
        res.status(400).json({
          ok: false,
          error: { code: 'MISSING_PATH', message: 'Query parameter "path" is required.' },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      const file = await services.tasks.getTaskFileContent(taskId, relPath);
      if (!file) {
        res.status(404).json({
          ok: false,
          error: { code: 'TASK_FILE_NOT_FOUND', message: 'Requested task artifact file does not exist.' },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      sendOk(res, file);
    }),
  );

  router.get(
    '/activity',
    asyncRoute(async (req, res) => {
      const search = typeof req.query.search === 'string' ? req.query.search : '';
      const severity = (typeof req.query.severity === 'string' ? req.query.severity : 'ALL') as
        | ActivitySeverity
        | 'ALL';
      const component = (typeof req.query.component === 'string' ? req.query.component : 'ALL') as
        | ActivityEvent['component']
        | 'ALL';
      const page = Number(req.query.page ?? 1) || 1;
      const pageSize = Number(req.query.pageSize ?? 25) || 25;

      const result = await services.activity.query({
        search,
        severity,
        component,
        page,
        pageSize,
      });
      sendOk(res, result);
    }),
  );

  router.get(
    '/evidence',
    asyncRoute(async (_req, res) => {
      const artifacts = await services.evidence.listArtifacts();
      sendOk(res, artifacts);
    }),
  );

  router.get(
    '/evidence/:id/download',
    asyncRoute(async (req, res) => {
      const id = String(req.params.id ?? '');
      const format = req.query.format === 'csv' ? 'csv' : 'json';
      const payload = await services.evidence.getDownloadPayload(id, format);
      if (!payload) {
        res.status(404).json({
          ok: false,
          error: {
            code: 'ARTIFACT_NOT_AVAILABLE',
            message: `Artifact "${id}" does not exist or is locked to a later phase.`,
          },
          timestamp: new Date().toISOString(),
        });
        return;
      }

      await services.activity.log({
        operation: 'evidence.export',
        component: 'EVIDENCE',
        status: 'PASSED',
        message: `Exported ${payload.filename} (${format.toUpperCase()}, sha256=${payload.sha256.slice(0, 12)}).`,
      });

      res.setHeader('Content-Type', payload.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${payload.filename}"`);
      res.setHeader('X-Content-Sha256', payload.sha256);
      res.status(200).send(payload.body);
    }),
  );

  // --- Phase 3: Harbor Compatibility, Validation, Mutation, Quality, Passports, Collection & Evidence Import ---

  router.get(
    '/harbor/compatibility',
    asyncRoute(async (req, res) => {
      const refresh = req.query.refresh === 'true';
      const report = refresh
        ? await services.harborCompat.checkAndPersist()
        : (await services.harborCompat.getLatest()) ?? (await services.harborCompat.checkAndPersist());
      sendOk(res, report);
    }),
  );

  router.post(
    '/harbor/compatibility/check',
    asyncRoute(async (_req, res) => {
      const report = await services.harborCompat.checkAndPersist();
      sendOk(res, report);
    }),
  );

  router.get(
    '/validation/runs',
    asyncRoute(async (_req, res) => {
      const runs = await services.validationOrchestrator.listRuns();
      sendOk(res, runs);
    }),
  );

  router.post(
    '/validation/runs',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const taskIds = Array.isArray(body.taskIds)
        ? body.taskIds.map((x) => String(x)).filter(Boolean)
        : undefined;
      const manifest = await services.validationOrchestrator.startValidationRun({
        taskIds,
        runMutation: typeof body.runMutation === 'boolean' ? body.runMutation : true,
        runAlternativeCheck:
          typeof body.runAlternativeCheck === 'boolean' ? body.runAlternativeCheck : undefined,
        awaitCompletion: body.awaitCompletion === true,
      });
      sendOk(res, manifest, body.awaitCompletion === true ? 200 : 202);
    }),
  );

  router.get(
    '/validation/runs/:runId',
    asyncRoute(async (req, res) => {
      const runId = String(req.params.runId ?? '');
      const run = await services.validationOrchestrator.getRun(runId);
      if (!run) {
        res.status(404).json({
          ok: false,
          error: { code: 'VALIDATION_RUN_NOT_FOUND', message: `Validation run "${runId}" not found.` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      sendOk(res, run);
    }),
  );

  router.get(
    '/validation/runs/:runId/events',
    asyncRoute(async (req, res) => {
      const runId = String(req.params.runId ?? '');
      const events = await services.validationOrchestrator.getRunEvents(runId);
      sendOk(res, events);
    }),
  );

  router.post(
    '/validation/runs/:runId/cancel',
    asyncRoute(async (req, res) => {
      const runId = String(req.params.runId ?? '');
      const run = await services.validationOrchestrator.cancelRun(runId);
      sendOk(res, run);
    }),
  );

  router.post(
    '/validation/runs/:runId/resume',
    asyncRoute(async (req, res) => {
      const runId = String(req.params.runId ?? '');
      const body = (req.body ?? {}) as { awaitCompletion?: boolean };
      const run = await services.validationOrchestrator.resumeValidationRun(runId, {
        awaitCompletion: body.awaitCompletion === true,
      });
      sendOk(res, run, body.awaitCompletion === true ? 200 : 202);
    }),
  );

  router.get(
    '/validation/tasks/:taskId',
    asyncRoute(async (req, res) => {
      const taskId = String(req.params.taskId ?? '');
      const task = await services.tasks.getTask(taskId);
      if (!task) {
        res.status(404).json({
          ok: false,
          error: { code: 'TASK_NOT_FOUND', message: `Task "${taskId}" was not found.` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      const [trials, passportVerification, mutationReport, constructedReport] = await Promise.all([
        services.validationOrchestrator.listTrialsForTask(taskId),
        services.passportService.verifyPassport(taskId),
        services.storage.readJson<MutationResult>(`evidence/mutations/${taskId}-mutation.json`),
        services.storage.readJson(`evidence/mutations/${taskId}-constructed.json`),
      ]);
      sendOk(res, {
        task,
        trials,
        passportVerification,
        mutationReport: mutationReport ?? task.mutation ?? null,
        constructedReport,
      });
    }),
  );

  router.get(
    '/mutation/operators',
    asyncRoute(async (_req, res) => {
      sendOk(res, MUTATION_OPERATORS);
    }),
  );

  router.get(
    '/mutation/tasks/:taskId',
    asyncRoute(async (req, res) => {
      const taskId = String(req.params.taskId ?? '');
      const task = await services.tasks.getTask(taskId);
      if (!task) {
        res.status(404).json({
          ok: false,
          error: { code: 'TASK_NOT_FOUND', message: `Task "${taskId}" was not found.` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      const [mutationReport, constructed] = await Promise.all([
        services.storage.readJson<MutationResult>(`evidence/mutations/${taskId}-mutation.json`),
        services.storage.readJson(`evidence/mutations/${taskId}-constructed.json`),
      ]);
      sendOk(res, {
        taskId,
        report: mutationReport ?? task.mutation ?? null,
        constructed,
      });
    }),
  );

  router.post(
    '/mutation/construct/:taskId',
    asyncRoute(async (req, res) => {
      const taskId = String(req.params.taskId ?? '');
      const task = await services.tasks.getTask(taskId);
      if (!task) {
        res.status(404).json({
          ok: false,
          error: { code: 'TASK_NOT_FOUND', message: `Task "${taskId}" was not found.` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      const settings = await services.config.getSettings();
      const body = (req.body ?? {}) as { budget?: unknown };
      const budget =
        typeof body.budget === 'number' && Number.isFinite(body.budget)
          ? Math.max(1, Math.min(20, Math.floor(body.budget)))
          : settings.mutationBudget ?? QUALITY_POLICY_DEFAULTS.mutationBudget;
      const threshold = settings.mutationScoreThreshold ?? QUALITY_POLICY_DEFAULTS.mutationScoreThreshold;

      const { definitions, errors } = await services.mutationEngine.constructMutants(task, budget);
      const records: MutationExecutionRecord[] = definitions.map((d) => ({
        mutantId: d.mutantId,
        operator: d.operator,
        sourceFile: d.sourceFile,
        lineStart: d.lineStart,
        lineEnd: d.lineEnd,
        originalSnippet: d.originalSnippet,
        mutatedSnippet: d.mutatedSnippet,
        diffPreview: d.diffPreview,
        relatedRequirementIds: d.relatedRequirementIds,
        outcome: 'UNRESOLVED',
        killingTests: [],
        regressionFailures: [],
        equivalentJustification: null,
        executionError: 'AST mutant constructed statically; isolated Docker container execution required to evaluate kills.',
        durationMs: null,
        exitCode: null,
        executedInContainer: false,
      }));

      const constructedReport: MutationResult = {
        schemaVersion: SCHEMA_VERSION,
        mutationId: `mut-ast-${task.taskId}`,
        taskId: task.taskId,
        status: 'BLOCKED',
        provenance: 'LOCAL_EXECUTION',
        evaluationState: 'CONSTRUCTED_ONLY',
        categories: Array.from(new Set(definitions.map((d) => d.operator))),
        generatedMutants: definitions.length,
        killedMutants: 0,
        survivingMutants: 0,
        invalidMutants: 0,
        equivalentMutants: 0,
        unresolvedMutants: definitions.length,
        timeoutMutants: 0,
        mutationScore: null,
        thresholdUsed: threshold,
        meetsThreshold: false,
        mutants: records,
        testToMutantMap: records.map((m) => ({
          mutantId: m.mutantId,
          category: m.operator,
          killingTests: [],
          outcome: m.outcome,
        })),
        blockingReasons: [
          ...errors,
          'Containerized Docker runtime required to execute constructed AST mutants against test_feature.py.',
        ],
        executedAt: null,
      };

      // Only overwrite task.mutation if task does not already hold an EXECUTED local/imported mutation report
      const existingExecuted = task.mutation?.evaluationState === 'EXECUTED';
      if (!existingExecuted) {
        await services.storage.writeJsonAtomic(`evidence/mutations/${taskId}-mutation.json`, constructedReport);
        await services.tasks.registerTask({
          ...task,
          mutation: constructedReport,
          updatedAt: new Date().toISOString(),
        });
      }

      await services.activity.log({
        operation: 'mutation.construct',
        component: 'VALIDATION',
        status: 'PASSED',
        message: `Constructed ${definitions.length} static Python AST mutant(s) for ${taskId} (budget=${budget}).`,
      });

      sendOk(res, {
        taskId,
        constructedCount: definitions.length,
        errors,
        report: existingExecuted ? task.mutation : constructedReport,
      });
    }),
  );

  router.post(
    '/mutation/tasks/:taskId',
    asyncRoute(async (req, res) => {
      const taskId = String(req.params.taskId ?? '');
      const task = await services.tasks.getTask(taskId);
      if (!task) {
        res.status(404).json({
          ok: false,
          error: { code: 'TASK_NOT_FOUND', message: `Task "${taskId}" was not found.` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      const settings = await services.config.getSettings();
      const body = (req.body ?? {}) as { budget?: unknown };
      const budget =
        typeof body.budget === 'number' && Number.isFinite(body.budget)
          ? Math.max(1, Math.min(20, Math.floor(body.budget)))
          : settings.mutationBudget ?? QUALITY_POLICY_DEFAULTS.mutationBudget;
      const threshold = settings.mutationScoreThreshold ?? QUALITY_POLICY_DEFAULTS.mutationScoreThreshold;
      const qualityThreshold = settings.qualityThreshold ?? QUALITY_POLICY_DEFAULTS.qualityThreshold;

      const report = await services.mutationEngine.runMutationAnalysis({
        task,
        budget,
        threshold,
        timeoutMs: settings.validationTimeoutMs ?? QUALITY_POLICY_DEFAULTS.validationTimeoutMs,
      });

      const baseline = await services.repository.getBaselineManifest();
      const updatedTask = {
        ...task,
        mutation: report,
        updatedAt: new Date().toISOString(),
      };
      const qEval = services.qualityEvaluator.evaluateTask({
        task: updatedTask,
        baselineVerified: baseline.verificationStatus === 'VERIFIED' || task.baselineVerificationStatus === 'VERIFIED',
        qualityThreshold,
        mutationThreshold: threshold,
      });
      updatedTask.qualityEvaluation = qEval;
      const passport = await services.passportService.generateAndPersist({
        task: updatedTask,
        mutationThreshold: threshold,
        qualityThreshold,
        generationModel: settings.geminiModel,
      });
      updatedTask.passportPath = passport.storedPath ?? null;
      updatedTask.passportStatus =
        deriveTaskCertificationState(updatedTask, threshold, qualityThreshold) === 'CERTIFIED'
          ? 'CERTIFIED'
          : 'ASSESSMENT_ONLY';
      await services.tasks.registerTask(updatedTask);
      await services.collectionValidator.validateAndPersist();

      sendOk(res, { report, qualityEvaluation: qEval, passport });
    }),
  );

  router.post(
    '/quality/evaluate/:taskId',
    asyncRoute(async (req, res) => {
      const taskId = String(req.params.taskId ?? '');
      const task = await services.tasks.getTask(taskId);
      if (!task) {
        res.status(404).json({
          ok: false,
          error: { code: 'TASK_NOT_FOUND', message: `Task "${taskId}" was not found.` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      const [settings, baseline] = await Promise.all([
        services.config.getSettings(),
        services.repository.getBaselineManifest(),
      ]);
      const mutationThreshold = settings.mutationScoreThreshold ?? QUALITY_POLICY_DEFAULTS.mutationScoreThreshold;
      const qualityThreshold = settings.qualityThreshold ?? QUALITY_POLICY_DEFAULTS.qualityThreshold;

      const qEval = services.qualityEvaluator.evaluateTask({
        task,
        baselineVerified: baseline.verificationStatus === 'VERIFIED' || task.baselineVerificationStatus === 'VERIFIED',
        qualityThreshold,
        mutationThreshold,
      });
      const updatedTask = {
        ...task,
        qualityEvaluation: qEval,
        updatedAt: new Date().toISOString(),
      };
      const certState = deriveTaskCertificationState(updatedTask, mutationThreshold, qualityThreshold);
      const passport = await services.passportService.generateAndPersist({
        task: updatedTask,
        mutationThreshold,
        qualityThreshold,
        generationModel: settings.geminiModel,
      });
      updatedTask.passportPath = passport.storedPath ?? null;
      updatedTask.passportStatus = certState === 'CERTIFIED' ? 'CERTIFIED' : 'ASSESSMENT_ONLY';
      await services.tasks.registerTask(updatedTask);
      await services.collectionValidator.validateAndPersist();

      sendOk(res, {
        taskId,
        certificationState: certState,
        qualityEvaluation: qEval,
        passport,
      });
    }),
  );

  router.get(
    '/passports',
    asyncRoute(async (_req, res) => {
      const tasks = await services.tasks.listTasks();
      const items = await Promise.all(
        tasks.map(async (t) => {
          const check = await services.passportService.verifyPassport(t.taskId);
          return {
            taskId: t.taskId,
            title: t.title,
            certificationState: t.certificationState,
            provenance: t.validationProvenance ?? null,
            ...check,
          };
        }),
      );
      sendOk(res, items);
    }),
  );

  router.get(
    '/passports/:taskId',
    asyncRoute(async (req, res) => {
      const taskId = String(req.params.taskId ?? '');
      const check = await services.passportService.verifyPassport(taskId);
      if (!check.found) {
        res.status(404).json({
          ok: false,
          error: { code: 'PASSPORT_NOT_FOUND', message: `No Quality Passport generated yet for "${taskId}".` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      sendOk(res, check);
    }),
  );

  router.post(
    '/passports/:taskId/verify',
    asyncRoute(async (req, res) => {
      const taskId = String(req.params.taskId ?? '');
      const check = await services.passportService.verifyPassport(taskId);
      if (!check.found) {
        res.status(404).json({
          ok: false,
          error: { code: 'PASSPORT_NOT_FOUND', message: `No Quality Passport generated yet for "${taskId}".` },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      sendOk(res, check);
    }),
  );

  router.get(
    '/collection',
    asyncRoute(async (req, res) => {
      const refresh = req.query.refresh === 'true';
      const existing = refresh
        ? null
        : await services.storage.readJson('evidence/collection-manifest.json');
      const manifest = existing ?? (await services.collectionValidator.validateAndPersist());
      sendOk(res, manifest);
    }),
  );

  router.post(
    '/collection/check',
    asyncRoute(async (_req, res) => {
      const manifest = await services.collectionValidator.validateAndPersist();
      await services.activity.log({
        operation: 'collection.check',
        component: 'VALIDATION',
        severity: manifest.status === 'COMPLETE' ? 'INFO' : 'WARN',
        status: manifest.status === 'COMPLETE' ? 'PASSED' : 'BLOCKED',
        message: `Collection check: ${manifest.certifiedCount}/${manifest.targetCount} certified (${manifest.status}).`,
      });
      sendOk(res, manifest);
    }),
  );

  router.get(
    '/evidence/imports',
    asyncRoute(async (_req, res) => {
      const imports = await services.evidenceImport.listImports();
      sendOk(res, imports);
    }),
  );

  router.post(
    '/evidence/import',
    (req, res, next) => {
      const ct = (req.headers['content-type'] ?? '').toLowerCase();
      if (ct.includes('application/zip') || ct.includes('application/octet-stream')) {
        express.raw({ type: ['application/zip', 'application/octet-stream'], limit: '15mb' })(req, res, next);
      } else {
        express.json({ limit: '5mb' })(req, res, next);
      }
    },
    asyncRoute(async (req, res) => {
      try {
        if (Buffer.isBuffer(req.body)) {
          const result = await services.evidenceImport.importFromZip(req.body);
          sendOk(res, result, 200);
          return;
        }
        const body = (req.body ?? {}) as Record<string, unknown>;
        if (body.format === 'zip' && typeof body.base64 === 'string') {
          const buf = Buffer.from(body.base64, 'base64');
          const result = await services.evidenceImport.importFromZip(buf);
          sendOk(res, result, 200);
          return;
        }
        const result = await services.evidenceImport.importFromJson(body as unknown as RawJsonEvidenceImportPayload);
        sendOk(res, result, 200);
      } catch (err) {
        if (err instanceof EvidenceImportError) {
          res.status(err.statusCode).json({
            ok: false,
            error: { code: err.code, message: err.message },
            timestamp: new Date().toISOString(),
          });
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        if (/ZIP|Central Directory|EOCD|symlink|Unsafe ZIP/i.test(msg)) {
          res.status(400).json({
            ok: false,
            error: { code: 'INVALID_ZIP_ARCHIVE', message: msg },
            timestamp: new Date().toISOString(),
          });
          return;
        }
        throw err;
      }
    }),
  );

  router.get(
    '/release/readiness',
    asyncRoute(async (req, res) => {
      const refresh = req.query.refresh !== 'false';
      const existing = refresh ? null : await services.releaseReadiness.getLatest();
      const report = existing ?? (await services.releaseReadiness.evaluateAndPersist());
      sendOk(res, report);
    }),
  );

  router.post(
    '/submission/check',
    asyncRoute(async (_req, res) => {
      await services.releaseReadiness.evaluateAndPersist();
      const report = await services.submissionExporter.checkSubmissionReadiness();
      sendOk(res, report);
    }),
  );

  router.post(
    '/submission/export',
    asyncRoute(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const requireComplete = body.requireComplete === true;
      await services.releaseReadiness.evaluateAndPersist();
      try {
        const result = await services.submissionExporter.exportSubmission({ requireComplete });
        sendOk(res, result);
      } catch (err) {
        res.status(409).json({
          ok: false,
          error: {
            code: 'SUBMISSION_EXPORT_BLOCKED',
            message: err instanceof Error ? err.message : String(err),
          },
          timestamp: new Date().toISOString(),
        });
      }
    }),
  );

  router.get(
    '/workspace/snapshot',
    asyncRoute(async (_req, res) => {
      const snapshot = await services.snapshot.createSnapshot({ persistToDisk: false });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${snapshot.filename}"`);
      res.setHeader('X-Content-Sha256', snapshot.sha256);
      res.setHeader('X-Snapshot-Id', snapshot.manifest.snapshotId);
      res.status(200).send(snapshot.buffer);
    }),
  );

  router.post(
    '/workspace/restore',
    (req, res, next) => {
      const ct = (req.headers['content-type'] ?? '').toLowerCase();
      if (ct.includes('application/zip') || ct.includes('application/octet-stream')) {
        express.raw({ type: ['application/zip', 'application/octet-stream'], limit: '64mb' })(req, res, next);
      } else {
        express.json({ limit: '64mb' })(req, res, next);
      }
    },
    asyncRoute(async (req, res) => {
      try {
        const headerForce = req.get('x-benchforge-confirm-overwrite') === 'true';
        const queryForce = req.query.force === 'true';
        let zipBuf: Buffer;
        let forceOverwrite = headerForce || queryForce;

        if (Buffer.isBuffer(req.body)) {
          zipBuf = req.body;
        } else {
          const body = (req.body ?? {}) as Record<string, unknown>;
          if (typeof body.base64 !== 'string' || !body.base64.trim()) {
            res.status(400).json({
              ok: false,
              error: {
                code: 'SNAPSHOT_PAYLOAD_MISSING',
                message: 'Provide a raw application/zip body or JSON { base64, forceOverwrite }.',
              },
              timestamp: new Date().toISOString(),
            });
            return;
          }
          zipBuf = Buffer.from(body.base64, 'base64');
          if (body.forceOverwrite === true) {
            forceOverwrite = true;
          }
        }

        const result = await services.snapshot.restoreSnapshot(zipBuf, { forceOverwrite });
        sendOk(res, result, 200);
      } catch (err) {
        if (err instanceof WorkspaceSnapshotError) {
          res.status(err.statusCode).json({
            ok: false,
            error: { code: err.code, message: err.message },
            timestamp: new Date().toISOString(),
          });
          return;
        }
        throw err;
      }
    }),
  );

  router.use((_req, res) => {
    res.status(404).json({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'API endpoint not found.' },
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
