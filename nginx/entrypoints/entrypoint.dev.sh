#!/bin/sh
set -eu

echo "[entrypoint] DEV mode: using bind-mounted SSL certs"

/entrypoint.base.sh

echo "[entrypoint] Loaded, passing process to user nginx"

exec "$@"