import { icon } from '../components/Icons.ts';
import {
  escapeHtml,
  formatBytes,
  formatIsoShort,
  renderStatusText,
} from '../components/UiHelpers.ts';
import { apiClient } from '../services/apiClient.ts';
import type { AppState, AppStore } from '../state/store.ts';

function renderArtifactCard(art: AppState['evidence'][number]): string {
  return `
    <div class="bg-[#101827] border border-[#253144] rounded-lg p-5 flex flex-col justify-between gap-4">
      <div>
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-semibold text-[#F8FAFC]">${escapeHtml(art.label)}</h3>
          ${renderStatusText(art.available ? 'Available' : 'Not Generated', art.available ? 'success' : 'neutral')}
        </div>
        <p class="mt-1.5 text-xs text-[#94A3B8]">${escapeHtml(art.description)}</p>
        ${
          art.available
            ? `
              <dl class="mt-3 pt-3 border-t border-[#253144] space-y-1 text-[11px] font-mono text-[#94A3B8]">
                ${art.generatedAt ? `<div>Updated: ${escapeHtml(formatIsoShort(art.generatedAt))}</div>` : ''}
                ${art.sizeBytes !== null ? `<div>Size: ${formatBytes(art.sizeBytes)}</div>` : ''}
                ${art.sha256 ? `<div class="break-all" title="${escapeHtml(art.sha256)}">SHA-256: ${escapeHtml(art.sha256)}</div>` : ''}
              </dl>
            `
            : `<p class="mt-3 text-xs text-[#F59E0B]">${escapeHtml(art.unavailableReason ?? '')}</p>`
        }
      </div>
      <div class="flex flex-wrap items-center gap-2">
        ${art.formats
          .map((fmt) => {
            if (!art.available) {
              return `<button type="button" disabled class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#131E2E] border border-[#253144] text-[#94A3B8] opacity-50 cursor-not-allowed whitespace-nowrap">Download ${fmt.toUpperCase()}</button>`;
            }
            const href =
              art.downloadUrl ?? `/api/evidence/${encodeURIComponent(art.id)}/download?format=${fmt}`;
            return `<a href="${escapeHtml(href)}" download class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 whitespace-nowrap">${icon('download', 13)} <span>Download ${fmt.toUpperCase()}</span></a>`;
          })
          .join('')}
      </div>
    </div>
  `;
}

export function renderEvidencePage(state: AppState): string {
  const byIds = (ids: string[]): AppState['evidence'] =>
    ids
      .map((id) => state.evidence.find((e) => e.id === id))
      .filter((e): e is AppState['evidence'][number] => Boolean(e));

  const envDiagnostics = byIds(['environment-diagnostics', 'harbor-compatibility', 'activity-log']);
  const repoAnalysis = byIds(['repository-metadata', 'baseline-manifest', 'repository-analysis']);
  const genAndGemini = byIds([
    'gemini-summary',
    'gemini-models',
    'gemini-structured-test',
    'latest-generation-run',
    'latest-diversity-matrix',
    'latest-generation-summary',
    'latest-rejected-candidates',
    'task-packages',
  ]);
  const validationPassports = byIds(['quality-passports', 'collection-manifest', 'technical-summary']);
  const mutationReports = byIds(['mutation-reports']);
  const releaseAndSnapshots = byIds([
    'release-readiness',
    'submission-check',
    'submission-manifest',
    'workspace-snapshot',
  ]);

  return `
    <div class="space-y-8">
      <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#253144] pb-5">
        <div>
          <h1 class="text-2xl font-bold tracking-tight text-[#F8FAFC]">Evidence, Reports &amp; Workspace Snapshots</h1>
          <p class="mt-1 text-sm text-[#94A3B8]">
            Organized exports across diagnostics, repository baselines, synthesis runs, Harbor trials, mutation matrices, release readiness, and portable workspace ZIP snapshots.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2 shrink-0">
          <button type="button" data-action="export-submission-ev" class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 cursor-pointer whitespace-nowrap">
            ${icon('download', 14)} <span>Export Submission Bundle</span>
          </button>
          <button type="button" data-action="go-import" class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 cursor-pointer whitespace-nowrap">
            Import Harbor Bundle
          </button>
          <button type="button" data-action="refresh-evidence" class="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 cursor-pointer whitespace-nowrap">
            ${icon('refresh', 14)} <span>Refresh</span>
          </button>
        </div>
      </section>

      <!-- 1. Environment & Diagnostic Reports -->
      <section class="space-y-4">
        <div class="bg-[#131E2E] border border-[#F59E0B]/40 rounded-md px-4 py-3 text-xs text-[#F59E0B]">
          Diagnostic JSON reports confirm tool availability, Harbor 0.25.0 compatibility, and telemetry only — they are <strong>not</strong> benchmark task validation evidence.
        </div>
        <h2 class="text-base font-semibold text-[#F8FAFC]">1. Environment &amp; Diagnostic Reports</h2>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          ${envDiagnostics.map(renderArtifactCard).join('')}
        </div>
      </section>

      <!-- 2. Repository & AST Analysis Evidence -->
      <section class="space-y-4">
        <h2 class="text-base font-semibold text-[#F8FAFC]">2. Repository &amp; AST Analysis Evidence</h2>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          ${repoAnalysis.map(renderArtifactCard).join('')}
        </div>
      </section>

      <!-- 3. Autonomous Feature Generation & Gemini Runs -->
      <section class="space-y-4">
        <h2 class="text-base font-semibold text-[#F8FAFC]">3. Autonomous Feature Generation &amp; Gemini Runs</h2>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          ${genAndGemini.map(renderArtifactCard).join('')}
        </div>
      </section>

      <!-- 4. Harbor Validation, Quality Passports & Collection -->
      <section class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-semibold text-[#F8FAFC]">4. Harbor Validation, Quality Passports &amp; Collection</h2>
          <span class="text-xs font-mono text-[#94A3B8]">Imported External Bundles: ${state.importedEvidence.length}</span>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          ${validationPassports.map(renderArtifactCard).join('')}
        </div>
      </section>

      <!-- 5. Mutation Laboratory Reports -->
      <section class="space-y-4">
        <h2 class="text-base font-semibold text-[#F8FAFC]">5. Mutation Laboratory Reports</h2>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          ${mutationReports.map(renderArtifactCard).join('')}
        </div>
      </section>

      <!-- 6. Release Readiness, Submission & Portable Workspace Snapshots -->
      <section class="space-y-4">
        <h2 class="text-base font-semibold text-[#F8FAFC]">6. Release Readiness, Submission &amp; Workspace Snapshots</h2>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          ${releaseAndSnapshots.map(renderArtifactCard).join('')}
        </div>

        <div class="bg-[#101827] border border-[#253144] rounded-lg p-5 space-y-4">
          <div>
            <h3 class="text-sm font-semibold text-[#F8FAFC]">Restore Workspace Snapshot (ZIP)</h3>
            <p class="mt-1 text-xs text-[#94A3B8]">
              Safely restore portable workspace <span class="font-mono text-[#F8FAFC]">config/</span>, <span class="font-mono text-[#F8FAFC]">analysis/</span>, <span class="font-mono text-[#F8FAFC]">runs/</span>, <span class="font-mono text-[#F8FAFC]">tasks/</span>, and <span class="font-mono text-[#F8FAFC]">evidence/</span> from a verified snapshot archive. Manifest SHA-256 digests are verified before any file is written.
            </p>
          </div>
          <div class="flex flex-col sm:flex-row sm:items-center gap-3">
            <input
              type="file"
              id="snapshot-file-input"
              accept=".zip,application/zip"
              class="text-xs text-[#94A3B8] file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-[#253144] file:bg-[#131E2E] file:text-[#F8FAFC] file:text-xs file:cursor-pointer"
            />
            <label class="inline-flex items-center gap-2 text-xs text-[#94A3B8] cursor-pointer">
              <input type="checkbox" id="snapshot-force-overwrite" class="rounded border-[#253144] bg-[#131E2E]" />
              <span>Confirm overwrite of existing tasks/runs</span>
            </label>
            <button
              type="button"
              data-action="restore-snapshot"
              class="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-[#131E2E] border border-[#38BDF8]/60 text-[#38BDF8] hover:bg-[#38BDF8]/10 cursor-pointer whitespace-nowrap"
            >
              Restore Snapshot
            </button>
          </div>
        </div>
      </section>
    </div>
  `;
}

export function attachEvidenceHandlers(
  root: HTMLElement,
  store: AppStore,
  refreshAll?: () => Promise<void>,
): void {
  root.querySelector('[data-action="go-import"]')?.addEventListener('click', () => {
    store.navigate('validation');
  });

  root.querySelector('[data-action="refresh-evidence"]')?.addEventListener('click', async () => {
    try {
      const [evidence, importedEvidence] = await Promise.all([
        apiClient.getEvidence(),
        apiClient.listImportedEvidence(),
      ]);
      store.setState({ evidence, importedEvidence });
      store.notify('success', 'Refreshed evidence artifact inventory.');
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Failed to refresh evidence.');
    }
  });

  root.querySelector('[data-action="export-submission-ev"]')?.addEventListener('click', async () => {
    try {
      const res = await apiClient.exportSubmission(false);
      if (refreshAll) await refreshAll();
      store.notify(
        res.manifest.exportStatus === 'COMPLETE_COLLECTION' ? 'success' : 'info',
        `Submission exported (${res.manifest.exportStatus}, ${res.checksumsCount} checksums).`,
      );
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Failed to export submission.');
    }
  });

  root.querySelector('[data-action="restore-snapshot"]')?.addEventListener('click', async () => {
    const fileInput = root.querySelector<HTMLInputElement>('#snapshot-file-input');
    const forceCheckbox = root.querySelector<HTMLInputElement>('#snapshot-force-overwrite');
    const file = fileInput?.files?.[0];
    if (!file) {
      store.notify('warning', 'Select a .zip workspace snapshot file first.');
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      const res = await apiClient.restoreWorkspaceSnapshot(buffer, Boolean(forceCheckbox?.checked));
      if (refreshAll) await refreshAll();
      store.notify(
        'success',
        `Restored ${res.restoredFiles} files from snapshot ${res.snapshotId}.`,
      );
    } catch (err) {
      store.notify('error', err instanceof Error ? err.message : 'Snapshot restore failed.');
    }
  });
}
