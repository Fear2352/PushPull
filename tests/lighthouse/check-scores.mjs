#!/usr/bin/env node
// Enforce Lighthouse category thresholds post-run.
//
// The Lighthouse CLI computes category scores and writes them to its
// JSON report but does not enforce pass/fail thresholds on its own —
// that's the job of lighthouse-ci (lhci), which we're NOT using today.
// This script closes that gap: read each report, compare each category
// score against the configured thresholds JSON, exit non-zero if any
// page misses any threshold.
//
// Usage:
//   node tests/lighthouse/check-scores.mjs <report.json> [<report.json>...]
//   node tests/lighthouse/check-scores.mjs --thresholds=path/to/thresholds.json <report.json>...
//
// `--thresholds=` defaults to `tests/lighthouse/thresholds.json`
// (marketing / unauthenticated page cutoffs). The authed coverage
// target uses `tests/lighthouse/thresholds-authed.json` — authed pages
// are JS-heavier and score lower (Phase 15 / RT-10).
//
// The make target `lighthouse` runs Lighthouse for each page then calls
// this script with the generated reports. CI can call the same binary
// after downloading the artifacts.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const argv = process.argv.slice(2);
const reports = [];
let thresholdsPath = path.join(__dirname, 'thresholds.json');

for (const arg of argv) {
  if (arg.startsWith('--thresholds=')) {
    thresholdsPath = arg.slice('--thresholds='.length);
  } else {
    reports.push(arg);
  }
}

if (reports.length === 0) {
  console.error(
    'Usage: check-scores.mjs [--thresholds=<path>] <report.json> [<report.json>...]',
  );
  process.exit(2);
}

const thresholds = JSON.parse(fs.readFileSync(thresholdsPath, 'utf8'));
console.log(`Thresholds: ${path.relative(process.cwd(), thresholdsPath)}`);

let failed = 0;
let total = 0;

for (const file of reports) {
  const raw = fs.readFileSync(file, 'utf8');
  const data = JSON.parse(raw);
  const name = path.basename(file).replace(/\.report\.json$/, '');
  const url = data.finalDisplayedUrl ?? data.finalUrl ?? data.requestedUrl ?? '(unknown)';
  console.log(`\n=== ${name}`);
  console.log(`    ${url}`);
  for (const [key, threshold] of Object.entries(thresholds)) {
    total += 1;
    const cat = data.categories?.[key];
    if (!cat) {
      console.error(
        `    ${key.padEnd(16)}  FAIL — category "${key}" not present in report (broken Lighthouse run?)`,
      );
      failed += 1;
      continue;
    }
    const score = Math.round((cat.score ?? 0) * 100);
    const ok = score >= threshold;
    const status = ok ? 'PASS' : 'FAIL';
    console.log(
      `    ${key.padEnd(16)}  ${String(score).padStart(3)} / ${String(threshold).padStart(3)}  ${status}`,
    );
    if (!ok) failed += 1;
  }
}

console.log(
  `\n${total - failed}/${total} threshold(s) met across ${reports.length} page(s).`,
);

if (failed > 0) {
  console.error(`${failed} threshold miss(es) — fix before merging.`);
  process.exit(1);
}
