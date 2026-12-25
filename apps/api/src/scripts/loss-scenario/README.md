# Loss Detective scenario: John's Bistro

This script builds a realistic 12-week history for John's Bistro, ending in a closing stock count left as a **draft**. You submit that draft in the app and check what Loss Detective finds.

## Run it

```bash
yarn workspace @rms/db migrate:reset              # optional: fresh database + seed (wipes it)
yarn dev                                          # API must be running
yarn workspace @rms/api scenario:loss --dry-run   # preview, writes nothing
yarn workspace @rms/api scenario:loss             # about 11 minutes
```

**Running it again starts over.** The script first clears its previous run, then replays the story: a new opening count six weeks ago, new events, and a new closing draft. It clears the orders, KOTs, voids, bills, payments, waste, purchase orders, goods receipts, both counts, Loss Detective analyses, cases and flags, and their notifications. It also clears what you added in the app on top of that run, such as an analysis of the closing count, a void you resolved, or applying the count to stock. Stock goes back to where it was. Waste that was awaiting review returns to awaiting review. Saffron and Truffle Oil are removed and added again.

Then sign in as **Meera** (`manager@gmail.com` / `qwerty123`), open **Inventory → Stock count**, submit the closing count, open **Inventory → Loss Detective**, and press **Analyse** on the banner to open the case files and AI summaries.

Analyse waits until no waste in the count windows is awaiting review. The run already clears the seeded ones, so it's normally ready straight away. Each press recomputes the numbers first, so waste disputed after submit is left out. The analysis gets a new id each time it's recomputed, and the page shows the new one.

| Flag / env         | Effect                                                                       |
| ------------------ | ---------------------------------------------------------------------------- |
| `--dry-run`        | Prints the story; writes nothing                                             |
| `--reset-only`     | Clears the previous run and stops                                            |
| `--smoke`          | Story days only, about 1 min. For checking the API; the numbers won't add up |
| `--force`          | Runs even if the restaurant has counts no recorded run made (adds on top)    |
| `SCENARIO_API_URL` | Needed if the API isn't on `http://localhost:3000`                           |

## How it works

- **Real API, then backdated.** Every action (walk-ins, orders, KOTs, kitchen statuses, voids, resolutions, waste, bills, payments, purchase orders, goods receipts, counts) goes through the API, so stock movements, bill events and live flags come from the real code. Each step's timestamps are then moved to its simulated day and time.
- **Own tables.** Terrace T11–T14 belong to Karan and T21–T24 to Rohan, so the live floor isn't touched.
- **Exact closing count.** Each line is opening + received − waste − used, as the engine works it out, minus the planned gap. Only the story ingredients show a difference.

| Period             | What happens                                                                 |
| ------------------ | ---------------------------------------------------------------------------- |
| Weeks 12–7 ago     | Quiet service (~5 orders/day), normal void rate: the baseline                |
| 6 weeks ago, 09:30 | **Opening count**, submitted. Saffron was added 3 days earlier with no price |
| Last 6 weeks       | ~10 orders/day plus the story below. Truffle Oil added 10 days ago           |
| Today              | **Closing count**, left as a draft                                           |

## Cast

| Person           | Role in the story                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| Meera (Manager)  | Seats walk-ins, presses every void after cooking, applies discounts, acknowledges escalated waste |
| Karan (Captain)  | Captain of the tables where the paneer voids happen                                               |
| Rohan (Captain)  | Captain of the tables with most of the discounts                                                  |
| Kiran (Kitchen)  | Moves KOTs, resolves voids, logs waste                                                            |
| Rina (Reception) | Takes payments                                                                                    |

## Voids

**The pattern: Paneer.** 6 voids after cooking, all on Karan's tables, all pressed by Meera, Tue/Fri evenings over the last 3 weeks. All six tables paid cash.

| Day         | Dish            | Stage     | Reason             | Outcome          |
| ----------- | --------------- | --------- | ------------------ | ---------------- |
| Tue (wk −3) | Paneer Tikka ×2 | READY     | Taking too long    | Unresolved       |
| Fri (wk −3) | Paneer Tikka ×2 | COMPLETED | Guest changed mind | Served elsewhere |
| Tue (wk −2) | Palak Paneer ×2 | READY     | Taking too long    | Served elsewhere |
| Fri (wk −2) | Paneer Tikka ×2 | COMPLETED | Guest changed mind | Unresolved       |
| Last Fri    | Paneer Tikka ×2 | READY     | Taking too long    | Unresolved       |
| Last Fri    | Paneer Tikka ×2 | COMPLETED | Guest changed mind | Unresolved       |

The last Friday also has a Mutton void on Karan's table (unresolved). That's the third void of the shift, which raises **repeated-voids** flags for Meera and Karan.

**Every outcome, plus innocent ones:**

| Day | Dish               | Stage     | Reason                           | Outcome           | Why                      |
| --- | ------------------ | --------- | -------------------------------- | ----------------- | ------------------------ |
| −30 | Mutton Rogan Josh  | COMPLETED | Guest changed mind               | Logged as waste   | waste outcome            |
| −22 | Mutton Rogan Josh  | READY     | Other: "Sent to the wrong table" | Served elsewhere  | served-elsewhere outcome |
| −15 | Mutton Rogan Josh  | PREPARING | Guest changed mind               | Put back to stock | put-back outcome         |
| −35 | Paneer Tikka       | PENDING   | Wrong item entered               | (no stock used)   | innocent                 |
| −18 | Karahi Paneer      | READY     | Wrong item entered               | Logged as waste   | innocent                 |
| −27 | Goan Fish Curry    | COMPLETED | Wrong item entered               | Logged as waste   | innocent                 |
| −12 | Butter Chicken     | COMPLETED | Guest changed mind               | Served elsewhere  | single chicken void      |
| −5  | Chicken Biryani ×2 | COMPLETED | Guest changed mind               | Logged as waste   | guest changed mind       |
| −9  | Mutton Rogan Josh  | READY     | Guest changed mind, guest pays   | Given to guest    | packed to go (REST-151)  |
| −7  | Goan Fish Curry    | COMPLETED | Guest changed mind, guest pays   | Unresolved        | charged: not suspicious  |

**Guest still pays (REST-151).** "Guest changed mind" now presets "Guest still pays" for dishes the kitchen had started. The script states the choice on every void: only the two voids above are charged, and the story's paneer voids stay off the bill, so they remain suspicious. A charged void stays on the bill and never counts as suspicious, even when nobody resolves it. "Given to guest" counts as a sale in the stock numbers. Every dish in the story goes to the kitchen, so the bar's "put stock back" for READY items isn't shown.

**Baseline:** about 5% of orders across all 12 weeks have an honest void before cooking. Five cooked voids in the quiet weeks were all logged as waste.

## Waste incidents

Every incident is logged with a photo. Logged waste is subtracted before the gap, so it explains usage and never counts as loss. Heavy entries are escalated, and Meera acknowledges them the next morning.

**Waste already in the database for this period** (seeded entries) is handled in two ways:

- **Awaiting review (NEEDS_REVIEW):** the run acknowledges them before the closing count, as a manager's morning review would. Their stock was already removed when they were logged, so the numbers don't change.
- **Disputed:** left as they are. A dispute is final in the app, and the engine ignores disputed waste, so it doesn't explain the gap. The entries stay in the Waste log.

Analyse is blocked while any waste in the count windows is still awaiting review. The banner lists those entries and links to the Waste review page.

| Day       | Incident                                                         | Reason              |
| --------- | ---------------------------------------------------------------- | ------------------- |
| −29       | Pot of daal burnt in the rush (4 portions)                       | Overcooked / burnt  |
| −23       | Fish curry too spicy, remade                                     | Guest return        |
| −20       | Paneer block past its date (400 g)                               | Expired / spoiled   |
| −19       | **Server slipped with a tray**: 3 Paneer Tikka, 2 Butter Chicken | Dropped / accident  |
| −16       | Cream spill (0.5 L)                                              | Spill               |
| −13       | **Walk-in chiller tripped**: 4 kg chicken, 1.5 L cream           | Expired / spoiled   |
| −8        | Chicken portion dropped (300 g)                                  | Dropped / accident  |
| −6        | Butter chicken served cold, remade                               | Guest return        |
| −3        | Butter tub knocked off the shelf (500 g)                         | Spill               |
| Every Wed | Onion prep trim (150–300 g, covered by the recipe buffer)        | Prep trim / peeling |

## Deliveries and bills

- **Deliveries:** every Monday, a purchase order is sent and received in full for every ingredient the dishes use: Paneer, Chicken, Prawns, Fish, Mutton, Butter, Cream, Cheese, Mozzarella and Onion, plus the vegetables, flour, yogurt, pasta, spices, eggs and bread (`WEEKLY` in `plan.ts`). In week 3, the **prawn delivery is short: 2 kg of the 3 kg ordered**.
- **Discounts:** about a third of Rohan's bills get 10–14%, and three get **18%**, all applied by Meera. Karan's bills rarely get a discount.
- **Cancelled bill:** 9 days ago a bill on Rohan's table was cancelled after the food was cooked ("Guest request"), then rebilled and paid.
- **Payments:** about 60% cash, 25% UPI, 10% card and 5% split (cash + UPI). Every table has a guest count.

## What you should see after Submit

| Ingredient   | Result                        | Story                                                                                     |
| ------------ | ----------------------------- | ----------------------------------------------------------------------------------------- |
| Paneer       | **CRITICAL**, HIGH confidence | Voids explain ~71% of the gap; names Karan + Meera; innocent voids listed as explanations |
| Chicken      | **CRITICAL**, LOW confidence  | ~13% short, spread out, no void pattern                                                   |
| Prawns       | **CRITICAL**                  | ~12% short; the short delivery is in the case                                             |
| Butter       | WATCH                         | 6% short                                                                                  |
| Onion, Cream | OK                            | Within tolerance                                                                          |
| Cheese       | CHECK                         | 8% surplus                                                                                |
| Saffron      | NEEDS_COST                    | No purchase price                                                                         |
| Truffle Oil  | FIRST_COUNT                   | Added after the opening count                                                             |
| Mutton       | small gap                     | Its unresolved and served-elsewhere voids                                                 |

**Verified on a fresh run:** total loss ₹6,667.48; Chicken 11,804 g (13.0%, ₹2,962), Prawns 2,352 g (12.0%, ₹1,999), Paneer 3,239 g (13.5%, ₹1,048, 1,800 g of waste), Butter 1,141 g (6.0%, WATCH), Cheese −583 g (−8.0%, CHECK), Saffron NEEDS_COST, Truffle Oil FIRST_COUNT. Every other ingredient is OK.

## Confidence badge

Each case file carries a badge that says how well the evidence points to one cause. It measures the **voids**, not whether there is a loss, so a LOW case can still be a real gap.

The rule (`confidenceOf` in `apps/api/src/loss/engine/detection.ts`) looks at the suspicious voids:

| Badge                 | When                                                                                                                          | In the story                                                                    |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **HIGH confidence**   | Suspicious voids explain **at least 50%** of the gap, and **at least 70%** of them trace to one person (as voider or captain) | Paneer: voids explain about 71% of the gap, and they cluster on Karan and Meera |
| **MEDIUM confidence** | Suspicious voids explain **at least 25%** of the gap, but the HIGH test isn't met                                             | None in the story                                                               |
| **LOW confidence**    | Suspicious voids explain **under 25%** of the gap, so there is no clear void pattern                                          | Chicken: about 13% short, spread across many services, with no void pattern     |

Read a LOW badge as "the system can't tie this gap to one cause; look at the waste, deliveries and counting."

- **Flags tab:** every void after cooking, repeated voids (Meera, Karan), the cancelled cooked bill, and the three 18% discounts.
- **Run output:** the script prints this table with real figures, plus all waste logged since the opening count, by reason. The verified figures above come from a fresh run on the demo database.
- **Other rows:** only the story ingredients and Cheese (its planned surplus) show a CHECK or gap. If another ingredient shows CHECK, the dish uses an ingredient missing from `WEEKLY` in `plan.ts`.

## Safety

- The script writes into the database `DATABASE_URL` points at. It deletes only its own previous run: the rows recorded in `apps/api/data/loss-scenario/<database>-<restaurant>.json` (git-ignored) and the rows that hang off them. The record is written as the run goes, so a run that failed halfway is cleared too. A record from an earlier database (reset and reseeded since) is ignored.
- Runs from before this record existed weren't recorded. If the restaurant has counts that no recorded run made, the script stops. Reset and reseed once (`yarn workspace @rms/db migrate:reset`), or pass `--force`.
- It refuses to run while a count it didn't make is open (DRAFT).
- Don't use the app on the same database while it runs.

## Files

| File                          | Purpose                                                         |
| ----------------------------- | --------------------------------------------------------------- |
| `main.ts`                     | Entry point: guard, setup, phases, summary                      |
| `plan.ts`                     | The story as data (orders, voids, waste, deliveries, discounts) |
| `run.ts`                      | Plays one day through the API                                   |
| `backdate.ts`                 | Moves timestamps to simulated time; re-dates live flags         |
| `counts.ts`                   | Opening count, and the closing draft from the engine's figures  |
| `ledger.ts`                   | Records what a run wrote; clears it before the next run         |
| `api-client.ts`, `support.ts` | HTTP sessions, dates, seeded randomness                         |
