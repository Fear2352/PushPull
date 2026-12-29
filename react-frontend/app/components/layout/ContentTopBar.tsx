"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { SidebarMobileTrigger } from "@/components/ui/sidebar";
import { SearchAutocomplete } from "@/components/discover/SearchAutocomplete";
import { TopBarSearchPopover } from "@/components/layout/TopBarSearchPopover";
import { useCategories, useMuscles } from "@/lib/hooks/useLookups";
import { useSearchHistory } from "@/lib/hooks/useSearchHistory";
import {
  parsedQueryToUrlFilters,
  serializeDiscoverUrl,
} from "@/app/(app)/discover/discoverFilters";
import { parseQuery } from "@/app/(app)/discover/searchSyntax";

/**
 * Slim search bar spanning the content area to the right of the
 * sidebar. Contains a single {@link SearchAutocomplete} that parses
 * GitHub-style tokens — submitting navigates to `/discover` with the
 * parsed tokens mapped to query params.
 *
 * Pressing `/` while not focused inside another input or
 * contenteditable focuses the search box (unchanged from the prior
 * implementation).
 */
export function ContentTopBar() {
  const router = useRouter();
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [value, setValue] = React.useState("");
  // Track input focus so the inline-result popover (feature 09) only
  // opens while the user is actively typing here.
  const [isFocused, setIsFocused] = React.useState(false);

  // Pulled from lookup cache (24h staleTime) so token validation and
  // suggestions work identically in the top bar and on /discover.
  const muscles = useMuscles();
  const categories = useCategories();
  // Feature 08 — every submit from the top bar records the query in
  // the local search-history store so recent searches surface in the
  // dropdown on future focus.
  const { addQuery } = useSearchHistory();
  const muscleNames = React.useMemo(
    () => (muscles.data ?? []).map((m) => m.name),
    [muscles.data]
  );
  const categoryNames = React.useMemo(
    () => (categories.data ?? []).map((c) => c.name),
    [categories.data]
  );

  // `/` keyboard shortcut — unchanged from the pre-rework behaviour.
  React.useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "/") return;
      // Don't hijack `/` while the user is typing into a form field.
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target.isContentEditable
      ) {
        return;
      }
      event.preventDefault();
      inputRef.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleSubmit = React.useCallback(
    (submitted?: string) => {
      const trimmed = (submitted ?? value).trim();
      if (trimmed.length === 0) return;
      // Parse the query with the lookup names we have on hand. Unknown
      // muscle/category names will still flow through as warnings on the
      // /discover page after navigation — this parse pass is only used
      // to build the URL.
      const parsed = parseQuery(trimmed, muscleNames, categoryNames);
      const filters = parsedQueryToUrlFilters(parsed);
      const params = serializeDiscoverUrl(filters);
      const qs = params.toString();
      void addQuery(trimmed);
      router.push(qs.length > 0 ? `/discover?${qs}` : "/discover");
      // Clear the top bar after navigation so the next query starts fresh.
      setValue("");
    },
    [value, muscleNames, categoryNames, router, addQuery]
  );

  return (
    <div className="app-topbar">
      <div className="app-topbar-inner">
        <SidebarMobileTrigger />
        <div
          className="app-topbar-search"
          role="search"
          onFocus={() => setIsFocused(true)}
          onBlur={(event) => {
            // Keep the popover open while focus moves within the wrapper
            // (e.g., clicking a result row). Only close when focus leaves.
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
              return;
            }
            setIsFocused(false);
          }}
        >
          <SearchAutocomplete
            value={value}
            onChange={setValue}
            onSubmit={handleSubmit}
            placeholder="Search..."
            ariaLabel="Search"
            inputRef={inputRef}
            showHistory
          />
          <kbd className="app-topbar-kbd" aria-hidden="true">
            /
          </kbd>
          <TopBarSearchPopover
            query={value}
            isFocused={isFocused}
            inputRef={inputRef}
            onNavigate={() => setValue("")}
          />
        </div>
      </div>
    </div>
  );
}
