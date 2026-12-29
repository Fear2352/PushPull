#!/usr/bin/env bash
#
# Poll `docker compose ps` until every service with a declared
# healthcheck reports "healthy", or until the timeout elapses.
# Usage: wait-for-healthy.sh <timeout-seconds> [compose args...]
#
# Reaudit 1 M2. Reusable from both dev-up and (future) prod-up targets.
#
# Services without a healthcheck are ignored — they can't be "unhealthy"
# and docker reports their state as the empty string.

set -euo pipefail

timeout="${1:-90}"
shift || true

compose_cmd=(docker compose "$@")
if [ "$#" -eq 0 ]; then
  compose_cmd=(docker compose -f docker-compose.base.yml -f setup-config/dev/docker-compose.dev.yml)
fi

deadline=$(( $(date +%s) + timeout ))

echo "Waiting up to ${timeout}s for all services to become healthy..."

while :; do
  # ps --format json returns one JSON object per line (newer compose) OR
  # a single JSON array (older compose). Handle both.
  raw=$("${compose_cmd[@]}" ps --format json 2>/dev/null || true)
  if [ -z "$raw" ]; then
    echo "compose ps returned nothing — is the stack up?" >&2
    exit 1
  fi

  if echo "$raw" | head -1 | grep -q '^\['; then
    # Array format
    states=$(echo "$raw" | python3 -c "
import sys, json
d = json.load(sys.stdin)
for c in d:
    print(c.get('Service','') + '\t' + c.get('Health','') + '\t' + c.get('State',''))
")
  else
    # NDJSON format
    states=$(echo "$raw" | python3 -c "
import sys, json
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    c = json.loads(line)
    print(c.get('Service','') + '\t' + c.get('Health','') + '\t' + c.get('State',''))
")
  fi

  not_ready=""
  while IFS=$'\t' read -r svc health state; do
    [ -z "$svc" ] && continue
    if [ -z "$health" ]; then
      # No healthcheck declared — accept "running" as good enough.
      [ "$state" = "running" ] || not_ready+=" $svc:$state"
    else
      [ "$health" = "healthy" ] || not_ready+=" $svc:$health"
    fi
  done <<<"$states"

  if [ -z "$not_ready" ]; then
    echo "All services healthy."
    exit 0
  fi

  now=$(date +%s)
  if [ "$now" -ge "$deadline" ]; then
    echo "Timeout after ${timeout}s. Still not healthy:${not_ready}" >&2
    "${compose_cmd[@]}" ps >&2 || true
    exit 1
  fi

  echo "  waiting on:${not_ready}"
  sleep 2
done
