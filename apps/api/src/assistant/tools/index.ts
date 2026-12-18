import { type FlexibleSchema, tool, type ToolSet } from 'ai';
import { z } from 'zod';

import { actorCan } from '../../common/auth/actor-permissions';
import type { Actor } from '../../common/auth/authenticated-request';
import { dishes } from './data/dishes.dataset';
import { reservations } from './data/reservations.dataset';
import { sales } from './data/sales.dataset';
import { stock } from './data/stock.dataset';
import { voidsAndLoss } from './data/voids-and-loss.dataset';
import { waste } from './data/waste.dataset';
import { type AssistantToolDef, errorResult, type ToolContext, type ToolResult } from './shared';

export type { ToolContext, ToolResult } from './shared';

/** One tool per data set; each takes measures, a grouping and filters (see dataset.ts). */
export const ASSISTANT_TOOLS: readonly AssistantToolDef[] = [
  sales,
  dishes,
  reservations,
  voidsAndLoss,
  waste,
  stock,
] as AssistantToolDef[];

/**
 * Tools from before the data sets. Stored chats still hold their calls, so history conversion
 * keeps sending the model only their summary; they are never offered to the model.
 */
export const LEGACY_TOOL_NAMES = [
  'searchReservations',
  'reservationStats',
  'findGuest',
  'salesSummary',
  'revenueByTable',
  'paymentBreakdown',
  'discountsAndCancellations',
  'itemPerformance',
  'reorderInsights',
  'stockLevels',
  'wasteSummary',
  'voidsSummary',
  'lossFlags',
] as const;

/** The tool definitions this actor may call. Others are never sent to the model. */
export function allowedToolDefs(actor: Actor): AssistantToolDef[] {
  return ASSISTANT_TOOLS.filter((def) => actorCan(actor, def.permission));
}

/** Human list of what this actor can ask about, for the system prompt. */
export function allowedDomains(actor: Actor): string[] {
  return [...new Set(allowedToolDefs(actor).map((def) => def.domain))];
}

const summaryOnly = ({ output }: { output: ToolResult }) => ({
  type: 'json' as const,
  value: JSON.parse(JSON.stringify(output.summary)),
});

function toAiTool(def: AssistantToolDef, ctx: ToolContext) {
  // The zod schema is erased to `unknown` here: inferring through the generic def is too deep for tsc.
  return tool<unknown, ToolResult>({
    description: def.description,
    inputSchema: def.inputSchema as unknown as FlexibleSchema<unknown>,
    execute: (input) => def.execute(ctx, input),
    // The model only ever sees the compact summary; cards (with masked phones) go to the UI.
    toModelOutput: summaryOnly,
  });
}

function legacyTool() {
  return tool<unknown, ToolResult>({
    description: 'Retired tool, kept to read old chats.',
    inputSchema: z.object({}).passthrough() as unknown as FlexibleSchema<unknown>,
    execute: () => Promise.resolve(errorResult('TOOL_RETIRED')),
    toModelOutput: summaryOnly,
  });
}

/**
 * The AI SDK tool set. `all` builds every tool (used only to convert stored history, so older tool
 * results still go to the model as summaries even if the user has since lost a permission).
 */
export function buildTools(ctx: ToolContext, options: { all?: boolean } = {}): ToolSet {
  const defs = options.all ? ASSISTANT_TOOLS : allowedToolDefs(ctx.actor);
  const tools: ToolSet = Object.fromEntries(defs.map((def) => [def.name, toAiTool(def, ctx)]));
  if (options.all) for (const name of LEGACY_TOOL_NAMES) tools[name] = legacyTool();
  return tools;
}
