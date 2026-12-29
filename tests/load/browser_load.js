// Push-Pull k6 browser-based load test.
//
// Two browser scenarios + one API noise scenario run in parallel (default
// VU counts — all three are env-overridable via BROWSER_VUS /
// BROWSER_AUTHED_VUS / PROTOCOL_VUS):
//   - browser_ui         (20 VUs): unauth discover navigation + search + scroll
//   - browser_ui_authed  (10 VUs): authed dashboard → library → stats → log walk
//   - api_background     (20 VUs): protocol-only noise on /up + /discover
//                                   (paced per-iteration so the noise stays
//                                    under the nginx api-zone ceiling)
//
// Both browser scenarios run through Chromium; the authed VUs log in
// via protocol (k6/http), extract the Sanctum session cookies, inject
// them into the browser context, then navigate the authed hot paths.
// This mirrors how a real user's browser carries the session set by
// `/auth/login` into every subsequent navigation.
//
// Requirements:
//   - k6 v0.46+ (browser module built in; confirmed on v1.7).
//   - Chromium or Chrome on PATH; the Makefile target resolves this
//     to K6_BROWSER_EXECUTABLE_PATH before starting k6.
//   - Seeded QA users: `N=<BROWSER_AUTHED_VUS> make seed-large-corpus`
//     before running with the authed scenario (each VU needs its own
//     QA user to keep the auth throttle at bay).
//
// Run:
//   make load-test-browser
//   BROWSER_DURATION=1m make load-test-browser   # smoke validation
//
// Plan reference: documentation/plans/reaudits/reaudit_testing_infra_implementation.md § Phase 14.4.
// Closes RT-08 (browser_load.js never logs in — zero load coverage of
// the authed hot paths that are 80% of real user traffic).

import { browser } from 'k6/browser';
import { check, sleep } from 'k6';
import http from 'k6/http';
import exec from 'k6/execution';
import { Counter } from 'k6/metrics';

const ORIGIN = __ENV.ORIGIN || 'https://push-pull.dev';
const BASE_URL = __ENV.BASE_URL || 'https://api.push-pull.dev';
const QA_PASSWORD = __ENV.QA_PASSWORD || 'password';
const DURATION = __ENV.BROWSER_DURATION || '5m';
const BROWSER_VUS = Number(__ENV.BROWSER_VUS || 20);
const BROWSER_AUTHED_VUS = Number(__ENV.BROWSER_AUTHED_VUS || 10);
const PROTOCOL_VUS = Number(__ENV.PROTOCOL_VUS || 20);
const BROWSER_QA_USERS = Number(__ENV.BROWSER_QA_USERS || BROWSER_AUTHED_VUS);

const authedPageRenders = new Counter('authed_page_renders');

export const options = {
  insecureSkipTLSVerify: true,
  scenarios: {
    browser_ui: {
      executor: 'constant-vus',
      exec: 'uiNavigate',
      vus: BROWSER_VUS,
      duration: DURATION,
      options: { browser: { type: 'chromium' } },
    },
    browser_ui_authed: {
      executor: 'constant-vus',
      exec: 'uiNavigateAuthed',
      vus: BROWSER_AUTHED_VUS,
      duration: DURATION,
      options: { browser: { type: 'chromium' } },
    },
    api_background: {
      executor: 'constant-vus',
      exec: 'apiNoise',
      vus: PROTOCOL_VUS,
      duration: DURATION,
    },
  },
  thresholds: {
    // Discover (unauth) — lean page, tight LCP budget.
    'browser_web_vital_lcp{scenario:browser_ui}': ['p(95)<3000'],
    // Authed pages are API-heavy (dashboard calls /active-programs +
    // /recent-logs, library calls /exercises + /workouts + /programs,
    // stats calls /stats/muscle-volume, log calls /workout-logs). LCP
    // budget is looser to match real render cost. Tighten post-launch
    // once the first baseline run documents actual p(95).
    'browser_web_vital_lcp{scenario:browser_ui_authed}': ['p(95)<3500'],
    // Scenario-scoped to the browser pools — the browser VUs are the
    // UX-correctness signal. The aggregate `checks` rate also includes
    // `api_background` (apiNoise), which intentionally rides the nginx
    // api-zone rate-limit ceiling; folding its 503s into the same bar
    // hides real browser-side regressions.
    'checks{scenario:browser_ui}': ['rate>0.95'],
    'checks{scenario:browser_ui_authed}': ['rate>0.95'],
  },
};

export async function uiNavigate() {
  const page = await browser.newPage({
    ignoreHTTPSErrors: true,
    viewport: { width: 1280, height: 800 },
  });

  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  try {
    // 1. Discover landing: cards must render.
    await page.goto(`${ORIGIN}/discover`, { waitUntil: 'networkidle', timeout: 15000 });
    const discoverCards = await page.locator('.discover-card, article[data-discover-card]').count();
    check(null, {
      'discover cards rendered': () => discoverCards > 0,
      'discover console error-free': () => consoleErrors.length === 0,
    });

    // 2. Search — the results must settle within 3s of the keystroke.
    const searchInput = page.locator(
      'input[type="search"], input[placeholder*="Search" i], input[name="q"]',
    ).first();
    const searchStart = Date.now();
    await searchInput.fill('bench');
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    const searchElapsed = Date.now() - searchStart;
    check(null, { 'search settled in <3s': () => searchElapsed < 3000 });

    // 3. Scroll to trigger the infinite-scroll sentinel.
    await page.evaluate(() => window.scrollBy(0, document.body.scrollHeight));
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  } finally {
    await page.close();
  }
}

// Authed walk: login via protocol, inject Sanctum cookies into the
// browser context, then navigate the four authed hot paths in order.
// Each page is gated by its `<h1>` showing up within the timeout — if
// it doesn't, the page failed to hydrate (session dropped, API 401, or
// hydration error) and the check fails loudly.
export async function uiNavigateAuthed() {
  const vu = exec.vu.idInTest;
  const userIdx = (vu - 1) % BROWSER_QA_USERS;
  const user =
    userIdx === 0
      ? { email: 'qa@pushpull.local', password: QA_PASSWORD }
      : {
          email: `qa-${String(userIdx + 1).padStart(3, '0')}@pushpull.local`,
          password: QA_PASSWORD,
        };

  // Protocol login → capture cookies → inject. http's cookie jar is
  // separate from the browser context, so we bridge manually. The
  // Set-Cookie attributes (domain=.push-pull.dev, path=/, secure,
  // httpOnly for pushpull-session, sameSite=Lax) come from Laravel's
  // session config and are stable — we can reconstruct them here
  // rather than parsing raw headers.
  const jar = http.cookieJar();
  http.get(`${BASE_URL}/sanctum/csrf-cookie`, {
    headers: {
      Accept: 'application/json',
      Origin: ORIGIN,
      Referer: `${ORIGIN}/`,
    },
    jar,
  });
  const xsrfRaw = jar.cookiesForURL(BASE_URL)['XSRF-TOKEN']?.[0];
  const xsrf = xsrfRaw ? decodeURIComponent(xsrfRaw) : '';
  const login = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({ email: user.email, password: user.password }),
    {
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Origin: ORIGIN,
        Referer: `${ORIGIN}/`,
        'X-XSRF-TOKEN': xsrf,
      },
      jar,
    },
  );
  if (login.status !== 200) {
    // Throttled or bad creds — skip this iteration's browser work.
    // Counter metrics will surface the degradation.
    check(null, { 'authed login ok': () => false });
    sleep(15);
    return;
  }

  const jarCookies = jar.cookiesForURL(BASE_URL);
  const cookiesToInject = Object.entries(jarCookies).map(([name, values]) => ({
    name,
    value: values[0],
    domain: '.push-pull.dev',
    path: '/',
    secure: true,
    httpOnly: name !== 'XSRF-TOKEN',
    sameSite: 'Lax',
  }));

  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 1280, height: 800 },
  });
  await context.addCookies(cookiesToInject);
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  try {
    // Walk the four core authed pages. Each must render its `<h1>` —
    // the single strongest signal the page hydrated and the API
    // responses came back authed.
    const authedPages = [
      { path: '/dashboard', h1Match: /dashboard|welcome|today/i },
      { path: '/library', h1Match: /library|your library|your exercises/i },
      { path: '/stats', h1Match: /stats|statistics/i },
      { path: '/log', h1Match: /log|workout log/i },
    ];

    for (const { path, h1Match } of authedPages) {
      await page.goto(`${ORIGIN}${path}`, {
        waitUntil: 'networkidle',
        timeout: 20000,
      });
      const h1Text = await page.locator('h1').first().textContent().catch(() => '');
      const ok = h1Match.test(h1Text || '');
      check(null, {
        [`${path} h1 rendered`]: () => ok,
      });
      if (ok) authedPageRenders.add(1);
    }

    check(null, {
      'authed walk console error-free': () => consoleErrors.length === 0,
    });
  } finally {
    await page.close();
    await context.close();
  }
}

export function apiNoise() {
  // Lightweight protocol-only noise so the backend sees realistic mixed
  // load while the browser VUs assert frontend invariants. Deliberately
  // NO login here — the authed browser VUs already exercise the login
  // path; stacking another VU pool on top would trip the 5/min per-IP
  // auth throttle and mask real signal.
  const up = http.get(`${BASE_URL}/up`, { tags: { name: 'noise_up' } });
  check(up, { 'noise /up 200': (r) => r.status === 200 });
  const discover = http.get(`${BASE_URL}/discover?limit=20`, {
    headers: { Accept: 'application/json', Origin: ORIGIN, Referer: `${ORIGIN}/` },
    tags: { name: 'noise_discover' },
  });
  check(discover, { 'noise /discover 200': (r) => r.status === 200 });
  // Pace the noise so a 20-VU scenario stays under the nginx api-zone
  // ceiling (10r/s + burst). Without a sleep each VU iterates as fast
  // as k6 can dispatch → saturates the limiter and the `checks` rate
  // collapses. 0.5–2.5s jitter gives ~10r/s aggregate at 20 VUs.
  sleep(0.5 + Math.random() * 2);
}
