# MCP Browser Testing — Master Instructions

**Scope:** How to run browser-based tests against the Push-Pull dev stack via the `@playwright/mcp` server registered in `/.mcp.json`. Read this document in full before spawning the `mcp-qa` agent or running manual MCP test passes.

**Who reads this:**
- The `mcp-qa` agent (loads this as its primary instruction source).
- The `/mcp` skill (surfaces a compact summary when triggered).
- Any session doing ad-hoc browser testing via MCP tools.

**Related documents:**
- `.claude/mcp/debugging_guide.md` — when something goes wrong.
- `.claude/mcp/tests/*.md` — individual instruction specs (one per test domain).
- `tests/e2e/*.spec.ts` — executable Playwright specs (the CI-gated counterpart).
- `documentation/architecture/testing_and_cicd.md` §3.1 — architectural rationale (MCP choice, headed default, Chromium-only).

---

## 1. Prerequisites

Before invoking any MCP browser tool, verify every item below. Fail fast — do not navigate if a prerequisite is missing.

1. **Dev stack is running and healthy.** `docker ps` shows 4 healthy containers: `pushpull-nginx-1`, `pushpull-laravel-backend-1`, `pushpull-react-frontend-1`, `pushpull-postgres-database-1`. If not, run `make dev-up` and wait for health.
2. **Host entries present.** `/etc/hosts` contains `127.0.0.1 push-pull.dev api.push-pull.dev www.push-pull.dev`. Without these, browser navigation fails with DNS resolution errors, not a clear "stack down" signal.
3. **Dev cert installed.** mkcert-signed cert at `setup-config/dev/certs/dev-push-pull.dev.crt` (gitignored — per-machine). `mkcert -install` puts the local CA into the system + NSS + Firefox trust stores, so Chromium accepts the cert without a warning. If the cert is missing or Chromium still complains, see §7.
4. **Large corpus seeded (for spec runs, not ad-hoc nav).** `make seed-large-corpus` creates the QA user, 500 exercises, bundles, workouts, programs, and workout-log data. Specs that depend on visible content will fail on a fresh DB.

If any prerequisite fails, **stop** and record the failure in the current session or audit entry. Do not navigate blindly.

---

## 2. Tool catalog (surface names from `@playwright/mcp`)

The Playwright MCP server exposes these tools. Names below match the `mcp__playwright__*` prefix used by Claude Code.

### Navigation
- `browser_navigate` — open a URL in the live browser.
- `browser_navigate_back` — browser back button.
- `browser_navigate_forward` — browser forward button.
- `browser_close` — close the current page (rarely needed; the server manages lifetime).

### Inspection
- `browser_snapshot` — accessibility tree of the current page (preferred over screenshots for assertions).
- `browser_take_screenshot` — PNG of the viewport or a specific element (use for visual review).
- `browser_console_messages` — console log buffer since page load.
- `browser_network_requests` — HTTP requests since page load with status codes.

### Interaction
- `browser_click` — click an element by ref (obtained from `browser_snapshot`).
- `browser_type` — type into an input.
- `browser_fill_form` — fill multiple form fields in one call.
- `browser_hover` — hover an element (surfaces tooltips).
- `browser_press_key` — keyboard key (`Enter`, `Tab`, `Escape`, etc.).
- `browser_drag` — drag-and-drop.
- `browser_select_option` — `<select>` value picker.
- `browser_evaluate` — run arbitrary JS in the page (use sparingly — prefer native tools).

### Lifecycle / control
- `browser_resize` — set the viewport size (see viewport presets in §5).
- `browser_wait_for` — wait for a text match, selector, or fixed delay.
- `browser_handle_dialog` — accept/dismiss `alert`/`confirm`/`prompt` dialogs.
- `browser_tabs` — open/select/close browser tabs.
- `browser_install` — install the Playwright browser (idempotent; no-op if already present).

### File I/O
- `browser_file_upload` — upload files to an `<input type="file">`.

**Preferred order when debugging an element:** `browser_snapshot` first (structured, machine-readable, cheap). `browser_take_screenshot` only when you need visual judgment. `browser_evaluate` last (breaks the accessibility-tree abstraction).

---

## 3. Execution protocol

Every test run follows this sequence:

1. **Navigate.** `browser_navigate` to the target URL. Wait for the page to finish loading (use `browser_wait_for` with a selector known to appear post-hydration, not an arbitrary timeout).
2. **Inspect.** `browser_snapshot` — check the accessibility tree matches expectations. This is your primary assertion source.
3. **Interact.** `browser_click`, `browser_type`, etc. Each interaction should be paired with an immediate assertion that the expected state change occurred (re-snapshot or wait for a known selector).
4. **Assert.** Verify text content, element visibility, network responses. Use `browser_network_requests` to check API calls. Use `browser_console_messages` to check for errors.
5. **Screenshot.** At every checkpoint — entry, mid-interaction, final state. Save to `.claude/mcp/results/` with the naming convention in §6.
6. **Clean up.** No explicit cleanup needed — the Playwright MCP server recycles state between runs. If a test mutated the dev DB (created an exercise, registered a user), note it in the test result.

**Golden rule:** never assert on a visual property (colour, layout) from the accessibility tree. Use the screenshot + human/Claude judgment for visual properties; use the tree for structural properties.

---

## 4. Assertion patterns

### Text content
```
snapshot = browser_snapshot()
# Inspect the tree; it contains role, name, and accessible text for every focusable / landmark element.
# Prefer matching on role + accessible name ("button named 'Sign in'") over raw text.
```

### Element visibility
An element shows up in the accessibility tree only if it is in the viewport and not `aria-hidden`. Its presence in `browser_snapshot` output is itself a visibility assertion. For explicit checks, use `browser_wait_for` with the element's selector.

### Network responses
```
requests = browser_network_requests()
# Filter by URL pattern. Check for:
#   - 5xx on any request → test fails
#   - expected 200 on a known-critical endpoint (e.g. /api/discover on the discover page)
#   - no unexpected 4xx (401/403 may be expected in auth tests; 404 usually isn't)
```

### Console errors
```
messages = browser_console_messages()
# Filter level == "error". Any entry is a test failure unless explicitly allow-listed
# (Next.js dev mode occasionally logs HMR chatter; strip with a regex pattern in the spec).
```

### Response shape
Do NOT assert on response shape from MCP — that is the Playwright executable spec's job (`tests/e2e/*.spec.ts`). MCP is for whole-page behaviour; executable specs are for structural API contracts.

---

## 5. Viewport presets

Every test MUST explicitly set its viewport before capturing a screenshot.

| Preset | Width × Height | When to use |
|---|---|---|
| Mobile | 375 × 812 | iPhone 14-ish. Test responsive breakpoints, hamburger menus, portrait reading. |
| Tablet | 768 × 1024 | iPad portrait. Test mid-range breakpoints. |
| Desktop | 1440 × 900 | Default modern laptop. Test full navigation, multi-column layouts. |

Set with `browser_resize`. Do NOT rely on the default viewport — it varies by MCP server version.

For responsive-specific tests, run the same assertions at all three viewports and note any that only fail at one.

---

## 6. Screenshot naming + storage

**Location:** all screenshots go to `.claude/mcp/results/`. That directory is gitignored except for `.gitkeep`.

**Naming:** `{spec}_{step}_{viewport}.png`
- `{spec}` — test name, e.g. `auth`, `discover`, `visual_qa`.
- `{step}` — test phase, e.g. `initial`, `after_login`, `search_results`, `error_state`.
- `{viewport}` — `mobile`, `tablet`, or `desktop`.

**Examples:**
- `auth_login_form_desktop.png`
- `discover_search_results_mobile.png`
- `visual_qa_hero_tablet.png`

Keep names short, use snake_case, never include spaces or timestamps (the filesystem mtime is the timestamp).

**Rotation:** old screenshots accumulate. The `mcp-qa` agent is responsible for overwriting the previous run's files (same name = same step, so overwriting is the default). Manual cleanup: `rm .claude/mcp/results/*.png` periodically.

---

## 7. URL patterns + cert handling

### Dev environment URLs

| Surface | URL |
|---|---|
| Marketing home | `https://push-pull.dev/` |
| Marketing features | `https://push-pull.dev/features` |
| Marketing pricing | `https://push-pull.dev/pricing` |
| Marketing about | `https://push-pull.dev/about` |
| Auth login | `https://push-pull.dev/auth/login` |
| Auth register | `https://push-pull.dev/auth/register` |
| Discover | `https://push-pull.dev/discover` |
| Library (logged in) | `https://push-pull.dev/library` |
| Stats (logged in) | `https://push-pull.dev/stats` |
| Exercise detail | `https://push-pull.dev/exercises/{slug}` |
| API root | `https://api.push-pull.dev/api/...` |

### Dev cert handling

Dev uses a **mkcert-signed** cert (`make dev-certs-generate` signs `dev-push-pull.dev.{crt,key}` with the per-user local CA for `push-pull.dev`, `api.push-pull.dev`, `www.push-pull.dev`). `mkcert -install` (one-time per host) registers that CA in the system + NSS + Firefox trust stores — Chromium accepts the cert with zero warnings on `.dev` (HSTS-preloaded, plain self-signed certs do NOT work).

**If MCP navigation fails on the cert:**
1. **Most likely: you haven't run the mkcert setup.** Fix once per host:
   ```
   sudo apt install -y mkcert libnss3-tools   # Ubuntu/Debian/Pop!_OS
   mkcert -install
   make dev-certs-generate
   ```
   Restart Chromium (kill every process, verify with `ps aux | grep chrome`) so it picks up the new CA.
2. **Fallback: `--ignore-https-errors` on the MCP server.** Edit `.mcp.json` to add the arg. Use sparingly — silences every TLS problem, including real ones.
3. **CI-only fallback: Playwright's `ignoreHTTPSErrors: true` in `playwright.config.ts`** (already set). The `mcp-qa` agent runs outside Playwright's config, so this does not apply to MCP tool calls.

Production uses the Cloudflare Origin CA cert (15-year validity, trusted by Cloudflare edge); the fallbacks above are dev-only.

---

## 8. Checklist before spawning the `mcp-qa` agent

- [ ] Is there an instruction spec in `.claude/mcp/tests/<name>.md`? If no, write one first — do not ad-hoc.
- [ ] Does the spec list every checkpoint, viewport, and screenshot target?
- [ ] Are the prerequisites in §1 met (dev stack healthy, corpus seeded, certs accepted)?
- [ ] Is there a matching executable spec in `tests/e2e/<name>.spec.ts` for anything that should gate CI? (Visual-judgment items may live MCP-only.)
- [ ] Is this a regression gate (use CI / `npx playwright test`) or an exploratory check (use MCP)?

If any answer is unclear, pause and resolve before spawning the agent — retrying after a wrong start wastes more context than a careful start.

---

## 9. When this document needs updating

Update when any of the following change:
- The Playwright MCP tool surface (new tools, renamed tools, removed tools).
- The viewport matrix (new breakpoint added to the frontend design).
- The URL map (new routes, renamed routes).
- The cert or DNS handling (prod TLS model shift).
- The screenshot naming convention (breaking change only — don't churn for fashion).

Any change here that would contradict `documentation/architecture/testing_and_cicd.md` §3 must first be proposed as a change to that architecture doc. This instructions file is the implementation reference; the architecture doc is canonical.
