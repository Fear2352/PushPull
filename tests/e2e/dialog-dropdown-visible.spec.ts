import { test, expect, type Page, type Locator } from "@playwright/test";
import {
  apiLoginAsQaUser,
  apiLogout,
} from "./fixtures/test-helpers";

/**
 * UI Polish Phase 58.Z regression — dialog dropdown visibility (MT-173).
 *
 * Before Phase 58, every Radix `<Select>` rendered inside a dialog
 * disappeared behind the dialog backdrop. The Select's popover content
 * (`.ui-select-content`) carried `z-index: 50`; the dialog backdrop
 * (`.dialog-backdrop`) carries `z-index: 200`. The Select content was
 * portalled to `<body>` with the lower z-index, so it stacked under
 * the backdrop. Phase 58 raised `.ui-select-content` to z-index 300
 * so it always wins the stacking-context fight against the backdrop.
 *
 * The end-state invariant: any combobox listbox opened from inside a
 * dialog must (a) render in the DOM, (b) be visible (not occluded), and
 * (c) be clickable — clicking an option must commit and update the
 * trigger's accessible value.
 *
 * Three contexts each cover one path through the dialog → Select →
 * listbox stacking:
 *   1. Activate Program dialog → Sort combobox.
 *   2. Activate Program dialog → Forked combobox.
 *   3. Log Workout dialog → Sort combobox (in the "Choose from Library"
 *      section's filter panel).
 */

const VIEWPORT = { width: 1440, height: 900 };

/** z-index floor that .ui-select-content must clear to win against
 * .dialog-backdrop (200). */
const BACKDROP_Z_INDEX = 200;

/**
 * Open the named combobox inside the given dialog and assert the
 * resulting listbox is visible above the backdrop, then commit a
 * click on the first option and assert the trigger picked it up.
 */
async function assertComboboxOpensAboveBackdrop(
  page: Page,
  dialog: Locator,
  comboboxName: RegExp,
  debugLabel: string,
) {
  const trigger = dialog.getByRole("combobox", { name: comboboxName });
  await expect(trigger, `${debugLabel} combobox must render`).toBeVisible({
    timeout: 10_000,
  });

  await trigger.click();

  // Listbox is portalled to <body>, not nested in the dialog — query
  // off `page`. Wait for it explicitly so the visibility assert below
  // doesn't race the popover mount.
  const listbox = page.getByRole("listbox");
  await expect(
    listbox,
    `${debugLabel} listbox must mount after combobox click`,
  ).toBeVisible({ timeout: 5_000 });

  // The MT-173 regression: visible in the accessibility tree but
  // occluded by the backdrop. Pin the actual stacking-context invariant
  // by reading the computed z-index of the `.ui-select-content` wrapper.
  // A future regression that drops the rule below 201 fails here.
  const popoverZ = await page
    .locator(".ui-select-content")
    .evaluate((el) =>
      Number.parseInt(window.getComputedStyle(el).zIndex || "0", 10),
    );
  expect(
    popoverZ,
    `${debugLabel} .ui-select-content z-index must exceed .dialog-backdrop (${BACKDROP_Z_INDEX})`,
  ).toBeGreaterThan(BACKDROP_Z_INDEX);

  // Behavioural assert: the listbox is actually clickable (not under a
  // transparent shield). Click the first option and verify the trigger
  // picked it up. Read the option's text first so the assertion is
  // option-agnostic across the three contexts.
  const firstOption = listbox.getByRole("option").first();
  const optionLabel = (await firstOption.textContent())?.trim() ?? "";
  expect(
    optionLabel.length,
    `${debugLabel} listbox must have ≥ 1 option`,
  ).toBeGreaterThan(0);
  await firstOption.click();

  // The combobox closes on commit; the trigger's accessible text
  // matches the picked option.
  await expect(listbox).toBeHidden({ timeout: 5_000 });
  await expect(trigger).toContainText(optionLabel, { timeout: 5_000 });
}

test.describe("UI Polish Phase 58 — dialog dropdown z-index (MT-173)", () => {
  test("Activate Program dialog: Sort + Forked dropdowns render above the backdrop", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(VIEWPORT);
    await apiLoginAsQaUser(page);

    await page.goto("/active-programs", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { level: 1, name: "Active Programs" }),
    ).toBeVisible({ timeout: 10_000 });

    await page
      .getByRole("button", { name: /activate program/i })
      .first()
      .click();
    const dialog = page.getByRole("dialog", { name: /activate a program/i });
    await expect(dialog).toBeVisible({ timeout: 10_000 });

    await assertComboboxOpensAboveBackdrop(
      page,
      dialog,
      /^sort$/i,
      "/active-programs Activate Program → Sort",
    );
    await assertComboboxOpensAboveBackdrop(
      page,
      dialog,
      /^forked$/i,
      "/active-programs Activate Program → Forked",
    );

    await apiLogout(page);
  });

  test("Log Workout dialog: Sort dropdown renders above the backdrop", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(VIEWPORT);
    await apiLoginAsQaUser(page);

    await page.goto("/log", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { level: 1, name: "Log" }),
    ).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: /log workout/i }).click();
    const dialog = page.getByRole("dialog", { name: /log workout/i });
    await expect(dialog).toBeVisible({ timeout: 10_000 });

    await assertComboboxOpensAboveBackdrop(
      page,
      dialog,
      /^sort$/i,
      "/log Log Workout → Sort",
    );

    await apiLogout(page);
  });
});
