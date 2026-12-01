// Reposts (S11): sharing someone's public post with your followers. A repost is a
// `posts` row with `repostOfId`: no text or media, `public` and `published`, fanned out
// like any post, and never counted in post counts or parsed for hashtags and mentions.
// One per user per post; reposting a repost reposts its original. Its PostView carries
// the original (`repostOf`), or null ("Post unavailable") once the original may no
// longer be shown, for whatever reason.
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation } from "./_generated/server";
import { enqueueFanOut } from "./feed/pool";
import { requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { enforceRateLimit } from "./lib/rateLimits";
import { canViewPost } from "./lib/visibility";
import { notify } from "./notifications/notify";
import { requireVisibleTarget } from "./posts/access";
import { profileForUser } from "./profiles/view";
import { repostCounter, repostsKey } from "./reposts/counters";
import { repostOf } from "./reposts/read";
import { deleteRepost } from "./reposts/write";

/**
 * Reposts a post (its original, for a repost) to your followers, and returns the repost.
 * Already reposted: returns that one and changes nothing. Only a public post on a public
 * account can be reposted (FORBIDDEN otherwise); your own is fine. NOT_FOUND for a post
 * you may not see. The original's author is told (`repost`, once a week at most).
 */
export const create = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, args): Promise<Id<"posts">> => {
    const user = await requireUser(ctx);
    if ((await profileForUser(ctx, user._id)) === null) return fail("VALIDATION", "Choose a username first.");
    const original = await requireVisibleTarget(ctx, user._id, args.postId);
    if (original.visibility !== "public" || original.status !== "published") return fail("FORBIDDEN", "Only public posts can be reposted.");
    // A public post on a private account is for that account's followers.
    const authorProfile = await profileForUser(ctx, original.authorId);
    if (authorProfile === null || authorProfile.isPrivate) return fail("FORBIDDEN", "Only public posts can be reposted.");

    const existing = await repostOf(ctx, user._id, original._id);
    if (existing !== null) return existing._id;
    await enforceRateLimit(ctx, "postCreate", user._id);
    const repostId = await ctx.db.insert("posts", {
      authorId: user._id,
      type: original.type,
      visibility: "public",
      status: "published",
      repostOfId: original._id,
      createdAt: Date.now(),
    });
    await repostCounter.inc(ctx, repostsKey(original._id));
    await enqueueFanOut(ctx, repostId);
    await notify(ctx, { userId: original.authorId, type: "repost", actorId: user._id, postId: original._id });
    return repostId;
  },
});

/**
 * Undoes your repost of a post (pass the original, or the repost itself); it leaves
 * every feed. Harmless when you haven't reposted it, and works even when the original
 * is no longer shown to you. NOT_FOUND for a post you may not see that you never reposted.
 */
export const remove = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const post = await ctx.db.get("posts", args.postId);
    if (post === null) return fail("NOT_FOUND");
    const own = await repostOf(ctx, user._id, post.repostOfId ?? post._id);
    if (own !== null) {
      await deleteRepost(ctx, own);
      return null;
    }
    if (!(await canViewPost(ctx, user._id, post))) return fail("NOT_FOUND");
    return null;
  },
});
