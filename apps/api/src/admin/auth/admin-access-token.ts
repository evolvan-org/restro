import jwt from 'jsonwebtoken';
import { z } from 'zod';

const ADMIN_AUDIENCE = 'admin';

const adminClaimsSchema = z.object({
  adminId: z.string().uuid(),
  authVersion: z.number().int().nonnegative(),
});

export type AdminClaims = z.infer<typeof adminClaimsSchema>;

export function signAdminToken(claims: AdminClaims, secret: string): string {
  return jwt.sign(claims, secret, {
    expiresIn: '12h',
    algorithm: 'HS256',
    audience: ADMIN_AUDIENCE,
  });
}

/** The claims of a valid admin token, or null for anything else (expired, forged, restaurant). */
export function verifyAdminToken(token: string, secret: string): AdminClaims | null {
  try {
    return adminClaimsSchema.parse(
      jwt.verify(token, secret, { algorithms: ['HS256'], audience: ADMIN_AUDIENCE }),
    );
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError || error instanceof z.ZodError) return null;
    throw error;
  }
}
