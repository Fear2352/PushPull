"use client";

import { useRef } from "react";
import { Popover } from "radix-ui";
import { humanizeBlockType } from "./blockTree";
import type { BlockType } from "@/lib/types";

const TYPE_OPTION_ATTR = "data-block-type-option";

export function BlockTypePicker({
  value,
  blockTypes,
  disabled,
  onChange,
  ariaLabel,
}: {
  value: number;
  blockTypes: BlockType[];
  disabled: boolean;
  onChange: (id: number) => void;
  ariaLabel: string;
}) {
  const currentName = blockTypes.find((bt) => bt.id === value)?.name ?? null;
  const display = currentName ? humanizeBlockType(currentName) : "…";
  const listRef = useRef<HTMLUListElement>(null);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const list = listRef.current;
    if (!list) return;
    const options = Array.from(
      list.querySelectorAll<HTMLButtonElement>(`[${TYPE_OPTION_ATTR}]`)
    );
    if (options.length === 0) return;
    const currentIdx = options.indexOf(
      document.activeElement as HTMLButtonElement
    );
    e.preventDefault();
    if (e.key === "ArrowDown") {
      const next = currentIdx < 0 || currentIdx === options.length - 1
        ? 0
        : currentIdx + 1;
      options[next]?.focus();
    } else {
      const prev = currentIdx <= 0 ? options.length - 1 : currentIdx - 1;
      options[prev]?.focus();
    }
  };

  return (
    <Popover.Root>
      <Popover.Trigger
        type="button"
        className="block-builder-type-chip"
        disabled={disabled}
        aria-label={ariaLabel}
        title={display}
      >
        <span className="block-builder-type-chip-label">{display}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="block-builder-type-popover"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            // Focus the current selection if present, otherwise the first option.
            const list = listRef.current;
            if (!list) return;
            const options = list.querySelectorAll<HTMLButtonElement>(
              `[${TYPE_OPTION_ATTR}]`
            );
            const selectedIndex = blockTypes.findIndex((bt) => bt.id === value);
            const fallback = options[0];
            const target =
              selectedIndex >= 0 ? options[selectedIndex] : fallback;
            target?.focus();
          }}
        >
          <ul
            className="block-builder-type-list"
            role="listbox"
            aria-label={ariaLabel}
            ref={listRef}
            onKeyDown={handleKeyDown}
          >
            {blockTypes.map((bt) => {
              const selected = bt.id === value;
              return (
                <li key={bt.id} role="presentation">
                  <Popover.Close asChild>
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-selected={selected ? "true" : "false"}
                      {...{ [TYPE_OPTION_ATTR]: "" }}
                      className="block-builder-type-option"
                      onClick={() => onChange(bt.id)}
                    >
                      {humanizeBlockType(bt.name)}
                    </button>
                  </Popover.Close>
                </li>
              );
            })}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
