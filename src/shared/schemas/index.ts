import Ajv, { type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import type {
  ActivityEvent,
  AlternativeImplementationReport,
  ApplicationSettings,
  BaselineManifest,
  BehavioralSignature,
  CandidateArtifactManifest,
  CandidateRecord,
  CollectionManifest,
  DiversityMatrix,
  EnvironmentDiagnostics,
  FeatureContract,
  GeminiModelDiscoveryResult,
  GeminiRepositorySummary,
  GeminiStructuredTestResult,
  GenerationConfig,
  GenerationRunManifest,
  HarborCompatibilityReport,
  HarborTrialRecord,
  ImportedEvidenceManifest,
  MutationResult,
  NoveltyEvidence,
  PipelineRun,
  QualityEvaluationReport,
  QualityPassport,
  ReadinessDimensionStatus,
  RegressionIntegrityReport,
  ReleaseReadinessReport,
  RepairRecord,
  RepositoryAnalysis,
  RepositoryConfig,
  RepositoryContextBundle,
  RepositorySymbol,
  ReproducibilityReport,
  RequirementTraceability,
  SolutionProposal,
  StaticValidationReport,
  StructuredFeatureContract,
  SubmissionCheckReport,
  SubmissionManifest,
  TaskArtifact,
  TestManifest,
  ValidationResult,
  ValidationRunManifest,
  WorkspaceSnapshotManifest,
} from '../types/index.ts';

const ajv = new Ajv({
  allErrors: true,
  strict: false,
});
addFormats(ajv);

const lifecycleStateSchema = {
  type: 'string',
  enum: ['NOT_RUN', 'RUNNING', 'PASSED', 'FAILED', 'BLOCKED', 'CANCELLED'],
};

const provenanceSchema = {
  type: 'string',
  enum: ['LOCAL_EXECUTION', 'IMPORTED'],
};

const validationStageSchema = {
  type: 'string',
  enum: [
    'VALIDATION_PREFLIGHT',
    'BASELINE_INTEGRITY',
    'HARBOR_COMPATIBILITY',
    'PACKAGE_INTEGRITY',
    'PATCH_APPLICABILITY',
    'TEST_COLLECTION',
    'ENVIRONMENT_BUILD',
    'NOP_EXECUTION',
    'NOP_RESULT_ANALYSIS',
    'ORACLE_EXECUTION',
    'ORACLE_RESULT_ANALYSIS',
    'REGRESSION_INTEGRITY',
    'MUTATION_GENERATION',
    'MUTATION_EXECUTION',
    'ALTERNATIVE_IMPLEMENTATION_CHECK',
    'REPRODUCIBILITY_CHECK',
    'QUALITY_EVALUATION',
    'PASSPORT_GENERATION',
    'CERTIFICATION_DECISION',
  ],
};

const failureClassificationSchema = {
  type: 'string',
  enum: [
    'NONE',
    'ENVIRONMENT_CONFIGURATION',
    'PATCH_APPLICABILITY',
    'INCORRECT_REFERENCE_IMPLEMENTATION',
    'AMBIGUOUS_FEATURE_SPECIFICATION',
    'INVALID_GENERATED_TEST',
    'MISSING_REQUIREMENT_COVERAGE',
    'WEAK_MUTATION_DETECTION',
    'UPSTREAM_FEATURE_OVERLAP',
    'DUPLICATE_BEHAVIOR',
    'INFRA_ERROR',
    'REGRESSION_FAILURE',
  ],
};

const candidateLifecycleStateSchema = {
  type: 'string',
  enum: [
    'DISCOVERED',
    'NOVELTY_REJECTED',
    'DIVERSITY_REJECTED',
    'CONTRACT_REJECTED',
    'GENERATING',
    'STATIC_VALIDATION_FAILED',
    'DRAFT_UNVERIFIED_BASELINE',
    'PACKAGED_UNVALIDATED',
    'AWAITING_HARBOR_VALIDATION',
    'GENERATION_FAILED',
    'CANCELLED',
  ],
};

const pipelineStageSchema = {
  type: 'string',
  enum: [
    'PRE_FLIGHT',
    'BASELINE_CONTEXT',
    'FEATURE_DISCOVERY',
    'NOVELTY_SCREENING',
    'DIVERSITY_SCREENING',
    'CONTRACT_GENERATION',
    'CONTRACT_REVIEW',
    'TEST_GENERATION',
    'SOLUTION_GENERATION',
    'TRACEABILITY_REVIEW',
    'PATCH_CONSTRUCTION',
    'PACKAGE_BUILD',
    'STATIC_VALIDATION',
    'CANDIDATE_REGISTRATION',
    'GENERATION_COMPLETE',
  ],
};

const commitHashOrNullSchema = {
  anyOf: [
    { type: 'null' },
    { type: 'string', pattern: '^[0-9a-fA-F]{40}$' },
  ],
};

export const repositoryConfigSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'owner',
    'name',
    'url',
    'cloneUrl',
    'defaultBranch',
    'expectedTestRunner',
    'selectedReleaseTag',
    'pinnedCommitSha',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string', minLength: 1 },
    owner: { type: 'string', const: 'pallets' },
    name: { type: 'string', const: 'click' },
    url: { type: 'string', const: 'https://github.com/pallets/click' },
    cloneUrl: { type: 'string', const: 'https://github.com/pallets/click.git' },
    defaultBranch: { type: 'string', minLength: 1 },
    expectedTestRunner: { type: 'string', const: 'pytest' },
    selectedReleaseTag: { anyOf: [{ type: 'null' }, { type: 'string', minLength: 1 }] },
    pinnedCommitSha: commitHashOrNullSchema,
  },
} as const;

export const baselineManifestSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'repositoryOwner',
    'repositoryName',
    'repositoryUrl',
    'commitHash',
    'selectedRelease',
    'releaseResolutionMethod',
    'license',
    'acquisitionMode',
    'verificationStatus',
    'workingTreeClean',
    'localClonePath',
    'testResult',
    'evidenceReferences',
    'acquiredAt',
    'verifiedAt',
    'limitations',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string', minLength: 1 },
    repositoryOwner: { type: 'string', const: 'pallets' },
    repositoryName: { type: 'string', const: 'click' },
    repositoryUrl: { type: 'string', const: 'https://github.com/pallets/click' },
    commitHash: commitHashOrNullSchema,
    selectedRelease: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    releaseResolutionMethod: {
      anyOf: [
        { type: 'null' },
        { type: 'string', enum: ['ANNOTATED_TAG', 'LIGHTWEIGHT_TAG', 'COMMIT_SHA', 'DEFAULT_BRANCH'] },
      ],
    },
    license: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    acquisitionMode: {
      type: 'string',
      enum: ['UNINITIALIZED', 'REMOTE_INSPECTION_ONLY', 'LOCAL_GIT_CLONE'],
    },
    verificationStatus: {
      type: 'string',
      enum: [
        'UNINITIALIZED',
        'REMOTE_INSPECTION_ONLY',
        'CLONED_UNVERIFIED',
        'VERIFIED',
        'FAILED',
        'BLOCKED',
      ],
    },
    workingTreeClean: { anyOf: [{ type: 'null' }, { type: 'boolean' }] },
    localClonePath: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    testResult: {
      type: 'object',
      required: [
        'status',
        'runner',
        'exitCode',
        'passedCount',
        'failedCount',
        'skippedCount',
        'durationMs',
        'logPath',
        'command',
        'errorMessage',
      ],
      additionalProperties: false,
      properties: {
        status: lifecycleStateSchema,
        runner: { type: 'string' },
        exitCode: { anyOf: [{ type: 'null' }, { type: 'integer' }] },
        passedCount: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 0 }] },
        failedCount: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 0 }] },
        skippedCount: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 0 }] },
        durationMs: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0 }] },
        logPath: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        command: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        errorMessage: { anyOf: [{ type: 'null' }, { type: 'string' }] },
      },
    },
    evidenceReferences: { type: 'array', items: { type: 'string' } },
    acquiredAt: { anyOf: [{ type: 'null' }, { type: 'string', format: 'date-time' }] },
    verifiedAt: { anyOf: [{ type: 'null' }, { type: 'string', format: 'date-time' }] },
    limitations: { type: 'array', items: { type: 'string' } },
    collectedTestIds: { type: 'array', items: { type: 'string' } },
    testCollectionCount: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 0 }] },
    platformSkips: { type: 'array', items: { type: 'string' } },
    sourceFileHashes: { type: 'object', additionalProperties: { type: 'string' } },
    regressionFileHashes: { type: 'object', additionalProperties: { type: 'string' } },
    dependencyInstallStatus: lifecycleStateSchema,
  },
} as const;

const toolCapabilitySchema = {
  type: 'object',
  required: ['available', 'version', 'executablePath', 'meetsRequirement', 'requirementNote', 'error'],
  additionalProperties: false,
  properties: {
    available: { type: 'boolean' },
    version: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    executablePath: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    meetsRequirement: { type: 'boolean' },
    requirementNote: { type: 'string' },
    error: { anyOf: [{ type: 'null' }, { type: 'string' }] },
  },
} as const;

export const environmentDiagnosticsSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'checkedAt',
    'runtimeEnvironment',
    'localExecutionAllowed',
    'localExecutionPolicyReason',
    'nodeVersion',
    'platform',
    'workspacePath',
    'workspaceWritable',
    'geminiConfigured',
    'geminiModel',
    'githubTokenConfigured',
    'git',
    'python',
    'pytest',
    'docker',
    'harbor',
    'blockers',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    checkedAt: { type: 'string', format: 'date-time' },
    runtimeEnvironment: { type: 'string', enum: ['HOSTED_PREVIEW', 'LOCAL_NODE'] },
    localExecutionAllowed: { type: 'boolean' },
    localExecutionPolicyReason: { type: 'string' },
    nodeVersion: { type: 'string' },
    platform: { type: 'string' },
    workspacePath: { type: 'string' },
    workspaceWritable: { type: 'boolean' },
    geminiConfigured: { type: 'boolean' },
    geminiModel: { type: 'string' },
    githubTokenConfigured: { type: 'boolean' },
    git: toolCapabilitySchema,
    python: toolCapabilitySchema,
    pip: toolCapabilitySchema,
    pytest: toolCapabilitySchema,
    docker: {
      ...toolCapabilitySchema,
      required: [...toolCapabilitySchema.required, 'daemonConnected'],
      properties: {
        ...toolCapabilitySchema.properties,
        daemonConnected: { type: 'boolean' },
      },
    },
    harbor: toolCapabilitySchema,
    diskSpace: {
      type: 'object',
      required: ['available', 'freeBytes', 'requiredBytes', 'meetsRequirement', 'error'],
      additionalProperties: false,
      properties: {
        available: { type: 'boolean' },
        freeBytes: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0 }] },
        requiredBytes: { type: 'number', minimum: 0 },
        meetsRequirement: { type: 'boolean' },
        error: { anyOf: [{ type: 'null' }, { type: 'string' }] },
      },
    },
    repoDeps: toolCapabilitySchema,
    checks: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'label', 'category', 'installed', 'operational', 'version', 'detail', 'remediationCommand'],
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
          category: { type: 'string', enum: ['RUNTIME', 'TOOLCHAIN', 'CONTAINER', 'STORAGE', 'CREDENTIALS'] },
          installed: { type: 'boolean' },
          operational: { type: 'boolean' },
          version: { anyOf: [{ type: 'null' }, { type: 'string' }] },
          detail: { type: 'string' },
          remediationCommand: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        },
      },
    },
    overallReady: { type: 'boolean' },
    blockedReason: { anyOf: [{ type: 'null' }, { type: 'string', enum: ['BLOCKED_ENVIRONMENT'] }] },
    blockers: { type: 'array', items: { type: 'string' } },
  },
} as const;

export const repositorySymbolSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'name',
    'qualifiedName',
    'kind',
    'modulePath',
    'lineStart',
    'lineEnd',
    'signature',
    'docstring',
    'isPublic',
    'parentClass',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    name: { type: 'string', minLength: 1 },
    qualifiedName: { type: 'string', minLength: 1 },
    kind: { type: 'string', enum: ['class', 'function', 'method'] },
    modulePath: { type: 'string', minLength: 1 },
    lineStart: { type: 'integer', minimum: 1 },
    lineEnd: { type: 'integer', minimum: 1 },
    signature: { type: 'string' },
    docstring: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    isPublic: { type: 'boolean' },
    parentClass: { anyOf: [{ type: 'null' }, { type: 'string' }] },
  },
} as const;

export const repositoryAnalysisSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'repositoryFullName',
    'commitHash',
    'analyzerVersion',
    'analysisMode',
    'sourceMode',
    'analyzedAt',
    'totalFiles',
    'sourceFiles',
    'testFiles',
    'documentationFiles',
    'buildConfigFiles',
    'dependencies',
    'modules',
    'symbols',
    'discoveredTestIdentifiers',
    'fileHashes',
    'limitations',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    repositoryFullName: { type: 'string', const: 'pallets/click' },
    commitHash: { type: 'string', pattern: '^[0-9a-fA-F]{40}$' },
    analyzerVersion: { type: 'string' },
    analysisMode: { type: 'string', enum: ['PYTHON_AST', 'PARTIAL_TREE_ONLY'] },
    sourceMode: { type: 'string', enum: ['UNINITIALIZED', 'REMOTE_INSPECTION_ONLY', 'LOCAL_GIT_CLONE'] },
    analyzedAt: { type: 'string', format: 'date-time' },
    totalFiles: { type: 'integer', minimum: 0 },
    sourceFiles: { type: 'array', items: { type: 'string' } },
    testFiles: { type: 'array', items: { type: 'string' } },
    documentationFiles: { type: 'array', items: { type: 'string' } },
    buildConfigFiles: { type: 'array', items: { type: 'string' } },
    dependencies: { type: 'array', items: { type: 'string' } },
    modules: {
      type: 'array',
      items: {
        type: 'object',
        required: ['path', 'category', 'sha256', 'sizeBytes', 'imports', 'internalDependencies', 'symbolCount', 'testIdentifiers'],
        additionalProperties: false,
        properties: {
          path: { type: 'string' },
          category: { type: 'string', enum: ['source', 'test', 'docs', 'config', 'other'] },
          sha256: { anyOf: [{ type: 'null' }, { type: 'string' }] },
          sizeBytes: { type: 'integer', minimum: 0 },
          imports: { type: 'array', items: { type: 'string' } },
          internalDependencies: { type: 'array', items: { type: 'string' } },
          symbolCount: { type: 'integer', minimum: 0 },
          testIdentifiers: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    symbols: { type: 'array', items: repositorySymbolSchema },
    discoveredTestIdentifiers: { type: 'array', items: { type: 'string' } },
    fileHashes: { type: 'object', additionalProperties: { type: 'string' } },
    limitations: { type: 'array', items: { type: 'string' } },
  },
} as const;

export const generationConfigSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'targetTaskCount',
    'featureDevelopmentOnly',
    'aiModel',
    'maxCandidateAttempts',
    'maxRepairAttempts',
    'apiRequestBudget',
    'tokenBudget',
    'randomSeed',
    'diversityThreshold',
    'mutationScoreThreshold',
    'updatedAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    targetTaskCount: { type: 'integer', minimum: 1, maximum: 25 },
    featureDevelopmentOnly: { type: 'boolean', const: true },
    aiModel: { type: 'string', minLength: 1, maxLength: 100 },
    fallbackModel: { anyOf: [{ type: 'null' }, { type: 'string', minLength: 1, maxLength: 100 }] },
    generationMode: { type: 'string', enum: ['LOCAL_VERIFIED', 'HOSTED_PREVIEW_DRAFT'] },
    maxCandidateAttempts: { type: 'integer', minimum: 1, maximum: 100 },
    maxRepairAttempts: { type: 'integer', minimum: 0, maximum: 10 },
    maxConcurrentGeminiRequests: { type: 'integer', minimum: 1, maximum: 6 },
    apiRequestBudget: { type: 'integer', minimum: 1, maximum: 5000 },
    tokenBudget: { type: 'integer', minimum: 1000, maximum: 50000000 },
    randomSeed: { type: 'integer', minimum: 0, maximum: 2147483647 },
    diversityThreshold: { type: 'number', minimum: 0, maximum: 1 },
    mutationScoreThreshold: { type: 'number', minimum: 0, maximum: 1 },
    mutationBudget: { type: 'integer', minimum: 1, maximum: 30 },
    reproducibilityCount: { type: 'integer', minimum: 1, maximum: 10 },
    qualityThreshold: { type: 'number', minimum: 0, maximum: 100 },
    validationTimeoutMs: { type: 'integer', minimum: 10000, maximum: 3600000 },
    maxValidationConcurrency: { type: 'integer', minimum: 1, maximum: 4 },
    allowAlternativeImplementationCheck: { type: 'boolean' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const behavioralSignatureSchema = {
  type: 'object',
  required: [
    'behavioralDomain',
    'affectedModules',
    'affectedPublicApis',
    'userVisibleOperation',
    'inputConditions',
    'stateTransitions',
    'expectedOutputs',
    'interactionConstraints',
    'acceptanceCategories',
  ],
  additionalProperties: false,
  properties: {
    behavioralDomain: { type: 'string', minLength: 1 },
    affectedModules: { type: 'array', items: { type: 'string' } },
    affectedPublicApis: { type: 'array', items: { type: 'string' } },
    userVisibleOperation: { type: 'string', minLength: 1 },
    inputConditions: { type: 'array', items: { type: 'string' } },
    stateTransitions: { type: 'array', items: { type: 'string' } },
    expectedOutputs: { type: 'array', items: { type: 'string' } },
    interactionConstraints: { type: 'array', items: { type: 'string' } },
    acceptanceCategories: { type: 'array', items: { type: 'string' } },
  },
} as const;

export const featureContractSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'contractId',
    'repositoryFullName',
    'baselineCommitSha',
    'title',
    'summary',
    'category',
    'targetModules',
    'publicApiChanges',
    'acceptanceCriteria',
    'nonGoals',
    'noveltyEvidence',
    'createdAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    contractId: { type: 'string', minLength: 1 },
    repositoryFullName: { type: 'string', const: 'pallets/click' },
    baselineCommitSha: { type: 'string', pattern: '^[0-9a-fA-F]{40}$' },
    title: { type: 'string', minLength: 1 },
    summary: { type: 'string', minLength: 1 },
    category: { type: 'string', minLength: 1 },
    targetModules: { type: 'array', items: { type: 'string' } },
    publicApiChanges: { type: 'array', items: { type: 'string' } },
    acceptanceCriteria: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'description', 'verificationTarget'],
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          description: { type: 'string' },
          verificationTarget: { type: 'string' },
        },
      },
    },
    nonGoals: { type: 'array', items: { type: 'string' } },
    noveltyEvidence: {
      type: 'object',
      required: ['checkedModules', 'checkedTests', 'duplicateRiskScore'],
      additionalProperties: false,
      properties: {
        checkedModules: { type: 'array', items: { type: 'string' } },
        checkedTests: { type: 'array', items: { type: 'string' } },
        duplicateRiskScore: { type: 'number', minimum: 0, maximum: 1 },
      },
    },
    createdAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const structuredFeatureContractSchema = {
  type: 'object',
  required: [
    ...featureContractSchema.required,
    'taskId',
    'repositoryUrl',
    'featureDomain',
    'problemDescription',
    'existingBehavior',
    'proposedBehavior',
    'publicApiExpectations',
    'functionalRequirements',
    'edgeCases',
    'negativeCases',
    'backwardCompatibility',
    'outOfScope',
    'sourceReferences',
    'noveltyEvidenceRef',
    'behavioralSignature',
    'contractSha256',
    'frozenAt',
    'reviewSummary',
  ],
  additionalProperties: false,
  properties: {
    ...featureContractSchema.properties,
    taskId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{2,64}$' },
    repositoryUrl: { type: 'string', const: 'https://github.com/pallets/click' },
    featureDomain: { type: 'string', minLength: 1 },
    problemDescription: { type: 'string', minLength: 1 },
    existingBehavior: { type: 'string', minLength: 1 },
    proposedBehavior: { type: 'string', minLength: 1 },
    publicApiExpectations: { type: 'array', minItems: 1, items: { type: 'string' } },
    functionalRequirements: {
      type: 'array',
      minItems: 2,
      items: {
        type: 'object',
        required: ['id', 'description', 'priority', 'observableOutcome'],
        additionalProperties: false,
        properties: {
          id: { type: 'string', pattern: '^REQ-\\d{3}$' },
          description: { type: 'string', minLength: 1 },
          priority: { type: 'string', enum: ['MUST', 'SHOULD'] },
          observableOutcome: { type: 'string', minLength: 1 },
        },
      },
    },
    edgeCases: { type: 'array', minItems: 1, items: { type: 'string' } },
    negativeCases: { type: 'array', minItems: 1, items: { type: 'string' } },
    backwardCompatibility: { type: 'array', minItems: 1, items: { type: 'string' } },
    outOfScope: { type: 'array', items: { type: 'string' } },
    sourceReferences: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['sourceRefId', 'path', 'sha256', 'rationale'],
        additionalProperties: false,
        properties: {
          sourceRefId: { type: 'string', minLength: 1 },
          path: { type: 'string', minLength: 1 },
          sha256: { type: 'string', minLength: 1 },
          rationale: { type: 'string', minLength: 1 },
        },
      },
    },
    noveltyEvidenceRef: { type: 'string', minLength: 1 },
    behavioralSignature: behavioralSignatureSchema,
    contractSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
    frozenAt: { type: 'string', format: 'date-time' },
    reviewSummary: {
      type: 'object',
      required: ['reviewedByRole', 'issuesFound', 'refinementsApplied', 'verdict'],
      additionalProperties: false,
      properties: {
        reviewedByRole: { type: 'string', const: 'RequirementCritic' },
        issuesFound: { type: 'integer', minimum: 0 },
        refinementsApplied: { type: 'array', items: { type: 'string' } },
        verdict: { type: 'string', enum: ['APPROVED', 'REFINED_AND_APPROVED', 'REJECTED'] },
      },
    },
  },
} as const;

export const repositoryContextBundleSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'bundleId',
    'domainId',
    'domainLabel',
    'repositoryFullName',
    'baselineCommitSha',
    'contextSha256',
    'relevantModules',
    'relevantSymbols',
    'sourceExcerpts',
    'existingTests',
    'documentationExcerpts',
    'sourceFileHashes',
    'totalEstimatedBytes',
    'limitations',
    'createdAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    bundleId: { type: 'string', minLength: 1 },
    domainId: { type: 'string', minLength: 1 },
    domainLabel: { type: 'string', minLength: 1 },
    repositoryFullName: { type: 'string', const: 'pallets/click' },
    baselineCommitSha: { type: 'string', pattern: '^[0-9a-fA-F]{40}$' },
    contextSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
    relevantModules: { type: 'array', items: { type: 'string' } },
    relevantSymbols: {
      type: 'array',
      items: {
        type: 'object',
        required: ['modulePath', 'qualifiedName', 'kind', 'signature', 'lineStart', 'lineEnd'],
        additionalProperties: false,
        properties: {
          modulePath: { type: 'string' },
          qualifiedName: { type: 'string' },
          kind: { type: 'string', enum: ['class', 'function', 'method'] },
          signature: { type: 'string' },
          lineStart: { type: 'integer', minimum: 1 },
          lineEnd: { type: 'integer', minimum: 1 },
        },
      },
    },
    sourceExcerpts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['sourceRefId', 'path', 'category', 'sha256', 'lineStart', 'lineEnd', 'truncated', 'excerpt'],
        additionalProperties: false,
        properties: {
          sourceRefId: { type: 'string' },
          path: { type: 'string' },
          category: { type: 'string', enum: ['source', 'test', 'docs', 'config'] },
          sha256: { type: 'string' },
          lineStart: { type: 'integer', minimum: 1 },
          lineEnd: { type: 'integer', minimum: 1 },
          truncated: { type: 'boolean' },
          excerpt: { type: 'string' },
        },
      },
    },
    existingTests: {
      type: 'array',
      items: {
        type: 'object',
        required: ['path', 'testIdentifiers', 'excerpt', 'sha256'],
        additionalProperties: false,
        properties: {
          path: { type: 'string' },
          testIdentifiers: { type: 'array', items: { type: 'string' } },
          excerpt: { type: 'string' },
          sha256: { type: 'string' },
        },
      },
    },
    documentationExcerpts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['sourceRefId', 'path', 'category', 'sha256', 'lineStart', 'lineEnd', 'truncated', 'excerpt'],
        additionalProperties: false,
        properties: {
          sourceRefId: { type: 'string' },
          path: { type: 'string' },
          category: { type: 'string', enum: ['source', 'test', 'docs', 'config'] },
          sha256: { type: 'string' },
          lineStart: { type: 'integer', minimum: 1 },
          lineEnd: { type: 'integer', minimum: 1 },
          truncated: { type: 'boolean' },
          excerpt: { type: 'string' },
        },
      },
    },
    sourceFileHashes: { type: 'object', additionalProperties: { type: 'string' } },
    totalEstimatedBytes: { type: 'integer', minimum: 0 },
    limitations: { type: 'array', items: { type: 'string' } },
    createdAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const noveltyEvidenceSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'candidateId',
    'proposedTitle',
    'featureDomain',
    'baselineCommitSha',
    'upstreamCommitSha',
    'outcome',
    'duplicateRiskScore',
    'searchedFiles',
    'searchTerms',
    'sourceReferences',
    'matches',
    'aiSemanticAssessment',
    'rationale',
    'limitations',
    'checkedAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    candidateId: { type: 'string', minLength: 1 },
    proposedTitle: { type: 'string', minLength: 1 },
    featureDomain: { type: 'string', minLength: 1 },
    baselineCommitSha: { type: 'string', pattern: '^[0-9a-fA-F]{40}$' },
    upstreamCommitSha: commitHashOrNullSchema,
    outcome: {
      type: 'string',
      enum: ['NO_MATCH_FOUND', 'POSSIBLE_OVERLAP', 'EXISTING_FEATURE', 'INSUFFICIENT_EVIDENCE'],
    },
    duplicateRiskScore: { type: 'number', minimum: 0, maximum: 1 },
    searchedFiles: { type: 'array', items: { type: 'string' } },
    searchTerms: { type: 'array', items: { type: 'string' } },
    sourceReferences: { type: 'array', items: { type: 'string' } },
    matches: {
      type: 'array',
      items: {
        type: 'object',
        required: ['source', 'location', 'snippet', 'similarityScore', 'assessment'],
        additionalProperties: false,
        properties: {
          source: {
            type: 'string',
            enum: [
              'BASELINE_SOURCE',
              'BASELINE_TESTS',
              'BASELINE_DOCS',
              'UPSTREAM_SOURCE',
              'UPSTREAM_CHANGELOG',
              'GITHUB_ISSUES_PRS',
              'PRIOR_ACCEPTED_TASKS',
            ],
          },
          location: { type: 'string' },
          snippet: { type: 'string' },
          similarityScore: { type: 'number', minimum: 0, maximum: 1 },
          assessment: { type: 'string' },
        },
      },
    },
    aiSemanticAssessment: {
      type: 'object',
      required: ['invoked', 'model', 'summary', 'overlapsExistingBehavior'],
      additionalProperties: false,
      properties: {
        invoked: { type: 'boolean' },
        model: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        summary: { type: 'string' },
        overlapsExistingBehavior: { type: 'boolean' },
      },
    },
    rationale: { type: 'string' },
    limitations: { type: 'array', items: { type: 'string' } },
    checkedAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const diversityMatrixSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'runId',
    'diversityThreshold',
    'acceptedCandidateIds',
    'rejectedCandidateIds',
    'decisions',
    'pairwiseComparisons',
    'generatedAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    runId: { type: 'string', minLength: 1 },
    diversityThreshold: { type: 'number', minimum: 0, maximum: 1 },
    acceptedCandidateIds: { type: 'array', items: { type: 'string' } },
    rejectedCandidateIds: { type: 'array', items: { type: 'string' } },
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        required: [
          'candidateId',
          'title',
          'domain',
          'decision',
          'maxSimilarityToAccepted',
          'mostSimilarCandidateId',
          'reason',
        ],
        additionalProperties: false,
        properties: {
          candidateId: { type: 'string' },
          title: { type: 'string' },
          domain: { type: 'string' },
          decision: { type: 'string', enum: ['ACCEPTED', 'REJECTED'] },
          maxSimilarityToAccepted: { type: 'number', minimum: 0, maximum: 1 },
          mostSimilarCandidateId: { anyOf: [{ type: 'null' }, { type: 'string' }] },
          reason: { type: 'string' },
        },
      },
    },
    pairwiseComparisons: {
      type: 'array',
      items: {
        type: 'object',
        required: [
          'candidateA',
          'candidateB',
          'signatureOverlapScore',
          'lexicalSimilarityScore',
          'apiModuleOverlapScore',
          'behavioralRuleOverlapScore',
          'compositeSimilarityScore',
          'sameDomain',
          'flaggedTooSimilar',
          'rationale',
        ],
        additionalProperties: false,
        properties: {
          candidateA: { type: 'string' },
          candidateB: { type: 'string' },
          signatureOverlapScore: { type: 'number', minimum: 0, maximum: 1 },
          lexicalSimilarityScore: { type: 'number', minimum: 0, maximum: 1 },
          apiModuleOverlapScore: { type: 'number', minimum: 0, maximum: 1 },
          behavioralRuleOverlapScore: { type: 'number', minimum: 0, maximum: 1 },
          compositeSimilarityScore: { type: 'number', minimum: 0, maximum: 1 },
          sameDomain: { type: 'boolean' },
          flaggedTooSimilar: { type: 'boolean' },
          rationale: { type: 'string' },
        },
      },
    },
    generatedAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const testManifestSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'taskId',
    'contractId',
    'contractSha256',
    'testFilePath',
    'testFileSha256',
    'testCases',
    'failToPassIds',
    'passToPassIds',
    'baselineCollectionMode',
    'pythonAstValid',
    'pythonAstError',
    'generatedAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    taskId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{2,64}$' },
    contractId: { type: 'string' },
    contractSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
    testFilePath: { type: 'string' },
    testFileSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
    testCases: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['nodeId', 'testName', 'requirementIds', 'kind', 'description'],
        additionalProperties: false,
        properties: {
          nodeId: { type: 'string', minLength: 1 },
          testName: { type: 'string', minLength: 1 },
          requirementIds: { type: 'array', minItems: 1, items: { type: 'string' } },
          kind: { type: 'string', enum: ['positive', 'negative', 'boundary', 'compatibility'] },
          description: { type: 'string' },
        },
      },
    },
    failToPassIds: { type: 'array', minItems: 1, items: { type: 'string' } },
    passToPassIds: { type: 'array', minItems: 1, items: { type: 'string' } },
    baselineCollectionMode: {
      type: 'string',
      enum: ['AST_STATIC_PRELIMINARY', 'LOCAL_PYTEST_RECONCILED'],
    },
    pythonAstValid: { anyOf: [{ type: 'null' }, { type: 'boolean' }] },
    pythonAstError: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    generatedAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const solutionProposalSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'taskId',
    'contractId',
    'contractSha256',
    'edits',
    'patchPath',
    'patchSha256',
    'patchBytes',
    'patchApplicability',
    'patchCheckError',
    'limitations',
    'generatedAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    taskId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{2,64}$' },
    contractId: { type: 'string' },
    contractSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
    edits: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: [
          'path',
          'expectedOriginalSha256',
          'actualOriginalSha256',
          'updatedContent',
          'updatedSha256',
          'relatedRequirementIds',
          'changeExplanation',
        ],
        additionalProperties: false,
        properties: {
          path: { type: 'string', minLength: 1 },
          expectedOriginalSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
          actualOriginalSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
          updatedContent: { type: 'string' },
          updatedSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
          relatedRequirementIds: { type: 'array', minItems: 1, items: { type: 'string' } },
          changeExplanation: { type: 'string', minLength: 1 },
        },
      },
    },
    patchPath: { type: 'string' },
    patchSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
    patchBytes: { type: 'integer', minimum: 1 },
    patchApplicability: { type: 'string', enum: ['UNVERIFIED', 'APPLICABLE', 'CONFLICT'] },
    patchCheckError: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    limitations: { type: 'array', items: { type: 'string' } },
    generatedAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const staticValidationReportSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'taskId',
    'baselineCommitSha',
    'overallStatus',
    'checks',
    'blockingFailures',
    'notPerformedChecks',
    'pythonAstChecked',
    'patchApplyChecked',
    'harborRuntimeChecked',
    'validatedAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    taskId: { type: 'string' },
    baselineCommitSha: { type: 'string', pattern: '^[0-9a-fA-F]{40}$' },
    overallStatus: { type: 'string', enum: ['PASSED', 'FAILED'] },
    checks: {
      type: 'array',
      items: {
        type: 'object',
        required: ['checkId', 'label', 'status', 'severity', 'details'],
        additionalProperties: false,
        properties: {
          checkId: { type: 'string' },
          label: { type: 'string' },
          status: { type: 'string', enum: ['PASSED', 'FAILED', 'NOT_PERFORMED'] },
          severity: { type: 'string', enum: ['BLOCKING', 'INFO'] },
          details: { type: 'string' },
        },
      },
    },
    blockingFailures: { type: 'array', items: { type: 'string' } },
    notPerformedChecks: { type: 'array', items: { type: 'string' } },
    pythonAstChecked: { type: 'boolean' },
    patchApplyChecked: { type: 'boolean' },
    harborRuntimeChecked: { type: 'boolean' },
    validatedAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const candidateArtifactManifestSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'runId',
    'candidateId',
    'taskId',
    'lifecycleState',
    'baselineVerificationStatus',
    'contractSha256',
    'contextSha256',
    'packageDir',
    'packageFiles',
    'packageSha256',
    'createdAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    runId: { type: 'string' },
    candidateId: { type: 'string' },
    taskId: { type: 'string' },
    lifecycleState: candidateLifecycleStateSchema,
    baselineVerificationStatus: {
      type: 'string',
      enum: ['UNINITIALIZED', 'REMOTE_INSPECTION_ONLY', 'CLONED_UNVERIFIED', 'VERIFIED', 'FAILED', 'BLOCKED'],
    },
    contractSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
    contextSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
    packageDir: { type: 'string' },
    packageFiles: {
      type: 'array',
      items: {
        type: 'object',
        required: ['relativePath', 'sha256', 'sizeBytes', 'audience'],
        additionalProperties: false,
        properties: {
          relativePath: { type: 'string' },
          sha256: { type: 'string' },
          sizeBytes: { type: 'integer', minimum: 0 },
          audience: { type: 'string', enum: ['AGENT_FACING', 'EVALUATOR_ONLY'] },
        },
      },
    },
    packageSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
    createdAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const candidateRecordSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'runId',
    'candidateId',
    'taskId',
    'title',
    'featureDomain',
    'lifecycleState',
    'repairAttempts',
    'rejectionReason',
    'gateOutcomes',
    'artifactPaths',
    'updatedAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    runId: { type: 'string' },
    candidateId: { type: 'string' },
    taskId: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    title: { type: 'string' },
    featureDomain: { type: 'string' },
    lifecycleState: candidateLifecycleStateSchema,
    checkpointStage: pipelineStageSchema,
    repairAttempts: { type: 'integer', minimum: 0 },
    rejectionReason: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    gateOutcomes: {
      type: 'object',
      required: [
        'baselineStatus',
        'noveltyStatus',
        'diversityStatus',
        'contractStatus',
        'staticIntegrityStatus',
        'patchApplicabilityStatus',
        'harborValidationStatus',
      ],
      additionalProperties: false,
      properties: {
        baselineStatus: {
          type: 'string',
          enum: ['UNINITIALIZED', 'REMOTE_INSPECTION_ONLY', 'CLONED_UNVERIFIED', 'VERIFIED', 'FAILED', 'BLOCKED'],
        },
        noveltyStatus: {
          type: 'string',
          enum: ['NO_MATCH_FOUND', 'POSSIBLE_OVERLAP', 'EXISTING_FEATURE', 'INSUFFICIENT_EVIDENCE', 'NOT_RUN'],
        },
        diversityStatus: { type: 'string', enum: ['ACCEPTED', 'REJECTED', 'NOT_RUN'] },
        contractStatus: { type: 'string', enum: ['APPROVED', 'REJECTED', 'NOT_RUN'] },
        staticIntegrityStatus: { type: 'string', enum: ['PASSED', 'FAILED', 'NOT_RUN'] },
        patchApplicabilityStatus: { type: 'string', enum: ['UNVERIFIED', 'APPLICABLE', 'CONFLICT', 'NOT_RUN'] },
        harborValidationStatus: { type: 'string', enum: ['NOT_RUN', 'PASSED', 'FAILED', 'BLOCKED', 'IMPORTED'] },
      },
    },
    artifactPaths: {
      type: 'object',
      required: [
        'contractPath',
        'noveltyPath',
        'signaturePath',
        'traceabilityPath',
        'staticValidationPath',
        'manifestPath',
        'packageDir',
      ],
      additionalProperties: false,
      properties: {
        contractPath: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        noveltyPath: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        signaturePath: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        traceabilityPath: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        staticValidationPath: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        manifestPath: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        packageDir: { anyOf: [{ type: 'null' }, { type: 'string' }] },
      },
    },
    updatedAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const generationRunManifestSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'runId',
    'generationMode',
    'status',
    'currentStage',
    'completedStages',
    'baselineCommitSha',
    'baselineVerificationStatus',
    'config',
    'provider',
    'requestedModel',
    'fallbackModel',
    'actualModelsUsed',
    'targetTaskCount',
    'acceptedCount',
    'rejectedCount',
    'failedCount',
    'candidates',
    'roleInvocations',
    'requestsUsedInRun',
    'tokensUsedInRun',
    'startedAt',
    'finishedAt',
    'durationMs',
    'cancellationRequested',
    'errorMessage',
    'resumable',
    'checkpointStage',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    runId: { type: 'string', minLength: 1 },
    generationMode: { type: 'string', enum: ['LOCAL_VERIFIED', 'HOSTED_PREVIEW_DRAFT'] },
    status: {
      type: 'string',
      enum: ['QUEUED', 'RUNNING', 'INTERRUPTED', 'GENERATION_COMPLETE', 'PARTIAL_SUCCESS', 'BLOCKED', 'FAILED', 'CANCELLED'],
    },
    currentStage: pipelineStageSchema,
    completedStages: { type: 'array', items: pipelineStageSchema },
    baselineCommitSha: { type: 'string', pattern: '^[0-9a-fA-F]{40}$' },
    baselineVerificationStatus: {
      type: 'string',
      enum: ['UNINITIALIZED', 'REMOTE_INSPECTION_ONLY', 'CLONED_UNVERIFIED', 'VERIFIED', 'FAILED', 'BLOCKED'],
    },
    config: generationConfigSchema,
    provider: { type: 'string', const: 'google-genai' },
    requestedModel: { type: 'string', minLength: 1 },
    fallbackModel: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    actualModelsUsed: { type: 'array', items: { type: 'string' } },
    targetTaskCount: { type: 'integer', minimum: 1 },
    acceptedCount: { type: 'integer', minimum: 0 },
    rejectedCount: { type: 'integer', minimum: 0 },
    failedCount: { type: 'integer', minimum: 0 },
    candidates: { type: 'array', items: candidateRecordSchema },
    roleInvocations: { type: 'array', items: { type: 'object' } },
    requestsUsedInRun: { type: 'integer', minimum: 0 },
    tokensUsedInRun: { type: 'integer', minimum: 0 },
    startedAt: { type: 'string', format: 'date-time' },
    finishedAt: { anyOf: [{ type: 'null' }, { type: 'string', format: 'date-time' }] },
    durationMs: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0 }] },
    cancellationRequested: { type: 'boolean' },
    errorMessage: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    resumable: { type: 'boolean' },
    checkpointStage: pipelineStageSchema,
    ownerId: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    heartbeatAt: { anyOf: [{ type: 'null' }, { type: 'string', format: 'date-time' }] },
    checkpointData: {
      type: 'object',
      required: ['attemptCount', 'domainCursor', 'lastCandidateId', 'recoveryNotes'],
      additionalProperties: false,
      properties: {
        attemptCount: { type: 'integer', minimum: 0 },
        domainCursor: { type: 'integer', minimum: 0 },
        lastCandidateId: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        recoveryNotes: { type: 'array', items: { type: 'string' } },
      },
    },
  },
} as const;

export const requirementTraceabilitySchema = {
  type: 'object',
  required: ['schemaVersion', 'taskId', 'contractId', 'mappings', 'coverageRatio'],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    taskId: { type: 'string' },
    contractId: { type: 'string' },
    mappings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['requirementId', 'testIdentifiers', 'patchFiles', 'status'],
        additionalProperties: false,
        properties: {
          requirementId: { type: 'string' },
          requirementDescription: { type: 'string' },
          testIdentifiers: { type: 'array', items: { type: 'string' } },
          positiveTestIds: { type: 'array', items: { type: 'string' } },
          negativeTestIds: { type: 'array', items: { type: 'string' } },
          patchFiles: { type: 'array', items: { type: 'string' } },
          evidenceReferences: { type: 'array', items: { type: 'string' } },
          reviewStatus: { type: 'string', enum: ['MAPPED', 'INCOMPLETE', 'FLAGGED'] },
          status: lifecycleStateSchema,
        },
      },
    },
    unmappedRequirements: { type: 'array', items: { type: 'string' } },
    unjustifiedTests: { type: 'array', items: { type: 'string' } },
    superficialWarnings: { type: 'array', items: { type: 'string' } },
    coverageRatio: { type: 'number', minimum: 0, maximum: 1 },
    verificationLimitation: { type: 'string' },
  },
} as const;

export const validationResultSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'validationId',
    'taskId',
    'harborVersion',
    'baselineIntegrity',
    'nopReward',
    'nopStatus',
    'oracleReward',
    'oracleStatus',
    'regressionStatus',
    'environmentFailures',
    'durationMs',
    'logPath',
    'executedAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    validationId: { type: 'string' },
    taskId: { type: 'string' },
    harborVersion: { type: 'string' },
    provenance: provenanceSchema,
    baselineIntegrity: lifecycleStateSchema,
    nopReward: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0, maximum: 1 }] },
    nopStatus: lifecycleStateSchema,
    oracleReward: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0, maximum: 1 }] },
    oracleStatus: lifecycleStateSchema,
    regressionStatus: lifecycleStateSchema,
    failureClassification: failureClassificationSchema,
    nopTrialIds: { type: 'array', items: { type: 'string' } },
    oracleTrialIds: { type: 'array', items: { type: 'string' } },
    environmentFailures: { type: 'array', items: { type: 'string' } },
    durationMs: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0 }] },
    logPath: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    executedAt: { anyOf: [{ type: 'null' }, { type: 'string', format: 'date-time' }] },
  },
} as const;

export const mutationResultSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'mutationId',
    'taskId',
    'status',
    'categories',
    'generatedMutants',
    'killedMutants',
    'survivingMutants',
    'invalidMutants',
    'equivalentMutants',
    'mutationScore',
    'testToMutantMap',
    'executedAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    mutationId: { type: 'string' },
    taskId: { type: 'string' },
    status: lifecycleStateSchema,
    provenance: provenanceSchema,
    evaluationState: {
      type: 'string',
      enum: ['EXECUTED', 'NOT_EVALUABLE', 'CONSTRUCTED_ONLY', 'BLOCKED', 'FAILED'],
    },
    categories: { type: 'array', items: { type: 'string' } },
    generatedMutants: { type: 'integer', minimum: 0 },
    killedMutants: { type: 'integer', minimum: 0 },
    survivingMutants: { type: 'integer', minimum: 0 },
    invalidMutants: { type: 'integer', minimum: 0 },
    equivalentMutants: { type: 'integer', minimum: 0 },
    unresolvedMutants: { type: 'integer', minimum: 0 },
    timeoutMutants: { type: 'integer', minimum: 0 },
    mutationScore: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0, maximum: 1 }] },
    thresholdUsed: { type: 'number', minimum: 0, maximum: 1 },
    meetsThreshold: { type: 'boolean' },
    mutants: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: true,
      },
    },
    testToMutantMap: {
      type: 'array',
      items: {
        type: 'object',
        required: ['mutantId', 'category', 'killingTests', 'outcome'],
        additionalProperties: false,
        properties: {
          mutantId: { type: 'string' },
          category: { type: 'string' },
          killingTests: { type: 'array', items: { type: 'string' } },
          outcome: { type: 'string', enum: ['KILLED', 'SURVIVED', 'INVALID', 'EQUIVALENT', 'UNRESOLVED', 'TIMEOUT'] },
        },
      },
    },
    requirementMutationCoverage: { type: 'object', additionalProperties: true },
    blockingReasons: { type: 'array', items: { type: 'string' } },
    executedAt: { anyOf: [{ type: 'null' }, { type: 'string', format: 'date-time' }] },
  },
} as const;

export const qualityPassportSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'passportId',
    'taskId',
    'baselineCommitSha',
    'certificationState',
    'nopPassed',
    'oraclePassed',
    'regressionPassed',
    'mutationScore',
    'traceabilityRatio',
    'artifactSha256',
    'issuedAt',
    'rejectionReasons',
  ],
  additionalProperties: true,
  properties: {
    schemaVersion: { type: 'string' },
    passportId: { type: 'string' },
    reportKind: { type: 'string', enum: ['CERTIFICATION_PASSPORT', 'ASSESSMENT_REPORT'] },
    status: { type: 'string', enum: ['CERTIFIED', 'REJECTED', 'UNVERIFIED', 'STALE'] },
    taskId: { type: 'string' },
    baselineCommitSha: { type: 'string', pattern: '^[0-9a-fA-F]{40}$' },
    certificationState: {
      type: 'string',
      enum: ['UNVERIFIED', 'PENDING_PHASE_2', 'PENDING_VALIDATION', 'CERTIFIED', 'REJECTED'],
    },
    nopPassed: { type: 'boolean' },
    oraclePassed: { type: 'boolean' },
    regressionPassed: { type: 'boolean' },
    mutationScore: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0, maximum: 1 }] },
    traceabilityRatio: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0, maximum: 1 }] },
    qualityIndex: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0, maximum: 100 }] },
    reproducible: { type: 'boolean' },
    artifactSha256: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    canonicalDigestSha256: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    provenance: provenanceSchema,
    issuedAt: { anyOf: [{ type: 'null' }, { type: 'string', format: 'date-time' }] },
    rejectionReasons: { type: 'array', items: { type: 'string' } },
  },
} as const;

export const taskArtifactSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'taskId',
    'title',
    'category',
    'baselineCommitSha',
    'contract',
    'packageDir',
    'files',
    'validation',
    'mutation',
    'traceability',
    'createdAt',
    'updatedAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    taskId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{2,64}$' },
    title: { type: 'string', minLength: 1 },
    category: { type: 'string', minLength: 1 },
    baselineCommitSha: { type: 'string', pattern: '^[0-9a-fA-F]{40}$' },
    contract: { anyOf: [structuredFeatureContractSchema, featureContractSchema] },
    packageDir: { type: 'string', minLength: 1 },
    files: { type: 'array', items: { type: 'string' } },
    runId: { type: 'string' },
    candidateId: { type: 'string' },
    lifecycleState: candidateLifecycleStateSchema,
    generationMode: { type: 'string', enum: ['LOCAL_VERIFIED', 'HOSTED_PREVIEW_DRAFT'] },
    baselineVerificationStatus: {
      type: 'string',
      enum: ['UNINITIALIZED', 'REMOTE_INSPECTION_ONLY', 'CLONED_UNVERIFIED', 'VERIFIED', 'FAILED', 'BLOCKED'],
    },
    novelty: { anyOf: [{ type: 'null' }, noveltyEvidenceSchema] },
    behavioralSignature: { anyOf: [{ type: 'null' }, behavioralSignatureSchema] },
    staticValidation: { anyOf: [{ type: 'null' }, staticValidationReportSchema] },
    testManifest: { anyOf: [{ type: 'null' }, testManifestSchema] },
    solutionProposal: { anyOf: [{ type: 'null' }, solutionProposalSchema] },
    artifactManifest: { anyOf: [{ type: 'null' }, candidateArtifactManifestSchema] },
    validation: { anyOf: [{ type: 'null' }, validationResultSchema] },
    mutation: { anyOf: [{ type: 'null' }, mutationResultSchema] },
    traceability: { anyOf: [{ type: 'null' }, requirementTraceabilitySchema] },
    regressionIntegrity: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: true }] },
    reproducibility: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: true }] },
    alternativeImplementation: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: true }] },
    qualityEvaluation: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: true }] },
    repairHistory: { type: 'array', items: { type: 'object', additionalProperties: true } },
    passportPath: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    passportStatus: { type: 'string', enum: ['CERTIFIED', 'ASSESSMENT_ONLY', 'STALE', 'NONE'] },
    validationProvenance: { anyOf: [{ type: 'null' }, provenanceSchema] },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const pipelineRunSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'runId',
    'phase',
    'operation',
    'status',
    'baselineCommitSha',
    'startedAt',
    'finishedAt',
    'durationMs',
    'errorMessage',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    runId: { type: 'string' },
    phase: { type: 'string', enum: ['PHASE_1', 'PHASE_2', 'PHASE_3', 'PHASE_4'] },
    operation: { type: 'string' },
    status: lifecycleStateSchema,
    baselineCommitSha: commitHashOrNullSchema,
    startedAt: { type: 'string', format: 'date-time' },
    finishedAt: { anyOf: [{ type: 'null' }, { type: 'string', format: 'date-time' }] },
    durationMs: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0 }] },
    errorMessage: { anyOf: [{ type: 'null' }, { type: 'string' }] },
  },
} as const;

export const activityEventSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'eventId',
    'timestamp',
    'runId',
    'operation',
    'component',
    'severity',
    'status',
    'durationMs',
    'message',
    'errorMessage',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    eventId: { type: 'string', minLength: 1 },
    timestamp: { type: 'string', format: 'date-time' },
    runId: { type: 'string', minLength: 1 },
    operation: { type: 'string', minLength: 1 },
    component: {
      type: 'string',
      enum: [
        'SYSTEM',
        'CONFIG',
        'ENVIRONMENT',
        'REPOSITORY',
        'ANALYZER',
        'GEMINI',
        'EVIDENCE',
        'TASKS',
        'GENERATION',
        'VALIDATION',
        'RELEASE',
        'SUBMISSION',
        'SNAPSHOT',
      ],
    },
    severity: { type: 'string', enum: ['INFO', 'WARN', 'ERROR'] },
    status: lifecycleStateSchema,
    durationMs: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0 }] },
    message: { type: 'string' },
    errorMessage: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    metadata: { type: 'object' },
  },
} as const;

export const geminiRepositorySummarySchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'generatedAt',
    'model',
    'repositoryFullName',
    'commitHash',
    'architectureOverview',
    'inspectedFacts',
    'modelSuggestions',
    'limitations',
    'usage',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    generatedAt: { type: 'string', format: 'date-time' },
    model: { type: 'string' },
    repositoryFullName: { type: 'string', const: 'pallets/click' },
    commitHash: { type: 'string', pattern: '^[0-9a-fA-F]{40}$' },
    architectureOverview: { type: 'string', minLength: 1 },
    inspectedFacts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['fact', 'supportingModules'],
        additionalProperties: false,
        properties: {
          fact: { type: 'string', minLength: 1 },
          supportingModules: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    modelSuggestions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['idea', 'rationale', 'candidateModules'],
        additionalProperties: false,
        properties: {
          idea: { type: 'string', minLength: 1 },
          rationale: { type: 'string', minLength: 1 },
          candidateModules: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    limitations: { type: 'array', items: { type: 'string' } },
    usage: {
      type: 'object',
      required: ['promptTokens', 'candidatesTokens', 'totalTokens'],
      additionalProperties: false,
      properties: {
        promptTokens: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 0 }] },
        candidatesTokens: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 0 }] },
        totalTokens: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 0 }] },
      },
    },
  },
} as const;

export const geminiModelDiscoveryResultSchema = {
  type: 'object',
  required: ['schemaVersion', 'discoveredAt', 'source', 'models', 'errorCode', 'errorMessage'],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    discoveredAt: { type: 'string', format: 'date-time' },
    source: { type: 'string', enum: ['GEMINI_MODELS_API', 'STATIC_FALLBACK'] },
    models: {
      type: 'array',
      items: {
        type: 'object',
        required: [
          'id',
          'name',
          'displayName',
          'description',
          'supportedActions',
          'supportsGenerateContent',
          'inputTokenLimit',
          'outputTokenLimit',
          'metadataAvailable',
          'liveAccessStatus',
          'lastTestedAt',
          'lastErrorCode',
        ],
        additionalProperties: false,
        properties: {
          id: { type: 'string', minLength: 1 },
          name: { type: 'string', minLength: 1 },
          displayName: { type: 'string' },
          description: { type: 'string' },
          supportedActions: { type: 'array', items: { type: 'string' } },
          supportsGenerateContent: { type: 'boolean' },
          inputTokenLimit: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 0 }] },
          outputTokenLimit: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 0 }] },
          metadataAvailable: { type: 'boolean' },
          liveAccessStatus: { type: 'string', enum: ['UNTESTED', 'ACCESSIBLE', 'FAILED'] },
          lastTestedAt: { anyOf: [{ type: 'null' }, { type: 'string', format: 'date-time' }] },
          lastErrorCode: { anyOf: [{ type: 'null' }, { type: 'string' }] },
        },
      },
    },
    errorCode: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    errorMessage: { anyOf: [{ type: 'null' }, { type: 'string' }] },
  },
} as const;

export const geminiStructuredProbePayloadSchema = {
  type: 'object',
  required: ['ok', 'service', 'probeMode', 'echoToken'],
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' },
    service: { type: 'string', minLength: 1 },
    probeMode: { type: 'string', minLength: 1 },
    echoToken: { type: 'string', minLength: 1 },
  },
} as const;

export const geminiStructuredTestResultSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'testedAt',
    'requestedModel',
    'actualModel',
    'usedFallback',
    'status',
    'latencyMs',
    'ajvValidated',
    'payload',
    'message',
    'errorCode',
    'usage',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    testedAt: { type: 'string', format: 'date-time' },
    requestedModel: { type: 'string' },
    actualModel: { type: 'string' },
    usedFallback: { type: 'boolean' },
    status: lifecycleStateSchema,
    latencyMs: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0 }] },
    ajvValidated: { type: 'boolean' },
    payload: { anyOf: [{ type: 'null' }, { type: 'object' }] },
    message: { type: 'string' },
    errorCode: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    usage: {
      type: 'object',
      required: [
        'requestsUsed',
        'requestBudget',
        'promptTokensUsed',
        'candidateTokensUsed',
        'totalTokensUsed',
        'tokenBudget',
      ],
      additionalProperties: false,
      properties: {
        requestsUsed: { type: 'integer', minimum: 0 },
        requestBudget: { type: 'integer', minimum: 1 },
        promptTokensUsed: { type: 'integer', minimum: 0 },
        candidateTokensUsed: { type: 'integer', minimum: 0 },
        totalTokensUsed: { type: 'integer', minimum: 0 },
        tokenBudget: { type: 'integer', minimum: 1 },
      },
    },
  },
} as const;

export const applicationSettingsSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'geminiModel',
    'fallbackGeminiModel',
    'maxConcurrentGeminiRequests',
    'apiRequestBudget',
    'tokenBudget',
    'requestTimeoutMs',
    'maxRetries',
    'workspacePath',
    'approvedRepositoryUrl',
    'updatedAt',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    geminiModel: { type: 'string', minLength: 1, maxLength: 100 },
    fallbackGeminiModel: { anyOf: [{ type: 'null' }, { type: 'string', minLength: 1, maxLength: 100 }] },
    maxConcurrentGeminiRequests: { type: 'integer', minimum: 1, maximum: 6 },
    apiRequestBudget: { type: 'integer', minimum: 1, maximum: 5000 },
    tokenBudget: { type: 'integer', minimum: 1000, maximum: 50000000 },
    requestTimeoutMs: { type: 'integer', minimum: 1000, maximum: 120000 },
    maxRetries: { type: 'integer', minimum: 0, maximum: 5 },
    workspacePath: { type: 'string', minLength: 1 },
    approvedRepositoryUrl: { type: 'string', const: 'https://github.com/pallets/click' },
    validationTimeoutMs: { type: 'integer', minimum: 10000, maximum: 3600000 },
    harborBuildTimeoutMs: { type: 'integer', minimum: 30000, maximum: 3600000 },
    mutationBudget: { type: 'integer', minimum: 1, maximum: 30 },
    mutationScoreThreshold: { type: 'number', minimum: 0, maximum: 1 },
    repairBudget: { type: 'integer', minimum: 0, maximum: 5 },
    reproducibilityCount: { type: 'integer', minimum: 1, maximum: 10 },
    qualityThreshold: { type: 'number', minimum: 0, maximum: 100 },
    maxValidationConcurrency: { type: 'integer', minimum: 1, maximum: 4 },
    allowAlternativeImplementationCheck: { type: 'boolean' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
} as const;

export const harborCompatibilityReportSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'checkedAt',
    'harborAvailable',
    'installedVersion',
    'pinnedVersion',
    'versionCompatible',
    'supportedTaskTomlVersion',
    'supportedFlags',
    'officialNopCommandTemplate',
    'officialOracleCommandTemplate',
    'resolvedNopCommandTemplate',
    'resolvedOracleCommandTemplate',
    'cliDeltas',
    'verifiedContracts',
    'blockers',
    'overallCompatible',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    checkedAt: { type: 'string', format: 'date-time' },
    harborAvailable: { type: 'boolean' },
    installedVersion: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    pinnedVersion: { type: 'string' },
    versionCompatible: { type: 'boolean' },
    supportedTaskTomlVersion: { type: 'string' },
    supportedFlags: { type: 'object', additionalProperties: true },
    officialNopCommandTemplate: { type: 'string' },
    officialOracleCommandTemplate: { type: 'string' },
    resolvedNopCommandTemplate: { type: 'string' },
    resolvedOracleCommandTemplate: { type: 'string' },
    cliDeltas: { type: 'array', items: { type: 'string' } },
    verifiedContracts: { type: 'object', additionalProperties: true },
    blockers: { type: 'array', items: { type: 'string' } },
    overallCompatible: { type: 'boolean' },
  },
} as const;

export const harborTrialRecordSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'trialId',
    'validationRunId',
    'taskId',
    'taskVersion',
    'agentType',
    'trialIndex',
    'provenance',
    'command',
    'redactedArgs',
    'harborVersion',
    'baselineCommitSha',
    'packageSha256',
    'containerEnvironmentId',
    'dependencyVersions',
    'outputDir',
    'trialResultPath',
    'startedAt',
    'finishedAt',
    'durationMs',
    'exitCode',
    'timedOut',
    'reward',
    'rewardValid',
    'rewardClassification',
    'verifierLogPath',
    'verifierLogExcerpt',
    'featureReport',
    'regressionReport',
    'infraErrors',
    'failureClassification',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    trialId: { type: 'string', minLength: 1 },
    validationRunId: { type: 'string', minLength: 1 },
    taskId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{2,64}$' },
    taskVersion: { type: 'string' },
    agentType: { type: 'string', enum: ['nop', 'oracle'] },
    trialIndex: { type: 'integer', minimum: 1 },
    provenance: provenanceSchema,
    command: { type: 'string' },
    redactedArgs: { type: 'array', items: { type: 'string' } },
    harborVersion: { type: 'string' },
    baselineCommitSha: { type: 'string', pattern: '^[0-9a-fA-F]{40}$' },
    packageSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
    containerEnvironmentId: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    dependencyVersions: { type: 'object', additionalProperties: { type: 'string' } },
    outputDir: { type: 'string' },
    trialResultPath: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    startedAt: { type: 'string', format: 'date-time' },
    finishedAt: { anyOf: [{ type: 'null' }, { type: 'string', format: 'date-time' }] },
    durationMs: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0 }] },
    exitCode: { anyOf: [{ type: 'null' }, { type: 'integer' }] },
    timedOut: { type: 'boolean' },
    reward: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0, maximum: 1 }] },
    rewardValid: { type: 'boolean' },
    rewardClassification: {
      type: 'string',
      enum: ['PASS_ALL', 'PARTIAL_FEATURE', 'REGRESSION_FAILURE', 'INFRA_ERROR', 'INVALID'],
    },
    verifierLogPath: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    verifierLogExcerpt: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    featureReport: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: true }] },
    regressionReport: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: true }] },
    infraErrors: { type: 'array', items: { type: 'string' } },
    failureClassification: failureClassificationSchema,
  },
} as const;

export const validationRunManifestSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'validationRunId',
    'mode',
    'provenance',
    'taskIds',
    'status',
    'currentTaskId',
    'currentStage',
    'completedStagesByTask',
    'resultsByTask',
    'concurrency',
    'timeoutMs',
    'ownerId',
    'heartbeatAt',
    'cancellationRequested',
    'resumable',
    'startedAt',
    'finishedAt',
    'durationMs',
    'errorMessage',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    validationRunId: { type: 'string', minLength: 1 },
    mode: { type: 'string', enum: ['SINGLE_TASK', 'BATCH'] },
    provenance: provenanceSchema,
    taskIds: { type: 'array', items: { type: 'string' } },
    status: {
      type: 'string',
      enum: ['QUEUED', 'RUNNING', 'INTERRUPTED', 'COMPLETED', 'BLOCKED_ENVIRONMENT', 'FAILED', 'CANCELLED'],
    },
    currentTaskId: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    currentStage: validationStageSchema,
    completedStagesByTask: { type: 'object', additionalProperties: { type: 'array', items: validationStageSchema } },
    resultsByTask: { type: 'object', additionalProperties: true },
    concurrency: { type: 'integer', minimum: 1, maximum: 4 },
    timeoutMs: { type: 'integer', minimum: 10000 },
    ownerId: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    heartbeatAt: { anyOf: [{ type: 'null' }, { type: 'string', format: 'date-time' }] },
    cancellationRequested: { type: 'boolean' },
    resumable: { type: 'boolean' },
    startedAt: { type: 'string', format: 'date-time' },
    finishedAt: { anyOf: [{ type: 'null' }, { type: 'string', format: 'date-time' }] },
    durationMs: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0 }] },
    errorMessage: { anyOf: [{ type: 'null' }, { type: 'string' }] },
  },
} as const;

export const collectionManifestSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'status',
    'targetCount',
    'certifiedCount',
    'eligibleTaskIds',
    'selectedTaskIds',
    'repositoryUrl',
    'baselineCommitSha',
    'baselineVerified',
    'diversityVerified',
    'passportsVerified',
    'packagesVerified',
    'selectedTasks',
    'excludedTasks',
    'reasons',
    'generatedAt',
    'manifestSha256',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    status: { type: 'string', enum: ['COMPLETE', 'INCOMPLETE'] },
    targetCount: { type: 'integer', minimum: 1 },
    certifiedCount: { type: 'integer', minimum: 0 },
    officialValidatedCount: { type: 'integer', minimum: 0 },
    officialValidatedTaskIds: { type: 'array', items: { type: 'string' } },
    officialComplete: { type: 'boolean' },
    eligibleTaskIds: { type: 'array', items: { type: 'string' } },
    selectedTaskIds: { type: 'array', items: { type: 'string' } },
    repositoryUrl: { type: 'string', const: 'https://github.com/pallets/click' },
    baselineCommitSha: commitHashOrNullSchema,
    baselineVerified: { type: 'boolean' },
    diversityVerified: { type: 'boolean' },
    passportsVerified: { type: 'boolean' },
    packagesVerified: { type: 'boolean' },
    selectedTasks: { type: 'array', items: { type: 'object', additionalProperties: true } },
    excludedTasks: { type: 'array', items: { type: 'object', additionalProperties: true } },
    reasons: { type: 'array', items: { type: 'string' } },
    generatedAt: { type: 'string', format: 'date-time' },
    manifestSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
  },
} as const;

export const importedEvidenceManifestSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'importId',
    'provenance',
    'importedAt',
    'sourceFormat',
    'taskId',
    'baselineCommitSha',
    'packageSha256',
    'contractSha256',
    'harborVersion',
    'verificationPassed',
    'verificationNotes',
    'trials',
    'mutation',
    'regressionIntegrity',
    'reproducibility',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    importId: { type: 'string', minLength: 1 },
    provenance: { type: 'string', const: 'IMPORTED' },
    importedAt: { type: 'string', format: 'date-time' },
    sourceFormat: { type: 'string', enum: ['JSON', 'ZIP'] },
    taskId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{2,64}$' },
    baselineCommitSha: { type: 'string', pattern: '^[0-9a-fA-F]{40}$' },
    packageSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
    contractSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
    harborVersion: { type: 'string', minLength: 1 },
    verificationPassed: { type: 'boolean' },
    verificationNotes: { type: 'array', items: { type: 'string' } },
    trials: { type: 'array', items: harborTrialRecordSchema },
    mutation: { anyOf: [{ type: 'null' }, mutationResultSchema] },
    regressionIntegrity: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: true }] },
    reproducibility: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: true }] },
  },
} as const;

const readinessStatusSchema = {
  type: 'string',
  enum: ['READY', 'PENDING', 'BLOCKED', 'FAILED', 'NOT_RUN', 'INCOMPLETE'],
} as const;

const readinessDimensionStatusSchema = {
  type: 'object',
  required: ['id', 'label', 'status', 'detail', 'remediationCommand'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', minLength: 1 },
    label: { type: 'string', minLength: 1 },
    status: readinessStatusSchema,
    detail: { type: 'string' },
    remediationCommand: { anyOf: [{ type: 'null' }, { type: 'string' }] },
  },
} as const;

export const releaseReadinessReportSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'evaluatedAt',
    'runtimeEnvironment',
    'classifications',
    'overallStatus',
    'sourceBuildReady',
    'lockfilePresent',
    'secretScanPassed',
    'geminiReady',
    'baselineVerified',
    'dockerReady',
    'harborReady',
    'generatedTaskCount',
    'officialValidatedCount',
    'certifiedCount',
    'targetCollectionCount',
    'collectionComplete',
    'submissionReady',
    'dimensions',
    'blockers',
    'remediationCommands',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    evaluatedAt: { type: 'string', format: 'date-time' },
    runtimeEnvironment: { type: 'string', enum: ['HOSTED_PREVIEW', 'LOCAL_NODE'] },
    classifications: { type: 'array', items: { type: 'string' } },
    overallStatus: readinessStatusSchema,
    sourceBuildReady: { type: 'boolean' },
    lockfilePresent: { type: 'boolean' },
    secretScanPassed: { type: 'boolean' },
    geminiReady: { type: 'boolean' },
    baselineVerified: { type: 'boolean' },
    dockerReady: { type: 'boolean' },
    harborReady: { type: 'boolean' },
    generatedTaskCount: { type: 'integer', minimum: 0 },
    officialValidatedCount: { type: 'integer', minimum: 0 },
    certifiedCount: { type: 'integer', minimum: 0 },
    targetCollectionCount: { type: 'integer', minimum: 1 },
    collectionComplete: { type: 'boolean' },
    submissionReady: { type: 'boolean' },
    dimensions: { type: 'array', items: readinessDimensionStatusSchema },
    blockers: { type: 'array', items: { type: 'string' } },
    remediationCommands: { type: 'array', items: { type: 'string' } },
  },
} as const;

export const workspaceSnapshotManifestSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'snapshotId',
    'createdAt',
    'appVersion',
    'repositoryUrl',
    'baselineCommitSha',
    'includedDirectories',
    'excludedPatterns',
    'fileCount',
    'files',
    'manifestSha256',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    snapshotId: { type: 'string', minLength: 1 },
    createdAt: { type: 'string', format: 'date-time' },
    appVersion: { type: 'string' },
    repositoryUrl: { type: 'string', const: 'https://github.com/pallets/click' },
    baselineCommitSha: commitHashOrNullSchema,
    includedDirectories: { type: 'array', items: { type: 'string' } },
    excludedPatterns: { type: 'array', items: { type: 'string' } },
    fileCount: { type: 'integer', minimum: 0 },
    files: {
      type: 'array',
      items: {
        type: 'object',
        required: ['path', 'sizeBytes', 'sha256'],
        additionalProperties: false,
        properties: {
          path: { type: 'string', minLength: 1 },
          sizeBytes: { type: 'integer', minimum: 0 },
          sha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
        },
      },
    },
    manifestSha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
  },
} as const;

export const submissionCheckReportSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'checkedAt',
    'submissionReady',
    'officialCollectionReady',
    'internalCertifiedCollectionReady',
    'overallStatus',
    'secretScanClean',
    'secretFindings',
    'requiredTaskCount',
    'generatedTaskCount',
    'officialValidatedCount',
    'certifiedCount',
    'checks',
    'blockers',
    'missingEvidence',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    checkedAt: { type: 'string', format: 'date-time' },
    submissionReady: { type: 'boolean' },
    officialCollectionReady: { type: 'boolean' },
    internalCertifiedCollectionReady: { type: 'boolean' },
    overallStatus: readinessStatusSchema,
    secretScanClean: { type: 'boolean' },
    secretFindings: { type: 'array', items: { type: 'string' } },
    requiredTaskCount: { type: 'integer', minimum: 1 },
    generatedTaskCount: { type: 'integer', minimum: 0 },
    officialValidatedCount: { type: 'integer', minimum: 0 },
    certifiedCount: { type: 'integer', minimum: 0 },
    checks: { type: 'array', items: readinessDimensionStatusSchema },
    blockers: { type: 'array', items: { type: 'string' } },
    missingEvidence: { type: 'array', items: { type: 'string' } },
  },
} as const;

export const submissionManifestSchema = {
  type: 'object',
  required: [
    'schemaVersion',
    'exportedAt',
    'exportStatus',
    'appName',
    'appVersion',
    'repositoryUrl',
    'baselineRelease',
    'baselineCommitSha',
    'baselineVerified',
    'harborVersion',
    'requiredTaskCount',
    'officialValidatedCount',
    'certifiedCount',
    'exportedTaskIds',
    'reportPaths',
    'evidencePaths',
    'checksumsFile',
    'limitations',
  ],
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'string' },
    exportedAt: { type: 'string', format: 'date-time' },
    exportStatus: { type: 'string', enum: ['COMPLETE_COLLECTION', 'INCOMPLETE_COLLECTION_SOURCE_BUNDLE'] },
    appName: { type: 'string' },
    appVersion: { type: 'string' },
    repositoryUrl: { type: 'string', const: 'https://github.com/pallets/click' },
    baselineRelease: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    baselineCommitSha: commitHashOrNullSchema,
    baselineVerified: { type: 'boolean' },
    harborVersion: { type: 'string' },
    requiredTaskCount: { type: 'integer', minimum: 1 },
    officialValidatedCount: { type: 'integer', minimum: 0 },
    certifiedCount: { type: 'integer', minimum: 0 },
    exportedTaskIds: { type: 'array', items: { type: 'string' } },
    reportPaths: { type: 'array', items: { type: 'string' } },
    evidencePaths: { type: 'array', items: { type: 'string' } },
    checksumsFile: { type: 'string' },
    limitations: { type: 'array', items: { type: 'string' } },
  },
} as const;

const validators = {
  RepositoryConfig: ajv.compile<RepositoryConfig>(repositoryConfigSchema),
  BaselineManifest: ajv.compile<BaselineManifest>(baselineManifestSchema),
  EnvironmentDiagnostics: ajv.compile<EnvironmentDiagnostics>(environmentDiagnosticsSchema),
  RepositorySymbol: ajv.compile<RepositorySymbol>(repositorySymbolSchema),
  RepositoryAnalysis: ajv.compile<RepositoryAnalysis>(repositoryAnalysisSchema),
  GenerationConfig: ajv.compile<GenerationConfig>(generationConfigSchema),
  BehavioralSignature: ajv.compile<BehavioralSignature>(behavioralSignatureSchema),
  FeatureContract: ajv.compile<FeatureContract>(featureContractSchema),
  StructuredFeatureContract: ajv.compile<StructuredFeatureContract>(structuredFeatureContractSchema),
  RepositoryContextBundle: ajv.compile<RepositoryContextBundle>(repositoryContextBundleSchema),
  NoveltyEvidence: ajv.compile<NoveltyEvidence>(noveltyEvidenceSchema),
  DiversityMatrix: ajv.compile<DiversityMatrix>(diversityMatrixSchema),
  TestManifest: ajv.compile<TestManifest>(testManifestSchema),
  SolutionProposal: ajv.compile<SolutionProposal>(solutionProposalSchema),
  StaticValidationReport: ajv.compile<StaticValidationReport>(staticValidationReportSchema),
  CandidateArtifactManifest: ajv.compile<CandidateArtifactManifest>(candidateArtifactManifestSchema),
  CandidateRecord: ajv.compile<CandidateRecord>(candidateRecordSchema),
  GenerationRunManifest: ajv.compile<GenerationRunManifest>(generationRunManifestSchema),
  RequirementTraceability: ajv.compile<RequirementTraceability>(requirementTraceabilitySchema),
  ValidationResult: ajv.compile<ValidationResult>(validationResultSchema),
  MutationResult: ajv.compile<MutationResult>(mutationResultSchema),
  QualityPassport: ajv.compile<QualityPassport>(qualityPassportSchema),
  TaskArtifact: ajv.compile<TaskArtifact>(taskArtifactSchema),
  PipelineRun: ajv.compile<PipelineRun>(pipelineRunSchema),
  ActivityEvent: ajv.compile<ActivityEvent>(activityEventSchema),
  GeminiRepositorySummary: ajv.compile<GeminiRepositorySummary>(geminiRepositorySummarySchema),
  GeminiModelDiscoveryResult: ajv.compile<GeminiModelDiscoveryResult>(geminiModelDiscoveryResultSchema),
  GeminiStructuredProbePayload: ajv.compile<Record<string, unknown>>(geminiStructuredProbePayloadSchema),
  GeminiStructuredTestResult: ajv.compile<GeminiStructuredTestResult>(geminiStructuredTestResultSchema),
  ApplicationSettings: ajv.compile<ApplicationSettings>(applicationSettingsSchema),
  HarborCompatibilityReport: ajv.compile<HarborCompatibilityReport>(harborCompatibilityReportSchema),
  HarborTrialRecord: ajv.compile<HarborTrialRecord>(harborTrialRecordSchema),
  ValidationRunManifest: ajv.compile<ValidationRunManifest>(validationRunManifestSchema),
  CollectionManifest: ajv.compile<CollectionManifest>(collectionManifestSchema),
  ImportedEvidenceManifest: ajv.compile<ImportedEvidenceManifest>(importedEvidenceManifestSchema),
  ReleaseReadinessReport: ajv.compile<ReleaseReadinessReport>(releaseReadinessReportSchema),
  WorkspaceSnapshotManifest: ajv.compile<WorkspaceSnapshotManifest>(workspaceSnapshotManifestSchema),
  SubmissionCheckReport: ajv.compile<SubmissionCheckReport>(submissionCheckReportSchema),
  SubmissionManifest: ajv.compile<SubmissionManifest>(submissionManifestSchema),
};

export type SchemaName = keyof typeof validators;

export function validateContract<K extends SchemaName>(
  schemaName: K,
  data: unknown,
): { valid: true; data: unknown } | { valid: false; errors: string[] } {
  const validate = validators[schemaName] as ValidateFunction;
  const ok = validate(data);
  if (ok) {
    return { valid: true, data };
  }
  const errors = (validate.errors ?? []).map((err) => {
    const p = err.instancePath || '/';
    return `${p} ${err.message ?? 'validation error'}`;
  });
  return { valid: false, errors };
}

export function assertValidContract<K extends SchemaName>(schemaName: K, data: unknown): void {
  const res = validateContract(schemaName, data);
  if (!res.valid) {
    throw new Error(`Schema validation failed for ${schemaName}: ${res.errors.join('; ')}`);
  }
}

/**
 * Derives task certification state strictly from immutable, verified evidence rather than
 * trusting any stored boolean or UI override.
 */
export function deriveTaskCertificationState(
  task: TaskArtifact,
  mutationThreshold = 0.8,
  qualityThreshold = 85,
): 'UNVERIFIED' | 'PENDING_PHASE_2' | 'PENDING_VALIDATION' | 'CERTIFIED' | 'REJECTED' {
  if (!task.validation) {
    return 'PENDING_VALIDATION';
  }
  const v = task.validation;
  if (
    v.environmentFailures.length > 0 ||
    v.baselineIntegrity !== 'PASSED' ||
    v.nopStatus === 'FAILED' ||
    v.oracleStatus === 'FAILED' ||
    v.regressionStatus === 'FAILED'
  ) {
    return 'REJECTED';
  }
  const nopValid = v.nopStatus === 'PASSED' && v.nopReward === 0;
  const oracleValid = v.oracleStatus === 'PASSED' && v.oracleReward === 1;
  const regValid = v.regressionStatus === 'PASSED';
  if (!nopValid || !oracleValid || !regValid) {
    return 'PENDING_VALIDATION';
  }

  if (task.baselineVerificationStatus && task.baselineVerificationStatus !== 'VERIFIED') {
    return 'PENDING_VALIDATION';
  }

  if (task.regressionIntegrity && !task.regressionIntegrity.integrityPassed) {
    return 'REJECTED';
  }

  if (task.mutation) {
    if (task.mutation.status === 'FAILED' || task.mutation.evaluationState === 'NOT_EVALUABLE') {
      return 'REJECTED';
    }
    if (
      (task.mutation.unresolvedMutants ?? 0) > 0 ||
      (task.mutation.timeoutMutants ?? 0) > 0
    ) {
      return 'REJECTED';
    }
    if (
      task.mutation.status !== 'PASSED' ||
      task.mutation.mutationScore === null ||
      task.mutation.mutationScore < mutationThreshold
    ) {
      return 'REJECTED';
    }
  } else {
    return 'PENDING_VALIDATION';
  }

  if (task.reproducibility) {
    if (
      !task.reproducibility.consistent ||
      task.reproducibility.nopTrials.length < task.reproducibility.requiredTrialsPerMode ||
      task.reproducibility.oracleTrials.length < task.reproducibility.requiredTrialsPerMode
    ) {
      return 'REJECTED';
    }
  }

  if (task.qualityEvaluation) {
    if (!task.qualityEvaluation.mandatoryGatesPassed) {
      return 'REJECTED';
    }
    if (
      !task.qualityEvaluation.evaluable ||
      task.qualityEvaluation.qualityIndex === null ||
      task.qualityEvaluation.qualityIndex < qualityThreshold
    ) {
      return 'REJECTED';
    }
  }

  return 'CERTIFIED';
}

/**
 * Distinguishes official Harbor acceptance (NOP=0.0, Oracle=1.0, Regression=PASSED, Baseline Integrity)
 * from supplementary internal quality policies (Mutation, Reproducibility, Quality Index).
 * High Quality Index NEVER overrides failed official Harbor acceptance.
 */
export function deriveOfficialTaskLifecycleState(
  task: TaskArtifact,
  mutationThreshold = 0.8,
  qualityThreshold = 85,
): 'GENERATED_UNVALIDATED' | 'HARBOR_VALIDATED' | 'QUALITY_ASSESSED' | 'INTERNALLY_CERTIFIED' | 'REJECTED' | 'INCOMPLETE' {
  if (!task.files || task.files.length === 0) {
    return 'INCOMPLETE';
  }
  if (!task.validation) {
    return task.staticValidation?.overallStatus === 'FAILED' ? 'REJECTED' : 'GENERATED_UNVALIDATED';
  }
  const v = task.validation;
  const blocked =
    v.baselineIntegrity === 'BLOCKED' ||
    v.nopStatus === 'BLOCKED' ||
    v.oracleStatus === 'BLOCKED' ||
    v.regressionStatus === 'BLOCKED' ||
    (v.environmentFailures.length > 0 && v.nopReward === null && v.oracleReward === null);
  if (blocked) {
    return 'GENERATED_UNVALIDATED';
  }
  const failedOfficial =
    v.environmentFailures.length > 0 ||
    v.baselineIntegrity !== 'PASSED' ||
    v.nopStatus !== 'PASSED' ||
    v.nopReward !== 0 ||
    v.oracleStatus !== 'PASSED' ||
    v.oracleReward !== 1 ||
    v.regressionStatus !== 'PASSED' ||
    (task.regressionIntegrity ? !task.regressionIntegrity.integrityPassed : false);

  if (failedOfficial) {
    return 'REJECTED';
  }

  const certState = deriveTaskCertificationState(task, mutationThreshold, qualityThreshold);
  if (certState === 'CERTIFIED') {
    return 'INTERNALLY_CERTIFIED';
  }
  if (task.qualityEvaluation || task.mutation || task.reproducibility) {
    return 'QUALITY_ASSESSED';
  }
  return 'HARBOR_VALIDATED';
}

/**
 * Validates that a BaselineManifest cannot claim VERIFIED unless real local clone + clean tree + PASSED pytest exist.
 */
export function validateBaselineVerificationIntegrity(manifest: BaselineManifest): {
  valid: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];
  if (manifest.verificationStatus === 'VERIFIED') {
    if (manifest.acquisitionMode !== 'LOCAL_GIT_CLONE') {
      reasons.push('VERIFIED status requires LOCAL_GIT_CLONE acquisitionMode.');
    }
    if (!manifest.commitHash || !/^[0-9a-f]{40}$/i.test(manifest.commitHash)) {
      reasons.push('VERIFIED status requires a full 40-character commitHash.');
    }
    if (manifest.workingTreeClean !== true) {
      reasons.push('VERIFIED status requires workingTreeClean === true.');
    }
    if (manifest.testResult.status !== 'PASSED' || manifest.testResult.exitCode !== 0) {
      reasons.push('VERIFIED status requires baseline pytest execution status === PASSED and exitCode === 0.');
    }
    if (!manifest.verifiedAt) {
      reasons.push('VERIFIED status requires a verifiedAt timestamp.');
    }
  }
  return { valid: reasons.length === 0, reasons };
}

void (0 as unknown as AlternativeImplementationReport | ReadinessDimensionStatus | RegressionIntegrityReport | RepairRecord | ReproducibilityReport | QualityEvaluationReport);
