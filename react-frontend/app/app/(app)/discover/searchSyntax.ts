/**
 * GitHub-style search syntax parser and serializer for the unified
 * /discover page.
 *
 * Users type free text interleaved with `key:value` tokens. The parser
 * produces a `ParsedQuery` with each token mapped to a typed field
 * plus a flat list of structured warnings for dropped values,
 * inapplicable filters, and unknown token keys.
 *
 * Pure functions — no React, no hooks, no global state. Consumers pass
 * in the set of known muscle and category names so the parser can
 * flag unrecognised values.
 *
 * Grammar:
 *
 *   query   := (text | token)+
 *   token   := key ":" value
 *   key     := one of `type user sort muscle category is after before`
 *              (case-insensitive; letters only before the colon)
 *   value   := quoted | unquoted
 *   quoted  := '"' (escaped | any-char-except-quote)* '"'
 *   escaped := '\"' | '\\'
 *   unquoted:= any non-whitespace run
 *
 * Free-text words are whitespace-separated runs that do NOT start with
 * a known-key `:`. Repeated tokens:
 *
 *   - Multi-value (`type`, `muscle`, `category`): csv; repeats concatenate + dedupe.
 *   - Single-value (`user`, `sort`, `after`, `before`): last wins.
 *   - Toggle token `is:`: accepts `forked`, `not-forked`, `starred`, `not-starred`.
 *
 * See `documentation/frontend/discover_rework.md` for the full grammar.
 */

import type { AssetType, SortKey } from "@/lib/types/discover";

export type { AssetType, SortKey };

/**
 * Structured warning emitted while parsing. The UI surfaces these
 * inline under the search input. `token` is the raw `key:value` slice
 * the warning refers to (used for dedupe or inline hover hints).
 */
export interface SearchWarning {
  kind: "unknown_token" | "inapplicable_filter" | "unknown_value";
  token: string;
  message: string;
}

/**
 * Parsed form of a search input. Defaults:
 *
 *   - `text`         — free-text remainder (joined by single spaces).
 *   - `types`        — empty array means "all four"; non-empty means scoped.
 *   - `sort`         — defaults to `"newest"` when no `sort:` token appears.
 *   - all other fields default to `null` / `[]`.
 *
 * Warnings are returned on the parsed object; they are **not** preserved
 * through `serializeQuery` (they depend on parser context, not the
 * structural query state).
 */
export interface ParsedQuery {
  text: string;
  types: AssetType[];
  user: string | null;
  sort: SortKey;
  isForked: boolean | null;
  isStarred: boolean | null;
  createdAfter: string | null;
  createdBefore: string | null;
  exerciseMuscles: string[];
  exerciseCategories: string[];
  warnings: SearchWarning[];
}

export const DEFAULT_PARSED_QUERY: ParsedQuery = {
  text: "",
  types: [],
  user: null,
  sort: "newest",
  isForked: null,
  isStarred: null,
  createdAfter: null,
  createdBefore: null,
  exerciseMuscles: [],
  exerciseCategories: [],
  warnings: [],
};

export const KNOWN_TOKEN_KEYS = [
  "type",
  "user",
  "sort",
  "muscle",
  "category",
  "is",
  "after",
  "before",
] as const;

export type KnownTokenKey = (typeof KNOWN_TOKEN_KEYS)[number];

const KNOWN_TOKEN_KEY_SET: ReadonlySet<string> = new Set(KNOWN_TOKEN_KEYS);

const VALID_ASSET_TYPES: ReadonlySet<string> = new Set<string>([
  "exercise",
  "bundle",
  "workout",
  "program",
]);

const VALID_SORT_KEYS: ReadonlySet<string> = new Set<string>([
  "newest",
  "most_starred",
  "most_forked",
  "relevance",
]);

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validate a Y-m-d string. Uses strict regex + round-trip through
 * Date so "2026-02-31" (Feb 31) is rejected.
 */
function isValidDateString(value: string): boolean {
  if (!DATE_REGEX.test(value)) return false;
  const iso = `${value}T00:00:00.000Z`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

interface RawToken {
  key: KnownTokenKey;
  value: string;
  /** Raw `key:value` slice used for warning reporting. */
  raw: string;
}

interface Tokenized {
  textWords: string[];
  tokens: RawToken[];
  /** Unknown-key tokens — parsed but not typed. Reported as warnings. */
  unknownKeyTokens: Array<{ key: string; raw: string }>;
}

/**
 * Walk the input left-to-right, emitting either a typed token or a
 * free-text word at each step. Whitespace is the only separator.
 *
 * A token candidate is "letters, then `:`". If the key is a
 * {@link KNOWN_TOKEN_KEYS} entry it becomes a {@link RawToken}; if the
 * letters-then-colon prefix matches but the key is unknown, the slice
 * is recorded as an unknown-key token (later surfaced as
 * `unknown_token` warning). Everything else is free text.
 */
function tokenize(input: string): Tokenized {
  const textWords: string[] = [];
  const tokens: RawToken[] = [];
  const unknownKeyTokens: Array<{ key: string; raw: string }> = [];
  const n = input.length;
  let i = 0;

  while (i < n) {
    // Skip whitespace.
    if (isWhitespace(input[i])) {
      i++;
      continue;
    }

    const wordStart = i;
    const attempt = tryReadToken(input, i);
    if (attempt !== null) {
      const raw = input.slice(wordStart, attempt.end);
      if (KNOWN_TOKEN_KEY_SET.has(attempt.key)) {
        tokens.push({
          key: attempt.key as KnownTokenKey,
          value: attempt.value,
          raw,
        });
      } else {
        unknownKeyTokens.push({ key: attempt.key, raw });
      }
      i = attempt.end;
      continue;
    }

    // Fall back to free-text word — consume until next whitespace.
    const end = findWordEnd(input, i);
    textWords.push(input.slice(i, end));
    i = end;
  }

  return { textWords, tokens, unknownKeyTokens };
}

interface TokenAttempt {
  key: string;
  value: string;
  end: number;
}

/**
 * Try to read a `key:value` token starting at `start`. Returns `null`
 * when the prefix isn't `[A-Za-z]+:` (caller should fall back to
 * free-text parsing). Quoted values (with `\"` and `\\` escapes) are
 * supported. Unclosed quotes fall back to an unquoted read so the
 * input never fails to parse.
 */
function tryReadToken(input: string, start: number): TokenAttempt | null {
  let i = start;
  while (i < input.length && isAsciiLetter(input[i])) {
    i++;
  }
  if (i === start) return null; // no letters
  if (i >= input.length || input[i] !== ":") return null;
  const key = input.slice(start, i).toLowerCase();
  i++; // skip colon

  if (i < input.length && input[i] === '"') {
    const quoted = parseQuotedValue(input, i);
    if (quoted !== null) {
      return { key, value: quoted.value, end: quoted.end };
    }
    // Fall through: unclosed quote, treat as unquoted starting at the `"`.
  }

  const end = findWordEnd(input, i);
  return { key, value: input.slice(i, end), end };
}

/**
 * Parse a quoted value starting at `start` (where `input[start] === '"'`).
 * Returns `{value, end}` on success. Returns `null` if no closing quote
 * exists — the caller falls back to an unquoted read so the input
 * never fails.
 */
function parseQuotedValue(
  input: string,
  start: number
): { value: string; end: number } | null {
  const out: string[] = [];
  let i = start + 1;
  while (i < input.length) {
    const ch = input[i];
    if (ch === "\\" && i + 1 < input.length) {
      const next = input[i + 1];
      if (next === '"' || next === "\\") {
        out.push(next);
        i += 2;
        continue;
      }
    }
    if (ch === '"') {
      return { value: out.join(""), end: i + 1 };
    }
    out.push(ch);
    i++;
  }
  return null;
}

function findWordEnd(input: string, start: number): number {
  let i = start;
  while (i < input.length && !isWhitespace(input[i])) {
    i++;
  }
  return i;
}

function isAsciiLetter(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z");
}

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

// ---------------------------------------------------------------------------
// parseQuery
// ---------------------------------------------------------------------------

/**
 * Parse a search string into a structured {@link ParsedQuery}. Pure —
 * no side effects.
 *
 * @param input            The raw search string from the input field.
 * @param knownMuscles     Case-insensitive list of valid muscle names.
 *                         When empty, muscle values are passed through
 *                         untouched (the caller may not have lookups
 *                         loaded yet).
 * @param knownCategories  Same, for exercise categories.
 */
export function parseQuery(
  input: string,
  knownMuscles: readonly string[],
  knownCategories: readonly string[]
): ParsedQuery {
  const { textWords, tokens, unknownKeyTokens } = tokenize(input);

  const warnings: SearchWarning[] = [];
  const result: ParsedQuery = {
    text: textWords.join(" "),
    types: [],
    user: null,
    sort: "newest",
    isForked: null,
    isStarred: null,
    createdAfter: null,
    createdBefore: null,
    exerciseMuscles: [],
    exerciseCategories: [],
    warnings: [],
  };

  const knownMusclesSet = new Set(knownMuscles.map((m) => m.toLowerCase()));
  const knownCategoriesSet = new Set(
    knownCategories.map((c) => c.toLowerCase())
  );

  const addWarning = (
    kind: SearchWarning["kind"],
    token: string,
    message: string
  ) => {
    warnings.push({ kind, token, message });
  };

  for (const raw of unknownKeyTokens) {
    addWarning(
      "unknown_token",
      raw.raw,
      `Unknown filter "${raw.key}"`
    );
  }

  for (const token of tokens) {
    switch (token.key) {
      case "type": {
        for (const v of splitCsv(token.value)) {
          const lower = v.toLowerCase();
          if (VALID_ASSET_TYPES.has(lower)) {
            const typed = lower as AssetType;
            if (!result.types.includes(typed)) {
              result.types.push(typed);
            }
          } else {
            addWarning(
              "unknown_value",
              `type:${v}`,
              `Unknown asset type "${v}"`
            );
          }
        }
        break;
      }

      case "user": {
        if (token.value.length > 0) {
          result.user = token.value; // last wins
        }
        break;
      }

      case "sort": {
        const lower = token.value.toLowerCase();
        if (VALID_SORT_KEYS.has(lower)) {
          result.sort = lower as SortKey;
        } else {
          addWarning(
            "unknown_value",
            token.raw,
            `Unknown sort "${token.value}"`
          );
        }
        break;
      }

      case "muscle": {
        for (const v of splitCsv(token.value)) {
          const lower = v.toLowerCase();
          if (knownMusclesSet.size === 0 || knownMusclesSet.has(lower)) {
            if (!result.exerciseMuscles.includes(lower)) {
              result.exerciseMuscles.push(lower);
            }
          } else {
            addWarning(
              "unknown_value",
              `muscle:${v}`,
              `Muscle "${v}" was not recognised`
            );
          }
        }
        break;
      }

      case "category": {
        for (const v of splitCsv(token.value)) {
          const lower = v.toLowerCase();
          if (
            knownCategoriesSet.size === 0 ||
            knownCategoriesSet.has(lower)
          ) {
            if (!result.exerciseCategories.includes(lower)) {
              result.exerciseCategories.push(lower);
            }
          } else {
            addWarning(
              "unknown_value",
              `category:${v}`,
              `Category "${v}" was not recognised`
            );
          }
        }
        break;
      }

      case "is": {
        const lower = token.value.toLowerCase();
        if (lower === "forked") {
          result.isForked = true;
        } else if (lower === "not-forked") {
          result.isForked = false;
        } else if (lower === "starred") {
          result.isStarred = true;
        } else if (lower === "not-starred") {
          result.isStarred = false;
        } else {
          addWarning(
            "unknown_value",
            token.raw,
            `Unknown "is" value "${token.value}"`
          );
        }
        break;
      }

      case "after": {
        if (isValidDateString(token.value)) {
          result.createdAfter = token.value;
        } else {
          addWarning(
            "unknown_value",
            token.raw,
            `"after" value must be YYYY-MM-DD`
          );
        }
        break;
      }

      case "before": {
        if (isValidDateString(token.value)) {
          result.createdBefore = token.value;
        } else {
          addWarning(
            "unknown_value",
            token.raw,
            `"before" value must be YYYY-MM-DD`
          );
        }
        break;
      }
    }
  }

  // Inapplicable-filter pass: muscle / category are exercise-only.
  // When `type:` is explicit and doesn't include "exercise", drop the
  // exercise-scoped filters with a warning. When `type:` is empty
  // (default = all four, which includes exercise), the filter applies
  // to the exercise leg and is kept.
  if (result.types.length > 0 && !result.types.includes("exercise")) {
    if (result.exerciseMuscles.length > 0) {
      addWarning(
        "inapplicable_filter",
        "muscle",
        'Filter "muscle" only applies to exercises'
      );
      result.exerciseMuscles = [];
    }
    if (result.exerciseCategories.length > 0) {
      addWarning(
        "inapplicable_filter",
        "category",
        'Filter "category" only applies to exercises'
      );
      result.exerciseCategories = [];
    }
  }

  result.warnings = warnings;
  return result;
}

// ---------------------------------------------------------------------------
// serializeQuery
// ---------------------------------------------------------------------------

/**
 * Serialise a {@link ParsedQuery} back to a search string. Round-trip
 * property: `parseQuery(serializeQuery(x), m, c)` is structurally
 * equal to `x` after whitespace normalisation and ignoring the
 * `warnings` list (warnings are not preserved).
 *
 * Defaults are omitted (`sort: "newest"` stays silent, empty arrays
 * emit nothing). Tokens appear in a stable canonical order so the
 * output is deterministic.
 */
export function serializeQuery(parsed: ParsedQuery): string {
  const parts: string[] = [];

  if (parsed.text.length > 0) {
    parts.push(parsed.text);
  }

  if (parsed.types.length > 0) {
    parts.push(`type:${parsed.types.join(",")}`);
  }

  if (parsed.user !== null) {
    parts.push(`user:${quoteIfNeeded(parsed.user)}`);
  }

  if (parsed.sort !== "newest") {
    parts.push(`sort:${parsed.sort}`);
  }

  if (parsed.exerciseMuscles.length > 0) {
    parts.push(
      `muscle:${parsed.exerciseMuscles.map(quoteIfNeeded).join(",")}`
    );
  }

  if (parsed.exerciseCategories.length > 0) {
    parts.push(
      `category:${parsed.exerciseCategories.map(quoteIfNeeded).join(",")}`
    );
  }

  if (parsed.isForked === true) parts.push("is:forked");
  else if (parsed.isForked === false) parts.push("is:not-forked");

  if (parsed.isStarred === true) parts.push("is:starred");
  else if (parsed.isStarred === false) parts.push("is:not-starred");

  if (parsed.createdAfter !== null) {
    parts.push(`after:${parsed.createdAfter}`);
  }

  if (parsed.createdBefore !== null) {
    parts.push(`before:${parsed.createdBefore}`);
  }

  return parts.join(" ");
}

/**
 * Wrap a value in double quotes + escape `"` and `\` when it contains
 * whitespace or characters that would confuse the tokenizer. Pure.
 */
function quoteIfNeeded(value: string): string {
  const needsQuoting = /[\s"\\]/.test(value);
  if (!needsQuoting) return value;
  const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}"`;
}
