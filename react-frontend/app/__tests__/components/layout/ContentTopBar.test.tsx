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
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    back: vi.fn(),
    replace: vi.fn(),
  }),
}));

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
  useCategories: () => ({ data: CATEGORIES }),
}));

// Sidebar primitives read from the shadcn sidebar context which
// requires a provider. Stub the trigger to keep the test focused on
// the search bar behaviour.
vi.mock("@/components/ui/sidebar", () => ({
  SidebarMobileTrigger: () => null,
}));

import { ContentTopBar } from "@/components/layout/ContentTopBar";

function renderTopBar() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ContentTopBar />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  pushMock.mockClear();
});

afterEach(() => {
  cleanup();
});

describe("ContentTopBar", () => {
  it("renders a search input", () => {
    renderTopBar();
    expect(screen.getByLabelText("Search")).toBeInTheDocument();
  });

  it("the `/` keyboard shortcut focuses the search input", () => {
    renderTopBar();
    const input = screen.getByLabelText("Search") as HTMLInputElement;
    // `document.body` is the activeElement by default.
    expect(document.activeElement).not.toBe(input);
    fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).toBe(input);
  });

  it("does NOT hijack `/` while focus is inside another input", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <div>
          <input data-testid="other" />
          <ContentTopBar />
        </div>
      </QueryClientProvider>,
    );
    const other = screen.getByTestId("other") as HTMLInputElement;
    other.focus();
    expect(document.activeElement).toBe(other);
    fireEvent.keyDown(other, { key: "/" });
    // Focus stayed on the other input.
    expect(document.activeElement).toBe(other);
  });

  it("submitting a plain search navigates to /discover?search=...", () => {
    renderTopBar();
    const input = screen.getByLabelText("Search") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "push day" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(pushMock).toHaveBeenCalled();
    const href = pushMock.mock.lastCall?.[0] as string;
    expect(href).toMatch(/^\/discover\?/);
    expect(href).toContain("search=push");
  });

  it("parses token syntax and forwards structured params to /discover", () => {
    renderTopBar();
    const input = screen.getByLabelText("Search") as HTMLInputElement;
    // Include `exercise` in the type set so the muscle filter stays
    // applicable (the parser drops muscle as inapplicable when the
    // type set is workout-only).
    fireEvent.change(input, {
      target: { value: "push type:exercise,workout user:alice muscle:chest" },
    });
    fireEvent.keyDown(input, { key: "Enter" });
    const href = pushMock.mock.lastCall?.[0] as string;
    expect(href).toMatch(/^\/discover\?/);
    expect(href).toContain("search=push");
    expect(href).toContain("types=exercise%2Cworkout");
    expect(href).toContain("user=alice");
    expect(href).toContain("exercise_muscles=chest");
  });

  it("does not navigate on Enter when the input is empty", () => {
    renderTopBar();
    const input = screen.getByLabelText("Search") as HTMLInputElement;
    fireEvent.keyDown(input, { key: "Enter" });
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("clears the input after submission", () => {
    renderTopBar();
    const input = screen.getByLabelText("Search") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "pull" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("");
  });

  it("shows autocomplete suggestions when a token is typed", () => {
    renderTopBar();
    const input = screen.getByLabelText("Search") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "type:" } });
    // selectionStart defaults to length after a change event.
    fireEvent.select(input);
    const options = screen.queryAllByRole("option");
    expect(options.length).toBeGreaterThan(0);
  });

  // Phase 2 — MT-01 (centred search), MT-02 (/ chip inside the input),
  // MT-03 (short placeholder).
  it("renders the short placeholder text", () => {
    renderTopBar();
    const input = screen.getByLabelText("Search") as HTMLInputElement;
    expect(input.placeholder).toBe("Search...");
  });

  it("renders a <kbd>/</kbd> shortcut chip inside the search container", () => {
    renderTopBar();
    const input = screen.getByLabelText("Search") as HTMLInputElement;
    const wrapper = input.closest(".app-topbar-search");
    expect(wrapper).not.toBeNull();
    const kbd = wrapper!.querySelector("kbd.app-topbar-kbd");
    expect(kbd).not.toBeNull();
    expect(kbd!.textContent).toBe("/");
  });

  it("uses the topbar centering wrapper class on the search container", () => {
    renderTopBar();
    const input = screen.getByLabelText("Search") as HTMLInputElement;
    // The `.app-topbar-search` wrapper carries the grid-column:2 rule that
    // centres the search in the topbar. Presence of the class is the
    // structural guard against future refactors that drop the wrapper.
    expect(input.closest(".app-topbar-search")).not.toBeNull();
  });
});
