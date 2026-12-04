import { FactoryConfigService } from './config/FactoryConfigService.ts';
import {
  EnvironmentDetector,
  detectHostedPreviewPolicy,
} from './environment/EnvironmentDetector.ts';
import { EvidenceImportService } from './evidence/EvidenceImportService.ts';
import { EvidenceManager } from './evidence/EvidenceManager.ts';
import { GeminiProvider, type GeminiClientLike } from './gemini/GeminiProvider.ts';
import { AiRolesService } from './generation/AiRolesService.ts';
import { DiversityEngine } from './generation/DiversityEngine.ts';
import { GenerationOrchestrator } from './generation/GenerationOrchestrator.ts';
import { HarborTaskPackager } from './generation/HarborTaskPackager.ts';
import { NoveltyGuard } from './generation/NoveltyGuard.ts';
import { RepositoryContextBuilder } from './generation/RepositoryContextBuilder.ts';
import { SolutionGenerationService } from './generation/SolutionGenerationService.ts';
import { TestGenerationService } from './generation/TestGenerationService.ts';
import { TraceabilityService } from './generation/TraceabilityService.ts';
import { ActivityLogger } from './logging/ActivityLogger.ts';
import { FullPipelineRunner } from './pipeline/FullPipelineRunner.ts';
import { ReleaseReadinessService } from './release/ReleaseReadinessService.ts';
import { SubmissionExporter } from './release/SubmissionExporter.ts';
import { RepositoryAnalyzer } from './repository/RepositoryAnalyzer.ts';
import { RepositoryManager } from './repository/RepositoryManager.ts';
import { AtomicStorage } from './storage/AtomicStorage.ts';
import { WorkspaceSnapshotService } from './storage/WorkspaceSnapshotService.ts';
import { TaskRegistryService } from './tasks/TaskRegistryService.ts';
import { AlternativeImplementationEvaluator } from './validation/AlternativeImplementationEvaluator.ts';
import { CollectionValidator } from './validation/CollectionValidator.ts';
import { DeterministicRewardEngine } from './validation/DeterministicRewardEngine.ts';
import { HarborCompatibilityService } from './validation/HarborCompatibilityService.ts';
import { HarborRunner } from './validation/HarborRunner.ts';
import { MutationEngine } from './validation/MutationEngine.ts';
import { QualityEvaluationService } from './validation/QualityEvaluationService.ts';
import { QualityPassportService } from './validation/QualityPassportService.ts';
import { RegressionIntegrityService } from './validation/RegressionIntegrityService.ts';
import { RepairOrchestrator } from './validation/RepairOrchestrator.ts';
import { ReproducibilityService } from './validation/ReproducibilityService.ts';
import { StaticTaskValidator } from './validation/StaticTaskValidator.ts';
import { ValidationOrchestrator } from './validation/ValidationOrchestrator.ts';

export interface BenchforgeServices {
  storage: AtomicStorage;
  config: FactoryConfigService;
  activity: ActivityLogger;
  environment: EnvironmentDetector;
  repository: RepositoryManager;
  analyzer: RepositoryAnalyzer;
  gemini: GeminiProvider;
  tasks: TaskRegistryService;
  evidence: EvidenceManager;
  contextBuilder: RepositoryContextBuilder;
  noveltyGuard: NoveltyGuard;
  diversityEngine: DiversityEngine;
  aiRoles: AiRolesService;
  testGenerator: TestGenerationService;
  solutionGenerator: SolutionGenerationService;
  traceability: TraceabilityService;
  packager: HarborTaskPackager;
  staticValidator: StaticTaskValidator;
  orchestrator: GenerationOrchestrator;
  harborCompat: HarborCompatibilityService;
  rewardEngine: DeterministicRewardEngine;
  regressionIntegrity: RegressionIntegrityService;
  harborRunner: HarborRunner;
  mutationEngine: MutationEngine;
  altImplEvaluator: AlternativeImplementationEvaluator;
  repairOrchestrator: RepairOrchestrator;
  reproducibility: ReproducibilityService;
  qualityEvaluator: QualityEvaluationService;
  passportService: QualityPassportService;
  collectionValidator: CollectionValidator;
  validationOrchestrator: ValidationOrchestrator;
  evidenceImport: EvidenceImportService;
  snapshot: WorkspaceSnapshotService;
  releaseReadiness: ReleaseReadinessService;
  submissionExporter: SubmissionExporter;
  fullPipeline: FullPipelineRunner;
  policy: ReturnType<typeof detectHostedPreviewPolicy>;
}

export function createBenchforgeServices(options?: {
  workspaceRoot?: string;
  fetchImpl?: typeof fetch;
  geminiClientFactory?: (apiKey: string, timeoutMs: number) => GeminiClientLike;
}): BenchforgeServices {
  const storage = new AtomicStorage(options?.workspaceRoot);
  const config = new FactoryConfigService(storage);
  const activity = new ActivityLogger(storage);
  const environment = new EnvironmentDetector(storage, config);
  const repository = new RepositoryManager(storage, config, activity, options?.fetchImpl);
  const analyzer = new RepositoryAnalyzer(storage, repository, activity);
  const gemini = new GeminiProvider(storage, config, activity, options?.geminiClientFactory);
  const tasks = new TaskRegistryService(storage, config);
  const evidence = new EvidenceManager(storage, activity);

  const contextBuilder = new RepositoryContextBuilder(repository);
  const noveltyGuard = new NoveltyGuard(storage, repository, gemini, options?.fetchImpl);
  const diversityEngine = new DiversityEngine();
  const aiRoles = new AiRolesService(gemini);
  const testGenerator = new TestGenerationService();
  const solutionGenerator = new SolutionGenerationService(repository);
  const traceability = new TraceabilityService();
  const packager = new HarborTaskPackager(storage);
  const staticValidator = new StaticTaskValidator();

  const orchestrator = new GenerationOrchestrator({
    storage,
    config,
    activity,
    repository,
    analyzer,
    gemini,
    contextBuilder,
    noveltyGuard,
    diversityEngine,
    aiRoles,
    testGenerator,
    solutionGenerator,
    traceability,
    packager,
    staticValidator,
    tasks,
  });

  const harborCompat = new HarborCompatibilityService(storage, activity);
  const rewardEngine = new DeterministicRewardEngine();
  const regressionIntegrity = new RegressionIntegrityService(storage, repository);
  const harborRunner = new HarborRunner(storage, activity, rewardEngine);
  const mutationEngine = new MutationEngine(storage, repository, activity);
  const altImplEvaluator = new AlternativeImplementationEvaluator({
    storage,
    gemini,
    aiRoles,
    repoManager: repository,
    analyzer,
    contextBuilder,
    solutionGenerator,
  });
  const repairOrchestrator = new RepairOrchestrator(storage);
  const reproducibility = new ReproducibilityService(storage);
  const qualityEvaluator = new QualityEvaluationService();
  const passportService = new QualityPassportService(storage);
  const collectionValidator = new CollectionValidator({
    storage,
    tasks,
    repoManager: repository,
    passportService,
  });
  const validationOrchestrator = new ValidationOrchestrator({
    storage,
    config,
    activity,
    environment,
    repository,
    tasks,
    compatibility: harborCompat,
    harborRunner,
    regressionIntegrity,
    mutationEngine,
    altImplEvaluator,
    repairOrchestrator,
    reproducibility,
    qualityEvaluator,
    passportService,
    collectionValidator,
  });
  const evidenceImport = new EvidenceImportService({
    storage,
    config,
    tasks,
    activity,
    rewardEngine,
    reproducibility,
    qualityEvaluator,
    passportService,
    collectionValidator,
  });
  const snapshot = new WorkspaceSnapshotService(storage, activity);
  const releaseReadiness = new ReleaseReadinessService({
    storage,
    config,
    environment,
    gemini,
    repository,
    tasks,
    harborCompat,
    collectionValidator,
  });
  const submissionExporter = new SubmissionExporter({
    storage,
    config,
    activity,
    repository,
    tasks,
    collectionValidator,
  });
  const fullPipeline = new FullPipelineRunner({
    config,
    activity,
    environment,
    gemini,
    repository,
    analyzer,
    orchestrator,
    harborCompat,
    validationOrchestrator,
    collectionValidator,
    tasks,
    readiness: releaseReadiness,
    submissionExporter,
  });

  return {
    storage,
    config,
    activity,
    environment,
    repository,
    analyzer,
    gemini,
    tasks,
    evidence,
    contextBuilder,
    noveltyGuard,
    diversityEngine,
    aiRoles,
    testGenerator,
    solutionGenerator,
    traceability,
    packager,
    staticValidator,
    orchestrator,
    harborCompat,
    rewardEngine,
    regressionIntegrity,
    harborRunner,
    mutationEngine,
    altImplEvaluator,
    repairOrchestrator,
    reproducibility,
    qualityEvaluator,
    passportService,
    collectionValidator,
    validationOrchestrator,
    evidenceImport,
    snapshot,
    releaseReadiness,
    submissionExporter,
    fullPipeline,
    policy: detectHostedPreviewPolicy(),
  };
}
