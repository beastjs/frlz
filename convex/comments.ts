// Comments: the conversation under a post. Replies are one level deep (replying to a
// reply attaches to its top-level parent). The post's author may pin one top-level
// comment and delete any; a comment's author may delete their own. Commenting, liking
// and reading need `canViewPost` on the post: an invisible post is NOT_FOUND to write
// and an empty page to read. Comments by authors blocked either way with the viewer, or
// muted by them, are left out when read (comments/view.ts), so a block never shows.
// Mentions are recorded like a post's. A new comment tells the post's author, the author
// of the comment it replies to, and everyone it mentions: one notification each, a
// mention over a comment (notifications/notify.ts#Recipients).
import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { commentCounter, commentRepliesKey, postCommentsKey } from "./comments/counters";
import { commentTextProblem } from "./comments/rules";
import type { CommentView } from "./comments/types";
import { hiddenAuthors, likeOf, requireVisibleComment, toCommentView } from "./comments/view";
import { deleteComment } from "./comments/write";
import { getCurrentUser, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { scheduleMessagePreview } from "./lib/messageLinkPreviews";
import { enforceRateLimit } from "./lib/rateLimits";
import { enforceSpamCheck, SPAM_WINDOW_MS } from "./lib/spam";
import { canViewPost } from "./lib/visibility";
import { requireVisibleTarget } from "./posts/access";
import { Recipients, notifyAll } from "./notifications/notify";
import { mentionedUsers } from "./posts/write";
import { profileForUser } from "./profiles/view";

const vSort = v.union(v.literal("top"), v.literal("new"));

/** An empty, finished page: a thread the caller may not see. */
const emptyPage = (cursor: string | null): PaginationResult<CommentView> => ({ page: [], isDone: true, continueCursor: cursor ?? "" });

/**
 * `rows` (comments on one post) as the viewer sees them, in the order given. Rows that
 * aren't shown are dropped, so a page can come back short.
 */
async function viewsOf(ctx: QueryCtx, rows: Doc<"comments">[], viewerId: Id<"users"> | null, postAuthorId: Id<"users">): Promise<CommentView[]> {
  const isHidden = hiddenAuthors(ctx, viewerId);
  const views = await Promise.all(rows.map((row) => toCommentView(ctx, row, viewerId, postAuthorId, isHidden)));
  return views.filter((view) => view !== null);
}

/**
 * Comments on a post (on its original, for a repost), or a reply when `parentId` is set:
 * a reply to a reply attaches to that reply's top-level comment. Text is trimmed, 1 to
 * 1,000 characters. Returns the new comment as you see it. NOT_FOUND when the post, or
 * the comment you reply to, is hidden from you; VALIDATION when that comment is on
 * another post.
 */
export const create = mutation({
  args: { postId: v.id("posts"), text: v.string(), parentId: v.optional(v.id("comments")) },
  handler: async (ctx, args): Promise<CommentView> => {
    const user = await requireUser(ctx);
    if ((await profileForUser(ctx, user._id)) === null) return fail("VALIDATION", "Choose a username first.");
    const post = await requireVisibleTarget(ctx, user._id, args.postId);
    const text = args.text.trim();
    const problem = commentTextProblem(text);
    if (problem !== null) return fail("VALIDATION", problem);

    let parentId: Id<"comments"> | undefined;
    let repliedTo: Id<"users"> | undefined;
    if (args.parentId !== undefined) {
      const { comment: target } = await requireVisibleComment(ctx, user._id, args.parentId);
      if (target.postId !== post._id) return fail("VALIDATION", "That comment is on another post.");
      parentId = target.parentId ?? target._id;
      repliedTo = target.authorId;
    }

    const now = Date.now();
    await enforceRateLimit(ctx, "commentCreate", user._id);
    const recent = ctx.db.query("comments").withIndex("by_author_and_created", (q) =>
      q.eq("authorId", user._id).gt("createdAt", now - SPAM_WINDOW_MS),
    );
    await enforceSpamCheck(text, recent, (comment) => comment.text);
    const commentId = await ctx.db.insert("comments", {
      postId: post._id,
      authorId: user._id,
      ...(parentId === undefined ? {} : { parentId }),
      text,
      pinned: false,
      likeCount: 0,
      createdAt: now,
    });
    await scheduleMessagePreview(ctx, { kind: "comment", messageId: commentId }, user._id, text);
    await commentCounter.inc(ctx, postCommentsKey(post._id));
    if (parentId !== undefined) await commentCounter.inc(ctx, commentRepliesKey(parentId));
    const recipients = new Recipients();
    for (const userId of await mentionedUsers(ctx, user._id, text)) {
      await ctx.db.insert("mentions", { userId, postId: post._id, commentId, authorId: user._id, createdAt: now });
      recipients.mentioned(userId);
    }
    recipients.commentedTo(post.authorId, false);
    if (repliedTo !== undefined) recipients.commentedTo(repliedTo, true);
    await notifyAll(ctx, recipients, { actorId: user._id, postId: post._id, commentId });
    const comment = (await ctx.db.get("comments", commentId))!;
    const view = await toCommentView(ctx, comment, user._id, post.authorId, hiddenAuthors(ctx, user._id));
    return view!;
  },
});

export const linkPreviewImage = internalQuery({
  args: { messageFromUrl: v.string() },
  returns: v.union(v.id("_storage"), v.null()),
  handler: async (ctx, { messageFromUrl }) => {
    const id = ctx.db.normalizeId("comments", messageFromUrl);
    const comment = id && await ctx.db.get("comments", id);
    if (!comment || comment.deletedAt !== undefined || !comment.linkPreview?.imageId) return null;
    const viewerId = (await getCurrentUser(ctx))?._id ?? null;
    const post = await ctx.db.get("posts", comment.postId);
    if (!post || !await canViewPost(ctx, viewerId, post)) return null;
    const hidden = hiddenAuthors(ctx, viewerId);
    if (comment.parentId) {
      const parent = await ctx.db.get("comments", comment.parentId);
      if (!parent || (parent.deletedAt === undefined && await hidden(parent.authorId))) return null;
    }
    const view = await toCommentView(ctx, comment, viewerId, post.authorId, hidden);
    return view ? comment.linkPreview.imageId : null;
  },
});

/**
 * A post's top-level comments: its pinned comment first (on the first page), then the
 * rest, by likes (`top`; newer first among equals) or newest first (`new`). A deleted
 * comment with replies shows as a placeholder; one without disappears. Empty when you
 * may not see the post. Public: signed out, nothing is `viewerLiked`. A page can come
 * back shorter than asked, even empty while more follow.
 */
export const list = query({
  args: { postId: v.id("posts"), sort: vSort, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<CommentView>> => {
    const viewer = await getCurrentUser(ctx);
    const viewerId = viewer?._id ?? null;
    const post = await ctx.db.get("posts", args.postId);
    if (post === null || !(await canViewPost(ctx, viewerId, post))) return emptyPage(args.paginationOpts.cursor);

    // At most one pinned comment per post: read it on its own, and leave it out of the pages.
    const pinned = await ctx.db
      .query("comments")
      .withIndex("by_post_and_pinned", (q) => q.eq("postId", post._id).eq("pinned", true))
      .first();
    const result =
      args.sort === "top"
        ? await ctx.db
            .query("comments")
            .withIndex("by_post_and_parent_and_likes", (q) => q.eq("postId", post._id).eq("parentId", undefined))
            .order("desc")
            .paginate(args.paginationOpts)
        : await ctx.db
            .query("comments")
            .withIndex("by_post_and_parent_and_created", (q) => q.eq("postId", post._id).eq("parentId", undefined))
            .order("desc")
            .paginate(args.paginationOpts);
    const rows = result.page.filter((row) => row._id !== pinned?._id);
    if (pinned !== null && args.paginationOpts.cursor === null) rows.unshift(pinned);
    return { ...result, page: await viewsOf(ctx, rows, viewerId, post.authorId) };
  },
});

/**
 * A top-level comment's replies, oldest first. Empty when you may not see the post, or
 * the comment itself is hidden from you (its author is blocked either way, or muted).
 * Public.
 */
export const replies = query({
  args: { commentId: v.id("comments"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<CommentView>> => {
    const viewer = await getCurrentUser(ctx);
    const viewerId = viewer?._id ?? null;
    const parent = await ctx.db.get("comments", args.commentId);
    if (parent === null) return emptyPage(args.paginationOpts.cursor);
    const post = await ctx.db.get("posts", parent.postId);
    if (post === null || !(await canViewPost(ctx, viewerId, post))) return emptyPage(args.paginationOpts.cursor);
    if (parent.deletedAt === undefined && (await hiddenAuthors(ctx, viewerId)(parent.authorId))) return emptyPage(args.paginationOpts.cursor);
    const result = await ctx.db
      .query("comments")
      .withIndex("by_parent", (q) => q.eq("parentId", parent._id))
      .paginate(args.paginationOpts);
    return { ...result, page: await viewsOf(ctx, result.page, viewerId, post.authorId) };
  },
});

/**
 * Deletes a comment: yours (even when its post is no longer shown to you), or any on your post. It leaves the thread (a top-level one
 * with replies stays as "Comment deleted"), the post's count goes down, a pinned one is
 * unpinned, and its mentions go. Deleting again changes nothing. FORBIDDEN on someone
 * else's comment you can see; NOT_FOUND on one you can't.
 */
export const remove = mutation({
  args: { commentId: v.id("comments") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const comment = await ctx.db.get("comments", args.commentId);
    if (comment === null) return fail("NOT_FOUND");
    const post = await ctx.db.get("posts", comment.postId);
    const isPostAuthor = post !== null && post.authorId === user._id;
    const isAuthor = comment.authorId === user._id;
    if (comment.deletedAt !== undefined) return isAuthor || isPostAuthor ? null : fail("NOT_FOUND");
    // You can always take back what you wrote (even once the post is hidden from you: that
    // reveals nothing), and the post's author can always clean up their thread, even a
    // comment by someone they blocked. Anyone else must be able to see it to be refused.
    if (!isAuthor && !isPostAuthor) {
      await requireVisibleComment(ctx, user._id, comment._id);
      return fail("FORBIDDEN");
    }

    await deleteComment(ctx, comment);
    return null;
  },
});

/**
 * The comment, for the post's author to pin or unpin: a live top-level comment on a post
 * they wrote. FORBIDDEN for anyone else who can see it, VALIDATION for a reply.
 */
async function requirePinnable(ctx: MutationCtx, userId: Id<"users">, commentId: Id<"comments">): Promise<Doc<"comments">> {
  const { comment, post } = await requireVisibleComment(ctx, userId, commentId);
  if (post.authorId !== userId) return fail("FORBIDDEN");
  if (comment.parentId !== undefined) return fail("VALIDATION", "Only a top-level comment can be pinned.");
  return comment;
}

/** Pins a comment to the top of your post's thread, unpinning the one pinned before. Pinning it again changes nothing. */
export const pin = mutation({
  args: { commentId: v.id("comments") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const comment = await requirePinnable(ctx, user._id, args.commentId);
    if (comment.pinned) return null;
    // One pinned per post; `take` stays bounded even if an earlier race left two.
    const current = await ctx.db
      .query("comments")
      .withIndex("by_post_and_pinned", (q) => q.eq("postId", comment.postId).eq("pinned", true))
      .take(10);
    for (const row of current) await ctx.db.patch("comments", row._id, { pinned: false });
    await ctx.db.patch("comments", comment._id, { pinned: true });
    return null;
  },
});

/** Unpins a comment on your post; harmless when it isn't pinned. */
export const unpin = mutation({
  args: { commentId: v.id("comments") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const comment = await requirePinnable(ctx, user._id, args.commentId);
    if (comment.pinned) await ctx.db.patch("comments", comment._id, { pinned: false });
    return null;
  },
});

/** Likes a comment; liking it again changes nothing. NOT_FOUND for a comment you may not see. */
export const like = mutation({
  args: { commentId: v.id("comments") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const { comment } = await requireVisibleComment(ctx, user._id, args.commentId);
    if ((await likeOf(ctx, comment._id, user._id)) !== null) return null;
    await ctx.db.insert("comment_likes", { commentId: comment._id, userId: user._id, createdAt: Date.now() });
    await ctx.db.patch("comments", comment._id, { likeCount: comment.likeCount + 1 });
    return null;
  },
});

/**
 * Takes your like off a comment, even one no longer shown to you (your own like is yours
 * to take back). Harmless when you hadn't liked it; NOT_FOUND then if you may not see it.
 */
export const unlike = mutation({
  args: { commentId: v.id("comments") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const comment = await ctx.db.get("comments", args.commentId);
    if (comment === null) return fail("NOT_FOUND");
    const row = await likeOf(ctx, comment._id, user._id);
    if (row === null) {
      await requireVisibleComment(ctx, user._id, comment._id);
      return null;
    }
    await ctx.db.delete("comment_likes", row._id);
    await ctx.db.patch("comments", comment._id, { likeCount: Math.max(0, comment.likeCount - 1) });
    return null;
  },
});
