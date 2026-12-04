import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';
import { HarborTaskPackager } from '../src/core/generation/HarborTaskPackager.ts';
import { buildZipBuffer } from '../src/core/generation/ZipExporter.ts';
import { sha256Hex } from '../src/core/storage/AtomicStorage.ts';
import { computeContractDigest } from '../src/core/validation/StaticTaskValidator.ts';
import { createApp } from '../src/server/app.ts';
import {
  APPROVED_REPOSITORY,
  SCHEMA_VERSION,
} from '../src/shared/constants/index.ts';
import type {
  BaselineManifest,
  GenerationRunManifest,
  MutationResult,
  NoveltyEvidence,
  RequirementTraceability,
  SolutionProposal,
  StaticValidationReport,
  StructuredFeatureContract,
  TaskArtifact,
  TestManifest,
} from '../src/shared/types/index.ts';

const COMMIT_SHA = 'cf19179e8e2fd54c601378cec9e0d21bb12b6fb1';
const tempDirs: string[] = [];

beforeEach(() => {
  process.env.GEMINI_API_KEY = 'test-only-dummy-key';
});

afterEach(async () => {
  delete process.env.GEMINI_API_KEY;
  delete process.env.BENCHFORGE_ALLOW_LOCAL_EXECUTION;
  while (tempDirs.length > 0) {
    await fsp.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function seedTaskInWorkspace(dir: string, taskId: string, verifiedBaseline = true) {
  const services = createBenchforgeServices({ workspaceRoot: dir });
  await services.storage.ensureWorkspaceDirs();

  const baseline: BaselineManifest = {
    schemaVersion: SCHEMA_VERSION,
    repositoryOwner: 'pallets',
    repositoryName: 'click',
    repositoryUrl: APPROVED_REPOSITORY.url,
    commitHash: COMMIT_SHA,
    selectedRelease: '8.5.1',
    releaseResolutionMethod: 'COMMIT_SHA',
    license: 'BSD-3-Clause',
    acquisitionMode: verifiedBaseline ? 'LOCAL_GIT_CLONE' : 'REMOTE_INSPECTION_ONLY',
    verificationStatus: verifiedBaseline ? 'VERIFIED' : 'REMOTE_INSPECTION_ONLY',
    workingTreeClean: verifiedBaseline ? true : null,
    localClonePath: null,
    testResult: {
      status: verifiedBaseline ? 'PASSED' : 'NOT_RUN',
      runner: 'pytest',
      exitCode: verifiedBaseline ? 0 : null,
      passedCount: verifiedBaseline ? 40 : null,
      failedCount: verifiedBaseline ? 0 : null,
      skippedCount: verifiedBaseline ? 0 : null,
      durationMs: verifiedBaseline ? 500 : null,
      logPath: null,
      command: null,
      errorMessage: null,
    },
    evidenceReferences: [],
    acquiredAt: '2026-01-01T00:00:00.000Z',
    verifiedAt: verifiedBaseline ? '2026-01-01T00:01:00.000Z' : null,
    limitations: [],
  };
  await services.storage.writeJsonAtomic('evidence/baseline-manifest.json', baseline);

  const baseContract: StructuredFeatureContract = {
    schemaVersion: SCHEMA_VERSION,
    contractId: `contract-${taskId}`,
    taskId,
    repositoryFullName: 'pallets/click',
    repositoryUrl: APPROVED_REPOSITORY.url,
    baselineCommitSha: COMMIT_SHA,
    title: `Feature Task ${taskId}`,
    summary: `Implements ${taskId} safely.`,
    category: 'feature-development',
    featureDomain: 'parameter-source-policies',
    problemDescription: 'Problem description',
    existingBehavior: 'Existing behavior',
    proposedBehavior: 'Proposed behavior',
    targetModules: ['src/click/core.py'],
    publicApiChanges: ['Command.check_source'],
    publicApiExpectations: ['Command.check_source'],
    functionalRequirements: [
      { id: 'REQ-001', description: 'Req 1', priority: 'MUST', observableOutcome: 'Out 1' },
      { id: 'REQ-002', description: 'Req 2', priority: 'MUST', observableOutcome: 'Out 2' },
    ],
    acceptanceCriteria: [{ id: 'AC-001', description: 'AC 1', verificationTarget: 'REQ-001' }],
    edgeCases: ['empty'],
    negativeCases: ['invalid'],
    backwardCompatibility: ['unchanged'],
    outOfScope: ['none'],
    nonGoals: ['none'],
    sourceReferences: [{ sourceRefId: 'SRC-1', path: 'src/click/core.py', sha256: 'a'.repeat(64), rationale: 'core' }],
    noveltyEvidenceRef: 'workspace/runs/run-1/candidates/cand-001/novelty-evidence.json',
    noveltyEvidence: { checkedModules: ['src/click/core.py'], checkedTests: [], duplicateRiskScore: 0.06 },
    behavioralSignature: {
      behavioralDomain: 'parameter-source-policies',
      affectedModules: ['src/click/core.py'],
      affectedPublicApis: ['Command.check_source'],
      userVisibleOperation: 'Check source',
      inputConditions: ['c'],
      stateTransitions: ['s'],
      expectedOutputs: ['o'],
      interactionConstraints: ['i'],
      acceptanceCategories: ['positive', 'negative'],
    },
    contractSha256: '0'.repeat(64),
    createdAt: '2026-01-01T00:00:00.000Z',
    frozenAt: '2026-01-01T00:00:00.000Z',
    reviewSummary: { reviewedByRole: 'RequirementCritic', issuesFound: 0, refinementsApplied: [], verdict: 'APPROVED' },
  };
  const contract: StructuredFeatureContract = { ...baseContract, contractSha256: computeContractDigest(baseContract) };

  const testFileContent = 'def test_feature_one():\n    assert True\n\ndef test_feature_two():\n    assert True\n';
  const testManifest: TestManifest = {
    schemaVersion: SCHEMA_VERSION,
    taskId,
    contractId: contract.contractId,
    contractSha256: contract.contractSha256,
    testFilePath: 'tests/test_feature.py',
    testFileSha256: sha256Hex(testFileContent),
    testCases: [
      {
        nodeId: 'tests/test_feature.py::test_feature_one',
        testName: 'test_feature_one',
        requirementIds: ['REQ-001'],
        kind: 'positive',
        description: 'Feature 1',
      },
      {
        nodeId: 'tests/test_feature.py::test_feature_two',
        testName: 'test_feature_two',
        requirementIds: ['REQ-002'],
        kind: 'negative',
        description: 'Feature 2',
      },
    ],
    failToPassIds: [
      'tests/test_feature.py::test_feature_one',
      'tests/test_feature.py::test_feature_two',
    ],
    passToPassIds: ['tests/test_basic.py::test_cli_help'],
    baselineCollectionMode: 'LOCAL_PYTEST_RECONCILED',
    pythonAstValid: true,
    pythonAstError: null,
    generatedAt: '2026-01-01T00:00:00.000Z',
  };

  const patchContent = [
    'diff --git a/src/click/core.py b/src/click/core.py',
    '--- a/src/click/core.py',
    '+++ b/src/click/core.py',
    '@@ -1,2 +1,4 @@',
    ' class Command:',
    '+    def check_source(self):',
    '+        return True',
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
        expectedOriginalSha256: 'a'.repeat(64),
        actualOriginalSha256: 'a'.repeat(64),
        updatedContent: 'class Command:\n    def check_source(self):\n        return True\n',
        updatedSha256: 'b'.repeat(64),
        relatedRequirementIds: ['REQ-001', 'REQ-002'],
        changeExplanation: 'Add check_source',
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

  const novelty: NoveltyEvidence = {
    schemaVersion: SCHEMA_VERSION,
    candidateId: 'cand-001',
    proposedTitle: contract.title,
    featureDomain: contract.featureDomain,
    baselineCommitSha: COMMIT_SHA,
    upstreamCommitSha: null,
    outcome: 'NO_MATCH_FOUND',
    duplicateRiskScore: 0.05,
    searchedFiles: ['src/click/core.py'],
    searchTerms: ['check_source'],
    sourceReferences: ['SRC-1'],
    matches: [],
    aiSemanticAssessment: { invoked: true, model: 'gemini-4-hydrogen', summary: 'Novel', overlapsExistingBehavior: false },
    rationale: 'Novel',
    limitations: [],
    checkedAt: '2026-01-01T00:00:00.000Z',
  };

  const traceability: RequirementTraceability = {
    schemaVersion: SCHEMA_VERSION,
    taskId,
    contractId: contract.contractId,
    mappings: [
      { requirementId: 'REQ-001', testIdentifiers: ['tests/test_feature.py::test_feature_one'], patchFiles: ['src/click/core.py'], status: 'PASSED' },
      { requirementId: 'REQ-002', testIdentifiers: ['tests/test_feature.py::test_feature_two'], patchFiles: ['src/click/core.py'], status: 'PASSED' },
    ],
    unmappedRequirements: [],
    unjustifiedTests: [],
    coverageRatio: 1,
  };

  const staticValidation: StaticValidationReport = {
    schemaVersion: SCHEMA_VERSION,
    taskId,
    baselineCommitSha: COMMIT_SHA,
    overallStatus: 'PASSED',
    pythonAstChecked: true,
    patchApplyChecked: true,
    harborRuntimeChecked: false,
    checks: [],
    blockingFailures: [],
    notPerformedChecks: ['HARBOR_RUNTIME_EXECUTION'],
    validatedAt: '2026-01-01T00:00:00.000Z',
  };

  const packager = new HarborTaskPackager(services.storage);
  const pkg = await packager.packageTask({
    runId: 'run-1',
    candidateId: 'cand-001',
    contract,
    baseline,
    contextSha256: 'c'.repeat(64),
    testFileContent,
    testManifest,
    failToPass: testManifest.failToPassIds,
    passToPass: testManifest.passToPassIds,
    patchContent,
    lifecycleState: 'AWAITING_HARBOR_VALIDATION',
  });

  const task: TaskArtifact = {
    schemaVersion: SCHEMA_VERSION,
    taskId,
    title: contract.title,
    category: 'feature-development',
    baselineCommitSha: COMMIT_SHA,
    contract,
    packageDir: pkg.packageDirRel,
    files: pkg.files,
    runId: 'run-1',
    candidateId: 'cand-001',
    lifecycleState: 'AWAITING_HARBOR_VALIDATION',
    generationMode: 'LOCAL_VERIFIED',
    baselineVerificationStatus: verifiedBaseline ? 'VERIFIED' : 'REMOTE_INSPECTION_ONLY',
    novelty,
    behavioralSignature: contract.behavioralSignature,
    staticValidation,
    testManifest,
    solutionProposal,
    artifactManifest: pkg.manifest,
    validation: null,
    mutation: null,
    traceability,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  await services.tasks.registerTask(task);
  return { services, task, packageSha256: pkg.manifest.packageSha256 };
}

function makeGoodImportPayload(taskId: string, packageSha256: string, contractSha256: string) {
  const nopFeatXml = [
    '<testsuite tests="2" failures="2" errors="0" skipped="0">',
    '  <testcase classname="tests.test_feature" name="test_feature_one"><failure message="missing"/></testcase>',
    '  <testcase classname="tests.test_feature" name="test_feature_two"><failure message="missing"/></testcase>',
    '</testsuite>',
  ].join('\n');
  const oracleFeatXml = [
    '<testsuite tests="2" failures="0" errors="0" skipped="0">',
    '  <testcase classname="tests.test_feature" name="test_feature_one" />',
    '  <testcase classname="tests.test_feature" name="test_feature_two" />',
    '</testsuite>',
  ].join('\n');
  const regXml = [
    '<testsuite tests="1" failures="0" errors="0" skipped="0">',
    '  <testcase classname="tests.test_basic" name="test_cli_help" />',
    '</testsuite>',
  ].join('\n');

  const buildTrial = (trialId: string, agentType: 'nop' | 'oracle', idx: number, reward: 0 | 1) => ({
    schemaVersion: SCHEMA_VERSION,
    trialId,
    validationRunId: `imp-${taskId}`,
    taskId,
    taskVersion: '1.0.0',
    agentType,
    trialIndex: idx,
    provenance: 'IMPORTED' as const,
    harborVersion: '0.25.0',
    baselineCommitSha: COMMIT_SHA,
    packageSha256,
    command: `harbor run -p tasks/${taskId} -a ${agentType} -k 1 -o out --no-delete -y`,
    redactedArgs: [],
    containerEnvironmentId: null,
    dependencyVersions: {},
    outputDir: `workspace/evidence/validations/imp-${taskId}`,
    trialResultPath: null,
    exitCode: 0,
    timedOut: false,
    reward,
    rewardValid: true,
    rewardClassification: reward === 1 ? ('PASS_ALL' as const) : ('REGRESSION_FAILURE' as const),
    verifierLogPath: null,
    verifierLogExcerpt: null,
    durationMs: 1100,
    infraErrors: [],
    failureClassification: 'NONE' as const,
    featureReport: null,
    regressionReport: null,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:00:02.000Z',
  });

  const mutation: MutationResult = {
    schemaVersion: SCHEMA_VERSION,
    mutationId: `mut-${taskId}`,
    taskId,
    status: 'PASSED',
    provenance: 'IMPORTED',
    evaluationState: 'EXECUTED',
    categories: ['BOOLEAN_INVERSION', 'RETURN_VALUE_MUTATION'],
    generatedMutants: 5,
    killedMutants: 5,
    survivingMutants: 0,
    invalidMutants: 0,
    equivalentMutants: 0,
    unresolvedMutants: 0,
    timeoutMutants: 0,
    mutationScore: 1,
    thresholdUsed: 0.8,
    meetsThreshold: true,
    mutants: [
      {
        mutantId: 'mut-001',
        operator: 'RETURN_VALUE_MUTATION',
        sourceFile: 'src/click/core.py',
        lineStart: 3,
        lineEnd: 3,
        originalSnippet: 'return True',
        mutatedSnippet: 'return False',
        diffPreview: '--- a/src/click/core.py\n+++ b/src/click/core.py',
        relatedRequirementIds: ['REQ-001', 'REQ-002'],
        outcome: 'KILLED',
        killingTests: ['test_feature_one'],
        regressionFailures: [],
        equivalentJustification: null,
        executionError: null,
        durationMs: 120,
        exitCode: 1,
        executedInContainer: true,
      },
    ],
    testToMutantMap: [],
    executedAt: '2026-01-01T00:01:00.000Z',
  };

  return {
    manifest: {
      taskId,
      baselineCommitSha: COMMIT_SHA,
      packageSha256,
      contractSha256,
      harborVersion: '0.25.0',
      baselineVerifiedOnRunner: true,
      trials: [
        buildTrial(`${taskId}-nop-1`, 'nop', 1, 0),
        buildTrial(`${taskId}-nop-2`, 'nop', 2, 0),
        buildTrial(`${taskId}-oracle-1`, 'oracle', 1, 1),
        buildTrial(`${taskId}-oracle-2`, 'oracle', 2, 1),
      ],
      mutation,
    },
    xmlByTrial: {
      [`${taskId}-nop-1`]: { feat: nopFeatXml, reg: regXml },
      [`${taskId}-nop-2`]: { feat: nopFeatXml, reg: regXml },
      [`${taskId}-oracle-1`]: { feat: oracleFeatXml, reg: regXml },
      [`${taskId}-oracle-2`]: { feat: oracleFeatXml, reg: regXml },
    },
  };
}

describe('Phase 3 Quality Certification, Passports, Collection, ZIP/JSON Import & Checkpoint Recovery', () => {
  it('promotes a task to CERTIFIED via ZIP evidence import, verifies Passport integrity, detects STALE on edit, and enforces Collection >=5', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-p3-import-'));
    tempDirs.push(dir);
    const { services, task, packageSha256 } = await seedTaskInWorkspace(dir, 'click-cert-one', true);

    const { app } = createApp(services);
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('bad address');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const contractSha =
        'contractSha256' in task.contract ? task.contract.contractSha256! : '0'.repeat(64);
      const payload = makeGoodImportPayload(task.taskId, packageSha256, contractSha);
      const zipEntries = [
        {
          archivePath: 'bundle/import-manifest.json',
          content: Buffer.from(JSON.stringify(payload.manifest), 'utf8'),
        },
        ...Object.entries(payload.xmlByTrial).flatMap(([trialId, xmls]) => [
          { archivePath: `bundle/trials/${trialId}/feature_junit.xml`, content: Buffer.from(xmls.feat, 'utf8') },
          { archivePath: `bundle/trials/${trialId}/regression_junit.xml`, content: Buffer.from(xmls.reg, 'utf8') },
        ]),
      ];
      const zipBuf = buildZipBuffer(zipEntries);

      // Upload ZIP evidence via HTTP API
      const importRes = await fetch(`${baseUrl}/api/evidence/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: new Uint8Array(zipBuf),
      });
      expect(importRes.status).toBe(200);
      const importJson = (await importRes.json()) as {
        data: {
          certificationState: string;
          importRecord: { provenance: string; verificationPassed: boolean };
          task: { qualityEvaluation: { qualityIndex: number; mandatoryGatesPassed: boolean } };
        };
      };
      expect(importJson.data.certificationState).toBe('CERTIFIED');
      expect(importJson.data.importRecord.provenance).toBe('IMPORTED');
      expect(importJson.data.importRecord.verificationPassed).toBe(true);
      expect(importJson.data.task.qualityEvaluation.mandatoryGatesPassed).toBe(true);
      expect(importJson.data.task.qualityEvaluation.qualityIndex).toBeGreaterThanOrEqual(85);

      // Verify Quality Passport is valid and collection has 1/5 certified -> INCOMPLETE
      const verifyRes = await fetch(`${baseUrl}/api/passports/${task.taskId}/verify`, { method: 'POST' });
      expect(verifyRes.status).toBe(200);
      const verifyJson = (await verifyRes.json()) as { data: { valid: boolean; stale: boolean } };
      expect(verifyJson.data.valid).toBe(true);
      expect(verifyJson.data.stale).toBe(false);

      const colRes = await fetch(`${baseUrl}/api/collection`);
      expect(colRes.status).toBe(200);
      const colJson = (await colRes.json()) as {
        data: { status: string; certifiedCount: number; targetCount: number };
      };
      expect(colJson.data.status).toBe('INCOMPLETE');
      expect(colJson.data.certifiedCount).toBe(1);
      expect(colJson.data.targetCount).toBe(5);

      // Reject mismatched packageSha256 cleanly (409)
      const badJsonRes = await fetch(`${baseUrl}/api/evidence/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload.manifest, packageSha256: 'deadbeef'.repeat(8) }),
      });
      expect(badJsonRes.status).toBe(409);

      // Tamper package file on disk -> verifyPassport detects STALE
      await fsp.appendFile(
        services.storage.resolveInWorkspace(`tasks/${task.taskId}/instruction.md`),
        '\n<!-- tampered -->\n',
        'utf8',
      );
      const staleRes = await fetch(`${baseUrl}/api/passports/${task.taskId}/verify`, { method: 'POST' });
      const staleJson = (await staleRes.json()) as { data: { valid: boolean; stale: boolean; reasons: string[] } };
      expect(staleJson.data.stale).toBe(true);
      expect(staleJson.data.valid).toBe(false);
      expect(staleJson.data.reasons.some((r) => r.includes('changed on disk'))).toBe(true);
    } finally {
      server.close();
    }
  });

  it('CollectionValidator marks COMPLETE only when >=5 valid non-stale CERTIFIED tasks exist under verified baseline', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-col5-'));
    tempDirs.push(dir);
    let sharedServices: ReturnType<typeof createBenchforgeServices> | null = null;

    for (let i = 1; i <= 5; i++) {
      const seeded = await seedTaskInWorkspace(dir, `click-batch-${i}`, true);
      sharedServices = seeded.services;
      const contractSha =
        'contractSha256' in seeded.task.contract ? seeded.task.contract.contractSha256! : '0'.repeat(64);
      const p = makeGoodImportPayload(seeded.task.taskId, seeded.packageSha256, contractSha);
      const parsedTrials = p.manifest.trials.map((t) => ({
        ...t,
        featureReport: seeded.services.rewardEngine.parseJunitXml({
          xmlContent: p.xmlByTrial[t.trialId].feat,
          suiteType: 'FEATURE',
          junitXmlPath: 'feature_junit.xml',
          exitCode: 0,
          expectedNodeIds: seeded.task.testManifest!.failToPassIds,
        }),
        regressionReport: seeded.services.rewardEngine.parseJunitXml({
          xmlContent: p.xmlByTrial[t.trialId].reg,
          suiteType: 'REGRESSION',
          junitXmlPath: 'regression_junit.xml',
          exitCode: 0,
          expectedNodeIds: seeded.task.testManifest!.passToPassIds,
        }),
      }));
      const res = await seeded.services.evidenceImport.importFromJson({
        ...p.manifest,
        trials: parsedTrials,
      });
      expect(res.certificationState).toBe('CERTIFIED');
    }

    const col = await sharedServices!.collectionValidator.validateAndPersist(5);
    expect(col.status).toBe('COMPLETE');
    expect(col.certifiedCount).toBe(5);
    expect(col.selectedTaskIds).toHaveLength(5);
  });

  it('GenerationOrchestrator reconciles dead-owner stale RUNNING runs into INTERRUPTED while preserving accepted candidates', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-recover-'));
    tempDirs.push(dir);
    const services = createBenchforgeServices({ workspaceRoot: dir });
    await services.storage.ensureWorkspaceDirs();

    const staleManifest: GenerationRunManifest = {
      schemaVersion: SCHEMA_VERSION,
      runId: 'run-stale-checkpoint-1',
      generationMode: 'HOSTED_PREVIEW_DRAFT',
      status: 'RUNNING',
      currentStage: 'CONTRACT_REVIEW',
      completedStages: ['PRE_FLIGHT', 'BASELINE_CONTEXT', 'FEATURE_DISCOVERY', 'CONTRACT_REVIEW'],
      baselineCommitSha: COMMIT_SHA,
      baselineVerificationStatus: 'REMOTE_INSPECTION_ONLY',
      config: {
        schemaVersion: SCHEMA_VERSION,
        targetTaskCount: 5,
        featureDevelopmentOnly: true,
        aiModel: 'gemini-4-hydrogen',
        fallbackModel: null,
        generationMode: 'HOSTED_PREVIEW_DRAFT',
        maxCandidateAttempts: 15,
        maxRepairAttempts: 2,
        maxConcurrentGeminiRequests: 2,
        apiRequestBudget: 100,
        tokenBudget: 500000,
        randomSeed: 42,
        diversityThreshold: 0.75,
        mutationScoreThreshold: 0.8,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      provider: 'google-genai',
      requestedModel: 'gemini-4-hydrogen',
      fallbackModel: null,
      actualModelsUsed: ['gemini-4-hydrogen'],
      targetTaskCount: 5,
      acceptedCount: 2,
      rejectedCount: 0,
      failedCount: 0,
      candidates: [
        {
          schemaVersion: SCHEMA_VERSION,
          runId: 'run-stale-checkpoint-1',
          candidateId: 'cand-001',
          taskId: 'click-strict-source-precedence',
          title: 'Strict Source Precedence',
          featureDomain: 'parameter-source-policies',
          lifecycleState: 'DRAFT_UNVERIFIED_BASELINE',
          repairAttempts: 0,
          rejectionReason: null,
          artifactPaths: {
            contractPath: null,
            noveltyPath: null,
            signaturePath: null,
            traceabilityPath: null,
            staticValidationPath: null,
            manifestPath: null,
            packageDir: 'workspace/tasks/click-strict-source-precedence',
          },
          gateOutcomes: {
            baselineStatus: 'REMOTE_INSPECTION_ONLY',
            noveltyStatus: 'NO_MATCH_FOUND',
            diversityStatus: 'ACCEPTED',
            contractStatus: 'APPROVED',
            staticIntegrityStatus: 'PASSED',
            patchApplicabilityStatus: 'UNVERIFIED',
            harborValidationStatus: 'NOT_RUN',
          },
          updatedAt: '2026-01-01T00:02:00.000Z',
        },
        {
          schemaVersion: SCHEMA_VERSION,
          runId: 'run-stale-checkpoint-1',
          candidateId: 'cand-002',
          taskId: 'click-midflight-orphan',
          title: 'Midflight Orphan',
          featureDomain: 'help-presentation',
          lifecycleState: 'GENERATING',
          repairAttempts: 0,
          rejectionReason: null,
          artifactPaths: {
            contractPath: null,
            noveltyPath: null,
            signaturePath: null,
            traceabilityPath: null,
            staticValidationPath: null,
            manifestPath: null,
            packageDir: null,
          },
          gateOutcomes: {
            baselineStatus: 'REMOTE_INSPECTION_ONLY',
            noveltyStatus: 'NO_MATCH_FOUND',
            diversityStatus: 'ACCEPTED',
            contractStatus: 'APPROVED',
            staticIntegrityStatus: 'NOT_RUN',
            patchApplicabilityStatus: 'NOT_RUN',
            harborValidationStatus: 'NOT_RUN',
          },
          updatedAt: '2026-01-01T00:03:00.000Z',
        },
      ],
      roleInvocations: [],
      requestsUsedInRun: 12,
      tokensUsedInRun: 8000,
      startedAt: '2026-01-01T00:00:00.000Z',
      finishedAt: null,
      durationMs: null,
      cancellationRequested: false,
      errorMessage: null,
      resumable: false,
      checkpointStage: 'CONTRACT_REVIEW',
      ownerId: 'dead-container-pid-999999',
      heartbeatAt: '2026-01-01T00:03:00.000Z',
    };

    await services.storage.writeJsonAtomic('runs/run-stale-checkpoint-1/run-manifest.json', staleManifest);
    const reconciled = await services.orchestrator.getRun('run-stale-checkpoint-1');
    expect(reconciled).not.toBeNull();
    expect(reconciled!.status).toBe('INTERRUPTED');
    expect(reconciled!.resumable).toBe(true);
    expect(reconciled!.ownerId).toBeNull();
    expect(reconciled!.candidates[0].lifecycleState).toBe('DRAFT_UNVERIFIED_BASELINE');
  });
});
