#!/bin/sh
set -eu

echo "[entrypoint] DEV mode: using bind-mounted ENV file"

chown -R 1000:1000 .

# Install dependencies if node_modules is missing or empty
if [ ! -d node_modules ] || [ -z "$(ls -A node_modules 2>/dev/null)" ]; then
  echo "[entrypoint] node_modules missing — running npm install"
  gosu node npm install
fi

echo "[entrypoint] Loaded, passing process to user nodejs"

exec gosu node "$@"