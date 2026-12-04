import { icon } from '../components/Icons.ts';
import {
  escapeHtml,
  formatBytes,
  formatIsoShort,
  renderEmptyState,
  renderStatusText,
  safeExternalUrl,
} from '../components/UiHelpers.ts';
import { apiClient, ApiClientError } from '../services/apiClient.ts';
import type { AppState, AppStore } from '../state/store.ts';

type ExplorerTab = 'tree' | 'modules' | 'symbols' | 'tests' | 'context' | 'summary';

let activeTab: ExplorerTab = 'tree';
let treeFilter = '';
let symbolFilter = '';
let testFilter = '';
let selectedDomainId = '';

export function renderRepositoryPage(state: AppState): string {
  const meta = state.repoMetadata;
  const baseline = state.baseline;
  const analysis = state.analysis;
  const summary = state.summary;
  const localAllowed = state.diagnostics?.localExecutionAllowed ?? state.health?.localExecutionAllowed ?? false;

  if (!selectedDomainId && state.repoDomains.length > 0) {
    selectedDomainId = state.selectedContextBundle?.domainId ?? state.repoDomains[0].id;
  }

  const repoUrl = safeExternalUrl(meta?.url ?? 'https://github.com/pallets/click') ?? 'https://github.com/pallets/click';
  const statusTone =
    baseline?.verificationStatus === 'VERIFIED'
      ? 'success'
      : baseline?.verificationStatus === 'REMOTE_INSPECTION_ONLY' || baseline?.verificationStatus === 'CLONED_UNVERIFIED'
        ? 'warning'
        : baseline?.verificationStatus === 'FAILED' || baseline?.verificationStatus === 'BLOCKED'
          ? 'error'
          : 'neutral';

  const treeBlobs = state.treeEntries.filter((e) => e.type === 'blob');
  const filteredTree = treeFilter
    ? treeBlobs.filter((e) => e.path.toLowerCase().includes(treeFilter.toLowerCase()))
    : treeBlobs;

  const filteredSymbols = (analysis?.symbols ?? []).filter((s) => {
    if (!symbolFilter) return s.isPublic;
    const q = symbolFilter.toLowerCase();
    return (
      s.qualifiedName.toLowerCase().includes(q) ||
      s.signature.toLowerCase().includes(q) ||
      s.modulePath.toLowerCase().includes(q)
    );
  });

  const filteredTests = (analysis?.discoveredTestIdentifiers ?? []).filter((t) =>
    testFilter ? t.toLowerCase().includes(testFilter.toLowerCase()) : true,
  );

  return `
    <div class="space-y-6">
      <!-- Header -->
      <section class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#253144] pb-5">
        <div>
          <h1 class="text-2xl font-bold tracking-tight text-[#F8FAFC]">Repository Intelligence</h1>
          <p class="mt-1 text-sm text-[#94A3B8]">
            Official baseline resolution, deterministic Python AST inspection, domain context bundles, and source exploration for <span class="font-mono text-[#F8FAFC]">pallets/click</span>.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2.5 shrink-0">
          <button type="button" data-action="refresh-meta" ${state.busyAction ? 'disabled' : ''} class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 disabled:opacity-50 cursor-pointer whitespace-nowrap">
            ${icon('refresh', 14)} <span>Refresh GitHub Metadata</span>
          </button>
          <button type="button" data-action="analyze-repo" ${!baseline?.commitHash || state.busyAction ? 'disabled' : ''} class="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 disabled:opacity-40 cursor-pointer whitespace-nowrap">
            ${state.busyAction === 'analyze' ? 'Analyzing AST...' : 'Run AST Analysis'}
          </button>
          <button type="button" data-action="summarize-repo" ${!analysis || state.busyAction ? 'disabled' : ''} class="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#6366F1] text-[#F8FAFC] hover:bg-[#6366F1]/90 disabled:opacity-40 cursor-pointer whitespace-nowrap">
            ${state.busyAction === 'summarize' ? 'Summarizing...' : 'Gemini Summary'}
          </button>
        </div>
      </section>

      <!-- Baseline Trust Boundary Callout -->
      <section class="bg-[#101827] border border-[#253144] rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div class="text-xs text-[#94A3B8]">
          ${
            baseline?.verificationStatus === 'VERIFIED'
              ? '<span class="font-semibold text-[#22C55E]">Authoritative Local Baseline Verified:</span> Clean Git clone and passing baseline pytest suite verified. Eligible for <span class="font-mono text-[#F8FAFC]">LOCAL_VERIFIED</span> task generation.'
              : '<span class="font-semibold text-[#F59E0B]">Remote / Unverified Baseline Notice:</span> Baseline is pinned via GitHub API without local pytest pass. Generation runs in hosted preview produce <span class="font-mono text-[#F8FAFC]">HOSTED_PREVIEW_DRAFT</span> (<span class="font-mono text-[#F8FAFC]">DRAFT_UNVERIFIED_BASELINE</span>) artifacts until verified locally.'
          }
        </div>
        ${renderStatusText(baseline?.verificationStatus ?? 'UNINITIALIZED', statusTone)}
      </section>

      <!-- Metadata + Baseline Resolver -->
      <section class="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <!-- Left: GitHub Metadata & Baseline State -->
        <div class="xl:col-span-7 bg-[#101827] border border-[#253144] rounded-lg p-6 space-y-4">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div class="flex items-center gap-2 text-xs text-[#94A3B8]">
                <span class="font-mono text-[#38BDF8]">${escapeHtml(meta?.fullName ?? 'pallets/click')}</span>
                <span aria-hidden="true">·</span>
                <span>License: ${escapeHtml(meta?.license ?? baseline?.license ?? 'Loading...')}</span>
                <span aria-hidden="true">·</span>
                <span>Branch: <span class="font-mono">${escapeHtml(meta?.defaultBranch ?? 'main')}</span></span>
              </div>
              <p class="mt-2 text-sm text-[#F8FAFC]">
                ${escapeHtml(meta?.description ?? 'Fetch metadata from the official GitHub REST API to inspect repository description and stable releases.')}
              </p>
            </div>
            <a href="${escapeHtml(repoUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-xs text-[#38BDF8] hover:underline whitespace-nowrap shrink-0">
              <span>GitHub</span> ${icon('external', 13)}
            </a>
          </div>

          <dl class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 pt-3 border-t border-[#253144] text-xs">
            <div>
              <dt class="text-[#94A3B8]">Baseline Verification Status</dt>
              <dd class="mt-1">${renderStatusText(baseline?.verificationStatus ?? 'UNINITIALIZED', statusTone)}</dd>
            </div>
            <div>
              <dt class="text-[#94A3B8]">Acquisition Mode</dt>
              <dd class="mt-1 font-mono text-[#F8FAFC]">${escapeHtml(baseline?.acquisitionMode ?? 'UNINITIALIZED')}</dd>
            </div>
            <div>
              <dt class="text-[#94A3B8]">Selected Release</dt>
              <dd class="mt-1 font-mono text-[#F8FAFC]">${escapeHtml(baseline?.selectedRelease ?? 'None selected')}</dd>
            </div>
            <div>
              <dt class="text-[#94A3B8]">Resolution Method</dt>
              <dd class="mt-1 font-mono text-[#F8FAFC]">${escapeHtml(baseline?.releaseResolutionMethod ?? '—')}</dd>
            </div>
            <div class="sm:col-span-2">
              <dt class="text-[#94A3B8]">Resolved 40-Character Commit Hash</dt>
              <dd class="mt-1 font-mono text-[#38BDF8] break-all">${escapeHtml(baseline?.commitHash ?? 'Not resolved')}</dd>
            </div>
            <div>
              <dt class="text-[#94A3B8]">Clean Working Tree</dt>
              <dd class="mt-1 font-mono text-[#F8FAFC]">${
                baseline?.workingTreeClean === null || baseline?.workingTreeClean === undefined
                  ? 'Not checked (Remote Mode)'
                  : baseline.workingTreeClean
                    ? 'CLEAN (true)'
                    : 'DIRTY (false)'
              }</dd>
            </div>
            <div>
              <dt class="text-[#94A3B8]">Baseline pytest Result</dt>
              <dd class="mt-1 font-mono text-[#F8FAFC]">${
                baseline?.testResult.status === 'PASSED'
                  ? `PASSED (${baseline.testResult.passedCount ?? 0} passed)`
                  : escapeHtml(baseline?.testResult.status ?? 'NOT_RUN')
              }</dd>
            </div>
          </dl>

          ${
            baseline && baseline.limitations.length > 0
              ? `
                <div class="pt-3 border-t border-[#253144] text-xs text-[#F59E0B] space-y-1">
                  ${baseline.limitations.map((l) => `<div>Note: ${escapeHtml(l)}</div>`).join('')}
                </div>
              `
              : ''
          }
        </div>

        <!-- Right: Release & Commit Selector + Local Mode Controls -->
        <div class="xl:col-span-5 bg-[#101827] border border-[#253144] rounded-lg p-6 space-y-5">
          <div>
            <h2 class="text-base font-semibold text-[#F8FAFC]">Pin Stable Baseline</h2>
            <p class="mt-1 text-xs text-[#94A3B8]">
              Select a non-prerelease release tag (annotated tags dereference to commit SHA) or enter an exact 40-char commit from pallets/click.
            </p>
          </div>

          <form id="resolve-baseline-form" class="space-y-3">
            <div>
              <label for="release-select" class="block text-xs font-medium text-[#94A3B8] mb-1">Stable Release Tag (${state.repoReleases.length} loaded)</label>
              <select id="release-select" class="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]">
                <option value="">-- Select stable release --</option>
                ${state.repoReleases
                  .map(
                    (r) =>
                      `<option value="${escapeHtml(r.tagName)}" ${baseline?.selectedRelease === r.tagName ? 'selected' : ''}>${escapeHtml(r.tagName)}${r.publishedAt ? ` (${r.publishedAt.slice(0, 10)})` : ''}</option>`,
                  )
                  .join('')}
              </select>
            </div>
            <div>
              <label for="commit-input" class="block text-xs font-medium text-[#94A3B8] mb-1">Or Explicit 40-Char Commit SHA</label>
              <input id="commit-input" type="text" maxlength="40" placeholder="40-character hexadecimal SHA-1" value="" class="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] placeholder-[#94A3B8]/50 focus:outline-none focus:border-[#38BDF8]" />
            </div>
            <div class="flex flex-wrap items-center gap-2 pt-1">
              <button type="submit" ${state.busyAction ? 'disabled' : ''} class="px-4 py-2 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 disabled:opacity-50 cursor-pointer whitespace-nowrap">
                ${state.busyAction === 'resolve' ? 'Resolving...' : 'Resolve Baseline (GitHub API)'}
              </button>
            </div>
          </form>

          <div class="pt-4 border-t border-[#253144] space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-medium text-[#F8FAFC]">Authoritative Local Git Verification</span>
              <span class="text-xs font-mono text-[#94A3B8]">${localAllowed ? 'Loopback Enabled' : 'CLI Required'}</span>
            </div>
            <div class="flex flex-wrap gap-2">
              <button type="button" data-action="prepare-local" ${!localAllowed || state.busyAction ? 'disabled' : ''} class="px-3 py-1.5 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 disabled:opacity-40 cursor-pointer whitespace-nowrap">
                Prepare Local Clone
              </button>
              <button type="button" data-action="verify-local" ${!localAllowed || state.busyAction ? 'disabled' : ''} class="px-3 py-1.5 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#22C55E]/60 disabled:opacity-40 cursor-pointer whitespace-nowrap">
                Verify Baseline (pytest)
              </button>
            </div>
            <p class="text-xs text-[#94A3B8]">
              ${
                localAllowed
                  ? 'Local loopback runtime allows detached-HEAD cloning and pytest verification.'
                  : 'Hosted preview disables local Git/pytest execution via HTTP. Run `npm run repo:prepare` and `npm run baseline:verify` locally.'
              }
            </p>
          </div>
        </div>
      </section>

      <!-- Analysis Summary Strip -->
      ${
        analysis
          ? `
            <section class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div class="bg-[#131E2E] border border-[#253144] rounded-md p-3.5">
                <div class="text-xs text-[#94A3B8]">Analysis Mode</div>
                <div class="mt-1 text-xs font-mono font-semibold text-[#38BDF8]">${escapeHtml(analysis.analysisMode)}</div>
              </div>
              <div class="bg-[#131E2E] border border-[#253144] rounded-md p-3.5">
                <div class="text-xs text-[#94A3B8]">Source Files</div>
                <div class="mt-1 text-lg font-mono font-bold tabular-nums text-[#F8FAFC]">${analysis.sourceFiles.length}</div>
              </div>
              <div class="bg-[#131E2E] border border-[#253144] rounded-md p-3.5">
                <div class="text-xs text-[#94A3B8]">Test Files</div>
                <div class="mt-1 text-lg font-mono font-bold tabular-nums text-[#F8FAFC]">${analysis.testFiles.length}</div>
              </div>
              <div class="bg-[#131E2E] border border-[#253144] rounded-md p-3.5">
                <div class="text-xs text-[#94A3B8]">AST Symbols</div>
                <div class="mt-1 text-lg font-mono font-bold tabular-nums text-[#F8FAFC]">${analysis.symbols.length}</div>
              </div>
              <div class="bg-[#131E2E] border border-[#253144] rounded-md p-3.5">
                <div class="text-xs text-[#94A3B8]">Discovered Tests</div>
                <div class="mt-1 text-lg font-mono font-bold tabular-nums text-[#F8FAFC]">${analysis.discoveredTestIdentifiers.length}</div>
              </div>
              <div class="bg-[#131E2E] border border-[#253144] rounded-md p-3.5">
                <div class="text-xs text-[#94A3B8]">Analyzed At</div>
                <div class="mt-1 text-xs font-mono text-[#F8FAFC]">${escapeHtml(formatIsoShort(analysis.analyzedAt))}</div>
              </div>
            </section>
          `
          : ''
      }

      <!-- Explorer Tabs -->
      <section class="bg-[#101827] border border-[#253144] rounded-lg">
        <div class="flex flex-wrap items-center justify-between gap-4 px-5 py-3 border-b border-[#253144]">
          <div class="flex flex-wrap items-center gap-1" role="tablist">
            ${(
              [
                ['tree', `File Tree (${treeBlobs.length})`],
                ['modules', `Modules (${analysis?.modules.length ?? 0})`],
                ['symbols', `Public Symbols (${analysis?.symbols.filter((s) => s.isPublic).length ?? 0})`],
                ['tests', `Tests (${analysis?.discoveredTestIdentifiers.length ?? 0})`],
                ['context', `Context Bundles (${state.repoDomains.length})`],
                ['summary', 'Gemini Summary'],
              ] as const
            )
              .map(
                ([tabId, label]) => `
                <button type="button" role="tab" aria-selected="${activeTab === tabId}" data-tab="${tabId}" class="px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === tabId
                    ? 'bg-[#131E2E] text-[#38BDF8] border border-[#253144]'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }">
                  ${escapeHtml(label)}
                </button>
              `,
              )
              .join('')}
          </div>
          ${
            baseline?.commitHash
              ? `<button type="button" data-action="load-tree" class="text-xs text-[#38BDF8] hover:underline cursor-pointer whitespace-nowrap">Reload Commit Tree</button>`
              : ''
          }
        </div>

        <div class="p-5">
          ${renderExplorerTabBody(state, filteredTree, filteredSymbols, filteredTests, summary)}
        </div>
      </section>
    </div>
  `;
}

function renderExplorerTabBody(
  state: AppState,
  filteredTree: AppState['treeEntries'],
  filteredSymbols: NonNullable<AppState['analysis']>['symbols'],
  filteredTests: string[],
  summary: AppState['summary'],
): string {
  if (!state.baseline?.commitHash) {
    return renderEmptyState({
      title: 'No Baseline Commit Resolved',
      description: 'Select a stable release tag above and click "Resolve Baseline" to inspect the exact repository tree, modules, and symbols.',
    });
  }

  if (activeTab === 'tree') {
    return `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-5 space-y-3">
          <div class="relative">
            <input id="tree-filter-input" type="search" value="${escapeHtml(treeFilter)}" placeholder="Filter files by path (e.g. src/click/core.py)..." class="w-full px-3 py-2 text-xs rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] placeholder-[#94A3B8]/60 focus:outline-none focus:border-[#38BDF8]" />
          </div>
          ${state.treeTruncated ? '<p class="text-xs text-[#F59E0B]">Warning: GitHub tree response was truncated.</p>' : ''}
          <div class="max-h-[440px] overflow-y-auto border border-[#253144] rounded-md bg-[#080E18] divide-y divide-[#253144]/50">
            ${
              filteredTree.length === 0
                ? `<div class="p-4 text-xs text-[#94A3B8]">${state.treeEntries.length === 0 ? 'Click "Reload Commit Tree" or "Run AST Analysis" to load repository files.' : 'No files match filter.'}</div>`
                : filteredTree
                    .slice(0, 250)
                    .map(
                      (entry) => `
                  <button type="button" data-open-file="${escapeHtml(entry.path)}" class="w-full text-left px-3 py-2 text-xs font-mono flex items-center justify-between gap-2 hover:bg-[#131E2E] transition-colors cursor-pointer ${
                    state.selectedFile?.path === entry.path ? 'bg-[#131E2E] text-[#38BDF8]' : 'text-[#F8FAFC]'
                  }">
                    <span class="truncate">${escapeHtml(entry.path)}</span>
                    <span class="text-[#94A3B8] shrink-0">${formatBytes(entry.size)}</span>
                  </button>
                `,
                    )
                    .join('')
            }
          </div>
        </div>
        <div class="lg:col-span-7">
          ${
            state.selectedFile
              ? `
                <div class="border border-[#253144] rounded-md bg-[#080E18] overflow-hidden">
                  <div class="px-4 py-2.5 border-b border-[#253144] bg-[#131E2E] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span class="font-mono text-[#F8FAFC]">${escapeHtml(state.selectedFile.path)}</span>
                    <span class="font-mono text-[#94A3B8]">${formatBytes(state.selectedFile.sizeBytes)} · sha256:${escapeHtml(state.selectedFile.sha256.slice(0, 12))}</span>
                  </div>
                  <pre class="p-4 text-xs font-mono text-[#F8FAFC] overflow-x-auto max-h-[420px] leading-relaxed"><code>${escapeHtml(state.selectedFile.content)}</code></pre>
                </div>
              `
              : renderEmptyState({
                  title: 'Select a File to Inspect',
                  description: 'Choose any file from the pinned commit tree to read its exact upstream source content.',
                })
          }
        </div>
      </div>
    `;
  }

  if (activeTab === 'modules') {
    const mods = state.analysis?.modules ?? [];
    if (mods.length === 0) {
      return renderEmptyState({
        title: 'AST Analysis Not Run Yet',
        description: 'Run deterministic AST analysis to extract source modules, imports, and internal dependency graphs.',
      });
    }
    return `
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse text-xs">
          <thead>
            <tr class="border-b border-[#253144] text-[#94A3B8]">
              <th class="py-2 pr-3 font-medium">Module Path</th>
              <th class="py-2 pr-3 font-medium">Category</th>
              <th class="py-2 pr-3 font-medium text-right">Symbols</th>
              <th class="py-2 pr-3 font-medium">Internal Deps</th>
              <th class="py-2 font-medium">SHA-256</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#253144]/60">
            ${mods
              .map(
                (m) => `
              <tr>
                <td class="py-2 pr-3 font-mono text-[#38BDF8]">
                  <button type="button" data-open-file="${escapeHtml(m.path)}" class="hover:underline cursor-pointer text-left">${escapeHtml(m.path)}</button>
                </td>
                <td class="py-2 pr-3 font-mono text-[#94A3B8]">${escapeHtml(m.category)}</td>
                <td class="py-2 pr-3 font-mono tabular-nums text-right text-[#F8FAFC]">${m.symbolCount}</td>
                <td class="py-2 pr-3 font-mono text-[#94A3B8] max-w-sm truncate">${escapeHtml(m.internalDependencies.join(', ') || '—')}</td>
                <td class="py-2 font-mono text-[#94A3B8]">${escapeHtml(m.sha256?.slice(0, 12) ?? '—')}</td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  if (activeTab === 'symbols') {
    if (!state.analysis || state.analysis.symbols.length === 0) {
      return renderEmptyState({
        title: 'No Extracted Symbols',
        description: 'Run deterministic Python AST analysis to catalog public classes, functions, methods, and docstrings.',
      });
    }
    return `
      <div class="space-y-3">
        <input id="symbol-filter-input" type="search" value="${escapeHtml(symbolFilter)}" placeholder="Filter symbols by name, module, or signature..." class="w-full max-w-md px-3 py-2 text-xs rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] placeholder-[#94A3B8]/60 focus:outline-none focus:border-[#38BDF8]" />
        <div class="overflow-x-auto max-h-[440px]">
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="border-b border-[#253144] text-[#94A3B8]">
                <th class="py-2 pr-3 font-medium">Qualified Name</th>
                <th class="py-2 pr-3 font-medium">Kind</th>
                <th class="py-2 pr-3 font-medium">Module</th>
                <th class="py-2 pr-3 font-medium">Lines</th>
                <th class="py-2 font-medium">Signature</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#253144]/60">
              ${filteredSymbols
                .slice(0, 200)
                .map(
                  (s) => `
                <tr>
                  <td class="py-2 pr-3 font-mono text-[#F8FAFC] whitespace-nowrap">${escapeHtml(s.qualifiedName)}</td>
                  <td class="py-2 pr-3 font-mono text-[#94A3B8] whitespace-nowrap">${escapeHtml(s.kind)}</td>
                  <td class="py-2 pr-3 font-mono text-[#38BDF8] whitespace-nowrap">${escapeHtml(s.modulePath)}</td>
                  <td class="py-2 pr-3 font-mono tabular-nums text-[#94A3B8] whitespace-nowrap">${s.lineStart}-${s.lineEnd}</td>
                  <td class="py-2 font-mono text-[#94A3B8] max-w-md truncate" title="${escapeHtml(s.signature)}">${escapeHtml(s.signature)}</td>
                </tr>
              `,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  if (activeTab === 'tests') {
    if (!state.analysis || state.analysis.discoveredTestIdentifiers.length === 0) {
      return renderEmptyState({
        title: 'No Test Identifiers Discovered',
        description: 'Run deterministic Python AST analysis to catalog pytest test identifiers.',
      });
    }
    return `
      <div class="space-y-3">
        <input id="test-filter-input" type="search" value="${escapeHtml(testFilter)}" placeholder="Filter pytest identifiers..." class="w-full max-w-md px-3 py-2 text-xs rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] placeholder-[#94A3B8]/60 focus:outline-none focus:border-[#38BDF8]" />
        <div class="max-h-[420px] overflow-y-auto border border-[#253144] rounded-md bg-[#080E18] divide-y divide-[#253144]/50">
          ${filteredTests
            .slice(0, 300)
            .map(
              (id) => `<div class="px-3 py-2 text-xs font-mono text-[#F8FAFC]">${escapeHtml(id)}</div>`,
            )
            .join('')}
        </div>
      </div>
    `;
  }

  if (activeTab === 'context') {
    const domains = state.repoDomains;
    const bundle = state.selectedContextBundle;
    if (domains.length === 0) {
      return renderEmptyState({
        title: 'Feature Domains Not Loaded',
        description: 'Domain descriptors populate from the repository context builder endpoint.',
      });
    }
    return `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-4 space-y-2">
          <div class="text-xs font-semibold text-[#F8FAFC]">Click Behavioral Domains (${domains.length})</div>
          <div class="border border-[#253144] rounded-md bg-[#080E18] divide-y divide-[#253144]/60 max-h-[480px] overflow-y-auto">
            ${domains
              .map(
                (d) => `
              <button type="button" data-load-domain="${escapeHtml(d.id)}" class="w-full text-left px-3.5 py-2.5 hover:bg-[#131E2E] transition-colors cursor-pointer ${
                selectedDomainId === d.id ? 'bg-[#131E2E]' : ''
              }">
                <div class="text-xs font-semibold ${selectedDomainId === d.id ? 'text-[#38BDF8]' : 'text-[#F8FAFC]'}">${escapeHtml(d.label)}</div>
                <div class="text-[11px] font-mono text-[#94A3B8] mt-0.5 truncate">${escapeHtml(d.primaryModules.join(', '))}</div>
              </button>
            `,
              )
              .join('')}
          </div>
        </div>

        <div class="lg:col-span-8">
          ${
            bundle
              ? `
                <div class="bg-[#080E18] border border-[#253144] rounded-md p-4 space-y-4 text-xs">
                  <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#253144] pb-3">
                    <div>
                      <div class="font-semibold text-[#F8FAFC] text-sm">${escapeHtml(bundle.domainLabel)}</div>
                      <div class="font-mono text-[#38BDF8] mt-0.5">${escapeHtml(bundle.bundleId)}</div>
                    </div>
                    <span class="font-mono text-[#94A3B8]">${formatBytes(bundle.totalEstimatedBytes)}</span>
                  </div>
                  <dl class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div><dt class="text-[#94A3B8]">Context SHA-256</dt><dd class="font-mono text-[#F8FAFC] break-all mt-0.5">${escapeHtml(bundle.contextSha256)}</dd></div>
                    <div><dt class="text-[#94A3B8]">Relevant Symbols / Modules</dt><dd class="font-mono text-[#F8FAFC] mt-0.5">${bundle.relevantSymbols.length} symbols across ${bundle.relevantModules.length} modules</dd></div>
                  </dl>
                  <div class="space-y-2">
                    <div class="font-semibold text-[#F8FAFC]">Grounded Source Excerpts (${bundle.sourceExcerpts.length})</div>
                    ${bundle.sourceExcerpts
                      .map(
                        (ex) => `
                      <div class="border border-[#253144] rounded p-2.5 bg-[#101827] flex items-center justify-between gap-3">
                        <div>
                          <span class="font-mono text-[#38BDF8]">${escapeHtml(ex.sourceRefId)}</span>
                          <span class="font-mono text-[#F8FAFC] ml-2">${escapeHtml(ex.path)}:${ex.lineStart}-${ex.lineEnd}</span>
                          ${ex.truncated ? '<span class="text-[#F59E0B] ml-2">(truncated)</span>' : ''}
                        </div>
                        <span class="font-mono text-[#94A3B8]">sha256:${escapeHtml(ex.sha256.slice(0, 12))}</span>
                      </div>
                    `,
                      )
                      .join('')}
                  </div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div class="border border-[#253144] rounded p-3 bg-[#101827]">
                      <div class="font-semibold text-[#F8FAFC]">Existing Tests Included (${bundle.existingTests.length})</div>
                      <div class="mt-1.5 font-mono text-[#94A3B8] space-y-1">
                        ${bundle.existingTests.map((t) => `<div>${escapeHtml(t.path)} (${t.testIdentifiers.length} ids)</div>`).join('') || 'None'}
                      </div>
                    </div>
                    <div class="border border-[#253144] rounded p-3 bg-[#101827]">
                      <div class="font-semibold text-[#F8FAFC]">Docs Included (${bundle.documentationExcerpts.length})</div>
                      <div class="mt-1.5 font-mono text-[#94A3B8] space-y-1">
                        ${bundle.documentationExcerpts.map((d) => `<div>${escapeHtml(d.path)} (${escapeHtml(d.sourceRefId)})</div>`).join('') || 'None'}
                      </div>
                    </div>
                  </div>
                </div>
              `
              : renderEmptyState({
                  title: 'Select a Behavioral Domain',
                  description: state.analysis
                    ? 'Click any domain on the left to build and inspect its bounded, hashed RepositoryContextBundle.'
                    : 'Run AST Analysis first, then click any domain on the left to build its deterministic RepositoryContextBundle.',
                })
          }
        </div>
      </div>
    `;
  }

  // Gemini Summary tab
  if (!summary) {
    return renderEmptyState({
      title: 'Gemini Architectural Summary Not Generated',
      description: 'After running AST analysis, click "Gemini Summary" to generate a grounded overview separating inspected facts from model suggestions.',
    });
  }

  return `
    <div class="space-y-6">
      <div class="flex flex-wrap items-center gap-3 text-xs text-[#94A3B8]">
        <span>Model: <span class="font-mono text-[#F8FAFC]">${escapeHtml(summary.model)}</span></span>
        <span aria-hidden="true">·</span>
        <span>Commit: <span class="font-mono text-[#38BDF8]">${escapeHtml(summary.commitHash.slice(0, 12))}</span></span>
        <span aria-hidden="true">·</span>
        <span>Generated: ${escapeHtml(formatIsoShort(summary.generatedAt))}</span>
        ${
          summary.usage.totalTokens !== null
            ? `<span aria-hidden="true">·</span><span class="font-mono tabular-nums">Tokens: ${summary.usage.totalTokens}</span>`
            : ''
        }
      </div>

      <div class="bg-[#080E18] border border-[#253144] rounded-md p-4">
        <h3 class="text-sm font-semibold text-[#F8FAFC]">Architecture Overview</h3>
        <p class="mt-2 text-sm text-[#94A3B8] leading-relaxed">${escapeHtml(summary.architectureOverview)}</p>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div class="space-y-3">
          <h3 class="text-sm font-semibold text-[#22C55E]">Inspected Facts (Grounded in AST Data)</h3>
          <div class="space-y-2.5">
            ${summary.inspectedFacts
              .map(
                (f) => `
              <div class="bg-[#080E18] border border-[#253144] rounded-md p-3.5">
                <p class="text-xs text-[#F8FAFC]">${escapeHtml(f.fact)}</p>
                <div class="mt-2 text-[11px] font-mono text-[#38BDF8]">
                  Supporting modules: ${escapeHtml(f.supportingModules.join(', ') || 'None cited')}
                </div>
              </div>
            `,
              )
              .join('')}
          </div>
        </div>

        <div class="space-y-3">
          <h3 class="text-sm font-semibold text-[#F59E0B]">Model Suggestions (Unverified Phase 2 Ideas)</h3>
          <div class="space-y-2.5">
            ${summary.modelSuggestions
              .map(
                (s) => `
              <div class="bg-[#080E18] border border-[#253144] rounded-md p-3.5">
                <div class="text-xs font-semibold text-[#F8FAFC]">${escapeHtml(s.idea)}</div>
                <p class="mt-1 text-xs text-[#94A3B8]">${escapeHtml(s.rationale)}</p>
                <div class="mt-2 text-[11px] font-mono text-[#6366F1]">
                  Candidate modules: ${escapeHtml(s.candidateModules.join(', ') || 'None specified')}
                </div>
              </div>
            `,
              )
              .join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

export function attachRepositoryHandlers(root: HTMLElement, store: AppStore, refreshAll: () => Promise<void>): void {
  root.querySelectorAll<HTMLElement>('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.getAttribute('data-tab') as ExplorerTab | null;
      if (next) {
        activeTab = next;
        store.setState({});
      }
    });
  });

  root.querySelectorAll<HTMLElement>('[data-load-domain]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const domainId = btn.getAttribute('data-load-domain');
      if (!domainId) return;
      selectedDomainId = domainId;
      try {
        const bundle = await apiClient.getRepoContextBundle(domainId);
        store.setState({ selectedContextBundle: bundle });
      } catch (err) {
        store.notify('error', err instanceof Error ? err.message : 'Failed to build domain context bundle.');
      }
    });
  });

  const treeInput = root.querySelector<HTMLInputElement>('#tree-filter-input');
  treeInput?.addEventListener('input', () => {
    treeFilter = treeInput.value;
    store.setState({});
  });

  const symInput = root.querySelector<HTMLInputElement>('#symbol-filter-input');
  symInput?.addEventListener('input', () => {
    symbolFilter = symInput.value;
    store.setState({});
  });

  const testInput = root.querySelector<HTMLInputElement>('#test-filter-input');
  testInput?.addEventListener('input', () => {
    testFilter = testInput.value;
    store.setState({});
  });

  root.querySelector('[data-action="refresh-meta"]')?.addEventListener('click', async () => {
    store.setState({ busyAction: 'meta' });
    try {
      const [repoMetadata, repoReleases] = await Promise.all([
        apiClient.getRepoMetadata(true),
        apiClient.getRepoReleases(true),
      ]);
      store.setState({ repoMetadata, repoReleases, busyAction: null });
      store.notify('success', 'Refreshed GitHub metadata and stable releases for pallets/click.');
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'Failed to refresh metadata.');
    }
  });

  const form = root.querySelector<HTMLFormElement>('#resolve-baseline-form');
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const releaseTag = root.querySelector<HTMLSelectElement>('#release-select')?.value.trim() || undefined;
    const commitSha = root.querySelector<HTMLInputElement>('#commit-input')?.value.trim() || undefined;
    store.setState({ busyAction: 'resolve' });
    try {
      const baseline = await apiClient.resolveBaseline({ releaseTag, commitSha });
      const tree = await apiClient.getRepositoryTree(baseline.commitHash ?? undefined);
      store.setState({
        baseline,
        treeEntries: tree.entries,
        treeTruncated: tree.truncated,
        selectedFile: null,
        busyAction: null,
      });
      store.notify('success', `Resolved baseline commit ${baseline.commitHash?.slice(0, 12)}.`);
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof ApiClientError ? err.message : 'Failed to resolve baseline.');
    }
  });

  root.querySelector('[data-action="load-tree"]')?.addEventListener('click', async () => {
    try {
      const tree = await apiClient.getRepositoryTree();
      store.setState({ treeEntries: tree.entries, treeTruncated: tree.truncated });
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Failed to load tree.');
    }
  });

  root.querySelectorAll<HTMLElement>('[data-open-file]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const filePath = btn.getAttribute('data-open-file');
      if (!filePath) return;
      try {
        const file = await apiClient.getRepositoryFile(filePath);
        activeTab = 'tree';
        store.setState({ selectedFile: file });
      } catch (err) {
        store.notify('error', err instanceof Error ? err.message : 'Failed to read file.');
      }
    });
  });

  root.querySelector('[data-action="analyze-repo"]')?.addEventListener('click', async () => {
    store.setState({ busyAction: 'analyze' });
    try {
      const analysis = await apiClient.analyzeRepository();
      const tree = await apiClient.getRepositoryTree(analysis.commitHash).catch(() => null);
      store.setState({
        analysis,
        ...(tree ? { treeEntries: tree.entries, treeTruncated: tree.truncated } : {}),
        busyAction: null,
      });
      store.notify('success', `Completed ${analysis.analysisMode} analysis (${analysis.symbols.length} symbols).`);
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'Repository analysis failed.');
    }
  });

  root.querySelector('[data-action="summarize-repo"]')?.addEventListener('click', async () => {
    store.setState({ busyAction: 'summarize' });
    try {
      const summary = await apiClient.summarizeRepository();
      activeTab = 'summary';
      store.setState({ summary, busyAction: null });
      store.notify('success', 'Generated grounded Gemini repository summary.');
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'Gemini summary failed.');
    }
  });

  root.querySelector('[data-action="prepare-local"]')?.addEventListener('click', async () => {
    store.setState({ busyAction: 'prepare' });
    try {
      const baseline = await apiClient.prepareLocalRepo();
      store.setState({ baseline, busyAction: null });
      store.notify('success', `Local clone prepared at ${baseline.commitHash?.slice(0, 12)}.`);
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'Local prepare failed.');
    }
  });

  root.querySelector('[data-action="verify-local"]')?.addEventListener('click', async () => {
    store.setState({ busyAction: 'verify' });
    try {
      const baseline = await apiClient.verifyLocalBaseline();
      store.setState({ baseline, busyAction: null });
      store.notify('success', 'Baseline verification passed and marked VERIFIED.');
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'Baseline verification failed.');
    }
  });
}
