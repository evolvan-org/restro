# WhatsApp Integration R&D — REST-119

## Decision: Meta Cloud API direct (no Twilio)

We evaluated Twilio's WhatsApp API and Meta's Cloud API.

**Twilio ruled out because:**

- Twilio does not support WhatsApp Coexistence. A restaurant using the WhatsApp Business app on a phone must fully migrate off that number to use Twilio. For Indian restaurants (the primary market), this is a non-starter — owners rely on the app for personal and customer communication.

**Meta Cloud API chosen because:**

- Supports Coexistence (the same number can run on both the app and the Cloud API), for when restaurants connect their own numbers (see below).
- Direct relationship means no extra per-message markup.

## Current scope: everything is sent from Restro's own number

Every WhatsApp message goes from Restro's platform number (`WA_PLATFORM_PHONE_NUMBER_ID`), using Restro's system-user token (`WA_PLATFORM_ACCESS_TOKEN`):

1. **Owner welcome** after onboarding: `OnboardingService.completeOnboarding()` → `WhatsAppService.sendOnboardingWelcome()`.
2. **Verification codes** for the owner's WhatsApp number and guest phones: `WhatsAppService.sendVerificationCode()`.
3. **Guest receipts** when a cashier records a payment with the guest's phone: `BillsService.recordPayment()` → `WhatsAppService.sendBillPaidReceipt()`. The restaurant's name is the template header, so guests know who it's from. Each restaurant can turn receipts off in Settings → WhatsApp.

Receipts and the welcome are **best-effort** — they never fail the core flow. Verification codes and the Settings test receipt report failures to the user.

### Set aside: restaurants connecting their own number

Letting a restaurant send from its own number (Meta Embedded Signup, including Coexistence) needs Restro's Meta business to be verified and the app to pass App Review for advanced `whatsapp_business_management` and `whatsapp_business_messaging` access. Until then Meta shows "can't onboard customers" in the popup. That work is kept on the branch `REST-119-own-number-embedded-signup` and can be brought back once Meta approves the app.

## Architecture

```
Restro API
  └─ WhatsAppModule
       ├─ WHATSAPP_ADAPTER token (selected by WA_PROVIDER env)
       │    ├─ FakeWhatsAppAdapter  (dev/test)
       │    └─ MetaCloudApiAdapter  (production)
       └─ WhatsAppService           (sends every message from Restro's number)
  └─ WhatsAppSettingsService        (per-restaurant receipts switch, test receipt)

Restaurant (DB)
  └─ wa_guest_receipts_enabled

WhatsAppMessage (DB)
  └─ delivery log per bill (status: QUEUED → SENT → DELIVERED → READ | FAILED)
```

## Message templates

All templates live on Restro's WABA and must be approved in WhatsApp Manager:

| Template                    | Trigger                    |
| --------------------------- | -------------------------- |
| `restro_onboarding_welcome` | Onboarding complete        |
| `restro_bill_paid_fallback` | Payment recorded (receipt) |
| `restro_verify_code`        | Phone verification code    |

`restro_bill_paid_fallback` takes the restaurant name as its header and six body variables: guest, restaurant, bill number, amount, payment method, date/time. Its footer says "Sent by Restro on behalf of [restaurant]". (The name keeps "fallback" from when restaurants could also send from their own number.)

While templates are in review, `WA_USE_SAMPLE_TEMPLATES=true` sends Meta's pre-approved samples instead.

## Delivery tracking

Delivery status is tracked in the `whatsapp_messages` table via Meta's webhook:

- `GET /webhooks/whatsapp` — Meta challenge verification
- `POST /webhooks/whatsapp` — delivery status updates (sent/delivered/read/failed). Every POST is checked against `X-Hub-Signature-256` with `WA_APP_SECRET`.

The API endpoint `GET /bills/:id/whatsapp-messages` returns all messages for a bill. The web polls every 5 seconds while any message is in a non-terminal state.

## Meta developer setup (what you need to provide)

| Item                          | Where to get it                                                            |
| ----------------------------- | -------------------------------------------------------------------------- |
| `WA_PLATFORM_PHONE_NUMBER_ID` | Meta for Developers → Your App → WhatsApp → API Setup                      |
| `WA_PLATFORM_ACCESS_TOKEN`    | Meta Business Suite → System users → Generate token                        |
| `WA_APP_SECRET`               | Meta for Developers → App settings → Basic → App secret                    |
| `WA_WEBHOOK_VERIFY_TOKEN`     | Any random string; set it in both `.env` and Meta App Dashboard → Webhooks |

The webhook callback URL to register: `https://<your-domain>/webhooks/whatsapp`.

Subscribed fields: `messages` (for delivery status).
