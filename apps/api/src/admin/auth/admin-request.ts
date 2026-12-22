import type { PlatformAdminRoleValue } from '@rms/api-contract';
import type { Request } from 'express';

/** The signed-in platform admin, loaded from the database on every request. */
export interface AdminActor {
  id: string;
  name: string;
  email: string;
  role: PlatformAdminRoleValue;
}

/** Request after `AdminJwtGuard`. Never carries a restaurant actor. */
export interface AdminRequest extends Request {
  admin: AdminActor;
}
