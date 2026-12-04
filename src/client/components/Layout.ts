import { PAGE_ROUTES, type PageId } from '../../shared/constants/index.ts';
import type { AppState } from '../state/store.ts';
import { icon, type IconName } from './Icons.ts';
import { renderBrandLogo } from './Logo.ts';
import { escapeHtml, renderStatusText, type SemanticTone } from './UiHelpers.ts';

const PAGE_ICONS: Record<PageId, IconName> = {
  overview: 'overview',
  repository: 'repository',
  generation: 'generation',
  tasks: 'tasks',
  validation: 'validation',
  mutation: 'mutation',
  activity: 'activity',
  evidence: 'evidence',
  settings: 'settings',
};

export function renderAppShell(state: AppState, pageContentHtml: string): string {
  const currentRoute = PAGE_ROUTES.find((r) => r.id === state.currentPage) ?? PAGE_ROUTES[0];
  const collapsed = state.sidebarCollapsed;

  const envMode = state.diagnostics?.runtimeEnvironment ?? state.health?.runtimeEnvironment ?? 'LOCAL_NODE';
  const envLabel = envMode === 'HOSTED_PREVIEW' ? 'Hosted Preview' : 'Local Node';

  const lastGemini = state.settingsBundle?.lastConnectionTest;
  const geminiConfigured = state.settingsBundle?.geminiConfigured ?? state.health?.geminiConfigured ?? false;
  let geminiTone: SemanticTone = 'neutral';
  let geminiText = geminiConfigured ? 'Gemini: Ready' : 'Gemini: Key Unset';
  if (lastGemini) {
    geminiTone = lastGemini.status === 'PASSED' ? 'success' : 'error';
    geminiText = lastGemini.status === 'PASSED' ? 'Gemini: Connected' : 'Gemini: Error';
  }

  const healthStatus = state.health?.status ?? 'HEALTHY';
  const healthTone: SemanticTone = healthStatus === 'HEALTHY' ? 'success' : 'error';

  const navItemsHtml = PAGE_ROUTES.map((route) => {
    const active = route.id === state.currentPage;
    return `
      <a
        href="${route.path}"
        data-route-link="${route.id}"
        title="${escapeHtml(route.label)}"
        class="flex items-center gap-3 px-3 py-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#38BDF8] ${
          active
            ? 'bg-[#131E2E] text-[#38BDF8] border border-[#253144]'
            : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-[#131E2E]/60 border border-transparent'
        }"
      >
        ${icon(PAGE_ICONS[route.id], 16)}
        ${collapsed ? '' : `<span class="truncate">${escapeHtml(route.label)}</span>`}
      </a>
    `;
  }).join('');

  return `
    <div class="min-h-screen flex bg-[#080E18] text-[#F8FAFC]">
      <!-- Mobile Drawer Backdrop -->
      ${
        state.mobileMenuOpen
          ? `<div id="mobile-backdrop" class="fixed inset-0 z-40 bg-black/60 lg:hidden"></div>`
          : ''
      }

      <!-- Collapsible Left Sidebar -->
      <aside
        aria-label="Primary Navigation"
        class="${
          state.mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        } fixed lg:sticky top-0 left-0 z-50 h-screen ${
          collapsed ? 'w-[68px]' : 'w-[252px]'
        } shrink-0 bg-[#101827] border-r border-[#253144] flex flex-col transition-transform duration-150"
      >
        <div class="h-14 px-3.5 border-b border-[#253144] flex items-center justify-between gap-2">
          <a href="/" data-route-link="overview" class="flex items-center gap-2.5 min-w-0">
            ${renderBrandLogo(26)}
            ${
              collapsed
                ? ''
                : `<span class="font-display text-sm font-bold tracking-tight text-[#F8FAFC] whitespace-nowrap">BENCHFORGE AI</span>`
            }
          </a>
          <button
            type="button"
            id="sidebar-collapse-btn"
            aria-label="${collapsed ? 'Expand sidebar' : 'Collapse sidebar'}"
            aria-expanded="${!collapsed}"
            class="hidden lg:inline-flex p-1.5 rounded text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-[#131E2E] focus-visible:outline-2 focus-visible:outline-[#38BDF8] cursor-pointer"
          >
            ${icon(collapsed ? 'chevron-right' : 'chevron-left', 15)}
          </button>
        </div>

        <nav class="flex-1 overflow-y-auto p-2.5 space-y-1">
          ${navItemsHtml}
        </nav>

        ${
          collapsed
            ? ''
            : `
              <div class="p-3.5 border-t border-[#253144] text-[11px] text-[#94A3B8]">
                <div class="font-medium text-[#F8FAFC]">Phase 4 · Release Factory</div>
                <div class="mt-0.5">Benchmark the benchmark.</div>
              </div>
            `
        }
      </aside>

      <!-- Main Column -->
      <div class="flex-1 min-w-0 flex flex-col">
        <!-- Top Navigation Bar -->
        <header class="sticky top-0 z-30 h-14 bg-[#101827]/95 backdrop-blur border-b border-[#253144] px-4 lg:px-6 flex items-center justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0">
            <button
              type="button"
              id="mobile-menu-btn"
              aria-label="Open navigation menu"
              aria-expanded="${state.mobileMenuOpen}"
              class="lg:hidden p-2 rounded-md text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-[#131E2E] focus-visible:outline-2 focus-visible:outline-[#38BDF8] cursor-pointer"
            >
              ${icon('menu', 18)}
            </button>
            <nav aria-label="Breadcrumb" class="flex items-center gap-2 text-xs min-w-0">
              <span class="font-semibold text-[#F8FAFC] whitespace-nowrap hidden sm:inline">BENCHFORGE AI</span>
              <span class="text-[#94A3B8] hidden sm:inline" aria-hidden="true">/</span>
              <span class="text-[#38BDF8] font-medium truncate">${escapeHtml(currentRoute.label)}</span>
            </nav>
          </div>

          <div class="flex items-center gap-4 text-xs shrink-0 overflow-x-auto">
            <span class="hidden md:inline font-mono text-[#94A3B8] whitespace-nowrap">Repo: <span class="text-[#F8FAFC]">pallets/click</span></span>
            <span class="hidden xl:inline text-[#253144]" aria-hidden="true">|</span>
            <span class="hidden md:inline text-[#94A3B8] whitespace-nowrap">Mode: <span class="text-[#F8FAFC]">${escapeHtml(envLabel)}</span></span>
            <span class="hidden xl:inline text-[#253144]" aria-hidden="true">|</span>
            <span class="hidden sm:inline-flex">${renderStatusText(geminiText, geminiTone)}</span>
            <span class="hidden xl:inline text-[#253144]" aria-hidden="true">|</span>
            <span class="hidden sm:inline-flex">${renderStatusText(`System: ${healthStatus === 'HEALTHY' ? 'Healthy' : 'Degraded'}`, healthTone)}</span>
            <a
              href="/settings"
              data-route-link="settings"
              aria-label="System Settings"
              class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8]/60 whitespace-nowrap shrink-0"
            >
              ${icon('settings', 14)}
              <span class="hidden sm:inline">Settings</span>
            </a>
          </div>
        </header>

        <!-- Toast Region -->
        ${
          state.toasts.length > 0
            ? `
              <div class="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm w-full px-4 sm:px-0" role="status" aria-live="polite">
                ${state.toasts
                  .map(
                    (t) => `
                  <div class="bg-[#131E2E] border ${
                    t.tone === 'error'
                      ? 'border-[#EF4444]'
                      : t.tone === 'success'
                        ? 'border-[#22C55E]'
                        : t.tone === 'warning'
                          ? 'border-[#F59E0B]'
                          : 'border-[#38BDF8]'
                  } rounded-md p-3.5 shadow-lg flex items-start justify-between gap-3 text-xs text-[#F8FAFC]">
                    <span>${escapeHtml(t.message)}</span>
                    <button type="button" data-dismiss-toast="${escapeHtml(t.id)}" class="text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0">Close</button>
                  </div>
                `,
                  )
                  .join('')}
              </div>
            `
            : ''
        }

        <!-- Main Viewport -->
        <main class="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          ${pageContentHtml}
        </main>
      </div>
    </div>
  `;
}
