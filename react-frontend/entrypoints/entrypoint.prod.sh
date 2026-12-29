#!/bin/sh
set -eu

echo "[entrypoint] PROD mode: using Docker secrets"

# Load react-frontend.env.prod vars (Reaudit 1 Phase 11 — per-service
# split). This file intentionally contains ONLY NEXT_PUBLIC_* variables;
# the Next.js process never sees Laravel or Postgres credentials now. If
# a future var belongs in this file, it must be safe to expose to the
# frontend container — that's the whole point of the split.
ENV_PROD="/run/secrets/react-frontend.env.prod"

if [ -f "$ENV_PROD" ]; then
  set -a
  . "$ENV_PROD"
  set +a
  echo "[entrypoint] Loaded environment variables from Docker react-frontend.env.prod secret"
else
  echo "[entrypoint] Error: Abort: react-frontend.env.prod secret not found"
  exit 1
fi

echo "[entrypoint] Loaded, passing process to user nodejs"

exec gosu node "$@"