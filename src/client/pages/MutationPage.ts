import { MUTATION_OPERATORS, QUALITY_POLICY_DEFAULTS } from '../../shared/constants/index.ts';
import type { MutantOperatorId, MutationExecutionRecord, MutationResult } from '../../shared/types/index.ts';
import { icon } from '../components/Icons.ts';
import { escapeHtml, formatIsoShort, renderEmptyState, renderStatusText, type SemanticTone } from '../components/UiHelpers.ts';
import { apiClient } from '../services/apiClient.ts';
import type { AppState, AppStore } from '../state/store.ts';

let selectedMutTaskId: string | null = null;
let selectedOperatorFilter: MutantOperatorId | 'ALL' = 'ALL';
let selectedMutantId: string | null = null;

function outcomeTone(outcome: MutationExecutionRecord['outcome']): SemanticTone {
  switch (outcome) {
    case 'KILLED':
      return 'success';
    case 'SURVIVED':
    case 'TIMEOUT':
      return 'error';
    case 'INVALID':
    case 'UNRESOLVED':
      return 'warning';
    default:
      return 'neutral';
  }
}

export function renderMutationPage(state: AppState): string {
  const tasks = state.tasks;
  const activeTask = tasks.find((t) => t.taskId === selectedMutTaskId) ?? tasks[0] ?? null;
  const report: MutationResult | null = activeTask?.mutation ?? null;
  const threshold = state.settingsBundle?.settings.mutationScoreThreshold ?? QUALITY_POLICY_DEFAULTS.mutationScoreThreshold;
  const budget = state.settingsBundle?.settings.mutationBudget ?? QUALITY_POLICY_DEFAULTS.mutationBudget;
  const dockerReady = Boolean(state.diagnostics?.docker.meetsRequirement && state.diagnostics?.localExecutionAllowed);

  const allMutants = report?.mutants ?? [];
  const filteredMutants =
    selectedOperatorFilter === 'ALL'
      ? allMutants
      : allMutants.filter((m) => m.operator === selectedOperatorFilter);

  const inspectedMutant =
    filteredMutants.find((m) => m.mutantId === selectedMutantId) ?? filteredMutants[0] ?? null;

  return `
    <div class="space-y-6">
      <section class="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#253144] pb-5">
        <div>
          <h1 class="text-2xl font-bold tracking-tight text-[#F8FAFC]">Mutation Laboratory</h1>
          <p class="mt-1 text-sm text-[#94A3B8]">
            Pure Python <span class="font-mono text-[#F8FAFC]">ast</span> mutant construction across 9 semantic operators on <span class="font-mono text-[#F8FAFC]">reference.patch</span> diff lines, with isolated <span class="font-mono text-[#F8FAFC]">--network=none</span> Docker execution.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2 shrink-0">
          ${
            tasks.length > 0
              ? `
                <select id="mutation-task-select" class="px-3 py-2 text-xs font-mono rounded-md bg-[#101827] border border-[#253144] text-[#F8FAFC]">
                  ${tasks
                    .map(
                      (t) =>
                        `<option value="${escapeHtml(t.taskId)}" ${t.taskId === activeTask?.taskId ? 'selected' : ''}>${escapeHtml(t.taskId)}</option>`,
                    )
                    .join('')}
                </select>
                <button type="button" data-action="construct-mutants" data-task-id="${escapeHtml(activeTask?.taskId ?? '')}" ${state.busyAction === 'mutation-construct' ? 'disabled' : ''} class="px-3.5 py-2 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 disabled:opacity-50 cursor-pointer whitespace-nowrap">
                  ${state.busyAction === 'mutation-construct' ? 'Constructing AST...' : 'Construct AST Mutants'}
                </button>
                <button type="button" data-action="run-mutation-docker" data-task-id="${escapeHtml(activeTask?.taskId ?? '')}" ${state.busyAction === 'mutation-docker' ? 'disabled' : ''} class="px-3.5 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 disabled:opacity-50 cursor-pointer whitespace-nowrap">
                  ${state.busyAction === 'mutation-docker' ? 'Executing...' : dockerReady ? 'Execute in Docker' : 'Run (Docker Required)'}
                </button>
                ${
                  report
                    ? `<button type="button" data-action="export-mutation-json" class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 cursor-pointer whitespace-nowrap">${icon('download', 13)} <span>Export JSON</span></button>`
                    : ''
                }
              `
              : ''
          }
        </div>
      </section>

      <!-- Honest Evaluation State / Docker Policy Banner -->
      ${
        report?.evaluationState === 'NOT_EVALUABLE'
          ? `
            <section class="bg-[#101827] border border-[#EF4444]/60 rounded-lg p-4 text-xs text-[#EF4444]">
              <span class="font-semibold">NOT_EVALUABLE:</span> Killed + Surviving denominator is 0. Tasks with zero valid evaluable mutants cannot pass certification.
            </section>
          `
          : report?.evaluationState === 'CONSTRUCTED_ONLY' || (!dockerReady && tasks.length > 0)
            ? `
              <section class="bg-[#101827] border border-[#F59E0B]/50 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div class="text-[#F59E0B]">
                  <span class="font-semibold">Static AST Construction Active · Docker Execution Local-Only:</span> Python AST mutant generation (<span class="font-mono">scripts/mutate_python.py</span>) runs safely without executing untrusted code. Running mutants against <span class="font-mono">test_feature.py</span> requires a local Docker daemon (<span class="font-mono">npm run mutation:run -- --task ${escapeHtml(activeTask?.taskId ?? '<taskId>')}</span>) or importing local evidence.
                </div>
                <span class="font-mono text-[#94A3B8] shrink-0">Budget: ${budget}/task · Gate: &ge; ${(threshold * 100).toFixed(0)}%</span>
              </section>
            `
            : ''
      }

      <!-- 6 Mutant Metrics Tiles -->
      <section class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-4">
          <div class="text-xs text-[#94A3B8]">Generated Mutants</div>
          <div class="mt-2 text-2xl font-mono font-bold tabular-nums text-[#F8FAFC]">${report?.generatedMutants ?? 0}</div>
          <div class="mt-1 text-[11px] font-mono text-[#94A3B8]">${escapeHtml(report?.evaluationState ?? 'NOT_RUN')}</div>
        </div>
        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-4">
          <div class="text-xs text-[#94A3B8]">Killed Mutants</div>
          <div class="mt-2 text-2xl font-mono font-bold tabular-nums text-[#22C55E]">${report?.killedMutants ?? 0}</div>
          <div class="mt-1 text-[11px] text-[#94A3B8]">Caught by test_feature.py</div>
        </div>
        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-4">
          <div class="text-xs text-[#94A3B8]">Surviving Mutants</div>
          <div class="mt-2 text-2xl font-mono font-bold tabular-nums text-[#EF4444]">${report?.survivingMutants ?? 0}</div>
          <div class="mt-1 text-[11px] text-[#94A3B8]">Missed by feature suite</div>
        </div>
        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-4">
          <div class="text-xs text-[#94A3B8]">Invalid Mutants</div>
          <div class="mt-2 text-2xl font-mono font-bold tabular-nums text-[#F59E0B]">${report?.invalidMutants ?? 0}</div>
          <div class="mt-1 text-[11px] text-[#94A3B8]">Excluded from denominator</div>
        </div>
        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-4">
          <div class="text-xs text-[#94A3B8]">Unresolved / Timeout / Eq</div>
          <div class="mt-2 text-2xl font-mono font-bold tabular-nums text-[#94A3B8]">${(report?.unresolvedMutants ?? 0) + (report?.timeoutMutants ?? 0) + (report?.equivalentMutants ?? 0)}</div>
          <div class="mt-1 text-[11px] text-[#94A3B8]">Unresolved blocks cert</div>
        </div>
        <div class="bg-[#131E2E] border border-[#253144] rounded-lg p-4">
          <div class="text-xs text-[#94A3B8]">Mutation Score</div>
          <div class="mt-2">
            ${
              report?.mutationScore !== null && report?.mutationScore !== undefined
                ? `<span class="text-2xl font-mono font-bold tabular-nums ${report.meetsThreshold ? 'text-[#22C55E]' : 'text-[#EF4444]'}">${Math.round(report.mutationScore * 100)}%</span>`
                : renderStatusText(report?.evaluationState ?? 'Not Run', report?.evaluationState === 'NOT_EVALUABLE' ? 'error' : 'neutral')
            }
          </div>
          <div class="mt-1 text-[11px] font-mono text-[#94A3B8]">Gate: &ge; ${(threshold * 100).toFixed(0)}%${report?.executedAt ? ` · ${escapeHtml(formatIsoShort(report.executedAt).slice(0, 10))}` : ''}</div>
        </div>
      </section>

      <!-- Operator Filters -->
      <section class="bg-[#101827] border border-[#253144] rounded-lg p-5 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-semibold text-[#F8FAFC]">9-Operator AST Mutation Catalog &amp; Filter</h2>
          <span class="text-xs font-mono text-[#94A3B8]">Showing ${filteredMutants.length} of ${allMutants.length} mutant(s)</span>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button type="button" data-mut-op="ALL" class="px-2.5 py-1 text-[11px] font-mono rounded border cursor-pointer ${
            selectedOperatorFilter === 'ALL'
              ? 'border-[#38BDF8] bg-[#131E2E] text-[#38BDF8]'
              : 'border-[#253144] bg-[#080E18] text-[#94A3B8] hover:text-[#F8FAFC]'
          }">ALL (${allMutants.length})</button>
          ${MUTATION_OPERATORS.map((op) => {
            const cnt = allMutants.filter((m) => m.operator === op.id).length;
            return `<button type="button" data-mut-op="${op.id}" title="${escapeHtml(op.description)}" class="px-2.5 py-1 text-[11px] font-mono rounded border cursor-pointer ${
              selectedOperatorFilter === op.id
                ? 'border-[#38BDF8] bg-[#131E2E] text-[#38BDF8]'
                : 'border-[#253144] bg-[#080E18] text-[#94A3B8] hover:text-[#F8FAFC]'
            }">${escapeHtml(op.id)} (${cnt})</button>`;
          }).join('')}
        </div>
      </section>

      <!-- Mutant List + Diff Inspector -->
      ${
        allMutants.length === 0
          ? renderEmptyState({
              title: tasks.length === 0 ? 'No Tasks Registered' : 'No AST Mutants Constructed Yet',
              description:
                tasks.length === 0
                  ? 'Generate or import tasks first, then construct Python AST mutants from solution/reference.patch.'
                  : 'Click "Construct AST Mutants" above to parse edited Python functions in solution/reference.patch and inspect concrete semantic mutations.',
            })
          : `
            <section class="grid grid-cols-1 xl:grid-cols-12 gap-6">
              <div class="xl:col-span-6 bg-[#101827] border border-[#253144] rounded-lg overflow-hidden">
                <div class="px-4 py-3 border-b border-[#253144] bg-[#131E2E] text-xs font-semibold text-[#F8FAFC]">
                  Constructed / Evaluated Mutants (${filteredMutants.length})
                </div>
                <div class="max-h-[440px] overflow-y-auto divide-y divide-[#253144]/60">
                  ${filteredMutants
                    .map(
                      (m) => `
                    <button type="button" data-select-mutant="${escapeHtml(m.mutantId)}" class="w-full text-left px-4 py-3 hover:bg-[#131E2E]/60 cursor-pointer ${
                      inspectedMutant?.mutantId === m.mutantId ? 'bg-[#131E2E]' : ''
                    }">
                      <div class="flex items-center justify-between gap-2 text-xs">
                        <span class="font-mono text-[#38BDF8]">${escapeHtml(m.mutantId)}</span>
                        ${renderStatusText(m.outcome, outcomeTone(m.outcome))}
                      </div>
                      <div class="mt-1 text-xs font-mono text-[#F8FAFC]">${escapeHtml(m.operator)} · ${escapeHtml(m.sourceFile)}:${m.lineStart}</div>
                      <div class="mt-1 text-[11px] text-[#94A3B8] truncate">${escapeHtml(m.originalSnippet)} &rarr; ${escapeHtml(m.mutatedSnippet)}</div>
                    </button>
                  `,
                    )
                    .join('')}
                </div>
              </div>

              <div class="xl:col-span-6 bg-[#101827] border border-[#253144] rounded-lg p-5 space-y-4">
                ${
                  inspectedMutant
                    ? `
                      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#253144] pb-3">
                        <div>
                          <div class="text-xs font-mono text-[#38BDF8]">${escapeHtml(inspectedMutant.mutantId)} · ${escapeHtml(inspectedMutant.operator)}</div>
                          <div class="text-xs text-[#94A3B8] mt-0.5">${escapeHtml(inspectedMutant.sourceFile)}:${inspectedMutant.lineStart}-${inspectedMutant.lineEnd}</div>
                        </div>
                        ${renderStatusText(inspectedMutant.outcome, outcomeTone(inspectedMutant.outcome))}
                      </div>
                      <div class="text-xs space-y-2">
                        <div class="text-[#94A3B8]">Linked Requirements: <span class="font-mono text-[#F8FAFC]">${escapeHtml(inspectedMutant.relatedRequirementIds.join(', ') || 'None')}</span></div>
                        <div class="text-[#94A3B8]">Killing Tests: <span class="font-mono text-[#22C55E]">${escapeHtml(inspectedMutant.killingTests.join(', ') || 'None')}</span></div>
                        ${
                          inspectedMutant.executionError
                            ? `<div class="text-[#F59E0B] bg-[#080E18] border border-[#253144] rounded p-2.5">${escapeHtml(inspectedMutant.executionError)}</div>`
                            : ''
                        }
                        <div class="text-[#94A3B8] font-semibold pt-1">Unified AST Diff Preview</div>
                        <pre class="p-3 bg-[#080E18] border border-[#253144] rounded text-[11px] font-mono text-[#F8FAFC] overflow-x-auto max-h-64 leading-relaxed"><code>${escapeHtml(inspectedMutant.diffPreview)}</code></pre>
                      </div>
                    `
                    : `<div class="text-xs text-[#94A3B8]">Select a mutant row to inspect its AST diff preview.</div>`
                }
              </div>
            </section>

            <!-- Requirement Mutation Coverage & Test-to-Mutant Matrix -->
            <section class="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div class="bg-[#101827] border border-[#253144] rounded-lg p-5 space-y-3">
                <h2 class="text-sm font-semibold text-[#F8FAFC]">Requirement-Level Mutation Coverage</h2>
                ${
                  report?.requirementMutationCoverage && Object.keys(report.requirementMutationCoverage).length > 0
                    ? `
                      <div class="overflow-x-auto border border-[#253144] rounded">
                        <table class="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr class="border-b border-[#253144] bg-[#131E2E] text-[#94A3B8]">
                              <th class="py-2 px-3">Requirement ID</th>
                              <th class="py-2 px-3 text-right">Mutants</th>
                              <th class="py-2 px-3 text-right">Killed</th>
                              <th class="py-2 px-3 text-right">Survived</th>
                              <th class="py-2 px-3 text-right">Kill Ratio</th>
                            </tr>
                          </thead>
                          <tbody class="divide-y divide-[#253144]/60 bg-[#080E18]">
                            ${Object.entries(report.requirementMutationCoverage)
                              .map(
                                ([reqId, cov]) => `
                              <tr>
                                <td class="py-2 px-3 font-mono text-[#38BDF8]">${escapeHtml(reqId)}</td>
                                <td class="py-2 px-3 font-mono tabular-nums text-right text-[#F8FAFC]">${cov.totalMutants}</td>
                                <td class="py-2 px-3 font-mono tabular-nums text-right text-[#22C55E]">${cov.killedMutants}</td>
                                <td class="py-2 px-3 font-mono tabular-nums text-right text-[#EF4444]">${cov.survivingMutants}</td>
                                <td class="py-2 px-3 font-mono tabular-nums text-right text-[#F8FAFC]">${cov.coverageRatio !== null ? `${Math.round(cov.coverageRatio * 100)}%` : 'N/A'}</td>
                              </tr>
                            `,
                              )
                              .join('')}
                          </tbody>
                        </table>
                      </div>
                    `
                    : `<p class="text-xs text-[#94A3B8]">No requirement-to-mutant linkage recorded for this task yet.</p>`
                }
              </div>

              <div class="bg-[#101827] border border-[#253144] rounded-lg p-5 space-y-3">
                <h2 class="text-sm font-semibold text-[#F8FAFC]">Test-to-Mutant Kill Matrix</h2>
                <div class="overflow-x-auto border border-[#253144] rounded max-h-64 overflow-y-auto">
                  <table class="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr class="border-b border-[#253144] bg-[#131E2E] text-[#94A3B8]">
                        <th class="py-2 px-3">Mutant</th>
                        <th class="py-2 px-3">Operator</th>
                        <th class="py-2 px-3">Outcome</th>
                        <th class="py-2 px-3">Killing Tests</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-[#253144]/60 bg-[#080E18]">
                      ${(report?.testToMutantMap ?? [])
                        .map(
                          (row) => `
                        <tr>
                          <td class="py-2 px-3 font-mono text-[#38BDF8] whitespace-nowrap">${escapeHtml(row.mutantId)}</td>
                          <td class="py-2 px-3 font-mono text-[#94A3B8] whitespace-nowrap">${escapeHtml(row.category)}</td>
                          <td class="py-2 px-3 whitespace-nowrap">${renderStatusText(row.outcome ?? 'UNKNOWN', outcomeTone(row.outcome ?? 'UNRESOLVED'))}</td>
                          <td class="py-2 px-3 font-mono text-[#F8FAFC]">${escapeHtml(row.killingTests.join(', ') || '—')}</td>
                        </tr>
                      `,
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          `
      }
    </div>
  `;
}

export function attachMutationHandlers(root: HTMLElement, store: AppStore, refreshAll: () => Promise<void>): void {
  root.querySelector<HTMLSelectElement>('#mutation-task-select')?.addEventListener('change', (e) => {
    selectedMutTaskId = (e.currentTarget as HTMLSelectElement).value;
    selectedMutantId = null;
    store.setState({});
  });

  root.querySelectorAll<HTMLElement>('[data-mut-op]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedOperatorFilter = (btn.getAttribute('data-mut-op') as MutantOperatorId | 'ALL') ?? 'ALL';
      selectedMutantId = null;
      store.setState({});
    });
  });

  root.querySelectorAll<HTMLElement>('[data-select-mutant]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedMutantId = btn.getAttribute('data-select-mutant');
      store.setState({});
    });
  });

  root.querySelector('[data-action="construct-mutants"]')?.addEventListener('click', async (e) => {
    const taskId = (e.currentTarget as HTMLElement).getAttribute('data-task-id');
    if (!taskId) return;
    store.setState({ busyAction: 'mutation-construct' });
    try {
      const res = await apiClient.constructTaskMutants(taskId);
      store.setState({ busyAction: null });
      store.notify('success', `Constructed ${res.constructedCount} Python AST mutant(s) for ${taskId}.`);
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'AST mutant construction failed.');
    }
  });

  root.querySelector('[data-action="run-mutation-docker"]')?.addEventListener('click', async (e) => {
    const taskId = (e.currentTarget as HTMLElement).getAttribute('data-task-id');
    if (!taskId) return;
    store.setState({ busyAction: 'mutation-docker' });
    try {
      const res = await apiClient.runTaskMutation(taskId);
      store.setState({ busyAction: null });
      store.notify(
        res.report.status === 'PASSED' ? 'success' : 'warning',
        `Mutation run finished (${res.report.evaluationState}): score=${res.report.mutationScore !== null ? `${Math.round(res.report.mutationScore * 100)}%` : 'N/A'}.`,
      );
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'Mutation run failed.');
    }
  });

  root.querySelector('[data-action="export-mutation-json"]')?.addEventListener('click', () => {
    const tasks = store.getState().tasks;
    const active = tasks.find((t) => t.taskId === selectedMutTaskId) ?? tasks[0];
    if (!active?.mutation) return;
    const blob = new Blob([JSON.stringify(active.mutation, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${active.taskId}-mutation-report.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  });
}
