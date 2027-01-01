import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { ProfileController } from './profile.controller';

function access(permissions: string[]): Promise<boolean> {
  const context = {
    getHandler: () => ProfileController.prototype.setApprovalPin,
    getClass: () => ProfileController,
    switchToHttp: () => ({ getRequest: () => ({ actor: { isOwner: false, permissions } }) }),
  } as unknown as ExecutionContext;
  return new PermissionsGuard(new Reflector()).canActivate(context);
}

describe('Setting an approval PIN', () => {
  it.each(['bill:approve-discount', 'bill:reprint', 'reservation:approve-unverified'])(
    'is allowed with only %s',
    async (key) => {
      await expect(access([key])).resolves.toBe(true);
    },
  );

  it('is refused without any of them', async () => {
    await expect(access(['bill:read'])).rejects.toBeInstanceOf(ForbiddenException);
  });
});
