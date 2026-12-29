import { test, expect } from "@playwright/test";

/**
 * CORS + www redirect E2E suite — Reaudit Testing Infra Phase 5 (RT-04, RT-05).
 *
 * These tests cover contracts no unit/feature test can reach because
 * they depend on the real nginx config, the browser's CORS stack, and
 * the full proxy chain:
 *
 *   1. The `www.push-pull.dev` redirect-only vhost at the frontend
 *      nginx layer (react-frontend.conf.template §§ 67-71 + 73-86).
 *      HTTP and HTTPS requests to `www.*` must 301 to the bare
 *      domain.
 *   2. The `cors-map.conf.template` 403 at the API nginx layer for any
 *      Origin not in the allow-list. A request with an evil Origin
 *      must be blocked BEFORE Laravel is invoked — the response must
 *      carry no CORS headers at all (the `if ($cors_origin_invalid)
 *      { return 403; }` short-circuits before `add_header` can run).
 *   3. The Laravel CORS middleware emitting the canonical origin for
 *      a legitimate request. The browser compares it against the
 *      request Origin and allows the response through.
 *
 * CorsHttpTest.php covers the Laravel middleware in isolation; only
 * this spec exercises the nginx tier in front of it. Both are needed
 * because the two layers enforce CORS independently (defense-in-depth
 * per `.claude/memory/reference_infrastructure_invariants.md`).
 *
 * Uses `page.evaluate(fetch())` so every request goes through the
 * browser's CORS stack + cookie jar. Playwright's `APIRequestContext`
 * bypasses CORS entirely, so it is NOT used here.
 */

const API_ORIGIN = "https://api.push-pull.dev";
const FE_HOST = "push-pull.dev";
const CANONICAL_ORIGIN = `https://${FE_HOST}`;

test.describe.configure({ mode: "parallel" });

test("HTTP www → HTTPS bare redirect", async ({ page }) => {
  // Chromium follows 301s transparently for document navigations, so
  // this pins the final URL after the redirect chain resolves.
  const response = await page.goto(`http://www.${FE_HOST}/dashboard`);

  expect(response).not.toBeNull();
  // The final navigated URL must have dropped the `www.` prefix and
  // switched to HTTPS. Path + query are preserved.
  expect(page.url()).toMatch(new RegExp(`^https://${FE_HOST.replace(/\./g, "\\.")}/`));
  expect(page.url()).toContain("/dashboard");
});

test("HTTPS www → HTTPS bare redirect", async ({ page }) => {
  const response = await page.goto(`https://www.${FE_HOST}/`);

  expect(response).not.toBeNull();
  expect(page.url()).toMatch(new RegExp(`^https://${FE_HOST.replace(/\./g, "\\.")}/`));
});

test("API accepts canonical origin (browser CORS stack)", async ({ page }) => {
  // Navigate to the frontend origin first so the page has a real URL —
  // some browsers suppress cross-origin fetches from about:blank.
  await page.goto("/");

  // Two-step verification:
  //   (a) a browser-level fetch that would throw / return status 0 if
  //       CORS blocked it. A 200 here proves the browser's CORS check
  //       passed, which in turn proves the server emitted a matching
  //       Access-Control-Allow-Origin. (Per Fetch spec, ACAO is a CORS
  //       *protocol* header — the browser consumes it internally and
  //       does NOT expose it to `response.headers.get()`.)
  //   (b) a context.request call with an explicit Origin header, which
  //       skips CORS and lets us assert the raw response header. Both
  //       reinforcements are cheap; keep both so a future regression
  //       (ACAO missing / misconfigured) fails loudly.
  const browserFetch = await page.evaluate(async ({ api }) => {
    try {
      const resp = await fetch(`${api}/up`, { credentials: "include" });
      return { status: resp.status, error: null as string | null };
    } catch (err) {
      return { status: 0, error: String(err) };
    }
  }, { api: API_ORIGIN });

  expect(browserFetch.error).toBeNull();
  expect(browserFetch.status).toBe(200);

  const raw = await page.context().request.get(`${API_ORIGIN}/up`, {
    headers: { Origin: CANONICAL_ORIGIN },
  });
  expect(raw.status()).toBe(200);
  expect(raw.headers()["access-control-allow-origin"]).toBe(CANONICAL_ORIGIN);
  expect(raw.headers()["access-control-allow-credentials"]).toBe("true");
});

test("API nginx blocks evil Origin with 403 (no CORS headers)", async ({ page }) => {
  // The frontend page is at push-pull.dev; fetch() inside page.evaluate
  // sends `Origin: https://push-pull.dev` automatically. To test the
  // evil-origin path, we have to override Origin manually — but
  // browsers disallow setting the Origin header from `fetch()`. So we
  // exercise the nginx layer via a request WITHOUT passing `Origin` as
  // a forbidden header and instead send a mode-control check:
  //
  //   - fetch(..., { mode: "no-cors" }) sends the real Origin but the
  //     response body + status are opaque.
  //   - A separate curl-style check would need Node — Playwright's
  //     APIRequestContext skips CORS, which is what we DON'T want here.
  //
  // Instead, we assert the nginx 403 via `waitForResponse` while
  // navigating the *page* to the API URL with an evil-origin-like
  // scenario. That isn't quite possible inside a browser — so we
  // instead use `page.context().request` (APIRequestContext) just for
  // this one check. Note: APIRequestContext does NOT run CORS, but
  // nginx's `cors-map` does not care what runs CORS — it inspects the
  // request's `Origin` header unconditionally. So we can send an
  // explicit `Origin: https://evil.com` header and assert the 403.
  //
  // The CORS map also requires `$http_origin` to be set; a request
  // without `Origin` is allowed through (server-to-server use case).
  // We explicitly send the header to exercise the blocking path.
  await page.goto("/");

  const response = await page.context().request.get(`${API_ORIGIN}/up`, {
    headers: { Origin: "https://evil.com" },
  });

  expect(response.status()).toBe(403);
  // nginx short-circuits with `return 403` BEFORE any `add_header`
  // directive runs — the response must carry no CORS headers.
  expect(response.headers()["access-control-allow-origin"]).toBeUndefined();
});
