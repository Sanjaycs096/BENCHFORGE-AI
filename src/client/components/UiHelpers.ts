import { icon } from './Icons.ts';

const ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch] ?? ch);
}

export type SemanticTone = 'success' | 'warning' | 'error' | 'accent' | 'neutral';

/**
 * Renders status always with explicit descriptive text + semantic icon + tone (never color alone, never pill-badge clutter).
 */
export function renderStatusText(label: string, tone: SemanticTone): string {
  const styles: Record<SemanticTone, string> = {
    success: 'text-[#22C55E]',
    warning: 'text-[#F59E0B]',
    error: 'text-[#EF4444]',
    accent: 'text-[#38BDF8]',
    neutral: 'text-[#94A3B8]',
  };
  const iconHtml =
    tone === 'success'
      ? icon('check', 14)
      : tone === 'warning'
        ? icon('warning', 14)
        : tone === 'error'
          ? icon('error', 14)
          : '';
  return `<span class="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${styles[tone]}">${iconHtml}<span>${escapeHtml(label)}</span></span>`;
}

export function renderEmptyState(options: {
  title: string;
  description: string;
  actionLabel?: string;
  actionAttr?: string;
}): string {
  return `
    <div class="border border-dashed border-[#253144] bg-[#101827] rounded-lg p-8 text-center">
      <h3 class="text-base font-semibold text-[#F8FAFC]">${escapeHtml(options.title)}</h3>
      <p class="mt-2 text-sm text-[#94A3B8] max-w-xl mx-auto">${escapeHtml(options.description)}</p>
      ${
        options.actionLabel && options.actionAttr
          ? `<div class="mt-5"><button type="button" ${options.actionAttr} class="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#38BDF8] cursor-pointer whitespace-nowrap">${escapeHtml(options.actionLabel)}</button></div>`
          : ''
      }
    </div>
  `;
}

export function renderSkeletonRows(count = 4): string {
  return Array.from({ length: count })
    .map(
      () => `
      <div class="h-10 rounded bg-[#131E2E] border border-[#253144]/60 animate-pulse"></div>
    `,
    )
    .join('');
}

export function formatIsoShort(iso: string | null | undefined): string {
  if (!iso) return 'Not available';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
