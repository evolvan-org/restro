import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  GUEST_SECRET_HEADER,
  type OkResponse,
  okResponseSchema,
  type QrAddCartItemRequest,
  qrAddCartItemRequestSchema,
  type QrChannelAuthRequest,
  qrChannelAuthRequestSchema,
  type QrChannelAuthResponse,
  qrChannelAuthResponseSchema,
  type QrFeedbackFormResponse,
  qrFeedbackFormResponseSchema,
  type QrFeedbackRequest,
  qrFeedbackRequestSchema,
  type QrJoinRequest,
  qrJoinRequestSchema,
  type QrJoinResponse,
  qrJoinResponseSchema,
  type QrMenuResponse,
  qrMenuResponseSchema,
  type QrPaymentOptionsResponse,
  qrPaymentOptionsResponseSchema,
  type QrRazorpayOrderRequest,
  qrRazorpayOrderRequestSchema,
  type QrRazorpayOrderResponse,
  qrRazorpayOrderResponseSchema,
  type QrRazorpayShareLinkRequest,
  qrRazorpayShareLinkRequestSchema,
  type QrRazorpayVerifyRequest,
  qrRazorpayVerifyRequestSchema,
  type QrRequestPaymentRequest,
  qrRequestPaymentRequestSchema,
  type QrResolveResponse,
  qrResolveResponseSchema,
  type QrSessionResponse,
  qrSessionResponseSchema,
  type QrSplitRequest,
  qrSplitRequestSchema,
  type QrSubmitRoundRequest,
  qrSubmitRoundRequestSchema,
  type QrUpdateCartItemRequest,
  qrUpdateCartItemRequestSchema,
  type RazorpayLink,
  razorpayLinkSchema,
  type SendPhoneOtpRequest,
  sendPhoneOtpRequestSchema,
  type SendPhoneOtpResponse,
  sendPhoneOtpResponseSchema,
  type VerifyPhoneOtpRequest,
  verifyPhoneOtpRequestSchema,
  type VerifyPhoneOtpResponse,
  verifyPhoneOtpResponseSchema,
} from '@rms/api-contract';
import type { Request } from 'express';

import { clientIp } from '../common/http/client-ip';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { apiError, zodOpenApiSchema } from '../common/swagger/zod-openapi';
import { QrFeedbackService } from './qr-feedback.service';
import { QrGuestService } from './qr-guest.service';
import { QrTokenPipe } from './qr-token.pipe';

const guestSecretHeader = ApiHeader({
  name: GUEST_SECRET_HEADER,
  required: true,
  description: 'Device secret returned by POST /qr/{token}/join',
});

/**
 * Public guest endpoints for QR table ordering. No staff auth: the tenant and table come from the
 * unguessable token alone, session endpoints need the device's guest secret, and every write is
 * rate-limited. Prices and totals are always computed on the server.
 */
@ApiTags('qr ordering (guest)')
@ApiNotFoundResponse(
  apiError('Unknown, malformed or rotated QR token ("This QR code isn’t working")'),
)
@ApiResponse({ status: 429, ...apiError('Too many requests') })
@Controller('qr/:token')
export class QrGuestController {
  constructor(
    private readonly service: QrGuestService,
    private readonly feedback: QrFeedbackService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Resolve a table QR: branding, table, current captain, ordering state' })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrResolveResponseSchema) })
  resolve(
    @Param('token', QrTokenPipe) token: string,
    @Req() request: Request,
  ): Promise<QrResolveResponse> {
    return this.service.resolve(token, clientIp(request));
  }

  @Get('feedback/form')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ schema: zodOpenApiSchema(qrFeedbackFormResponseSchema) })
  getFeedbackForm(
    @Param('token', QrTokenPipe) token: string,
    @Req() request: Request,
  ): Promise<QrFeedbackFormResponse> {
    return this.feedback.getGuestForm(token, clientIp(request));
  }

  @Post('feedback')
  @HttpCode(200)
  @ApiOperation({ summary: 'Send feedback about this table visit' })
  @ApiBody({ schema: zodOpenApiSchema(qrFeedbackRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(okResponseSchema) })
  submitFeedback(
    @Param('token', QrTokenPipe) token: string,
    @Req() request: Request,
    @Body(new ZodValidationPipe(qrFeedbackRequestSchema)) input: QrFeedbackRequest,
    @Headers(GUEST_SECRET_HEADER) secret?: string,
  ): Promise<OkResponse> {
    return this.feedback.submit(token, clientIp(request), input, secret);
  }

  @Get('menu')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: "The restaurant's active menu for this table (sold-out items flagged)" })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrMenuResponseSchema) })
  menu(@Param('token', QrTokenPipe) token: string): Promise<QrMenuResponse> {
    return this.service.menu(token);
  }

  @Post('phone-otp/send')
  @HttpCode(200)
  @ApiOperation({ summary: "Send a WhatsApp code to the guest's phone; needed before every join" })
  @ApiBody({ schema: zodOpenApiSchema(sendPhoneOtpRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(sendPhoneOtpResponseSchema) })
  @ApiConflictResponse(apiError('Ordering is not available at this table'))
  @ApiServiceUnavailableResponse(
    apiError('WhatsApp delivery is unavailable (code OTP_DELIVERY_UNAVAILABLE)'),
  )
  sendPhoneOtp(
    @Param('token', QrTokenPipe) token: string,
    @Body(new ZodValidationPipe(sendPhoneOtpRequestSchema)) input: SendPhoneOtpRequest,
    @Req() request: Request,
  ): Promise<SendPhoneOtpResponse> {
    return this.service.sendJoinOtp(token, input, clientIp(request));
  }

  @Post('phone-otp/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Check the code; returns the proof to send with join' })
  @ApiBody({ schema: zodOpenApiSchema(verifyPhoneOtpRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(verifyPhoneOtpResponseSchema) })
  @ApiBadRequestResponse(apiError('Wrong, expired or used code (code PHONE_OTP_INVALID)'))
  verifyPhoneOtp(
    @Param('token', QrTokenPipe) token: string,
    @Body(new ZodValidationPipe(verifyPhoneOtpRequestSchema)) input: VerifyPhoneOtpRequest,
    @Req() request: Request,
  ): Promise<VerifyPhoneOtpResponse> {
    return this.service.verifyJoinOtp(token, input, clientIp(request));
  }

  @Post('join')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Join the table with name and a WhatsApp-verified phone (both required); returns the device secret',
  })
  @ApiBadRequestResponse(apiError('Phone not verified (code PHONE_VERIFICATION_REQUIRED)'))
  @ApiBody({ schema: zodOpenApiSchema(qrJoinRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrJoinResponseSchema) })
  @ApiConflictResponse(apiError('Ordering is not available at this table'))
  join(
    @Param('token', QrTokenPipe) token: string,
    @Body(new ZodValidationPipe(qrJoinRequestSchema)) input: QrJoinRequest,
    @Req() request: Request,
  ): Promise<QrJoinResponse> {
    return this.service.join(token, input, clientIp(request));
  }

  @Get('session')
  @Header('Cache-Control', 'no-store')
  @guestSecretHeader
  @ApiOperation({ summary: 'Shared cart, rounds with live status, and the bill for this visit' })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrSessionResponseSchema) })
  @ApiUnauthorizedResponse(apiError('Missing or unknown guest secret'))
  @ApiGoneResponse(apiError('The visit has ended'))
  session(
    @Param('token', QrTokenPipe) token: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
  ): Promise<QrSessionResponse> {
    return this.service.session(token, secret);
  }

  @Post('realtime/auth')
  @HttpCode(200)
  @guestSecretHeader
  @ApiOperation({ summary: "Authorize the guest's Pusher subscription to this visit's channel" })
  @ApiBody({ schema: zodOpenApiSchema(qrChannelAuthRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrChannelAuthResponseSchema) })
  authorize(
    @Param('token', QrTokenPipe) token: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(qrChannelAuthRequestSchema)) input: QrChannelAuthRequest,
  ): Promise<QrChannelAuthResponse> {
    return this.service.authorizeChannel(token, secret, input);
  }

  @Post('cart/items')
  @HttpCode(200)
  @guestSecretHeader
  @ApiOperation({ summary: 'Add a dish to the shared cart (merges with your same line)' })
  @ApiBody({ schema: zodOpenApiSchema(qrAddCartItemRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrSessionResponseSchema) })
  addCartItem(
    @Param('token', QrTokenPipe) token: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(qrAddCartItemRequestSchema)) input: QrAddCartItemRequest,
  ): Promise<QrSessionResponse> {
    return this.service.addCartItem(token, secret, input);
  }

  @Patch('cart/items/:lineId')
  @guestSecretHeader
  @ApiOperation({ summary: 'Change a cart line quantity (0 removes it)' })
  @ApiBody({ schema: zodOpenApiSchema(qrUpdateCartItemRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrSessionResponseSchema) })
  updateCartItem(
    @Param('token', QrTokenPipe) token: string,
    @Param('lineId', ParseUUIDPipe) lineId: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(qrUpdateCartItemRequestSchema)) input: QrUpdateCartItemRequest,
  ): Promise<QrSessionResponse> {
    return this.service.updateCartItem(token, secret, lineId, input);
  }

  @Post('rounds')
  @HttpCode(200)
  @guestSecretHeader
  @ApiOperation({
    summary: "Send the cart as a new round to the table's captain (idempotent per key)",
  })
  @ApiBody({ schema: zodOpenApiSchema(qrSubmitRoundRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrSessionResponseSchema) })
  @ApiConflictResponse(apiError('Ordering is off, or a dish has sold out'))
  submitRound(
    @Param('token', QrTokenPipe) token: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(qrSubmitRoundRequestSchema)) input: QrSubmitRoundRequest,
  ): Promise<QrSessionResponse> {
    return this.service.submitRound(token, secret, input);
  }

  @Post('rounds/:roundId/restore')
  @HttpCode(200)
  @guestSecretHeader
  @ApiOperation({ summary: "Put a rejected round's dishes back in the cart to edit and resend" })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrSessionResponseSchema) })
  restore(
    @Param('token', QrTokenPipe) token: string,
    @Param('roundId', ParseUUIDPipe) roundId: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
  ): Promise<QrSessionResponse> {
    return this.service.restoreRejectedRound(token, secret, roundId);
  }

  @Post('call-server')
  @HttpCode(200)
  @guestSecretHeader
  @ApiOperation({ summary: "Ask the table's captain to come over" })
  @ApiOkResponse({ schema: zodOpenApiSchema(okResponseSchema) })
  callServer(
    @Param('token', QrTokenPipe) token: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
  ): Promise<OkResponse> {
    return this.service.callServer(token, secret);
  }

  @Post('bill-request')
  @HttpCode(200)
  @guestSecretHeader
  @ApiOperation({ summary: 'Request the bill; the captain is notified' })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrSessionResponseSchema) })
  requestBill(
    @Param('token', QrTokenPipe) token: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
  ): Promise<QrSessionResponse> {
    return this.service.requestBill(token, secret);
  }

  @Post('split')
  @HttpCode(200)
  @guestSecretHeader
  @ApiOperation({ summary: 'Split the bill: full, equally, by item or a custom amount' })
  @ApiBody({ schema: zodOpenApiSchema(qrSplitRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrSessionResponseSchema) })
  split(
    @Param('token', QrTokenPipe) token: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(qrSplitRequestSchema)) input: QrSplitRequest,
  ): Promise<QrSessionResponse> {
    return this.service.split(token, secret, input);
  }

  @Post('shares/:shareId/pay')
  @HttpCode(200)
  @guestSecretHeader
  @ApiOperation({
    summary: 'Ask the captain to collect a share (UPI on the restaurant QR, cash or card)',
    description: 'Never marks the share paid: only staff can confirm a payment.',
  })
  @ApiBody({ schema: zodOpenApiSchema(qrRequestPaymentRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrSessionResponseSchema) })
  requestPayment(
    @Param('token', QrTokenPipe) token: string,
    @Param('shareId', ParseUUIDPipe) shareId: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(qrRequestPaymentRequestSchema)) input: QrRequestPaymentRequest,
  ): Promise<QrSessionResponse> {
    return this.service.requestPayment(token, secret, shareId, input);
  }

  // ----- Online payment with Razorpay (REST-121) -----

  @Get('payments/options')
  @Header('Cache-Control', 'no-store')
  @guestSecretHeader
  @ApiOperation({ summary: 'Tip presets and the waiters a guest can tip (table captain first)' })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrPaymentOptionsResponseSchema) })
  paymentOptions(
    @Param('token', QrTokenPipe) token: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
  ): Promise<QrPaymentOptionsResponse> {
    return this.service.paymentOptions(token, secret);
  }

  @Post('payments/razorpay/order')
  @HttpCode(200)
  @guestSecretHeader
  @ApiOperation({
    summary: 'Start Razorpay checkout for a share (full bill or split) with an optional tip',
    description:
      'Charges the share amount plus the tip. The tip never counts toward the bill balance.',
  })
  @ApiBody({ schema: zodOpenApiSchema(qrRazorpayOrderRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrRazorpayOrderResponseSchema) })
  @ApiConflictResponse(apiError('Share already paid, bill settled, or amount exceeds the balance'))
  createRazorpayOrder(
    @Param('token', QrTokenPipe) token: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(qrRazorpayOrderRequestSchema)) input: QrRazorpayOrderRequest,
  ): Promise<QrRazorpayOrderResponse> {
    return this.service.createRazorpayOrder(token, secret, input);
  }

  @Post('payments/razorpay/share-link')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @guestSecretHeader
  @ApiOperation({
    summary: 'Razorpay QR (payment link) for an unpaid share, for a tablemate to scan and pay',
    description:
      'Reuses the open link for the share after checking it with Razorpay. The share is marked paid when Razorpay confirms (webhook).',
  })
  @ApiBody({ schema: zodOpenApiSchema(qrRazorpayShareLinkRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(razorpayLinkSchema) })
  @ApiConflictResponse(apiError('Share already paid, bill settled, or amount exceeds the balance'))
  createRazorpayShareLink(
    @Param('token', QrTokenPipe) token: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(qrRazorpayShareLinkRequestSchema))
    input: QrRazorpayShareLinkRequest,
  ): Promise<RazorpayLink> {
    return this.service.createRazorpayShareLink(token, secret, input);
  }

  @Post('payments/razorpay/share-link/simulate')
  @HttpCode(200)
  @guestSecretHeader
  @ApiOperation({ summary: 'Fake mode only: simulate someone paying the share QR' })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrSessionResponseSchema) })
  simulateRazorpayShareLink(
    @Param('token', QrTokenPipe) token: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(qrRazorpayShareLinkRequestSchema))
    input: QrRazorpayShareLinkRequest,
  ): Promise<QrSessionResponse> {
    return this.service.simulateRazorpayShareLink(token, secret, input);
  }

  @Post('payments/razorpay/verify')
  @HttpCode(200)
  @guestSecretHeader
  @ApiOperation({
    summary: 'Confirm a Razorpay checkout: verify the signature, mark the share paid',
    description: 'Idempotent with the webhook. A fully paid bill settles and the visit closes.',
  })
  @ApiBody({ schema: zodOpenApiSchema(qrRazorpayVerifyRequestSchema) })
  @ApiOkResponse({ schema: zodOpenApiSchema(qrSessionResponseSchema) })
  verifyRazorpayPayment(
    @Param('token', QrTokenPipe) token: string,
    @Headers(GUEST_SECRET_HEADER) secret: string | undefined,
    @Body(new ZodValidationPipe(qrRazorpayVerifyRequestSchema)) input: QrRazorpayVerifyRequest,
  ): Promise<QrSessionResponse> {
    return this.service.verifyRazorpayPayment(token, secret, input);
  }
}
