#!/usr/bin/env node
/**
 * MuscleMap → SVG extractor (Phase 52, UI Polish).
 *
 * Reads four Swift source files from the upstream MuscleMap repo
 * (https://github.com/melihcolpan/MuscleMap), regex-tokenises the
 * BodyPartPathData literals, groups every extracted path under its
 * parent svg_region_id (per scripts/musclemap-overlays.ts), and emits
 * react-frontend/app/public/heatmap-front.svg + heatmap-back.svg.
 *
 * Back paths are pre-translated +718 px on the x-axis in the upstream
 * source (so front+back fit a single canvas). The extractor subtracts
 * 718 from the initial M coordinate of every back path so both views
 * share a clean `viewBox="0 95 727 1280"`. All non-initial commands in
 * MuscleMap are relative deltas (verified across all 180 paths) so no
 * further translation is needed.
 *
 * Render order on the back SVG: <g id="muscle-upper_back"> emits FIRST,
 * then the hand-authored <g id="muscle-lats"> overlay AFTER so paint
 * order masks any upperBack bleed in the lats region.
 *
 * Run (production):       node react-frontend/app/scripts/extract-musclemap.mjs
 * Run (with debug aids):  node react-frontend/app/scripts/extract-musclemap.mjs --debug
 *
 * Default emits ONLY the two production SVGs + the bodyRegions.ts module.
 * `--debug` additionally writes per-path coloured SVGs + an interactive
 * HTML viewer to `react-frontend/app/scripts/.musclemap-debug/`
 * (gitignored, OUTSIDE public/) for taxonomy-verification work. Those
 * artifacts can never ship to prod even by accident.
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// ── Pin upstream to a known-good ref ────────────────────────────────────
// Bump this when re-pulling MuscleMap. The README in the generated SVGs
// records this hash so anyone diffing them against upstream has the
// exact reference point.
const UPSTREAM_COMMIT = "main"; // resolve to commit SHA at runtime
const UPSTREAM_REPO = "melihcolpan/MuscleMap";

const RAW_BASE = `https://raw.githubusercontent.com/${UPSTREAM_REPO}/${UPSTREAM_COMMIT}/Sources/MuscleMap/Data`;
const FILES = {
  front: `${RAW_BASE}/MaleFrontPaths.swift`,
  back: `${RAW_BASE}/MaleBackPaths.swift`,
};

// ── Front viewBox: (0, 95) → (727, 1280) — width 727, height 1280 ───────
// Back viewBox in upstream is (718, 95) → (1445, 1375) — same shape but
// translated +718 px on x. We translate every back path back to origin so
// both share `viewBox="0 95 727 1280"`.
const VIEWBOX = "0 95 727 1280";
const BACK_X_OFFSET = -718;

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(HERE, "..", "public");
const STATS_DIR = resolve(HERE, "..", "components", "stats");
// Debug artifacts (per-path coloured SVGs + interactive HTML viewer) live
// outside `public/` so they cannot ship to prod. Gitignored. Only written
// when the script is run with `--debug`. See the EMIT_DEBUG flag below.
const DEBUG_DIR = resolve(HERE, ".musclemap-debug");

// Opt-in flag. Default OFF — production runs only emit the two prod SVGs
// (`heatmap-front.svg` + `heatmap-back.svg`) + `bodyRegions.ts`. Pass
// `--debug` to additionally emit the per-path coloured SVGs + the
// interactive HTML viewer to DEBUG_DIR for taxonomy-verification work.
const EMIT_DEBUG = process.argv.includes("--debug");

// ── Slug map + lats overlay ────────────────────────────────────────────
// Imported manually as a JS-style mapping to keep the script .mjs (no tsx
// dependency). Mirror of scripts/musclemap-overlays.ts; if that file
// changes, update both. Single-source-of-truth would need tsx — overkill
// for a one-shot generator.

// Special pseudo-regionId for silhouette parts (head, feet, knees).
// These are non-muscle anatomy: they keep the figure visually whole but
// must NOT receive volume-driven fill colour. Rendered first as the
// base layer with a static fill; the React component leaves the group
// alone (no `data-region-id` attribute on the emitted <g>).
const SILHOUETTE_REGION_ID = "__silhouette";

const SLUG_TO_REGION = [
  // Front-only
  { slug: "chest", view: "front", regionId: "chest" },
  { slug: "abs", view: "front", regionId: "abs" },
  { slug: "biceps", view: "front", regionId: "biceps" },
  { slug: "obliques", view: "front", regionId: "obliques" },
  { slug: "quadriceps", view: "front", regionId: "quads" },
  { slug: "tibialis", view: "front", regionId: "calves" },
  { slug: "knees", view: "front", regionId: SILHOUETTE_REGION_ID },
  // Back-only
  { slug: "trapezius", view: "back", regionId: "upper_back" },
  { slug: "upperBack", view: "back", regionId: "upper_back" },
  { slug: "lowerBack", view: "back", regionId: "lower_back" },
  { slug: "gluteal", view: "back", regionId: "glutes" },
  { slug: "hamstring", view: "back", regionId: "hamstrings" },
  // Both views
  { slug: "deltoids", view: "both", regionId: "shoulders" },
  // MuscleMap's front-view `triceps` slug is anatomically the short
  // head of biceps (visible from the front, inside the upper arm), not
  // the triceps proper. Map to biceps on front; real triceps on back.
  { slug: "triceps", view: "front", regionId: "biceps" },
  { slug: "triceps", view: "back", regionId: "triceps" },
  { slug: "forearm", view: "both", regionId: "forearms" },
  { slug: "hands", view: "both", regionId: "forearms" },
  { slug: "neck", view: "both", regionId: "neck" },
  { slug: "calves", view: "both", regionId: "calves" },
  { slug: "adductors", view: "both", regionId: "adductors" },
  // Feet + ankles share the calves volume colour (anatomically attached
  // to the calf chain — clean visual continuity rather than a separate
  // neutral silhouette break).
  { slug: "feet", view: "both", regionId: "calves" },
  { slug: "ankles", view: "both", regionId: "calves" },
  // Pure silhouette — non-muscle anatomy with no volume. Visual
  // continuity at the head/neck join is restored by HAND_AUTHORED_PATHS
  // bridges (see below) painted into the neck region so the V-gap
  // between the two neck halves doesn't show neutral colour through.
  { slug: "head", view: "both", regionId: SILHOUETTE_REGION_ID },
  { slug: "hair", view: "both", regionId: SILHOUETTE_REGION_ID },
];

/**
 * Hand-authored connector paths added to a region group as additional
 * <path>s after the extracted MuscleMap paths. Currently empty —
 * approach was tried for the back-view neck V-gap but rejected by the
 * user in favour of the original un-modified MuscleMap geometry.
 */
const HAND_AUTHORED_PATHS = [];

// Skip ONLY the sub-region detail overlays (e.g. `upperChest` is a small
// polygon on top of `chest` so iOS apps can highlight just the upper-pec).
// Our taxonomy is one fill per parent group, so these detail overlays
// just stack on top of the main muscle and make the figure look like it
// has random blobs glued to it. The main muscle slug covers the region
// cleanly on its own.
//
// Every other MuscleMap slug is rendered — non-muscle parts (head, hair,
// knees) get a neutral silhouette fill; transitional parts (feet, ankles)
// inherit the adjacent muscle's volume colour.
const SKIP_SLUGS = new Set([
  "frontDeltoid",
  "upperChest",
  "lowerChest",
  "upperAbs",
  "lowerAbs",
  "serratus",
  "hipFlexors",
  "innerQuad",
  "outerQuad",
]);

/**
 * Path-level overrides — pull specific path indices out of a slug and
 * reassign them to a different regionId. Used for the lats: MuscleMap
 * has no `lats` slug, but `upperBack[1]` and `upperBack[5]` (visually
 * identified by the user) are the actual lat geometry hidden inside
 * the upperBack polygon group.
 *
 * Each entry: paths matching (slug, view, index ∈ indices) are
 * REMOVED from their default mapping (per SLUG_TO_REGION) and reassigned
 * to `regionId`.
 */
const PATH_OVERRIDES = [
  { slug: "upperBack", view: "back", indices: [1, 5], regionId: "lats" },
  // Front-view knees slug has 4 paths: 0+2 are the kneecaps (small
  // ovals at the patella), 1+3 are longer paths extending DOWN from
  // the knee into the upper-calf area. Keep kneecaps as silhouette
  // grey, fold the lower extensions into calves so only the kneecap
  // itself reads as grey.
  { slug: "knees", view: "front", indices: [1, 3], regionId: "calves" },
];

// ── Path-string utilities ──────────────────────────────────────────────

/**
 * Translate the initial absolute M coordinate of an SVG path by `dx`
 * along the x-axis. All MuscleMap paths use absolute M followed only by
 * relative commands (verified across 180 paths from MuscleMap @ main),
 * so this single-coordinate adjustment is sufficient.
 */
function translateInitialMx(d, dx) {
  // Match: M (or m), optional whitespace, signed decimal, separator,
  // signed decimal. Replace only the x-coord of the first occurrence.
  const re = /^(\s*[Mm]\s*)(-?\d+(?:\.\d+)?)([\s,]+)(-?\d+(?:\.\d+)?)/;
  return d.replace(re, (_match, prefix, x, sep, y) => {
    // Round to 3 decimal places to avoid binary-float artifacts like
    // `353.05999999999995`. The upstream coords have at most 2 decimals.
    const newX = Math.round((parseFloat(x) + dx) * 1000) / 1000;
    return `${prefix}${newX}${sep}${y}`;
  });
}

// ── Swift parser ───────────────────────────────────────────────────────

/**
 * Tokenise a MaleFrontPaths.swift / MaleBackPaths.swift string and
 * extract every BodyPartPathData(slug: .X, ...) block. Returns a
 * Map<slug, string[]> where each value is the merged list of
 * common+left+right path strings for that slug.
 *
 * Approach: locate every `BodyPartPathData(` opening, then walk forward
 * counting parentheses (skipping any inside double-quoted strings) to
 * find the matching close. The body between is searched for the slug
 * name and for the contents of the common/left/right arrays.
 */
function parseSwiftPaths(swiftSrc) {
  const out = new Map();
  const opener = "BodyPartPathData(";
  let cursor = 0;

  while (true) {
    const start = swiftSrc.indexOf(opener, cursor);
    if (start === -1) break;
    const bodyStart = start + opener.length;

    // Walk to the matching close-paren, ignoring parens inside string
    // literals. MuscleMap's path strings contain no escaped quotes so a
    // simple in-string toggle is sufficient.
    let depth = 1;
    let i = bodyStart;
    let inString = false;
    while (i < swiftSrc.length && depth > 0) {
      const ch = swiftSrc[i];
      if (ch === '"') {
        inString = !inString;
      } else if (!inString) {
        if (ch === "(") depth++;
        else if (ch === ")") depth--;
      }
      if (depth > 0) i++;
    }
    if (depth !== 0) {
      throw new Error(`Unbalanced BodyPartPathData( at offset ${start}`);
    }
    const body = swiftSrc.slice(bodyStart, i);
    cursor = i + 1;

    const slugMatch = body.match(/slug:\s*\.(\w+)/);
    if (!slugMatch) continue;
    const slug = slugMatch[1];
    const paths = [];

    for (const arrayName of ["common", "left", "right"]) {
      const arrRe = new RegExp(`${arrayName}\\s*:\\s*\\[([\\s\\S]*?)\\]`);
      const arrMatch = body.match(arrRe);
      if (!arrMatch) continue;
      const strRe = /"([^"]+)"/g;
      for (const s of arrMatch[1].matchAll(strRe)) {
        paths.push(s[1]);
      }
    }

    if (paths.length > 0) out.set(slug, paths);
  }

  return out;
}

// ── SVG emission ───────────────────────────────────────────────────────

/**
 * Build a regionId -> [pathString] map for one view (front/back) by
 * walking the slug-to-region table and pulling paths from the parsed
 * Swift source. Skips SKIP_SLUGS. For back paths, applies x-translation.
 *
 * After the standard mapping, walks PATH_OVERRIDES to reassign specific
 * path indices to a different region (e.g. upperBack[1]+[5] → lats).
 * Reassigned paths are removed from their default region.
 */
function groupByRegion(parsedSlugMap, view, applyXOffset = 0) {
  const regions = new Map(); // regionId -> string[]

  // Build a per-(slug,view) override-index map for fast lookup.
  const overridesBySlug = new Map(); // slug -> { indices: Set, regionId: string }
  for (const o of PATH_OVERRIDES) {
    if (o.view !== view) continue;
    overridesBySlug.set(o.slug, {
      indices: new Set(o.indices),
      regionId: o.regionId,
    });
  }

  function pushTranslated(regionId, d) {
    const out = applyXOffset ? translateInitialMx(d, applyXOffset) : d;
    if (!regions.has(regionId)) regions.set(regionId, []);
    regions.get(regionId).push(out);
  }

  for (const mapping of SLUG_TO_REGION) {
    if (mapping.view !== view && mapping.view !== "both") continue;
    if (SKIP_SLUGS.has(mapping.slug)) continue;

    const swiftPaths = parsedSlugMap.get(mapping.slug);
    if (!swiftPaths) continue;

    const override = overridesBySlug.get(mapping.slug);
    swiftPaths.forEach((d, idx) => {
      if (override && override.indices.has(idx)) {
        pushTranslated(override.regionId, d);
      } else {
        pushTranslated(mapping.regionId, d);
      }
    });
  }

  // Append hand-authored bridge paths. Coords are already in the
  // post-translation space (back: 0-727 viewBox), so we DO NOT apply
  // applyXOffset to them.
  for (const hand of HAND_AUTHORED_PATHS) {
    if (hand.view !== view && hand.view !== "both") continue;
    if (!regions.has(hand.regionId)) regions.set(hand.regionId, []);
    regions.get(hand.regionId).push(hand.d);
  }

  return regions;
}

/**
 * Build a flat list of every individual path in the Swift source for
 * this view, with its source slug + index. Used by the debug emitter
 * so the user can visually identify which paths represent which muscle.
 *
 * Skips SKIP_SLUGS (cosmetic non-muscle anatomy: ankles, feet, head,
 * hair, hands) so the debug viewer doesn't drown in tiny overlays.
 */
function flattenAllPaths(parsedSlugMap, applyXOffset = 0) {
  const flat = []; // { slug, index, d, label }
  for (const [slug, paths] of parsedSlugMap) {
    if (SKIP_SLUGS.has(slug)) continue;
    paths.forEach((d, i) => {
      const translated = applyXOffset ? translateInitialMx(d, applyXOffset) : d;
      flat.push({ slug, index: i, d: translated, label: `${slug}[${i}]` });
    });
  }
  return flat;
}

/**
 * Render a "region preview" SVG: each parent region gets one unique
 * colour, so the user can visually verify how the muscles are grouped
 * before the production renderer ever runs. Silhouette paints first
 * with a neutral fill (matches the production base layer).
 */
function renderRegionsPreviewSvg({ viewName, regions, commitSha }) {
  // Stable colour palette — distinct enough that adjacent regions don't
  // confuse the eye. 16 entries covers all current regions with
  // headroom; cycles with mod if more land later.
  const PALETTE = [
    "#e84a3c", "#3c8ce8", "#2fb86b", "#f5b400", "#a14ee8", "#e85f9c",
    "#3cd0d0", "#e87a3c", "#7ce83c", "#a8a8a8", "#5d6cf0", "#d12fa9",
    "#3ce8b8", "#e8c83c", "#956b3c", "#3c5fe8",
  ];
  const ids = [...regions.keys()].filter((id) => id !== SILHOUETTE_REGION_ID).sort();
  const colourFor = (id) => PALETTE[ids.indexOf(id) % PALETTE.length];

  const groups = [];
  // Silhouette first.
  if (regions.has(SILHOUETTE_REGION_ID)) {
    const inner = regions
      .get(SILHOUETTE_REGION_ID)
      .map((d) => `    <path d="${d}" />`)
      .join("\n");
    groups.push(
      `  <g id="silhouette" fill="#3a3a44">\n${inner}\n  </g>`,
    );
  }
  // upper_back next so lats paints on top of any bleed.
  const orderRest = [];
  if (regions.has("upper_back")) orderRest.push("upper_back");
  for (const id of ids) {
    if (id === "upper_back" || id === "lats") continue;
    orderRest.push(id);
  }
  if (regions.has("lats")) orderRest.push("lats");
  for (const id of orderRest) {
    const inner = regions
      .get(id)
      .map((d) => `    <path d="${d}" />`)
      .join("\n");
    groups.push(
      `  <g id="region-${id}" data-region-id="${id}" fill="${colourFor(id)}"><title>${id}</title>\n${inner}\n  </g>`,
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${VIEWBOX}" data-view="${viewName}-regions">
<!--
  REGION PREVIEW: each parent svg_region_id gets a unique fill colour.
  Hover any region to see its name. Generated from ${UPSTREAM_REPO} @ ${commitSha}.
-->
${groups.join("\n")}
</svg>
`;
}

/**
 * Render a debug SVG where every path receives a unique colour from an
 * HSL palette spread evenly around the wheel, plus a <title> hover
 * tooltip with the slug+index label. The user opens the file in a
 * browser and hovers paths to identify which ones make up the lats.
 */
function renderDebugSvg({ viewName, paths, commitSha }) {
  const N = paths.length;
  const groups = paths
    .map(({ d, label }, i) => {
      const hue = Math.round((i * 360) / N);
      // Alternate lightness slightly between adjacent indices so two
      // visually-similar regions don't accidentally pick close hues.
      const lightness = 45 + (i % 3) * 8;
      const fill = `hsl(${hue}, 75%, ${lightness}%)`;
      return `  <path d="${d}" fill="${fill}" stroke="#000" stroke-width="0.5" data-label="${label}"><title>${label}</title></path>`;
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${VIEWBOX}" data-view="${viewName}-debug">
<!--
  DEBUG view: every MuscleMap path rendered with a unique colour.
  Hover any path to see its slug + index label (e.g. "upperBack[2]").
  Generated from ${UPSTREAM_REPO} @ ${commitSha}.
  ${N} paths total in ${viewName} view.
-->
${groups}
</svg>
`;
}

/**
 * Render one regionId block as a <g> with one <path> per d string.
 * The component layer binds fill via React props at render-time; the
 * static SVG just declares the structure with no fill/stroke so React's
 * fill={} prop on <g> drives the visual.
 */
function renderRegionGroup(regionId, paths) {
  const inner = paths.map((d) => `    <path d="${d}" />`).join("\n");
  if (regionId === SILHOUETTE_REGION_ID) {
    // No data-region-id — the React component must NOT bind a volume
    // fill to silhouette parts (head/feet/knees). Static neutral fill
    // matches the untrained-muscle tone for visual coherence.
    return `  <g id="silhouette" class="muscle-silhouette" fill="var(--surface-3)">\n${inner}\n  </g>`;
  }
  return `  <g id="muscle-${regionId}" data-region-id="${regionId}">\n${inner}\n  </g>`;
}

/**
 * Emit `react-frontend/app/components/stats/bodyRegions.ts` — the data
 * source the React component imports from. This file replaces the
 * legacy hand-authored region paths.
 *
 * Same paint-order ordering as the SVG renderer: silhouette is
 * exported separately (rendered as a base layer in the component);
 * muscle regions ordered upper_back first → others → lats last.
 */
function renderBodyRegionsTs({
  frontRegions,
  backRegions,
  commitSha,
}) {
  const orderRegionsForExport = (regions) => {
    const ids = [...regions.keys()].filter((id) => id !== SILHOUETTE_REGION_ID);
    const ordered = [];
    if (ids.includes("upper_back")) ordered.push("upper_back");
    for (const id of ids) {
      if (id === "upper_back" || id === "lats") continue;
      ordered.push(id);
    }
    if (ids.includes("lats")) ordered.push("lats");
    return ordered.map((id) => ({ regionId: id, paths: regions.get(id) }));
  };

  const frontMuscles = orderRegionsForExport(frontRegions);
  const backMuscles = orderRegionsForExport(backRegions);
  const frontSilhouette = frontRegions.get(SILHOUETTE_REGION_ID) ?? [];
  const backSilhouette = backRegions.get(SILHOUETTE_REGION_ID) ?? [];

  const fmtPath = (d) => `    ${JSON.stringify(d)},`;
  const fmtRegion = (r) =>
    `  {\n    regionId: ${JSON.stringify(r.regionId)},\n    paths: [\n${r.paths.map(fmtPath).join("\n")}\n    ],\n  },`;
  const fmtSilhouettePath = (d) => `  ${JSON.stringify(d)},`;

  return `// AUTO-GENERATED — do not edit by hand.
// Source: ${UPSTREAM_REPO} @ ${commitSha}
// Regenerate: \`node react-frontend/app/scripts/extract-musclemap.mjs\`
// See public/THIRD_PARTY_NOTICES.md for upstream MIT licence.
//
// MuscleMap path data ships inside Swift source files; the extractor
// regex-tokenises the BodyPartPathData literals, x-translates back-view
// paths from upstream's offset (+718) back to origin, groups paths by
// our svg_region_id taxonomy, and emits this TS module + the public/
// SVG previews.

export type BodyView = "front" | "back";

export interface MuscleRegion {
  /** Backend \`muscle_groups.svg_region_id\`. */
  regionId: string;
  /** One or more SVG \`d\` strings — all share the same volume colour. */
  paths: string[];
}

/**
 * Shared viewBox for both front and back silhouettes. Back paths were
 * pre-translated +718 px on the x-axis upstream; the extractor undoes
 * that so both views render in this single coordinate space.
 */
export const SILHOUETTE_VIEWBOX = {
  x: 0,
  y: 95,
  width: 727,
  height: 1280,
};

/**
 * Non-muscle anatomy (head, hair, kneecaps) painted as a base layer
 * BEFORE the muscle regions. Receives a static neutral fill — no volume
 * mapping — so these parts read as silhouette regardless of training.
 */
export const FRONT_SILHOUETTE_PATHS: readonly string[] = [
${frontSilhouette.map(fmtSilhouettePath).join("\n")}
];

export const BACK_SILHOUETTE_PATHS: readonly string[] = [
${backSilhouette.map(fmtSilhouettePath).join("\n")}
];

/**
 * Front-view muscle regions, ordered for paint-order layering. Each
 * region's \`paths\` are siblings under one \`<g data-region-id>\`
 * element so a single fill colour drives the entire group.
 */
export const FRONT_MUSCLES: MuscleRegion[] = [
${frontMuscles.map(fmtRegion).join("\n")}
];

/**
 * Back-view muscle regions, ordered upper_back → others → lats so
 * the lats overlay paints on top of any upperBack overlap.
 */
export const BACK_MUSCLES: MuscleRegion[] = [
${backMuscles.map(fmtRegion).join("\n")}
];

/** Set of every regionId present on either silhouette. */
export const VISUAL_REGION_IDS: ReadonlySet<string> = new Set([
  ...FRONT_MUSCLES.map((m) => m.regionId),
  ...BACK_MUSCLES.map((m) => m.regionId),
]);

export function isVisualRegion(regionId: string | null): boolean {
  if (!regionId) return false;
  return VISUAL_REGION_IDS.has(regionId);
}
`;
}

function renderSvg({ viewName, regions, commitSha }) {
  const header = [
    `<!--`,
    `  Generated from ${UPSTREAM_REPO} @ ${commitSha}`,
    `  via react-frontend/app/scripts/extract-musclemap.mjs`,
    `  Do NOT edit by hand. Re-run the extractor to regenerate.`,
    `  Upstream licence: MIT (see public/THIRD_PARTY_NOTICES.md).`,
    `-->`,
  ].join("\n");

  // Render order matters:
  //   1. silhouette (head/feet/knees) painted first as base layer.
  //   2. upper_back next (so its trapezius/upperBack paths sit
  //      underneath the lats overlay).
  //   3. all other muscles in any order.
  //   4. lats last — paints on top of any upper_back overlap.
  const regionOrder = [];
  if (regions.has(SILHOUETTE_REGION_ID)) regionOrder.push(SILHOUETTE_REGION_ID);
  if (regions.has("upper_back")) regionOrder.push("upper_back");
  for (const id of regions.keys()) {
    if (
      id === SILHOUETTE_REGION_ID ||
      id === "upper_back" ||
      id === "lats"
    ) continue;
    regionOrder.push(id);
  }
  if (regions.has("lats")) regionOrder.push("lats");

  const groups = regionOrder
    .map((id) => renderRegionGroup(id, regions.get(id)))
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${VIEWBOX}" data-view="${viewName}">
${header}
${groups}
</svg>
`;
}

// ── Main ────────────────────────────────────────────────────────────────

async function main() {
  // Resolve the actual commit SHA so the generated SVGs pin to a real ref
  // even if upstream main moves later.
  const commitInfo = await fetch(
    `https://api.github.com/repos/${UPSTREAM_REPO}/commits/${UPSTREAM_COMMIT}`,
  );
  if (!commitInfo.ok) {
    throw new Error(
      `Failed to resolve upstream commit: ${commitInfo.status} ${commitInfo.statusText}`,
    );
  }
  const commitSha = (await commitInfo.json()).sha;
  console.log(`Pinned to ${UPSTREAM_REPO}@${commitSha.slice(0, 12)}`);

  // Fetch + parse both Swift files.
  const [frontSrc, backSrc] = await Promise.all(
    Object.values(FILES).map(async (url) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`Fetch failed for ${url}: ${r.status}`);
      return r.text();
    }),
  );

  const frontSlugs = parseSwiftPaths(frontSrc);
  const backSlugs = parseSwiftPaths(backSrc);
  console.log(
    `Parsed ${frontSlugs.size} front slugs, ${backSlugs.size} back slugs`,
  );

  const frontRegions = groupByRegion(frontSlugs, "front", 0);
  const backRegions = groupByRegion(backSlugs, "back", BACK_X_OFFSET);

  console.log(
    `Front regions: ${[...frontRegions.keys()].sort().join(", ")}`,
  );
  console.log(
    `Back regions: ${[...backRegions.keys()].sort().join(", ")}`,
  );

  const frontSvg = renderSvg({
    viewName: "front",
    regions: frontRegions,
    commitSha,
  });
  const backSvg = renderSvg({
    viewName: "back",
    regions: backRegions,
    commitSha,
  });

  const frontPath = resolve(PUBLIC_DIR, "heatmap-front.svg");
  const backPath = resolve(PUBLIC_DIR, "heatmap-back.svg");
  writeFileSync(frontPath, frontSvg);
  writeFileSync(backPath, backSvg);

  console.log(`Wrote ${frontPath}`);
  console.log(`Wrote ${backPath}`);

  // The TS module the React component imports from. Replaces the
  // legacy hand-authored bodyRegions.ts data.
  const bodyRegionsTs = renderBodyRegionsTs({
    frontRegions,
    backRegions,
    commitSha,
  });
  const bodyRegionsPath = resolve(STATS_DIR, "bodyRegions.ts");
  writeFileSync(bodyRegionsPath, bodyRegionsTs);
  console.log(`Wrote ${bodyRegionsPath}`);

  if (!EMIT_DEBUG) {
    console.log(``);
    console.log(`Skipping debug artifacts (per-path SVGs + interactive HTML viewer).`);
    console.log(`Re-run with \`node scripts/extract-musclemap.mjs --debug\` to emit them to ${DEBUG_DIR}.`);
    return;
  }

  // ── Debug emissions (opt-in via --debug) ─────────────────────────────
  // These artifacts are taxonomy-verification aids, NOT production code.
  // They live in DEBUG_DIR (gitignored, outside public/) so they cannot
  // ship to prod even by accident.
  mkdirSync(DEBUG_DIR, { recursive: true });

  // Debug emission: every path uniquely coloured + labelled. Useful for
  // identifying which source paths visually represent which muscle when
  // the upstream slug taxonomy doesn't match ours (e.g. lats geometry
  // hidden inside upperBack).
  const frontFlat = flattenAllPaths(frontSlugs, 0);
  const backFlat = flattenAllPaths(backSlugs, BACK_X_OFFSET);
  const frontDebug = renderDebugSvg({
    viewName: "front",
    paths: frontFlat,
    commitSha,
  });
  const backDebug = renderDebugSvg({
    viewName: "back",
    paths: backFlat,
    commitSha,
  });
  const frontDebugPath = resolve(DEBUG_DIR, "heatmap-front-debug.svg");
  const backDebugPath = resolve(DEBUG_DIR, "heatmap-back-debug.svg");
  writeFileSync(frontDebugPath, frontDebug);
  writeFileSync(backDebugPath, backDebug);

  console.log(`Wrote ${frontDebugPath} (${frontFlat.length} paths)`);
  console.log(`Wrote ${backDebugPath} (${backFlat.length} paths)`);

  // Region preview: each parent region gets one colour. User uses this
  // to verify the grouping is correct BEFORE the component wire-in.
  const frontRegionsSvg = renderRegionsPreviewSvg({
    viewName: "front",
    regions: frontRegions,
    commitSha,
  });
  const backRegionsSvg = renderRegionsPreviewSvg({
    viewName: "back",
    regions: backRegions,
    commitSha,
  });
  const frontRegionsPath = resolve(DEBUG_DIR, "heatmap-front-regions.svg");
  const backRegionsPath = resolve(DEBUG_DIR, "heatmap-back-regions.svg");
  writeFileSync(frontRegionsPath, frontRegionsSvg);
  writeFileSync(backRegionsPath, backRegionsSvg);
  console.log(`Wrote ${frontRegionsPath}`);
  console.log(`Wrote ${backRegionsPath}`);

  // Inline-SVG HTML viewer with two tabs: REGIONS (one colour per
  // muscle group — for grouping verification) and PATHS (one colour per
  // raw MuscleMap path — for slug-level identification). Both views
  // expose hover labels.
  const renderList = (paths) =>
    paths
      .map(({ label }, i) => `<li data-idx="${i}">${i}: ${label}</li>`)
      .join("\n");
  const PALETTE_LEGEND = (regionsMap) => {
    const ids = [...regionsMap.keys()].filter((id) => id !== SILHOUETTE_REGION_ID).sort();
    const PALETTE = [
      "#e84a3c", "#3c8ce8", "#2fb86b", "#f5b400", "#a14ee8", "#e85f9c",
      "#3cd0d0", "#e87a3c", "#7ce83c", "#a8a8a8", "#5d6cf0", "#d12fa9",
      "#3ce8b8", "#e8c83c", "#956b3c", "#3c5fe8",
    ];
    return ids
      .map((id, i) => `<li><span class="sw" style="background:${PALETTE[i % PALETTE.length]}"></span>${id}</li>`)
      .join("\n");
  };
  const debugHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>MuscleMap debug viewer (Phase 52)</title>
<style>
  body { font: 14px/1.4 system-ui; margin: 0; padding: 16px; background: #0f0f12; color: #ddd; }
  .tabs { display: flex; gap: 8px; margin-bottom: 16px; }
  .tabs button { background: #1a1a1f; color: #ddd; border: 1px solid #333; padding: 8px 16px; cursor: pointer; border-radius: 6px; font: 600 13px system-ui; }
  .tabs button.active { background: #3c8ce8; border-color: #3c8ce8; color: white; }
  .grid { display: grid; grid-template-columns: 1fr 1fr 320px; gap: 16px; }
  .panel { background: #1a1a1f; padding: 12px; border-radius: 8px; }
  h2 { margin: 0 0 8px; font-size: 13px; color: #aaa; text-transform: uppercase; letter-spacing: 1px; }
  svg { max-width: 100%; height: auto; display: block; }
  ol, ul { margin: 0; padding-left: 24px; max-height: 40vh; overflow-y: auto; font-family: ui-monospace, monospace; font-size: 12px; }
  ul.legend { padding-left: 0; list-style: none; }
  ul.legend li { display: flex; align-items: center; gap: 8px; padding: 2px 0; font-size: 12px; }
  ul.legend .sw { width: 14px; height: 14px; border-radius: 3px; display: inline-block; }
  li:hover { background: #fff2; }
  #hover { position: fixed; top: 8px; right: 8px; background: #222; padding: 8px 12px; border-radius: 6px; font-family: ui-monospace, monospace; font-size: 13px; z-index: 10; }
  .view { display: none; }
  .view.active { display: block; }
</style>
</head>
<body>
<div class="tabs">
  <button data-tab="regions" class="active">Regions (grouping verify)</button>
  <button data-tab="paths">Paths (per-slug debug)</button>
</div>
<div id="hover">— hover a region —</div>

<div class="view active" data-view="regions">
  <div class="grid">
    <div class="panel"><h2>FRONT — by region</h2>${frontRegionsSvg}</div>
    <div class="panel"><h2>BACK — by region</h2>${backRegionsSvg}</div>
    <div class="panel">
      <h2>Front legend</h2>
      <ul class="legend">${PALETTE_LEGEND(frontRegions)}</ul>
      <h2 style="margin-top:16px">Back legend</h2>
      <ul class="legend">${PALETTE_LEGEND(backRegions)}</ul>
    </div>
  </div>
</div>

<div class="view" data-view="paths">
  <div class="grid">
    <div class="panel"><h2>FRONT — ${frontFlat.length} paths</h2>${frontDebug}</div>
    <div class="panel"><h2>BACK — ${backFlat.length} paths</h2>${backDebug}</div>
    <div class="panel">
      <h2>Front paths</h2>
      <ol start="0">${renderList(frontFlat)}</ol>
      <h2 style="margin-top:16px">Back paths</h2>
      <ol start="0">${renderList(backFlat)}</ol>
    </div>
  </div>
</div>

<script>
  const hover = document.getElementById('hover');
  document.querySelectorAll('path[data-label], g[data-region-id]').forEach((el) => {
    el.addEventListener('mouseenter', (e) => {
      const label = e.target.getAttribute('data-label') || e.target.getAttribute('data-region-id');
      if (label) hover.textContent = label;
    });
  });
  document.querySelectorAll('.tabs button').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tabs button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const target = btn.getAttribute('data-tab');
      document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.getAttribute('data-view') === target));
    });
  });
</script>
</body>
</html>
`;
  const debugHtmlPath = resolve(DEBUG_DIR, "musclemap-debug.html");
  writeFileSync(debugHtmlPath, debugHtml);
  console.log(`Wrote ${debugHtmlPath}`);
  console.log(``);
  console.log(`>>> Open file://${debugHtmlPath} directly in a browser.`);
  console.log(`    Default tab = REGIONS (one colour per muscle group, hover to read).`);
  console.log(`    Switch to PATHS for the slug-level identification view.`);
  console.log(`    NOTE: debug artifacts live OUTSIDE public/ so they never ship to prod.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
