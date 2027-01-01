import { formatTableLabel } from '@rms/shared';
import { z } from 'zod';

import { type BillInvoice } from './bills';
import { managerApprovalSchema } from './manager-approval';

export const thermalDestinations = ['RECEIPT', 'KITCHEN', 'BAR'] as const;
export const thermalDestinationSchema = z.enum(thermalDestinations);
export const thermalKindSchema = z.enum(['receipt', 'ticket', 'day-closing']);
export const thermalPaperSchema = z.enum(['58', '80']);
export const thermalTransportSchema = z.enum(['network', 'usb']);
export const thermalTicketLayoutSchema = z.enum(['STANDARD', 'COMPACT', 'DETAILED']);
export const KOT_PRINT_QUEUE_TIMEOUT_MS = 120_000;
export const KOT_PRINT_ATTEMPT_TIMEOUT_MS = 20_000;
export const thermalTicketPrintStatusSchema = z.enum(['QUEUED', 'PRINTING', 'SENT', 'UNCONFIRMED']);
export const thermalCodePageSchema = z.enum(['ASCII', 'CP437', 'CP858']);
export const thermalProfileSchema = z
  .object({
    connection: thermalTransportSchema,
    paper: thermalPaperSchema,
    codePage: thermalCodePageSchema,
    columns: z.number().int().min(16).max(72).nullable(),
  })
  .strict();
export const thermalNetworkSchema = z
  .object({
    host: z
      .string()
      .trim()
      .ip({ version: 'v4', message: 'Enter an IPv4 address' })
      .refine((host) => {
        const [first, second = 0] = host.split('.').map(Number);
        return (
          first === 10 ||
          (first === 172 && second >= 16 && second <= 31) ||
          (first === 192 && second === 168)
        );
      }, 'Enter a private LAN IPv4 address'),
    port: z.number().int().min(1).max(65535),
  })
  .strict();
export const thermalUsbDeviceSchema = z
  .string()
  .trim()
  .max(32)
  .regex(/^\/dev\/usb\/lp\d+$/, 'Use a Linux printer device such as /dev/usb/lp0');
export const thermalSettingsSchema = thermalProfileSchema.extend({
  network: thermalNetworkSchema.nullable(),
  usbDevice: thermalUsbDeviceSchema.nullable().optional(),
  ticketLayout: thermalTicketLayoutSchema.optional(),
  autoPrint: z.boolean().optional(),
});
export const thermalPrintRequestSchema = z
  .object({
    transport: thermalTransportSchema,
    paper: thermalPaperSchema,
    copy: z.boolean().optional(),
    /** A manager's approval for reprinting a paid receipt (REST-134). */
    approval: managerApprovalSchema.optional(),
  })
  .strict();
export const thermalDocumentSchema = z
  .object({
    title: z.string(),
    lines: z.array(z.string()),
    transport: z.array(thermalTransportSchema),
    profile: thermalProfileSchema,
  })
  .strict();
export const thermalConfigurationSchema = thermalSettingsSchema.extend({
  destination: thermalDestinationSchema,
  transports: z.array(thermalTransportSchema),
  usbDevice: thermalUsbDeviceSchema.nullable(),
  ticketLayout: thermalTicketLayoutSchema,
  autoPrint: z.boolean(),
});
export const thermalPrinterStatusSchema = z.array(thermalConfigurationSchema);
export const thermalTestRequestSchema = thermalPrintRequestSchema
  .omit({ copy: true, approval: true })
  .extend({
    destination: thermalDestinationSchema,
  });
export const thermalCheckRequestSchema = thermalTestRequestSchema.omit({ paper: true });
export type ThermalCheckRequest = z.infer<typeof thermalCheckRequestSchema>;
export type ThermalDestination = z.infer<typeof thermalDestinationSchema>;
export type ThermalDocument = z.infer<typeof thermalDocumentSchema>;
export type ThermalKind = z.infer<typeof thermalKindSchema>;
export type ThermalPrintRequest = z.infer<typeof thermalPrintRequestSchema>;
export type ThermalPrinterStatus = z.infer<typeof thermalPrinterStatusSchema>;
export type ThermalConfiguration = z.infer<typeof thermalConfigurationSchema>;
export type ThermalProfile = z.infer<typeof thermalProfileSchema>;
export type ThermalSettings = z.infer<typeof thermalSettingsSchema>;
export type ThermalTestRequest = z.infer<typeof thermalTestRequestSchema>;

export type ThermalTicketLayout = z.infer<typeof thermalTicketLayoutSchema>;

type StationTicket = {
  destination: 'KITCHEN' | 'BAR';
  kotNumber: string;
  table: { tableNumber: string; mergedTableNumbers?: string[]; section: { name: string } };
  createdAt: string;
  items: readonly {
    quantity: number;
    name: string;
    specialInstructions: string | null;
    servingGroup?: number;
  }[];
  qr?: { approvedBy: string } | null;
};

const GROUP_LABELS: Record<number, string> = { 1: '1ST', 2: '2ND', 3: '3RD' };

/** "2ND" on station paper (REST-182). */
export function servingGroupLabel(group: number): string {
  return GROUP_LABELS[group] ?? String(group);
}

export function formatThermalTicket(
  ticket: StationTicket,
  layout: ThermalTicketLayout,
): Pick<ThermalDocument, 'title' | 'lines'> {
  const table =
    'Table ' + formatTableLabel(ticket.table.tableNumber, ticket.table.mergedTableNumbers);
  const header = ticket.kotNumber + ' / ' + table;
  const itemLines = (dishes: StationTicket['items']): string[] =>
    dishes.flatMap(({ quantity, name, specialInstructions }) => [
      quantity + ' x ' + name,
      ...(specialInstructions ? ['  ' + specialInstructions] : []),
    ]);
  const groupOf = (item: StationTicket['items'][number]): number => item.servingGroup ?? 1;
  const groups = [...new Set(ticket.items.map(groupOf))].sort((a, b) => a - b);
  // One group needs no headings (REST-182).
  const items =
    groups.length > 1
      ? groups.flatMap((group) => [
          '-- SERVE ' + servingGroupLabel(group) + ' --',
          ...itemLines(ticket.items.filter((item) => groupOf(item) === group)),
        ])
      : itemLines(ticket.items);
  const title = ticket.destination + ' TICKET';
  if (layout === 'COMPACT') return { title, lines: [header, ...items] };
  if (layout === 'DETAILED') {
    return {
      title,
      lines: [
        'Ticket ' + ticket.kotNumber,
        table + ' / ' + ticket.table.section.name,
        'Sent ' + ticket.createdAt,
        ...(ticket.qr ? ['QR order / Approved by ' + ticket.qr.approvedBy] : ['Staff order']),
        '',
        ...items,
        '',
        'Total items: ' + ticket.items.reduce((count, item) => count + item.quantity, 0),
      ],
    };
  }
  return { title, lines: [header, ticket.createdAt, '', ...items] };
}

export function sampleThermalTicket(
  destination: StationTicket['destination'],
  layout: ThermalTicketLayout,
  createdAt: string,
): Pick<ThermalDocument, 'title' | 'lines'> {
  return formatThermalTicket(
    {
      destination,
      kotNumber: 'KOT-000123',
      table: { tableNumber: '12', section: { name: 'Main dining' } },
      createdAt,
      items:
        destination === 'KITCHEN'
          ? [
              { quantity: 2, name: 'Paneer tikka', specialInstructions: 'One without onions' },
              { quantity: 1, name: 'Garlic naan', specialInstructions: null },
            ]
          : [{ quantity: 2, name: 'Fresh lime soda', specialInstructions: 'One without ice' }],
    },
    layout,
  );
}

type ReceiptInvoice = Pick<
  BillInvoice,
  'restaurant' | 'cgst' | 'sgst' | 'vat' | 'serviceCharge' | 'payment'
> & {
  bill: Pick<
    BillInvoice['bill'],
    | 'billNumber'
    | 'status'
    | 'generatedAt'
    | 'timezone'
    | 'subtotal'
    | 'discountAmount'
    | 'compAmount'
    | 'gstAmount'
    | 'currency'
    | 'totalAmount'
  > & {
    table: Pick<BillInvoice['bill']['table'], 'tableNumber'> & { mergedTableNumbers?: string[] };
    lines: readonly Pick<
      BillInvoice['bill']['lines'][number],
      'name' | 'quantity' | 'unitPrice' | 'amount'
    >[];
  };
};

export function formatThermalReceipt(
  { bill, restaurant, cgst, sgst, vat, serviceCharge, payment }: ReceiptInvoice,
  layout: ThermalTicketLayout,
): Pick<ThermalDocument, 'title' | 'lines'> {
  const detailed = layout === 'DETAILED';
  const gap = layout === 'COMPACT' ? [] : [''];
  const localDateTime = (date: string): string =>
    new Date(date).toLocaleString('en-IN', { timeZone: bill.timezone });
  return {
    title: restaurant.name,
    lines: [
      ...(restaurant.address ? [restaurant.address] : []),
      ...(restaurant.gstNumber ? ['GSTIN ' + restaurant.gstNumber] : []),
      bill.billNumber +
        ' / Table ' +
        formatTableLabel(bill.table.tableNumber, bill.table.mergedTableNumbers),
      bill.status === 'PAID' ? 'PAID' : 'PROFORMA / UNPAID',
      localDateTime(bill.generatedAt),
      ...gap,
      ...bill.lines.flatMap(({ quantity, name, amount, unitPrice }) =>
        detailed
          ? [quantity + ' x ' + name, '  ' + unitPrice + ' each / ' + amount]
          : [quantity + ' x ' + name + '  ' + amount],
      ),
      ...gap,
      'Subtotal ' + bill.subtotal,
      ...(bill.compAmount === '0.00' ? [] : ['Complimentary ' + bill.compAmount]),
      'Discount ' + bill.discountAmount,
      ...(bill.gstAmount === '0.00'
        ? []
        : detailed
          ? ['CGST (' + cgst.rate + '%) ' + cgst.amount, 'SGST (' + sgst.rate + '%) ' + sgst.amount]
          : ['CGST ' + cgst.amount + ' / SGST ' + sgst.amount]),
      ...(vat ? ['VAT (' + vat.rate + '%) ' + vat.amount] : []),
      ...(serviceCharge ? ['Service charge (optional) ' + serviceCharge.amount] : []),
      'Bill total ' + bill.currency + ' ' + bill.totalAmount,
      ...(payment
        ? [
            ...(payment.tipAmount === '0.00' ? [] : ['Tip ' + payment.tipAmount]),
            ...(payment.tipBreakdown ?? []).map(
              (tip) => '  ' + tip.amount + ' to ' + (tip.name ?? 'the team'),
            ),
            ...(payment.tenders?.length
              ? [
                  ...payment.tenders.flatMap((tender) => [
                    tender.method + ' ' + bill.currency + ' ' + tender.amount,
                    ...(detailed && tender.referenceNumber
                      ? ['  Ref ' + tender.referenceNumber]
                      : []),
                  ]),
                  'Received ' + bill.currency + ' ' + payment.amount,
                ]
              : [
                  'Received ' + bill.currency + ' ' + payment.amount + ' (' + payment.method + ')',
                  ...(detailed && payment.referenceNumber
                    ? ['Reference ' + payment.referenceNumber]
                    : []),
                ]),
            ...(detailed && payment.paidAt ? ['Paid at ' + localDateTime(payment.paidAt)] : []),
          ]
        : []),
    ],
  };
}

export function sampleThermalReceipt(
  layout: ThermalTicketLayout,
  generatedAt: string,
): Pick<ThermalDocument, 'title' | 'lines'> {
  return formatThermalReceipt(
    {
      restaurant: { name: 'Sample restaurant', address: '12 Market Road', gstNumber: null },
      bill: {
        billNumber: 'INV-2026-000123',
        table: { tableNumber: '12' },
        status: 'PAID',
        generatedAt,
        timezone: 'Asia/Kolkata',
        subtotal: '450.00',
        discountAmount: '50.00',
        compAmount: '0.00',
        gstAmount: '20.00',
        currency: 'INR',
        totalAmount: '420.00',
        lines: [
          { quantity: 2, name: 'Paneer tikka', unitPrice: '180.00', amount: '360.00' },
          { quantity: 1, name: 'Garlic naan', unitPrice: '90.00', amount: '90.00' },
        ],
      },
      cgst: { rate: '2.50', amount: '10.00' },
      sgst: { rate: '2.50', amount: '10.00' },
      vat: null,
      serviceCharge: null,
      payment: {
        method: 'UPI',
        tipAmount: '20.00',
        amount: '440.00',
        paidAt: generatedAt,
        referenceNumber: 'SAMPLE-123',
      },
    },
    layout,
  );
}

export const thermalConnectorStatusSchema = z
  .object({
    paired: z.boolean(),
    online: z.boolean(),
  })
  .strict();
export const thermalConnectorCredentialSchema = z.object({ token: z.string().length(43) }).strict();
export const thermalConnectorTargetSchema = z.discriminatedUnion('transport', [
  z.object({ transport: z.literal('network'), network: thermalNetworkSchema }).strict(),
  z.object({ transport: z.literal('usb'), device: thermalUsbDeviceSchema }).strict(),
]);
export const thermalConnectorCommandSchema = z
  .object({
    id: z.string().uuid(),
    target: thermalConnectorTargetSchema,
    expiresAt: z.number().int().positive(),
    data: z.string().optional(),
  })
  .strict();
export type ThermalConnectorTarget = z.infer<typeof thermalConnectorTargetSchema>;
export type ThermalConnectorCommand = z.infer<typeof thermalConnectorCommandSchema>;
export const thermalConnectorReplySchema = z
  .object({
    id: z.string().uuid(),
    ok: z.boolean(),
  })
  .strict();
export type ThermalConnectorStatus = z.infer<typeof thermalConnectorStatusSchema>;
export type ThermalConnectorReply = z.infer<typeof thermalConnectorReplySchema>;

/** Lines printed above a reprinted paid receipt (REST-134); empty for originals and proformas. */
export function reprintBanner(print: { copy: string; printCount: number }): string[] {
  return print.copy === 'DUPLICATE'
    ? ['*** DUPLICATE / REPRINT ***', 'Reprint no. ' + (print.printCount - 1)]
    : [];
}
