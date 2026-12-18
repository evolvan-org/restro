import { Prisma } from '@rms/db';

import type { Dimension, Filter } from '../dataset';
import { inList, NAMES } from '../sql';

/** Groupings for facts joined to orders with ORDER_JOINS (t = table, s = section, ou = opened by). */
export const ORDER_DIMENSIONS: Record<'table' | 'section' | 'staff', Dimension> = {
  table: { label: 'Table', key: Prisma.sql`t.table_number`, nullLabel: 'No table' },
  section: { label: 'Section', key: Prisma.sql`s.name`, nullLabel: 'No section' },
  staff: { label: 'Opened by', key: Prisma.sql`ou.name`, nullLabel: 'Unknown' },
};

export const ORDER_FILTERS: Record<'table' | 'section' | 'staff', Filter> = {
  table: {
    kind: 'name',
    describe: 'Table number',
    candidates: NAMES.tables,
    condition: inList(Prisma.sql`t.table_number`),
  },
  section: {
    kind: 'name',
    describe: 'Dining section',
    candidates: NAMES.sections,
    condition: inList(Prisma.sql`s.name`),
  },
  staff: {
    kind: 'name',
    describe: 'Staff member who opened the order',
    candidates: NAMES.staff,
    condition: inList(Prisma.sql`ou.name`),
  },
};
