import {
  figuresIn,
  UNVERIFIED_REPLY,
  verifyAnswer,
  verifyReplyTransform,
} from './assistant-verify';

const categories = {
  dataset: 'dishes',
  range: { from: '2026-12-01', to: '2026-12-17' },
  totals: { netSales: 425370 },
  previous: {
    comparedWith: 'the same days last month',
    range: { from: '2026-11-01', to: '2026-11-17' },
    totals: { netSales: 478290 },
    changePct: { netSales: -11.1 },
  },
  sortedBy: 'netSales',
  groups: [
    { label: 'Main Course', netSales: 139150, previous: 153200, change: -14050, changePct: -9.2 },
    { label: 'Cocktails', netSales: 22730, previous: 33800, change: -11070, changePct: -32.8 },
  ],
};

describe('figuresIn', () => {
  it('skips dates, years and small counts, keeps amounts, percentages and big numbers', () => {
    const found = figuresIn(
      'On 14–17 Dec 2026 we sold 5 dishes, 1,728 items and ₹4,25,370 (-6.3%).',
    );
    expect(found.map((f) => f.value)).toEqual([1728, 425370, 6.3]);
  });

  it('does not check a figure given in lakh or crore', () => {
    expect(figuresIn('About ₹4.2 lakh in sales')).toEqual([]);
  });
});

describe('verifyAnswer', () => {
  it('passes a reply whose figures are all in the results, also when rounded', () => {
    const reply = 'Main Course dropped most: down ₹14,050 (-9.2%) from ₹1,53,200 to ₹1,39,150.';
    expect(verifyAnswer(reply, [categories])).toEqual([]);
    expect(verifyAnswer('Sales were about ₹4,25,370.4 this month.', [categories])).toEqual([]);
  });

  it('accepts the sum or difference of two figures in the results', () => {
    expect(
      verifyAnswer('Cocktails and Main Course together made ₹1,61,880.', [categories]),
    ).toEqual([]);
  });

  it('flags a figure that is in no result', () => {
    const issues = verifyAnswer('Main Course dropped by ₹16,000 (-9.2%).', [categories]);
    expect(issues).toEqual([{ kind: 'NUMBER', detail: '₹16,000 is not in the results' }]);
  });

  it('flags a percentage that is in no result', () => {
    const [issue] = verifyAnswer('Beverages fell 6.4% overall.', [categories]);
    expect(issue?.kind).toBe('NUMBER');
  });

  it('flags a "top" claim that leaves out the first row of the last grouped result', () => {
    const issues = verifyAnswer('The biggest drop was Cocktails at -₹11,070.', [categories]);
    expect(issues.map((i) => i.kind)).toEqual(['RANKING']);
  });

  it('accepts a ranking that names the first row, with others after it', () => {
    const reply = 'Main Course dropped most at -₹14,050, then Cocktails at -₹11,070.';
    expect(verifyAnswer(reply, [categories])).toEqual([]);
  });

  it('does not check a reply that follows only errors', () => {
    const error = { error: 'RANGE_TOO_LONG' };
    expect(verifyAnswer('The longest range is 366 days; pick a shorter one.', [error])).toEqual([]);
    expect(verifyAnswer('anything 99,999', [])).toEqual([]);
  });

  it('allows the 366-day limit next to real results', () => {
    expect(
      verifyAnswer('I can look at up to 366 days; ₹4,25,370 this month.', [categories]),
    ).toEqual([]);
  });
});

describe('verifyReplyTransform', () => {
  type Chunk = { type: string; id?: string; text?: string; output?: unknown };

  async function run(chunks: Chunk[]): Promise<{ out: Chunk[]; flagged: number }> {
    let flagged = 0;
    const transform = verifyReplyTransform(() => (flagged += 1))({
      tools: {},
      stopStream: () => {},
    });
    const source = new ReadableStream<Chunk>({
      start(controller) {
        chunks.forEach((c) => controller.enqueue(c));
        controller.close();
      },
    });
    const out: Chunk[] = [];
    const reader = source
      .pipeThrough(transform as unknown as TransformStream<Chunk, Chunk>)
      .getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      out.push(value);
    }
    return { out, flagged };
  }

  const reply = (text: string): Chunk[] => [
    { type: 'tool-result', output: { cards: [], followUps: [], summary: categories } },
    { type: 'text-start', id: 't1' },
    { type: 'text-delta', id: 't1', text },
    { type: 'text-end', id: 't1' },
  ];

  it('passes a verified reply through unchanged', async () => {
    const { out, flagged } = await run(reply('Main Course dropped ₹14,050.'));
    expect(flagged).toBe(0);
    expect(out.filter((c) => c.type === 'text-delta').map((c) => c.text)).toEqual([
      'Main Course dropped ₹14,050.',
    ]);
  });

  it('replaces a reply whose figure is not in the results', async () => {
    const { out, flagged } = await run(reply('Main Course dropped ₹99,999.'));
    expect(flagged).toBe(1);
    expect(out.filter((c) => c.type === 'text-delta').map((c) => c.text)).toEqual([
      UNVERIFIED_REPLY,
    ]);
    expect(out.map((c) => c.type)).toEqual(['tool-result', 'text-start', 'text-delta', 'text-end']);
  });
});
