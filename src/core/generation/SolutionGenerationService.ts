import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  ALLOWED_PATCH_SOURCE_EXTENSIONS,
  FORBIDDEN_PATCH_EXACT_PATHS,
  FORBIDDEN_PATCH_PATH_PREFIXES,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  BaselineManifest,
  SolutionFileEdit,
  SolutionProposal,
  StructuredFeatureContract,
} from '../../shared/types/index.ts';
import { RepositoryManager } from '../repository/RepositoryManager.ts';
import { resolveSafePath, sha256Hex } from '../storage/AtomicStorage.ts';
import type { AuthoredSolutionOutput } from './AiRolesService.ts';

const execFileAsync = promisify(execFile);

const MAX_EDITED_FILE_BYTES = 250_000;
const MAX_PATCH_BYTES = 180_000;

export class PatchValidationError extends Error {
  public readonly issues: string[];
  constructor(issues: string[]) {
    super(`Solution patch validation failed: ${issues.join(' ')}`);
    this.issues = issues;
  }
}

export function isAllowedPatchSourcePath(rawPath: string): { allowed: boolean; reason?: string } {
  const normalized = rawPath.trim().replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || normalized.includes('..') || normalized.includes('\0')) {
    return { allowed: false, reason: `Path traversal or invalid relative path rejected: "${rawPath}".` };
  }
  if (FORBIDDEN_PATCH_EXACT_PATHS.includes(normalized as typeof FORBIDDEN_PATCH_EXACT_PATHS[number])) {
    return { allowed: false, reason: `Modification of protected file "${normalized}" is forbidden.` };
  }
  for (const prefix of FORBIDDEN_PATCH_PATH_PREFIXES) {
    if (normalized === prefix || normalized.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`)) {
      return { allowed: false, reason: `Modification inside protected directory "${prefix}" is forbidden (${normalized}).` };
    }
  }
  const ext = path.posix.extname(normalized).toLowerCase();
  if (!ALLOWED_PATCH_SOURCE_EXTENSIONS.includes(ext as typeof ALLOWED_PATCH_SOURCE_EXTENSIONS[number])) {
    return { allowed: false, reason: `Disallowed file extension "${ext}" for patch target "${normalized}".` };
  }
  if (!normalized.startsWith('src/click/')) {
    return { allowed: false, reason: `Solution edits must target src/click/*.py modules only (rejected "${normalized}").` };
  }
  return { allowed: true };
}

/**
 * Deterministic unified diff builder using Myers/LCS line matching so preview mode
 * can build valid Git-compatible patches safely without executing generated code.
 */
export function buildUnifiedDiff(relPath: string, originalText: string, updatedText: string): string {
  const oldLines = originalText.split('\n');
  const newLines = updatedText.split('\n');

  // If file is very large, compute minimal prefix/suffix hunk or LCS on trimmed window
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midOld = oldLines.slice(prefix, oldLines.length - suffix);
  const midNew = newLines.slice(prefix, newLines.length - suffix);

  if (midOld.length === 0 && midNew.length === 0) {
    return '';
  }

  // Use Myers/DP LCS when bounded (< 2500 middle lines), otherwise single contiguous hunk
  const hunks: string[] = [];
  if (midOld.length * midNew.length <= 2_500_000) {
    const n = midOld.length;
    const m = midNew.length;
    const dp: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    type Op = { type: ' ' | '-' | '+'; line: string; oldIdx: number; newIdx: number };
    const ops: Op[] = [];
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && midOld[i] === midNew[j]) {
        ops.push({ type: ' ', line: midOld[i], oldIdx: prefix + i, newIdx: prefix + j });
        i += 1;
        j += 1;
      } else if (i < n && (j === m || dp[i + 1][j] >= dp[i][j + 1])) {
        ops.push({ type: '-', line: midOld[i], oldIdx: prefix + i, newIdx: prefix + j });
        i += 1;
      } else {
        ops.push({ type: '+', line: midNew[j], oldIdx: prefix + i, newIdx: prefix + j });
        j += 1;
      }
    }

    // Group ops into hunks with 3 context lines
    const CTX = 3;
    const preCtxStart = Math.max(0, prefix - CTX);
    const fullOps: Op[] = [
      ...oldLines.slice(preCtxStart, prefix).map((line, k) => ({
        type: ' ' as const,
        line,
        oldIdx: preCtxStart + k,
        newIdx: preCtxStart + k,
      })),
      ...ops,
      ...oldLines.slice(oldLines.length - suffix, Math.min(oldLines.length, oldLines.length - suffix + CTX)).map((line, k) => ({
        type: ' ' as const,
        line,
        oldIdx: oldLines.length - suffix + k,
        newIdx: newLines.length - suffix + k,
      })),
    ];

    // Emit contiguous changed windows
    let idx = 0;
    while (idx < fullOps.length) {
      if (fullOps[idx].type === ' ') {
        idx += 1;
        continue;
      }
      const start = Math.max(0, idx - CTX);
      let end = idx;
      let gap = 0;
      while (end < fullOps.length) {
        if (fullOps[end].type !== ' ') {
          gap = 0;
        } else {
          gap += 1;
          if (gap > CTX * 2) {
            end -= gap - CTX;
            break;
          }
        }
        end += 1;
      }
      const slice = fullOps.slice(start, Math.min(fullOps.length, end + 1));
      const oldStart = slice[0].oldIdx + 1;
      const newStart = slice[0].newIdx + 1;
      const oldCount = slice.filter((o) => o.type !== '+').length;
      const newCount = slice.filter((o) => o.type !== '-').length;
      const body = slice.map((o) => `${o.type}${o.line}`).join('\n');
      hunks.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@\n${body}`);
      idx = end + 1;
    }
  } else {
    const CTX = 3;
    const ctxBefore = oldLines.slice(Math.max(0, prefix - CTX), prefix);
    const ctxAfter = oldLines.slice(oldLines.length - suffix, Math.min(oldLines.length, oldLines.length - suffix + CTX));
    const oldStart = prefix - ctxBefore.length + 1;
    const newStart = prefix - ctxBefore.length + 1;
    const oldCount = ctxBefore.length + midOld.length + ctxAfter.length;
    const newCount = ctxBefore.length + midNew.length + ctxAfter.length;
    const body = [
      ...ctxBefore.map((l) => ` ${l}`),
      ...midOld.map((l) => `-${l}`),
      ...midNew.map((l) => `+${l}`),
      ...ctxAfter.map((l) => ` ${l}`),
    ].join('\n');
    hunks.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@\n${body}`);
  }

  return [
    `diff --git a/${relPath} b/${relPath}`,
    `--- a/${relPath}`,
    `+++ b/${relPath}`,
    ...hunks,
  ].join('\n');
}

export class SolutionGenerationService {
  private readonly repoManager: RepositoryManager;

  constructor(repoManager: RepositoryManager) {
    this.repoManager = repoManager;
  }

  private async verifyPythonAst(code: string): Promise<{ valid: boolean | null; error: string | null }> {
    const pyCheck = `
import ast, json, sys
try:
    ast.parse(sys.stdin.read())
    print(json.dumps({"valid": True, "error": None}))
except SyntaxError as e:
    print(json.dumps({"valid": False, "error": f"{e.msg} (line {e.lineno})"}))
`.trim();
    try {
      const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) => {
        const child = execFile(
          'python3',
          ['-c', pyCheck],
          { timeout: 8000, windowsHide: true },
          (err, out) => (err ? reject(err) : resolve({ stdout: out })),
        );
        child.stdin?.write(code);
        child.stdin?.end();
      });
      return JSON.parse(stdout) as { valid: boolean; error: string | null };
    } catch {
      return { valid: null, error: null };
    }
  }

  private async checkPatchInDisposableCheckout(
    baseline: BaselineManifest,
    patchContent: string,
  ): Promise<{ applicability: 'UNVERIFIED' | 'APPLICABLE' | 'CONFLICT'; error: string | null }> {
    const clonePath = this.repoManager.getClonePath();
    if (
      baseline.acquisitionMode !== 'LOCAL_GIT_CLONE' ||
      !fs.existsSync(path.join(clonePath, '.git'))
    ) {
      return {
        applicability: 'UNVERIFIED',
        error: 'No verified local Git clone available; git apply --check skipped in preview/remote mode.',
      };
    }

    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-patch-check-'));
    try {
      const patchFile = path.join(tmpDir, 'candidate.patch');
      await fsp.writeFile(patchFile, patchContent, 'utf8');
      await execFileAsync('git', ['clone', '--no-checkout', clonePath, path.join(tmpDir, 'repo')], {
        timeout: 30000,
        windowsHide: true,
      });
      const disposableRepo = path.join(tmpDir, 'repo');
      await execFileAsync('git', ['checkout', '--detach', baseline.commitHash!], {
        cwd: disposableRepo,
        timeout: 15000,
        windowsHide: true,
      });
      await execFileAsync('git', ['apply', '--check', patchFile], {
        cwd: disposableRepo,
        timeout: 15000,
        windowsHide: true,
      });
      return { applicability: 'APPLICABLE', error: null };
    } catch (err) {
      return {
        applicability: 'CONFLICT',
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  public async buildValidatedSolution(options: {
    contract: StructuredFeatureContract;
    authored: AuthoredSolutionOutput;
    baseline: BaselineManifest;
    baselineFiles: Map<string, { content: string; sha256: string }>;
    allowPatchCheckExecution: boolean;
  }): Promise<{ proposal: SolutionProposal; patchContent: string }> {
    const { contract, authored, baseline, baselineFiles } = options;
    const issues: string[] = [];
    const edits: SolutionFileEdit[] = [];
    const diffSections: string[] = [];
    const validReqIds = new Set(contract.functionalRequirements.map((r) => r.id));

    if (!Array.isArray(authored.edits) || authored.edits.length === 0) {
      throw new PatchValidationError(['Solution proposal returned zero file edits.']);
    }

    for (const rawEdit of authored.edits) {
      const pathCheck = isAllowedPatchSourcePath(rawEdit.path);
      if (!pathCheck.allowed) {
        issues.push(pathCheck.reason!);
        continue;
      }

      const baselineFile = baselineFiles.get(rawEdit.path);
      if (!baselineFile) {
        issues.push(`Target file "${rawEdit.path}" was not loaded in the baseline context.`);
        continue;
      }

      if (rawEdit.expectedOriginalSha256.toLowerCase() !== baselineFile.sha256.toLowerCase()) {
        issues.push(
          `Original SHA-256 mismatch for "${rawEdit.path}": expected ${baselineFile.sha256}, got ${rawEdit.expectedOriginalSha256}.`,
        );
        continue;
      }

      let resolvedUpdatedContent: string | null = null;
      if (Array.isArray(rawEdit.hunks) && rawEdit.hunks.length > 0) {
        let working = baselineFile.content;
        let hunkError = false;
        for (let hIdx = 0; hIdx < rawEdit.hunks.length; hIdx++) {
          const hunk = rawEdit.hunks[hIdx];
          if (!hunk.searchBlock || hunk.searchBlock.length < 8) {
            issues.push(`Hunk #${hIdx + 1} for "${rawEdit.path}" has an empty or too-short searchBlock.`);
            hunkError = true;
            break;
          }
          if (hunk.searchBlock.includes('\0') || hunk.replaceBlock.includes('\0')) {
            issues.push(`Binary null bytes detected in hunk #${hIdx + 1} for "${rawEdit.path}".`);
            hunkError = true;
            break;
          }
          const firstIdx = working.indexOf(hunk.searchBlock);
          if (firstIdx === -1) {
            issues.push(
              `Hunk #${hIdx + 1} searchBlock not found verbatim in "${rawEdit.path}". Provide an exact verbatim multi-line snippet from the baseline file.`,
            );
            hunkError = true;
            break;
          }
          const secondIdx = working.indexOf(hunk.searchBlock, firstIdx + 1);
          if (secondIdx !== -1) {
            issues.push(
              `Hunk #${hIdx + 1} searchBlock matched multiple locations in "${rawEdit.path}". Include surrounding context lines so searchBlock is unique.`,
            );
            hunkError = true;
            break;
          }
          working =
            working.slice(0, firstIdx) +
            hunk.replaceBlock +
            working.slice(firstIdx + hunk.searchBlock.length);
        }
        if (hunkError) {
          continue;
        }
        resolvedUpdatedContent = working;
      } else if (typeof rawEdit.updatedContent === 'string' && rawEdit.updatedContent.length > 0) {
        resolvedUpdatedContent = rawEdit.updatedContent;
      } else {
        issues.push(`Edit for "${rawEdit.path}" provided neither valid hunks nor updatedContent.`);
        continue;
      }

      if (resolvedUpdatedContent.includes('\0')) {
        issues.push(`Binary null bytes detected in proposed content for "${rawEdit.path}".`);
        continue;
      }
      if (Buffer.byteLength(resolvedUpdatedContent, 'utf8') > MAX_EDITED_FILE_BYTES) {
        issues.push(`Proposed file "${rawEdit.path}" exceeds ${MAX_EDITED_FILE_BYTES} bytes limit.`);
        continue;
      }
      if (resolvedUpdatedContent === baselineFile.content) {
        issues.push(`Proposed edit for "${rawEdit.path}" made no changes.`);
        continue;
      }

      const pyCheck = await this.verifyPythonAst(resolvedUpdatedContent);
      if (pyCheck.valid === false) {
        issues.push(`Python syntax error in "${rawEdit.path}": ${pyCheck.error}`);
        continue;
      }

      const diff = buildUnifiedDiff(rawEdit.path, baselineFile.content, resolvedUpdatedContent);
      if (!diff) {
        issues.push(`Generated empty diff for "${rawEdit.path}".`);
        continue;
      }

      const reqs = rawEdit.relatedRequirementIds.filter((r) => validReqIds.has(r));
      const effectiveReqs = reqs.length > 0 ? reqs : [contract.functionalRequirements[0]?.id ?? 'REQ-001'];

      diffSections.push(diff);
      edits.push({
        path: rawEdit.path,
        expectedOriginalSha256: rawEdit.expectedOriginalSha256,
        actualOriginalSha256: baselineFile.sha256,
        updatedContent: resolvedUpdatedContent,
        updatedSha256: sha256Hex(resolvedUpdatedContent),
        relatedRequirementIds: effectiveReqs,
        changeExplanation: rawEdit.changeExplanation,
      });
    }

    const patchContent = diffSections.join('\n') + '\n';
    const patchBytes = Buffer.byteLength(patchContent, 'utf8');
    if (patchBytes > MAX_PATCH_BYTES) {
      issues.push(`Combined reference.patch (${patchBytes} bytes) exceeds ${MAX_PATCH_BYTES} bytes limit.`);
    }

    if (issues.length > 0 || edits.length === 0) {
      throw new PatchValidationError(issues.length > 0 ? issues : ['No valid edits constructed.']);
    }

    const patchCheck = options.allowPatchCheckExecution
      ? await this.checkPatchInDisposableCheckout(baseline, patchContent)
      : {
          applicability: 'UNVERIFIED' as const,
          error: 'Hosted preview mode disables executing git apply --check; patch generated deterministically from pinned source hashes.',
        };

    if (patchCheck.applicability === 'CONFLICT') {
      throw new PatchValidationError([`git apply --check failed in disposable checkout: ${patchCheck.error}`]);
    }

    const limitations: string[] = [];
    if (patchCheck.applicability === 'UNVERIFIED') {
      limitations.push(patchCheck.error ?? 'Patch applicability remains UNVERIFIED until local git apply --check runs.');
    }

    const proposal: SolutionProposal = {
      schemaVersion: SCHEMA_VERSION,
      taskId: contract.taskId,
      contractId: contract.contractId,
      contractSha256: contract.contractSha256,
      edits,
      patchPath: 'solution/reference.patch',
      patchSha256: sha256Hex(patchContent),
      patchBytes,
      patchApplicability: patchCheck.applicability,
      patchCheckError: patchCheck.error,
      limitations,
      generatedAt: new Date().toISOString(),
    };

    assertValidContract('SolutionProposal', proposal);
    return { proposal, patchContent };
  }
}

void resolveSafePath;
