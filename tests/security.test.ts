import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertApprovedRepositoryUrl,
  redactSecrets,
} from '../src/core/config/FactoryConfigService.ts';
import { resolveSafePath } from '../src/core/storage/AtomicStorage.ts';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

describe('Security Safeguards', () => {
  it('allows only pallets/click repository URLs', () => {
    expect(() => assertApprovedRepositoryUrl('https://github.com/pallets/click')).not.toThrow();
    expect(() => assertApprovedRepositoryUrl('https://github.com/pallets/click.git')).not.toThrow();
    expect(() => assertApprovedRepositoryUrl('https://github.com/pallets/flask')).toThrow();
    expect(() => assertApprovedRepositoryUrl('file:///etc/passwd')).toThrow();
  });

  it('blocks path traversal and symlink escapes', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-sec-'));
    tempDirs.push(root);
    const workspace = path.join(root, 'workspace');
    const outside = path.join(root, 'outside');
    await fsp.mkdir(workspace, { recursive: true });
    await fsp.mkdir(outside, { recursive: true });
    await fsp.writeFile(path.join(outside, 'secret.txt'), 'secret', 'utf8');

    expect(() => resolveSafePath(workspace, '../outside/secret.txt')).toThrow(/traversal/i);
    expect(() => resolveSafePath(workspace, '/etc/passwd')).toThrow(/absolute/i);
    expect(() => resolveSafePath(workspace, 'bad\0file')).toThrow(/null/i);

    // Symlink escape test
    const linkPath = path.join(workspace, 'escape-link');
    fs.symlinkSync(outside, linkPath);
    expect(() => resolveSafePath(workspace, 'escape-link/secret.txt')).toThrow(/symlink escape/i);

    const valid = resolveSafePath(workspace, 'evidence/report.json');
    expect(valid.startsWith(workspace + path.sep)).toBe(true);
  });

  it('redacts API keys and bearer tokens from log strings', () => {
    const sample = 'Failed calling API with AIzaSyDummyTestKey123456789012345 and ghp_abcdefghijklmnopqrstuv123456 and Bearer tok.123.abc';
    const redacted = redactSecrets(sample);
    expect(redacted).not.toContain('AIzaSyDummyTestKey123456789012345');
    expect(redacted).not.toContain('ghp_abcdefghijklmnopqrstuv123456');
    expect(redacted).not.toContain('tok.123.abc');
    expect(redacted).toContain('[REDACTED]');
  });
});
