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
2. **Guest receipts** when a cashier records a payment with the guest's phone: `BillsService.recordPayment()` → `WhatsAppService.sendBillPaidReceipt()`. The restaurant's name is the template header, so guests know who it's from. Each restaurant can turn receipts off in Settings → WhatsApp.

Receipts and the welcome are **best-effort** — they never fail the core flow. The Settings test receipt reports failures to the user. Verification codes don't use WhatsApp; see [SMS codes](#sms-codes-twilio).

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

| Template                     | Trigger                                         |
| ---------------------------- | ----------------------------------------------- |
| `restro_onboarding_welcome`  | Onboarding complete                             |
| `restro_bill_receipt`        | Payment recorded: receipt with the itemized PDF |
| `restro_bill_paid_fallback`  | Payment recorded: text-only receipt (fallback)  |
| `restro_day_closing_summary` | Business day closed: end-of-day summary         |

### `restro_bill_receipt` (submit this one in WhatsApp Manager)

- **Category:** Utility. **Language:** English (`en`). **Name:** `restro_bill_receipt`
- **Header:** Document (the receipt PDF is attached per message; upload any sample PDF for review)
- **Body:**

  ```
  Hi {{1}}, thank you for dining at {{2}}.

  Your receipt for bill {{3}} is attached.
  Total: {{4}}, paid by {{5}} on {{6}}.
  ```

  Sample values: `Asha`, `Spice Garden`, `INV-2026-000142`, `INR 1,890.00`, `UPI`, `10 Dec 2026, 09:42 pm`

- **Footer:** `Sent by Restro on behalf of the restaurant`

The API renders the PDF (`apps/api/src/bills/receipt-pdf.ts`), uploads it privately to Meta
(`POST /{phone-number-id}/media`, kept 30 days) and sends it as the header document, named
`Receipt-<bill number>.pdf`. Until this template is approved (Meta error 132001), or if the upload
fails, the guest gets `restro_bill_paid_fallback` instead, so nobody misses their receipt.

`restro_bill_paid_fallback` takes the restaurant name as its header and six body variables: guest, restaurant, bill number, amount, payment method, date/time. Its footer says "Sent by Restro on behalf of [restaurant]". (The name keeps "fallback" from when restaurants could also send from their own number.)

### `restro_day_closing_summary` (submit in WhatsApp Manager)

- **Category:** Utility. **Language:** English (`en`). **Name:** `restro_day_closing_summary`
- **Header:** Text, `Day closing: {{1}}` (the restaurant name)
- **Body** (9 variables, numbered from 1 separately from the header, in this order: date, total sales, paid bills, Cash, Card, UPI, GST, cash variance, flags line):

  ```
  Business day {{1}} is closed.

  Sales: ₹{{2}} from {{3}} paid bills.
  Cash: ₹{{4}}
  Card: ₹{{5}}
  UPI: ₹{{6}}
  GST collected: ₹{{7}}

  Cash variance: {{8}}
  Needs attention: {{9}}

  Open Day Closing to see the full summary and print it.
  ```

  Sample values: `13 Dec 2026`, `48,250.00`, `62`, `21,400.00`, `9,850.00`, `17,000.00`, `2,297.62`, `₹120.00 short`, `3 flags need review (2 loss, 1 waste)`

- **Button:** URL, `Open Day Closing` (static link to the Day Closing page)

Sent once per close to each active owner or manager (a role with `day-closing:manage`) who verified
their WhatsApp number and opted in, when the restaurant's "Send the Day Closing summary on WhatsApp"
switch is on. It carries no staff names. Variables must be single-line. A re-close after a reopen
sends a new summary; a retry of the same close does not. Until Meta approves it (error 132001) the
message is logged as failed with "Template not approved yet" and the in-app notification still goes
out.

### Who gets the receipt

Receipts go out automatically when a bill is paid, if the restaurant has them switched on:

1. The number the cashier typed on the payment screen, if any.
2. Otherwise the reservation or walk-in guest's phone.
3. Otherwise, at a QR table, the guest who paid last, else the first guest who joined.

When none is known, the payment screen asks for one; left blank, nothing is sent. "Don't send" skips
it for that payment. When a QR table's shares settle the bill, each guest who paid a share gets the
receipt at the number they verified when joining.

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

## SMS codes (Twilio)

Every phone verification code (sign-up, walk-ins, reservations, QR join, restaurant contact number, Profile WhatsApp number) goes by SMS through Twilio's Messages API (REST-179), from `apps/api/src/phone-verification/sender/`. Codes only go to Indian mobile numbers. The API makes and checks the codes itself; Twilio only delivers them. A failed send is never retried, because Twilio could deliver both texts.

| Variable                       | Where to get it                                                         |
| ------------------------------ | ----------------------------------------------------------------------- |
| `SMS_PROVIDER`                 | `twilio` in production; `fake` sends nothing and every code is `123456` |
| `TWILIO_ACCOUNT_SID`           | Twilio Console → Account info (`AC…`)                                   |
| `TWILIO_API_KEY_SID`           | Console → API keys (`SK…`)                                              |
| `TWILIO_API_KEY_SECRET`        | Shown once when the API key is created                                  |
| `TWILIO_MESSAGING_SERVICE_SID` | Console → Messaging → Services (`MG…`)                                  |

Console setup, before deploying:

1. Upgrade to a paid account and get its compliance profile approved. Trial accounts only text verified numbers.
2. Create a Messaging Service and add a sender to it.
3. In Messaging → Geo permissions, allow India only.
4. Create an API key and set the five variables above.

If a value is missing or Twilio is down, code requests return 503 `OTP_DELIVERY_UNAVAILABLE`. Staff can still seat or book a guest with a manager's approval (`reservation:approve-unverified`); sign-up and QR joining stop until it works again.
