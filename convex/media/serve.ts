// GET /img/<assetId>: the stable address of an uploaded image. Each authorized request
// redirects to a short-lived R2 URL, so links in cached query results
// never expire. Avatars and covers are public, so this route has no auth. A post's
// images need `?t=<token>`, which only viewers allowed to see the post are given
// (media/tokens.ts); `media.servableImage` decides.
import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";
import type { ServableImage } from "../media";
import { r2Configured, signImageRead } from "./r2";

export const IMAGE_PATH_PREFIX = "/img/";

/**
 * Browsers (and, for public images, CDNs) may reuse a redirect for 5 minutes; the R2 URL
 * lasts an hour. A post image's redirect stays out of shared caches, and an "Only you"
 * post's out of every cache, so access is checked each time.
 */
const REDIRECT_CACHE_CONTROL = { public: "public, max-age=300", private: "private, max-age=300", none: "no-store" } as const;
const SIGNING_WINDOW_MS = 15 * 60_000;
const NO_STORE = { "Cache-Control": "no-store" };

export const serveImage = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const assetId = url.pathname.slice(IMAGE_PATH_PREFIX.length);
  if (assetId === "" || assetId.includes("/")) return new Response("Not found", { status: 404, headers: NO_STORE });
  const token = url.searchParams.get("t");
  const viewer = url.searchParams.get("v");
  const share = url.searchParams.get("share") === "1";
  const image: ServableImage | null = await ctx.runQuery(internal.media.servableImage, { assetId, token, viewer, share });
  if (image === null) return new Response("Not found", { status: 404, headers: NO_STORE });
  if (!r2Configured()) return new Response("Image storage is not configured", { status: 503, headers: NO_STORE });
  // Keep the R2 cache key steady even if the redirect itself needs revalidation.
  const signingDate = new Date(Math.floor(Date.now() / SIGNING_WINDOW_MS) * SIGNING_WINDOW_MS);
  return new Response(null, {
    status: 302,
    headers: { Location: await signImageRead(image.key, signingDate), "Cache-Control": share ? "no-store" : REDIRECT_CACHE_CONTROL[image.cache] },
  });
});
