# Restaurant Management System

A modern, scalable Restaurant Management System built using a monorepo architecture with Next.js, NestJS, PostgreSQL, and Prisma.

This project is being developed using Agile Scrum with a strong emphasis on clean architecture, maintainability, and long-term scalability.

---

## Project Status

**In production.** Implemented modules include authentication and roles, reservations, orders and
kitchen tickets (KOT), QR ordering, billing and payments, inventory, reports, day closing, and
package-based feature access.

---

## Technology Stack

**Frontend:** Next.js · React · TypeScript · Tailwind CSS · Shadcn UI · TanStack Query · React Hook Form · Zod
**Backend:** NestJS · TypeScript · Prisma ORM · PostgreSQL · JWT Authentication · Swagger (OpenAPI)
**Monorepo:** Turborepo · Shared Packages · Shared API Contracts
**Infrastructure:** Docker · Docker Compose · Environment Variables

---

## Repository Structure

```
restaurant-management-system/
├── apps/
│   ├── web/                  # Next.js Application
│   └── api/                  # NestJS API
├── packages/
│   ├── api-contract/         # Shared DTOs & API Contracts (Zod)
│   ├── permissions/          # Roles & Permission Definitions
│   ├── shared/               # Shared Utilities
│   ├── entitlements/         # Package Features & Entitlements
│   └── db/                   # Prisma Schema & Client
├── docs/
│   ├── 01-development-guide.md
│   ├── 02-api-standards.md
│   └── 03-technical-standards-architecture.md
├── docker/                   # Docker assets
├── package.json
├── turbo.json
└── README.md
```

---

## Prerequisites

- **Node.js** >= 20
- **Yarn** 4.x (this repo uses Yarn as its package manager — **do not use npm**)

---

## Running the Project

```bash
# 1. Install dependencies (Yarn only)
yarn install

# 2. Create your env file
cp .env.example .env   # then fill in the required values (see the Development Guide)

# 3. Start Postgres and prepare the database
docker compose up -d postgres
yarn workspace @rms/db generate
yarn workspace @rms/db migrate:deploy

# 4. Run everything (web + api) in dev
yarn dev
```

Open http://localhost:3001.

| Service       | URL                            |
| ------------- | ------------------------------ |
| Web (Next.js) | http://localhost:3001          |
| API (NestJS)  | http://localhost:3000          |
| API status    | http://localhost:3000/status   |
| Swagger UI    | http://localhost:3000/api/docs |

> This project uses **Yarn** exclusively. Never run `npm install` — it would create a conflicting lockfile and break workspace resolution.

---

## Common Commands

| Command             | Description                             |
| ------------------- | --------------------------------------- |
| `yarn dev`          | Run web + api in watch mode (Turborepo) |
| `yarn build`        | Build all workspaces                    |
| `yarn lint`         | Lint all workspaces                     |
| `yarn lint:fix`     | Lint and auto-fix (incl. import order)  |
| `yarn typecheck`    | Type-check all workspaces               |
| `yarn test`         | Run all tests                           |
| `yarn format`       | Format the repo with Prettier           |
| `yarn format:check` | Check formatting (CI gate)              |
| `yarn fix`          | Auto-fix lint + import order + format   |

---

## Continuous Integration & Quality Gates

Every PR to `development` runs GitHub Actions (`.github/workflows/ci.yml`) as a single **verify**
job — install (immutable lockfile), lint, format check, typecheck, Prisma migration-drift,
selected integration tests, and secret scan (gitleaks) — followed by a gated
**Docker smoke** job that builds both images and boots the full stack with
`docker compose up --wait`.

Locally, a **pre-push** hook (Husky) validates
formatting and lint over the files being pushed. Run `yarn install` once to
enable it. See the [Development Guide](docs/01-development-guide.md) for details.

---

## Documentation

| Document                                                                          | Purpose                                                          |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| [Development Guide](docs/01-development-guide.md)                                 | Team workflow, sprint process, Jira workflow, PRs, releases      |
| [API Standards](docs/02-api-standards.md)                                         | API conventions, request/response formats, auth, versioning      |
| [Technical Standards & Architecture](docs/03-technical-standards-architecture.md) | Coding standards, architecture, folder structure, DB conventions |

---

## License

This project is proprietary software. Unauthorized copying, modification, or distribution is prohibited unless approved by the project owner.
