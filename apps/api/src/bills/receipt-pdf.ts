import type { BillInvoice } from '@rms/api-contract';
import PDFDocument from 'pdfkit';

const METHOD_LABEL: Record<string, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  UPI: 'UPI',
  WALLET: 'Wallet',
  MIXED: 'Mixed',
};

/** `1890.5` / `"1890.50"` → `1,890.50` (Indian grouping). */
export function formatMoney(value: string): string {
  return Number(value).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Payment method as guests read it, e.g. `UPI`, `Card`. */
export function paymentMethodLabel(method: string): string {
  return METHOD_LABEL[method] ?? method;
}

function receiptHeight(invoice: BillInvoice): number {
  const lines = invoice.bill.lines.reduce(
    (sum, line) => sum + 30 + Math.floor(line.name.length / 32) * 11,
    0,
  );
  const address = invoice.restaurant.address
    ? 12 + Math.floor(invoice.restaurant.address.length / 55) * 11
    : 0;
  const tenders = invoice.payment?.tenders?.length ?? 1;
  // REST-133: one more totals row each for complimentary, VAT and service charge.
  const extraRows =
    (Number(invoice.bill.compAmount) > 0 ? 1 : 0) +
    (invoice.vat ? 1 : 0) +
    (invoice.serviceCharge ? 1 : 0);
  return Math.round(330 + lines + address + tenders * 14 + extraRows * 14);
}

export function receiptFileName(billNumber: string): string {
  return `Receipt-${billNumber}.pdf`;
}

/**
 * Renders a paid bill as an itemized A5-width PDF receipt: restaurant name, address and GSTIN,
 * the order lines, complimentary items, discount, CGST/SGST, liquor VAT, the optional service
 * charge, tip, total and how it was paid. Uses PDF's built-in
 * Helvetica, which has no ₹ glyph, so amounts carry the bill's currency code (e.g. "INR").
 */
export function renderReceiptPdf(
  invoice: BillInvoice,
  options: { duplicate?: boolean } = {},
): Promise<Buffer> {
  const { bill, restaurant, payment } = invoice;
  const doc = new PDFDocument({
    // Receipt-roll shape: tall enough for the content (long names wrap onto a second page
    // only in extreme cases), so the PDF doesn't open as a mostly empty A4 sheet.
    size: [298, receiptHeight(invoice) + (options.duplicate ? 14 : 0)],
    margins: { top: 28, bottom: 28, left: 22, right: 22 },
    info: { Title: `Receipt ${bill.billNumber}`, Author: restaurant.name },
    autoFirstPage: true,
  });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const currency = bill.currency;
  const timeZone = bill.timezone || 'Asia/Kolkata';
  const when = new Date(payment?.paidAt ?? bill.paidAt ?? bill.generatedAt).toLocaleString(
    'en-IN',
    {
      timeZone,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    },
  );

  const rule = (): void => {
    doc.moveDown(0.4);
    doc
      .moveTo(left, doc.y)
      .lineTo(left + width, doc.y)
      .dash(2, { space: 2 })
      .strokeColor('#999999')
      .stroke()
      .undash();
    doc.moveDown(0.5);
  };
  const row = (label: string, value: string, bold = false): void => {
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 9);
    doc.text(label, left, y, { width: width * 0.6 });
    const after = doc.y;
    doc.text(value, left, y, { width, align: 'right' });
    doc.y = Math.max(after, doc.y);
  };

  // Header
  doc.font('Helvetica-Bold').fontSize(14).text(restaurant.name, { align: 'center' });
  doc.font('Helvetica').fontSize(8.5).fillColor('#444444');
  if (restaurant.address) doc.text(restaurant.address, { align: 'center' });
  if (restaurant.gstNumber) doc.text(`GSTIN: ${restaurant.gstNumber}`, { align: 'center' });
  doc.fillColor('#000000');
  doc.moveDown(0.6);
  doc.font('Helvetica-Bold').fontSize(10).text('TAX INVOICE / RECEIPT', { align: 'center' });
  if (options.duplicate) {
    // REST-134: the bill was already printed, so this copy is a duplicate tax invoice.
    doc.fillColor('#b00020').text('DUPLICATE / REPRINT', { align: 'center' }).fillColor('#000000');
  }
  rule();

  doc.font('Helvetica').fontSize(9);
  row('Bill no.', bill.billNumber);
  const tables = [bill.table.tableNumber, ...bill.table.mergedTableNumbers].join(', ');
  row('Table', tables);
  row('Date', when);
  rule();

  // Items
  const qtyX = left + width * 0.58;
  const qtyW = width * 0.12;
  const header = doc.y;
  doc.font('Helvetica-Bold').fontSize(8.5);
  doc.text('Item', left, header, { width: width * 0.56 });
  doc.text('Qty', qtyX, header, { width: qtyW, align: 'right' });
  doc.text('Amount', left, header, { width, align: 'right' });
  doc.moveDown(0.3);
  doc.font('Helvetica').fontSize(9);
  for (const line of bill.lines) {
    const y = doc.y;
    doc.text(line.name, left, y, { width: width * 0.56 });
    const nameBottom = doc.y;
    doc.text(String(line.quantity), qtyX, y, { width: qtyW, align: 'right' });
    doc.text(formatMoney(line.amount), left, y, { width, align: 'right' });
    doc.fontSize(7.5).fillColor('#666666');
    doc.text(`@ ${formatMoney(line.unitPrice)}`, left, nameBottom, { width: width * 0.56 });
    doc.fontSize(9).fillColor('#000000');
    doc.moveDown(0.25);
  }
  rule();

  // Totals
  row('Subtotal', formatMoney(bill.subtotal));
  if (Number(bill.compAmount) > 0) row('Complimentary', formatMoney(bill.compAmount));
  if (Number(bill.discountAmount) > 0) row('Discount', `- ${formatMoney(bill.discountAmount)}`);
  if (Number(bill.gstAmount) > 0) {
    row(`CGST @ ${invoice.cgst.rate}%`, formatMoney(invoice.cgst.amount));
    row(`SGST @ ${invoice.sgst.rate}%`, formatMoney(invoice.sgst.amount));
  }
  if (invoice.vat) row(`VAT @ ${invoice.vat.rate}%`, formatMoney(invoice.vat.amount));
  if (invoice.serviceCharge) {
    row(
      `Service charge (optional) @ ${invoice.serviceCharge.rate}%`,
      formatMoney(invoice.serviceCharge.amount),
    );
  }
  const tip = payment ? Number(payment.tipAmount) : 0;
  if (tip > 0) row('Tip', formatMoney(payment!.tipAmount));
  doc.moveDown(0.3);
  const total = payment?.amount ?? bill.totalAmount;
  row('Total', `${currency} ${formatMoney(total)}`, true);
  rule();

  // Payment
  if (payment) {
    doc.font('Helvetica').fontSize(9);
    if (payment.tenders?.length) {
      for (const tender of payment.tenders) {
        row(`Paid by ${paymentMethodLabel(tender.method)}`, formatMoney(tender.amount));
      }
    } else {
      row(`Paid by ${paymentMethodLabel(payment.method)}`, formatMoney(payment.amount));
    }
    if (payment.referenceNumber) row('Reference', payment.referenceNumber);
    rule();
  }

  doc.moveDown(0.4);
  doc.font('Helvetica-Bold').fontSize(10).text('Thank you! Visit again.', { align: 'center' });
  doc.moveDown(0.3);
  doc
    .font('Helvetica')
    .fontSize(7)
    .fillColor('#888888')
    .text('Sent by Restro on behalf of the restaurant.', { align: 'center' });

  doc.end();
  return done;
}

/** A made-up paid bill for the Settings test receipt, so owners see what guests receive. */
export function sampleReceiptInvoice(restaurant: BillInvoice['restaurant']): BillInvoice {
  const now = new Date().toISOString();
  const id = '00000000-0000-4000-8000-000000000000';
  const food = { taxClass: 'GST' as const, compedQuantity: 0 };
  return {
    bill: {
      id,
      orderId: id,
      parentBillId: null,
      splitLabel: null,
      table: { id, tableNumber: 'T1', mergedTableNumbers: [] },
      billNumber: 'INV-0000-000000',
      generatedByUserId: id,
      generatedAt: now,
      paidAt: now,
      businessDate: now.slice(0, 10),
      updatedAt: now,
      status: 'PAID',
      subtotal: '476.19',
      discountAmount: '0.00',
      gstRate: '5.00',
      gstAmount: '23.81',
      compAmount: '0.00',
      gstTaxableAmount: '476.19',
      vatRate: '0.00',
      vatTaxableAmount: '0.00',
      vatAmount: '0.00',
      serviceChargeRate: '0.00',
      serviceChargeAmount: '0.00',
      serviceChargeRemoved: false,
      printCount: 0,
      discountApprovedById: null,
      totalAmount: '500.00',
      cancellationReason: null,
      paidAmount: '500.00',
      balanceAmount: '0.00',
      children: [],
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      maxDiscountPercent: '0.00',
      lines: [
        { id, name: 'Paneer Tikka', quantity: 1, unitPrice: '280.00', amount: '280.00', ...food },
        { id, name: 'Butter Naan', quantity: 2, unitPrice: '60.00', amount: '120.00', ...food },
        { id, name: 'Masala Chaas', quantity: 1, unitPrice: '76.19', amount: '76.19', ...food },
      ],
    },
    restaurant,
    cgst: { rate: '2.50', amount: '11.91' },
    sgst: { rate: '2.50', amount: '11.90' },
    vat: null,
    serviceCharge: null,
    payment: {
      method: 'UPI',
      tipAmount: '0.00',
      amount: '500.00',
      referenceNumber: null,
      paidAt: now,
    },
  };
}
