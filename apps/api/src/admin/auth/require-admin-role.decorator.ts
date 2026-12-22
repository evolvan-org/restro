import { type CustomDecorator, SetMetadata } from '@nestjs/common';
import type { PlatformAdminRoleValue } from '@rms/api-contract';

export const REQUIRED_ADMIN_ROLE_KEY = 'requiredAdminRole';

/** The platform role a route needs, checked by `AdminRoleGuard`. Every write needs SUPER_ADMIN. */
export const RequireAdminRole = (role: PlatformAdminRoleValue): CustomDecorator<string> =>
  SetMetadata(REQUIRED_ADMIN_ROLE_KEY, role);
