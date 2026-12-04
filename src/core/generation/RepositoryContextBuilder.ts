import path from 'node:path';
import {
  APPROVED_REPOSITORY,
  CLICK_BEHAVIOR_DOMAINS,
  SCHEMA_VERSION,
} from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  ContextSourceExcerpt,
  RepositoryAnalysis,
  RepositoryContextBundle,
} from '../../shared/types/index.ts';
import { RepositoryManager } from '../repository/RepositoryManager.ts';
import { sha256Hex } from '../storage/AtomicStorage.ts';

const MAX_EXCERPT_LINES = 180;
const MAX_EXCERPT_CHARS = 5500;
const MAX_BUNDLE_BYTES = 32000;

function extractBoundedLines(content: string, maxLines = MAX_EXCERPT_LINES, maxChars = MAX_EXCERPT_CHARS): {
  excerpt: string;
  lineStart: number;
  lineEnd: number;
  truncated: boolean;
} {
  const lines = content.split(/\r?\n/);
  const sliced = lines.slice(0, maxLines);
  let excerpt = sliced.join('\n');
  let truncated = lines.length > maxLines;
  if (excerpt.length > maxChars) {
    excerpt = excerpt.slice(0, maxChars);
    truncated = true;
  }
  const actualLines = excerpt.length === 0 ? 1 : excerpt.split(/\r?\n/).length;
  return {
    excerpt,
    lineStart: 1,
    lineEnd: Math.max(1, actualLines),
    truncated,
  };
}

function isSafeRepoPath(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  if (lower.includes('.env') || lower.includes('secret') || lower.includes('token') || lower.includes('credential')) {
    return false;
  }
  return true;
}

export class RepositoryContextBuilder {
  private readonly repoManager: RepositoryManager;

  constructor(repoManager: RepositoryManager) {
    this.repoManager = repoManager;
  }

  public getDomainCatalog() {
    return CLICK_BEHAVIOR_DOMAINS;
  }

  public async buildBundleForDomain(
    analysis: RepositoryAnalysis,
    domainId: string,
    options?: { maxBundleBytes?: number },
  ): Promise<RepositoryContextBundle> {
    const domain =
      CLICK_BEHAVIOR_DOMAINS.find((d) => d.id === domainId) ?? CLICK_BEHAVIOR_DOMAINS[0];
    const maxBytes = options?.maxBundleBytes ?? MAX_BUNDLE_BYTES;

    const moduleByPath = new Map(analysis.modules.map((m) => [m.path, m]));
    const candidateModuleSet = new Set<string>();

    for (const modPath of domain.primaryModules) {
      if (moduleByPath.has(modPath)) {
        candidateModuleSet.add(modPath);
        const mod = moduleByPath.get(modPath)!;
        for (const dep of mod.internalDependencies) {
          if (moduleByPath.has(dep) && candidateModuleSet.size < 5) {
            candidateModuleSet.add(dep);
          }
        }
      }
    }

    if (candidateModuleSet.size === 0) {
      for (const m of analysis.modules.filter((item) => item.category === 'source').slice(0, 3)) {
        candidateModuleSet.add(m.path);
      }
    }

    const relevantModules = Array.from(candidateModuleSet).filter(isSafeRepoPath);
    const relevantSymbols = analysis.symbols
      .filter((s) => s.isPublic && relevantModules.includes(s.modulePath))
      .slice(0, 60)
      .map((s) => ({
        modulePath: s.modulePath,
        qualifiedName: s.qualifiedName,
        kind: s.kind,
        signature: s.signature,
        lineStart: s.lineStart,
        lineEnd: s.lineEnd,
      }));

    const sourceExcerpts: ContextSourceExcerpt[] = [];
    const sourceFileHashes: Record<string, string> = {};
    const limitations: string[] = [...analysis.limitations];
    let totalBytes = 0;

    for (const modPath of relevantModules) {
      if (totalBytes >= maxBytes) break;
      try {
        const file = await this.repoManager.getFileContent(modPath, analysis.commitHash);
        const bounded = extractBoundedLines(file.content);
        const bytes = Buffer.byteLength(bounded.excerpt, 'utf8');
        if (totalBytes + bytes > maxBytes && sourceExcerpts.length > 0) {
          limitations.push(`Omitted or truncated ${modPath} to stay within ${maxBytes}-byte context limit.`);
          continue;
        }
        sourceFileHashes[modPath] = file.sha256;
        totalBytes += bytes;
        sourceExcerpts.push({
          sourceRefId: `SRC-${sha256Hex(`${modPath}:${file.sha256}`).slice(0, 8)}`,
          path: modPath,
          category: 'source',
          sha256: file.sha256,
          lineStart: bounded.lineStart,
          lineEnd: bounded.lineEnd,
          truncated: bounded.truncated,
          excerpt: bounded.excerpt,
        });
      } catch (err) {
        limitations.push(
          `Could not load source excerpt for ${modPath}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    // Prioritize test files that import or reference stems of relevant modules
    const modStems = relevantModules.map((p) => path.basename(p, '.py'));
    const prioritizedTests = analysis.modules
      .filter((m) => m.category === 'test' && isSafeRepoPath(m.path))
      .sort((a, b) => {
        const score = (mod: typeof a): number => {
          const base = path.basename(mod.path);
          let s = 0;
          for (const stem of modStems) {
            if (base.includes(stem)) s += 3;
          }
          if (mod.internalDependencies.some((d) => relevantModules.includes(d))) s += 2;
          return s;
        };
        return score(b) - score(a);
      })
      .slice(0, 2);

    const existingTests: RepositoryContextBundle['existingTests'] = [];
    for (const testMod of prioritizedTests) {
      if (totalBytes >= maxBytes) break;
      try {
        const file = await this.repoManager.getFileContent(testMod.path, analysis.commitHash);
        const bounded = extractBoundedLines(file.content, 80, 2500);
        const bytes = Buffer.byteLength(bounded.excerpt, 'utf8');
        if (totalBytes + bytes > maxBytes) continue;
        sourceFileHashes[testMod.path] = file.sha256;
        totalBytes += bytes;
        existingTests.push({
          path: testMod.path,
          testIdentifiers: testMod.testIdentifiers.slice(0, 25),
          excerpt: bounded.excerpt,
          sha256: file.sha256,
        });
      } catch {
        // Non-fatal
      }
    }

    // Include up to 1 documentation excerpt if budget remains
    const documentationExcerpts: ContextSourceExcerpt[] = [];
    const candidateDocs = analysis.documentationFiles
      .filter((d) => isSafeRepoPath(d) && (d.endsWith('.rst') || d.endsWith('.md')))
      .slice(0, 2);
    for (const docPath of candidateDocs.slice(0, 1)) {
      if (totalBytes >= maxBytes - 1500) break;
      try {
        const file = await this.repoManager.getFileContent(docPath, analysis.commitHash);
        const bounded = extractBoundedLines(file.content, 60, 1800);
        const bytes = Buffer.byteLength(bounded.excerpt, 'utf8');
        if (totalBytes + bytes <= maxBytes) {
          sourceFileHashes[docPath] = file.sha256;
          totalBytes += bytes;
          documentationExcerpts.push({
            sourceRefId: `DOC-${sha256Hex(`${docPath}:${file.sha256}`).slice(0, 8)}`,
            path: docPath,
            category: 'docs',
            sha256: file.sha256,
            lineStart: bounded.lineStart,
            lineEnd: bounded.lineEnd,
            truncated: bounded.truncated,
            excerpt: bounded.excerpt,
          });
        }
      } catch {
        // Non-fatal
      }
    }

    const coreHashPayload = JSON.stringify({
      domainId: domain.id,
      commit: analysis.commitHash,
      sourceFileHashes,
      relevantModules,
    });
    const contextSha256 = sha256Hex(coreHashPayload);

    const bundle: RepositoryContextBundle = {
      schemaVersion: SCHEMA_VERSION,
      bundleId: `ctx-${domain.id}-${contextSha256.slice(0, 10)}`,
      domainId: domain.id,
      domainLabel: domain.label,
      repositoryFullName: APPROVED_REPOSITORY.fullName,
      baselineCommitSha: analysis.commitHash,
      contextSha256,
      relevantModules,
      relevantSymbols,
      sourceExcerpts,
      existingTests,
      documentationExcerpts,
      sourceFileHashes,
      totalEstimatedBytes: totalBytes,
      limitations,
      createdAt: new Date().toISOString(),
    };

    assertValidContract('RepositoryContextBundle', bundle);
    return bundle;
  }

  public async buildAllDomainBundles(analysis: RepositoryAnalysis): Promise<RepositoryContextBundle[]> {
    const bundles: RepositoryContextBundle[] = [];
    for (const domain of CLICK_BEHAVIOR_DOMAINS) {
      bundles.push(await this.buildBundleForDomain(analysis, domain.id));
    }
    return bundles;
  }
}
