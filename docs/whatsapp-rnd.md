# WhatsApp Integration R&D — REST-119

## Decision: Meta Cloud API direct (no Twilio)

We evaluated Twilio's WhatsApp API and Meta's Cloud API as a Tech Provider.

**Twilio ruled out because:**

- Twilio does not support WhatsApp Coexistence. A restaurant using the WhatsApp Business app on a phone must fully migrate off that number to use Twilio. For Indian restaurants (the primary market), this is a non-starter — owners rely on the app for personal and customer communication.

**Meta Cloud API chosen because:**

- Supports Coexistence (the same number can run on both the app and the Cloud API).
- Direct relationship means no extra per-message markup.
- Tech Provider model: Restro is registered as a Business Solution Provider (BSP); each restaurant shares their WABA with Restro via Meta Embedded Signup v4.
- Message templates are submitted and managed per WABA, so each restaurant has its own template status and limits.

## Architecture

```
Restro API
  └─ WhatsAppModule
       ├─ WHATSAPP_ADAPTER token (selected by WA_PROVIDER env)
       │    ├─ FakeWhatsAppAdapter  (dev/test)
       │    └─ MetaCloudApiAdapter  (production)
       ├─ WhatsAppService           (business logic: sender selection, fallback)
       └─ WhatsAppSettingsService   (per-restaurant WABA config)

Restaurant (DB)
  └─ 16 WA fields (wabaId, wabaPhoneNumberId, wabaAccessToken, ...)

WhatsAppMessage (DB)
  └─ delivery log per bill (status: QUEUED → SENT → DELIVERED → READ | FAILED)
```

## Sender model

Every guest message has two possible senders:

| Sender     | When used                                                                       |
| ---------- | ------------------------------------------------------------------------------- |
| **OWN**    | Restaurant has a healthy connected WABA _and_ `waSenderType = OWN`              |
| **RESTRO** | Fallback: restaurant has no WABA, WABA is unhealthy, or `waSenderType = RESTRO` |

A "healthy" WABA means:

- `wabaPhoneNumberId` and `wabaAccessToken` are set
- `wabaQuality` is not `RED`
- `waBillTemplateStatus` is `APPROVED`
- `wabaDisplayNameStatus` is `APPROVED`

If the restaurant chooses OWN but the WABA is unhealthy, messages fall back to RESTRO automatically with a `senderReason` explaining why.

## Message templates

Two templates are used:

| Template                    | Sender                | Trigger                       |
| --------------------------- | --------------------- | ----------------------------- |
| `restro_onboarding_welcome` | RESTRO platform WABA  | Onboarding complete           |
| `restro_bill_paid`          | Restaurant's own WABA | Payment recorded (happy path) |
| `restro_bill_paid_fallback` | RESTRO platform WABA  | Payment recorded (fallback)   |

Templates must be pre-approved in Meta's template library. The fallback template includes a "Sent by Restro on behalf of [restaurant]" note in the footer.

## Delivery tracking

Delivery status is tracked in the `whatsapp_messages` table via Meta's webhook:

- `GET /webhooks/whatsapp` — Meta challenge verification
- `POST /webhooks/whatsapp` — delivery status updates (sent/delivered/read/failed)

The API endpoint `GET /bills/:id/whatsapp-messages` returns all messages for a bill. The web polls every 5 seconds while any message is in a non-terminal state.

## Setup flow (restaurant side)

The PoC settings page is at `/restaurant/settings/whatsapp`. The full Embedded Signup OAuth flow (window.FB popup) is deferred to Phase 2 — until then, Restro account managers connect WABAs manually via the API.

Steps a restaurant goes through:

1. Owner visits Settings → WhatsApp.
2. Chooses "Our restaurant's own WhatsApp number."
3. Launches Meta Embedded Signup (Phase 2: `window.FB.login()` with WhatsApp Business scope).
4. Authorises Restro as a Tech Provider on their WABA.
5. Restro exchanges the OAuth code for a permanent token, fetches WABA metadata, and submits the `restro_bill_paid` template.
6. Template is usually approved within minutes. Until then, fallback kicks in.

## Coexistence note

WhatsApp Coexistence lets a number run simultaneously on:

- The WhatsApp Business app (for manual staff messaging)
- Meta's Cloud API (for Restro's automated receipts)

There is no extra setup on the restaurant's side — Coexistence is enabled automatically when Restro registers the number on the Cloud API under the same WABA. Meta notifies the Business App user via a push notification.

## PoC scope (this branch)

1. **System message**: After onboarding completes, the owner receives a welcome WhatsApp from Restro's platform number. Source: `OnboardingService.completeOnboarding()` → `WhatsAppService.sendOnboardingWelcome()`.
2. **Restaurant receipt**: When a cashier records a payment and enters the guest's phone, a bill-paid receipt is sent from the restaurant's own WABA (or Restro's as fallback). Source: `BillsService.recordPayment()` → `WhatsAppService.sendBillPaidReceipt()`.

Both are **best-effort** — they never fail the core flow.

## Meta developer setup (what you need to provide)

Before going to production, the following are required from Meta:

| Item                          | Where to get it                                                            |
| ----------------------------- | -------------------------------------------------------------------------- |
| `WA_PLATFORM_PHONE_NUMBER_ID` | Meta for Developers → Your App → WhatsApp → API Setup                      |
| `WA_PLATFORM_ACCESS_TOKEN`    | Meta for Developers → System User → Generate token                         |
| `WA_APP_ID`                   | Meta for Developers → App Dashboard → App ID                               |
| `WA_APP_SECRET`               | Meta for Developers → App Dashboard → App Secret                           |
| `WA_WEBHOOK_VERIFY_TOKEN`     | Any random string; set it in both `.env` and Meta App Dashboard → Webhooks |
| Embedded Signup Config ID     | Meta for Developers → Facebook Login → Embedded Signup                     |

The webhook callback URL to register: `https://<your-domain>/webhooks/whatsapp`.

Subscribed fields: `messages` (for delivery status).
