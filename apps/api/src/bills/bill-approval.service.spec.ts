import { ForbiddenException } from '@nestjs/common';
import { hash } from 'bcrypt';

import type { Actor } from '../common/auth/authenticated-request';
import type { RateLimitService } from '../common/rate-limit/rate-limit.service';
import { BillApprovalService } from './bill-approval.service';
import type { ApproverRecord, BillsRepository } from './bills.repository';

const reception = {
  userId: 'u1',
  restaurantId: 'r1',
  isOwner: false,
  permissions: ['bill:discount'],
} as unknown as Actor;
const manager = { ...reception, userId: 'm1', permissions: ['bill:approve-discount'] } as Actor;
const approval = { email: 'manager@example.com', pin: '2468' };

let pinHash: string;
beforeAll(async () => {
  pinHash = await hash('2468', 4);
});

function approver(overrides: Partial<ApproverRecord> = {}): ApproverRecord {
  return {
    id: 'm1',
    approvalPinHash: pinHash,
    role: {
      name: 'MANAGER',
      isOwner: false,
      permissions: [{ permissionKey: 'bill:approve-discount' }],
    },
    ...overrides,
  };
}

function setup(found: ApproverRecord | null) {
  const calls: string[] = [];
  const findApprover = jest.fn().mockResolvedValue(found);
  const consume = jest.fn(async () => {
    calls.push('consume');
  });
  const service = new BillApprovalService(
    { findApprover } as unknown as BillsRepository,
    { consume } as unknown as RateLimitService,
  );
  return { service, findApprover, consume, calls };
}

async function codeOf(promise: Promise<unknown>): Promise<unknown> {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(ForbiddenException);
  return ((error as ForbiddenException).getResponse() as { code?: string }).code;
}

describe('BillApprovalService (REST-133)', () => {
  it('returns the actor when they hold bill:approve-discount, without a lookup', async () => {
    const { service, findApprover } = setup(approver());
    await expect(service.approve(manager, undefined)).resolves.toBe('m1');
    expect(findApprover).not.toHaveBeenCalled();
  });

  it('asks for approval when none was sent', async () => {
    const { service } = setup(approver());
    await expect(codeOf(service.approve(reception, undefined))).resolves.toBe('APPROVAL_REQUIRED');
  });

  // Factories: the PIN hash only exists once beforeAll has run.
  it.each<[string, () => ApproverRecord | null, string]>([
    ['an unknown email', () => null, approval.pin],
    ['a wrong PIN', () => approver(), '1111'],
    ['the actor approving themselves', () => approver({ id: 'u1' }), approval.pin],
    [
      'an approver without the permission',
      () => approver({ role: { name: 'CAPTAIN', isOwner: false, permissions: [] } }),
      approval.pin,
    ],
    ['an approver with no PIN set', () => approver({ approvalPinHash: null }), approval.pin],
  ])('rejects %s with APPROVAL_INVALID', async (_label, found, pin) => {
    const { service } = setup(found());
    await expect(codeOf(service.approve(reception, { ...approval, pin }))).resolves.toBe(
      'APPROVAL_INVALID',
    );
  });

  it('returns the approver id for valid credentials', async () => {
    const { service, consume } = setup(approver());
    await expect(service.approve(reception, approval)).resolves.toBe('m1');
    expect(consume).toHaveBeenCalledWith('BILL_APPROVAL_PIN', 'm1', 5, 5 * 60_000);
  });

  it('counts the attempt before the PIN is compared', async () => {
    const { service, consume } = setup(approver());
    consume.mockRejectedValueOnce(new Error('rate limited'));
    await expect(service.approve(reception, { ...approval, pin: '1111' })).rejects.toThrow(
      'rate limited',
    );
  });

  it('rate-limits unknown emails by the typed email', async () => {
    const { service, consume } = setup(null);
    await service.approve(reception, approval).catch(() => undefined);
    expect(consume).toHaveBeenCalledWith('BILL_APPROVAL_PIN', approval.email, 5, 5 * 60_000);
  });
});

describe('BillApprovalService with bill:reprint (REST-134)', () => {
  it('returns the actor when they hold bill:reprint, without a lookup', async () => {
    const { service, findApprover } = setup(approver());
    const reprinter = { ...reception, permissions: ['bill:reprint'] } as unknown as Actor;
    await expect(service.approve(reprinter, undefined, 'bill:reprint')).resolves.toBe('u1');
    expect(findApprover).not.toHaveBeenCalled();
  });

  it('rejects an approver who holds only bill:approve-discount', async () => {
    const { service } = setup(approver());
    await expect(codeOf(service.approve(reception, approval, 'bill:reprint'))).resolves.toBe(
      'APPROVAL_INVALID',
    );
  });

  it('accepts an approver who holds bill:reprint', async () => {
    const { service } = setup(
      approver({
        role: { name: 'MANAGER', isOwner: false, permissions: [{ permissionKey: 'bill:reprint' }] },
      }),
    );
    await expect(service.approve(reception, approval, 'bill:reprint')).resolves.toBe('m1');
  });
});
