import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export interface WorkspacePaths {
  root: string;
  repository: string;
  analysis: string;
  runs: string;
  tasks: string;
  evidence: string;
  cache: string;
  config: string;
}

/**
 * Resolves a candidate relative path strictly inside baseDir, blocking path traversal
 * and symlink escape when existing ancestor directories are inspected.
 */
export function resolveSafePath(baseDir: string, relativeTarget: string): string {
  if (!relativeTarget || typeof relativeTarget !== 'string') {
    throw new Error('Invalid relative path: must be a non-empty string.');
  }
  if (relativeTarget.includes('\0')) {
    throw new Error('Invalid path: null byte detected.');
  }
  if (path.isAbsolute(relativeTarget)) {
    throw new Error(`Unsafe absolute path rejected: ${relativeTarget}`);
  }

  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, relativeTarget);

  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error(`Path traversal rejected: ${relativeTarget}`);
  }

  if (fs.existsSync(resolvedBase)) {
    const realBase = fs.realpathSync(resolvedBase);
    // Check existing target or deepest existing ancestor to prevent symlink escape
    let cursor = resolvedTarget;
    while (cursor !== resolvedBase && !fs.existsSync(cursor)) {
      cursor = path.dirname(cursor);
    }
    if (fs.existsSync(cursor)) {
      const realCursor = fs.realpathSync(cursor);
      if (
        realCursor !== realBase &&
        !realCursor.startsWith(realBase + path.sep)
      ) {
        throw new Error(`Symlink escape rejected for path: ${relativeTarget}`);
      }
    }
  }

  return resolvedTarget;
}

export function sha256Hex(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export class AtomicStorage {
  public readonly paths: WorkspacePaths;

  constructor(workspaceRoot?: string) {
    const rawRoot =
      workspaceRoot ||
      process.env.BENCHFORGE_WORKSPACE ||
      path.resolve(process.cwd(), 'workspace');
    const resolvedRoot = path.resolve(process.cwd(), rawRoot);
    this.paths = {
      root: resolvedRoot,
      repository: path.join(resolvedRoot, 'repository'),
      analysis: path.join(resolvedRoot, 'analysis'),
      runs: path.join(resolvedRoot, 'runs'),
      tasks: path.join(resolvedRoot, 'tasks'),
      evidence: path.join(resolvedRoot, 'evidence'),
      cache: path.join(resolvedRoot, 'cache'),
      config: path.join(resolvedRoot, 'config'),
    };
  }

  public async ensureWorkspaceDirs(): Promise<void> {
    await Promise.all(
      Object.values(this.paths).map((dir) => fsp.mkdir(dir, { recursive: true })),
    );
  }

  public async isWorkspaceWritable(): Promise<boolean> {
    try {
      await this.ensureWorkspaceDirs();
      const probe = path.join(this.paths.root, `.write-probe-${process.pid}.tmp`);
      await fsp.writeFile(probe, 'ok', 'utf8');
      await fsp.unlink(probe);
      return true;
    } catch {
      return false;
    }
  }

  public resolveInWorkspace(relativePath: string): string {
    return resolveSafePath(this.paths.root, relativePath);
  }

  public async readJson<T>(relativePath: string): Promise<T | null> {
    const fullPath = this.resolveInWorkspace(relativePath);
    try {
      const raw = await fsp.readFile(fullPath, 'utf8');
      return JSON.parse(raw) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  public async writeJsonAtomic(relativePath: string, payload: unknown): Promise<{
    path: string;
    sizeBytes: number;
    sha256: string;
  }> {
    await this.ensureWorkspaceDirs();
    const fullPath = this.resolveInWorkspace(relativePath);
    const parentDir = path.dirname(fullPath);
    await fsp.mkdir(parentDir, { recursive: true });

    const serialized = JSON.stringify(payload, null, 2) + '\n';
    const tmpPath = path.join(
      parentDir,
      `.${path.basename(fullPath)}.${process.pid}.${crypto.randomUUID()}.tmp`,
    );

    try {
      await fsp.writeFile(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
      await fsp.rename(tmpPath, fullPath);
    } catch (error) {
      try {
        await fsp.unlink(tmpPath);
      } catch {
        // ignore cleanup error
      }
      throw error;
    }

    return {
      path: fullPath,
      sizeBytes: Buffer.byteLength(serialized, 'utf8'),
      sha256: sha256Hex(serialized),
    };
  }

  public async writeTextAtomic(relativePath: string, text: string): Promise<{
    path: string;
    sizeBytes: number;
    sha256: string;
  }> {
    await this.ensureWorkspaceDirs();
    const fullPath = this.resolveInWorkspace(relativePath);
    const parentDir = path.dirname(fullPath);
    await fsp.mkdir(parentDir, { recursive: true });

    const tmpPath = path.join(
      parentDir,
      `.${path.basename(fullPath)}.${process.pid}.${crypto.randomUUID()}.tmp`,
    );

    try {
      await fsp.writeFile(tmpPath, text, { encoding: 'utf8', mode: 0o600 });
      await fsp.rename(tmpPath, fullPath);
    } catch (error) {
      try {
        await fsp.unlink(tmpPath);
      } catch {
        // ignore
      }
      throw error;
    }

    return {
      path: fullPath,
      sizeBytes: Buffer.byteLength(text, 'utf8'),
      sha256: sha256Hex(text),
    };
  }

  public async writeBufferAtomic(
    relativePath: string,
    data: Buffer,
    mode = 0o600,
  ): Promise<{
    path: string;
    sizeBytes: number;
    sha256: string;
  }> {
    await this.ensureWorkspaceDirs();
    const fullPath = this.resolveInWorkspace(relativePath);
    const parentDir = path.dirname(fullPath);
    await fsp.mkdir(parentDir, { recursive: true });

    const tmpPath = path.join(
      parentDir,
      `.${path.basename(fullPath)}.${process.pid}.${crypto.randomUUID()}.tmp`,
    );

    try {
      await fsp.writeFile(tmpPath, data, { mode });
      await fsp.rename(tmpPath, fullPath);
    } catch (error) {
      try {
        await fsp.unlink(tmpPath);
      } catch {
        // ignore cleanup error
      }
      throw error;
    }

    return {
      path: fullPath,
      sizeBytes: data.length,
      sha256: sha256Hex(data),
    };
  }

  public async fileStat(relativePath: string): Promise<{
    exists: boolean;
    sizeBytes: number | null;
    sha256: string | null;
    mtimeIso: string | null;
  }> {
    const fullPath = this.resolveInWorkspace(relativePath);
    try {
      const stat = await fsp.stat(fullPath);
      if (!stat.isFile()) {
        return { exists: false, sizeBytes: null, sha256: null, mtimeIso: null };
      }
      const content = await fsp.readFile(fullPath);
      return {
        exists: true,
        sizeBytes: stat.size,
        sha256: sha256Hex(content),
        mtimeIso: stat.mtime.toISOString(),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { exists: false, sizeBytes: null, sha256: null, mtimeIso: null };
      }
      throw error;
    }
  }
}
