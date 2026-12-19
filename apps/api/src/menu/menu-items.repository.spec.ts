import { Prisma } from '@rms/db';

import type { PrismaService } from '../common/database/prisma.service';
import type { StockItemsRepository } from '../stock/stock-items.repository';
import { MenuItemsRepository } from './menu-items.repository';

const RESTAURANT = 'r1';
const ITEM = 'item-1';

function setup(existing: { id: string; name: string }[]) {
  const tx = {
    menuItemVariant: {
      findMany: jest.fn().mockResolvedValue(existing),
      update: jest.fn().mockResolvedValue(undefined),
      create: jest.fn().mockResolvedValue({ id: 'new-variant' }),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const repository = new MenuItemsRepository({} as PrismaService, {} as StockItemsRepository);
  // The recipe write is covered elsewhere; here we only check when it is asked for.
  const replaceRecipe = jest
    .spyOn(
      repository as unknown as { replaceRecipe: (...args: unknown[]) => Promise<void> },
      'replaceRecipe',
    )
    .mockResolvedValue(undefined);
  return { tx, repository, replaceRecipe };
}

describe('MenuItemsRepository.replaceVariants (REST-158)', () => {
  it('keeps a matched portion’s stored recipe when the input has no recipe key', async () => {
    const { tx, repository, replaceRecipe } = setup([{ id: 'v-60', name: '60 ml' }]);
    await repository.replaceVariants(tx as unknown as Prisma.TransactionClient, RESTAURANT, ITEM, [
      { name: '60 ml', price: '290', portionFactor: '1' },
      { name: 'Bottle (750 ml)', price: '6000', portionFactor: '12.5', recipe: [] },
    ]);
    expect(tx.menuItemVariant.update).toHaveBeenCalledWith({
      where: { id: 'v-60' },
      data: expect.objectContaining({ name: '60 ml', portionFactor: new Prisma.Decimal(1) }),
    });
    expect(replaceRecipe).toHaveBeenCalledTimes(1);
    expect(replaceRecipe).toHaveBeenCalledWith(tx, RESTAURANT, ITEM, 'new-variant', []);
  });

  it('uses an explicit factor over the name, so a "Full" bottle is not one peg', async () => {
    const { tx, repository } = setup([]);
    await repository.replaceVariants(tx as unknown as Prisma.TransactionClient, RESTAURANT, ITEM, [
      { name: '60 ml', price: '290', portionFactor: '1' },
      { name: 'Full', price: '6000', portionFactor: '12.5' },
    ]);
    expect(tx.menuItemVariant.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ name: 'Full', portionFactor: new Prisma.Decimal('12.5') }),
      select: { id: true },
    });
  });

  it('matches re-run portions by name and deactivates the dropped ones', async () => {
    const { tx, repository } = setup([
      { id: 'v-30', name: '30 ml' },
      { id: 'v-half', name: 'Half' },
    ]);
    await repository.replaceVariants(tx as unknown as Prisma.TransactionClient, RESTAURANT, ITEM, [
      { name: '30 ML', price: '160', portionFactor: '0.5' },
      { name: '60 ml', price: '300', portionFactor: '1' },
    ]);
    expect(tx.menuItemVariant.update).toHaveBeenCalledWith({
      where: { id: 'v-30' },
      data: expect.objectContaining({ price: new Prisma.Decimal('160') }),
    });
    expect(tx.menuItemVariant.updateMany).toHaveBeenCalledWith({
      where: { menuItemId: ITEM, restaurantId: RESTAURANT, id: { notIn: ['v-30', 'new-variant'] } },
      data: { isActive: false },
    });
  });
});
