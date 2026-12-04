import { SCHEMA_VERSION } from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  RequirementTraceability,
  SolutionProposal,
  StructuredFeatureContract,
  TestManifest,
} from '../../shared/types/index.ts';

export class TraceabilityService {
  public buildTraceabilityMatrix(options: {
    contract: StructuredFeatureContract;
    testManifest: TestManifest;
    solutionProposal: SolutionProposal;
  }): RequirementTraceability {
    const { contract, testManifest, solutionProposal } = options;
    const validReqIds = new Set(contract.functionalRequirements.map((r) => r.id));

    const mappings: RequirementTraceability['mappings'] = [];
    const unmappedRequirements: string[] = [];
    const superficialWarnings: string[] = [];

    for (const req of contract.functionalRequirements) {
      const matchingTests = testManifest.testCases.filter((tc) =>
        tc.requirementIds.includes(req.id),
      );
      const positiveTestIds = matchingTests
        .filter((tc) => tc.kind === 'positive' || tc.kind === 'compatibility')
        .map((tc) => tc.nodeId);
      const negativeTestIds = matchingTests
        .filter((tc) => tc.kind === 'negative' || tc.kind === 'boundary')
        .map((tc) => tc.nodeId);
      const testIdentifiers = matchingTests.map((tc) => tc.nodeId);

      const patchFiles = Array.from(
        new Set(
          solutionProposal.edits
            .filter((e) => e.relatedRequirementIds.includes(req.id))
            .map((e) => e.path),
        ),
      );

      if (testIdentifiers.length === 0) {
        unmappedRequirements.push(req.id);
      } else if (matchingTests.length === 1 && req.priority === 'MUST') {
        superficialWarnings.push(
          `${req.id} has only 1 associated test (${testIdentifiers[0]}); consider adding boundary/negative coverage.`,
        );
      }

      if (patchFiles.length === 0) {
        superficialWarnings.push(`${req.id} has no explicit reference edit mapping in SolutionProposal.`);
      }

      const reviewStatus =
        testIdentifiers.length === 0
          ? 'INCOMPLETE'
          : patchFiles.length === 0
            ? 'FLAGGED'
            : 'MAPPED';

      mappings.push({
        requirementId: req.id,
        requirementDescription: req.description,
        testIdentifiers,
        positiveTestIds,
        negativeTestIds,
        patchFiles,
        evidenceReferences: [
          `contract:${contract.contractSha256.slice(0, 12)}`,
          `tests:${testManifest.testFileSha256.slice(0, 12)}`,
          `patch:${solutionProposal.patchSha256.slice(0, 12)}`,
        ],
        reviewStatus,
        status: testIdentifiers.length > 0 && patchFiles.length > 0 ? 'PASSED' : 'FAILED',
      });
    }

    const unjustifiedTests = testManifest.testCases
      .filter((tc) => !tc.requirementIds.some((id) => validReqIds.has(id)))
      .map((tc) => tc.nodeId);

    const mappedCount = mappings.filter((m) => m.testIdentifiers.length > 0).length;
    const coverageRatio =
      contract.functionalRequirements.length > 0
        ? Number((mappedCount / contract.functionalRequirements.length).toFixed(4))
        : 0;

    const matrix: RequirementTraceability = {
      schemaVersion: SCHEMA_VERSION,
      taskId: contract.taskId,
      contractId: contract.contractId,
      mappings,
      unmappedRequirements,
      unjustifiedTests,
      superficialWarnings,
      coverageRatio,
      verificationLimitation:
        'Structural mapping coverage only. Actual runtime test effectiveness and mutation killing remain UNVERIFIED until Phase 3 Harbor execution.',
    };

    assertValidContract('RequirementTraceability', matrix);
    return matrix;
  }
}
