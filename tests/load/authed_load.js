// Push-Pull k6 authed hot-path load test.
//
// A dedicated authed scenario: 30 constant VUs for 10 minutes, tight
// 0.5-1.5s think time, pure authed reads. Per-VU login happens at
// iteration 0 (staggered to stay under the 5/min per-IP auth throttle);
// every subsequent iteration fires one weighted hot-path read. Measures
// steady-state authed latency with a tighter p(95)<400ms threshold than
// baseline.js (which mixes spike + ramp) — the point here is the shape
// of the curve, not the rare tail.
//
// Prereq: seed at least AUTHED_VUS QA users:
//   N=30 make seed-large-corpus
//
// Run:
//   make authed-load-test
//   AUTHED_DURATION=1m AUTHED_VUS=5 make authed-load-test   # smoke
//
// Plan reference: documentation/plans/reaudits/reaudit_testing_infra_implementation.md § Phase 14.5.
// Closes the second half of RT-07 (the baseline+soak rework was the
// first; this scenario adds a dedicated steady-state measurement).

import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { Counter, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'https://api.push-pull.dev';
const ORIGIN = __ENV.ORIGIN || 'https://push-pull.dev';
const QA_PASSWORD = __ENV.QA_PASSWORD || 'password';
const DURATION = __ENV.AUTHED_DURATION || '10m';
const AUTHED_VUS = Number(__ENV.AUTHED_VUS || 30);
const AUTHED_QA_USERS = Number(__ENV.AUTHED_QA_USERS || AUTHED_VUS);
const AUTHED_LOGIN_STAGGER = Number(__ENV.AUTHED_LOGIN_STAGGER ?? 13);

const csrfSuccess = new Rate('csrf_cookie_success');
const loginSuccess = new Counter('login_200');
const loginFailure = new Counter('login_non_200');
const authedReads = new Counter('authed_reads');

export const options = {
  insecureSkipTLSVerify: true,
  scenarios: {
    authed_hotpath: {
      executor: 'constant-vus',
      vus: AUTHED_VUS,
      duration: DURATION,
      exec: 'hotPath',
    },
  },
  thresholds: {
    // Tighter than baseline's p(95)<500: we're measuring steady-state
    // on authed reads only, no cold-start ramp, no spike scenario.
    'http_req_duration{endpoint:exercises_list}': ['p(95)<400'],
    'http_req_duration{endpoint:workouts_list}': ['p(95)<400'],
    'http_req_duration{endpoint:programs_list}': ['p(95)<400'],
    'http_req_duration{endpoint:active_programs}': ['p(95)<400'],
    'http_req_duration{endpoint:workout_logs}': ['p(95)<400'],
    'http_req_duration{endpoint:muscle_volume_stats}': ['p(95)<600'],
    http_req_failed: ['rate<0.02'],
  },
};

export function setup() {
  const users = [{ email: 'qa@pushpull.local', password: QA_PASSWORD }];
  for (let i = 2; i <= AUTHED_QA_USERS; i++) {
    const suffix = String(i).padStart(3, '0');
    users.push({ email: `qa-${suffix}@pushpull.local`, password: QA_PASSWORD });
  }
  return { users };
}

// Per-VU jar + auth flag — see baseline.js for the rationale.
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
  const raw = getJar().cookiesForURL(BASE_URL)['XSRF-TOKEN']?.[0];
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

export function hotPath(data) {
  const user = data.users[(exec.vu.idInTest - 1) % data.users.length];

  if (!authenticated) {
    if (exec.vu.iterationInInstance === 0 && AUTHED_LOGIN_STAGGER > 0) {
      sleep((exec.vu.idInTest - 1) * AUTHED_LOGIN_STAGGER);
    }
    authenticated = loginOnce(user);
    if (!authenticated) {
      sleep(60);
      return;
    }
  }

  const res = pickHotPath()();
  check(res, {
    'authed read is 2xx': (r) => r.status >= 200 && r.status < 300,
  });
  authedReads.add(1);

  // Tight 0.5-1.5s think time: steady-state reads under load, no spikes.
  sleep(0.5 + Math.random());
}
