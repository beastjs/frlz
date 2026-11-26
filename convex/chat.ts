// Live chat (Task 17, PLAN §11): messages under a broadcast, read live by everyone who
// may watch it. Who may watch is decided by live/access.ts `sessionAccess` alone; chat
// adds its own rules on top (Task 17 pre-flight rulings):
//
// chat.send checks, in this order:
//   1. Watch access: hidden (missing, private, a block, never went live) → NOT_FOUND;
//      followers only → FORBIDDEN; banned or timed out → BANNED.
//   2. The session is open (waiting, connecting, live, reconnecting); once final →
//      FORBIDDEN "Chat has ended".
//   3. Chat mode: `disabled` lets only the creator send; `followers` needs a follow, except
//      for the creator and the channel's moderators.
//   4. The content (chat/rules.ts): cleaned, then 1 to 500 characters → else VALIDATION.
//      Checked before the limits below, so a refused message spends nothing.
//   5. Slow mode: the sender's last message here is newer than `slowModeSeconds` →
//      RATE_LIMITED with `retryAfter` (ms). The creator and moderators are exempt.
//   6. The `chatSend` token bucket (lib/rateLimits.ts), everyone included → RATE_LIMITED
//      with `retryAfter`.
//
// chat.listRecent reads as live.getForViewer does: null without watch access, so a block
// or a private session reads exactly like a missing one.
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { CHAT_RECENT_LIMIT, chatContentProblem, cleanChatContent } from "./chat/rules";
import type { ChatMessageView, ChatRole, ChatView } from "./chat/types";
import { getCurrentUser, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { rateLimiter } from "./lib/rateLimits";
import { hiddenAuthors, isFollowing } from "./lib/visibility";
import { sessionAccess } from "./live/access";
import { isFinal } from "./live/status";
import { publicImageUrl } from "./media/publicImage";
import { profileForUser } from "./profiles/view";

/** Whether an author's account is active (not suspended or deleted), read once per author for one call. */
function activeAuthors(ctx: QueryCtx): (userId: Id<"users">) => Promise<boolean> {
  const cache = new Map<Id<"users">, Promise<boolean>>();
  return (userId) => {
    let active = cache.get(userId);
    if (active === undefined) {
      active = ctx.db.get("users", userId).then((user) => user !== null && user.status === "active");
      cache.set(userId, active);
    }
    return active;
  };
}

/** Rows read at most per listRecent call, removed and hidden ones included: bounds a chat full of them. */
const RECENT_SCAN_MAX = CHAT_RECENT_LIMIT * 4;

async function isModerator(ctx: QueryCtx, creatorId: Id<"users">, userId: Id<"users">): Promise<boolean> {
  const row = await ctx.db
    .query("live_stream_moderators")
    .withIndex("by_creator_and_user", (q) => q.eq("creatorId", creatorId).eq("userId", userId))
    .first();
  return row !== null;
}

/** `userId`'s role in `session`'s chat (signed out is null). */
async function roleIn(ctx: QueryCtx, session: Doc<"live_stream_sessions">, userId: Id<"users"> | null): Promise<ChatRole> {
  if (userId === null) return "signed_out";
  if (userId === session.creatorId) return "creator";
  return (await isModerator(ctx, session.creatorId, userId)) ? "moderator" : "viewer";
}

/**
 * Each author's avatar URL, resolved once per asset for one call. The asset ID was copied
 * when the message was sent, so it is shown only while it is still a public image
 * (not since attached to a post or made a restricted thumbnail): never a broken image.
 */
function avatarUrls(ctx: QueryCtx): (assetId: Id<"media_assets"> | undefined) => Promise<string | null> {
  const cache = new Map<Id<"media_assets">, Promise<string | null>>();
  return (assetId) => {
    if (assetId === undefined) return Promise.resolve(null);
    let url = cache.get(assetId);
    if (url === undefined) {
      url = publicImageUrl(ctx, assetId);
      cache.set(assetId, url);
    }
    return url;
  };
}

async function toMessageView(
  row: Doc<"live_stream_chat_messages">,
  session: Doc<"live_stream_sessions">,
  viewerId: Id<"users"> | null,
  avatarUrl: (assetId: Id<"media_assets"> | undefined) => Promise<string | null>,
): Promise<ChatMessageView> {
  return {
    messageId: row._id,
    userId: row.userId,
    username: row.username,
    avatarUrl: await avatarUrl(row.avatarAssetId),
    content: row.content,
    createdAt: row.createdAt,
    byCreator: row.userId === session.creatorId,
    isOwn: row.userId === viewerId,
  };
}

/**
 * Sends a message to a broadcast's chat, checked in the order in the file header.
 * Returns the message as you see it.
 */
export const send = mutation({
  args: { sessionId: v.id("live_stream_sessions"), content: v.string() },
  handler: async (ctx, args): Promise<ChatMessageView> => {
    const user = await requireUser(ctx);
    const profile = await profileForUser(ctx, user._id);
    if (profile === null) return fail("VALIDATION", "Choose a username first.");
    const now = Date.now();

    // 1. Watch access.
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null) return fail("NOT_FOUND");
    const access = await sessionAccess(ctx, user, session, { now });
    if (access.kind === "hidden") return fail("NOT_FOUND");
    if (access.kind === "denied") return access.reason === "banned" ? fail("BANNED") : fail("FORBIDDEN");

    // 2. Open only until the broadcast is over.
    if (isFinal(session.status)) return fail("FORBIDDEN", "Chat has ended");

    // 3. Chat mode.
    const role = await roleIn(ctx, session, user._id);
    const exempt = role === "creator" || role === "moderator";
    if (session.chatMode === "disabled" && role !== "creator") return fail("FORBIDDEN", "Chat is turned off");
    if (session.chatMode === "followers" && !exempt && !(await isFollowing(ctx, user._id, session.creatorId))) {
      return fail("FORBIDDEN", "Only followers can chat");
    }

    // 4. Content.
    const content = cleanChatContent(args.content);
    const problem = chatContentProblem(content);
    if (problem !== null) return fail("VALIDATION", problem);

    // 5. Slow mode.
    if (session.slowModeSeconds > 0 && !exempt) {
      const last = await ctx.db
        .query("live_stream_chat_messages")
        .withIndex("by_session_and_user", (q) => q.eq("sessionId", session._id).eq("userId", user._id))
        .order("desc")
        .first();
      const opensAt = last === null ? 0 : last.createdAt + session.slowModeSeconds * 1000;
      if (opensAt > now) return fail("RATE_LIMITED", "Slow mode is on", { retryAfter: opensAt - now });
    }

    // 6. The token bucket, for everyone.
    const limit = await rateLimiter.limit(ctx, "chatSend", { key: user._id });
    if (!limit.ok) return fail("RATE_LIMITED", undefined, { retryAfter: limit.retryAfter });

    const messageId = await ctx.db.insert("live_stream_chat_messages", {
      sessionId: session._id,
      userId: user._id,
      username: profile.username,
      ...(profile.avatarAssetId === undefined ? {} : { avatarAssetId: profile.avatarAssetId }),
      content,
      createdAt: now,
    });
    const row = (await ctx.db.get("live_stream_chat_messages", messageId))!;
    return await toMessageView(row, session, user._id, avatarUrls(ctx));
  },
});

/**
 * A broadcast's chat: the newest CHAT_RECENT_LIMIT messages, oldest first, with the
 * chat's settings and who you are in it. Removed messages, ones by suspended or deleted
 * accounts, and ones by authors blocked either way with you, or muted by you, are left out. An ended broadcast keeps its last
 * messages, read-only (`state: "ended"`). Null without watch access, however it is
 * denied. Public.
 */
export const listRecent = query({
  args: { sessionId: v.id("live_stream_sessions") },
  handler: async (ctx, args): Promise<ChatView | null> => {
    const viewer = await getCurrentUser(ctx);
    const viewerId = viewer?._id ?? null;
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null) return null;
    const access = await sessionAccess(ctx, viewer, session);
    if (access.kind !== "granted") return null;

    const isHidden = hiddenAuthors(ctx, viewerId);
    const isActive = activeAuthors(ctx);
    const shown: Doc<"live_stream_chat_messages">[] = [];
    let scanned = 0;
    const newestFirst = ctx.db
      .query("live_stream_chat_messages")
      .withIndex("by_session_and_created", (q) => q.eq("sessionId", session._id))
      .order("desc");
    for await (const row of newestFirst) {
      if (++scanned > RECENT_SCAN_MAX || shown.length === CHAT_RECENT_LIMIT) break;
      if (row.deletedAt !== undefined || !(await isActive(row.userId)) || (await isHidden(row.userId))) continue;
      shown.push(row);
    }
    shown.reverse();

    const [role, follows] = await Promise.all([
      roleIn(ctx, session, viewerId),
      viewerId === null || viewerId === session.creatorId ? false : isFollowing(ctx, viewerId, session.creatorId),
    ]);
    const avatarUrl = avatarUrls(ctx);
    return {
      messages: await Promise.all(shown.map((row) => toMessageView(row, session, viewerId, avatarUrl))),
      state: isFinal(session.status) ? "ended" : "open",
      mode: session.chatMode,
      slowModeSeconds: session.slowModeSeconds,
      role,
      follows,
      canRemove: role === "creator" || role === "moderator",
    };
  },
});

/**
 * Removes a message (soft: `deletedAt`, `deletedBy`); it leaves everyone's chat. The
 * broadcast's creator or a channel moderator only, also after the broadcast ended.
 * Removing again changes nothing. NOT_FOUND when the message is missing, already removed
 * (to anyone who can't remove), or you can't watch its broadcast; FORBIDDEN for anyone else.
 */
export const remove = mutation({
  args: { messageId: v.id("live_stream_chat_messages") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const message = await ctx.db.get("live_stream_chat_messages", args.messageId);
    if (message === null) return fail("NOT_FOUND");
    const session = await ctx.db.get("live_stream_sessions", message.sessionId);
    if (session === null) return fail("NOT_FOUND");
    const access = await sessionAccess(ctx, user, session);
    if (access.kind !== "granted") return fail("NOT_FOUND");
    const role = await roleIn(ctx, session, user._id);
    const moderates = role === "creator" || role === "moderator";
    // A removed message is gone for everyone else (NOT_FOUND); removing it again is a no-op.
    if (message.deletedAt !== undefined) return moderates ? null : fail("NOT_FOUND");
    if (!moderates) return fail("FORBIDDEN");
    await ctx.db.patch("live_stream_chat_messages", message._id, { deletedAt: Date.now(), deletedBy: user._id });
    return null;
  },
});
