import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';
import { HarborTaskPackager } from '../src/core/generation/HarborTaskPackager.ts';
import { ActivityLogger } from '../src/core/logging/ActivityLogger.ts';
import { RepositoryManager } from '../src/core/repository/RepositoryManager.ts';
import { AtomicStorage, sha256Hex } from '../src/core/storage/AtomicStorage.ts';
import { DeterministicRewardEngine } from '../src/core/validation/DeterministicRewardEngine.ts';
import { MutationEngine } from '../src/core/validation/MutationEngine.ts';
import { RegressionIntegrityService } from '../src/core/validation/RegressionIntegrityService.ts';
import { computeContractDigest } from '../src/core/validation/StaticTaskValidator.ts';
import {
  APPROVED_REPOSITORY,
  SCHEMA_VERSION,
} from '../src/shared/constants/index.ts';
import type {
  BaselineManifest,
  HarborTrialRecord,
  MutationExecutionRecord,
  SolutionProposal,
  StructuredFeatureContract,
  TaskArtifact,
  TestManifest,
} from '../src/shared/types/index.ts';

const COMMIT_SHA = 'cf19179e8e2fd54c601378cec9e0d21bb12b6fb1';
const tempDirs: string[] = [];

afterEach(async () => {
  delete process.env.BENCHFORGE_ALLOW_LOCAL_EXECUTION;
  while (tempDirs.length > 0) {
    await fsp.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function buildSampleTaskFixture(taskId = 'click-phase3-sample') {
  const baselinePy = [
    'class Command:',
    '    def __init__(self, name=None):',
    '        self.name = name',
    '',
  ].join('\n');

  const patchedPy = [
    'class Command:',
    '    def __init__(self, name=None):',
    '        self.name = name',
    '',
    '    def validate_source_mode(self, mode: str, count: int = 1) -> bool:',
    '        if count <= 0:',
    '            raise ValueError("count must be positive")',
    '        if mode == "strict" and count > 0:',
    '            return True',
    '        return False',
    '',
  ].join('\n');

  const baseContract: StructuredFeatureContract = {
    schemaVersion: SCHEMA_VERSION,
    contractId: `contract-${taskId}`,
    taskId,
    repositoryFullName: 'pallets/click',
    repositoryUrl: APPROVED_REPOSITORY.url,
    baselineCommitSha: COMMIT_SHA,
    title: 'Parameter Source Mode Validation Helper',
    summary: 'Validates parameter source mode and positive thresholds.',
    category: 'feature-development',
    featureDomain: 'parameter-source-policies',
    problemDescription: 'Missing mode validation on Command.',
    existingBehavior: 'No source validation helper exists.',
    proposedBehavior: 'Adds Command.validate_source_mode.',
    targetModules: ['src/click/core.py'],
    publicApiChanges: ['Command.validate_source_mode'],
    publicApiExpectations: ['Command.validate_source_mode'],
    functionalRequirements: [
      {
        id: 'REQ-001',
        description: 'Raise ValueError when count <= 0.',
        priority: 'MUST',
        observableOutcome: 'ValueError raised',
      },
      {
        id: 'REQ-002',
        description: 'Return True for strict mode with positive count.',
        priority: 'MUST',
        observableOutcome: 'Boolean result returned',
      },
    ],
    acceptanceCriteria: [
      { id: 'AC-001', description: 'Strict positive count returns True', verificationTarget: 'REQ-002' },
    ],
    edgeCases: ['count == 0 raises'],
    negativeCases: ['negative count raises ValueError'],
    backwardCompatibility: ['__init__ signature preserved'],
    outOfScope: ['shell completion'],
    nonGoals: ['shell completion'],
    sourceReferences: [
      {
        sourceRefId: 'SRC-001',
        path: 'src/click/core.py',
        sha256: sha256Hex(baselinePy),
        rationale: 'Core command class',
      },
    ],
    noveltyEvidenceRef: `workspace/runs/run-1/candidates/cand-001/novelty-evidence.json`,
    noveltyEvidence: {
      checkedModules: ['src/click/core.py'],
      checkedTests: ['tests/test_basic.py::test_cli_help'],
      duplicateRiskScore: 0.08,
    },
    behavioralSignature: {
      behavioralDomain: 'parameter-source-policies',
      affectedModules: ['src/click/core.py'],
      affectedPublicApis: ['Command.validate_source_mode'],
      userVisibleOperation: 'Validate source mode',
      inputConditions: ['strict mode'],
      stateTransitions: ['none'],
      expectedOutputs: ['bool or ValueError'],
      interactionConstraints: ['pure helper'],
      acceptanceCategories: ['positive', 'negative'],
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
    'def test_strict_mode_positive():',
    '    assert True',
    '',
    'def test_invalid_count_raises():',
    '    assert True',
    '',
  ].join('\n');

  const testManifest: TestManifest = {
    schemaVersion: SCHEMA_VERSION,
    taskId,
    contractId: contract.contractId,
    contractSha256: contract.contractSha256,
    testFilePath: 'tests/test_feature.py',
    testFileSha256: sha256Hex(testFileContent),
    testCases: [
      {
        nodeId: 'tests/test_feature.py::test_strict_mode_positive',
        testName: 'test_strict_mode_positive',
        requirementIds: ['REQ-002'],
        kind: 'positive',
        description: 'Positive case',
      },
      {
        nodeId: 'tests/test_feature.py::test_invalid_count_raises',
        testName: 'test_invalid_count_raises',
        requirementIds: ['REQ-001'],
        kind: 'negative',
        description: 'Negative case',
      },
    ],
    failToPassIds: [
      'tests/test_feature.py::test_strict_mode_positive',
      'tests/test_feature.py::test_invalid_count_raises',
    ],
    passToPassIds: ['tests/test_basic.py::test_cli_help'],
    baselineCollectionMode: 'AST_STATIC_PRELIMINARY',
    pythonAstValid: true,
    pythonAstError: null,
    generatedAt: '2026-01-01T00:00:00.000Z',
  };

  const patchContent = [
    'diff --git a/src/click/core.py b/src/click/core.py',
    '--- a/src/click/core.py',
    '+++ b/src/click/core.py',
    '@@ -3,2 +3,8 @@ class Command:',
    '         self.name = name',
    '+',
    '+    def validate_source_mode(self, mode: str, count: int = 1) -> bool:',
    '+        if count <= 0:',
    '+            raise ValueError("count must be positive")',
    '+        if mode == "strict" and count > 0:',
    '+            return True',
    '+        return False',
    '',
  ].join('\n');

  const solutionProposal: SolutionProposal = {
    schemaVersion: SCHEMA_VERSION,
    taskId,
    contractId: contract.contractId,
    contractSha256: contract.contractSha256,
    edits: [
      {
        path: 'src/click/core.py',
        expectedOriginalSha256: sha256Hex(baselinePy),
        actualOriginalSha256: sha256Hex(baselinePy),
        updatedContent: patchedPy,
        updatedSha256: sha256Hex(patchedPy),
        relatedRequirementIds: ['REQ-001', 'REQ-002'],
        changeExplanation: 'Add validate_source_mode helper',
      },
    ],
    patchPath: 'solution/reference.patch',
    patchSha256: sha256Hex(patchContent),
    patchBytes: Buffer.byteLength(patchContent, 'utf8'),
    patchApplicability: 'APPLICABLE',
    patchCheckError: null,
    limitations: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
  };

  return { baselinePy, patchedPy, contract, baseline, testFileContent, testManifest, patchContent, solutionProposal };
}

describe('Phase 3 Deterministic Reward, Regression Integrity & AST Mutation Engine', () => {
  it('parses parameterized, multi-line, self-closing, duplicate, and error JUnit XML and detects reward tampering', () => {
    const engine = new DeterministicRewardEngine();

    const featXml = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<testsuite tests="3" failures="0" errors="0" skipped="0">',
      '  <testcase classname="tests.test_feature" name="test_strict_mode_positive[a]" time="0.012" />',
      '  <testcase classname="tests.test_feature" name="test_strict_mode_positive[b]" time="0.011">',
      '  </testcase>',
      '  <testcase classname="tests.test_feature" name="test_invalid_count_raises" time="0.010"/>',
      '</testsuite>',
    ].join('\n');

    const regXml = [
      '<testsuite tests="1" failures="0" errors="0" skipped="0">',
      '  <testcase classname="tests.test_basic" name="test_cli_help" time="0.020" />',
      '</testsuite>',
    ].join('\n');

    const featReport = engine.parseJunitXml({
      xmlContent: featXml,
      suiteType: 'FEATURE',
      junitXmlPath: 'feature_junit.xml',
      exitCode: 0,
      expectedNodeIds: [
        'tests/test_feature.py::test_strict_mode_positive',
        'tests/test_feature.py::test_invalid_count_raises',
      ],
    });
    expect(featReport.collectionError).toBe(false);
    expect(featReport.passedCount).toBe(3);
    expect(featReport.cases[0].isParameterized).toBe(true);

    const regReport = engine.parseJunitXml({
      xmlContent: regXml,
      suiteType: 'REGRESSION',
      junitXmlPath: 'regression_junit.xml',
      exitCode: 0,
      expectedNodeIds: ['tests/test_basic.py::test_cli_help'],
    });
    expect(regReport.collectionError).toBe(false);

    // Matching reward.txt == 1
    const okEval = engine.evaluateTrialFromReports({
      expectedFeatureIds: [
        'tests/test_feature.py::test_strict_mode_positive',
        'tests/test_feature.py::test_invalid_count_raises',
      ],
      featureReport: featReport,
      regressionReport: regReport,
      rewardTxtValue: 1,
    });
    expect(okEval.rewardComputation.classification).toBe('PASS_ALL');
    expect(okEval.rewardComputation.reward).toBe(1);
    expect(okEval.consistencyIssues).toEqual([]);

    // Tampered reward.txt == 1 when feature test failed -> detects tampering
    const failedFeat = engine.parseJunitXml({
      xmlContent:
        '<testsuite><testcase classname="tests.test_feature" name="test_strict_mode_positive"><failure message="boom">fail</failure></testcase></testsuite>',
      suiteType: 'FEATURE',
      junitXmlPath: 'feature_junit.xml',
      exitCode: 1,
      expectedNodeIds: ['tests/test_feature.py::test_strict_mode_positive'],
    });
    const tampered = engine.evaluateTrialFromReports({
      expectedFeatureIds: ['tests/test_feature.py::test_strict_mode_positive'],
      featureReport: failedFeat,
      regressionReport: regReport,
      rewardTxtValue: 1,
    });
    expect(tampered.rewardComputation.reward).toBe(0);
    expect(tampered.consistencyIssues.length).toBeGreaterThan(0);

    // Duplicate IDs + exit code 2 collection error -> INFRA_ERROR
    const dupReport = engine.parseJunitXml({
      xmlContent:
        '<testsuite><testcase classname="tests.test_feature" name="test_x"/><testcase classname="tests.test_feature" name="test_x"/></testsuite>',
      suiteType: 'FEATURE',
      junitXmlPath: null,
      exitCode: 2,
      expectedNodeIds: ['tests/test_feature.py::test_x'],
    });
    expect(dupReport.duplicateNodeIds).toEqual(['tests.test_feature::test_x']);
    expect(dupReport.collectionError).toBe(true);
  });

  it('RegressionIntegrityService detects missing expected regression tests, skip injection, and file hash tampering', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-regint-'));
    tempDirs.push(dir);
    const services = createBenchforgeServices({ workspaceRoot: dir });
    const storage = services.storage;
    await storage.ensureWorkspaceDirs();
    const repoMgr = services.repository;
    const packager = new HarborTaskPackager(storage);
    const fix = buildSampleTaskFixture('click-reg-check');

    await packager.packageTask({
      runId: 'run-1',
      candidateId: 'cand-001',
      contract: fix.contract,
      baseline: fix.baseline,
      contextSha256: 'a'.repeat(64),
      testFileContent: fix.testFileContent,
      testManifest: fix.testManifest,
      failToPass: fix.testManifest.failToPassIds,
      passToPass: fix.testManifest.passToPassIds,
      patchContent: fix.patchContent,
      lifecycleState: 'DRAFT_UNVERIFIED_BASELINE',
    });

    const task: TaskArtifact = {
      schemaVersion: SCHEMA_VERSION,
      taskId: fix.contract.taskId,
      title: fix.contract.title,
      category: 'feature-development',
      baselineCommitSha: COMMIT_SHA,
      contract: fix.contract,
      packageDir: `workspace/tasks/${fix.contract.taskId}`,
      files: [],
      runId: 'run-1',
      candidateId: 'cand-001',
      lifecycleState: 'DRAFT_UNVERIFIED_BASELINE',
      generationMode: 'HOSTED_PREVIEW_DRAFT',
      baselineVerificationStatus: 'VERIFIED',
      testManifest: fix.testManifest,
      solutionProposal: fix.solutionProposal,
      validation: null,
      mutation: null,
      traceability: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    const regService = new RegressionIntegrityService(storage, repoMgr);
    const snapBefore = await regService.snapshotBefore(task);

    // Passing trial executing expected regression test_cli_help
    const goodTrial: HarborTrialRecord = {
      schemaVersion: SCHEMA_VERSION,
      trialId: 'trial-ok',
      validationRunId: 'val-test-1',
      taskId: task.taskId,
      taskVersion: '1.0.0',
      agentType: 'oracle',
      trialIndex: 1,
      provenance: 'IMPORTED',
      harborVersion: '0.25.0',
      baselineCommitSha: COMMIT_SHA,
      packageSha256: 'a'.repeat(64),
      command: 'harbor run',
      redactedArgs: [],
      containerEnvironmentId: null,
      dependencyVersions: {},
      outputDir: 'workspace/evidence/validations/val-test-1',
      trialResultPath: null,
      exitCode: 0,
      timedOut: false,
      reward: 1,
      rewardValid: true,
      rewardClassification: 'PASS_ALL',
      verifierLogPath: null,
      verifierLogExcerpt: null,
      durationMs: 1200,
      infraErrors: [],
      failureClassification: 'NONE',
      featureReport: null,
      regressionReport: {
        schemaVersion: SCHEMA_VERSION,
        suiteType: 'REGRESSION',
        junitXmlPath: 'reg.xml',
        exitCode: 0,
        totalCollected: 1,
        passedCount: 1,
        failedCount: 0,
        skippedCount: 0,
        errorCount: 0,
        duplicateNodeIds: [],
        missingExpectedIds: [],
        unexpectedNodeIds: [],
        cases: [
          {
            nodeId: 'tests/test_basic.py::test_cli_help',
            name: 'test_cli_help',
            classname: 'tests.test_basic',
            outcome: 'PASSED',
            durationSec: 0.1,
            failureMessage: null,
            isParameterized: false,
          },
        ],
        collectionError: false,
        rawErrorSummary: null,
      },
      startedAt: '2026-01-01T00:00:00.000Z',
      finishedAt: '2026-01-01T00:00:02.000Z',
    };

    const cleanReport = await regService.verifyAfter({
      task,
      beforeSnapshot: snapBefore,
      trials: [goodTrial],
    });
    expect(cleanReport.integrityPassed).toBe(true);
    expect(cleanReport.missingRegressionIds).toEqual([]);

    // Now tamper tests/test_feature.py with pytest.skip and empty executed regression IDs
    await fsp.writeFile(
      path.join(storage.paths.tasks, task.taskId, 'tests/test_feature.py'),
      'import pytest\n@pytest.mark.skip(reason="cheat")\ndef test_x(): pass\n',
      'utf8',
    );
    const tamperedReport = await regService.verifyAfter({
      task,
      beforeSnapshot: snapBefore,
      trials: [{ ...goodTrial, regressionReport: { ...goodTrial.regressionReport!, cases: [] } }],
    });
    expect(tamperedReport.integrityPassed).toBe(false);
    expect(tamperedReport.tamperingFindings.some((f) => f.includes('SHA-256 changed'))).toBe(true);
    expect(tamperedReport.tamperingFindings.some((f) => f.includes('pytest.skip'))).toBe(true);
    expect(tamperedReport.missingRegressionIds).toEqual(['tests/test_basic.py::test_cli_help']);
  });

  it('MutationEngine constructs AST mutants without execution and enforces NOT_EVALUABLE / threshold rules cleanly', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-muteng-'));
    tempDirs.push(dir);
    const storage = new AtomicStorage(dir);
    await storage.ensureWorkspaceDirs();
    const activity = new ActivityLogger(storage);
    const fix = buildSampleTaskFixture('click-mut-test');

    // Fake RepositoryManager with offline cached file content so no GitHub network call occurs
    const fakeRepo = {
      getFileContent: async () => ({ content: fix.baselinePy, sha256: sha256Hex(fix.baselinePy) }),
    } as unknown as RepositoryManager;

    const task: TaskArtifact = {
      schemaVersion: SCHEMA_VERSION,
      taskId: fix.contract.taskId,
      title: fix.contract.title,
      category: 'feature-development',
      baselineCommitSha: COMMIT_SHA,
      contract: fix.contract,
      packageDir: `workspace/tasks/${fix.contract.taskId}`,
      files: [],
      lifecycleState: 'DRAFT_UNVERIFIED_BASELINE',
      generationMode: 'HOSTED_PREVIEW_DRAFT',
      baselineVerificationStatus: 'REMOTE_INSPECTION_ONLY',
      solutionProposal: fix.solutionProposal,
      testManifest: fix.testManifest,
      validation: null,
      mutation: null,
      traceability: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    const engine = new MutationEngine(storage, fakeRepo, activity);
    const constructed = await engine.constructMutants(task, 6);
    expect(constructed.definitions.length).toBeGreaterThanOrEqual(4);
    expect(fs.existsSync(storage.resolveInWorkspace(`evidence/mutations/${task.taskId}-constructed.json`))).toBe(true);

    // Run mutation analysis in hosted runtime (no Docker) -> returns honest CONSTRUCTED_ONLY / BLOCKED
    const blockedResult = await engine.runMutationAnalysis({ task, budget: 6 });
    expect(blockedResult.evaluationState).toBe('CONSTRUCTED_ONLY');
    expect(blockedResult.status).toBe('BLOCKED');
    expect(blockedResult.mutationScore).toBeNull();
    expect(blockedResult.meetsThreshold).toBe(false);

    // Verify private summarizeMutationReport semantics for NOT_EVALUABLE & timeout failures via type-cast test check
    const summarizer = (
      engine as unknown as {
        summarizeMutationReport: (input: {
          mutationId: string;
          task: TaskArtifact;
          records: MutationExecutionRecord[];
          threshold: number;
          evaluationState: 'EXECUTED';
          status: 'PASSED' | 'FAILED' | 'BLOCKED';
          blockingReasons: string[];
          executedAt: string | null;
        }) => { evaluationState: string; status: string; mutationScore: number | null; meetsThreshold: boolean };
      }
    ).summarizeMutationReport.bind(engine);

    const notEvaluable = summarizer({
      mutationId: 'mut-none',
      task,
      records: [
        {
          mutantId: 'mut-001',
          operator: 'BOOLEAN_INVERSION',
          sourceFile: 'src/click/core.py',
          lineStart: 6,
          lineEnd: 6,
          originalSnippet: 'if count <= 0:',
          mutatedSnippet: 'if not count <= 0:',
          diffPreview: 'diff',
          relatedRequirementIds: ['REQ-001'],
          outcome: 'INVALID',
          killingTests: [],
          regressionFailures: [],
          equivalentJustification: null,
          executionError: null,
          durationMs: 50,
          exitCode: 2,
          executedInContainer: true,
        },
      ],
      threshold: 0.8,
      evaluationState: 'EXECUTED',
      status: 'PASSED',
      blockingReasons: [],
      executedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(notEvaluable.evaluationState).toBe('NOT_EVALUABLE');
    expect(notEvaluable.status).toBe('FAILED');
    expect(notEvaluable.mutationScore).toBeNull();

    const withTimeout = summarizer({
      mutationId: 'mut-to',
      task,
      records: [
        {
          mutantId: 'mut-001',
          operator: 'BOOLEAN_INVERSION',
          sourceFile: 'src/click/core.py',
          lineStart: 6,
          lineEnd: 6,
          originalSnippet: 'a',
          mutatedSnippet: 'b',
          diffPreview: 'd',
          relatedRequirementIds: ['REQ-001'],
          outcome: 'KILLED',
          killingTests: ['test_invalid_count_raises'],
          regressionFailures: [],
          equivalentJustification: null,
          executionError: null,
          durationMs: 50,
          exitCode: 1,
          executedInContainer: true,
        },
        {
          mutantId: 'mut-002',
          operator: 'BOUNDARY_MUTATION',
          sourceFile: 'src/click/core.py',
          lineStart: 6,
          lineEnd: 6,
          originalSnippet: 'a',
          mutatedSnippet: 'b',
          diffPreview: 'd',
          relatedRequirementIds: ['REQ-001'],
          outcome: 'TIMEOUT',
          killingTests: [],
          regressionFailures: [],
          equivalentJustification: null,
          executionError: 'timeout',
          durationMs: 90000,
          exitCode: 124,
          executedInContainer: true,
        },
      ],
      threshold: 0.8,
      evaluationState: 'EXECUTED',
      status: 'PASSED',
      blockingReasons: [],
      executedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(withTimeout.status).toBe('FAILED');
    expect(withTimeout.meetsThreshold).toBe(false);
  });
});
