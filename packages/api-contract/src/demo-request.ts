import { z } from 'zod';

import { phoneNumberSchema, userEmailSchema, userNameSchema } from './user-fields';

/**
 * "Book a demo" lead form on the public site (REST-129). Self-serve registration is closed
 * before launch, so prospects leave their details here and the team follows up.
 */

export const DEMO_REQUEST_MESSAGE_MAX = 2000;
export const DEMO_REQUEST_OUTLETS_MAX = 1000;

const demoPhoneSchema = phoneNumberSchema.refine(
  (value) => value.length > 0,
  'Phone number is required',
);

export const demoRequestSchema = z
  .object({
    name: userNameSchema,
    email: userEmailSchema,
    phone: demoPhoneSchema,
    restaurantName: z
      .string()
      .trim()
      .min(1, 'Restaurant name is required')
      .max(255, 'Restaurant name is too long'),
    city: z.string().trim().min(1, 'City is required').max(120, 'City is too long'),
    outletCount: z
      .number({
        required_error: 'Enter your number of outlets',
        invalid_type_error: 'Enter your number of outlets',
      })
      .int('Enter a whole number')
      .min(1, 'At least 1 outlet')
      .max(DEMO_REQUEST_OUTLETS_MAX, `At most ${DEMO_REQUEST_OUTLETS_MAX} outlets`),
    message: z.string().trim().max(DEMO_REQUEST_MESSAGE_MAX, 'Message is too long').optional(),
    /** Honeypot: hidden in the UI, so real visitors leave it empty. A filled value is discarded. */
    website: z.string().max(255).optional(),
  })
  .strict();
export type DemoRequest = z.infer<typeof demoRequestSchema>;
