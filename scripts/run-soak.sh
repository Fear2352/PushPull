#!/usr/bin/env bash
# Push-Pull soak wrapper: runs `k6 run tests/load/soak.js` with a parallel
# `docker stats` collector so memory/CPU growth can be inspected post-run.
#
# k6 itself does not read container stats — long-duration leak detection
# requires an external sampler. This wrapper emits one CSV row per 10 s to
# reports/k6/soak-docker-stats-<timestamp>.csv and terminates the sampler
# cleanly on k6 exit or Ctrl+C. See documentation/plans/infrastructure/
# testing_implementation.md § Phase 9 / 9.2.
#
# Run via `make soak-test` (the Makefile target invokes this). Env overrides
# (`SOAK_DURATION`, `SOAK_VUS`, `BASE_URL`, …) propagate through.

set -euo pipefail

REPORTS_DIR="reports/k6"
mkdir -p "$REPORTS_DIR"

ts="$(date +%Y%m%d-%H%M%S)"
stats_file="$REPORTS_DIR/soak-docker-stats-$ts.csv"
echo "timestamp,container,cpu_pct,mem_usage,mem_pct,net_io,block_io" > "$stats_file"

# Background sampler loop. Uses --no-stream so each poll returns one snapshot.
(
  while true; do
    now="$(date -u +%FT%TZ)"
    docker stats --no-stream --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}},{{.MemPerc}},{{.NetIO}},{{.BlockIO}}' \
      | awk -v ts="$now" -F, '{print ts","$0}' >> "$stats_file" 2>/dev/null || true
    sleep 10
  done
) &
sampler_pid=$!

cleanup() {
  kill "$sampler_pid" 2>/dev/null || true
  wait "$sampler_pid" 2>/dev/null || true
  echo ""
  echo "Docker stats CSV: $stats_file"
}
trap cleanup EXIT INT TERM

k6 run tests/load/soak.js
