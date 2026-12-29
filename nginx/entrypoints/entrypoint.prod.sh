#!/bin/sh
set -eu

echo "[entrypoint] PROD mode: using Docker secrets"

# Load nginx.env.prod vars (Reaudit 1 Phase 11 — per-service split).
# Only nginx-specific config (domains, upstream URLs, TLS filenames) —
# the shared env-prod secret that used to fan out Laravel/Postgres
# credentials to every container is gone.
ENV_PROD="/run/secrets/nginx.env.prod"

if [ -f "$ENV_PROD" ]; then
  set -a
  . "$ENV_PROD"
  set +a
  echo "[entrypoint] Loaded environment variables from Docker nginx.env.prod secret"
else
  echo "[entrypoint] Error: Abort: nginx.env.prod secret not found"
  exit 1
fi

# Reaudit Testing Infra Phase 8 (RT-11, 2026-04-18): fail-closed guard on
# API_BURST. Prod default is 30, sized against the single-pod PHP-FPM
# capacity. Dev loosens this to 200 so E2E XHR bursts don't look like a
# rate-limit regression. If someone accidentally registers a dev-flavoured
# env secret in prod (the secret names collide across environments), this
# guard aborts boot before envsubst bakes the loose value into nginx.conf.
# Threshold is intentionally generous (100) — any legitimate prod bump
# should go through a deliberate capacity-plan review, not slip through a
# copy-paste of the dev file.
if [ -n "${API_BURST:-}" ] && [ "${API_BURST}" -gt 100 ]; then
  echo "[entrypoint.prod] FATAL: API_BURST=${API_BURST} exceeds prod ceiling (100). Aborting." >&2
  exit 1
fi

# Required vars
: "${DOCKER_SECRETS_DIR:?}"
: "${NGINX_SSL_CERT_DIR:?}"
: "${SSL_CERT_FILENAME:?}"
: "${SSL_CERT_KEY_FILENAME:?}"

mkdir -p "$NGINX_SSL_CERT_DIR"

if [ -f "$DOCKER_SECRETS_DIR/$SSL_CERT_KEY_FILENAME" ] && [ -f "$DOCKER_SECRETS_DIR/$SSL_CERT_FILENAME" ]; then
  # Copy SSL cert files
  cp "$DOCKER_SECRETS_DIR/$SSL_CERT_KEY_FILENAME" "$NGINX_SSL_CERT_DIR/$SSL_CERT_KEY_FILENAME"
  cp "$DOCKER_SECRETS_DIR/$SSL_CERT_FILENAME" "$NGINX_SSL_CERT_DIR/$SSL_CERT_FILENAME"

  chown nginx:nginx "$NGINX_SSL_CERT_DIR/$SSL_CERT_KEY_FILENAME" "$NGINX_SSL_CERT_DIR/$SSL_CERT_FILENAME"
  chmod 600 "$NGINX_SSL_CERT_DIR/$SSL_CERT_KEY_FILENAME"
  chmod 644 "$NGINX_SSL_CERT_DIR/$SSL_CERT_FILENAME"
  echo "[entrypoint] Loaded SSL files from Docker SSL secrets"

else
  echo "[entrypoint] Error: Abort: Docker secret SSL_CERT_KEY_FILENAME and/or SSL_CERT_FILENAME not found"
  exit 1
fi

/entrypoint.base.sh

echo "[entrypoint] Loaded, passing process to user nginx"

exec "$@"