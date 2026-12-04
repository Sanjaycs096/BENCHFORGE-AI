import { PAGE_ROUTES, type PageId } from '../../shared/constants/index.ts';
import type {
  BaselineManifest,
  CollectionManifest,
  DiversityMatrix,
  EnvironmentDiagnostics,
  EvidenceArtifactDescriptor,
  GeminiRepositorySummary,
  GenerationConfig,
  GenerationRunManifest,
  HarborCompatibilityReport,
  ImportedEvidenceManifest,
  ReleaseReadinessReport,
  RepositoryAnalysis,
  RepositoryContextBundle,
  RepositoryMetadata,
  RepositoryRelease,
  RepositoryTreeEntry,
  RunStageEvent,
  SubmissionCheckReport,
  TaskWithDerivedCertification,
  ValidationRunManifest,
  ValidationStageEvent,
} from '../../shared/types/index.ts';
import {
  apiClient,
  type ActivityPageData,
  type ClickDomainDescriptor,
  type HealthData,
  type PassportVerificationItem,
  type SettingsBundle,
} from '../services/apiClient.ts';

export interface ToastNotice {
  id: string;
  tone: 'success' | 'warning' | 'error' | 'info';
  message: string;
}

export interface AppState {
  currentPage: PageId;
  sidebarCollapsed: boolean;
  mobileMenuOpen: boolean;
  loadingBootstrap: boolean;
  busyAction: string | null;
  toasts: ToastNotice[];
  health: HealthData | null;
  diagnostics: EnvironmentDiagnostics | null;
  settingsBundle: SettingsBundle | null;
  repoMetadata: RepositoryMetadata | null;
  repoReleases: RepositoryRelease[];
  baseline: BaselineManifest | null;
  analysis: RepositoryAnalysis | null;
  summary: GeminiRepositorySummary | null;
  repoDomains: ClickDomainDescriptor[];
  selectedContextBundle: RepositoryContextBundle | null;
  treeEntries: RepositoryTreeEntry[];
  treeTruncated: boolean;
  selectedFile: {
    path: string;
    content: string;
    sha256: string;
    sizeBytes: number;
    source: string;
  } | null;
  generationConfig: GenerationConfig | null;
  generationRuns: GenerationRunManifest[];
  selectedRunId: string | null;
  selectedRunEvents: RunStageEvent[];
  selectedRunDiversity: DiversityMatrix | null;
  tasks: TaskWithDerivedCertification[];
  activity: ActivityPageData | null;
  evidence: EvidenceArtifactDescriptor[];
  harborCompatibility: HarborCompatibilityReport | null;
  validationRuns: ValidationRunManifest[];
  selectedValidationRunId: string | null;
  selectedValidationEvents: ValidationStageEvent[];
  collection: CollectionManifest | null;
  importedEvidence: ImportedEvidenceManifest[];
  passports: PassportVerificationItem[];
  releaseReadiness: ReleaseReadinessReport | null;
  lastSubmissionCheck: SubmissionCheckReport | null;
}

type Listener = (state: AppState) => void;

export function resolvePageIdFromPath(pathname: string): PageId {
  const clean = pathname === '/' ? '/' : pathname.replace(/\/+$/, '');
  const match = PAGE_ROUTES.find((r) => r.path === clean);
  return match ? match.id : 'overview';
}

export class AppStore {
  private state: AppState;
  private listeners = new Set<Listener>();

  constructor() {
    this.state = {
      currentPage: resolvePageIdFromPath(window.location.pathname),
      sidebarCollapsed: false,
      mobileMenuOpen: false,
      loadingBootstrap: true,
      busyAction: null,
      toasts: [],
      health: null,
      diagnostics: null,
      settingsBundle: null,
      repoMetadata: null,
      repoReleases: [],
      baseline: null,
      analysis: null,
      summary: null,
      repoDomains: [],
      selectedContextBundle: null,
      treeEntries: [],
      treeTruncated: false,
      selectedFile: null,
      generationConfig: null,
      generationRuns: [],
      selectedRunId: null,
      selectedRunEvents: [],
      selectedRunDiversity: null,
      tasks: [],
      activity: null,
      evidence: [],
      harborCompatibility: null,
      validationRuns: [],
      selectedValidationRunId: null,
      selectedValidationEvents: [],
      collection: null,
      importedEvidence: [],
      passports: [],
      releaseReadiness: null,
      lastSubmissionCheck: null,
    };
  }

  public getState(): AppState {
    return this.state;
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public setState(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  public notify(tone: ToastNotice['tone'], message: string): void {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this.setState({ toasts: [...this.state.toasts, { id, tone, message }] });
    window.setTimeout(() => {
      this.dismissToast(id);
    }, 5500);
  }

  public dismissToast(id: string): void {
    this.setState({
      toasts: this.state.toasts.filter((t) => t.id !== id),
    });
  }

  public navigate(pageId: PageId): void {
    const route = PAGE_ROUTES.find((r) => r.id === pageId) ?? PAGE_ROUTES[0];
    if (window.location.pathname !== route.path) {
      window.history.pushState({ pageId: route.id }, '', route.path);
    }
    this.setState({ currentPage: route.id, mobileMenuOpen: false });
  }

  public async refreshRunDetails(runId: string): Promise<void> {
    const [events, diversity] = await Promise.all([
      apiClient.getRunEvents(runId, 150).catch(() => []),
      apiClient.getRunDiversity(runId).catch(() => null),
    ]);
    this.setState({
      selectedRunId: runId,
      selectedRunEvents: events,
      selectedRunDiversity: diversity,
    });
  }

  public async refreshValidationRunDetails(validationRunId: string): Promise<void> {
    const events = await apiClient.getValidationRunEvents(validationRunId).catch(() => []);
    this.setState({
      selectedValidationRunId: validationRunId,
      selectedValidationEvents: events,
    });
  }

  public async bootstrap(): Promise<void> {
    this.setState({ loadingBootstrap: true });
    try {
      const [
        health,
        diagnostics,
        settingsBundle,
        baselineRes,
        analysis,
        summary,
        repoDomains,
        generationConfig,
        generationRuns,
        tasks,
        activity,
        evidence,
        harborCompatibility,
        validationRuns,
        collection,
        importedEvidence,
        passports,
        releaseReadiness,
      ] = await Promise.all([
        apiClient.getHealth().catch(() => null),
        apiClient.getDiagnostics(false).catch(() => null),
        apiClient.getSettings().catch(() => null),
        apiClient.getRepoBaseline().catch(() => null),
        apiClient.getRepositoryAnalysis().catch(() => null),
        apiClient.getRepositorySummary().catch(() => null),
        apiClient.getRepoDomains().catch(() => []),
        apiClient.getGenerationConfig().catch(() => null),
        apiClient.getGenerationRuns().catch(() => []),
        apiClient.getTasks().catch(() => []),
        apiClient.getActivity({ page: 1, pageSize: 25 }).catch(() => null),
        apiClient.getEvidence().catch(() => []),
        apiClient.getHarborCompatibility(false).catch(() => null),
        apiClient.getValidationRuns().catch(() => []),
        apiClient.getCollection(false).catch(() => null),
        apiClient.listImportedEvidence().catch(() => []),
        apiClient.getPassports().catch(() => []),
        apiClient.getReleaseReadiness(false).catch(() => null),
      ]);

      const activeOrLatestRunId = generationRuns[0]?.runId ?? null;
      let selectedRunEvents: RunStageEvent[] = [];
      let selectedRunDiversity: DiversityMatrix | null = null;
      if (activeOrLatestRunId) {
        [selectedRunEvents, selectedRunDiversity] = await Promise.all([
          apiClient.getRunEvents(activeOrLatestRunId, 150).catch(() => []),
          apiClient.getRunDiversity(activeOrLatestRunId).catch(() => null),
        ]);
      }

      const activeOrLatestValId = validationRuns[0]?.validationRunId ?? null;
      const selectedValidationEvents = activeOrLatestValId
        ? await apiClient.getValidationRunEvents(activeOrLatestValId).catch(() => [])
        : [];

      this.setState({
        health,
        diagnostics,
        settingsBundle,
        baseline: baselineRes?.manifest ?? null,
        analysis,
        summary,
        repoDomains,
        generationConfig,
        generationRuns,
        selectedRunId: activeOrLatestRunId,
        selectedRunEvents,
        selectedRunDiversity,
        tasks,
        activity,
        evidence,
        harborCompatibility,
        validationRuns,
        selectedValidationRunId: activeOrLatestValId,
        selectedValidationEvents,
        collection,
        importedEvidence,
        passports,
        releaseReadiness,
        loadingBootstrap: false,
      });

      apiClient
        .getRepoMetadata(false)
        .then((repoMetadata) => this.setState({ repoMetadata }))
        .catch(() => {});
      apiClient
        .getRepoReleases(false)
        .then((repoReleases) => this.setState({ repoReleases }))
        .catch(() => {});
    } catch {
      this.setState({ loadingBootstrap: false });
    }
  }
}
