"use client";

import { Info } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

export interface InfoPopoverProps {
  label: string;
  children: ReactNode;
  className?: string;
  iconSize?: number;
  align?: "start" | "end";
}

export function InfoPopover({
  label,
  children,
  className,
  iconSize = 14,
  align = "start",
}: InfoPopoverProps) {
  // `pinned` is the click-toggled state. Hover is handled via CSS
  // `:hover` / `:focus-within` on the root so the mouse layer doesn't
  // fight the click layer (the previous mouseleave-after-click race).
  const [pinned, setPinned] = useState(false);
  const cardId = useId();
  const rootRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!pinned) return;
    const onDocClick = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setPinned(false);
      }
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setPinned(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [pinned]);

  // Narrow-viewport open-state positioning: write the trigger's viewport
  // bottom into a CSS var so the @media (max-width: 640px) rule can pin
  // the card to viewport edges with a correct vertical anchor.
  useLayoutEffect(() => {
    if (!pinned) return;
    const root = rootRef.current;
    const trigger = root?.querySelector<HTMLButtonElement>(".info-popover-trigger");
    if (!root || !trigger) return;
    const update = () => {
      const r = trigger.getBoundingClientRect();
      root.style.setProperty("--info-popover-anchor-top", `${Math.round(r.bottom + 8)}px`);
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [pinned]);

  const toggle = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      setPinned((value) => !value);
    },
    [],
  );

  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setPinned((value) => !value);
      } else if (event.key === "Escape") {
        setPinned(false);
      }
    },
    [],
  );

  const rootClass = ["info-popover", className].filter(Boolean).join(" ");

  return (
    <span
      className={rootClass}
      data-open={pinned ? "true" : "false"}
      data-align={align}
      ref={rootRef}
    >
      <button
        type="button"
        className="info-popover-trigger"
        aria-label={label}
        aria-expanded={pinned}
        aria-controls={cardId}
        onClick={toggle}
        onKeyDown={onKeyDown}
      >
        <Info size={iconSize} aria-hidden="true" />
      </button>
      <span
        id={cardId}
        role="tooltip"
        className="info-popover-card"
        data-open={pinned ? "true" : "false"}
      >
        {children}
      </span>
    </span>
  );
}
