import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "convex",
          // Convex functions run in a V8 isolate; edge-runtime mirrors that.
          environment: "edge-runtime",
          // Inlining lets convex-test discover `convex/` itself (no modules glob needed).
          server: { deps: { inline: ["convex-test"] } },
          include: ["convex/**/*.test.ts"],
        },
      },
      {
        resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
        test: {
          // Frontend modules and server handlers that don't need a DOM.
          name: "src",
          environment: "node",
          include: ["src/**/*.vitest.ts"],
        },
      },
    ],
  },
});
