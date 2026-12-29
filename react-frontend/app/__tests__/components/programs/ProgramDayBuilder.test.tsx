import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";

vi.mock("@/lib/api/library", () => ({
  getLibrary: vi.fn(),
}));
vi.mock("@/lib/api/discover", () => ({
  discover: vi.fn(),
}));
vi.mock("@/lib/api/lookups", () => ({
  getMuscles: vi.fn(),
  getMuscleGroups: vi.fn(),
  getCategories: vi.fn(),
  getBlockTypes: vi.fn(),
  getVisibilityTypes: vi.fn(),
}));
vi.mock("@/lib/api/workouts", () => ({
  getWorkoutCommits: vi.fn(),
}));

import { ProgramDayBuilder } from "@/components/programs/ProgramDayBuilder";
import {
  makeEmptyDay,
  makeRestDay,
  type ProgramDayPickerItem,
} from "@/components/programs/dayTree";
import * as libraryApi from "@/lib/api/library";
import * as discoverApi from "@/lib/api/discover";
import * as lookupsApi from "@/lib/api/lookups";
import * as workoutsApi from "@/lib/api/workouts";
import {
  mockAxiosResponse,
  mockDiscoverResponse,
  mockLibraryResponse,
  mockPaginatedResponse,
} from "@/__tests__/helpers/paginatedMocks";

function harness(children: ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
      mutations: { retry: false },
    },
  });
  return (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe("<ProgramDayBuilder />", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(libraryApi.getLibrary).mockResolvedValue(
      mockLibraryResponse([]),
    );
    vi.mocked(discoverApi.discover).mockResolvedValue(
      mockDiscoverResponse([]),
    );
    vi.mocked(lookupsApi.getMuscles).mockResolvedValue(
      mockAxiosResponse({ data: [] }),
    );
    vi.mocked(lookupsApi.getMuscleGroups).mockResolvedValue(
      mockAxiosResponse({ data: [] }),
    );
    vi.mocked(lookupsApi.getCategories).mockResolvedValue(
      mockAxiosResponse({ data: [] }),
    );
    vi.mocked(workoutsApi.getWorkoutCommits).mockResolvedValue(
      mockPaginatedResponse([]),
    );
  });

  afterEach(() => cleanup());

  it("renders the empty state when there are no days", () => {
    const onChange = vi.fn();
    const { container } = render(
      harness(<ProgramDayBuilder value={[]} onChange={onChange} />)
    );
    expect(
      container.querySelector(".day-builder-empty")
    ).toBeInTheDocument();
  });

  it("renders a training day card with one card in the list", () => {
    const onChange = vi.fn();
    const days: ProgramDayPickerItem[] = [
      {
        uuid: null,
        isRestDay: false,
        items: [
          {
            uuid: null,
            workoutCommitId: 42,
            workoutCommitSnapshot: {
              commitId: 42,
              commitName: "Push v1",
              commitHash: "abc1234",
              workoutId: 7,
              workoutName: "Push Day",
              ownerUsername: "alice",
              workoutSlug: "push-day",
            },
            modifiers: null,
          },
        ],
      },
    ];
    const { container } = render(
      harness(<ProgramDayBuilder value={days} onChange={onChange} />)
    );
    const cards = container.querySelectorAll(".day-builder-card");
    expect(cards).toHaveLength(1);
    // Item body carries the workout name.
    const itemTitle = container.querySelector(".day-builder-item-title");
    expect(itemTitle?.textContent).toBe("Push Day");
    const itemMeta = container.querySelector(".day-builder-item-meta");
    expect(itemMeta?.textContent).toContain("Push v1");
    expect(itemMeta?.textContent).toContain("abc1234");
  });

  it("renders a rest day card with the rest badge + rest message", () => {
    const onChange = vi.fn();
    const { container } = render(
      harness(
        <ProgramDayBuilder value={[makeRestDay()]} onChange={onChange} />
      )
    );
    expect(
      container.querySelector(".day-builder-rest-badge")
    ).toBeInTheDocument();
    expect(
      container.querySelector(".day-builder-rest-message")?.textContent
    ).toMatch(/No workouts scheduled/i);
  });

  it("toggles between Index and Weekday view modes", () => {
    const onChange = vi.fn();
    const days: ProgramDayPickerItem[] = [makeEmptyDay()];
    const { container } = render(
      harness(<ProgramDayBuilder value={days} onChange={onChange} />)
    );
    const labelEl = () =>
      container.querySelector(".day-builder-label")?.textContent ?? "";
    expect(labelEl()).toBe("Day 1");
    // Click the Weekday tab
    const weekdayTab = container.querySelectorAll(
      ".day-builder-view-button"
    )[1] as HTMLButtonElement;
    fireEvent.click(weekdayTab);
    expect(labelEl()).toContain("Mon");
    expect(labelEl()).toContain("week 1");
  });

  it("'Add Day' button emits a new training day", () => {
    const onChange = vi.fn();
    const { container } = render(
      harness(<ProgramDayBuilder value={[]} onChange={onChange} />)
    );
    const addDayButton = [
      ...container.querySelectorAll(".day-builder-add-affordances button"),
    ].find((b) => b.textContent?.includes("Add Day")) as HTMLButtonElement;
    fireEvent.click(addDayButton);
    const next = onChange.mock.calls[0][0] as ProgramDayPickerItem[];
    expect(next).toHaveLength(1);
    expect(next[0].isRestDay).toBe(false);
  });

  it("'Add Rest Day' button emits a new rest day", () => {
    const onChange = vi.fn();
    const { container } = render(
      harness(<ProgramDayBuilder value={[]} onChange={onChange} />)
    );
    const addRest = [
      ...container.querySelectorAll(".day-builder-add-affordances button"),
    ].find((b) =>
      b.textContent?.includes("Add Rest Day")
    ) as HTMLButtonElement;
    fireEvent.click(addRest);
    const next = onChange.mock.calls[0][0] as ProgramDayPickerItem[];
    expect(next[0].isRestDay).toBe(true);
  });

  it("move-down arrow on the first day reorders the list", () => {
    const onChange = vi.fn();
    const days: ProgramDayPickerItem[] = [
      { uuid: "a", isRestDay: false, items: [] },
      { uuid: "b", isRestDay: false, items: [] },
    ];
    const { container } = render(
      harness(<ProgramDayBuilder value={days} onChange={onChange} />)
    );
    const moveDownButtons = container.querySelectorAll(
      '[aria-label="Move day down"]'
    );
    fireEvent.click(moveDownButtons[0] as HTMLButtonElement);
    const next = onChange.mock.calls[0][0] as ProgramDayPickerItem[];
    expect(next.map((d) => d.uuid)).toEqual(["b", "a"]);
  });

  it("rest-toggle button flips the day kind", () => {
    const onChange = vi.fn();
    const days: ProgramDayPickerItem[] = [
      { uuid: null, isRestDay: false, items: [] },
    ];
    const { container } = render(
      harness(<ProgramDayBuilder value={days} onChange={onChange} />)
    );
    const toggle = container.querySelector(
      '[aria-label="Mark as rest day"]'
    ) as HTMLButtonElement;
    fireEvent.click(toggle);
    const next = onChange.mock.calls[0][0] as ProgramDayPickerItem[];
    expect(next[0].isRestDay).toBe(true);
  });

  it("remove-day button opens a confirm dialog and calls onChange on confirm", () => {
    const onChange = vi.fn();
    const days: ProgramDayPickerItem[] = [
      { uuid: "a", isRestDay: false, items: [] },
      { uuid: "b", isRestDay: false, items: [] },
    ];
    const { container } = render(
      harness(<ProgramDayBuilder value={days} onChange={onChange} />)
    );
    const removeButtons = container.querySelectorAll(
      '[aria-label="Remove day"]'
    );
    fireEvent.click(removeButtons[0] as HTMLButtonElement);
    // Confirm dialog renders via the ConfirmDialog primitive. The
    // confirm button is labelled "Remove".
    const confirmBtn = [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Remove"
    ) as HTMLButtonElement;
    expect(confirmBtn).toBeDefined();
    fireEvent.click(confirmBtn);
    const next = onChange.mock.calls[0][0] as ProgramDayPickerItem[];
    expect(next.map((d) => d.uuid)).toEqual(["b"]);
  });

  it("disabled mode disables all add buttons", () => {
    const onChange = vi.fn();
    const days: ProgramDayPickerItem[] = [makeEmptyDay()];
    const { container } = render(
      harness(
        <ProgramDayBuilder value={days} onChange={onChange} disabled />
      )
    );
    const buttons = container.querySelectorAll(
      ".day-builder-add-affordances button"
    );
    buttons.forEach((btn) => {
      expect((btn as HTMLButtonElement).disabled).toBe(true);
    });
  });

  it("shows the 'existing' badge for day + item inherited from parent commit", () => {
    const onChange = vi.fn();
    const days: ProgramDayPickerItem[] = [
      {
        uuid: "parent-day",
        isRestDay: false,
        items: [
          {
            uuid: "parent-item",
            workoutCommitId: 1,
            workoutCommitSnapshot: {
              commitId: 1,
              commitName: "v1",
              commitHash: "",
              workoutId: 1,
              workoutName: "W",
              ownerUsername: "alice",
              workoutSlug: "w",
            },
            modifiers: null,
          },
        ],
      },
    ];
    const parentUuids = new Set(["parent-day", "parent-item"]);
    const { container } = render(
      harness(
        <ProgramDayBuilder
          value={days}
          onChange={onChange}
          parentUuids={parentUuids}
        />
      )
    );
    const badges = container.querySelectorAll(".day-builder-existing-badge");
    expect(badges).toHaveLength(2);
  });

  it("counts modifiers on a day item", () => {
    const onChange = vi.fn();
    const days: ProgramDayPickerItem[] = [
      {
        uuid: null,
        isRestDay: false,
        items: [
          {
            uuid: null,
            workoutCommitId: 42,
            workoutCommitSnapshot: {
              commitId: 42,
              commitName: "v1",
              commitHash: "",
              workoutId: 1,
              workoutName: "W",
              ownerUsername: "alice",
              workoutSlug: "w",
            },
            modifiers: {
              modifiers: [
                {
                  target_uuid: "b",
                  target_type: "block",
                  field: "sets",
                  delta: -1,
                },
                {
                  target_uuid: "e",
                  target_type: "exercise",
                  field: "target_rep_range_max",
                  delta: 2,
                },
              ],
            },
          },
        ],
      },
    ];
    const { container } = render(
      harness(<ProgramDayBuilder value={days} onChange={onChange} />)
    );
    expect(
      container.querySelector(".day-builder-item-modifiers")?.textContent
    ).toContain("2 modifiers");
  });

  // ── H.7.2: WorkoutPickerDialog rewire ────────────────────────────

  it("opens the WorkoutPickerDialog with <UnifiedFilterPanel variant='picker'> when Add workout is clicked", async () => {
    const onChange = vi.fn();
    const days: ProgramDayPickerItem[] = [makeEmptyDay()];
    render(
      harness(<ProgramDayBuilder value={days} onChange={onChange} />),
    );
    fireEvent.click(screen.getAllByRole("button", { name: /add workout/i })[0]);
    await waitFor(() => {
      expect(
        screen.getByRole("complementary", {
          name: /program day workout picker filters/i,
        }),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByRole("tab", { name: /my library/i }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it("routes to getLibrary({types:'workout', is_library:'true'}) on open", async () => {
    const onChange = vi.fn();
    const days: ProgramDayPickerItem[] = [makeEmptyDay()];
    render(
      harness(<ProgramDayBuilder value={days} onChange={onChange} />),
    );
    fireEvent.click(screen.getAllByRole("button", { name: /add workout/i })[0]);
    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());
    const first = vi.mocked(libraryApi.getLibrary).mock.calls[0][0]!;
    expect(first.types).toBe("workout");
    expect(first.is_library).toBe("true");
    expect(discoverApi.discover).not.toHaveBeenCalled();
  });

  it("routes to discover({types:'workout'}) when source flips to Public", async () => {
    const onChange = vi.fn();
    const days: ProgramDayPickerItem[] = [makeEmptyDay()];
    render(
      harness(<ProgramDayBuilder value={days} onChange={onChange} />),
    );
    fireEvent.click(screen.getAllByRole("button", { name: /add workout/i })[0]);
    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("tab", { name: /^public$/i }));
    await waitFor(() => expect(discoverApi.discover).toHaveBeenCalled());
    expect(
      vi.mocked(discoverApi.discover).mock.calls[0][0]?.types,
    ).toBe("workout");
  });
});
