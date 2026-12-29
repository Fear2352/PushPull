# Visual QA — OBS-1 checklist (Push-Pull)

**Purpose:** Human / `mcp-qa` agent instruction spec that walks the 7-item visual
QA checklist carried over from Reaudit Features 01-09 (OBS-1). The structural
assertions are automated in `tests/e2e/visual-qa.spec.ts`. The items below add
the *visual judgment* pass — colours, transitions, tooltip placement, animation
smoothness — that cannot be asserted programmatically without brittle
pixel-diff.

**Prerequisites:**

1. Dev stack running (`make dev-up`, all 4 containers healthy).
2. Large corpus seeded (`make seed-large-corpus`). Creates `qa@pushpull.local`
   (password `password`) with 500 exercises / 50 bundles / 50 workouts /
   50 programs / 60 workout logs covering all 16 muscle groups.
3. `/etc/hosts` maps `push-pull.dev`, `api.push-pull.dev`, `www.push-pull.dev`
   to `127.0.0.1` — **OR** launch Chromium with
   `--host-resolver-rules="MAP push-pull.dev 127.0.0.1, MAP api.push-pull.dev 127.0.0.1, MAP www.push-pull.dev 127.0.0.1"`
   (the Playwright config does this automatically).
4. Browser configured to trust the dev self-signed cert (Chromium's
   `--ignore-certificate-errors` or Playwright's `ignoreHTTPSErrors: true`).

**QA user credentials:** `qa@pushpull.local` / `password`
(override with `QA_USER_PASSWORD`).

**Viewport presets (referenced below):**

- Mobile: **375 × 812** (iPhone 13)
- Tablet: **768 × 1024** (iPad)
- Desktop: **1440 × 900** (the Playwright default `Desktop Chrome`)
- Mobile breakpoint cutoff: **<640 px** (top-bar popover hides below this)

**Screenshot naming:** `visual_qa_{step}_{viewport}.png` saved to
`.claude/mcp/results/`. Take before/after pairs when interaction changes the
view (picker closed → open, empty input → typed query).

**Pass / fail logging:** append to a running `pass/fail` note for each step.
On fail, write a short finding block to `documentation/audits/infrastructure.md`
under a new "Visual QA pass — YYYY-MM-DD" entry **instead of** silently
dropping the failure — the instruction spec's whole point is to surface the
judgment-dependent regressions.

---

## Step 1 — Block-type picker chip at 375 px

**URL:** `https://push-pull.dev/library/workouts/new` (login required)

**Viewport:** 375 × 812 (mobile)

**Interaction:**

1. Log in as the QA user.
2. Navigate to the "New Workout" page.
3. Fill the required metadata (name, description, visibility) so the form is
   in a submittable state.
4. Click **"Add block"** — a new block row appears with a block-type chip
   showing `Straight Set` (or the backend's default).
5. Click the chip (trigger has class `block-builder-type-chip`). A Radix
   popover with `role="listbox"` opens listing every block type.
6. Scroll the listbox and find **"Mechanical drop set"** — the longest label
   in the 20-type lookup.

**What pass looks like (judgment):**

- The chip's *closed* state at 375 px shows the current label (`Straight Set`
  by default) without overflowing the block-row header. If truncation is
  needed, ellipsis (`text-overflow: ellipsis`) is acceptable — but the
  `title` attribute must carry the full text (hover / long-press shows
  tooltip).
- The *open* popover's "Mechanical drop set" option is fully readable on one
  line with no clipping against the popover edges, no horizontal scroll, no
  overlap with other options.
- The popover opens anchored to the chip (does not cover the metadata form
  above). Radix's `collisionPadding={8}` should keep 8 px off every edge.
- Keyboard arrow navigation (ArrowDown / ArrowUp) moves the focus ring
  between options — the focus ring is visible on a dark background.

**Screenshots:**

- `visual_qa_step1_mobile_picker_closed.png` — chip in closed state on the
  new-workout form.
- `visual_qa_step1_mobile_picker_open.png` — picker open with "Mechanical
  drop set" visible (scroll if needed before capturing).

**Judgment items (human / agent — not automatable):**

- Is the open-popover's typography and line-height readable without feeling
  cramped?
- Does the ellipsis-on-truncation behave gracefully if the closed label is
  replaced with "Mechanical drop set" (select it via keyboard Enter)?
  Re-check at 320 px (small-phone edge case).

**Automated in spec:** chip trigger exists, option with text "Mechanical
drop set" exists, no horizontal page overflow at 375 px, screenshot captured.

---

## Step 2 — Body heatmap (16 muscle groups) on the stats page

**URL:** `https://push-pull.dev/stats` (login required)

**Viewport:** Desktop 1440 × 900 first, then 768 × 1024 (tablet), then
375 × 812 (mobile — heatmap should switch to stacked `data-layout="stacked"`).

**Interaction:**

1. Log in as the QA user.
2. Navigate to `/stats`.
3. Wait for the front + back silhouettes to render. Each SVG has
   `role="img"` with an `aria-label` ending in `body muscle volume heatmap`.
4. Hover over a coloured region — after ~200 ms the tooltip should appear
   near the cursor showing `{muscle group name}`, `Weighted: …`, `Raw: …`.
5. Click a coloured region — the atomic muscle table below should filter to
   that group.

**What pass looks like (judgment):**

- **All 16 muscle groups** render coloured regions. The seeder distributes
  log volume across the full set.
- Colours span the `INTENSITY_BUCKETS` spectrum (dark grey at zero → deep red
  at the user's max) — the heatmap should look *heterogeneous*, not uniform.
  Uniform colouring indicates either a seeder bug or an intensity-math bug.
- Hover tooltip is legible, positioned with `+12 px` offset from the cursor,
  does not clip the panel.
- Stacked layout at mobile: front silhouette above back silhouette, both
  centred, no horizontal overflow.

**Screenshots:**

- `visual_qa_step2_desktop.png` — side-by-side silhouettes with colour.
- `visual_qa_step2_mobile_stacked.png` — stacked layout at 375 px.
- `visual_qa_step2_tooltip.png` — one hover-tooltip captured over a
  high-intensity region.

**Judgment items (human / agent — not automatable):**

- Intensity spectrum feels correct (no region *obviously* under- or
  over-coloured relative to the seeder's known distribution).
- The selected-region outline (`data-selected="true"`) is visible after a
  click.

**Automated in spec:** both SVGs exist with correct `role="img"` and
`aria-label`, ≥ 16 `.muscle-heatmap-region` paths render in total, at least
one region has a non-default fill, screenshots captured at each viewport.

---

## Step 3 — Rate-limit banner / modal transitions

**Prerequisite:** a throwaway endpoint and tier state to drive. The dev
stack's `/api/discover` endpoint is rate-limited; hammer it from the
browser's fetch() until the backend returns a `X-RateLimit-Tier` header of
`reduced_1` → `reduced_2` → `reduced_3` → `banned`.

**URL:** Any `(app)` route — e.g. `https://push-pull.dev/discover`.

**Viewport:** Desktop 1440 × 900.

**Interaction:**

1. Log in as the QA user.
2. Open DevTools → console. Run the "hammer" snippet (see `debugging_guide.md`
   — or manually spam `fetch("https://api.push-pull.dev/discover", { credentials: "include" })`
   in a tight loop) until each tier triggers.
3. After the first 429 (tier `reduced_1`): sonner toast appears bottom-right.
4. At tier `reduced_2` or `reduced_3`: persistent banner (`.rate-limit-banner`,
   `role="status"`, `aria-live="polite"`) at the top of the page shows
   "Your request rate is temporarily limited. Resets in M:SS."
5. At tier `banned`: full-page modal (`role="alertdialog"`, portaled to
   `document.body`) with countdown — the rest of the UI is inert.

**What pass looks like (judgment):**

- Soft toast for `reduced_1` is a single transient message (sonner default),
  not a blocking banner.
- Banner appears *without layout shift* — the page content should scroll
  behind it, not jump.
- Banner `data-tier` attribute flips from `reduced_2` → `reduced_3` as the
  tier escalates; dismissing the banner at one tier must NOT suppress it at
  the next tier.
- Modal at `banned` blocks interaction everywhere (focus trap), countdown
  ticks down every second.
- When the countdown hits zero the banner / modal auto-dismisses and the
  app re-enables.

**Screenshots:**

- `visual_qa_step3_toast_reduced_1.png`
- `visual_qa_step3_banner_reduced_2.png`
- `visual_qa_step3_banner_reduced_3.png`
- `visual_qa_step3_modal_banned.png`

**Judgment items (human / agent — not automatable):**

- Transitions feel intentional (fade-in, not flash). Dismissal feels
  resolved.
- Countdown text kerning is stable — numbers don't shift width on every tick.

**Automated in spec:** at steady state (no 429 triggered), the banner and
modal are **absent** from the DOM. Triggering the tier transitions requires
poisoning cache state and resetting it afterwards (`php artisan cache:clear`),
so this is excluded from the Playwright automated spec — it lives here as a
human / mcp-qa step.

---

## Step 4 — FTS search ordering on discover

**URL:** `https://push-pull.dev/discover`

**Viewport:** Desktop 1440 × 900.

**Interaction:**

1. Navigate to `/discover` (anonymous is fine).
2. In the top-of-page search (`.search-autocomplete-input`,
   `aria-label="Search discover"`), type each of the following queries and
   wait for the 400 ms debounce → results refresh:
   - `bench`
   - `chest press`
   - `"press"` (phrase)
   - `pres` (partial — should prefix-match)
3. For each query, note the top 3 results.
4. Toggle the sort pill between **Relevance** (default once a search is
   active) and **Newest**. The top-3 should reorder.

**What pass looks like (judgment):**

- Default sort on a search is **Relevance** — the sort pill highlights
  "Relevance".
- The `"press"` phrase query returns rows where "press" appears as a phrase
  (not just any token combination).
- Prefix `pres` returns results containing `press`, `presidential`, etc.
- Toggling to "Newest" reorders results — the top-1 under Relevance is
  *unlikely* to be top-1 under Newest.
- No console errors, no 5xx responses.

**Screenshots:**

- `visual_qa_step4_bench_relevance.png`
- `visual_qa_step4_bench_newest.png`
- `visual_qa_step4_phrase_press.png`

**Judgment items (human / agent — not automatable):**

- Top-3 under Relevance feels semantically correct (bench-related results
  surface first).
- Sort-pill hover and active states are visually distinct.

**Automated in spec:** typing a query yields ≥ 1 result, the sort pill
control exists, switching the pill changes the URL query string.

---

## Step 5 — Virtualized discover with ≥500 items

**URL:** `https://push-pull.dev/discover` (the seeder guarantees ≥ 500
exercise rows; discover merges all four types so the page sits on ≥ 500
items).

**Viewport:** Desktop 1440 × 900.

**Interaction:**

1. Navigate to `/discover`.
2. DevTools → Elements → inspect `.discover-grid`. Count the
   `.discover-virtual-row` children. Expected: **≤ ~30** (the virtualizer
   renders a window around the scroll position + overscan, not the full
   item count).
3. Scroll until you hit the virtualizer's overscan boundary — the
   `InfiniteScrollSentinel` at the bottom should fire a `fetchNextPage` (visible
   as a `GET /api/discover` request in the network tab).
4. Continue scrolling. Row count stays bounded (`~30` ± overscan) even as
   the total item list grows to 500+.

**What pass looks like (judgment):**

- No layout thrash on scroll — card heights are stable after the initial
  measure.
- No console warnings about "maximum update depth exceeded" (prior audits
  flagged this — the fix landed in Feature 07 / 2.2.3).
- Cards remain aligned to the column grid as the viewport resizes (1 col at
  mobile, 2 at tablet, 3 at desktop — verified by the
  `data-virtual-columns` attribute on `.discover-grid`).

**Screenshots:**

- `visual_qa_step5_desktop_top.png` — grid at scroll 0.
- `visual_qa_step5_desktop_scrolled.png` — grid mid-scroll, after the
  sentinel has fired once.

**Judgment items (human / agent — not automatable):**

- Scrolling feels smooth at 60 fps (DevTools → Performance → FPS meter).

**Automated in spec:** `.discover-grid[data-virtual-columns]` exists,
`.discover-virtual-row` count ≤ 30 at steady state, sentinel is present in
the DOM.

---

## Step 6 — Search history FIFO + persistence + clear

**URL:** `https://push-pull.dev/discover` → `/settings/appearance`
(login required).

**Viewport:** Desktop 1440 × 900.

**Interaction:**

1. Log in as the QA user.
2. Navigate to `/discover`.
3. Focus the top-of-page search input. If history exists it drops down
   (see the `showHistory` prop on `SearchAutocomplete`). Clear it via
   `/settings/appearance` → "Clear search history" (class
   `settings-clear-history`).
4. Re-focus the input and submit **25** distinct queries (e.g. `q1`, `q2`,
   …, `q25`). Each Enter navigates to `/discover?search=qN` and records
   the query in the IndexedDB `search-history` store.
5. Return to `/discover`, focus the empty input — the dropdown should list
   the **most recent 20** entries (`q25`, `q24`, …, `q6`). The first 5
   (`q1` – `q5`) have been FIFO-evicted (cap is 20, see
   `SEARCH_HISTORY_MAX` in `lib/idb/types.ts`).
6. Close the browser tab completely, reopen `https://push-pull.dev/discover`,
   focus the input — the same 20 entries persist (IndexedDB survives tab
   close).
7. Navigate to `/settings/appearance`, click **Clear search history**. Button
   disables.
8. Return to `/discover`, focus the input — dropdown is empty.

**What pass looks like (judgment):**

- History dropdown visually distinguishes from live-result suggestions (a
  header like "Recent searches" or a different icon — exact label per
  design).
- FIFO is **strictly** most-recent-first. If a repeated query is re-submitted
  it bubbles to the top rather than creating a duplicate row.
- Clear button transitions from enabled → disabled after click.

**Screenshots:**

- `visual_qa_step6_history_20_entries.png` — dropdown showing 20 entries.
- `visual_qa_step6_history_after_clear.png` — empty dropdown state.

**Judgment items (human / agent — not automatable):**

- Persistence across tab close (requires restarting the browser context).
- FIFO eviction order is correct — top of dropdown is the most recent.

**Automated in spec:** `settings-clear-history` button exists and is
disabled when history is empty, enabled when history has entries; seeding
the IDB via `page.evaluate` yields the expected 20 entries in the dropdown;
clicking clear empties the store.

---

## Step 7 — Top-bar popover: desktop show, mobile hide

**URL:** Any `(app)` route — e.g. `https://push-pull.dev/discover`.

**Viewport:** Desktop 1440 × 900 **first**, then resize to 600 × 900
(mobile, below the 640 px breakpoint).

**Interaction (desktop):**

1. Log in as the QA user.
2. Focus the top-bar search input (press `/` anywhere on the page — keyboard
   shortcut from `ContentTopBar`).
3. Type `chest`. Wait for the 400 ms debounce.
4. The inline popover (`[data-testid="top-bar-search-popover"]`,
   `role="presentation"` wrapper) appears below the input with up to 5
   matched results, each a `TopBarSearchResultRow` inside a
   `role="listbox"`. A "See all results" footer opens `/discover?search=chest`.
5. Arrow keys move selection; Enter navigates to the selected result; Escape
   dismisses.

**Interaction (mobile — after resizing to 600 px wide):**

1. Keep `chest` in the input. The popover should **disappear**.
2. Press Enter — the input's normal submit path navigates to
   `/discover?search=chest` (without the inline preview).

**What pass looks like (judgment):**

- Desktop: popover is anchored below the input, does not overflow the
  viewport, result rows are readable with match highlighting (the typed
  token is bolded or underlined in each title).
- Mobile (< 640 px): popover is fully hidden — no partial render, no
  flicker on viewport transition.
- Resize from desktop → mobile instantly hides the popover without a
  refocus.

**Screenshots:**

- `visual_qa_step7_desktop_popover.png` — popover with `chest` results.
- `visual_qa_step7_mobile_no_popover.png` — same query at 600 px wide,
  popover absent.

**Judgment items (human / agent — not automatable):**

- Match highlighting legibility.
- Visual distinctness between a selected row and hover rows.

**Automated in spec:** `[data-testid="top-bar-search-popover"]` appears at
desktop width after typing `chest`, disappears on resize to 600 × 900, and
Enter at mobile width submits to `/discover?search=chest`.

---

## Pass / fail log

Copy-paste this table into your notes when running the spec manually:

| Step | Automated result | Manual judgment | Pass / fail | Notes |
|------|------------------|-----------------|-------------|-------|
| 1 — Block-type picker at 375 px |  |  |  |  |
| 2 — Heatmap (16 groups) |  |  |  |  |
| 3 — Rate-limit banner / modal |  |  |  |  |
| 4 — FTS sort ordering |  |  |  |  |
| 5 — Virtualized ≥500 items |  |  |  |  |
| 6 — Search history FIFO + persistence |  |  |  |  |
| 7 — Top-bar popover desktop/mobile |  |  |  |  |

On fail: append a finding block to `documentation/audits/infrastructure.md`
with severity, reproduction steps, and screenshot path.
