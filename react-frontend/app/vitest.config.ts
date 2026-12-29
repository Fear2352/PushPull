import { defineConfig } from "vitest/config";
import path from "node:path";

// Vitest configuration for unit tests.
//
// - `environment: "happy-dom"` so React component tests have a DOM.
//   Non-component tests (API modules, queryClient, pure logic) work fine
//   in happy-dom since it provides the globals they need. We use happy-dom
//   instead of jsdom because jsdom@29 fails under vitest@4's forks pool
//   with `ERR_REQUIRE_ASYNC_MODULE` (jsdom transitively requires an
//   ESM-only `css-color` module via require()).
// - Tests live under `__tests__/` and use the `.test.ts(x)` suffix.
// - `setup.ts` is excluded from `include` — it is a setup file, not a
//   test file — but listed in `setupFiles` so it runs before each test.
// - The `@/` alias mirrors the Next.js `tsconfig.json` paths so imports
//   resolve identically in tests and in the app build.
export default defineConfig({
  test: {
    environment: "happy-dom",
    include: ["__tests__/**/*.test.ts", "__tests__/**/*.test.tsx"],
    globals: false,
    setupFiles: ["__tests__/setup.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
});
