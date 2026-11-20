import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Convex functions run in a V8 isolate; edge-runtime mirrors that.
    environment: "edge-runtime",
    // Inlining lets convex-test discover `convex/` itself (no modules glob needed).
    server: { deps: { inline: ["convex-test"] } },
    include: ["convex/**/*.test.ts", "src/**/*.vitest.ts"],
  },
});
