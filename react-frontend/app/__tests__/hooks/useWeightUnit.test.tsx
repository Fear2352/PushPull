import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, renderHook, cleanup } from "@testing-library/react";
import {
  useWeightUnit,
  WEIGHT_UNIT_STORAGE_KEY,
  KG_TO_LBS,
} from "@/lib/hooks/useWeightUnit";

/**
 * Tests for the weight unit hook. Verifies:
 *   - default kg
 *   - persisted lbs is read on mount
 *   - setUnit + toggle write to localStorage
 *   - formatWeight rounds and labels correctly
 *   - toKg / fromKg round-trip
 *   - multi-instance sync via the custom event
 */

describe("useWeightUnit", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it("defaults to kg", () => {
    const { result } = renderHook(() => useWeightUnit());
    expect(result.current.unit).toBe("kg");
  });

  it("restores lbs from localStorage", () => {
    window.localStorage.setItem(WEIGHT_UNIT_STORAGE_KEY, "lbs");
    const { result } = renderHook(() => useWeightUnit());
    expect(result.current.unit).toBe("lbs");
  });

  it("formats kg with one decimal and trims trailing zero", () => {
    const { result } = renderHook(() => useWeightUnit());
    expect(result.current.formatWeight(100)).toBe("100 kg");
    expect(result.current.formatWeight(100.5)).toBe("100.5 kg");
    expect(result.current.formatWeight(100.05)).toBe("100.1 kg");
  });

  it("formats lbs after a setUnit", () => {
    const { result } = renderHook(() => useWeightUnit());
    act(() => result.current.setUnit("lbs"));
    // 100 kg → 220.462 lbs → 220.5 lbs
    expect(result.current.formatWeight(100)).toBe("220.5 lbs");
  });

  it("toKg converts user input from lbs to kg", () => {
    const { result } = renderHook(() => useWeightUnit());
    act(() => result.current.setUnit("lbs"));
    // 220.462 lbs → 100 kg (within float tolerance)
    expect(result.current.toKg(220.462)).toBeCloseTo(100, 4);
  });

  it("fromKg converts kg to lbs", () => {
    const { result } = renderHook(() => useWeightUnit());
    act(() => result.current.setUnit("lbs"));
    expect(result.current.fromKg(100)).toBeCloseTo(KG_TO_LBS * 100, 4);
  });

  it("toggle flips kg <-> lbs and persists", () => {
    const { result } = renderHook(() => useWeightUnit());
    expect(result.current.unit).toBe("kg");
    act(() => result.current.toggle());
    expect(result.current.unit).toBe("lbs");
    expect(window.localStorage.getItem(WEIGHT_UNIT_STORAGE_KEY)).toBe("lbs");
    act(() => result.current.toggle());
    expect(result.current.unit).toBe("kg");
    expect(window.localStorage.getItem(WEIGHT_UNIT_STORAGE_KEY)).toBe("kg");
  });

  it("two instances stay in sync via the custom event", () => {
    const a = renderHook(() => useWeightUnit());
    const b = renderHook(() => useWeightUnit());
    act(() => a.result.current.setUnit("lbs"));
    expect(b.result.current.unit).toBe("lbs");
  });
});
