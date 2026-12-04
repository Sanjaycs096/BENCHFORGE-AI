import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FactoryConfigService } from '../src/core/config/FactoryConfigService.ts';
import { GeminiProvider } from '../src/core/gemini/GeminiProvider.ts';
import {
  buildIsolatedSolutionAuthorInput,
  buildIsolatedTestAuthorInput,
} from '../src/core/generation/AiRolesService.ts';
import { DiversityEngine, type DiversityCandidateInput } from '../src/core/generation/DiversityEngine.ts';
import { NoveltyGuard } from '../src/core/generation/NoveltyGuard.ts';
import { RepositoryContextBuilder } from '../src/core/generation/RepositoryContextBuilder.ts';
import {
  PatchValidationError,
  SolutionGenerationService,
  buildUnifiedDiff,
  isAllowedPatchSourcePath,
} from '../src/core/generation/SolutionGenerationService.ts';
import {
  TestGenerationService,
  TestGenerationValidationError,
} from '../src/core/generation/TestGenerationService.ts';
import { TraceabilityService } from '../src/core/generation/TraceabilityService.ts';
import { ActivityLogger } from '../src/core/logging/ActivityLogger.ts';
import { RepositoryManager } from '../src/core/repository/RepositoryManager.ts';
import { AtomicStorage, sha256Hex } from '../src/core/storage/AtomicStorage.ts';
import { computeContractDigest } from '../src/core/validation/StaticTaskValidator.ts';
import { APPROVED_REPOSITORY, SCHEMA_VERSION } from '../src/shared/constants/index.ts';
import type {
  BaselineManifest,
  BehavioralSignature,
  RepositoryAnalysis,
  StructuredFeatureContract,
} from '../src/shared/types/index.ts';

const COMMIT_SHA = 'cf19179e8e2fd54c601378cec9e0d21bb12b6fb1';
const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fsp.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeBaseline(): BaselineManifest {
  return {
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
    limitations: ['REMOTE_INSPECTION_ONLY'],
  };
}

function makeSamplePython(extra = ''): string {
  return [
    'import typing as t',
    '',
    'class Command:',
    '    def __init__(self, name: str | None = None) -> None:',
    '        self.name = name',
    '',
    '    def invoke(self, ctx: object) -> object:',
    '        return None',
    extra,
    '',
  ].join('\n');
}

function makeAnalysis(fileContent: string): RepositoryAnalysis {
  const sha = sha256Hex(fileContent);
  return {
    schemaVersion: SCHEMA_VERSION,
    repositoryFullName: 'pallets/click',
    commitHash: COMMIT_SHA,
    analyzerVersion: '1.0.0',
    analysisMode: 'PYTHON_AST',
    sourceMode: 'REMOTE_INSPECTION_ONLY',
    analyzedAt: '2026-01-01T00:00:00.000Z',
    totalFiles: 5,
    sourceFiles: ['src/click/core.py', 'src/click/exceptions.py'],
    testFiles: ['tests/test_basic.py'],
    documentationFiles: ['docs/commands.rst', '.env.example'],
    buildConfigFiles: ['pyproject.toml'],
    dependencies: [],
    modules: [
      {
        path: 'src/click/core.py',
        category: 'source',
        sha256: sha,
        sizeBytes: Buffer.byteLength(fileContent, 'utf8'),
        imports: ['typing'],
        internalDependencies: ['src/click/exceptions.py'],
        symbolCount: 2,
        testIdentifiers: [],
      },
      {
        path: 'src/click/exceptions.py',
        category: 'source',
        sha256: sha,
        sizeBytes: Buffer.byteLength(fileContent, 'utf8'),
        imports: [],
        internalDependencies: [],
        symbolCount: 1,
        testIdentifiers: [],
      },
      {
        path: 'tests/test_basic.py',
        category: 'test',
        sha256: sha,
        sizeBytes: 120,
        imports: ['click'],
        internalDependencies: ['src/click/core.py'],
        symbolCount: 0,
        testIdentifiers: [
          'tests/test_basic.py::test_parameter_source_tracking',
          'tests/test_basic.py::test_command_basic',
        ],
      },
      {
        path: '.env.secret',
        category: 'other',
        sha256: 'deadbeef',
        sizeBytes: 10,
        imports: [],
        internalDependencies: [],
        symbolCount: 0,
        testIdentifiers: [],
      },
    ],
    symbols: [
      {
        schemaVersion: SCHEMA_VERSION,
        name: 'Command',
        qualifiedName: 'Command',
        kind: 'class',
        modulePath: 'src/click/core.py',
        lineStart: 3,
        lineEnd: 8,
        signature: 'class Command',
        docstring: 'Base command class.',
        isPublic: true,
        parentClass: null,
      },
      {
        schemaVersion: SCHEMA_VERSION,
        name: 'ParameterSource',
        qualifiedName: 'ParameterSource',
        kind: 'class',
        modulePath: 'src/click/core.py',
        lineStart: 9,
        lineEnd: 12,
        signature: 'class ParameterSource',
        docstring: 'Tracks where parameter values originated.',
        isPublic: true,
        parentClass: null,
      },
    ],
    discoveredTestIdentifiers: [
      'tests/test_source.py::test_source_tracking',
      'tests/test_basic.py::test_command_basic',
    ],
    fileHashes: { 'src/click/core.py': sha },
    limitations: [],
  };
}

function makeSignature(overrides: Partial<BehavioralSignature> = {}): BehavioralSignature {
  return {
    behavioralDomain: 'structured-usage-errors',
    affectedModules: ['src/click/exceptions.py'],
    affectedPublicApis: ['UsageError.to_structured_dict'],
    userVisibleOperation: 'Export structured diagnostic payload from UsageError',
    inputConditions: ['UsageError raised with context'],
    stateTransitions: ['Serialize error code, message, and hint metadata'],
    expectedOutputs: ['Dictionary payload containing error_type and exit_code'],
    interactionConstraints: ['Does not alter default string formatting'],
    acceptanceCategories: ['positive', 'negative', 'compatibility'],
    ...overrides,
  };
}

function makeFrozenContract(): StructuredFeatureContract {
  const base: StructuredFeatureContract = {
    schemaVersion: SCHEMA_VERSION,
    contractId: 'contract-click-structured-diag',
    taskId: 'click-structured-diag',
    repositoryFullName: 'pallets/click',
    repositoryUrl: APPROVED_REPOSITORY.url,
    baselineCommitSha: COMMIT_SHA,
    title: 'Structured Diagnostic Export on UsageError',
    summary: 'Add to_structured_dict() to UsageError for machine-readable diagnostics.',
    category: 'feature-development',
    featureDomain: 'structured-usage-errors',
    problemDescription: 'CLI wrappers cannot inspect UsageError details structurally without regex parsing.',
    existingBehavior: 'UsageError only renders plain text messages.',
    proposedBehavior: 'UsageError exposes to_structured_dict() returning message, exit_code, and param_hint.',
    targetModules: ['src/click/core.py'],
    publicApiChanges: ['UsageError.to_structured_dict() -> dict[str, object]'],
    publicApiExpectations: ['UsageError.to_structured_dict() -> dict[str, object]'],
    functionalRequirements: [
      {
        id: 'REQ-001',
        description: 'Return structured dictionary with message and exit_code.',
        priority: 'MUST',
        observableOutcome: 'Dict includes message and exit_code keys.',
      },
      {
        id: 'REQ-002',
        description: 'Preserve existing UsageError.show() output.',
        priority: 'MUST',
        observableOutcome: 'Existing CLI output remains unchanged.',
      },
    ],
    acceptanceCriteria: [
      {
        id: 'AC-001',
        description: 'to_structured_dict returns dict with exit_code.',
        verificationTarget: 'REQ-001',
      },
    ],
    edgeCases: ['Works when ctx is None'],
    negativeCases: ['Rejects non-string message overrides'],
    backwardCompatibility: ['UsageError.show() output stays identical'],
    outOfScope: ['Changing sys.exit codes'],
    nonGoals: ['Changing sys.exit codes'],
    sourceReferences: [
      {
        sourceRefId: 'SRC-12345678',
        path: 'src/click/core.py',
        sha256: sha256Hex(makeSamplePython()),
        rationale: 'Core module reference',
      },
    ],
    noveltyEvidenceRef: 'workspace/runs/run-1/candidates/cand-001/novelty-evidence.json',
    noveltyEvidence: {
      checkedModules: ['src/click/core.py'],
      checkedTests: ['tests/test_basic.py::test_command_basic'],
      duplicateRiskScore: 0.1,
    },
    behavioralSignature: makeSignature(),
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
  return { ...base, contractSha256: computeContractDigest(base) };
}

describe('Phase 2 Core Generation Services', () => {
  it('RepositoryContextBuilder builds deterministic bundles, honors byte limits, and excludes secret files', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-ctx-'));
    tempDirs.push(dir);
    const storage = new AtomicStorage(dir);
    const config = new FactoryConfigService(storage);
    const activity = new ActivityLogger(storage);
    const samplePy = makeSamplePython();
    const docsRst = 'Click Documentation\n===================\nBasic commands.';
    const testPy = 'def test_command_basic():\n    assert True\n';

    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('src/click/core.py') || url.endsWith('src/click/exceptions.py')) {
        return new Response(samplePy, { status: 200 });
      }
      if (url.endsWith('tests/test_basic.py')) {
        return new Response(testPy, { status: 200 });
      }
      if (url.endsWith('docs/commands.rst')) {
        return new Response(docsRst, { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const repoMgr = new RepositoryManager(storage, config, activity, fakeFetch);
    await storage.writeJsonAtomic('evidence/baseline-manifest.json', makeBaseline());
    const analysis = makeAnalysis(samplePy);
    const builder = new RepositoryContextBuilder(repoMgr);

    const b1 = await builder.buildBundleForDomain(analysis, 'structured-usage-errors');
    const b2 = await builder.buildBundleForDomain(analysis, 'structured-usage-errors');

    expect(b1.contextSha256).toBe(b2.contextSha256);
    expect(b1.sourceExcerpts.every((e) => e.sourceRefId.startsWith('SRC-'))).toBe(true);
    expect(b1.relevantModules).not.toContain('.env.secret');
    expect(b1.documentationExcerpts.every((d) => !d.path.includes('.env'))).toBe(true);

    const tiny = await builder.buildBundleForDomain(analysis, 'structured-usage-errors', {
      maxBundleBytes: 220,
    });
    expect(tiny.totalEstimatedBytes).toBeLessThanOrEqual(400);
  });

  it('NoveltyGuard distinguishes NO_MATCH_FOUND, EXISTING_FEATURE, and INSUFFICIENT_EVIDENCE', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-nov-'));
    tempDirs.push(dir);
    const storage = new AtomicStorage(dir);
    const config = new FactoryConfigService(storage);
    const activity = new ActivityLogger(storage);
    const samplePy = makeSamplePython();

    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/commits/main')) {
        return new Response(JSON.stringify({ sha: COMMIT_SHA }), { status: 200 });
      }
      if (url.includes('/search/issues')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      if (url.endsWith('CHANGES.rst')) {
        return new Response('Version 8.5.1\n- Standard fixes\n', { status: 200 });
      }
      return new Response(samplePy, { status: 200 });
    }) as typeof fetch;

    const repoMgr = new RepositoryManager(storage, config, activity, fakeFetch);
    await storage.writeJsonAtomic('evidence/baseline-manifest.json', makeBaseline());
    const gemini = new GeminiProvider(storage, config, activity);
    const guard = new NoveltyGuard(storage, repoMgr, gemini, fakeFetch);
    const analysis = makeAnalysis(samplePy);
    const builder = new RepositoryContextBuilder(repoMgr);
    const bundle = await builder.buildBundleForDomain(analysis, 'structured-usage-errors');

    const novel = await guard.screenCandidate({
      candidate: {
        candidateId: 'cand-001',
        title: 'Structured JSON Usage Diagnostic Export',
        featureDomain: 'structured-usage-errors',
        proposedBehavior: 'Adds UsageError.to_structured_dict serialization helper.',
        publicApiExpectations: ['UsageError.to_structured_dict'],
        targetModules: ['src/click/exceptions.py'],
        behavioralSignature: makeSignature(),
      },
      analysis,
      contextBundle: bundle,
      priorSignatures: [],
      useGeminiSemanticReview: false,
    });
    expect(novel.outcome).toBe('NO_MATCH_FOUND');

    const duplicateExistingTest = await guard.screenCandidate({
      candidate: {
        candidateId: 'cand-002',
        title: 'Source Tracking',
        featureDomain: 'parameter-source-policies',
        proposedBehavior: 'Source tracking',
        publicApiExpectations: ['Source.tracking'],
        targetModules: ['src/click/core.py'],
        behavioralSignature: makeSignature({
          behavioralDomain: 'parameter-source-policies',
          userVisibleOperation: 'Source tracking',
        }),
      },
      analysis,
      contextBundle: bundle,
      priorSignatures: [],
      useGeminiSemanticReview: false,
    });
    expect(duplicateExistingTest.outcome).toBe('EXISTING_FEATURE');

    const insufficient = await guard.screenCandidate({
      candidate: {
        candidateId: 'cand-003',
        title: 'Empty Context Candidate',
        featureDomain: 'structured-usage-errors',
        proposedBehavior: 'Adds helper',
        publicApiExpectations: ['helper'],
        targetModules: ['src/click/core.py'],
        behavioralSignature: makeSignature(),
      },
      analysis: { ...analysis, symbols: [] },
      contextBundle: { ...bundle, sourceExcerpts: [] },
      priorSignatures: [],
      useGeminiSemanticReview: false,
    });
    expect(insufficient.outcome).toBe('INSUFFICIENT_EVIDENCE');
  });

  it('DiversityEngine accepts orthogonal domains and rejects renamed near-duplicates', () => {
    const engine = new DiversityEngine();
    const candA: DiversityCandidateInput = {
      candidateId: 'cand-001',
      title: 'Structured Usage Diagnostics Export',
      summary: 'Serialize UsageError into dictionary.',
      signature: makeSignature(),
      requirementTexts: ['Return dict with exit_code and message'],
    };
    const candDifferent: DiversityCandidateInput = {
      candidateId: 'cand-002',
      title: 'Lazy Shell Completion Candidate Caching',
      summary: 'Cache completion candidate generators per context.',
      signature: makeSignature({
        behavioralDomain: 'shell-completion-behavior',
        affectedModules: ['src/click/shell_completion.py'],
        affectedPublicApis: ['ShellComplete.cache_completions'],
        userVisibleOperation: 'Cache shell completion items during session',
        inputConditions: ['Completion callback invoked repeatedly'],
        stateTransitions: ['Store memoized candidates on context'],
        expectedOutputs: ['Identical completion list without redundant computation'],
        interactionConstraints: ['Invalidate on parameter mutation'],
      }),
      requirementTexts: ['Memoize shell completion responses cleanly'],
    };
    const candRenamedDuplicate: DiversityCandidateInput = {
      candidateId: 'cand-003',
      title: 'Structured Usage Diagnostics Payload Helper',
      summary: 'Serialize UsageError into dictionary payload.',
      signature: makeSignature({
        userVisibleOperation: 'Return structured diagnostic dict from UsageError',
      }),
      requirementTexts: ['Return dict with exit_code and message'],
    };

    const matrix = engine.buildMatrix('run-div-1', [candA, candDifferent, candRenamedDuplicate], 0.72);
    expect(matrix.acceptedCandidateIds).toEqual(['cand-001', 'cand-002']);
    expect(matrix.rejectedCandidateIds).toEqual(['cand-003']);
  });

  it('AiRolesService enforces strict information isolation between Role C (Tests) and Role D (Solution)', () => {
    const contract = makeFrozenContract();
    const bundle = {
      schemaVersion: SCHEMA_VERSION,
      bundleId: 'ctx-1',
      domainId: 'structured-usage-errors',
      domainLabel: 'Structured Usage',
      repositoryFullName: 'pallets/click' as const,
      baselineCommitSha: COMMIT_SHA,
      contextSha256: 'a'.repeat(64),
      relevantModules: ['src/click/core.py'],
      relevantSymbols: [],
      sourceExcerpts: [],
      existingTests: [],
      documentationExcerpts: [],
      sourceFileHashes: {},
      totalEstimatedBytes: 0,
      limitations: [],
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    const roleCInput = buildIsolatedTestAuthorInput(contract, bundle);
    expect(roleCInput).toContain('IndependentTestAuthor');
    expect(roleCInput).not.toContain('reference.patch');
    expect(roleCInput).not.toContain('updatedContent');

    const roleDInput = buildIsolatedSolutionAuthorInput(contract, bundle, [
      { path: 'src/click/core.py', sha256: sha256Hex('pass\n'), content: 'pass\n' },
    ]);
    expect(roleDInput).toContain('IndependentSolutionAuthor');
    expect(roleDInput).not.toContain('test_feature.py');
    expect(roleDInput).not.toContain('failToPass');
  });

  it('TestGenerationService validates valid test suites and blocks anti-gaming or missing negative coverage', async () => {
    const svc = new TestGenerationService();
    const contract = makeFrozenContract();
    const analysis = makeAnalysis(makeSamplePython());

    const validRes = await svc.buildValidatedTestArtifact({
      contract,
      analysis,
      authored: {
        testFileContent: [
          'import pytest',
          'def test_structured_positive():',
          '    assert True',
          'def test_structured_negative():',
          '    assert True',
        ].join('\n'),
        testCases: [
          {
            testName: 'test_structured_positive',
            requirementIds: ['REQ-001'],
            kind: 'positive',
            description: 'Positive check',
          },
          {
            testName: 'test_structured_negative',
            requirementIds: ['REQ-002'],
            kind: 'negative',
            description: 'Negative check',
          },
        ],
      },
    });
    expect(validRes.failToPass).toEqual([
      'tests/test_feature.py::test_structured_positive',
      'tests/test_feature.py::test_structured_negative',
    ]);
    expect(validRes.manifest.baselineCollectionMode).toBe('AST_STATIC_PRELIMINARY');

    await expect(
      svc.buildValidatedTestArtifact({
        contract,
        analysis,
        authored: {
          testFileContent: 'import pytest\ndef test_skip_me():\n    pytest.skip("nope")\ndef test_neg():\n    assert True\n',
          testCases: [
            { testName: 'test_skip_me', requirementIds: ['REQ-001'], kind: 'positive', description: 'p' },
            { testName: 'test_neg', requirementIds: ['REQ-002'], kind: 'negative', description: 'n' },
          ],
        },
      }),
    ).rejects.toBeInstanceOf(TestGenerationValidationError);

    await expect(
      svc.buildValidatedTestArtifact({
        contract,
        analysis,
        authored: {
          testFileContent: 'import inspect\ndef test_src():\n    inspect.getsource(object)\ndef test_neg():\n    assert True\n',
          testCases: [
            { testName: 'test_src', requirementIds: ['REQ-001'], kind: 'positive', description: 'p' },
            { testName: 'test_neg', requirementIds: ['REQ-002'], kind: 'negative', description: 'n' },
          ],
        },
      }),
    ).rejects.toBeInstanceOf(TestGenerationValidationError);

    await expect(
      svc.buildValidatedTestArtifact({
        contract,
        analysis,
        authored: {
          testFileContent: 'def test_only_positive():\n    assert True\n',
          testCases: [
            { testName: 'test_only_positive', requirementIds: ['REQ-001'], kind: 'positive', description: 'p' },
          ],
        },
      }),
    ).rejects.toBeInstanceOf(TestGenerationValidationError);
  });

  it('SolutionGenerationService validates src/click/*.py scope, SHA-256 hashes, unified diffs, and skips git execution when disallowed', async () => {
    expect(isAllowedPatchSourcePath('src/click/core.py').allowed).toBe(true);
    expect(isAllowedPatchSourcePath('tests/test_feature.py').allowed).toBe(false);
    expect(isAllowedPatchSourcePath('../etc/passwd').allowed).toBe(false);
    expect(isAllowedPatchSourcePath('solution/solve.sh').allowed).toBe(false);
    expect(isAllowedPatchSourcePath('task.toml').allowed).toBe(false);

    const orig = makeSamplePython();
    const next = makeSamplePython('\ndef new_helper() -> str:\n    return "ok"\n');
    const diff = buildUnifiedDiff('src/click/core.py', orig, next);
    expect(diff).toContain('diff --git a/src/click/core.py b/src/click/core.py');
    expect(diff).toContain('+def new_helper() -> str:');

    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-sol-'));
    tempDirs.push(dir);
    const storage = new AtomicStorage(dir);
    const config = new FactoryConfigService(storage);
    const activity = new ActivityLogger(storage);
    const repoMgr = new RepositoryManager(storage, config, activity);
    const solSvc = new SolutionGenerationService(repoMgr);
    const contract = makeFrozenContract();
    const baseline = makeBaseline();
    const origSha = sha256Hex(orig);
    const baselineFiles = new Map([['src/click/core.py', { content: orig, sha256: origSha }]]);

    const ok = await solSvc.buildValidatedSolution({
      contract,
      baseline,
      baselineFiles,
      allowPatchCheckExecution: false,
      authored: {
        edits: [
          {
            path: 'src/click/core.py',
            expectedOriginalSha256: origSha,
            updatedContent: next,
            relatedRequirementIds: ['REQ-001', 'REQ-002'],
            changeExplanation: 'Add helper cleanly.',
          },
        ],
      },
    });
    expect(ok.proposal.patchApplicability).toBe('UNVERIFIED');
    expect(ok.patchContent).toContain('+def new_helper');

    const hunkOk = await solSvc.buildValidatedSolution({
      contract,
      baseline,
      baselineFiles,
      allowPatchCheckExecution: false,
      authored: {
        edits: [
          {
            path: 'src/click/core.py',
            expectedOriginalSha256: origSha,
            hunks: [
              {
                searchBlock: '    def invoke(self, ctx: object) -> object:\n        return None',
                replaceBlock: '    def invoke(self, ctx: object) -> object:\n        return {"ok": True}',
              },
            ],
            relatedRequirementIds: ['REQ-001', 'REQ-002'],
            changeExplanation: 'Update invoke via unique hunk.',
          },
        ],
      },
    });
    expect(hunkOk.patchContent).toContain('+        return {"ok": True}');

    await expect(
      solSvc.buildValidatedSolution({
        contract,
        baseline,
        baselineFiles,
        allowPatchCheckExecution: false,
        authored: {
          edits: [
            {
              path: 'src/click/core.py',
              expectedOriginalSha256: origSha,
              hunks: [
                {
                  searchBlock: 'def nonexistent_function_signature():',
                  replaceBlock: 'def replaced():',
                },
              ],
              relatedRequirementIds: ['REQ-001'],
              changeExplanation: 'Missing hunk target',
            },
          ],
        },
      }),
    ).rejects.toBeInstanceOf(PatchValidationError);

    await expect(
      solSvc.buildValidatedSolution({
        contract,
        baseline,
        baselineFiles,
        allowPatchCheckExecution: false,
        authored: {
          edits: [
            {
              path: 'src/click/core.py',
              expectedOriginalSha256: 'b'.repeat(64),
              updatedContent: next,
              relatedRequirementIds: ['REQ-001'],
              changeExplanation: 'Wrong hash',
            },
          ],
        },
      }),
    ).rejects.toBeInstanceOf(PatchValidationError);
  });

  it('TraceabilityService computes coverageRatio and detects unmapped requirements or unjustified tests', () => {
    const svc = new TraceabilityService();
    const contract = makeFrozenContract();

    const full = svc.buildTraceabilityMatrix({
      contract,
      testManifest: {
        schemaVersion: SCHEMA_VERSION,
        taskId: contract.taskId,
        contractId: contract.contractId,
        contractSha256: contract.contractSha256,
        testFilePath: 'tests/test_feature.py',
        testFileSha256: 'a'.repeat(64),
        testCases: [
          {
            nodeId: 'tests/test_feature.py::test_a',
            testName: 'test_a',
            requirementIds: ['REQ-001'],
            kind: 'positive',
            description: 'a',
          },
          {
            nodeId: 'tests/test_feature.py::test_b',
            testName: 'test_b',
            requirementIds: ['REQ-002'],
            kind: 'compatibility',
            description: 'b',
          },
        ],
        failToPassIds: ['tests/test_feature.py::test_a', 'tests/test_feature.py::test_b'],
        passToPassIds: ['tests/test_basic.py::test_command_basic'],
        baselineCollectionMode: 'AST_STATIC_PRELIMINARY',
        pythonAstValid: true,
        pythonAstError: null,
        generatedAt: '2026-01-01T00:00:00.000Z',
      },
      solutionProposal: {
        schemaVersion: SCHEMA_VERSION,
        taskId: contract.taskId,
        contractId: contract.contractId,
        contractSha256: contract.contractSha256,
        edits: [
          {
            path: 'src/click/core.py',
            expectedOriginalSha256: 'a'.repeat(64),
            actualOriginalSha256: 'a'.repeat(64),
            updatedContent: 'pass\n',
            updatedSha256: 'b'.repeat(64),
            relatedRequirementIds: ['REQ-001', 'REQ-002'],
            changeExplanation: 'Covers both reqs',
          },
        ],
        patchPath: 'solution/reference.patch',
        patchSha256: 'c'.repeat(64),
        patchBytes: 64,
        patchApplicability: 'UNVERIFIED',
        patchCheckError: null,
        limitations: [],
        generatedAt: '2026-01-01T00:00:00.000Z',
      },
    });
    expect(full.coverageRatio).toBe(1);
    expect(full.unmappedRequirements).toEqual([]);
    expect(full.unjustifiedTests).toEqual([]);

    const partial = svc.buildTraceabilityMatrix({
      contract,
      testManifest: {
        schemaVersion: SCHEMA_VERSION,
        taskId: contract.taskId,
        contractId: contract.contractId,
        contractSha256: contract.contractSha256,
        testFilePath: 'tests/test_feature.py',
        testFileSha256: 'a'.repeat(64),
        testCases: [
          {
            nodeId: 'tests/test_feature.py::test_a',
            testName: 'test_a',
            requirementIds: ['REQ-001'],
            kind: 'positive',
            description: 'a',
          },
          {
            nodeId: 'tests/test_feature.py::test_unlinked',
            testName: 'test_unlinked',
            requirementIds: ['REQ-999'],
            kind: 'negative',
            description: 'orphan',
          },
        ],
        failToPassIds: ['tests/test_feature.py::test_a'],
        passToPassIds: ['tests/test_basic.py::test_command_basic'],
        baselineCollectionMode: 'AST_STATIC_PRELIMINARY',
        pythonAstValid: true,
        pythonAstError: null,
        generatedAt: '2026-01-01T00:00:00.000Z',
      },
      solutionProposal: {
        schemaVersion: SCHEMA_VERSION,
        taskId: contract.taskId,
        contractId: contract.contractId,
        contractSha256: contract.contractSha256,
        edits: [
          {
            path: 'src/click/core.py',
            expectedOriginalSha256: 'a'.repeat(64),
            actualOriginalSha256: 'a'.repeat(64),
            updatedContent: 'pass\n',
            updatedSha256: 'b'.repeat(64),
            relatedRequirementIds: ['REQ-001'],
            changeExplanation: 'Covers REQ-001 only',
          },
        ],
        patchPath: 'solution/reference.patch',
        patchSha256: 'c'.repeat(64),
        patchBytes: 64,
        patchApplicability: 'UNVERIFIED',
        patchCheckError: null,
        limitations: [],
        generatedAt: '2026-01-01T00:00:00.000Z',
      },
    });
    expect(partial.coverageRatio).toBe(0.5);
    expect(partial.unmappedRequirements).toEqual(['REQ-002']);
    expect(partial.unjustifiedTests).toEqual(['tests/test_feature.py::test_unlinked']);
  });
});
