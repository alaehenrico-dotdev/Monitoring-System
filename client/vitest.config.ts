import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Logic tests (*.test.ts) run in plain Node; starting a simulated browser for each file took far
// longer than the tests themselves. These few use the DOM, storage or React hooks, so they run
// with the component tests. A new one that needs the browser fails with "document is not
// defined" (or window, localStorage...): add it here.
const LOGIC_TESTS_NEEDING_A_BROWSER = [
  "src/api/{http.activity,http.readRetry,products,serverHealth}.test.ts",
  "src/hooks/*.test.ts",
  "src/pwa.test.ts",
  "src/utils/{activity,aiChat,pushNotifications,sessionHistory,unsavedWork}.test.ts",
];

export default defineConfig({
  plugins: [react()],
  // vite.config.ts injects this from package.json at build time, so any
  // component rendering the app version (Sidebar's footer) throws a
  // ReferenceError under test unless the same define exists here. Hardcoded
  // rather than read from package.json: tests must not assert on, or break
  // with, the real version number.
  define: { __APP_VERSION__: JSON.stringify("0.0.0-test") },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "logic",
          environment: "node",
          setupFiles: ["./vitest.locale.ts"],
          include: ["src/**/*.test.ts"],
          exclude: LOGIC_TESTS_NEEDING_A_BROWSER,
        },
      },
      {
        extends: true,
        test: {
          name: "browser",
          environment: "jsdom",
          setupFiles: ["./vitest.locale.ts", "./vitest.setup.ts"],
          include: ["src/**/*.test.tsx", ...LOGIC_TESTS_NEEDING_A_BROWSER],
        },
      },
    ],
    // The Manual Count page tests render a ~1,700-line page with hundreds of
    // cells; run in parallel with the rest of the suite they can pass 5s
    // (the default) on a busy machine without anything being wrong.
    testTimeout: 20_000,
  },
});
