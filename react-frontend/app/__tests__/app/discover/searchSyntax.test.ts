import { describe, it, expect } from "vitest";
import {
  DEFAULT_PARSED_QUERY,
  parseQuery,
  serializeQuery,
  type ParsedQuery,
} from "@/app/(app)/discover/searchSyntax";

const MUSCLES = ["chest", "biceps", "triceps", "quadriceps", "hamstrings"];
const CATEGORIES = ["primary", "secondary", "stabilizer"];

function parse(input: string): ParsedQuery {
  return parseQuery(input, MUSCLES, CATEGORIES);
}

describe("parseQuery — empty and free text", () => {
  it("returns the canonical default for an empty input", () => {
    expect(parse("")).toEqual(DEFAULT_PARSED_QUERY);
  });

  it("returns the canonical default for whitespace-only input", () => {
    expect(parse("   \t  \n ")).toEqual(DEFAULT_PARSED_QUERY);
  });

  it("captures a single free-text word", () => {
    const parsed = parse("pushups");
    expect(parsed.text).toBe("pushups");
    expect(parsed.types).toEqual([]);
    expect(parsed.warnings).toEqual([]);
  });

  it("joins multiple free-text words with a single space", () => {
    const parsed = parse("  pull\tups\nexplained  ");
    expect(parsed.text).toBe("pull ups explained");
  });
});

describe("parseQuery — type token", () => {
  it("parses a single-value type token", () => {
    expect(parse("type:exercise").types).toEqual(["exercise"]);
  });

  it("parses a csv type token", () => {
    expect(parse("type:exercise,workout").types).toEqual([
      "exercise",
      "workout",
    ]);
  });

  it("dedupes repeated type values within a single token", () => {
    expect(parse("type:exercise,exercise,bundle").types).toEqual([
      "exercise",
      "bundle",
    ]);
  });

  it("merges repeated type tokens (concat + dedupe)", () => {
    expect(parse("type:exercise type:workout,exercise").types).toEqual([
      "exercise",
      "workout",
    ]);
  });

  it("case-insensitive keys and values", () => {
    expect(parse("Type:Exercise,BUNDLE").types).toEqual(["exercise", "bundle"]);
  });

  it("drops unknown type values with a warning", () => {
    const parsed = parse("type:exercise,foobar");
    expect(parsed.types).toEqual(["exercise"]);
    expect(parsed.warnings).toEqual([
      {
        kind: "unknown_value",
        token: "type:foobar",
        message: 'Unknown asset type "foobar"',
      },
    ]);
  });
});

describe("parseQuery — user token", () => {
  it("parses a simple user token", () => {
    expect(parse("user:alice").user).toBe("alice");
  });

  it("repeated user token: last wins", () => {
    expect(parse("user:alice user:bob").user).toBe("bob");
  });

  it("empty user value is ignored", () => {
    expect(parse("user: user:alice").user).toBe("alice");
  });

  it("parses a quoted user value with spaces", () => {
    expect(parse('user:"alice smith"').user).toBe("alice smith");
  });

  it("parses escaped quotes inside a quoted value", () => {
    expect(parse('user:"she said \\"hi\\""').user).toBe('she said "hi"');
  });

  it("parses escaped backslashes inside a quoted value", () => {
    expect(parse('user:"back\\\\slash"').user).toBe("back\\slash");
  });

  it("treats an unclosed quote as a literal character (no parse error)", () => {
    // `user:"alice` has no closing quote. Falls back to unquoted read:
    // the value becomes the literal text `"alice`.
    expect(parse('user:"alice').user).toBe('"alice');
  });
});

describe("parseQuery — sort token", () => {
  it("parses every supported sort key", () => {
    expect(parse("sort:newest").sort).toBe("newest");
    expect(parse("sort:most_starred").sort).toBe("most_starred");
    expect(parse("sort:most_forked").sort).toBe("most_forked");
    expect(parse("sort:relevance").sort).toBe("relevance");
  });

  it("unknown sort emits a warning and leaves default in place", () => {
    const parsed = parse("sort:weird");
    expect(parsed.sort).toBe("newest");
    expect(parsed.warnings[0]).toMatchObject({
      kind: "unknown_value",
      token: "sort:weird",
    });
  });

  it("repeated sort tokens: last valid wins (ignoring invalid)", () => {
    expect(parse("sort:most_starred sort:most_forked").sort).toBe(
      "most_forked"
    );
  });
});

describe("parseQuery — muscle + category tokens", () => {
  it("parses a single muscle", () => {
    expect(parse("muscle:chest").exerciseMuscles).toEqual(["chest"]);
  });

  it("parses a csv of muscles (case-insensitive)", () => {
    expect(parse("muscle:Chest,BICEPS").exerciseMuscles).toEqual([
      "chest",
      "biceps",
    ]);
  });

  it("drops unknown muscle names with a warning, keeps the known ones", () => {
    const parsed = parse("muscle:chest,frobnicate,biceps");
    expect(parsed.exerciseMuscles).toEqual(["chest", "biceps"]);
    const warn = parsed.warnings.find((w) => w.token === "muscle:frobnicate");
    expect(warn).toBeDefined();
    expect(warn?.kind).toBe("unknown_value");
  });

  it("repeated muscle tokens: concat + dedupe", () => {
    expect(
      parse("muscle:chest muscle:biceps,chest").exerciseMuscles
    ).toEqual(["chest", "biceps"]);
  });

  it("parses a single category", () => {
    expect(parse("category:primary").exerciseCategories).toEqual(["primary"]);
  });

  it("drops unknown category names with a warning", () => {
    const parsed = parse("category:primary,foobar");
    expect(parsed.exerciseCategories).toEqual(["primary"]);
    expect(
      parsed.warnings.find((w) => w.token === "category:foobar")
    ).toBeDefined();
  });

  it("passes muscle values through untouched when knownMuscles is empty", () => {
    const parsed = parseQuery("muscle:anything,goes", [], []);
    expect(parsed.exerciseMuscles).toEqual(["anything", "goes"]);
    expect(parsed.warnings).toEqual([]);
  });

  it("empty muscle value is ignored", () => {
    expect(parse("muscle:").exerciseMuscles).toEqual([]);
  });
});

describe("parseQuery — is toggle token", () => {
  it("parses is:forked", () => {
    expect(parse("is:forked").isForked).toBe(true);
  });

  it("parses is:not-forked", () => {
    expect(parse("is:not-forked").isForked).toBe(false);
  });

  it("parses is:starred", () => {
    expect(parse("is:starred").isStarred).toBe(true);
  });

  it("parses is:not-starred", () => {
    expect(parse("is:not-starred").isStarred).toBe(false);
  });

  it("unknown is value emits a warning and leaves fields unchanged", () => {
    const parsed = parse("is:weird");
    expect(parsed.isForked).toBeNull();
    expect(parsed.isStarred).toBeNull();
    expect(parsed.warnings[0]).toMatchObject({
      kind: "unknown_value",
      token: "is:weird",
    });
  });

  it("is tokens are independent (forked and starred don't clobber each other)", () => {
    const parsed = parse("is:forked is:starred");
    expect(parsed.isForked).toBe(true);
    expect(parsed.isStarred).toBe(true);
  });
});

describe("parseQuery — date tokens", () => {
  it("parses a valid after date", () => {
    expect(parse("after:2026-01-01").createdAfter).toBe("2026-01-01");
  });

  it("parses a valid before date", () => {
    expect(parse("before:2026-04-09").createdBefore).toBe("2026-04-09");
  });

  it("rejects malformed after date with a warning", () => {
    const parsed = parse("after:not-a-date");
    expect(parsed.createdAfter).toBeNull();
    expect(parsed.warnings[0]).toMatchObject({
      kind: "unknown_value",
      token: "after:not-a-date",
    });
  });

  it("rejects impossible calendar dates (Feb 31) with a warning", () => {
    const parsed = parse("after:2026-02-31");
    expect(parsed.createdAfter).toBeNull();
    expect(parsed.warnings[0]?.kind).toBe("unknown_value");
  });

  it("rejects malformed before date with a warning", () => {
    const parsed = parse("before:2026/04/09");
    expect(parsed.createdBefore).toBeNull();
    expect(parsed.warnings[0]?.kind).toBe("unknown_value");
  });
});

describe("parseQuery — unknown token keys", () => {
  it("emits an unknown_token warning for an unknown key", () => {
    const parsed = parse("frobnicate:true");
    expect(parsed.warnings).toEqual([
      {
        kind: "unknown_token",
        token: "frobnicate:true",
        message: 'Unknown filter "frobnicate"',
      },
    ]);
    expect(parsed.text).toBe("");
  });

  it("leading non-letter characters fall back to free-text", () => {
    // `1:1` isn't a valid token (key must start with a letter), so the
    // tokenizer treats it as a free-text word. Important for values
    // like ratios or timestamps.
    expect(parse("1:1 ratio").text).toBe("1:1 ratio");
  });
});

describe("parseQuery — inapplicable filters", () => {
  it("drops muscle filter when type is workout only", () => {
    const parsed = parse("type:workout muscle:chest");
    expect(parsed.exerciseMuscles).toEqual([]);
    expect(
      parsed.warnings.find((w) => w.kind === "inapplicable_filter")
    ).toBeDefined();
  });

  it("drops category filter when type is workout only", () => {
    const parsed = parse("type:workout category:primary");
    expect(parsed.exerciseCategories).toEqual([]);
  });

  it("keeps muscle filter when type includes exercise", () => {
    const parsed = parse("type:exercise,workout muscle:chest");
    expect(parsed.exerciseMuscles).toEqual(["chest"]);
    expect(
      parsed.warnings.find((w) => w.kind === "inapplicable_filter")
    ).toBeUndefined();
  });

  it("keeps muscle filter when no type is specified (default = all four)", () => {
    const parsed = parse("muscle:chest");
    expect(parsed.exerciseMuscles).toEqual(["chest"]);
    expect(
      parsed.warnings.find((w) => w.kind === "inapplicable_filter")
    ).toBeUndefined();
  });
});

describe("parseQuery — interleaved text + tokens", () => {
  it("captures text before, between, and after tokens", () => {
    const parsed = parse(
      "pullups type:exercise fancy muscle:chest,biceps ripped"
    );
    expect(parsed.text).toBe("pullups fancy ripped");
    expect(parsed.types).toEqual(["exercise"]);
    expect(parsed.exerciseMuscles).toEqual(["chest", "biceps"]);
  });

  it("parses everything in one big mixed query", () => {
    const parsed = parse(
      'push day user:"alice smith" type:exercise,workout muscle:chest sort:most_starred is:forked after:2026-01-01 before:2026-04-09'
    );
    expect(parsed.text).toBe("push day");
    expect(parsed.user).toBe("alice smith");
    expect(parsed.types).toEqual(["exercise", "workout"]);
    expect(parsed.exerciseMuscles).toEqual(["chest"]);
    expect(parsed.sort).toBe("most_starred");
    expect(parsed.isForked).toBe(true);
    expect(parsed.createdAfter).toBe("2026-01-01");
    expect(parsed.createdBefore).toBe("2026-04-09");
    expect(parsed.warnings).toEqual([]);
  });
});

describe("serializeQuery", () => {
  it("emits an empty string for the canonical default", () => {
    expect(serializeQuery(DEFAULT_PARSED_QUERY)).toBe("");
  });

  it("emits only free text when nothing else is set", () => {
    expect(
      serializeQuery({ ...DEFAULT_PARSED_QUERY, text: "pull ups" })
    ).toBe("pull ups");
  });

  it("omits sort when it equals the default newest", () => {
    expect(
      serializeQuery({
        ...DEFAULT_PARSED_QUERY,
        sort: "newest",
        types: ["exercise"],
      })
    ).toBe("type:exercise");
  });

  it("emits types as a csv", () => {
    expect(
      serializeQuery({
        ...DEFAULT_PARSED_QUERY,
        types: ["exercise", "bundle"],
      })
    ).toBe("type:exercise,bundle");
  });

  it("quotes a user value containing whitespace", () => {
    expect(
      serializeQuery({ ...DEFAULT_PARSED_QUERY, user: "alice smith" })
    ).toBe('user:"alice smith"');
  });

  it("escapes quotes and backslashes inside a quoted value", () => {
    expect(
      serializeQuery({ ...DEFAULT_PARSED_QUERY, user: 'she said "hi"' })
    ).toBe('user:"she said \\"hi\\""');
  });

  it("emits is:forked and is:starred independently", () => {
    expect(
      serializeQuery({
        ...DEFAULT_PARSED_QUERY,
        isForked: true,
        isStarred: false,
      })
    ).toBe("is:forked is:not-starred");
  });

  it("emits date range tokens when set", () => {
    expect(
      serializeQuery({
        ...DEFAULT_PARSED_QUERY,
        createdAfter: "2026-01-01",
        createdBefore: "2026-04-09",
      })
    ).toBe("after:2026-01-01 before:2026-04-09");
  });
});

describe("parseQuery ∘ serializeQuery round-trip", () => {
  function roundTrip(parsed: ParsedQuery) {
    const serialized = serializeQuery(parsed);
    const reparsed = parseQuery(serialized, MUSCLES, CATEGORIES);
    // Warnings are regenerated on every parse and are not preserved
    // through serialize — compare the rest of the shape.
    expect({ ...reparsed, warnings: [] }).toEqual({ ...parsed, warnings: [] });
  }

  it("round-trips a simple typed query", () => {
    roundTrip({
      ...DEFAULT_PARSED_QUERY,
      text: "push day",
      types: ["exercise", "workout"],
      exerciseMuscles: ["chest"],
      sort: "most_starred",
    });
  });

  it("round-trips a user with a space (quoted)", () => {
    roundTrip({
      ...DEFAULT_PARSED_QUERY,
      user: "alice smith",
    });
  });

  it("round-trips all toggle + date fields", () => {
    roundTrip({
      ...DEFAULT_PARSED_QUERY,
      isForked: true,
      isStarred: false,
      createdAfter: "2026-01-01",
      createdBefore: "2026-04-09",
    });
  });

  it("round-trips the kitchen-sink example", () => {
    roundTrip({
      ...DEFAULT_PARSED_QUERY,
      text: "pull ups",
      types: ["exercise", "bundle"],
      user: "alice smith",
      sort: "most_forked",
      exerciseMuscles: ["chest", "biceps"],
      exerciseCategories: ["primary"],
      isForked: true,
      isStarred: true,
      createdAfter: "2026-01-01",
      createdBefore: "2026-04-09",
    });
  });

  it("round-trips sort:relevance", () => {
    roundTrip({
      ...DEFAULT_PARSED_QUERY,
      text: "bench press",
      sort: "relevance",
    });
  });
});
