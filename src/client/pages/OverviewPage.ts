import { icon } from '../components/Icons.ts';
import {
  escapeHtml,
  formatIsoShort,
  renderEmptyState,
  renderStatusText,
  type SemanticTone,
} from '../components/UiHelpers.ts';
import { apiClient } from '../services/apiClient.ts';
import type { AppState, AppStore } from '../state/store.ts';

function baselineTone(status: string | undefined): SemanticTone {
  switch (status) {
    case 'VERIFIED':
      return 'success';
    case 'REMOTE_INSPECTION_ONLY':
    case 'CLONED_UNVERIFIED':
      return 'warning';
    case 'FAILED':
    case 'BLOCKED':
      return 'error';
    default:
      return 'neutral';
  }
}

function readinessTone(status: string | undefined): SemanticTone {
  switch (status) {
    case 'READY':
      return 'success';
    case 'PENDING':
    case 'INCOMPLETE':
    case 'BLOCKED':
      return 'warning';
    case 'FAILED':
      return 'error';
    default:
      return 'neutral';
  }
}

export function renderOverviewPage(state: AppState): string {
  const tasks = state.tasks;
  const genRuns = state.generationRuns;
  const valRuns = state.validationRuns;
  const generatedCount = tasks.length;
  const certifiedCount =
    state.collection?.certifiedCount ?? tasks.filter((t) => t.certificationState === 'CERTIFIED').length;
  const targetCollection = state.collection?.targetCount ?? 5;
  const collectionStatus = state.collection?.status ?? (certifiedCount >= targetCollection ? 'COMPLETE' : 'INCOMPLETE');

  const nopExecuted = tasks.filter((t) => t.validation && (t.validation.nopStatus === 'PASSED' || t.validation.nopStatus === 'FAILED'));
  const nopPassed = nopExecuted.filter((t) => t.validation?.nopStatus === 'PASSED' && t.validation?.nopReward === 0);

  const oracleExecuted = tasks.filter((t) => t.validation && (t.validation.oracleStatus === 'PASSED' || t.validation.oracleStatus === 'FAILED'));
  const oraclePassed = oracleExecuted.filter((t) => t.validation?.oracleStatus === 'PASSED' && t.validation?.oracleReward === 1);

  const mutScores = tasks
    .filter((t) => t.mutation?.evaluationState === 'EXECUTED' && typeof t.mutation.mutationScore === 'number')
    .map((t) => t.mutation!.mutationScore as number);
  const meanMut = mutScores.length > 0 ? mutScores.reduce((a, b) => a + b, 0) / mutScores.length : null;
  const minMut = mutScores.length > 0 ? Math.min(...mutScores) : null;

  const qualityScores = tasks
    .filter((t) => typeof t.qualityEvaluation?.qualityIndex === 'number')
    .map((t) => t.qualityEvaluation!.qualityIndex as number);
  const avgQuality = qualityScores.length > 0 ? qualityScores.reduce((a, b) => a + b, 0) / qualityScores.length : null;

  const activeOrInterruptedGen = genRuns.filter(
    (r) => r.status === 'RUNNING' || r.status === 'QUEUED' || r.status === 'INTERRUPTED',
  ).length;
  const activeOrInterruptedVal = valRuns.filter(
    (r) => r.status === 'RUNNING' || r.status === 'QUEUED' || r.status === 'INTERRUPTED',
  ).length;

  const baselineStatus = state.baseline?.verificationStatus ?? 'UNINITIALIZED';
  const commitHash = state.baseline?.commitHash;
  const geminiTest = state.settingsBundle?.lastConnectionTest;
  const geminiStruct = state.settingsBundle?.lastStructuredTest;
  const geminiConfigured = state.settingsBundle?.geminiConfigured ?? state.health?.geminiConfigured ?? false;

  let geminiTone: SemanticTone = 'neutral';
  let geminiLabel = geminiConfigured ? 'Key configured · Not tested' : 'API key missing';
  if (geminiStruct?.status === 'PASSED') {
    geminiTone = 'success';
    geminiLabel = `Structured JSON OK (${geminiStruct.actualModel})`;
  } else if (geminiTest) {
    if (geminiTest.status === 'PASSED') {
      geminiTone = 'success';
      geminiLabel = `Connected (${geminiTest.actualModel ?? geminiTest.model})`;
    } else {
      geminiTone = 'error';
      geminiLabel = `Failed (${geminiTest.errorCode ?? 'ERROR'})`;
    }
  }

  const dockerReady = state.diagnostics?.docker.meetsRequirement ?? false;
  const harborReady = state.diagnostics?.harbor.meetsRequirement ?? false;
  const envOverallReady = Boolean(state.diagnostics?.overallReady);
  const envBlockersCount = state.diagnostics?.blockers.length ?? 0;
  const recentEvents = state.activity?.items.slice(0, 8) ?? [];

  const officialValidatedCount =
    state.collection?.officialValidatedCount ??
    tasks.filter(
      (t) =>
        t.officialStatus === 'HARBOR_VALIDATED' ||
        t.officialStatus === 'QUALITY_ASSESSED' ||
        t.officialStatus === 'INTERNALLY_CERTIFIED',
    ).length;

  return `
    <div class="space-y-8">
      <section class="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#253144] pb-6">
        <div>
          <p class="text-xs font-medium text-[#38BDF8]">Don't just benchmark AI. Benchmark the benchmark.</p>
          <h1 class="mt-1 text-2xl font-bold tracking-tight text-[#F8FAFC]">
            BENCHFORGE AI Operations Overview
          </h1>
          <p class="mt-1.5 text-sm text-[#94A3B8] max-w-3xl">
            Autonomous quality-gated feature task factory targeting <span class="font-mono text-[#F8FAFC]">pallets/click</span>. All metrics derive strictly from persisted workspace artifacts, cryptographic Quality Passports, and verified Harbor trials.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-3 shrink-0">
          <button type="button" data-nav="validation" class="px-4 py-2 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 transition-colors cursor-pointer whitespace-nowrap">
            Open Validation Center
          </button>
          <button type="button" data-nav="generation" class="px-4 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 transition-colors cursor-pointer whitespace-nowrap">
            Generation Workspace
          </button>
        </div>
      </section>

      <!-- 9 Factory & Certification KPIs -->
      <section aria-label="Factory and Certification Key Performance Indicators" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-5">
          <div class="text-xs text-[#94A3B8]">Certified Collection (Official: ${officialValidatedCount}/${targetCollection})</div>
          <div class="mt-2 flex items-baseline justify-between gap-2">
            <span class="text-3xl font-bold font-mono tabular-nums ${collectionStatus === 'COMPLETE' ? 'text-[#22C55E]' : 'text-[#F59E0B]'}">${certifiedCount} / ${targetCollection}</span>
            ${renderStatusText(collectionStatus, collectionStatus === 'COMPLETE' ? 'success' : 'warning')}
          </div>
          <div class="mt-1.5 text-[11px] font-mono text-[#94A3B8]">Harbor NOP/Oracle + 15 quality gates + passport</div>
        </div>

        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-5">
          <div class="text-xs text-[#94A3B8]">Packaged / Discovered Tasks</div>
          <div class="mt-2 flex items-baseline justify-between gap-2">
            <span class="text-3xl font-bold font-mono tabular-nums text-[#F8FAFC]">${generatedCount}</span>
            <span class="text-xs font-mono text-[#94A3B8]">Target: ${state.generationConfig?.targetTaskCount ?? 5}</span>
          </div>
          <div class="mt-1.5 text-[11px] font-mono text-[#94A3B8]">Imported Evidence: ${state.importedEvidence.length} bundle(s)</div>
        </div>

        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-5">
          <div class="text-xs text-[#94A3B8]">Baseline Status</div>
          <div class="mt-2 flex items-baseline justify-between gap-2">
            ${renderStatusText(baselineStatus, baselineTone(baselineStatus))}
            <span class="text-xs font-mono text-[#94A3B8]">${escapeHtml(state.baseline?.selectedRelease ?? 'unpinned')}</span>
          </div>
          <div class="mt-2 text-[11px] font-mono text-[#38BDF8] break-all">${commitHash ? escapeHtml(commitHash) : 'No commit resolved'}</div>
        </div>

        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-5">
          <div class="text-xs text-[#94A3B8]">Harbor NOP Pass Rate (0.0)</div>
          <div class="mt-2 flex items-baseline justify-between gap-2">
            <span class="text-2xl font-bold font-mono tabular-nums text-[#F8FAFC]">
              ${nopExecuted.length > 0 ? `${Math.round((nopPassed.length / nopExecuted.length) * 100)}%` : 'Not Run'}
            </span>
            <span class="text-xs font-mono text-[#94A3B8]">${nopPassed.length} / ${nopExecuted.length} trials</span>
          </div>
          <div class="mt-1.5 text-[11px] text-[#94A3B8]">Feature tests fail on baseline; regression passes</div>
        </div>

        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-5">
          <div class="text-xs text-[#94A3B8]">Harbor Oracle Pass Rate (1.0)</div>
          <div class="mt-2 flex items-baseline justify-between gap-2">
            <span class="text-2xl font-bold font-mono tabular-nums text-[#F8FAFC]">
              ${oracleExecuted.length > 0 ? `${Math.round((oraclePassed.length / oracleExecuted.length) * 100)}%` : 'Not Run'}
            </span>
            <span class="text-xs font-mono text-[#94A3B8]">${oraclePassed.length} / ${oracleExecuted.length} trials</span>
          </div>
          <div class="mt-1.5 text-[11px] text-[#94A3B8]">Reference patch satisfies feature + regression suites</div>
        </div>

        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-5">
          <div class="text-xs text-[#94A3B8]">Mean / Min Mutation Score</div>
          <div class="mt-2 flex items-baseline justify-between gap-2">
            <span class="text-2xl font-bold font-mono tabular-nums text-[#F8FAFC]">
              ${meanMut !== null ? `${Math.round(meanMut * 100)}%` : 'Not Run'}
            </span>
            <span class="text-xs font-mono text-[#94A3B8]">
              ${minMut !== null ? `Min: ${Math.round(minMut * 100)}%` : 'Threshold: 80%'}
            </span>
          </div>
          <div class="mt-1.5 text-[11px] text-[#94A3B8]">Executed across ${mutScores.length} task(s)</div>
        </div>

        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-5">
          <div class="text-xs text-[#94A3B8]">Average Quality Index</div>
          <div class="mt-2 flex items-baseline justify-between gap-2">
            <span class="text-2xl font-bold font-mono tabular-nums text-[#38BDF8]">
              ${avgQuality !== null ? `${avgQuality.toFixed(1)} / 100` : 'Not Run'}
            </span>
            <span class="text-xs font-mono text-[#94A3B8]">Gate: &ge; ${state.settingsBundle?.settings.qualityThreshold ?? 85}</span>
          </div>
          <div class="mt-1.5 text-[11px] text-[#94A3B8]">20/25/25/20/10 weighted rubric</div>
        </div>

        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-5">
          <div class="text-xs text-[#94A3B8]">Active / Interrupted Runs</div>
          <div class="mt-2 flex items-baseline justify-between gap-2">
            <span class="text-2xl font-bold font-mono tabular-nums text-[#F8FAFC]">${activeOrInterruptedGen + activeOrInterruptedVal}</span>
            <span class="text-xs font-mono text-[#94A3B8]">Gen: ${genRuns.length} · Val: ${valRuns.length}</span>
          </div>
          <div class="mt-1.5 text-[11px] text-[#94A3B8]">Checkpoint recovery enabled on interrupted runs</div>
        </div>

        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-5">
          <div class="text-xs text-[#94A3B8]">Environment Readiness</div>
          <div class="mt-2 flex items-baseline justify-between gap-2">
            ${renderStatusText(envOverallReady ? 'Full Local Ready' : `Blocked (${envBlockersCount})`, envOverallReady ? 'success' : 'warning')}
            <span class="text-xs font-mono text-[#94A3B8]">${escapeHtml(state.diagnostics?.runtimeEnvironment ?? 'UNKNOWN')}</span>
          </div>
          <div class="mt-1.5 text-[11px] text-[#94A3B8]">Docker: ${dockerReady ? 'OK' : 'Missing'} · Harbor: ${harborReady ? '0.25.x' : 'Missing'}</div>
        </div>
      </section>

      <!-- Baseline & Infrastructure Readiness -->
      <section class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div class="bg-[#101827] border border-[#253144] rounded-lg p-6 space-y-4">
          <div class="flex items-center justify-between gap-4">
            <h2 class="text-base font-semibold text-[#F8FAFC]">Baseline &amp; Model Status</h2>
            <button type="button" data-nav="repository" class="text-xs text-[#38BDF8] hover:underline cursor-pointer whitespace-nowrap">
              Inspect Baseline
            </button>
          </div>
          <dl class="divide-y divide-[#253144] text-sm">
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Approved Repository</dt>
              <dd class="font-mono text-[#F8FAFC]">pallets/click</dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Baseline Status</dt>
              <dd>${renderStatusText(baselineStatus, baselineTone(baselineStatus))}</dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Acquisition Mode</dt>
              <dd class="font-mono text-xs text-[#F8FAFC]">${escapeHtml(state.baseline?.acquisitionMode ?? 'UNINITIALIZED')}</dd>
            </div>
            <div class="py-3 flex items-start justify-between gap-4">
              <dt class="text-[#94A3B8] shrink-0">Pinned Commit Hash</dt>
              <dd class="font-mono text-xs text-[#F8FAFC] break-all text-right" title="${escapeHtml(commitHash ?? '')}">
                ${commitHash ? escapeHtml(commitHash) : 'Not resolved'}
              </dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Gemini Connectivity</dt>
              <dd>${renderStatusText(geminiLabel, geminiTone)}</dd>
            </div>
          </dl>
        </div>

        <div class="bg-[#101827] border border-[#253144] rounded-lg p-6 space-y-4">
          <div class="flex items-center justify-between gap-4">
            <h2 class="text-base font-semibold text-[#F8FAFC]">Local Execution &amp; Harbor Readiness</h2>
            <button type="button" data-action="refresh-diagnostics" class="inline-flex items-center gap-1.5 text-xs text-[#38BDF8] hover:underline cursor-pointer whitespace-nowrap">
              ${icon('refresh', 13)} <span>Re-check</span>
            </button>
          </div>
          <dl class="divide-y divide-[#253144] text-sm">
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Runtime Policy</dt>
              <dd class="font-mono text-xs text-[#F8FAFC]">${escapeHtml(state.diagnostics?.runtimeEnvironment ?? state.health?.runtimeEnvironment ?? 'UNKNOWN')}</dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Git CLI</dt>
              <dd>${
                state.diagnostics?.git.available
                  ? renderStatusText(`Available (${state.diagnostics.git.version})`, 'success')
                  : renderStatusText('Unavailable', 'error')
              }</dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Python &amp; pytest</dt>
              <dd>${
                state.diagnostics?.python.available
                  ? renderStatusText(
                      `Python ${state.diagnostics.python.version} · pytest ${state.diagnostics.pytest.available ? 'ready' : 'missing'}`,
                      state.diagnostics.python.meetsRequirement && state.diagnostics.pytest.available ? 'success' : 'warning',
                    )
                  : renderStatusText('Python unavailable', 'error')
              }</dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Docker Daemon</dt>
              <dd>${renderStatusText(
                dockerReady ? `Connected (${state.diagnostics?.docker.version ?? ''})` : 'Unavailable / Not Running',
                dockerReady ? 'success' : 'warning',
              )}</dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Harbor 0.25.0</dt>
              <dd>${renderStatusText(
                harborReady ? `Installed (${state.diagnostics?.harbor.version ?? ''})` : 'Not Installed (Local Terminal Required)',
                harborReady ? 'success' : 'warning',
              )}</dd>
            </div>
          </dl>
        </div>
      </section>

      <!-- Pipeline Stage Overview -->
      <section class="bg-[#101827] border border-[#253144] rounded-lg p-6">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-5">
          <h2 class="text-base font-semibold text-[#F8FAFC]">Pipeline Architecture Stages</h2>
          <span class="text-xs text-[#94A3B8]">Phases 1–4 Implemented · Local Docker/Harbor Required for Container Trials</span>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          <div class="bg-[#131E2E] border border-[#253144] rounded-md p-4">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-mono text-[#38BDF8]">Phase 1</span>
              ${renderStatusText('Operational', 'success')}
            </div>
            <h3 class="mt-2 text-sm font-semibold text-[#F8FAFC]">Baseline &amp; Repository Intelligence</h3>
            <p class="mt-1 text-xs text-[#94A3B8]">
              GitHub API metadata &amp; tag resolution, deterministic Python AST inspection, Gemini grounded summary, evidence export, and local baseline verification scripts.
            </p>
          </div>
          <div class="bg-[#131E2E] border border-[#253144] rounded-md p-4">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-mono text-[#38BDF8]">Phase 2</span>
              ${renderStatusText('Operational (Checkpointed)', 'success')}
            </div>
            <h3 class="mt-2 text-sm font-semibold text-[#F8FAFC]">Autonomous Feature Synthesis &amp; Packaging</h3>
            <p class="mt-1 text-xs text-[#94A3B8]">
              Context bundles, NoveltyGuard, DiversityEngine, frozen contracts, isolated Role C/D tests &amp; patches, traceability, StaticTaskValidator, and Harbor ZIP packaging.
            </p>
          </div>
          <div class="bg-[#131E2E] border border-[#253144] rounded-md p-4">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-mono text-[#38BDF8]">Phase 3</span>
              ${renderStatusText(
                dockerReady && harborReady ? 'Operational (Local Docker)' : 'Gated (Local Harbor · Import Ready)',
                dockerReady && harborReady ? 'success' : 'warning',
              )}
            </div>
            <h3 class="mt-2 text-sm font-semibold text-[#F8FAFC]">Harbor Trials, Mutation Lab &amp; Certification</h3>
            <p class="mt-1 text-xs text-[#94A3B8]">
              Containerized Harbor 0.25.0 NOP (0.0) &amp; Oracle (1.0) verification, 9-operator AST mutation testing, 15 mandatory gates, cryptographic Quality Passports, and ZIP/JSON Evidence Import.
            </p>
          </div>
          <div class="bg-[#131E2E] border border-[#253144] rounded-md p-4">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-mono text-[#38BDF8]">Phase 4</span>
              ${renderStatusText(
                state.releaseReadiness?.submissionReady ? 'Submission Ready' : 'Release Hardened',
                state.releaseReadiness?.submissionReady ? 'success' : 'accent',
              )}
            </div>
            <h3 class="mt-2 text-sm font-semibold text-[#F8FAFC]">Release Readiness &amp; Submission Handoff</h3>
            <p class="mt-1 text-xs text-[#94A3B8]">
              Unified full-pipeline CLI, preflight secret/model hygiene, SHA-256 workspace snapshot backup/restore, and auditable submission bundle export.
            </p>
          </div>
        </div>
      </section>

      <!-- Release Readiness & Submission Panel -->
      <section class="bg-[#101827] border border-[#253144] rounded-lg p-6 space-y-5">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div class="flex flex-wrap items-center gap-2.5">
              <h2 class="text-base font-semibold text-[#F8FAFC]">Release Readiness &amp; Submission Gate</h2>
              ${renderStatusText(
                state.releaseReadiness?.overallStatus ?? 'NOT_RUN',
                readinessTone(state.releaseReadiness?.overallStatus),
              )}
            </div>
            <p class="mt-1 text-xs text-[#94A3B8]">
              Classifications: <span class="font-mono text-[#F8FAFC]">${escapeHtml(state.releaseReadiness?.classifications.join(' · ') ?? 'Evaluating...')}</span>
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2.5 shrink-0">
            <button type="button" data-action="refresh-readiness" class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 cursor-pointer whitespace-nowrap">
              ${icon('refresh', 13)} <span>Re-evaluate Readiness</span>
            </button>
            <button type="button" data-action="check-submission" class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 cursor-pointer whitespace-nowrap">
              <span>Check Submission Gate</span>
            </button>
            <button type="button" data-action="export-submission" class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 cursor-pointer whitespace-nowrap">
              ${icon('download', 13)} <span>Export Submission Bundle</span>
            </button>
          </div>
        </div>

        ${
          state.releaseReadiness
            ? `
              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                ${state.releaseReadiness.dimensions
                  .map(
                    (dim) => `
                  <div class="bg-[#131E2E] border border-[#253144] rounded-md p-3.5 flex flex-col justify-between gap-2">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-xs font-semibold text-[#F8FAFC]">${escapeHtml(dim.label)}</span>
                      ${renderStatusText(dim.status, readinessTone(dim.status))}
                    </div>
                    <p class="text-[11px] text-[#94A3B8]">${escapeHtml(dim.detail)}</p>
                    ${
                      dim.remediationCommand
                        ? `<div class="text-[11px] font-mono text-[#38BDF8] bg-[#080E18] px-2 py-1 rounded border border-[#253144] overflow-x-auto whitespace-nowrap">${escapeHtml(dim.remediationCommand)}</div>`
                        : ''
                    }
                  </div>
                `,
                  )
                  .join('')}
              </div>
            `
            : `<p class="text-xs text-[#94A3B8]">Click "Re-evaluate Readiness" to generate a fresh workspace readiness report.</p>`
        }
      </section>

      <!-- Recent Activity & Quick Actions -->
      <section class="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div class="xl:col-span-2 bg-[#101827] border border-[#253144] rounded-lg p-6">
          <div class="flex items-center justify-between gap-4 mb-4">
            <h2 class="text-base font-semibold text-[#F8FAFC]">Recent Application Activity</h2>
            <button type="button" data-nav="activity" class="text-xs text-[#38BDF8] hover:underline cursor-pointer whitespace-nowrap">
              View All Events
            </button>
          </div>
          ${
            recentEvents.length === 0
              ? renderEmptyState({
                  title: 'No Recorded Events Yet',
                  description: 'Perform repository resolution, diagnostics, Gemini testing, or task generation to record operational events.',
                })
              : `
                <div class="overflow-x-auto">
                  <table class="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr class="border-b border-[#253144] text-[#94A3B8]">
                        <th class="py-2 pr-3 font-medium">Timestamp</th>
                        <th class="py-2 pr-3 font-medium">Component</th>
                        <th class="py-2 pr-3 font-medium">Operation</th>
                        <th class="py-2 pr-3 font-medium">Status</th>
                        <th class="py-2 font-medium">Message</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-[#253144]/60">
                      ${recentEvents
                        .map(
                          (ev) => `
                        <tr>
                          <td class="py-2.5 pr-3 font-mono text-[#94A3B8] whitespace-nowrap">${escapeHtml(formatIsoShort(ev.timestamp))}</td>
                          <td class="py-2.5 pr-3 font-mono text-[#F8FAFC] whitespace-nowrap">${escapeHtml(ev.component)}</td>
                          <td class="py-2.5 pr-3 font-mono text-[#38BDF8] whitespace-nowrap">${escapeHtml(ev.operation)}</td>
                          <td class="py-2.5 pr-3 whitespace-nowrap">${renderStatusText(
                            ev.status,
                            ev.status === 'PASSED' ? 'success' : ev.status === 'FAILED' ? 'error' : 'warning',
                          )}</td>
                          <td class="py-2.5 text-[#F8FAFC] max-w-md truncate" title="${escapeHtml(ev.message)}">${escapeHtml(ev.message)}</td>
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

        <div class="bg-[#101827] border border-[#253144] rounded-lg p-6 space-y-4">
          <h2 class="text-base font-semibold text-[#F8FAFC]">Quick Actions</h2>
          <div class="space-y-2.5">
            <button type="button" data-nav="generation" class="w-full text-left px-4 py-3 rounded-md bg-[#131E2E] border border-[#253144] hover:border-[#38BDF8]/60 transition-colors cursor-pointer">
              <div class="text-sm font-medium text-[#F8FAFC]">1. Feature Task Factory</div>
              <div class="text-xs text-[#94A3B8] mt-0.5">Generate, resume interrupted runs, and package Harbor tasks.</div>
            </button>
            <button type="button" data-nav="validation" class="w-full text-left px-4 py-3 rounded-md bg-[#131E2E] border border-[#253144] hover:border-[#38BDF8]/60 transition-colors cursor-pointer">
              <div class="text-sm font-medium text-[#F8FAFC]">2. Validation Center &amp; Evidence Import</div>
              <div class="text-xs text-[#94A3B8] mt-0.5">Probe Harbor 0.25.0, execute trials, or import external bundles.</div>
            </button>
            <button type="button" data-nav="mutation" class="w-full text-left px-4 py-3 rounded-md bg-[#131E2E] border border-[#253144] hover:border-[#38BDF8]/60 transition-colors cursor-pointer">
              <div class="text-sm font-medium text-[#F8FAFC]">3. Mutation Laboratory</div>
              <div class="text-xs text-[#94A3B8] mt-0.5">Construct static Python AST mutants and inspect kill matrices.</div>
            </button>
            <button type="button" data-nav="tasks" class="w-full text-left px-4 py-3 rounded-md bg-[#131E2E] border border-[#253144] hover:border-[#38BDF8]/60 transition-colors cursor-pointer">
              <div class="text-sm font-medium text-[#F8FAFC]">4. Task Registry &amp; Quality Passports</div>
              <div class="text-xs text-[#94A3B8] mt-0.5">Verify 15 mandatory gates, quality index, and SHA-256 passports.</div>
            </button>
          </div>
        </div>
      </section>
    </div>
  `;
}

export function attachOverviewHandlers(root: HTMLElement, store: AppStore, refreshAll: () => Promise<void>): void {
  root.querySelectorAll<HTMLElement>('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-nav');
      if (target) store.navigate(target as AppState['currentPage']);
    });
  });

  const refreshBtn = root.querySelector('[data-action="refresh-diagnostics"]');
  refreshBtn?.addEventListener('click', () => {
    void refreshAll();
  });

  root.querySelector('[data-action="refresh-readiness"]')?.addEventListener('click', async () => {
    try {
      const releaseReadiness = await apiClient.getReleaseReadiness(true);
      store.setState({ releaseReadiness });
      store.notify('info', `Release readiness updated (${releaseReadiness.overallStatus}).`);
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Failed to refresh readiness.');
    }
  });

  root.querySelector('[data-action="check-submission"]')?.addEventListener('click', async () => {
    try {
      const report = await apiClient.checkSubmission();
      const releaseReadiness = await apiClient.getReleaseReadiness(false).catch(() => store.getState().releaseReadiness);
      store.setState({ lastSubmissionCheck: report, releaseReadiness });
      store.notify(
        report.submissionReady ? 'success' : 'warning',
        `Submission check: ${report.overallStatus} (Official ${report.officialValidatedCount}/${report.requiredTaskCount}, Certified ${report.certifiedCount}/${report.requiredTaskCount}).`,
      );
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Submission check failed.');
    }
  });

  root.querySelector('[data-action="export-submission"]')?.addEventListener('click', async () => {
    try {
      const exported = await apiClient.exportSubmission(false);
      await refreshAll();
      store.notify(
        exported.manifest.exportStatus === 'COMPLETE_COLLECTION' ? 'success' : 'info',
        `Exported submission bundle (${exported.manifest.exportStatus}, ${exported.checksumsCount} checksums).`,
      );
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Submission export failed.');
    }
  });
}
