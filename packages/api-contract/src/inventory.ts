import { z } from 'zod';

import { dateOnlySchema, paginatedResponseSchema, paginationQuerySchema } from './common';
import { unitSchema } from './stock-items';

const id = z.string().uuid();
const timestamp = z.string().datetime();
const quantity = z.string().regex(/^\d{1,9}(?:\.\d{1,3})?$/, 'Enter up to 3 decimal places');
const positive = quantity.refine(
  (value) => Number(value) > 0,
  'Quantity must be greater than zero',
);
const signedQuantity = z
  .string()
  .regex(/^-?\d{1,9}(?:\.\d{1,3})?$/, 'Enter up to 3 decimal places');
const cost = z.string().regex(/^\d{1,10}(?:\.\d{1,8})?$/, 'Enter up to 8 decimal places');
const reason = z.string().trim().min(1, 'Enter a reason').max(500);
const notes = z.string().trim().max(500);
const decimal = z.string();
const dateOnly = dateOnlySchema;
/** Prep-waste allowance in percent (REST-102), as a decimal string with up to 2 places. */
export const wasteBufferPctSchema = z
  .string()
  .regex(/^\d{1,3}(?:\.\d{1,2})?$/, 'Enter a percentage with up to 2 decimal places')
  .refine((value) => Number(value) <= 100, 'Buffer cannot be more than 100%');

export const inventoryBaseUnitSchema = z.enum(['G', 'ML', 'UNIT']);
export const inventoryMovementKindSchema = z.enum([
  'OPENING',
  'ADJUSTMENT',
  'RECEIPT',
  'WASTE',
  'USAGE',
  'SALE',
  'SALE_REVERSAL',
]);
/** Days ahead an on-hand batch's expiry makes its ingredient "expiring" (expired ones count too). */
export const INVENTORY_EXPIRING_DAYS = 3;
export const inventoryItemStatusFilterSchema = z.enum([
  'ACTIVE',
  'ARCHIVED',
  'LOW_STOCK',
  'EXPIRING',
  'RECOUNT',
  'NEEDS_SETUP',
]);
export const inventoryItemFilterSchema = z.object({
  q: z.string().trim().max(150).optional(),
  status: inventoryItemStatusFilterSchema.default('ACTIVE'),
});
export const inventoryItemQuerySchema = paginationQuerySchema.merge(inventoryItemFilterSchema);
export const inventoryListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(150).optional(),
});
export const inventoryBatchQuerySchema = paginationQuerySchema.extend({
  status: z.enum(['ON_HAND', 'EXPIRED', 'ALL']).default('ON_HAND'),
  /** One ingredient's batches, earliest expiry first. */
  stockItemId: id.optional(),
});
export const inventoryMovementQuerySchema = paginationQuerySchema.extend({
  stockItemId: id.optional(),
  kind: inventoryMovementKindSchema.optional(),
});

const itemFields = {
  name: z.string().trim().min(1, 'Enter an ingredient name').max(150),
  sku: z.string().trim().max(60),
  baseUnit: inventoryBaseUnitSchema,
  reorderLevel: quantity,
  /** Default buffer for recipe lines using this ingredient; omitted keeps the stored value (0 new). */
  wasteBufferPct: wasteBufferPctSchema.optional(),
  /** Liquids (ml or unit base): ml in one bottle or can; null clears it, omitted keeps it. */
  unitVolumeMl: z
    .string()
    .regex(/^\d{1,6}(?:\.\d{1,3})?$/, 'Enter the size in ml (up to 3 decimals)')
    .refine((value) => Number(value) > 0, 'Size must be greater than zero')
    .nullable()
    .optional(),
  /** Where it is kept ("Walk-in"); the stock count sheet groups by it. Blank or null clears it. */
  storageArea: z
    .string()
    .trim()
    .max(60, 'Use at most 60 characters')
    .nullable()
    .optional()
    .transform((value) => (value === '' ? null : value)),
  /** Loss Detective tolerance override (percent); null uses the restaurant default. */
  lossTolerancePct: wasteBufferPctSchema.nullable().optional(),
};
export const createInventoryItemSchema = z.object(itemFields).strict();
export const updateInventoryItemSchema = z
  .object({
    ...itemFields,
    isActive: z.boolean(),
  })
  .strict();

export const inventoryItemSchema = z.object({
  id,
  name: z.string(),
  sku: z.string().nullable(),
  baseUnit: inventoryBaseUnitSchema.nullable(),
  reorderLevel: decimal,
  currentStock: decimal,
  averageUnitCost: decimal.nullable(),
  openedAt: timestamp.nullable(),
  isActive: z.boolean(),
  lowStock: z.boolean(),
  wasteBufferPct: decimal,
  /** ml in one unit for liquids; null when not set. */
  unitVolumeMl: decimal.nullable(),
  /** Stock went below zero or a waste entry was disputed; cleared by a stock adjustment. */
  recountNeeded: z.boolean(),
  storageArea: z.string().nullable(),
  /** null = the restaurant's Loss Detective tolerance. */
  lossTolerancePct: decimal.nullable(),
  /** Daily spot count asked for until this local date (YYYY-MM-DD). */
  spotCountUntil: z.string().nullable(),
});
/** A row of the ingredient list: the item plus what the list and detail panel show about it. */
export const inventoryListItemSchema = inventoryItemSchema.extend({
  /** An on-hand batch expires within INVENTORY_EXPIRING_DAYS, or already has. */
  expiringSoon: z.boolean(),
  /** Supplier on the ingredient's latest goods receipt; null when never received. */
  lastSupplier: z.object({ id, name: z.string() }).nullable(),
});
export const inventoryItemsSchema = paginatedResponseSchema(inventoryListItemSchema);
export const inventoryItemSummaryQuerySchema = z.object({
  q: z.string().trim().max(150).optional(),
});
const count = z.number().int().nonnegative();
/** Ingredient count per status filter (the list's chips) and open purchase orders. */
export const inventoryItemSummarySchema = z.object({
  counts: z.object({
    ACTIVE: count,
    ARCHIVED: count,
    LOW_STOCK: count,
    EXPIRING: count,
    RECOUNT: count,
    NEEDS_SETUP: count,
  }),
  openPurchaseOrders: count,
  /** Deliveries whose price is waiting for a review. */
  openPriceChanges: count,
});

export const INVENTORY_CSV_MAX_BYTES = 256 * 1024;
export const INVENTORY_CSV_MAX_ROWS = 200;
export const inventoryCsvItemSchema = createInventoryItemSchema
  .omit({ wasteBufferPct: true, unitVolumeMl: true, storageArea: true, lossTolerancePct: true })
  .extend({
    id: id.optional(),
    sku: itemFields.sku.optional(),
    baseUnit: itemFields.baseUnit.optional(),
  });
export const inventoryCsvImportResultSchema = z.object({
  created: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
  opened: z.number().int().nonnegative(),
  adjusted: z.number().int().nonnegative(),
});

export const openingStockSchema = z
  .object({
    quantity,
    unitCost: cost,
    reason,
  })
  .strict();
export const adjustInventoryStockSchema = z
  .object({
    quantity: signedQuantity.refine((value) => Number(value) !== 0, 'Enter a non-zero quantity'),
    unitCost: cost.optional(),
    reason,
  })
  .strict();

const stockIdentity = z.object({
  id,
  name: z.string(),
  baseUnit: inventoryBaseUnitSchema.nullable(),
});
export const inventoryBatchSchema = z.object({
  id,
  stockItem: stockIdentity,
  batchNumber: z.string(),
  quantityReceived: decimal,
  quantityRemaining: decimal,
  unitCost: decimal,
  expiryDate: dateOnly.nullable(),
  receivedAt: timestamp,
  expired: z.boolean(),
});
export const inventoryBatchesSchema = paginatedResponseSchema(inventoryBatchSchema);
export const inventoryMovementSchema = z.object({
  id,
  stockItem: stockIdentity,
  batchNumber: z.string().nullable(),
  kind: inventoryMovementKindSchema,
  quantity: decimal,
  unitCost: decimal.nullable(),
  reason: z.string(),
  actorName: z.string(),
  receiptId: id.nullable(),
  kotItemId: id.nullable().optional(),
  createdAt: timestamp,
});
export const inventoryMovementsSchema = paginatedResponseSchema(inventoryMovementSchema);

export const inventoryPackageUnits = ['PACK', 'BOX', 'BAG'] as const;
export const inventorySupplyUnitSchema = z.enum([...unitSchema.options, ...inventoryPackageUnits], {
  errorMap: () => ({ message: 'Select a supplier unit' }),
});
export const inventorySupplyMeasures = {
  G: { baseUnit: 'G', factor: 1 },
  KG: { baseUnit: 'G', factor: 1000 },
  ML: { baseUnit: 'ML', factor: 1 },
  L: { baseUnit: 'ML', factor: 1000 },
  UNIT: { baseUnit: 'UNIT', factor: 1 },
} as const;

export function isInventoryPackageUnit(
  unit: string | undefined | null,
): unit is (typeof inventoryPackageUnits)[number] {
  return unit === 'PACK' || unit === 'BOX' || unit === 'BAG';
}

const inventoryPackageSizeSchema = z
  .object({
    quantity: positive,
    unit: unitSchema,
  })
  .strict();

function checkPackageSize(
  line: {
    unit?: z.infer<typeof inventorySupplyUnitSchema>;
    packageSize?: z.infer<typeof inventoryPackageSizeSchema>;
  },
  context: z.RefinementCtx,
): void {
  const packaged = isInventoryPackageUnit(line.unit);
  if (packaged === Boolean(line.packageSize)) return;
  context.addIssue({
    code: 'custom',
    path: ['packageSize'],
    message: packaged
      ? 'Enter the quantity and unit in one package'
      : 'Choose a package unit to set package contents',
  });
}

/** Most set prices saved at once; also the most rows a rate card may have. */
export const SUPPLIER_PRICES_MAX = 200;
export const supplierSetPriceInputSchema = z
  .object({
    stockItemId: id,
    unitCost: cost.refine((value) => Number(value) > 0, 'Enter a price greater than zero'),
    unit: inventorySupplyUnitSchema,
    packageSize: inventoryPackageSizeSchema.optional(),
  })
  .strict()
  .superRefine(checkPackageSize);
const setPriceListSchema = z
  .array(supplierSetPriceInputSchema)
  .max(SUPPLIER_PRICES_MAX, `Save at most ${SUPPLIER_PRICES_MAX} prices at once`)
  .superRefine((prices, context) => {
    const seen = new Set<string>();
    prices.forEach(({ stockItemId }, index) => {
      if (seen.has(stockItemId)) {
        context.addIssue({
          code: 'custom',
          path: [index, 'stockItemId'],
          message: 'Each ingredient can have one set price',
        });
      }
      seen.add(stockItemId);
    });
  });
export const setSupplierPricesSchema = z
  .object({
    source: z.enum(['MANUAL', 'RATE_CARD']),
    prices: setPriceListSchema.refine((prices) => prices.length > 0, 'Add at least one price'),
  })
  .strict();

const supplierFields = {
  name: z.string().trim().min(1, 'Enter a supplier name').max(150),
  contactName: z.string().trim().max(150),
  email: z.union([z.string().trim().max(255).email(), z.literal('')]),
  phone: z.string().trim().max(30),
  address: z.string().trim().max(500),
};
/** Reference-only payment and order terms; omitted keeps the stored value. */
const supplierTermsFields = {
  creditDays: z
    .number({ invalid_type_error: 'Enter whole days' })
    .int('Enter whole days')
    .min(0, 'Enter 0 to 365 days')
    .max(365, 'Enter 0 to 365 days')
    .nullable()
    .optional(),
  deliveryDays: z.string().trim().max(100).optional(),
  minimumOrder: z
    .string()
    .regex(/^\d{1,10}(?:\.\d{1,2})?$/, 'Enter an amount with up to 2 decimals')
    .nullable()
    .optional(),
  /** Bank account or UPI ID, as free text. */
  paymentDetails: z.string().trim().max(500).optional(),
};
/** Canonical GSTIN: 2-digit state code, PAN, entity number, `Z`, checksum. */
export const SUPPLIER_GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const gstinInput = z
  .string()
  .trim()
  .toUpperCase()
  .refine(
    (value) => !value || SUPPLIER_GSTIN_PATTERN.test(value),
    'Enter a valid 15-character GSTIN',
  )
  .transform((value) => value || null)
  // The web app sends the parsed value, so a blank GSTIN reaches the API as null.
  .nullable();
export const createInventorySupplierSchema = z
  .object({
    ...supplierFields,
    ...supplierTermsFields,
    gstin: gstinInput.optional(),
    /** The price list, saved with the supplier or not at all. */
    prices: setPriceListSchema.optional(),
  })
  .strict();
export const updateInventorySupplierSchema = z
  .object({
    ...supplierFields,
    ...supplierTermsFields,
    gstin: gstinInput.optional(),
    isActive: z.boolean(),
  })
  .strict();
export const inventorySupplierSchema = z.object({
  id,
  ...supplierFields,
  gstin: z.string().nullable(),
  creditDays: z.number().int().nullable(),
  deliveryDays: z.string(),
  minimumOrder: decimal.nullable(),
  paymentDetails: z.string(),
  isActive: z.boolean(),
});
/** A row of the supplier list. */
export const inventorySupplierListItemSchema = inventorySupplierSchema.extend({
  /** Active ingredients with a set price from this supplier. */
  priceCount: count,
  /** Deliveries from this supplier waiting for a price review. */
  openPriceChanges: count,
});
export const inventoryOptionsSchema = z.object({
  items: z.array(
    z.object({
      id,
      name: z.string(),
      baseUnit: inventoryBaseUnitSchema,
      opened: z.boolean(),
    }),
  ),
  suppliers: z.array(z.object({ id, name: z.string() })),
});
export const inventorySupplierQuerySchema = inventoryListQuerySchema.extend({
  status: z.enum(['ACTIVE', 'ARCHIVED']).default('ACTIVE'),
});
export const inventorySuppliersSchema = paginatedResponseSchema(inventorySupplierListItemSchema);

export const inventoryPurchaseStatusSchema = z.enum([
  'DRAFT',
  'SENT',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CANCELLED',
]);
const supplyLineSchema = z
  .object({
    stockItemId: id,
    quantity: positive,
    unitCost: cost,
    unit: inventorySupplyUnitSchema
      .optional()
      .describe('Supplier unit. Defaults to the PO line unit or the ingredient base unit.'),
    packageSize: inventoryPackageSizeSchema.optional(),
  })
  .strict();

export const supplierPriceQuerySchema = z.object({
  supplierId: id,
  stockItemIds: z
    .string()
    .max(50 * 37)
    .transform((value) => value.split(','))
    .pipe(z.array(id).min(1).max(50)),
});
export const supplierPricesSchema = z.array(
  z.object({
    stockItemId: id,
    unitCost: decimal,
    unit: inventorySupplyUnitSchema,
    packageSize: inventoryPackageSizeSchema.nullable(),
    receivedAt: timestamp,
  }),
);
export type SupplierPriceQuery = z.infer<typeof supplierPriceQuerySchema>;
export type SupplierPrice = z.infer<typeof supplierPricesSchema>[number];

const purchaseLineSchema = supplyLineSchema.superRefine(checkPackageSize);
const supplyLineResponseFields = {
  unit: inventorySupplyUnitSchema.nullable(),
  packageSize: inventoryPackageSizeSchema.nullable(),
};
export const createInventoryPurchaseSchema = z
  .object({
    supplierId: id,
    expectedDate: dateOnly.optional(),
    notes,
    lines: z.array(purchaseLineSchema).min(1).max(50),
  })
  .strict()
  .refine(
    ({ lines }) => new Set(lines.map(({ stockItemId }) => stockItemId)).size === lines.length,
    {
      message: 'Each ingredient can appear once on a purchase order',
      path: ['lines'],
    },
  );
export const updateInventoryPurchaseStatusSchema = z
  .object({
    status: z.enum(['SENT', 'CANCELLED']),
  })
  .strict();
const supplierIdentity = z.object({ id, name: z.string() });

/** A price as the supplier sells it, before GST: ₹2,750 per bag of 25 kg. */
export const supplyPriceSchema = z.object({
  unitCost: decimal,
  unit: inventorySupplyUnitSchema,
  packageSize: inventoryPackageSizeSchema.nullable(),
});
/** Paid minus set, in the set price's unit; null when they match or there is no set price. */
export const priceDifferenceSchema = z.object({ change: decimal, changePercent: z.number() });
export const supplierPriceListSchema = z.array(
  z.object({
    stockItem: stockIdentity,
    setPrice: supplyPriceSchema.extend({ setAt: timestamp, setBy: z.string() }).nullable(),
    lastPaid: supplyPriceSchema.extend({ receivedAt: timestamp }).nullable(),
    difference: priceDifferenceSchema.nullable(),
  }),
);
export const setSupplierPricesResultSchema = z.object({ saved: count, unchanged: count });

export const priceChangeQuerySchema = paginationQuerySchema.extend({
  status: z.enum(['OPEN', 'ALL']).default('OPEN'),
});
/** A delivery billed at a different price from the set price, or with no set price. */
export const priceChangeSchema = z.object({
  receiptLineId: id,
  receiptNumber: z.number().int().positive(),
  stockItem: stockIdentity,
  supplier: supplierIdentity,
  receivedAt: timestamp,
  /** Today's set price while open; the one at delivery once reviewed. */
  setPrice: supplyPriceSchema.nullable(),
  paid: supplyPriceSchema,
  difference: priceDifferenceSchema.nullable(),
  review: z.enum(['OPEN', 'ACCEPTED', 'KEPT']),
  reviewedBy: z.string().nullable(),
  reviewedAt: timestamp.nullable(),
});
export const priceChangesSchema = paginatedResponseSchema(priceChangeSchema);
export const reviewPriceChangeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ACCEPT') }).strict(),
  z.object({ action: z.literal('KEEP') }).strict(),
  z
    .object({
      action: z.literal('SET'),
      price: supplierSetPriceInputSchema
        .innerType()
        .omit({ stockItemId: true })
        .superRefine(checkPackageSize),
    })
    .strict(),
]);
/** The last 12 months of one ingredient, newest first, per supplier. */
export const itemPriceHistorySchema = z.object({
  suppliers: z.array(
    z.object({
      supplier: supplierIdentity,
      setPrice: supplyPriceSchema.nullable(),
      lastPaid: supplyPriceSchema.nullable(),
      difference: priceDifferenceSchema.nullable(),
      deliveries: z.array(
        z.object({
          receiptLineId: id,
          receivedAt: timestamp,
          paid: supplyPriceSchema,
          /** The set price when the delivery was received. */
          setPrice: supplyPriceSchema.nullable(),
          difference: priceDifferenceSchema.nullable(),
          actorName: z.string(),
        }),
      ),
      changes: z.array(
        z.object({
          id,
          at: timestamp,
          price: supplyPriceSchema,
          previous: supplyPriceSchema.nullable(),
          source: z.enum(['MANUAL', 'ACCEPTED', 'RATE_CARD']),
          actorName: z.string(),
        }),
      ),
    }),
  ),
});

export const inventoryPurchaseSchema = z.object({
  id,
  number: z.number().int().positive(),
  supplier: supplierIdentity,
  status: inventoryPurchaseStatusSchema,
  expectedDate: dateOnly.nullable(),
  notes: z.string(),
  createdAt: timestamp,
  lines: z.array(
    z.object({
      id,
      stockItem: stockIdentity,
      quantity: decimal,
      quantityReceived: decimal,
      quantityRemaining: decimal,
      unitCost: decimal,
      ...supplyLineResponseFields,
    }),
  ),
});
export const inventoryPurchasesSchema = paginatedResponseSchema(inventoryPurchaseSchema);
export const inventoryPurchaseQuerySchema = paginationQuerySchema.extend({
  status: inventoryPurchaseStatusSchema.optional(),
});

const receiptLineSchema = supplyLineSchema
  .extend({
    purchaseOrderLineId: id.optional(),
    batchNumber: z.string().trim().max(80),
    expiryDate: dateOnly.optional(),
  })
  .strict()
  .superRefine(checkPackageSize);
const money = z
  .string()
  .regex(/^-?\d{1,12}(?:\.\d{1,2})?$/, 'Enter an amount with up to 2 decimals');
export const invoiceTaxBreakdownSchema = z
  .object({
    cgst: money.nullable(),
    sgst: money.nullable(),
    igst: money.nullable(),
    roundOff: money.nullable(),
  })
  .strict();
/** Printed details of the supplier's invoice, when the receipt was scanned from one. */
export const receiptInvoiceDetailsSchema = z
  .object({
    supplierInvoiceNumber: z.string().trim().min(1).max(50),
    supplierInvoiceDate: dateOnly.optional(),
    invoiceTotal: money.optional(),
    taxBreakdown: invoiceTaxBreakdownSchema.optional(),
  })
  .strict();
export const createInventoryReceiptSchema = z
  .object({
    idempotencyKey: id,
    /** An existing supplier, or `newSupplier` to create one (matched by GSTIN first). */
    supplierId: id.optional(),
    newSupplier: z
      .object({ name: supplierFields.name, gstin: gstinInput.optional() })
      .strict()
      .optional(),
    purchaseOrderId: id.optional(),
    notes,
    lines: z.array(receiptLineSchema).min(1).max(50),
    invoice: receiptInvoiceDetailsSchema.optional(),
    scanJobId: id.optional(),
    /** Required to save when the same supplier invoice number was already recorded. */
    acknowledgeDuplicate: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Boolean(value.supplierId) !== Boolean(value.newSupplier), {
    message: 'Select a supplier',
    path: ['supplierId'],
  })
  .superRefine(({ purchaseOrderId, lines }, context) => {
    lines.forEach(({ purchaseOrderLineId }, index) => {
      if (Boolean(purchaseOrderId) !== Boolean(purchaseOrderLineId)) {
        context.addIssue({
          code: 'custom',
          path: ['lines', index, 'purchaseOrderLineId'],
          message: purchaseOrderId
            ? 'Select a purchase order line'
            : 'A direct receipt cannot reference a purchase order line',
        });
      }
    });
  });
export const inventoryReceiptSchema = z.object({
  id,
  number: z.number().int().positive(),
  supplier: supplierIdentity,
  purchaseOrder: z.object({ id, number: z.number().int().positive() }).nullable(),
  notes: z.string(),
  supplierInvoiceNumber: z.string().nullable(),
  supplierInvoiceDate: dateOnly.nullable(),
  invoiceTotal: decimal.nullable(),
  createdAt: timestamp,
  lines: z.array(
    z.object({
      id,
      stockItem: stockIdentity,
      purchaseOrderLineId: id.nullable(),
      quantity: decimal,
      unitCost: decimal,
      ...supplyLineResponseFields,
      batchNumber: z.string(),
      expiryDate: dateOnly.nullable(),
    }),
  ),
});
export const inventoryReceiptsSchema = paginatedResponseSchema(inventoryReceiptSchema);
export const inventoryReceiptQuerySchema = paginationQuerySchema.extend({
  purchaseOrderId: id.optional(),
});

/** Warnings before saving a scanned invoice: already recorded, or prices jumped since last time. */
export const receiptChecksRequestSchema = z
  .object({
    supplierId: id.optional(),
    supplierGstin: z.string().trim().max(15).optional(),
    supplierInvoiceNumber: z.string().trim().max(50).optional(),
    lines: z.array(z.object({ stockItemId: id, unitCost: cost }).strict()).max(50),
  })
  .strict();
export const receiptChecksResponseSchema = z
  .object({
    supplier: z.object({ id, name: z.string() }).nullable(),
    duplicate: z
      .object({ receiptId: id, number: z.number().int(), recordedAt: timestamp })
      .nullable(),
    priceJumps: z.array(
      z
        .object({
          stockItemId: id,
          previousUnitCost: decimal,
          unitCost: decimal,
          changePercent: z.number(),
        })
        .strict(),
    ),
  })
  .strict();

export type InvoiceTaxBreakdown = z.infer<typeof invoiceTaxBreakdownSchema>;
export type ReceiptInvoiceDetails = z.infer<typeof receiptInvoiceDetailsSchema>;
export type ReceiptChecksRequest = z.infer<typeof receiptChecksRequestSchema>;
export type ReceiptChecksResponse = z.infer<typeof receiptChecksResponseSchema>;
export type InventorySupplyUnit = z.infer<typeof inventorySupplyUnitSchema>;
export type InventoryPackageSize = z.infer<typeof inventoryPackageSizeSchema>;
export type InventoryOptions = z.infer<typeof inventoryOptionsSchema>;
export type InventoryItem = z.infer<typeof inventoryItemSchema>;
export type InventoryBatch = z.infer<typeof inventoryBatchSchema>;
export type InventoryMovement = z.infer<typeof inventoryMovementSchema>;
export type InventorySupplier = z.infer<typeof inventorySupplierSchema>;
export type InventorySupplierListItem = z.infer<typeof inventorySupplierListItemSchema>;
export type SupplierSetPriceInput = z.infer<typeof supplierSetPriceInputSchema>;
export type SetSupplierPrices = z.infer<typeof setSupplierPricesSchema>;
export type SetSupplierPricesResult = z.infer<typeof setSupplierPricesResultSchema>;
export type SupplyPrice = z.infer<typeof supplyPriceSchema>;
export type PriceDifference = z.infer<typeof priceDifferenceSchema>;
export type SupplierPriceList = z.infer<typeof supplierPriceListSchema>;
export type PriceChangeQuery = z.infer<typeof priceChangeQuerySchema>;
export type PriceChange = z.infer<typeof priceChangeSchema>;
export type ReviewPriceChange = z.infer<typeof reviewPriceChangeSchema>;
export type ItemPriceHistory = z.infer<typeof itemPriceHistorySchema>;
export type InventoryPurchase = z.infer<typeof inventoryPurchaseSchema>;
export type InventoryReceipt = z.infer<typeof inventoryReceiptSchema>;
export type InventoryCsvItem = z.infer<typeof inventoryCsvItemSchema>;
export type InventoryCsvImportResult = z.infer<typeof inventoryCsvImportResultSchema>;
export type InventoryItemFilter = z.infer<typeof inventoryItemFilterSchema>;
export type InventoryItemStatusFilter = z.infer<typeof inventoryItemStatusFilterSchema>;
export type InventoryListItem = z.infer<typeof inventoryListItemSchema>;
export type InventoryItemSummaryQuery = z.infer<typeof inventoryItemSummaryQuerySchema>;
export type InventoryItemSummary = z.infer<typeof inventoryItemSummarySchema>;
export type InventoryItemQuery = z.infer<typeof inventoryItemQuerySchema>;
export type InventoryBatchQuery = z.infer<typeof inventoryBatchQuerySchema>;
export type InventoryMovementQuery = z.infer<typeof inventoryMovementQuerySchema>;
export type InventorySupplierQuery = z.infer<typeof inventorySupplierQuerySchema>;
export type InventoryPurchaseQuery = z.infer<typeof inventoryPurchaseQuerySchema>;
export type InventoryReceiptQuery = z.infer<typeof inventoryReceiptQuerySchema>;
export type CreateInventoryItem = z.infer<typeof createInventoryItemSchema>;
export type UpdateInventoryItem = z.infer<typeof updateInventoryItemSchema>;
export type OpeningInventoryStock = z.infer<typeof openingStockSchema>;
export type AdjustInventoryStock = z.infer<typeof adjustInventoryStockSchema>;
export type CreateInventorySupplier = z.infer<typeof createInventorySupplierSchema>;
export type UpdateInventorySupplier = z.infer<typeof updateInventorySupplierSchema>;
export type CreateInventoryPurchase = z.infer<typeof createInventoryPurchaseSchema>;
export type UpdateInventoryPurchaseStatus = z.infer<typeof updateInventoryPurchaseStatusSchema>;
export type CreateInventoryReceipt = z.infer<typeof createInventoryReceiptSchema>;
