import type { PrismaService } from '../common/database/prisma.service';
import { TablesRepository } from './tables.repository';

describe('TablesRepository.findActiveBoard', () => {
  const active = { restaurantId: 'r1', isActive: true };
  const assigned = { ...active, captainUserId: 'u1' };

  function setup() {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      restaurantTable: { findMany },
    } as unknown as PrismaService;
    return { repository: new TablesRepository(prisma), findMany };
  }

  it('includes unassigned active merge members through either the primary or a linked table', async () => {
    const { repository, findMany } = setup();
    await repository.findActiveBoard('r1', 'u1', true);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ...active,
          OR: [
            { captainUserId: 'u1' },
            {
              captainUserId: null,
              OR: [
                { mergedTables: { some: assigned } },
                { mergedInto: { is: assigned } },
                { mergedInto: { is: { ...active, mergedTables: { some: assigned } } } },
              ],
            },
          ],
        },
      }),
    );
  });

  it('keeps the default captain scope and the full staff floor', async () => {
    const { repository, findMany } = setup();
    await repository.findActiveBoard('r1', 'u1');
    await repository.findActiveBoard('r1', undefined, true);

    expect(findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: assigned }));
    expect(findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: active }));
  });
});

describe('TablesRepository.updateStatus', () => {
  const restaurantId = 'r1';
  const tableId = 't1';
  const input = {
    fromStatusId: 'occupied',
    toStatusId: 'available',
    toStatusCode: 'AVAILABLE',
    actorUserId: 'u1',
    reason: 'Guests left',
  };

  function setup(captainUserId: string | null = null) {
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ currentStatusId: input.fromStatusId, captainUserId }]),
      restaurantTable: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      order: { findFirst: jest.fn().mockResolvedValue(null) },
      reservation: { findFirst: jest.fn().mockResolvedValue(null) },
      tableStatusAuditLog: { create: jest.fn().mockResolvedValue({ id: 'audit' }) },
    };
    const transaction = jest.fn((run: (client: typeof tx) => Promise<unknown>) => run(tx));
    const prisma = { $transaction: transaction } as unknown as PrismaService;
    return { repository: new TablesRepository(prisma), tx, transaction };
  }

  it('rejects a reassignment observed under the table lock before updating or auditing', async () => {
    const { repository, tx } = setup('other-captain');
    await expect(
      repository.updateStatus(restaurantId, tableId, {
        ...input,
        captainUserId: input.actorUserId,
      }),
    ).resolves.toBe('forbidden');
    expect(tx.restaurantTable.updateMany).not.toHaveBeenCalled();
    expect(tx.tableStatusAuditLog.create).not.toHaveBeenCalled();
  });

  it('records the change in the same transaction', async () => {
    const { repository, tx, transaction } = setup();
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
        createdAt: tx.restaurantTable.updateMany.mock.calls[0][0].data.statusChangedAt,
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
