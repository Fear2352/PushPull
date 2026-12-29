import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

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

import {
  BundleExercisePicker,
  computeBundlePickerReorder,
  pickerToInput,
  type PickerItem,
} from "@/components/bundles/BundleExercisePicker";
import * as libraryApi from "@/lib/api/library";
import * as discoverApi from "@/lib/api/discover";
import * as lookupsApi from "@/lib/api/lookups";
import {
  mockAxiosResponse,
  mockDiscoverResponse,
  mockLibraryResponse,
} from "@/__tests__/helpers/paginatedMocks";
import type { Exercise } from "@/lib/types";

function makeExercise(id: number, name: string): Exercise {
  return {
    id,
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    description: `${name} description`,
    creator: { id: 1, username: "tester" },
    visibility_type_id: 1,
    visibility: "public",
    is_forked: false,
    forked_origin_id: null,
    is_library: true,
    muscles: [],
    stars_count: 0,
    is_starred: false,
    forks_count: 0,
    created_at: "2026-04-01T00:00:00Z",
    updated_at: "2026-04-01T00:00:00Z",
  };
}

function harness() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }
  return { client, Wrapper };
}

describe("BundleExercisePicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: empty exercise library. Tests override per case.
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
  });
  afterEach(() => cleanup());

  it("shows empty selection placeholder when value is empty", async () => {
    const { Wrapper } = harness();
    render(
      <BundleExercisePicker value={[]} onChange={() => {}} />,
      { wrapper: Wrapper }
    );
    expect(
      screen.getByText(/no exercises yet/i)
    ).toBeInTheDocument();
  });

  it("renders results from the exercise library and can add one", async () => {
    const ex1 = makeExercise(1, "Squat");
    const ex2 = makeExercise(2, "Deadlift");
    vi.mocked(libraryApi.getLibrary).mockResolvedValue(
      mockLibraryResponse([
        { type: "exercise", data: ex1 },
        { type: "exercise", data: ex2 },
      ]),
    );

    const onChange = vi.fn();
    const { Wrapper } = harness();
    render(
      <BundleExercisePicker value={[]} onChange={onChange} />,
      { wrapper: Wrapper }
    );

    await waitFor(() => {
      expect(screen.getByText("Squat")).toBeInTheDocument();
      expect(screen.getByText("Deadlift")).toBeInTheDocument();
    });

    // Click the Add button next to Squat.
    const addButtons = screen.getAllByRole("button", { name: /^add$/i });
    fireEvent.click(addButtons[0]);

    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ uuid: null, exercise: ex1 }),
    ]);
  });

  it("marks already-picked exercises and disables re-adding", async () => {
    const ex1 = makeExercise(1, "Squat");
    vi.mocked(libraryApi.getLibrary).mockResolvedValue(
      mockLibraryResponse([{ type: "exercise", data: ex1 }]),
    );

    const value: PickerItem[] = [{ uuid: null, exercise: ex1 }];
    const { Wrapper } = harness();
    render(
      <BundleExercisePicker value={value} onChange={() => {}} />,
      { wrapper: Wrapper }
    );
    await waitFor(() => {
      // The results list button changes from "Add" to "Added" (disabled)
      // when the exercise is already in the value array.
      expect(screen.getByRole("button", { name: /^added$/i })).toBeDisabled();
    });
  });

  it("removes an item when the remove button is clicked", async () => {
    const ex1 = makeExercise(1, "Squat");
    const ex2 = makeExercise(2, "Deadlift");
    const value: PickerItem[] = [
      { uuid: null, exercise: ex1 },
      { uuid: null, exercise: ex2 },
    ];
    const onChange = vi.fn();
    const { Wrapper } = harness();
    render(
      <BundleExercisePicker value={value} onChange={onChange} />,
      { wrapper: Wrapper }
    );
    fireEvent.click(screen.getByRole("button", { name: /remove squat/i }));
    expect(onChange).toHaveBeenCalledWith([
      { uuid: null, exercise: ex2 },
    ]);
  });

  it("renders a drag handle for every selected row and no click-up arrows", async () => {
    const ex1 = makeExercise(1, "Squat");
    const ex2 = makeExercise(2, "Deadlift");
    const value: PickerItem[] = [
      { uuid: null, exercise: ex1 },
      { uuid: null, exercise: ex2 },
    ];
    const { Wrapper } = harness();
    render(
      <BundleExercisePicker value={value} onChange={() => {}} />,
      { wrapper: Wrapper }
    );
    // One handle per row, addressable for keyboard users.
    expect(
      screen.getByRole("button", { name: /drag squat/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /drag deadlift/i })
    ).toBeInTheDocument();
    // Click-up arrows removed — MT-72 closed.
    expect(
      screen.queryByRole("button", { name: /move squat up/i })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /move deadlift down/i })
    ).toBeNull();
  });

  it("shows 'existing' badge for items whose uuid is in parentUuids", async () => {
    const ex1 = makeExercise(1, "Squat");
    const value: PickerItem[] = [
      { uuid: "uuid-1", exercise: ex1 },
    ];
    const parentUuids = new Set(["uuid-1"]);
    const { Wrapper } = harness();
    render(
      <BundleExercisePicker
        value={value}
        onChange={() => {}}
        parentUuids={parentUuids}
      />,
      { wrapper: Wrapper }
    );
    expect(screen.getByText(/existing/i)).toBeInTheDocument();
  });

  it("shows 'new' badge for items with null uuid", async () => {
    const ex1 = makeExercise(1, "Squat");
    const value: PickerItem[] = [{ uuid: null, exercise: ex1 }];
    const { Wrapper } = harness();
    render(
      <BundleExercisePicker value={value} onChange={() => {}} />,
      { wrapper: Wrapper }
    );
    expect(screen.getByText(/^new$/i)).toBeInTheDocument();
  });

  it("disables every action when disabled prop is true", async () => {
    const ex1 = makeExercise(1, "Squat");
    const value: PickerItem[] = [{ uuid: null, exercise: ex1 }];
    const { Wrapper } = harness();
    render(
      <BundleExercisePicker value={value} onChange={() => {}} disabled={true} />,
      { wrapper: Wrapper }
    );
    expect(screen.getByRole("button", { name: /remove squat/i })).toBeDisabled();
  });

  // ── H.6.2: UnifiedFilterPanel variant="picker" rewire ────────────────

  it("mounts <UnifiedFilterPanel variant='picker'> with scoped aria-label", async () => {
    const { Wrapper } = harness();
    render(<BundleExercisePicker value={[]} onChange={() => {}} />, {
      wrapper: Wrapper,
    });
    expect(
      screen.getByRole("complementary", {
        name: /bundle exercise picker filters/i,
      }),
    ).toBeInTheDocument();
    // types slot stays locked to "exercise" (not rendered as a chip row).
    expect(
      screen.queryByRole("group", { name: /asset types/i }),
    ).toBeNull();
  });

  it("defaults to getLibrary(is_library='true', types='exercise')", async () => {
    const { Wrapper } = harness();
    render(<BundleExercisePicker value={[]} onChange={() => {}} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => {
      expect(libraryApi.getLibrary).toHaveBeenCalled();
    });
    const firstCall = vi.mocked(libraryApi.getLibrary).mock.calls[0][0]!;
    expect(firstCall.is_library).toBe("true");
    expect(firstCall.types).toBe("exercise");
    expect(discoverApi.discover).not.toHaveBeenCalled();
  });

  it("swaps to discover when the 'Public' source pill is clicked", async () => {
    const { Wrapper } = harness();
    render(<BundleExercisePicker value={[]} onChange={() => {}} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("tab", { name: /^public$/i }));
    await waitFor(() => expect(discoverApi.discover).toHaveBeenCalled());
    expect(
      vi.mocked(discoverApi.discover).mock.calls[0][0]?.types,
    ).toBe("exercise");
  });

  it("routes getLibrary(is_library='false') when the 'Hidden' pill is clicked", async () => {
    const { Wrapper } = harness();
    render(<BundleExercisePicker value={[]} onChange={() => {}} />, {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(libraryApi.getLibrary).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("tab", { name: /^hidden$/i }));
    await waitFor(() => {
      const call = vi
        .mocked(libraryApi.getLibrary)
        .mock.calls.find((c) => c[0]?.is_library === "false");
      expect(call).toBeDefined();
    });
  });
});

describe("computeBundlePickerReorder", () => {
  const ex1 = makeExercise(1, "Squat");
  const ex2 = makeExercise(2, "Deadlift");
  const ex3 = makeExercise(3, "Bench");
  const value: PickerItem[] = [
    { uuid: null, exercise: ex1 },
    { uuid: null, exercise: ex2 },
    { uuid: null, exercise: ex3 },
  ];

  it("returns input unchanged when overId is null", () => {
    expect(computeBundlePickerReorder(value, "1", null)).toBe(value);
  });

  it("returns input unchanged when active === over (drop-to-origin)", () => {
    expect(computeBundlePickerReorder(value, "2", "2")).toBe(value);
  });

  it("returns input unchanged when either id is unknown", () => {
    expect(computeBundlePickerReorder(value, "99", "1")).toBe(value);
    expect(computeBundlePickerReorder(value, "1", "99")).toBe(value);
  });

  it("moves active to over's slot via arrayMove", () => {
    const result = computeBundlePickerReorder(value, "3", "1");
    expect(result.map((i) => i.exercise.id)).toEqual([3, 1, 2]);
  });

  it("supports moving up the list", () => {
    const result = computeBundlePickerReorder(value, "2", "1");
    expect(result.map((i) => i.exercise.id)).toEqual([2, 1, 3]);
  });
});

describe("pickerToInput", () => {
  it("maps PickerItem[] to BundleExerciseInput[] preserving uuid", () => {
    const ex1 = makeExercise(1, "Squat");
    const ex2 = makeExercise(2, "Deadlift");
    const value: PickerItem[] = [
      { uuid: "uuid-1", exercise: ex1 },
      { uuid: null, exercise: ex2 },
    ];
    const result = pickerToInput(value);
    expect(result).toEqual([
      { uuid: "uuid-1", exercise_id: 1 },
      { uuid: null, exercise_id: 2 },
    ]);
  });
});
