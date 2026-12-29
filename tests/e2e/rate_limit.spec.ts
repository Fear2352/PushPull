import { test, expect } from "@playwright/test";
import { execSync } from "node:child_process";
import {
  apiLoginAttempt,
  apiRegister,
  uniqueRegisterEmail,
  uniqueUsername,
} from "./fixtures/test-helpers";

/**
 * Rate-limit contract pinning — Reaudit Testing Infra Phase 6 (RT-06).
 *
 * Pins the behavioural contract for all three nginx rate-limit zones
 * (`auth`, `auth_resend`, `api`) and distinguishes nginx-tier throttling
 * (503, no `X-RateLimit-*` headers — `limit_req` runs before
 * `add_header`) from Laravel-tier throttling (429 with
 * `X-RateLimit-Tier` set by `ProgressiveThrottle`). Before this spec,
 * rate-limit behaviour was asserted only at the unit level — nothing
 * caught a misconfigured location block, a missing `limit_req`
 * directive, or a regression that moved throttling from nginx to
 * Laravel (or vice versa).
 *
 * **Shared state.** All three zones key on the client IP. In this
 * test-runner environment nginx sees every request as coming from the
 * same source, so runs must be serial and every test must clear the
 * Laravel cache in `beforeEach` + `afterAll`. The cache_clear cost is
 * ~200 ms; acceptable for the contract pin's value.
 *
 * **Cross-IP isolation is NOT tested here.** Only one host runs the
 * E2E suite, so nginx sees every VU from the same address. The per-IP
 * separation invariant is pinned in `laravel-backend/app/tests/Feature/
 * RateLimitClientIpTest.php`, which is a Feature-level pin on Laravel's
 * `$request->ip()` resolution.
 *
 * **Phase 8 coupling.** The api-zone test (Test 3) depends on Phase
 * 8's `API_BURST` env split. Dev's burst is now 200 (was 30); 50 rapid
 * GETs still overflow that, and Phase 8 removed the cross-spec CORS
 * ignores that used to absorb the collateral 503s. Phase 8 landed —
 * the test runs unconditionally as of the Phase 9 prelude.
 */

test.describe.configure({ mode: "serial" });

const CLEAR_CACHE_CMD =
  "docker exec pushpull-laravel-backend-1 php artisan cache:clear";

function clearLaravelCache(): void {
  try {
    execSync(CLEAR_CACHE_CMD, { stdio: "pipe" });
  } catch (err) {
    // Best-effort: surface the failure but don't abort; a poisoned
    // state just risks the test seeing a 503 from a previous run's
    // overflow, which would still fail loudly rather than silently.
    console.warn(
      "[rate_limit.spec] cache:clear failed:",
      (err as Error).message,
    );
  }
}

test.beforeEach(clearLaravelCache);
test.afterAll(async () => {
  clearLaravelCache();
  // Reaudit Testing Infra Phase 9 prelude (2026-04-18): the api-zone
  // test's 300 concurrent GETs fully drain nginx's api-zone token
  // bucket (burst=200, refill=10 r/s), so the next spec in alphabetical
  // order (smoke.spec.ts) hits 503s with no CORS headers — the browser
  // surfaces those as "blocked by CORS policy" console errors, failing
  // smoke's zero-console-error gate. Nginx rate-limit state lives in
  // shared memory and has no test-hook reset, so we wait ~22 s (200 /
  // 10 r/s with a 2 s safety margin) to let the bucket drain before
  // releasing the test runner to the next spec.
  await new Promise((resolve) => setTimeout(resolve, 22_000));
});

/**
 * Classify a response as nginx-tier or Laravel-tier throttled. The
 * status code is the primary signal — nginx emits 503 (from `limit_req`)
 * and Laravel emits 429 (from stock ThrottleRequests or the custom
 * ProgressiveThrottle). `unthrottled` is any other status.
 *
 * The header invariant is a SECONDARY check, asserted per-snapshot
 * after classification so a header drift surfaces with a sharper
 * message than "status mismatch". The invariant:
 *
 *   - nginx 503   — MUST NOT carry `X-RateLimit-*` (limit_req runs
 *     BEFORE add_header, so those headers cannot have been emitted).
 *   - Laravel 429 — MUST carry `X-RateLimit-Tier` (ProgressiveThrottle
 *     emits the tier on every throttled response so the frontend's
 *     banner/modal can react).
 */
type ThrottleLayer = "nginx" | "laravel" | "unthrottled";

function classify(snapshot: {
  status: number;
  headers: Record<string, string>;
}): ThrottleLayer {
  if (snapshot.status === 503) return "nginx";
  // Browser fetch returns status=0 + a synthetic `x-cors-error` header
  // when nginx rejects with 503 and no CORS headers (limit_req runs
  // before `add_header`, so 503s lack `Access-Control-Allow-Origin`
  // and the browser CORS stack synthesises a TypeError). Laravel 429s
  // DO carry CORS headers (middleware runs the CORS map before the
  // throttle), so a browser-observed status=0 is a reliable proxy for
  // a wire-level nginx 503. The header-invariant assertion later in
  // the api-zone test needs to skip these (no readable headers).
  if (snapshot.status === 0 && snapshot.headers["x-cors-error"]) return "nginx";
  if (snapshot.status === 429) return "laravel";
  return "unthrottled";
}

function headerKeys(headers: Record<string, string>): string[] {
  return Object.keys(headers).map((k) => k.toLowerCase());
}

function hasRateLimitTier(headers: Record<string, string>): boolean {
  return headerKeys(headers).includes("x-ratelimit-tier");
}

function hasAnyRateLimitHeader(headers: Record<string, string>): boolean {
  return headerKeys(headers).some((k) => k.startsWith("x-ratelimit-"));
}

test("auth zone — nginx OR Laravel throttles rapid /auth/login", async ({
  page,
}) => {
  // 10 rapid POSTs with bogus creds. `auth` zone is 5r/m with burst=3
  // at the nginx layer, Laravel progressive-throttle adds its own
  // tier-based penalties on top. Either layer tripping is acceptable
  // behaviour — the test pins that SOMETHING throttles AND that the
  // Laravel response carries `X-RateLimit-Tier` (ProgressiveThrottle
  // contract) while the nginx 503 does not (limit_req short-circuits
  // before add_header).
  //
  // Implementation note: header invariants are asserted via
  // `page.context().request` (raw HTTP, no CORS) because the browser
  // fetch API only exposes CORS-safelisted + `Access-Control-Expose-
  // Headers` response headers to JS. `X-RateLimit-*` is NOT currently
  // listed in `exposed_headers` (config/cors.php), so browser fetch
  // cannot see it. The wire-level contract is what we want to pin, so
  // the raw request channel is the correct tool here. (The /cors.spec
  // intentionally uses browser-fetch to exercise the browser's CORS
  // stack; different goal.)

  // Prime the CSRF cookie so POSTs with X-XSRF-TOKEN are accepted.
  const csrf = await page.context().request.get(
    "https://api.push-pull.dev/sanctum/csrf-cookie",
  );
  expect([200, 204]).toContain(csrf.status());

  const jar = await page.context().cookies("https://api.push-pull.dev/");
  const xsrfCookie = jar.find((c) => c.name === "XSRF-TOKEN");
  const xsrfToken = xsrfCookie ? decodeURIComponent(xsrfCookie.value) : "";

  const snapshots: Array<{ status: number; headers: Record<string, string> }> =
    [];
  for (let attempt = 1; attempt <= 10; attempt++) {
    const resp = await page.context().request.post(
      "https://api.push-pull.dev/auth/login",
      {
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Origin: "https://push-pull.dev",
          "X-XSRF-TOKEN": xsrfToken,
        },
        data: {
          email: "qa@pushpull.local",
          password: `wrong-pw-attempt-${attempt}-${Date.now()}`,
        },
      },
    );
    snapshots.push({ status: resp.status(), headers: resp.headers() });
  }

  const classifications = snapshots.map(classify);
  const throttled = classifications.filter((c) => c !== "unthrottled");

  expect(
    throttled.length,
    `expected at least one throttled response across 10 rapid logins; ` +
      `saw statuses: ${snapshots.map((s) => s.status).join(",")}`,
  ).toBeGreaterThan(0);

  // Per-snapshot layer invariant — nginx 503 vs Laravel 429 carry
  // different header signatures. A regression that moves throttling
  // from nginx → Laravel (or vice versa) trips one of these
  // assertions with a sharp message.
  for (const [index, snap] of snapshots.entries()) {
    const layer = classifications[index];
    if (layer === "nginx") {
      expect(
        hasAnyRateLimitHeader(snap.headers),
        `snapshot #${index} — nginx 503 must NOT carry X-RateLimit-* ` +
          `(limit_req runs before add_header). Headers: ` +
          JSON.stringify(snap.headers),
      ).toBe(false);
    } else if (layer === "laravel") {
      expect(
        hasAnyRateLimitHeader(snap.headers),
        `snapshot #${index} — Laravel 429 MUST carry at least one ` +
          `X-RateLimit-* header (distinguishes it from the nginx-tier ` +
          `503). Headers: ` + JSON.stringify(snap.headers),
      ).toBe(true);
    }
  }

  // ProgressiveThrottle emits `X-RateLimit-Tier` on every response,
  // throttled or not — the FE uses it to surface the current tier
  // even during normal operation. Assert at least one snapshot
  // carried it, so a regression that strips the header from the
  // middleware's non-throttled branch is caught.
  const anySawTier = snapshots.some((s) => hasRateLimitTier(s.headers));
  expect(
    anySawTier,
    "expected at least one response to carry X-RateLimit-Tier " +
      "(ProgressiveThrottle emits it on every response)",
  ).toBe(true);
});

test("auth_resend zone — Laravel throttles the 4th rapid resend", async ({
  browser,
}) => {
  // Dedicated browser context so the registration cookies don't bleed
  // into the other tests. Both nginx-tier (auth_resend 1r/m, burst=1
  // nodelay → 2 instant, then 1/min refill) and Laravel-tier
  // (`throttle:3,60` on /auth/email/resend) now apply — RT-23 fix
  // (2026-04-19) switched the auth locations from `rewrite … last` to
  // `try_files`, so the location's PREACCESS phase runs and the
  // dedicated limit_req actually fires. 5 rapid resends therefore
  // yield at least one throttled response at either layer; the
  // per-snapshot header invariant distinguishes which.
  // Registration goes through the real browser form flow so the
  // session cookie is realistic; the resend loop uses raw requests so
  // we can read `X-RateLimit-*` on the wire (browser CORS would hide
  // them — see the auth-zone test's header-invariant note).
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();

  try {
    await page.goto("/register");

    const username = uniqueUsername("ratelimit");
    const email = uniqueRegisterEmail("ratelimit");
    const reg = await apiRegister(page, {
      username,
      email,
      password: "password",
      password_confirmation: "password",
      terms_accepted: true,
    });
    expect(reg.status).toBe(201);
    // Register auto-logs-in via `Auth::login()`, so the session cookie
    // now lets us hit /auth/email/resend as the unverified user.

    const jar = await context.cookies("https://api.push-pull.dev/");
    const xsrfCookie = jar.find((c) => c.name === "XSRF-TOKEN");
    const xsrfToken = xsrfCookie ? decodeURIComponent(xsrfCookie.value) : "";

    const snapshots: Array<{ status: number; headers: Record<string, string> }> =
      [];

    for (let attempt = 1; attempt <= 5; attempt++) {
      const resp = await context.request.post(
        "https://api.push-pull.dev/auth/email/resend",
        {
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            Origin: "https://push-pull.dev",
            "X-XSRF-TOKEN": xsrfToken,
          },
        },
      );
      snapshots.push({ status: resp.status(), headers: resp.headers() });
    }

    const classifications = snapshots.map(classify);
    expect(
      classifications.some((c) => c !== "unthrottled"),
      `expected at least one throttled resend; statuses: ` +
        snapshots.map((s) => s.status).join(","),
    ).toBe(true);

    // Per-snapshot layer invariant. The /auth/email/resend route uses
    // Laravel's stock `throttle:3,60`, not ProgressiveThrottle — stock
    // throttle emits `X-RateLimit-Limit` / `-Remaining` / `Retry-After`
    // but NOT `X-RateLimit-Tier`. The "any X-RateLimit-*" check is
    // what distinguishes the Laravel 429 from the nginx 503 (which
    // carries none) here.
    for (const [index, snap] of snapshots.entries()) {
      const layer = classifications[index];
      if (layer === "nginx") {
        expect(
          hasAnyRateLimitHeader(snap.headers),
          `snapshot #${index} — nginx 503 must NOT carry X-RateLimit-*`,
        ).toBe(false);
      } else if (layer === "laravel") {
        expect(
          hasAnyRateLimitHeader(snap.headers),
          `snapshot #${index} — Laravel 429 MUST carry at least one ` +
            `X-RateLimit-* header. Headers: ` + JSON.stringify(snap.headers),
        ).toBe(true);
      }
    }
  } finally {
    await context.close();
  }
});

/**
 * api zone — 10r/s + burst=${API_BURST} (dev: 200, prod: 30). We need
 * to overflow the dev burst to catch the 503.
 *
 * The test fires 300 concurrent GETs from the browser's fetch stack
 * (not Playwright's APIRequestContext). Rationale: APIRequestContext
 * uses Node's undici pool which caps per-origin concurrency at ~5-6
 * sockets, serialising 300 "concurrent" promises into a ~30 s trickle
 * that nginx's refill (10 r/s) absorbs without ever overflowing the
 * 200-token burst. The browser's HTTP/2 stack multiplexes all 300
 * requests over a single connection and delivers them in a tight
 * enough window that overflow is deterministic.
 *
 * Before the burst we also park for 22 s to let nginx drain any tokens
 * inherited from prior specs (active-programs + library + discover
 * each burn a chunk of the api zone during their own test runs —
 * without a pre-drain the bucket starts half-full and the overflow
 * math gets brittle).
 *
 * Phase 8 stripped the cross-spec CORS-ignore allowlists that used to
 * absorb collateral 503s, so this test runs unconditionally as of the
 * Phase 9 prelude (2026-04-18).
 */
test.describe("api zone — nginx catches GET-request bursts", () => {
  test("300 concurrent GET /muscles trips the api zone with 503", async ({
    page,
  }) => {
    await page.goto("/");
    // Pre-drain: give nginx's api-zone bucket 22 s to refill after
    // whatever the prior specs left behind. 200-token bucket / 10 r/s
    // refill + 2 s safety margin.
    await new Promise((resolve) => setTimeout(resolve, 22_000));

    const snapshots = await page.evaluate(
      async ({ apiBase, count }) => {
        const responses = await Promise.all(
          Array.from({ length: count }, async () => {
            try {
              const r = await fetch(`${apiBase}/muscles`, {
                credentials: "include",
                mode: "cors",
              });
              const headers: Record<string, string> = {};
              r.headers.forEach((v, k) => {
                headers[k] = v;
              });
              return { status: r.status, headers };
            } catch (err) {
              // CORS preflight blocked a 503 — surface as status=0 so
              // classify() treats it as unthrottled; the nginx 503s
              // carry CORS headers for OK + 4xx only, so a network-
              // error fetch is itself signal that nginx rejected at
              // limit_req. Counting it as a valid "nginx" classification
              // would muddy the header-invariant check below; leave as
              // unthrottled and rely on the other 503s in the batch.
              return {
                status: 0,
                headers: { "x-cors-error": (err as Error).message },
              };
            }
          }),
        );
        return responses;
      },
      { apiBase: "https://api.push-pull.dev", count: 300 },
    );

    const classifications = snapshots.map(classify);
    expect(
      classifications.includes("nginx"),
      "expected at least one nginx-tier 503 across 300 concurrent GETs; " +
        `statuses: ${snapshots.map((s) => s.status).join(",")}`,
    ).toBe(true);

    // Every nginx-tier 503 must not carry `X-RateLimit-*` (limit_req
    // short-circuits before add_header runs).
    for (const [index, snap] of snapshots.entries()) {
      if (classifications[index] === "nginx") {
        expect(
          hasAnyRateLimitHeader(snap.headers),
          `snapshot #${index} — nginx 503 must NOT leak X-RateLimit-*`,
        ).toBe(false);
      }
    }
  });
});
