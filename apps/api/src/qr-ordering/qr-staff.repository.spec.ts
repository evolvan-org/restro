import type { PrismaService } from '../common/database/prisma.service';
import { QrStaffRepository } from './qr-staff.repository';

describe('QrStaffRepository bill requests', () => {
  const finishedOrder = { NOT: { order: { is: { status: 'COMPLETED' } } } };

  function setup() {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      restaurantTable: { findMany: jest.fn().mockResolvedValue([]) },
      qrRound: { findMany: jest.fn().mockResolvedValue([]) },
      qrSession: { findMany },
      $transaction: jest.fn((queries: Promise<unknown>[]) => Promise.all(queries)),
    };
    return { repository: new QrStaffRepository(prisma as unknown as PrismaService), findMany };
  }

  it('drops "Bill requested" from the floor once the visit’s order is paid', async () => {
    const { repository, findMany } = setup();
    await repository.floor('r1');
    expect(findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        restaurantId: 'r1',
        status: 'OPEN',
        billRequestedAt: { not: null },
        ...finishedOrder,
      }),
      select: { tableId: true },
    });
  });

  it('keeps paid visits off the QR orders bill queue', async () => {
    const { repository, findMany } = setup();
    await repository.findBillRequests('r1', null);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining(finishedOrder) }),
    );
  });
});
