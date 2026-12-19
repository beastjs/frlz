import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { env, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "../_generated/server";
import { sessionAccess } from "../live/access";
import { MESSAGE_ATTACHMENT_PATH } from "../messages/attachmentRules";
import { deletePreviewImage, vMessageTarget, vStoredLinkPreview, type LinkPreview, type MessageTarget, type StoredLinkPreview } from "./linkPreviews";
import { takeLinkPreviewSlot } from "./rateLimits";
import { canViewPost, isBlockedEither } from "./visibility";
import { firstWebLink } from "./webLinks";

export async function scheduleMessagePreview(ctx: MutationCtx, target: MessageTarget, authorId: Id<"users">, text: string): Promise<void> {
  const href = firstWebLink(text);
  if (href === undefined || !await takeLinkPreviewSlot(ctx, authorId)) return;
  await ctx.scheduler.runAfter(0, internal.lib.messageLinkPreviewFetch.fetchPreview, { target, href });
}

export function messageLinkPreview(target: MessageTarget, stored: StoredLinkPreview): LinkPreview {
  const { imageId, ...metadata } = stored;
  return {
    ...metadata,
    imageUrl: imageId === undefined ? null : `${env.CONVEX_SITE_URL}${MESSAGE_ATTACHMENT_PATH}?message=${target.messageId}&link=${target.kind}`,
  };
}

async function shouldBuildPreview(ctx: QueryCtx, target: MessageTarget, href: string): Promise<boolean> {
  if (target.kind === "comment") {
    const comment = await ctx.db.get("comments", target.messageId);
    if (!comment || comment.deletedAt !== undefined || comment.linkPreview || firstWebLink(comment.text) !== href) return false;
    const [author, post] = await Promise.all([
      ctx.db.get("users", comment.authorId), ctx.db.get("posts", comment.postId),
    ]);
    return author?.status === "active" && post !== null && await canViewPost(ctx, comment.authorId, post);
  }
  if (target.kind === "direct") {
    const message = await ctx.db.get("messages", target.messageId);
    if (message === null || message.linkPreview !== undefined || firstWebLink(message.text) !== href) return false;
    const conversation = await ctx.db.get("conversations", message.conversationId);
    if (conversation === null) return false;
    const peerId = conversation.firstUserId === message.senderId ? conversation.secondUserId : conversation.firstUserId;
    const [sender, peer, blocked] = await Promise.all([
      ctx.db.get("users", message.senderId), ctx.db.get("users", peerId), isBlockedEither(ctx, message.senderId, peerId),
    ]);
    return !blocked && sender?.status === "active" && peer?.status === "active";
  }
  const message = await ctx.db.get("live_stream_chat_messages", target.messageId);
  if (message === null || message.deletedAt !== undefined || message.linkPreview !== undefined || firstWebLink(message.content) !== href) return false;
  const [author, session] = await Promise.all([
    ctx.db.get("users", message.userId), ctx.db.get("live_stream_sessions", message.sessionId),
  ]);
  return author?.status === "active" && session !== null && session.moderationDisposition === undefined &&
    (await sessionAccess(ctx, author, session)).kind === "granted";
}

export const shouldFetch = internalQuery({
  args: { target: vMessageTarget, href: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { target, href }) => await shouldBuildPreview(ctx, target, href),
});

export const save = internalMutation({
  args: { target: vMessageTarget, preview: vStoredLinkPreview },
  returns: v.null(),
  handler: async (ctx, { target, preview }) => {
    if (!await shouldBuildPreview(ctx, target, preview.href)) await deletePreviewImage(ctx, preview);
    else if (target.kind === "comment") await ctx.db.patch("comments", target.messageId, { linkPreview: preview });
    else if (target.kind === "direct") await ctx.db.patch("messages", target.messageId, { linkPreview: preview });
    else await ctx.db.patch("live_stream_chat_messages", target.messageId, { linkPreview: preview });
    return null;
  },
});
