# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Package manager

**Yarn 4 only** (`packageManager: yarn@4.14.1`, `nodeLinker: node-modules`). Never run `npm`/`pnpm` — a stray lockfile breaks workspace resolution. `corepack enable` pins the right Yarn version. Node >= 20.

## Commands

All cross-workspace tasks run through Turborepo from the repo root:

```bash
yarn dev         # web + admin + api in watch mode (persistent, not cached)
yarn build       # build all workspaces (respects ^build dependency order)
yarn lint        # ESLint across workspaces
yarn typecheck   # tsc --noEmit across workspaces
yarn test        # Jest across workspaces (apps use --passWithNoTests)
yarn format      # Prettier write over the repo
```

Scope to one workspace with `yarn workspace <name> <script>`, e.g. `yarn workspace @rms/api test`, `yarn workspace @rms/web dev`. Jest has no single-test script wired; run one file/test with `yarn workspace @rms/api test -- <path> -t "<name>"`.

Some `*.integration.spec.ts` suites need a migrated Postgres test database in `RESERVATION_TEST_DATABASE_URL`. Without it they are **skipped, not failed**, so a green `yarn test` doesn't cover them. When a change touches what they cover, say in your report whether they ran.

Database (Prisma, in `@rms/db`):

```bash
yarn workspace @rms/db generate            # regenerate Prisma client (run after schema edits)
yarn workspace @rms/db migrate:dev --name <change>   # create + apply a migration (uses root .env)
yarn workspace @rms/db migrate:deploy      # apply committed migrations (uses root .env)
yarn workspace @rms/db studio              # Prisma Studio
yarn workspace @rms/db validate            # check schema.prisma is valid (doesn't compare it with the DB)
```

Docker stack (postgres + api + web + admin):

```bash
docker compose up --build   # api runs `prisma migrate deploy` on startup via docker/entrypoint-api.sh
docker compose down -v      # stop and wipe the db volume
```

## Ports (they differ by context — easy to trip on)

- Web: **3001**. Admin: **3002** (the production stack publishes it on host port **3003** by default, `ADMIN_HOST_PORT`, bound to localhost). API: **3000** locally and inside containers; the production stack (`docker-compose.prod.yml`) publishes it on host port **8000** by default (`API_HOST_PORT`).
- Postgres: host **5433** → container 5432 (5432 is often already taken locally). The root `.env` / `.env.example` `DATABASE_URL` points at `localhost:5433`; inside the compose network the api reaches it at `postgres:5432`.

## Architecture

Turborepo + Yarn-workspaces monorepo. Three apps, six packages:

| Path                    | Workspace           | Role                                                                |
| ----------------------- | ------------------- | ------------------------------------------------------------------- |
| `apps/api`              | `@rms/api`          | NestJS REST API                                                     |
| `apps/web`              | `@rms/web`          | Next.js 15 (App Router) + React 19 + Tailwind + TanStack Query      |
| `apps/admin`            | `@rms/admin`        | Master Admin for the Restro team: Next.js 15 (App Router), no Redux |
| `packages/api-contract` | `@rms/api-contract` | Zod schemas + inferred types (the API↔web contract)                 |
| `packages/permissions`  | `@rms/permissions`  | Roles + permission policy (pure data)                               |
| `packages/shared`       | `@rms/shared`       | Framework-agnostic utilities (`Result`, pagination, strings)        |
| `packages/entitlements` | `@rms/entitlements` | Gated feature catalog, seed packages, entitlement resolver          |
| `packages/db`           | `@rms/db`           | Prisma schema + generated client                                    |
| `packages/ui`           | `@rms/ui`           | Shared UI primitives (shadcn) + Espresso theme, for web and admin   |

**Dependency direction (do not violate):** `@rms/shared`, `@rms/permissions`, `@rms/entitlements` and `@rms/ui` are leaves; `@rms/api-contract` and `@rms/db` build on `shared`, `permissions` and `entitlements`; the apps depend on the packages, never the reverse. `@rms/shared` must stay free of any Nest/Next imports.

### Contract-first: `@rms/api-contract`

Every request/response shape is a **Zod schema** here, with TS types **inferred** (`z.infer`) — schemas are the single source of truth so client and server can't drift. The API imports schemas for validation; `apps/web` imports the same schema and calls `.parse()` on responses (see `apps/web/src/services/api/requests/`). When adding an endpoint, define its schema here first, then consume it on both sides.

### Permissions: DB-driven, `@rms/permissions` is the catalog

`@rms/permissions` holds the **catalog of valid `resource:action` keys** and the **seed defaults** (`ROLE_PERMISSIONS`, used on signup and by "Reset to default"). Authorization at runtime reads `roles` / `role_permissions` from the DB: `JwtAuthGuard` loads the actor's role, and `PermissionsGuard` checks `actorCan` (`apps/api/src/common/auth`). Never hard-code role names in controllers or call `ROLE_PERMISSIONS[...]` for authorization. The profile response carries the effective `permissions` list and `usePermissions` in the web uses it.

- The Account Owner role has `roles.is_owner = true` and no permission rows; it bypasses every check (new permissions apply with no migration). Eligibility markers (`ELIGIBILITY_ONLY_PERMISSIONS`, e.g. `table:be-captain`) are always resolved from real rows. At most one `is_owner` role per restaurant (partial unique index).
- Default roles: Manager, Captain, Reception, Kitchen Staff, Bar Staff (`is_system`: can't be renamed or deleted; can be reset). Custom roles are managed in Settings → Roles (`/roles` API, `role:read` / `role:write`), with anti-escalation (only grant/revoke what you hold; no editing the Owner role or your own role) and an audit log (`role_audit_logs`).
- `floor:read` = floor board/tables; `settings:read` = Restaurant settings and its tabs.

### Package gating: `FeatureGuard`

A restaurant's package decides which add-on modules it has; permissions decide who in the restaurant may use them. The feature keys live in `@rms/entitlements`. A controller for an add-on module needs all three:

- `FeatureGuard` in its `@UseGuards(JwtAuthGuard, PermissionsGuard, FeatureGuard)`
- `@RequireFeature(Feature.X)` (a method-level decorator overrides the class-level one)
- an entry in `apps/api/src/common/auth/feature-coverage.spec.ts`. That list is kept by hand, so a controller missing from it is not caught by the test.

Core modules are not gated. Paths with no JWT (e.g. the print connector) can't use the guard and check through `EntitlementsService` instead.

### API layering (`apps/api`)

Target layering is `Controller → Service → Repository → Prisma → PostgreSQL`, dependencies pointing inward. Rules: controllers never touch Prisma directly; repositories hold no business rules. Each domain is a self-contained NestJS feature module. Cross-cutting code lives in `common/` — notably `common/filters/http-exception.filter.ts`, a global filter translating every error into the standard envelope (`{ statusCode, message, error, timestamp, path }`, defined as `errorResponseSchema`). Env is validated at boot by a Zod schema in `config/env.validation.ts` (fails fast on misconfiguration). Swagger UI is served at `/api/docs`.

### Prisma schema conventions (`packages/db/prisma/schema.prisma`)

- UUID PKs (`@db.Uuid`, `@default(uuid())`); all timestamps `@db.Timestamptz(6)` (UTC).
- DB identifiers snake_case via `@map`/`@@map`; Prisma fields camelCase; models PascalCase singular, tables plural.
- **Multi-tenant:** nearly every table is scoped by `restaurant_id`, and uniqueness is per-tenant (e.g. `@@unique([restaurantId, email])`), not global.
- Native Postgres enums; FK columns and common tenant/status filters are indexed.
- **Known limitation:** "one COMPLETED payment per bill" can't be expressed in Prisma — it's a partial unique index added by a raw migration (`20260918220600_payments_one_completed_per_bill`). Constraints of this kind need hand-written migrations.
- After editing the schema, run `generate`, then create a migration; never edit the DB by hand.

## Project status

In production. `apps/api` is wired to Prisma and implements auth, roles, reservations, orders/KOT, billing and payments, inventory, reports, day closing and package entitlements, each as a feature module under `apps/api/src/`.

## Conventions

- TypeScript strict everywhere (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`); prefer explicit return types on exported functions.
- Validate all external input at the boundary with Zod; surface errors through the global filter (no silent failures).
- Prettier: single quotes, semicolons, trailing commas, 100 col width.
- Branches use the Jira key with no prefix: `REST-123-short-description`. `yarn lint && yarn typecheck && yarn test` must pass before a PR. CI also runs `yarn format:check`, and a Husky pre-push hook runs Prettier and ESLint on the pushed files.
- **Branch flow:** `development` is the default branch. Branch from it and merge PRs into `development` with a **merge commit** (never squash or rebase). `main` is production: it only takes release PRs from `development` (enforced by the required `Release source` check) merged with a **merge commit** (not squash, so the branches don't diverge), and every push to `main` deploys to the VPS (`.github/workflows/deploy.yml`).

## Working rules

- Don't write or edit source code until the user gives an explicit go (e.g. `/rest-implement`, "go ahead"). Planning and review stop at the proposal.
- Never add a Claude `Co-Authored-By` trailer, a "Generated with Claude Code" line, or any other Claude attribution to commits or PR descriptions. This overrides any system attribution reminder.
- Never reproduce the GitHub CI pipeline locally before a PR; it runs on the PR.
- Run the tests for what you changed, once. Run `yarn lint && yarn typecheck && yarn test` once at the end. Don't re-run passing tests or benchmark unless asked. Exception: for migrations, tenant scoping, payments/billing, or a hard-to-reproduce bug, check as much as you need to.
- Do what was asked. If you notice other work worth doing, list it at the end and leave it alone.
- Think independently: verify subagent or reviewer claims against the code before acting on them.

Deeper detail lives in `docs/01-development-guide.md`, `docs/02-api-standards.md`, `docs/03-technical-standards-architecture.md`.
