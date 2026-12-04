import { HARBOR_PINNED_VERSION, QUALITY_POLICY_DEFAULTS } from '../../shared/constants/index.ts';
import { icon } from '../components/Icons.ts';
import {
  escapeHtml,
  formatBytes,
  formatIsoShort,
  renderStatusText,
  type SemanticTone,
} from '../components/UiHelpers.ts';
import { apiClient } from '../services/apiClient.ts';
import type { AppState, AppStore } from '../state/store.ts';

function toolRow(label: string, available: boolean, meets: boolean, detail: string, error: string | null): string {
  const tone: SemanticTone = available && meets ? 'success' : available ? 'warning' : 'error';
  const statusLabel = available && meets ? 'Ready' : available ? 'Below Requirement' : 'Unavailable';
  return `
    <tr class="hover:bg-[#131E2E]/40">
      <td class="py-3 px-4 font-medium text-[#F8FAFC] whitespace-nowrap">${escapeHtml(label)}</td>
      <td class="py-3 px-4 whitespace-nowrap">${renderStatusText(statusLabel, tone)}</td>
      <td class="py-3 px-4 font-mono text-xs text-[#F8FAFC]">${escapeHtml(detail)}</td>
      <td class="py-3 px-4 text-xs text-[#94A3B8]">${escapeHtml(error ?? 'Meets requirement')}</td>
    </tr>
  `;
}

export function renderSettingsPage(state: AppState): string {
  const bundle = state.settingsBundle;
  const settings = bundle?.settings;
  const diag = state.diagnostics;
  const lastTest = bundle?.lastConnectionTest;
  const lastStruct = bundle?.lastStructuredTest;
  const discovered = bundle?.discoveredModels;

  const modelChoices =
    discovered && discovered.models.length > 0
      ? discovered.models.map((m) => ({
          id: m.id,
          label: `${m.id}${m.displayName && m.displayName !== m.id ? ` (${m.displayName})` : ''}`,
        }))
      : (bundle?.availableModels ?? []).map((m) => ({ id: m.id, label: m.label }));

  const ensureModelInList = (selected: string | null | undefined) => {
    if (selected && !modelChoices.some((c) => c.id === selected)) {
      return [{ id: selected, label: selected }, ...modelChoices];
    }
    return modelChoices;
  };

  const primaryList = ensureModelInList(settings?.geminiModel);
  const fallbackList = ensureModelInList(settings?.fallbackGeminiModel);

  return `
    <div class="space-y-8">
      <section class="border-b border-[#253144] pb-5">
        <h1 class="text-2xl font-bold tracking-tight text-[#F8FAFC]">System Settings &amp; Diagnostics</h1>
        <p class="mt-1 text-sm text-[#94A3B8]">
          Server-side Gemini configuration, live model discovery, Phase 3 validation &amp; quality certification policy thresholds, and local runtime readiness diagnostics.
        </p>
      </section>

      <!-- Gemini Configuration & Phase 3 Policy Settings -->
      <section class="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <form id="settings-form" class="xl:col-span-7 bg-[#101827] border border-[#253144] rounded-lg p-6 space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-4 border-b border-[#253144] pb-4">
            <div>
              <h2 class="text-base font-semibold text-[#F8FAFC]">Gemini, Validation &amp; Quality Policy Settings</h2>
              <p class="text-xs text-[#94A3B8] mt-0.5">
                Persisted to <span class="font-mono">workspace/config/settings.json</span>. API keys stay strictly server-side.
              </p>
            </div>
            ${renderStatusText(
              bundle?.geminiConfigured ? 'GEMINI_API_KEY Present' : 'GEMINI_API_KEY Missing',
              bundle?.geminiConfigured ? 'success' : 'warning',
            )}
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label for="set-gemini-model" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Primary Gemini Model</label>
              <select id="set-gemini-model" class="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]">
                ${primaryList
                  .map(
                    (m) =>
                      `<option value="${escapeHtml(m.id)}" ${settings?.geminiModel === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`,
                  )
                  .join('')}
              </select>
            </div>

            <div>
              <label for="set-fallback-model" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Fallback Model (Optional)</label>
              <select id="set-fallback-model" class="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]">
                <option value="">None (Strict Primary Model)</option>
                ${fallbackList
                  .map(
                    (m) =>
                      `<option value="${escapeHtml(m.id)}" ${settings?.fallbackGeminiModel === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`,
                  )
                  .join('')}
              </select>
            </div>

            <div>
              <label for="set-req-budget" class="block text-xs font-medium text-[#94A3B8] mb-1.5">API Request Budget</label>
              <input id="set-req-budget" type="number" min="1" max="5000" value="${settings?.apiRequestBudget ?? 100}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
            </div>

            <div>
              <label for="set-token-budget" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Token Budget</label>
              <input id="set-token-budget" type="number" min="1000" max="50000000" step="1000" value="${settings?.tokenBudget ?? 500000}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
            </div>

            <div>
              <label for="set-timeout" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Gemini Timeout (ms)</label>
              <input id="set-timeout" type="number" min="1000" max="120000" step="1000" value="${settings?.requestTimeoutMs ?? 30000}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
            </div>

            <div>
              <label for="set-retries" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Max Transient Retries</label>
              <input id="set-retries" type="number" min="0" max="5" value="${settings?.maxRetries ?? 2}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
            </div>

            <div>
              <label for="set-concurrency" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Max Concurrent Gemini Requests</label>
              <input id="set-concurrency" type="number" min="1" max="6" value="${settings?.maxConcurrentGeminiRequests ?? 2}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
            </div>

            <div>
              <label for="set-mutation-budget" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Mutation Budget (Mutants / Task)</label>
              <input id="set-mutation-budget" type="number" min="3" max="20" value="${settings?.mutationBudget ?? QUALITY_POLICY_DEFAULTS.mutationBudget}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
            </div>

            <div>
              <label for="set-mutation-threshold" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Mutation Score Threshold (0–1)</label>
              <input id="set-mutation-threshold" type="number" min="0" max="1" step="0.05" value="${settings?.mutationScoreThreshold ?? QUALITY_POLICY_DEFAULTS.mutationScoreThreshold}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
            </div>

            <div>
              <label for="set-quality-threshold" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Quality Index Threshold (0–100)</label>
              <input id="set-quality-threshold" type="number" min="50" max="100" step="1" value="${settings?.qualityThreshold ?? QUALITY_POLICY_DEFAULTS.qualityThreshold}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
            </div>

            <div>
              <label for="set-repro-count" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Reproducibility Trials / Mode</label>
              <input id="set-repro-count" type="number" min="1" max="5" value="${settings?.reproducibilityCount ?? QUALITY_POLICY_DEFAULTS.reproducibilityTrials}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
            </div>

            <div>
              <label for="set-repair-budget" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Phase 3 Repair Budget</label>
              <input id="set-repair-budget" type="number" min="0" max="5" value="${settings?.repairBudget ?? QUALITY_POLICY_DEFAULTS.repairBudget}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
            </div>

            <div>
              <label for="set-val-timeout" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Validation Trial Timeout (ms)</label>
              <input id="set-val-timeout" type="number" min="30000" max="1200000" step="10000" value="${settings?.validationTimeoutMs ?? QUALITY_POLICY_DEFAULTS.validationTimeoutMs}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
            </div>

            <div>
              <label for="set-harbor-build-timeout" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Harbor Build Timeout (ms)</label>
              <input id="set-harbor-build-timeout" type="number" min="60000" max="1800000" step="10000" value="${settings?.harborBuildTimeoutMs ?? QUALITY_POLICY_DEFAULTS.harborBuildTimeoutMs}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
            </div>

            <div>
              <label for="set-val-concurrency" class="block text-xs font-medium text-[#94A3B8] mb-1.5">Validation Concurrency</label>
              <input id="set-val-concurrency" type="number" min="1" max="4" value="${settings?.maxValidationConcurrency ?? QUALITY_POLICY_DEFAULTS.maxValidationConcurrency}" class="w-full px-3 py-2 text-sm font-mono rounded-md bg-[#080E18] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]" />
            </div>

            <div class="flex items-center gap-2.5 pt-6">
              <input id="set-alt-impl" type="checkbox" ${settings?.allowAlternativeImplementationCheck ?? true ? 'checked' : ''} class="w-4 h-4 rounded border-[#253144] bg-[#080E18]" />
              <label for="set-alt-impl" class="text-xs font-medium text-[#F8FAFC]">Enable Alternative Implementation Cross-Check</label>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#253144]">
            <button type="button" data-action="reset-settings" class="px-3.5 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#F59E0B]/60 cursor-pointer whitespace-nowrap">
              Reset to Defaults
            </button>
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" data-action="discover-models" ${state.busyAction === 'discover-models' ? 'disabled' : ''} class="px-3 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 disabled:opacity-50 cursor-pointer whitespace-nowrap">
                ${state.busyAction === 'discover-models' ? 'Discovering...' : 'Discover Models'}
              </button>
              <button type="button" data-action="test-gemini" ${state.busyAction === 'gemini-test' ? 'disabled' : ''} class="px-3 py-2 text-xs font-semibold rounded-md bg-[#6366F1] text-[#F8FAFC] hover:bg-[#6366F1]/90 disabled:opacity-50 cursor-pointer whitespace-nowrap">
                ${state.busyAction === 'gemini-test' ? 'Testing...' : 'Test Text Probe'}
              </button>
              <button type="button" data-action="test-gemini-structured" ${state.busyAction === 'gemini-structured' ? 'disabled' : ''} class="px-3 py-2 text-xs font-semibold rounded-md bg-[#22C55E] text-[#080E18] hover:bg-[#22C55E]/90 disabled:opacity-50 cursor-pointer whitespace-nowrap">
                ${state.busyAction === 'gemini-structured' ? 'Probing...' : 'Test Structured JSON'}
              </button>
              <button type="submit" class="px-4 py-2 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 cursor-pointer whitespace-nowrap">
                Save Settings
              </button>
            </div>
          </div>
        </form>

        <!-- Usage & Probe Diagnostics -->
        <div class="xl:col-span-5 bg-[#101827] border border-[#253144] rounded-lg p-6 space-y-5">
          <h2 class="text-base font-semibold text-[#F8FAFC]">Connectivity, Probes &amp; Policy Summary</h2>
          <dl class="divide-y divide-[#253144] text-xs">
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Text Connectivity Probe</dt>
              <dd>${
                lastTest
                  ? renderStatusText(
                      lastTest.status === 'PASSED'
                        ? `PASSED (${lastTest.latencyMs} ms, ${lastTest.actualModel ?? lastTest.model})`
                        : `FAILED (${lastTest.errorCode ?? 'ERROR'})`,
                      lastTest.status === 'PASSED' ? 'success' : 'error',
                    )
                  : renderStatusText('Not Tested', 'neutral')
              }</dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Structured JSON Probe (Ajv)</dt>
              <dd>${
                lastStruct
                  ? renderStatusText(
                      lastStruct.status === 'PASSED'
                        ? `PASSED (Ajv=${lastStruct.ajvValidated}, ${lastStruct.latencyMs} ms)`
                        : `FAILED (${lastStruct.errorCode ?? 'ERROR'})`,
                      lastStruct.status === 'PASSED' ? 'success' : 'error',
                    )
                  : renderStatusText('Not Tested', 'neutral')
              }</dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Requests Consumed</dt>
              <dd class="font-mono tabular-nums text-[#F8FAFC]">${bundle?.usage.requestsUsed ?? 0} / ${bundle?.usage.requestBudget ?? 100}</dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Tokens Consumed</dt>
              <dd class="font-mono tabular-nums text-[#F8FAFC]">${bundle?.usage.totalTokensUsed ?? 0} / ${bundle?.usage.tokenBudget ?? 500000}</dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Quality Weights (N/M/T/R/D)</dt>
              <dd class="font-mono text-[#38BDF8]">20% / 25% / 25% / 20% / 10%</dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Manual Gate Override</dt>
              <dd>${renderStatusText('Strictly Prohibited (15 Mandatory Gates)', 'neutral')}</dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Approved Repository</dt>
              <dd class="font-mono text-[#38BDF8]">${escapeHtml(settings?.approvedRepositoryUrl ?? 'https://github.com/pallets/click')}</dd>
            </div>
            <div class="py-3 flex items-center justify-between gap-4">
              <dt class="text-[#94A3B8]">Workspace Path</dt>
              <dd class="font-mono text-[#F8FAFC] truncate max-w-[230px]" title="${escapeHtml(diag?.workspacePath ?? settings?.workspacePath ?? '')}">${escapeHtml(diag?.workspacePath ?? settings?.workspacePath ?? './workspace')}</dd>
            </div>
          </dl>
        </div>
      </section>

      <!-- Discovered Gemini Models Inventory -->
      <section class="bg-[#101827] border border-[#253144] rounded-lg overflow-hidden">
        <div class="px-6 py-4 border-b border-[#253144] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 class="text-base font-semibold text-[#F8FAFC]">Discovered Gemini Models</h2>
            <p class="text-xs text-[#94A3B8] mt-0.5">
              ${
                discovered
                  ? `Source: <span class="font-mono text-[#F8FAFC]">${escapeHtml(discovered.source)}</span> · ${discovered.models.length} model(s) · Updated ${escapeHtml(formatIsoShort(discovered.discoveredAt))}`
                  : 'Click "Discover Models" to query live accessible models via ai.models.list().'
              }
            </p>
          </div>
        </div>
        ${
          discovered && discovered.models.length > 0
            ? `
              <div class="overflow-x-auto max-h-72">
                <table class="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr class="border-b border-[#253144] bg-[#131E2E] text-[#94A3B8]">
                      <th class="py-2 px-4 font-medium">Model ID</th>
                      <th class="py-2 px-4 font-medium">Display Name</th>
                      <th class="py-2 px-4 font-medium">Metadata Source</th>
                      <th class="py-2 px-4 font-medium">Live Access</th>
                      <th class="py-2 px-4 font-medium">Last Error</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[#253144]/60">
                    ${discovered.models
                      .slice(0, 30)
                      .map(
                        (m) => `
                      <tr>
                        <td class="py-2 px-4 font-mono text-[#38BDF8] whitespace-nowrap">${escapeHtml(m.id)}</td>
                        <td class="py-2 px-4 text-[#F8FAFC] whitespace-nowrap">${escapeHtml(m.displayName)}</td>
                        <td class="py-2 px-4 font-mono text-[#94A3B8] whitespace-nowrap">${m.metadataAvailable ? 'LIVE_MODELS_API' : 'STATIC_CATALOG'}</td>
                        <td class="py-2 px-4 whitespace-nowrap">${renderStatusText(
                          m.liveAccessStatus,
                          m.liveAccessStatus === 'ACCESSIBLE' ? 'success' : m.liveAccessStatus === 'FAILED' ? 'error' : 'neutral',
                        )}</td>
                        <td class="py-2 px-4 font-mono text-[#94A3B8]">${escapeHtml(m.lastErrorCode ?? '—')}</td>
                      </tr>
                    `,
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            `
            : `<div class="p-6 text-xs text-[#94A3B8]">No live model discovery snapshot recorded yet.</div>`
        }
      </section>

      <!-- Environment Diagnostics Matrix -->
      <section class="bg-[#101827] border border-[#253144] rounded-lg overflow-hidden">
        <div class="px-6 py-4 border-b border-[#253144] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 class="text-base font-semibold text-[#F8FAFC]">Environment Readiness Diagnostics</h2>
            <p class="text-xs text-[#94A3B8] mt-0.5">
              Last checked: <span class="font-mono">${escapeHtml(formatIsoShort(diag?.checkedAt))}</span> · Runtime: <span class="font-mono">${escapeHtml(diag?.runtimeEnvironment ?? 'UNKNOWN')}</span> · Overall Ready: <span class="font-mono text-[#F8FAFC]">${diag?.overallReady ? 'YES' : 'NO'}</span>
            </p>
          </div>
          <button type="button" data-action="run-diagnostics" class="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 cursor-pointer whitespace-nowrap">
            ${icon('refresh', 14)} <span>Run Readiness Check</span>
          </button>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="border-b border-[#253144] bg-[#131E2E] text-[#94A3B8]">
                <th class="py-2.5 px-4 font-medium">Component</th>
                <th class="py-2.5 px-4 font-medium">Status</th>
                <th class="py-2.5 px-4 font-medium">Detected Version / Detail</th>
                <th class="py-2.5 px-4 font-medium">Requirement Note</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#253144]/60">
              ${
                diag
                  ? [
                      toolRow('Node.js Runtime', true, true, `${diag.nodeVersion} (${diag.platform})`, null),
                      toolRow('Git CLI', diag.git.available, diag.git.meetsRequirement, diag.git.version ?? 'Not found', diag.git.error),
                      toolRow('Python (3.12+ target)', diag.python.available, diag.python.meetsRequirement, diag.python.version ?? 'Not found', diag.python.error),
                      ...(diag.pip ? [toolRow('pip Package Manager', diag.pip.available, diag.pip.meetsRequirement, diag.pip.version ?? 'Not found', diag.pip.error)] : []),
                      toolRow('pytest Runner', diag.pytest.available, diag.pytest.meetsRequirement, diag.pytest.version ?? 'Not found', diag.pytest.error),
                      ...(diag.repoDeps ? [toolRow('Click Editable Dependencies', diag.repoDeps.available, diag.repoDeps.meetsRequirement, diag.repoDeps.version ?? 'Not checked', diag.repoDeps.error)] : []),
                      toolRow('Docker CLI & Daemon', diag.docker.available, diag.docker.meetsRequirement, diag.docker.available ? `${diag.docker.version ?? ''} (daemon=${diag.docker.daemonConnected})` : 'Not found', diag.docker.error),
                      toolRow(`Harbor (${HARBOR_PINNED_VERSION})`, diag.harbor.available, diag.harbor.meetsRequirement, diag.harbor.version ?? 'Not found', diag.harbor.error),
                      ...(diag.diskSpace
                        ? [
                            toolRow(
                              'Workspace Disk Space',
                              diag.diskSpace.available,
                              diag.diskSpace.meetsRequirement,
                              `${formatBytes(diag.diskSpace.freeBytes)} free`,
                              diag.diskSpace.error ?? `Minimum ${formatBytes(diag.diskSpace.requiredBytes)}`,
                            ),
                          ]
                        : []),
                    ].join('')
                  : `<tr><td colspan="4" class="p-6 text-center text-[#94A3B8]">Loading diagnostics...</td></tr>`
              }
            </tbody>
          </table>
        </div>

        ${
          diag?.checks && diag.checks.some((c) => !c.operational && c.remediationCommand)
            ? `
              <div class="p-5 border-t border-[#253144] bg-[#080E18] space-y-2">
                <div class="text-xs font-semibold text-[#F59E0B]">Actionable Remediation Commands for Full Local Harbor 0.25.0 Execution</div>
                <div class="space-y-1.5 text-xs">
                  ${diag.checks
                    .filter((c) => !c.operational && c.remediationCommand)
                    .map(
                      (c) => `
                    <div class="flex flex-wrap items-center justify-between gap-2 border border-[#253144] rounded px-3 py-2 bg-[#101827]">
                      <span class="text-[#94A3B8]">${escapeHtml(c.label)}: <span class="text-[#F8FAFC]">${escapeHtml(c.detail)}</span></span>
                      <code class="font-mono text-[#38BDF8]">${escapeHtml(c.remediationCommand)}</code>
                    </div>
                  `,
                    )
                    .join('')}
                </div>
              </div>
            `
            : ''
        }
      </section>
    </div>
  `;
}

export function attachSettingsHandlers(root: HTMLElement, store: AppStore, refreshAll: () => Promise<void>): void {
  const form = root.querySelector<HTMLFormElement>('#settings-form');
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fallbackRaw = root.querySelector<HTMLSelectElement>('#set-fallback-model')?.value ?? '';
    const payload = {
      geminiModel: root.querySelector<HTMLSelectElement>('#set-gemini-model')?.value,
      fallbackGeminiModel: fallbackRaw ? fallbackRaw : null,
      maxConcurrentGeminiRequests: Number(root.querySelector<HTMLInputElement>('#set-concurrency')?.value),
      apiRequestBudget: Number(root.querySelector<HTMLInputElement>('#set-req-budget')?.value),
      tokenBudget: Number(root.querySelector<HTMLInputElement>('#set-token-budget')?.value),
      requestTimeoutMs: Number(root.querySelector<HTMLInputElement>('#set-timeout')?.value),
      maxRetries: Number(root.querySelector<HTMLInputElement>('#set-retries')?.value),
      mutationBudget: Number(root.querySelector<HTMLInputElement>('#set-mutation-budget')?.value),
      mutationScoreThreshold: Number(root.querySelector<HTMLInputElement>('#set-mutation-threshold')?.value),
      qualityThreshold: Number(root.querySelector<HTMLInputElement>('#set-quality-threshold')?.value),
      reproducibilityCount: Number(root.querySelector<HTMLInputElement>('#set-repro-count')?.value),
      repairBudget: Number(root.querySelector<HTMLInputElement>('#set-repair-budget')?.value),
      validationTimeoutMs: Number(root.querySelector<HTMLInputElement>('#set-val-timeout')?.value),
      harborBuildTimeoutMs: Number(root.querySelector<HTMLInputElement>('#set-harbor-build-timeout')?.value),
      maxValidationConcurrency: Number(root.querySelector<HTMLInputElement>('#set-val-concurrency')?.value),
      allowAlternativeImplementationCheck: Boolean(root.querySelector<HTMLInputElement>('#set-alt-impl')?.checked),
    };
    try {
      await apiClient.updateSettings(payload);
      store.notify('success', 'System & Phase 3 policy settings updated.');
      await refreshAll();
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Failed to save settings.');
    }
  });

  root.querySelector('[data-action="reset-settings"]')?.addEventListener('click', async () => {
    try {
      await apiClient.resetSettings();
      store.notify('info', 'Settings reset to factory defaults.');
      await refreshAll();
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Failed to reset settings.');
    }
  });

  root.querySelector('[data-action="discover-models"]')?.addEventListener('click', async () => {
    store.setState({ busyAction: 'discover-models' });
    try {
      const res = await apiClient.discoverGeminiModels(true);
      store.setState({ busyAction: null });
      store.notify('info', `Discovered ${res.models.length} model(s) via ${res.source}.`);
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'Model discovery failed.');
    }
  });

  root.querySelector('[data-action="test-gemini"]')?.addEventListener('click', async () => {
    const model = root.querySelector<HTMLSelectElement>('#set-gemini-model')?.value;
    store.setState({ busyAction: 'gemini-test' });
    try {
      const result = await apiClient.testGemini(model);
      store.setState({ busyAction: null });
      store.notify(result.status === 'PASSED' ? 'success' : 'error', result.message);
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'Gemini text probe failed.');
    }
  });

  root.querySelector('[data-action="test-gemini-structured"]')?.addEventListener('click', async () => {
    const model = root.querySelector<HTMLSelectElement>('#set-gemini-model')?.value;
    store.setState({ busyAction: 'gemini-structured' });
    try {
      const result = await apiClient.testGeminiStructured(model);
      store.setState({ busyAction: null });
      store.notify(result.status === 'PASSED' ? 'success' : 'error', result.message);
      await refreshAll();
    } catch (err) {
      store.setState({ busyAction: null });
      store.notify('error', err instanceof Error ? err.message : 'Structured JSON probe failed.');
    }
  });

  root.querySelector('[data-action="run-diagnostics"]')?.addEventListener('click', async () => {
    try {
      const diagnostics = await apiClient.getDiagnostics(true);
      store.setState({ diagnostics });
      store.notify('success', 'Environment diagnostics refreshed.');
      await refreshAll();
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Failed to run diagnostics.');
    }
  });
}
