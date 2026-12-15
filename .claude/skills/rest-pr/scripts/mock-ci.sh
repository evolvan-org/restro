#!/usr/bin/env bash
# Local mock of .github/workflows/ci.yml, so a PR doesn't go up only to fail CI.
#
#   Verify:        immutable install, prisma generate, lint, format:check, typecheck,
#                  prisma migration drift, reservation integration tests, gitleaks
#   Docker smoke:  build api + web prod images, web boots with no network,
#                  boot docker-compose.prod.yml, wait healthy, probe /status and /
#
# Usage: mock-ci.sh [--base origin/development] [--skip-verify] [--skip-docker]
#
# It never touches the developer's own stacks: the throwaway postgres, the compose
# project (rms-prcheck) and the image tags (rms-*:prcheck) are all its own, and
# host ports are moved off the usual ones. Everything it starts is removed on exit.
# Like CI, a failing step doesn't stop the rest; the exit code is non-zero if any failed.

set -uo pipefail

BASE="origin/development"
RUN_VERIFY=1
RUN_DOCKER=1
while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="$2"; shift 2 ;;
    --skip-verify) RUN_VERIFY=0; shift ;;
    --skip-docker) RUN_DOCKER=0; shift ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

ROOT="$(git rev-parse --show-toplevel)" || exit 2
cd "$ROOT" || exit 2

WORK="$(mktemp -d)"
PG_NAME="rms-prcheck-pg-$$"
PG_PORT="${MOCK_CI_PG_PORT:-55432}"
PROJECT="rms-prcheck"
API_PORT="${MOCK_CI_API_PORT:-18000}"
WEB_PORT="${MOCK_CI_WEB_PORT:-13001}"
DB_PORT="${MOCK_CI_DB_PORT:-15434}"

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
  docker rm -f "$PG_NAME" web-offline-prcheck >/dev/null 2>&1 || true
  if [ -f "$WORK/override.yml" ]; then
    COMPOSE_FILE= docker compose -p "$PROJECT" -f docker-compose.prod.yml -f "$WORK/override.yml" \
      down -v --remove-orphans >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

git fetch --quiet origin || echo "warn: git fetch failed; using local $BASE"

# ---------------------------------------------------------------- Verify
if [ "$RUN_VERIFY" = 1 ]; then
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
        --runTestsByPath src/reservations/reservation-lifecycle.integration.spec.ts src/table/tables.service.spec.ts
  }
  step "Reservation lifecycle integration tests" integration

  gitleaks_scan() {
    local mb; mb="$(git merge-base "$BASE" HEAD)" || return 1
    docker run --rm -v "$ROOT:/repo:ro" ghcr.io/gitleaks/gitleaks:v8.30.1 \
      git --config=/repo/.gitleaks.toml --redact --verbose --log-opts="${mb}..HEAD" /repo
  }
  step "Secret scan (gitleaks)" gitleaks_scan

  docker rm -f "$PG_NAME" >/dev/null 2>&1 || true
fi

# ---------------------------------------------------------- Docker smoke
if [ "$RUN_DOCKER" = 1 ]; then
  export NEXT_PUBLIC_API_URL="http://localhost:$API_PORT"
  export APP_PUBLIC_URL="http://localhost:$WEB_PORT" WEB_ORIGIN="http://localhost:$WEB_PORT"
  export POSTGRES_PASSWORD=ci-smoke-postgres-password JWT_SECRET=ci-smoke-test-secret-not-used-for-anything
  export PUSHER_APP_ID=ci-placeholder PUSHER_KEY=ci-placeholder PUSHER_SECRET=ci-placeholder PUSHER_CLUSTER=ap2
  export RATE_LIMIT_HASH_SECRET=ci-smoke-rate-limit-secret-unused EMAIL_PROVIDER_API_KEY=ci-placeholder
  export API_HOST_PORT="$API_PORT" WEB_HOST_PORT="$WEB_PORT" POSTGRES_HOST_PORT="$DB_PORT"
  # The root .env may set COMPOSE_FILE; be explicit instead.
  export COMPOSE_FILE=

  cat >"$WORK/override.yml" <<'YML'
services:
  api:
    image: rms-api:prcheck
  web:
    image: rms-web:prcheck
YML
  COMPOSE=(docker compose -p "$PROJECT" -f docker-compose.prod.yml -f "$WORK/override.yml")

  step "Validate compose files" bash -c \
    'docker compose -f docker-compose.yml config -q && docker compose -f docker-compose.prod.yml config -q'
  step "Build api image" docker build -f docker/Dockerfile --target api -t rms-api:prcheck .
  step "Build web image" docker build -f docker/Dockerfile --target web -t rms-web:prcheck \
    --build-arg NEXT_PUBLIC_API_URL="$NEXT_PUBLIC_API_URL" .

  web_offline() {
    docker run -d --network none --name web-offline-prcheck rms-web:prcheck >/dev/null || return 1
    for _ in $(seq 1 30); do
      if docker exec web-offline-prcheck node -e \
        "fetch('http://localhost:3001/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
        docker rm -f web-offline-prcheck >/dev/null; return 0
      fi
      [ "$(docker inspect -f '{{.State.Running}}' web-offline-prcheck)" = "true" ] || break
      sleep 2
    done
    docker logs web-offline-prcheck; docker rm -f web-offline-prcheck >/dev/null; return 1
  }
  step "Web starts with no network access" web_offline

  boot() {
    "${COMPOSE[@]}" up -d --no-build --wait --wait-timeout 300 || { "${COMPOSE[@]}" logs --no-color --tail 150; return 1; }
    curl -fsS --retry 5 --retry-all-errors "http://localhost:$API_PORT/status" &&
      curl -fsS --retry 5 --retry-all-errors -o /dev/null "http://localhost:$WEB_PORT/"
  }
  step "Boot prod stack + probe ports" boot
fi

echo
echo "================ mock CI summary ================"
printf '%s\n' "${RESULTS[@]}"
echo "================================================="
exit "$FAILED"
