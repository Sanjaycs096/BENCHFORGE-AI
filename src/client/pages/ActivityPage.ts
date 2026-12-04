import type { ActivityEvent, ActivitySeverity } from '../../shared/types/index.ts';
import { icon } from '../components/Icons.ts';
import {
  escapeHtml,
  formatIsoShort,
  renderEmptyState,
  renderStatusText,
} from '../components/UiHelpers.ts';
import { apiClient } from '../services/apiClient.ts';
import type { AppState, AppStore } from '../state/store.ts';

let activitySearch = '';
let severityFilter: ActivitySeverity | 'ALL' = 'ALL';
let componentFilter: ActivityEvent['component'] | 'ALL' = 'ALL';
let currentPage = 1;

export function renderActivityPage(state: AppState): string {
  const data = state.activity;
  const items = data?.items ?? [];

  return `
    <div class="space-y-6">
      <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#253144] pb-5">
        <div>
          <h1 class="text-2xl font-bold tracking-tight text-[#F8FAFC]">Agent &amp; System Activity Monitor</h1>
          <p class="mt-1 text-sm text-[#94A3B8]">
            Persisted operational audit trail across repository, Gemini roles, task generation, static validation, and system actions.
          </p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button type="button" data-action="reload-activity" class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 cursor-pointer whitespace-nowrap">
            ${icon('refresh', 14)} <span>Refresh</span>
          </button>
          <a href="/api/evidence/activity-log/download?format=json" download="benchforge-activity-log.json" class="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 whitespace-nowrap">
            ${icon('download', 14)} <span>Export JSON</span>
          </a>
        </div>
      </section>

      <!-- Filters -->
      <section class="flex flex-wrap items-center gap-3">
        <input id="activity-search" type="search" value="${escapeHtml(activitySearch)}" placeholder="Search operation, run ID, message..." class="w-full sm:w-72 px-3 py-2 text-xs rounded-md bg-[#101827] border border-[#253144] text-[#F8FAFC] placeholder-[#94A3B8]/60 focus:outline-none focus:border-[#38BDF8]" />
        <select id="activity-severity" class="px-3 py-2 text-xs rounded-md bg-[#101827] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]">
          <option value="ALL" ${severityFilter === 'ALL' ? 'selected' : ''}>All Severities</option>
          <option value="INFO" ${severityFilter === 'INFO' ? 'selected' : ''}>INFO</option>
          <option value="WARN" ${severityFilter === 'WARN' ? 'selected' : ''}>WARN</option>
          <option value="ERROR" ${severityFilter === 'ERROR' ? 'selected' : ''}>ERROR</option>
        </select>
        <select id="activity-component" class="px-3 py-2 text-xs rounded-md bg-[#101827] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]">
          <option value="ALL" ${componentFilter === 'ALL' ? 'selected' : ''}>All Components</option>
          ${(['SYSTEM', 'CONFIG', 'ENVIRONMENT', 'REPOSITORY', 'ANALYZER', 'GEMINI', 'GENERATION', 'VALIDATION', 'EVIDENCE', 'TASKS'] as const)
            .map(
              (c) => `<option value="${c}" ${componentFilter === c ? 'selected' : ''}>${c}</option>`,
            )
            .join('')}
        </select>
        <span class="text-xs font-mono text-[#94A3B8] ml-auto">Total: ${data?.total ?? 0}</span>
      </section>

      <!-- Events Table -->
      <section class="bg-[#101827] border border-[#253144] rounded-lg overflow-hidden">
        ${
          items.length === 0
            ? `<div class="p-6">${renderEmptyState({
                title: 'No Matching Activity Events',
                description: 'Adjust search or filters, or run repository/generation operations to record new events.',
              })}</div>`
            : `
              <div class="overflow-x-auto">
                <table class="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr class="border-b border-[#253144] bg-[#131E2E] text-[#94A3B8]">
                      <th class="py-2.5 px-3 font-medium">Timestamp</th>
                      <th class="py-2.5 px-3 font-medium">Run ID</th>
                      <th class="py-2.5 px-3 font-medium">Component</th>
                      <th class="py-2.5 px-3 font-medium">Operation</th>
                      <th class="py-2.5 px-3 font-medium">Severity</th>
                      <th class="py-2.5 px-3 font-medium">Status</th>
                      <th class="py-2.5 px-3 font-medium text-right">Duration</th>
                      <th class="py-2.5 px-3 font-medium">Details</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[#253144]/60">
                    ${items
                      .map(
                        (ev) => `
                      <tr class="hover:bg-[#131E2E]/50">
                        <td class="py-2.5 px-3 font-mono text-[#94A3B8] whitespace-nowrap">${escapeHtml(formatIsoShort(ev.timestamp))}</td>
                        <td class="py-2.5 px-3 font-mono text-[#94A3B8] whitespace-nowrap">${escapeHtml(ev.runId)}</td>
                        <td class="py-2.5 px-3 font-mono text-[#F8FAFC] whitespace-nowrap">${escapeHtml(ev.component)}</td>
                        <td class="py-2.5 px-3 font-mono text-[#38BDF8] whitespace-nowrap">${escapeHtml(ev.operation)}</td>
                        <td class="py-2.5 px-3 whitespace-nowrap">${renderStatusText(
                          ev.severity,
                          ev.severity === 'ERROR' ? 'error' : ev.severity === 'WARN' ? 'warning' : 'neutral',
                        )}</td>
                        <td class="py-2.5 px-3 whitespace-nowrap">${renderStatusText(
                          ev.status,
                          ev.status === 'PASSED' ? 'success' : ev.status === 'FAILED' ? 'error' : 'warning',
                        )}</td>
                        <td class="py-2.5 px-3 font-mono tabular-nums text-right text-[#94A3B8] whitespace-nowrap">${
                          ev.durationMs === null
                            ? '—'
                            : ev.durationMs < 1000
                              ? `${ev.durationMs} ms`
                              : ev.durationMs < 60000
                                ? `${(ev.durationMs / 1000).toFixed(2)} s`
                                : `${Math.floor(ev.durationMs / 60000)}m ${Math.round((ev.durationMs % 60000) / 1000)}s`
                        }</td>
                        <td class="py-2.5 px-3 text-[#F8FAFC] max-w-md">
                          <div>${escapeHtml(ev.message)}</div>
                          ${
                            ev.errorMessage
                              ? `<div class="mt-0.5 text-[#EF4444] font-mono">${escapeHtml(ev.errorMessage)}</div>`
                              : ''
                          }
                        </td>
                      </tr>
                    `,
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
              <div class="px-4 py-3 border-t border-[#253144] flex items-center justify-between text-xs text-[#94A3B8]">
                <span class="font-mono">Page ${data?.page ?? 1} of ${data?.totalPages ?? 1}</span>
                <div class="flex items-center gap-2">
                  <button type="button" data-page-nav="prev" ${(data?.page ?? 1) <= 1 ? 'disabled' : ''} class="px-3 py-1 rounded border border-[#253144] bg-[#131E2E] text-[#F8FAFC] disabled:opacity-40 cursor-pointer">Previous</button>
                  <button type="button" data-page-nav="next" ${(data?.page ?? 1) >= (data?.totalPages ?? 1) ? 'disabled' : ''} class="px-3 py-1 rounded border border-[#253144] bg-[#131E2E] text-[#F8FAFC] disabled:opacity-40 cursor-pointer">Next</button>
                </div>
              </div>
            `
        }
      </section>
    </div>
  `;
}

export function attachActivityHandlers(root: HTMLElement, store: AppStore): void {
  const fetchPage = async () => {
    try {
      const activity = await apiClient.getActivity({
        search: activitySearch,
        severity: severityFilter,
        component: componentFilter,
        page: currentPage,
        pageSize: 25,
      });
      store.setState({ activity });
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Failed to load activity.');
    }
  };

  root.querySelector('[data-action="reload-activity"]')?.addEventListener('click', () => {
    void fetchPage();
  });

  const searchInput = root.querySelector<HTMLInputElement>('#activity-search');
  searchInput?.addEventListener('input', () => {
    activitySearch = searchInput.value;
    currentPage = 1;
    void fetchPage();
  });

  const sevSelect = root.querySelector<HTMLSelectElement>('#activity-severity');
  sevSelect?.addEventListener('change', () => {
    severityFilter = sevSelect.value as ActivitySeverity | 'ALL';
    currentPage = 1;
    void fetchPage();
  });

  const compSelect = root.querySelector<HTMLSelectElement>('#activity-component');
  compSelect?.addEventListener('change', () => {
    componentFilter = compSelect.value as ActivityEvent['component'] | 'ALL';
    currentPage = 1;
    void fetchPage();
  });

  root.querySelector('[data-page-nav="prev"]')?.addEventListener('click', () => {
    if (currentPage > 1) {
      currentPage -= 1;
      void fetchPage();
    }
  });

  root.querySelector('[data-page-nav="next"]')?.addEventListener('click', () => {
    const totalPages = store.getState().activity?.totalPages ?? 1;
    if (currentPage < totalPages) {
      currentPage += 1;
      void fetchPage();
    }
  });
}
