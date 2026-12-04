import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HarborTaskPackager, computeHarborReward } from '../src/core/generation/HarborTaskPackager.ts';
import { buildZipBuffer, collectDirectoryZipEntries } from '../src/core/generation/ZipExporter.ts';
import { AtomicStorage, sha256Hex } from '../src/core/storage/AtomicStorage.ts';
import { StaticTaskValidator, computeContractDigest } from '../src/core/validation/StaticTaskValidator.ts';
import {
  APPROVED_REPOSITORY,
  REQUIRED_HARBOR_PACKAGE_FILES,
  SCHEMA_VERSION,
} from '../src/shared/constants/index.ts';
import type {
  BaselineManifest,
  NoveltyEvidence,
  RequirementTraceability,
  SolutionProposal,
  StructuredFeatureContract,
  TestManifest,
} from '../src/shared/types/index.ts';

const COMMIT_SHA = 'cf19179e8e2fd54c601378cec9e0d21bb12b6fb1';
const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fsp.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function buildFixture() {
  const baseContract: StructuredFeatureContract = {
    schemaVersion: SCHEMA_VERSION,
    contractId: 'contract-click-help-sections',
    taskId: 'click-help-sections',
    repositoryFullName: 'pallets/click',
    repositoryUrl: APPROVED_REPOSITORY.url,
    baselineCommitSha: COMMIT_SHA,
    title: 'Ordered Custom Help Section Grouping',
    summary: 'Allows commands to organize options into named help sections.',
    category: 'feature-development',
    featureDomain: 'help-presentation',
    problemDescription: 'Commands with many options lack structured section ordering.',
    existingBehavior: 'All options appear under a single Options section.',
    proposedBehavior: 'Option accepts help_section string rendered in insertion order.',
    targetModules: ['src/click/core.py'],
    publicApiChanges: ['click.Option(..., help_section: str | None = None)'],
    publicApiExpectations: ['click.Option(..., help_section: str | None = None)'],
    functionalRequirements: [
      {
        id: 'REQ-001',
        description: 'Render named help sections for options defining help_section.',
        priority: 'MUST',
        observableOutcome: 'CLI --help output shows custom section headers.',
      },
      {
        id: 'REQ-002',
        description: 'Preserve default Options header when help_section is omitted.',
        priority: 'MUST',
        observableOutcome: 'Existing CLI commands keep identical --help output.',
      },
    ],
    acceptanceCriteria: [
      {
        id: 'AC-001',
        description: 'Help text groups options under custom sections.',
        verificationTarget: 'REQ-001',
      },
    ],
    edgeCases: ['Whitespace-only help_section falls back cleanly.'],
    negativeCases: ['Non-string help_section raises TypeError.'],
    backwardCompatibility: ['Default --help output unchanged when help_section is None.'],
    outOfScope: ['Colorized ANSI theme customization.'],
    nonGoals: ['Colorized ANSI theme customization.'],
    sourceReferences: [
      {
        sourceRefId: 'SRC-00011122',
        path: 'src/click/core.py',
        sha256: 'a'.repeat(64),
        rationale: 'Option & Command formatting integration',
      },
    ],
    noveltyEvidenceRef: 'workspace/runs/run-1/candidates/cand-001/novelty-evidence.json',
    noveltyEvidence: {
      checkedModules: ['src/click/core.py'],
      checkedTests: ['tests/test_formatting.py::test_help_basic'],
      duplicateRiskScore: 0.08,
    },
    behavioralSignature: {
      behavioralDomain: 'help-presentation',
      affectedModules: ['src/click/core.py'],
      affectedPublicApis: ['Option.__init__', 'Command.format_options'],
      userVisibleOperation: 'Group CLI options into named sections in --help',
      inputConditions: ['Option configured with help_section="Auth"'],
      stateTransitions: ['Partition options by section preserving discovery order'],
      expectedOutputs: ['Dedicated Auth section header in help output'],
      interactionConstraints: ['Does not reorder options inside a section'],
      acceptanceCategories: ['positive', 'negative', 'compatibility'],
    },
    contractSha256: '0'.repeat(64),
    createdAt: '2026-01-01T00:00:00.000Z',
    frozenAt: '2026-01-01T00:00:00.000Z',
    reviewSummary: {
      reviewedByRole: 'RequirementCritic',
      issuesFound: 0,
      refinementsApplied: [],
      verdict: 'APPROVED',
    },
  };
  const contract: StructuredFeatureContract = {
    ...baseContract,
    contractSha256: computeContractDigest(baseContract),
  };

  const baseline: BaselineManifest = {
    schemaVersion: SCHEMA_VERSION,
    repositoryOwner: 'pallets',
    repositoryName: 'click',
    repositoryUrl: APPROVED_REPOSITORY.url,
    commitHash: COMMIT_SHA,
    selectedRelease: '8.5.1',
    releaseResolutionMethod: 'COMMIT_SHA',
    license: 'BSD-3-Clause',
    acquisitionMode: 'REMOTE_INSPECTION_ONLY',
    verificationStatus: 'REMOTE_INSPECTION_ONLY',
    workingTreeClean: null,
    localClonePath: null,
    testResult: {
      status: 'NOT_RUN',
      runner: 'pytest',
      exitCode: null,
      passedCount: null,
      failedCount: null,
      skippedCount: null,
      durationMs: null,
      logPath: null,
      command: null,
      errorMessage: null,
    },
    evidenceReferences: [],
    acquiredAt: '2026-01-01T00:00:00.000Z',
    verifiedAt: null,
    limitations: [],
  };

  const testFileContent = [
    'def test_custom_help_section_renders():',
    '    assert True',
    '',
    'def test_default_options_preserved():',
    '    assert True',
    '',
  ].join('\n');

  const testManifest: TestManifest = {
    schemaVersion: SCHEMA_VERSION,
    taskId: contract.taskId,
    contractId: contract.contractId,
    contractSha256: contract.contractSha256,
    testFilePath: 'tests/test_feature.py',
    testFileSha256: sha256Hex(testFileContent),
    testCases: [
      {
        nodeId: 'tests/test_feature.py::test_custom_help_section_renders',
        testName: 'test_custom_help_section_renders',
        requirementIds: ['REQ-001'],
        kind: 'positive',
        description: 'Custom help section appears',
      },
      {
        nodeId: 'tests/test_feature.py::test_default_options_preserved',
        testName: 'test_default_options_preserved',
        requirementIds: ['REQ-002'],
        kind: 'negative',
        description: 'Default preserved',
      },
    ],
    failToPassIds: [
      'tests/test_feature.py::test_custom_help_section_renders',
      'tests/test_feature.py::test_default_options_preserved',
    ],
    passToPassIds: ['tests/test_formatting.py::test_help_basic'],
    baselineCollectionMode: 'AST_STATIC_PRELIMINARY',
    pythonAstValid: true,
    pythonAstError: null,
    generatedAt: '2026-01-01T00:00:00.000Z',
  };

  const patchContent = [
    'diff --git a/src/click/core.py b/src/click/core.py',
    '--- a/src/click/core.py',
    '+++ b/src/click/core.py',
    '@@ -1,2 +1,3 @@',
    ' class Option:',
    '+    help_section = None',
    '     pass',
    '',
  ].join('\n');

  const solutionProposal: SolutionProposal = {
    schemaVersion: SCHEMA_VERSION,
    taskId: contract.taskId,
    contractId: contract.contractId,
    contractSha256: contract.contractSha256,
    edits: [
      {
        path: 'src/click/core.py',
        expectedOriginalSha256: 'a'.repeat(64),
        actualOriginalSha256: 'a'.repeat(64),
        updatedContent: 'class Option:\n    help_section = None\n    pass\n',
        updatedSha256: 'b'.repeat(64),
        relatedRequirementIds: ['REQ-001', 'REQ-002'],
        changeExplanation: 'Support help_section attribute on Option.',
      },
    ],
    patchPath: 'solution/reference.patch',
    patchSha256: sha256Hex(patchContent),
    patchBytes: Buffer.byteLength(patchContent, 'utf8'),
    patchApplicability: 'UNVERIFIED',
    patchCheckError: 'Preview mode skipped git apply --check.',
    limitations: ['Preview mode'],
    generatedAt: '2026-01-01T00:00:00.000Z',
  };

  const novelty: NoveltyEvidence = {
    schemaVersion: SCHEMA_VERSION,
    candidateId: 'cand-001',
    proposedTitle: contract.title,
    featureDomain: contract.featureDomain,
    baselineCommitSha: COMMIT_SHA,
    upstreamCommitSha: null,
    outcome: 'NO_MATCH_FOUND',
    duplicateRiskScore: 0.08,
    searchedFiles: ['src/click/core.py'],
    searchTerms: ['help_section', 'ordered'],
    sourceReferences: ['SRC-00011122:src/click/core.py'],
    matches: [],
    aiSemanticAssessment: {
      invoked: true,
      model: 'gemini-4-hydrogen',
      summary: 'Novel enhancement.',
      overlapsExistingBehavior: false,
    },
    rationale: 'Clean novelty check.',
    limitations: [],
    checkedAt: '2026-01-01T00:00:00.000Z',
  };

  const traceability: RequirementTraceability = {
    schemaVersion: SCHEMA_VERSION,
    taskId: contract.taskId,
    contractId: contract.contractId,
    mappings: [
      {
        requirementId: 'REQ-001',
        testIdentifiers: ['tests/test_feature.py::test_custom_help_section_renders'],
        patchFiles: ['src/click/core.py'],
        status: 'PASSED',
      },
      {
        requirementId: 'REQ-002',
        testIdentifiers: ['tests/test_feature.py::test_default_options_preserved'],
        patchFiles: ['src/click/core.py'],
        status: 'PASSED',
      },
    ],
    unmappedRequirements: [],
    unjustifiedTests: [],
    coverageRatio: 1,
  };

  return {
    contract,
    baseline,
    testFileContent,
    testManifest,
    patchContent,
    solutionProposal,
    novelty,
    traceability,
  };
}

describe('Harbor Packaging, Reward Computation, Static Validator & ZIP Exporter', () => {
  it('computes Harbor reward accurately across PASS_ALL, PARTIAL_FEATURE, REGRESSION_FAILURE, and INFRA_ERROR', () => {
    const passAll = computeHarborReward({
      expectedFeatureIds: ['t1', 't2'],
      executedFeatureResults: { t1: 'PASSED', t2: 'PASSED' },
      regressionExitCode: 0,
      regressionFailedCount: 0,
      regressionPassedCount: 40,
      featureCollectionError: false,
    });
    expect(passAll.validExecution).toBe(true);
    expect(passAll.classification).toBe('PASS_ALL');
    expect(passAll.reward).toBe(1);

    const partial = computeHarborReward({
      expectedFeatureIds: ['t1', 't2'],
      executedFeatureResults: { t1: 'PASSED', t2: 'FAILED' },
      regressionExitCode: 0,
      regressionFailedCount: 0,
      regressionPassedCount: 40,
      featureCollectionError: false,
    });
    expect(partial.validExecution).toBe(true);
    expect(partial.classification).toBe('PARTIAL_FEATURE');
    expect(partial.reward).toBe(0.5);

    const regFail = computeHarborReward({
      expectedFeatureIds: ['t1', 't2'],
      executedFeatureResults: { t1: 'PASSED', t2: 'PASSED' },
      regressionExitCode: 1,
      regressionFailedCount: 1,
      regressionPassedCount: 39,
      featureCollectionError: false,
    });
    expect(regFail.validExecution).toBe(true);
    expect(regFail.classification).toBe('REGRESSION_FAILURE');
    expect(regFail.reward).toBe(0);

    const infraMissing = computeHarborReward({
      expectedFeatureIds: ['t1', 't2'],
      executedFeatureResults: { t1: 'PASSED' },
      regressionExitCode: 0,
      regressionFailedCount: 0,
      regressionPassedCount: 40,
      featureCollectionError: false,
    });
    expect(infraMissing.validExecution).toBe(false);
    expect(infraMissing.classification).toBe('INFRA_ERROR');
    expect(infraMissing.reward).toBeNull();

    const infraExit2 = computeHarborReward({
      expectedFeatureIds: ['t1'],
      executedFeatureResults: { t1: 'PASSED' },
      regressionExitCode: 2,
      regressionFailedCount: 0,
      regressionPassedCount: 0,
      featureCollectionError: true,
    });
    expect(infraExit2.validExecution).toBe(false);
    expect(infraExit2.reward).toBeNull();
  });

  it('HarborTaskPackager writes all 9 files with valid TOML and StaticTaskValidator passes while recording HARBOR_RUNTIME_EXECUTION=NOT_PERFORMED', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-pack-'));
    tempDirs.push(dir);
    const storage = new AtomicStorage(dir);
    const packager = new HarborTaskPackager(storage);
    const validator = new StaticTaskValidator();
    const fix = buildFixture();

    const pkg = await packager.packageTask({
      runId: 'run-1',
      candidateId: 'cand-001',
      contract: fix.contract,
      baseline: fix.baseline,
      contextSha256: 'c'.repeat(64),
      testFileContent: fix.testFileContent,
      testManifest: fix.testManifest,
      failToPass: fix.testManifest.failToPassIds,
      passToPass: fix.testManifest.passToPassIds,
      patchContent: fix.patchContent,
      lifecycleState: 'DRAFT_UNVERIFIED_BASELINE',
    });

    expect(pkg.files).toEqual([...REQUIRED_HARBOR_PACKAGE_FILES]);
    const taskAbsDir = path.join(storage.paths.tasks, fix.contract.taskId);
    for (const rel of REQUIRED_HARBOR_PACKAGE_FILES) {
      expect(fs.existsSync(path.join(taskAbsDir, rel))).toBe(true);
    }

    const report = await validator.validatePackage({
      taskAbsDir,
      expectedCommitSha: COMMIT_SHA,
      contract: fix.contract,
      novelty: fix.novelty,
      diversityDecision: {
        candidateId: 'cand-001',
        title: fix.contract.title,
        domain: fix.contract.featureDomain,
        decision: 'ACCEPTED',
        maxSimilarityToAccepted: 0.1,
        mostSimilarCandidateId: null,
        reason: 'Distinct',
      },
      testManifest: fix.testManifest,
      solutionProposal: fix.solutionProposal,
      traceability: fix.traceability,
    });

    expect(report.overallStatus).toBe('PASSED');
    expect(report.harborRuntimeChecked).toBe(false);
    const harborCheck = report.checks.find((c) => c.checkId === 'HARBOR_RUNTIME_EXECUTION');
    expect(harborCheck?.status).toBe('NOT_PERFORMED');
  });

  it('StaticTaskValidator catches tampered contractSha256, secret leaks, instruction leakage, and missing files', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-val-fail-'));
    tempDirs.push(dir);
    const storage = new AtomicStorage(dir);
    const packager = new HarborTaskPackager(storage);
    const validator = new StaticTaskValidator();
    const fix = buildFixture();

    await packager.packageTask({
      runId: 'run-1',
      candidateId: 'cand-001',
      contract: fix.contract,
      baseline: fix.baseline,
      contextSha256: 'c'.repeat(64),
      testFileContent: fix.testFileContent,
      testManifest: fix.testManifest,
      failToPass: fix.testManifest.failToPassIds,
      passToPass: fix.testManifest.passToPassIds,
      patchContent: fix.patchContent,
      lifecycleState: 'DRAFT_UNVERIFIED_BASELINE',
    });

    const taskAbsDir = path.join(storage.paths.tasks, fix.contract.taskId);
    // Tamper instruction.md with leaked diff + fake Google API key
    await fsp.writeFile(
      path.join(taskAbsDir, 'instruction.md'),
      '# Title\n\ndiff --git a/src/click/core.py b/src/click/core.py\nAIzaSyDemoSecretKey1234567890123456\n',
      'utf8',
    );
    await fsp.rm(path.join(taskAbsDir, 'tests/pass_to_pass.json'));

    const failed = await validator.validatePackage({
      taskAbsDir,
      expectedCommitSha: COMMIT_SHA,
      contract: { ...fix.contract, contractSha256: 'f'.repeat(64) },
      novelty: fix.novelty,
      diversityDecision: null,
      testManifest: fix.testManifest,
      solutionProposal: fix.solutionProposal,
      traceability: fix.traceability,
    });

    expect(failed.overallStatus).toBe('FAILED');
    expect(failed.blockingFailures.some((f) => f.includes('REQUIRED_FILES_PRESENT'))).toBe(true);
    expect(failed.blockingFailures.some((f) => f.includes('CONTRACT_HASH_MATCH'))).toBe(true);
    expect(failed.blockingFailures.some((f) => f.includes('AGENT_ARTIFACT_ISOLATION'))).toBe(true);
    expect(failed.blockingFailures.some((f) => f.includes('NO_CREDENTIALS_EXPOSED'))).toBe(true);
  });

  it('ZipExporter creates valid PK ZIP buffers with central directory & EOCD and rejects path traversal', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-zip-'));
    tempDirs.push(dir);
    await fsp.mkdir(path.join(dir, 'sub'), { recursive: true });
    await fsp.writeFile(path.join(dir, 'instruction.md'), '# Hello Benchforge\n', 'utf8');
    await fsp.writeFile(path.join(dir, 'sub/data.json'), '{"ok":true}\n', 'utf8');

    const entries = await collectDirectoryZipEntries(dir, 'click-task');
    expect(entries.map((e) => e.archivePath)).toEqual([
      'click-task/instruction.md',
      'click-task/sub/data.json',
    ]);

    const zipBuf = buildZipBuffer(entries);
    expect(zipBuf.subarray(0, 4).readUInt32LE(0)).toBe(0x04034b50); // PK\x03\x04
    expect(zipBuf.includes(Buffer.from([0x50, 0x4b, 0x01, 0x02]))).toBe(true); // Central directory
    expect(zipBuf.subarray(zipBuf.length - 22, zipBuf.length - 18).readUInt32LE(0)).toBe(0x06054b50); // EOCD

    expect(() =>
      buildZipBuffer([{ archivePath: '../escape.txt', content: Buffer.from('bad') }]),
    ).toThrow(/Unsafe archive path/);
  });
});
