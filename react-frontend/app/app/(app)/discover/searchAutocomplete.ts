/**
 * Token-aware autocomplete engine for the GitHub-style search input.
 *
 * Pure functions — no React, no hooks. Given an input string and a
 * cursor position, return:
 *
 *   - the active token key (or `null` if the cursor is in free text),
 *   - the replacement range within the input (so the caller knows
 *     where to splice the selected suggestion),
 *   - a list of prefix-matched suggestions for that token.
 *
 * `applySuggestion` splices the suggestion into the input and returns
 * the new `{input, cursor}` so the caller can update its controlled
 * state in one go.
 *
 * See `documentation/frontend/discover_rework.md` → "searchAutocomplete.ts"
 * for the full spec.
 */

export interface AutocompleteState {
  input: string;
  cursor: number;
}

/**
 * One suggestion entry in the dropdown.
 *
 * - `value` — the string to splice into the input (e.g. `"chest"`).
 * - `label` — the user-visible label, sometimes richer than the
 *   value (e.g. `"chest (exercise muscle)"`).
 * - `tokenKey` — the token this suggestion belongs to. Used to
 *   group suggestions or render a type badge.
 */
export interface Suggestion {
  value: string;
  label: string;
  tokenKey: string;
}

/**
 * Result of {@link getSuggestionsAt}. When the cursor is inside a
 * known token, `tokenKey` is non-null, the replacement range is
 * `[tokenStart, tokenEnd)`, and `suggestions` lists the prefix-matched
 * options for that token.
 *
 * When the cursor is in free text or inside an unknown token, all
 * fields are in their "empty" state (`tokenKey === null`, no suggestions).
 */
export interface AutocompleteResult {
  tokenKey: string | null;
  tokenStart: number;
  tokenEnd: number;
  suggestions: Suggestion[];
}

const EMPTY_RESULT: AutocompleteResult = {
  tokenKey: null,
  tokenStart: 0,
  tokenEnd: 0,
  suggestions: [],
};

const KNOWN_TOKEN_KEYS: ReadonlySet<string> = new Set([
  "type",
  "user",
  "sort",
  "muscle",
  "category",
  "is",
  "after",
  "before",
]);

const MULTI_VALUE_TOKEN_KEYS: ReadonlySet<string> = new Set([
  "type",
  "muscle",
  "category",
]);

const TYPE_SUGGESTIONS: readonly string[] = [
  "exercise",
  "bundle",
  "workout",
  "program",
];

const SORT_SUGGESTIONS: readonly string[] = [
  "newest",
  "most_starred",
  "most_forked",
  "relevance",
];

const IS_SUGGESTIONS: readonly string[] = [
  "forked",
  "not-forked",
  "starred",
  "not-starred",
];

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function isAsciiLetter(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z");
}

/**
 * Walk backward from `cursor` until the nearest whitespace (exclusive)
 * or the start of the string. Returns the index where the current
 * "word" begins.
 */
function findWordStart(input: string, cursor: number): number {
  let i = cursor;
  while (i > 0 && !isWhitespace(input[i - 1])) {
    i--;
  }
  return i;
}

/**
 * Walk forward from `cursor` until the next whitespace or the end of
 * the string. Returns the (exclusive) index where the current "word"
 * ends.
 */
function findWordEnd(input: string, cursor: number): number {
  let i = cursor;
  while (i < input.length && !isWhitespace(input[i])) {
    i++;
  }
  return i;
}

interface ActiveToken {
  key: string;
  /** Index immediately after the `:` — start of the value. */
  valueStart: number;
  /** Index of the first whitespace after the value (or input.length). */
  valueEnd: number;
  /** Start of the csv segment under the cursor (`[valueStart…valueEnd]`). */
  activeStart: number;
  /** End of the csv segment under the cursor (`[valueStart…valueEnd]`). */
  activeEnd: number;
  /** The slice `input[activeStart…activeEnd]`. */
  activeValue: string;
}

/**
 * If the cursor sits inside a `key:value[,…]` token whose key is known,
 * return the full active-token descriptor (including which csv segment
 * the cursor is in). Returns `null` for free text, quoted values, or
 * unknown keys.
 *
 * Quoted values are intentionally not supported by the autocomplete
 * dropdown — they're an edge case users mostly use for static user
 * names (where we don't offer suggestions anyway).
 */
function findActiveToken(state: AutocompleteState): ActiveToken | null {
  const { input, cursor } = state;
  if (cursor < 0 || cursor > input.length) return null;

  const wordStart = findWordStart(input, cursor);
  const wordEnd = findWordEnd(input, cursor);

  // Locate a colon inside the current word, before any quote.
  let colonIdx = -1;
  for (let i = wordStart; i < wordEnd; i++) {
    if (input[i] === ":") {
      colonIdx = i;
      break;
    }
    if (input[i] === '"') break; // bail on quoted values
  }
  if (colonIdx === -1) return null;

  const keyRaw = input.slice(wordStart, colonIdx);
  if (keyRaw.length === 0) return null;
  // Key must be all letters.
  for (let i = 0; i < keyRaw.length; i++) {
    if (!isAsciiLetter(keyRaw[i])) return null;
  }

  const key = keyRaw.toLowerCase();
  if (!KNOWN_TOKEN_KEYS.has(key)) return null;

  // Cursor must be at or after the colon (we don't autocomplete the
  // key itself — if the user is typing `type`, they don't get a
  // dropdown until they hit `:`).
  if (cursor <= colonIdx) return null;

  const valueStart = colonIdx + 1;
  const valueEnd = wordEnd;

  // If the value is quoted, bail (no autocomplete inside quoted values).
  if (valueStart < valueEnd && input[valueStart] === '"') return null;

  // Multi-value: find the csv segment containing the cursor.
  if (MULTI_VALUE_TOKEN_KEYS.has(key)) {
    const segStart = findSegmentStart(input, valueStart, cursor);
    const segEnd = findSegmentEnd(input, cursor, valueEnd);
    return {
      key,
      valueStart,
      valueEnd,
      activeStart: segStart,
      activeEnd: segEnd,
      activeValue: input.slice(segStart, segEnd),
    };
  }

  // Single-value: active range = full value.
  return {
    key,
    valueStart,
    valueEnd,
    activeStart: valueStart,
    activeEnd: valueEnd,
    activeValue: input.slice(valueStart, valueEnd),
  };
}

function findSegmentStart(
  input: string,
  lowerBound: number,
  cursor: number
): number {
  let i = cursor;
  while (i > lowerBound && input[i - 1] !== ",") {
    i--;
  }
  return i;
}

function findSegmentEnd(
  input: string,
  cursor: number,
  upperBound: number
): number {
  let i = cursor;
  while (i < upperBound && input[i] !== ",") {
    i++;
  }
  return i;
}

function prefixMatch(pool: readonly string[], query: string): string[] {
  const normalised = query.trim().toLowerCase();
  if (normalised.length === 0) return [...pool];
  return pool.filter((v) => v.toLowerCase().startsWith(normalised));
}

/**
 * Given an input string and a cursor position, return the active token
 * (if any) plus the list of prefix-matched suggestions for that token.
 *
 * Pure function.
 *
 * @param state           `{ input, cursor }` — the input value and the
 *                        caret position (in characters, 0-indexed).
 * @param knownMuscles    Valid muscle names. Used to populate suggestions
 *                        when the cursor sits inside a `muscle:` token.
 * @param knownCategories Valid category names. Same, for `category:`.
 * @param _knownUsers     Reserved for future use. Not currently surfaced
 *                        in the dropdown — the backend doesn't have a
 *                        cheap username lookup yet.
 */
export function getSuggestionsAt(
  state: AutocompleteState,
  knownMuscles: readonly string[],
  knownCategories: readonly string[],
  knownUsers?: readonly string[]
): AutocompleteResult {
  // Reserved parameter — the backend doesn't expose a cheap username
  // search endpoint yet, so `user:` doesn't surface suggestions. Keep
  // the parameter in the signature so consumers don't have to change
  // their call sites when the feature lands.
  void knownUsers;

  const active = findActiveToken(state);
  if (active === null) return EMPTY_RESULT;

  const matches = buildSuggestions(
    active.key,
    active.activeValue,
    knownMuscles,
    knownCategories
  );

  return {
    tokenKey: active.key,
    tokenStart: active.activeStart,
    tokenEnd: active.activeEnd,
    suggestions: matches,
  };
}

function buildSuggestions(
  key: string,
  activeValue: string,
  knownMuscles: readonly string[],
  knownCategories: readonly string[]
): Suggestion[] {
  switch (key) {
    case "type":
      return prefixMatch(TYPE_SUGGESTIONS, activeValue).map((value) => ({
        value,
        label: value,
        tokenKey: "type",
      }));
    case "sort":
      return prefixMatch(SORT_SUGGESTIONS, activeValue).map((value) => ({
        value,
        label: value,
        tokenKey: "sort",
      }));
    case "is":
      return prefixMatch(IS_SUGGESTIONS, activeValue).map((value) => ({
        value,
        label: value,
        tokenKey: "is",
      }));
    case "muscle":
      return prefixMatch(knownMuscles, activeValue).map((value) => ({
        value: value.toLowerCase(),
        label: value,
        tokenKey: "muscle",
      }));
    case "category":
      return prefixMatch(knownCategories, activeValue).map((value) => ({
        value: value.toLowerCase(),
        label: value,
        tokenKey: "category",
      }));
    // user / after / before: no enumerable suggestions today.
    case "user":
    case "after":
    case "before":
      return [];
    default:
      return [];
  }
}

/**
 * Apply a suggestion: splice it into the input at the active token's
 * replacement range and return the new `{input, cursor}`. The new
 * cursor sits immediately after the inserted value so the user can
 * keep typing.
 *
 * Pure — does not mutate `state` or `suggestion`.
 */
export function applySuggestion(
  state: AutocompleteState,
  result: AutocompleteResult,
  suggestion: Suggestion
): AutocompleteState {
  if (result.tokenKey === null) return state;
  const { input } = state;
  const before = input.slice(0, result.tokenStart);
  const after = input.slice(result.tokenEnd);
  const nextInput = before + suggestion.value + after;
  const nextCursor = before.length + suggestion.value.length;
  return { input: nextInput, cursor: nextCursor };
}
