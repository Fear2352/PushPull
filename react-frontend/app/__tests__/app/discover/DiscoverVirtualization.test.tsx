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
  waitFor,
  act,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * Feature 07 — Virtualized infinite scroll integration tests.
 *
 * These tests cover the virtualizer-specific behavior added in Feature
 * 07. They complement `DiscoverClient.test.tsx`, which remains the
 * owner of the core discover behavior (parser warnings, filter→URL
 * sync, empty state, initial URL rehydration).
 *
 * Happy-dom caveats:
 *
 *   - No real layout geometry. `clientWidth` defaults to 0, so the
 *     column-count hook falls back to 1 column. This is fine for
 *     testing virtualization count reduction: with 1 column, a large
 *     dataset still produces many more rows than the viewport can hold.
 *   - `window.innerHeight` defaults to 768 (happy-dom constant).
 *   - `IntersectionObserver` must be shimmed. We reuse the fake
 *     pattern from `InfiniteScrollSentinel.test.tsx`.
 *   - `ResizeObserver` must be shimmed so `useColumnCount` subscribes
 *     cleanly (the observer never fires since no resize happens).
 */

// --- URL state mock ---------------------------------------------------------
let urlSearch = "";
const replaceMock = vi.fn((href: string) => {
  if (href.startsWith("?")) urlSearch = href.slice(1);
  else if (href === "?") urlSearch = "";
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

// --- Lookups ----------------------------------------------------------------
vi.mock("@/lib/hooks/useLookups", () => ({
  useMuscles: () => ({ data: [] }),
  useMuscleGroups: () => ({ data: [] }),
  useCategories: () => ({ data: [] }),
}));

// --- Auth -------------------------------------------------------------------
vi.mock("@/lib/context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: 1, username: "alice" },
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
  }),
}));

// --- Discover API -----------------------------------------------------------
vi.mock("@/lib/api/discover", () => ({
  discover: vi.fn(),
}));

// --- IntersectionObserver stub ---------------------------------------------
interface FakeIO {
  callback: IntersectionObserverCallback;
  observed: Element[];
  disconnected: boolean;
}
const createdIO: FakeIO[] = [];

class FakeIntersectionObserver implements IntersectionObserver {
  readonly root = null;
  readonly rootMargin = "";
  readonly thresholds = [];
  private entry: FakeIO;
  constructor(callback: IntersectionObserverCallback) {
    this.entry = {
      callback,
      observed: [],
      disconnected: false,
    };
    createdIO.push(this.entry);
  }
  observe(el: Element): void {
    this.entry.observed.push(el);
  }
  unobserve(): void {}
  disconnect(): void {
    this.entry.disconnected = true;
  }
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

function fireIntersect(observer: FakeIO) {
  const entry = {
    isIntersecting: true,
    target: observer.observed[0] ?? document.body,
  } as IntersectionObserverEntry;
  observer.callback([entry], observer as unknown as IntersectionObserver);
}

// --- ResizeObserver stub ---------------------------------------------------
class FakeResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

import DiscoverClient from "@/app/(app)/discover/DiscoverClient";
import * as discoverApi from "@/lib/api/discover";
import type {
  DiscoverItem,
  DiscoverResponse,
} from "@/lib/types/discover";
import type { Exercise } from "@/lib/types";

function ax<T>(data: T) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {} as never,
  };
}

function exercise(n: number): Exercise {
  return {
    id: n,
    name: `Exercise ${n}`,
    slug: `exercise-${n}`,
    description: null,
    creator: { id: 1, username: "alice" },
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
    updated_at: "2026-04-08T00:00:00Z",
  };
}

function discoverResponse(items: DiscoverItem[], hasMore = false): DiscoverResponse {
  return {
    data: items,
    next_cursor: hasMore ? "cursor-next" : null,
    has_more: hasMore,
    types_included: ["exercise", "bundle", "workout", "program"],
    warnings: [],
  };
}

function harness() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
      mutations: { retry: false },
    },
  });
  return {
    Wrapper: function Wrapper({ children }: { children: React.ReactNode }) {
      return (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
    },
    client,
  };
}

// Happy-dom gives every element 0 height, which sends
// `@tanstack/react-virtual`'s measureElement into an infinite update
// loop (measure 0 → resize 0 → re-render → measure 0). Shim
// getBoundingClientRect + offsetHeight with fixed values so the
// virtualizer converges.
const FAKE_CARD_HEIGHT = 120;
const FAKE_CONTAINER_WIDTH = 1200;
const FAKE_VIEWPORT_HEIGHT = 4000;

function installLayoutShim() {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      return FAKE_CARD_HEIGHT;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get() {
      return FAKE_CONTAINER_WIDTH;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get() {
      return FAKE_CONTAINER_WIDTH;
    },
  });
  // Discover now renders one-row-per-item (Phase 19); with a ~120px row
  // and happy-dom's default ~768px innerHeight, a 10-item "small set"
  // test would virtualize away anything past ~6 rows. Widen the faked
  // viewport so small-set regressions still assert the full DOM.
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    get() {
      return FAKE_VIEWPORT_HEIGHT;
    },
  });
  HTMLElement.prototype.getBoundingClientRect = function (): DOMRect {
    return {
      width: FAKE_CONTAINER_WIDTH,
      height: FAKE_CARD_HEIGHT,
      top: 0,
      left: 0,
      right: FAKE_CONTAINER_WIDTH,
      bottom: FAKE_CARD_HEIGHT,
      x: 0,
      y: 0,
      toJSON() {
        return {};
      },
    };
  };
}

beforeEach(() => {
  urlSearch = "";
  replaceMock.mockClear();
  pushMock.mockClear();
  createdIO.length = 0;
  vi.clearAllMocks();
  globalThis.IntersectionObserver =
    FakeIntersectionObserver as unknown as typeof IntersectionObserver;
  globalThis.ResizeObserver =
    FakeResizeObserver as unknown as typeof ResizeObserver;
  installLayoutShim();
});

afterEach(() => {
  cleanup();
});

describe("Feature 07 — virtualized grid", () => {
  it("with a small result set, renders every card in the DOM (regression)", async () => {
    const items: DiscoverItem[] = Array.from({ length: 10 }, (_, i) => ({
      type: "exercise" as const,
      data: exercise(i + 1),
    }));
    vi.mocked(discoverApi.discover).mockResolvedValue(
      ax(discoverResponse(items)) as Awaited<
        ReturnType<typeof discoverApi.discover>
      >
    );

    const h = harness();
    render(<DiscoverClient />, { wrapper: h.Wrapper });

    await screen.findByText("Exercise 1");
    // Small set — virtualization must not hide any cards.
    // Under happy-dom the virtualizer estimates large enough overscan
    // to mount all 10 cards with default estimateSize.
    for (let i = 1; i <= 10; i++) {
      expect(screen.getByText(`Exercise ${i}`)).toBeInTheDocument();
    }
  });

  it("with a large result set, renders far fewer cards than the data length", async () => {
    const items: DiscoverItem[] = Array.from({ length: 500 }, (_, i) => ({
      type: "exercise" as const,
      data: exercise(i + 1),
    }));
    vi.mocked(discoverApi.discover).mockResolvedValue(
      ax(discoverResponse(items)) as Awaited<
        ReturnType<typeof discoverApi.discover>
      >
    );

    const h = harness();
    render(<DiscoverClient />, { wrapper: h.Wrapper });

    await screen.findByText("Exercise 1");
    // Count rendered card nodes by the "Exercise <n>" text present.
    const rendered = screen
      .queryAllByText(/^Exercise \d+$/)
      .length;
    // Virtualization budget: viewport 768px / row ~260px + overscan 2
    // = ~5-7 rows. With 1 column (happy-dom), that's ~5-7 cards. Allow
    // generous headroom for the virtualizer's initial measurement pass.
    expect(rendered).toBeLessThan(100);
    expect(rendered).toBeGreaterThan(0);
  });

  it("sentinel fires fetchNextPage when it enters the viewport", async () => {
    const firstPage: DiscoverItem[] = [
      { type: "exercise", data: exercise(1) },
    ];
    const secondPage: DiscoverItem[] = [
      { type: "exercise", data: exercise(2) },
    ];
    vi.mocked(discoverApi.discover)
      .mockResolvedValueOnce(
        ax(discoverResponse(firstPage, true)) as Awaited<
          ReturnType<typeof discoverApi.discover>
        >
      )
      .mockResolvedValueOnce(
        ax(discoverResponse(secondPage, false)) as Awaited<
          ReturnType<typeof discoverApi.discover>
        >
      );

    const h = harness();
    render(<DiscoverClient />, { wrapper: h.Wrapper });

    await screen.findByText("Exercise 1");
    expect(createdIO.length).toBeGreaterThan(0);

    // Find the observer that is currently enabled (the sentinel).
    const sentinel = createdIO.find((o) => !o.disconnected);
    expect(sentinel).toBeDefined();

    await act(async () => {
      fireIntersect(sentinel!);
    });

    await waitFor(() => {
      expect(screen.getByText("Exercise 2")).toBeInTheDocument();
    });

    expect(discoverApi.discover).toHaveBeenCalledTimes(2);
  });

  it("updates rendered cards when React Query cache entries mutate in place", async () => {
    // Phase 4 — optimistic updates. Discover cards are pure; when the
    // underlying query cache mutates, the virtual rows re-render with
    // the new data on the next paint. We simulate this by swapping
    // the query response between renders and forcing a refetch.
    const first: DiscoverItem[] = [
      { type: "exercise", data: exercise(1) },
    ];
    const updated: DiscoverItem[] = [
      {
        type: "exercise",
        data: { ...exercise(1), name: "Exercise 1 (updated)" },
      },
    ];
    vi.mocked(discoverApi.discover).mockResolvedValueOnce(
      ax(discoverResponse(first)) as Awaited<
        ReturnType<typeof discoverApi.discover>
      >
    );

    const h = harness();
    render(<DiscoverClient />, { wrapper: h.Wrapper });
    await screen.findByText("Exercise 1");

    // Simulate cache mutation (what an optimistic update would do) by
    // writing through setQueryData. The virtualizer re-renders items
    // from the cache on the next paint.
    await act(async () => {
      h.client.setQueryData<{
        pages: DiscoverResponse[];
        pageParams: unknown[];
      }>(["discover", expect.anything()], () => undefined);
      // Use the exact key the client built. Find it by iterating:
      const cache = h.client.getQueryCache().getAll();
      const discoverEntry = cache.find(
        (q) =>
          Array.isArray(q.queryKey) && q.queryKey[0] === "discover"
      );
      expect(discoverEntry).toBeDefined();
      h.client.setQueryData(
        discoverEntry!.queryKey,
        {
          pages: [discoverResponse(updated)],
          pageParams: [undefined],
        }
      );
    });

    await waitFor(() => {
      expect(
        screen.getByText("Exercise 1 (updated)")
      ).toBeInTheDocument();
    });
  });
});
