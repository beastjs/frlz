// Reels: short upright or square public videos (reels/rules.ts). The `reels` table only
// finds candidates; every read asks the discovery rules again, so a row that is out of date
// never shows a post. Playback goes through posts.getVideoPlayback: nothing here carries a
// playback ID.
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { query } from "./_generated/server";
import { discoveryVisibility } from "./discovery/visibility";
import { getCurrentUser } from "./lib/auth";
import { authorAccessCache } from "./lib/visibility";
import { type PostView, vOriginalPostView } from "./posts/types";
import { toPostView } from "./posts/view";
import { reelOf } from "./reels/list";

/**
 * The reels the caller may see: fresh ones by rank, then the rest, newest first. None from
 * private accounts (the caller's own included), nor from anyone they blocked, who blocked
 * them, or whom they muted. A page can come back shorter than asked, even empty while more
 * follow. Public.
 */
export const feed = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vOriginalPostView),
  handler: async (ctx, { paginationOpts }) => {
    const result = await ctx.db.query("reels").withIndex("by_fresh_and_rank").order("desc").paginate(paginationOpts);
    const viewerId = (await getCurrentUser(ctx))?._id ?? null;
    const access = authorAccessCache(ctx, viewerId);
    const visibility = discoveryVisibility(ctx, viewerId);
    const views = await Promise.all(
      result.page.map(async (row) => {
        const post = await ctx.db.get("posts", row.postId);
        return post !== null && (await visibility.post(post)) ? await toPostView(ctx, post, viewerId, access) : null;
      }),
    );
    return { ...result, page: views.filter((view) => view !== null) };
  },
});

/** One reel, by the same rules as `feed`; null once it is no longer in Reels for the caller. Public. */
export const get = query({
  // requestId separates fresh subscriptions in the client cache. Only auth decides access.
  args: { postId: v.id("posts"), requestId: v.optional(v.number()) },
  returns: v.union(v.null(), vOriginalPostView),
  handler: async (ctx, { postId }): Promise<PostView | null> => {
    const [post, row] = await Promise.all([ctx.db.get("posts", postId), reelOf(ctx, postId)]);
    if (post === null || row === null) return null;
    const viewerId = (await getCurrentUser(ctx))?._id ?? null;
    return (await discoveryVisibility(ctx, viewerId).post(post)) ? await toPostView(ctx, post, viewerId) : null;
  },
});
