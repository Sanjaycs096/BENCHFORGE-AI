import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  APPROVED_REPOSITORY,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type { BaselineManifest, WorkspaceSnapshotManifest } from '../../shared/types/index.ts';
import { buildZipBuffer, parseZipBuffer, type ZipEntryInput } from '../generation/ZipExporter.ts';
import { ActivityLogger } from '../logging/ActivityLogger.ts';
import { AtomicStorage, resolveSafePath, sha256Hex } from './AtomicStorage.ts';

export class WorkspaceSnapshotError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

const INCLUDED_DIRS = ['config', 'analysis', 'runs', 'tasks', 'evidence'] as const;
const EXCLUDED_PATTERNS = [
  '.env*',
  '.venv/',
  'node_modules/',
  'cache/',
  'repository/',
  'exports/',
  '*.tmp',
];

function isAllowedRestoreRelativePath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
    return false;
  }
  const top = normalized.split('/')[0];
  if (!(INCLUDED_DIRS as readonly string[]).includes(top)) {
    return false;
  }
  const base = path.basename(normalized);
  if (base.startsWith('.env') || base.endsWith('.tmp')) {
    return false;
  }
  return true;
}

export class WorkspaceSnapshotService {
  private readonly storage: AtomicStorage;
  private readonly activity: ActivityLogger;
  private readonly projectRoot: string;

  constructor(storage: AtomicStorage, activity: ActivityLogger, projectRoot = process.cwd()) {
    this.storage = storage;
    this.activity = activity;
    this.projectRoot = projectRoot;
  }

  private readAppVersion(): string {
    try {
      const pkgPath = path.join(this.projectRoot, 'package.json');
      if (fs.existsSync(pkgPath)) {
        const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
        return parsed.version || '1.0.0';
      }
    } catch {
      // Fallback safely
    }
    return '1.0.0';
  }

  private async collectSnapshotEntries(): Promise<{
    entries: ZipEntryInput[];
    files: WorkspaceSnapshotManifest['files'];
  }> {
    const entries: ZipEntryInput[] = [];
    const files: WorkspaceSnapshotManifest['files'] = [];
    let totalBytes = 0;
    const maxBytes = 64 * 1024 * 1024;

    const walk = async (absDir: string): Promise<void> => {
      if (!fs.existsSync(absDir)) return;
      const dirItems = await fsp.readdir(absDir, { withFileTypes: true });
      dirItems.sort((a, b) => a.name.localeCompare(b.name));
      for (const item of dirItems) {
        if (item.isSymbolicLink()) continue;
        if (item.name.startsWith('.env') || item.name.endsWith('.tmp')) continue;
        if (item.name === '.git' || item.name === 'node_modules' || item.name === '.venv') continue;

        const full = path.join(absDir, item.name);
        if (item.isDirectory()) {
          await walk(full);
        } else if (item.isFile()) {
          const buf = await fsp.readFile(full);
          totalBytes += buf.length;
          if (totalBytes > maxBytes) {
            throw new WorkspaceSnapshotError(
              'SNAPSHOT_TOO_LARGE',
              `Workspace snapshot exceeded ${maxBytes} bytes limit.`,
              413,
            );
          }
          const rel = path.relative(this.storage.paths.root, full).split(path.sep).join('/');
          if (!isAllowedRestoreRelativePath(rel)) continue;

          const digest = sha256Hex(buf);
          entries.push({ archivePath: rel, content: buf });
          files.push({ path: rel, sizeBytes: buf.length, sha256: digest });
        }
      }
    };

    for (const dirName of INCLUDED_DIRS) {
      await walk(path.join(this.storage.paths.root, dirName));
    }

    return { entries, files };
  }

  public async createSnapshot(options: { persistToDisk?: boolean } = {}): Promise<{
    filename: string;
    buffer: Buffer;
    sha256: string;
    manifest: WorkspaceSnapshotManifest;
    savedRelativePath: string | null;
  }> {
    const startedAt = Date.now();
    await this.storage.ensureWorkspaceDirs();

    const baseline = await this.storage.readJson<BaselineManifest>('evidence/baseline-manifest.json');
    const { entries, files } = await this.collectSnapshotEntries();
    const snapshotId = `snap-${Date.now()}`;
    const core = {
      schemaVersion: SCHEMA_VERSION,
      snapshotId,
      createdAt: new Date().toISOString(),
      appVersion: this.readAppVersion(),
      repositoryUrl: APPROVED_REPOSITORY.url,
      baselineCommitSha: baseline?.commitHash ?? null,
      includedDirectories: [...INCLUDED_DIRS],
      excludedPatterns: [...EXCLUDED_PATTERNS],
      fileCount: files.length,
      files,
    };
    const manifest: WorkspaceSnapshotManifest = {
      ...core,
      manifestSha256: sha256Hex(JSON.stringify(core)),
    };
    assertValidContract('WorkspaceSnapshotManifest', manifest);

    const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    const buffer = buildZipBuffer([
      ...entries,
      { archivePath: 'snapshot-manifest.json', content: manifestBuf },
    ]);
    const zipSha256 = sha256Hex(buffer);
    const filename = `benchforge-workspace-${snapshotId}.zip`;

    let savedRelativePath: string | null = null;
    if (options.persistToDisk) {
      savedRelativePath = `exports/snapshots/${filename}`;
      await this.storage.writeBufferAtomic(savedRelativePath, buffer);
    }

    await this.activity.log({
      operation: 'workspace.snapshot.create',
      component: 'SNAPSHOT',
      status: 'PASSED',
      durationMs: Date.now() - startedAt,
      message: `Created workspace snapshot ${filename} (${files.length} files, sha256=${zipSha256.slice(0, 12)}).`,
    });

    return {
      filename,
      buffer,
      sha256: zipSha256,
      manifest,
      savedRelativePath,
    };
  }

  private async hasNonEmptyState(): Promise<{ tasksNonEmpty: boolean; runsNonEmpty: boolean }> {
    const tasksEntries = fs.existsSync(this.storage.paths.tasks)
      ? (await fsp.readdir(this.storage.paths.tasks)).filter((n) => !n.startsWith('.'))
      : [];
    const runsEntries = fs.existsSync(this.storage.paths.runs)
      ? (await fsp.readdir(this.storage.paths.runs)).filter((n) => !n.startsWith('.'))
      : [];
    return {
      tasksNonEmpty: tasksEntries.length > 0,
      runsNonEmpty: runsEntries.length > 0,
    };
  }

  public async restoreSnapshot(
    zipBuffer: Buffer,
    options: { forceOverwrite?: boolean } = {},
  ): Promise<{
    restoredFiles: number;
    snapshotId: string;
    manifest: WorkspaceSnapshotManifest;
  }> {
    const startedAt = Date.now();
    await this.storage.ensureWorkspaceDirs();

    let parsedEntries;
    try {
      parsedEntries = parseZipBuffer(zipBuffer, {
        maxEntries: 5000,
        maxTotalUncompressedBytes: 64 * 1024 * 1024,
      });
    } catch (err) {
      throw new WorkspaceSnapshotError(
        'SNAPSHOT_INVALID_ARCHIVE',
        err instanceof Error ? err.message : 'Invalid ZIP archive.',
        400,
      );
    }

    const manifestEntry = parsedEntries.find((e) => e.archivePath === 'snapshot-manifest.json');
    if (!manifestEntry) {
      throw new WorkspaceSnapshotError(
        'SNAPSHOT_MANIFEST_MISSING',
        'Snapshot archive is missing snapshot-manifest.json.',
        400,
      );
    }

    let manifest: WorkspaceSnapshotManifest;
    try {
      manifest = JSON.parse(manifestEntry.content.toString('utf8')) as WorkspaceSnapshotManifest;
      assertValidContract('WorkspaceSnapshotManifest', manifest);
    } catch (err) {
      throw new WorkspaceSnapshotError(
        'SNAPSHOT_MANIFEST_INVALID',
        err instanceof Error ? err.message : 'Invalid snapshot-manifest.json.',
        400,
      );
    }

    const { manifestSha256, ...manifestCore } = manifest;
    const expectedManifestDigest = sha256Hex(JSON.stringify(manifestCore));
    if (manifestSha256 !== expectedManifestDigest) {
      throw new WorkspaceSnapshotError(
        'SNAPSHOT_DIGEST_MISMATCH',
        'Snapshot manifest SHA-256 verification failed.',
        400,
      );
    }

    const contentEntries = parsedEntries.filter((e) => e.archivePath !== 'snapshot-manifest.json');
    const byPath = new Map(contentEntries.map((e) => [e.archivePath, e.content]));
    const manifestPaths = new Set(manifest.files.map((f) => f.path));

    for (const entry of contentEntries) {
      if (!isAllowedRestoreRelativePath(entry.archivePath)) {
        throw new WorkspaceSnapshotError(
          'SNAPSHOT_UNSAFE_PATH',
          `Snapshot archive contains disallowed restore path: ${entry.archivePath}`,
          400,
        );
      }
      if (!manifestPaths.has(entry.archivePath)) {
        throw new WorkspaceSnapshotError(
          'SNAPSHOT_UNDECLARED_FILE',
          `Snapshot archive contains file missing from manifest: ${entry.archivePath}`,
          400,
        );
      }
    }

    for (const fileSpec of manifest.files) {
      if (!isAllowedRestoreRelativePath(fileSpec.path)) {
        throw new WorkspaceSnapshotError(
          'SNAPSHOT_UNSAFE_PATH',
          `Snapshot manifest contains disallowed path: ${fileSpec.path}`,
          400,
        );
      }
      const buf = byPath.get(fileSpec.path);
      if (!buf) {
        throw new WorkspaceSnapshotError(
          'SNAPSHOT_FILE_MISSING',
          `Snapshot archive is missing declared file: ${fileSpec.path}`,
          400,
        );
      }
      if (buf.length !== fileSpec.sizeBytes || sha256Hex(buf) !== fileSpec.sha256) {
        throw new WorkspaceSnapshotError(
          'SNAPSHOT_FILE_HASH_MISMATCH',
          `SHA-256 verification failed for snapshot file: ${fileSpec.path}`,
          400,
        );
      }
    }

    const state = await this.hasNonEmptyState();
    if ((state.tasksNonEmpty || state.runsNonEmpty) && !options.forceOverwrite) {
      throw new WorkspaceSnapshotError(
        'SNAPSHOT_OVERWRITE_DENIED',
        'Existing workspace tasks or runs directory is non-empty. Pass forceOverwrite=true to confirm restoring over active state.',
        409,
      );
    }

    for (const fileSpec of manifest.files) {
      resolveSafePath(this.storage.paths.root, fileSpec.path);
      const buf = byPath.get(fileSpec.path)!;
      const mode = fileSpec.path.endsWith('.sh') ? 0o755 : 0o600;
      await this.storage.writeBufferAtomic(fileSpec.path, buf, mode);
    }

    await this.activity.log({
      operation: 'workspace.snapshot.restore',
      component: 'SNAPSHOT',
      status: 'PASSED',
      durationMs: Date.now() - startedAt,
      message: `Restored ${manifest.files.length} workspace files from snapshot ${manifest.snapshotId}.`,
    });

    return {
      restoredFiles: manifest.files.length,
      snapshotId: manifest.snapshotId,
      manifest,
    };
  }
}
