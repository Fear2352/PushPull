"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

/**
 * Weight unit preference + conversion helpers.
 *
 * The backend stores all weights in kilograms — this hook is purely a
 * display preference. The user picks `kg` or `lbs` (default `kg`),
 * persisted in `localStorage["weight-unit"]`. Every weight value rendered
 * in the UI passes through `formatWeight()`. Every weight value submitted
 * to the API passes through `toKg()` first.
 *
 * The hook uses `useSyncExternalStore` so all consumers refresh together
 * when the unit changes (e.g. flipping the toggle on the Settings page
 * should update every weight on the screen). Same-tab sync is via a
 * `weight-unit:changed` event; cross-tab sync is via the native `storage`
 * event.
 */

export const WEIGHT_UNIT_STORAGE_KEY = "weight-unit";
export type WeightUnit = "kg" | "lbs";
const STORAGE_EVENT = "weight-unit:changed";

/** 1 kg = 2.20462 lbs (exact value used by all conversions). */
export const KG_TO_LBS = 2.20462;
export const LBS_TO_KG = 1 / KG_TO_LBS;

function readUnit(): WeightUnit {
  if (typeof window === "undefined") return "kg";
  try {
    const stored = window.localStorage.getItem(WEIGHT_UNIT_STORAGE_KEY);
    if (stored === "lbs") return "lbs";
  } catch {
    // ignore — fall through to default
  }
  return "kg";
}

function subscribe(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === WEIGHT_UNIT_STORAGE_KEY) callback();
  };
  window.addEventListener(STORAGE_EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(STORAGE_EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}

function writeUnit(next: WeightUnit): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WEIGHT_UNIT_STORAGE_KEY, next);
  } catch {
    // ignore persistence failure — in-tab consumers still update via the event.
  }
  window.dispatchEvent(new Event(STORAGE_EVENT));
}

/** Round half-away-from-zero to a fixed number of decimals. */
function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export interface UseWeightUnitResult {
  unit: WeightUnit;
  setUnit: (next: WeightUnit) => void;
  toggle: () => void;
  /** Format a kg-stored value for display in the user's preferred unit. */
  formatWeight: (kg: number) => string;
  /** Convert a value the user typed (in their preferred unit) into kg. */
  toKg: (value: number) => number;
  /** Convert a kg-stored value into the user's preferred unit, no formatting. */
  fromKg: (kg: number) => number;
}

export function useWeightUnit(): UseWeightUnitResult {
  const unit = useSyncExternalStore<WeightUnit>(
    subscribe,
    readUnit,
    () => "kg"
  );

  const setUnit = useCallback((next: WeightUnit) => writeUnit(next), []);
  const toggle = useCallback(
    () => writeUnit(readUnit() === "kg" ? "lbs" : "kg"),
    []
  );

  return useMemo(
    () => ({
      unit,
      setUnit,
      toggle,
      formatWeight: (kg: number): string => {
        if (unit === "kg") {
          // kg display: 1 decimal, trim trailing zero ("100.0 kg" → "100 kg")
          const rounded = roundTo(kg, 1);
          const display = Number.isInteger(rounded)
            ? rounded.toString()
            : rounded.toFixed(1);
          return `${display} kg`;
        }
        const lbs = roundTo(kg * KG_TO_LBS, 1);
        const display = Number.isInteger(lbs) ? lbs.toString() : lbs.toFixed(1);
        return `${display} lbs`;
      },
      toKg: (value: number): number => {
        if (unit === "kg") return value;
        return value * LBS_TO_KG;
      },
      fromKg: (kg: number): number => {
        if (unit === "kg") return kg;
        return kg * KG_TO_LBS;
      },
    }),
    [unit, setUnit, toggle]
  );
}
