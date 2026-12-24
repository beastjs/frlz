// GET /share/<postId>: a public post's share card. The site's Worker is its only caller
// (scripts/workers/post-share.mjs serves it at /p/<postId>/card.jpg, with the standard card
// when this says no). Never cached here: each request checks the post is still public.
import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";

export const SHARE_CARD_PATH_PREFIX = "/share/";
const NO_STORE = { "Cache-Control": "no-store" };

export const serveShareCard = httpAction(async (ctx, request) => {
  const postId = new URL(request.url).pathname.slice(SHARE_CARD_PATH_PREFIX.length);
  // Before the limit, so made-up and restricted posts can't use it up.
  if ((await ctx.runQuery(internal.posts.share.card, { postId })) === null) {
    return new Response("Not found", { status: 404, headers: NO_STORE });
  }
  if (!(await ctx.runMutation(internal.lib.rateLimits.takeShareCardSlot, { postId }))) {
    return new Response("Too many requests", { status: 429, headers: NO_STORE });
  }
  const image: ArrayBuffer | null = await ctx.runAction(internal.posts.shareCardRender.render, { postId });
  if (image === null) return new Response("Not found", { status: 404, headers: NO_STORE });
  return new Response(image, { headers: { ...NO_STORE, "Content-Type": "image/jpeg" } });
});
