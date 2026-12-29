// Push-Pull Lighthouse runtime config.
//
// The canonical Lighthouse CLI does NOT enforce category score thresholds
// on its own — it computes scores and writes reports. Pass/fail assertion
// is layered on top by tests/lighthouse/check-scores.mjs, which consumes
// the JSON reports this config generates and exits non-zero on threshold
// miss (see tests/lighthouse/thresholds.json for the cutoffs).
//
// This config tunes Lighthouse for a desktop workstation visitor (the
// primary target audience for Push-Pull.dev): form factor desktop,
// screen 1350x940 at DPR 1, minimal throttling. If the test matrix ever
// needs a mobile profile, add a sibling config (lighthouse.mobile.js)
// rather than branching this one.
//
// Plan reference: documentation/plans/infrastructure/testing_implementation.md § Phase 10 / 10.1.

module.exports = {
  extends: 'lighthouse:default',
  settings: {
    onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
    formFactor: 'desktop',
    screenEmulation: {
      mobile: false,
      width: 1350,
      height: 940,
      deviceScaleFactor: 1,
      disabled: false,
    },
    throttling: {
      rttMs: 40,
      throughputKbps: 10 * 1024,
      cpuSlowdownMultiplier: 1,
      requestLatencyMs: 0,
      downloadThroughputKbps: 0,
      uploadThroughputKbps: 0,
    },
    // Skip audits that are noisy on a self-signed dev cert or that need
    // production-only signals (BF cache, HTTP/2 push, etc. don't exist in
    // the dev nginx config). These are informational omissions, not
    // silencing — every real category score still contributes.
    skipAudits: [
      'uses-http2',
      'bf-cache',
      'is-crawlable',
    ],
  },
};
