# REST-102 — Waste management: implementation plan

Ticket: https://restaurant-dev.atlassian.net/browse/REST-102 · Hi-fi canvas: https://claude.ai/artifact/Q8QxVQ42gmWmfVzC3cd64D · Follow-up: REST-115 (void a sent item + cancelled-after-ready prompt)

Branch: `REST-102-waste-management` (one branch, one PR).

## 0. Decisions (agreed 2026-11-30)

| Topic             | Decision                                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sales deduction   | When a KOT leaves **PENDING** (PENDING → PREPARING), each KOT item deducts recipe × quantity × portion factor, FIFO, once (`kot_items.stock_deducted_at`). Staff + QR share it. |
| Short stock       | Never blocks. A shortfall is deducted with no batch at the average cost, `current_stock` goes negative, the ingredient shows **Recount needed**. A later receipt settles it.    |
| Food cost (daily) | Sum of today's `SALE` movement cost. "Today" = restaurant local day (`restaurants.timezone`).                                                                                   |
| Buffer            | `stock_items.waste_buffer_pct` (default 0) + optional `recipe_items.waste_buffer_pct` override. Allowance today = Σ sold base qty × effective %, stored per SALE movement.      |
| Statuses          | LOGGED · IN_BUFFER · NEEDS_REVIEW · ACKNOWLEDGED · DISPUTED.                                                                                                                    |
| Escalation        | Counted cost > single-entry limit, or the entry that takes the day from ≤ threshold to > threshold. Push + in-app to users holding `waste:review` (owner included).             |
| Photos            | Exactly one, on disk under `WASTE_PHOTO_DIR/<restaurantId>/<entryId>.<ext>` (volume `waste-photos`), type sniffed from magic bytes, ≤ 8 MB, served through an authorised GET.   |
| Ordering block    | A dish can't be ordered (staff or QR) while: AI recipe unreviewed, recipe required but missing, or an ingredient has no opening stock. Enforced immediately.                    |
| Policy            | Columns on `restaurants`: `waste_daily_threshold_pct` (2.00), `waste_single_entry_limit` (500.00). Balanced by default, no onboarding step.                                     |
| Out of scope      | Cancelled-after-ready (REST-115), email / digest.                                                                                                                               |

## 1. Data model

- `StockMovementKind` + `SALE`. `stock_movements` + `waste_entry_id`, `kot_item_id`, `buffer_quantity` (SALE only).
- `stock_items` + `waste_buffer_pct Decimal(5,2) default 0`, `recount_flagged_at Timestamptz?`.
- `recipe_items` + `waste_buffer_pct Decimal(5,2)?` (null = inherit).
- `kot_items` + `stock_deducted_at Timestamptz?`.
- `restaurants` + `waste_daily_threshold_pct`, `waste_single_entry_limit`.
- New `waste_reasons` (per tenant, `covered_by_buffer`, `is_system`, `is_active`, `sort_order`).
- New `waste_entries` (subject DISH|INGREDIENT, item snapshot, quantity + unit, cost, counted cost, status, escalation, photo, review fields, local day) and `waste_entry_lines` (per ingredient: base qty, cost, covered qty/cost, stock after).
- `NotificationType` + `WASTE_NEEDS_REVIEW`, `WASTE_REVIEWED`; `NotificationEntity` + `WASTE_ENTRY`.
- Data migrations: default waste reasons for every restaurant; `waste:*` grants to the system Manager / Kitchen Staff / Bar Staff roles.

## 2. API (`apps/api/src/waste`, `apps/api/src/stock`)

- `StockLedger` (stock module): the single FIFO remover used by adjustments, waste and sales, with negative-stock support, plus `addStock` settling a deficit from the new batch.
- `StockConsumptionService.consumeKot(tx, …)`: called from `withLockedKot` on PENDING → PREPARING.
- `WasteService`: estimate, create (multipart), list/filter, detail, photo, review (acknowledge / dispute), overview (today meter, KPIs, 14-day trend, by reason / item), options (items to pick).
- Settings: `GET/PATCH /waste/policy`, `GET/POST/PATCH /waste/reasons`.
- Menu: `setupIssues` on menu item responses; order-items and QR cart/submit reject not-set-up dishes.
- Permissions: `waste:log`, `waste:read`, `waste:review`, `waste:settings`.

## 3. Web (`apps/web`)

- Sidebar: Waste in Service. Routes: `/waste` (staff home + manager overview), `/waste/new` (camera-first quick log), `/waste/log` (table + drawer, photo cards on tablet), `/waste/review` (inbox), `/waste/entries/[id]` (phone review).
- Settings: Waste policy, Waste reasons (new WASTE group in the settings nav).
- Recipe editor: Buffer % column + allowance. Inventory: default Buffer % on the ingredient, Recount needed badge.
- Roles: the four `waste:*` rows (catalog labels). Menu + ordering: Needs setup badge, unorderable.

## 4. Tests

Ledger (negative stock, deficit settling), sale deduction (portion factor, once only), waste status / escalation maths, setup issues, permissions defaults.
