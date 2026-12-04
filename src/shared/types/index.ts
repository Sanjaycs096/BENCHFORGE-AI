export type LifecycleState =
  | 'NOT_RUN'
  | 'RUNNING'
  | 'PASSED'
  | 'FAILED'
  | 'BLOCKED'
  | 'CANCELLED';

export type AcquisitionMode =
  | 'UNINITIALIZED'
  | 'REMOTE_INSPECTION_ONLY'
  | 'LOCAL_GIT_CLONE';

export type BaselineVerificationStatus =
  | 'UNINITIALIZED'
  | 'REMOTE_INSPECTION_ONLY'
  | 'CLONED_UNVERIFIED'
  | 'VERIFIED'
  | 'FAILED'
  | 'BLOCKED';

export type CertificationState =
  | 'UNVERIFIED'
  | 'PENDING_PHASE_2'
  | 'PENDING_VALIDATION'
  | 'CERTIFIED'
  | 'REJECTED';

export type OfficialTaskLifecycleState =
  | 'GENERATED_UNVALIDATED'
  | 'HARBOR_VALIDATED'
  | 'QUALITY_ASSESSED'
  | 'INTERNALLY_CERTIFIED'
  | 'REJECTED'
  | 'INCOMPLETE';

export type ReadinessStatus =
  | 'READY'
  | 'PENDING'
  | 'BLOCKED'
  | 'FAILED'
  | 'NOT_RUN'
  | 'INCOMPLETE';

export type CandidateLifecycleState =
  | 'DISCOVERED'
  | 'NOVELTY_REJECTED'
  | 'DIVERSITY_REJECTED'
  | 'CONTRACT_REJECTED'
  | 'GENERATING'
  | 'STATIC_VALIDATION_FAILED'
  | 'DRAFT_UNVERIFIED_BASELINE'
  | 'PACKAGED_UNVALIDATED'
  | 'AWAITING_HARBOR_VALIDATION'
  | 'GENERATION_FAILED'
  | 'CANCELLED';

export type PipelineStage =
  | 'PRE_FLIGHT'
  | 'BASELINE_CONTEXT'
  | 'FEATURE_DISCOVERY'
  | 'NOVELTY_SCREENING'
  | 'DIVERSITY_SCREENING'
  | 'CONTRACT_GENERATION'
  | 'CONTRACT_REVIEW'
  | 'TEST_GENERATION'
  | 'SOLUTION_GENERATION'
  | 'TRACEABILITY_REVIEW'
  | 'PATCH_CONSTRUCTION'
  | 'PACKAGE_BUILD'
  | 'STATIC_VALIDATION'
  | 'CANDIDATE_REGISTRATION'
  | 'GENERATION_COMPLETE';

export type ValidationStage =
  | 'VALIDATION_PREFLIGHT'
  | 'BASELINE_INTEGRITY'
  | 'HARBOR_COMPATIBILITY'
  | 'PACKAGE_INTEGRITY'
  | 'PATCH_APPLICABILITY'
  | 'TEST_COLLECTION'
  | 'ENVIRONMENT_BUILD'
  | 'NOP_EXECUTION'
  | 'NOP_RESULT_ANALYSIS'
  | 'ORACLE_EXECUTION'
  | 'ORACLE_RESULT_ANALYSIS'
  | 'REGRESSION_INTEGRITY'
  | 'MUTATION_GENERATION'
  | 'MUTATION_EXECUTION'
  | 'ALTERNATIVE_IMPLEMENTATION_CHECK'
  | 'REPRODUCIBILITY_CHECK'
  | 'QUALITY_EVALUATION'
  | 'PASSPORT_GENERATION'
  | 'CERTIFICATION_DECISION';

export type GenerationRunStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'INTERRUPTED'
  | 'GENERATION_COMPLETE'
  | 'PARTIAL_SUCCESS'
  | 'BLOCKED'
  | 'FAILED'
  | 'CANCELLED';

export type ValidationRunStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'INTERRUPTED'
  | 'COMPLETED'
  | 'BLOCKED_ENVIRONMENT'
  | 'FAILED'
  | 'CANCELLED';

export type GenerationMode = 'LOCAL_VERIFIED' | 'HOSTED_PREVIEW_DRAFT';
export type EvidenceProvenance = 'LOCAL_EXECUTION' | 'IMPORTED';

export type FailureClassification =
  | 'NONE'
  | 'ENVIRONMENT_CONFIGURATION'
  | 'PATCH_APPLICABILITY'
  | 'INCORRECT_REFERENCE_IMPLEMENTATION'
  | 'AMBIGUOUS_FEATURE_SPECIFICATION'
  | 'INVALID_GENERATED_TEST'
  | 'MISSING_REQUIREMENT_COVERAGE'
  | 'WEAK_MUTATION_DETECTION'
  | 'UPSTREAM_FEATURE_OVERLAP'
  | 'DUPLICATE_BEHAVIOR'
  | 'INFRA_ERROR'
  | 'REGRESSION_FAILURE';

export type GeminiRoleName =
  | 'FeatureArchitect'
  | 'RequirementCritic'
  | 'IndependentTestAuthor'
  | 'IndependentSolutionAuthor'
  | 'AlternativeSolutionAuthor'
  | 'QualityCritic'
  | 'NoveltyReviewer'
  | 'DiversityReviewer';

export type NoveltyOutcome =
  | 'NO_MATCH_FOUND'
  | 'POSSIBLE_OVERLAP'
  | 'EXISTING_FEATURE'
  | 'INSUFFICIENT_EVIDENCE';

export type ActivitySeverity = 'INFO' | 'WARN' | 'ERROR';

export interface RepositoryConfig {
  schemaVersion: string;
  owner: string;
  name: string;
  url: string;
  cloneUrl: string;
  defaultBranch: string;
  expectedTestRunner: string;
  selectedReleaseTag: string | null;
  pinnedCommitSha: string | null;
}

export interface BaselineTestResult {
  status: LifecycleState;
  runner: string;
  exitCode: number | null;
  passedCount: number | null;
  failedCount: number | null;
  skippedCount: number | null;
  durationMs: number | null;
  logPath: string | null;
  command: string | null;
  errorMessage: string | null;
}

export interface BaselineManifest {
  schemaVersion: string;
  repositoryOwner: string;
  repositoryName: string;
  repositoryUrl: string;
  commitHash: string | null;
  selectedRelease: string | null;
  releaseResolutionMethod: 'ANNOTATED_TAG' | 'LIGHTWEIGHT_TAG' | 'COMMIT_SHA' | 'DEFAULT_BRANCH' | null;
  license: string | null;
  acquisitionMode: AcquisitionMode;
  verificationStatus: BaselineVerificationStatus;
  workingTreeClean: boolean | null;
  localClonePath: string | null;
  testResult: BaselineTestResult;
  evidenceReferences: string[];
  acquiredAt: string | null;
  verifiedAt: string | null;
  limitations: string[];
  collectedTestIds?: string[];
  testCollectionCount?: number | null;
  platformSkips?: string[];
  sourceFileHashes?: Record<string, string>;
  regressionFileHashes?: Record<string, string>;
  dependencyInstallStatus?: LifecycleState;
}

export interface ToolCapabilityStatus {
  available: boolean;
  version: string | null;
  executablePath: string | null;
  meetsRequirement: boolean;
  requirementNote: string;
  error: string | null;
}

export interface DockerCapabilityStatus extends ToolCapabilityStatus {
  daemonConnected: boolean;
}

export interface DiskSpaceStatus {
  available: boolean;
  freeBytes: number | null;
  requiredBytes: number;
  meetsRequirement: boolean;
  error: string | null;
}

export interface EnvironmentCheckItem {
  id: string;
  label: string;
  category: 'RUNTIME' | 'TOOLCHAIN' | 'CONTAINER' | 'STORAGE' | 'CREDENTIALS';
  installed: boolean;
  operational: boolean;
  version: string | null;
  detail: string;
  remediationCommand: string | null;
}

export interface EnvironmentDiagnostics {
  schemaVersion: string;
  checkedAt: string;
  runtimeEnvironment: 'HOSTED_PREVIEW' | 'LOCAL_NODE';
  localExecutionAllowed: boolean;
  localExecutionPolicyReason: string;
  nodeVersion: string;
  platform: string;
  workspacePath: string;
  workspaceWritable: boolean;
  geminiConfigured: boolean;
  geminiModel: string;
  githubTokenConfigured: boolean;
  git: ToolCapabilityStatus;
  python: ToolCapabilityStatus;
  pip?: ToolCapabilityStatus;
  pytest: ToolCapabilityStatus;
  docker: DockerCapabilityStatus;
  harbor: ToolCapabilityStatus;
  diskSpace?: DiskSpaceStatus;
  repoDeps?: ToolCapabilityStatus;
  checks?: EnvironmentCheckItem[];
  overallReady?: boolean;
  blockedReason?: 'BLOCKED_ENVIRONMENT' | null;
  blockers: string[];
}

export interface RepositorySymbol {
  schemaVersion: string;
  name: string;
  qualifiedName: string;
  kind: 'class' | 'function' | 'method';
  modulePath: string;
  lineStart: number;
  lineEnd: number;
  signature: string;
  docstring: string | null;
  isPublic: boolean;
  parentClass: string | null;
}

export interface RepositoryModuleSummary {
  path: string;
  category: 'source' | 'test' | 'docs' | 'config' | 'other';
  sha256: string | null;
  sizeBytes: number;
  imports: string[];
  internalDependencies: string[];
  symbolCount: number;
  testIdentifiers: string[];
}

export interface RepositoryAnalysis {
  schemaVersion: string;
  repositoryFullName: string;
  commitHash: string;
  analyzerVersion: string;
  analysisMode: 'PYTHON_AST' | 'PARTIAL_TREE_ONLY';
  sourceMode: AcquisitionMode;
  analyzedAt: string;
  totalFiles: number;
  sourceFiles: string[];
  testFiles: string[];
  documentationFiles: string[];
  buildConfigFiles: string[];
  dependencies: string[];
  modules: RepositoryModuleSummary[];
  symbols: RepositorySymbol[];
  discoveredTestIdentifiers: string[];
  fileHashes: Record<string, string>;
  limitations: string[];
}

export interface GenerationConfig {
  schemaVersion: string;
  targetTaskCount: number;
  featureDevelopmentOnly: boolean;
  aiModel: string;
  fallbackModel?: string | null;
  generationMode?: GenerationMode;
  maxCandidateAttempts: number;
  maxRepairAttempts: number;
  maxConcurrentGeminiRequests?: number;
  apiRequestBudget: number;
  tokenBudget: number;
  randomSeed: number;
  diversityThreshold: number;
  mutationScoreThreshold: number;
  mutationBudget?: number;
  reproducibilityCount?: number;
  qualityThreshold?: number;
  validationTimeoutMs?: number;
  maxValidationConcurrency?: number;
  allowAlternativeImplementationCheck?: boolean;
  updatedAt: string;
}

export interface ContextSourceExcerpt {
  sourceRefId: string;
  path: string;
  category: 'source' | 'test' | 'docs' | 'config';
  sha256: string;
  lineStart: number;
  lineEnd: number;
  truncated: boolean;
  excerpt: string;
}

export interface RepositoryContextBundle {
  schemaVersion: string;
  bundleId: string;
  domainId: string;
  domainLabel: string;
  repositoryFullName: string;
  baselineCommitSha: string;
  contextSha256: string;
  relevantModules: string[];
  relevantSymbols: Array<{
    modulePath: string;
    qualifiedName: string;
    kind: 'class' | 'function' | 'method';
    signature: string;
    lineStart: number;
    lineEnd: number;
  }>;
  sourceExcerpts: ContextSourceExcerpt[];
  existingTests: Array<{
    path: string;
    testIdentifiers: string[];
    excerpt: string;
    sha256: string;
  }>;
  documentationExcerpts: ContextSourceExcerpt[];
  sourceFileHashes: Record<string, string>;
  totalEstimatedBytes: number;
  limitations: string[];
  createdAt: string;
}

export interface BehavioralSignature {
  behavioralDomain: string;
  affectedModules: string[];
  affectedPublicApis: string[];
  userVisibleOperation: string;
  inputConditions: string[];
  stateTransitions: string[];
  expectedOutputs: string[];
  interactionConstraints: string[];
  acceptanceCategories: string[];
}

export interface FeatureContract {
  schemaVersion: string;
  contractId: string;
  repositoryFullName: string;
  baselineCommitSha: string;
  title: string;
  summary: string;
  category: string;
  targetModules: string[];
  publicApiChanges: string[];
  acceptanceCriteria: Array<{
    id: string;
    description: string;
    verificationTarget: string;
  }>;
  nonGoals: string[];
  noveltyEvidence: {
    checkedModules: string[];
    checkedTests: string[];
    duplicateRiskScore: number;
  };
  createdAt: string;
}

export interface StructuredFeatureContract extends FeatureContract {
  taskId: string;
  repositoryUrl: string;
  featureDomain: string;
  problemDescription: string;
  existingBehavior: string;
  proposedBehavior: string;
  publicApiExpectations: string[];
  functionalRequirements: Array<{
    id: string;
    description: string;
    priority: 'MUST' | 'SHOULD';
    observableOutcome: string;
  }>;
  edgeCases: string[];
  negativeCases: string[];
  backwardCompatibility: string[];
  outOfScope: string[];
  sourceReferences: Array<{
    sourceRefId: string;
    path: string;
    sha256: string;
    rationale: string;
  }>;
  noveltyEvidenceRef: string;
  behavioralSignature: BehavioralSignature;
  contractSha256: string;
  frozenAt: string;
  reviewSummary: {
    reviewedByRole: 'RequirementCritic';
    issuesFound: number;
    refinementsApplied: string[];
    verdict: 'APPROVED' | 'REFINED_AND_APPROVED' | 'REJECTED';
  };
}

export interface NoveltyEvidence {
  schemaVersion: string;
  candidateId: string;
  proposedTitle: string;
  featureDomain: string;
  baselineCommitSha: string;
  upstreamCommitSha: string | null;
  outcome: NoveltyOutcome;
  duplicateRiskScore: number;
  searchedFiles: string[];
  searchTerms: string[];
  sourceReferences: string[];
  matches: Array<{
    source: 'BASELINE_SOURCE' | 'BASELINE_TESTS' | 'BASELINE_DOCS' | 'UPSTREAM_SOURCE' | 'UPSTREAM_CHANGELOG' | 'GITHUB_ISSUES_PRS' | 'PRIOR_ACCEPTED_TASKS';
    location: string;
    snippet: string;
    similarityScore: number;
    assessment: string;
  }>;
  aiSemanticAssessment: {
    invoked: boolean;
    model: string | null;
    summary: string;
    overlapsExistingBehavior: boolean;
  };
  rationale: string;
  limitations: string[];
  checkedAt: string;
}

export interface DiversityComparisonEntry {
  candidateA: string;
  candidateB: string;
  signatureOverlapScore: number;
  lexicalSimilarityScore: number;
  apiModuleOverlapScore: number;
  behavioralRuleOverlapScore: number;
  compositeSimilarityScore: number;
  sameDomain: boolean;
  flaggedTooSimilar: boolean;
  rationale: string;
}

export interface DiversityMatrix {
  schemaVersion: string;
  runId: string;
  diversityThreshold: number;
  acceptedCandidateIds: string[];
  rejectedCandidateIds: string[];
  decisions: Array<{
    candidateId: string;
    title: string;
    domain: string;
    decision: 'ACCEPTED' | 'REJECTED';
    maxSimilarityToAccepted: number;
    mostSimilarCandidateId: string | null;
    reason: string;
  }>;
  pairwiseComparisons: DiversityComparisonEntry[];
  generatedAt: string;
}

export interface GeneratedTestCaseMeta {
  nodeId: string;
  testName: string;
  requirementIds: string[];
  kind: 'positive' | 'negative' | 'boundary' | 'compatibility';
  description: string;
}

export interface TestManifest {
  schemaVersion: string;
  taskId: string;
  contractId: string;
  contractSha256: string;
  testFilePath: string;
  testFileSha256: string;
  testCases: GeneratedTestCaseMeta[];
  failToPassIds: string[];
  passToPassIds: string[];
  baselineCollectionMode: 'AST_STATIC_PRELIMINARY' | 'LOCAL_PYTEST_RECONCILED';
  pythonAstValid: boolean | null;
  pythonAstError: string | null;
  generatedAt: string;
}

export interface SolutionFileEdit {
  path: string;
  expectedOriginalSha256: string;
  actualOriginalSha256: string;
  updatedContent: string;
  updatedSha256: string;
  relatedRequirementIds: string[];
  changeExplanation: string;
}

export interface SolutionProposal {
  schemaVersion: string;
  taskId: string;
  contractId: string;
  contractSha256: string;
  edits: SolutionFileEdit[];
  patchPath: string;
  patchSha256: string;
  patchBytes: number;
  patchApplicability: 'UNVERIFIED' | 'APPLICABLE' | 'CONFLICT';
  patchCheckError: string | null;
  limitations: string[];
  generatedAt: string;
}

export interface RequirementTraceability {
  schemaVersion: string;
  taskId: string;
  contractId: string;
  mappings: Array<{
    requirementId: string;
    requirementDescription?: string;
    testIdentifiers: string[];
    positiveTestIds?: string[];
    negativeTestIds?: string[];
    patchFiles: string[];
    evidenceReferences?: string[];
    reviewStatus?: 'MAPPED' | 'INCOMPLETE' | 'FLAGGED';
    status: LifecycleState;
  }>;
  unmappedRequirements?: string[];
  unjustifiedTests?: string[];
  superficialWarnings?: string[];
  coverageRatio: number;
  verificationLimitation?: string;
}

export interface StaticValidationCheckResult {
  checkId: string;
  label: string;
  status: 'PASSED' | 'FAILED' | 'NOT_PERFORMED';
  severity: 'BLOCKING' | 'INFO';
  details: string;
}

export interface StaticValidationReport {
  schemaVersion: string;
  taskId: string;
  baselineCommitSha: string;
  overallStatus: 'PASSED' | 'FAILED';
  checks: StaticValidationCheckResult[];
  blockingFailures: string[];
  notPerformedChecks: string[];
  pythonAstChecked: boolean;
  patchApplyChecked: boolean;
  harborRuntimeChecked: boolean;
  validatedAt: string;
}

export interface CandidateArtifactManifest {
  schemaVersion: string;
  runId: string;
  candidateId: string;
  taskId: string;
  lifecycleState: CandidateLifecycleState;
  baselineVerificationStatus: BaselineVerificationStatus;
  contractSha256: string;
  contextSha256: string;
  packageDir: string;
  packageFiles: Array<{
    relativePath: string;
    sha256: string;
    sizeBytes: number;
    audience: 'AGENT_FACING' | 'EVALUATOR_ONLY';
  }>;
  packageSha256: string;
  createdAt: string;
}

export interface GeminiRoleInvocationRecord {
  invocationId: string;
  runId: string;
  candidateId: string | null;
  role: GeminiRoleName;
  promptVersion: string;
  provider: 'google-genai';
  requestedModel: string;
  actualModel: string;
  usedFallback: boolean;
  status: 'PASSED' | 'FAILED' | 'CANCELLED';
  errorCode: string | null;
  durationMs: number;
  promptTokens: number | null;
  candidatesTokens: number | null;
  totalTokens: number | null;
  timestamp: string;
}

export interface CandidateRecord {
  schemaVersion: string;
  runId: string;
  candidateId: string;
  taskId: string | null;
  title: string;
  featureDomain: string;
  lifecycleState: CandidateLifecycleState;
  checkpointStage?: PipelineStage;
  repairAttempts: number;
  rejectionReason: string | null;
  gateOutcomes: {
    baselineStatus: BaselineVerificationStatus;
    noveltyStatus: NoveltyOutcome | 'NOT_RUN';
    diversityStatus: 'ACCEPTED' | 'REJECTED' | 'NOT_RUN';
    contractStatus: 'APPROVED' | 'REJECTED' | 'NOT_RUN';
    staticIntegrityStatus: 'PASSED' | 'FAILED' | 'NOT_RUN';
    patchApplicabilityStatus: 'UNVERIFIED' | 'APPLICABLE' | 'CONFLICT' | 'NOT_RUN';
    harborValidationStatus: 'NOT_RUN' | 'PASSED' | 'FAILED' | 'BLOCKED' | 'IMPORTED';
  };
  artifactPaths: {
    contractPath: string | null;
    noveltyPath: string | null;
    signaturePath: string | null;
    traceabilityPath: string | null;
    staticValidationPath: string | null;
    manifestPath: string | null;
    packageDir: string | null;
  };
  updatedAt: string;
}

export interface RejectedCandidateRecord {
  candidateId: string;
  title: string;
  featureDomain: string;
  stage: PipelineStage;
  lifecycleState: CandidateLifecycleState;
  reason: string;
  timestamp: string;
}

export interface RunStageEvent {
  schemaVersion: string;
  eventId: string;
  runId: string;
  candidateId: string | null;
  stage: PipelineStage;
  status: 'STARTED' | 'COMPLETED' | 'FAILED' | 'SKIPPED' | 'CANCELLED' | 'BLOCKED';
  message: string;
  durationMs: number | null;
  timestamp: string;
  metadata?: Record<string, unknown>;
}

export interface GenerationRunManifest {
  schemaVersion: string;
  runId: string;
  generationMode: GenerationMode;
  status: GenerationRunStatus;
  currentStage: PipelineStage;
  completedStages: PipelineStage[];
  baselineCommitSha: string;
  baselineVerificationStatus: BaselineVerificationStatus;
  config: GenerationConfig;
  provider: 'google-genai';
  requestedModel: string;
  fallbackModel: string | null;
  actualModelsUsed: string[];
  targetTaskCount: number;
  acceptedCount: number;
  rejectedCount: number;
  failedCount: number;
  candidates: CandidateRecord[];
  roleInvocations: GeminiRoleInvocationRecord[];
  requestsUsedInRun: number;
  tokensUsedInRun: number;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  cancellationRequested: boolean;
  errorMessage: string | null;
  resumable: boolean;
  checkpointStage: PipelineStage;
  ownerId?: string | null;
  heartbeatAt?: string | null;
  checkpointData?: {
    attemptCount: number;
    domainCursor: number;
    lastCandidateId: string | null;
    recoveryNotes: string[];
  };
}

// ============================================================================
// Phase 3 Contracts: Harbor Compatibility, Trials, Rewards, Integrity,
// Mutation Laboratory, Alternative Implementation, Repair, Reproducibility,
// Quality Index, Quality Passports, Collection Manifest, Evidence Import
// ============================================================================

export interface HarborCompatibilityReport {
  schemaVersion: string;
  checkedAt: string;
  harborAvailable: boolean;
  installedVersion: string | null;
  pinnedVersion: string;
  versionCompatible: boolean;
  supportedTaskTomlVersion: string;
  supportedFlags: {
    pathFlag: string;
    agentFlag: string;
    kFlag: string;
    outputFlag: string;
    noDeleteFlag: string | null;
    yesFlag: string | null;
  };
  officialNopCommandTemplate: string;
  officialOracleCommandTemplate: string;
  resolvedNopCommandTemplate: string;
  resolvedOracleCommandTemplate: string;
  cliDeltas: string[];
  verifiedContracts: {
    taskTomlSchema: boolean;
    customMetadataPlacement: boolean;
    baseCommitMetadata: boolean;
    dockerfileHandling: boolean;
    solutionScriptLocation: boolean;
    testScriptLocation: boolean;
    workingDir: boolean;
    agentIsolation: boolean;
    rewardArtifactPath: string;
    trialResultStructure: boolean;
  };
  blockers: string[];
  overallCompatible: boolean;
}

export interface PytestTestCaseOutcome {
  nodeId: string;
  name: string;
  classname: string;
  outcome: 'PASSED' | 'FAILED' | 'SKIPPED' | 'ERROR';
  durationSec: number;
  failureMessage: string | null;
  isParameterized: boolean;
}

export interface PytestExecutionReport {
  schemaVersion: string;
  suiteType: 'FEATURE' | 'REGRESSION';
  junitXmlPath: string | null;
  exitCode: number | null;
  totalCollected: number;
  passedCount: number;
  failedCount: number;
  skippedCount: number;
  errorCount: number;
  duplicateNodeIds: string[];
  missingExpectedIds: string[];
  unexpectedNodeIds: string[];
  cases: PytestTestCaseOutcome[];
  collectionError: boolean;
  rawErrorSummary: string | null;
}

export interface HarborTrialRecord {
  schemaVersion: string;
  trialId: string;
  validationRunId: string;
  taskId: string;
  taskVersion: string;
  agentType: 'nop' | 'oracle';
  trialIndex: number;
  provenance: EvidenceProvenance;
  command: string;
  redactedArgs: string[];
  harborVersion: string;
  baselineCommitSha: string;
  packageSha256: string;
  containerEnvironmentId: string | null;
  dependencyVersions: Record<string, string>;
  outputDir: string;
  trialResultPath: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  exitCode: number | null;
  timedOut: boolean;
  reward: number | null;
  rewardValid: boolean;
  rewardClassification: 'PASS_ALL' | 'PARTIAL_FEATURE' | 'REGRESSION_FAILURE' | 'INFRA_ERROR' | 'INVALID';
  verifierLogPath: string | null;
  verifierLogExcerpt: string | null;
  featureReport: PytestExecutionReport | null;
  regressionReport: PytestExecutionReport | null;
  infraErrors: string[];
  failureClassification: FailureClassification;
}

export interface RegressionIntegrityReport {
  schemaVersion: string;
  taskId: string;
  checkedAt: string;
  integrityPassed: boolean;
  upstreamRegressionHashesBefore: Record<string, string>;
  upstreamRegressionHashesAfter: Record<string, string>;
  featureTestHashBefore: string;
  featureTestHashAfter: string;
  passToPassHashBefore: string;
  passToPassHashAfter: string;
  failToPassHashBefore: string;
  failToPassHashAfter: string;
  testScriptHashBefore: string;
  testScriptHashAfter: string;
  contractSha256Before: string;
  contractSha256After: string;
  expectedRegressionIds: string[];
  executedRegressionIds: string[];
  missingRegressionIds: string[];
  unexpectedSkipOrXfailAdded: boolean;
  tamperingFindings: string[];
  isolationLimitations: string[];
}

export type MutantOperatorId =
  | 'BOOLEAN_INVERSION'
  | 'BOUNDARY_MUTATION'
  | 'REMOVED_VALIDATION_GUARD'
  | 'RETURN_VALUE_MUTATION'
  | 'LOGICAL_OPERATOR_SWAP'
  | 'DEFAULT_VALUE_PERTURBATION'
  | 'OMITTED_ERROR_HANDLING'
  | 'ORDERING_MUTATION'
  | 'MISSING_STATE_UPDATE';

export type MutantClassification =
  | 'KILLED'
  | 'SURVIVED'
  | 'INVALID'
  | 'EQUIVALENT'
  | 'UNRESOLVED'
  | 'TIMEOUT';

export interface MutantDefinition {
  mutantId: string;
  taskId: string;
  taskVersion: string;
  operator: MutantOperatorId;
  sourceFile: string;
  lineStart: number;
  lineEnd: number;
  originalSnippet: string;
  mutatedSnippet: string;
  diffPreview: string;
  patchSha256: string;
  relatedRequirementIds: string[];
  touchedByReferencePatch: boolean;
}

export interface MutationExecutionRecord {
  mutantId: string;
  operator: MutantOperatorId;
  sourceFile: string;
  lineStart: number;
  lineEnd: number;
  originalSnippet: string;
  mutatedSnippet: string;
  diffPreview: string;
  relatedRequirementIds: string[];
  outcome: MutantClassification;
  killingTests: string[];
  regressionFailures: string[];
  equivalentJustification: string | null;
  executionError: string | null;
  durationMs: number | null;
  exitCode: number | null;
  executedInContainer: boolean;
}

export interface MutationResult {
  schemaVersion: string;
  mutationId: string;
  taskId: string;
  status: LifecycleState;
  provenance?: EvidenceProvenance;
  evaluationState?: 'EXECUTED' | 'NOT_EVALUABLE' | 'CONSTRUCTED_ONLY' | 'BLOCKED' | 'FAILED';
  categories: string[];
  generatedMutants: number;
  killedMutants: number;
  survivingMutants: number;
  invalidMutants: number;
  equivalentMutants: number;
  unresolvedMutants?: number;
  timeoutMutants?: number;
  mutationScore: number | null;
  thresholdUsed?: number;
  meetsThreshold?: boolean;
  mutants?: MutationExecutionRecord[];
  testToMutantMap: Array<{
    mutantId: string;
    category: string;
    killingTests: string[];
    outcome: MutantClassification;
  }>;
  requirementMutationCoverage?: Record<
    string,
    { totalMutants: number; killedMutants: number; survivingMutants: number; coverageRatio: number | null }
  >;
  blockingReasons?: string[];
  executedAt: string | null;
}

export interface AlternativeImplementationReport {
  schemaVersion: string;
  taskId: string;
  checkedAt: string;
  executed: boolean;
  skippedReason: string | null;
  model: string | null;
  patchSha256: string | null;
  patchApplicable: boolean;
  featureTestsPassed: boolean | null;
  regressionTestsPassed: boolean | null;
  passedFeatureCount: number | null;
  totalFeatureCount: number | null;
  findingClassification:
    | 'PASSED_CONSISTENT'
    | 'ALTERNATIVE_SOLUTION_INCORRECT'
    | 'SPEC_AMBIGUOUS_OR_BRITTLE_TESTS'
    | 'NOT_RUN';
  notes: string[];
}

export interface RepairRecord {
  schemaVersion: string;
  repairId: string;
  taskId: string;
  attemptNumber: number;
  failureCategory: FailureClassification;
  targetArtifact: 'CONFIGURATION' | 'SOLUTION' | 'TESTS' | 'CONTRACT' | 'REJECT';
  reason: string;
  originalArtifactHashes: Record<string, string>;
  revisedArtifactHashes: Record<string, string>;
  hiddenTestsWithheldFromSolutionAuthor: boolean;
  modelUsed: string | null;
  tokensUsed: number;
  priorCertificationInvalidated: boolean;
  revalidationStagesRequired: ValidationStage[];
  outcome: 'REPAIRED' | 'NO_OP' | 'FAILED' | 'REJECTED_CANDIDATE';
  timestamp: string;
}

export interface ReproducibilityReport {
  schemaVersion: string;
  taskId: string;
  checkedAt: string;
  requiredTrialsPerMode: number;
  nopTrials: Array<{
    trialId: string;
    reward: number | null;
    status: LifecycleState;
    packageSha256: string;
    baselineCommitSha: string;
    featureTestIds: string[];
    passedRegressionCount: number;
    durationMs: number | null;
  }>;
  oracleTrials: Array<{
    trialId: string;
    reward: number | null;
    status: LifecycleState;
    packageSha256: string;
    baselineCommitSha: string;
    featureTestIds: string[];
    passedRegressionCount: number;
    durationMs: number | null;
  }>;
  consistent: boolean;
  flakyTestIds: string[];
  inconsistencies: string[];
  environmentIdentity: string | null;
  dependencyVersions: Record<string, string>;
}

export interface QualityGateCheck {
  gateId: string;
  label: string;
  passed: boolean;
  mandatory: boolean;
  evidenceSummary: string;
}

export interface QualityComponentScore {
  component: 'novelty' | 'mutation' | 'traceability' | 'reproducibility' | 'diversity';
  label: string;
  weightPercent: number;
  rawScore: number | null;
  weightedContribution: number | null;
  evaluable: boolean;
  rubricExplanation: string;
}

export interface QualityEvaluationReport {
  schemaVersion: string;
  taskId: string;
  evaluatedAt: string;
  mandatoryGates: QualityGateCheck[];
  mandatoryGatesPassed: boolean;
  failedMandatoryGateIds: string[];
  components: QualityComponentScore[];
  qualityIndex: number | null;
  qualityThreshold: number;
  evaluable: boolean;
  meetsThreshold: boolean;
  certificationEligible: boolean;
  incompleteReasons: string[];
  disclaimer: string;
}

export interface QualityPassport {
  schemaVersion: string;
  passportId: string;
  reportKind?: 'CERTIFICATION_PASSPORT' | 'ASSESSMENT_REPORT';
  status?: 'CERTIFIED' | 'REJECTED' | 'UNVERIFIED' | 'STALE';
  taskId: string;
  taskVersion?: string;
  taskTitle?: string;
  featureDomain?: string;
  repositoryUrl?: string;
  baselineCommitSha: string;
  upstreamLicense?: string | null;
  certificationState: CertificationState;
  nopPassed: boolean;
  oraclePassed: boolean;
  regressionPassed: boolean;
  mutationScore: number | null;
  traceabilityRatio: number | null;
  qualityIndex?: number | null;
  reproducible?: boolean;
  artifactSha256: string | null;
  canonicalDigestSha256?: string | null;
  packageArtifactHashes?: Record<string, string>;
  baselineVerificationRef?: string | null;
  generationRunId?: string | null;
  modelsAndPromptVersions?: Record<string, string>;
  contractSha256?: string | null;
  noveltyEvidenceRef?: string | null;
  diversityScore?: number | null;
  harborVersion?: string;
  nopTrialIds?: string[];
  oracleTrialIds?: string[];
  mutationSummary?: {
    generated: number;
    killed: number;
    survived: number;
    invalid: number;
    equivalent: number;
    unresolved: number;
    timeout: number;
  };
  reproducibilitySummary?: {
    nopTrialsCount: number;
    oracleTrialsCount: number;
    consistent: boolean;
  };
  alternativeImplementationSummary?: AlternativeImplementationReport | null;
  scoringPolicy?: {
    threshold: number;
    weights: Record<string, number>;
  };
  provenance?: EvidenceProvenance;
  issuedAt: string | null;
  rejectionReasons: string[];
  limitations?: string[];
  storedPath?: string;
}

export interface ValidationResult {
  schemaVersion: string;
  validationId: string;
  taskId: string;
  harborVersion: string;
  provenance?: EvidenceProvenance;
  baselineIntegrity: LifecycleState;
  nopReward: number | null;
  nopStatus: LifecycleState;
  oracleReward: number | null;
  oracleStatus: LifecycleState;
  regressionStatus: LifecycleState;
  failureClassification?: FailureClassification;
  nopTrialIds?: string[];
  oracleTrialIds?: string[];
  environmentFailures: string[];
  durationMs: number | null;
  logPath: string | null;
  executedAt: string | null;
}

export interface ValidationStageEvent {
  schemaVersion: string;
  eventId: string;
  validationRunId: string;
  taskId: string;
  stage: ValidationStage;
  status: 'STARTED' | 'COMPLETED' | 'FAILED' | 'SKIPPED' | 'BLOCKED' | 'CANCELLED';
  message: string;
  durationMs: number | null;
  timestamp: string;
}

export interface ValidationRunManifest {
  schemaVersion: string;
  validationRunId: string;
  mode: 'SINGLE_TASK' | 'BATCH';
  provenance: EvidenceProvenance;
  taskIds: string[];
  status: ValidationRunStatus;
  currentTaskId: string | null;
  currentStage: ValidationStage;
  completedStagesByTask: Record<string, ValidationStage[]>;
  resultsByTask: Record<
    string,
    {
      taskId: string;
      status: ValidationRunStatus;
      certificationState: CertificationState;
      officialStatus?: OfficialTaskLifecycleState;
      failureClassification: FailureClassification;
      nopReward: number | null;
      oracleReward: number | null;
      mutationScore: number | null;
      qualityIndex: number | null;
      reproducible: boolean;
      trialIds: string[];
      errorMessage: string | null;
    }
  >;
  concurrency: number;
  timeoutMs: number;
  ownerId: string | null;
  heartbeatAt: string | null;
  cancellationRequested: boolean;
  resumable: boolean;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  errorMessage: string | null;
}

export interface CollectionManifest {
  schemaVersion: string;
  status: 'COMPLETE' | 'INCOMPLETE';
  targetCount: number;
  certifiedCount: number;
  officialValidatedCount?: number;
  officialValidatedTaskIds?: string[];
  officialComplete?: boolean;
  eligibleTaskIds: string[];
  selectedTaskIds: string[];
  repositoryUrl: string;
  baselineCommitSha: string | null;
  baselineVerified: boolean;
  diversityVerified: boolean;
  passportsVerified: boolean;
  packagesVerified: boolean;
  selectedTasks: Array<{
    taskId: string;
    title: string;
    featureDomain: string;
    qualityIndex: number | null;
    mutationScore: number | null;
    passportId: string | null;
    passportDigestSha256: string | null;
    packageSha256: string | null;
    provenance: EvidenceProvenance | null;
  }>;
  excludedTasks: Array<{
    taskId: string;
    title: string;
    certificationState: CertificationState;
    reason: string;
  }>;
  reasons: string[];
  generatedAt: string;
  manifestSha256: string;
}

export interface ImportedEvidenceManifest {
  schemaVersion: string;
  importId: string;
  provenance: 'IMPORTED';
  importedAt: string;
  sourceFormat: 'JSON' | 'ZIP';
  taskId: string;
  baselineCommitSha: string;
  packageSha256: string;
  contractSha256: string;
  harborVersion: string;
  verificationPassed: boolean;
  verificationNotes: string[];
  trials: HarborTrialRecord[];
  mutation: MutationResult | null;
  regressionIntegrity: RegressionIntegrityReport | null;
  reproducibility: ReproducibilityReport | null;
}

export interface TaskArtifact {
  schemaVersion: string;
  taskId: string;
  title: string;
  category: string;
  baselineCommitSha: string;
  contract: StructuredFeatureContract | FeatureContract;
  packageDir: string;
  files: string[];
  runId?: string;
  candidateId?: string;
  lifecycleState?: CandidateLifecycleState;
  generationMode?: GenerationMode;
  baselineVerificationStatus?: BaselineVerificationStatus;
  novelty?: NoveltyEvidence | null;
  behavioralSignature?: BehavioralSignature | null;
  staticValidation?: StaticValidationReport | null;
  testManifest?: TestManifest | null;
  solutionProposal?: SolutionProposal | null;
  artifactManifest?: CandidateArtifactManifest | null;
  validation: ValidationResult | null;
  mutation: MutationResult | null;
  traceability: RequirementTraceability | null;
  regressionIntegrity?: RegressionIntegrityReport | null;
  reproducibility?: ReproducibilityReport | null;
  alternativeImplementation?: AlternativeImplementationReport | null;
  qualityEvaluation?: QualityEvaluationReport | null;
  repairHistory?: RepairRecord[];
  passportPath?: string | null;
  passportStatus?: 'CERTIFIED' | 'ASSESSMENT_ONLY' | 'STALE' | 'NONE';
  validationProvenance?: EvidenceProvenance | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskWithDerivedCertification extends TaskArtifact {
  certificationState: CertificationState;
  officialStatus?: OfficialTaskLifecycleState;
}

export interface PipelineRun {
  schemaVersion: string;
  runId: string;
  phase: 'PHASE_1' | 'PHASE_2' | 'PHASE_3' | 'PHASE_4';
  operation: string;
  status: LifecycleState;
  baselineCommitSha: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  errorMessage: string | null;
}

export interface ActivityEvent {
  schemaVersion: string;
  eventId: string;
  timestamp: string;
  runId: string;
  operation: string;
  component:
    | 'SYSTEM'
    | 'CONFIG'
    | 'ENVIRONMENT'
    | 'REPOSITORY'
    | 'ANALYZER'
    | 'GEMINI'
    | 'EVIDENCE'
    | 'TASKS'
    | 'GENERATION'
    | 'VALIDATION'
    | 'RELEASE'
    | 'SUBMISSION'
    | 'SNAPSHOT';
  severity: ActivitySeverity;
  status: LifecycleState;
  durationMs: number | null;
  message: string;
  errorMessage: string | null;
  metadata?: Record<string, unknown>;
}

export interface RepositoryMetadata {
  schemaVersion: string;
  owner: string;
  name: string;
  fullName: string;
  url: string;
  description: string | null;
  license: string | null;
  defaultBranch: string;
  stars: number;
  forks: number;
  openIssues: number;
  topics: string[];
  retrievedAt: string;
  source: 'GITHUB_API';
}

export interface RepositoryRelease {
  tagName: string;
  name: string | null;
  prerelease: boolean;
  draft: boolean;
  publishedAt: string | null;
  targetCommitish: string;
  htmlUrl: string;
}

export interface RepositoryTreeEntry {
  path: string;
  type: 'blob' | 'tree';
  size: number;
  sha: string;
}

export interface GeminiUsageStats {
  requestsUsed: number;
  requestBudget: number;
  promptTokensUsed: number;
  candidateTokensUsed: number;
  totalTokensUsed: number;
  tokenBudget: number;
}

export interface DiscoveredGeminiModel {
  id: string;
  name: string;
  displayName: string;
  description: string;
  supportedActions: string[];
  supportsGenerateContent: boolean;
  inputTokenLimit: number | null;
  outputTokenLimit: number | null;
  metadataAvailable: boolean;
  liveAccessStatus: 'UNTESTED' | 'ACCESSIBLE' | 'FAILED';
  lastTestedAt: string | null;
  lastErrorCode: string | null;
}

export interface GeminiModelDiscoveryResult {
  schemaVersion: string;
  discoveredAt: string;
  source: 'GEMINI_MODELS_API' | 'STATIC_FALLBACK';
  models: DiscoveredGeminiModel[];
  errorCode: string | null;
  errorMessage: string | null;
}

export interface GeminiConnectionTestResult {
  schemaVersion: string;
  testedAt: string;
  model: string;
  actualModel?: string;
  usedFallback?: boolean;
  probeType?: 'TEXT' | 'STRUCTURED_JSON';
  status: LifecycleState;
  latencyMs: number | null;
  message: string;
  errorCode: string | null;
  usage: GeminiUsageStats;
}

export interface GeminiStructuredTestResult {
  schemaVersion: string;
  testedAt: string;
  requestedModel: string;
  actualModel: string;
  usedFallback: boolean;
  status: LifecycleState;
  latencyMs: number | null;
  ajvValidated: boolean;
  payload: Record<string, unknown> | null;
  message: string;
  errorCode: string | null;
  usage: GeminiUsageStats;
}

export interface GeminiRepositorySummary {
  schemaVersion: string;
  generatedAt: string;
  model: string;
  repositoryFullName: string;
  commitHash: string;
  architectureOverview: string;
  inspectedFacts: Array<{
    fact: string;
    supportingModules: string[];
  }>;
  modelSuggestions: Array<{
    idea: string;
    rationale: string;
    candidateModules: string[];
  }>;
  limitations: string[];
  usage: {
    promptTokens: number | null;
    candidatesTokens: number | null;
    totalTokens: number | null;
  };
}

export interface ApplicationSettings {
  schemaVersion: string;
  geminiModel: string;
  fallbackGeminiModel: string | null;
  maxConcurrentGeminiRequests: number;
  apiRequestBudget: number;
  tokenBudget: number;
  requestTimeoutMs: number;
  maxRetries: number;
  workspacePath: string;
  approvedRepositoryUrl: string;
  validationTimeoutMs?: number;
  harborBuildTimeoutMs?: number;
  mutationBudget?: number;
  mutationScoreThreshold?: number;
  repairBudget?: number;
  reproducibilityCount?: number;
  qualityThreshold?: number;
  maxValidationConcurrency?: number;
  allowAlternativeImplementationCheck?: boolean;
  updatedAt: string;
}

export interface EvidenceArtifactDescriptor {
  id: string;
  label: string;
  category:
    | 'PHASE_1_AVAILABLE'
    | 'PHASE_2_AVAILABLE'
    | 'PHASE_3_AVAILABLE'
    | 'PHASE_4_AVAILABLE'
    | 'FUTURE_PHASE_LOCKED';
  description: string;
  available: boolean;
  formats: Array<'json' | 'csv' | 'zip'>;
  generatedAt: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  unavailableReason: string | null;
  downloadUrl?: string;
}

export interface ReadinessDimensionStatus {
  id: string;
  label: string;
  status: ReadinessStatus;
  detail: string;
  remediationCommand: string | null;
}

export interface ReleaseReadinessReport {
  schemaVersion: string;
  evaluatedAt: string;
  runtimeEnvironment: 'HOSTED_PREVIEW' | 'LOCAL_NODE';
  classifications: string[];
  overallStatus: ReadinessStatus;
  sourceBuildReady: boolean;
  lockfilePresent: boolean;
  secretScanPassed: boolean;
  geminiReady: boolean;
  baselineVerified: boolean;
  dockerReady: boolean;
  harborReady: boolean;
  generatedTaskCount: number;
  officialValidatedCount: number;
  certifiedCount: number;
  targetCollectionCount: number;
  collectionComplete: boolean;
  submissionReady: boolean;
  dimensions: ReadinessDimensionStatus[];
  blockers: string[];
  remediationCommands: string[];
}

export interface WorkspaceSnapshotManifest {
  schemaVersion: string;
  snapshotId: string;
  createdAt: string;
  appVersion: string;
  repositoryUrl: string;
  baselineCommitSha: string | null;
  includedDirectories: string[];
  excludedPatterns: string[];
  fileCount: number;
  files: Array<{
    path: string;
    sizeBytes: number;
    sha256: string;
  }>;
  manifestSha256: string;
}

export interface SubmissionCheckReport {
  schemaVersion: string;
  checkedAt: string;
  submissionReady: boolean;
  officialCollectionReady: boolean;
  internalCertifiedCollectionReady: boolean;
  overallStatus: ReadinessStatus;
  secretScanClean: boolean;
  secretFindings: string[];
  requiredTaskCount: number;
  generatedTaskCount: number;
  officialValidatedCount: number;
  certifiedCount: number;
  checks: ReadinessDimensionStatus[];
  blockers: string[];
  missingEvidence: string[];
}

export interface SubmissionManifest {
  schemaVersion: string;
  exportedAt: string;
  exportStatus: 'COMPLETE_COLLECTION' | 'INCOMPLETE_COLLECTION_SOURCE_BUNDLE';
  appName: string;
  appVersion: string;
  repositoryUrl: string;
  baselineRelease: string | null;
  baselineCommitSha: string | null;
  baselineVerified: boolean;
  harborVersion: string;
  requiredTaskCount: number;
  officialValidatedCount: number;
  certifiedCount: number;
  exportedTaskIds: string[];
  reportPaths: string[];
  evidencePaths: string[];
  checksumsFile: string;
  limitations: string[];
}

export interface HarborRewardComputation {
  validExecution: boolean;
  reward: number | null;
  classification: 'PASS_ALL' | 'PARTIAL_FEATURE' | 'REGRESSION_FAILURE' | 'INFRA_ERROR' | 'INVALID';
  passedFeatureCount: number;
  totalFeatureCount: number;
  passedRegressionCount: number;
  failedRegressionCount: number;
  reason: string;
}

export interface ApiResponse<T> {
  ok: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
  timestamp: string;
}
