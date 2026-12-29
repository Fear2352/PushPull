"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { discover } from "@/lib/api/discover";
import { useDebouncedValue } from "@/lib/hooks/useDebouncedValue";
import { useRateLimitCountdown } from "@/lib/hooks/useRateLimitCountdown";
import type { DiscoverResponse } from "@/lib/types";
import {
  itemToHref,
  TopBarSearchResultRow,
} from "./TopBarSearchResultRow";

export interface TopBarSearchPopoverProps {
  /** Live input value (controlled by the parent). */
  query: string;
  /** Focus state of the search input; popover stays closed when unfocused. */
  isFocused: boolean;
  /** Ref to the search input, used to attach capture-phase keyboard listeners. */
  inputRef: React.RefObject<HTMLInputElement | null>;
  /**
   * Called after the user picks a result or the "See all results" footer. Lets
   * the parent clear the input value to mirror the existing submit-to-discover
   * behavior. The parent decides whether to clear — the popover does not touch
   * parent state directly.
   */
  onNavigate: () => void;
}

const PER_PAGE = 5;
const DEBOUNCE_MS = 400;
const MIN_QUERY_LENGTH = 2;
const MOBILE_BREAKPOINT_PX = 640;

/**
 * GitHub-style live result preview dropdown anchored below the top-bar search
 * input. Rendered as a sibling to the input inside `ContentTopBar` so it can
 * share the input's ref for keyboard interception.
 *
 * Open state (derived from props, no effect):
 *  - input is focused
 *  - trimmed query ≥ {@link MIN_QUERY_LENGTH}
 *  - not dismissed (Escape resets on the current signature)
 *  - viewport is not narrower than {@link MOBILE_BREAKPOINT_PX}
 *
 * Data fetching: React Query keyed on `[top-bar-search, debouncedQuery]`
 * — the per_page is constant, so it stays out of the key. 400ms debounce on
 * the query value means typists get at most ~2.5 fires/sec, well below the
 * default `api_read:120/min` pool. The abort-in-flight behavior is React
 * Query's built-in — when the key changes before the previous request
 * resolves, the AbortController attached to the previous fetch signals cancel.
 *
 * Rate-limit awareness: the store (`useRateLimitStore`) exposes a `retryAt`
 * timestamp whenever the user hit a reduced or banned tier. This component
 * short-circuits the query to `enabled: false` while `retryAt > now` so the
 * popover stops firing during cooldown without piling a 429 toast on top of
 * the global banner/modal that plan 05 already renders.
 *
 * Keyboard: attaches a capture-phase `keydown` listener to the input so it
 * intercepts ArrowUp/Down, Enter, and Escape before the sibling
 * `<SearchAutocomplete>` sees them — but only while the popover is open with
 * at least one result selected. When the popover is closed or the user has
 * navigated off the result list, the listeners release the events so the
 * existing submit-to-discover path still works.
 */
export function TopBarSearchPopover({
  query,
  isFocused,
  inputRef,
  onNavigate,
}: TopBarSearchPopoverProps) {
  const router = useRouter();
  const trimmed = query.trim();
  const debouncedQuery = useDebouncedValue(trimmed, DEBOUNCE_MS);

  const [selectedIndex, setSelectedIndex] = React.useState(-1);
  const [dismissedFor, setDismissedFor] = React.useState<string | null>(null);
  const [isNarrow, setIsNarrow] = React.useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX - 1}px)`).matches;
  });

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const media = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX - 1}px)`);
    const handler = (event: MediaQueryListEvent) => setIsNarrow(event.matches);
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }, []);

  // Positive countdown = active cooldown; 0 = normal. Subscribed via the
  // shared 1-second ticker so renders during a cooldown are deterministic.
  const rateLimitCooldownSeconds = useRateLimitCountdown();
  const isRateLimited = rateLimitCooldownSeconds > 0;

  const signature = `${trimmed}`;
  const meetsLength = debouncedQuery.length >= MIN_QUERY_LENGTH;
  const wantsOpen =
    isFocused &&
    !isNarrow &&
    trimmed.length >= MIN_QUERY_LENGTH &&
    dismissedFor !== signature;

  const queryEnabled = wantsOpen && meetsLength && !isRateLimited;

  const resultsQuery = useQuery<DiscoverResponse>({
    queryKey: ["top-bar-search", debouncedQuery],
    queryFn: async ({ signal }) => {
      const response = await discover(
        { search: debouncedQuery, per_page: PER_PAGE },
        { signal },
      );
      return response.data;
    },
    enabled: queryEnabled,
    // Autocomplete is opt-out of the global QueryCache error toast: 429s
    // are surfaced by the rate-limit banner/modal, and a transient network
    // blip on a background autocomplete shouldn't spam the user.
    meta: { silentErrors: true },
    staleTime: 30_000,
  });

  const items = React.useMemo(
    () => resultsQuery.data?.data ?? [],
    [resultsQuery.data],
  );
  // Reaudit Features 01–09 / L4: gate `isOpen` on `!isRateLimited` so
  // a cooldown hides the popover entirely. Without this guard, typing
  // during cooldown would render the stale items React Query cached
  // from the last non-rate-limited query — confusing because those
  // results no longer match the current input. We do not clear the
  // cached items; letting React Query keep them means the popover
  // snaps back instantly once the cooldown lifts.
  const isOpen =
    wantsOpen &&
    !isRateLimited &&
    (items.length > 0 || resultsQuery.isFetching);

  // Reset selection whenever the underlying result set changes. Also reset
  // the dismissal sentinel on each new keystroke (comparing by trimmed
  // signature) so typing after an Escape naturally reopens the popover.
  const [lastSignature, setLastSignature] = React.useState(signature);
  if (lastSignature !== signature) {
    setLastSignature(signature);
    setSelectedIndex(-1);
    if (dismissedFor !== null && dismissedFor !== signature) {
      setDismissedFor(null);
    }
  }
  const [lastResultKey, setLastResultKey] = React.useState<string>("");
  const resultKey = items.map((i) => `${i.type}:${i.data.id}`).join("|");
  if (lastResultKey !== resultKey) {
    setLastResultKey(resultKey);
    setSelectedIndex(-1);
  }

  const navigateToItem = React.useCallback(
    (index: number) => {
      const item = items[index];
      if (!item) return;
      onNavigate();
      router.push(itemToHref(item));
    },
    [items, onNavigate, router],
  );

  const navigateToDiscoverForQuery = React.useCallback(() => {
    if (trimmed.length === 0) return;
    onNavigate();
    router.push(`/discover?search=${encodeURIComponent(trimmed)}`);
  }, [trimmed, onNavigate, router]);

  // Capture-phase keydown listener on the input. Runs BEFORE the sibling
  // <SearchAutocomplete>'s React onKeyDown handler, so `stopPropagation()`
  // here is enough to block the fall-through submit-to-discover on Enter.
  React.useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    if (!isOpen) return;

    const handler = (event: KeyboardEvent) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        setSelectedIndex((i) => (items.length === 0 ? -1 : (i + 1) % items.length));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        setSelectedIndex((i) => {
          if (items.length === 0) return -1;
          if (i <= 0) return items.length - 1;
          return i - 1;
        });
        return;
      }
      if (event.key === "Enter") {
        if (selectedIndex >= 0 && selectedIndex < items.length) {
          event.preventDefault();
          event.stopPropagation();
          navigateToItem(selectedIndex);
        }
        // No selection → fall through to the sibling's submit handler which
        // navigates to the full /discover page for the query.
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setDismissedFor(signature);
        setSelectedIndex(-1);
        return;
      }
    };

    input.addEventListener("keydown", handler, { capture: true });
    return () => input.removeEventListener("keydown", handler, { capture: true });
  }, [inputRef, isOpen, items, selectedIndex, navigateToItem, signature]);

  if (!isOpen) return null;

  const activeDescendant =
    selectedIndex >= 0 && selectedIndex < items.length
      ? `top-bar-search-option-${selectedIndex}`
      : undefined;

  return (
    <div
      className="top-bar-search-popover"
      role="presentation"
      data-testid="top-bar-search-popover"
    >
      {items.length > 0 ? (
        <ul
          role="listbox"
          aria-label="Search results"
          id="top-bar-search-listbox"
          className="top-bar-search-list"
          aria-activedescendant={activeDescendant}
        >
          {items.map((item, index) => (
            <TopBarSearchResultRow
              key={`${item.type}:${item.data.id}`}
              id={`top-bar-search-option-${index}`}
              item={item}
              query={trimmed}
              isSelected={index === selectedIndex}
              onClick={() => navigateToItem(index)}
              onMouseEnter={() => setSelectedIndex(index)}
            />
          ))}
        </ul>
      ) : resultsQuery.isFetching ? (
        <div className="top-bar-search-empty" role="status" aria-busy="true">
          Searching…
        </div>
      ) : null}
      <button
        type="button"
        className="top-bar-search-footer"
        onMouseDown={(event) => {
          event.preventDefault();
          navigateToDiscoverForQuery();
        }}
      >
        <span>See all results for &ldquo;{trimmed}&rdquo;</span>
        <ArrowRight size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
