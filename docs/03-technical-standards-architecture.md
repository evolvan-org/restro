# Technical Standards & Architecture Guide

Coding standards, architecture, and database conventions.

## Layered architecture (target)

The API follows a strict layering. Dependencies point inward; outer layers may depend on inner ones, never the reverse. All layers are in use; a few services still call Prisma directly, and new code should go through a repository.

```
Controller  ──►  Service (business logic)  ──►  Repository  ──►  Prisma  ──►  PostgreSQL
```

| Layer          | Responsibility                                      |
| -------------- | --------------------------------------------------- |
| **Controller** | HTTP concerns: routing, DTO binding, status codes   |
| **Service**    | Business rules, orchestration, entity → DTO mapping |
| **Repository** | The only place Prisma is touched for an entity      |
| **Prisma**     | Generated client + schema (`@rms/db`)               |

**Rule:** controllers never call Prisma directly; repositories never contain business rules.

## Module structure (feature-based)

Each domain is a self-contained NestJS module (`auth/`, `orders/`, `bills/`, ...) exposing only what other modules need via its `@Module` `exports`. Cross-cutting infrastructure (`common/`, including `common/database/` for Prisma) is shared.

## Shared packages & dependency direction

```
@rms/shared, @rms/entitlements                    ◄──  @rms/api-contract
@rms/shared, @rms/entitlements, @rms/permissions  ◄──  @rms/db
all five packages                                 ◄──  apps/api
all except @rms/db                                ◄──  apps/web
```

- `@rms/shared` — no framework imports (usable anywhere).
- `@rms/permissions` — the catalog of permission keys and the seed defaults for roles. Authorization reads roles from the database at runtime.
- `@rms/entitlements` — the gated feature catalog, seed packages and resolver.
- `@rms/api-contract` — Zod schemas; depends on `@rms/shared` and `@rms/entitlements`.
- `@rms/db` — Prisma schema and generated client; depends on the three leaf packages.

## Coding standards

- **TypeScript strict mode** everywhere (`strict`, `noUncheckedIndexedAccess`).
- Prefer explicit return types on exported functions and public methods.
- No silent failures — handle or propagate errors; the API surfaces them through the global filter.
- Formatting via Prettier; linting via ESLint with import order enforced by `simple-import-sort`. A pre-push hook runs format and lint on changed files automatically; CI runs the full `yarn lint` / `yarn typecheck` on every PR.
- Validate all external input at the boundary with Zod.

## Database conventions

- **PostgreSQL** is the system of record; **Prisma** is the ORM.
- Table names are snake_case plural (`@@map("users")`); model names are PascalCase singular.
- Primary keys are UUIDs (`@db.Uuid`, `@default(uuid())`).
- Every table carries `createdAt` / `updatedAt`.
- Roles are rows in the `roles` table, not an enum. Permission keys come from the `@rms/permissions` catalog.
- Schema changes ship as Prisma migrations (`yarn workspace @rms/db migrate:dev --name <change>`); never edit the database by hand.

## Environment & configuration

Environment variables are validated at boot via a Zod schema (`src/config/env.validation.ts`); the API fails fast on misconfiguration. The root `.env` is the source of truth in development.

Transactional email is isolated behind `EmailService`; feature modules use logical template keys and typed variables only. Brevo owns subjects and bodies; their template IDs are constants in `EMAIL_TEMPLATE_IDS` (`src/email/email.service.ts`), since every environment uses the same Brevo account. Every environment uses the real provider, so a verified sender and API key are required before starting the API.

## Realtime (REST-88 decision)

Live screens use the existing **Pusher Channels** app, not SSE: it needs no sticky connections or
shared pub/sub across API instances (there is no Redis), and staff notifications already run on it.

- Private channels only. `private-restaurant-<id>-user-<id>-notifications` (the bell),
  `private-restaurant-<id>-qr` (QR queue, floor board, kitchen/bar displays; any of `qr-order:read`,
  `kot:read`, `floor:read`) and `private-qr-session-<id>` (one guest table visit, authorized with the
  device's guest secret).
- Events carry ids only, never names, amounts or PII. Clients refetch over HTTPS on receipt.
- Fallback: every live query also polls (15 s staff, 5 s guest while the socket is down) and
  resyncs on reconnect, so a dropped socket degrades to slower updates, never stale state.
- Publishing is best effort after the transaction commits; a Pusher failure never fails a request.

Time-based work (QR escalation) does not use in-memory timers: deadlines are stored
(`qr_rounds.escalate_at`) and a 15 s sweep claims due rows with one `UPDATE … RETURNING`, so each
round escalates exactly once across instances and nothing is lost on restart.

## Testing

- Backend: Jest (`yarn workspace @rms/api test`).
- Favor behavior-focused tests with real dependencies where practical; mock only at true boundaries.

## Loss Detective & AI safeguards (REST-94)

- **Code finds, AI explains:** Variance maths (`loss/engine/variance.ts`), 12 detection checks (`loss/engine/detection.ts`), and narrative validation (`loss/engine/narrative-validator.ts`) are pure functions. `LossCaseHandler` retries narrative generation up to 3 times (`AI_MODEL_LOSS` / `AI_MODEL_LOSS_FALLBACK`), rejecting any output with unknown finding IDs, invented numbers/times, unknown record labels, or unknown staff names.
- **Best-effort live flags:** `LossFlagService` runs after commit (`onVoid`, `onBillCancelled`, `onDiscount`), deduplicating by `dedupe_key` and notifying `loss:manage` holders without ever failing the triggering order or bill transaction.
- **Audit trail:** Every case state transition, assignment, note, action, PDF export, and narrative outcome appends a `loss_case_events` row.
