import { type LossCaseDetail, lossCaseLabel } from '@rms/api-contract';

import { baseQuantityLabel, rupees, shortDate, shortDateTime } from './loss-ui';

export type CasePdfOptions = {
  appendix: boolean;
  anonymise: boolean;
  notes: boolean;
};

type FindingStep = {
  id: string;
  step: number;
  type: string;
  numbers: Record<string, unknown>;
  records: { type: string; id: string; label: string }[];
};

const STEP_TITLES: Record<string, string> = {
  stockMath: '1. Stock math',
  salesJustify: '2. Sales justification',
  supplierMatch: '3. Supplier PO match',
  voidsAfterCooking: '4. Voids after cooking',
  voidShareOfGap: '5. Void share of gap',
  shiftConcentration: '6. Shift concentration',
  staffConcentration: '7. Staff comparison',
  billPatterns: '8. Bill patterns',
  discounts: '9. Discounts',
  resolutions: '10. Void resolutions',
  residualSpread: '11. Residual spread',
  ruledOut: '12. Ruled out checks',
};

function buildAnonymiser(detail: LossCaseDetail, enabled: boolean): (text: string) => string {
  if (!enabled) return (text) => text;
  const names = new Set<string>();
  if (detail.assignee?.name) names.add(detail.assignee.name);
  for (const ev of detail.events) {
    if (ev.actor?.name) names.add(ev.actor.name);
  }
  const findings = detail.findings as {
    people?: { id: string; name: string }[];
  } | null;
  for (const p of findings?.people ?? []) {
    if (p.name) names.add(p.name);
  }
  const sorted = [...names].sort((a, b) => b.length - a.length);
  const map = new Map<string, string>();
  sorted.forEach((name, idx) => {
    const letter = String.fromCharCode(65 + (idx % 26));
    const suffix = idx >= 26 ? String(Math.floor(idx / 26)) : '';
    map.set(name, `Staff ${letter}${suffix}`);
  });
  return (text: string) => {
    let out = text;
    for (const [name, alias] of map) {
      out = out.split(name).join(alias);
    }
    return out;
  };
}

export async function exportCasePdf(
  detail: LossCaseDetail,
  options: CasePdfOptions,
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const mask = buildAnonymiser(detail, options.anonymise);

  const pageWidth = 210;
  const margin = 15;
  const maxWidth = pageWidth - margin * 2;
  let y = 18;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > 280) {
      doc.addPage();
      y = 18;
    }
  };

  const addHeading = (text: string) => {
    ensureSpace(12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(30, 41, 59);
    doc.text(mask(text), margin, y);
    y += 6;
  };

  const addBody = (text: string, size = 9.5, indent = 0) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(size);
    doc.setTextColor(51, 65, 85);
    const lines = doc.splitTextToSize(mask(text), maxWidth - indent) as string[];
    for (const line of lines) {
      ensureSpace(5);
      doc.text(line, margin + indent, y);
      y += 4.6;
    }
    y += 1.5;
  };

  // Title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(`${lossCaseLabel(detail.number)} · ${detail.stockItem.name}`, margin, y);
  y += 7;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    mask(
      `Status: ${detail.status} · Confidence: ${detail.confidence} · Count: ${detail.countLabel} · Window: ${shortDate(detail.window.start)} to ${shortDate(detail.window.end)} (${detail.window.days} days)`,
    ),
    margin,
    y,
  );
  y += 5;
  if (detail.assignee) {
    doc.text(mask(`Assignee: ${detail.assignee.name}`), margin, y);
    y += 5;
  }
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 6;

  // Impact & Estimates
  addHeading('Impact & monthly estimates');
  const gapStr = detail.gapQuantity
    ? `${baseQuantityLabel(detail.gapQuantity, detail.stockItem.baseUnit)}${detail.gapPct ? ` (${detail.gapPct}%)` : ''}`
    : '—';
  addBody(
    `Window shortage: ${gapStr} · Loss: ${detail.lossAmount ? rupees(detail.lossAmount) : 'Uncosted'}`,
  );
  addBody(
    `Estimated monthly food cost (30-day projection): ${detail.estMonthlyFoodCost ? rupees(detail.estMonthlyFoodCost) : '—'} · Estimated monthly unbilled: ${detail.estMonthlyUnbilled ? rupees(detail.estMonthlyUnbilled) : '—'}`,
  );

  // Narrative
  if (detail.narrative) {
    addHeading('Investigation summary');
    addBody(detail.narrative.headline, 10);

    addHeading('Evidence chain');
    const stepMap = new Map(detail.evidence.map((e) => [`F${e.step}`, e]));
    for (const s of detail.narrative.steps) {
      const ev = stepMap.get(s.findingId);
      const title = (ev ? STEP_TITLES[ev.findingType] : null) ?? s.findingId;
      addBody(`${title}: ${s.sentence}`);
      if (options.appendix && ev && ev.records.length > 0) {
        addBody(`Records: ${ev.records.map((r) => r.label).join(', ')}`, 8.5, 4);
      }
    }

    if (detail.narrative.innocentExplanations.length > 0) {
      addHeading('Alternative & innocent explanations');
      for (const item of detail.narrative.innocentExplanations) {
        addBody(`• ${item}`);
      }
    }
  }

  // Appendix: staff comparison & ruled out
  if (options.appendix && detail.findings) {
    const steps = (detail.findings.steps as FindingStep[] | undefined) ?? [];
    const staffStep = steps.find((s) => s.type === 'staffConcentration');
    const staffRows = (staffStep?.numbers.staff ?? []) as {
      person: { name: string };
      asVoider: { voids: number; usage: string };
      asCaptain: { voids: number; usage: string };
      sharePct: number;
      windowPerWeek: number;
      baselinePerWeek: number;
    }[];
    if (staffRows.length > 0) {
      addHeading('Appendix · Staff comparison');
      for (const row of staffRows) {
        addBody(
          `${row.person.name}: ${row.sharePct}% share · As voider: ${row.asVoider.voids} (${baseQuantityLabel(row.asVoider.usage, detail.stockItem.baseUnit)}) · As captain: ${row.asCaptain.voids} (${baseQuantityLabel(row.asCaptain.usage, detail.stockItem.baseUnit)}) · ${row.windowPerWeek}/wk vs ${row.baselinePerWeek}/wk baseline`,
          9,
        );
      }
    }
  }

  // Notes & Audit Trail
  if (options.notes && detail.events.length > 0) {
    addHeading('Notes & audit trail');
    for (const ev of detail.events) {
      const who = ev.actor ? ` · ${ev.actor.name}` : '';
      const note = ev.note ? ` — "${ev.note}"` : '';
      addBody(`[${shortDateTime(ev.createdAt)}] ${ev.kind}${who}${note}`, 8.5);
    }
  }

  const slug = detail.stockItem.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  doc.save(`${lossCaseLabel(detail.number)}-${slug}.pdf`);
}
