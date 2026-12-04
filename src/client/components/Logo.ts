/**
 * Original geometric SVG emblem for BENCHFORGE AI:
 * combines a verification shield perimeter, forge anvil base, and code brackets.
 */
export function renderBrandLogo(size = 28): string {
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="shrink-0">
      <path d="M18 3L31 8.2V17.4C31 25.1 25.5 30.8 18 33C10.5 30.8 5 25.1 5 17.4V8.2L18 3Z" fill="#131E2E" stroke="#38BDF8" stroke-width="1.75" stroke-linejoin="round"/>
      <path d="M14 12.5L10.5 16L14 19.5" stroke="#F8FAFC" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M22 12.5L25.5 16L22 19.5" stroke="#F8FAFC" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M19.5 11.5L16.5 20.5" stroke="#6366F1" stroke-width="1.75" stroke-linecap="round"/>
      <path d="M11.5 24.5H24.5L22.5 22H13.5L11.5 24.5Z" fill="#38BDF8"/>
    </svg>
  `.trim();
}
