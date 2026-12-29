#!/bin/sh
set -eu

# Required vars
: "${POSTGRES_CONF_TEMPLATES_DIR:?}"
: "${POSTGRES_INIT_DB_DIR:?}"

mkdir -p "$POSTGRES_INIT_DB_DIR"

SUBST_VARS='
  $POSTGRES_API_USER 
  $POSTGRES_API_USER_PASSWORD 
  $POSTGRES_DB
'

# Track number of templates processed
TEMPLATES_GENERATED=0

# Generate postgres sql configs
for template in "$POSTGRES_CONF_TEMPLATES_DIR"/*.sql.template; do
  [ -e "$template" ] || continue

  filename=$(basename "$template" .template)
  target="$POSTGRES_INIT_DB_DIR/$filename"

  echo "[entrypoint] Generating config: $filename"
  envsubst "$SUBST_VARS" < "$template" > "$target"

  TEMPLATES_GENERATED=$((TEMPLATES_GENERATED + 1))
done

# Exit if no templates were found
if [ "$TEMPLATES_GENERATED" -eq 0 ]; then
  echo "[entrypoint] Error: Abort: No templates found in $POSTGRES_CONF_TEMPLATES_DIR"
  exit 1
fi