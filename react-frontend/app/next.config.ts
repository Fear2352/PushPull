import type { NextConfig } from "next";
import bundleAnalyzer from "@next/bundle-analyzer";

// Reaudit 1 Phase 5.10: opt-in bundle analysis via `ANALYZE=true npm run build`.
// Writes HTML reports under `.next/analyze/` (client + server). Disabled by
// default so regular `next build` is unaffected.
const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

const nextConfig: NextConfig = {
  output: "standalone",
  devIndicators: false,
  allowedDevOrigins: ["push-pull.dev", "www.push-pull.dev", "api.push-pull.dev"],
};

export default withBundleAnalyzer(nextConfig);
