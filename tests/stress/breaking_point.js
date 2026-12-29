// Push-Pull k6 stress / breaking-point test.
//
// Linear ramp 10 → 500 VUs over 20 minutes. No pass/fail thresholds — the
// goal is OBSERVATIONAL: identify where the dev/prod stack first returns
// sustained 5xx so capacity planning has a concrete number to point at.
//
// Run:
//   make stress-test                        # 20m default
//   STRESS_DURATION=5m STRESS_TARGET=200 make stress-test   # shorter probe
//
// Output:
//   - Default text summary to stdout
//   - JSON summary to reports/k6/stress-summary.json
//
// Plan reference: documentation/plans/infrastructure/testing_implementation.md § Phase 9 / 9.4.

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'https://api.push-pull.dev';
const ORIGIN = __ENV.ORIGIN || 'https://push-pull.dev';
const DURATION = __ENV.STRESS_DURATION || '20m';
const START_VUS = Number(__ENV.STRESS_START || 10);
const TARGET_VUS = Number(__ENV.STRESS_TARGET || 500);

// Record the first 5xx timestamp (relative to test start, in ms) so the
// summary has a clear breaking-point signal even when the rate is low.
const first5xxAt = new Trend('first_5xx_ms', false);
const status5xx = new Counter('status_5xx');
const startEpoch = Date.now();
let firstSeen = false;

export const options = {
  insecureSkipTLSVerify: true,
  scenarios: {
    breakdown: {
      executor: 'ramping-vus',
      startVUs: START_VUS,
      stages: [{ duration: DURATION, target: TARGET_VUS }],
      gracefulRampDown: '30s',
    },
  },
  // No thresholds — observational. Summary trends tuned to match the plan's
  // "record response time percentiles + error rate + first 5xx timestamp".
  summaryTrendStats: ['med', 'avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

export default function stress() {
  const up = http.get(`${BASE_URL}/up`, { tags: { name: 'stress_up' } });
  record5xx(up);
  check(up, { 'stress /up alive': (r) => r.status === 200 });

  const discover = http.get(`${BASE_URL}/discover?limit=20`, {
    headers: { Accept: 'application/json', Origin: ORIGIN, Referer: `${ORIGIN}/` },
    tags: { name: 'stress_discover' },
  });
  record5xx(discover);
  check(discover, { 'stress /discover alive': (r) => r.status < 500 });

  sleep(0.5 + Math.random());
}

function record5xx(res) {
  if (res.status >= 500) {
    status5xx.add(1);
    if (!firstSeen) {
      firstSeen = true;
      first5xxAt.add(Date.now() - startEpoch);
    }
  }
}

export function handleSummary(data) {
  // Emit the summary JSON for later offline analysis alongside the default
  // stdout textual summary that k6 produces when `stdout` is not overridden
  // here (we intentionally return only the file entry so k6 falls back to
  // its built-in console summary — gives humans AND machines a copy).
  return {
    'reports/k6/stress-summary.json': JSON.stringify(data, null, 2),
  };
}
