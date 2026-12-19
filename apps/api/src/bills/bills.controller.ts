import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type Bill,
  type BillCancellationReasonsResponse,
  billCancellationReasonsResponseSchema,
  type BillInvoice,
  billInvoiceSchema,
  billListParamsSchema,
  type BillListQuery,
  billListQuerySchema,
  type BillListResponse,
  billListResponseSchema,
  type BillPayments,
  billPaymentsResponseSchema,
  type BillPrint,
  billPrintSchema,
  type BillReceiptRecipient,
  billReceiptRecipientSchema,
  billSchema,
  type BillTableTotalsResponse,
  billTableTotalsResponseSchema,
  type BillTimeline,
  billTimelineParamsSchema,
  type BillTimelineQuery,
  billTimelineQuerySchema,
  billTimelineSchema,
  billTotalsParamsSchema,
  type BillTotalsQuery,
  billTotalsQuerySchema,
  type CancelBillRequest,
  cancelBillRequestSchema,
  type CompBillLineRequest,
  compBillLineRequestSchema,
  type GenerateBillRequest,
  generateBillRequestSchema,
  type RecordBillPrintRequest,
  recordBillPrintRequestSchema,
  type RecordFailedPaymentRequest,
  recordFailedPaymentRequestSchema,
  type RecordFailedPaymentResponse,
  recordFailedPaymentResponseSchema,
  type RecordPaymentRequest,
  recordPaymentRequestSchema,
  type RecordPaymentResponse,
  recordPaymentResponseSchema,
  type SendBillReceiptRequest,
  sendBillReceiptRequestSchema,
  type SendBillReceiptResponse,
  sendBillReceiptResponseSchema,
  type SplitBillRequest,
  splitBillRequestSchema,
  type SplitBillResponse,
  splitBillResponseSchema,
  type UpdateBillRequest,
  updateBillRequestSchema,
  type UpdateServiceChargeRequest,
  updateServiceChargeRequestSchema,
  type WhatsAppMessage,
} from '@rms/api-contract';
import { Permission } from '@rms/permissions';

import type { Actor } from '../common/auth/authenticated-request';
import { CurrentActor } from '../common/auth/current-actor.decorator';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { PermissionsGuard } from '../common/auth/permissions.guard';
import { RequirePermissions } from '../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, ApiZodQuery, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { BillsService } from './bills.service';

@ApiTags('billing')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions(Permission.BILL_READ)
@ApiUnauthorizedResponse(apiError('Authentication required'))
@ApiForbiddenResponse(apiError('Missing billing permission'))
@ApiNotFoundResponse(apiError('Bill or order not found in the caller restaurant'))
@ApiBadRequestResponse(apiError('Invalid identifiers, input, discount or amounts'))
@ApiConflictResponse(apiError('Invalid bill/order status, or invoice requires resync'))
@Controller()
export class BillsController {
  constructor(private readonly bills: BillsService) {}

  @Post('orders/:orderId/bill')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.BILL_GENERATE)
  @ApiOperation({
    summary: 'Generate or reopen a submitted order bill only after all active quantities are sent',
  })
  @ApiBody({ schema: zodOpenApiSchema(generateBillRequestSchema) })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(billSchema) })
  generate(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(generateBillRequestSchema)) _input: GenerateBillRequest,
  ): Promise<Bill> {
    return this.bills.generate(actor, orderId);
  }

  @Get('orders/:orderId/bill')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Get the bill for an order' })
  @ApiOkResponse({ schema: zodOpenApiSchema(billSchema) })
  byOrder(
    @CurrentActor() actor: Actor,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ): Promise<Bill> {
    return this.bills.get(actor, { orderId });
  }

  @Get('bills')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'List restaurant bills, optionally filtered by status, table and local date range',
  })
  @ApiZodQuery(billListParamsSchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(billListResponseSchema) })
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(billListQuerySchema)) query: BillListQuery,
  ): Promise<BillListResponse> {
    return this.bills.list(actor, query);
  }

  // Declared before `bills/:id` so the literal segment is not captured as an id.
  @Get('bills/table-totals')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'PAID and pending (OPEN) bill totals per table, section and restaurant for a local date range; omit both dates for all time',
  })
  @ApiZodQuery(billTotalsParamsSchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(billTableTotalsResponseSchema) })
  tableTotals(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(billTotalsQuerySchema)) query: BillTotalsQuery,
  ): Promise<BillTableTotalsResponse> {
    return this.bills.tableTotals(actor, query);
  }

  @Get('bills/timeline')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Paid revenue by restaurant-local period within an inclusive date range',
  })
  @ApiZodQuery(billTimelineParamsSchema)
  @ApiOkResponse({ schema: zodOpenApiSchema(billTimelineSchema) })
  timeline(
    @CurrentActor() actor: Actor,
    @Query(new ZodValidationPipe(billTimelineQuerySchema)) query: BillTimelineQuery,
  ): Promise<BillTimeline> {
    return this.bills.timeline(actor, query);
  }

  @Get('bills/cancellation-reasons')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.BILL_CANCEL)
  @ApiOperation({ summary: 'List active bill cancellation options for the caller restaurant' })
  @ApiOkResponse({ schema: zodOpenApiSchema(billCancellationReasonsResponseSchema) })
  cancellationReasons(@CurrentActor() actor: Actor): Promise<BillCancellationReasonsResponse> {
    return this.bills.cancellationReasons(actor);
  }

  @Get('bills/:id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Read a bill and current order lines' })
  @ApiOkResponse({ schema: zodOpenApiSchema(billSchema) })
  get(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string): Promise<Bill> {
    return this.bills.get(actor, { id });
  }

  @Patch('bills/:id')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.BILL_UPDATE)
  @ApiOperation({
    summary:
      "Edit an open bill; a discount additionally requires bill:discount; above the staff limit needs bill:approve-discount or a manager's approval",
  })
  @ApiBody({ schema: zodOpenApiSchema(updateBillRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(billSchema) })
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateBillRequestSchema)) input: UpdateBillRequest,
  ): Promise<Bill> {
    return this.bills.update(actor, id, input);
  }

  @Patch('bills/:id/cancel')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.BILL_CANCEL)
  @ApiOperation({ summary: 'Cancel an open bill without changing the order or table' })
  @ApiBody({ schema: zodOpenApiSchema(cancelBillRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(billSchema) })
  cancel(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(cancelBillRequestSchema)) input: CancelBillRequest,
  ): Promise<Bill> {
    return this.bills.cancel(actor, id, input);
  }

  @Patch('bills/:id/service-charge')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.BILL_UPDATE)
  @ApiOperation({
    summary: 'Remove (with a reason) or restore the optional service charge on an open bill',
  })
  @ApiBody({ schema: zodOpenApiSchema(updateServiceChargeRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(billSchema) })
  updateServiceCharge(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateServiceChargeRequestSchema))
    input: UpdateServiceChargeRequest,
  ): Promise<Bill> {
    return this.bills.updateServiceCharge(actor, id, input);
  }

  @Put('bills/:id/lines/:orderItemId/comp')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.BILL_UPDATE)
  @ApiOperation({
    summary:
      "Set the complimentary units on a bill line; requires bill:discount, and an increase needs bill:approve-discount or a manager's approval",
  })
  @ApiBody({ schema: zodOpenApiSchema(compBillLineRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(billSchema) })
  compLine(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('orderItemId', ParseUUIDPipe) orderItemId: string,
    @Body(new ZodValidationPipe(compBillLineRequestSchema)) input: CompBillLineRequest,
  ): Promise<Bill> {
    return this.bills.compLine(actor, id, orderItemId, input);
  }

  @Post('bills/:id/payments')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.PAYMENT_WRITE)
  @ApiOperation({
    summary:
      'Record a payment against a bill: the balance in full (completes the order and flags the table for cleaning) or a part payment that leaves the bill open',
  })
  @ApiBody({ schema: zodOpenApiSchema(recordPaymentRequestSchema) })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(recordPaymentResponseSchema) })
  recordPayment(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(recordPaymentRequestSchema)) input: RecordPaymentRequest,
  ): Promise<RecordPaymentResponse> {
    return this.bills.recordPayment(actor, id, input);
  }

  @Post('bills/:id/split')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.BILL_UPDATE)
  @ApiOperation({
    summary:
      'Split an open bill into guest bills: equal shares, custom amounts, or the items each guest had',
  })
  @ApiBody({ schema: zodOpenApiSchema(splitBillRequestSchema) })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(splitBillResponseSchema) })
  split(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(splitBillRequestSchema)) input: SplitBillRequest,
  ): Promise<SplitBillResponse> {
    return this.bills.split(actor, id, input);
  }

  @Post('bills/:id/unsplit')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.BILL_UPDATE)
  @ApiOperation({ summary: 'Undo a split while no guest has paid; the guest bills are cancelled' })
  @ApiOkResponse({ schema: zodOpenApiSchema(billSchema) })
  unsplit(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string): Promise<Bill> {
    return this.bills.unsplit(actor, id);
  }

  @Post('bills/:id/payments/failed')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.PAYMENT_WRITE)
  @ApiOperation({
    summary: 'Log a failed payment attempt with its reason; it does not reduce the balance',
  })
  @ApiBody({ schema: zodOpenApiSchema(recordFailedPaymentRequestSchema) })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(recordFailedPaymentResponseSchema) })
  recordFailedPayment(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(recordFailedPaymentRequestSchema))
    input: RecordFailedPaymentRequest,
  ): Promise<RecordFailedPaymentResponse> {
    return this.bills.recordFailedPayment(actor, id, input);
  }

  @Get('bills/:id/payments')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.PAYMENT_READ)
  @ApiOperation({ summary: 'List every payment on a bill, including failed attempts' })
  @ApiOkResponse({ schema: zodOpenApiSchema(billPaymentsResponseSchema) })
  payments(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<BillPayments> {
    return this.bills.listPayments(actor, id);
  }

  @Get('bills/:id/invoice')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Compose an open proforma or paid final invoice without writes' })
  @ApiOkResponse({ schema: zodOpenApiSchema(billInvoiceSchema) })
  invoice(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<BillInvoice> {
    return this.bills.invoice(actor, id);
  }

  @Post('bills/:id/prints')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Record a print before it happens; a paid reprint needs bill:reprint or a manager approval and is marked DUPLICATE',
  })
  @ApiBody({ schema: zodOpenApiSchema(recordBillPrintRequestSchema) })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(billPrintSchema) })
  recordPrint(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(recordBillPrintRequestSchema)) input: RecordBillPrintRequest,
  ): Promise<BillPrint> {
    return this.bills.recordPrint(actor, id, input);
  }

  @Get('bills/:id/whatsapp-recipient')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.PAYMENT_READ)
  @ApiOperation({ summary: 'Who the receipt goes to (phone and email on file)' })
  @ApiOkResponse({ schema: zodOpenApiSchema(billReceiptRecipientSchema) })
  receiptRecipient(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<BillReceiptRecipient> {
    return this.bills.receiptRecipient(actor, id);
  }

  @Post('bills/:id/receipts')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.PAYMENT_WRITE)
  @ApiOperation({
    summary:
      'Email or WhatsApp the paid receipt to a guest; the PDF is marked DUPLICATE once the bill has been printed',
  })
  @ApiBody({ schema: zodOpenApiSchema(sendBillReceiptRequestSchema) })
  @ApiCreatedResponse({ schema: zodOpenApiSchema(sendBillReceiptResponseSchema) })
  sendReceipt(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(sendBillReceiptRequestSchema)) input: SendBillReceiptRequest,
  ): Promise<SendBillReceiptResponse> {
    return this.bills.sendReceipt(actor, id, input);
  }

  @Get('bills/:id/whatsapp-messages')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(Permission.PAYMENT_READ)
  @ApiOperation({ summary: 'Get WhatsApp delivery status for a bill' })
  @ApiOkResponse({ description: 'Array of WhatsApp message records for this bill' })
  whatsAppMessages(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<WhatsAppMessage[]> {
    return this.bills.whatsAppMessages(actor, id);
  }
}
