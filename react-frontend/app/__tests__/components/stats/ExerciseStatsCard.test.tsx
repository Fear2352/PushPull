import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ExerciseStatsCard } from "@/components/stats/ExerciseStatsCard";
import type { ExerciseSummary } from "@/lib/api/stats";
import { WEIGHT_UNIT_STORAGE_KEY } from "@/lib/hooks/useWeightUnit";

// The card lazy-loads the Recharts chart component via `next/dynamic` —
// the tests below don't expand any card, so Recharts isn't imported.

function makeSummary(overrides: Partial<ExerciseSummary> = {}): ExerciseSummary {
  return {
    exercise: {
      id: 42,
      name: "Bench Press",
      slug: "bench-press",
      creator: { username: "alice" },
      deleted_at: null,
      muscles: [
        {
          muscle_id: 1,
          muscle_name: "Chest",
          category_id: 1,
          category_name: "primary",
        },
        {
          muscle_id: 2,
          muscle_name: "Triceps",
          category_id: 2,
          category_name: "secondary",
        },
      ],
    },
    total_volume: 1600,
    total_sets: 12,
    last_logged_at: "2026-04-05",
    best_set: { weight: 100, reps: 5, date: "2026-04-01" },
    true_1rm: null,
    estimated_1rm: {
      weight: 100,
      reps: 5,
      estimated_1rm: 116.67,
      date: "2026-04-01",
    },
    ...overrides,
  };
}

function renderWithClient(summary: ExerciseSummary) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <ExerciseStatsCard summary={summary} />
    </QueryClientProvider>,
  );
}

describe("ExerciseStatsCard", () => {
  beforeEach(() => {
    window.localStorage.setItem(WEIGHT_UNIT_STORAGE_KEY, "kg");
  });

  afterEach(() => {
    cleanup();
    window.localStorage.removeItem(WEIGHT_UNIT_STORAGE_KEY);
  });

  it("renders the exercise name, best set, and volume", () => {
    renderWithClient(makeSummary());
    expect(screen.getByText("Bench Press")).toBeInTheDocument();
    expect(screen.getByText("100 kg × 5")).toBeInTheDocument();
    // Volume cell shows the number + sets sub-label.
    expect(screen.getByText(/1,600/)).toBeInTheDocument();
    expect(screen.getByText(/\(12 sets\)/)).toBeInTheDocument();
  });

  it("shows 'Est. 1RM' label when true_1rm is null (plan 18.8)", () => {
    renderWithClient(makeSummary());
    // "Est. 1RM" label in the metrics row.
    expect(screen.getByText("Est. 1RM")).toBeInTheDocument();
    // Value is the Epley estimate — 116.67 rounds to 116.7 in kg display.
    expect(screen.getByText("116.7 kg")).toBeInTheDocument();
  });

  it("shows '1RM' label when true_1rm is populated (plan 18.8)", () => {
    renderWithClient(
      makeSummary({
        true_1rm: { weight: 120, reps: 1, date: "2026-04-03" },
      }),
    );
    expect(screen.getByText("1RM")).toBeInTheDocument();
    expect(screen.getByText("120 kg")).toBeInTheDocument();
    // Est. 1RM label should NOT appear when true 1RM exists.
    expect(screen.queryByText("Est. 1RM")).not.toBeInTheDocument();
  });

  it("renders muscle tags and sorts them by category (primary first)", () => {
    const { container } = renderWithClient(
      makeSummary({
        exercise: {
          id: 42,
          name: "Bench Press",
          slug: "bench-press",
          creator: { username: "alice" },
          deleted_at: null,
          muscles: [
            {
              muscle_id: 2,
              muscle_name: "Triceps",
              category_id: 2,
              category_name: "secondary",
            },
            {
              muscle_id: 1,
              muscle_name: "Chest",
              category_id: 1,
              category_name: "primary",
            },
          ],
        },
      }),
    );
    const tags = container.querySelectorAll(".exercise-stats-card-muscle-tag");
    // Primary comes first even though it was passed second.
    expect(tags[0].textContent).toBe("Chest");
    expect(tags[1].textContent).toBe("Triceps");
  });

  it("renders the +N overflow label when there are more than 4 muscles", () => {
    renderWithClient(
      makeSummary({
        exercise: {
          id: 42,
          name: "Bench Press",
          slug: "bench-press",
          creator: { username: "alice" },
          deleted_at: null,
          muscles: [
            { muscle_id: 1, muscle_name: "Chest", category_id: 1, category_name: "primary" },
            { muscle_id: 2, muscle_name: "Triceps", category_id: 2, category_name: "secondary" },
            { muscle_id: 3, muscle_name: "Front Delts", category_id: 2, category_name: "secondary" },
            { muscle_id: 4, muscle_name: "Serratus", category_id: 3, category_name: "stabilizer" },
            { muscle_id: 5, muscle_name: "Core", category_id: 3, category_name: "stabilizer" },
            { muscle_id: 6, muscle_name: "Lats", category_id: 3, category_name: "stabilizer" },
          ],
        },
      }),
    );
    // 6 muscles total, MAX_VISIBLE_MUSCLES = 4 → "+2 more"
    expect(screen.getByText("+2 more")).toBeInTheDocument();
  });

  it("renders soft-deleted exercises with '[deleted]' label and no detail link (plan 18.12)", () => {
    const { container } = renderWithClient(
      makeSummary({
        exercise: {
          id: 42,
          name: "Bench Press",
          slug: "bench-press",
          creator: { username: "alice" },
          deleted_at: "2026-04-05T10:00:00Z",
          muscles: [],
        },
      }),
    );
    expect(screen.getByText(/\[deleted\]/)).toBeInTheDocument();
    // No arrow link rendered for deleted exercises.
    const arrowLink = container.querySelector(
      ".exercise-stats-card-detail-link",
    );
    expect(arrowLink).toBeNull();
    // The name span should carry data-deleted.
    const nameSpan = container.querySelector('[data-deleted="true"]');
    expect(nameSpan).not.toBeNull();
  });

  it("renders a detail-page arrow link for non-deleted exercises", () => {
    const { container } = renderWithClient(makeSummary());
    const link = container.querySelector(
      ".exercise-stats-card-detail-link",
    ) as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.getAttribute("href")).toBe("/stats/users/alice/exercises/bench-press");
  });

  /*
   * Phase 6.3.2 (MT-23): the detail wrapper is always present so the
   * card can animate open/close via grid-template-rows: 0fr → 1fr.
   * The inner ExpandedStats only mounts when expanded so the per-
   * exercise stats fetch doesn't fire on every collapsed card.
   */
  it("renders the detail wrapper in the collapsed state and toggles data-expanded on click", () => {
    const { container } = renderWithClient(makeSummary());
    const wrap = container.querySelector(".exercise-stats-card-detail-wrap");
    expect(wrap).not.toBeNull();
    expect(wrap?.getAttribute("data-expanded")).toBeNull();
    expect(wrap?.getAttribute("aria-hidden")).toBe("true");
    // Detail panel itself is empty when collapsed (ExpandedStats is gated).
    const detail = wrap!.querySelector(".exercise-stats-card-detail");
    expect(detail?.children.length ?? 0).toBe(0);

    const summaryButton = container.querySelector(
      ".exercise-stats-card-summary",
    ) as HTMLButtonElement;
    fireEvent.click(summaryButton);
    expect(wrap?.getAttribute("data-expanded")).toBe("true");
    expect(wrap?.getAttribute("aria-hidden")).toBe("false");
  });

  it("converts weights to lbs when the weight unit preference is lbs", () => {
    window.localStorage.setItem(WEIGHT_UNIT_STORAGE_KEY, "lbs");
    renderWithClient(
      makeSummary({ best_set: { weight: 100, reps: 5, date: "2026-04-01" } }),
    );
    // 100 kg × 2.20462 = 220.462 → rounds to 220.5 lbs.
    expect(screen.getByText(/220\.5 lbs/)).toBeInTheDocument();
  });
});
