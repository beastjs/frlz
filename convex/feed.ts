// The Following feed: Home. Posts reach it by fan-out on write (feed/fanout.ts); this
// reads the caller's rows newest first and asks the visibility rules about every one,
// so a row never shows what its post's audience, a block, a deletion or an unfollow
// has since ruled out.
import { paginationOptsValidator, type PaginationResult } from "convex/server";
import type { Id } from "./_generated/dataModel";
import { query } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { authorAccessCache, canViewPostWith, isMuted } from "./lib/visibility";
import type { PostView } from "./posts/types";
import { toPostView } from "./posts/view";

/**
 * Your Following feed, newest first: your own posts and those of accounts you follow,
 * reposts included, each only while you may see it (lib/visibility.ts), and none from
 * accounts you muted (nor reposts of their posts) or stopped following. A repost whose
 * original you may no longer see shows as unavailable (`repostOf: null`). A page can come back shorter than asked, even empty while more
 * follow, when it holds posts you may no longer see.
 */
export const following = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<PostView>> => {
    const user = await requireUser(ctx);
    const viewerId = user._id;
    const result = await ctx.db
      .query("feed_items")
      .withIndex("by_user_and_created", (q) => q.eq("userId", viewerId))
      .order("desc")
      .paginate(args.paginationOpts);

    // One access and one mute lookup per author per page, however many posts they have on it.
    const access = authorAccessCache(ctx, viewerId);
    const muted = new Map<Id<"users">, Promise<boolean>>();
    const isMutedAuthor = (authorId: Id<"users">) => {
      let answer = muted.get(authorId);
      if (answer === undefined) {
        answer = authorId === viewerId ? Promise.resolve(false) : isMuted(ctx, viewerId, authorId);
        muted.set(authorId, answer);
      }
      return answer;
    };

    const views = await Promise.all(
      result.page.map(async (item): Promise<PostView | null> => {
        const [post, authorAccess, isHidden] = await Promise.all([
          ctx.db.get("posts", item.postId),
          access(item.authorId),
          isMutedAuthor(item.authorId),
        ]);
        if (post === null || isHidden || post.authorId !== item.authorId) return null;
        // An unfollowed account's posts leave at once, public ones too, before the
        // cleanup job (feed/fanout.ts#removeAuthorItems) clears the rows.
        if (post.authorId !== viewerId && !authorAccess.follows) return null;
        if (!canViewPostWith(authorAccess, viewerId, post)) return null;
        // A repost of a muted account's post is that account's post too.
        if (post.repostOfId !== undefined) {
          const original = await ctx.db.get("posts", post.repostOfId);
          if (original !== null && (await isMutedAuthor(original.authorId))) return null;
        }
        // The same per-author cache checks a repost's original.
        return await toPostView(ctx, post, viewerId, access);
      }),
    );
    return { ...result, page: views.filter((view) => view !== null) };
  },
});
