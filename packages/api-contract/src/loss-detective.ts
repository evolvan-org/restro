import { z } from 'zod';

import { paginatedResponseSchema, paginationQuerySchema } from './common';
import { inventoryBaseUnitSchema } from './inventory';

/*
 * Loss Detective reads and case actions (REST-94). `loss:read` reads everything; `loss:manage`
 * changes cases. Quantities are base units (g, ml, unit) as decimal strings; money is rupees.
 */

const id = z.string().uuid();
const timestamp = z.string().datetime();
const decimal = z.string();
const person = z.object({ id, name: z.string() }).strict();

/** "LD-0007". */
export function lossCaseLabel(number: number): string {
  return `LD-${String(number).padStart(4, '0')}`;
}

export const LOSS_ANALYSIS_STATUSES = ['CALCULATED', 'ANALYSING', 'DONE', 'FAILED'] as const;
export const LOSS_VARIANCE_STATUSES = [
  'OK',
  'WATCH',
  'CRITICAL',
  'CHECK',
  'NEEDS_COST',
  'FIRST_COUNT',
] as const;
export const LOSS_CASE_STATUSES = ['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED'] as const;
export const LOSS_CASE_CONFIDENCES = ['LOW', 'MEDIUM', 'HIGH'] as const;
/** What a resolved case turned out to be (REST-151 case file). */
export const LOSS_CASE_CAUSES = [
  'STAFF_MISUSE',
  'WASTE_NOT_LOGGED',
  'COUNT_ERROR',
  'SUPPLIER_SHORT',
  'RECIPE_WRONG',
  'UNEXPLAINED',
] as const;
export const LOSS_NARRATIVE_STATUSES = ['PENDING', 'READY', 'FAILED'] as const;
export const LOSS_CASE_EVENT_KINDS = [
  'COMPUTED',
  'OPENED',
  'VIEWED',
  'STATUS_CHANGED',
  'ASSIGNED',
  'NOTE',
  'ACTION',
  'EXPORTED',
  'NARRATIVE_READY',
  'NARRATIVE_FAILED',
] as const;
export const LOSS_EVIDENCE_TYPES = ['kot', 'bill', 'count', 'receipt', 'waste', 'void'] as const;
export const LOSS_FLAG_KINDS = [
  'VOID_AFTER_COOKING',
  'REPEATED_VOIDS',
  'BILL_CANCELLED_AFTER_COOKING',
  'LARGE_DISCOUNT',
] as const;
export const LOSS_FLAG_STATUSES = ['NEW', 'SEEN', 'DISMISSED'] as const;

export const lossAnalysisStatusSchema = z.enum(LOSS_ANALYSIS_STATUSES);
export const lossVarianceStatusSchema = z.enum(LOSS_VARIANCE_STATUSES);
export const lossCaseStatusSchema = z.enum(LOSS_CASE_STATUSES);
export const lossCaseConfidenceSchema = z.enum(LOSS_CASE_CONFIDENCES);
export const lossCaseCauseSchema = z.enum(LOSS_CASE_CAUSES);
export const lossNarrativeStatusSchema = z.enum(LOSS_NARRATIVE_STATUSES);
export const lossCaseEventKindSchema = z.enum(LOSS_CASE_EVENT_KINDS);
export const lossEvidenceTypeSchema = z.enum(LOSS_EVIDENCE_TYPES);
export const lossFlagKindSchema = z.enum(LOSS_FLAG_KINDS);
export const lossFlagStatusSchema = z.enum(LOSS_FLAG_STATUSES);

export const lossRecordRefSchema = z
  .object({ type: lossEvidenceTypeSchema, id, label: z.string() })
  .strict();

// ---- Analyses ------------------------------------------------------------------

export const lossAnalysisSummarySchema = z
  .object({
    id,
    countId: id,
    countLabel: z.string(),
    status: lossAnalysisStatusSchema,
    computedAt: timestamp,
    /** When a manager pressed Analyze (cases + AI summaries); null until then. */
    analysedAt: timestamp.nullable(),
    countedItems: z.number().int(),
    activeItems: z.number().int(),
    totalLoss: decimal,
    statuses: z.record(lossVarianceStatusSchema, z.number().int()),
  })
  .strict();

export const analyseLossAnalysisResponseSchema = z
  .object({ queued: z.number().int(), analysis: z.lazy(() => lossAnalysisDetailSchema) })
  .strict();
export type AnalyseLossAnalysisResponse = z.infer<typeof analyseLossAnalysisResponseSchema>;

export const lossAnalysisListQuerySchema = paginationQuerySchema.strict();
export const lossAnalysisListResponseSchema = paginatedResponseSchema(lossAnalysisSummarySchema);

export const lossVarianceRowSchema = z
  .object({
    id,
    stockItemId: id,
    name: z.string(),
    baseUnit: inventoryBaseUnitSchema,
    status: lossVarianceStatusSchema,
    windowStart: timestamp.nullable(),
    windowEnd: timestamp,
    opening: decimal.nullable(),
    received: decimal,
    waste: decimal,
    closing: decimal,
    actual: decimal.nullable(),
    theoretical: decimal,
    voidedCooked: decimal,
    variance: decimal.nullable(),
    variancePct: decimal.nullable(),
    tolerancePct: decimal,
    unitCost: decimal.nullable(),
    lossAmount: decimal.nullable(),
    caseId: id.nullable(),
    caseNumber: z.number().int().nullable(),
  })
  .strict();

export const lossCriticalCaseSummarySchema = z
  .object({
    id,
    number: z.number().int(),
    stockItemName: z.string(),
    status: lossCaseStatusSchema,
    lossAmount: decimal.nullable(),
    narrativeStatus: lossNarrativeStatusSchema,
    headline: z.string().nullable(),
  })
  .strict();

export const lossAnalysisDetailSchema = lossAnalysisSummarySchema
  .extend({
    countedBy: z.string().nullable(),
    /** Waste in this count's windows still awaiting review; Analyse is blocked while any exist. */
    pendingWaste: z.array(
      z
        .object({
          id,
          itemName: z.string(),
          reasonName: z.string(),
          /** Restaurant-local day, YYYY-MM-DD. */
          localDay: z.string(),
        })
        .strict(),
    ),
    kpis: z
      .object({
        totalLoss: decimal,
        critical: z.number().int(),
        watch: z.number().int(),
        check: z.number().int(),
        needsCost: z.number().int(),
        coveragePct: z.number(),
      })
      .strict(),
    variances: z.array(lossVarianceRowSchema),
    /** Up to six analyses ending with this one, oldest first. */
    trend: z.array(
      z
        .object({
          analysisId: id,
          countLabel: z.string(),
          computedAt: timestamp,
          totalLoss: decimal,
        })
        .strict(),
    ),
    summaryStatus: lossNarrativeStatusSchema.nullable(),
    summary: z.string().nullable(),
    criticalCases: z.array(lossCriticalCaseSummarySchema),
    topCase: z
      .object({
        id,
        number: z.number().int(),
        stockItemName: z.string(),
        lossAmount: decimal.nullable(),
        narrativeStatus: lossNarrativeStatusSchema,
        headline: z.string().nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();

const dishUsageSchema = z
  .object({
    menuItemId: id.nullable(),
    name: z.string(),
    variantName: z.string().nullable(),
    portions: z.number(),
    quantity: decimal,
  })
  .strict();

export const lossIngredientDetailSchema = z
  .object({
    analysisId: id,
    variance: lossVarianceRowSchema,
    voidOutcomes: z
      .object({
        unresolved: decimal,
        servedElsewhere: decimal,
        loggedAsWaste: decimal,
        returned: decimal,
      })
      .strict(),
    dishes: z.array(dishUsageSchema),
    /** Served and voided-after-cooking usage per local day × service period. */
    heatmap: z
      .object({
        periods: z.array(z.string()),
        cells: z.array(
          z
            .object({
              day: z.string(),
              weekday: z.string(),
              period: z.string(),
              served: decimal,
              voided: decimal,
            })
            .strict(),
        ),
      })
      .strict(),
    receipts: z.array(
      z
        .object({
          receiptId: id,
          label: z.string(),
          receivedAt: timestamp,
          quantity: decimal,
          match: z.enum(['MATCHED', 'SHORT', 'OVER', 'NO_PO']),
        })
        .strict(),
    ),
  })
  .strict();

// ---- Cases ---------------------------------------------------------------------

export const lossCaseSummarySchema = z
  .object({
    id,
    number: z.number().int(),
    status: lossCaseStatusSchema,
    confidence: lossCaseConfidenceSchema,
    stockItem: z.object({ id, name: z.string(), baseUnit: inventoryBaseUnitSchema }).strict(),
    analysisId: id,
    countLabel: z.string(),
    gapQuantity: decimal.nullable(),
    gapPct: decimal.nullable(),
    lossAmount: decimal.nullable(),
    narrativeStatus: lossNarrativeStatusSchema,
    headline: z.string().nullable(),
    assignee: person.nullable(),
    previousCaseId: id.nullable(),
    createdAt: timestamp,
  })
  .strict();

export const lossCaseListQuerySchema = paginationQuerySchema
  .extend({ status: lossCaseStatusSchema.optional(), stockItemId: id.optional() })
  .strict();
export const lossCaseListResponseSchema = paginatedResponseSchema(lossCaseSummarySchema);

export const lossCaseActionsStateSchema = z
  .object({
    recount: z.object({ countId: id, by: z.string(), at: timestamp }).strict().optional(),
    spotCount: z
      .object({ until: z.string(), days: z.number().int(), by: z.string(), at: timestamp })
      .strict()
      .optional(),
    checklist: z
      .record(z.string(), z.object({ done: z.boolean(), by: z.string(), at: timestamp }).strict())
      .optional(),
    /** Managers' own to-dos, after the suggested steps. */
    custom: z
      .array(
        z
          .object({ id, text: z.string(), done: z.boolean(), by: z.string(), at: timestamp })
          .strict(),
      )
      .optional(),
  })
  .strict();

/** One line of "Why we think so": a red flag, something ruled out, or not checked yet. */
export const lossCaseReasonSchema = z
  .object({
    kind: z.enum(['FLAG', 'OK', 'OPEN']),
    title: z.string(),
    detail: z.string(),
    /** The case file tab that shows the detail behind it. */
    tab: z.enum(['voids', 'checks', 'people']).nullable(),
  })
  .strict();

/**
 * A suggested next step, picked from the findings. RECOUNT, SPOT_COUNT and RESTRICT run an action;
 * TALK ticks per person; CHECK is a plain tick (key = its checklist key).
 */
export const lossCaseStepSchema = z
  .object({
    key: z.string(),
    kind: z.enum(['RECOUNT', 'SPOT_COUNT', 'RESTRICT', 'TALK', 'CHECK']),
    title: z.string(),
    why: z.string(),
    done: z.boolean(),
    /** TALK: who to talk to (ticked one by one). RESTRICT: who can be restricted, most tied first. */
    people: z.array(person.extend({ done: z.boolean() })),
  })
  .strict();

export const lossCaseBriefingSchema = z
  .object({ reasons: z.array(lossCaseReasonSchema), steps: z.array(lossCaseStepSchema) })
  .strict();

export const VOID_RESTRICTION_DAYS = [7, 14, 30] as const;

export const voidRestrictionSchema = z
  .object({
    id,
    user: person,
    days: z.number().int(),
    until: timestamp,
    active: z.boolean(),
    createdBy: person,
    createdAt: timestamp,
    liftedAt: timestamp.nullable(),
  })
  .strict();

export const lossCaseEventSchema = z
  .object({
    id,
    kind: lossCaseEventKindSchema,
    actor: person.nullable(),
    note: z.string().nullable(),
    data: z.record(z.unknown()),
    createdAt: timestamp,
  })
  .strict();

export const lossCaseEvidenceStepSchema = z
  .object({
    step: z.number().int(),
    findingType: z.string(),
    numbers: z.record(z.unknown()),
    records: z.array(lossRecordRefSchema),
  })
  .strict();

export const lossNarrativeStepSchema = z
  .object({
    findingId: z.string(),
    sentence: z.string(),
  })
  .strict();

export const lossNarrativeSchema = z
  .object({
    headline: z.string(),
    steps: z.array(lossNarrativeStepSchema),
    innocentExplanations: z.array(z.string()),
  })
  .strict();

export const lossCaseDetailSchema = lossCaseSummarySchema
  .extend({
    window: z.object({ start: timestamp, end: timestamp, days: z.number() }).strict(),
    estMonthlyFoodCost: decimal.nullable(),
    estMonthlyUnbilled: decimal.nullable(),
    actions: lossCaseActionsStateSchema,
    /** Findings, evidence and narrative stay hidden until the narrative is READY. */
    findings: z.record(z.unknown()).nullable(),
    evidence: z.array(lossCaseEvidenceStepSchema),
    narrative: lossNarrativeSchema.nullable(),
    events: z.array(lossCaseEventSchema),
    /** Set once resolved: what the loss turned out to be. */
    cause: lossCaseCauseSchema.nullable(),
    /** Plain-language reasons and suggested steps; null until the narrative is READY. */
    briefing: lossCaseBriefingSchema.nullable(),
    /** Void restrictions this case put in place, newest first. */
    voidRestrictions: z.array(voidRestrictionSchema),
  })
  .strict();

export const updateLossCaseStatusRequestSchema = z
  .object({
    status: lossCaseStatusSchema,
    note: z.string().trim().max(2000).optional(),
    /** Required to resolve: what it turned out to be. */
    cause: lossCaseCauseSchema.optional(),
  })
  .strict()
  .refine((input) => !['RESOLVED', 'DISMISSED'].includes(input.status) || Boolean(input.note), {
    message: 'Add a note to resolve or dismiss a case',
    path: ['note'],
  })
  .refine((input) => input.status !== 'RESOLVED' || Boolean(input.cause), {
    message: 'Pick what it turned out to be',
    path: ['cause'],
  });

export const assignLossCaseRequestSchema = z.object({ assigneeId: id.nullable() }).strict();

export const addLossCaseNoteRequestSchema = z
  .object({ note: z.string().trim().min(1, 'Write a note').max(2000) })
  .strict();

export const lossCaseActionRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('recount') }).strict(),
  z.object({ action: z.literal('spot-count'), days: z.number().int().min(1).max(30) }).strict(),
  z
    .object({
      action: z.literal('checklist'),
      /** A suggested step's key ("cctv", "supplier", …) or "talk". */
      item: z.string().regex(/^[a-z][a-z-]{0,39}$/),
      /** For "talk": the person talked to (one tick per person). */
      key: z.string().uuid().optional(),
      done: z.boolean(),
    })
    .strict(),
  z
    .object({
      action: z.literal('add-step'),
      text: z.string().trim().min(1, 'Write a step').max(200),
    })
    .strict(),
  z.object({ action: z.literal('toggle-step'), id, done: z.boolean() }).strict(),
  z.object({ action: z.literal('remove-step'), id }).strict(),
  z
    .object({
      action: z.literal('restrict-voids'),
      userId: id,
      days: z.union([z.literal(7), z.literal(14), z.literal(30)]),
    })
    .strict(),
  z.object({ action: z.literal('lift-restriction'), restrictionId: id }).strict(),
]);

/** PDF export is built in the browser; this only records it in the audit trail. */
export const exportLossCaseRequestSchema = z
  .object({
    appendix: z.boolean().optional(),
    anonymise: z.boolean().optional(),
    notes: z.boolean().optional(),
  })
  .strict();

// ---- Evidence drawer -------------------------------------------------------------

export const lossEvidenceSchema = z
  .object({
    type: lossEvidenceTypeSchema,
    id,
    title: z.string(),
    subtitle: z.string().nullable(),
    facts: z.array(z.object({ label: z.string(), value: z.string() }).strict()),
    lines: z.array(
      z.object({ label: z.string(), value: z.string(), note: z.string().nullable() }).strict(),
    ),
    timeline: z.array(
      z
        .object({
          at: timestamp,
          label: z.string(),
          actor: z.string().nullable(),
          detail: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();

// ---- Live flags -----------------------------------------------------------------

export const lossFlagSchema = z
  .object({
    id,
    kind: lossFlagKindSchema,
    title: z.string(),
    summary: z.string(),
    subjectUsers: z.array(person),
    occurredAt: timestamp,
    localDay: z.string(),
    servicePeriodName: z.string().nullable(),
    records: z.array(lossRecordRefSchema),
    status: lossFlagStatusSchema,
    caseId: id.nullable(),
    caseNumber: z.number().int().nullable(),
    seenAt: timestamp.nullable(),
    createdAt: timestamp,
  })
  .strict();

export const lossFlagListQuerySchema = paginationQuerySchema
  .extend({ status: lossFlagStatusSchema.optional() })
  .strict();

export const lossFlagListResponseSchema = paginatedResponseSchema(lossFlagSchema).extend({
  newCount: z.number().int().nonnegative(),
});

export const updateLossFlagStatusRequestSchema = z
  .object({
    status: z.enum(['SEEN', 'DISMISSED']),
  })
  .strict();

export type LossAnalysisStatus = z.infer<typeof lossAnalysisStatusSchema>;
export type LossVarianceStatus = z.infer<typeof lossVarianceStatusSchema>;
export type LossCaseStatus = z.infer<typeof lossCaseStatusSchema>;
export type LossCaseConfidence = z.infer<typeof lossCaseConfidenceSchema>;
export type LossNarrativeStatus = z.infer<typeof lossNarrativeStatusSchema>;
export type LossEvidenceType = z.infer<typeof lossEvidenceTypeSchema>;
export type LossRecordRef = z.infer<typeof lossRecordRefSchema>;
export type LossAnalysisSummary = z.infer<typeof lossAnalysisSummarySchema>;
export type LossAnalysisListQuery = z.infer<typeof lossAnalysisListQuerySchema>;
export type LossAnalysisListResponse = z.infer<typeof lossAnalysisListResponseSchema>;
export type LossVarianceRow = z.infer<typeof lossVarianceRowSchema>;
export type LossCriticalCaseSummary = z.infer<typeof lossCriticalCaseSummarySchema>;
export type LossAnalysisDetail = z.infer<typeof lossAnalysisDetailSchema>;
export type LossIngredientDetail = z.infer<typeof lossIngredientDetailSchema>;
export type LossCaseSummary = z.infer<typeof lossCaseSummarySchema>;
export type LossCaseListQuery = z.infer<typeof lossCaseListQuerySchema>;
export type LossCaseListResponse = z.infer<typeof lossCaseListResponseSchema>;
export type LossCaseActionsState = z.infer<typeof lossCaseActionsStateSchema>;
export type LossCaseEvent = z.infer<typeof lossCaseEventSchema>;
export type LossNarrativeStep = z.infer<typeof lossNarrativeStepSchema>;
export type LossNarrative = z.infer<typeof lossNarrativeSchema>;
export type LossCaseDetail = z.infer<typeof lossCaseDetailSchema>;
export type LossCaseCause = z.infer<typeof lossCaseCauseSchema>;
export type LossCaseReason = z.infer<typeof lossCaseReasonSchema>;
export type LossCaseStep = z.infer<typeof lossCaseStepSchema>;
export type LossCaseBriefing = z.infer<typeof lossCaseBriefingSchema>;
export type VoidRestriction = z.infer<typeof voidRestrictionSchema>;
export type UpdateLossCaseStatusRequest = z.infer<typeof updateLossCaseStatusRequestSchema>;
export type AssignLossCaseRequest = z.infer<typeof assignLossCaseRequestSchema>;
export type AddLossCaseNoteRequest = z.infer<typeof addLossCaseNoteRequestSchema>;
export type LossCaseActionRequest = z.infer<typeof lossCaseActionRequestSchema>;
export type ExportLossCaseRequest = z.infer<typeof exportLossCaseRequestSchema>;
export type LossEvidence = z.infer<typeof lossEvidenceSchema>;
export type LossFlagKind = z.infer<typeof lossFlagKindSchema>;
export type LossFlagStatus = z.infer<typeof lossFlagStatusSchema>;
export type LossFlag = z.infer<typeof lossFlagSchema>;
export type LossFlagListQuery = z.infer<typeof lossFlagListQuerySchema>;
export type LossFlagListResponse = z.infer<typeof lossFlagListResponseSchema>;
export type UpdateLossFlagStatusRequest = z.infer<typeof updateLossFlagStatusRequestSchema>;
