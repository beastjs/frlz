import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { CHAT_MESSAGE_MAX, chatContentProblem, cleanChatContent } from "./chat/rules";
import { getCurrentUser, requireSignedIn, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { enforceRateLimit } from "./lib/rateLimits";
import { enforceSpamCheck, SPAM_WINDOW_MS } from "./lib/spam";
import { isBlockedEither, isFollowing } from "./lib/visibility";
import { imageUrl } from "./media/assets";
import { profileForUser } from "./profiles/view";

const vPeer = v.object({
  userId: v.id("users"),
  displayName: v.string(),
  username: v.string(),
  avatarUrl: v.union(v.string(), v.null()),
});

const vMessage = v.object({
  messageId: v.id("messages"),
  text: v.string(),
  sentAt: v.number(),
  isMine: v.boolean(),
});

const vInboxRow = v.object({
  conversationId: v.id("conversations"),
  peer: vPeer,
  lastMessage: vMessage,
  unread: v.boolean(),
});

const emptyPage = { page: [], isDone: true, continueCursor: "" };

function participantPair(a: Id<"users">, b: Id<"users">) {
  return a < b ? [a, b] as const : [b, a] as const;
}

function conversationFor(ctx: QueryCtx, a: Id<"users">, b: Id<"users">) {
  const [firstUserId, secondUserId] = participantPair(a, b);
  return ctx.db.query("conversations")
    .withIndex("by_firstUserId_and_secondUserId", (q) => q.eq("firstUserId", firstUserId).eq("secondUserId", secondUserId))
    .unique();
}

function membershipFor(ctx: QueryCtx, userId: Id<"users">, conversationId: Id<"conversations">) {
  return ctx.db.query("conversation_members")
    .withIndex("by_userId_and_conversationId", (q) => q.eq("userId", userId).eq("conversationId", conversationId))
    .unique();
}

function peerIdOf(conversation: Doc<"conversations">, viewerId: Id<"users">) {
  if (conversation.firstUserId === viewerId) return conversation.secondUserId;
  if (conversation.secondUserId === viewerId) return conversation.firstUserId;
  return null;
}

async function availablePeer(ctx: QueryCtx, viewerId: Id<"users">, peerId: Id<"users">) {
  if (viewerId === peerId) return null;
  const [peer, blocked] = await Promise.all([ctx.db.get("users", peerId), isBlockedEither(ctx, viewerId, peerId)]);
  return blocked || peer?.status === "deleted" ? null : peer;
}

async function peerView(ctx: QueryCtx, profile: Doc<"profiles">) {
  return {
    userId: profile.userId,
    displayName: profile.displayName,
    username: profile.username,
    avatarUrl: await imageUrl(ctx, profile.avatarAssetId),
  };
}

function messageView(message: Doc<"messages">, viewerId: Id<"users">) {
  return {
    messageId: message._id,
    text: message.text,
    sentAt: message._creationTime,
    isMine: message.senderId === viewerId,
  };
}

function canStart(ctx: QueryCtx, senderId: Id<"users">, recipient: Doc<"profiles">) {
  return !recipient.isPrivate || isFollowing(ctx, senderId, recipient.userId);
}

export const listInbox = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vInboxRow),
  handler: async (ctx, { paginationOpts }) => {
    const viewer = await getCurrentUser(ctx);
    if (viewer === null) return emptyPage;
    if (paginationOpts.numItems > 100) fail("VALIDATION", "Request up to 100 conversations at a time.");
    const result = await ctx.db.query("conversation_members")
      .withIndex("by_userId_and_lastMessageAt", (q) => q.eq("userId", viewer._id))
      .order("desc")
      .paginate(paginationOpts);

    const rows = await Promise.all(result.page.map(async (membership) => {
      const conversation = await ctx.db.get("conversations", membership.conversationId);
      if (conversation?.lastMessageId === undefined) return null;
      const peerId = peerIdOf(conversation, viewer._id);
      if (peerId === null || !await availablePeer(ctx, viewer._id, peerId)) return null;
      const [profile, message] = await Promise.all([
        profileForUser(ctx, peerId),
        ctx.db.get("messages", conversation.lastMessageId),
      ]);
      if (profile === null || message === null) return null;
      return {
        conversationId: conversation._id,
        peer: await peerView(ctx, profile),
        lastMessage: messageView(message, viewer._id),
        unread: membership.unread,
      };
    }));
    return { ...result, page: rows.filter((row) => row !== null) };
  },
});

export const getThread = query({
  // The raw URL parameter may be malformed. Normalize it before any document lookups.
  args: { peerFromUrl: v.string() },
  returns: v.union(v.null(), v.object({
    peer: vPeer,
    conversationId: v.union(v.id("conversations"), v.null()),
    canSend: v.boolean(),
    unread: v.boolean(),
  })),
  handler: async (ctx, { peerFromUrl }) => {
    const viewer = await getCurrentUser(ctx);
    const peerId = ctx.db.normalizeId("users", peerFromUrl);
    if (viewer === null || peerId === null) return null;
    const peer = await availablePeer(ctx, viewer._id, peerId);
    if (peer === null) return null;
    const [profile, conversation] = await Promise.all([
      profileForUser(ctx, peerId),
      conversationFor(ctx, viewer._id, peerId),
    ]);
    if (profile === null) return null;
    const member = conversation === null ? null : await membershipFor(ctx, viewer._id, conversation._id);
    return {
      peer: await peerView(ctx, profile),
      conversationId: conversation?._id ?? null,
      canSend: viewer.status === "active" && peer.status === "active"
        && (conversation !== null || await canStart(ctx, viewer._id, profile)),
      unread: member?.unread ?? false,
    };
  },
});

export const listMessages = query({
  args: { conversationId: v.id("conversations"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vMessage),
  handler: async (ctx, { conversationId, paginationOpts }) => {
    const viewer = await getCurrentUser(ctx);
    if (viewer === null) return emptyPage;
    const conversation = await ctx.db.get("conversations", conversationId);
    const peerId = conversation === null ? null : peerIdOf(conversation, viewer._id);
    if (peerId === null || !await availablePeer(ctx, viewer._id, peerId)) return emptyPage;
    if (paginationOpts.numItems > 100) fail("VALIDATION", "Request up to 100 messages at a time.");
    const result = await ctx.db.query("messages")
      .withIndex("by_conversationId", (q) => q.eq("conversationId", conversationId))
      .order("desc")
      .paginate(paginationOpts);
    return { ...result, page: result.page.map((message) => messageView(message, viewer._id)) };
  },
});

export const send = mutation({
  args: { peerId: v.id("users"), text: v.string() },
  returns: v.id("messages"),
  handler: async (ctx, { peerId, text }) => {
    const sender = await requireUser(ctx);
    const peer = await availablePeer(ctx, sender._id, peerId);
    if (peer?.status !== "active") return fail("NOT_FOUND", "This conversation is unavailable.");
    const [senderProfile, peerProfile, conversation] = await Promise.all([
      profileForUser(ctx, sender._id),
      profileForUser(ctx, peerId),
      conversationFor(ctx, sender._id, peerId),
    ]);
    if (senderProfile === null) return fail("FORBIDDEN", "Choose a username before sending messages.");
    if (peerProfile === null || (conversation === null && !await canStart(ctx, sender._id, peerProfile))) {
      return fail("FORBIDDEN", "You can't start a conversation with this account.");
    }
    if (text.length > CHAT_MESSAGE_MAX * 4) return fail("VALIDATION", "This message is too long.");
    const content = cleanChatContent(text);
    const problem = chatContentProblem(content);
    if (problem !== null) return fail("VALIDATION", problem);

    await enforceRateLimit(ctx, "directMessage", sender._id);
    await enforceSpamCheck(content, ctx.db.query("messages")
      .withIndex("by_senderId", (q) => q.eq("senderId", sender._id).gte("_creationTime", Date.now() - SPAM_WINDOW_MS))
      .order("desc"), (message) => message.text);

    const [firstUserId, secondUserId] = participantPair(sender._id, peerId);
    const conversationId = conversation?._id ?? await ctx.db.insert("conversations", { firstUserId, secondUserId });
    const messageId = await ctx.db.insert("messages", { conversationId, senderId: sender._id, text: content });
    const lastMessageAt = Date.now();
    await ctx.db.patch("conversations", conversationId, { lastMessageId: messageId });
    for (const userId of [sender._id, peerId]) {
      const membership = await membershipFor(ctx, userId, conversationId);
      const unread = userId === peerId || (membership?.unread ?? false);
      if (membership === null) {
        await ctx.db.insert("conversation_members", { userId, conversationId, lastMessageAt, unread });
      } else {
        await ctx.db.patch("conversation_members", membership._id, { lastMessageAt, unread });
      }
    }
    return messageId;
  },
});

export const markRead = mutation({
  args: { conversationId: v.id("conversations"), through: v.id("messages") },
  returns: v.null(),
  handler: async (ctx, { conversationId, through }) => {
    const viewer = await requireSignedIn(ctx);
    const conversation = await ctx.db.get("conversations", conversationId);
    if (conversation?.lastMessageId !== through) return null;
    const peerId = peerIdOf(conversation, viewer._id);
    if (peerId === null || !await availablePeer(ctx, viewer._id, peerId)) return null;
    const membership = await membershipFor(ctx, viewer._id, conversationId);
    if (membership?.unread) await ctx.db.patch("conversation_members", membership._id, { unread: false });
    return null;
  },
});
