"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Search, X } from "lucide-react";

import { Select } from "@/components/ui/select";

/**
 * Canonical filter panel for repo-listing pages and pickers.
 *
 * Pure presentation + per-slot controlled state. Every slot is optional —
 * a consumer page passes only the slots it wants rendered, in the shape
 * that already drives its URL state, and the panel renders them. The
 * panel owns no data fetching and no knowledge of `DiscoverUrlFilters`
 * or any other consumer shape.
 *
 * Layout (top → bottom, only non-null slots render):
 *
 *   summary (< breakpoint)    — "Filters (N active)" + chevron
 *   warnings banner           — dismissible per-row
 *   source pill row           — "My Library / Hidden / Public" (picker-mode)
 *   scope pill row            — "In Library / Hidden" (page-mode tab-style)
 *   search input              — plain-text, no token parsing
 *   types chip row
 *   user input
 *   visibility
 *   sort
 *   isLibrary pill row
 *   isForked select
 *   isStarred select          — consumer gates on auth
 *   created-range dates
 *   exercise group            — muscles + categories (consumer scopes to
 *                               "types includes exercise"). Phase 55.1
 *                               (MT-140): moved to the bottom because
 *                               the exercise-only filters are off-topic
 *                               for non-exercise asset types and the
 *                               user expects them lowest priority in
 *                               the visual scan.
 *
 * Variants:
 *   `variant="page"` (default) — library hub, discover, starred, user
 *     profile. Body permanently expanded at ≥ 1200 px (summary hidden
 *     by viewport `@media`); `matchMedia` effect drives `<details>.open`
 *     on crossing the breakpoint so user-initiated toggles persist.
 *   `variant="picker"` — inside a modal / dialog. The body is rendered
 *     `<details open>` declaratively (no JS — the modal is the user's
 *     focus surface, so collapse-then-expand isn't useful). Layout and
 *     summary visibility are driven by a `@container` query on the
 *     consumer's `.unified-filter-picker-shell` wrapper (Phase 59.4 /
 *     MT-175): the panel + results render side-by-side at ≥ 1024 px
 *     host width and stack vertically below, regardless of viewport.
 *
 * Phone variant (Phase 55.2 — MT-141):
 *   At ≤ 640 px the panel renders as a button-only trigger (the existing
 *   "Filters (N active)" summary, repurposed as a `<button>` rather than
 *   the `<details>` summary). Tapping the trigger opens a portal-based
 *   full-screen sheet (`role="dialog"`, `aria-modal="true"`) containing
 *   the same body content with a sticky header (Filters title + close)
 *   and sticky footer (Apply filters + optional Reset). Filters apply
 *   live as on desktop — "Apply filters" is a close affordance, not a
 *   commit barrier; the panel does not stage state. The sheet uses the
 *   same `createPortal(..., document.body)` pattern as `ConfirmDialog`
 *   for codebase consistency and locks body scroll while open. MT-157's
 *   topbar collapse from `react-remove-scroll` does not reproduce here
 *   because the sheet is the user's focus surface — body-scroll lock is
 *   the intended behaviour.
 */

export interface UnifiedFilterPanelScopeTab<T extends string> {
  value: T;
  label: string;
  count?: number;
}

export interface UnifiedFilterPanelOption<T extends string> {
  value: T;
  label: string;
}

export type ForkedOption = "any" | "forked" | "originals";
export type StarredOption = "any" | "starred" | "unstarred";
export type LibraryScopeOption = "library" | "hidden" | "all";
/**
 * Tri-pill source selector for picker-mode consumers. Swaps endpoint +
 * query between the authed library (`getLibrary` with `is_library=true`),
 * the hidden implicit-fork pool (`getLibrary` with `is_library=false`),
 * and the public discover feed (`getDiscover`). See Library + Filter
 * Rework Phase H decision 3.
 */
export type LibraryScopeSourcePill = "library" | "hidden" | "public";

export type UnifiedFilterPanelVariant = "page" | "picker";

export interface UnifiedFilterPanelProps<
  Scope extends string = string,
  Type extends string = string,
  Visibility extends string = string,
  Sort extends string = string,
> {
  /**
   * aria-label on the outer `<aside>`. Defaults to "Filters". Picker-mode
   * consumers should pass a scoped label (e.g. "Exercise picker filters")
   * so multiple panels on the same screen (library + picker modal open
   * at once) remain distinguishable to screen readers.
   */
  ariaLabel?: string;

  /**
   * Layout variant. `"page"` (default) — library/discover/starred/user
   * profile; body auto-opens at ≥ 1200 px. `"picker"` — inside a modal;
   * body auto-opens at ≥ 1024 px (tighter breakpoint — modals are
   * narrower than the library-layout grid). The picker variant also
   * emits `data-variant="picker"` on the `<details>` element so
   * consumers can opt into the picker-shell grid.
   */
  variant?: UnifiedFilterPanelVariant;

  /**
   * Picker-mode tri-pill source selector: "My Library" (`is_library=true`)
   * / "Hidden" (`is_library=false`) / "Public" (discover). Rendered as a
   * tab row using the same `.unified-filter-tabs` shape as `scope`.
   * Consumer owns the endpoint + queryKey swap driven by `value`.
   */
  source?: {
    value: LibraryScopeSourcePill;
    onChange: (value: LibraryScopeSourcePill) => void;
    ariaLabel?: string;
    labels?: Partial<Record<LibraryScopeSourcePill, string>>;
  };

  /** Optional "In Library / Hidden" style tabs rendered as a pill row. */
  scope?: {
    value: Scope;
    options: ReadonlyArray<UnifiedFilterPanelScopeTab<Scope>>;
    onChange: (value: Scope) => void;
    ariaLabel?: string;
  };

  /**
   * Plain-text search input. NOT the GitHub-style `type:X muscle:Y` parser
   * — consumers that want the parser mount `<SearchAutocomplete>`
   * elsewhere (e.g. ContentTopBar). State + debounce live on the consumer.
   */
  search?: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    ariaLabel?: string;
  };

  /** Multi-select asset-type chip group. */
  types?: {
    value: ReadonlySet<Type>;
    options: readonly Type[];
    labels?: Partial<Record<Type, string>>;
    onToggle: (type: Type) => void;
    ariaLabel?: string;
  };

  /** Free-form user filter (text input — not a typeahead). */
  user?: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    ariaLabel?: string;
  };

  /** Single-select visibility (pill group or `<select>` — see asPillGroup). */
  visibility?: {
    value: Visibility;
    options: ReadonlyArray<UnifiedFilterPanelOption<Visibility>>;
    onChange: (value: Visibility) => void;
    asPillGroup?: boolean;
    ariaLabel?: string;
  };

  /** Single-select sort. */
  sort?: {
    value: Sort;
    options: ReadonlyArray<UnifiedFilterPanelOption<Sort>>;
    onChange: (value: Sort) => void;
    ariaLabel?: string;
  };

  /** Tri-state forked filter ("any" / "forked" / "originals"). */
  isForked?: {
    value: ForkedOption;
    onChange: (value: ForkedOption) => void;
    ariaLabel?: string;
  };

  /**
   * Tri-state starred filter. Consumer gates on auth — if the viewer is
   * anonymous, omit the prop.
   */
  isStarred?: {
    value: StarredOption;
    onChange: (value: StarredOption) => void;
    ariaLabel?: string;
  };

  /** "In Library / Hidden / All" pill row for library-scoped endpoints. */
  isLibrary?: {
    value: LibraryScopeOption;
    onChange: (value: LibraryScopeOption) => void;
    ariaLabel?: string;
  };

  /** Created-after date (ISO yyyy-mm-dd or empty string). */
  createdAfter?: {
    value: string;
    onChange: (value: string) => void;
    ariaLabel?: string;
  };

  /** Created-before date (ISO yyyy-mm-dd or empty string). */
  createdBefore?: {
    value: string;
    onChange: (value: string) => void;
    ariaLabel?: string;
  };

  /**
   * Exercise-scoped multi-select muscles. Consumer passes the prop only
   * when it's relevant (e.g. discover's type filter includes "exercise").
   */
  exerciseMuscles?: {
    value: readonly string[];
    options: readonly string[];
    onChange: (value: string[]) => void;
    tooltip?: string;
  };

  /** Exercise-scoped multi-select categories. Same omit-pattern as muscles. */
  exerciseCategories?: {
    value: readonly string[];
    options: readonly string[];
    onChange: (value: string[]) => void;
    tooltip?: string;
  };

  /** Backend warnings list. Rendered as dismissible info rows. */
  warnings?: readonly string[];

  /**
   * Count of active filters shown in the collapsible summary. Consumer
   * computes it — the panel doesn't know what "default" means for each
   * slot.
   */
  activeFilterCount?: number;

  /**
   * Echoed by the backend as the "types the endpoint actually served".
   * Rendered as a `data-types-included` attribute for observability.
   */
  typesIncluded?: readonly string[];

  /**
   * Optional consumer-supplied reset callback. When supplied, the phone
   * full-screen sheet (≤ 640 px) renders a "Reset" button in the sticky
   * footer that fires this callback. Consumers wire this to their own
   * URL-state reset (e.g. clearing all `?type=` / `?sort=` / `?user=`
   * params back to defaults). Hidden when undefined. The desktop /
   * tablet inline panel does not render a Reset button — Phase 55.2
   * scopes Reset to the mobile sheet only.
   */
  onReset?: () => void;
}

const DISCLOSURE_OPEN_QUERY_PAGE = "(min-width: 1200px)";
const MOBILE_SHEET_QUERY = "(max-width: 640px)";

function sourcePillOptions(
  labels?: Partial<Record<LibraryScopeSourcePill, string>>
) {
  return [
    { value: "library" as const, label: labels?.library ?? "My Library" },
    { value: "hidden" as const, label: labels?.hidden ?? "Hidden" },
    { value: "public" as const, label: labels?.public ?? "Public" },
  ];
}

function forkedOptions(labels?: { any?: string; forked?: string; originals?: string }) {
  return [
    { value: "any" as const, label: labels?.any ?? "Any" },
    { value: "forked" as const, label: labels?.forked ?? "Only forks" },
    { value: "originals" as const, label: labels?.originals ?? "Originals only" },
  ];
}

function starredOptions() {
  return [
    { value: "any" as const, label: "Any" },
    { value: "starred" as const, label: "Only starred" },
    { value: "unstarred" as const, label: "Only unstarred" },
  ];
}

function libraryScopeOptions() {
  return [
    { value: "library" as const, label: "In Library" },
    { value: "hidden" as const, label: "Hidden" },
    { value: "all" as const, label: "All" },
  ];
}

export function UnifiedFilterPanel<
  Scope extends string = string,
  Type extends string = string,
  Visibility extends string = string,
  Sort extends string = string,
>(props: UnifiedFilterPanelProps<Scope, Type, Visibility, Sort>) {
  const {
    ariaLabel,
    variant = "page",
    source,
    scope,
    search,
    types,
    user,
    visibility,
    sort,
    isForked,
    isStarred,
    isLibrary,
    createdAfter,
    createdBefore,
    exerciseMuscles,
    exerciseCategories,
    warnings,
    activeFilterCount,
    typesIncluded,
    onReset,
  } = props;

  // Responsive collapsible — at ≥ breakpoint the body is always open and
  // the summary row is hidden via CSS. Below it, the summary is visible
  // and clicking toggles. Imperative `open` assignment preserves user
  // toggles between breakpoint crossings. Page variant only — the picker
  // variant is rendered `<details open>` declaratively below (Phase 59.4
  // / MT-175): a modal is the user's focus surface, so the body should
  // always be visible regardless of host width, and the layout itself
  // is driven by the consumer's picker-shell `@container` query.
  const disclosureRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (variant === "picker") return;
    const mq = window.matchMedia(DISCLOSURE_OPEN_QUERY_PAGE);
    const apply = () => {
      if (disclosureRef.current) disclosureRef.current.open = mq.matches;
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [variant]);

  // Phase 55.2 (MT-141) — phone full-screen sheet. Tracks viewport ≤ 640
  // px via matchMedia. SSR + first paint always render the desktop
  // branch (false default); after mount the effect flips to mobile when
  // applicable. Cross-breakpoint flips re-mount the body subtree, which
  // is the correct behaviour for resize events on a mobile device.
  // Auto-close-on-widen folded into the listener (per the React 19
  // set-state-in-effect rule — listener callbacks are an allowed
  // surface for setState).
  const [isMobile, setIsMobile] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia(MOBILE_SHEET_QUERY);
    const apply = () => {
      setIsMobile(mq.matches);
      if (!mq.matches) setSheetOpen(false);
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
  // Body scroll lock + escape close while the sheet is open. Pattern
  // mirrors `ConfirmDialog`. MT-157's `react-remove-scroll` collapse of
  // the sticky topbar does NOT reproduce here because at ≤ 640 px the
  // sheet is meant to obscure the page entirely — losing the topbar /
  // sidebar is the intended behaviour, not a regression.
  useEffect(() => {
    if (!sheetOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSheetOpen(false);
    };
    document.addEventListener("keydown", handleKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [sheetOpen]);

  const [dismissedWarnings, setDismissedWarnings] = useState<Set<string>>(
    new Set()
  );
  const visibleWarnings = useMemo(() => {
    const list = warnings ?? [];
    return list.filter((w) => !dismissedWarnings.has(w));
  }, [warnings, dismissedWarnings]);

  const dismissWarning = (warning: string) => {
    setDismissedWarnings((prev) => {
      const next = new Set(prev);
      next.add(warning);
      return next;
    });
  };

  const countLabel =
    typeof activeFilterCount === "number" && activeFilterCount > 0
      ? ` (${activeFilterCount} active)`
      : "";

  const bodyContent = (
    <>
      {visibleWarnings.length > 0 ? (
        <div
          className="unified-filter-warnings"
          role="status"
          aria-live="polite"
        >
          {visibleWarnings.map((w) => (
            <div key={w} className="unified-filter-warning">
              <span>{w}</span>
              <button
                type="button"
                aria-label="Dismiss warning"
                onClick={() => dismissWarning(w)}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {source ? <SourceRow {...source} /> : null}
      {scope ? <ScopeRow {...scope} /> : null}
      {search ? <SearchRow {...search} /> : null}
      {types ? <TypesRow {...types} /> : null}
      {user ? <UserRow {...user} /> : null}
      {visibility ? <VisibilityRow {...visibility} /> : null}
      {sort ? <SortRow {...sort} /> : null}
      {isLibrary ? <IsLibraryRow {...isLibrary} /> : null}
      {isForked ? <IsForkedRow {...isForked} /> : null}
      {isStarred ? <IsStarredRow {...isStarred} /> : null}
      {createdAfter || createdBefore ? (
        <CreatedRangeRow
          createdAfter={createdAfter}
          createdBefore={createdBefore}
        />
      ) : null}
      {exerciseMuscles || exerciseCategories ? (
        <UnifiedFilterGroup
          id="unified-filter-exercise-heading"
          title="Exercise"
          tooltip={
            exerciseMuscles?.tooltip ??
            exerciseCategories?.tooltip ??
            "Only applied to exercise results"
          }
        >
          {exerciseMuscles ? (
            <NamedMultiSelect
              label="Muscles"
              values={[...exerciseMuscles.value]}
              options={exerciseMuscles.options}
              onChange={exerciseMuscles.onChange}
            />
          ) : null}
          {exerciseCategories ? (
            <NamedMultiSelect
              label="Categories"
              values={[...exerciseCategories.value]}
              options={exerciseCategories.options}
              onChange={exerciseCategories.onChange}
            />
          ) : null}
        </UnifiedFilterGroup>
      ) : null}
    </>
  );

  if (isMobile) {
    return (
      <aside
        className="unified-filter-panel-wrap"
        aria-label={ariaLabel ?? "Filters"}
        data-types-included={(typesIncluded ?? []).join(",")}
        data-mobile="true"
      >
        <button
          type="button"
          className="unified-filter-summary unified-filter-summary--mobile-trigger"
          data-variant={variant}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          onClick={() => setSheetOpen(true)}
        >
          <span>
            Filters
            {countLabel ? (
              <span className="unified-filter-count">{countLabel}</span>
            ) : null}
          </span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className="unified-filter-chevron"
          />
        </button>
        {sheetOpen && typeof document !== "undefined"
          ? createPortal(
              <div
                className="unified-filter-sheet-backdrop"
                role="presentation"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setSheetOpen(false);
                }}
              >
                <div
                  className="unified-filter-sheet"
                  role="dialog"
                  aria-modal="true"
                  aria-label={ariaLabel ?? "Filters"}
                >
                  <header className="unified-filter-sheet-header">
                    <h2 className="unified-filter-sheet-title">Filters</h2>
                    <button
                      type="button"
                      aria-label="Close filters"
                      className="unified-filter-sheet-close"
                      onClick={() => setSheetOpen(false)}
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  </header>
                  <div className="unified-filter-sheet-body">{bodyContent}</div>
                  <footer className="unified-filter-sheet-footer">
                    {onReset ? (
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => {
                          onReset();
                        }}
                      >
                        Reset
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => setSheetOpen(false)}
                    >
                      Apply filters
                    </button>
                  </footer>
                </div>
              </div>,
              document.body
            )
          : null}
      </aside>
    );
  }

  return (
    <aside
      className="unified-filter-panel-wrap"
      aria-label={ariaLabel ?? "Filters"}
      data-types-included={(typesIncluded ?? []).join(",")}
    >
      <details
        ref={disclosureRef}
        className="unified-filter-panel"
        data-variant={variant}
        open={variant === "picker" ? true : undefined}
      >
        <summary className="unified-filter-summary">
          <span>
            Filters
            {countLabel ? (
              <span className="unified-filter-count">{countLabel}</span>
            ) : null}
          </span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className="unified-filter-chevron"
          />
        </summary>

        <div className="unified-filter-body">{bodyContent}</div>
      </details>
    </aside>
  );
}

// -- slot sub-components ----------------------------------------------------

function SourceRow({
  value,
  onChange,
  ariaLabel,
  labels,
}: NonNullable<UnifiedFilterPanelProps["source"]>) {
  return (
    <div
      className="unified-filter-tabs"
      role="tablist"
      aria-label={ariaLabel ?? "Source"}
      data-slot="source"
    >
      {sourcePillOptions(labels).map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="tab"
          aria-selected={value === opt.value}
          className="unified-filter-tab"
          data-active={value === opt.value}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function ScopeRow<Scope extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: NonNullable<UnifiedFilterPanelProps<Scope>["scope"]>) {
  return (
    <div
      className="unified-filter-tabs"
      role="tablist"
      aria-label={ariaLabel ?? "Scope"}
    >
      {options.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={value === tab.value}
          className="unified-filter-tab"
          data-active={value === tab.value}
          onClick={() => onChange(tab.value)}
        >
          {tab.label}
          {typeof tab.count === "number" ? (
            <span className="unified-filter-tab-count" aria-hidden="true">
              {tab.count}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

function SearchRow({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: NonNullable<UnifiedFilterPanelProps["search"]>) {
  return (
    <div className="unified-filter-search">
      <Search size={14} aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
        placeholder={placeholder ?? "Search…"}
        aria-label={ariaLabel ?? "Search"}
        className="unified-filter-search-input"
      />
    </div>
  );
}

function TypesRow<Type extends string>({
  value,
  options,
  labels,
  onToggle,
  ariaLabel,
}: NonNullable<UnifiedFilterPanelProps<string, Type>["types"]>) {
  return (
    <div className="unified-filter-row">
      <div className="unified-filter-label">Types</div>
      <div
        className="unified-filter-chips"
        role="group"
        aria-label={ariaLabel ?? "Asset types"}
      >
        {options.map((type) => {
          const selected = value.has(type);
          return (
            <button
              key={type}
              type="button"
              role="checkbox"
              aria-checked={selected}
              data-selected={selected ? "true" : undefined}
              className="unified-filter-chip"
              onClick={() => onToggle(type)}
            >
              {labels?.[type] ?? defaultTypeLabel(type)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function defaultTypeLabel(type: string): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

function UserRow({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: NonNullable<UnifiedFilterPanelProps["user"]>) {
  return (
    <div className="unified-filter-row">
      <label
        className="unified-filter-label"
        htmlFor="unified-filter-user"
      >
        {ariaLabel ?? "User"}
      </label>
      <input
        id="unified-filter-user"
        type="text"
        className="unified-filter-input"
        placeholder={placeholder ?? "e.g. alice"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function VisibilityRow<Visibility extends string>({
  value,
  options,
  onChange,
  asPillGroup,
  ariaLabel,
}: NonNullable<UnifiedFilterPanelProps<string, string, Visibility>["visibility"]>) {
  if (asPillGroup) {
    return (
      <div className="unified-filter-row">
        <div className="unified-filter-label">
          {ariaLabel ?? "Visibility"}
        </div>
        <div
          className="unified-filter-chips"
          role="group"
          aria-label={ariaLabel ?? "Visibility"}
        >
          {options.map((opt) => {
            const selected = value === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                className="unified-filter-chip"
                data-selected={selected ? "true" : undefined}
                aria-pressed={selected}
                onClick={() => onChange(opt.value)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>
    );
  }
  return (
    <div className="unified-filter-row">
      <label
        className="unified-filter-label"
        htmlFor="unified-filter-visibility"
      >
        {ariaLabel ?? "Visibility"}
      </label>
      <Select<Visibility>
        id="unified-filter-visibility"
        options={options}
        value={value}
        onValueChange={onChange}
        aria-label={ariaLabel ?? "Visibility"}
      />
    </div>
  );
}

function SortRow<Sort extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: NonNullable<UnifiedFilterPanelProps<string, string, string, Sort>["sort"]>) {
  return (
    <div className="unified-filter-row">
      <label
        className="unified-filter-label"
        htmlFor="unified-filter-sort"
      >
        {ariaLabel ?? "Sort"}
      </label>
      <Select<Sort>
        id="unified-filter-sort"
        options={options}
        value={value}
        onValueChange={onChange}
        aria-label={ariaLabel ?? "Sort"}
      />
    </div>
  );
}

function IsForkedRow({
  value,
  onChange,
  ariaLabel,
}: NonNullable<UnifiedFilterPanelProps["isForked"]>) {
  return (
    <div className="unified-filter-row">
      <label
        className="unified-filter-label"
        htmlFor="unified-filter-forked"
      >
        {ariaLabel ?? "Forked"}
      </label>
      <Select<ForkedOption>
        id="unified-filter-forked"
        options={forkedOptions()}
        value={value}
        onValueChange={onChange}
        aria-label={ariaLabel ?? "Forked"}
      />
    </div>
  );
}

function IsStarredRow({
  value,
  onChange,
  ariaLabel,
}: NonNullable<UnifiedFilterPanelProps["isStarred"]>) {
  return (
    <div className="unified-filter-row">
      <label
        className="unified-filter-label"
        htmlFor="unified-filter-starred"
      >
        {ariaLabel ?? "Starred"}
      </label>
      <Select<StarredOption>
        id="unified-filter-starred"
        options={starredOptions()}
        value={value}
        onValueChange={onChange}
        aria-label={ariaLabel ?? "Starred"}
      />
    </div>
  );
}

function IsLibraryRow({
  value,
  onChange,
  ariaLabel,
}: NonNullable<UnifiedFilterPanelProps["isLibrary"]>) {
  return (
    <div className="unified-filter-row">
      <div className="unified-filter-label">
        {ariaLabel ?? "Library scope"}
      </div>
      <div
        className="unified-filter-chips"
        role="group"
        aria-label={ariaLabel ?? "Library scope"}
      >
        {libraryScopeOptions().map((opt) => {
          const selected = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              className="unified-filter-chip"
              data-selected={selected ? "true" : undefined}
              aria-pressed={selected}
              onClick={() => onChange(opt.value)}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface CreatedRangeRowProps {
  createdAfter?: UnifiedFilterPanelProps["createdAfter"];
  createdBefore?: UnifiedFilterPanelProps["createdBefore"];
}

function CreatedRangeRow({ createdAfter, createdBefore }: CreatedRangeRowProps) {
  return (
    <div className="unified-filter-row">
      <div className="unified-filter-label">Created</div>
      <div className="unified-filter-daterange">
        <input
          type="date"
          aria-label={createdAfter?.ariaLabel ?? "Created after"}
          className="unified-filter-input"
          value={createdAfter?.value ?? ""}
          onChange={(e) => createdAfter?.onChange(e.target.value)}
          disabled={!createdAfter}
        />
        <span aria-hidden="true">to</span>
        <input
          type="date"
          aria-label={createdBefore?.ariaLabel ?? "Created before"}
          className="unified-filter-input"
          value={createdBefore?.value ?? ""}
          onChange={(e) => createdBefore?.onChange(e.target.value)}
          disabled={!createdBefore}
        />
      </div>
    </div>
  );
}

interface UnifiedFilterGroupProps {
  id: string;
  title: string;
  tooltip?: string;
  children: ReactNode;
}

function UnifiedFilterGroup({
  id,
  title,
  tooltip,
  children,
}: UnifiedFilterGroupProps) {
  const hint =
    tooltip && tooltip.trim().length > 0 ? tooltip : "No additional info";
  return (
    <section
      className="unified-filter-group"
      aria-labelledby={id}
      data-group={title.toLowerCase()}
    >
      <header className="unified-filter-group-header">
        <h3 id={id} className="unified-filter-group-title">
          {title}
        </h3>
        <span className="unified-filter-group-hint">{hint}</span>
      </header>
      <div className="unified-filter-group-body">{children}</div>
    </section>
  );
}

interface NamedMultiSelectProps {
  label: string;
  values: string[];
  options: readonly string[];
  onChange: (next: string[]) => void;
}

function NamedMultiSelect({
  label,
  values,
  options,
  onChange,
}: NamedMultiSelectProps) {
  const [query, setQuery] = useState("");
  const normalised = query.trim().toLowerCase();

  const selectedSet = useMemo(
    () => new Set(values.map((v) => v.toLowerCase())),
    [values]
  );

  const remainingOptions = useMemo(
    () => options.filter((o) => !selectedSet.has(o.toLowerCase())),
    [options, selectedSet]
  );

  const filtered = useMemo(() => {
    if (normalised.length === 0) return remainingOptions;
    return remainingOptions.filter((o) =>
      o.toLowerCase().startsWith(normalised)
    );
  }, [remainingOptions, normalised]);

  const add = (name: string) => {
    const lower = name.toLowerCase();
    if (values.includes(lower)) return;
    onChange([...values, lower]);
    setQuery("");
  };

  const remove = (name: string) => {
    onChange(values.filter((v) => v !== name));
  };

  return (
    <div className="unified-filter-multi">
      <div className="unified-filter-multi-label">{label}</div>
      <div
        className="unified-filter-multi-chips"
        aria-label={`${label} selections`}
      >
        {values.length === 0 ? (
          <span className="unified-filter-multi-empty">All</span>
        ) : (
          values.map((v) => (
            <span key={v} className="unified-filter-multi-chip">
              {v}
              <button
                type="button"
                aria-label={`Remove ${v}`}
                onClick={() => remove(v)}
              >
                <X size={10} aria-hidden="true" />
              </button>
            </span>
          ))
        )}
      </div>
      <input
        type="text"
        aria-label={`Add ${label.toLowerCase()}`}
        className="unified-filter-input"
        placeholder={`Add ${label.toLowerCase()}…`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {normalised.length > 0 && filtered.length > 0 ? (
        <ul
          className="unified-filter-multi-options"
          role="listbox"
          aria-label={`${label} suggestions`}
        >
          {filtered.slice(0, 10).map((o) => (
            <li
              key={o}
              role="option"
              aria-selected="false"
              className="unified-filter-multi-option"
              onMouseDown={(e) => {
                e.preventDefault();
                add(o);
              }}
            >
              {o}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
