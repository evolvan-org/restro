import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

import type { AdminActor, AdminRequest } from './admin-request';

/** The admin loaded by `AdminJwtGuard`; only available on routes that use it. */
export const CurrentAdmin = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AdminActor =>
    context.switchToHttp().getRequest<AdminRequest>().admin,
);
