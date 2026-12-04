import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  APPROVED_REPOSITORY,
  FULL_COMMIT_SHA_REGEX,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  RepositoryAnalysis,
  RepositoryModuleSummary,
  RepositorySymbol,
} from '../../shared/types/index.ts';
import { ActivityLogger } from '../logging/ActivityLogger.ts';
import { AtomicStorage, resolveSafePath } from '../storage/AtomicStorage.ts';
import { RepositoryManager, RepositoryValidationError } from './RepositoryManager.ts';

const execFileAsync = promisify(execFile);

interface PythonAstOutput {
  analyzerVersion: string;
  analysisMode: 'PYTHON_AST';
  totalFiles: number;
  sourceFiles: string[];
  testFiles: string[];
  documentationFiles: string[];
  buildConfigFiles: string[];
  dependencies: string[];
  modules: RepositoryModuleSummary[];
  symbols: RepositorySymbol[];
  discoveredTestIdentifiers: string[];
  fileHashes: Record<string, string>;
  limitations: string[];
}

export class RepositoryAnalyzer {
  private readonly storage: AtomicStorage;
  private readonly repoManager: RepositoryManager;
  private readonly activity: ActivityLogger;

  constructor(
    storage: AtomicStorage,
    repoManager: RepositoryManager,
    activity: ActivityLogger,
  ) {
    this.storage = storage;
    this.repoManager = repoManager;
    this.activity = activity;
  }

  public async getLatestAnalysis(): Promise<RepositoryAnalysis | null> {
    return this.storage.readJson<RepositoryAnalysis>('analysis/repository-analysis.json');
  }

  public async analyzeCurrentBaseline(): Promise<RepositoryAnalysis> {
    const startedAt = Date.now();
    const manifest = await this.repoManager.getBaselineManifest();
    const commitHash = manifest.commitHash;
    if (!commitHash || !FULL_COMMIT_SHA_REGEX.test(commitHash)) {
      throw new RepositoryValidationError(
        'BASELINE_NOT_RESOLVED',
        'Resolve a stable release or valid 40-character commit SHA before running repository analysis.',
      );
    }

    const cloneDir = this.repoManager.getClonePath();
    const useLocalClone =
      manifest.acquisitionMode === 'LOCAL_GIT_CLONE' &&
      fs.existsSync(path.join(cloneDir, '.git'));

    let targetInspectDir = cloneDir;
    const limitations: string[] = [];

    if (!useLocalClone) {
      // Populate read-only remote snapshot from GitHub API keyed by exact commit hash
      const snapshotRel = `cache/snapshots/${commitHash}`;
      targetInspectDir = this.storage.resolveInWorkspace(snapshotRel);
      const tree = await this.repoManager.getTree(commitHash);
      if (tree.truncated) {
        limitations.push('GitHub recursive tree response was truncated; file list may be incomplete.');
      }

      const relevantBlobs = tree.entries.filter(
        (e) =>
          e.type === 'blob' &&
          (e.path.endsWith('.py') ||
            e.path.endsWith('.md') ||
            e.path.endsWith('.rst') ||
            e.path === 'pyproject.toml' ||
            e.path === 'setup.cfg' ||
            e.path === 'setup.py' ||
            e.path.startsWith('requirements')),
      );

      // Bounded concurrency fetch from commit-pinned GitHub API / cache
      const batchSize = 6;
      for (let i = 0; i < relevantBlobs.length; i += batchSize) {
        const batch = relevantBlobs.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (entry) => {
            const dest = resolveSafePath(targetInspectDir, entry.path);
            if (fs.existsSync(dest)) return;
            const file = await this.repoManager.getFileContent(entry.path, commitHash);
            await fsp.mkdir(path.dirname(dest), { recursive: true });
            await fsp.writeFile(dest, file.content, 'utf8');
          }),
        );
      }
      limitations.push(
        `Analyzed from GitHub API snapshot at commit ${commitHash} (REMOTE_INSPECTION_ONLY); local Git clone and pytest verification have not run.`,
      );
    }

    const pyScript = path.resolve(process.cwd(), 'scripts', 'analyze_repository.py');
    let analysis: RepositoryAnalysis;

    try {
      const { stdout } = await execFileAsync('python3', [pyScript, targetInspectDir], {
        timeout: 60000,
        windowsHide: true,
        maxBuffer: 20 * 1024 * 1024,
      });
      const parsed = JSON.parse(stdout) as PythonAstOutput;
      analysis = {
        schemaVersion: SCHEMA_VERSION,
        repositoryFullName: APPROVED_REPOSITORY.fullName,
        commitHash,
        analyzerVersion: parsed.analyzerVersion,
        analysisMode: 'PYTHON_AST',
        sourceMode: manifest.acquisitionMode,
        analyzedAt: new Date().toISOString(),
        totalFiles: parsed.totalFiles,
        sourceFiles: parsed.sourceFiles,
        testFiles: parsed.testFiles,
        documentationFiles: parsed.documentationFiles,
        buildConfigFiles: parsed.buildConfigFiles,
        dependencies: parsed.dependencies,
        modules: parsed.modules,
        symbols: parsed.symbols,
        discoveredTestIdentifiers: parsed.discoveredTestIdentifiers,
        fileHashes: parsed.fileHashes,
        limitations: [...limitations, ...parsed.limitations],
      };
    } catch (err) {
      // Honest partial fallback when Python AST helper cannot execute
      const tree = await this.repoManager.getTree(commitHash);
      const blobs = tree.entries.filter((e) => e.type === 'blob');
      const sourceFiles = blobs
        .map((b) => b.path)
        .filter((p) => p.endsWith('.py') && !p.startsWith('tests/'));
      const testFiles = blobs
        .map((b) => b.path)
        .filter((p) => p.endsWith('.py') && p.startsWith('tests/'));
      const docFiles = blobs
        .map((b) => b.path)
        .filter((p) => p.endsWith('.md') || p.endsWith('.rst'));
      const configFiles = blobs
        .map((b) => b.path)
        .filter((p) => ['pyproject.toml', 'setup.cfg', 'setup.py', 'tox.ini'].includes(path.basename(p)));

      const reason = err instanceof Error ? err.message : String(err);
      analysis = {
        schemaVersion: SCHEMA_VERSION,
        repositoryFullName: APPROVED_REPOSITORY.fullName,
        commitHash,
        analyzerVersion: '1.0.0-tree-partial',
        analysisMode: 'PARTIAL_TREE_ONLY',
        sourceMode: manifest.acquisitionMode,
        analyzedAt: new Date().toISOString(),
        totalFiles: blobs.length,
        sourceFiles,
        testFiles,
        documentationFiles: docFiles,
        buildConfigFiles: configFiles,
        dependencies: [],
        modules: [],
        symbols: [],
        discoveredTestIdentifiers: [],
        fileHashes: {},
        limitations: [
          ...limitations,
          `Python AST analyzer unavailable (${reason}). Marked as PARTIAL_TREE_ONLY without symbol extraction.`,
        ],
      };
    }

    assertValidContract('RepositoryAnalysis', analysis);
    await this.storage.writeJsonAtomic('analysis/repository-analysis.json', analysis);

    await this.activity.log({
      operation: 'repository.analyze',
      component: 'ANALYZER',
      severity: analysis.analysisMode === 'PYTHON_AST' ? 'INFO' : 'WARN',
      status: 'PASSED',
      durationMs: Date.now() - startedAt,
      message: `Completed ${analysis.analysisMode} analysis at ${commitHash}: ${analysis.sourceFiles.length} source files, ${analysis.testFiles.length} test files, ${analysis.symbols.length} symbols.`,
    });

    return analysis;
  }
}
