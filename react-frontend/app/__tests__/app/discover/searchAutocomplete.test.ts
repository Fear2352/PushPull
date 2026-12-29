import { describe, it, expect } from "vitest";
import {
  applySuggestion,
  getSuggestionsAt,
  type AutocompleteState,
} from "@/app/(app)/discover/searchAutocomplete";

const MUSCLES = ["chest", "biceps", "triceps", "back", "quadriceps"];
const CATEGORIES = ["primary", "secondary", "stabilizer"];

function at(input: string, cursor: number): AutocompleteState {
  return { input, cursor };
}

describe("getSuggestionsAt — no token under cursor", () => {
  it("returns an empty result for an empty input", () => {
    const result = getSuggestionsAt(at("", 0), MUSCLES, CATEGORIES);
    expect(result.tokenKey).toBeNull();
    expect(result.suggestions).toEqual([]);
  });

  it("returns empty when cursor is inside free text", () => {
    const result = getSuggestionsAt(at("pullups", 3), MUSCLES, CATEGORIES);
    expect(result.tokenKey).toBeNull();
  });

  it("returns empty when cursor is on the key side of a token (before the colon)", () => {
    // Cursor at `ty|pe:exer` — we don't autocomplete keys themselves.
    const result = getSuggestionsAt(at("type:exercise", 2), MUSCLES, CATEGORIES);
    expect(result.tokenKey).toBeNull();
  });

  it("returns empty for an unknown token key", () => {
    const result = getSuggestionsAt(
      at("frobnicate:tr", 13),
      MUSCLES,
      CATEGORIES
    );
    expect(result.tokenKey).toBeNull();
  });

  it("returns empty inside a quoted value", () => {
    const result = getSuggestionsAt(
      at('user:"alice smi', 12),
      MUSCLES,
      CATEGORIES
    );
    expect(result.tokenKey).toBeNull();
  });
});

describe("getSuggestionsAt — type token", () => {
  it("suggests all types when cursor sits immediately after the colon", () => {
    const result = getSuggestionsAt(at("type:", 5), MUSCLES, CATEGORIES);
    expect(result.tokenKey).toBe("type");
    expect(result.suggestions.map((s) => s.value)).toEqual([
      "exercise",
      "bundle",
      "workout",
      "program",
    ]);
  });

  it("filters types by prefix", () => {
    const result = getSuggestionsAt(at("type:ex", 7), MUSCLES, CATEGORIES);
    expect(result.suggestions.map((s) => s.value)).toEqual(["exercise"]);
  });

  it("filters case-insensitively", () => {
    const result = getSuggestionsAt(at("type:WORK", 9), MUSCLES, CATEGORIES);
    expect(result.suggestions.map((s) => s.value)).toEqual(["workout"]);
  });

  it("reports the replacement range for the active value", () => {
    const result = getSuggestionsAt(at("type:ex", 7), MUSCLES, CATEGORIES);
    expect(result.tokenStart).toBe(5);
    expect(result.tokenEnd).toBe(7);
  });
});

describe("getSuggestionsAt — csv multi-value tokens", () => {
  it("suggests based on the segment under the cursor", () => {
    // Cursor at `muscle:chest,bi|`
    const result = getSuggestionsAt(
      at("muscle:chest,bi", 15),
      MUSCLES,
      CATEGORIES
    );
    expect(result.tokenKey).toBe("muscle");
    expect(result.suggestions.map((s) => s.value)).toEqual(["biceps"]);
  });

  it("reports the replacement range as the current segment only", () => {
    const result = getSuggestionsAt(
      at("muscle:chest,bi", 15),
      MUSCLES,
      CATEGORIES
    );
    expect(result.tokenStart).toBe(13); // start of `bi`
    expect(result.tokenEnd).toBe(15);
  });

  it("suggests for the middle segment when cursor is between commas", () => {
    // Cursor at `muscle:chest,bi|,triceps`
    const input = "muscle:chest,bi,triceps";
    const result = getSuggestionsAt(at(input, 15), MUSCLES, CATEGORIES);
    expect(result.suggestions.map((s) => s.value)).toEqual(["biceps"]);
    expect(result.tokenStart).toBe(13);
    expect(result.tokenEnd).toBe(15);
  });

  it("returns an empty segment when cursor is right after a comma", () => {
    const result = getSuggestionsAt(
      at("muscle:chest,", 13),
      MUSCLES,
      CATEGORIES
    );
    expect(result.tokenKey).toBe("muscle");
    // Empty segment → all muscles match.
    expect(result.suggestions.length).toBe(MUSCLES.length);
  });
});

describe("getSuggestionsAt — sort + is tokens", () => {
  it("filters sort keys by prefix", () => {
    const result = getSuggestionsAt(at("sort:most", 9), MUSCLES, CATEGORIES);
    expect(result.suggestions.map((s) => s.value).sort()).toEqual([
      "most_forked",
      "most_starred",
    ]);
  });

  it("includes relevance among sort suggestions when the value is empty", () => {
    const result = getSuggestionsAt(at("sort:", 5), MUSCLES, CATEGORIES);
    expect(result.suggestions.map((s) => s.value)).toContain("relevance");
  });

  it("suggests every is value when the value is empty", () => {
    const result = getSuggestionsAt(at("is:", 3), MUSCLES, CATEGORIES);
    expect(result.suggestions.map((s) => s.value)).toEqual([
      "forked",
      "not-forked",
      "starred",
      "not-starred",
    ]);
  });

  it("filters is values by prefix", () => {
    const result = getSuggestionsAt(at("is:not-", 7), MUSCLES, CATEGORIES);
    expect(result.suggestions.map((s) => s.value)).toEqual([
      "not-forked",
      "not-starred",
    ]);
  });
});

describe("getSuggestionsAt — category + user + date tokens", () => {
  it("suggests categories from the lookup list", () => {
    const result = getSuggestionsAt(
      at("category:sec", 12),
      MUSCLES,
      CATEGORIES
    );
    expect(result.tokenKey).toBe("category");
    expect(result.suggestions.map((s) => s.value)).toEqual(["secondary"]);
  });

  it("returns tokenKey=user with empty suggestions (deferred feature)", () => {
    const result = getSuggestionsAt(at("user:ali", 8), MUSCLES, CATEGORIES);
    expect(result.tokenKey).toBe("user");
    expect(result.suggestions).toEqual([]);
  });

  it("returns tokenKey=after with empty suggestions", () => {
    const result = getSuggestionsAt(at("after:2026", 10), MUSCLES, CATEGORIES);
    expect(result.tokenKey).toBe("after");
    expect(result.suggestions).toEqual([]);
  });
});

describe("applySuggestion", () => {
  it("replaces the active value with the selected suggestion", () => {
    const state = at("type:ex", 7);
    const result = getSuggestionsAt(state, MUSCLES, CATEGORIES);
    const next = applySuggestion(state, result, result.suggestions[0]);
    expect(next.input).toBe("type:exercise");
    expect(next.cursor).toBe(13);
  });

  it("preserves text before and after the active token", () => {
    const state = at("pullups type:ex strong", 15);
    const result = getSuggestionsAt(state, MUSCLES, CATEGORIES);
    expect(result.tokenKey).toBe("type");
    const next = applySuggestion(state, result, result.suggestions[0]);
    expect(next.input).toBe("pullups type:exercise strong");
    // Cursor sits right after "exercise".
    expect(next.cursor).toBe("pullups type:exercise".length);
  });

  it("only replaces the active csv segment when inside a multi-value token", () => {
    const state = at("muscle:chest,bi", 15);
    const result = getSuggestionsAt(state, MUSCLES, CATEGORIES);
    const next = applySuggestion(state, result, result.suggestions[0]);
    expect(next.input).toBe("muscle:chest,biceps");
    expect(next.cursor).toBe("muscle:chest,biceps".length);
  });

  it("is a no-op when the result has no tokenKey", () => {
    const state = at("pullups", 3);
    const result = getSuggestionsAt(state, MUSCLES, CATEGORIES);
    const next = applySuggestion(state, result, {
      value: "x",
      label: "x",
      tokenKey: "noop",
    });
    expect(next).toEqual(state);
  });
});
