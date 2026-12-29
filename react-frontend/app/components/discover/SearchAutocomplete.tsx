"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type SyntheticEvent,
} from "react";
import { Clock, Search, Trash2, X } from "lucide-react";
import { useCategories, useMuscles } from "@/lib/hooks/useLookups";
import { useSearchHistory } from "@/lib/hooks/useSearchHistory";
import {
  applySuggestion,
  getSuggestionsAt,
  type Suggestion,
} from "@/app/(app)/discover/searchAutocomplete";

/**
 * Controlled GitHub-style search input with a token-aware floating
 * autocomplete dropdown. Reused by the discover page and the top bar
 * so power users get the same experience everywhere.
 *
 * The component is a thin React shell over the pure
 * {@link getSuggestionsAt} / {@link applySuggestion} engine — state
 * is limited to cursor tracking, highlight index, and a "dismissed"
 * sentinel (for Escape + click-outside). Muscle / category lookups
 * are read internally via `useMuscles()` / `useCategories()` so
 * consumers don't have to wire them up.
 *
 * Feature 08 (search history): when `showHistory` is true, focusing
 * the input while it is empty opens a "recent searches" dropdown
 * instead of token suggestions. Clicking a row populates the input
 * and fires `onSubmit`. The hook is always called (even when the
 * feature is disabled) to keep hook order stable, but its IDB effect
 * is a cheap no-op when history is empty.
 *
 * React 19 notes:
 *   - Suggestions are computed during render (`useMemo`), never
 *     inside a `useEffect`.
 *   - The only effect subscribes to document `mousedown` for
 *     click-outside, and the caret-restore effect reads/writes a ref
 *     — neither effect unconditionally calls `setState`, so the
 *     `react-hooks/set-state-in-effect` rule is respected.
 */
export interface SearchAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  /**
   * Called when the user presses Enter without an active suggestion
   * (e.g. to navigate to /discover with the current query). If absent,
   * Enter with no open dropdown is a no-op.
   */
  onSubmit?: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  /**
   * Forwarded to the underlying `<input>` so callers can register a
   * ref (e.g. the top bar's `/` shortcut focus handler).
   */
  inputRef?: React.RefObject<HTMLInputElement | null>;
  /**
   * Enable the "recent searches" dropdown shown when the input is
   * focused and empty. Defaults to `false` so callers have to opt in.
   */
  showHistory?: boolean;
  /** Max history rows to render. Default 10. */
  historyLimit?: number;
}

export function SearchAutocomplete({
  value,
  onChange,
  onSubmit,
  placeholder,
  ariaLabel,
  inputRef: externalInputRef,
  showHistory = false,
  historyLimit = 10,
}: SearchAutocompleteProps) {
  const ownInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = externalInputRef ?? ownInputRef;
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Local cursor position. Starts at the end of the initial value;
  // every onSelect / keyup / click updates it.
  const [cursor, setCursor] = useState(value.length);
  const [highlight, setHighlight] = useState(0);
  // When the user presses Escape or clicks outside, the dropdown
  // closes for THIS specific (value, cursor) pair. Typing or moving
  // the cursor produces a different signature and reopens the
  // dropdown naturally.
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [historyDismissed, setHistoryDismissed] = useState(false);

  const muscles = useMuscles();
  const categories = useCategories();
  const searchHistory = useSearchHistory(historyLimit);

  const muscleNames = useMemo(
    () => muscles.data?.map((m) => m.name) ?? [],
    [muscles.data]
  );
  const categoryNames = useMemo(
    () => categories.data?.map((c) => c.name) ?? [],
    [categories.data]
  );

  const result = useMemo(
    () =>
      getSuggestionsAt(
        { input: value, cursor },
        muscleNames,
        categoryNames
      ),
    [value, cursor, muscleNames, categoryNames]
  );

  const signature = `${value}:${cursor}`;
  const isSuggestionsOpen =
    result.tokenKey !== null &&
    result.suggestions.length > 0 &&
    dismissedFor !== signature;

  const historyEntries = searchHistory.history;
  // 1-char window: filter the history by prefix so the popover stays
  // useful as the user types. Falls back to the full history when no
  // entry matches the prefix (so the affordance is never blank).
  const isPrefixWindow = value.length > 0 && value.length < 2;
  const visibleHistoryEntries = useMemo(() => {
    if (!isPrefixWindow) return historyEntries;
    const needle = value.toLowerCase();
    const matches = historyEntries.filter((entry) =>
      entry.query.toLowerCase().startsWith(needle)
    );
    return matches.length > 0 ? matches : historyEntries;
  }, [historyEntries, isPrefixWindow, value]);

  const isHistoryOpen =
    showHistory &&
    isFocused &&
    value.length < 2 &&
    visibleHistoryEntries.length > 0 &&
    !historyDismissed &&
    !isSuggestionsOpen;

  const isOpen = isSuggestionsOpen || isHistoryOpen;

  const clampedHighlight =
    isHistoryOpen
      ? visibleHistoryEntries.length === 0
        ? 0
        : Math.min(highlight, visibleHistoryEntries.length - 1)
      : result.suggestions.length === 0
        ? 0
        : Math.min(highlight, result.suggestions.length - 1);

  // After a suggestion is applied, we push the DOM caret to the new
  // position in a one-shot `useEffect` keyed on `value` changes. The
  // effect body does NOT call setState — it only reads a ref and
  // writes to the DOM, so the React 19 lint rule is respected.
  const pendingCaretRef = useRef<number | null>(null);
  useEffect(() => {
    const pending = pendingCaretRef.current;
    if (pending === null) return;
    pendingCaretRef.current = null;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    try {
      el.setSelectionRange(pending, pending);
    } catch {
      // Some happy-dom versions throw on `setSelectionRange`; ignore.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // Click-outside listener. Mounted only while the dropdown is open so
  // we don't leak a document-level handler when the user isn't even
  // looking at suggestions.
  useEffect(() => {
    if (!isOpen) return;
    const handler = (event: MouseEvent) => {
      const container = containerRef.current;
      if (container && !container.contains(event.target as Node)) {
        if (isHistoryOpen) setHistoryDismissed(true);
        if (isSuggestionsOpen) setDismissedFor(signature);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [isOpen, isHistoryOpen, isSuggestionsOpen, signature]);

  const selectSuggestion = (suggestion: Suggestion) => {
    const next = applySuggestion(
      { input: value, cursor },
      result,
      suggestion
    );
    pendingCaretRef.current = next.cursor;
    setCursor(next.cursor);
    setHighlight(0);
    // Keep the dropdown closed for the newly-inserted value so the
    // user sees their selection land cleanly. Further typing will
    // reset `dismissedFor` and reopen the dropdown.
    setDismissedFor(`${next.input}:${next.cursor}`);
    onChange(next.input);
  };

  const selectHistory = (query: string) => {
    setHighlight(0);
    setHistoryDismissed(true);
    onChange(query);
    pendingCaretRef.current = query.length;
    setCursor(query.length);
    if (onSubmit) onSubmit(query);
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange(event.target.value);
    setHighlight(0);
    setDismissedFor(null);
    // Typing resets the per-focus history dismissal so the dropdown
    // reopens cleanly if the user backspaces to empty.
    setHistoryDismissed(false);
  };

  const handleCaretSync = (event: SyntheticEvent<HTMLInputElement>) => {
    const pos =
      event.currentTarget.selectionStart ?? event.currentTarget.value.length;
    if (pos !== cursor) {
      setCursor(pos);
      setDismissedFor(null);
    }
  };

  const handleFocus = (event: SyntheticEvent<HTMLInputElement>) => {
    setIsFocused(true);
    setHistoryDismissed(false);
    handleCaretSync(event);
  };

  const handleBlur = () => {
    setIsFocused(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isHistoryOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setHighlight((h) =>
          visibleHistoryEntries.length === 0
            ? 0
            : (h + 1) % visibleHistoryEntries.length
        );
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setHighlight((h) =>
          visibleHistoryEntries.length === 0
            ? 0
            : (h - 1 + visibleHistoryEntries.length) %
              visibleHistoryEntries.length
        );
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const choice = visibleHistoryEntries[clampedHighlight];
        if (choice) selectHistory(choice.query);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setHistoryDismissed(true);
        return;
      }
      return;
    }

    if (isSuggestionsOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setHighlight((h) =>
          result.suggestions.length === 0
            ? 0
            : (h + 1) % result.suggestions.length
        );
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setHighlight((h) =>
          result.suggestions.length === 0
            ? 0
            : (h - 1 + result.suggestions.length) %
              result.suggestions.length
        );
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        const choice = result.suggestions[clampedHighlight];
        if (choice) selectSuggestion(choice);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissedFor(signature);
        return;
      }
    } else if (event.key === "Enter" && onSubmit) {
      event.preventDefault();
      onSubmit(value);
    }
  };

  return (
    <div
      className="search-autocomplete"
      ref={containerRef}
      data-open={isOpen ? "true" : undefined}
    >
      <span className="search-autocomplete-icon" aria-hidden="true">
        <Search size={14} />
      </span>
      <input
        ref={inputRef}
        type="search"
        className="search-autocomplete-input"
        value={value}
        onChange={handleChange}
        onSelect={handleCaretSync}
        onKeyDown={handleKeyDown}
        onKeyUp={handleCaretSync}
        onClick={handleCaretSync}
        onFocus={handleFocus}
        onBlur={handleBlur}
        placeholder={placeholder}
        aria-label={ariaLabel ?? "Search"}
        role="combobox"
        aria-expanded={isOpen}
        aria-autocomplete="list"
        aria-controls="search-autocomplete-list"
        autoComplete="off"
        spellCheck={false}
      />
      {isHistoryOpen ? (
        <div className="search-autocomplete-history" role="presentation">
          <ul
            id="search-autocomplete-list"
            className="search-autocomplete-list"
            role="listbox"
            aria-label="Recent searches"
          >
            {visibleHistoryEntries.map((entry, index) => (
              <li
                key={entry.id}
                role="option"
                aria-selected={index === clampedHighlight}
                data-highlighted={
                  index === clampedHighlight ? "true" : undefined
                }
                className="search-autocomplete-option search-autocomplete-history-row"
                onMouseDown={(event) => {
                  event.preventDefault();
                  selectHistory(entry.query);
                }}
              >
                <span
                  className="search-autocomplete-history-icon"
                  aria-hidden="true"
                >
                  <Clock size={12} />
                </span>
                <span className="search-autocomplete-value search-autocomplete-history-query">
                  {entry.query}
                </span>
                <button
                  type="button"
                  className="search-autocomplete-history-remove"
                  aria-label={`Remove “${entry.query}” from recent searches`}
                  onMouseDown={(event) => {
                    // Prevent the row's onMouseDown from firing.
                    event.preventDefault();
                    event.stopPropagation();
                    void searchHistory.removeQuery(entry.id);
                  }}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </li>
            ))}
            {isPrefixWindow ? (
              <li
                role="presentation"
                className="search-autocomplete-history-hint"
              >
                Type at least 2 characters to search
              </li>
            ) : null}
            <li
              role="presentation"
              className="search-autocomplete-history-footer"
            >
              <button
                type="button"
                className="search-autocomplete-history-clear"
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  void searchHistory.clearHistory();
                  setHistoryDismissed(true);
                }}
              >
                <Trash2 size={12} aria-hidden="true" />
                Clear history
              </button>
            </li>
          </ul>
        </div>
      ) : isSuggestionsOpen ? (
        <ul
          id="search-autocomplete-list"
          className="search-autocomplete-list"
          role="listbox"
        >
          {result.suggestions.map((suggestion, index) => (
            <li
              key={`${suggestion.tokenKey}:${suggestion.value}`}
              role="option"
              aria-selected={index === clampedHighlight}
              data-highlighted={
                index === clampedHighlight ? "true" : undefined
              }
              className="search-autocomplete-option"
              onMouseDown={(event) => {
                // `mousedown` fires before the input's blur + our
                // click-outside handler — using `onClick` here would
                // dismiss the dropdown before the selection registers.
                event.preventDefault();
                selectSuggestion(suggestion);
              }}
            >
              <span className="search-autocomplete-token">
                {suggestion.tokenKey}
              </span>
              <span className="search-autocomplete-value">
                {suggestion.label}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
