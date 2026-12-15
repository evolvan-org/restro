# AI security audit (REST-127)

Scope: `/ai/*`, the Loss Detective routes that call a model, and every path that can reach
`AI_PROVIDER`.

## Access

| Route                                                         | Permission                                   |
| ------------------------------------------------------------- | -------------------------------------------- |
| `POST /ai/menu-scans`, retake page                            | `menu:scan`                                  |
| `POST /ai/invoice-scans`, retake page                         | `inventory:scan-invoice`                     |
| `POST /ai/recipe-drafts`                                      | `menu:write`                                 |
| `GET /ai/usage`, `GET /ai/realtime`, `POST /ai/realtime/auth` | any one of the three                         |
| `/ai/jobs/:id` (read, photo, cancel, release)                 | any one of the three, and the job kind's own |

Jobs are always looked up by restaurant. Starting a job gives no lasting access: losing the
permission removes it. Loss Detective jobs are not reachable through `/ai`.

## Limits

Per minute (429 when exceeded). Windows are fixed clock minutes, so up to twice a limit can pass
across a boundary:

| Operation                                                         | Per user | Per restaurant |
| ----------------------------------------------------------------- | -------- | -------------- |
| Menu scan, invoice scan, recipe draft (counted separately)        | 5        | 10             |
| Page retake                                                       | 10       | 20             |
| Realtime channel auth                                             | 30       | 120            |
| Loss analyze, retry summary, retry narrative (counted separately) | 5        | 10             |

Per day:

- Menu scans: `AI_DAILY_MENU_SCANS` (10) per restaurant.
- Invoice scans: `AI_DAILY_INVOICE_SCANS` (20) per restaurant.
- Recipe drafts: `AI_DAILY_RECIPE_DRAFTS` (10) requests per restaurant, up to 500 dishes each.
- Page retakes: 16 per scan.

A recipe draft is given back if its job fails without using the model, or is cancelled before it
starts.

Loss cases queued when a stock count is submitted have no daily cap: they are bounded by the
number of critical ingredients in the count.

## What human input reaches a model

No guest or public route (QR ordering, reservations, feedback, demo requests) reaches a model, and
there is no chat endpoint. Staff input that does:

| Input                                                  | Path                    |
| ------------------------------------------------------ | ----------------------- |
| Uploaded menu and invoice photos                       | scans                   |
| Dish name and category                                 | recipe drafts           |
| Ingredient, dish, staff and void or waste reason names | Loss Detective findings |

Free-text order notes, case notes and discount reasons are not part of any prompt.
`ai-security.spec.ts` fails if another module starts using the provider or `AiJobsService`.

## Recipe cache (shared by all restaurants)

Dishes with a short, plain name and category are drafted in their own model calls, apart from the
rest. Only those drafts are cached, when all their ingredients are catalog names (stored with the
catalog's spelling) and confidence is at least 60. The model sees server-made refs, never typed ones. Notes are never cached. Cached
rows are validated again when read. The migration for REST-127 empties the old cache.

Remaining risk: a plainly worded dish name could still skew the quantities drafted for other dishes
in the same call, and those quantities can be cached. No free text can cross restaurants.

## Leaks

- Clients get fixed error codes and messages, never provider messages or model output.
- Loss Detective no longer logs or stores raw error text or validator reasons (which quote the
  model). Timeline events written before this change are not rewritten.
- Provider error messages are logged with anything shaped like an API key masked.
- Realtime events go only to the private channel of the person who started the job.

## Known, not changed

- `@AllowDuringSetup()` on the AI controller also admits users who still have to change a one-time
  password (permissions still apply). Onboarding needs the decorator.
- The global exception filter logs Prisma error messages, which can include query arguments.
- AI jobs share one first-in-first-out queue, so a restaurant with large recipe drafts can delay
  others.
