import type { AssistantCard } from '@rms/api-contract';

import { downloadBlob } from '@/lib/download-blob';

type Cell = string | number | null;

/** A card as CSV rows (header first). */
export function cardRows(card: AssistantCard): Cell[][] {
  switch (card.kind) {
    case 'kpi':
      return [['Metric', 'Value'], ...card.tiles.map((t) => [t.label, t.value])];
    case 'table': {
      const rows: Cell[][] = [
        card.columns.map((c) => c.label),
        ...card.rows.map((row) => card.columns.map((c) => row[c.key] ?? null)),
      ];
      if (card.footer) rows.push(card.columns.map((c) => card.footer?.[c.key] ?? null));
      return rows;
    }
    case 'bars':
      return [['Label', 'Value'], ...card.bars.map((b) => [b.label, b.value])];
    case 'line':
      return [['Label', 'Value'], ...card.points.map((p) => [p.label, p.value])];
    case 'tabs':
      return [
        ['View', 'Label', 'Value'],
        ...card.tabs.flatMap((tab) => tab.bars.map((b) => [tab.label, b.label, b.value])),
      ];
  }
}

/**
 * Spreadsheets run a text cell that starts with = + - @ (or a tab / carriage return) as a
 * formula, and names come from guests and staff. Such text gets a leading apostrophe so it is
 * shown as text; real numbers (including negative ones) are left as they are.
 */
function neutralize(cell: Cell): string {
  if (typeof cell === 'number') return String(cell);
  const text = String(cell ?? '');
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

function quote(cell: Cell): string {
  return `"${neutralize(cell).replace(/"/g, '""')}"`;
}

/** Quoted CSV with a UTF-8 BOM so Excel reads ₹ and Hindi correctly. */
export function toCsv(rows: Cell[][]): string {
  return '﻿' + rows.map((row) => row.map(quote).join(',')).join('\r\n');
}

function save(rows: Cell[][], filename: string): void {
  downloadBlob(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }), filename);
}

export function downloadCard(card: AssistantCard): void {
  save(cardRows(card), `${card.csvName}.csv`);
}

/** Every card in board order, each under a "# title" row, separated by a blank row. */
export function downloadCards(cards: AssistantCard[], today: string): void {
  const rows: Cell[][] = [];
  cards.forEach((card, i) => {
    if (i > 0) rows.push([]);
    rows.push([`# ${card.title}`], ...cardRows(card));
  });
  save(rows, `chotu-canvas-${today}.csv`);
}
