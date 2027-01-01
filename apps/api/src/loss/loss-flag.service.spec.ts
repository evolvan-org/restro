import { NotFoundException } from '@nestjs/common';
import { NotificationEntity, NotificationType, Prisma } from '@rms/db';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import type { NotificationsService } from '../notifications/notifications.service';
import { LossFlagService } from './loss-flag.service';
import type { LossFlagsRepository } from './loss-flags.repository';

const D = (value: string | number) => new Prisma.Decimal(value);
const actor: Actor = {
  userId: 'u-manager',
  restaurantId: 'r1',
  roleId: 'role',
  role: 'MANAGER',
  isOwner: false,
  permissions: [Permission.LOSS_READ, Permission.LOSS_MANAGE],
  emailVerifiedAt: null,
  features: [],
  subscription: null,
};

const config = {
  timezone: 'Asia/Kolkata',
  flagRepeatedVoids: 3,
  flagLargeDiscountPct: D(15),
  servicePeriods: [
    { name: 'Lunch', startMinute: 660, endMinute: 960 },
    { name: 'Evening', startMinute: 1080, endMinute: 0 },
  ],
};

function setup() {
  const repository = {
    restaurantFlagConfig: jest.fn().mockResolvedValue(config),
    cookedVoidsByIds: jest.fn().mockResolvedValue([]),
    cookedVoidsAround: jest.fn().mockResolvedValue([]),
    billForCancelFlag: jest.fn().mockResolvedValue(null),
    billForDiscountFlag: jest.fn().mockResolvedValue(null),
    upsertFlag: jest.fn().mockResolvedValue({ id: 'flag1', created: true }),
    linkToCase: jest.fn().mockResolvedValue(1),
    list: jest.fn().mockResolvedValue({ data: [], total: 0, newCount: 0 }),
    updateStatus: jest.fn(),
  };
  const notifications = {
    usersWith: jest.fn().mockResolvedValue(['u-owner', 'u-manager']),
    deliver: jest.fn().mockResolvedValue(undefined),
  };
  const service = new LossFlagService(
    repository as unknown as LossFlagsRepository,
    notifications as unknown as NotificationsService,
  );
  return { service, repository, notifications };
}

describe('LossFlagService', () => {
  it('raises VOID_AFTER_COOKING and REPEATED_VOIDS when a person reaches the shift limit', async () => {
    const { service, repository, notifications } = setup();
    const voidedAt = new Date('2026-12-02T15:00:00Z'); // 20:30 IST = Evening
    repository.cookedVoidsByIds.mockResolvedValue([
      {
        id: 'v3',
        kotId: 'k3',
        kotStatusAtVoid: 'PREPARING',
        quantity: 1,
        reasonName: 'Guest changed mind',
        voidedAt,
        voidedByUserId: 'u-manager',
        orderCaptainUserId: 'u-ravi',
        kot: { kotNumber: 'K-223' },
        kotItem: { componentMenuItem: null },
        orderItem: { nameSnapshot: 'Paneer tikka', menuItem: { name: 'Paneer tikka' } },
        voidedBy: { id: 'u-manager', name: 'Meera' },
        orderCaptain: { id: 'u-ravi', name: 'Ravi' },
      },
    ]);
    repository.cookedVoidsAround.mockResolvedValue([
      {
        id: 'v1',
        voidedAt: new Date('2026-12-02T14:00:00Z'),
        voidedByUserId: 'u-manager',
        orderCaptainUserId: 'u-ravi',
        kot: { kotNumber: 'K-221' },
      },
      {
        id: 'v2',
        voidedAt: new Date('2026-12-02T14:30:00Z'),
        voidedByUserId: 'u-other',
        orderCaptainUserId: 'u-ravi',
        kot: { kotNumber: 'K-222' },
      },
      {
        id: 'v3',
        voidedAt,
        voidedByUserId: 'u-manager',
        orderCaptainUserId: 'u-ravi',
        kot: { kotNumber: 'K-223' },
      },
    ]);
    let seq = 0;
    repository.upsertFlag.mockImplementation(() =>
      Promise.resolve({ id: `flag-${++seq}`, created: true }),
    );

    await service.onVoid('r1', ['v3']);

    // 1 VOID_AFTER_COOKING + 1 REPEATED_VOIDS for Ravi (Meera only has 2 in this shift).
    expect(repository.upsertFlag).toHaveBeenCalledTimes(2);
    expect(repository.upsertFlag).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        kind: 'VOID_AFTER_COOKING',
        dedupeKey: 'void:v3',
        subjectUserIds: ['u-manager', 'u-ravi'],
        servicePeriodName: 'Evening',
      }),
    );
    expect(repository.upsertFlag).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        kind: 'REPEATED_VOIDS',
        dedupeKey: 'repeated-voids:u-ravi:2026-12-02:Evening',
        subjectUserIds: ['u-ravi'],
      }),
    );
    expect(notifications.deliver).toHaveBeenCalledTimes(2);
    expect(notifications.deliver).toHaveBeenCalledWith(
      'r1',
      ['u-owner', 'u-manager'],
      expect.objectContaining({
        type: NotificationType.LOSS_FLAG,
        entity: NotificationEntity.LOSS_FLAG,
      }),
      expect.objectContaining({ url: '/inventory/loss?tab=flags' }),
    );
  });

  it('does not re-notify when upserting an existing dedupe key', async () => {
    const { service, repository, notifications } = setup();
    repository.upsertFlag.mockResolvedValue({ id: 'flag1', created: false });
    repository.billForDiscountFlag.mockResolvedValue({
      id: 'b1',
      billNumber: 'B-10',
      subtotal: D(1000),
      discountAmount: D(200),
    });

    await service.onDiscount('r1', 'b1', 'u-manager');

    expect(repository.upsertFlag).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'LARGE_DISCOUNT', dedupeKey: 'large-discount:b1' }),
    );
    expect(notifications.deliver).not.toHaveBeenCalled();
  });

  it('raises BILL_CANCELLED_AFTER_COOKING only when cooked KOT items exist', async () => {
    const { service, repository } = setup();
    repository.billForCancelFlag.mockResolvedValueOnce({
      id: 'b1',
      billNumber: 'B-1',
      totalAmount: D(500),
      cancellationReason: 'Mistake',
      order: { items: [{ kotItems: [] }] },
    });
    await service.onBillCancelled('r1', 'b1', 'u-manager');
    expect(repository.upsertFlag).not.toHaveBeenCalled();

    repository.billForCancelFlag.mockResolvedValueOnce({
      id: 'b2',
      billNumber: 'B-2',
      totalAmount: D(1200),
      cancellationReason: 'Guest walked out',
      order: { items: [{ kotItems: [{ kotId: 'k1', kot: { kotNumber: 'K-10' } }] }] },
    });
    await service.onBillCancelled('r1', 'b2', 'u-manager');
    expect(repository.upsertFlag).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'BILL_CANCELLED_AFTER_COOKING',
        dedupeKey: 'bill-cancelled:b2',
      }),
    );
  });

  it('raises LARGE_DISCOUNT only when discount meets threshold', async () => {
    const { service, repository } = setup();
    repository.billForDiscountFlag.mockResolvedValueOnce({
      id: 'b1',
      billNumber: 'B-1',
      subtotal: D(1000),
      discountAmount: D(149),
    });
    await service.onDiscount('r1', 'b1', 'u-manager');
    expect(repository.upsertFlag).not.toHaveBeenCalled();

    repository.billForDiscountFlag.mockResolvedValueOnce({
      id: 'b1',
      billNumber: 'B-1',
      subtotal: D(1000),
      discountAmount: D(150),
    });
    await service.onDiscount('r1', 'b1', 'u-manager');
    expect(repository.upsertFlag).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'LARGE_DISCOUNT', dedupeKey: 'large-discount:b1' }),
    );
  });

  it('swallows errors so business actions never fail', async () => {
    const { service, repository } = setup();
    repository.cookedVoidsByIds.mockRejectedValue(new Error('db down'));
    await expect(service.onVoid('r1', ['v1'])).resolves.toBeUndefined();
  });

  it('marks flag status and throws 404 when missing', async () => {
    const { service, repository } = setup();
    repository.updateStatus.mockResolvedValueOnce(null);
    await expect(service.updateStatus(actor, 'missing', { status: 'SEEN' })).rejects.toBeInstanceOf(
      NotFoundException,
    );

    const updated = { id: 'f1', status: 'DISMISSED' };
    repository.updateStatus.mockResolvedValueOnce(updated);
    await expect(service.updateStatus(actor, 'f1', { status: 'DISMISSED' })).resolves.toEqual(
      updated,
    );
  });
});
