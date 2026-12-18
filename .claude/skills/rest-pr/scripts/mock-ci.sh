#!/usr/bin/env bash
# Local mock of the Verify job in .github/workflows/ci.yml, so a PR doesn't go up only to fail CI.
#
#   Verify:  immutable install, prisma generate, lint, format:check, typecheck,
#            prisma migration drift, reservation integration tests, gitleaks
#
# The Docker smoke job (prod image builds + boot) is left to GitHub CI: the image builds
# take several GB locally.
#
# Usage: mock-ci.sh [--base origin/development]
#
# The only container it starts is its own throwaway postgres (on a spare port), removed on exit.
# Like CI, a failing step doesn't stop the rest; the exit code is non-zero if any failed.

set -uo pipefail

BASE="origin/development"
while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="$2"; shift 2 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

ROOT="$(git rev-parse --show-toplevel)" || exit 2
cd "$ROOT" || exit 2

WORK="$(mktemp -d)"
PG_NAME="rms-prcheck-pg-$$"
PG_PORT="${MOCK_CI_PG_PORT:-55432}"

declare -a RESULTS=()
FAILED=0

step() { # step "<name>" <command...>
  local name="$1"; shift
  echo
  echo "::: $name"
  local log="$WORK/$(echo "$name" | tr -c 'a-zA-Z0-9' '_').log"
  if "$@" >"$log" 2>&1; then
    RESULTS+=("PASS  $name")
  else
    RESULTS+=("FAIL  $name   (log: $log)")
    FAILED=1
    tail -n 40 "$log"
  fi
}

cleanup() {
  docker rm -f "$PG_NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

git fetch --quiet origin || echo "warn: git fetch failed; using local $BASE"

# ---------------------------------------------------------------- Verify
step "Install (immutable)" yarn install --immutable
step "Prisma generate" yarn workspace @rms/db generate
step "Lint" yarn lint
step "Format check" yarn format:check
step "Typecheck" yarn typecheck

echo; echo "::: starting throwaway postgres on :$PG_PORT"
docker run -d --rm --name "$PG_NAME" -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=shadow -p "127.0.0.1:$PG_PORT:5432" postgres:16-alpine >/dev/null
for _ in $(seq 1 30); do docker exec "$PG_NAME" pg_isready -U postgres -d shadow >/dev/null 2>&1 && break; sleep 1; done

step "Prisma migration drift" yarn workspace @rms/db exec prisma migrate diff \
  --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma \
  --shadow-database-url "postgresql://postgres:postgres@localhost:$PG_PORT/shadow?schema=public" --exit-code

integration() {
  local url="postgresql://postgres:postgres@localhost:$PG_PORT/reservation_test?schema=public"
  docker exec "$PG_NAME" createdb -U postgres reservation_test &&
    DATABASE_URL="$url" yarn workspace @rms/db exec prisma migrate deploy &&
    DATABASE_URL="$url" RESERVATION_TEST_DATABASE_URL="$url" yarn workspace @rms/api test --runInBand \
      --runTestsByPath src/reservations/reservation-lifecycle.integration.spec.ts src/guest-statistics/guest-statistics.integration.spec.ts src/table/tables.service.spec.ts
}
step "Reservation lifecycle integration tests" integration

gitleaks_scan() {
  local mb; mb="$(git merge-base "$BASE" HEAD)" || return 1
  docker run --rm -v "$ROOT:/repo:ro" ghcr.io/gitleaks/gitleaks:v8.30.1 \
    git --config=/repo/.gitleaks.toml --redact --verbose --log-opts="${mb}..HEAD" /repo
}
step "Secret scan (gitleaks)" gitleaks_scan

docker rm -f "$PG_NAME" >/dev/null 2>&1 || true

echo
echo "================ mock CI summary ================"
printf '%s\n' "${RESULTS[@]}"
echo "================================================="
exit "$FAILED"
