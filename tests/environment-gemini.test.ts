import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FactoryConfigService } from '../src/core/config/FactoryConfigService.ts';
import { EnvironmentDetector } from '../src/core/environment/EnvironmentDetector.ts';
import { GeminiProvider, type GeminiClientLike } from '../src/core/gemini/GeminiProvider.ts';
import { ActivityLogger } from '../src/core/logging/ActivityLogger.ts';
import { AtomicStorage } from '../src/core/storage/AtomicStorage.ts';
import { SCHEMA_VERSION } from '../src/shared/constants/index.ts';
import type { RepositoryAnalysis, RepositoryMetadata } from '../src/shared/types/index.ts';

const tempDirs: string[] = [];

afterEach(async () => {
  delete process.env.GEMINI_API_KEY;
  while (tempDirs.length > 0) {
    await fsp.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('EnvironmentDetector & GeminiProvider', () => {
  it('detects environment capabilities honestly and persists diagnostics', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-env-'));
    tempDirs.push(dir);
    const storage = new AtomicStorage(dir);
    const config = new FactoryConfigService(storage);
    const detector = new EnvironmentDetector(storage, config);

    const diag = await detector.detectAndPersist();
    expect(diag.nodeVersion).toBe(process.version);
    expect(diag.workspaceWritable).toBe(true);
    expect(typeof diag.git.available).toBe('boolean');
    expect(typeof diag.docker.daemonConnected).toBe('boolean');
  });

  it('reports explicit failure when GEMINI_API_KEY is missing', async () => {
    delete process.env.GEMINI_API_KEY;
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-gem-'));
    tempDirs.push(dir);
    const storage = new AtomicStorage(dir);
    const config = new FactoryConfigService(storage);
    const activity = new ActivityLogger(storage);
    const gemini = new GeminiProvider(storage, config, activity);

    const res = await gemini.testConnection();
    expect(res.status).toBe('FAILED');
    expect(res.errorCode).toBe('GEMINI_API_KEY_MISSING');
  });

  it('validates structured Gemini repository summary and filters hallucinated module paths', async () => {
    process.env.GEMINI_API_KEY = 'test-only-dummy-key';
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-gem2-'));
    tempDirs.push(dir);
    const storage = new AtomicStorage(dir);
    const config = new FactoryConfigService(storage);
    const activity = new ActivityLogger(storage);

    const mockClient: GeminiClientLike = {
      models: {
        async generateContent() {
          return {
            text: JSON.stringify({
              architectureOverview: 'Click separates core command primitives from formatting and decorators.',
              inspectedFacts: [
                {
                  fact: 'Command and Group classes reside in core.py.',
                  supportingModules: ['src/click/core.py', 'src/click/nonexistent_hallucinated.py'],
                },
              ],
              modelSuggestions: [
                {
                  idea: 'Add structured help JSON formatter flag',
                  rationale: 'Builds cleanly on formatting.py HelpFormatter.',
                  candidateModules: ['src/click/formatting.py'],
                },
              ],
            }),
            usageMetadata: {
              promptTokenCount: 120,
              candidatesTokenCount: 60,
              totalTokenCount: 180,
            },
          };
        },
      },
    };

    const gemini = new GeminiProvider(storage, config, activity, () => mockClient);
    const commitSha = '3'.repeat(40);
    const meta: RepositoryMetadata = {
      schemaVersion: SCHEMA_VERSION,
      owner: 'pallets',
      name: 'click',
      fullName: 'pallets/click',
      url: 'https://github.com/pallets/click',
      description: 'CLI toolkit',
      license: 'BSD-3-Clause',
      defaultBranch: 'main',
      stars: 100,
      forks: 10,
      openIssues: 5,
      topics: [],
      retrievedAt: new Date().toISOString(),
      source: 'GITHUB_API',
    };
    const analysis: RepositoryAnalysis = {
      schemaVersion: SCHEMA_VERSION,
      repositoryFullName: 'pallets/click',
      commitHash: commitSha,
      analyzerVersion: '1.0.0-python-ast',
      analysisMode: 'PYTHON_AST',
      sourceMode: 'REMOTE_INSPECTION_ONLY',
      analyzedAt: new Date().toISOString(),
      totalFiles: 2,
      sourceFiles: ['src/click/core.py', 'src/click/formatting.py'],
      testFiles: [],
      documentationFiles: [],
      buildConfigFiles: [],
      dependencies: [],
      modules: [
        {
          path: 'src/click/core.py',
          category: 'source',
          sha256: 'abc',
          sizeBytes: 100,
          imports: [],
          internalDependencies: [],
          symbolCount: 2,
          testIdentifiers: [],
        },
        {
          path: 'src/click/formatting.py',
          category: 'source',
          sha256: 'def',
          sizeBytes: 80,
          imports: [],
          internalDependencies: [],
          symbolCount: 1,
          testIdentifiers: [],
        },
      ],
      symbols: [],
      discoveredTestIdentifiers: [],
      fileHashes: {},
      limitations: [],
    };

    const summary = await gemini.summarizeRepository(meta, analysis);
    expect(summary.inspectedFacts[0].supportingModules).toEqual(['src/click/core.py']);
    expect(summary.usage.totalTokens).toBe(180);
  });
});
