/**
 * Creates a Master Admin account, or updates the one with that email (name, role and password; it
 * is re-enabled and its issued tokens stop working).
 *
 *   ADMIN_PASSWORD=... yarn workspace @rms/api admin:create --email a@b.com --name "Asha K" --role SUPER_ADMIN
 *
 * In the production container: node apps/api/dist/scripts/create-platform-admin.js, same arguments.
 * The password comes from the environment only, so it never shows up in the process list.
 */
import { parseArgs } from 'node:util';

import { platformAdminRoleSchema, userEmailSchema, userNameSchema } from '@rms/api-contract';
import { PrismaClient } from '@rms/db';
import { hash } from 'bcrypt';
import { z } from 'zod';

import { BCRYPT_ROUNDS } from '../common/auth/password';
import { loadRootEnv } from './loss-scenario/support';

const inputSchema = z.object({
  email: userEmailSchema,
  name: userNameSchema,
  role: platformAdminRoleSchema,
  password: z
    .string({ required_error: 'Set ADMIN_PASSWORD in the environment' })
    .min(12, 'ADMIN_PASSWORD must be at least 12 characters')
    .refine(
      (value) => Buffer.byteLength(value) <= 72,
      'ADMIN_PASSWORD must be 72 bytes or fewer (bcrypt ignores the rest)',
    ),
});

async function main(): Promise<void> {
  loadRootEnv();
  const { values } = parseArgs({
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      role: { type: 'string', default: 'SUPPORT' },
    },
  });
  const parsed = inputSchema.safeParse({ ...values, password: process.env.ADMIN_PASSWORD });
  if (!parsed.success) {
    throw new Error(
      parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('\n'),
    );
  }

  const { email, name, role, password } = parsed.data;
  const passwordHash = await hash(password, BCRYPT_ROUNDS);
  const db = new PrismaClient();
  try {
    const admin = await db.platformAdmin.upsert({
      where: { email },
      create: { email, name, role, passwordHash },
      update: { name, role, passwordHash, status: 'ACTIVE', authVersion: { increment: 1 } },
      select: { id: true, email: true, role: true },
    });
    process.stdout.write(`Platform admin ready: ${admin.email} (${admin.role}, ${admin.id})\n`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
