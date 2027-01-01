# REST-164 — Master Admin and plans/paywall: design spec

Ticket: https://restaurant-dev.atlassian.net/browse/REST-164 (epic REST-163, "Packages, Entitlements & Master Admin").

**Source of truth for the UI (match it):** `docs/design/REST-164-master-admin-and-plans-paywall.html`, an offline copy of the Claude Design file. Open it in a browser; it has working prototypes. Claude Design link (owner access only): https://claude.ai/artifact/MmajN8Yts7qDrF1gUKLA5N

Where this doc and the HTML disagree, the **Decisions** below win, then the HTML.

## 0. Decisions that shape the design (agreed 2026-12-17)

| Topic                | Decision                                                                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Locked modules       | **Hidden completely** from the restaurant sidebar and settings nav. No lock badges. The "isn't in your plan" page exists only for direct URL or bookmark hits.                    |
| Core modules         | **Always on** in every package. Shown locked and checked in the package editor. Only the 15 add-on modules are switchable. The module counter counts core (Silver = 7 of 22).     |
| Package creation     | The admin can create packages ("New package" button, blank editor, Active toggle).                                                                                                |
| Extra list fields    | Restaurants list shows a **Complimentary** status, a **Last active** column and a **Reminder sent** label.                                                                        |
| Existing restaurants | Backfilled to Diamond as **Complimentary** (no expiry). The drawer's audit trail shows "System backfilled to Diamond (complimentary)".                                            |
| Grandfathering       | Package edits apply to **new subscribers only**. Every editor says so. Restaurants keep the modules and price they bought.                                                        |
| Billing              | Per restaurant, ex-GST, plus 18% GST. Monthly and annual (annual = 10 × monthly). Paid with Razorpay.                                                                             |
| Trial                | 14 days of the plan picked in the first setup step, with or without a payment method (REST-172).                                                                                  |
| Lapse                | The restaurant is **locked completely**, reads included, when the business day in which the plan ended closes. Auto-debit retries keep it open. Data is never deleted (REST-172). |
| Plan change          | Upgrade now (pay the prorated difference). Downgrade at term end; hidden modules keep their data.                                                                                 |

## 1. Theme and tokens

Reuse the existing "Espresso" theme (`apps/web/src/app/globals.css`); do not invent new colours.

| Token          | Value                           | Use                                                  |
| -------------- | ------------------------------- | ---------------------------------------------------- |
| Cream          | `#fffbf5`                       | Page background                                      |
| Espresso       | `#1c1410`                       | Text, admin sidebar background, selected filter chip |
| Ember          | `#b45309`                       | Primary buttons, links                               |
| Amber          | `#f59e0b`                       | Logo tile, accents                                   |
| Notice yellow  | pale amber banner               | "Applies to new subscribers only" notice             |
| Status colours | green / amber / red / tan pills | Active, Trial, Read-only, Complimentary              |

Font: Inter (as in the design file). Components to reuse from `apps/web/src/components/ui/*`: button, card, badge, table, sheet, dialog, switch, segmented-control, field. Tickets REST-169 extracts these into `@rms/ui` for the admin app.

## 2. Master Admin screens (`apps/admin`, 1440 px)

Shell: espresso sidebar (logo tile "R", "Restro / Master Admin", items **Restaurants** and **Packages**, footer with the admin's name "Asha K. · Platform admin" and a sign-out icon). Cream content area with a page title and a one-line subtitle.

### 2.1 Sign in

Centred card on cream: logo and "Master Admin" pill, title "Sign in", the line "For the Restro team only. Restaurant owners sign in at app.restro.in.", fields Work email and Password, an ember **Sign in** button, footer text "Every sign-in and change is recorded in the platform audit log."

**Not in the design yet:** the wrong-email-or-password error state. Use an inline error under the form with the standard error envelope message, the same pattern as the restaurant app's sign-in.

### 2.2 Restaurants list

- Title "Restaurants", subtitle "Every restaurant on Restro, its package and where its subscription stands."
- Filters: search box (name, owner, phone, email); status chips **All, Trial, Active, Read-only, Complimentary** with counts; an **All packages** select (Silver, Gold, Platinum, Diamond).
- Columns: Restaurant (name and city), Owner, Contact (phone and email), Package (name and term: Monthly, Annual, Trial, Backfill), Status pill, Trial / renewal (a date line; red "x days left" under 3 days; "Read-only n days" for lapsed; "Reminder sent" label for renewals with a reminder out; "No expiry" for complimentary), Staff (count), Last active ("12 min ago", "Yesterday").
- Footer line "Showing 8 of 8 restaurants · sorted by last active".
- Clicking a row opens the **drawer**.
- States: loading (skeleton rows that keep the table shape, filters stay usable), empty ("No restaurants yet", and "Clear filters" for a search with no matches), error ("Couldn't load restaurants" with **Try again** and a support line such as "503 · /admin/restaurants · 14:22 IST").
- Tablet (834 px): sidebar collapses behind a menu button; the Contact column moves into the drawer.

### 2.3 Restaurant drawer (right sheet)

Header: restaurant name, owner, phone, email, status pill, staff count, last active, close button.

Sections, in order:

1. **Subscription**: Package, Price locked at purchase ("Free trial", an amount, or "No charge" for complimentary), Started, Trial ends / Renews / Ends ("No expiry"), Payment ("None" or "Razorpay").
2. **Override actions** (three buttons): **Change package**, **Extend trial or access** (reads "Extend access" for a complimentary restaurant), **Grant or revoke a module**.
3. **Entitlements** ("22 of 22 modules"): chips grouped by area, as in 2.5.
4. A note "Snapshot taken when the package was bought. Later edits to the package don't change it."
5. **Audit trail**: entries "admin · action · 'reason' · date and time", for example "Asha K. extended trial by 7 days · 'Demo for chain owner' · 12 Dec, 4:10 pm". Empty state "No changes yet".

### 2.4 Override dialogs (every one needs a Reason and writes to the audit trail)

- **Change package**: restaurant name, current package and trial/renewal date, Package picker (Silver, Gold, Platinum, Diamond), Billing term (Monthly or Annual), Takes effect (Now or At term end), Reason (required). Notes: "The restaurant's modules are updated to the chosen package's current list." and "Billing isn't charged here: settle any difference outside Restro." Buttons Cancel and Change package.
- **Extend trial or access**: current end date, "Extend by" stepper (− 7 days +) with a live "New end date: 2 Jan 2027", Reason (required). Cancel and Extend. For a read-only restaurant the same dialog restores access until the chosen date.
- **Grant or revoke a module**: a switch per add-on module (15 of them), each marked "From plan" or "Granted by admin", Reason (required). Notes: "Individual overrides stay until removed, even if the package changes." and "Core operations are always on and aren't listed." Cancel and Save.

### 2.5 Packages list and editor

**List.** Title "Packages", subtitle "The plans restaurants can buy. Prices are per restaurant, ex-GST." A **New package** button (ember, top right). A yellow notice: "Edits change the package for new subscribers only. Restaurants already on a package keep the features and price they bought until they change plan." Columns: Package (colour dot and name), Description, Monthly, Annual, Modules ("7 of 22", "All, incl. future" for Diamond), On it now (restaurant count), **Edit**. Inactive packages carry an "Inactive" badge.

**Editor** (a full page, "← Packages", Cancel and **Save changes**; "Create package" for a new one). A yellow notice "Applies to new subscribers only. The 2 restaurants on Gold today keep their current modules and locked price."

- Details card: Name, Description, Monthly (₹), Annual (₹) with the helper "Ex-GST, per restaurant. Annual is usually 10 × monthly (two months free): ₹14,990." The annual price fills in from the monthly price and stays editable.
- Modules card ("15 of 22 included"), checklist grouped as below. **Core operations** are disabled and checked, with the note "Core operations are included in every package."
- A new package also shows an **Active** switch ("Inactive packages are hidden from the Plans page"), a "No restaurant is on this package yet" notice, and the hint "Add a name and a monthly price to save."
- **Diamond** shows the banner "Diamond includes everything. Every module is on and can't be switched off, and modules Restro releases later join Diamond automatically. You can still edit its name, description and prices." All 22 modules are locked on.
- Save failure: an inline error banner above the buttons, "Couldn't save {name}. The server didn't confirm the change, so nothing was saved."

**Module groups (22 modules)**

| Group                 | Modules                                                                                      | Seed packages             |
| --------------------- | -------------------------------------------------------------------------------------------- | ------------------------- |
| Core operations (7)   | Floor board and tables, Reservations, Orders and KOT, Billing, Menu, Guests, Roles and staff | Every package (always on) |
| Ordering and payments | QR ordering, Online payments, Thermal printing                                               | Gold and up               |
| Stock and costs       | Stock and inventory, Margins, Waste, Operating checks                                        | Gold and up               |
| People                | Workforce                                                                                    | Gold and up               |
| Messaging and reports | WhatsApp messaging, Advanced reports                                                         | Platinum and up           |
| AI                    | Chotu assistant, Photo scans                                                                 | Platinum and up           |
| Loss control          | Loss Detective, Food incidents, Void controls                                                | Diamond only              |

Seed packages (prices ex-GST): Silver ₹799 / ₹7,990, Gold ₹1,499 / ₹14,990, Platinum ₹2,499 / ₹24,990, Diamond ₹3,999 / ₹39,990 (monthly / annual).

## 3. Restaurant-side screens (`apps/web`)

### 3.1 Sidebar and gating

A restaurant's sidebar shows only the modules its package includes. Locked modules are not listed. **Plans and billing** is under Settings → Restaurant (`/restaurant/settings/plans`), listed for the owner only.

### 3.2 "Not in your plan" page

Only reached by a direct URL or bookmark. Centred card with a lock icon, the title "{Module} isn't in your {Plan} plan", a one-paragraph description of the module, the buttons **Upgrade to {cheapest plan that includes it}** and **Compare plans**, and the line "Only the account owner can change the plan. Staff see this page with a note to ask them." Mobile (390 px) has the same card.

### 3.3 Plans and billing

- Title and the line "Prices are per restaurant, plus 18% GST. Paid securely with Razorpay."
- Monthly / Annual segmented control with an "Annual: 2 months free" label.
- **Current plan** card: "Gold · monthly", Price (locked) ₹1,499 / month, Renews 08 Jan 2027, Payment "Razorpay · reminder 3 days before".
- Four plan cards (Silver, Gold, Platinum, Diamond): one-line pitch, price, "Billed monthly · cancel any time", an "Includes" list, and a button: **Your current plan**, **Upgrade to {Plan}**, **Downgrade to {Plan}**, **Choose {Plan}** (trial), or **Keep Diamond** (trial). Footnote: "Moving to a smaller plan hides modules but never deletes their data. It happens when the current term ends."
- Tablet (834 px): sidebar behind a menu button, cards two per row. Mobile (390 px): cards stacked.
- States: loading (cards hold their size), "Plans didn't load" with a retry, and the current plan is never affected.

### 3.4 Upgrade dialog (prorated)

"Upgrade to Platinum": a line on what is unlocked straight away, then the maths, for example Difference × 22/31 days ₹709.68, GST (18%) ₹127.74, **Pay today ₹837.42**, "Then on 08 Jan 2027 ₹2,499 / month". Buttons **Not now** and **Pay with Razorpay**.

### 3.5 Trial banner

> Changed in REST-172: the trial has the picked plan's modules, and the banner gives the lock time or the first payment date.

Shown on every page during the trial: "Diamond trial: 9 days left. Everything is unlocked until 26 Dec 2026. Pick a plan before then so service isn't interrupted." Plus a "Trial · 9 days" pill by the restaurant name.

### 3.6 Read-only lapse

> Changed in REST-172: an ended plan shows a lock dialog on every page, and only billing, login and support stay usable. The read-only state below remains for the 7-day notice given to restaurants that signed up before the change.

A "Read-only" pill and banner: "Read-only since 11 Dec. New orders, bills and edits are paused. No data has been deleted." A paywall dialog "Restro is read-only": "Your Gold plan ended on 11 Dec 2026. Renew to start taking orders and printing bills again. Everything you saved is still here." Shows the plan price, GST (18%), **Pay today**, and buttons **Renew Gold with Razorpay** and **Compare plans**. Staff who aren't the owner see "Ask your owner to renew" instead of the pay button.

## 4. Component inventory

Reuse from `apps/web/src/components/ui/*` (moving to `@rms/ui`): Button, Card, Badge/Pill, Table, Sheet (drawer), Dialog, Switch, SegmentedControl, Field, Skeleton, Banner (notice/error). New composite components: AdminShell (sidebar and header), RestaurantsTable, RestaurantDrawer, AuditTrail, PackageEditor, ModuleChecklist (grouped, with locked rows), PlanCard, UpgradeDialog, PaywallDialog, TrialBanner, LapseBanner, UpgradePrompt.

## 5. Coverage and gaps

Covered in the HTML (8 boards): Master Admin prototype (sign-in, list, drawer, three override dialogs, packages, editor, new package, Diamond), tablet Restaurants list, restaurant Plans and paywall prototype, tablet Plans (trial), mobile Plans, mobile lapse and paywall, mobile "not in your plan", and the loading, empty and error states.

Gaps to cover while building (use the standard patterns above):

- Sign-in error state (see 2.1).
- The "Restore access" wording variant of the extend dialog for a read-only restaurant.
- The mobile and tablet layouts of the admin app beyond the Restaurants list (the admin is a desktop tool; keep it usable at 834 px).

## 6. Which tickets use which part

| Ticket   | Sections                                                                    |
| -------- | --------------------------------------------------------------------------- |
| REST-165 | 0 (statuses: Complimentary, last active), 2.5 module groups and seed prices |
| REST-166 | 0, 3.2 (error wording)                                                      |
| REST-167 | 0, 3.1, 3.2, 3.5                                                            |
| REST-168 | 0, 2.2 to 2.5 (fields the API must return)                                  |
| REST-169 | 1, 2 (shell, sign-in), 4                                                    |
| REST-170 | 2.2 to 2.5                                                                  |
| REST-171 | 3.3 to 3.6                                                                  |
| REST-172 | 3.3, 3.4, 3.6 (payment states)                                              |
