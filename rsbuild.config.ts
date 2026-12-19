import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type RsbuildPlugin } from "@rsbuild/core";
import { pluginTailwindcss } from "@rsbuild/plugin-tailwindcss";
import { beastOctane } from "beast-tsrx/rsbuild";
import { beastDevtools } from "@beastjs/devtools/rsbuild";
import { beastPageBuilder } from "@beastjs/page-builder/rsbuild";

const cacheBuildAssets: RsbuildPlugin = {
  name: "cache-build-assets",
  setup(api) {
    api.onAfterBuild(({ environments, stats }) => {
      if (stats?.hasErrors()) return;
      const { distPath } = environments.web;
      const files = readdirSync(join(distPath, "static"), { encoding: "utf8", recursive: true })
        .filter((name) => /\.[a-f0-9]{10}\.[a-z0-9]+$/i.test(name))
        .map((name) => ({ name, size: statSync(join(distPath, "static", name)).size }));
      // Exact paths keep SPA fallback HTML revalidatable. Reserve a rule for production CSP
      // and use the cache budget on the largest assets if the build exceeds Cloudflare's limit.
      const headers = files.sort((a, b) => b.size - a.size || a.name.localeCompare(b.name)).slice(0, 99)
        .map(({ name }) => `/static/${name.replaceAll("\\", "/")}\n  Cache-Control: public, max-age=31536000, immutable\n`);
      writeFileSync(join(distPath, "_headers"), headers.join("\n"));
    });
  },
};

export default defineConfig({
  source: { entry: { index: "./src/main.ts" } },
  // On-demand compilation can reload the dev page on the first interaction with a lazy route or dialog.
  dev: { lazyCompilation: false },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  html: {
    template: "./index.html",
    templateParameters: {
      siteOrigin: new URL(process.env.PUBLIC_SITE_ORIGIN || "https://supercrush.phtn458.workers.dev").origin,
      shareTitle: "Super Crush | Share Photos, Videos and Live Streams",
      shareDescription: "Share photos and videos, follow your favorite creators, and join the live chat on Super Crush. Go live yourself or catch up on replays.",
      shareImageAlt: "Super Crush in white lettering on a blue starburst with chat, heart, lightning and play stickers.",
      themeScript: readFileSync(new URL("./src/theme-init.js", import.meta.url), "utf8").trim(),
    },
  },
  performance: {
    preconnect: process.env.PUBLIC_CONVEX_URL ? [process.env.PUBLIC_CONVEX_URL] : [],
  },
  plugins: [pluginTailwindcss(), ...beastOctane({ octane: { profile: process.env.NODE_ENV !== "production" } }), beastDevtools(), beastPageBuilder(), cacheBuildAssets],
});
