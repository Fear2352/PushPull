#!/bin/sh
set -eu

echo "[entrypoint] DEV mode: using bind-mounted Postgres user passwords"

# Required vars
: "${POSTGRES_PASSWORD:?}"
: "${POSTGRES_API_USER_PASSWORD:?}"

/entrypoint.base.sh

echo "[entrypoint] Loaded, passing process to user postgres"

exec docker-entrypoint.sh "$@"