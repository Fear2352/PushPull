import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  isValidSlug,
  isReservedSlug,
  isRoutableSlug,
  isValidUsernameSegment,
  RESERVED_SLUGS,
  SLUG_MAX_LENGTH,
} from "@/lib/urls/slugValidation";

describe("isValidSlug", () => {
  it("accepts a simple lowercase alphanumeric slug", () => {
    expect(isValidSlug("push-up")).toBe(true);
    expect(isValidSlug("bench-press-variation-2")).toBe(true);
    expect(isValidSlug("a")).toBe(true);
    expect(isValidSlug("5x5")).toBe(true);
  });

  it("rejects the empty string", () => {
    expect(isValidSlug("")).toBe(false);
  });

  it("rejects slugs longer than SLUG_MAX_LENGTH", () => {
    expect(isValidSlug("a".repeat(SLUG_MAX_LENGTH))).toBe(true);
    expect(isValidSlug("a".repeat(SLUG_MAX_LENGTH + 1))).toBe(false);
  });

  it("rejects slugs with leading or trailing dashes", () => {
    expect(isValidSlug("-push-up")).toBe(false);
    expect(isValidSlug("push-up-")).toBe(false);
  });

  it("rejects slugs with consecutive dashes", () => {
    expect(isValidSlug("push--up")).toBe(false);
  });

  it("rejects slugs with uppercase characters", () => {
    expect(isValidSlug("Push-Up")).toBe(false);
  });

  it("rejects slugs with whitespace", () => {
    expect(isValidSlug("push up")).toBe(false);
    expect(isValidSlug("push\tup")).toBe(false);
  });

  it("rejects slugs with path separators or control characters", () => {
    expect(isValidSlug("push/up")).toBe(false);
    expect(isValidSlug("push\\up")).toBe(false);
    expect(isValidSlug("push\u0000up")).toBe(false);
  });

  it("rejects slugs with unicode characters", () => {
    // Backend Str::slug transliterates or strips these; if one ever
    // reaches the frontend we should treat it as invalid.
    expect(isValidSlug("push-úp")).toBe(false);
  });
});

describe("isReservedSlug", () => {
  it("returns true for every entry in RESERVED_SLUGS", () => {
    for (const reserved of RESERVED_SLUGS) {
      expect(isReservedSlug(reserved)).toBe(true);
    }
  });

  it("returns false for a non-reserved slug", () => {
    expect(isReservedSlug("push-up")).toBe(false);
    expect(isReservedSlug("my-workout")).toBe(false);
  });

  it("is case-sensitive (reserved list is lowercase only)", () => {
    // Users can't enter these because slugs are lowercased, but we still
    // want the check to be strict.
    expect(isReservedSlug("New")).toBe(false);
    expect(isReservedSlug("NEW")).toBe(false);
  });
});

describe("isRoutableSlug", () => {
  it("accepts well-formed non-reserved slugs", () => {
    expect(isRoutableSlug("push-up")).toBe(true);
  });

  it("rejects reserved slugs even if well-formed", () => {
    expect(isRoutableSlug("new")).toBe(false);
    expect(isRoutableSlug("edit")).toBe(false);
    expect(isRoutableSlug("commits")).toBe(false);
  });

  it("rejects malformed slugs", () => {
    expect(isRoutableSlug("")).toBe(false);
    expect(isRoutableSlug("Push Up")).toBe(false);
  });
});

describe("isValidUsernameSegment", () => {
  it("accepts a normal username", () => {
    expect(isValidUsernameSegment("alice")).toBe(true);
    expect(isValidUsernameSegment("alice_smith")).toBe(true);
    expect(isValidUsernameSegment("alice-smith")).toBe(true);
  });

  it("rejects empty string", () => {
    expect(isValidUsernameSegment("")).toBe(false);
  });

  it("rejects path separators", () => {
    expect(isValidUsernameSegment("alice/smith")).toBe(false);
    expect(isValidUsernameSegment("alice\\smith")).toBe(false);
  });

  it("rejects control characters", () => {
    expect(isValidUsernameSegment("alice\u0000")).toBe(false);
    expect(isValidUsernameSegment("alice\u001f")).toBe(false);
  });
});

/**
 * Drift-assertion test: the frontend `RESERVED_SLUGS` list must stay
 * exactly in sync with the backend `Slugger::RESERVED_SLUGS` constant.
 *
 * This test reads the backend PHP file directly and extracts the array
 * literal with a regex. If the backend ever adds or removes a reserved
 * keyword without a matching update here, the test fails and the drift
 * is surfaced at review time.
 */
describe("RESERVED_SLUGS drift assertion against backend", () => {
  it("matches the Slugger::RESERVED_SLUGS constant in the backend source", () => {
    const sluggerPath = resolve(
      process.cwd(),
      "../../laravel-backend/app/app/Services/Slug/Slugger.php"
    );
    const source = readFileSync(sluggerPath, "utf8");

    // Match `public const RESERVED_SLUGS = [ ... ];` and capture the
    // interior. The interior can span multiple lines and contain any
    // combination of quoted strings and commas.
    const match = source.match(
      /public const RESERVED_SLUGS\s*=\s*\[([\s\S]*?)\];/
    );
    expect(match, "could not locate RESERVED_SLUGS in Slugger.php").not.toBeNull();

    const interior = match![1];
    // Extract all single-quoted string literals.
    const backendList = [...interior.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(backendList.length).toBeGreaterThan(0);

    // Sort both sides so the comparison is order-independent (the backend
    // and frontend lists are canonically ordered the same way, but drift
    // on order alone is not a failure — only membership matters).
    expect([...RESERVED_SLUGS].sort()).toEqual([...backendList].sort());
  });
});
