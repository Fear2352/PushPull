import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { useRepoAccessRole } from "@/lib/hooks/useRepoAccessRole";

describe("useRepoAccessRole", () => {
  it("returns all-false flags for an unauthenticated user", () => {
    const { result } = renderHook(() => useRepoAccessRole(null, 1));
    const access = result.current;
    expect(access.isAuthenticated).toBe(false);
    expect(access.isOwner).toBe(false);
    expect(access.canCommit).toBe(false);
    expect(access.canMerge).toBe(false);
    expect(access.canSquash).toBe(false);
    expect(access.canFork).toBe(false);
    expect(access.canDelete).toBe(false);
    expect(access.canEditMetadata).toBe(false);
    expect(access.canEditDescription).toBe(false);
  });

  it("grants full owner permissions when user.id === creator.id", () => {
    const { result } = renderHook(() => useRepoAccessRole(42, 42));
    const access = result.current;
    expect(access.isAuthenticated).toBe(true);
    expect(access.isOwner).toBe(true);
    expect(access.canCommit).toBe(true);
    expect(access.canMerge).toBe(true);
    expect(access.canSquash).toBe(true);
    expect(access.canDelete).toBe(true);
    expect(access.canEditMetadata).toBe(true);
    expect(access.canEditDescription).toBe(true);
    // Owners cannot fork their own repo.
    expect(access.canFork).toBe(false);
  });

  it("treats an authenticated non-owner as a forker only", () => {
    const { result } = renderHook(() => useRepoAccessRole(123, 99));
    const access = result.current;
    expect(access.isAuthenticated).toBe(true);
    expect(access.isOwner).toBe(false);
    expect(access.canFork).toBe(true);
    expect(access.canCommit).toBe(false);
    expect(access.canMerge).toBe(false);
    expect(access.canSquash).toBe(false);
    expect(access.canEditMetadata).toBe(false);
    expect(access.canEditDescription).toBe(false);
  });

  it("degrades gracefully when creatorId is null (still loading)", () => {
    const { result } = renderHook(() => useRepoAccessRole(42, null));
    const access = result.current;
    expect(access.isOwner).toBe(false);
    expect(access.canFork).toBe(true); // authenticated, not owner
  });
});
