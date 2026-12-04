import { AVAILABLE_GEMINI_MODELS, PIPELINE_STAGES } from '../../shared/constants/index.ts';
import type { GenerationMode, GenerationRunManifest } from '../../shared/types/index.ts';
import { icon } from '../components/Icons.ts';
import { escapeHtml, formatIsoShort, renderEmptyState, renderStatusText, type SemanticTone } from '../components/UiHelpers.ts';
import { apiClient, ApiClientError } from '../services/apiClient.ts';
import type { AppState, AppStore } from '../state/store.ts';

function runStatusTone(status: GenerationRunManifest['status']): SemanticTone {
  switch (status) {
    case 'GENERATION_COMPLETE':
      return 'success';
    case 'RUNNING':
    case 'QUEUED':
      return 'accent';
    case 'PARTIAL_SUCCESS':
    case 'CANCELLED':
    case 'INTERRUPTED':
      return 'warning';
    case 'FAILED':
    case 'BLOCKED':
      return 'error';
    default:
      return 'neutral';
  }
}

function candidateTone(state: string): SemanticTone {
  if (state === 'AWAITING_HARBOR_VALIDATION' || state === 'PACKAGED_UNVALIDATED') return 'success';
  if (state === 'DRAFT_UNVERIFIED_BASELINE' || state === 'GENERATING' || state === 'DISCOVERED') return 'warning';
  return 'error';
}

export function renderGenerationPage(state: AppState): string {
  const cfg = state.generationConfig;
  const baseline = state.baseline;
  const baselineVerified = baseline?.verificationStatus === 'VERIFIED';
  const localAllowed = state.diagnostics?.localExecutionAllowed ?? state.health?.localExecutionAllowed ?? false;
  const geminiConfigured = state.health?.geminiConfigured ?? state.settingsBundle?.geminiConfigured ?? false;

  const runs = state.generationRuns;
  const activeRun = runs.find((r) => r.status === 'RUNNING' || r.status === 'QUEUED') ?? null;
  const selectedRun = runs.find((r) => r.runId === state.selectedRunId) ?? activeRun ?? runs[0] ?? null;

  const discovered = state.settingsBundle?.discoveredModels;
  const modelOptions =
    discovered && discovered.models.length > 0
      ? discovered.models.map((m) => ({ id: m.id, label: m.id }))
      : AVAILABLE_GEMINI_MODELS.map((m) => ({ id: m.id, label: m.label }));

  const ensureModel = (id: string | null | undefined) => {
    if (id && !modelOptions.some((m) => m.id === id)) {
      return [{ id, label: id }, ...modelOptions];
    }
    return modelOptions;
  };

  const defaultMode: GenerationMode =
    cfg?.generationMode ?? (localAllowed && baselineVerified ? 'LOCAL_VERIFIED' : 'HOSTED_PREVIEW_DRAFT');

  const blockers: string[] = [];
  if (!geminiConfigured) blockers.push('GEMINI_API_KEY is not configured on the server.');
  if (!baseline?.commitHash) blockers.push('No pinned pallets/click baseline commit is resolved.');
  if (!state.analysis) blockers.push('Deterministic AST analysis (workspace/analysis/repository-analysis.json) has not been executed.');

  const primaryList = ensureModel(cfg?.aiModel ?? state.settingsBundle?.settings.geminiModel);
  const fallbackList = ensureModel(cfg?.fallbackModel ?? state.settingsBundle?.settings.fallbackGeminiModel);
  const currentFallback = cfg?.fallbackModel ?? state.settingsBundle?.settings.fallbackGeminiModel ?? '';

  return `
    <div class="space-y-6">
      <section class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#253144] pb-5">
        <div>
          <h1 class="text-2xl font-bold tracking-tight text-[#F8FAFC]">Generation Workspace</h1>
          <p class="mt-1 text-sm text-[#94A3B8]">
            Autonomous multi-agent feature discovery, novelty/diversity gating, contract freezing, independent tests/patches, and Harbor 0.25.0 packaging.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2 shrink-0">
          ${
            activeRun
              ? `<button type="button" data-action="cancel-run" data-run-id="${escapeHtml(activeRun.runId)}" class="px-4 py-2 text-xs font-semibold rounded-md bg-[#EF4444] text-[#F8FAFC] hover:bg-[#EF4444]/90 cursor-pointer whitespace-nowrap">Cancel Active Run</button>`
              : ''
          }
          ${
            !activeRun &&
            selectedRun &&
            (selectedRun.resumable || selectedRun.status === 'INTERRUPTED') &&
            (selectedRun.status === 'INTERRUPTED' ||
              selectedRun.status === 'FAILED' ||
              selectedRun.status === 'CANCELLED' ||
              selectedRun.status === 'PARTIAL_SUCCESS')
              ? `<button type="button" data-action="resume-run" data-run-id="${escapeHtml(selectedRun.runId)}" class="px-4 py-2 text-xs font-semibold rounded-md bg-[#6366F1] text-[#F8FAFC] hover:bg-[#6366F1]/90 cursor-pointer whitespace-nowrap">Resume from Checkpoint (${escapeHtml(selectedRun.runId)})</button>`
              : ''
          }
        </div>
      </section>

      <!-- Runtime Mode & Readiness Banner -->
      <section class="bg-[#101827] border border-[#253144] rounded-lg p-5 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            ${icon(baselineVerified && localAllowed ? 'check' : 'warning', 16, baselineVerified && localAllowed ? 'text-[#22C55E]' : 'text-[#F59E0B]')}
            <h2 class="text-sm font-semibold text-[#F8FAFC]">
              ${
                baselineVerified && localAllowed
                  ? 'Local Verified Factory Mode Available'
                  : 'Hosted Preview / Unverified Baseline Mode Active'
              }
            </h2>
          </div>
          <div class="flex flex-wrap items-center gap-4 text-xs">
            <span>Gemini: ${renderStatusText(geminiConfigured ? 'Configured' : 'Missing Key', geminiConfigured ? 'success' : 'error')}</span>
            <span>Baseline: ${renderStatusText(baseline?.verificationStatus ?? 'UNINITIALIZED', baselineVerified ? 'success' : 'warning')}</span>
            <span>AST Analysis: ${renderStatusText(state.analysis ? `${state.analysis.symbols.length} symbols` : 'Not Run', state.analysis ? 'success' : 'error')}</span>
          </div>
        </div>
        <p class="text-xs text-[#94A3B8] leading-relaxed">
          ${
            baselineVerified && localAllowed
              ? 'Local checkout is clean and baseline pytest passed. Authoritative LOCAL_VERIFIED generation produces AWAITING_HARBOR_VALIDATION candidates with git apply --check.'
              : 'Authoritative LOCAL_VERIFIED mode requires local execution and a VERIFIED baseline (clean clone + passing pytest). Hosted preview executes HOSTED_PREVIEW_DRAFT runs that label candidates DRAFT_UNVERIFIED_BASELINE and disable AI-generated Python/Git/Docker execution.'
          }
        </p>
        ${
          blockers.length > 0
            ? `<div class="pt-2 border-t border-[#253144] text-xs text-[#EF4444] space-y-1">${blockers.map((b) => `<div>Blocker: ${escapeHtml(b)}</div>`).join('')}</div>`
            : ''
        }
      </section>

      <!-- Persistent Configuration & Run Launch Form -->
      <form id="generation-config-form" class="bg-[#101827] border border-[#253144] rounded-lg p-6 space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[#253144] pb-4">
          <div>
            <h2 class="text-base font-semibold text-[#F8FAFC]">Generation Run Parameters</h2>
            <p class="text-xs text-[#94A3B8] mt-0.5">
              Persisted to <span class="font-mono">workspace/config/generation.json</span> · Updated: <span class="font-mono">${escapeHtml(formatIsoShort(cfg?.updatedAt))}</span>
            </p>
          </div>
          ${renderStatusText('Feature-Development-Only Enforced', 'accent')}
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          <div>
            <label for="gen-mode" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Generation Mode</label>
            <select id="gen-mode" class="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]">
              <option value="HOSTED_PREVIEW_DRAFT" ${defaultMode === 'HOSTED_PREVIEW_DRAFT' ? 'selected' : ''}>HOSTED_PREVIEW_DRAFT (Draft Unverified)</option>
              <option value="LOCAL_VERIFIED" ${defaultMode === 'LOCAL_VERIFIED' ? 'selected' : ''}>LOCAL_VERIFIED (Requires Verified Baseline)</option>
            </select>
          </div>

          <div>
            <label for="gen-target-count" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Target Candidate Count</label>
            <input id="gen-target-count" type="number" min="1" max="25" value="${cfg?.targetTaskCount ?? 5}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
          </div>

          <div>
            <label for="gen-model" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Primary Gemini Model</label>
            <select id="gen-model" class="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]">
              ${primaryList
                .map(
                  (m) =>
                    `<option value="${escapeHtml(m.id)}" ${(cfg?.aiModel ?? state.settingsBundle?.settings.geminiModel) === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`,
                )
                .join('')}
            </select>
          </div>

          <div>
            <label for="gen-fallback-model" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Fallback Model (Optional)</label>
            <select id="gen-fallback-model" class="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]">
              <option value="">None (Strict Primary)</option>
              ${fallbackList
                .map(
                  (m) =>
                    `<option value="${escapeHtml(m.id)}" ${currentFallback === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`,
                )
                .join('')}
            </select>
          </div>

          <div>
            <label for="gen-max-candidates" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Max Proposal Attempts</label>
            <input id="gen-max-candidates" type="number" min="1" max="100" value="${cfg?.maxCandidateAttempts ?? 15}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
          </div>

          <div>
            <label for="gen-max-repairs" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Max Repair Attempts / Candidate</label>
            <input id="gen-max-repairs" type="number" min="0" max="10" value="${cfg?.maxRepairAttempts ?? 2}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
          </div>

          <div>
            <label for="gen-concurrency" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Max Concurrent Gemini Requests</label>
            <input id="gen-concurrency" type="number" min="1" max="6" value="${cfg?.maxConcurrentGeminiRequests ?? 2}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
          </div>

          <div>
            <label for="gen-seed" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Deterministic Seed</label>
            <input id="gen-seed" type="number" min="0" max="2147483647" value="${cfg?.randomSeed ?? 42}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
          </div>

          <div>
            <label for="gen-req-budget" class="block text-xs font-medium text-[#94A3B8] mb-1.5">API Request Budget</label>
            <input id="gen-req-budget" type="number" min="1" max="5000" value="${cfg?.apiRequestBudget ?? 100}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
          </div>

          <div>
            <label for="gen-token-budget" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Token Budget</label>
            <input id="gen-token-budget" type="number" min="1000" max="50000000" step="1000" value="${cfg?.tokenBudget ?? 500000}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
          </div>

          <div>
            <label for="gen-diversity" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Diversity Similarity Ceiling</label>
            <input id="gen-diversity" type="number" min="0" max="1" step="0.05" value="${cfg?.diversityThreshold ?? 0.72}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
          </div>

          <div>
            <label for="gen-mutation" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Phase 3 Mutation Threshold</label>
            <input id="gen-mutation" type="number" min="0" max="1" step="0.05" value="${cfg?.mutationScoreThreshold ?? 0.8}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-end gap-3 pt-4 border-t border-[#253144]">
          <button type="submit" class="px-4 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 cursor-pointer whitespace-nowrap">
            Save Configuration
          </button>
          <button type="button" data-action="start-generation" ${activeRun || state.busyAction === 'start-generation' || blockers.length > 0 ? 'disabled' : ''} class="px-5 py-2 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 disabled:opacity-40 cursor-pointer whitespace-nowrap">
            ${activeRun ? 'Generation Run Active...' : state.busyAction === 'start-generation' ? 'Starting Run...' : 'Start Generation Run'}
          </button>
        </div>
      </form>

      <!-- Run History & Selected Run Monitor -->
      ${
        runs.length === 0
          ? renderEmptyState({
              title: 'No Generation Runs Recorded Yet',
              description:
                'Configure parameters above and click "Start Generation Run" to execute the multi-agent Phase 2 task factory pipeline.',
            })
          : renderSelectedRunSection(selectedRun!, runs, state)
      }
    </div>
  `;
}

function renderSelectedRunSection(
  run: GenerationRunManifest,
  runs: GenerationRunManifest[],
  state: AppState,
): string {
  const completedSet = new Set(run.completedStages);
  const diversity = state.selectedRunDiversity;
  const events = state.selectedRunEvents;

  return `
    <section class="bg-[#101827] border border-[#253144] rounded-lg p-6 space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-4 border-b border-[#253144] pb-4">
        <div class="space-y-1">
          <div class="flex flex-wrap items-center gap-3">
            <h2 class="text-base font-semibold text-[#F8FAFC] font-mono">${escapeHtml(run.runId)}</h2>
            ${renderStatusText(run.status, runStatusTone(run.status))}
            <span class="text-xs font-mono text-[#94A3B8]">${escapeHtml(run.generationMode)}</span>
          </div>
          <p class="text-xs text-[#94A3B8]">
            Stage: <span class="font-mono text-[#38BDF8]">${escapeHtml(run.currentStage)}</span> · Model(s): <span class="font-mono text-[#F8FAFC]">${escapeHtml(run.actualModelsUsed.join(', ') || run.requestedModel)}</span> · Started: ${escapeHtml(formatIsoShort(run.startedAt))}${run.heartbeatAt ? ` · Heartbeat: ${escapeHtml(formatIsoShort(run.heartbeatAt))}` : ''}
          </p>
        </div>

        <div class="flex items-center gap-2">
          <label for="run-history-select" class="text-xs text-[#94A3B8]">Run History:</label>
          <select id="run-history-select" class="px-3 py-1.5 text-xs font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC]">
            ${runs
              .map(
                (r) =>
                  `<option value="${escapeHtml(r.runId)}" ${r.runId === run.runId ? 'selected' : ''}>${escapeHtml(r.runId)} (${escapeHtml(r.status)}, ${r.acceptedCount}/${r.targetTaskCount})</option>`,
              )
              .join('')}
          </select>
        </div>
      </div>

      ${
        run.checkpointData
          ? `<div class="bg-[#080E18] border border-[#253144] rounded-md px-4 py-2.5 text-xs text-[#94A3B8] flex flex-wrap gap-4">
              <span>Checkpoint Stage: <span class="font-mono text-[#38BDF8]">${escapeHtml(run.checkpointStage)}</span></span>
              <span>Last Candidate: <span class="font-mono text-[#F8FAFC]">${escapeHtml(run.checkpointData.lastCandidateId ?? 'none')}</span></span>
              <span>Attempts: <span class="font-mono text-[#F8FAFC]">${run.checkpointData.attemptCount}</span></span>
              <span>Remaining Target: <span class="font-mono text-[#F59E0B]">${Math.max(0, run.targetTaskCount - run.acceptedCount)}</span></span>
            </div>`
          : ''
      }

      ${
        run.errorMessage
          ? `<div class="bg-[#080E18] border border-[#EF4444]/40 rounded-md px-4 py-2.5 text-xs text-[#EF4444]">${escapeHtml(run.errorMessage)}</div>`
          : ''
      }

      <!-- Run KPIs -->
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div class="bg-[#131E2E] border border-[#253144] rounded-md p-3">
          <div class="text-[11px] text-[#94A3B8]">Accepted / Target</div>
          <div class="mt-1 text-lg font-mono font-bold tabular-nums text-[#22C55E]">${run.acceptedCount} / ${run.targetTaskCount}</div>
        </div>
        <div class="bg-[#131E2E] border border-[#253144] rounded-md p-3">
          <div class="text-[11px] text-[#94A3B8]">Rejected</div>
          <div class="mt-1 text-lg font-mono font-bold tabular-nums text-[#F59E0B]">${run.rejectedCount}</div>
        </div>
        <div class="bg-[#131E2E] border border-[#253144] rounded-md p-3">
          <div class="text-[11px] text-[#94A3B8]">Failed / Cancelled</div>
          <div class="mt-1 text-lg font-mono font-bold tabular-nums text-[#EF4444]">${run.failedCount}</div>
        </div>
        <div class="bg-[#131E2E] border border-[#253144] rounded-md p-3">
          <div class="text-[11px] text-[#94A3B8]">API Requests</div>
          <div class="mt-1 text-lg font-mono font-bold tabular-nums text-[#F8FAFC]">${run.requestsUsedInRun}</div>
        </div>
        <div class="bg-[#131E2E] border border-[#253144] rounded-md p-3">
          <div class="text-[11px] text-[#94A3B8]">Tokens Consumed</div>
          <div class="mt-1 text-lg font-mono font-bold tabular-nums text-[#F8FAFC]">${run.tokensUsedInRun.toLocaleString()}</div>
        </div>
        <div class="bg-[#131E2E] border border-[#253144] rounded-md p-3">
          <div class="text-[11px] text-[#94A3B8]">Duration</div>
          <div class="mt-1 text-lg font-mono font-bold tabular-nums text-[#F8FAFC]">${run.durationMs !== null ? `${(run.durationMs / 1000).toFixed(1)}s` : 'Active'}</div>
        </div>
      </div>

      <!-- Stage Pipeline Strip -->
      <div class="space-y-2">
        <div class="text-xs font-semibold text-[#F8FAFC]">15-Stage Pipeline Progression</div>
        <div class="flex flex-wrap gap-1.5">
          ${PIPELINE_STAGES.map((stage) => {
            const isCurrent = run.currentStage === stage && (run.status === 'RUNNING' || run.status === 'QUEUED');
            const isDone = completedSet.has(stage);
            const cls = isCurrent
              ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
              : isDone
                ? 'border-[#22C55E]/40 bg-[#080E18] text-[#22C55E]'
                : 'border-[#253144] bg-[#080E18] text-[#94A3B8]';
            return `<span class="px-2 py-1 rounded border text-[11px] font-mono ${cls}">${escapeHtml(stage)}</span>`;
          }).join('')}
        </div>
      </div>

      <!-- Candidate Decisions Table -->
      <div class="space-y-2">
        <h3 class="text-sm font-semibold text-[#F8FAFC]">Candidate Decisions (${run.candidates.length})</h3>
        ${
          run.candidates.length === 0
            ? `<p class="text-xs text-[#94A3B8]">No candidates evaluated yet in this run.</p>`
            : `
              <div class="overflow-x-auto border border-[#253144] rounded-md">
                <table class="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr class="border-b border-[#253144] bg-[#131E2E] text-[#94A3B8]">
                      <th class="py-2 px-3 font-medium">Candidate / Task</th>
                      <th class="py-2 px-3 font-medium">Domain</th>
                      <th class="py-2 px-3 font-medium">Lifecycle State</th>
                      <th class="py-2 px-3 font-medium">Novelty</th>
                      <th class="py-2 px-3 font-medium">Diversity</th>
                      <th class="py-2 px-3 font-medium">Static</th>
                      <th class="py-2 px-3 font-medium">Repairs</th>
                      <th class="py-2 px-3 font-medium">Notes / Rejection Reason</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[#253144]/60 bg-[#080E18]">
                    ${run.candidates
                      .map(
                        (c) => `
                      <tr>
                        <td class="py-2 px-3">
                          <div class="font-mono text-[#38BDF8]">${escapeHtml(c.taskId ?? c.candidateId)}</div>
                          <div class="text-[#F8FAFC] font-medium mt-0.5">${escapeHtml(c.title)}</div>
                        </td>
                        <td class="py-2 px-3 font-mono text-[#94A3B8] whitespace-nowrap">${escapeHtml(c.featureDomain)}</td>
                        <td class="py-2 px-3 whitespace-nowrap">${renderStatusText(c.lifecycleState, candidateTone(c.lifecycleState))}</td>
                        <td class="py-2 px-3 font-mono text-[#94A3B8] whitespace-nowrap">${escapeHtml(c.gateOutcomes.noveltyStatus)}</td>
                        <td class="py-2 px-3 font-mono text-[#94A3B8] whitespace-nowrap">${escapeHtml(c.gateOutcomes.diversityStatus)}</td>
                        <td class="py-2 px-3 font-mono text-[#94A3B8] whitespace-nowrap">${escapeHtml(c.gateOutcomes.staticIntegrityStatus)}</td>
                        <td class="py-2 px-3 font-mono tabular-nums text-[#F8FAFC]">${c.repairAttempts}</td>
                        <td class="py-2 px-3 text-[#94A3B8] max-w-xs break-words">${escapeHtml(c.rejectionReason ?? 'All Phase 2 static & quality gates passed')}</td>
                      </tr>
                    `,
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            `
        }
      </div>

      <!-- Diversity Matrix & Live Stage Events -->
      <div class="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div class="space-y-2">
          <h3 class="text-sm font-semibold text-[#F8FAFC]">Behavioral Diversity Matrix</h3>
          ${
            diversity && diversity.decisions.length > 0
              ? `
                <div class="bg-[#080E18] border border-[#253144] rounded-md p-4 space-y-3 text-xs">
                  <div class="flex flex-wrap gap-4 text-[#94A3B8]">
                    <span>Threshold: <span class="font-mono text-[#F8FAFC]">${diversity.diversityThreshold}</span></span>
                    <span>Accepted: <span class="font-mono text-[#22C55E]">${diversity.acceptedCandidateIds.length}</span></span>
                    <span>Rejected: <span class="font-mono text-[#F59E0B]">${diversity.rejectedCandidateIds.length}</span></span>
                  </div>
                  <div class="max-h-52 overflow-y-auto divide-y divide-[#253144]/60">
                    ${diversity.decisions
                      .map(
                        (d) => `
                      <div class="py-2 flex items-start justify-between gap-3">
                        <div>
                          <div class="font-medium text-[#F8FAFC]">${escapeHtml(d.title)}</div>
                          <div class="font-mono text-[11px] text-[#94A3B8]">${escapeHtml(d.domain)} · maxSim=${d.maxSimilarityToAccepted.toFixed(3)}</div>
                        </div>
                        ${renderStatusText(d.decision, d.decision === 'ACCEPTED' ? 'success' : 'warning')}
                      </div>
                    `,
                      )
                      .join('')}
                  </div>
                </div>
              `
              : `<div class="bg-[#080E18] border border-[#253144] rounded-md p-4 text-xs text-[#94A3B8]">Diversity matrix will populate as candidates pass novelty screening.</div>`
          }
        </div>

        <div class="space-y-2">
          <h3 class="text-sm font-semibold text-[#F8FAFC]">Stage Transition Log (${events.length})</h3>
          <div class="bg-[#080E18] border border-[#253144] rounded-md max-h-64 overflow-y-auto divide-y divide-[#253144]/50">
            ${
              events.length === 0
                ? `<div class="p-4 text-xs text-[#94A3B8]">No stage events recorded yet.</div>`
                : events
                    .slice(-40)
                    .reverse()
                    .map(
                      (ev) => `
                  <div class="px-3.5 py-2 text-xs flex items-start justify-between gap-3">
                    <div>
                      <span class="font-mono text-[#38BDF8]">${escapeHtml(ev.stage)}</span>
                      <span class="text-[#94A3B8]"> · ${escapeHtml(ev.status)}</span>
                      ${ev.candidateId ? `<span class="font-mono text-[#6366F1]"> (${escapeHtml(ev.candidateId)})</span>` : ''}
                      <div class="text-[#F8FAFC] mt-0.5">${escapeHtml(ev.message)}</div>
                    </div>
                    <span class="font-mono text-[11px] text-[#94A3B8] shrink-0">${escapeHtml(ev.timestamp.slice(11, 19))}</span>
                  </div>
                `,
                    )
                    .join('')
            }
          </div>
        </div>
      </div>

      <!-- Role Invocations -->
      ${
        run.roleInvocations.length > 0
          ? `
            <div class="space-y-2">
              <h3 class="text-sm font-semibold text-[#F8FAFC]">AI Role Invocations (${run.roleInvocations.length})</h3>
              <div class="overflow-x-auto max-h-56 border border-[#253144] rounded-md">
                <table class="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr class="border-b border-[#253144] bg-[#131E2E] text-[#94A3B8]">
                      <th class="py-2 px-3 font-medium">Role</th>
                      <th class="py-2 px-3 font-medium">Candidate</th>
                      <th class="py-2 px-3 font-medium">Model</th>
                      <th class="py-2 px-3 font-medium">Status</th>
                      <th class="py-2 px-3 font-medium text-right">Tokens</th>
                      <th class="py-2 px-3 font-medium text-right">Duration</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[#253144]/60 bg-[#080E18]">
                    ${run.roleInvocations
                      .slice(-30)
                      .reverse()
                      .map(
                        (inv) => `
                      <tr>
                        <td class="py-1.5 px-3 font-mono text-[#F8FAFC]">${escapeHtml(inv.role)}</td>
                        <td class="py-1.5 px-3 font-mono text-[#94A3B8]">${escapeHtml(inv.candidateId ?? 'run-level')}</td>
                        <td class="py-1.5 px-3 font-mono text-[#38BDF8]">${escapeHtml(inv.actualModel)}${inv.usedFallback ? ' (fallback)' : ''}</td>
                        <td class="py-1.5 px-3">${renderStatusText(inv.errorCode ? `${inv.status} (${inv.errorCode})` : inv.status, inv.status === 'PASSED' ? 'success' : 'error')}</td>
                        <td class="py-1.5 px-3 font-mono tabular-nums text-right text-[#F8FAFC]">${inv.totalTokens ?? '—'}</td>
                        <td class="py-1.5 px-3 font-mono tabular-nums text-right text-[#94A3B8]">${inv.durationMs}ms</td>
                      </tr>
                    `,
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            </div>
          `
          : ''
      }
    </section>
  `;
}

export function attachGenerationHandlers(root: HTMLElement, store: AppStore, refreshAll: () => Promise<void>): void {
  const readPayload = () => {
    const fallbackRaw = root.querySelector<HTMLSelectElement>('#gen-fallback-model')?.value ?? '';
    return {
      generationMode: root.querySelector<HTMLSelectElement>('#gen-mode')?.value as GenerationMode,
      targetTaskCount: Number(root.querySelector<HTMLInputElement>('#gen-target-count')?.value),
      aiModel: root.querySelector<HTMLSelectElement>('#gen-model')?.value,
      fallbackModel: fallbackRaw ? fallbackRaw : null,
      maxCandidateAttempts: Number(root.querySelector<HTMLInputElement>('#gen-max-candidates')?.value),
      maxRepairAttempts: Number(root.querySelector<HTMLInputElement>('#gen-max-repairs')?.value),
      maxConcurrentGeminiRequests: Number(root.querySelector<HTMLInputElement>('#gen-concurrency')?.value),
      randomSeed: Number(root.querySelector<HTMLInputElement>('#gen-seed')?.value),
      apiRequestBudget: Number(root.querySelector<HTMLInputElement>('#gen-req-budget')?.value),
      tokenBudget: Number(root.querySelector<HTMLInputElement>('#gen-token-budget')?.value),
      diversityThreshold: Number(root.querySelector<HTMLInputElement>('#gen-diversity')?.value),
      mutationScoreThreshold: Number(root.querySelector<HTMLInputElement>('#gen-mutation')?.value),
    };
  };

  const form = root.querySelector<HTMLFormElement>('#generation-config-form');
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const generationConfig = await apiClient.updateGenerationConfig(readPayload());
      store.setState({ generationConfig });
      store.notify('success', 'Generation configuration saved to workspace.');
      await refreshAll();
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Failed to save generation configuration.');
    }
  });

  root.querySelector('[data-action="start-generation"]')?.addEventListener('click', async () => {
    const payload = readPayload();
    store.setState({ busyAction: 'start-generation' });
    try {
      await apiClient.updateGenerationConfig(payload);
      const run = await apiClient.startGenerationRun(payload);
      store.setState({
        busyAction: null,
        selectedRunId: run.runId,
      });
      store.notify('info', `Started generation run ${run.runId} (${run.generationMode}).`);
      await refreshAll();
      await store.refreshRunDetails(run.runId);
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof ApiClientError ? err.message : 'Failed to start generation run.');
    }
  });

  root.querySelector('[data-action="cancel-run"]')?.addEventListener('click', async (e) => {
    const runId = (e.currentTarget as HTMLElement).getAttribute('data-run-id');
    if (!runId) return;
    try {
      await apiClient.cancelGenerationRun(runId);
      store.notify('warning', `Cancellation requested for ${runId}.`);
      await refreshAll();
      await store.refreshRunDetails(runId);
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Failed to cancel run.');
    }
  });

  root.querySelector('[data-action="resume-run"]')?.addEventListener('click', async (e) => {
    const runId = (e.currentTarget as HTMLElement).getAttribute('data-run-id');
    if (!runId) return;
    try {
      const run = await apiClient.resumeGenerationRun(runId);
      store.notify('info', `Resumed generation run ${run.runId}.`);
      await refreshAll();
      await store.refreshRunDetails(run.runId);
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Failed to resume run.');
    }
  });

  root.querySelector<HTMLSelectElement>('#run-history-select')?.addEventListener('change', async (e) => {
    const runId = (e.currentTarget as HTMLSelectElement).value;
    if (runId) {
      await store.refreshRunDetails(runId);
    }
  });
}

