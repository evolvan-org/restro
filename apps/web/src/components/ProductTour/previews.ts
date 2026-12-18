import type { PopoverDOM } from 'driver.js';

/**
 * Small animated scenes shown above a tour stop's text, drawn in SVG and animated in CSS
 * (`.rms-pv-*` in globals.css), so there are no asset files and they follow the theme. Motion stops
 * for users who prefer reduced motion. The markup is static: never put user data in it.
 */
export type TourPreviewId =
  | 'floor'
  | 'attention'
  | 'orders'
  | 'qr'
  | 'reservations'
  | 'billing'
  | 'waste'
  | 'tasks'
  | 'menu'
  | 'inventory'
  | 'loss'
  | 'margins'
  | 'feedback'
  | 'settings'
  | 'stations'
  | 'done';

const svg = (body: string): string =>
  `<svg viewBox="0 0 280 88" role="presentation" focusable="false">${body}</svg>`;

/** A rounded table tile. */
const tile = (x: number, y: number, cls = ''): string =>
  `<rect class="rms-pv-tile ${cls}" x="${x}" y="${y}" width="52" height="34" rx="6"/>`;

/** A ticket: a card with two text lines. */
const ticket = (cls: string): string =>
  `<g class="${cls}"><rect class="rms-pv-card" x="0" y="0" width="44" height="30" rx="4"/><rect class="rms-pv-line" x="7" y="8" width="26" height="4" rx="2"/><rect class="rms-pv-line rms-pv-line-muted" x="7" y="17" width="18" height="4" rx="2"/></g>`;

const PREVIEWS: Record<TourPreviewId, string> = {
  floor: svg(
    tile(30, 10) +
      tile(92, 10, 'rms-pv-seat') +
      tile(154, 10) +
      tile(216, 10, 'rms-pv-busy') +
      tile(30, 50) +
      tile(92, 50) +
      tile(154, 50, 'rms-pv-busy') +
      tile(216, 50) +
      `<rect class="rms-pv-timer" x="98" y="36" width="40" height="3" rx="1.5"/>`,
  ),
  attention: svg(
    [0, 1, 2]
      .map(
        (i) =>
          `<g class="rms-pv-rise rms-pv-d${i}"><rect class="rms-pv-card" x="60" y="${6 + i * 27}" width="160" height="22" rx="5"/><circle class="${i === 0 ? 'rms-pv-alert rms-pv-pulse' : 'rms-pv-alert'}" cx="74" cy="${17 + i * 27}" r="5"/><rect class="rms-pv-line" x="86" y="${14 + i * 27}" width="${70 - i * 14}" height="5" rx="2.5"/><rect class="rms-pv-pill" x="180" y="${12 + i * 27}" width="32" height="10" rx="5"/></g>`,
      )
      .join(''),
  ),
  orders: svg(
    `<rect class="rms-pv-tile rms-pv-busy" x="14" y="27" width="52" height="34" rx="6"/>` +
      `<path class="rms-pv-stroke" d="M78 44 H202" stroke-dasharray="4 6"/>` +
      `<g transform="translate(214 24)"><rect class="rms-pv-card" x="0" y="0" width="54" height="40" rx="6"/><path class="rms-pv-accent-stroke" d="M15 22 q0-10 12-10 q12 0 12 10 v6 h-24z"/></g>` +
      `<g transform="translate(70 29)">${ticket('rms-pv-send')}</g>`,
  ),
  qr: svg(
    `<rect class="rms-pv-card" x="62" y="6" width="46" height="76" rx="8"/>` +
      [0, 1, 2, 3, 4, 5, 6, 7, 8]
        .map(
          (i) =>
            `<rect class="${[0, 2, 4, 6, 8, 3].includes(i) ? 'rms-pv-ink' : 'rms-pv-line-muted'}" x="${72 + (i % 3) * 9}" y="${26 + Math.floor(i / 3) * 9}" width="7" height="7" rx="1"/>`,
        )
        .join('') +
      `<path class="rms-pv-stroke" d="M120 44 H168" stroke-dasharray="4 6"/>` +
      `<g class="rms-pv-pop"><circle class="rms-pv-ok" cx="196" cy="44" r="20"/><path class="rms-pv-check" d="M186 44 l7 7 l13 -14"/></g>`,
  ),
  reservations: svg(
    `<rect class="rms-pv-card" x="70" y="6" width="140" height="76" rx="8"/><rect class="rms-pv-accent" x="70" y="6" width="140" height="14" rx="8"/>` +
      Array.from(
        { length: 12 },
        (_, i) =>
          `<rect class="${i === 6 ? 'rms-pv-cell rms-pv-book' : 'rms-pv-cell'}" x="${80 + (i % 4) * 32}" y="${28 + Math.floor(i / 4) * 17}" width="26" height="12" rx="3"/>`,
      ).join(''),
  ),
  billing: svg(
    `<g class="rms-pv-split-l"><path class="rms-pv-card" d="M100 8 h40 v72 l-5 -4 l-5 4 l-5 -4 l-5 4 l-5 -4 l-5 4 l-5 -4 l-5 4z"/><rect class="rms-pv-line" x="108" y="20" width="24" height="4" rx="2"/><rect class="rms-pv-line-muted" x="108" y="30" width="18" height="4" rx="2"/></g>` +
      `<g class="rms-pv-split-r"><path class="rms-pv-card" d="M140 8 h40 v72 l-5 -4 l-5 4 l-5 -4 l-5 4 l-5 -4 l-5 4 l-5 -4 l-5 4z"/><rect class="rms-pv-line" x="148" y="20" width="24" height="4" rx="2"/><rect class="rms-pv-line-muted" x="148" y="30" width="18" height="4" rx="2"/></g>` +
      `<text class="rms-pv-text rms-pv-pop" x="140" y="62" text-anchor="middle">₹</text>`,
  ),
  waste: svg(
    `<rect class="rms-pv-card" x="40" y="22" width="64" height="46" rx="8"/><circle class="rms-pv-ring" cx="72" cy="45" r="13"/><circle class="rms-pv-flash" cx="72" cy="45" r="13"/>` +
      `<path class="rms-pv-stroke" d="M116 45 H162" stroke-dasharray="4 6"/>` +
      `<g transform="translate(176 18)"><path class="rms-pv-card" d="M8 14 h48 l-5 46 h-38z"/><rect class="rms-pv-accent" x="2" y="8" width="60" height="7" rx="3"/><rect class="rms-pv-drop" x="26" y="-6" width="12" height="10" rx="3"/></g>`,
  ),
  tasks: svg(
    [0, 1, 2]
      .map(
        (i) =>
          `<rect class="rms-pv-card" x="66" y="${8 + i * 26}" width="148" height="20" rx="5"/><circle class="rms-pv-ring" cx="80" cy="${18 + i * 26}" r="6"/><path class="rms-pv-check rms-pv-tick rms-pv-d${i}" d="M76 ${18 + i * 26} l3 3 l6 -6"/><rect class="rms-pv-line" x="94" y="${15 + i * 26}" width="${90 - i * 16}" height="5" rx="2.5"/>`,
      )
      .join(''),
  ),
  menu: svg(
    [0, 1, 2]
      .map(
        (i) =>
          `<g class="rms-pv-rise rms-pv-d${i}"><rect class="rms-pv-card" x="${44 + i * 66}" y="10" width="58" height="68" rx="7"/><circle class="rms-pv-accent" cx="${73 + i * 66}" cy="34" r="13"/><rect class="rms-pv-line" x="${54 + i * 66}" y="54" width="38" height="5" rx="2.5"/><rect class="rms-pv-line-muted" x="${54 + i * 66}" y="64" width="22" height="5" rx="2.5"/></g>`,
      )
      .join(''),
  ),
  inventory: svg(
    `<rect class="rms-pv-card" x="96" y="6" width="88" height="76" rx="6"/>` +
      [0, 1, 2, 3, 4]
        .map(
          (i) =>
            `<rect class="${i % 2 ? 'rms-pv-line-muted' : 'rms-pv-line'}" x="108" y="${18 + i * 12}" width="${i % 2 ? 40 : 60}" height="5" rx="2.5"/>`,
        )
        .join('') +
      `<rect class="rms-pv-scan" x="90" y="10" width="100" height="3" rx="1.5"/>`,
  ),
  loss: svg(
    [34, 50, 28, 60, 44, 54]
      .map(
        (h, i) =>
          `<rect class="${i === 3 ? 'rms-pv-bar rms-pv-bar-bad' : 'rms-pv-bar'}" x="${60 + i * 28}" y="${78 - h}" width="18" height="${h}" rx="3"/>`,
      )
      .join('') +
      `<g class="rms-pv-search"><circle class="rms-pv-lens" cx="0" cy="0" r="14"/><path class="rms-pv-stroke" d="M10 10 l10 10"/></g>`,
  ),
  margins: svg(
    [30, 46, 38, 58, 50]
      .map(
        (h, i) =>
          `<rect class="rms-pv-bar rms-pv-grow rms-pv-d${i % 3}" x="${70 + i * 30}" y="${80 - h}" width="20" height="${h}" rx="3"/>`,
      )
      .join('') + `<path class="rms-pv-stroke" d="M62 80 H226"/>`,
  ),
  feedback: svg(
    [0, 1, 2, 3, 4]
      .map(
        (i) =>
          `<path class="rms-pv-star rms-pv-d${i}" transform="translate(${62 + i * 34} 26)" d="M16 0 l4.7 9.6 l10.6 1.5 l-7.7 7.5 l1.8 10.5 l-9.4 -5 l-9.4 5 l1.8 -10.5 l-7.7 -7.5 l10.6 -1.5z"/>`,
      )
      .join(''),
  ),
  settings: svg(
    `<g class="rms-pv-spin"><circle class="rms-pv-ring rms-pv-gear" cx="0" cy="0" r="20"/><circle class="rms-pv-accent" cx="0" cy="0" r="7"/></g>` +
      [0, 1, 2]
        .map(
          (i) =>
            `<rect class="rms-pv-line-muted" x="132" y="${20 + i * 20}" width="50" height="6" rx="3"/><rect class="rms-pv-switch" x="192" y="${16 + i * 20}" width="26" height="14" rx="7"/><circle class="rms-pv-knob rms-pv-d${i}" cx="${199}" cy="${23 + i * 20}" r="5"/>`,
        )
        .join(''),
  ),
  stations: svg(
    ['New', 'Preparing', 'Ready']
      .map(
        (label, i) =>
          `<rect class="rms-pv-col" x="${18 + i * 86}" y="6" width="72" height="76" rx="6"/><text class="rms-pv-label" x="${54 + i * 86}" y="20" text-anchor="middle">${label}</text>`,
      )
      .join('') + `<g transform="translate(32 34)">${ticket('rms-pv-kot')}</g>`,
  ),
  done: svg(
    Array.from({ length: 14 }, (_, i) => {
      const angle = (i / 14) * Math.PI * 2;
      const x = Math.round(Math.cos(angle) * 60);
      const y = Math.round(Math.sin(angle) * 30);
      return `<circle class="rms-pv-confetti rms-pv-c${i % 4}" cx="140" cy="44" r="3.5" style="--dx:${x}px;--dy:${y}px"/>`;
    }).join('') +
      `<g class="rms-pv-pop"><circle class="rms-pv-ok" cx="140" cy="44" r="20"/><path class="rms-pv-check" d="M130 44 l7 7 l13 -14"/></g>`,
  ),
};

/**
 * Puts the stop's scene above the popover's text, replacing the previous stop's (the popover
 * element can be reused between steps). With no id it only clears it.
 */
export function renderTourPreview(popover: PopoverDOM, id?: TourPreviewId): void {
  popover.wrapper.querySelector('.rms-tour-preview')?.remove();
  if (!id) return;
  const preview = document.createElement('div');
  preview.className = 'rms-tour-preview';
  preview.setAttribute('aria-hidden', 'true');
  preview.innerHTML = PREVIEWS[id];
  popover.description.before(preview);
}

/**
 * Adds a "try it" line under the text of an interactive stop (replacing the previous stop's).
 * driver.js's own `instruction` would disable the Skip button until the user clicks.
 */
export function renderTourInstruction(popover: PopoverDOM, text?: string): void {
  popover.wrapper.querySelector('.rms-tour-instruction')?.remove();
  if (!text) return;
  const line = document.createElement('p');
  line.className = 'rms-tour-instruction';
  line.textContent = text;
  popover.description.after(line);
}

/** A scene's static markup, for places outside a tour popover (the welcome screen). */
export function tourPreviewMarkup(id: TourPreviewId): string {
  return PREVIEWS[id];
}

/** For tests: every preview id has a scene. */
export const TOUR_PREVIEW_IDS = Object.keys(PREVIEWS) as TourPreviewId[];
