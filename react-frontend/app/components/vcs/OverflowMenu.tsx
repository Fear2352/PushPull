"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { DropdownMenu } from "radix-ui";
import { MoreHorizontal } from "lucide-react";

export interface OverflowMenuItem {
  key: string;
  label: string;
  icon: ReactNode;
  /** Renders an `<a>` via `next/link` when set. Mutually exclusive with `onClick`. */
  href?: string;
  /** Renders a `<button>` when set. Mutually exclusive with `href`. */
  onClick?: () => void;
  disabled?: boolean;
  /**
   * When `"danger"`, the item renders in the destructive palette (used for
   * Delete). Separator is drawn above the first `danger` item so the
   * destructive group sits visually apart from the routine actions.
   */
  variant?: "default" | "danger";
}

export interface OverflowMenuProps {
  items: OverflowMenuItem[];
  /** Accessible label for the trigger button. Defaults to "More actions". */
  ariaLabel?: string;
}

export function OverflowMenu({ items, ariaLabel = "More actions" }: OverflowMenuProps) {
  if (items.length === 0) return null;

  const firstDangerIndex = items.findIndex((i) => i.variant === "danger");

  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        className="overflow-menu-trigger"
        aria-label={ariaLabel}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="overflow-menu-content"
          align="start"
          side="bottom"
          sideOffset={6}
          avoidCollisions={false}
        >
          {items.map((item, idx) => {
            const needsSeparator = idx === firstDangerIndex && idx > 0;
            return (
              <DropdownMenu.Group key={item.key}>
                {needsSeparator ? (
                  <DropdownMenu.Separator className="overflow-menu-separator" />
                ) : null}
                {item.href ? (
                  <DropdownMenu.Item
                    asChild
                    disabled={item.disabled}
                    className="overflow-menu-item"
                    data-variant={item.variant ?? "default"}
                  >
                    <Link href={item.href}>
                      <span className="overflow-menu-item-icon" aria-hidden="true">
                        {item.icon}
                      </span>
                      <span>{item.label}</span>
                    </Link>
                  </DropdownMenu.Item>
                ) : (
                  <DropdownMenu.Item
                    disabled={item.disabled}
                    onSelect={(e) => {
                      e.preventDefault();
                      item.onClick?.();
                    }}
                    className="overflow-menu-item"
                    data-variant={item.variant ?? "default"}
                  >
                    <span className="overflow-menu-item-icon" aria-hidden="true">
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                  </DropdownMenu.Item>
                )}
              </DropdownMenu.Group>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
