import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
} from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// --- URL state mock ---------------------------------------------------------
// Stateful URL mock so `router.replace('?types=exercise')` is visible to
// the next `useSearchParams()` read. This is the same pattern used by
// the library hub + starred client integration tests.
let urlSearch = "";
const replaceMock = vi.fn((href: string) => {
  if (href.startsWith("?")) {
    urlSearch = href.slice(1);
  } else if (href === "?") {
    urlSearch = "";
  } else if (href.startsWith("/")) {
    const qIdx = href.indexOf("?");
    urlSearch = qIdx >= 0 ? href.slice(qIdx + 1) : "";
  } else {
    urlSearch = href;
  }
});
const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    back: vi.fn(),
    replace: replaceMock,
  }),
  useSearchParams: () => new URLSearchParams(urlSearch),
}));

// --- Lookup hooks mock ------------------------------------------------------
const MUSCLES = [
  { id: 1, name: "chest" },
  { id: 2, name: "biceps" },
];
const CATEGORIES = [
  { id: 1, name: "primary" },
  { id: 2, name: "secondary" },
];

vi.mock("@/lib/hooks/useLookups", () => ({
  useMuscles: () => ({ data: MUSCLES }),
  useMuscleGroups: () => ({ data: [] }),
  useCategories: () => ({ data: CATEGORIES }),
}));

// --- Auth mock --------------------------------------------------------------
vi.mock("@/lib/context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: 42, username: "alice" },
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
  }),
}));

// --- Discover API mock ------------------------------------------------------
vi.mock("@/lib/api/discover", () => ({
  discover: vi.fn(),
}));

import DiscoverClient from "@/app/(app)/discover/DiscoverClient";
import * as discoverApi from "@/lib/api/discover";
import type {
  DiscoverItem,
  DiscoverResponse,
} from "@/lib/types/discover";
import type { Exercise, ExerciseBundle, Workout } from "@/lib/types";

function ax<T>(data: T) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {} as never,
  };
}

function exercise(overrides: Partial<Exercise> = {}): Exercise {
  return {
    id: 1,
    name: "Bench Press",
    slug: "bench-press",
    description: "Heavy compound press",
    creator: { id: 42, username: "alice" },
    visibility_type_id: 1,
    visibility: "public",
    is_forked: false,
    forked_origin_id: null,
    is_library: true,
    muscles: [],
    stars_count: 12,
    is_starred: false,
    forks_count: 3,
    created_at: "2026-04-01T00:00:00Z",
    updated_at: "2026-04-08T00:00:00Z",
    ...overrides,
  };
}

function bundle(overrides: Partial<ExerciseBundle> = {}): ExerciseBundle {
  return {
    id: 5,
    name: "Pull Day Bundle",
    slug: "pull-day-bundle",
    description: null,
    creator: { id: 42, username: "alice" },
    visibility_type_id: 1,
    visibility: "public",
    is_forked: false,
    forked_origin_id: null,
    is_library: true,
    stars_count: 8,
    is_starred: false,
    forks_count: 1,
    latest_commit: null,
    created_at: "2026-04-02T00:00:00Z",
    updated_at: "2026-04-09T00:00:00Z",
    ...overrides,
  };
}

function workout(overrides: Partial<Workout> = {}): Workout {
  return {
    id: 9,
    name: "Leg Day",
    slug: "leg-day",
    description: null,
    creator: { id: 99, username: "bob" },
    visibility_type_id: 1,
    visibility: "public",
    is_forked: false,
    forked_origin_id: null,
    is_library: true,
    stars_count: 0,
    is_starred: false,
    forks_count: 0,
    latest_commit: null,
    created_at: "2026-04-03T00:00:00Z",
    updated_at: "2026-04-09T00:00:00Z",
    ...overrides,
  } as Workout;
}

function discoverResponse(
  items: DiscoverItem[],
  opts: {
    hasMore?: boolean;
    nextCursor?: string | null;
    warnings?: string[];
    typesIncluded?: ("exercise" | "bundle" | "workout" | "program")[];
  } = {}
): DiscoverResponse {
  return {
    data: items,
    next_cursor: opts.nextCursor ?? null,
    has_more: opts.hasMore ?? false,
    types_included: opts.typesIncluded ?? [
      "exercise",
      "bundle",
      "workout",
      "program",
    ],
    warnings: opts.warnings ?? [],
  };
}

function harness() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
      mutations: { retry: false },
    },
  });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

beforeEach(() => {
  urlSearch = "";
  replaceMock.mockClear();
  pushMock.mockClear();
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("DiscoverClient — initial render", () => {
  it("renders the page header, search input, and filter panel", async () => {
    vi.mocked(discoverApi.discover).mockResolvedValue(
      ax(discoverResponse([])) as Awaited<
        ReturnType<typeof discoverApi.discover>
      >
    );

    render(<DiscoverClient />, { wrapper: harness() });

    expect(
      await screen.findByRole("heading", { name: "Discover" })
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Search discover")).toBeInTheDocument();
    expect(screen.getByLabelText("Discover filters")).toBeInTheDocument();
  });

  it("renders the empty state when the feed is empty", async () => {
    vi.mocked(discoverApi.discover).mockResolvedValue(
      ax(discoverResponse([])) as Awaited<
        ReturnType<typeof discoverApi.discover>
      >
    );

    render(<DiscoverClient />, { wrapper: harness() });

    expect(
      await screen.findByRole("heading", { name: /No public assets yet/i })
    ).toBeInTheDocument();
  });
});

describe("DiscoverClient — mixed feed rendering", () => {
  it("renders exercise, bundle, and workout cards from a single mixed page", async () => {
    vi.mocked(discoverApi.discover).mockResolvedValue(
      ax(
        discoverResponse([
          { type: "exercise", data: exercise() },
          { type: "bundle", data: bundle() },
          { type: "workout", data: workout() },
        ])
      ) as Awaited<ReturnType<typeof discoverApi.discover>>
    );

    render(<DiscoverClient />, { wrapper: harness() });

    expect(await screen.findByText("Bench Press")).toBeInTheDocument();
    expect(screen.getByText("Pull Day Bundle")).toBeInTheDocument();
    expect(screen.getByText("Leg Day")).toBeInTheDocument();
  });

  it("dedupes items across pages by (type, id)", async () => {
    const firstPage = discoverResponse(
      [{ type: "exercise", data: exercise({ id: 1 }) }],
      { hasMore: false }
    );
    vi.mocked(discoverApi.discover).mockResolvedValue(
      ax(firstPage) as Awaited<ReturnType<typeof discoverApi.discover>>
    );

    render(<DiscoverClient />, { wrapper: harness() });

    const matches = await screen.findAllByText("Bench Press");
    expect(matches).toHaveLength(1);
  });
});

describe("DiscoverClient — filter panel → URL sync", () => {
  it("toggling a type chip writes to the URL via router.replace", async () => {
    vi.mocked(discoverApi.discover).mockResolvedValue(
      ax(discoverResponse([])) as Awaited<
        ReturnType<typeof discoverApi.discover>
      >
    );

    render(<DiscoverClient />, { wrapper: harness() });

    await screen.findByLabelText("Discover filters");

    fireEvent.click(screen.getByRole("checkbox", { name: "Bundle" }));

    expect(replaceMock).toHaveBeenCalled();
    const lastCall = replaceMock.mock.lastCall?.[0] as string;
    expect(lastCall).toContain("types=bundle");
  });

  it("changing sort in the panel updates the URL", async () => {
    vi.mocked(discoverApi.discover).mockResolvedValue(
      ax(discoverResponse([])) as Awaited<
        ReturnType<typeof discoverApi.discover>
      >
    );

    render(<DiscoverClient />, { wrapper: harness() });

    await screen.findByLabelText("Discover filters");

    // Phase 48 swapped the panel sort to a `<Select>`. Phase 57.8 fixes
    // MT-170 by porting this assertion from `fireEvent.change` (which
    // targeted the dead native `<select>`) to the canonical
    // `role="combobox"` open + click-option pattern that
    // UnifiedFilterPanel's own tests use (see `selectOptionByLabel`).
    fireEvent.click(screen.getByRole("combobox", { name: "Sort" }));
    fireEvent.click(screen.getByRole("option", { name: "Most starred" }));

    const lastCall = replaceMock.mock.lastCall?.[0] as string;
    expect(lastCall).toContain("sort=most_starred");
  });
});

describe("DiscoverClient — initial URL rehydration", () => {
  it("reads filters from the URL and passes them to the discover() call", async () => {
    urlSearch = "types=exercise&sort=most_starred&exercise_muscles=chest";
    vi.mocked(discoverApi.discover).mockResolvedValue(
      ax(discoverResponse([])) as Awaited<
        ReturnType<typeof discoverApi.discover>
      >
    );

    render(<DiscoverClient />, { wrapper: harness() });

    await waitFor(() => {
      expect(discoverApi.discover).toHaveBeenCalled();
    });

    const call = vi.mocked(discoverApi.discover).mock.calls[0]?.[0];
    expect(call).toMatchObject({
      types: "exercise",
      sort: "most_starred",
      exercise_muscles: "chest",
    });
  });
});

describe("DiscoverClient — backend warnings banner", () => {
  it("renders backend warnings from the latest page", async () => {
    vi.mocked(discoverApi.discover).mockResolvedValue(
      ax(
        discoverResponse([], {
          warnings: ["Some muscle names were not recognised"],
        })
      ) as Awaited<ReturnType<typeof discoverApi.discover>>
    );

    render(<DiscoverClient />, { wrapper: harness() });

    expect(
      await screen.findByText("Some muscle names were not recognised")
    ).toBeInTheDocument();
  });
});

describe("DiscoverClient — plain-text search slot", () => {
  // Library + Filter Rework Phase E (2026-04-24): the top
  // `<SearchAutocomplete>` + its GitHub-style parser were removed. The
  // panel's `search` slot now owns the search affordance and pushes the
  // raw string to `?search=` after a 300 ms debounce — no parsing, no
  // token-warning surface.
  it("typing in the panel search slot pushes the raw value to ?search=", async () => {
    vi.mocked(discoverApi.discover).mockResolvedValue(
      ax(discoverResponse([])) as Awaited<
        ReturnType<typeof discoverApi.discover>
      >
    );

    render(<DiscoverClient />, { wrapper: harness() });

    const input = await screen.findByLabelText("Search discover");
    // The raw value is NOT parsed — typing a colon token is preserved
    // verbatim in the URL, not exploded into `types=workout` etc.
    fireEvent.change(input, { target: { value: "type:workout" } });

    await waitFor(
      () => {
        const lastCall = replaceMock.mock.lastCall?.[0] as string | undefined;
        expect(lastCall).toBeDefined();
        expect(lastCall).toContain("search=type");
        expect(lastCall).not.toContain("types=workout");
      },
      { timeout: 2_000 },
    );
  });
});

describe("DiscoverClient — infinite scroll", () => {
  it("shows 'You've reached the end.' when has_more=false and items>0", async () => {
    vi.mocked(discoverApi.discover).mockResolvedValue(
      ax(
        discoverResponse(
          [{ type: "exercise", data: exercise() }],
          { hasMore: false }
        )
      ) as Awaited<ReturnType<typeof discoverApi.discover>>
    );

    render(<DiscoverClient />, { wrapper: harness() });

    expect(await screen.findByText("Bench Press")).toBeInTheDocument();
    expect(screen.getByText(/You've reached the end\./)).toBeInTheDocument();
  });
});
