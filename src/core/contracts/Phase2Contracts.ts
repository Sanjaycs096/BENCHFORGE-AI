import type {
  BaselineManifest,
  FeatureContract,
  GenerationConfig,
  MutationResult,
  QualityPassport,
  RepositoryAnalysis,
  RequirementTraceability,
  TaskArtifact,
  ValidationResult,
} from '../../shared/types/index.ts';

export class PhaseNotImplementedError extends Error {
  public readonly phase: 'PHASE_2' | 'PHASE_3';
  public readonly code = 'PHASE_NOT_IMPLEMENTED';

  constructor(phase: 'PHASE_2' | 'PHASE_3', capability: string) {
    super(
      `${capability} belongs to ${phase.replace('_', ' ')} and is intentionally disabled in BENCHFORGE AI Phase 1.`,
    );
    this.phase = phase;
  }
}

export interface FeatureArchitectRole {
  readonly roleName: 'FEATURE_ARCHITECT';
  proposeFeatureContracts(input: {
    baseline: BaselineManifest;
    analysis: RepositoryAnalysis;
    config: GenerationConfig;
  }): Promise<FeatureContract[]>;
}

export interface TestAuthorRole {
  readonly roleName: 'TEST_AUTHOR';
  authorFeatureTests(input: {
    contract: FeatureContract;
    baseline: BaselineManifest;
    analysis: RepositoryAnalysis;
  }): Promise<{
    testFileContent: string;
    failToPassIds: string[];
    passToPassIds: string[];
    traceability: RequirementTraceability;
  }>;
}

export interface SolutionAuthorRole {
  readonly roleName: 'SOLUTION_AUTHOR';
  authorReferenceSolution(input: {
    contract: FeatureContract;
    baseline: BaselineManifest;
    analysis: RepositoryAnalysis;
  }): Promise<{
    referencePatch: string;
    solveScript: string;
  }>;
}

export interface QualityCriticRole {
  readonly roleName: 'QUALITY_CRITIC';
  auditTaskArtifact(input: {
    task: TaskArtifact;
    validation: ValidationResult;
    mutation: MutationResult | null;
  }): Promise<QualityPassport>;
}

export interface HarborValidationRunner {
  readonly harborPinnedVersion: '0.25.0';
  runTaskValidation(input: {
    task: TaskArtifact;
    baseline: BaselineManifest;
  }): Promise<ValidationResult>;
}

export interface MutationTestingEngine {
  runMutationSuite(input: {
    task: TaskArtifact;
    baseline: BaselineManifest;
  }): Promise<MutationResult>;
}
