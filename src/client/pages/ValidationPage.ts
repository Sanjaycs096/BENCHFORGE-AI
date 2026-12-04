import { HARBOR_PINNED_VERSION, VALIDATION_STAGES } from '../../shared/constants/index.ts';
import type { ValidationRunManifest } from '../../shared/types/index.ts';
import { icon } from '../components/Icons.ts';
import { escapeHtml, formatIsoShort, renderEmptyState, renderStatusText, type SemanticTone } from '../components/UiHelpers.ts';
import { apiClient, type TaskValidationDetail } from '../services/apiClient.ts';
import type { AppState, AppStore } from '../state/store.ts';

let inspectedDetail: TaskValidationDetail | null = null;
let jsonImportText = '';

function valStatusTone(status: ValidationRunManifest['status'] | string): SemanticTone {
  switch (status) {
    case 'COMPLETED':
    case 'PASSED':
    case 'CERTIFIED':
      return 'success';
    case 'RUNNING':
    case 'QUEUED':
      return 'accent';
    case 'BLOCKED_ENVIRONMENT':
    case 'INTERRUPTED':
    case 'CANCELLED':
    case 'PENDING_VALIDATION':
    case 'BLOCKED':
      return 'warning';
    case 'FAILED':
    case 'REJECTED':
      return 'error';
    default:
      return 'neutral';
  }
}

export function renderValidationPage(state: AppState): string {
  const baselineStatus = state.baseline?.verificationStatus ?? 'UNINITIALIZED';
  const dockerReady = Boolean(state.diagnostics?.docker.meetsRequirement && state.diagnostics?.localExecutionAllowed);
  const compat = state.harborCompatibility;
  const harborReady = Boolean(compat?.overallCompatible);
  const tasks = state.tasks;
  const runs = state.validationRuns;
  const activeRun = runs.find((r) => r.status === 'RUNNING' || r.status === 'QUEUED') ?? null;
  const selectedRun = runs.find((r) => r.validationRunId === state.selectedValidationRunId) ?? activeRun ?? runs[0] ?? null;
  const events = state.selectedValidationEvents;
  const checks = state.diagnostics?.checks ?? [];

  const nopDone = tasks.filter((t) => t.validation && t.validation.nopStatus !== 'BLOCKED' && t.validation.nopStatus !== 'NOT_RUN');
  const nopPassed = nopDone.filter((t) => t.validation?.nopStatus === 'PASSED' && t.validation?.nopReward === 0);
  const oracleDone = tasks.filter((t) => t.validation && t.validation.oracleStatus !== 'BLOCKED' && t.validation.oracleStatus !== 'NOT_RUN');
  const oraclePassed = oracleDone.filter((t) => t.validation?.oracleStatus === 'PASSED' && t.validation?.oracleReward === 1);

  return `
    <div class="space-y-6">
      <section class="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#253144] pb-5">
        <div>
          <h1 class="text-2xl font-bold tracking-tight text-[#F8FAFC]">Validation Center</h1>
          <p class="mt-1 text-sm text-[#94A3B8]">
            Harbor <span class="font-mono text-[#F8FAFC]">${HARBOR_PINNED_VERSION}</span> compatibility verification, 19-stage NOP/Oracle/Reproducibility execution, JUnit reward analysis, and cryptographic Evidence Import.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2 shrink-0">
          <button type="button" data-action="check-harbor-compat" ${state.busyAction === 'harbor-compat' ? 'disabled' : ''} class="px-3.5 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 disabled:opacity-50 cursor-pointer whitespace-nowrap">
            ${state.busyAction === 'harbor-compat' ? 'Probing Harbor...' : 'Probe Harbor 0.25.0'}
          </button>
          <button type="button" data-action="check-collection" class="px-3.5 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 cursor-pointer whitespace-nowrap">
            Verify Collection (${state.collection?.certifiedCount ?? 0}/5)
          </button>
          <button type="button" data-action="start-batch-validation" ${activeRun || tasks.length === 0 || state.busyAction === 'start-validation' ? 'disabled' : ''} class="px-4 py-2 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 disabled:opacity-40 cursor-pointer whitespace-nowrap">
            ${activeRun ? 'Validation Active...' : dockerReady && harborReady ? 'Execute Harbor Batch' : 'Run Preflight & AST Check'}
          </button>
          ${
            activeRun
              ? `<button type="button" data-action="cancel-validation" data-run-id="${escapeHtml(activeRun.validationRunId)}" class="px-3 py-2 text-xs font-semibold rounded-md bg-[#EF4444] text-[#F8FAFC] cursor-pointer whitespace-nowrap">Cancel</button>`
              : ''
          }
          ${
            !activeRun && selectedRun && (selectedRun.status === 'INTERRUPTED' || selectedRun.status === 'CANCELLED')
              ? `<button type="button" data-action="resume-validation" data-run-id="${escapeHtml(selectedRun.validationRunId)}" class="px-3 py-2 text-xs font-semibold rounded-md bg-[#6366F1] text-[#F8FAFC] cursor-pointer whitespace-nowrap">Resume ${escapeHtml(selectedRun.validationRunId)}</button>`
              : ''
          }
        </div>
      </section>

      <!-- Harbor Compatibility & Environment Checklist -->
      <section class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div class="bg-[#101827] border border-[#253144] rounded-lg p-5 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-sm font-semibold text-[#F8FAFC]">Harbor ${HARBOR_PINNED_VERSION} CLI Compatibility</h2>
            ${renderStatusText(
              harborReady ? `Compatible (${compat?.installedVersion})` : 'Local CLI Required',
              harborReady ? 'success' : 'warning',
            )}
          </div>
          <div class="space-y-2 text-xs font-mono bg-[#080E18] border border-[#253144] rounded p-3">
            <div class="text-[#94A3B8]">NOP Template: <span class="text-[#F8FAFC]">${escapeHtml(compat?.resolvedNopCommandTemplate ?? 'harbor run -p <task_dir> -a nop -k 1 -o <out_dir>')}</span></div>
            <div class="text-[#94A3B8]">Oracle Template: <span class="text-[#F8FAFC]">${escapeHtml(compat?.resolvedOracleCommandTemplate ?? 'harbor run -p <task_dir> -a oracle -k 1 -o <out_dir>')}</span></div>
          </div>
          ${
            compat?.blockers && compat.blockers.length > 0
              ? `<div class="text-xs text-[#F59E0B] space-y-1">${compat.blockers.map((b) => `<div>Blocker: ${escapeHtml(b)}</div>`).join('')}</div>`
              : `<div class="text-xs text-[#22C55E]">All Harbor 0.25.0 command flags and container contracts verified.</div>`
          }
          ${
            compat?.cliDeltas && compat.cliDeltas.length > 0
              ? `<div class="text-xs text-[#94A3B8]">CLI Deltas: ${escapeHtml(compat.cliDeltas.join(' | '))}</div>`
              : ''
          }
        </div>

        <div class="bg-[#101827] border border-[#253144] rounded-lg p-5 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-sm font-semibold text-[#F8FAFC]">Local Runtime Readiness Checklist</h2>
            <span class="text-xs font-mono text-[#94A3B8]">${escapeHtml(state.diagnostics?.runtimeEnvironment ?? 'UNKNOWN')}</span>
          </div>
          <div class="max-h-48 overflow-y-auto divide-y divide-[#253144]/60 text-xs">
            ${checks
              .map(
                (c) => `
              <div class="py-2 flex items-start justify-between gap-3">
                <div>
                  <div class="font-medium text-[#F8FAFC]">${escapeHtml(c.label)}</div>
                  <div class="text-[#94A3B8]">${escapeHtml(c.detail)}</div>
                  ${!c.operational && c.remediationCommand ? `<div class="font-mono text-[11px] text-[#38BDF8] mt-0.5">${escapeHtml(c.remediationCommand)}</div>` : ''}
                </div>
                ${renderStatusText(c.operational ? 'READY' : c.installed ? 'WARN' : 'BLOCKED', c.operational ? 'success' : c.installed ? 'warning' : 'error')}
              </div>
            `,
              )
              .join('')}
          </div>
        </div>
      </section>

      <!-- Validation Gate Summary Cards -->
      <section class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-5">
          <div class="text-xs text-[#94A3B8]">Baseline Integrity</div>
          <div class="mt-2">${renderStatusText(baselineStatus, baselineStatus === 'VERIFIED' ? 'success' : 'warning')}</div>
          <div class="mt-2 text-xs text-[#94A3B8]">Clean detached HEAD + pytest exit 0</div>
        </div>

        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-5">
          <div class="text-xs text-[#94A3B8]">NOP Agent Gate (0.0)</div>
          <div class="mt-2">${renderStatusText(
            nopDone.length > 0 ? `${nopPassed.length}/${nopDone.length} PASSED` : 'Not Run',
            nopDone.length > 0 && nopPassed.length === nopDone.length ? 'success' : nopDone.length > 0 ? 'error' : 'neutral',
          )}</div>
          <div class="mt-2 text-xs font-mono text-[#94A3B8]">Feature FAIL · Regression PASS</div>
        </div>

        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-5">
          <div class="text-xs text-[#94A3B8]">Oracle Agent Gate (1.0)</div>
          <div class="mt-2">${renderStatusText(
            oracleDone.length > 0 ? `${oraclePassed.length}/${oracleDone.length} PASSED` : 'Not Run',
            oracleDone.length > 0 && oraclePassed.length === oracleDone.length ? 'success' : oracleDone.length > 0 ? 'error' : 'neutral',
          )}</div>
          <div class="mt-2 text-xs font-mono text-[#94A3B8]">Feature PASS · Regression PASS</div>
        </div>

        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-5">
          <div class="text-xs text-[#94A3B8]">Certified Collection</div>
          <div class="mt-2 text-2xl font-bold font-mono tabular-nums text-[#38BDF8]">${state.collection?.certifiedCount ?? 0} / ${state.collection?.targetCount ?? 5}</div>
          <div class="mt-2 text-xs font-mono text-[#94A3B8]">${escapeHtml(state.collection?.status ?? 'INCOMPLETE')}</div>
        </div>
      </section>

      <!-- Active / Selected Validation Run 19-Stage Pipeline -->
      ${
        selectedRun
          ? `
            <section class="bg-[#101827] border border-[#253144] rounded-lg p-5 space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[#253144] pb-3">
                <div class="flex flex-wrap items-center gap-3">
                  <h2 class="text-sm font-semibold font-mono text-[#F8FAFC]">${escapeHtml(selectedRun.validationRunId)}</h2>
                  ${renderStatusText(selectedRun.status, valStatusTone(selectedRun.status))}
                  <span class="text-xs font-mono text-[#94A3B8]">Task: ${escapeHtml(selectedRun.currentTaskId ?? '—')} · Stage: ${escapeHtml(selectedRun.currentStage ?? '—')}</span>
                </div>
                <select id="val-run-select" class="px-3 py-1.5 text-xs font-mono rounded bg-[#080E18] border border-[#253144] text-[#F8FAFC]">
                  ${runs
                    .map(
                      (r) =>
                        `<option value="${escapeHtml(r.validationRunId)}" ${r.validationRunId === selectedRun.validationRunId ? 'selected' : ''}>${escapeHtml(r.validationRunId)} (${escapeHtml(r.status)})</option>`,
                    )
                    .join('')}
                </select>
              </div>
              <div class="flex flex-wrap gap-1.5">
                ${VALIDATION_STAGES.map((stage) => {
                  const taskCompleted = selectedRun.currentTaskId
                    ? (selectedRun.completedStagesByTask[selectedRun.currentTaskId] ?? []).includes(stage)
                    : false;
                  const isCurrent = selectedRun.currentStage === stage && selectedRun.status === 'RUNNING';
                  const cls = isCurrent
                    ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                    : taskCompleted
                      ? 'border-[#22C55E]/40 bg-[#080E18] text-[#22C55E]'
                      : 'border-[#253144] bg-[#080E18] text-[#94A3B8]';
                  return `<span class="px-2 py-0.5 rounded border text-[10px] font-mono ${cls}">${escapeHtml(stage)}</span>`;
                }).join('')}
              </div>
              ${
                events.length > 0
                  ? `
                    <div class="max-h-40 overflow-y-auto bg-[#080E18] border border-[#253144] rounded divide-y divide-[#253144]/50 text-xs">
                      ${events
                        .slice(-20)
                        .reverse()
                        .map(
                          (ev) => `
                        <div class="px-3 py-2 flex items-center justify-between gap-3">
                          <div>
                            <span class="font-mono text-[#38BDF8]">${escapeHtml(ev.stage)}</span>
                            <span class="text-[#94A3B8]"> (${escapeHtml(ev.taskId ?? 'run')}) · ${escapeHtml(ev.status)}:</span>
                            <span class="text-[#F8FAFC]">${escapeHtml(ev.message)}</span>
                          </div>
                          <span class="font-mono text-[11px] text-[#94A3B8] shrink-0">${escapeHtml(ev.timestamp.slice(11, 19))}</span>
                        </div>
                      `,
                        )
                        .join('')}
                    </div>
                  `
                  : ''
              }
            </section>
          `
          : ''
      }

      <!-- Task Validation & Trials Matrix -->
      <section class="bg-[#101827] border border-[#253144] rounded-lg overflow-hidden">
        <div class="px-6 py-4 border-b border-[#253144] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-base font-semibold text-[#F8FAFC]">Registered Tasks Validation Status</h2>
            <p class="text-xs text-[#94A3B8] mt-0.5">
              Select a task to inspect Harbor trial logs, JUnit XML case counts, reproducibility, and regression integrity.
            </p>
          </div>
        </div>
        ${
          tasks.length === 0
            ? `<div class="p-6">${renderEmptyState({
                title: 'No Packaged Tasks Registered',
                description: 'Generate tasks in the Generation Workspace to validate them with Harbor 0.25.0 or import external Harbor evidence below.',
              })}</div>`
            : `
              <div class="overflow-x-auto">
                <table class="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr class="border-b border-[#253144] bg-[#131E2E] text-[#94A3B8]">
                      <th class="py-2.5 px-4 font-medium">Task ID</th>
                      <th class="py-2.5 px-4 font-medium">Certification</th>
                      <th class="py-2.5 px-4 font-medium">Provenance</th>
                      <th class="py-2.5 px-4 font-medium">NOP</th>
                      <th class="py-2.5 px-4 font-medium">Oracle</th>
                      <th class="py-2.5 px-4 font-medium">Mutation</th>
                      <th class="py-2.5 px-4 font-medium">Quality Index</th>
                      <th class="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[#253144]/60">
                    ${tasks
                      .map((t) => {
                        const v = t.validation;
                        const m = t.mutation;
                        return `
                          <tr class="hover:bg-[#131E2E]/40">
                            <td class="py-2.5 px-4 font-mono text-[#38BDF8] whitespace-nowrap">${escapeHtml(t.taskId)}</td>
                            <td class="py-2.5 px-4 whitespace-nowrap">${renderStatusText(t.certificationState, valStatusTone(t.certificationState))}</td>
                            <td class="py-2.5 px-4 font-mono text-[#94A3B8] whitespace-nowrap">${escapeHtml(t.validationProvenance ?? v?.provenance ?? 'NOT_RUN')}</td>
                            <td class="py-2.5 px-4 whitespace-nowrap">${renderStatusText(v ? `${v.nopStatus} (${v.nopReward ?? 'N/A'})` : 'NOT_RUN', valStatusTone(v?.nopStatus ?? 'NOT_RUN'))}</td>
                            <td class="py-2.5 px-4 whitespace-nowrap">${renderStatusText(v ? `${v.oracleStatus} (${v.oracleReward ?? 'N/A'})` : 'NOT_RUN', valStatusTone(v?.oracleStatus ?? 'NOT_RUN'))}</td>
                            <td class="py-2.5 px-4 font-mono text-[#F8FAFC] whitespace-nowrap">${
                              m?.mutationScore !== null && m?.mutationScore !== undefined
                                ? `${Math.round(m.mutationScore * 100)}%`
                                : m?.evaluationState ?? 'NOT_RUN'
                            }</td>
                            <td class="py-2.5 px-4 font-mono tabular-nums text-[#F8FAFC] whitespace-nowrap">${t.qualityEvaluation?.qualityIndex ?? 'N/A'}</td>
                            <td class="py-2.5 px-4 text-right whitespace-nowrap space-x-2">
                              <button type="button" data-action="inspect-trials" data-task-id="${escapeHtml(t.taskId)}" class="px-2.5 py-1 rounded border border-[#253144] bg-[#131E2E] text-[#38BDF8] hover:border-[#38BDF8] cursor-pointer">Inspect Trials</button>
                              <button type="button" data-action="validate-single" data-task-id="${escapeHtml(t.taskId)}" class="px-2.5 py-1 rounded border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8] cursor-pointer">Run Check</button>
                            </td>
                          </tr>
                        `;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>
            `
        }
      </section>

      <!-- Trial Inspector Panel -->
      ${
        inspectedDetail
          ? `
            <section class="bg-[#101827] border border-[#253144] rounded-lg p-5 space-y-4">
              <div class="flex items-center justify-between gap-3 border-b border-[#253144] pb-3">
                <h2 class="text-sm font-semibold text-[#F8FAFC]">Trial &amp; JUnit Evidence Inspector: <span class="font-mono text-[#38BDF8]">${escapeHtml(inspectedDetail.task.taskId)}</span></h2>
                <button type="button" data-action="close-trial-inspector" class="text-xs text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer">Close</button>
              </div>
              ${
                inspectedDetail.trials.length === 0
                  ? `<p class="text-xs text-[#94A3B8]">No persisted Harbor trials found for this task yet. Run local Harbor 0.25.0 validation or import a verified ZIP/JSON evidence bundle.</p>`
                  : `
                    <div class="overflow-x-auto border border-[#253144] rounded">
                      <table class="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr class="border-b border-[#253144] bg-[#131E2E] text-[#94A3B8]">
                            <th class="py-2 px-3">Trial ID</th>
                            <th class="py-2 px-3">Agent</th>
                            <th class="py-2 px-3">Provenance</th>
                            <th class="py-2 px-3">Reward</th>
                            <th class="py-2 px-3">Feature JUnit</th>
                            <th class="py-2 px-3">Regression JUnit</th>
                            <th class="py-2 px-3">Classification</th>
                          </tr>
                        </thead>
                        <tbody class="divide-y divide-[#253144]/60 bg-[#080E18]">
                          ${inspectedDetail.trials
                            .map(
                              (tr) => `
                            <tr>
                              <td class="py-2 px-3 font-mono text-[#38BDF8]">${escapeHtml(tr.trialId)}</td>
                              <td class="py-2 px-3 font-mono text-[#F8FAFC]">${escapeHtml(tr.agentType)} #${tr.trialIndex}</td>
                              <td class="py-2 px-3 font-mono text-[#94A3B8]">${escapeHtml(tr.provenance)}</td>
                              <td class="py-2 px-3 font-mono text-[#F8FAFC]">${tr.reward ?? 'null'} (valid=${String(tr.rewardValid)})</td>
                              <td class="py-2 px-3 font-mono text-[#94A3B8]">pass=${tr.featureReport?.passedCount ?? 0} fail=${tr.featureReport?.failedCount ?? 0} err=${tr.featureReport?.errorCount ?? 0}</td>
                              <td class="py-2 px-3 font-mono text-[#94A3B8]">pass=${tr.regressionReport?.passedCount ?? 0} fail=${tr.regressionReport?.failedCount ?? 0} err=${tr.regressionReport?.errorCount ?? 0}</td>
                              <td class="py-2 px-3 font-mono text-[#F8FAFC]">${escapeHtml(tr.rewardClassification)}</td>
                            </tr>
                          `,
                            )
                            .join('')}
                        </tbody>
                      </table>
                    </div>
                  `
              }
            </section>
          `
          : ''
      }

      <!-- External Local Harbor Evidence Import (ZIP & JSON) -->
      <section class="bg-[#101827] border border-[#253144] rounded-lg p-6 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#253144] pb-3">
          <div>
            <h2 class="text-base font-semibold text-[#F8FAFC]">External Harbor Validation Evidence Import (ZIP / JSON)</h2>
            <p class="text-xs text-[#94A3B8] mt-0.5">
              Import validation evidence executed in a local Docker + Harbor 0.25.0 environment. Every import cryptographically verifies <span class="font-mono text-[#F8FAFC]">baselineCommitSha</span>, <span class="font-mono text-[#F8FAFC]">packageSha256</span>, recomputes JUnit rewards, and stamps <span class="font-mono text-[#38BDF8]">IMPORTED</span> provenance.
            </p>
          </div>
          <span class="text-xs font-mono text-[#94A3B8]">Imported Bundles: ${state.importedEvidence.length}</span>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <div class="bg-[#080E18] border border-[#253144] rounded-md p-4 space-y-3">
            <label for="evidence-import-file" class="block font-semibold text-[#F8FAFC]">Option A: Upload Evidence Bundle (.zip or .json)</label>
            <input id="evidence-import-file" type="file" accept=".json,.zip,application/zip,application/json" class="block w-full text-xs text-[#94A3B8] file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-[#253144] file:bg-[#131E2E] file:text-[#F8FAFC] hover:file:border-[#38BDF8] cursor-pointer" />
            <button type="button" data-action="import-file-submit" ${state.busyAction === 'evidence-import' ? 'disabled' : ''} class="px-4 py-2 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 disabled:opacity-50 cursor-pointer">
              ${state.busyAction === 'evidence-import' ? 'Verifying & Importing...' : 'Upload & Verify Bundle'}
            </button>
          </div>

          <div class="bg-[#080E18] border border-[#253144] rounded-md p-4 space-y-3">
            <label for="evidence-import-json" class="block font-semibold text-[#F8FAFC]">Option B: Paste Evidence JSON Manifest</label>
            <textarea id="evidence-import-json" rows="4" placeholder='{"taskId":"...","baselineCommitSha":"...","packageSha256":"...","trials":[...]}' class="w-full p-2.5 font-mono text-[11px] rounded bg-[#101827] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]">${escapeHtml(jsonImportText)}</textarea>
            <button type="button" data-action="import-json-submit" ${state.busyAction === 'evidence-import' ? 'disabled' : ''} class="px-4 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer">
              Verify &amp; Import JSON Manifest
            </button>
          </div>
        </div>

        ${
          state.importedEvidence.length > 0
            ? `
              <div class="overflow-x-auto border border-[#253144] rounded">
                <table class="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr class="border-b border-[#253144] bg-[#131E2E] text-[#94A3B8]">
                      <th class="py-2 px-3">Import ID</th>
                      <th class="py-2 px-3">Task ID</th>
                      <th class="py-2 px-3">Format</th>
                      <th class="py-2 px-3">Trials</th>
                      <th class="py-2 px-3">Imported At</th>
                      <th class="py-2 px-3">Verification Notes</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[#253144]/60 bg-[#080E18]">
                    ${state.importedEvidence
                      .map(
                        (imp) => `
                      <tr>
                        <td class="py-2 px-3 font-mono text-[#38BDF8] whitespace-nowrap">${escapeHtml(imp.importId)}</td>
                        <td class="py-2 px-3 font-mono text-[#F8FAFC] whitespace-nowrap">${escapeHtml(imp.taskId)}</td>
                        <td class="py-2 px-3 font-mono text-[#94A3B8]">${escapeHtml(imp.sourceFormat)}</td>
                        <td class="py-2 px-3 font-mono tabular-nums text-[#F8FAFC]">${imp.trials.length}</td>
                        <td class="py-2 px-3 font-mono text-[#94A3B8] whitespace-nowrap">${escapeHtml(formatIsoShort(imp.importedAt))}</td>
                        <td class="py-2 px-3 text-[#94A3B8]">${escapeHtml(imp.verificationNotes.join(' '))}</td>
                      </tr>
                    `,
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            `
            : ''
        }
      </section>
    </div>
  `;
}

export function attachValidationHandlers(root: HTMLElement, store: AppStore, refreshAll: () => Promise<void>): void {
  root.querySelector('[data-action="check-harbor-compat"]')?.addEventListener('click', async () => {
    store.setState({ busyAction: 'harbor-compat' });
    try {
      const report = await apiClient.checkHarborCompatibility();
      store.setState({ harborCompatibility: report, busyAction: null });
      store.notify(
        report.overallCompatible ? 'success' : 'warning',
        report.overallCompatible
          ? `Harbor ${report.installedVersion} CLI compatibility verified.`
          : `Harbor compatibility check: ${report.blockers[0] ?? 'CLI not installed'}`,
      );
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'Harbor compatibility probe failed.');
    }
  });

  root.querySelector('[data-action="check-collection"]')?.addEventListener('click', async () => {
    try {
      const collection = await apiClient.checkCollection();
      store.setState({ collection });
      store.notify(
        collection.status === 'COMPLETE' ? 'success' : 'info',
        `Collection status: ${collection.status} (${collection.certifiedCount}/${collection.targetCount} certified).`,
      );
      await refreshAll();
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Collection verification failed.');
    }
  });

  root.querySelector('[data-action="start-batch-validation"]')?.addEventListener('click', async () => {
    store.setState({ busyAction: 'start-validation' });
    try {
      const run = await apiClient.startValidationRun({});
      store.setState({ busyAction: null, selectedValidationRunId: run.validationRunId });
      store.notify('info', `Started validation run ${run.validationRunId}.`);
      await refreshAll();
      await store.refreshValidationRunDetails(run.validationRunId);
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'Failed to start validation run.');
    }
  });

  root.querySelectorAll<HTMLElement>('[data-action="validate-single"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const taskId = btn.getAttribute('data-task-id');
      if (!taskId) return;
      try {
        const run = await apiClient.startValidationRun({ taskIds: [taskId] });
        store.setState({ selectedValidationRunId: run.validationRunId });
        store.notify('info', `Validation run ${run.validationRunId} started for ${taskId}.`);
        await refreshAll();
        await store.refreshValidationRunDetails(run.validationRunId);
      } catch (err) {
        store.notify('error', err instanceof Error ? err.message : 'Failed to start task validation.');
      }
    });
  });

  root.querySelector('[data-action="cancel-validation"]')?.addEventListener('click', async (e) => {
    const runId = (e.currentTarget as HTMLElement).getAttribute('data-run-id');
    if (!runId) return;
    try {
      await apiClient.cancelValidationRun(runId);
      store.notify('warning', `Cancelled validation run ${runId}.`);
      await refreshAll();
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Failed to cancel validation run.');
    }
  });

  root.querySelector('[data-action="resume-validation"]')?.addEventListener('click', async (e) => {
    const runId = (e.currentTarget as HTMLElement).getAttribute('data-run-id');
    if (!runId) return;
    try {
      const run = await apiClient.resumeValidationRun(runId);
      store.notify('info', `Resumed validation run ${run.validationRunId}.`);
      await refreshAll();
      await store.refreshValidationRunDetails(run.validationRunId);
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Failed to resume validation run.');
    }
  });

  root.querySelector<HTMLSelectElement>('#val-run-select')?.addEventListener('change', async (e) => {
    const runId = (e.currentTarget as HTMLSelectElement).value;
    if (runId) await store.refreshValidationRunDetails(runId);
  });

  root.querySelectorAll<HTMLElement>('[data-action="inspect-trials"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const taskId = btn.getAttribute('data-task-id');
      if (!taskId) return;
      try {
        inspectedDetail = await apiClient.getTaskValidationDetail(taskId);
        store.setState({});
      } catch (err) {
        store.notify('error', err instanceof Error ? err.message : 'Failed to load task validation details.');
      }
    });
  });

  root.querySelector('[data-action="close-trial-inspector"]')?.addEventListener('click', () => {
    inspectedDetail = null;
    store.setState({});
  });

  const jsonArea = root.querySelector<HTMLTextAreaElement>('#evidence-import-json');
  jsonArea?.addEventListener('input', () => {
    jsonImportText = jsonArea.value;
  });

  root.querySelector('[data-action="import-file-submit"]')?.addEventListener('click', async () => {
    const fileInput = root.querySelector<HTMLInputElement>('#evidence-import-file');
    const file = fileInput?.files?.[0];
    if (!file) {
      store.notify('warning', 'Select a .zip or .json Harbor validation bundle first.');
      return;
    }
    store.setState({ busyAction: 'evidence-import' });
    try {
      let res;
      if (file.name.toLowerCase().endsWith('.zip')) {
        const buf = await file.arrayBuffer();
        res = await apiClient.importEvidenceZip(buf);
      } else {
        const text = await file.text();
        res = await apiClient.importEvidenceJson(JSON.parse(text));
      }
      store.setState({ busyAction: null });
      store.notify(
        res.certificationState === 'CERTIFIED' ? 'success' : 'warning',
        `Imported ${res.importRecord.sourceFormat} evidence for ${res.task.taskId} -> ${res.certificationState} (provenance=IMPORTED).`,
      );
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'Evidence bundle import failed.');
    }
  });

  root.querySelector('[data-action="import-json-submit"]')?.addEventListener('click', async () => {
    const raw = (root.querySelector<HTMLTextAreaElement>('#evidence-import-json')?.value ?? '').trim();
    if (!raw) {
      store.notify('warning', 'Paste a JSON evidence manifest before importing.');
      return;
    }
    store.setState({ busyAction: 'evidence-import' });
    try {
      const parsed = JSON.parse(raw);
      const res = await apiClient.importEvidenceJson(parsed);
      jsonImportText = '';
      store.setState({ busyAction: null });
      store.notify(
        res.certificationState === 'CERTIFIED' ? 'success' : 'warning',
        `Imported JSON evidence for ${res.task.taskId} -> ${res.certificationState} (provenance=IMPORTED).`,
      );
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'JSON evidence import failed.');
    }
  });
}
