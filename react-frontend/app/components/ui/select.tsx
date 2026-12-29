"use client";

import * as React from "react";
import { Popover as RadixPopover } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Canonical `<Select>` wrapper for the project.
 *
 * History:
 *   - Phase 6.4 / MT-24: introduced as a wrapper around `@radix-ui/react-select`
 *     so the stats sort dropdowns matched the rest of the design language.
 *   - Phase 33 / MT-97: tried to suppress the body scroll-lock that Radix
 *     Select inherits from `react-remove-scroll`. Only patched the
 *     scrollbar-gutter jitter (`html { overflow-y: scroll }`) — the lock
 *     itself stayed.
 *   - Phase 48 / MT-157: rebuilt on Radix Popover (`modal={false}`) so no
 *     `RemoveScroll` wrap is involved. Body's `overflow` stays `visible`
 *     when the listbox is open, so our sticky `.app-topbar` + `.app-sidebar`
 *     no longer fly off-screen during dropdown open. The trigger keeps
 *     `role="combobox"` and the popover content hosts a `role="listbox"`
 *     with `aria-activedescendant`-tracked options, mirroring the WAI-ARIA
 *     "Editable Combobox With List Autocomplete" pattern minus the typing
 *     surface (we drive the active option from the keyboard alone, not
 *     typeahead).
 *
 * The external API is intentionally identical to the previous Radix Select
 * wrapper so existing callsites (`AtomicMuscleTable`, `StatsRangeSelector`,
 * `StatsClient`, `UnifiedFilterPanel`, …) compile without changes.
 *
 * Two surfaces are exported:
 *
 * 1. `<Select … options=[…] value=… onValueChange=… />` — the
 *    convenience wrapper that 99% of callsites use.
 * 2. `SelectRoot / Trigger / Content / Item / …` re-exports — aliased to
 *    the matching `Popover.*` primitives so callers that previously
 *    composed `Select.Root` etc. for item-level customisation still
 *    compile. New callers should prefer the wrapper.
 */

export type SelectOption<T extends string = string> = {
  value: T;
  label: React.ReactNode;
};

interface SelectPropsCommon<T extends string = string> {
  options: ReadonlyArray<SelectOption<T>>;
  placeholder?: string;
  /** Accessibility label forwarded to the trigger. */
  "aria-label"?: string;
  /** Forwarded to the trigger for form-level validity wiring. */
  "aria-invalid"?: React.AriaAttributes["aria-invalid"];
  /** Forwarded to the trigger for `<p id>`-based error messaging. */
  "aria-describedby"?: string;
  /** Forwarded to the trigger when the field is required. */
  "aria-required"?: React.AriaAttributes["aria-required"];
  /** Optional id for label association. */
  id?: string;
  /** Width hint — pass `"trigger"` (default) or a CSS length string. */
  contentWidth?: "trigger" | string;
  /** Optional className appended to the trigger. */
  className?: string;
  disabled?: boolean;
  /**
   * Optional override for the option label rendered inside each
   * `[role="option"]` row. When supplied the listbox renders
   * `renderItem(option)` in place of `option.label`. The trigger still
   * uses `option.label` so callers don't have to render the same shape
   * twice (commit selector wants a richly-formatted row in the listbox
   * but a compact "hash · name" line in the trigger).
   */
  renderItem?: (option: SelectOption<T>) => React.ReactNode;
}

export interface SelectStringProps<T extends string = string>
  extends SelectPropsCommon<T> {
  value: T;
  onValueChange: (next: T) => void;
  valueType?: "string";
}

export interface SelectNumberProps extends SelectPropsCommon<string> {
  /**
   * Numeric callsite — accept `""` for the empty/placeholder state so
   * forms with a "Select …" sentinel keep their natural shape (no
   * `-1` magic-number dance at the consumer).
   */
  value: number | "";
  onValueChange: (next: number) => void;
  valueType: "number";
}

export type SelectProps<T extends string = string> =
  | SelectStringProps<T>
  | SelectNumberProps;

/**
 * Numeric callsites (visibility ids, weekday offset, per-page count, …)
 * pass `valueType="number"`; option values stay string-typed (so the
 * placeholder + empty-state shape is uniform with string callsites) and
 * the comparisons + `onValueChange` payload coerce via `Number(value)`.
 * Default `valueType="string"` keeps the legacy contract for sort
 * dropdowns + hash-keyed selectors.
 */
export function Select<T extends string = string>(props: SelectProps<T>) {
  const {
    options,
    value,
    onValueChange,
    placeholder,
    "aria-label": ariaLabel,
    "aria-invalid": ariaInvalid,
    "aria-describedby": ariaDescribedBy,
    "aria-required": ariaRequired,
    id,
    contentWidth = "trigger",
    className,
    disabled,
    valueType = "string",
    renderItem,
  } = props;
  const [open, setOpen] = React.useState(false);
  const reactId = React.useId();
  const listboxId = `${reactId}-listbox`;
  const optionId = (i: number) => `${reactId}-option-${i}`;

  // Option values are always string-typed internally. Numeric callsites
  // pass `value: number | ""`; coerce to a comparable string before
  // matching so the lookup is type-uniform.
  const valueAsString = value === "" ? "" : String(value);
  const selectedIndex = React.useMemo(
    () => options.findIndex((o) => o.value === valueAsString),
    [options, valueAsString],
  );

  const [activeIndex, setActiveIndex] = React.useState(() =>
    selectedIndex >= 0 ? selectedIndex : 0,
  );

  const optionRefs = React.useRef<Array<HTMLDivElement | null>>([]);

  // Reset highlight to the selected option each time the listbox opens.
  React.useEffect(() => {
    if (!open) return;
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
  }, [open, selectedIndex]);

  // Keep the highlighted option in view (Up/Down past the visible edge).
  React.useEffect(() => {
    if (!open) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  const commit = React.useCallback(
    (i: number) => {
      const opt = options[i];
      if (!opt) return;
      if (valueType === "number") {
        (onValueChange as (next: number) => void)(Number(opt.value));
      } else {
        (onValueChange as (next: string) => void)(opt.value);
      }
      setOpen(false);
    },
    [options, onValueChange, valueType],
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (
        e.key === "ArrowDown" ||
        e.key === "ArrowUp" ||
        e.key === "Enter" ||
        e.key === " "
      ) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setActiveIndex((i) => Math.min(i + 1, options.length - 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setActiveIndex((i) => Math.max(i - 1, 0));
        break;
      case "Home":
        e.preventDefault();
        setActiveIndex(0);
        break;
      case "End":
        e.preventDefault();
        setActiveIndex(options.length - 1);
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        commit(activeIndex);
        break;
      case "Escape":
        e.preventDefault();
        setOpen(false);
        break;
      case "Tab":
        // Let focus leave the trigger naturally — close so the listbox
        // doesn't linger.
        setOpen(false);
        break;
    }
  };

  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  return (
    <RadixPopover.Root open={open} onOpenChange={setOpen} modal={false}>
      <RadixPopover.Trigger
        id={id}
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        aria-required={ariaRequired}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open ? optionId(activeIndex) : undefined}
        role="combobox"
        type="button"
        disabled={disabled}
        className={cn("ui-select-trigger", className)}
        data-state={open ? "open" : "closed"}
        data-disabled={disabled ? "" : undefined}
        onKeyDown={handleKeyDown}
      >
        <span>{selected ? selected.label : (placeholder ?? "")}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content
          align="start"
          sideOffset={4}
          className="ui-select-content"
          // Keep focus on the trigger; we drive the highlight via
          // `aria-activedescendant`. Without this Popover would auto-focus
          // its first focusable child on open and our keyboard model
          // (trigger → onKeyDown) would silently break.
          onOpenAutoFocus={(e) => e.preventDefault()}
          // Returning focus to the trigger on close is Popover's default,
          // matches the WAI-ARIA combobox pattern.
          style={{
            width:
              contentWidth === "trigger"
                ? "var(--radix-popover-trigger-width)"
                : contentWidth,
          }}
        >
          <div
            id={listboxId}
            role="listbox"
            tabIndex={-1}
            className="ui-select-viewport"
            aria-activedescendant={optionId(activeIndex)}
          >
            {options.map((option, i) => {
              const isSelected = option.value === valueAsString;
              const isActive = i === activeIndex;
              return (
                <div
                  key={String(option.value)}
                  ref={(el) => {
                    optionRefs.current[i] = el;
                  }}
                  id={optionId(i)}
                  role="option"
                  aria-selected={isSelected}
                  data-active={isActive ? "true" : undefined}
                  data-selected={isSelected ? "true" : undefined}
                  className="ui-select-item"
                  // Mouse interaction commits the option. Hover updates the
                  // highlight so keyboard + mouse don't fight.
                  onPointerDown={(e) => {
                    // Prevent the trigger from losing focus to the option
                    // before our click handler runs — Popover would close
                    // first and our commit would race the close.
                    e.preventDefault();
                  }}
                  onClick={() => commit(i)}
                  onMouseEnter={() => setActiveIndex(i)}
                >
                  <span>
                    {renderItem
                      ? renderItem(
                          option as SelectOption<T> & SelectOption<string>,
                        )
                      : option.label}
                  </span>
                  {isSelected ? (
                    <Check
                      size={14}
                      aria-hidden="true"
                      className="ui-select-item-indicator"
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}

// Lower-level primitive re-exports kept for backwards compatibility with
// any caller that composed the previous Radix Select primitives by hand.
// Aliased to the equivalent Radix Popover parts. New callers should
// prefer the `<Select>` wrapper above.
export const SelectRoot = RadixPopover.Root;
export const SelectTrigger = RadixPopover.Trigger;
export const SelectPortal = RadixPopover.Portal;
export const SelectContent = RadixPopover.Content;
