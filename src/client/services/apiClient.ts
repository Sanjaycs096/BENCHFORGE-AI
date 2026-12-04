import type {
  ActivityEvent,
  ActivitySeverity,
  ApiResponse,
  ApplicationSettings,
  BaselineManifest,
  CandidateRecord,
  CollectionManifest,
  DiversityMatrix,
  EnvironmentDiagnostics,
  EvidenceArtifactDescriptor,
  GeminiConnectionTestResult,
  GeminiModelDiscoveryResult,
  GeminiRepositorySummary,
  GeminiStructuredTestResult,
  GeminiUsageStats,
  GenerationConfig,
  GenerationMode,
  GenerationRunManifest,
  HarborCompatibilityReport,
  HarborTrialRecord,
  ImportedEvidenceManifest,
  MutationResult,
  NoveltyEvidence,
  QualityEvaluationReport,
  QualityPassport,
  ReleaseReadinessReport,
  RepositoryAnalysis,
  RepositoryConfig,
  RepositoryContextBundle,
  RepositoryMetadata,
  RepositoryRelease,
  RepositoryTreeEntry,
  RequirementTraceability,
  RunStageEvent,
  StaticValidationReport,
  SubmissionCheckReport,
  SubmissionManifest,
  TaskWithDerivedCertification,
  ValidationRunManifest,
  ValidationStageEvent,
  WorkspaceSnapshotManifest,
} from '../../shared/types/index.ts';

export class ApiClientError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const payload = (await res.json()) as ApiResponse<T>;
  if (!res.ok || !payload.ok) {
    throw new ApiClientError(
      payload.error?.code ?? 'API_ERROR',
      payload.error?.message ?? `Request failed (${res.status})`,
      res.status,
    );
  }
  return payload.data as T;
}

export interface HealthData {
  status: 'HEALTHY' | 'DEGRADED';
  service: string;
  phase: string;
  harborPinnedVersion: string;
  runtimeEnvironment: 'HOSTED_PREVIEW' | 'LOCAL_NODE';
  localExecutionAllowed: boolean;
  workspaceWritable: boolean;
  geminiConfigured: boolean;
  activeGenerationRunId?: string | null;
  activeValidationRunId?: string | null;
}

export interface SettingsBundle {
  settings: ApplicationSettings;
  availableModels: Array<{ id: string; label: string; tier: string; description: string }>;
  discoveredModels?: GeminiModelDiscoveryResult | null;
  geminiConfigured: boolean;
  githubTokenConfigured: boolean;
  usage: GeminiUsageStats;
  lastConnectionTest: GeminiConnectionTestResult | null;
  lastStructuredTest?: GeminiStructuredTestResult | null;
}

export interface ActivityPageData {
  items: ActivityEvent[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ClickDomainDescriptor {
  id: string;
  label: string;
  primaryModules: string[];
  description: string;
}

export interface PassportVerificationItem {
  taskId: string;
  title?: string;
  certificationState?: string;
  provenance?: string | null;
  found: boolean;
  valid: boolean;
  stale: boolean;
  reasons: string[];
  passport: QualityPassport | null;
}

export interface TaskValidationDetail {
  task: TaskWithDerivedCertification;
  trials: HarborTrialRecord[];
  passportVerification: PassportVerificationItem;
  mutationReport: MutationResult | null;
  constructedReport: unknown;
}

export const apiClient = {
  getHealth: () => request<HealthData>('/api/health'),
  getDiagnostics: (refresh = true) =>
    request<EnvironmentDiagnostics>(`/api/environment/diagnostics?refresh=${refresh}`),
  getSettings: () => request<SettingsBundle>('/api/settings'),
  updateSettings: (patch: Partial<ApplicationSettings>) =>
    request<ApplicationSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  resetSettings: () =>
    request<ApplicationSettings>('/api/settings/reset', { method: 'POST' }),
  discoverGeminiModels: (refresh = true) =>
    request<GeminiModelDiscoveryResult>(`/api/gemini/models?refresh=${refresh}`),
  testGemini: (model?: string) =>
    request<GeminiConnectionTestResult>('/api/gemini/test', {
      method: 'POST',
      body: JSON.stringify(model ? { model } : {}),
    }),
  testGeminiStructured: (model?: string) =>
    request<GeminiStructuredTestResult>('/api/gemini/test-structured', {
      method: 'POST',
      body: JSON.stringify(model ? { model } : {}),
    }),
  getRepoMetadata: (refresh = false) =>
    request<RepositoryMetadata>(`/api/repository/metadata?refresh=${refresh}`),
  getRepoReleases: (refresh = false) =>
    request<RepositoryRelease[]>(`/api/repository/releases?refresh=${refresh}`),
  getRepoBaseline: () =>
    request<{ manifest: BaselineManifest; config: RepositoryConfig }>('/api/repository/baseline'),
  resolveBaseline: (payload: { releaseTag?: string; commitSha?: string }) =>
    request<BaselineManifest>('/api/repository/resolve-baseline', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  prepareLocalRepo: (payload?: { releaseTag?: string; commitSha?: string }) =>
    request<BaselineManifest>('/api/repository/prepare', {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),
  verifyLocalBaseline: () =>
    request<BaselineManifest>('/api/repository/verify', { method: 'POST' }),
  analyzeRepository: () =>
    request<RepositoryAnalysis>('/api/repository/analyze', { method: 'POST' }),
  getRepositoryAnalysis: () =>
    request<RepositoryAnalysis | null>('/api/repository/analysis'),
  getRepoDomains: () => request<ClickDomainDescriptor[]>('/api/repository/domains'),
  getRepoContextBundle: (domainId: string) =>
    request<RepositoryContextBundle>(
      `/api/repository/context-bundle?domain=${encodeURIComponent(domainId)}`,
    ),
  summarizeRepository: () =>
    request<GeminiRepositorySummary>('/api/repository/summarize', { method: 'POST' }),
  getRepositorySummary: () =>
    request<GeminiRepositorySummary | null>('/api/repository/summary'),
  getRepositoryTree: (commit?: string) =>
    request<{
      commitHash: string;
      truncated: boolean;
      source: string;
      entries: RepositoryTreeEntry[];
    }>(`/api/repository/tree${commit ? `?commit=${encodeURIComponent(commit)}` : ''}`),
  getRepositoryFile: (filePath: string, commit?: string) =>
    request<{
      commitHash: string;
      path: string;
      sizeBytes: number;
      sha256: string;
      source: string;
      content: string;
    }>(
      `/api/repository/file?path=${encodeURIComponent(filePath)}${commit ? `&commit=${encodeURIComponent(commit)}` : ''}`,
    ),
  getGenerationConfig: () => request<GenerationConfig>('/api/generation/config'),
  updateGenerationConfig: (patch: Partial<GenerationConfig>) =>
    request<GenerationConfig>('/api/generation/config', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  startGenerationRun: (payload: {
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
  }) =>
    request<GenerationRunManifest>('/api/generation/runs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getGenerationRuns: () => request<GenerationRunManifest[]>('/api/generation/runs'),
  getGenerationRun: (runId: string) =>
    request<GenerationRunManifest>(`/api/generation/runs/${encodeURIComponent(runId)}`),
  cancelGenerationRun: (runId: string) =>
    request<GenerationRunManifest>(`/api/generation/runs/${encodeURIComponent(runId)}/cancel`, {
      method: 'POST',
    }),
  resumeGenerationRun: (runId: string) =>
    request<GenerationRunManifest>(`/api/generation/runs/${encodeURIComponent(runId)}/resume`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  getRunEvents: (runId: string, limit = 200) =>
    request<RunStageEvent[]>(
      `/api/generation/runs/${encodeURIComponent(runId)}/events?limit=${limit}`,
    ),
  getRunCandidates: (runId: string) =>
    request<CandidateRecord[]>(
      `/api/generation/runs/${encodeURIComponent(runId)}/candidates`,
    ),
  getRunDiversity: (runId: string) =>
    request<DiversityMatrix | null>(
      `/api/generation/runs/${encodeURIComponent(runId)}/diversity`,
    ),
  getTasks: () => request<TaskWithDerivedCertification[]>('/api/tasks'),
  getTaskDetail: (taskId: string) =>
    request<TaskWithDerivedCertification>(`/api/tasks/${encodeURIComponent(taskId)}`),
  getTaskTraceability: (taskId: string) =>
    request<RequirementTraceability>(`/api/tasks/${encodeURIComponent(taskId)}/traceability`),
  getTaskNovelty: (taskId: string) =>
    request<NoveltyEvidence>(`/api/tasks/${encodeURIComponent(taskId)}/novelty`),
  getTaskStaticValidation: (taskId: string) =>
    request<StaticValidationReport>(
      `/api/tasks/${encodeURIComponent(taskId)}/static-validation`,
    ),
  getTaskFile: (taskId: string, filePath: string) =>
    request<{ taskId: string; path: string; content: string }>(
      `/api/tasks/${encodeURIComponent(taskId)}/file?path=${encodeURIComponent(filePath)}`,
    ),
  getActivity: (params: {
    search?: string;
    severity?: ActivitySeverity | 'ALL';
    component?: ActivityEvent['component'] | 'ALL';
    page?: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.severity && params.severity !== 'ALL') qs.set('severity', params.severity);
    if (params.component && params.component !== 'ALL') qs.set('component', params.component);
    qs.set('page', String(params.page ?? 1));
    qs.set('pageSize', String(params.pageSize ?? 25));
    return request<ActivityPageData>(`/api/activity?${qs.toString()}`);
  },
  getEvidence: () => request<EvidenceArtifactDescriptor[]>('/api/evidence'),

  // --- Phase 3 Endpoints ---
  getHarborCompatibility: (refresh = false) =>
    request<HarborCompatibilityReport>(`/api/harbor/compatibility?refresh=${refresh}`),
  checkHarborCompatibility: () =>
    request<HarborCompatibilityReport>('/api/harbor/compatibility/check', { method: 'POST' }),
  getValidationRuns: () => request<ValidationRunManifest[]>('/api/validation/runs'),
  startValidationRun: (payload: {
    taskIds?: string[];
    runMutation?: boolean;
    runAlternativeCheck?: boolean;
    awaitCompletion?: boolean;
  }) =>
    request<ValidationRunManifest>('/api/validation/runs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getValidationRun: (runId: string) =>
    request<ValidationRunManifest>(`/api/validation/runs/${encodeURIComponent(runId)}`),
  getValidationRunEvents: (runId: string) =>
    request<ValidationStageEvent[]>(`/api/validation/runs/${encodeURIComponent(runId)}/events`),
  cancelValidationRun: (runId: string) =>
    request<ValidationRunManifest>(`/api/validation/runs/${encodeURIComponent(runId)}/cancel`, {
      method: 'POST',
    }),
  resumeValidationRun: (runId: string) =>
    request<ValidationRunManifest>(`/api/validation/runs/${encodeURIComponent(runId)}/resume`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  getTaskValidationDetail: (taskId: string) =>
    request<TaskValidationDetail>(`/api/validation/tasks/${encodeURIComponent(taskId)}`),
  getMutationOperators: () =>
    request<Array<{ id: string; label: string; description: string }>>('/api/mutation/operators'),
  getTaskMutation: (taskId: string) =>
    request<{ taskId: string; report: MutationResult | null; constructed: unknown }>(
      `/api/mutation/tasks/${encodeURIComponent(taskId)}`,
    ),
  constructTaskMutants: (taskId: string, budget?: number) =>
    request<{ taskId: string; constructedCount: number; errors: string[]; report: MutationResult | null }>(
      `/api/mutation/construct/${encodeURIComponent(taskId)}`,
      {
        method: 'POST',
        body: JSON.stringify(budget !== undefined ? { budget } : {}),
      },
    ),
  runTaskMutation: (taskId: string, budget?: number) =>
    request<{
      report: MutationResult;
      qualityEvaluation: QualityEvaluationReport;
      passport: QualityPassport;
    }>(`/api/mutation/tasks/${encodeURIComponent(taskId)}`, {
      method: 'POST',
      body: JSON.stringify(budget !== undefined ? { budget } : {}),
    }),
  evaluateTaskQuality: (taskId: string) =>
    request<{
      taskId: string;
      certificationState: string;
      qualityEvaluation: QualityEvaluationReport;
      passport: QualityPassport;
    }>(`/api/quality/evaluate/${encodeURIComponent(taskId)}`, { method: 'POST' }),
  getPassports: () => request<PassportVerificationItem[]>('/api/passports'),
  getPassport: (taskId: string) =>
    request<PassportVerificationItem>(`/api/passports/${encodeURIComponent(taskId)}`),
  verifyPassport: (taskId: string) =>
    request<PassportVerificationItem>(`/api/passports/${encodeURIComponent(taskId)}/verify`, {
      method: 'POST',
    }),
  getCollection: (refresh = false) =>
    request<CollectionManifest>(`/api/collection?refresh=${refresh}`),
  checkCollection: () => request<CollectionManifest>('/api/collection/check', { method: 'POST' }),
  listImportedEvidence: () => request<ImportedEvidenceManifest[]>('/api/evidence/imports'),
  importEvidenceJson: (payload: unknown) =>
    request<{ importRecord: ImportedEvidenceManifest; task: TaskWithDerivedCertification; certificationState: string }>(
      '/api/evidence/import',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  importEvidenceZip: async (buffer: ArrayBuffer) => {
    const res = await fetch('/api/evidence/import', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/zip',
      },
      body: buffer,
    });
    const payload = (await res.json()) as ApiResponse<{
      importRecord: ImportedEvidenceManifest;
      task: TaskWithDerivedCertification;
      certificationState: string;
    }>;
    if (!res.ok || !payload.ok) {
      throw new ApiClientError(
        payload.error?.code ?? 'IMPORT_ERROR',
        payload.error?.message ?? `ZIP import failed (${res.status})`,
        res.status,
      );
    }
    return payload.data!;
  },

  // --- Phase 4 Release, Submission & Snapshot Endpoints ---
  getReleaseReadiness: (refresh = true) =>
    request<ReleaseReadinessReport>(`/api/release/readiness?refresh=${refresh}`),
  checkSubmission: () =>
    request<SubmissionCheckReport>('/api/submission/check', { method: 'POST' }),
  exportSubmission: (requireComplete = false) =>
    request<{
      outputDir: string;
      manifest: SubmissionManifest;
      checkReport: SubmissionCheckReport;
      checksumsCount: number;
    }>('/api/submission/export', {
      method: 'POST',
      body: JSON.stringify({ requireComplete }),
    }),
  restoreWorkspaceSnapshot: async (buffer: ArrayBuffer, forceOverwrite = false) => {
    const res = await fetch(`/api/workspace/restore?force=${forceOverwrite ? 'true' : 'false'}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/zip',
        ...(forceOverwrite ? { 'x-benchforge-confirm-overwrite': 'true' } : {}),
      },
      body: buffer,
    });
    const payload = (await res.json()) as ApiResponse<{
      restoredFiles: number;
      snapshotId: string;
      manifest: WorkspaceSnapshotManifest;
    }>;
    if (!res.ok || !payload.ok) {
      throw new ApiClientError(
        payload.error?.code ?? 'SNAPSHOT_RESTORE_ERROR',
        payload.error?.message ?? `Workspace snapshot restore failed (${res.status})`,
        res.status,
      );
    }
    return payload.data!;
  },
};
