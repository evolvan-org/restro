import { ForbiddenException, Injectable } from '@nestjs/common';
import { API_ERROR_CODES, type ManagerApproval } from '@rms/api-contract';
import { Permission } from '@rms/permissions';
import { compare } from 'bcrypt';

import { actorCan } from '../common/auth/actor-permissions';
import type { Actor } from '../common/auth/authenticated-request';
import { roleCan } from '../common/auth/role-access';
import { RateLimitService } from '../common/rate-limit/rate-limit.service';
import { BillsRepository } from './bills.repository';

const PIN_ATTEMPTS = 5;
const PIN_WINDOW_MS = 5 * 60_000;

/**
 * Synchronous manager approval for discounts above the staff limit and comps (REST-133): a manager
 * types their email and approval PIN on the actor's screen, inside the same request.
 */
@Injectable()
export class BillApprovalService {
  constructor(
    private readonly repository: BillsRepository,
    private readonly limits: RateLimitService,
  ) {}

  /**
   * Returns who approved: the actor when they hold `permission`, else a verified manager who holds it.
   * Defaults to bill:approve-discount (REST-133); reprints pass bill:reprint (REST-134).
   */
  async approve(
    actor: Actor,
    approval: ManagerApproval | undefined,
    permission: Permission = Permission.BILL_APPROVE_DISCOUNT,
  ): Promise<string> {
    if (actorCan(actor, permission)) return actor.userId;
    if (!approval) {
      throw new ForbiddenException({
        code: API_ERROR_CODES.APPROVAL_REQUIRED,
        message: "This needs a manager's approval",
      });
    }

    const approver = await this.repository.findApprover(actor.restaurantId, approval.email);
    // Counted per approver (or per typed email when unknown) before the PIN is checked.
    await this.limits.consume(
      'BILL_APPROVAL_PIN',
      approver?.id ?? approval.email,
      PIN_ATTEMPTS,
      PIN_WINDOW_MS,
    );

    const valid =
      approver !== null &&
      approver.approvalPinHash !== null &&
      approver.id !== actor.userId &&
      roleCan(approver.role, permission) &&
      (await compare(approval.pin, approver.approvalPinHash));
    if (!valid) {
      // 403, not 401: a wrong PIN must not look like the actor's session expiring.
      throw new ForbiddenException({
        code: API_ERROR_CODES.APPROVAL_INVALID,
        message: 'Manager email or PIN is incorrect',
      });
    }
    return approver.id;
  }
}
