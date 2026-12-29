#!/bin/sh
set -eu

# Required vars
: "${NGINX_CONF_TEMPLATES_DIR:?}"
: "${NGINX_CONFD_DIR:?}"

mkdir -p "$NGINX_CONFD_DIR"

SUBST_VARS='
  $SSL_CERT_FILENAME
  $SSL_CERT_KEY_FILENAME
  $NGINX_SSL_CERT_DIR
  $NGINX_REACT_FRONTEND_DOMAIN
  $NGINX_REACT_FRONTEND_DOCKER_URL
  $NGINX_LARAVEL_BACKEND_DOMAIN
  $NGINX_LARAVEL_BACKEND_DOCKER_URL
  $NGINX_LARAVEL_BACKEND_DOCKER_URL_FPM
  $API_BURST
'

# Track number of templates processed
TEMPLATES_GENERATED=0

# Generate nginx configs
for template in "$NGINX_CONF_TEMPLATES_DIR"/*.template; do
  [ -e "$template" ] || continue

  filename=$(basename "$template" .template)
  target="$NGINX_CONFD_DIR/$filename"

  echo "[entrypoint] Generating config: $filename"
  envsubst "$SUBST_VARS" < "$template" > "$target"

  TEMPLATES_GENERATED=$((TEMPLATES_GENERATED + 1))
done

# Exit if no templates were found
if [ "$TEMPLATES_GENERATED" -eq 0 ]; then
  echo "[entrypoint] Error: Abort: No templates found in $NGINX_CONF_TEMPLATES_DIR"
  exit 1
fi

# Validate nginx config before starting
nginx -t