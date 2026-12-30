import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { commentCounter, commentRepliesKey, postCommentsKey } from "../comments/counters";
import { deleteComment } from "../comments/write";
import { followCounter, followersKey, followingKey } from "../graph/counters";
import { removeFollow } from "../graph/follows";
import { deletePreviewImage } from "../lib/linkPreviews";
import { resetTokenLimit } from "../lib/rateLimits";
import { queueChatImageDeletion } from "../media/r2";
import { postCounter, postsKey } from "../posts/counters";
import { deleteShareCard } from "../posts/shareCardStore";
import { syncHashtags } from "../posts/write";
import { REACTION_TYPES, reactionCounter, reactionTotalKey, reactionTypeKey } from "../reactions/counters";
import { repostCounter, repostsKey } from "../reposts/counters";

export const DELETION_BATCH = 40;

/** True when this index range may need another batch. */
export async function drainRows<Table extends TableNames>(
  ctx: MutationCtx,
  table: Table,
  query: { take(n: number): Promise<Doc<Table>[]> },
  beforeDelete?: (row: Doc<Table>) => Promise<void>,
): Promise<boolean> {
  const rows = await query.take(DELETION_BATCH);
  for (const row of rows) {
    if (beforeDelete) await beforeDelete(row);
    await ctx.db.delete(table, row._id);
  }
  return rows.length === DELETION_BATCH;
}

export async function purgeComment(ctx: MutationCtx, comment: Doc<"comments">, keepReplies: boolean): Promise<void> {
  const id = comment._id;
  if (keepReplies) {
    // Replies on someone else's post belong to their authors. Move them to the thread root.
    const replies = await ctx.db.query("comments").withIndex("by_parent", (q) => q.eq("parentId", id)).take(DELETION_BATCH);
    for (const reply of replies) await ctx.db.patch("comments", reply._id, { parentId: undefined });
    if (replies.length === DELETION_BATCH) return;
  }
  if (await drainRows(ctx, "comment_likes", ctx.db.query("comment_likes").withIndex("by_comment_and_user", (q) => q.eq("commentId", id)))) return;
  if (await drainRows(ctx, "mentions", ctx.db.query("mentions").withIndex("by_comment", (q) => q.eq("commentId", id)))) return;
  if (await drainRows(ctx, "notifications", ctx.db.query("notifications").withIndex("by_comment", (q) => q.eq("commentId", id)))) return;
  if (keepReplies) await deleteComment(ctx, comment);
  else await deletePreviewImage(ctx, comment.linkPreview);
  await commentCounter.reset(ctx, commentRepliesKey(id));
  await ctx.db.delete("comments", id);
}

export async function purgePost(ctx: MutationCtx, post: Doc<"posts">): Promise<void> {
  const id = post._id;
  const repost = await ctx.db.query("posts").withIndex("by_repost_of", (q) => q.eq("repostOfId", id)).first();
  if (repost !== null) {
    await purgePost(ctx, repost);
    return;
  }
  const comment = await ctx.db.query("comments").withIndex("by_post_and_parent_and_created", (q) => q.eq("postId", id)).first();
  if (comment !== null) {
    await purgeComment(ctx, comment, false);
    return;
  }
  if (await drainRows(ctx, "feed_items", ctx.db.query("feed_items").withIndex("by_post", (q) => q.eq("postId", id)))) return;
  if (await drainRows(ctx, "reactions", ctx.db.query("reactions").withIndex("by_post_and_user", (q) => q.eq("postId", id)))) return;
  if (await drainRows(ctx, "bookmarks", ctx.db.query("bookmarks").withIndex("by_post", (q) => q.eq("postId", id)))) return;
  if (await drainRows(ctx, "post_shares", ctx.db.query("post_shares").withIndex("by_post_and_user", (q) => q.eq("postId", id)))) return;
  if (await drainRows(ctx, "post_media", ctx.db.query("post_media").withIndex("by_post", (q) => q.eq("postId", id)))) return;
  if (await drainRows(ctx, "mentions", ctx.db.query("mentions").withIndex("by_post_and_comment", (q) => q.eq("postId", id)))) return;
  if (await drainRows(ctx, "notifications", ctx.db.query("notifications").withIndex("by_post", (q) => q.eq("postId", id)))) return;
  if (await drainRows(ctx, "post_scores", ctx.db.query("post_scores").withIndex("by_post", (q) => q.eq("postId", id)))) return;
  if (await drainRows(ctx, "reels", ctx.db.query("reels").withIndex("by_post", (q) => q.eq("postId", id)))) return;
  await syncHashtags(ctx, post, "");
  await commentCounter.reset(ctx, postCommentsKey(id));
  await reactionCounter.reset(ctx, reactionTotalKey(id));
  for (const type of REACTION_TYPES) await reactionCounter.reset(ctx, reactionTypeKey(id, type));
  await repostCounter.reset(ctx, repostsKey(id));
  if (post.repostOfId !== undefined && post.status !== "removed" && await ctx.db.get("posts", post.repostOfId) !== null) {
    await repostCounter.dec(ctx, repostsKey(post.repostOfId));
  }
  await deletePreviewImage(ctx, post.linkPreview);
  await deleteShareCard(ctx, id);
  await ctx.db.delete("posts", id);
}

/** Both directions of a follow, with the same counters and cleanup as an unfollow. */
async function purgeFollows(ctx: MutationCtx, userId: Id<"users">): Promise<boolean> {
  const outgoing = await ctx.db.query("follows").withIndex("by_follower", (q) => q.eq("followerId", userId)).take(DELETION_BATCH);
  const incoming = await ctx.db.query("follows").withIndex("by_following", (q) => q.eq("followingId", userId)).take(DELETION_BATCH);
  for (const follow of [...outgoing, ...incoming]) await removeFollow(ctx, follow.followerId, follow.followingId);
  return outgoing.length === DELETION_BATCH || incoming.length === DELETION_BATCH;
}

async function purgeConversation(ctx: MutationCtx, userId: Id<"users">): Promise<boolean> {
  const member = await ctx.db.query("conversation_members")
    .withIndex("by_userId_and_conversationId", (q) => q.eq("userId", userId)).first();
  if (member === null) return false;
  const id = member.conversationId;
  if (await drainRows(ctx, "messages", ctx.db.query("messages").withIndex("by_conversationId", (q) => q.eq("conversationId", id)), async (message) => {
    await deletePreviewImage(ctx, message.linkPreview);
    for (const file of message.attachments ?? []) {
      if ("r2Key" in file) await queueChatImageDeletion(ctx, file.r2Key);
      else await ctx.storage.delete(file.storageId);
    }
  })) return true;
  await drainRows(ctx, "conversation_members", ctx.db.query("conversation_members").withIndex("by_conversationId", (q) => q.eq("conversationId", id)));
  if (await ctx.db.get("conversations", id) !== null) await ctx.db.delete("conversations", id);
  return true;
}

/** Remove the user from content and relationships that can belong to another account. */
export async function purgeAccountRows(ctx: MutationCtx, id: Id<"users">): Promise<boolean> {
  if (await drainRows(ctx, "api_tokens", ctx.db.query("api_tokens").withIndex("by_ownerId", q => q.eq("ownerId", id)),
    row => resetTokenLimit(ctx, row._id))) return true;
  if (await purgeConversation(ctx, id)) return true;
  if (await purgeFollows(ctx, id)) return true;
  if (await drainRows(ctx, "reactions", ctx.db.query("reactions").withIndex("by_user", (q) => q.eq("userId", id)), async (row) => {
    if (await ctx.db.get("posts", row.postId) === null) return;
    await reactionCounter.dec(ctx, reactionTotalKey(row.postId));
    await reactionCounter.dec(ctx, reactionTypeKey(row.postId, row.type));
  })) return true;
  if (await drainRows(ctx, "comment_likes", ctx.db.query("comment_likes").withIndex("by_user", (q) => q.eq("userId", id)), async (row) => {
    const comment = await ctx.db.get("comments", row.commentId);
    if (comment !== null) await ctx.db.patch("comments", comment._id, { likeCount: Math.max(0, comment.likeCount - 1) });
  })) return true;
  return (
    await drainRows(ctx, "follow_requests", ctx.db.query("follow_requests").withIndex("by_pair", (q) => q.eq("fromId", id)))
    || await drainRows(ctx, "follow_requests", ctx.db.query("follow_requests").withIndex("by_to", (q) => q.eq("toId", id)))
    || await drainRows(ctx, "blocks", ctx.db.query("blocks").withIndex("by_blocker", (q) => q.eq("blockerId", id)))
    || await drainRows(ctx, "blocks", ctx.db.query("blocks").withIndex("by_blocked", (q) => q.eq("blockedId", id)))
    || await drainRows(ctx, "muted_users", ctx.db.query("muted_users").withIndex("by_muter", (q) => q.eq("muterId", id)))
    || await drainRows(ctx, "muted_users", ctx.db.query("muted_users").withIndex("by_muted", (q) => q.eq("mutedId", id)))
    || await drainRows(ctx, "bookmarks", ctx.db.query("bookmarks").withIndex("by_user_and_created", (q) => q.eq("userId", id)))
    || await drainRows(ctx, "post_shares", ctx.db.query("post_shares").withIndex("by_owner_and_user", (q) => q.eq("ownerId", id)))
    || await drainRows(ctx, "post_shares", ctx.db.query("post_shares").withIndex("by_user", (q) => q.eq("userId", id)))
    || await drainRows(ctx, "feed_items", ctx.db.query("feed_items").withIndex("by_user_and_created", (q) => q.eq("userId", id)))
    || await drainRows(ctx, "feed_items", ctx.db.query("feed_items").withIndex("by_author", (q) => q.eq("authorId", id)))
    || await drainRows(ctx, "mentions", ctx.db.query("mentions").withIndex("by_user", (q) => q.eq("userId", id)))
    || await drainRows(ctx, "mentions", ctx.db.query("mentions").withIndex("by_author", (q) => q.eq("authorId", id)))
    || await drainRows(ctx, "notifications", ctx.db.query("notifications").withIndex("by_user_and_created", (q) => q.eq("userId", id)))
    || await drainRows(ctx, "notifications", ctx.db.query("notifications").withIndex("by_actor", (q) => q.eq("actorId", id)))
    || await drainRows(ctx, "notification_preferences", ctx.db.query("notification_preferences").withIndex("by_user_and_type", (q) => q.eq("userId", id)))
    || await drainRows(ctx, "live_stream_moderators", ctx.db.query("live_stream_moderators").withIndex("by_creator", (q) => q.eq("creatorId", id)))
    || await drainRows(ctx, "live_stream_moderators", ctx.db.query("live_stream_moderators").withIndex("by_user", (q) => q.eq("userId", id)))
    || await drainRows(ctx, "live_stream_bans", ctx.db.query("live_stream_bans").withIndex("by_creator_and_user", (q) => q.eq("creatorId", id)))
    || await drainRows(ctx, "live_stream_bans", ctx.db.query("live_stream_bans").withIndex("by_user", (q) => q.eq("userId", id)))
    || await drainRows(ctx, "live_stream_chat_messages", ctx.db.query("live_stream_chat_messages").withIndex("by_user_and_created", (q) => q.eq("userId", id)),
      (row) => deletePreviewImage(ctx, row.linkPreview))
    || await drainRows(ctx, "reports", ctx.db.query("reports").withIndex("by_reporter_and_target", (q) => q.eq("reporterId", id)))
    || await drainRows(ctx, "creator_scores", ctx.db.query("creator_scores").withIndex("by_user", (q) => q.eq("userId", id)))
  );
}

export async function clearAccountCounters(ctx: MutationCtx, id: Id<"users">): Promise<void> {
  await followCounter.reset(ctx, followersKey(id));
  await followCounter.reset(ctx, followingKey(id));
  for (const visibility of ["public", "followers", "private"] as const) await postCounter.reset(ctx, postsKey(id, visibility));
}
