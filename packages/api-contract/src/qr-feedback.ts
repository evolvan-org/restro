import { z } from 'zod';

import { paginatedResponseSchema, paginationQuerySchema } from './common';
import { qrGuestIdentitySchema } from './qr-ordering';

export const QR_FEEDBACK_COMMENT_MAX = 500;
const qrFeedbackRatingSchema = z.number().int().min(1).max(5);

const qrFeedbackCriterionScoreSchema = z
  .object({ id: z.string().min(1).max(64), rating: qrFeedbackRatingSchema })
  .strict();

export const qrFeedbackRequestSchema = z
  .object({
    submissionId: z.string().uuid(),
    identity: qrGuestIdentitySchema.optional(),
    criteria: z.array(qrFeedbackCriterionScoreSchema).max(20).optional(),
    captainUserId: z.string().uuid().optional(),
    captainRating: qrFeedbackRatingSchema.optional(),
    captainNote: z.string().trim().max(QR_FEEDBACK_COMMENT_MAX).optional(),
    rating: qrFeedbackRatingSchema,
    comment: z.string().trim().max(QR_FEEDBACK_COMMENT_MAX).optional(),
  })
  .strict();

export const qrFeedbackListQuerySchema = paginationQuerySchema
  .extend({
    rating: z.coerce.number().pipe(qrFeedbackRatingSchema).optional(),
    captainUserId: z.string().uuid().optional(),
    tableId: z.string().uuid().optional(),
    sectionId: z.string().uuid().optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
  })
  .refine(({ from, to }) => !from || !to || Date.parse(from) <= Date.parse(to), {
    path: ['to'],
    message: 'End date must follow start date',
  });

export const qrFeedbackCriteriaSnapshotSchema = z.array(
  qrFeedbackCriterionScoreSchema.extend({ label: z.string() }),
);

const qrFeedbackAverageSchema = z.object({
  id: z.string(),
  label: z.string(),
  average: z.number(),
  count: z.number().int().nonnegative(),
});

export const qrFeedbackListResponseSchema = paginatedResponseSchema(
  z
    .object({
      id: z.string().uuid(),
      rating: qrFeedbackRatingSchema,
      comment: z.string().nullable(),
      criteria: qrFeedbackCriteriaSnapshotSchema,
      captainRating: qrFeedbackRatingSchema.nullable(),
      captainNote: z.string().nullable(),
      captain: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
      guest: z.object({ guestName: z.string(), phoneNumber: z.string() }).nullable(),
      orderId: z.string().uuid().nullable(),
      sessionId: z.string().uuid().nullable(),
      tableNumber: z.string(),
      section: z.string(),
      createdAt: z.string().datetime(),
    })
    .strict(),
).extend({
  options: z.object({
    captains: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
    tables: z.array(
      z.object({
        id: z.string().uuid(),
        number: z.string(),
        section: z.object({ id: z.string().uuid(), name: z.string() }),
      }),
    ),
  }),
  summary: z.object({
    average: z.number().nullable(),
    distribution: z.array(z.object({ rating: qrFeedbackRatingSchema, count: z.number().int() })),
    criteria: z.array(qrFeedbackAverageSchema),
    captains: z.array(qrFeedbackAverageSchema),
  }),
});

export type QrFeedbackRequest = z.infer<typeof qrFeedbackRequestSchema>;
export type QrFeedbackListQuery = z.infer<typeof qrFeedbackListQuerySchema>;
export type QrFeedbackListResponse = z.infer<typeof qrFeedbackListResponseSchema>;

const qrFeedbackLabelSchema = z.string().trim().min(1).max(80);
const qrFeedbackCriterionIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9_-]+$/);

const qrFeedbackCriterionSchema = z
  .object({ id: qrFeedbackCriterionIdSchema, label: qrFeedbackLabelSchema, enabled: z.boolean() })
  .strict();

export const qrFeedbackFormSchema = z
  .object({
    overallLabel: qrFeedbackLabelSchema,
    criteria: z.array(qrFeedbackCriterionSchema).max(20),
    captainEnabled: z.boolean(),
    captainNoteEnabled: z.boolean(),
    commentEnabled: z.boolean(),
    commentLabel: qrFeedbackLabelSchema,
  })
  .strict()
  .superRefine(({ criteria }, context) => {
    const ids = new Set<string>();
    criteria.forEach(({ id }, index) => {
      if (ids.has(id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['criteria', index, 'id'],
          message: 'Rating criteria must have unique IDs',
        });
      }
      ids.add(id);
    });
  });

export type QrFeedbackForm = z.infer<typeof qrFeedbackFormSchema>;

export const defaultQrFeedbackForm: QrFeedbackForm = {
  overallLabel: 'Overall Experience',
  criteria: [
    { id: 'food', label: 'Food', enabled: true },
    { id: 'service', label: 'Service', enabled: true },
    { id: 'ambience', label: 'Ambience', enabled: true },
  ],
  captainEnabled: true,
  captainNoteEnabled: false,
  commentEnabled: true,
  commentLabel: 'Any comments?',
};

export const qrFeedbackFormResponseSchema = z
  .object({
    form: qrFeedbackFormSchema,
    defaultCaptainId: z.string().uuid().nullable(),
    defaultCaptainName: z.string().nullable(),
    captains: z.array(z.object({ id: z.string().uuid(), name: z.string() }).strict()),
  })
  .strict();

export type QrFeedbackFormResponse = z.infer<typeof qrFeedbackFormResponseSchema>;
