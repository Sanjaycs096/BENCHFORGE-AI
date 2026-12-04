import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  APPROVED_REPOSITORY,
  FULL_COMMIT_SHA_REGEX,
  SAFE_RELEASE_TAG_REGEX,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import {
  assertValidContract,
  validateBaselineVerificationIntegrity,
} from '../../shared/schemas/index.ts';
import type {
  BaselineManifest,
  RepositoryMetadata,
  RepositoryRelease,
  RepositoryTreeEntry,
} from '../../shared/types/index.ts';
import { assertApprovedRepositoryUrl, FactoryConfigService } from '../config/FactoryConfigService.ts';
import { ActivityLogger } from '../logging/ActivityLogger.ts';
import { AtomicStorage, resolveSafePath, sha256Hex } from '../storage/AtomicStorage.ts';

const execFileAsync = promisify(execFile);

export class CapabilityUnavailableError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 501) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class RepositoryValidationError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

interface GitHubRepoApiResponse {
  name: string;
  full_name: string;
  html_url: string;
  description: string | null;
  default_branch: string;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  topics?: string[];
  license?: { spdx_id?: string | null; name?: string | null } | null;
}

interface GitHubReleaseApiItem {
  tag_name: string;
  name: string | null;
  prerelease: boolean;
  draft: boolean;
  published_at: string | null;
  target_commitish: string;
  html_url: string;
}

interface GitHubTreeApiResponse {
  sha: string;
  truncated: boolean;
  tree: Array<{
    path: string;
    type: 'blob' | 'tree' | 'commit';
    size?: number;
    sha: string;
  }>;
}

export interface TreeResult {
  commitHash: string;
  truncated: boolean;
  source: 'LOCAL_GIT_CLONE' | 'GITHUB_API';
  entries: RepositoryTreeEntry[];
}

export interface FileContentResult {
  commitHash: string;
  path: string;
  sizeBytes: number;
  sha256: string;
  source: 'LOCAL_GIT_CLONE' | 'GITHUB_API';
  content: string;
}

export class RepositoryManager {
  private readonly storage: AtomicStorage;
  private readonly configService: FactoryConfigService;
  private readonly activity: ActivityLogger;
  private readonly fetchImpl: typeof fetch;
  private activeLock: string | null = null;

  constructor(
    storage: AtomicStorage,
    configService: FactoryConfigService,
    activity: ActivityLogger,
    fetchImpl: typeof fetch = fetch,
  ) {
    this.storage = storage;
    this.configService = configService;
    this.activity = activity;
    this.fetchImpl = fetchImpl;
  }

  public getClonePath(): string {
    return path.join(this.storage.paths.repository, APPROVED_REPOSITORY.name);
  }

  private async withMutationLock<T>(operationName: string, fn: () => Promise<T>): Promise<T> {
    if (this.activeLock) {
      throw new RepositoryValidationError(
        'REPOSITORY_OPERATION_IN_PROGRESS',
        `Another repository operation (${this.activeLock}) is currently running. Please wait before starting ${operationName}.`,
        409,
      );
    }
    this.activeLock = operationName;
    try {
      return await fn();
    } finally {
      this.activeLock = null;
    }
  }

  private githubHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'BENCHFORGE-AI/0.1.0',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    const token = process.env.GITHUB_TOKEN?.trim();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  private async githubGetJson<T>(url: string, cacheRelPath?: string): Promise<T> {
    if (cacheRelPath) {
      const cached = await this.storage.readJson<T>(cacheRelPath);
      if (cached) {
        return cached;
      }
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: this.githubHeaders(),
        signal: controller.signal,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`GitHub API network error for ${url}: ${message}`);
    } finally {
      clearTimeout(timeout);
    }

    if (response.status === 403 || response.status === 429) {
      const remaining = response.headers.get('x-ratelimit-remaining');
      const reset = response.headers.get('x-ratelimit-reset');
      const resetHint = reset
        ? ` Rate limit resets at ${new Date(Number(reset) * 1000).toISOString()}.`
        : '';
      throw new RepositoryValidationError(
        'GITHUB_RATE_LIMIT',
        `GitHub API rate limit or forbidden response (${response.status}, remaining=${remaining ?? 'unknown'}).${resetHint} Configure GITHUB_TOKEN in server environment for higher limits.`,
        429,
      );
    }

    if (response.status === 404) {
      throw new RepositoryValidationError(
        'GITHUB_NOT_FOUND',
        `GitHub resource not found: ${url}`,
        404,
      );
    }

    if (!response.ok) {
      throw new Error(`GitHub API error ${response.status} ${response.statusText} for ${url}`);
    }

    const data = (await response.json()) as T;
    if (cacheRelPath) {
      await this.storage.writeJsonAtomic(cacheRelPath, data);
    }
    return data;
  }

  public async getMetadata(forceRefresh = false): Promise<RepositoryMetadata> {
    if (!forceRefresh) {
      const persisted = await this.storage.readJson<RepositoryMetadata>(
        'evidence/repository-metadata.json',
      );
      if (persisted) {
        return persisted;
      }
    }

    const startedAt = Date.now();
    assertApprovedRepositoryUrl(APPROVED_REPOSITORY.url);
    const raw = await this.githubGetJson<GitHubRepoApiResponse>(
      `https://api.github.com/repos/${APPROVED_REPOSITORY.owner}/${APPROVED_REPOSITORY.name}`,
    );

    const metadata: RepositoryMetadata = {
      schemaVersion: SCHEMA_VERSION,
      owner: APPROVED_REPOSITORY.owner,
      name: APPROVED_REPOSITORY.name,
      fullName: APPROVED_REPOSITORY.fullName,
      url: APPROVED_REPOSITORY.url,
      description: raw.description ?? null,
      license: raw.license?.spdx_id ?? raw.license?.name ?? null,
      defaultBranch: raw.default_branch || APPROVED_REPOSITORY.defaultBranch,
      stars: raw.stargazers_count ?? 0,
      forks: raw.forks_count ?? 0,
      openIssues: raw.open_issues_count ?? 0,
      topics: Array.isArray(raw.topics) ? raw.topics : [],
      retrievedAt: new Date().toISOString(),
      source: 'GITHUB_API',
    };

    await this.storage.writeJsonAtomic('evidence/repository-metadata.json', metadata);
    await this.activity.log({
      operation: 'repository.metadata.fetch',
      component: 'REPOSITORY',
      status: 'PASSED',
      durationMs: Date.now() - startedAt,
      message: `Retrieved GitHub metadata for ${metadata.fullName} (license: ${metadata.license ?? 'unknown'}).`,
    });
    return metadata;
  }

  public async getStableReleases(forceRefresh = false): Promise<RepositoryRelease[]> {
    const cacheRel = 'cache/github-releases-stable.json';
    if (!forceRefresh) {
      const cached = await this.storage.readJson<RepositoryRelease[]>(cacheRel);
      if (cached) {
        return cached;
      }
    }

    const startedAt = Date.now();
    const collected: RepositoryRelease[] = [];
    for (let page = 1; page <= 3; page++) {
      const items = await this.githubGetJson<GitHubReleaseApiItem[]>(
        `https://api.github.com/repos/${APPROVED_REPOSITORY.owner}/${APPROVED_REPOSITORY.name}/releases?per_page=30&page=${page}`,
      );
      if (!Array.isArray(items) || items.length === 0) {
        break;
      }
      for (const rel of items) {
        if (rel.draft || rel.prerelease) continue;
        if (!SAFE_RELEASE_TAG_REGEX.test(rel.tag_name)) continue;
        collected.push({
          tagName: rel.tag_name,
          name: rel.name,
          prerelease: false,
          draft: false,
          publishedAt: rel.published_at,
          targetCommitish: rel.target_commitish,
          htmlUrl: rel.html_url,
        });
      }
      if (items.length < 30) {
        break;
      }
    }

    await this.storage.writeJsonAtomic(cacheRel, collected);
    await this.activity.log({
      operation: 'repository.releases.fetch',
      component: 'REPOSITORY',
      status: 'PASSED',
      durationMs: Date.now() - startedAt,
      message: `Loaded ${collected.length} stable releases for ${APPROVED_REPOSITORY.fullName}.`,
    });
    return collected;
  }

  public async getBaselineManifest(): Promise<BaselineManifest> {
    const existing = await this.storage.readJson<BaselineManifest>('evidence/baseline-manifest.json');
    if (existing) {
      return existing;
    }
    const empty: BaselineManifest = {
      schemaVersion: SCHEMA_VERSION,
      repositoryOwner: APPROVED_REPOSITORY.owner,
      repositoryName: APPROVED_REPOSITORY.name,
      repositoryUrl: APPROVED_REPOSITORY.url,
      commitHash: null,
      selectedRelease: null,
      releaseResolutionMethod: null,
      license: null,
      acquisitionMode: 'UNINITIALIZED',
      verificationStatus: 'UNINITIALIZED',
      workingTreeClean: null,
      localClonePath: null,
      testResult: {
        status: 'NOT_RUN',
        runner: APPROVED_REPOSITORY.expectedTestRunner,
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
      acquiredAt: null,
      verifiedAt: null,
      limitations: [
        'No baseline release or commit has been resolved yet.',
        'Local Git clone and pytest verification have not been executed.',
      ],
    };
    assertValidContract('BaselineManifest', empty);
    return empty;
  }

  private async saveBaselineManifest(manifest: BaselineManifest): Promise<BaselineManifest> {
    const integrity = validateBaselineVerificationIntegrity(manifest);
    if (!integrity.valid) {
      throw new Error(`Refusing invalid BaselineManifest VERIFIED state: ${integrity.reasons.join(' ')}`);
    }
    assertValidContract('BaselineManifest', manifest);
    await this.storage.writeJsonAtomic('evidence/baseline-manifest.json', manifest);
    return manifest;
  }

  /**
   * Resolves a stable release tag (dereferencing annotated tags) or verifies an explicit
   * 40-character commit SHA against pallets/click via the GitHub API.
   */
  public async resolveBaseline(input: {
    releaseTag?: string;
    commitSha?: string;
  }): Promise<BaselineManifest> {
    return this.withMutationLock('resolve-baseline', async () => {
      const startedAt = Date.now();
      const releaseTag = input.releaseTag?.trim() || undefined;
      const commitSha = input.commitSha?.trim() || undefined;

      if (!releaseTag && !commitSha) {
        throw new RepositoryValidationError(
          'MISSING_BASELINE_TARGET',
          'Provide either a stable releaseTag or a full 40-character commitSha.',
        );
      }

      if (commitSha && !FULL_COMMIT_SHA_REGEX.test(commitSha)) {
        throw new RepositoryValidationError(
          'INVALID_COMMIT_SHA',
          'Commit hash must be an exact 40-character hexadecimal SHA-1 string.',
        );
      }

      if (releaseTag && !SAFE_RELEASE_TAG_REGEX.test(releaseTag)) {
        throw new RepositoryValidationError(
          'INVALID_RELEASE_TAG',
          'Release tag contains disallowed characters.',
        );
      }

      const metadata = await this.getMetadata();
      let resolvedCommit = '';
      let selectedRelease: string | null = releaseTag ?? null;
      let resolutionMethod: BaselineManifest['releaseResolutionMethod'] = null;

      if (releaseTag) {
        // Verify tag is not a known prerelease if listed in releases
        const releases = await this.getStableReleases();
        const matchingRelease = releases.find((r) => r.tagName === releaseTag);
        if (matchingRelease && matchingRelease.prerelease) {
          throw new RepositoryValidationError(
            'PRERELEASE_REJECTED',
            `Release ${releaseTag} is a prerelease and cannot be used as a stable baseline.`,
          );
        }

        const refUrl = `https://api.github.com/repos/${APPROVED_REPOSITORY.owner}/${APPROVED_REPOSITORY.name}/git/ref/tags/${encodeURIComponent(releaseTag)}`;
        const refData = await this.githubGetJson<{
          ref: string;
          object: { type: 'commit' | 'tag'; sha: string };
        }>(refUrl, `cache/tag-ref-${releaseTag}.json`);

        if (refData.object.type === 'tag') {
          // Annotated tag -> dereference to underlying commit!
          const tagObjUrl = `https://api.github.com/repos/${APPROVED_REPOSITORY.owner}/${APPROVED_REPOSITORY.name}/git/tags/${refData.object.sha}`;
          const tagObj = await this.githubGetJson<{
            object: { type: string; sha: string };
          }>(tagObjUrl, `cache/annotated-tag-${refData.object.sha}.json`);
          if (tagObj.object.type !== 'commit' || !FULL_COMMIT_SHA_REGEX.test(tagObj.object.sha)) {
            throw new Error(`Annotated tag ${releaseTag} did not resolve to a valid commit SHA.`);
          }
          resolvedCommit = tagObj.object.sha.toLowerCase();
          resolutionMethod = 'ANNOTATED_TAG';
        } else {
          if (!FULL_COMMIT_SHA_REGEX.test(refData.object.sha)) {
            throw new Error(`Tag ${releaseTag} did not resolve to a valid 40-char commit SHA.`);
          }
          resolvedCommit = refData.object.sha.toLowerCase();
          resolutionMethod = 'LIGHTWEIGHT_TAG';
        }
      } else if (commitSha) {
        const normalizedSha = commitSha.toLowerCase();
        const commitUrl = `https://api.github.com/repos/${APPROVED_REPOSITORY.owner}/${APPROVED_REPOSITORY.name}/commits/${normalizedSha}`;
        const commitData = await this.githubGetJson<{ sha: string }>(
          commitUrl,
          `cache/commit-${normalizedSha}.json`,
        );
        if (!FULL_COMMIT_SHA_REGEX.test(commitData.sha)) {
          throw new Error(`GitHub did not confirm a valid 40-character commit SHA for ${commitSha}.`);
        }
        resolvedCommit = commitData.sha.toLowerCase();
        resolutionMethod = 'COMMIT_SHA';
      }

      await this.configService.saveRepositoryConfig({
        selectedReleaseTag: selectedRelease,
        pinnedCommitSha: resolvedCommit,
        defaultBranch: metadata.defaultBranch,
      });

      const manifest: BaselineManifest = {
        schemaVersion: SCHEMA_VERSION,
        repositoryOwner: APPROVED_REPOSITORY.owner,
        repositoryName: APPROVED_REPOSITORY.name,
        repositoryUrl: APPROVED_REPOSITORY.url,
        commitHash: resolvedCommit,
        selectedRelease,
        releaseResolutionMethod: resolutionMethod,
        license: metadata.license,
        acquisitionMode: 'REMOTE_INSPECTION_ONLY',
        verificationStatus: 'REMOTE_INSPECTION_ONLY',
        workingTreeClean: null,
        localClonePath: null,
        testResult: {
          status: 'NOT_RUN',
          runner: APPROVED_REPOSITORY.expectedTestRunner,
          exitCode: null,
          passedCount: null,
          failedCount: null,
          skippedCount: null,
          durationMs: null,
          logPath: null,
          command: null,
          errorMessage: null,
        },
        evidenceReferences: ['evidence/repository-metadata.json'],
        acquiredAt: new Date().toISOString(),
        verifiedAt: null,
        limitations: [
          'Resolved via GitHub REST API (REMOTE_INSPECTION_ONLY).',
          'Local Git clone and pytest baseline verification have not been executed yet.',
        ],
      };

      await this.saveBaselineManifest(manifest);
      await this.activity.log({
        operation: 'repository.baseline.resolve',
        component: 'REPOSITORY',
        status: 'PASSED',
        durationMs: Date.now() - startedAt,
        message: `Resolved ${selectedRelease ? `release ${selectedRelease}` : 'commit'} to ${resolvedCommit} (${resolutionMethod}) in REMOTE_INSPECTION_ONLY mode.`,
        metadata: { commitHash: resolvedCommit, releaseTag: selectedRelease, resolutionMethod },
      });

      return manifest;
    });
  }

  public async getTree(commitSha?: string): Promise<TreeResult> {
    const manifest = await this.getBaselineManifest();
    const targetSha = (commitSha ?? manifest.commitHash ?? '').trim().toLowerCase();
    if (!FULL_COMMIT_SHA_REGEX.test(targetSha)) {
      throw new RepositoryValidationError(
        'BASELINE_NOT_RESOLVED',
        'Resolve a stable release or valid 40-character commit SHA before fetching the repository tree.',
      );
    }

    // Prefer local clone if verified/checked out at this exact commit
    const clonePath = this.getClonePath();
    if (
      manifest.acquisitionMode === 'LOCAL_GIT_CLONE' &&
      manifest.commitHash === targetSha &&
      fs.existsSync(path.join(clonePath, '.git'))
    ) {
      const entries = await this.walkLocalCloneTree(clonePath);
      return {
        commitHash: targetSha,
        truncated: false,
        source: 'LOCAL_GIT_CLONE',
        entries,
      };
    }

    const url = `https://api.github.com/repos/${APPROVED_REPOSITORY.owner}/${APPROVED_REPOSITORY.name}/git/trees/${targetSha}?recursive=1`;
    const raw = await this.githubGetJson<GitHubTreeApiResponse>(
      url,
      `cache/tree-${targetSha}.json`,
    );

    const entries: RepositoryTreeEntry[] = (raw.tree ?? [])
      .filter((item) => item.type === 'blob' || item.type === 'tree')
      .map((item) => ({
        path: item.path,
        type: item.type === 'tree' ? 'tree' : 'blob',
        size: item.size ?? 0,
        sha: item.sha,
      }));

    return {
      commitHash: targetSha,
      truncated: Boolean(raw.truncated),
      source: 'GITHUB_API',
      entries,
    };
  }

  private async walkLocalCloneTree(clonePath: string): Promise<RepositoryTreeEntry[]> {
    const results: RepositoryTreeEntry[] = [];
    const walk = async (dir: string): Promise<void> => {
      const items = await fsp.readdir(dir, { withFileTypes: true });
      items.sort((a, b) => a.name.localeCompare(b.name));
      for (const item of items) {
        if (item.name === '.git' || item.name === '.venv' || item.name === '__pycache__') continue;
        if (item.isSymbolicLink()) continue;
        const full = path.join(dir, item.name);
        const rel = path.relative(clonePath, full).split(path.sep).join('/');
        if (item.isDirectory()) {
          results.push({ path: rel, type: 'tree', size: 0, sha: '' });
          await walk(full);
        } else if (item.isFile()) {
          const stat = await fsp.stat(full);
          results.push({ path: rel, type: 'blob', size: stat.size, sha: '' });
        }
      }
    };
    await walk(clonePath);
    return results;
  }

  public async getFileContent(filePath: string, commitSha?: string): Promise<FileContentResult> {
    const cleanRel = filePath.trim().replace(/^\/+/, '');
    if (!cleanRel || cleanRel.includes('..') || cleanRel.includes('\0')) {
      throw new RepositoryValidationError('INVALID_FILE_PATH', 'Invalid repository file path.');
    }

    const manifest = await this.getBaselineManifest();
    const targetSha = (commitSha ?? manifest.commitHash ?? '').trim().toLowerCase();
    if (!FULL_COMMIT_SHA_REGEX.test(targetSha)) {
      throw new RepositoryValidationError(
        'BASELINE_NOT_RESOLVED',
        'Resolve a baseline commit before inspecting repository files.',
      );
    }

    const clonePath = this.getClonePath();
    if (
      manifest.acquisitionMode === 'LOCAL_GIT_CLONE' &&
      manifest.commitHash === targetSha &&
      fs.existsSync(path.join(clonePath, '.git'))
    ) {
      const safeFile = resolveSafePath(clonePath, cleanRel);
      const content = await fsp.readFile(safeFile, 'utf8');
      return {
        commitHash: targetSha,
        path: cleanRel,
        sizeBytes: Buffer.byteLength(content, 'utf8'),
        sha256: sha256Hex(content),
        source: 'LOCAL_GIT_CLONE',
        content,
      };
    }

    const cacheKey = sha256Hex(`${targetSha}:${cleanRel}`);
    const cacheRel = `cache/files/${targetSha}/${cacheKey}.json`;
    const cached = await this.storage.readJson<FileContentResult>(cacheRel);
    if (cached) {
      return cached;
    }

    const encodedSegments = cleanRel.split('/').map(encodeURIComponent).join('/');
    const rawUrl = `https://raw.githubusercontent.com/${APPROVED_REPOSITORY.owner}/${APPROVED_REPOSITORY.name}/${targetSha}/${encodedSegments}`;

    let content: string | null = null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const rawRes = await this.fetchImpl(rawUrl, {
        method: 'GET',
        headers: { 'User-Agent': 'BENCHFORGE-AI/0.1.0' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (rawRes.ok) {
        content = await rawRes.text();
      }
    } catch {
      content = null;
    }

    if (content === null) {
      const url = `https://api.github.com/repos/${APPROVED_REPOSITORY.owner}/${APPROVED_REPOSITORY.name}/contents/${encodedSegments}?ref=${targetSha}`;
      const raw = await this.githubGetJson<{
        type: string;
        size: number;
        content?: string;
        encoding?: string;
      }>(url);

      if (raw.type !== 'file' || typeof raw.content !== 'string') {
        throw new RepositoryValidationError('NOT_A_FILE', `Path ${cleanRel} is not a readable text file.`);
      }
      content = Buffer.from(raw.content, (raw.encoding as BufferEncoding) || 'base64').toString('utf8');
    }

    const result: FileContentResult = {
      commitHash: targetSha,
      path: cleanRel,
      sizeBytes: Buffer.byteLength(content, 'utf8'),
      sha256: sha256Hex(content),
      source: 'GITHUB_API',
      content,
    };
    await this.storage.writeJsonAtomic(cacheRel, result);
    return result;
  }

  private async execGit(args: string[], cwd?: string, timeoutMs = 120000): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
      env: {
        PATH: process.env.PATH ?? '',
        HOME: process.env.HOME ?? '',
        LANG: 'C.UTF-8',
        GIT_TERMINAL_PROMPT: '0',
      },
    });
    return stdout.trim();
  }

  /**
   * Authoritative Local Git Clone Mode (executable via CLI or loopback-only local runtime).
   * Never deletes or overwrites an existing workspace automatically.
   */
  public async prepareLocalClone(options: {
    releaseTag?: string;
    commitSha?: string;
  } = {}): Promise<BaselineManifest> {
    return this.withMutationLock('prepare-local-clone', async () => {
      const startedAt = Date.now();
      await this.storage.ensureWorkspaceDirs();

      // Check git availability
      try {
        await this.execGit(['--version'], undefined, 5000);
      } catch {
        throw new CapabilityUnavailableError(
          'GIT_UNAVAILABLE',
          'Git CLI is not installed or not executable in this environment.',
        );
      }

      let currentManifest = await this.getBaselineManifest();
      if (options.releaseTag || options.commitSha || !currentManifest.commitHash) {
        if (!options.releaseTag && !options.commitSha) {
          const releases = await this.getStableReleases();
          if (releases.length === 0) {
            throw new Error('No stable releases found for pallets/click.');
          }
          const preferredRelease =
            releases.find((r) => r.tagName === APPROVED_REPOSITORY.defaultRelease) ?? releases[0];
          currentManifest = await this.resolveTargetWithoutLock({ releaseTag: preferredRelease.tagName });
        } else {
          // Resolve directly inside mutation lock to avoid re-entrancy
          currentManifest = await this.resolveTargetWithoutLock(options);
        }
      }

      const targetSha = currentManifest.commitHash!;
      const cloneDir = this.getClonePath();

      if (fs.existsSync(cloneDir)) {
        const entries = await fsp.readdir(cloneDir);
        if (entries.length > 0) {
          if (!fs.existsSync(path.join(cloneDir, '.git'))) {
            throw new RepositoryValidationError(
              'EXISTING_WORKSPACE_NOT_EMPTY',
              `Target clone directory ${cloneDir} exists and is non-empty without .git. Refusing automatic overwrite.`,
              409,
            );
          }
          const originUrl = await this.execGit(['remote', 'get-url', 'origin'], cloneDir);
          assertApprovedRepositoryUrl(originUrl);
          const status = await this.execGit(['status', '--porcelain'], cloneDir);
          if (status.length > 0) {
            throw new RepositoryValidationError(
              'DIRTY_WORKSPACE',
              `Existing clone at ${cloneDir} has uncommitted changes. Refusing to overwrite.`,
              409,
            );
          }
          await this.execGit(['fetch', '--tags', 'origin'], cloneDir);
        } else {
          await this.execGit(['clone', '--no-checkout', APPROVED_REPOSITORY.cloneUrl, cloneDir]);
        }
      } else {
        await this.execGit(['clone', '--no-checkout', APPROVED_REPOSITORY.cloneUrl, cloneDir]);
      }

      await this.execGit(['checkout', '--detach', targetSha], cloneDir);
      const actualHead = (await this.execGit(['rev-parse', 'HEAD'], cloneDir)).toLowerCase();
      if (actualHead !== targetSha) {
        throw new Error(`HEAD mismatch after checkout: expected ${targetSha}, got ${actualHead}`);
      }
      const cleanTree = (await this.execGit(['status', '--porcelain'], cloneDir)).length === 0;

      const updated: BaselineManifest = {
        ...currentManifest,
        acquisitionMode: 'LOCAL_GIT_CLONE',
        verificationStatus: 'CLONED_UNVERIFIED',
        workingTreeClean: cleanTree,
        localClonePath: cloneDir,
        verifiedAt: null,
        limitations: [
          'Cloned locally in detached HEAD mode; baseline pytest verification has not passed yet.',
        ],
      };
      await this.saveBaselineManifest(updated);

      await this.activity.log({
        operation: 'repository.local.prepare',
        component: 'REPOSITORY',
        status: 'PASSED',
        durationMs: Date.now() - startedAt,
        message: `Prepared local detached-HEAD clone at ${actualHead} (${cloneDir}).`,
      });
      return updated;
    });
  }

  private async resolveTargetWithoutLock(input: {
    releaseTag?: string;
    commitSha?: string;
  }): Promise<BaselineManifest> {
    const metadata = await this.getMetadata();
    let resolvedCommit = '';
    let selectedRelease: string | null = input.releaseTag?.trim() ?? null;
    let resolutionMethod: BaselineManifest['releaseResolutionMethod'] = null;

    if (selectedRelease) {
      const refData = await this.githubGetJson<{
        object: { type: 'commit' | 'tag'; sha: string };
      }>(
        `https://api.github.com/repos/${APPROVED_REPOSITORY.owner}/${APPROVED_REPOSITORY.name}/git/ref/tags/${encodeURIComponent(selectedRelease)}`,
      );
      if (refData.object.type === 'tag') {
        const tagObj = await this.githubGetJson<{ object: { sha: string } }>(
          `https://api.github.com/repos/${APPROVED_REPOSITORY.owner}/${APPROVED_REPOSITORY.name}/git/tags/${refData.object.sha}`,
        );
        resolvedCommit = tagObj.object.sha.toLowerCase();
        resolutionMethod = 'ANNOTATED_TAG';
      } else {
        resolvedCommit = refData.object.sha.toLowerCase();
        resolutionMethod = 'LIGHTWEIGHT_TAG';
      }
    } else if (input.commitSha) {
      const sha = input.commitSha.trim().toLowerCase();
      if (!FULL_COMMIT_SHA_REGEX.test(sha)) {
        throw new RepositoryValidationError('INVALID_COMMIT_SHA', 'Invalid 40-char commit SHA.');
      }
      const c = await this.githubGetJson<{ sha: string }>(
        `https://api.github.com/repos/${APPROVED_REPOSITORY.owner}/${APPROVED_REPOSITORY.name}/commits/${sha}`,
      );
      resolvedCommit = c.sha.toLowerCase();
      resolutionMethod = 'COMMIT_SHA';
    }

    await this.configService.saveRepositoryConfig({
      selectedReleaseTag: selectedRelease,
      pinnedCommitSha: resolvedCommit,
      defaultBranch: metadata.defaultBranch,
    });

    const m: BaselineManifest = {
      schemaVersion: SCHEMA_VERSION,
      repositoryOwner: APPROVED_REPOSITORY.owner,
      repositoryName: APPROVED_REPOSITORY.name,
      repositoryUrl: APPROVED_REPOSITORY.url,
      commitHash: resolvedCommit,
      selectedRelease,
      releaseResolutionMethod: resolutionMethod,
      license: metadata.license,
      acquisitionMode: 'REMOTE_INSPECTION_ONLY',
      verificationStatus: 'REMOTE_INSPECTION_ONLY',
      workingTreeClean: null,
      localClonePath: null,
      testResult: {
        status: 'NOT_RUN',
        runner: APPROVED_REPOSITORY.expectedTestRunner,
        exitCode: null,
        passedCount: null,
        failedCount: null,
        skippedCount: null,
        durationMs: null,
        logPath: null,
        command: null,
        errorMessage: null,
      },
      evidenceReferences: ['evidence/repository-metadata.json'],
      acquiredAt: new Date().toISOString(),
      verifiedAt: null,
      limitations: ['Resolved baseline target; verification pending.'],
    };
    return this.saveBaselineManifest(m);
  }

  public async verifyLocalBaseline(): Promise<BaselineManifest> {
    return this.withMutationLock('verify-local-baseline', async () => {
      const startedAt = Date.now();
      const manifest = await this.getBaselineManifest();
      const cloneDir = this.getClonePath();

      if (manifest.acquisitionMode !== 'LOCAL_GIT_CLONE' || !fs.existsSync(path.join(cloneDir, '.git'))) {
        throw new RepositoryValidationError(
          'LOCAL_CLONE_REQUIRED',
          'A verified baseline requires a local Git clone of pallets/click. Run `npm run repo:prepare` first.',
          412,
        );
      }

      const originUrl = await this.execGit(['remote', 'get-url', 'origin'], cloneDir);
      assertApprovedRepositoryUrl(originUrl);
      const actualHead = (await this.execGit(['rev-parse', 'HEAD'], cloneDir)).toLowerCase();
      const statusOut = await this.execGit(['status', '--porcelain'], cloneDir);
      const cleanTree = statusOut.length === 0;

      if (!cleanTree || actualHead !== manifest.commitHash) {
        const failedManifest: BaselineManifest = {
          ...manifest,
          workingTreeClean: cleanTree,
          verificationStatus: 'FAILED',
          verifiedAt: null,
          testResult: {
            ...manifest.testResult,
            status: 'FAILED',
            errorMessage: !cleanTree
              ? 'Working tree is not clean; upstream baseline must remain immutable.'
              : `HEAD (${actualHead}) does not match pinned commit (${manifest.commitHash}).`,
          },
        };
        await this.saveBaselineManifest(failedManifest);
        throw new RepositoryValidationError(
          'BASELINE_INTEGRITY_FAILED',
          failedManifest.testResult.errorMessage!,
          409,
        );
      }

      // Check Python + pytest + editable package availability (prefer local .venv inside workspace if present)
      const venvPython = path.join(this.storage.paths.repository, '.venv', 'bin', 'python');
      const pythonBin = fs.existsSync(venvPython) ? venvPython : 'python3';

      let pytestAvailable = false;
      try {
        await execFileAsync(
          pythonBin,
          ['-c', 'import click, pytest; print(click.__file__)'],
          {
            cwd: cloneDir,
            timeout: 10000,
            windowsHide: true,
            env: {
              PATH: process.env.PATH ?? '',
              HOME: process.env.HOME ?? '',
              PYTHONPATH: path.join(cloneDir, 'src'),
              LANG: 'C.UTF-8',
            },
          },
        );
        pytestAvailable = true;
      } catch {
        pytestAvailable = false;
      }

      const beforeHashes = await this.computeSourceAndRegressionHashes(cloneDir);

      if (!pytestAvailable) {
        const blocked: BaselineManifest = {
          ...manifest,
          workingTreeClean: cleanTree,
          verificationStatus: 'BLOCKED',
          verifiedAt: null,
          sourceFileHashes: beforeHashes.sourceFileHashes,
          regressionFileHashes: beforeHashes.regressionFileHashes,
          dependencyInstallStatus: 'BLOCKED',
          testResult: {
            ...manifest.testResult,
            status: 'BLOCKED',
            command: `${pythonBin} -m pytest`,
            errorMessage:
              'pytest or click editable dependency is unavailable in Python environment or workspace/.venv. Install click + pytest locally (see docs/LOCAL_EXECUTION.md) before running baseline verification.',
          },
          limitations: [
            'pytest unavailable in current runtime; baseline remains unverified until pytest executes cleanly.',
          ],
        };
        await this.saveBaselineManifest(blocked);
        await this.activity.log({
          operation: 'repository.baseline.verify',
          component: 'REPOSITORY',
          severity: 'WARN',
          status: 'BLOCKED',
          durationMs: Date.now() - startedAt,
          message: 'Baseline verification blocked: pytest is not installed in Python environment.',
          errorMessage: blocked.testResult.errorMessage,
        });
        throw new CapabilityUnavailableError(
          'PYTEST_UNAVAILABLE',
          blocked.testResult.errorMessage!,
          501,
        );
      }

      // Collect authoritative pytest node IDs before executing suite
      const collectedTestIds = await this.collectLocalTestIds(cloneDir, pythonBin);

      // Execute real pytest against the clean clone
      const testStart = Date.now();
      let exitCode = 0;
      let combinedOutput = '';
      try {
        const { stdout, stderr } = await execFileAsync(pythonBin, ['-m', 'pytest', '-rs', '-q'], {
          cwd: cloneDir,
          timeout: 180000,
          windowsHide: true,
          maxBuffer: 10 * 1024 * 1024,
          env: {
            PATH: process.env.PATH ?? '',
            HOME: process.env.HOME ?? '',
            PYTHONPATH: path.join(cloneDir, 'src'),
            LANG: 'C.UTF-8',
          },
        });
        combinedOutput = `${stdout}\n${stderr}`.trim();
      } catch (err) {
        const execErr = err as { code?: number; stdout?: string; stderr?: string; message?: string };
        exitCode = typeof execErr.code === 'number' ? execErr.code : 1;
        combinedOutput = `${execErr.stdout ?? ''}\n${execErr.stderr ?? ''}\n${execErr.message ?? ''}`.trim();
      }

      const testDuration = Date.now() - testStart;
      const logWrite = await this.storage.writeTextAtomic(
        'evidence/baseline-pytest.log',
        combinedOutput + '\n',
      );

      const postStatusOut = await this.execGit(['status', '--porcelain'], cloneDir);
      const postCleanTree = postStatusOut.length === 0;
      const afterHashes = await this.computeSourceAndRegressionHashes(cloneDir);
      const hashesUnchanged =
        JSON.stringify(beforeHashes.sourceFileHashes) === JSON.stringify(afterHashes.sourceFileHashes) &&
        JSON.stringify(beforeHashes.regressionFileHashes) === JSON.stringify(afterHashes.regressionFileHashes);

      const passedMatch = combinedOutput.match(/(\d+)\s+passed/);
      const failedMatch = combinedOutput.match(/(\d+)\s+failed/);
      const skippedMatch = combinedOutput.match(/(\d+)\s+skipped/);
      const passedCount = passedMatch ? Number(passedMatch[1]) : null;
      const failedCount = failedMatch ? Number(failedMatch[1]) : 0;
      const skippedCount = skippedMatch ? Number(skippedMatch[1]) : 0;
      const platformSkips = combinedOutput
        .split('\n')
        .filter((line) => /^SKIPPED\s+\[/i.test(line.trim()))
        .slice(0, 50)
        .map((line) => line.trim());

      const passed = exitCode === 0 && cleanTree && postCleanTree && hashesUnchanged;
      let integrityFailureMessage: string | null = null;
      if (!postCleanTree || !hashesUnchanged) {
        integrityFailureMessage =
          'Baseline clone working tree or source/test file hashes changed during pytest execution.';
      } else if (exitCode !== 0) {
        integrityFailureMessage = `pytest exited with code ${exitCode}`;
      }

      const verifiedManifest: BaselineManifest = {
        ...manifest,
        workingTreeClean: cleanTree && postCleanTree,
        verificationStatus: passed ? 'VERIFIED' : 'FAILED',
        verifiedAt: passed ? new Date().toISOString() : null,
        collectedTestIds,
        testCollectionCount: collectedTestIds.length,
        platformSkips,
        sourceFileHashes: afterHashes.sourceFileHashes,
        regressionFileHashes: afterHashes.regressionFileHashes,
        dependencyInstallStatus: passed ? 'PASSED' : 'FAILED',
        evidenceReferences: Array.from(
          new Set([
            ...manifest.evidenceReferences,
            'evidence/baseline-pytest.log',
            `sha256:${logWrite.sha256}`,
          ]),
        ),
        testResult: {
          status: passed ? 'PASSED' : 'FAILED',
          runner: 'pytest',
          exitCode,
          passedCount,
          failedCount,
          skippedCount,
          durationMs: testDuration,
          logPath: 'evidence/baseline-pytest.log',
          command: `${pythonBin} -m pytest -rs -q`,
          errorMessage: integrityFailureMessage,
        },
        limitations: passed
          ? []
          : [integrityFailureMessage ?? 'Existing pytest suite did not pass; baseline is not verified.'],
      };

      await this.saveBaselineManifest(verifiedManifest);
      await this.activity.log({
        operation: 'repository.baseline.verify',
        component: 'REPOSITORY',
        severity: passed ? 'INFO' : 'ERROR',
        status: passed ? 'PASSED' : 'FAILED',
        durationMs: Date.now() - startedAt,
        message: passed
          ? `Verified baseline at ${actualHead}: ${passedCount ?? 0} passed, ${skippedCount} skipped, ${collectedTestIds.length} collected node IDs.`
          : `Baseline verification failed at ${actualHead}: ${integrityFailureMessage}`,
        errorMessage: verifiedManifest.testResult.errorMessage,
      });

      return verifiedManifest;
    });
  }

  public async collectLocalTestIds(cloneDir = this.getClonePath(), pythonBinOverride?: string): Promise<string[]> {
    if (!fs.existsSync(cloneDir)) return [];
    const venvPython = path.join(this.storage.paths.repository, '.venv', 'bin', 'python');
    const pythonBin = pythonBinOverride ?? (fs.existsSync(venvPython) ? venvPython : 'python3');
    try {
      const { stdout } = await execFileAsync(pythonBin, ['-m', 'pytest', '--collect-only', '-q'], {
        cwd: cloneDir,
        timeout: 60000,
        windowsHide: true,
        maxBuffer: 10 * 1024 * 1024,
        env: {
          PATH: process.env.PATH ?? '',
          HOME: process.env.HOME ?? '',
          PYTHONPATH: path.join(cloneDir, 'src'),
          LANG: 'C.UTF-8',
        },
      });
      return stdout
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('tests/') && line.includes('::'));
    } catch {
      return [];
    }
  }

  public async computeSourceAndRegressionHashes(cloneDir = this.getClonePath()): Promise<{
    sourceFileHashes: Record<string, string>;
    regressionFileHashes: Record<string, string>;
  }> {
    const sourceFileHashes: Record<string, string> = {};
    const regressionFileHashes: Record<string, string> = {};
    if (!fs.existsSync(cloneDir)) {
      return { sourceFileHashes, regressionFileHashes };
    }
    const entries = await this.walkLocalCloneTree(cloneDir);
    for (const entry of entries) {
      if (entry.type !== 'blob') continue;
      if (entry.path.startsWith('src/') && entry.path.endsWith('.py')) {
        const content = await fsp.readFile(path.join(cloneDir, entry.path), 'utf8');
        sourceFileHashes[entry.path] = sha256Hex(content);
      } else if (entry.path.startsWith('tests/') && entry.path.endsWith('.py')) {
        const content = await fsp.readFile(path.join(cloneDir, entry.path), 'utf8');
        regressionFileHashes[entry.path] = sha256Hex(content);
      }
    }
    return { sourceFileHashes, regressionFileHashes };
  }
}
