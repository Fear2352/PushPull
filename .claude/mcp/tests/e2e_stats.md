# Stats — E2E instruction spec (Push-Pull)

**Purpose:** Human / `mcp-qa` agent instruction spec for the `/stats` page.
Automatable structural checks live in `tests/e2e/stats.spec.ts`. This
document carries the visual / judgment items (heatmap colour intensity,
muscle-click interactivity, exercise card expand animation).

**Prerequisites:**

1. Dev stack running (`make dev-up`).
2. Large corpus seeded (`make seed-large-corpus`). 60 workout logs / 630
   set-rows spread across the 16 muscle groups — enough to populate every
   region of the heatmap with varied intensity.
3. Dev cert trusted.

**QA user credentials:** `qa@pushpull.local` / `password`.

**Viewport presets:** desktop (1440 × 900), mobile (375 × 812).

**Screenshot naming:** `stats_{step}_{viewport}.png`.

---

## Step 1 — Page loads with heatmap

**URL:** `https://push-pull.dev/stats`

**Viewport:** desktop

**Interaction:**

1. Log in as the QA user.
2. Navigate to `/stats`.
3. Observe the date-range chip row (Day / Week / Month / Quarter / Year / All).
4. Observe both muscle silhouettes (front + back) rendering the heatmap.

**What pass looks like (judgment):**

- Default preset is "Month" (highlighted chip, `aria-pressed="true"`).
- Both silhouettes render at the same height, responsive to the viewport.
- Heatmap regions show colour variation — a mix of intensities, not
  uniformly coloured.

**Automated in `stats.spec.ts`:** h1, date-range group, front + back SVGs
exist, ≥ 16 `.muscle-heatmap-region` paths, at least one region reports a
non-zero `weighted volume` aria-label (seeded data proof).

---

## Step 2 — Date range filter

**URL:** `https://push-pull.dev/stats?range=week`

**Interaction:**

1. From `/stats`, click the "Week" chip.
2. Observe URL updates to `?range=week`.
3. Observe the heatmap repaints with a narrower date window.

**What pass looks like (judgment):**

- Heatmap intensity should shift — fewer logs → paler shading in most
  regions. Some regions may become empty in the narrower window.
- The ranked group list on the right side re-orders to match the new
  window's volume distribution.
- No "Loading…" flash longer than ~300 ms on a warm React Query cache.

**Automated in `stats.spec.ts`:** URL param updates on chip click,
heatmap region set re-renders without JS errors.

---

## Step 3 — Heatmap has data across all 16 groups

**URL:** `https://push-pull.dev/stats?range=all`

**Interaction:**

1. Click the "All" chip.
2. Observe every heatmap region shows SOME intensity (the seeder spreads
   logs across all 16 groups with a 25-154 set-row intensity spread).

**What pass looks like (judgment):**

- All 16 muscle-group regions are coloured (no gray / fully-transparent
  regions).
- Ranked group list shows all 16 entries with descending `weighted volume`.

**Automated in `stats.spec.ts`:** every heatmap region has a `weighted
volume` aria-label (even if zero is acceptable, a non-zero count ≥ 10 is
required against a seeded corpus).

---

## Judgment items (not automatable)

- Click a heatmap region — the region highlights and the ranked list row
  for that group gets a selection outline.
- Click a ranked group list row — the corresponding SVG region highlights.
- Hover states on SVG regions (tooltip with muscle name + volume).
- Exercise performance cards below the heatmap: clicking a card expands
  it with a Recharts line chart (lazy-loaded).
- Theme parity — switching to light mode preserves heatmap legibility.

---

## Pass / fail log template

```
Step 1 (page + heatmap):          [ ] pass   [ ] fail
Step 2 (date range filter):       [ ] pass   [ ] fail
Step 3 (all-range coverage):      [ ] pass   [ ] fail
Judgment items (all 5):           [ ] pass   [ ] fail
```
