import type { PrismaService } from '../common/database/prisma.service';
import { TablesRepository } from './tables.repository';

describe('TablesRepository.updateStatus', () => {
  const restaurantId = 'r1';
  const tableId = 't1';
  const input = {
    fromStatusId: 'occupied',
    toStatusId: 'available',
    actorUserId: 'u1',
    checkActiveActivity: true,
    reason: 'Guests left',
  };

  function setup(orderStatus?: string, reservationStatus?: string) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ currentStatusId: input.fromStatusId }]),
      order: {
        findFirst: jest.fn(async ({ where }: { where: { status: { in: string[] } } }) =>
          orderStatus && where.status.in.includes(orderStatus) ? { id: 'order' } : null,
        ),
      },
      reservation: {
        findFirst: jest.fn(async ({ where }: { where: { status: string } }) =>
          reservationStatus === where.status ? { id: 'reservation' } : null,
        ),
      },
      restaurantTable: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      tableStatusAuditLog: { create: jest.fn().mockResolvedValue({ id: 'audit' }) },
    };
    const transaction = jest.fn((run: (client: typeof tx) => Promise<unknown>) => run(tx));
    const prisma = { $transaction: transaction } as unknown as PrismaService;
    return { repository: new TablesRepository(prisma), tx, transaction };
  }

  it.each([
    ['OPEN', undefined],
    ['SUBMITTED', undefined],
    [undefined, 'SEATED'],
  ])('blocks an active order (%s) or seated reservation (%s)', async (order, reservation) => {
    const { repository, tx } = setup(order, reservation);
    await expect(repository.updateStatus(restaurantId, tableId, input)).resolves.toBe(
      'active-activity',
    );
    expect(tx.restaurantTable.updateMany).not.toHaveBeenCalled();
    expect(tx.tableStatusAuditLog.create).not.toHaveBeenCalled();
  });

  it('ignores a booked reservation and records the change in the same transaction', async () => {
    const { repository, tx, transaction } = setup(undefined, 'BOOKED');
    await expect(repository.updateStatus(restaurantId, tableId, input)).resolves.toBe('updated');
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(tx.restaurantTable.updateMany).toHaveBeenCalledWith({
      where: { id: tableId, restaurantId, currentStatusId: 'occupied' },
      data: { currentStatusId: 'available', statusChangedAt: expect.any(Date) },
    });
    expect(tx.tableStatusAuditLog.create).toHaveBeenCalledWith({
      data: {
        restaurantId,
        tableId,
        fromStatusId: 'occupied',
        toStatusId: 'available',
        actorUserId: 'u1',
        isManual: true,
        reason: 'Guests left',
      },
    });
  });

  it('passes an audit insert failure through the transaction so Prisma rolls back the write', async () => {
    const { repository, tx, transaction } = setup();
    const failure = new Error('Could not insert audit entry');
    tx.tableStatusAuditLog.create.mockRejectedValue(failure);
    await expect(repository.updateStatus(restaurantId, tableId, input)).rejects.toBe(failure);
    await expect(transaction.mock.results[0]?.value).rejects.toBe(failure);
    expect(tx.restaurantTable.updateMany).toHaveBeenCalledTimes(1);
  });
});
