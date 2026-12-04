import './styles/main.css';
import { renderAppShell } from './components/Layout.ts';
import { renderSkeletonRows } from './components/UiHelpers.ts';
import { attachActivityHandlers, renderActivityPage } from './pages/ActivityPage.ts';
import { attachEvidenceHandlers, renderEvidencePage } from './pages/EvidencePage.ts';
import { attachGenerationHandlers, renderGenerationPage } from './pages/GenerationPage.ts';
import { attachMutationHandlers, renderMutationPage } from './pages/MutationPage.ts';
import { attachOverviewHandlers, renderOverviewPage } from './pages/OverviewPage.ts';
import { attachRepositoryHandlers, renderRepositoryPage } from './pages/RepositoryPage.ts';
import { attachSettingsHandlers, renderSettingsPage } from './pages/SettingsPage.ts';
import { attachTasksHandlers, renderTasksPage } from './pages/TasksPage.ts';
import { attachValidationHandlers, renderValidationPage } from './pages/ValidationPage.ts';
import { apiClient } from './services/apiClient.ts';
import { AppStore, resolvePageIdFromPath, type AppState } from './state/store.ts';

const rootEl = document.getElementById('app');
if (!rootEl) {
  throw new Error('Root element #app not found.');
}

const store = new AppStore();
let activePollTimer: number | null = null;

async function refreshCoreData(): Promise<void> {
  const [
    health,
    diagnostics,
    settingsBundle,
    baselineRes,
    analysis,
    summary,
    generationRuns,
    tasks,
    activity,
    evidence,
    harborCompatibility,
    validationRuns,
    collection,
    importedEvidence,
    passports,
    releaseReadiness,
  ] = await Promise.all([
    apiClient.getHealth().catch(() => null),
    apiClient.getDiagnostics(false).catch(() => null),
    apiClient.getSettings().catch(() => null),
    apiClient.getRepoBaseline().catch(() => null),
    apiClient.getRepositoryAnalysis().catch(() => null),
    apiClient.getRepositorySummary().catch(() => null),
    apiClient.getGenerationRuns().catch(() => null),
    apiClient.getTasks().catch(() => null),
    apiClient.getActivity({ page: 1, pageSize: 25 }).catch(() => null),
    apiClient.getEvidence().catch(() => []),
    apiClient.getHarborCompatibility(false).catch(() => null),
    apiClient.getValidationRuns().catch(() => null),
    apiClient.getCollection(false).catch(() => null),
    apiClient.listImportedEvidence().catch(() => []),
    apiClient.getPassports().catch(() => []),
    apiClient.getReleaseReadiness(false).catch(() => null),
  ]);

  const currentSelected = store.getState().selectedRunId;
  const resolvedSelected = currentSelected ?? generationRuns?.[0]?.runId ?? null;
  let selectedRunEvents = store.getState().selectedRunEvents;
  let selectedRunDiversity = store.getState().selectedRunDiversity;
  if (resolvedSelected) {
    [selectedRunEvents, selectedRunDiversity] = await Promise.all([
      apiClient.getRunEvents(resolvedSelected, 150).catch(() => []),
      apiClient.getRunDiversity(resolvedSelected).catch(() => null),
    ]);
  }

  const currentValSelected = store.getState().selectedValidationRunId;
  const resolvedValSelected = currentValSelected ?? validationRuns?.[0]?.validationRunId ?? null;
  const selectedValidationEvents = resolvedValSelected
    ? await apiClient.getValidationRunEvents(resolvedValSelected).catch(() => [])
    : store.getState().selectedValidationEvents;

  store.setState({
    ...(health ? { health } : {}),
    ...(diagnostics ? { diagnostics } : {}),
    ...(settingsBundle ? { settingsBundle } : {}),
    ...(baselineRes ? { baseline: baselineRes.manifest } : {}),
    analysis,
    summary,
    ...(generationRuns ? { generationRuns } : {}),
    selectedRunId: resolvedSelected,
    selectedRunEvents,
    selectedRunDiversity,
    ...(tasks ? { tasks } : {}),
    ...(activity ? { activity } : {}),
    evidence,
    ...(harborCompatibility ? { harborCompatibility } : {}),
    ...(validationRuns ? { validationRuns } : {}),
    selectedValidationRunId: resolvedValSelected,
    selectedValidationEvents,
    ...(collection ? { collection } : {}),
    importedEvidence,
    passports,
    ...(releaseReadiness ? { releaseReadiness } : {}),
  });
}

function syncActiveRunPolling(state: AppState): void {
  const hasRunningGen = state.generationRuns.some((r) => r.status === 'RUNNING' || r.status === 'QUEUED');
  const hasRunningVal = state.validationRuns.some((r) => r.status === 'RUNNING' || r.status === 'QUEUED');
  const hasRunning = hasRunningGen || hasRunningVal;

  if (hasRunning && activePollTimer === null) {
    activePollTimer = window.setInterval(async () => {
      const [runs, valRuns] = await Promise.all([
        apiClient.getGenerationRuns().catch(() => null),
        apiClient.getValidationRuns().catch(() => null),
      ]);
      const selId = store.getState().selectedRunId ?? runs?.[0]?.runId ?? null;
      const selValId = store.getState().selectedValidationRunId ?? valRuns?.[0]?.validationRunId ?? null;
      const [tasks, events, diversity, valEvents, settingsBundle, evidence, collection, passports] =
        await Promise.all([
          apiClient.getTasks().catch(() => null),
          selId ? apiClient.getRunEvents(selId, 150).catch(() => []) : Promise.resolve([]),
          selId ? apiClient.getRunDiversity(selId).catch(() => null) : Promise.resolve(null),
          selValId ? apiClient.getValidationRunEvents(selValId).catch(() => []) : Promise.resolve([]),
          apiClient.getSettings().catch(() => null),
          apiClient.getEvidence().catch(() => null),
          apiClient.getCollection(false).catch(() => null),
          apiClient.getPassports().catch(() => null),
        ]);
      store.setState({
        ...(runs ? { generationRuns: runs } : {}),
        ...(valRuns ? { validationRuns: valRuns } : {}),
        selectedRunId: selId,
        selectedRunEvents: events,
        selectedRunDiversity: diversity,
        selectedValidationRunId: selValId,
        selectedValidationEvents: valEvents,
        ...(tasks ? { tasks } : {}),
        ...(settingsBundle ? { settingsBundle } : {}),
        ...(evidence ? { evidence } : {}),
        ...(collection ? { collection } : {}),
        ...(passports ? { passports } : {}),
      });
    }, 2500);
  } else if (!hasRunning && activePollTimer !== null) {
    window.clearInterval(activePollTimer);
    activePollTimer = null;
  }
}

function renderPageBody(state: AppState): string {
  if (state.loadingBootstrap) {
    return `
      <div class="space-y-4">
        <div class="h-8 w-64 rounded bg-[#131E2E] animate-pulse"></div>
        ${renderSkeletonRows(5)}
      </div>
    `;
  }

  switch (state.currentPage) {
    case 'overview':
      return renderOverviewPage(state);
    case 'repository':
      return renderRepositoryPage(state);
    case 'generation':
      return renderGenerationPage(state);
    case 'tasks':
      return renderTasksPage(state);
    case 'validation':
      return renderValidationPage(state);
    case 'mutation':
      return renderMutationPage(state);
    case 'activity':
      return renderActivityPage(state);
    case 'evidence':
      return renderEvidencePage(state);
    case 'settings':
      return renderSettingsPage(state);
  }
}

function attachGlobalShellHandlers(container: HTMLElement): void {
  container.querySelectorAll<HTMLAnchorElement>('[data-route-link]').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const pageId = link.getAttribute('data-route-link') as AppState['currentPage'] | null;
      if (pageId) {
        store.navigate(pageId);
      }
    });
  });

  container.querySelector('#sidebar-collapse-btn')?.addEventListener('click', () => {
    store.setState({ sidebarCollapsed: !store.getState().sidebarCollapsed });
  });

  container.querySelector('#mobile-menu-btn')?.addEventListener('click', () => {
    store.setState({ mobileMenuOpen: !store.getState().mobileMenuOpen });
  });

  container.querySelector('#mobile-backdrop')?.addEventListener('click', () => {
    store.setState({ mobileMenuOpen: false });
  });

  container.querySelectorAll<HTMLElement>('[data-dismiss-toast]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-dismiss-toast');
      if (id) store.dismissToast(id);
    });
  });
}

function render(): void {
  const state = store.getState();
  syncActiveRunPolling(state);
  const bodyHtml = renderPageBody(state);
  rootEl!.innerHTML = renderAppShell(state, bodyHtml);
  attachGlobalShellHandlers(rootEl!);

  if (state.loadingBootstrap) return;

  switch (state.currentPage) {
    case 'overview':
      attachOverviewHandlers(rootEl!, store, refreshCoreData);
      break;
    case 'repository':
      attachRepositoryHandlers(rootEl!, store, refreshCoreData);
      break;
    case 'generation':
      attachGenerationHandlers(rootEl!, store, refreshCoreData);
      break;
    case 'tasks':
      attachTasksHandlers(rootEl!, store, refreshCoreData);
      break;
    case 'validation':
      attachValidationHandlers(rootEl!, store, refreshCoreData);
      break;
    case 'mutation':
      attachMutationHandlers(rootEl!, store, refreshCoreData);
      break;
    case 'activity':
      attachActivityHandlers(rootEl!, store);
      break;
    case 'evidence':
      attachEvidenceHandlers(rootEl!, store, refreshCoreData);
      break;
    case 'settings':
      attachSettingsHandlers(rootEl!, store, refreshCoreData);
      break;
  }
}

window.addEventListener('popstate', () => {
  store.setState({
    currentPage: resolvePageIdFromPath(window.location.pathname),
    mobileMenuOpen: false,
  });
});

store.subscribe(render);
render();
void store.bootstrap();
