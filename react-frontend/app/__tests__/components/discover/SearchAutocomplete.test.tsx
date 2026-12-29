import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { SearchAutocomplete } from "@/components/discover/SearchAutocomplete";
import { addQuery, clearHistory } from "@/lib/idb/searchHistory";
import { resetDb, DB_NAME } from "@/lib/idb/db";

// Stable module-level lookup fixtures so `useMemo([muscles.data])` in
// the component under test doesn't see a fresh reference on every
// render and re-create derived arrays.
const MUSCLES = [
  { id: 1, name: "chest" },
  { id: 2, name: "biceps" },
  { id: 3, name: "triceps" },
];

const CATEGORIES = [
  { id: 1, name: "primary" },
  { id: 2, name: "secondary" },
];

vi.mock("@/lib/hooks/useLookups", () => ({
  useMuscles: () => ({ data: MUSCLES }),
  useCategories: () => ({ data: CATEGORIES }),
}));

afterEach(() => {
  cleanup();
});

/**
 * Render a controlled `<SearchAutocomplete>` whose value is tracked
 * inside the harness. Returns the latest value getter and a helper
 * that moves the caret in the input element.
 */
function renderControlled(
  props: {
    initialValue?: string;
    onSubmit?: () => void;
  } = {}
) {
  const { initialValue = "", onSubmit } = props;
  let current = initialValue;
  const onChange = vi.fn((v: string) => {
    current = v;
    utils.rerender(
      <SearchAutocomplete
        value={current}
        onChange={onChange}
        onSubmit={onSubmit}
      />
    );
  });

  const utils = render(
    <SearchAutocomplete
      value={current}
      onChange={onChange}
      onSubmit={onSubmit}
    />
  );

  const input = utils.container.querySelector(
    "input[type=search]"
  ) as HTMLInputElement;

  function moveCaret(pos: number) {
    input.setSelectionRange(pos, pos);
    fireEvent.select(input, { target: input });
  }

  function type(text: string, pos?: number) {
    const p = pos ?? input.value.length;
    const nextValue = input.value.slice(0, p) + text + input.value.slice(p);
    fireEvent.change(input, { target: { value: nextValue } });
    // React Testing Library's fireEvent.change doesn't move the caret;
    // do it manually so onSelect can mirror it into state.
    const nextPos = p + text.length;
    input.setSelectionRange(nextPos, nextPos);
    fireEvent.select(input, { target: input });
  }

  return {
    input,
    onChange,
    moveCaret,
    type,
    getValue: () => current,
    container: utils.container,
  };
}

describe("SearchAutocomplete", () => {
  beforeEach(() => {
    // Some happy-dom versions throw on setSelectionRange when focus is
    // missing; clearing document.activeElement keeps test output quiet.
    document.body.innerHTML = "";
  });

  it("renders the input with the controlled value", () => {
    const { input } = renderControlled({ initialValue: "push day" });
    expect(input.value).toBe("push day");
  });

  it("does not show a dropdown for free-text input", () => {
    const { container } = renderControlled({ initialValue: "pullups" });
    expect(container.querySelector("[role='listbox']")).toBeNull();
  });

  it("shows type suggestions when cursor sits after type:", () => {
    const { type } = renderControlled();
    type("type:");
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("exercise"),
        expect.stringContaining("bundle"),
      ])
    );
  });

  it("filters muscle suggestions by prefix", () => {
    const { type } = renderControlled();
    type("muscle:bi");
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toContain("biceps");
  });

  it("applies a suggestion on Enter and replaces the active token range", () => {
    const { input, type, getValue } = renderControlled();
    type("muscle:bi");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(getValue()).toBe("muscle:biceps");
    // Dropdown closed after selection.
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("highlights the next suggestion on ArrowDown and selects it on Enter", () => {
    const { input, type, getValue } = renderControlled();
    type("type:");
    // Arrow down → highlight "bundle" (index 1).
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(getValue()).toBe("type:bundle");
  });

  it("wraps highlight with ArrowUp from the top", () => {
    const { input, type } = renderControlled();
    type("type:");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    const highlighted = screen
      .getAllByRole("option")
      .find((o) => o.getAttribute("aria-selected") === "true");
    expect(highlighted?.textContent).toContain("program");
  });

  it("closes the dropdown on Escape", () => {
    const { input, type } = renderControlled();
    type("type:");
    expect(screen.queryByRole("listbox")).not.toBeNull();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("fires onSubmit on Enter when the dropdown is closed", () => {
    const onSubmit = vi.fn();
    const { input } = renderControlled({
      initialValue: "push",
      onSubmit,
    });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("does NOT fire onSubmit on Enter while the dropdown is open", () => {
    const onSubmit = vi.fn();
    const { input, type } = renderControlled({ onSubmit });
    type("type:");
    fireEvent.keyDown(input, { key: "Enter" });
    // Enter was consumed by the suggestion selection.
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("closes the dropdown on document mousedown outside the component", () => {
    const { type, container } = renderControlled();
    type("type:");
    expect(screen.queryByRole("listbox")).not.toBeNull();
    // Click somewhere outside the autocomplete container.
    const outside = document.createElement("div");
    document.body.appendChild(outside);
    fireEvent.mouseDown(outside);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(container).toBeTruthy();
  });

  it("selects a suggestion on mousedown click", () => {
    const { type, getValue } = renderControlled();
    type("type:ex");
    const option = screen.getAllByRole("option")[0];
    fireEvent.mouseDown(option);
    expect(getValue()).toBe("type:exercise");
  });
});

describe("SearchAutocomplete — search history (feature 08)", () => {
  async function resetIdb() {
    await clearHistory().catch(() => {});
    await resetDb();
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  }

  beforeEach(async () => {
    document.body.innerHTML = "";
    await resetIdb();
  });

  afterEach(async () => {
    cleanup();
    await resetIdb();
  });

  function renderWithHistory(
    props: {
      initialValue?: string;
      onSubmit?: (v: string) => void;
      showHistory?: boolean;
    } = {}
  ) {
    const { initialValue = "", onSubmit, showHistory = true } = props;
    let current = initialValue;
    const onChange = vi.fn((v: string) => {
      current = v;
      utils.rerender(
        <SearchAutocomplete
          value={current}
          onChange={onChange}
          onSubmit={onSubmit}
          showHistory={showHistory}
        />
      );
    });

    const utils = render(
      <SearchAutocomplete
        value={current}
        onChange={onChange}
        onSubmit={onSubmit}
        showHistory={showHistory}
      />
    );

    const input = utils.container.querySelector(
      "input[type=search]"
    ) as HTMLInputElement;

    return {
      input,
      onChange,
      getValue: () => current,
      container: utils.container,
    };
  }

  it("shows recent queries when the input is focused and empty", async () => {
    await addQuery("chest");
    await addQuery("biceps");

    const { input } = renderWithHistory();
    await act(async () => {
      fireEvent.focus(input);
    });

    await waitFor(() => {
      const options = screen.getAllByRole("option");
      expect(options).toHaveLength(2);
    });

    const options = screen.getAllByRole("option");
    expect(options[0].textContent).toContain("biceps");
    expect(options[1].textContent).toContain("chest");
  });

  it("does NOT show history when showHistory is disabled", async () => {
    await addQuery("chest");
    const { input } = renderWithHistory({ showHistory: false });
    await act(async () => {
      fireEvent.focus(input);
    });
    // No listbox should render.
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("clicking a history entry populates the input and fires onSubmit", async () => {
    await addQuery("chest");
    const onSubmit = vi.fn();
    const { input, getValue } = renderWithHistory({ onSubmit });
    await act(async () => {
      fireEvent.focus(input);
    });
    await waitFor(() => {
      expect(screen.getAllByRole("option")).toHaveLength(1);
    });
    const option = screen.getAllByRole("option")[0];
    fireEvent.mouseDown(option);
    expect(getValue()).toBe("chest");
    expect(onSubmit).toHaveBeenCalledWith("chest");
  });

  it("hides the history dropdown once the user types ≥ 2 free-text chars", async () => {
    // Phase 62 (MT-181): with 1 char typed, history stays visible (filtered).
    // Once the input crosses the live-results threshold (2+ chars), history
    // closes so the live-results popover (rendered by the parent) can take
    // over without overlap.
    await addQuery("chest");
    const { input } = renderWithHistory();
    await act(async () => {
      fireEvent.focus(input);
    });
    await waitFor(() => {
      expect(screen.queryByRole("listbox")).not.toBeNull();
    });
    fireEvent.change(input, { target: { value: "ab" } });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keeps history visible during the 1-char window, prefix-filtered", async () => {
    // 62.Z.1 — type "s" with history ["squat", "bench"]. Only "squat" matches.
    await addQuery("bench");
    await addQuery("squat");
    const { input } = renderWithHistory();
    await act(async () => {
      fireEvent.focus(input);
    });
    await waitFor(() => {
      expect(screen.getAllByRole("option")).toHaveLength(2);
    });
    fireEvent.change(input, { target: { value: "s" } });
    await waitFor(() => {
      const options = screen.getAllByRole("option");
      expect(options).toHaveLength(1);
      expect(options[0].textContent).toContain("squat");
    });
    expect(
      screen.getByText(/type at least 2 characters to search/i)
    ).toBeTruthy();
  });

  it("falls back to full history when the 1-char prefix matches no entry", async () => {
    // 62.Z.2 — type "q" with history ["squat", "bench"]. No prefix match →
    // popover stays open with the full history so the affordance is never
    // blank. Hint is still shown so the user knows live results are pending.
    await addQuery("bench");
    await addQuery("squat");
    const { input } = renderWithHistory();
    await act(async () => {
      fireEvent.focus(input);
    });
    await waitFor(() => {
      expect(screen.getAllByRole("option")).toHaveLength(2);
    });
    fireEvent.change(input, { target: { value: "q" } });
    await waitFor(() => {
      const options = screen.getAllByRole("option");
      expect(options).toHaveLength(2);
    });
    expect(
      screen.getByText(/type at least 2 characters to search/i)
    ).toBeTruthy();
  });

  it("closes history once the input crosses the 2-char live-results threshold", async () => {
    // 62.Z.3 — type "sq" (≥ 2 chars). History closes here so the parent's
    // live-results popover can render without overlap. The hint is gone.
    await addQuery("squat");
    const { input } = renderWithHistory();
    await act(async () => {
      fireEvent.focus(input);
    });
    await waitFor(() => {
      expect(screen.getAllByRole("option")).toHaveLength(1);
    });
    fireEvent.change(input, { target: { value: "sq" } });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(
      screen.queryByText(/type at least 2 characters to search/i)
    ).toBeNull();
  });

  it("Clear history footer empties the dropdown", async () => {
    await addQuery("chest");
    const { input } = renderWithHistory();
    await act(async () => {
      fireEvent.focus(input);
    });
    await waitFor(() => {
      expect(screen.queryByRole("listbox")).not.toBeNull();
    });
    const clearButton = screen.getByRole("button", { name: /clear history/i });
    await act(async () => {
      fireEvent.mouseDown(clearButton);
    });
    await waitFor(() => {
      expect(screen.queryByRole("listbox")).toBeNull();
    });
  });

  it("Arrow keys navigate entries and Enter selects", async () => {
    await addQuery("first");
    await addQuery("second");
    const onSubmit = vi.fn();
    const { input, getValue } = renderWithHistory({ onSubmit });
    await act(async () => {
      fireEvent.focus(input);
    });
    await waitFor(() => {
      expect(screen.getAllByRole("option")).toHaveLength(2);
    });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(getValue()).toBe("first");
    expect(onSubmit).toHaveBeenCalledWith("first");
  });

  it("Escape dismisses the history dropdown", async () => {
    await addQuery("chest");
    const { input } = renderWithHistory();
    await act(async () => {
      fireEvent.focus(input);
    });
    await waitFor(() => {
      expect(screen.queryByRole("listbox")).not.toBeNull();
    });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
