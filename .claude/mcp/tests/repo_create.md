# Repo creation — MCP instruction spec (Push-Pull)

**Purpose:** Human / `mcp-qa` agent instruction spec covering the visual-judgment
parts of repo creation that `tests/e2e/repo-create.spec.ts` deliberately skips —
the compound widgets (muscle selector, block tree, day tree) where
`browser_snapshot` assertions are too brittle and the value is in "does this
look right / feel right to a person." Automatable structural assertions
(h1, form fields, CreateRepoMenu links) are already covered in the spec; this
document is the checklist for the visual-judgment sweep.

**Prerequisites:**

1. Dev stack running (`make dev-up`).
2. Large corpus seeded (`make seed-large-corpus`). The QA user already owns
   500 exercises, 50 bundles, 50 workouts, and 50 programs — more than enough
   to drive picker searches + ensure block builder has content to exercise.
3. Dev cert trusted (or `ignoreHTTPSErrors: true`).

**QA user credentials:** `qa@pushpull.local` / `password`.

**Viewport presets:** desktop (1440 × 900), mobile (375 × 812).

**Screenshot naming:** `repo_create_{step}_{viewport}.png` into
`.claude/mcp/results/ui-polish/phase-8/` (or a future timestamped folder for
follow-up passes).

---

## Step 0 — CreateRepoMenu dropdown

**URL:** `https://push-pull.dev/library` (login required)

**Interaction:**

1. Log in as the QA user.
2. Navigate to `/library`.
3. Click the `+ New repo` trigger top-right in the PageHeader.
4. Observe the four-option dropdown (New exercise / New bundle / New workout /
   New program) — each option has an icon + label + description.
5. Hover each option — background should shift to `surface-2`, the icon tile
   should shift to `accent-dim`.
6. Click `New exercise` — should navigate to `/library/exercises/new`.

**What pass looks like:**

- Dropdown appears aligned to the right edge of the trigger with an 8 px gap.
- All four options reachable via keyboard Tab + Enter.
- Clicking an option closes the popover AND navigates.
- The trigger stays in the page header across viewports (doesn't overlap
  with the title or description on narrow widths).

**Screenshots:** `repo_create_step0_desktop_closed.png`,
`repo_create_step0_desktop_open.png`, `repo_create_step0_mobile_open.png`.

**Automated in `repo-create.spec.ts`:** trigger present, menu opens,
four menuitem options present with correct hrefs.

---

## Step 1 — Exercise creation — muscle selector

**URL:** `https://push-pull.dev/library/exercises/new`

**Interaction:**

1. Fill name: `MCP Exercise — muscle selector pass`.
2. Fill description: any paragraph.
3. Visibility: `private`.
4. Scroll to the **Muscles** block.
5. Pick a muscle group (e.g. `Chest`) and toggle a child muscle as **primary**.
6. Toggle a second child as **secondary** and a third as **stabilizer**.
7. Confirm the selected chips appear in three visually distinct styles
   (colour / weight / badge) so the user can see the role at a glance.
8. Click one of the selected chips → it should open a "change role" affordance
   OR cycle the role in-place — document which.
9. Deselect a muscle → it should disappear from the selected list.
10. Submit the form.

**What pass looks like:**

- Each role (primary / secondary / stabilizer) has a clearly-distinct visual
  treatment — colour ramp or a label badge. A user who hasn't read the docs
  should understand the ordering at a glance.
- The selector handles the full muscle taxonomy (16 groups + atomic muscles)
  without clipping or needing horizontal scroll on desktop.
- Submit succeeds and redirects to `/users/qa-user/exercises/<slug>`.

**Screenshots:** `repo_create_step1_desktop_selector.png`,
`repo_create_step1_desktop_after_submit.png`.

---

## Step 2 — Bundle creation — picker search + reorder

**URL:** `https://push-pull.dev/library/bundles/new`

**Interaction:**

1. Fill metadata (name / description / visibility).
2. In the BundleExercisePicker, type `squat` into the search.
3. Observe the debounced search (300ms) — results update smoothly without
   flicker.
4. Click `Add` on three different exercises.
5. Observe the selected list above the search.
6. Click `Move up` / `Move down` chevrons on the middle row — order updates.
7. Click `Remove` on a row — it disappears.
8. Click `[Create Bundle]` — a CommitMetadataDialog opens.
9. Confirm the dialog prefills the name (`Initial commit`) and message
   (`First version of <bundle name>`).
10. Click `[Create bundle]` in the dialog → submit succeeds.

**What pass looks like:**

- The picker does NOT allow adding the same exercise twice (the `Add` button
  flips to `Added` for picked rows).
- Commit dialog feels snappy; no visible flash when it opens.
- Redirect lands on the bundle's detail page with the just-chosen exercises
  listed in the final order.

**Screenshots:** `repo_create_step2_desktop_picker.png`,
`repo_create_step2_desktop_dialog.png`.

**Automated in `repo-create.spec.ts`:** metadata fields + picker first add
+ commit dialog submit + redirect + list row.

---

## Step 3 — Workout creation — block tree (the load-bearing visual)

**URL:** `https://push-pull.dev/library/workouts/new`

**Why MCP-only:** The @dnd-kit block builder has drag-and-drop with
cross-parent moves, depth cascades, and cycle prevention — the kind of
interactions where a Playwright drag-and-drop test is either flaky or doesn't
exercise the same code path as a real pointer. The click-based affordances
(`Add block`, `Add exercise`, `Move up/down`) are tractable but the DnD pass
is the load-bearing one.

**Interaction:**

1. Fill metadata (name / description / visibility).
2. Click `Add block` — a new block appears with a type picker.
3. Select block type: `Straight set`.
4. Click `Add exercise` inside the block — exercise picker opens.
5. Search + add two exercises.
6. Set `Sets` = 3 on the block.
7. Set `Rest` = 90 on the block.
8. Drag the second exercise above the first — order updates visually mid-drag;
   drop commits the move.
9. Click `Add block` again, select `Super set`, add three exercises.
10. Click `Add nested block` inside the Super set, select `Drop set`, add
    two exercises (this is the 2-level nesting case the backend supports).
11. Drag the nested block into the root — it should refuse (root accepts only
    top-level block kinds) OR accept with depth cascade — document behaviour.
12. `[Create Workout]` → commit dialog → submit.

**What pass looks like:**

- Drag targets highlight clearly (tint + border shift); dropzones do not flash
  while the pointer is outside.
- Reject moves show a toast explaining why (depth, cycle, root-kind).
- The final payload preserves the final visual order + nesting.
- Redirect lands on the workout detail page with the tree rendered identically.

**Edge cases to sweep:**

- Very long exercise name: first exercise of the block renders without
  truncating or wrapping badly.
- Max depth 10: manually nest a chain of 10 blocks and confirm the 11th
  `Add nested block` affordance hides OR disables.
- Empty block at save time: create a workout, leave one block with 0 exercises,
  hit Commit → expect a 422 with `blocks.N.items` error surfaced inline.

**Screenshots:** `repo_create_step3_desktop_tree.png`,
`repo_create_step3_desktop_drag.png`,
`repo_create_step3_desktop_error.png` (empty-block path).

---

## Step 4 — Program creation — day tree + workout reference

**URL:** `https://push-pull.dev/library/programs/new`

**Why MCP-only:** The ProgramDayBuilder composes two tree data models — day
items (training days, rest days) AND a block tree inside each training day
that references workouts by id. Drag-and-drop across days is visual-judgment.

**Interaction:**

1. Fill metadata (name / description / visibility).
2. Add a `Training day` — Day 1 appears.
3. Add a `Workout reference` to Day 1 — opens a workout picker.
4. Search and pick a seeded workout.
5. Add a second `Training day` — Day 2 appears below.
6. Add a `Rest day` — Day 3 appears with rest-day marking.
7. Drag Day 2 to Day 1's position — day list reorders.
8. `[Create Program]` → commit dialog → submit.

**What pass looks like:**

- Day list visually distinguishes training vs rest at a glance.
- Workout picker reuses the library search — feels identical to the bundle
  exercise picker.
- Reorder commits without losing references.
- Redirect lands on the program detail page; days render in the committed order.

**Edge cases to sweep:**

- Training day with zero items at save time → 422 with `days.N.items` error.
- Very long program name → page title truncates cleanly on the detail page.

**Screenshots:** `repo_create_step4_desktop_days.png`,
`repo_create_step4_desktop_picker.png`.

---

## Step 5 — Workspace empty-state CTA

**URL:** `https://push-pull.dev/workspace`

**Prerequisite:** the QA user has no commit drafts AND no merge resolutions
(the default state on a fresh-cleared IndexedDB — clear via devtools if
needed).

**Interaction:**

1. Navigate to `/workspace`.
2. Observe the `EmptyState` — icon, "Your workspace is clean" title,
   descriptive message, `[Create a repo]` CTA.
3. Click the CTA — navigate to `/library`.
4. From `/library`, click `+ New repo` to reach the CreateRepoMenu from Step 0.

**What pass looks like:**

- The CTA has a visible affordance — not a buried link.
- The trip from `/workspace` → `/library` → repo creation feels like a single
  flow, not three disjoint screens.

**Screenshots:** `repo_create_step5_desktop_empty.png`.

**Automated in `repo-create.spec.ts`:** workspace EmptyState is tested
structurally in `workspace.spec.ts`; the CTA+link combo is implicitly
covered by the CreateRepoMenu test above.

---

## Return payload

After walking all five steps, return a short summary:

- Steps passed: (list step numbers).
- Steps with deviation: (step + 1-line reason — e.g. "Step 3 drag-and-drop
  didn't flash target on drop-over").
- New findings: file any adjacent bugs as `MT-NN+` in
  `documentation/audits/manual-testing/manual-testing-findings.md`.
- Screenshots: list the paths saved.
