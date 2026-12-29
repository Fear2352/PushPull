// Push-Pull k6 soak test — 30 constant VUs, 4 hours default.
//
// The soak script catches slow memory leaks, handle exhaustion, and
// steady-state drift that only surface over long windows. k6 itself
// does NOT record container memory — the Makefile `soak-test` target
// wraps this script with a parallel `docker stats` collector that
// writes `reports/k6/soak-docker-stats-<timestamp>.log`. After the
// run, inspect that log for unbounded growth in any service.
//
// Prereq: seed enough QA users for per-VU distinct login before starting:
//   N=30 make seed-large-corpus   # or higher for bigger SOAK_VUS
//
// Run:
//   make soak-test                          # 4h default
//   SOAK_DURATION=5m make soak-test         # smoke validation
//   SOAK_VUS=10 SOAK_DURATION=30m make soak-test
//
// Plan reference: documentation/plans/reaudits/reaudit_testing_infra_implementation.md § Phase 14.3.
// Closes half of RT-07 (soak.js relogin-per-iteration anti-pattern).
// The CSRF + per-VU login pattern mirrors baseline.js — see the header
// there for the rationale behind the explicit `jar:` option and the
// stagger that keeps VUs under Laravel's 5/min per-IP auth throttle.

import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { Counter, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'https://api.push-pull.dev';
const ORIGIN = __ENV.ORIGIN || 'https://push-pull.dev';
const QA_PASSWORD = __ENV.QA_PASSWORD || 'password';
const DURATION = __ENV.SOAK_DURATION || '4h';
const VUS = Number(__ENV.SOAK_VUS || 30);
const SOAK_QA_USERS = Number(__ENV.SOAK_QA_USERS || VUS);
const SOAK_LOGIN_STAGGER = Number(__ENV.SOAK_LOGIN_STAGGER ?? 13);

const csrfSuccess = new Rate('csrf_cookie_success');
const loginSuccess = new Counter('login_200');
const loginFailure = new Counter('login_non_200');
const authedReads = new Counter('authed_reads');

export const options = {
  insecureSkipTLSVerify: true,
  scenarios: {
    soak: {
      executor: 'constant-vus',
      vus: VUS,
      duration: DURATION,
      exec: 'soak',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<750'],
    // Tighter than baseline's <0.02: over a 4h window any slow
    // degradation — leaky connection pool, tailing query latency, queue
    // backpressure — would inflate this number. Hold the line at 2%.
    http_req_failed: ['rate<0.02'],
  },
};

export function setup() {
  const users = [{ email: 'qa@pushpull.local', password: QA_PASSWORD }];
  for (let i = 2; i <= SOAK_QA_USERS; i++) {
    const suffix = String(i).padStart(3, '0');
    users.push({ email: `qa-${suffix}@pushpull.local`, password: QA_PASSWORD });
  }
  return { users };
}

// Per-VU explicit cookie jar + auth flag — see baseline.js comment for
// the rationale on each (k6's default jar resets per iteration; module
// scope is per-VU).
let vuJar = null;
function getJar() {
  if (!vuJar) vuJar = http.cookieJar();
  return vuJar;
}
let authenticated = false;

function getHeaders() {
  return {
    Accept: 'application/json',
    Origin: ORIGIN,
    Referer: `${ORIGIN}/`,
  };
}

function jsonHeaders(xsrf) {
  const h = { 'Content-Type': 'application/json', ...getHeaders() };
  if (xsrf) h['X-XSRF-TOKEN'] = xsrf;
  return h;
}

function currentXsrf() {
  const cookies = getJar().cookiesForURL(BASE_URL);
  const raw = cookies['XSRF-TOKEN'] && cookies['XSRF-TOKEN'][0];
  return raw ? decodeURIComponent(raw) : '';
}

function loginOnce(user) {
  const jar = getJar();
  const csrf = http.get(`${BASE_URL}/sanctum/csrf-cookie`, {
    headers: getHeaders(),
    tags: { name: 'csrf', endpoint: 'csrf' },
    jar,
  });
  csrfSuccess.add(csrf.status === 204 || csrf.status === 200 ? 1 : 0);

  const login = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({ email: user.email, password: user.password }),
    {
      headers: jsonHeaders(currentXsrf()),
      tags: { name: 'login', endpoint: 'login' },
      jar,
    },
  );
  const ok = login.status === 200;
  check(login, { 'POST /auth/login is 200': () => ok });
  if (ok) loginSuccess.add(1);
  else loginFailure.add(1);
  return ok;
}

// Weights match baseline.js. The soak scenario runs the same hot-path
// rotation to catch leaks on the endpoints users actually hit.
const HOT_PATH_WEIGHTS = [
  { weight: 35, run: exerciseList },
  { weight: 20, run: workoutList },
  { weight: 15, run: programList },
  { weight: 10, run: activeProgramsList },
  { weight: 10, run: workoutLogList },
  { weight: 10, run: muscleVolumeStats },
];

function pickHotPath() {
  const draw = Math.floor(Math.random() * 100);
  let cumulative = 0;
  for (const entry of HOT_PATH_WEIGHTS) {
    cumulative += entry.weight;
    if (draw < cumulative) return entry.run;
  }
  return HOT_PATH_WEIGHTS[0].run;
}

function exerciseList() {
  const page = 1 + Math.floor(Math.random() * 5);
  return http.get(`${BASE_URL}/exercises?page=${page}&per_page=20`, {
    headers: getHeaders(),
    tags: { name: 'exercises_list', endpoint: 'exercises_list' },
    jar: getJar(),
  });
}

function workoutList() {
  const page = 1 + Math.floor(Math.random() * 3);
  return http.get(`${BASE_URL}/workouts?page=${page}&per_page=20`, {
    headers: getHeaders(),
    tags: { name: 'workouts_list', endpoint: 'workouts_list' },
    jar: getJar(),
  });
}

function programList() {
  const page = 1 + Math.floor(Math.random() * 3);
  return http.get(`${BASE_URL}/programs?page=${page}&per_page=20`, {
    headers: getHeaders(),
    tags: { name: 'programs_list', endpoint: 'programs_list' },
    jar: getJar(),
  });
}

function activeProgramsList() {
  return http.get(`${BASE_URL}/active-programs?per_page=20`, {
    headers: getHeaders(),
    tags: { name: 'active_programs', endpoint: 'active_programs' },
    jar: getJar(),
  });
}

function workoutLogList() {
  const to = new Date();
  const from = new Date(to.getTime() - 30 * 86400_000);
  const fmt = (d) => d.toISOString().slice(0, 10);
  return http.get(
    `${BASE_URL}/workout-logs?from=${fmt(from)}&to=${fmt(to)}&per_page=20`,
    {
      headers: getHeaders(),
      tags: { name: 'workout_logs', endpoint: 'workout_logs' },
      jar: getJar(),
    },
  );
}

function muscleVolumeStats() {
  const to = new Date();
  const from = new Date(to.getTime() - 30 * 86400_000);
  const fmt = (d) => d.toISOString().slice(0, 10);
  return http.get(
    `${BASE_URL}/stats/muscle-volume?from=${fmt(from)}&to=${fmt(to)}`,
    {
      headers: getHeaders(),
      tags: { name: 'muscle_volume_stats', endpoint: 'muscle_volume_stats' },
      jar: getJar(),
    },
  );
}

export function soak(data) {
  const user = data.users[(exec.vu.idInTest - 1) % data.users.length];

  if (!authenticated) {
    if (exec.vu.iterationInInstance === 0 && SOAK_LOGIN_STAGGER > 0) {
      sleep((exec.vu.idInTest - 1) * SOAK_LOGIN_STAGGER);
    }
    authenticated = loginOnce(user);
    if (!authenticated) {
      sleep(60);
      return;
    }
  }

  const up = http.get(`${BASE_URL}/up`, {
    headers: getHeaders(),
    tags: { name: 'health', endpoint: 'health' },
    jar: getJar(),
  });
  check(up, { 'GET /up is 200': (r) => r.status === 200 });

  const res = pickHotPath()();
  check(res, {
    'authed read is 2xx': (r) => r.status >= 200 && r.status < 300,
  });
  authedReads.add(1);

  // Soak think time is slightly longer than baseline — the scenario is
  // about steady-state, not throughput. 2-5s matches a realistic paced
  // user session over many hours.
  sleep(2 + Math.random() * 3);
}
