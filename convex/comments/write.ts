import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { deletePreviewImage } from "../lib/linkPreviews";
import { POST_MENTIONS_MAX } from "../posts/rules";
import { commentCounter, commentRepliesKey, postCommentsKey } from "./counters";

/** The shared soft delete for authors and staff. A deleted parent can still anchor its replies. */
export async function deleteComment(ctx: MutationCtx, comment: Doc<"comments">): Promise<void> {
  if (comment.deletedAt !== undefined) return;
  await deletePreviewImage(ctx, comment.linkPreview);
  await ctx.db.patch("comments", comment._id, { deletedAt: Date.now(), pinned: false, linkPreview: undefined });
  await commentCounter.dec(ctx, postCommentsKey(comment.postId));
  if (comment.parentId !== undefined) await commentCounter.dec(ctx, commentRepliesKey(comment.parentId));
  const mentions = await ctx.db.query("mentions").withIndex("by_comment", (q) =>
    q.eq("commentId", comment._id)).take(POST_MENTIONS_MAX);
  for (const mention of mentions) await ctx.db.delete("mentions", mention._id);
}
