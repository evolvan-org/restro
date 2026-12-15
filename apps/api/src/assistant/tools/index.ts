import { type FlexibleSchema, tool, type ToolSet } from 'ai';

import { actorCan } from '../../common/auth/actor-permissions';
import type { Actor } from '../../common/auth/authenticated-request';
import { discountsAndCancellations } from './discounts-and-cancellations.tool';
import { findGuest } from './find-guest.tool';
import { itemPerformance } from './item-performance.tool';
import { lossFlags } from './loss-flags.tool';
import { paymentBreakdown } from './payment-breakdown.tool';
import { reorderInsights } from './reorder-insights.tool';
import { reservationStats } from './reservation-stats.tool';
import { revenueByTable } from './revenue-by-table.tool';
import { salesSummary } from './sales-summary.tool';
import { searchReservations } from './search-reservations.tool';
import type { AssistantToolDef, ToolContext, ToolResult } from './shared';
import { stockLevels } from './stock-levels.tool';
import { voidsSummary } from './voids-summary.tool';
import { wasteSummary } from './waste-summary.tool';

export type { ToolContext, ToolResult } from './shared';

export const ASSISTANT_TOOLS: readonly AssistantToolDef[] = [
  searchReservations,
  reservationStats,
  findGuest,
  salesSummary,
  revenueByTable,
  paymentBreakdown,
  discountsAndCancellations,
  itemPerformance,
  reorderInsights,
  stockLevels,
  wasteSummary,
  voidsSummary,
  lossFlags,
] as AssistantToolDef[];

/** The tool definitions this actor may call. Others are never sent to the model. */
export function allowedToolDefs(actor: Actor): AssistantToolDef[] {
  return ASSISTANT_TOOLS.filter((def) => actorCan(actor, def.permission));
}

/** Human list of what this actor can ask about, for the system prompt. */
export function allowedDomains(actor: Actor): string[] {
  return [...new Set(allowedToolDefs(actor).map((def) => def.domain))];
}

function toAiTool(def: AssistantToolDef, ctx: ToolContext) {
  // The zod schema is erased to `unknown` here: inferring through the generic def is too deep for tsc.
  return tool<unknown, ToolResult>({
    description: def.description,
    inputSchema: def.inputSchema as unknown as FlexibleSchema<unknown>,
    execute: (input) => def.execute(ctx, input),
    // The model only ever sees the compact summary; cards (with masked phones) go to the UI.
    toModelOutput: ({ output }) => ({
      type: 'json' as const,
      value: JSON.parse(JSON.stringify(output.summary)),
    }),
  });
}

/**
 * The AI SDK tool set. `all` builds every tool (used only to convert stored history, so older tool
 * results still go to the model as summaries even if the user has since lost a permission).
 */
export function buildTools(ctx: ToolContext, options: { all?: boolean } = {}): ToolSet {
  const defs = options.all ? ASSISTANT_TOOLS : allowedToolDefs(ctx.actor);
  return Object.fromEntries(defs.map((def) => [def.name, toAiTool(def, ctx)]));
}
