// GET /img/<assetId>: the stable address of an uploaded image. Each request signs a
// fresh, short-lived R2 URL and redirects to it, so links in cached query results
// never expire. Avatars and covers are public, so this route has no auth; access to
// private post images is decided in Task 9.
import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";
import { r2Configured, signImageRead } from "./r2";

export const IMAGE_PATH_PREFIX = "/img/";

/** Browsers and CDNs may reuse a redirect for 5 minutes; the R2 URL lasts an hour. */
const REDIRECT_CACHE_CONTROL = "public, max-age=300";

export const serveImage = httpAction(async (ctx, request) => {
  const assetId = new URL(request.url).pathname.slice(IMAGE_PATH_PREFIX.length);
  if (assetId === "" || assetId.includes("/")) return new Response("Not found", { status: 404 });
  const key: string | null = await ctx.runQuery(internal.media.servableImage, { assetId });
  if (key === null) return new Response("Not found", { status: 404 });
  if (!r2Configured()) return new Response("Image storage is not configured", { status: 503 });
  return new Response(null, {
    status: 302,
    headers: { Location: await signImageRead(key), "Cache-Control": REDIRECT_CACHE_CONTROL },
  });
});
