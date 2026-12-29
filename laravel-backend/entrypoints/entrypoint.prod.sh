#!/bin/sh
set -eu

echo "[entrypoint] PROD mode: using Docker secrets"

# Load laravel-backend.env.prod vars (Reaudit 1 Phase 11 — per-service split).
# Only Laravel-safe variables live in this secret; Postgres super-user
# credentials, nginx TLS config, and the frontend API URL are scoped to
# their own services via `{service}.env.prod` Docker secrets.
ENV_PROD="/run/secrets/laravel-backend.env.prod"

if [ -f "$ENV_PROD" ]; then
  set -a
  . "$ENV_PROD"
  set +a
  echo "[entrypoint] Loaded environment variables from Docker laravel-backend.env.prod secret"
else
  echo "[entrypoint] Error: Abort: laravel-backend.env.prod secret not found"
  exit 1
fi

# Required vars
: "${DOCKER_SECRETS_DIR:?}"
: "${APP_KEY_FILENAME:?}"
: "${DB_PASSWORD_FILENAME:?}"

# Load laravel app key
if [ -f "$DOCKER_SECRETS_DIR/$APP_KEY_FILENAME" ]; then
  export APP_KEY="$(cat "$DOCKER_SECRETS_DIR/$APP_KEY_FILENAME")"
else
  echo "[entrypoint] Error: Abort: Docker secret APP_KEY_FILENAME not found"
  exit 1
fi

# Load API user password
if [ -f "$DOCKER_SECRETS_DIR/$DB_PASSWORD_FILENAME" ]; then
  export DB_PASSWORD="$(cat "$DOCKER_SECRETS_DIR/$DB_PASSWORD_FILENAME")"
else
  echo "[entrypoint] Error: Abort: Docker secret DB_PASSWORD_FILENAME not found"
  exit 1
fi

# Shared steps (Reaudit 1 L-IN1): sourced so the calls run in this shell.
. "$(dirname "$0")/entrypoint.base.sh"

# Config caching — prod only. Dev leaves config uncached because
# phpunit.xml's <env force="true"> overrides do not survive a baked
# bootstrap/cache/config.php (Laravel reads from the cache file and
# skips env() at runtime). See documentation/infrastructure/audit_findings.md
# → "Infra follow-up — Entrypoint config:cache silently breaks
# make backend-test (2026-04-15)".
php artisan config:clear
php artisan config:cache

echo "[entrypoint] Loaded, passing process to user www-data"

exec "$@"