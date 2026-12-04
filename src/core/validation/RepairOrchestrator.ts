import crypto from 'node:crypto';
import { SCHEMA_VERSION } from '../../shared/constants/index.ts';
import type {
  FailureClassification,
  HarborTrialRecord,
  MutationResult,
  RepairRecord,
  TaskArtifact,
  ValidationStage,
} from '../../shared/types/index.ts';
import { AtomicStorage, sha256Hex } from '../storage/AtomicStorage.ts';

export class RepairOrchestrator {
  private readonly storage: AtomicStorage;

  constructor(storage: AtomicStorage) {
    this.storage = storage;
  }

  public classifyValidationFailure(input: {
    nopTrials: HarborTrialRecord[];
    oracleTrials: HarborTrialRecord[];
    mutation: MutationResult | null;
    infraErrors: string[];
  }): FailureClassification {
    if (
      input.infraErrors.length > 0 ||
      input.nopTrials.some((t) => t.failureClassification === 'ENVIRONMENT_CONFIGURATION') ||
      input.oracleTrials.some((t) => t.failureClassification === 'ENVIRONMENT_CONFIGURATION')
    ) {
      return 'ENVIRONMENT_CONFIGURATION';
    }

    if (
      input.nopTrials.some((t) => t.rewardClassification === 'INFRA_ERROR') ||
      input.oracleTrials.some((t) => t.rewardClassification === 'INFRA_ERROR')
    ) {
      return 'INFRA_ERROR';
    }

    if (
      input.nopTrials.some((t) => t.rewardClassification === 'REGRESSION_FAILURE') ||
      input.oracleTrials.some((t) => t.rewardClassification === 'REGRESSION_FAILURE')
    ) {
      return 'REGRESSION_FAILURE';
    }

    // Check NOP passing unexpectedly -> invalid generated test or upstream overlap!
    if (input.nopTrials.some((t) => t.reward !== null && t.reward > 0)) {
      return 'INVALID_GENERATED_TEST';
    }

    // Check Oracle failing -> incorrect reference patch
    if (input.oracleTrials.some((t) => t.reward === null || t.reward < 1)) {
      return 'INCORRECT_REFERENCE_IMPLEMENTATION';
    }

    if (input.mutation && (input.mutation.status !== 'PASSED' || !input.mutation.meetsThreshold)) {
      return 'WEAK_MUTATION_DETECTION';
    }

    return 'NONE';
  }

  public determineTargetAndRevalidation(category: FailureClassification): {
    targetArtifact: RepairRecord['targetArtifact'];
    revalidationStages: ValidationStage[];
  } {
    switch (category) {
      case 'ENVIRONMENT_CONFIGURATION':
      case 'INFRA_ERROR':
        return {
          targetArtifact: 'CONFIGURATION',
          revalidationStages: [
            'ENVIRONMENT_BUILD',
            'NOP_EXECUTION',
            'ORACLE_EXECUTION',
            'REGRESSION_INTEGRITY',
            'REPRODUCIBILITY_CHECK',
            'QUALITY_EVALUATION',
            'PASSPORT_GENERATION',
          ],
        };
      case 'PATCH_APPLICABILITY':
      case 'INCORRECT_REFERENCE_IMPLEMENTATION':
      case 'REGRESSION_FAILURE':
        return {
          targetArtifact: 'SOLUTION',
          revalidationStages: [
            'PATCH_APPLICABILITY',
            'ORACLE_EXECUTION',
            'REGRESSION_INTEGRITY',
            'MUTATION_GENERATION',
            'MUTATION_EXECUTION',
            'REPRODUCIBILITY_CHECK',
            'QUALITY_EVALUATION',
            'PASSPORT_GENERATION',
          ],
        };
      case 'INVALID_GENERATED_TEST':
      case 'MISSING_REQUIREMENT_COVERAGE':
      case 'WEAK_MUTATION_DETECTION':
        return {
          targetArtifact: 'TESTS',
          revalidationStages: [
            'TEST_COLLECTION',
            'NOP_EXECUTION',
            'ORACLE_EXECUTION',
            'REGRESSION_INTEGRITY',
            'MUTATION_GENERATION',
            'MUTATION_EXECUTION',
            'REPRODUCIBILITY_CHECK',
            'QUALITY_EVALUATION',
            'PASSPORT_GENERATION',
          ],
        };
      case 'AMBIGUOUS_FEATURE_SPECIFICATION':
        return {
          targetArtifact: 'CONTRACT',
          revalidationStages: [
            'PACKAGE_INTEGRITY',
            'TEST_COLLECTION',
            'NOP_EXECUTION',
            'ORACLE_EXECUTION',
            'REGRESSION_INTEGRITY',
            'MUTATION_GENERATION',
            'MUTATION_EXECUTION',
            'REPRODUCIBILITY_CHECK',
            'QUALITY_EVALUATION',
            'PASSPORT_GENERATION',
          ],
        };
      case 'UPSTREAM_FEATURE_OVERLAP':
      case 'DUPLICATE_BEHAVIOR':
      default:
        return {
          targetArtifact: 'REJECT',
          revalidationStages: [],
        };
    }
  }

  public async recordRepairEvent(input: {
    task: TaskArtifact;
    attemptNumber: number;
    failureCategory: FailureClassification;
    reason: string;
    modelUsed: string | null;
    tokensUsed: number;
    revisedArtifactHashes?: Record<string, string>;
    outcome: RepairRecord['outcome'];
  }): Promise<RepairRecord> {
    const plan = this.determineTargetAndRevalidation(input.failureCategory);
    const originalHashes: Record<string, string> = {};
    if ('contractSha256' in input.task.contract && input.task.contract.contractSha256) {
      originalHashes.contract = input.task.contract.contractSha256;
    }
    if (input.task.testManifest?.testFileSha256) {
      originalHashes.tests = input.task.testManifest.testFileSha256;
    }
    if (input.task.solutionProposal?.patchSha256) {
      originalHashes.solution = input.task.solutionProposal.patchSha256;
    }
    if (input.task.artifactManifest?.packageSha256) {
      originalHashes.package = input.task.artifactManifest.packageSha256;
    }

    const record: RepairRecord = {
      schemaVersion: SCHEMA_VERSION,
      repairId: `rep-${input.task.taskId}-${input.attemptNumber}-${crypto.randomBytes(2).toString('hex')}`,
      taskId: input.task.taskId,
      attemptNumber: input.attemptNumber,
      failureCategory: input.failureCategory,
      targetArtifact: plan.targetArtifact,
      reason: input.reason,
      originalArtifactHashes: originalHashes,
      revisedArtifactHashes: input.revisedArtifactHashes ?? {
        snapshotDigest: sha256Hex(JSON.stringify(originalHashes)),
      },
      hiddenTestsWithheldFromSolutionAuthor: true,
      modelUsed: input.modelUsed,
      tokensUsed: input.tokensUsed,
      priorCertificationInvalidated: true,
      revalidationStagesRequired: plan.revalidationStages,
      outcome: input.outcome,
      timestamp: new Date().toISOString(),
    };

    const existing =
      (await this.storage.readJson<RepairRecord[]>(`evidence/validations/${input.task.taskId}-repairs.json`)) ?? [];
    existing.push(record);
    await this.storage.writeJsonAtomic(`evidence/validations/${input.task.taskId}-repairs.json`, existing);
    return record;
  }
}
