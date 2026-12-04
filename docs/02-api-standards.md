# API Standards

Conventions for the NestJS REST API.

## Base URL & versioning

- Local base URL: `http://localhost:3000`
- Interactive docs (Swagger/OpenAPI): `/api/docs`
- Versioning strategy: URI-based (`/v1/...`) will be introduced when the first breaking change ships. Sprint 0 endpoints are unversioned.

## Shared contracts

Request and response shapes are defined once in `@rms/api-contract` as **Zod schemas**, with TypeScript types inferred from them. Both the API and the web client import the same schemas, so the two can never drift.

- **Validation:** controllers validate bodies with `ZodValidationPipe` (`common/pipes/`), passing the contract schema.
- **Swagger:** there are no DTO classes. Controllers pass contract schemas through `zodOpenApiSchema()` (`common/swagger/zod-openapi.ts`), e.g. `@ApiBody({ schema: zodOpenApiSchema(createStaffRequestSchema) })` and `@ApiOkResponse({ schema: zodOpenApiSchema(staffAccountSchema) })`; document query parameters with `@ApiZodQuery(schema)`. Don't hand-write OpenAPI schemas. Rules expressed with `.refine()` don't appear in OpenAPI, so document them with `.describe()` in the contract.

## Request conventions

- `Content-Type: application/json` for all request bodies.
- Request bodies are validated against their Zod schema; invalid payloads return `400` with per-field messages.
- Protected endpoints require a **Bearer JWT** (`Authorization: Bearer <token>`) issued by `POST /auth/login`. Protect a controller with `@UseGuards(JwtAuthGuard)` (`common/auth/`) and read the caller with `@CurrentUserId()`.

## Authentication & logout

Full details, including every `401` cause: [API Reference](04-api-reference.md#authentication).

- Access tokens are stateless JWTs that expire after 24 hours and carry the user's current `authVersion`. `JwtAuthGuard` rejects missing, invalid, expired, inactive-account, or superseded-version tokens with `401`.
- The web app stores the token in the persisted Redux `auth` slice (localStorage) and sends it through the axios request interceptor. A `401` response clears it.
- **Logout is client-side:** the web app deletes the stored token, clears cached query data and redirects to `/auth/login`. Password recovery increments `authVersion`, immediately invalidating every previously issued token for that user.
- Signed-in pages live under `app/(protected)/`. The layout redirects to `/auth/login` whenever there is no token, including after a refresh.

## Response conventions

- `2xx` responses return the resource or a resource envelope directly.
- Timestamps are ISO-8601 strings (UTC).
- Selectable-options endpoints are an exception to pagination: `GET /table-statuses` returns the complete array of active default and custom statuses for the caller's restaurant; `GET /tables/options` returns complete section/status options. `GET /table/statuses` remains the paginated status-management endpoint.
- List endpoints use the `Paginated<T>` shape from `@rms/shared` (`{ data, meta }`). In the contract, extend `paginationQuerySchema` for the query (`page`, `pageSize` ≤ 100) and wrap the item schema with `paginatedResponseSchema(item)`; build `meta` with `buildPageMeta`.

## Error envelope

Every error passes through a global exception filter and conforms to:

```json
{
  "statusCode": 401,
  "message": "Invalid credentials",
  "error": "Unauthorized",
  "timestamp": "2026-01-01T00:00:00.000Z",
  "path": "/auth/login"
}
```

`message` may be a string or an array of strings (validation errors). Internal errors return a generic `500` message without leaking stack traces.

Some errors also carry a machine-readable `code` (`API_ERROR_CODES` in `@rms/api-contract`), which clients branch on instead of matching `message`: `ONBOARDING_INCOMPLETE`, `ONBOARDING_REQUIRED`, `ONBOARDING_ALREADY_COMPLETED`, `ONBOARDING_DRAFT_CONFLICT`, `ONBOARDING_STAGE_FAILED` (adds `stage`) and `PASSWORD_CHANGE_REQUIRED`. Extra fields are only added by schemas registered in the exception filter.

## Endpoints

| Method | Path                                   | Auth / permission   | Description                                                                                                                                                                                                                                                                                                                                                     |
| ------ | -------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/status`                              | Public              | Reports the API is online (`StatusResponse`)                                                                                                                                                                                                                                                                                                                    |
| POST   | `/auth/login`                          | Public              | Exchanges email + password for an access token                                                                                                                                                                                                                                                                                                                  |
| POST   | `/auth/verify-email`                   | Public              | Consumes a single-use verification token                                                                                                                                                                                                                                                                                                                        |
| POST   | `/auth/resend-verification`            | Bearer              | Replaces and emails the caller's verification token                                                                                                                                                                                                                                                                                                             |
| POST   | `/auth/forgot-password`                | Public              | Returns an account-neutral response and emails a reset link for active accounts                                                                                                                                                                                                                                                                                 |
| POST   | `/demo-requests`                       | Public              | "Book a demo" lead (REST-129). Rate-limited to 5/hour per IP (429); a filled `website` honeypot gets `{ ok: true }` and is discarded. Saves to `demo_requests`, then emails the team best-effort (optional `EMAIL_TEMPLATE_DEMO_REQUEST_ID` + `DEMO_REQUEST_NOTIFY_EMAIL`) and the requester (optional `EMAIL_TEMPLATE_DEMO_REQUEST_CONFIRMATION_ID`, REST-130) |
| POST   | `/auth/reset-password`                 | Public              | Consumes a reset token, changes the password, and invalidates existing JWTs                                                                                                                                                                                                                                                                                     |
| POST   | `/auth/accept-invite`                  | Public              | Activates an invited staff account after setting its password                                                                                                                                                                                                                                                                                                   |
| GET    | `/profile`                             | Bearer              | Returns the caller's own profile, including role, read-only (`ProfileResponse`)                                                                                                                                                                                                                                                                                 |
| PATCH  | `/profile`                             | Bearer              | Updates the caller's name and phone (`UpdateProfileRequest` → `ProfileResponse`); email is immutable, sending it returns `400`                                                                                                                                                                                                                                  |
| PATCH  | `/profile/password`                    | Bearer              | Changes the caller's password (`ChangePasswordRequest` → `ChangePasswordResponse`); `400` if the current password is wrong                                                                                                                                                                                                                                      |
| GET    | `/staff`                               | `user:read`         | Lists the restaurant's staff, active and inactive (`StaffListQuery` → `StaffListResponse`); `search` matches name or email, `status` filters                                                                                                                                                                                                                    |
| GET    | `/staff/roles`                         | `user:write`        | Roles the caller may assign (`StaffRolesResponse`)                                                                                                                                                                                                                                                                                                              |
| POST   | `/users/staff`                         | `user:write`        | Creates an invited account and emails a single-use acceptance link; caller email must be verified                                                                                                                                                                                                                                                               |
| POST   | `/users/staff/:id/resend-invite`       | `user:write`        | Replaces and resends a pending invitation                                                                                                                                                                                                                                                                                                                       |
| POST   | `/users/staff/:id/send-password-reset` | `user:write`        | Emails a reset link without changing the current password                                                                                                                                                                                                                                                                                                       |
| PATCH  | `/staff/:id`                           | `user:write`        | Updates name, phone and role (`UpdateStaffRequest` → `StaffAccount`); email is immutable (`400` if sent); you cannot change your own role                                                                                                                                                                                                                       |
| PATCH  | `/staff/:id/status`                    | `user:write`        | Activates or deactivates an account (`UpdateStaffStatusRequest` → `StaffAccount`); inactive accounts cannot log in; you cannot change your own status                                                                                                                                                                                                           |
| GET    | `/onboarding`                          | `onboarding:manage` | The owner's setup status and saved draft (`OnboardingStateResponse`)                                                                                                                                                                                                                                                                                            |
| PUT    | `/onboarding/draft`                    | `onboarding:manage` | Saves the draft; nothing touches business tables. A stale `version` returns `409 ONBOARDING_DRAFT_CONFLICT` with the latest draft                                                                                                                                                                                                                               |
| POST   | `/onboarding/menu/preview`             | `onboarding:manage` | Parses and checks a menu CSV (max 500 rows) without saving; returns rows and row-level issues                                                                                                                                                                                                                                                                   |
| POST   | `/onboarding/inventory/preview`        | `onboarding:manage` | Same for the inventory CSV format used by Inventory › Import (max 200 rows)                                                                                                                                                                                                                                                                                     |
| GET    | `/onboarding/email-available`          | `onboarding:manage` | Whether an email can be used for a team account (emails are globally unique)                                                                                                                                                                                                                                                                                    |
| POST   | `/onboarding/complete`                 | `onboarding:manage` | Creates everything in one transaction or nothing; creates team accounts as invited users and emails each an invitation once committed (held if the owner's email is unverified); returns counts and invitation status. Failures carry `stage`; a repeat returns `409`                                                                                           |
| GET    | `/onboarding/checklist`                | `menu:write`        | What is still worth setting up, and how many active items have no recipe, for the dashboard                                                                                                                                                                                                                                                                     |

### QR table ordering (REST-88)

Public guest endpoints live under `/qr/:token` with **no staff auth**: the tenant and table come from
the unguessable table token alone (unknown, malformed or rotated tokens all return the same `404`).
Session endpoints also need the `X-Guest-Secret` header returned by `POST /qr/:token/join` (name and
phone are required). Writes are rate limited; prices and totals are always recomputed on the server;
`POST /qr/:token/rounds` is idempotent per `idempotencyKey`. Guests can ask the captain to collect a
share but can never mark it paid.

New guests cannot order at a table the floor shows as **Reserved** (from `RESERVATION_DURATION_MINUTES`,
90, before a booking) or **Needs cleaning**; they get `TABLE_RESERVED` / `TABLE_CLEANING` and are asked to
be seated elsewhere. Guests already eating keep ordering, because a table with an open order stays
Occupied.

| Method          | Path                                                                   | Auth / permission                                       | Description                                                                                                                             |
| --------------- | ---------------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| GET             | `/qr/:token`                                                           | Public                                                  | Branding, table, current captain, ordering state (`OPEN`, `NO_CAPTAIN`, `CLOSED`, `TABLE_INACTIVE`, `TABLE_RESERVED`, `TABLE_CLEANING`) |
| GET             | `/qr/:token/menu`                                                      | Public                                                  | Active menu (sold-out items flagged)                                                                                                    |
| POST            | `/qr/:token/join`                                                      | Public                                                  | Join the table visit; returns the device secret                                                                                         |
| GET             | `/qr/:token/session`                                                   | Guest secret                                            | Shared cart, rounds with live status, bill and shares                                                                                   |
| POST/PATCH      | `/qr/:token/cart/items[/:lineId]`                                      | Guest secret                                            | Edit the shared cart                                                                                                                    |
| POST            | `/qr/:token/rounds`                                                    | Guest secret                                            | Send the cart to the table's captain                                                                                                    |
| POST            | `/qr/:token/rounds/:id/restore`                                        | Guest secret                                            | Put a rejected round back in the cart                                                                                                   |
| POST            | `/qr/:token/call-server`, `/bill-request`, `/split`, `/shares/:id/pay` | Guest secret                                            | Call server, request bill, split, ask to pay                                                                                            |
| GET             | `/qr-orders?scope=mine\|all`                                           | `qr-order:read`                                         | Captain queue                                                                                                                           |
| GET             | `/qr-orders/rounds/:id`                                                | `qr-order:read`                                         | Round review                                                                                                                            |
| POST            | `/qr-orders/rounds/:id/approve` · `/reject` · `/on-my-way`             | `qr-order:approve` (owner captain) or `qr-order:manage` | Act on a round                                                                                                                          |
| GET             | `/qr-orders/sessions/:id/bill`                                         | `qr-order:read`                                         | Bill with per-share status                                                                                                              |
| POST            | `/qr-orders/shares/:id/payment`, `/qr-orders/sessions/:id/collect`     | `qr-order:approve` + `payment:write`                    | Staff-confirmed payment; settles the bill when covered                                                                                  |
| GET             | `/qr-orders/captains`, `/qr-orders/alerts`                             | `qr-order:manage`                                       | Captains with load; manager alerts                                                                                                      |
| POST            | `/qr-orders/tables/:id/captain`, `/qr-orders/alerts/:id/dismiss`       | `qr-order:manage`                                       | Assign/reassign captain; dismiss alert                                                                                                  |
| GET             | `/qr-orders/floor`, `/qr-orders/summary`, `/qr-orders/upi-qr`          | `floor:read` / `qr-order:read`                          | Floor markers, nav badge, UPI QR image                                                                                                  |
| GET/PUT         | `/qr-orders/settings`, `PUT/DELETE /qr-orders/settings/upi-qr`         | `settings:read` / `qr-settings:write`                   | QR settings and UPI QR upload                                                                                                           |
| GET             | `/qr-orders/cards`, `POST /qr-orders/tables/:id/rotate-token`          | `qr-settings:write`                                     | Table cards; regenerate a card's token                                                                                                  |
| GET/POST/DELETE | `/push/config`, `/push/subscriptions`                                  | Bearer                                                  | Web Push registration                                                                                                                   |

Request and response examples, field rules and the error messages of every endpoint are in the [API Reference](04-api-reference.md).

While a restaurant's setup is pending, only its owner can log in (others get `403 ONBOARDING_INCOMPLETE`, no token) and the owner's token works only on routes marked `@AllowDuringSetup()` (`/auth/*`, `/onboarding/*`, `/users/profile`); everything else returns `403 ONBOARDING_REQUIRED`. Accounts created with a one-time password get `403 PASSWORD_CHANGE_REQUIRED` everywhere except the change-password route until they change it.

Profile endpoints act only on the authenticated user (taken from the token); there is no route that addresses another user's profile. Staff endpoints act only on accounts in the caller's restaurant; other ids return `404`.

`GET /status` returns the shared `StatusResponse` contract:

```json
{
  "status": "online",
  "service": "rms-api",
  "version": "0.0.0",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

## Authorization

Roles and permissions are defined in `@rms/permissions`; never hard-code role checks in controllers.

- Protect a route with `@UseGuards(JwtAuthGuard, PermissionsGuard)` and declare what it needs with `@RequirePermissions(Permission.X)` (method-level overrides class-level). Import `AuthorizationModule` (`common/auth/`) in the feature module.
- `PermissionsGuard` loads the caller's current role and status on every request and checks them with `roleHasAll`. An inactive caller gets `401`; a missing permission gets `403`. Role changes and deactivation therefore apply immediately on these routes.
- Handlers read the caller with `@CurrentActor()` (`{ userId, restaurantId, role }`). Use its `restaurantId` to scope every query to the caller's tenant.
- A role can be assigned only if it is a system role other than `CUSTOMER` and grants nothing beyond the assigner's own permissions. The same rule decides which accounts someone can edit or (de)activate, so a manager can create and manage `MANAGER` and `STAFF` accounts but not `ADMIN` ones.
- The web app mirrors the policy for UI gating only, via `usePermissions().can(permission)`; the API remains the enforcement point.

| Permission                                                           | ADMIN | MANAGER | STAFF | CUSTOMER |
| -------------------------------------------------------------------- | ----- | ------- | ----- | -------- |
| `user:read` (view staff)                                             | ✓     | ✓       |       |          |
| `user:write` (create, edit, activate/deactivate staff, assign roles) | ✓     | ✓       |       |          |
