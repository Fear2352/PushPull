# Discover — E2E instruction spec (Push-Pull)

**Purpose:** Human / `mcp-qa` agent instruction spec that walks the /discover
page's core behaviours. The automatable assertions live in
`tests/e2e/discover.spec.ts`. This document adds the judgment-dependent
observations (visual feedback loop on search, filter chip interaction smoothness,
virtualized scroll smoothness at 50+ rows).

**Prerequisites:**

1. Dev stack running (`make dev-up`, all 4 containers healthy).
2. Large corpus seeded (`make seed-large-corpus`). Creates `qa@pushpull.local`
   / `password` with ≥500 public assets across muscle groups.
3. `/etc/hosts` maps `push-pull.dev`, `api.push-pull.dev`, `www.push-pull.dev`
   to `127.0.0.1` — OR launch Chromium with `--host-resolver-rules=...`
   (the Playwright config does this automatically).
4. Browser configured to trust the dev self-signed cert.

**QA user credentials:** `qa@pushpull.local` / `password`
(override with `QA_USER_PASSWORD`).

**Viewport presets:**

- Mobile: **375 × 812** (iPhone 13)
- Desktop: **1440 × 900** (Playwright default)

**Screenshot naming:** `discover_{step}_{viewport}.png` saved to
`.claude/mcp/results/`.

**Pass / fail logging:** append to the running pass/fail note. On fail, write a
short finding block to `documentation/audits/infrastructure.md`.

---

## Step 1 — Initial load shows cards

**URL:** `https://push-pull.dev/discover` (login required)

**Viewport:** desktop

**Interaction:**

1. Log in as the QA user.
2. Navigate to `/discover`.
3. Wait for the grid (`.discover-grid`) to render at least one virtual row
   (`.discover-virtual-row`).

**What pass looks like (judgment):**

- ≥ 1 row of cards visible within 3 s.
- Card art renders evenly (no layout shift as descriptions resolve).
- Loading spinner disappears once the first page lands — no lingering
  `<div class="discover-loading">` behind the cards.

**Screenshots:** `discover_step1_desktop.png`.

**Automated in `discover.spec.ts`:** page loads + at least one row renders
+ `data-virtual-columns` attribute present.

---

## Step 2 — Search by free-text

**URL:** `https://push-pull.dev/discover`

**Viewport:** desktop

**Interaction:**

1. From step 1's state, focus the search input (`role="combobox"`,
   aria-label `"Search discover"`).
2. Type `bench` (no tokens).
3. Observe the results update after the 300 ms debounce.

**What pass looks like (judgment):**

- Grid contents visibly change (cards re-render). The first card's title
  should mention "bench" or a closely related term when sort is default
  (relevance).
- URL updates to `?search=bench`.
- No error banner, no loading spinner stuck on.
- `.discover-parser-warnings` stays hidden (no parser warnings for plain text).

**Screenshots:** `discover_step2_desktop_search.png`.

**Automated in `discover.spec.ts`:** `?search=bench` via `page.goto()` +
result count > 0 + URL reflects query.

---

## Step 3 — Filter by type (exercises only)

**URL:** `https://push-pull.dev/discover`

**Viewport:** desktop

**Interaction:**

1. Clear any existing filters (reload `/discover`).
2. In the filter panel, click the "Exercise" chip in the "Types" chip row
   (`role="group"`, aria-label `"Asset types"`).
3. Observe URL update to `?type=exercise` (or the comma-joined token form).
4. Observe grid update.

**What pass looks like (judgment):**

- Every rendered card's type pill reads `Exercise` (not Bundle / Workout /
  Program).
- The chip visually shows the active state (`data-active="true"` or similar).
- URL updates without a page reload — React Query cache swaps seamlessly.

**Screenshots:** `discover_step3_desktop_exercise_only.png`.

**Automated in `discover.spec.ts`:** `?type=exercise` via `page.goto()` +
every rendered card asserts type=exercise.

---

## Step 4 — Sort toggle

**URL:** `https://push-pull.dev/discover`

**Viewport:** desktop

**Interaction:**

1. Start at `/discover` with no filters.
2. Select "Most starred" from the sort `<select>` (id `discover-filter-sort`).
3. Observe grid reorder.
4. Toggle back to default.

**What pass looks like (judgment):**

- The first rendered card changes between the two sort modes.
- URL updates with `?sort=most_starred` and drops `sort` when returning to
  default.
- No loading flash longer than ~300 ms.

**Screenshots:** `discover_step4_desktop_sort_most_starred.png`.

**Automated in `discover.spec.ts`:** URL-level sort toggle + assert first
card title changes between the two sort modes.

---

## Step 5 — Infinite scroll triggers next page

**URL:** `https://push-pull.dev/discover`

**Viewport:** desktop

**Interaction:**

1. Start at `/discover` with no filters (≥500 items).
2. Count the initial `.discover-virtual-row` count.
3. Scroll to the bottom of the viewport.
4. Observe "Loading more…" spinner appear near the sentinel, then new cards
   render.

**What pass looks like (judgment):**

- Total virtual rows (measured *after* scrolling + fetch + re-layout) is
  greater than the initial count.
- Scroll feels smooth — no jank on row mount.
- The sentinel's role="status" update toggles between "Loading more…" and
  the empty-end message appropriately.

**Screenshots:** `discover_step5_desktop_after_scroll.png`.

**Automated in `discover.spec.ts`:** scroll to boundary via
`page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))` +
wait for fetchNextPage response + assert row count increased.

---

## Step 6 — Search syntax tokens

**URL:** `https://push-pull.dev/discover`

**Viewport:** desktop

**Interaction:**

1. From a clean `/discover`, type `muscle:chest type:exercise` into the
   autocomplete.
2. Wait for the 300 ms debounce.
3. Observe URL updates to include both tokens (encoded) and the grid filters.

**What pass looks like (judgment):**

- URL reflects both tokens (see `app/(app)/discover/discoverFilters.ts` for
  the serializer — `?type=exercise&muscle=chest`).
- Parser warnings stay hidden (both tokens are valid).
- Every rendered card has type=exercise AND includes chest as a primary /
  secondary muscle (visual check against the card body).

**Screenshots:** `discover_step6_desktop_tokens.png`.

**Automated in `discover.spec.ts`:** drive the URL with the serialized query
+ assert all cards are exercises + at least one card text mentions chest.

---

## Judgment items (not automatable)

- Autocomplete dropdown opens on focus, shows history entries when empty,
  suggestions when typing a partial token. Focus ring visible on selected
  entry.
- Filter panel sub-sections (Exercise-only muscle / category filter) show /
  hide smoothly when the type filter narrows the scope.
- Dark-mode contrast is WCAG AA on the chip borders, card meta, and filter
  labels.
- Sentinel fade-in / fade-out between "Loading more…", cards, and the end
  banner has no jump.

---

## Pass / fail log template

```
Step 1 (initial load):                  [ ] pass   [ ] fail
Step 2 (free-text search):              [ ] pass   [ ] fail
Step 3 (filter by type):                [ ] pass   [ ] fail
Step 4 (sort toggle):                   [ ] pass   [ ] fail
Step 5 (infinite scroll):               [ ] pass   [ ] fail
Step 6 (search syntax tokens):          [ ] pass   [ ] fail
Judgment items (all 4):                 [ ] pass   [ ] fail
```
