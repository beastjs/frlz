// Bookmarks: posts you saved for later, newest saved first. Saving needs `canViewPost`
// (NOT_FOUND otherwise, so a block or a private post never shows). A bookmark is never
// a permission: the list asks the visibility rules again on every read, so a post that
// was deleted, removed or narrowed, or whose author blocked you, drops out. Muted
// authors stay: you saved the post on purpose.
import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { bookmarkOf } from "./bookmarks/read";
import { requireSignedIn, requireUser } from "./lib/auth";
import { authorAccessCache, canViewPostWith, isSharedWith } from "./lib/visibility";
import { requireVisibleTarget } from "./posts/access";
import type { PostView } from "./posts/types";
import { toPostView } from "./posts/view";

/** Saves a post. Saving it again changes nothing (it keeps its place). NOT_FOUND for a post you may not see. */
export const add = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const post = await requireVisibleTarget(ctx, user._id, args.postId);
    if ((await bookmarkOf(ctx, user._id, post._id)) !== null) return null;
    await ctx.db.insert("bookmarks", { userId: user._id, postId: post._id, createdAt: Date.now() });
    return null;
  },
});

/** Un-saves a post; harmless when it isn't saved. NOT_FOUND for a post you may not see. */
export const remove = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const post = await requireVisibleTarget(ctx, user._id, args.postId);
    const row = await bookmarkOf(ctx, user._id, post._id);
    if (row !== null) await ctx.db.delete("bookmarks", row._id);
    return null;
  },
});

/**
 * Your saved posts, newest saved first, each only while you may see it. A page can come
 * back shorter than asked, even empty while more follow, when it holds posts you may no
 * longer see.
 */
export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<PostView>> => {
    const user = await requireSignedIn(ctx);
    const viewerId = user._id;
    const result = await ctx.db
      .query("bookmarks")
      .withIndex("by_user_and_created", (q) => q.eq("userId", viewerId))
      .order("desc")
      .paginate(args.paginationOpts);
    // One access computation per author per page, however many of their posts are on it.
    const access = authorAccessCache(ctx, viewerId);
    const views = await Promise.all(
      result.page.map(async (bookmark): Promise<PostView | null> => {
        const post = await ctx.db.get("posts", bookmark.postId);
        if (post === null) return null;
        if (!canViewPostWith(await access(post.authorId), viewerId, post) && !(await isSharedWith(ctx, viewerId, post))) return null;
        return await toPostView(ctx, post, viewerId);
      }),
    );
    return { ...result, page: views.filter((view) => view !== null) };
  },
});
