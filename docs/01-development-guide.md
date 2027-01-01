# Development Guide

## Staff preferences and thermal printers

The staff header remembers the theme and language in the current browser. The sidebar support link
uses `NEXT_PUBLIC_SUPPORT_URL` when configured and otherwise opens Restro’s internal help page.

Set a stable `AUTHENTICATOR_ENCRYPTION_KEY` before enrolling users on a deployment. The default
derives a separate key from `JWT_SECRET`. Changing the source key after enrollment prevents the
server from reading the existing authenticator secrets and recovery codes.

Choose the matching 58 mm or 80 mm roll in the browser’s print dialog. For direct ESC/POS printing,
configure `THERMAL_PRINTER_RESTAURANT_ID` on the API host. Managers can save the preferred connection,
network IPv4 address and TCP port, paper width, code page, and columns for each destination under
Restaurant Settings → Thermal printing.

The API only connects to endpoints in `THERMAL_NETWORK_TARGETS` or the destination’s existing
`THERMAL_*_NETWORK` setting. Use a comma-separated list of exact `IPv4:port` pairs for
`THERMAL_NETWORK_TARGETS`. USB destinations use a Linux `/dev/usb/lpN` device on the API host.
Pass the device through to a containerized API and give its service account write access.
Use Check connection to check the saved endpoint, then Send test print to verify paper width,
column count, and character encoding on the printer. Browser printing preserves the original text.
A successful direct job confirms that Restro sent the data over the connection.

Team workflow, sprint process, and contribution mechanics for the Restaurant Management System.

## Package manager

This repository uses **Yarn (v4)** exclusively. Do not run `npm` — a stray `package-lock.json` breaks workspace resolution. Use `corepack enable` to pin the correct Yarn version automatically.

## Local setup

```bash
yarn install
cp .env.example .env
docker compose up -d postgres            # Postgres on localhost:5433
yarn workspace @rms/db generate          # Prisma client
yarn workspace @rms/db migrate:deploy    # apply migrations
yarn dev
```

Before starting the API, configure a Brevo API key and a verified sender in `.env`. Brevo
template IDs are constants in `apps/api/src/email/email.service.ts` (`EMAIL_TEMPLATE_IDS`). The shared development sender is `sabarjits@evolvan.com`; production
must replace it with an address on the project's authenticated domain.

- Web: http://localhost:3001
- Master Admin: http://localhost:3002
- API: http://localhost:3000
- API status: http://localhost:3000/status
- Swagger: http://localhost:3000/api/docs

The API needs PostgreSQL. The `DATABASE_URL` in `.env.example` points at the compose database on `localhost:5433`.

## Monorepo layout

| Path                    | Workspace           | Purpose                      |
| ----------------------- | ------------------- | ---------------------------- |
| `apps/web`              | `@rms/web`          | Next.js frontend             |
| `apps/admin`            | `@rms/admin`        | Master Admin frontend        |
| `apps/api`              | `@rms/api`          | NestJS backend               |
| `packages/api-contract` | `@rms/api-contract` | Zod schemas + inferred types |
| `packages/permissions`  | `@rms/permissions`  | Roles & permission policy    |
| `packages/shared`       | `@rms/shared`       | Framework-agnostic utilities |
| `packages/entitlements` | `@rms/entitlements` | Package features and seeds   |
| `packages/db`           | `@rms/db`           | Prisma schema + client       |
| `packages/ui`           | `@rms/ui`           | Shared UI primitives + theme |

Turborepo drives cross-workspace tasks (`yarn dev`, `yarn build`, `yarn lint`, `yarn typecheck`, `yarn test`).

## Branching & Jira workflow

- Branch from `development` (the default branch) using the Jira key with no type prefix: `<JIRA-KEY>-<slug>`, e.g. `REST-24-ci-pipeline`, `REST-101-login-casing`.
- Commit subjects are `<JIRA-KEY>: <past-tense summary>`, e.g. `REST-101: Fixed login email casing`, with a bullet list of the changes in the body.
- Keep PRs scoped to a single story where possible.
- Reference the Jira key in the PR title and description.
- After opening a PR, a structured QA test plan is posted to the linked Jira ticket.

## Git hooks (pre-push)

A Husky `pre-push` hook runs automatically on `git push` (enabled by `yarn install`). It validates only what the push introduces — the changed files:

- `prettier --check` on changed files
- ESLint (including import order via `simple-import-sort`) on changed app source

There is no per-commit hook. To bypass in an emergency, use `git push --no-verify` (CI still enforces the same checks).

**Fixing failures:** most formatting and import-order issues are auto-fixable — run `yarn fix` (which runs `yarn lint:fix` then `yarn format`), then amend or add a commit and push again.

## Continuous integration

Every PR to `development` runs `.github/workflows/ci.yml`. Release PRs (`development` → `main`) skip both jobs, since that code already passed CI on its way into `development`; skipped jobs report success, so the required checks on `main` still pass.

- **`verify`** (one job, all static checks): install (immutable lockfile), lint, format check, typecheck, Prisma migration-drift, selected integration tests, and gitleaks secret scan. Each check reports independently even if an earlier one fails.
- **`docker-smoke`** (gated behind `verify`): builds both images with layer caching and boots the full stack via `docker compose up --wait`, which also runs `prisma migrate deploy`.

A repository ruleset makes both jobs required on `development`. A PR also needs one approval, all review threads resolved, and a branch that is up to date with `development`.

## Pull requests

1. `yarn lint && yarn typecheck && yarn test` must pass locally. The pre-push hook only checks formatting and lint on the pushed files; CI runs lint, format check, typecheck and selected integration suites.
2. Update or add documentation for user-facing or contract changes.
3. Request review; address all Critical/Important review findings before merge.
4. Merge into `development` with a **merge commit** (never squash or rebase).

## Releases

`development` is the integration branch; `main` is production.

1. Open a PR **from `development` into `main`** (the release PR). Only `development` is accepted: `.github/workflows/release-source.yml` fails the required `Release source` check for any other source branch.
2. Merge it with a **merge commit**, not squash. Squashing gives `main` commits that `development` never has, so the next release PR shows old changes again and conflicts.
3. The push to `main` triggers `.github/workflows/deploy.yml`, which builds the images on GitHub, deploys them to the production VPS and applies pending migrations (see `docker/README.md` → "Continuous deployment").

Hotfix: branch from `main`, fix, merge into `development`, then release `development` → `main` as usual.

## Sprint process

Work runs in two-week sprints, tracked in the Jira `REST` project.
