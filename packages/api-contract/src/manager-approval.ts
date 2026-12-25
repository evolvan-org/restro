import { z } from 'zod';

/** A manager's email + approval PIN, entered on the actor's screen (REST-133). */
export const managerApprovalSchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Enter a valid email'),
    pin: z.string().regex(/^\d{4,6}$/, 'PIN is 4–6 digits'),
  })
  .strict();

export type ManagerApproval = z.infer<typeof managerApprovalSchema>;
