# UI Polish — Phase 0 cascade re-verification

**Purpose:** Verify the 10 cascade-fixed findings from `documentation/audits/manual-testing/manual-testing-findings.md` (MT-06, 07, 12, 18, 27, 28, 30, 31, 32, 33) are actually clean post-`737b6a6` (paginated-envelope contract fix). **Read-only phase. Do NOT write code. Do NOT fix.** If a page still errors, file a fresh MT-NN entry instead.

**Source plan:** `documentation/plans/frontend/ui_polish.md` → Phase 0 (read it for context).

**Prerequisites:**

1. Dev stack running, all 4 containers healthy (`docker ps`).
2. `/etc/hosts` maps `push-pull.dev`, `api.push-pull.dev`, `www.push-pull.dev` → `127.0.0.1`.
3. Large corpus seeded (`make seed-large-corpus`).
4. Chromium trusts the dev mkcert cert (`mkcert -install` once per host).

**QA user:** `qa@pushpull.local` / `password`.

**Viewport:** Desktop 1440×900 for every checkpoint.

**Screenshot location:** `.claude/mcp/results/ui-polish/phase-0/`. Naming: `phase0_{page}_desktop.png`.

**Per-page pass criteria (all three must be true):**

1. Page renders its main content (not an error toast/state).
2. `browser_console_messages` contains **zero** entries matching `ApiShapeError` since navigation.
3. `browser_network_requests` shows the critical API calls for the page return **2xx** (listed per step below). 4xx/5xx on a critical endpoint is a fail.

**Fail handling:** If a page fails, DO NOT attempt a fix. Capture console + network evidence under `documentation/audits/manual-testing/bugs/<page>/phase0-YYYY-MM-DD.log`, note the finding in the return payload, and continue to the next page.

---

## Step 0 — Login

**URL:** `https://push-pull.dev/auth/login`

**Interaction:**

1. `browser_navigate` to login.
2. `browser_snapshot` → find email + password inputs.
3. `browser_type` email `qa@pushpull.local`, password `password`.
4. Submit (click Sign in button or press Enter).
5. Wait for redirect to `/dashboard` or similar `(app)` landing route (`browser_wait_for` for a known app-shell element).

**Pass criteria:** Login succeeds, AuthContext restores, no 401/422 on `POST /auth/login`.

---

## Step 1 — `/dashboard` (closes MT-06, MT-07)

**URL:** `https://push-pull.dev/dashboard`

**Critical API calls to check:** `GET /active-programs`, `GET /today`, any other dashboard fetches. All 2xx, no ApiShapeError.

**Screenshot:** `phase0_dashboard_desktop.png`.

---

## Step 2 — `/schedule` (closes MT-12)

**URL:** `https://push-pull.dev/schedule`

**Critical API calls:** `GET /active-programs`, calendar data fetches. All 2xx.

**Assertion:** Calendar grid renders. If user has seeded active programs, programmed days draw.

**Screenshot:** `phase0_schedule_desktop.png`.

---

## Step 3 — `/log` (closes MT-18)

**URL:** `https://push-pull.dev/log`

**Critical API calls:** calendar fetches, `GET /active-programs`, `GET /workouts`.

**Interaction:** click **Log Workout** button → dialog opens → workouts list populates inside the dialog. (Do NOT submit a log — read-only verification.)

**Assertion:** Dialog renders with populated workout picker. Close the dialog.

**Screenshot:** `phase0_log_desktop.png`, plus `phase0_log_dialog_desktop.png` with the dialog open.

---

## Step 4 — `/active-programs` (closes MT-27, MT-28)

**URL:** `https://push-pull.dev/active-programs`

**Critical API calls:** `GET /active-programs`, `GET /programs` (for the Activate dialog).

**Interaction:** click **Activate Program** → dialog lists seeded programs. Select one + confirm → `POST /active-programs` returns 201.

**Assertion:** List renders cards (or empty-state if corpus hasn't created active rows yet — that's fine). Activate dialog lists programs. POST creates a row successfully.

**Screenshot:** `phase0_active_programs_desktop.png`.

---

## Step 5 — `/library` tabs (closes MT-32, partial MT-33)

**URL:** `https://push-pull.dev/library/exercises` → `/library/bundles` → `/library/workouts` → `/library/programs`.

**Per tab:** Navigate, verify cards render (seeded 50+ rows per tab), no ApiShapeError in console, list fetches return 2xx.

**Screenshots:** `phase0_library_exercises_desktop.png`, `phase0_library_bundles_desktop.png`, `phase0_library_workouts_desktop.png`, `phase0_library_programs_desktop.png`.

---

## Step 6 — `/discover` and a repo deep-click (closes MT-30, rest of MT-33)

**URL:** `https://push-pull.dev/discover`

**Critical API calls:** `GET /discover`. Must return 2xx, envelope shape parses (no ApiShapeError).

**Interaction:** click into a result card → navigate to the repo detail page (e.g. `/users/<user>/workouts/<slug>`). Switch to Graph tab. Commit cards render (non-empty graph), no ApiShapeError on the commit list fetch (`GET /workouts/<user>/<slug>/commits` or similar).

**Screenshots:** `phase0_discover_desktop.png`, `phase0_discover_repo_graph_desktop.png`.

---

## Step 7 — `/workspace` (closes MT-31)

**URL:** `https://push-pull.dev/workspace`

**Assertion:** Page renders without console errors. Draft list (IDB-backed) renders or shows empty state.

**Screenshot:** `phase0_workspace_desktop.png`.

---

## Return payload — MANDATORY

Return a **per-step pass/fail table** plus an overall verdict. Shape:

```markdown
| Step | Page | Pass | ApiShapeError | Notes |
|------|------|------|----------------|-------|
| 1 | /dashboard | ✅ | none | cards render, /active-programs 200 |
| 2 | /schedule | ✅ | none | calendar renders |
...

**Overall:** all cascade findings verified clean / N failures.

**Screenshots saved:** <list of paths>.

**New findings (if any):** MT-NN+ — <title> — <severity> — <short description>.
```

Do NOT silently pass a step. If something looks off but doesn't strictly fail the criteria, flag it in Notes.
