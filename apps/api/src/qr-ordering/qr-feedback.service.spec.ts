import { defaultQrFeedbackForm, qrFeedbackFormSchema } from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { PrismaService } from '../common/database/prisma.service';
import type { RateLimitService } from '../common/rate-limit/rate-limit.service';
import type { EntitlementsService } from '../entitlements/entitlements.service';
import { QrFeedbackService } from './qr-feedback.service';

function setup() {
  const tx = {
    qrGuest: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ id: 'visit-guest', guestId: 'guest', session: { orderId: 'order' } }),
    },
    guest: { upsert: jest.fn().mockResolvedValue({ id: 'guest' }) },
    qrFeedback: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    restaurantTable: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'table',
        restaurantId: 'tenant',
        captainUserId: 'assigned',
        restaurant: { qrFeedbackForm: null },
      }),
      findMany: jest.fn(),
    },
    qrFeedback: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn(),
    },
    user: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'assigned', name: 'Assigned' },
        { id: 'alternate', name: 'Alternate' },
      ]),
    },
    $transaction: jest.fn((callback: ((client: typeof tx) => unknown) | Promise<unknown>[]) =>
      typeof callback === 'function' ? callback(tx) : Promise.all(callback),
    ),
  };
  const service = new QrFeedbackService(
    prisma as unknown as PrismaService,
    { consume: jest.fn() } as unknown as RateLimitService,
    { assertActive: jest.fn() } as unknown as EntitlementsService,
  );
  return { service, prisma, tx };
}

describe('QR feedback', () => {
  it('offers eligible captains in the tenant and preselects the assigned captain', async () => {
    const { service, prisma } = setup();
    await expect(service.getGuestForm('token', 'ip')).resolves.toMatchObject({
      form: defaultQrFeedbackForm,
      defaultCaptainId: 'assigned',
      defaultCaptainName: 'Assigned',
      captains: [{ id: 'assigned' }, { id: 'alternate' }],
    });
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          restaurantId: 'tenant',
          status: 'ACTIVE',
          role: { permissions: { some: { permissionKey: Permission.TABLE_BE_CAPTAIN } } },
        },
      }),
    );
  });

  it('snapshots criterion labels and derives links from a table-scoped visit credential', async () => {
    const { service, tx } = setup();
    await expect(
      service.submit(
        'token',
        'ip',
        {
          submissionId: 'request',
          rating: 4,
          criteria: [{ id: 'food', rating: 5 }],
          captainUserId: 'alternate',
          captainRating: 4,
        },
        'secret',
      ),
    ).resolves.toEqual({ ok: true });
    expect(tx.qrGuest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          secretHash: expect.any(String),
          restaurantId: 'tenant',
          session: { tableId: 'table' },
        },
      }),
    );
    expect(tx.qrFeedback.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          guestId: 'guest',
          qrGuestId: 'visit-guest',
          orderId: 'order',
          captainUserId: 'alternate',
          captainRating: 4,
          criteria: [{ id: 'food', label: 'Food', rating: 5 }],
        }),
      ],
      skipDuplicates: true,
    });
  });

  it('rejects unknown captains and duplicate criterion IDs', async () => {
    const { service } = setup();
    await expect(
      service.submit(
        'token',
        'ip',
        { submissionId: 'request', rating: 4, captainUserId: 'foreign', captainRating: 5 },
        'secret',
      ),
    ).rejects.toThrow('Select an available captain');
    expect(
      qrFeedbackFormSchema.safeParse({
        ...defaultQrFeedbackForm,
        criteria: [
          { id: 'food', label: 'Food', enabled: true },
          { id: 'food', label: 'Taste', enabled: false },
        ],
      }).success,
    ).toBe(false);
  });

  it('aggregates captain and criterion scores independently of feed pagination', async () => {
    const { service, prisma } = setup();
    const captain = { id: 'assigned', name: 'Assigned' };
    prisma.qrFeedback.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        captain,
        rating: 4,
        captainRating: 3,
        criteria: [{ id: 'food', label: 'Food', rating: 4 }],
      },
      {
        captain,
        rating: 4,
        captainRating: 5,
        criteria: [{ id: 'food', label: 'Cuisine', rating: 5 }],
      },
    ]);
    prisma.restaurantTable.findMany.mockResolvedValue([]);
    await expect(service.list('tenant', { page: 2, pageSize: 1 })).resolves.toMatchObject({
      data: [],
      summary: {
        average: 4,
        captains: [{ id: 'assigned', average: 4, count: 2 }],
        criteria: [{ id: 'food', label: 'Cuisine', average: 4.5, count: 2 }],
      },
    });
  });
});
