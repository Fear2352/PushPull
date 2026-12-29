// Push-Pull k6 baseline load test — authed hot-path rotation.
//
// Install k6 (Ubuntu/Debian):
//   sudo gpg --no-default-keyring --keyring /usr/share/keyrings/k6-archive-keyring.gpg \
//        --keyserver hkp://keyserver.ubuntu.com:80 --recv-keys C5AD17C747E3415A3642D57D77C6C491D6AC1D69
//   echo 'deb [signed-by=/usr/share/keyrings/k6-archive-keyring.gpg] https://dl.k6.io/deb stable main' \
//        | sudo tee /etc/apt/sources.list.d/k6.list
//   sudo apt-get update && sudo apt-get install -y k6
//
// Prereq: the dev stack is seeded with enough QA users that every VU
// can log in as a distinct user. Run `N=<LOAD_VUS> make seed-large-corpus`
// BEFORE starting a load run with authed scenarios. Absent that,
// surplus VUs fall back to the primary `qa@pushpull.local` credentials —
// the per-IP progressive throttle will catch them, and the authed
// hot-path coverage for those VUs will degrade.
//
// Run:
//   N=50 make seed-large-corpus   # one-time seed (or reseed to top up)
//   make load-test
//   BASE_URL=https://api.push-pull.dev make load-test
//   LOAD_RAMP=30s LOAD_SUSTAIN=1m LOAD_RAMPDOWN=30s LOAD_VUS=8 make load-test   # smoke
//
// Plan reference: documentation/plans/reaudits/reaudit_testing_infra_implementation.md § Phase 14.2.
// Closes RT-07 (k6 baseline/soak re-run full login every iteration →
// authed reads never exercised). Endpoint contract: api.php routes are
// served at bootstrap `apiPrefix: ''`, so the browseable paths are
// /exercises, /workouts, /programs, /active-programs, /workout-logs,
// /stats/muscle-volume, /auth/login, /up (NOT /api/...). Sanctum CSRF
// lives at /sanctum/csrf-cookie on the same host. Origin/Referer are
// mandatory — Sanctum's CSRF stack rejects mismatched origins; the
// Playwright e2e helper at tests/e2e/fixtures/test-helpers.ts §
// apiLoginAsQaUser is the reference implementation of this flow.

import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { Counter, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'https://api.push-pull.dev';
const ORIGIN = __ENV.ORIGIN || 'https://push-pull.dev';
const QA_PASSWORD = __ENV.QA_PASSWORD || 'password';

const LOAD_RAMP = __ENV.LOAD_RAMP || '5m';
const LOAD_SUSTAIN = __ENV.LOAD_SUSTAIN || '10m';
const LOAD_RAMPDOWN = __ENV.LOAD_RAMPDOWN || '2m';
const LOAD_VUS = Number(__ENV.LOAD_VUS || 50);
const SPIKE_VUS = Number(__ENV.SPIKE_VUS || 200);
const SPIKE_DURATION = __ENV.SPIKE_DURATION || '2m';
const SPIKE_START = __ENV.SPIKE_START || '17m'; // default = ramp + sustain
// Size of the user pool the script assumes was seeded. Defaults to LOAD_VUS
// so every VU gets a distinct user. If LOAD_QA_USERS < LOAD_VUS, surplus
// VUs wrap modulo the pool — fine at small scale, but prefer reseeding
// to the full VU count before a prod-targeted run.
const LOAD_QA_USERS = Number(__ENV.LOAD_QA_USERS || LOAD_VUS);
// Laravel's stock auth throttle caps /auth/login at 5/min per IP. On the
// dev stack every VU shares one IP (localhost), so a cold login stampede
// from 50 simultaneous VUs will see ~90% throttled with progressive-tier
// penalty. Stagger VU first-login by `(vuId - 1) * STAGGER` seconds so
// no more than 1/STAGGER attempts/sec hit the auth endpoint. Default 13s
// → 4.6 logins/min, safely under the 5/min ceiling. Override to 0 for
// smoke runs with LOAD_VUS <= 5.
const LOAD_LOGIN_STAGGER = Number(__ENV.LOAD_LOGIN_STAGGER ?? 13);
// Minimum req/s on `/exercises` — the sanity-rate gate that a full run
// is actually hitting the authed hot path (RT-07 safety net). Default
// tuned for 50-VU full load (~8/s expected). Set to 0 to disable for
// smoke runs where low VU counts can't reach the floor.
const LOAD_EXERCISES_RATE_MIN = Number(__ENV.LOAD_EXERCISES_RATE_MIN ?? 5);

const csrfSuccess = new Rate('csrf_cookie_success');
const loginSuccess = new Counter('login_200');
const loginFailure = new Counter('login_non_200');
const authedReads = new Counter('authed_reads');

// k6's default cookie jar (`http.cookieJar()` implicit) resets between
// iterations — we saw /exercises lose its session cookie on iter=1
// during Phase 14 authoring. Workaround: maintain a per-VU jar in
// module scope (each VU is its own JS runtime, so module-level state
// is VU-scoped) and pass it explicitly on every request. Lazy init
// because init context can't call http.cookieJar().
let vuJar = null;
function getJar() {
  if (!vuJar) vuJar = http.cookieJar();
  return vuJar;
}

// Per-VU authenticated flag. Preserves across iterations within the VU
// (module scope = per-VU runtime). Iter=0 attempts login; subsequent
// iterations retry until `authenticated` flips, then just do reads.
let authenticated = false;

export const options = {
  insecureSkipTLSVerify: true, // dev cert is signed by a per-host mkcert CA
  scenarios: {
    browsing: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: LOAD_RAMP, target: LOAD_VUS },
        { duration: LOAD_SUSTAIN, target: LOAD_VUS },
        { duration: LOAD_RAMPDOWN, target: 0 },
      ],
      exec: 'browse',
      gracefulRampDown: '30s',
    },
    spike: {
      executor: 'constant-vus',
      vus: SPIKE_VUS,
      duration: SPIKE_DURATION,
      startTime: SPIKE_START,
      exec: 'spike',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.02'],
    // Sanity gate: if authed reads aren't actually happening, the hot-path
    // rotation is broken or every VU is throttled — either way we want
    // the threshold to catch it loudly rather than passing trivially on
    // /up. Env-configurable because smoke runs can't reach the 5/s floor.
    ...(LOAD_EXERCISES_RATE_MIN > 0
      ? { 'http_reqs{endpoint:exercises_list}': [`rate>${LOAD_EXERCISES_RATE_MIN}`] }
      : {}),
  },
};

// Build the per-VU credential pool. k6 runs setup() once per test (NOT
// per VU); the return value is passed as the first arg to every exec
// function call across every VU.
export function setup() {
  const users = [{ email: 'qa@pushpull.local', password: QA_PASSWORD }];
  for (let i = 2; i <= LOAD_QA_USERS; i++) {
    const suffix = String(i).padStart(3, '0');
    users.push({ email: `qa-${suffix}@pushpull.local`, password: QA_PASSWORD });
  }
  return { users };
}

function jsonHeaders(xsrf) {
  const h = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Origin: ORIGIN,
    Referer: `${ORIGIN}/`,
  };
  if (xsrf) h['X-XSRF-TOKEN'] = xsrf;
  return h;
}

function getHeaders() {
  return {
    Accept: 'application/json',
    Origin: ORIGIN,
    Referer: `${ORIGIN}/`,
  };
}

function currentXsrf() {
  // Laravel writes XSRF-TOKEN URL-encoded; Sanctum compares the decoded
  // header value against the decoded cookie, so decode once here.
  const cookies = getJar().cookiesForURL(BASE_URL);
  const raw = cookies['XSRF-TOKEN'] && cookies['XSRF-TOKEN'][0];
  return raw ? decodeURIComponent(raw) : '';
}

// One-time login for this VU. Idempotent: subsequent iterations reuse
// the session cookie via the per-VU jar (see `vuJar` comment above),
// so we only pay the CSRF + login round-trip once.
function loginOnce(user) {
  const jar = getJar();
  const csrf = http.get(`${BASE_URL}/sanctum/csrf-cookie`, {
    headers: getHeaders(),
    tags: { name: 'csrf', endpoint: 'csrf' },
    jar,
  });
  const csrfOk = csrf.status === 204 || csrf.status === 200;
  csrfSuccess.add(csrfOk ? 1 : 0);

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

// Weighted hot-path rotation. Weights are per-iteration probabilities;
// tuned to rough real-usage estimates for the authed app (library views
// dominate, stats are occasional). Total = 100 so we can pick via a
// simple 0..99 draw.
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
  const page = 1 + Math.floor(Math.random() * 5); // 1..5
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

export function browse(data) {
  // 1. Pick credentials for this VU. 0-based modulo so VU 1 gets users[0]
  //    (the primary `qa-user`), VU 2 gets users[1], etc.
  const user = data.users[(exec.vu.idInTest - 1) % data.users.length];

  // 2. First iteration: stagger + log in. Subsequent iterations: retry
  //    login if still unauthenticated, otherwise skip straight to reads.
  //    Once authenticated, the cookie jar (per-VU, explicit) carries the
  //    session — no per-iteration login. Closes RT-07.
  if (!authenticated) {
    if (exec.vu.iterationInInstance === 0 && LOAD_LOGIN_STAGGER > 0) {
      // Space logins across VUs to stay under Laravel's 5/min per-IP
      // auth throttle. Without this, 50 parallel VUs login-stampede the
      // progressive throttle into reduced_3/banned for the whole run.
      sleep((exec.vu.idInTest - 1) * LOAD_LOGIN_STAGGER);
    }
    authenticated = loginOnce(user);
    if (!authenticated) {
      // Login returned non-200 (throttle, network, 5xx). Sleep a full
      // throttle window so the stock 5/min counter resets before our
      // next retry attempt on the following iteration.
      sleep(60);
      return;
    }
  }

  // 3. Health probe — cheap, confirms the stack still up between reads.
  const up = http.get(`${BASE_URL}/up`, {
    headers: getHeaders(),
    tags: { name: 'health', endpoint: 'health' },
    jar: getJar(),
  });
  check(up, { 'GET /up is 200': (r) => r.status === 200 });

  // 4. One authed hot-path read per iteration, weighted.
  const res = pickHotPath()();
  check(res, {
    'authed read is 2xx': (r) => r.status >= 200 && r.status < 300,
  });
  authedReads.add(1);

  // 5. Think time: 1-3s matches a user flipping between pages.
  sleep(1 + Math.random() * 2);
}

export function spike() {
  // Deliberately narrow — the spike scenario is about nginx burst /
  // FPM worker pool saturation, not authed coverage. Unauthed GET
  // /discover is the cheapest representative read.
  const res = http.get(`${BASE_URL}/discover?limit=20`, {
    headers: getHeaders(),
    tags: { name: 'spike_discover', endpoint: 'spike_discover' },
  });
  check(res, { 'spike GET /discover OK': (r) => r.status === 200 || r.status === 503 });
  sleep(1);
}
