// GET /share/<postId>: a public post's share card. The site's Worker is its only caller
// (scripts/workers/post-share.mjs serves it at /p/<postId>/card.jpg, with the standard card
// when this says no). Usually the stored card (shareCardStore.ts); each request checks the post
// is still public, so nothing in between may cache it.
import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";

export const SHARE_CARD_PATH_PREFIX = "/share/";
const NO_STORE = { "Cache-Control": "no-store" };
const JPEG = { ...NO_STORE, "Content-Type": "image/jpeg" };

export const serveShareCard = httpAction(async (ctx, request) => {
  const current = await ctx.runQuery(internal.posts.share.card, { postId: new URL(request.url).pathname.slice(SHARE_CARD_PATH_PREFIX.length) });
  if (current === null) return new Response("Not found", { status: 404, headers: NO_STORE });
  const { postId, imageId } = current;
  const stored = imageId === null ? null : await ctx.storage.get(imageId);
  if (stored !== null) return new Response(stored, { headers: JPEG });
  // Only drawing is limited, so made-up and restricted posts can't use the limit up.
  if (!(await ctx.runMutation(internal.lib.rateLimits.takeShareCardSlot, { postId }))) {
    return new Response("Too many requests", { status: 429, headers: NO_STORE });
  }
  const image: ArrayBuffer | null = await ctx.runAction(internal.posts.shareCardRender.render, { postId });
  if (image === null) return new Response("Not found", { status: 404, headers: NO_STORE });
  return new Response(image, { headers: JPEG });
});
