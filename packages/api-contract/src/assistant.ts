import { z } from 'zod';

/**
 * Chotu, the read-only AI assistant (REST-156). The chat itself is an AI SDK UI message stream;
 * these schemas cover the request body, the stream's message metadata, the tool output (result
 * cards) and the side routes (threads, board, usage).
 */

export const ASSISTANT_MAX_QUESTION_CHARS = 1000;

export const assistantChatRequestSchema = z.object({
  /** null = start a new thread. */
  threadId: z.string().uuid().nullable(),
  message: z.object({
    id: z.string().uuid(),
    role: z.literal('user'),
    parts: z
      .array(
        z.object({
          type: z.literal('text'),
          text: z
            .string()
            .trim()
            .min(1, 'Invalid question')
            .max(
              ASSISTANT_MAX_QUESTION_CHARS,
              `Questions can be up to ${ASSISTANT_MAX_QUESTION_CHARS} characters`,
            ),
        }),
      )
      .length(1),
  }),
});
export type AssistantChatRequest = z.infer<typeof assistantChatRequestSchema>;

export const assistantMessageMetadataSchema = z.object({
  threadId: z.string().uuid(),
  usage: z.object({ used: z.number().int(), limit: z.number().int() }),
});
export type AssistantMessageMetadata = z.infer<typeof assistantMessageMetadataSchema>;

/**
 * Transient `data-status` stream part (never stored): `fallback` = the main model was slow or
 * failing, so this question moved to the faster backup model.
 */
export const assistantStatusDataSchema = z.object({ fallback: z.boolean() });
export type AssistantStatusData = z.infer<typeof assistantStatusDataSchema>;

const cardBase = {
  /** `${toolName}:${index}` */
  id: z.string(),
  title: z.string(),
  subtitle: z.string(),
  /** "How I read this" */
  interpretation: z.string(),
  link: z.object({ href: z.string(), label: z.string() }).nullable(),
  /** e.g. 'chotu-revenue-by-table-2026-12-01_2026-12-11' */
  csvName: z.string(),
};

export const assistantUnitSchema = z.enum(['money', 'count', 'percent', 'text']);
export type AssistantUnit = z.infer<typeof assistantUnitSchema>;

const cellSchema = z.union([z.string(), z.number(), z.null()]);

export const kpiCardSchema = z.object({
  ...cardBase,
  kind: z.literal('kpi'),
  tiles: z
    .array(
      z.object({
        label: z.string(),
        value: z.number().nullable(),
        unit: assistantUnitSchema,
        hint: z.string().nullable(),
      }),
    )
    .max(4),
});

export const tableCardSchema = z.object({
  ...cardBase,
  kind: z.literal('table'),
  columns: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      /**
       * `change` = a signed difference (shown +/−, coloured, formatted as `unit`); `percent` = a
       * signed percentage change, coloured the same way.
       */
      type: z.enum(['text', 'number', 'money', 'datetime', 'status', 'change', 'percent']),
      sortable: z.boolean(),
      /** How a `change` column is formatted. */
      unit: assistantUnitSchema.optional(),
      /** Which direction is good news for `change` / `percent` columns; omit = up is good. */
      goodWhen: z.enum(['up', 'down']).optional(),
    }),
  ),
  rows: z.array(z.record(cellSchema)).max(200),
  footer: z.record(cellSchema).nullable(),
});

const barSchema = z.object({ label: z.string(), value: z.number() });

export const barsCardSchema = z.object({
  ...cardBase,
  kind: z.literal('bars'),
  unit: assistantUnitSchema,
  insight: z.string().nullable(),
  highlightTop: z.number().int().min(0).max(3),
  bars: z.array(barSchema).max(30),
});

export const lineCardSchema = z.object({
  ...cardBase,
  kind: z.literal('line'),
  unit: assistantUnitSchema,
  points: z.array(barSchema).max(62),
});

export const tabsCardSchema = z.object({
  ...cardBase,
  kind: z.literal('tabs'),
  tabs: z
    .array(
      z.object({
        label: z.string(),
        hint: z.string(),
        note: z.string().nullable(),
        unit: assistantUnitSchema,
        bars: barsCardSchema.shape.bars,
      }),
    )
    .max(3),
});

export const assistantCardSchema = z.discriminatedUnion('kind', [
  kpiCardSchema,
  tableCardSchema,
  barsCardSchema,
  lineCardSchema,
  tabsCardSchema,
]);
export type AssistantCard = z.infer<typeof assistantCardSchema>;
export type KpiCard = z.infer<typeof kpiCardSchema>;
export type TableCard = z.infer<typeof tableCardSchema>;
export type BarsCard = z.infer<typeof barsCardSchema>;
export type LineCard = z.infer<typeof lineCardSchema>;
export type TabsCard = z.infer<typeof tabsCardSchema>;

export const assistantToolOutputSchema = z.object({
  cards: z.array(assistantCardSchema),
  followUps: z.array(z.string()).max(2),
});
export type AssistantToolOutput = z.infer<typeof assistantToolOutputSchema>;

export const assistantThreadSummarySchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  lastMessageAt: z.string(),
});
export type AssistantThreadSummary = z.infer<typeof assistantThreadSummarySchema>;

/** The caller's newest 50 threads. */
export const assistantThreadListSchema = z.object({
  threads: z.array(assistantThreadSummarySchema),
});
export type AssistantThreadList = z.infer<typeof assistantThreadListSchema>;

export const assistantBoardSchema = z
  .array(z.object({ messageId: z.string().uuid(), pinned: z.boolean() }))
  .max(50);
export type AssistantBoard = z.infer<typeof assistantBoardSchema>;

export const assistantThreadSchema = assistantThreadSummarySchema.extend({
  board: assistantBoardSchema,
  /** AI SDK UIMessage[] */
  messages: z.array(z.unknown()),
});
export type AssistantThread = z.infer<typeof assistantThreadSchema>;

export const assistantUsageSchema = z.object({
  enabled: z.boolean(),
  used: z.number().int(),
  limit: z.number().int(),
  /** ISO, the next restaurant-local midnight. */
  resetsAt: z.string(),
});
export type AssistantUsage = z.infer<typeof assistantUsageSchema>;
