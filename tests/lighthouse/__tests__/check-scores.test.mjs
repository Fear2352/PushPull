// Regression test for tests/lighthouse/check-scores.mjs — closes RT-15.
//
// Prior behaviour: a Lighthouse report with no categories produced "n/a"
// for every threshold and the script exited 0. That made a broken
// Lighthouse run indistinguishable from a healthy one. This test pins
// two invariants:
//
//   1. A report missing categories MUST exit 1 (one "FAIL — category not
//      present" per configured threshold).
//   2. A report with all categories meeting the configured thresholds
//      MUST exit 0.
//
// Run directly: `node --test tests/lighthouse/__tests__/check-scores.test.mjs`
// Via make:     `make test-lighthouse-script`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(__dirname, '..', 'check-scores.mjs');
const ALL_GREEN = path.join(__dirname, 'fixtures', 'all-green.report.json');
const MISSING = path.join(__dirname, 'fixtures', 'missing-categories.report.json');
const AUTHED_THRESHOLDS = path.join(__dirname, '..', 'thresholds-authed.json');

function runScore(...args) {
  return spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' });
}

test('exit 0 when every category meets thresholds', () => {
  const result = runScore(ALL_GREEN);
  assert.equal(
    result.status,
    0,
    `expected exit 0 for all-green fixture; got ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
});

test('exit 1 when categories object is empty (broken Lighthouse run)', () => {
  const result = runScore(MISSING);
  assert.equal(
    result.status,
    1,
    `expected exit 1 for missing-categories fixture; got ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  assert.match(
    result.stderr,
    /FAIL — category "performance" not present/,
    'expected FAIL message for missing performance category',
  );
});

test('--thresholds=<path> overrides the default thresholds file', () => {
  const result = runScore(`--thresholds=${AUTHED_THRESHOLDS}`, ALL_GREEN);
  assert.equal(
    result.status,
    0,
    `expected exit 0 when --thresholds points at authed thresholds\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  assert.match(
    result.stdout,
    /thresholds-authed\.json/,
    'expected stdout to advertise the custom thresholds path',
  );
});
