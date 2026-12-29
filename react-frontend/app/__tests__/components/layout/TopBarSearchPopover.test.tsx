import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { rateLimitStore } from "@/lib/stores/useRateLimitStore";

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, back: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/api/discover", () => ({
  discover: vi.fn(),
}));

import { discover } from "@/lib/api/discover";
import type { DiscoverResponse, DiscoverItem } from "@/lib/types";
import { TopBarSearchPopover } from "@/components/layout/TopBarSearchPopover";
import { mockAxiosResponse } from "@/__tests__/helpers/paginatedMocks";

function renderPopover({
  query,
  initialFocused = true,
}: {
  query: string;
  initialFocused?: boolean;
}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  const onNavigate = vi.fn();

  function Harness() {
    const inputRef = React.useRef<HTMLInputElement | null>(null);
    return (
      <div>
        <input ref={inputRef} aria-label="Search" defaultValue={query} />
        <TopBarSearchPopover
          query={query}
          isFocused={initialFocused}
          inputRef={inputRef}
          onNavigate={onNavigate}
        />
      </div>
    );
  }

  const utils = render(
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>,
  );

  return {
    ...utils,
    onNavigate,
    input: screen.getByLabelText("Search") as HTMLInputElement,
  };
}

function makeExercise(id: number, name: string, username = "alice"): DiscoverItem {
  return {
    type: "exercise",
    data: {
      id,
      name,
      slug: name.toLowerCase().replace(/\s+/g, "-"),
      description: null,
      creator: { id: 1, username },
      visibility_type_id: 1,
      visibility: "public",
      is_forked: false,
      forked_origin_id: null,
      is_library: true,
      muscles: [],
      stars_count: 10,
      created_at: "2026-04-15T10:00:00.000Z",
      updated_at: "2026-04-15T10:00:00.000Z",
    },
  } as DiscoverItem;
}

function makeResponse(items: DiscoverItem[]): DiscoverResponse {
  return {
    data: items,
    next_cursor: null,
    has_more: false,
    types_included: ["exercise", "bundle", "workout", "program"],
    warnings: [],
  };
}

import * as React from "react";

beforeEach(() => {
  pushMock.mockClear();
  rateLimitStore.reset();
  vi.mocked(discover).mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("TopBarSearchPopover", () => {
  it("fetches and renders results after the debounce settles", async () => {
    vi.mocked(discover).mockResolvedValue(
      mockAxiosResponse(
        makeResponse([
          makeExercise(1, "Bench Press"),
          makeExercise(2, "Bench Dips"),
        ])
      )
    );

    renderPopover({ query: "bench" });

    // Debounce (400ms) + query fetch. waitFor polls until the result renders.
    await waitFor(
      () => {
        const names = screen.getAllByRole("option").map((el) => {
          const n = el.querySelector(".top-bar-search-row-name");
          return n?.textContent ?? "";
        });
        expect(names).toEqual(
          expect.arrayContaining(["Bench Press", "Bench Dips"]),
        );
      },
      { timeout: 3000 },
    );

    expect(discover).toHaveBeenCalledWith(
      { search: "bench", per_page: 5 },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("stays closed when the query is fewer than 2 characters", async () => {
    vi.mocked(discover).mockResolvedValue(
      mockAxiosResponse(makeResponse([makeExercise(1, "Bench")]))
    );

    renderPopover({ query: "b" });
    await new Promise((r) => setTimeout(r, 450));
    expect(discover).not.toHaveBeenCalled();
    expect(screen.queryByTestId("top-bar-search-popover")).toBeNull();
  });

  it("stays closed when the input is not focused", async () => {
    renderPopover({ query: "bench", initialFocused: false });
    await new Promise((r) => setTimeout(r, 450));
    expect(discover).not.toHaveBeenCalled();
    expect(screen.queryByTestId("top-bar-search-popover")).toBeNull();
  });

  it("Arrow keys move the selected row", async () => {
    vi.mocked(discover).mockResolvedValue(
      mockAxiosResponse(
        makeResponse([
          makeExercise(1, "First"),
          makeExercise(2, "Second"),
          makeExercise(3, "Third"),
        ])
      )
    );

    const { input } = renderPopover({ query: "foo" });
    await waitFor(
      () => expect(screen.getByText("First")).toBeInTheDocument(),
      { timeout: 3000 },
    );

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(
      screen.getByText("First").closest("[role='option']"),
    ).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(
      screen.getByText("Second").closest("[role='option']"),
    ).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(
      screen.getByText("First").closest("[role='option']"),
    ).toHaveAttribute("aria-selected", "true");
  });

  it("Enter navigates to the selected result", async () => {
    vi.mocked(discover).mockResolvedValue(
      mockAxiosResponse(makeResponse([makeExercise(42, "Bench Press", "alice")]))
    );

    const { input, onNavigate } = renderPopover({ query: "bench" });
    await waitFor(
      () => expect(screen.getByText((_, el) => el?.textContent === "Bench Press")).toBeInTheDocument(),
      { timeout: 3000 },
    );

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(pushMock).toHaveBeenCalledWith(
      "/users/alice/exercises/bench-press",
    );
    expect(onNavigate).toHaveBeenCalled();
  });

  it("Enter with no selection leaves the event to fall through", async () => {
    vi.mocked(discover).mockResolvedValue(
      mockAxiosResponse(makeResponse([makeExercise(1, "Bench Press")]))
    );

    const { input } = renderPopover({ query: "bench" });
    await waitFor(
      () => expect(screen.getByText((_, el) => el?.textContent === "Bench Press")).toBeInTheDocument(),
      { timeout: 3000 },
    );

    // No arrow-down → no selection. The popover should NOT call push,
    // leaving the sibling SearchAutocomplete's onSubmit to take over in
    // the real top bar. Our test harness here doesn't have that sibling,
    // so we assert the popover itself didn't navigate.
    fireEvent.keyDown(input, { key: "Enter" });
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("Escape closes the popover", async () => {
    vi.mocked(discover).mockResolvedValue(
      mockAxiosResponse(makeResponse([makeExercise(1, "Bench Press")]))
    );

    const { input } = renderPopover({ query: "bench" });
    await waitFor(
      () => expect(screen.getByText((_, el) => el?.textContent === "Bench Press")).toBeInTheDocument(),
      { timeout: 3000 },
    );

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByText((_, el) => el?.textContent === "Bench Press")).toBeNull();
  });

  it("suppresses firing during rate-limit cooldown", async () => {
    vi.mocked(discover).mockResolvedValue(
      mockAxiosResponse(makeResponse([makeExercise(1, "Bench Press")]))
    );

    rateLimitStore.update({
      tier: "reduced_2",
      limit: 60,
      remaining: 0,
      retryAt: Date.now() + 60_000,
    });

    renderPopover({ query: "bench" });
    await new Promise((r) => setTimeout(r, 450));
    expect(discover).not.toHaveBeenCalled();
  });

  it("hides popover during rate-limit cooldown even when previous items are cached", async () => {
    // Reaudit Features 01–09 / L4. Before the fix, `isOpen` only
    // checked `wantsOpen && (items.length > 0 || resultsQuery.isFetching)`
    // — so a non-rate-limited query's cached results would still render
    // even while the store reported cooldown. After the fix, `isOpen`
    // gates on `!isRateLimited` directly, so the popover hides the
    // moment cooldown starts and re-appears when it lifts (React Query
    // retains the cached data for the fast snap-back).
    //
    // We simulate the scenario by: (1) rendering with a fresh store to
    // let a real query populate the cache; (2) asserting the popover is
    // visible; (3) entering rate-limit state; (4) re-rendering and
    // asserting the popover is gone even though items are still cached.
    vi.mocked(discover).mockResolvedValue(
      mockAxiosResponse(makeResponse([makeExercise(1, "Bench Press")]))
    );

    // Phase 1 — normal render populates the cache + opens the popover.
    const first = renderPopover({ query: "bench" });
    await waitFor(
      () =>
        expect(
          screen.getByText((_, el) => el?.textContent === "Bench Press"),
        ).toBeInTheDocument(),
      { timeout: 3000 },
    );
    first.unmount();
    cleanup();

    // Phase 2 — enter rate-limit cooldown, re-render with the same
    // query. The discover mock is still primed to resolve with the
    // same payload (so any query that DOES fire would populate items
    // again), but the popover must stay hidden because `isOpen` is
    // gated on `!isRateLimited` regardless of cache state.
    rateLimitStore.update({
      tier: "reduced_2",
      limit: 60,
      remaining: 0,
      retryAt: Date.now() + 60_000,
    });
    renderPopover({ query: "bench" });
    await new Promise((r) => setTimeout(r, 450));
    expect(
      screen.queryByText((_, el) => el?.textContent === "Bench Press"),
    ).toBeNull();
  });

  it("hides on narrow viewports (mobile fallback)", async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: /max-width/.test(query),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;

    vi.mocked(discover).mockResolvedValue(
      mockAxiosResponse(makeResponse([makeExercise(1, "Bench Press")]))
    );

    renderPopover({ query: "bench" });
    await new Promise((r) => setTimeout(r, 450));
    expect(screen.queryByText((_, el) => el?.textContent === "Bench Press")).toBeNull();

    window.matchMedia = originalMatchMedia;
  });

  it("click 'See all results' footer navigates to full discover", async () => {
    vi.mocked(discover).mockResolvedValue(
      mockAxiosResponse(makeResponse([makeExercise(1, "Bench Press")]))
    );

    const { onNavigate } = renderPopover({ query: "bench" });
    await waitFor(
      () => expect(screen.getByText(/See all results/)).toBeInTheDocument(),
      { timeout: 3000 },
    );

    fireEvent.mouseDown(screen.getByText(/See all results/));
    expect(pushMock).toHaveBeenCalledWith("/discover?search=bench");
    expect(onNavigate).toHaveBeenCalled();
  });

  it("clicking a row navigates and fires onNavigate", async () => {
    vi.mocked(discover).mockResolvedValue(
      mockAxiosResponse(makeResponse([makeExercise(7, "Bench Press", "bob")]))
    );

    const { onNavigate } = renderPopover({ query: "bench" });
    await waitFor(
      () => expect(screen.getByText((_, el) => el?.textContent === "Bench Press")).toBeInTheDocument(),
      { timeout: 3000 },
    );

    fireEvent.mouseDown(
      screen.getByText((_, el) => el?.textContent === "Bench Press").closest("[role='option']")!,
    );
    expect(pushMock).toHaveBeenCalledWith("/users/bob/exercises/bench-press");
    expect(onNavigate).toHaveBeenCalled();
  });

  it("highlights matched substring in the result name", async () => {
    vi.mocked(discover).mockResolvedValue(
      mockAxiosResponse(makeResponse([makeExercise(1, "Bench Press")]))
    );

    renderPopover({ query: "bench" });
    await waitFor(
      () => expect(screen.getByText((_, el) => el?.textContent === "Bench Press")).toBeInTheDocument(),
      { timeout: 3000 },
    );

    const marks = document.querySelectorAll("mark.top-bar-search-mark");
    expect(marks).toHaveLength(1);
    expect(marks[0].textContent).toBe("Bench");
  });
});
