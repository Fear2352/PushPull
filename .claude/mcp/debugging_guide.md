# MCP Browser Testing — Debugging Guide

**Scope:** What to do when an MCP browser test fails or behaves unexpectedly. Read `.claude/mcp/instructions.md` first for the healthy-path protocol — this document is the failure-path complement.

**When to reach for this file:**
- `browser_navigate` times out or returns a cert error.
- `browser_snapshot` shows an unexpected tree (missing element, stale content, wrong role).
- A test passed locally but fails in CI (or vice versa).
- Console or network errors appear that you don't immediately recognise.

---

## 1. "Page won't load"

Symptom: `browser_navigate` hangs, times out, or returns a network error.

### Diagnose in this order

1. **Is the dev stack up?**
   ```
   docker ps --format '{{.Names}}: {{.Status}}'
   ```
   All four containers (`pushpull-nginx-1`, `pushpull-laravel-backend-1`, `pushpull-react-frontend-1`, `pushpull-postgres-database-1`) must be `healthy`. If any is `starting` or `unhealthy`, wait or restart. If stopped, `make dev-up`.

2. **Can the host reach the domain?**
   ```
   getent hosts push-pull.dev api.push-pull.dev
   ```
   Both must resolve to `127.0.0.1`. If not, the host entries are missing. Add:
   ```
   127.0.0.1 push-pull.dev api.push-pull.dev www.push-pull.dev
   ```
   to `/etc/hosts` (requires sudo).

3. **Does plain curl work?**
   ```
   curl -kI https://push-pull.dev/
   ```
   Expect `HTTP/2 200` (or the Next.js redirect). If this hangs, nginx isn't listening. Check `docker logs pushpull-nginx-1`.

4. **Is the cert the problem?** Look for `NET::ERR_CERT_AUTHORITY_INVALID` or `SSL_ERROR_*`. If yes, see §2 below.

5. **Is Chromium healthy?**
   ```
   npx playwright install chromium
   ```
   (idempotent — reruns only if missing or corrupted).

### Fix

If steps 1–4 all pass, the MCP server itself is likely stuck. In Claude Code, restart the MCP connection (close and reopen the session; `.mcp.json` is re-read on start).

---

## 2. "Cert rejected"

Symptom: Browser refuses to render the page; tree shows `NET::ERR_CERT_AUTHORITY_INVALID` or an "Advanced → Proceed" warning.

### Fix options (preferred order)

1. **One-off accept.** In the headed browser window, click `Advanced → Proceed to push-pull.dev (unsafe)`. The Playwright MCP server reuses browser context across calls in the same session — one accept usually sticks.

2. **Add `--ignore-https-errors` to `.mcp.json`.** Edit `/.mcp.json` and append the flag to the `args` array:
   ```
   "args": ["@playwright/mcp@latest", "--browser", "chromium", "--ignore-https-errors"]
   ```
   Restart Claude Code (or reload the MCP server). Document the choice in the relevant phase audit entry — this disables a real security check; only acceptable in dev.

3. **Regenerate the cert.** If the cert is missing, expired, or lacks the right SAN:
   ```
   make dev-certs-generate
   make dev-up  # reloads nginx with the new cert
   ```

Never disable cert checking in production or in CI workflows that exercise prod URLs.

---

## 3. "Element not found"

Symptom: `browser_click` / `browser_type` fails with "no element matching {ref}".

### Diagnose

1. **Re-snapshot.** `browser_snapshot` AFTER the navigation or interaction that should have produced the element. Stale refs from an earlier snapshot become invalid after DOM updates.

2. **Check the element exists at all.** Look in the snapshot tree for the role + name you expected. If absent:
   - Maybe the page is still loading. `browser_wait_for` on a known-stable selector first.
   - Maybe the element is behind a conditional (e.g. `isLoggedIn` state). Verify the auth state via `browser_evaluate(() => document.cookie)` or by checking for the nav user menu.
   - Maybe it's in a shadow DOM or iframe. Playwright handles both but the accessibility-tree snapshot may need a specific frame selector.

3. **Check the selector quality.** Prefer role + name over text content over CSS selectors. `role="button" name="Sign in"` is stable; `.btn-primary:nth-child(2)` is brittle.

### Fix

Update the spec to re-snapshot at the right moment. If the element reliably doesn't appear, the underlying feature is broken — file a finding in the audit entry, do not hide it.

---

## 4. "Unexpected network error"

Symptom: `browser_network_requests` shows a 5xx, CORS rejection, or unexpected 4xx.

### Diagnose

1. **Status 5xx:** The backend errored. Read `docker logs pushpull-laravel-backend-1 --tail 100`. Look for the matching request timestamp. Common causes:
   - Seeder not run (QA user missing) → "user not found" 500s from auth endpoints.
   - DB migrations drift → 500s on any route that touches a new column.
   - Rate limit exhausted → usually 429 but sometimes 500 if the limiter itself errors.

2. **Status 4xx:**
   - `401` on a protected route means auth cookie is missing. Check `browser_evaluate(() => document.cookie)` for `laravel_session` + `XSRF-TOKEN`.
   - `403` means authenticated but lacking permission. Usually a test-setup bug — the QA user should own the resources it accesses.
   - `419` = CSRF mismatch. Laravel Sanctum rejects the request. Re-fetch `/sanctum/csrf-cookie` before the state-changing call.
   - `429` = rate limit. Either wait (see Feature 05 progressive penalty) or switch to a new browser context.

3. **CORS rejection:** Shows in the browser console as `blocked by CORS policy: ...`. Typically means the Laravel `SANCTUM_STATEFUL_DOMAINS` / `CORS_ALLOWED_ORIGINS` env doesn't include the origin the browser sent. After the Phase B Phase 0 domain rework this should be correct for `push-pull.dev`; if you hit CORS, grep `setup-config/dev/env/` for a stale `pushpull.com`.

### Fix

Per root cause. Do not swallow network errors — every 5xx is a real bug or a misconfigured prerequisite.

---

## 5. "Console error"

Symptom: `browser_console_messages` contains an `error` level entry, so the test fails.

### Triage

| Source | Action |
|---|---|
| React error boundary ("Uncaught: ...") | Real bug. Capture screenshot, file finding, do not allow-list. |
| Next.js HMR noise in dev (`[HMR] connected`, preload warnings) | Allow-list with a regex in the spec's console filter. |
| Zod `ApiShapeError` (distinct toast message) | Real bug — backend response doesn't match `lib/types/*Schema.ts`. Reaudit 1 pattern; see `reference_zod_runtime_validation.md`. |
| Third-party script (analytics, Cloudflare) | Allow-list only if the script is expected to be noisy in dev. |

The allow-list lives in the spec, not here. Example (in a Playwright spec):
```typescript
// tests/e2e/fixtures/test-helpers.ts
expectNoConsoleErrors(page, {
  ignorePatterns: [/\[HMR\]/, /Download the React DevTools/],
});
```

---

## 6. "Visual regression"

Symptom: Page renders but something looks wrong — layout shifted, colour off, text overflowing.

### Diagnose

1. **Capture at every viewport.** Mobile / tablet / desktop. Compare screenshots side-by-side; regressions often only show at one breakpoint.

2. **Toggle light vs dark mode** if the site supports it. Use `browser_evaluate(() => document.documentElement.classList.toggle('dark'))` or the site's theme switcher.

3. **Check the accessibility tree** for structural shifts that would cause the layout change. A wrapping `<div>` moved up the tree can reflow the entire page.

4. **Compare against the canonical design.** `.claude/memory/reference_design_language.md` names the `(marketing)` route group as the source of truth for the Push-Pull aesthetic.

### Fix

Visual regressions are judgment items — record screenshots, narrate the observation, file a finding in the audit entry. Do NOT attempt pixel-perfect screenshot diffing — font rendering + anti-aliasing make it flaky.

---

## 7. "Flaky test"

Symptom: Passes some runs, fails others, no code change between runs.

### Common causes + fixes

| Cause | Fix |
|---|---|
| Arbitrary `browser_wait_for` timeout | Replace with a selector-based wait (`browser_wait_for(selector)`) or a network-response wait. |
| Shared DB state across tests | Each test seeds its own data with unique suffixes (timestamp, UUID). |
| Rate-limit poisoning from the previous test | Use a fresh browser context for the offending test. |
| Infinite-scroll timing (virtualised lists) | Wait for the specific API call, not for cards to "appear". |
| Search debounce (400ms on discover input) | After `browser_type`, wait for the debounced request to complete. |

If the test is flaky and the cause isn't obvious, mark it as quarantined in the spec comment, file the flake in the audit, and fix before the next Phase ships — do not leave quarantined tests to rot.

---

## 8. "MCP server won't start"

Symptom: Claude Code does not show `playwright` in the MCP tool list, or the server exits immediately.

### Fix

1. **Verify `.mcp.json` syntax.**
   ```
   python3 -c "import json; json.load(open('.mcp.json'))"
   ```
   Must exit 0. Any parse error stops MCP discovery.

2. **Check `npx @playwright/mcp@latest` runs standalone.**
   ```
   npx @playwright/mcp@latest --browser chromium
   ```
   (Headed is the default. Add `--headless` only for CI.)
   If this fails, Playwright is not installed or the `@playwright/mcp` package is unavailable on npm. Reinstall: `cd tests/e2e && npm install`, then `npx playwright install chromium`.

3. **Check Claude Code's MCP logs.** (Settings → MCP servers → `playwright` → "View logs" in the UI, or `claude mcp status` from CLI.)

4. **Reload the window.** After editing `.mcp.json`, Claude Code must re-read the file. Close and reopen the session.

---

## 9. Escalation

If none of the above resolve the issue:

1. Capture a fresh `browser_snapshot`, screenshot, `browser_console_messages`, and `browser_network_requests` — attach all four to the audit entry as reproduction artifacts.
2. File a finding in the current phase's audit entry with severity, description, reproduction steps, and the artifact paths.
3. Do not mark the phase complete with an unresolved MCP failure. Either fix the cause, document an intentional skip (rare — only for known Playwright bugs with an upstream tracker), or roll the phase back to `in_progress` until resolved.
