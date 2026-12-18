import type { Prisma } from '@rms/db';

import {
  lockOrderLifecycle,
  OrderLifecycleChangedError,
  retryOnOrderLifecycleChange,
} from './order-lifecycle';

const ORDER = { id: 'o1', tableId: 't7' };

/** A transaction whose order reads return `reads` in turn; records the lock statements. */
function fakeTx(reads: ({ reservationId: string | null } | null)[]) {
  const locks: string[] = [];
  const findFirst = jest.fn();
  for (const read of reads) findFirst.mockResolvedValueOnce(read && { ...ORDER, ...read });
  const tx = {
    order: { findFirst },
    $queryRaw: jest.fn((strings: TemplateStringsArray) => {
      locks.push(strings.join('?'));
      return Promise.resolve([]);
    }),
  } as unknown as Prisma.TransactionClient;
  return { tx, locks };
}

describe('lockOrderLifecycle', () => {
  it('locks reservation → table → order and returns the order', async () => {
    const { tx, locks } = fakeTx([{ reservationId: 'res-b' }, { reservationId: 'res-b' }]);
    await expect(lockOrderLifecycle(tx, 'r1', 'o1')).resolves.toEqual({
      ...ORDER,
      reservationId: 'res-b',
    });
    expect(locks.map((sql) => sql.match(/FROM (\w+)/)?.[1])).toEqual([
      'reservations',
      'restaurant_tables',
      'orders',
    ]);
  });

  it('fails instead of locking the reservation after the table and order', async () => {
    // A walk-in was attached to the order while this transaction waited for the table lock.
    const { tx, locks } = fakeTx([{ reservationId: null }, { reservationId: 'res-b' }]);
    await expect(lockOrderLifecycle(tx, 'r1', 'o1')).rejects.toBeInstanceOf(
      OrderLifecycleChangedError,
    );
    expect(locks.some((sql) => sql.includes('FROM reservations'))).toBe(false);
  });
});

describe('retryOnOrderLifecycleChange', () => {
  it('reruns the whole transaction when the order link changed', async () => {
    const transaction = jest
      .fn()
      .mockRejectedValueOnce(new OrderLifecycleChangedError())
      .mockResolvedValueOnce('done');
    await expect(retryOnOrderLifecycleChange(transaction)).resolves.toBe('done');
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it('gives up with a 409 after the last attempt', async () => {
    const transaction = jest.fn().mockRejectedValue(new OrderLifecycleChangedError());
    await expect(retryOnOrderLifecycleChange(transaction, 2)).rejects.toMatchObject({
      status: 409,
    });
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it('does not retry other errors', async () => {
    const transaction = jest.fn().mockRejectedValue(new Error('boom'));
    await expect(retryOnOrderLifecycleChange(transaction)).rejects.toThrow('boom');
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
