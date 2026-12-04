import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FactoryConfigService } from '../src/core/config/FactoryConfigService.ts';
import { ActivityLogger } from '../src/core/logging/ActivityLogger.ts';
import { RepositoryManager } from '../src/core/repository/RepositoryManager.ts';
import { AtomicStorage } from '../src/core/storage/AtomicStorage.ts';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fsp.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('RepositoryManager (Mocked GitHub API Unit Tests)', () => {
  it('resolves annotated tags to their underlying 40-char commit SHA and marks REMOTE_INSPECTION_ONLY', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-repo-'));
    tempDirs.push(dir);
    const storage = new AtomicStorage(dir);
    const config = new FactoryConfigService(storage);
    const activity = new ActivityLogger(storage);

    const tagObjectSha = '1'.repeat(40);
    const underlyingCommitSha = '2'.repeat(40);

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/repos/pallets/click')) {
        return jsonResponse({
          name: 'click',
          full_name: 'pallets/click',
          html_url: 'https://github.com/pallets/click',
          description: 'Python composable command line interface toolkit.',
          default_branch: 'main',
          stargazers_count: 15000,
          forks_count: 1400,
          open_issues_count: 100,
          license: { spdx_id: 'BSD-3-Clause' },
        });
      }
      if (url.includes('/releases?')) {
        return jsonResponse([
          {
            tag_name: '8.2.0a1',
            name: '8.2.0a1',
            prerelease: true,
            draft: false,
            published_at: '2025-01-01T00:00:00Z',
            target_commitish: 'main',
            html_url: 'https://github.com/pallets/click/releases/tag/8.2.0a1',
          },
          {
            tag_name: '8.1.8',
            name: '8.1.8',
            prerelease: false,
            draft: false,
            published_at: '2024-12-20T00:00:00Z',
            target_commitish: 'main',
            html_url: 'https://github.com/pallets/click/releases/tag/8.1.8',
          },
        ]);
      }
      if (url.endsWith('/git/ref/tags/8.1.8')) {
        return jsonResponse({
          ref: 'refs/tags/8.1.8',
          object: { type: 'tag', sha: tagObjectSha },
        });
      }
      if (url.endsWith(`/git/tags/${tagObjectSha}`)) {
        return jsonResponse({
          object: { type: 'commit', sha: underlyingCommitSha },
        });
      }
      return jsonResponse({ message: 'Not Found' }, 404);
    };

    const manager = new RepositoryManager(storage, config, activity, mockFetch);
    const releases = await manager.getStableReleases();
    expect(releases.map((r) => r.tagName)).toEqual(['8.1.8']);

    const manifest = await manager.resolveBaseline({ releaseTag: '8.1.8' });
    expect(manifest.commitHash).toBe(underlyingCommitSha);
    expect(manifest.releaseResolutionMethod).toBe('ANNOTATED_TAG');
    expect(manifest.acquisitionMode).toBe('REMOTE_INSPECTION_ONLY');
    expect(manifest.verificationStatus).toBe('REMOTE_INSPECTION_ONLY');
  });

  it('rejects invalid commit hashes and refuses verifyLocalBaseline without local clone', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-repo2-'));
    tempDirs.push(dir);
    const storage = new AtomicStorage(dir);
    const config = new FactoryConfigService(storage);
    const activity = new ActivityLogger(storage);
    const manager = new RepositoryManager(storage, config, activity);

    await expect(manager.resolveBaseline({ commitSha: 'abc123' })).rejects.toThrow(/40-character/i);
    await expect(manager.verifyLocalBaseline()).rejects.toThrow(/local Git clone/i);
  });
});
