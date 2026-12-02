import { Prisma } from '@rms/db';

import { wasteBaseQuantity } from './waste.service';

const d = (value: string) => new Prisma.Decimal(value);

describe('wasteBaseQuantity (REST-102 liquids)', () => {
  it('measures solids in kg or g only', () => {
    const tomato = { baseUnit: 'G' as const, unitVolumeMl: null };
    expect(wasteBaseQuantity(tomato, '1.5', 'KG')?.toFixed()).toBe('1500');
    expect(wasteBaseQuantity(tomato, '2', 'UNIT')).toBeNull();
  });

  it('logs bottles of a spirit stocked in ml', () => {
    const whisky = { baseUnit: 'ML' as const, unitVolumeMl: d('750') };
    expect(wasteBaseQuantity(whisky, '0.5', 'L')?.toFixed()).toBe('500');
    expect(wasteBaseQuantity(whisky, '2', 'UNIT')?.toFixed()).toBe('1500');
  });

  it('logs ml of a drink stocked as units', () => {
    const beer = { baseUnit: 'UNIT' as const, unitVolumeMl: d('330') };
    expect(wasteBaseQuantity(beer, '3', 'UNIT')?.toFixed()).toBe('3');
    expect(wasteBaseQuantity(beer, '660', 'ML')?.toFixed()).toBe('2');
    expect(wasteBaseQuantity(beer, '1', 'L')?.toFixed()).toBe('3.03');
  });

  it('refuses ml for a unit item without a size', () => {
    expect(wasteBaseQuantity({ baseUnit: 'UNIT', unitVolumeMl: null }, '300', 'ML')).toBeNull();
  });
});
