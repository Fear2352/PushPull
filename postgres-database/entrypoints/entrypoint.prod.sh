#!/bin/sh
set -eu

echo "[entrypoint] PROD mode: using Docker secrets"

# Load postgres-database.env.prod vars (Reaudit 1 Phase 11 — per-service
# split). Only POSTGRES_USER / POSTGRES_DB / POSTGRES_API_USER live in
# this file; the two passwords come from their own dedicated Docker
# secrets (postgres_database_super_user_password,
# postgres_database_api_user_password) and are loaded below.
ENV_PROD="/run/secrets/postgres-database.env.prod"

if [ -f "$ENV_PROD" ]; then
  set -a
  . "$ENV_PROD"
  set +a
  echo "[entrypoint] Loaded environment variables from Docker postgres-database.env.prod secret"
else
  echo "[entrypoint] Error: Abort: postgres-database.env.prod secret not found"
  exit 1
fi

# Required vars
: "${DOCKER_SECRETS_DIR:?}"
: "${POSTGRES_PASSWORD_FILENAME:?}"
: "${POSTGRES_API_USER_PASSWORD_FILENAME:?}"

# Load superuser password
if [ -f "$DOCKER_SECRETS_DIR/$POSTGRES_PASSWORD_FILENAME" ]; then
  export POSTGRES_PASSWORD="$(cat "$DOCKER_SECRETS_DIR/$POSTGRES_PASSWORD_FILENAME")"
else
  echo "[entrypoint] Error: Abort: Docker secret POSTGRES_PASSWORD_FILENAME not found"
  exit 1
fi

# Load API user password
if [ -f "$DOCKER_SECRETS_DIR/$POSTGRES_API_USER_PASSWORD_FILENAME" ]; then
  export POSTGRES_API_USER_PASSWORD="$(cat "$DOCKER_SECRETS_DIR/$POSTGRES_API_USER_PASSWORD_FILENAME")"
else
  echo "[entrypoint] Error: Abort: Docker secret POSTGRES_API_USER_PASSWORD_FILENAME not found"
  exit 1
fi

: "${POSTGRES_PASSWORD:?}"
: "${POSTGRES_API_USER_PASSWORD:?}"

/entrypoint.base.sh

echo "[entrypoint] Loaded, passing process to user postgres"

exec docker-entrypoint.sh "$@"