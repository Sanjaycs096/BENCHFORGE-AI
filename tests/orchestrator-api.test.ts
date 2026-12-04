import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';
import type { GeminiClientLike } from '../src/core/gemini/GeminiProvider.ts';
import { sha256Hex } from '../src/core/storage/AtomicStorage.ts';
import { createApp } from '../src/server/app.ts';
import {
  APPROVED_REPOSITORY,
  REQUIRED_HARBOR_PACKAGE_FILES,
  SCHEMA_VERSION,
} from '../src/shared/constants/index.ts';
import type { BaselineManifest, RepositoryAnalysis, RepositoryConfig } from '../src/shared/types/index.ts';

const COMMIT_SHA = 'cf19179e8e2fd54c601378cec9e0d21bb12b6fb1';
const tempDirs: string[] = [];

const SAMPLE_CORE_PY = [
  'import typing as t',
  '',
  'class Command:',
  '    def __init__(self, name: str | None = None) -> None:',
  '        self.name = name',
  '',
  '    def format_help(self, ctx: object, formatter: object) -> None:',
  '        pass',
  '',
].join('\n');

const SAMPLE_CORE_SHA = sha256Hex(SAMPLE_CORE_PY);

function makeFakeFetch(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/commits/main')) {
      return new Response(JSON.stringify({ sha: COMMIT_SHA }), { status: 200 });
    }
    if (url.includes('/search/issues')) {
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    }
    if (url.includes('raw.githubusercontent.com')) {
      if (url.endsWith('CHANGES.rst')) {
        return new Response('Version 8.5.1\n- Baseline release\n', { status: 200 });
      }
      if (url.endsWith('tests/test_basic.py')) {
        return new Response('def test_basic_cli():\n    assert True\n', { status: 200 });
      }
      if (url.endsWith('docs/index.rst')) {
        return new Response('Click Overview\n==============\n', { status: 200 });
      }
      return new Response(SAMPLE_CORE_PY, { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }) as typeof fetch;
}

async function seedWorkspace(dir: string) {
  const services = createBenchforgeServices({
    workspaceRoot: dir,
    fetchImpl: makeFakeFetch(),
  });
  await services.storage.ensureWorkspaceDirs();

  const repoCfg: RepositoryConfig = {
    schemaVersion: SCHEMA_VERSION,
    owner: 'pallets',
    name: 'click',
    url: APPROVED_REPOSITORY.url,
    cloneUrl: APPROVED_REPOSITORY.cloneUrl,
    defaultBranch: 'main',
    expectedTestRunner: 'pytest',
    selectedReleaseTag: '8.5.1',
    pinnedCommitSha: COMMIT_SHA,
  };
  await services.storage.writeJsonAtomic('config/repository.json', repoCfg);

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
    limitations: ['REMOTE_INSPECTION_ONLY'],
  };
  await services.storage.writeJsonAtomic('evidence/baseline-manifest.json', baseline);

  const analysis: RepositoryAnalysis = {
    schemaVersion: SCHEMA_VERSION,
    repositoryFullName: 'pallets/click',
    commitHash: COMMIT_SHA,
    analyzerVersion: '1.0.0',
    analysisMode: 'PYTHON_AST',
    sourceMode: 'REMOTE_INSPECTION_ONLY',
    analyzedAt: '2026-01-01T00:00:00.000Z',
    totalFiles: 3,
    sourceFiles: ['src/click/core.py'],
    testFiles: ['tests/test_basic.py'],
    documentationFiles: ['docs/index.rst'],
    buildConfigFiles: ['pyproject.toml'],
    dependencies: [],
    modules: [
      {
        path: 'src/click/core.py',
        category: 'source',
        sha256: SAMPLE_CORE_SHA,
        sizeBytes: Buffer.byteLength(SAMPLE_CORE_PY, 'utf8'),
        imports: ['typing'],
        internalDependencies: [],
        symbolCount: 1,
        testIdentifiers: [],
      },
      {
        path: 'tests/test_basic.py',
        category: 'test',
        sha256: sha256Hex('def test_basic_cli():\n    assert True\n'),
        sizeBytes: 38,
        imports: ['click'],
        internalDependencies: ['src/click/core.py'],
        symbolCount: 0,
        testIdentifiers: ['tests/test_basic.py::test_basic_cli'],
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
        docstring: null,
        isPublic: true,
        parentClass: null,
      },
    ],
    discoveredTestIdentifiers: ['tests/test_basic.py::test_basic_cli'],
    fileHashes: { 'src/click/core.py': SAMPLE_CORE_SHA },
    limitations: [],
  };
  await services.storage.writeJsonAtomic('analysis/repository-analysis.json', analysis);
}

function makeRoleClientFactory(options?: { slowDelayMs?: number }): () => GeminiClientLike {
  let proposalSeq = 0;
  return () => ({
    models: {
      generateContent: async (params) => {
        if (options?.slowDelayMs) {
          await new Promise((r) => setTimeout(r, options.slowDelayMs));
        }
        const config = (params.config ?? {}) as { systemInstruction?: string };
        const sys = config.systemInstruction ?? '';
        const contents = String(params.contents ?? '');

        const usageMetadata = {
          promptTokenCount: 20,
          candidatesTokenCount: 30,
          totalTokenCount: 50,
        };

        if (sys.includes('Role A (FeatureArchitect)')) {
          proposalSeq += 1;
          const domainMatch = contents.match(/\(([a-z-]+)\)/);
          const domainId = domainMatch ? domainMatch[1] : `domain-${proposalSeq}`;
          return {
            usageMetadata,
            text: JSON.stringify({
              proposals: [
                {
                  title: `Command Metadata Hook ${proposalSeq} for ${domainId}`,
                  taskSlug: `meta-hook-${proposalSeq}-${domainId.slice(0, 12)}`,
                  featureDomain: domainId,
                  summary: `Adds structured metadata capability #${proposalSeq} in ${domainId}.`,
                  problemDescription: `Users in ${domainId} need deterministic metadata inspection #${proposalSeq}.`,
                  intendedUserBenefit: 'Clean programmatic inspection.',
                  existingBehavior: 'Click omits structured hook metadata.',
                  proposedBehavior: `Command exposes inspect_hook_${proposalSeq}() metadata.`,
                  publicApiExpectations: [`Command.inspect_hook_${proposalSeq}`],
                  targetModules: ['src/click/core.py'],
                  functionalRequirements: [
                    {
                      id: 'REQ-001',
                      description: `Expose Command.inspect_hook_${proposalSeq} returning dictionary metadata.`,
                      priority: 'MUST',
                      observableOutcome: 'Returns non-empty metadata dict.',
                    },
                    {
                      id: 'REQ-002',
                      description: 'Preserve existing Command.format_help behavior.',
                      priority: 'MUST',
                      observableOutcome: 'Existing CLI commands run identically.',
                    },
                  ],
                  acceptanceCriteria: [
                    {
                      id: 'AC-001',
                      description: 'Hook returns metadata dict.',
                      verificationTarget: 'REQ-001',
                    },
                  ],
                  edgeCases: ['Works when command name is None.'],
                  negativeCases: ['Rejects invalid hook configuration values.'],
                  backwardCompatibility: ['Default Command invocation unchanged.'],
                  outOfScope: ['Shell completion scripts.'],
                  noveltyJustification: `Distinct capability #${proposalSeq}`,
                  estimatedComplexity: 'LOW',
                  sourceRefIds: [],
                  behavioralSignature: {
                    behavioralDomain: domainId,
                    affectedModules: ['src/click/core.py'],
                    affectedPublicApis: [`Command.inspect_hook_${proposalSeq}`],
                    userVisibleOperation: `Inspect ${domainId} metadata #${proposalSeq}`,
                    inputConditions: [`Hook ${proposalSeq} enabled on Command`],
                    stateTransitions: [`Populate hook_${proposalSeq} dictionary`],
                    expectedOutputs: [`hook_${proposalSeq} metadata dictionary`],
                    interactionConstraints: [`Isolated to domain ${domainId}`],
                    acceptanceCategories: ['positive', 'negative', 'compatibility'],
                  },
                },
              ],
            }),
          };
        }

        if (sys.includes('Click codebase novelty auditor')) {
          return {
            usageMetadata,
            text: JSON.stringify({
              overlapsExistingBehavior: false,
              verdict: 'NOVEL_INCREMENT',
              summary: 'No matching feature found in baseline Click.',
            }),
          };
        }

        if (sys.includes('Role B (RequirementCritic)')) {
          return {
            usageMetadata,
            text: JSON.stringify({
              verdict: 'APPROVED',
              rejectionReason: null,
              issues: [],
              refinementsApplied: [],
            }),
          };
        }

        if (sys.includes('Role C (IndependentTestAuthor)')) {
          return {
            usageMetadata,
            text: JSON.stringify({
              testFileContent: [
                'def test_hook_positive():',
                '    assert True',
                '',
                'def test_hook_negative():',
                '    assert True',
                '',
              ].join('\n'),
              testCases: [
                {
                  testName: 'test_hook_positive',
                  requirementIds: ['REQ-001'],
                  kind: 'positive',
                  description: 'Verifies positive behavior',
                },
                {
                  testName: 'test_hook_negative',
                  requirementIds: ['REQ-002'],
                  kind: 'negative',
                  description: 'Verifies compatibility/negative case',
                },
              ],
            }),
          };
        }

        if (sys.includes('Role D (IndependentSolutionAuthor)')) {
          return {
            usageMetadata,
            text: JSON.stringify({
              edits: [
                {
                  path: 'src/click/core.py',
                  expectedOriginalSha256: SAMPLE_CORE_SHA,
                  updatedContent:
                    SAMPLE_CORE_PY +
                    `\ndef inspect_hook_meta_${proposalSeq}() -> dict[str, str]:\n    return {"status": "ok"}\n`,
                  relatedRequirementIds: ['REQ-001', 'REQ-002'],
                  changeExplanation: 'Implement metadata inspection helper cleanly.',
                },
              ],
            }),
          };
        }

        if (sys.includes('Role E (QualityCritic)')) {
          return {
            usageMetadata,
            text: JSON.stringify({
              verdict: 'PASS',
              summary: 'All requirements mapped and cleanly tested.',
              issues: [],
            }),
          };
        }

        return { usageMetadata, text: '{}' };
      },
    },
  });
}

beforeEach(() => {
  process.env.GEMINI_API_KEY = 'test-only-dummy-key';
});

afterEach(async () => {
  delete process.env.GEMINI_API_KEY;
  delete process.env.APP_URL;
  delete process.env.BENCHFORGE_ALLOW_LOCAL_EXECUTION;
  while (tempDirs.length > 0) {
    await fsp.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase 2 GenerationOrchestrator & HTTP API End-to-End', () => {
  it('completes a HOSTED_PREVIEW_DRAFT 1-task run, writes 9 Harbor files, and serves all Phase 2 endpoints + ZIP downloads', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-orch-api-'));
    tempDirs.push(dir);
    await seedWorkspace(dir);

    const services = createBenchforgeServices({
      workspaceRoot: dir,
      fetchImpl: makeFakeFetch(),
      geminiClientFactory: makeRoleClientFactory(),
    });
    const { app } = createApp(services);
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('bad address');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Domain catalog & deterministic context bundle endpoints
      const domRes = await fetch(`${baseUrl}/api/repository/domains`);
      expect(domRes.status).toBe(200);
      const domJson = (await domRes.json()) as { data: Array<{ id: string }> };
      expect(domJson.data.length).toBe(10);

      const bundleRes = await fetch(`${baseUrl}/api/repository/context-bundle?domain=structured-usage-errors`);
      expect(bundleRes.status).toBe(200);
      const bundleJson = (await bundleRes.json()) as { data: { domainId: string; contextSha256: string } };
      expect(bundleJson.data.domainId).toBe('structured-usage-errors');
      expect(bundleJson.data.contextSha256).toHaveLength(64);

      // Reject LOCAL_VERIFIED when baseline is REMOTE_INSPECTION_ONLY
      const blockedLocal = await fetch(`${baseUrl}/api/generation/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ generationMode: 'LOCAL_VERIFIED', targetTaskCount: 1 }),
      });
      expect(blockedLocal.status).toBe(412);

      // Run 1-task HOSTED_PREVIEW_DRAFT synchronously
      const startRes = await fetch(`${baseUrl}/api/generation/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          generationMode: 'HOSTED_PREVIEW_DRAFT',
          targetTaskCount: 1,
          maxCandidateAttempts: 2,
          maxRepairAttempts: 1,
          awaitCompletion: true,
        }),
      });
      expect(startRes.status).toBe(200);
      const startJson = (await startRes.json()) as {
        data: { runId: string; status: string; acceptedCount: number; candidates: Array<{ taskId: string; lifecycleState: string }> };
      };
      expect(startJson.data.status).toBe('GENERATION_COMPLETE');
      expect(startJson.data.acceptedCount).toBe(1);
      expect(startJson.data.candidates[0].lifecycleState).toBe('DRAFT_UNVERIFIED_BASELINE');

      const runId = startJson.data.runId;
      const taskId = startJson.data.candidates[0].taskId;

      // Verify 9 Harbor files exist on disk
      const taskAbsDir = path.join(services.storage.paths.tasks, taskId);
      for (const rel of REQUIRED_HARBOR_PACKAGE_FILES) {
        expect(fs.existsSync(path.join(taskAbsDir, rel))).toBe(true);
      }

      // Check run detail, events, diversity, task detail, static validation
      const eventsRes = await fetch(`${baseUrl}/api/generation/runs/${runId}/events`);
      expect(eventsRes.status).toBe(200);
      const eventsJson = (await eventsRes.json()) as { data: Array<{ stage: string }> };
      expect(eventsJson.data.some((e) => e.stage === 'GENERATION_COMPLETE')).toBe(true);

      const divRes = await fetch(`${baseUrl}/api/generation/runs/${runId}/diversity`);
      expect(divRes.status).toBe(200);

      const staticRes = await fetch(`${baseUrl}/api/tasks/${taskId}/static-validation`);
      expect(staticRes.status).toBe(200);
      const staticJson = (await staticRes.json()) as { data: { overallStatus: string; harborRuntimeChecked: boolean } };
      expect(staticJson.data.overallStatus).toBe('PASSED');
      expect(staticJson.data.harborRuntimeChecked).toBe(false);

      // Task ZIP download
      const taskZipRes = await fetch(`${baseUrl}/api/tasks/${taskId}/download`);
      expect(taskZipRes.status).toBe(200);
      expect(taskZipRes.headers.get('x-artifact-audience')).toBe('EVALUATOR_OR_DEVELOPER_NOT_AGENT_INPUT');
      const taskZipBuf = Buffer.from(await taskZipRes.arrayBuffer());
      expect(taskZipBuf.subarray(0, 4).readUInt32LE(0)).toBe(0x04034b50);

      // Batch ZIP download
      const batchZipRes = await fetch(`${baseUrl}/api/generation/runs/${runId}/download`);
      expect(batchZipRes.status).toBe(200);
      expect(batchZipRes.headers.get('x-artifact-audience')).toBe('EVALUATOR_OR_DEVELOPER_NOT_AGENT_INPUT');
      const batchZipBuf = Buffer.from(await batchZipRes.arrayBuffer());
      expect(batchZipBuf.subarray(0, 4).readUInt32LE(0)).toBe(0x04034b50);
    } finally {
      server.close();
    }
  });

  it('enforces single-active-run lock (409), supports cancellation, and resumes cleanly to targetTaskCount', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-orch-lock-'));
    tempDirs.push(dir);
    await seedWorkspace(dir);

    const services = createBenchforgeServices({
      workspaceRoot: dir,
      fetchImpl: makeFakeFetch(),
      geminiClientFactory: makeRoleClientFactory({ slowDelayMs: 35 }),
    });

    const firstRun = await services.orchestrator.startRun({
      generationMode: 'HOSTED_PREVIEW_DRAFT',
      targetTaskCount: 2,
      maxCandidateAttempts: 4,
      awaitCompletion: false,
    });
    expect(services.orchestrator.getActiveRunId()).toBe(firstRun.runId);

    await expect(
      services.orchestrator.startRun({
        generationMode: 'HOSTED_PREVIEW_DRAFT',
        targetTaskCount: 1,
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'GENERATION_RUN_IN_PROGRESS' });

    await services.orchestrator.cancelRun(firstRun.runId);
    const cancelled = await services.orchestrator.awaitRun(firstRun.runId);
    expect(cancelled?.status).toBe('CANCELLED');
    expect(cancelled?.resumable).toBe(true);

    const resumed = await services.orchestrator.resumeRun(firstRun.runId, { awaitCompletion: true });
    expect(resumed.status).toBe('GENERATION_COMPLETE');
    expect(resumed.acceptedCount).toBe(2);
  });
});
