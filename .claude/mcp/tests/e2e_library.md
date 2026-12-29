# Library — E2E instruction spec (Push-Pull)

**Purpose:** Human / `mcp-qa` agent instruction spec that walks the library hub
(`/library`) and its per-type pages (`/library/exercises`, `/library/bundles`,
`/library/workouts`, `/library/programs`). The automatable assertions live in
`tests/e2e/library.spec.ts`. This document adds the judgment pass — filter
chip interaction smoothness, card hover states, "New …" form flow.

**Prerequisites:**

1. Dev stack running (`make dev-up`).
2. Large corpus seeded (`make seed-large-corpus`). The QA user owns 50 bundles,
   50 workouts, 50 programs, and 500 exercises.
3. Dev cert trusted (or `ignoreHTTPSErrors: true`).

**QA user credentials:** `qa@pushpull.local` / `password`.

**Viewport presets:** desktop (1440 × 900), mobile (375 × 812).

**Screenshot naming:** `library_{step}_{viewport}.png` into `.claude/mcp/results/`.

---

## Step 1 — Library hub loads with filters

**URL:** `https://push-pull.dev/library` (login required)

**Viewport:** desktop

**Interaction:**

1. Log in as the QA user.
2. Navigate to `/library`.
3. Observe the hub's three-column control strip: tabs (In Library / Hidden),
   search input, type chips (Bundles / Workouts / Programs), visibility select,
   sort select.

**What pass looks like (judgment):**

- The "In Library" tab carries the total count badge in parentheses.
- Type chips read `Bundles` `Workouts` `Programs` in that order — no
  "Exercises" chip (exercises live on their own page).
- At least one row renders with type icon, name, visibility badge, star
  count, fork count, and a relative-time updated timestamp.

**Screenshots:** `library_step1_desktop_hub.png`.

**Automated in `library.spec.ts`:** h1, tabs, type chips, at least one row.

---

## Step 2 — Exercises page loads with muscle filter

**URL:** `https://push-pull.dev/library/exercises`

**Viewport:** desktop

**Interaction:**

1. Navigate to `/library/exercises`.
2. Observe the h1 ("Exercises"), New Exercise CTA, tab row, search, muscle
   `<select>` filter, visibility chip group.

**What pass looks like (judgment):**

- Exercise rows render with title, description, muscle indicators.
- The muscle filter `<select>` lists at least 16 muscle groups (feature 04).
- Changing the muscle filter updates the list without a page reload.

**Automated in `library.spec.ts`:** h1, muscle filter has options, exercise
rows render.

---

## Step 3 — Visibility filter on library hub

**URL:** `https://push-pull.dev/library?visibility=public`

**Interaction:**

1. From `/library`, pick "Public" from the visibility `<select>`.
2. Observe URL updates to `?visibility=public`.
3. Observe every visible row carries the `Public` visibility badge.

**What pass looks like (judgment):**

- No visible row shows `Private` or `Unlisted` once the filter is set.
- Switching back to "All" restores the full mixed list.

**Automated in `library.spec.ts`:** URL drives filter; assert every visible
`.library-hub-row` shows the Public badge.

---

## Step 4 — Sort filter on library hub

**URL:** `https://push-pull.dev/library?sort=stars`

**Interaction:**

1. From `/library`, pick "Most starred" from the sort `<select>`.
2. Observe URL updates to `?sort=stars`.
3. Observe row order changes.

**What pass looks like (judgment):**

- The first visible row's stars count is the highest in the seeded set,
  or at least not strictly less than the next row's count.

**Automated in `library.spec.ts`:** first-row name changes between default
sort (`updated`) and `stars`.

---

## Judgment items (not automatable)

- Hover states on `.library-hub-row` (background shift, cursor pointer).
- The "New Exercise" form's muscle-selector dropdown: clicking a group
  expands a sub-list of atomic muscles with primary / secondary / stabilizer
  toggles.
- Delete confirmation dialog wiring (keyboard Esc, backdrop click, focus
  trap).

## Deferred from `library.spec.ts`

- **Create exercise (UI-driven).** The `ExerciseMuscleSelector` component is
  a compound widget with primary / secondary / stabilizer toggles per muscle;
  driving it reliably via Playwright requires more fixture shaping than the
  Phase 8 scope supports. The instruction spec §5 below covers the manual
  path; an API-driven smoke creation lives in `discover.spec.ts` when it
  seeds extra state.
- **Edit exercise (UI-driven).** Same rationale — the edit flow opens a new-
  commit page that reuses the same muscle selector. Instruction spec §6
  covers the manual path.

---

## Step 5 — Manual: create an exercise

**URL:** `https://push-pull.dev/library/exercises/new`

**Interaction:**

1. Fill `Name` with a unique string (e.g. `mcp-create-<timestamp>`).
2. Fill `Description` with a short sentence.
3. Pick a visibility from the `<select>`.
4. In the muscle selector, toggle one muscle as primary, one as secondary.
5. Click "Create exercise".

**What pass looks like (judgment):**

- Form validation blocks submission until at least one primary muscle is set.
- After create, redirect to the exercise detail page at
  `/users/qa-user/exercises/<slug>`.
- The exercise appears in the library list on the next visit to
  `/library/exercises`.

**Screenshots:** `library_step5_desktop_before.png`,
`library_step5_desktop_after.png`.

---

## Step 6 — Manual: edit an exercise

**URL:** Detail page of an existing QA-owned exercise.

**Interaction:**

1. Click "Edit" / "New commit".
2. Change the name or description.
3. Fill the commit metadata dialog (message + title).
4. Submit.

**What pass looks like (judgment):**

- A new commit appears in the commit list.
- The exercise list shows the updated name.
- Navigating back in the browser history returns to the pre-edit view
  without a crash.

---

## Pass / fail log template

```
Step 1 (hub loads + filters):           [ ] pass   [ ] fail
Step 2 (exercises page + muscles):      [ ] pass   [ ] fail
Step 3 (visibility filter):             [ ] pass   [ ] fail
Step 4 (sort filter):                   [ ] pass   [ ] fail
Step 5 (create exercise — manual):      [ ] pass   [ ] fail
Step 6 (edit exercise — manual):        [ ] pass   [ ] fail
Judgment items (all 3):                 [ ] pass   [ ] fail
```
