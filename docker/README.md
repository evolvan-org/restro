# Docker Assets

Local containerized stack: **postgres + api + web + admin**.

## Files

| File                    | Purpose                                                                    |
| ----------------------- | -------------------------------------------------------------------------- |
| `../docker-compose.yml` | Orchestrates the services                                                  |
| `Dockerfile`            | Multi-target build (`api`, `web`, `admin`) for the Yarn/Turborepo monorepo |
| `entrypoint-api.sh`     | Runs `prisma migrate deploy` against Postgres, then boots the API          |

## Local vs production

`docker compose` picks the stack from `COMPOSE_FILE` in the root `.env`:

| `COMPOSE_FILE`            | Stack      | api  | postgres | web  | admin |
| ------------------------- | ---------- | ---- | -------- | ---- | ----- |
| `docker-compose.yml`      | local      | 3000 | 5433     | 3001 | 3002  |
| `docker-compose.prod.yml` | production | 8000 | 5434     | 3001 | 3003  |

Unset defaults to `docker-compose.yml`. Production also requires
`POSTGRES_PASSWORD`, `JWT_SECRET`, `ADMIN_JWT_SECRET` (32+ characters, different
from `JWT_SECRET`) and `RATE_LIMIT_HASH_SECRET`, and
`NEXT_PUBLIC_API_URL` set to the browser-facing API URL before building.

### Restro's Razorpay account (plan payments)

Restaurants pay Restro for their plan through Restro's own account. With
`RAZORPAY_PROVIDER=razorpay`, production doesn't start without
`RAZORPAY_PLATFORM_KEY_ID`, `RAZORPAY_PLATFORM_KEY_SECRET` and
`RAZORPAY_PLATFORM_WEBHOOK_SECRET`.

1. In Razorpay, enable Subscriptions and automatic capture, and ask support to
   enable recurring cards and UPI AutoPay.
2. Add the webhook `https://<api-host>/webhooks/restro-billing`, separately in
   Test and Live mode, with the same secret as the variable above. Subscribe to
   `order.paid`, `payment.captured`, `payment.failed`,
   `subscription.authenticated`, `subscription.activated`,
   `subscription.charged`, `subscription.pending`, `subscription.halted`,
   `subscription.cancelled` and `subscription.completed`.

### Restaurant Razorpay accounts

Set `RAZORPAY_ENCRYPTION_KEY` on the API to a stable value generated with
`openssl rand -hex 32`. Use the same value across API replicas and keep it with
the deployment secrets so database restores can still decrypt credentials.

Each restaurant uses its own Razorpay merchant account and receives settlement
through that account. The Account Owner configures payments in
**Restaurant Settings → Billing → Payments**.

1. Generate keys in the restaurant's Razorpay Dashboard and enable automatic capture.
2. Save the Key ID, Key Secret and webhook secret in Restro.
3. Add the displayed webhook URL in the matching Razorpay Dashboard mode.
   Subscribe to `payment.captured`, `payment.failed`, and `payment_link.paid`.
4. Enable payments in Restro after configuring the webhook.

Webhook delivery requires a public URL. Use a staging API URL when testing
delivery from Razorpay. Finish or cancel open payments before changing accounts
or revoking old credentials.

Before migrating from a previously used Route build, reconcile its outstanding
payments and retain any existing Route onboarding or destination records.
The configuration must then be set up with each restaurant's own merchant keys.

## Usage

```bash
# Build and start the whole stack
docker compose up --build

# Stop (database volume is preserved)
docker compose down

# Stop and wipe the database
docker compose down -v
```

Services:

- **web** — http://localhost:3001
- **api** — http://localhost:3000 (Swagger at `/api/docs`)
- **postgres** — `localhost:5433` (db `rms`, user/pass `postgres`/`postgres`)

## Migrations

The **api container applies migrations automatically** on startup via
`prisma migrate deploy` — committed migrations land on the Postgres container
with no manual step.

To **create** a new migration during development, run it from the host against
the exposed Postgres port (the root `.env` already targets `localhost:5433`):

```bash
yarn workspace @rms/db migrate:dev --name <change>
```

This generates the migration files locally _and_ applies them to the running
container. On the next `docker compose up`, the api entrypoint re-applies them
idempotently.

> First-time setup: `docker compose up -d postgres` to bring the DB up, then
> `yarn workspace @rms/db migrate:dev --name init` to create the initial
> migration, then `docker compose up --build` for the full stack.

## Continuous deployment (production VPS)

Every push to `main` deploys automatically via `.github/workflows/deploy.yml`.
`main` only takes release PRs from `development` (see
`docs/01-development-guide.md` → "Releases").

1. **Build, on GitHub-hosted runners:** the `api`, `web` and `admin` images are built and pushed to
   GHCR as `ghcr.io/evolvan-org/restro-<app>:<commit sha>`. The VPS never builds, because it runs
   out of memory. If a build fails, the VPS is not touched.
2. **Deploy, on the VPS:** pulls the images, tags them `rms-<app>:prod` and restarts the stack.

The deploy job runs on a **self-hosted GitHub Actions runner installed on the VPS**: the
runner connects _out_ to GitHub, so the server accepts no inbound SSH from
GitHub's rotating runner IPs.

| What               | Where                                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| Project + prod env | `/opt/projects/restro` (`.env` with `COMPOSE_FILE=docker-compose.prod.yml`)                               |
| Unix user          | `deploy` (in the `docker` group; owns `/opt/projects/restro`)                                             |
| Runner             | `/home/deploy/actions-runner`, label `vps-prod`, systemd service `actions.runner.evolvan-org-restro.ezer` |

The deploy job checks for 10 GB of free disk and pulls the images before it changes anything. Then it
runs `git fetch` + `git reset --hard <sha>` in `/opt/projects/restro` and
`docker compose up -d --no-build --wait`, which fails the job if any service is not healthy. Pending
migrations apply on api startup. The previous release's images are removed once the new one is healthy.

- **Never run `docker compose up --build` on the VPS.** Plain `docker compose up -d` reuses the
  deployed images.
- **Public build values:** `NEXT_PUBLIC_API_URL` (required) and `NEXT_PUBLIC_CF_ANALYTICS_TOKEN` are
  GitHub repository **variables** (Settings → Secrets and variables → Actions → Variables). Keep
  `NEXT_PUBLIC_API_URL` in the server's `.env` too, with the same value: Compose requires it.
- **Test a build without deploying:** Actions → Deploy → _Run workflow_ on any branch other than
  `main`. It builds and pushes the images and skips the VPS.
- **New or changed env variables:** edit `/opt/projects/restro/.env` before the release; a deploy
  never touches it. The `api` container gets every variable in that file (`env_file` in
  `docker-compose.prod.yml`). To apply an edit without a release, run `docker compose up -d`;
  `docker compose restart` keeps the old values. Leave out variables you don't use: the API
  rejects some empty values at boot. `NEXT_PUBLIC_*` values are built into the web app, so a new
  one also needs a build arg in `deploy.yml`, `docker-compose.prod.yml` and `docker/Dockerfile`.
- **Never add `AUTHENTICATOR_ENCRYPTION_KEY` to a running server:** without it, authenticator
  secrets are encrypted with `JWT_SECRET`, so adding it later breaks existing authenticator logins.
- **Manual deploy / redeploy:** Actions → Deploy → _Run workflow_ on `main`.
- **Rollback:** revert the commit on `main` (a revert PR) so the next deploy
  ships the previous code. Migrations do not roll back on their own.
- **No GitHub credential is stored on the server:** the fetch and the image
  pull use the job's short-lived `GITHUB_TOKEN`. Deploy through the workflow.
- **Run commands as `deploy`** in `/opt/projects/restro`, e.g.
  `sudo -iu deploy bash -c 'cd /opt/projects/restro && docker compose ps'`.
- **Runner service:** `cd /home/deploy/actions-runner && sudo ./svc.sh status`
  (also `start` / `stop`); logs with `journalctl -u 'actions.runner.*' -f`.
- **Notifications:** after every deploy (success, failure or cancel) a `notify` job posts to
  n8n, which sends a card with the shipped Jira tickets to the _Restro Deployments_ Google
  Chat space. Setup: `ops/n8n/README.md`.
- **Security:** only `deploy.yml` may use `runs-on: [self-hosted, vps-prod]`.
  Never target this runner from a `pull_request` workflow.

### Master Admin

The `admin` container listens on `127.0.0.1:3003` only (`ADMIN_HOST_PORT`). The host nginx serves it
over HTTPS with a browser password (`auth_basic`) in front of the app's own login. That password
covers only the admin pages; the `/admin` API routes are protected by the app's login.

- Set `ADMIN_ORIGIN` in the server's `.env` to the exact address in the browser, with the port and no
  trailing slash. Without it, the browser blocks admin's API calls.
- Create an account, or reset one, as `deploy` in `/opt/projects/restro` (password of 12+ characters):

  ```bash
  read -rs ADMIN_PASSWORD && export ADMIN_PASSWORD
  docker compose exec -e ADMIN_PASSWORD api node apps/api/dist/scripts/create-platform-admin.js \
    --email you@example.com --name "Your Name" --role SUPER_ADMIN
  unset ADMIN_PASSWORD
  ```

### Public registration

Anyone can sign up at `/auth/register`. A sign-up needs a phone number confirmed with an SMS
code, and codes are limited per phone number and per visitor address.

- Set `TRUST_PROXY=true` in `/opt/projects/restro/.env` so the API reads the client IP from
  `X-Forwarded-For`. Without it every visitor shares one rate-limit bucket, for sign-up codes and
  for the 5/hour limit on `POST /demo-requests`, so a few visitors could block everyone else.
- If the host nginx still has the old allow-list for `/auth/register` and `/api/auth/register`
  (`$restro_register_allowed`), remove it. Then check from any address:
  `curl -s -o /dev/null -w '%{http_code}' https://<host>/auth/register` (expect `200`).
- **Behind Cloudflare's proxy,** `$remote_addr` is a Cloudflare IP. Add
  `set_real_ip_from <Cloudflare ranges>;` and `real_ip_header CF-Connecting-IP;`, or the per-IP
  limits see the wrong address.

## PR previews

A PR into `development` that carries the `preview` or `preview:ai` label gets its own copy of the production
stack. It runs on a GitHub-hosted runner (`.github/workflows/preview.yml`), never on the VPS.
The URL is a random `https://<name>.trycloudflare.com` published by a Cloudflare Quick Tunnel,
and it is posted in one sticky PR comment (marker `<!-- rms-preview -->`, edited in place).

| What              | Where                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------- |
| Workflow          | `.github/workflows/preview.yml` (runs on `ubuntu-latest`)                                         |
| Stack             | `docker-compose.prod.yml` + `docker-compose.preview.yml` (adds `proxy`, api `env_file`; no admin) |
| Proxy routes      | `ops/preview/Caddyfile`: `/api/*` → api (prefix stripped), else web                               |
| Non-secret config | `ops/preview/preview.env` (committed)                                                             |
| Env renderer      | `ops/preview/render-env.mjs` writes `ops/preview/generated.env` (git- and docker-ignored)         |
| Comment upsert    | `ops/preview/sticky-comment.sh`                                                                   |

**Lifecycle.** Adding the label or pushing starts a preview; each push restarts it with a
fresh database. Removing the preview labels, closing or merging the PR removes it. The
GitHub job limit (6 hours) ends older previews; re-label to restart. At most 5 run at once.

**Labels.** Either label starts a preview. `preview` runs with `AI_PROVIDER=fake` and no AI key.
`preview:ai` runs with Gemini (`PREVIEW_AI_GEMINI_API_KEY`). With both, Gemini wins. Adding or removing any `preview*` label restarts the preview.

**Secrets (outside the code).** GitHub → repo → Settings → Environments → `preview`:

- `PREVIEW_API_<NAME>` → the api variable `<NAME>`. Add one for each new required api variable.
  Required now: `PREVIEW_API_PUSHER_APP_ID`, `PREVIEW_API_PUSHER_KEY`,
  `PREVIEW_API_PUSHER_SECRET`, `PREVIEW_API_PUSHER_CLUSTER`,
  `PREVIEW_API_EMAIL_PROVIDER_API_KEY` (Brevo template IDs are in code, not secrets).
  Optional: `PREVIEW_API_DEMO_REQUEST_NOTIFY_EMAIL` for the "Book a demo" team email.
- `PREVIEW_AI_GEMINI_API_KEY`, used only with the `preview:ai` label.
- `PREVIEW_WEB_NEXT_PUBLIC_<NAME>` for browser-visible values. Replace `<NAME>` with a real name, e.g. `PREVIEW_WEB_NEXT_PUBLIC_FEATURE_FLAG`. Names may only use letters, digits and `_`. The `<` and `>` in the docs are placeholders, never part of the name. Web values are build-time, so
  each one also needs a line in `docker-compose.preview.yml` (`args`) and in `docker/Dockerfile`.

Apply a new secret by re-adding the label or pushing. Use the web page, or
`gh secret set <NAME> --env preview --repo <owner>/restro` (prompts for the value).

**Rules.**

- Fork PRs never start a preview: fork runs get no secrets.
- Only `preview.yml` uses the `preview` environment. `deploy.yml` never runs a preview.
- Do not put secrets in `preview.env`; it is committed and public.
- The preview is public and seeded with demo accounts (password in the seed script).
  Use only the `preview` secrets, never production keys, except the Gemini key reused on purpose
  with the `preview:ai` label, which keeps `AI_DAILY_*` low.
