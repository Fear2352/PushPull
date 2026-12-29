#!/bin/sh
set -eu

echo "[entrypoint] DEV mode: using bind-mounted ENV file"

chown -R 1000:1000 .

# Reaudit Features 01–09 / L9: PHP-FPM runs as www-data (UID 82); any code
# path that writes to storage/ (cache, log channel, sessions, compiled views)
# fails after the chown-to-1000 pass above. Re-chown the two storage trees
# to www-data so FPM can write. The rest of the tree stays UID 1000 so the
# host editor can still touch source. See
# documentation/infrastructure/audit_findings.md → "Infra follow-up — Dev
# storage permissions (2026-04-15)".
chown -R www-data:www-data /var/www/app/storage /var/www/app/bootstrap/cache

# Shared steps (Reaudit 1 L-IN1): sourced so the calls run in this shell.
. "$(dirname "$0")/entrypoint.base.sh"

echo "[entrypoint] Loaded, passing process to user www-data"

exec "$@"