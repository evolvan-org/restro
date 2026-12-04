# REST-94 + REST-115 — Voids and AI Loss Detective: implementation plan

Tickets:

- REST-94 (AI Loss Detective): https://restaurant-dev.atlassian.net/browse/REST-94. Prototype, which is the UI source of truth (match exactly): https://claude.ai/artifact/SvbXFPg2CH9LuoGTvbBFxB
- REST-115 (void a sent KOT item, with the cancelled-after-prep phone prompt): https://restaurant-dev.atlassian.net/browse/REST-115. Mandatory design: page "5 · Void (REST-115)" of https://claude.ai/artifact/Q8QxVQ42gmWmfVzC3cd64D

Both tickets ship on one branch, `REST-94-REST-115`, as one PR titled with both keys. Commits are atomic and follow the order in §9. Void and resolution commits start `REST-115 …`; Loss Detective commits start `REST-94 …`.

REST-115 supplies the void flow and REST-94 builds on it. Where the two tickets disagreed, the user decided (§0).

## 0. Decisions (agreed 2026-12-01)

### Voids (REST-115, with REST-94 additions)

| Topic            | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permissions      | REST-115 strict. `order:void` (Manager + Captain; Owner bypasses): void a whole order before prep, and void unsent or PENDING item units. `order:void-sent` (Manager only): void units at PREPARING, READY or COMPLETED. **No PIN and no approval flow**: a captain cannot void after cooking, so a manager does it from their own login.                                                                                                                             |
| Served items     | COMPLETED (served) lines can be voided under the after-cooking rules (`order:void-sent`). This overrides the design note "Served lines have no Void action".                                                                                                                                                                                                                                                                                                          |
| Whole-order void | REST-115 Flow A: only while no KOT has left PENDING and nothing is paid. Soft delete (`deleted_at`, `voided_by_user_id`, `void_reason`, status CANCELLED). A "Free table / Keep guests seated" choice. Open bill cancelled, QR session closed.                                                                                                                                                                                                                        |
| Item void        | REST-115 Flow B: full or partial quantity. Allocation: unsent units first, then PENDING, then later stages. Allowed while the bill is missing or OPEN (bill re-totals and unpaid QR shares are cleared); refused once a bill or a QR share is PAID.                                                                                                                                                                                                                   |
| Reasons          | Two seeded editable lists, one for order voids and one for item voids, with the design's chips as defaults. Order: Guest left, Entered by mistake, Wrong table, Other. Item: Guest changed mind, Wrong item entered, Taking too long, Other. "Other" needs text. Each reason has a "usually innocent" flag, used by Loss Detective. Managed in Settings.                                                                                                              |
| Kitchen display  | Voided quantity struck through, with a VOIDED badge and the reason. No waste dialogs on the big screen. A VOID slip prints when a thermal printer is set up.                                                                                                                                                                                                                                                                                                          |
| Resolution       | REST-115 Flow C. A void after cooking is `PENDING_RESOLUTION`. Phone push and in-app notice go to clocked-in station staff holding `waste:log`, plus the person who started preparing the ticket (with a station fallback). The sheet offers three actions: **Log as waste** (photo, no second deduction), **Served to another table** (no stock change), **Put stock back** (`SALE_REVERSAL`). The first to confirm wins; anyone else gets "Already resolved" (409). |

### Loss Detective (REST-94)

| Topic                    | Decision                                                                                                                                                                                                                                                                                            |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AI                       | Gemini Flash through the existing `AiProvider` (new task `loss-narrative`), with the fake provider in dev and CI. Not Claude.                                                                                                                                                                       |
| AI failure               | The job retries 3 times; a validation mismatch counts as a failure. After that the case shows "AI summary failed · Retry" and **no case content** until a retry succeeds.                                                                                                                           |
| Live flags               | **Every void after cooking** (naming the voider and the order's captain); repeated voids by one person in a service period (≥ 3); bill cancelled after food was cooked; large discount (≥ 15 % of subtotal). Thresholds live in settings. Shown in an in-app Flags tab and pushed to `loss:manage`. |
| Attribution              | A void after cooking is tied to **both** the voider and the order's captain. Patterns are found on either one.                                                                                                                                                                                      |
| Theoretical usage        | SALE minus SALE_REVERSAL for KOT items that were not voided, paid or not. Cancelled or unpaid bills are a separate detection signal.                                                                                                                                                                |
| Void outcomes in the gap | Log as waste → moves to waste (explained). Put back → reversed (explained). Served elsewhere → left out of theoretical (if true, the other table's sale balances it). Unresolved → stays in the gap. Each outcome is shown as evidence.                                                             |
| Windows                  | Per ingredient, from its previous count to this count, so partial and spot counts work together.                                                                                                                                                                                                    |
| Thresholds               | Tolerance default 3 % (restaurant), with a per-ingredient override. Critical = ≥ 10 % **and** ≥ ₹500 in the window (both configurable). A surplus beyond tolerance shows "Check" and never opens a case.                                                                                            |
| Cost                     | `stock_items.average_unit_cost` at window close. No cost → quantities only, plus "needs a cost". Monthly figures are labelled estimates.                                                                                                                                                            |
| Counts                   | `stock-count:write` = Manager only (Owner bypasses). Blind mode is a restaurant setting, on by default. One open count per restaurant, many counters, `counted_by` per line. Optional `storage_area` on stock items.                                                                                |
| Count posting            | Submit is analysis only. Afterwards a manager may press **Apply counts to stock** (ADJUSTMENT movements, clears recount flags).                                                                                                                                                                     |
| Shifts                   | Service periods in restaurant settings (Lunch 11:00–16:00 and Evening 18:00–24:00 by default, restaurant timezone). Staff are tied to a shift by what they did.                                                                                                                                     |
| Covers                   | Optional "Guests" field when opening an order, pre-filled from the reservation's party size. The per-cover check runs only on orders that have it.                                                                                                                                                  |
| Bill audit               | Append-only `bill_events`. Discount reason optional.                                                                                                                                                                                                                                                |
| Visibility               | Anyone with `loss:read` sees every case. Ticket criterion reworded to "only `loss:read` users see Loss Detective".                                                                                                                                                                                  |
| Case notify              | `loss:manage` holders minus anyone named in the case, by push and in-app.                                                                                                                                                                                                                           |
| Case actions             | Request recount, daily spot count for N days, and a CCTV + talk checklist. (The PIN switch is gone, since there is no PIN.)                                                                                                                                                                         |
| Export                   | Client-side PDF with the existing `jspdf` (toggles: appendix, anonymise staff, notes), plus copy link.                                                                                                                                                                                              |
| Seed                     | **On hold.** The user will say how the demo scripts should work. §8 lists only what the seed must reproduce.                                                                                                                                                                                        |

## 1. What already exists (reuse, don't rebuild)

- **Consumption snapshot:** `StockConsumptionService.consumeKot` writes one `SALE` movement per KOT item × ingredient, in base units, when a KOT leaves PENDING (`stock_movements.kot_item_id`, `kot_items.stock_deducted_at`). Theoretical usage is a sum over these movements, so no recipe versioning is needed.
- **Kitchen stage times:** `preparation_events` is immutable and per KOT, and `kots.accepted_at` also exists. "Cooking started at" and "who started it" both come from the PENDING → PREPARING event.
- **Receipts vs POs:** `inventory_receipt_lines.purchase_order_line_id` → `inventory_purchase_order_lines.quantity`.
- **Waste:** `waste_entries` + WASTE movements. `WasteService.create` is the one write path. `WasteRepository` food-cost and allowance queries read `kind = 'SALE'`.
- **Attendance:** `attendance_sessions` (open = `clock_out_at IS NULL`), for picking who receives the resolution prompt.
- **Jobs:** `AiJobRunner` (in-process, `FOR UPDATE SKIP LOCKED`, restart recovery) with pluggable `AiJobHandler`s.
- **Notifications:** `notifications` + `NotificationPublisher` (Pusher) + web push, as used by waste escalation. `QrRealtimePublisher` serves guest trackers.
- **Dead code to delete:** `apps/api/src/stock/ticket-stock-usage.ts` (`recordTicketStockUsage`) is never called.

## 2. Data model (`@rms/db`)

All new tables are tenant-scoped by `restaurant_id`, use UUID PKs and `Timestamptz(6)`, and have FK and filter indexes. There is one migration per commit group in §9. Hand-written SQL moves defaults onto existing restaurants and system roles (as `20261130120700_waste_defaults` did).

### 2.1 Voids (REST-115)

- `orders` + `deleted_at?`, `voided_by_user_id?`, `void_reason varchar(255)?`, `guest_count int?`. Every active-order query filters `deleted_at: null`: open order, floor board, lists and revenue reports.
- `order_items` + `voided_quantity int default 0`. Active = `quantity − voided_quantity`. Status becomes CANCELLED at 0. `sent_quantity` and price snapshots are kept.
- `kot_items` + `voided_quantity int default 0`.
- `void_reasons`: `scope` enum (ORDER, ITEM), `name`, `requires_note bool` (true for Other), `usually_innocent bool`, `is_system`, `is_active`, `sort_order`, `@@unique([restaurantId, scope, name])`.
- `kot_item_voids`, one row per void action (so a line can be voided in parts):
  - Who and what: `order_id`, `order_item_id`, `kot_id?` / `kot_item_id?` (null for unsent units), `quantity int > 0`, `kot_status_at_void KotStatus?`, `reason_id`, `reason` (text snapshot + Other note), `voided_by_user_id`, `order_captain_user_id?` (snapshot for attribution), `voided_at`.
  - Resolution: `resolution_status` enum (NOT_REQUIRED, PENDING_RESOLUTION, LOGGED_AS_WASTE, SERVED_ELSEWHERE, RETURNED_TO_STOCK), `resolved_by_user_id?`, `resolved_at?`, `waste_entry_id?`, `resolution_note?`.
  - Indexes: `[restaurantId, voidedAt]`, `[voidedByUserId, voidedAt]`, `[restaurantId, resolutionStatus]`.
- `StockMovementKind` + `SALE_REVERSAL`.
- Enum additions: `NotificationType` `kot.item-voided`; `NotificationEntity` `kot-item-void`; `ThermalKind` `void`.

### 2.2 Billing and settings

- `bill_events`: `bill_id`, `kind` enum (GENERATED, DISCOUNT_CHANGED, ITEM_VOIDED, CANCELLED, REGENERATED, PAID), `actor_id`, `reason?`, `data Json` (amounts before and after, as strings), `created_at`. Append-only.
- `service_periods`: `name`, `start_minute`, `end_minute` (minutes from local midnight; an end ≤ start crosses midnight), `sort_order`. Defaults are seeded.
- `restaurants` + `loss_tolerance_pct (3.00)`, `loss_critical_pct (10.00)`, `loss_critical_min_amount (500.00)`, `stock_count_blind_default (true)`, `flag_repeated_voids (3)`, `flag_large_discount_pct (15.00)`.

### 2.3 Stock counts

- `stock_items` + `storage_area varchar(60)?`, `loss_tolerance_pct Decimal(5,2)?` (null = restaurant default), `spot_count_until date?`.
- `stock_counts`: `number int` (shown as CS-0031), `status` enum (DRAFT, SUBMITTED, CANCELLED), `blind bool`, `started_by_user_id`, `submitted_by_user_id?`, `submitted_at?`, `applied_at?`, `applied_by_user_id?`, `note`. A partial unique index (raw migration) allows **one DRAFT per restaurant**.
- `stock_count_lines`: `count_id`, `stock_item_id`, `counted_quantity Decimal(12,3)` in base units, `entered_quantity` + `entered_unit`, `counted_by_user_id`, `counted_at`, `system_quantity Decimal?` (snapshot at submit), `@@unique([countId, stockItemId])`.

### 2.4 Loss Detective results

- `loss_analyses`: one per submitted count (`count_id @unique`). Fields: `status` (CALCULATED, ANALYSING, DONE, FAILED), coverage (`counted_items`, `active_items`), `total_loss`, `computed_at`, `source_stats Json`.
- `loss_variances`: `analysis_id`, `stock_item_id`, `window_start` / `window_end`, `previous_line_id`, `opening`, `received`, `waste`, `closing`, `actual`, `theoretical`, `voided_cooked`, `variance`, `variance_pct`, `tolerance_pct`, `unit_cost?`, `loss_amount?`, `status` (OK, WATCH, CRITICAL, CHECK, NEEDS_COST, FIRST_COUNT), `dish_breakdown Json`.
- `loss_cases`:
  - Identity: `number int` (LD-0007), `variance_id @unique`, `stock_item_id`, `previous_case_id?`.
  - Workflow: `status` (OPEN, UNDER_REVIEW, RESOLVED, DISMISSED), `confidence` (LOW, MEDIUM, HIGH), `assignee_id?`, `actions Json`.
  - Estimates: `est_monthly_food_cost?`, `est_monthly_unbilled?`.
  - Content: `findings Json` (frozen), `narrative_status` (PENDING, READY, FAILED), `narrative Json?`, `ai_job_id?`, `named_user_ids uuid[]`.
- `loss_case_evidence`: `case_id`, `step`, `finding_type`, `numbers Json`, `records Json` (`[{ type: 'kot'|'bill'|'count'|'receipt'|'waste'|'void', id, label }]`).
- `loss_case_events` (notes and audit trail): `case_id`, `actor_id?`, `kind` (COMPUTED, OPENED, VIEWED, STATUS_CHANGED, ASSIGNED, NOTE, ACTION, EXPORTED, NARRATIVE_READY, NARRATIVE_FAILED), `note?`, `data Json`.
- `loss_flags`: `kind` (VOID_AFTER_COOKING, REPEATED_VOIDS, BILL_CANCELLED_AFTER_COOKING, LARGE_DISCOUNT), `subject_user_ids uuid[]`, `occurred_at`, `local_day`, `service_period_name?`, `records Json`, `dedupe_key` (unique per restaurant), `status` (NEW, SEEN, DISMISSED), `case_id?`.
- Enum additions: `AiJobKind.LOSS_CASE`; `NotificationType` `loss.case-opened`, `loss.flag`, `stock-count.recount-requested`; `NotificationEntity` `loss-case`, `loss-flag`, `stock-count`.

## 3. Domain rules

### 3.1 Void a whole order (REST-115 Flow A, `POST /orders/:orderId/void`, `order:void`)

Body: `{ reasonId, note?, releaseTable: boolean }`. Everything runs inside `withLockedOrder`.

Refused with 409 if:

- the order is deleted, COMPLETED or CANCELLED;
- a bill or QR share is PAID; or
- any KOT has left PENDING.

Otherwise, in one transaction:

1. Soft-delete the order.
2. Cancel every active order item (full `voided_quantity`) and every PENDING KOT and KOT item, writing `kot_item_voids` rows with NOT_REQUIRED. Stock is never touched.
3. Cancel an OPEN bill (with a `bill_events` CANCELLED row) and delete unpaid QR shares.
4. Close the QR session.
5. Apply the table choice:
   - `releaseTable = true`: the table becomes AVAILABLE, and a linked seated reservation is cancelled with `tableId = null`.
   - `releaseTable = false`: the table stays OCCUPIED and the reservation stays SEATED.

After commit: KOT board, floor and QR realtime updates, and VOID slips.

### 3.2 Void items (REST-115 Flow B, `POST /orders/:orderId/items/:itemId/void`)

Body: `{ quantity?, kotItemId?, reasonId, note? }`. `quantity` defaults to all active units.

1. Inside `withLockedOrder`: the order must be OPEN or SUBMITTED and not deleted, and no bill or QR share may be PAID.
2. **Allocation:** with a `kotItemId`, units come from that line only. Without one, units are taken in this order: unsent units first, then PENDING KOT units, then PREPARING / READY / COMPLETED units (oldest first).
3. **Permission check inside the transaction:** if any allocated unit sits on a KOT past PENDING, the actor needs `order:void-sent` (otherwise 403). Unsent or PENDING units only need `order:void`.
4. Update counters. Raise `voided_quantity` on the order item and on each affected KOT item. When the order item has no active units left, it becomes CANCELLED.
5. Write the void records. Each affected KOT item gets a `kot_item_voids` row. PENDING units get NOT_REQUIRED and later stages get PENDING_RESOLUTION. Each row stores the order's captain as a snapshot.
6. **Stock:** PENDING units were never deducted, and `consumeKot` now deducts only `quantity − voided_quantity`. Units past PENDING keep their SALE movements until they are resolved.
7. **Bill:** `billingSubtotal` = Σ unit price × active quantity. If there is an OPEN bill, it is re-totalled with `calculateBill` (the discount cap is re-checked) and a `bill_events` ITEM_VOIDED row is written. Unpaid QR shares are cleared (`splitMode = null`) and `bill.changed` is published.
8. After commit:
   - KOT realtime update: struck-through quantity, VOIDED badge, reason. A fully voided PENDING ticket leaves the queue.
   - VOID slip, if a printer is set up.
   - The resolution prompt (§3.3) for PENDING_RESOLUTION rows.
   - `LossFlagService.onVoid` (§6).

### 3.3 Resolve a void after cooking (REST-115 Flow C)

**Who gets the prompt:** users with an open attendance session who hold `waste:log` and work the KOT's station, plus the user who moved the ticket to PREPARING, with duplicates removed. If none of those exist, every active station user holding `waste:log` gets it. The prompt is sent as a push plus an in-app `kot.item-voided` notice that deep-links to the phone sheet. It never appears on the big display.

**Endpoint:** `POST /orders/voids/:voidId/resolve` `{ action, note? }`, permission `waste:log`. A conditional update (`resolution_status = 'PENDING_RESOLUTION'`) guards it, so a duplicate gets 409 "Already resolved".

- **LOG_AS_WASTE:** the existing waste quick log opens pre-filled (dish, variant, quantity, station, `kotItemVoidId`). `WasteService.create` with a `kotItemVoidId` does not call `removeStock`. Instead it builds the entry and its lines from that KOT item's SALE movements, pro rata to the voided quantity and at their FIFO cost (buffer math and escalation unchanged). It writes paired `SALE_REVERSAL +q` / `WASTE −q` movements (net stock unchanged; theoretical usage moves into waste) and links `waste_entry_id`. The photo stays required.
- **SERVED_ELSEWHERE:** records the outcome and note only. Stock doesn't change.
- **RETURN_TO_STOCK:** under `lockRestaurantInventory`, takes the line's SALE movements LIFO and restores the pro-rata quantity (3 dp) to the original batches, or to `current_stock` for batchless shortfalls. It writes `SALE_REVERSAL +q` at the same unit cost with a negative pro-rata `buffer_quantity`.
- `WasteRepository` food-cost, food-cost-by-day and allowance queries change to `kind IN ('SALE', 'SALE_REVERSAL')`, so REST-102's daily % stays exact.

### 3.4 Bill events

`BillsService.generate / update / cancel / recordPayment` write a `bill_events` row in the same transaction. `UpdateBillRequest` gets an optional `discountReason`. The large-discount and cancel-after-cooking flags fire after commit.

### 3.5 Stock counts (`apps/api/src/stock-counts/`, `stock-count:write`)

- `POST /stock-counts` starts a DRAFT. Blind follows the restaurant default, and only `loss:read` holders may pass `blind: false`. Optional `stockItemIds` make it a spot count, and a recount request pre-fills one.
- `PUT /stock-counts/:id/lines/:stockItemId` `{ quantity, unit }` upserts one line. The last write wins, and `counted_by` / `counted_at` are set every time. Autosave serves as "Save draft".
- `GET /stock-counts/:id` returns the sheet grouped by storage area, marking "Due today" when `spot_count_until ≥ today`. It hides the expected quantity while blind is on.
- `POST /stock-counts/:id/submit` snapshots `system_quantity`, sets SUBMITTED, runs the variance engine (§4.1) in the same transaction and stores the results. It then enqueues one `LOSS_CASE` job per CRITICAL variance.
- `POST /stock-counts/:id/apply` (SUBMITTED only, once) posts ADJUSTMENTs to the counted quantities through the existing `adjust()` path and clears recount flags.
- `DELETE /stock-counts/:id` cancels a DRAFT.

## 4. Variance engine and detection (pure functions in `apps/api/src/loss/engine/`)

Every function takes plain data loaded by `LossEvidenceRepository` and returns findings with exact numbers and record IDs. There's no Prisma and no AI in them, and each has unit tests.

### 4.1 Variance (runs on submit)

This runs for each counted line that has a previous submitted line for the same ingredient. A line without one gets FIRST_COUNT.

- window = (previous `counted_at`, this `counted_at`]
- `received` = Σ RECEIPT movements in the window; `waste` = Σ |WASTE| movements in the window
- `actual` = opening + received − waste − closing. OPENING and ADJUSTMENT movements are system corrections and are ignored.
- `theoretical` = Σ (SALE − SALE_REVERSAL) for the active, non-voided quantity of KOT items
- `voided_cooked` = the SALE share of voids after cooking that were not logged as waste or put back (unresolved or served elsewhere), shown in the waterfall by outcome
- `variance` = actual − theoretical; `pct` = variance / theoretical
- Status:
  - NEEDS_COST: no cost and over tolerance.
  - CHECK: surplus beyond tolerance.
  - CRITICAL: pct ≥ critical % and loss ≥ the ₹ floor.
  - WATCH: pct > tolerance.
  - Otherwise OK.
- Dish breakdown = SALE grouped by menu item (and variant).

### 4.2 Detection checks (run in the job, for a CRITICAL ingredient)

| #   | Check                | Output                                                                                                                                                                       |
| --- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `stockMath`          | waterfall numbers and count line ids                                                                                                                                         |
| 2   | `salesJustify`       | theoretical, dish breakdown, bill and KOT counts                                                                                                                             |
| 3   | `supplierMatch`      | receipts in the window vs PO lines (matched / short / no PO) → ruled out, or a finding                                                                                       |
| 4   | `voidsAfterCooking`  | voids touching the ingredient past PENDING: KOT, dish, quantity, grams, minutes from cooking start to void, reason, innocent flag, voider, order captain, resolution outcome |
| 5   | `voidShareOfGap`     | Σ grams of suspicious voids / gap. Suspicious = not innocent, and unresolved or served elsewhere                                                                             |
| 6   | `shiftConcentration` | day × service period matrix of attributed grams                                                                                                                              |
| 7   | `staffConcentration` | voids per person in the window, **by voider and by order captain**, against a baseline (voids per person per week over the previous 6 weeks)                                 |
| 8   | `billPatterns`       | for the flagged orders: payment methods, bill per cover vs the window average (orders with guests only), cancelled or unpaid bills that had cooked items                     |
| 9   | `discounts`          | discount events on orders containing the ingredient, by actor                                                                                                                |
| 10  | `resolutions`        | how voids after cooking were resolved (waste / put back / served elsewhere / still unresolved, and by whom)                                                                  |
| 11  | `residualSpread`     | the gap minus suspicious voids, spread across shifts (coefficient of variation); even spread reads as "portioning drift"                                                     |
| 12  | `ruledOut`           | supplier OK, waste logged, other shifts normal. Count error stays "Not yet checked" until a recount exists                                                                   |

**Confidence** (rule-based):

- HIGH: suspicious voids explain ≥ 50 % of the gap, and ≥ 70 % of them are tied to one person (as voider or as captain).
- MEDIUM: suspicious voids explain ≥ 25 % of the gap.
- LOW: everything else.

**Impact:**

- Food cost = suspicious-void grams × cost, scaled to 30 days by window length.
- Unbilled revenue = Σ voided unit price × quantity, scaled the same way.

Both are labelled estimates.

## 5. Case lifecycle (`apps/api/src/loss/`)

- **Job handler** `LossCaseHandler` (`AiJobKind.LOSS_CASE`):
  - Loads the evidence and runs §4.2.
  - In one transaction (idempotent on `variance_id`, linked to the previous case for the ingredient), creates the case (narrative PENDING), its evidence rows and an OPENED event.
  - Writes the narrative (§7).
  - On READY, notifies `loss:manage` holders minus `named_user_ids`. After 3 failed attempts, sets `narrative_status = FAILED`.
- **Endpoints** (`loss:read` to read, `loss:manage` to change):
  - `GET /loss/analyses` (window picker), `GET /loss/analyses/:id` (KPIs, variance table, 6-window trend, top-case headline), `GET /loss/analyses/:id/ingredients/:stockItemId` (waterfall, heatmap, dishes, receipts)
  - `GET /loss/cases`, `GET /loss/cases/:id` (writes a VIEWED event, at most once per user per hour; no findings while the narrative isn't READY)
  - `PATCH /loss/cases/:id/status` `{ status, note }` (note required for RESOLVED / DISMISSED), `PATCH /loss/cases/:id/assignee`, `POST /loss/cases/:id/notes`, `POST /loss/cases/:id/retry-narrative`, `POST /loss/cases/:id/export` (audit only)
  - `POST /loss/cases/:id/actions` with `{ action: 'recount' }`, `{ action: 'spot-count', days }` or `{ action: 'checklist', item: 'cctv' | 'talk', key?, done }`:
    - `recount` creates or extends the DRAFT spot count for the ingredient and notifies `stock-count:write` holders.
    - `spot-count` sets `spot_count_until`.
    - Every action writes an ACTION event.
  - `GET /loss/evidence/{kot|bill|count|receipt|waste|void}/:id`: the evidence drawer, showing the full lifecycle from `preparation_events`, `kot_item_voids` (with resolution), `bill_events` and payments.
  - `GET /loss/flags`, `PATCH /loss/flags/:id` (mark seen or dismiss)
- **Settings:**
  - `GET/PUT /restaurant/settings/loss` (thresholds, blind default, flag limits)
  - `/restaurant/service-periods` CRUD
  - `/restaurant/void-reasons` CRUD (by scope, same shape as waste reasons)

## 6. Live flags (`LossFlagService`)

These run after commit. A failure is logged and never fails the business action. Flags are upserted by `dedupe_key`, so each one is raised once.

- **`onVoid`:** every unit voided past PENDING raises VOID_AFTER_COOKING, naming the voider and the order captain (key = void id). If one person (as voider or as captain) reaches `flag_repeated_voids` voids today in the current service period, that raises REPEATED_VOIDS (key = person/day/period).
- **`onBillCancelled`:** the order has KOT items with `stock_deducted_at` → BILL_CANCELLED_AFTER_COOKING.
- **`onDiscount`:** a discount ≥ `flag_large_discount_pct` of the subtotal → LARGE_DISCOUNT.
- **Delivery and linking:** flags go to `loss:manage` by push and in-app. When a case's evidence includes a flagged record, the flag gets the `case_id`.

## 7. AI narrative ("code finds, AI explains")

- **Input:** only the findings JSON, with record labels (KOT K-2231, bill B-1182, …) and staff names. The prompt sets an investigative tone ("pattern linked to", "for your review") and forbids accusatory wording.
- **Output schema:** `{ headline, steps: [{ findingId, sentence }], innocentExplanations: string[] }`. Actions and ruled-out text are deterministic.
- **Validator** (`narrative-validator.ts`, pure, unit-tested):
  - every `findingId` exists;
  - every number in the text (digits, %, ₹, kg/g, number words, times) is in the allowed set built from the findings;
  - every record label and staff name comes from the findings.
  - Any mismatch → reject and regenerate (the attempt counts).
- **Provider details:**
  - `AiTask` gains `'loss-narrative'`.
  - The fake provider builds a valid narrative from the findings.
  - The model comes from `AI_LOSS_MODEL` (default Flash).
  - Tokens are recorded in `ai_usage`; there's no daily quota.

## 8. Web (`apps/web`)

### REST-115: match page "5 · Void (REST-115)" exactly

- **Void order:** floor tile entry, tablet dialog, phone sheet. Reason chips (Other needs text), Free table / Keep guests seated. Offered only while nothing is preparing.
- **Void on each sent line:** table order screen and QR session screen. The dialog shows quantity stepper ("Void 1 of 3"), reason chips and a live bill preview. If the actor lacks `order:void-sent`, lines past PENDING show Void disabled with "Ask a manager".
- **Kitchen and bar display:** struck-through quantity, VOIDED badge, reason.
- **Station phone:** push → resolution sheet (3 actions) → served-elsewhere / put-back confirmations, or the camera and pre-filled waste log; "Already resolved" conflict state.
- **Settings:** Void reasons (order and item lists, innocent flag).

### REST-94: match the prototype exactly

- **Nav:** Inventory → **Loss Detective** (NEW badge), gated on `loss:read`. Stock count is reachable from there and from Inventory (`stock-count:write`).
- **Overview** `/inventory/loss`:
  - Header, window picker, counted by/at, coverage chip.
  - 5 KPIs and the AI headline card with its provenance label.
  - Sortable variance table and "How it works".
  - Flags tab.
  - States: no counts, one count, analysing (polls `loss_analyses.status`), all within tolerance, past window read-only, no access.
- **Ingredient** `/inventory/loss/ingredients/[id]?analysis=`: waterfall (with void outcomes), day × shift heatmap, dish breakdown, receipts with PO ticks.
- **Case file** `/inventory/loss/cases/[id]`:
  - Dossier header, status stepper with the required-note modal, confidence, estimates, assignee.
  - Evidence chain with record chips, timeline, staff comparison (voider and captain).
  - Ruled out, innocent explanations, recommended actions, notes, audit trail.
  - Export / share → jsPDF; "AI summary failed · Retry" state.
- **Evidence drawer:** KOT / bill / count / receipt / waste / void lifecycles.
- **Count sheet** `/inventory/stock-count/[id]` (tablet first): grouped by storage area, big inputs, blind toggle (if allowed), progress, autosave, submit → variance preview, "Apply counts to stock".
- **Elsewhere:**
  - Settings → Loss Detective (thresholds, blind default, flag limits, service periods).
  - Inventory item form → storage area + tolerance.
  - Order open → Guests; bill discount → optional reason.
  - Permission labels; notification bell mapping for the new types.
- Mobile 390 px case file and dark mode, as in the prototype.

**Seed (on hold).** Whatever form it takes must reproduce:

- paneer 3.2 kg short: opening 6.0 + received 26.0 − waste 0.4 − closing 7.0 = 24.6 actual, vs 21.4 theoretical;
- 6 voids after cooking on Tue/Fri evenings, all on one captain's tables, = 2.28 kg = 71 % (under REST-115 these are pressed by a manager, so the case names both);
- receipts matching POs, and all six tables paid cash;
- ~₹4,800/month food cost;
- a 6-week void baseline.

The ticket's demo headline wording will be adjusted accordingly.

## 9. Build order (atomic commits)

1. `REST-115` Permissions `order:void`, `order:void-sent`. `REST-94` permissions `loss:read`, `loss:manage`, `stock-count:write`. Defaults, data migration for system roles, web labels.
2. `REST-115` Schema: order soft delete, voided quantities, void reasons, `kot_item_voids`, `SALE_REVERSAL`, notification and thermal kinds (+ migration, tenant defaults).
3. `REST-115` API: void a whole order + tests.
4. `REST-115` API: void items (allocation, permission check, bill and QR share sync, `consumeKot` net of voids, realtime, VOID slip) + tests.
5. `REST-115` API: resolution prompt recipients + resolve endpoint (waste without double deduction, served elsewhere, `SALE_REVERSAL`) + waste food-cost queries + tests.
6. `REST-115` Web: void order dialog/sheet, void item dialog, KDS voided state, phone resolution sheet, void reasons settings.
7. `REST-94` Schema + API: bill events, discount reason, guest count, service periods, loss settings.
8. `REST-94` Web: Guests, discount reason, Loss Detective settings, service periods.
9. `REST-94` Schema + API: stock counts (draft, lines, submit, apply, storage area, spot-count due) + tests.
10. `REST-94` Web: count sheet.
11. `REST-94` Schema + API: variance engine + `loss_analyses` / `loss_variances` on submit + tests.
12. `REST-94` API: detection checks + case model + job handler + case and evidence endpoints + tests.
13. `REST-94` API: AI narrative + validator + fake provider output + retry + tests.
14. `REST-94` API: live flags + notifications.
15. `REST-94` Web: overview, ingredient drill-down, flags tab, states.
16. `REST-94` Web: case file, evidence drawer, actions, PDF export.
17. `REST-94` Delete dead `ticket-stock-usage.ts`; docs.
18. (Later, when decided) demo seed.

Each commit passes `yarn lint && yarn typecheck && yarn test`. End-to-end checks run on a scratch DB (as in REST-102), never resetting the shared `rms` DB.

## 10. Smaller decisions (confirmed 2026-12-01)

1. **Partial voids** are allowed (void 1 of 3), one `kot_item_voids` row per action.
2. **Window boundary** = each line's own `counted_at`.
3. **Manual adjustments** (ADJUSTMENT / OPENING, including "Apply counts to stock") are left out of actual usage.
4. **Voids before cooking** (unsent / PENDING) are normal edits: no flags and no suspicion. They still appear in staff void totals for context.
5. **One case per critical ingredient per count.** A repeat links to the previous case.
6. **The new-case notification goes out when the narrative is ready.**
7. The approval PIN, `kot:approve-void`, the "require approval" setting and the case-file PIN switch from the earlier REST-94 draft are **dropped** (REST-115 strict).
