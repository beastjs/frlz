// Live chat (Task 17, PLAN §11): messages under a broadcast, read live by everyone who
// may watch it. Who may watch is decided by live/access.ts `sessionAccess` alone; chat
// adds its own rules on top (Task 17 pre-flight rulings):
//
// chat.send checks, in this order:
//   1. Watch access: hidden (missing, private, a block, never went live) → NOT_FOUND;
//      followers only → FORBIDDEN; banned → BANNED. Then a timeout in this broadcast
//      (Task 19) → BANNED "You're timed out" with `retryAfter` (ms).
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
//
// chat.remove (Task 19 + fix round 1): an author deletes their own message (not
// moderation: no log row). Removing someone else's is moderation: an admin may remove any
// message; the creator and channel moderators under moderation/rules.ts `canTarget` (never
// the creator's or an admin's, and a moderator never another moderator's). Each
// moderation removal writes one `moderation_logs` row.
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalQuery, mutation, query, type QueryCtx } from "./_generated/server";
import { CHAT_RECENT_LIMIT, chatContentProblem, cleanChatContent, TIMED_OUT } from "./chat/rules";
import type { ChatMessageView, ChatRole, ChatView } from "./chat/types";
import { markChatMessageDeleted } from "./chat/write";
import { getCurrentUser, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { messageLinkPreview, scheduleMessagePreview } from "./lib/messageLinkPreviews";
import { enforceRateLimit } from "./lib/rateLimits";
import { enforceSpamCheck, SPAM_WINDOW_MS } from "./lib/spam";
import { hiddenAuthors, isFollowing } from "./lib/visibility";
import { sessionAccess, timedOutUntil, timeoutRows } from "./live/access";
import { isFinal } from "./live/status";
import { publicImageUrl } from "./media/publicImage";
import { channelActor, isListedModerator, logAction, requireTargetable } from "./moderation/channel";
import { canTarget, type ChannelActor } from "./moderation/rules";
import { profileForUser } from "./profiles/view";

/** Each author's `users` row, read once per author for one call. */
function authorRows(ctx: QueryCtx): (userId: Id<"users">) => Promise<Doc<"users"> | null> {
  const cache = new Map<Id<"users">, Promise<Doc<"users"> | null>>();
  return (userId) => {
    let row = cache.get(userId);
    if (row === undefined) {
      row = ctx.db.get("users", userId);
      cache.set(userId, row);
    }
    return row;
  };
}

/** Whether each author is one of the channel's moderators (public: a badge), read once per author for one call. */
function moderatorAuthors(ctx: QueryCtx, creatorId: Id<"users">): (userId: Id<"users">) => Promise<boolean> {
  const cache = new Map<Id<"users">, Promise<boolean>>();
  return (userId) => {
    let listed = cache.get(userId);
    if (listed === undefined) {
      listed = isListedModerator(ctx, creatorId, userId);
      cache.set(userId, listed);
    }
    return listed;
  };
}

/** Rows read at most per listRecent call, removed and hidden ones included: bounds a chat full of them. */
const RECENT_SCAN_MAX = CHAT_RECENT_LIMIT * 4;

/** `user`'s role in `session`'s chat (signed out is null). An admin chats as a viewer. */
function roleOf(session: Doc<"live_stream_sessions">, user: Doc<"users"> | null, actor: ChannelActor | null): ChatRole {
  if (user === null) return "signed_out";
  if (user._id === session.creatorId) return "creator";
  return actor === "moderator" ? "moderator" : "viewer";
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

/**
 * For one call: whether `actor` (null: the viewer can't moderate) may remove, time out or
 * ban each message's author.
 */
type Moderatable = (row: Doc<"live_stream_chat_messages">, authorIsModerator: boolean) => Promise<boolean>;

function moderatableFor(
  session: Doc<"live_stream_sessions">,
  viewerId: Id<"users"> | null,
  actor: ChannelActor | null,
  author: (userId: Id<"users">) => Promise<Doc<"users"> | null>,
): Moderatable {
  return async (row, authorIsModerator) => {
    if (actor === null || viewerId === null) return false;
    const user = await author(row.userId);
    return canTarget(actor, {
      isSelf: row.userId === viewerId,
      isCreator: row.userId === session.creatorId,
      isAdmin: user?.role === "admin",
      isModerator: authorIsModerator,
    });
  };
}

async function toMessageView(
  row: Doc<"live_stream_chat_messages">,
  session: Doc<"live_stream_sessions">,
  viewerId: Id<"users"> | null,
  avatarUrl: (assetId: Id<"media_assets"> | undefined) => Promise<string | null>,
  authorIsModerator: boolean,
  moderatable: boolean,
  removable: boolean,
): Promise<ChatMessageView> {
  return {
    messageId: row._id,
    userId: row.userId,
    username: row.username,
    avatarUrl: await avatarUrl(row.avatarAssetId),
    content: row.content,
    ...(row.linkPreview === undefined ? {} : {
      linkPreview: messageLinkPreview({ kind: "live", messageId: row._id }, row.linkPreview),
    }),
    createdAt: row.createdAt,
    byCreator: row.userId === session.creatorId,
    authorIsModerator,
    isOwn: row.userId === viewerId,
    moderatable,
    removable,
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
    const until = await timedOutUntil(ctx, session, user._id, now);
    if (until !== null) return fail("BANNED", TIMED_OUT, { retryAfter: until - now });

    // 2. Open only until the broadcast is over.
    if (isFinal(session.status)) return fail("FORBIDDEN", "Chat has ended");

    // 3. Chat mode.
    const actor = await channelActor(ctx, user, session.creatorId);
    const role = roleOf(session, user, actor);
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
    await enforceRateLimit(ctx, "chatSend", user._id);
    const recent = ctx.db.query("live_stream_chat_messages").withIndex("by_user_and_created", (q) =>
      q.eq("userId", user._id).gt("createdAt", now - SPAM_WINDOW_MS),
    );
    await enforceSpamCheck(content, recent, (message) => message.content);

    const messageId = await ctx.db.insert("live_stream_chat_messages", {
      sessionId: session._id,
      userId: user._id,
      username: profile.username,
      ...(profile.avatarAssetId === undefined ? {} : { avatarAssetId: profile.avatarAssetId }),
      content,
      createdAt: now,
    });
    await scheduleMessagePreview(ctx, { kind: "live", messageId }, user._id, content);
    const row = (await ctx.db.get("live_stream_chat_messages", messageId))!;
    return await toMessageView(row, session, user._id, avatarUrls(ctx), role === "moderator", false, true);
  },
});

export const linkPreviewImage = internalQuery({
  args: { messageFromUrl: v.string() },
  returns: v.union(v.id("_storage"), v.null()),
  handler: async (ctx, { messageFromUrl }) => {
    const messageId = ctx.db.normalizeId("live_stream_chat_messages", messageFromUrl);
    if (messageId === null) return null;
    const message = await ctx.db.get("live_stream_chat_messages", messageId);
    if (message === null || message.deletedAt !== undefined || message.linkPreview?.imageId === undefined) return null;
    const [viewer, author, session] = await Promise.all([
      getCurrentUser(ctx), ctx.db.get("users", message.userId), ctx.db.get("live_stream_sessions", message.sessionId),
    ]);
    if (session === null || author?.status !== "active" || (await sessionAccess(ctx, viewer, session)).kind !== "granted") return null;
    if (await hiddenAuthors(ctx, viewer?._id ?? null)(message.userId)) return null;
    return message.linkPreview.imageId;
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
    const author = authorRows(ctx);
    const isActive = async (userId: Id<"users">) => (await author(userId))?.status === "active";
    const isVisible = async (row: Doc<"live_stream_chat_messages">) =>
      row.deletedAt === undefined && await isActive(row.userId) && !(await isHidden(row.userId));
    const newest = await ctx.db
      .query("live_stream_chat_messages")
      .withIndex("by_session_and_created", (q) => q.eq("sessionId", session._id))
      .order("desc")
      .paginate({ cursor: null, numItems: CHAT_RECENT_LIMIT });
    // A busy room usually fills the result from this single page. Resolve the
    // author checks concurrently, while retaining the index order.
    const visible = await Promise.all(newest.page.map(isVisible));
    const shown = newest.page.filter((_, index) => visible[index]);
    const oldest = newest.page.at(-1);
    if (!newest.isDone && oldest !== undefined && shown.length < CHAT_RECENT_LIMIT) {
      const checked = new Set(newest.page.map((row) => row._id));
      let scanned = newest.page.length;
      const earlier = ctx.db
        .query("live_stream_chat_messages")
        .withIndex("by_session_and_created", (q) => q.eq("sessionId", session._id).lte("createdAt", oldest.createdAt))
        .order("desc");
      for await (const row of earlier) {
        if (checked.has(row._id)) continue;
        scanned += 1;
        if (await isVisible(row)) shown.push(row);
        if (scanned >= RECENT_SCAN_MAX || shown.length === CHAT_RECENT_LIMIT) break;
      }
    }
    shown.reverse();

    const [actor, follows, timeouts] = await Promise.all([
      viewer === null ? null : channelActor(ctx, viewer, session.creatorId),
      viewerId === null || viewerId === session.creatorId ? false : isFollowing(ctx, viewerId, session.creatorId),
      viewerId === null ? [] : timeoutRows(ctx, session, viewerId),
    ]);
    const role = roleOf(session, viewer, actor);
    const avatarUrl = avatarUrls(ctx);
    const isModeratorAuthor = moderatorAuthors(ctx, session.creatorId);
    const moderatable = moderatableFor(session, viewerId, actor, author);
    const messages = await Promise.all(
      shown.map(async (row) => {
        const authorIsModerator = await isModeratorAuthor(row.userId);
        const canAct = await moderatable(row, authorIsModerator);
        const removable = row.userId === viewerId || actor === "admin" || canAct;
        return toMessageView(row, session, viewerId, avatarUrl, authorIsModerator, canAct, removable);
      }),
    );
    return {
      messages,
      state: isFinal(session.status) ? "ended" : "open",
      mode: session.chatMode,
      slowModeSeconds: session.slowModeSeconds,
      role,
      follows,
      isModerator: role === "moderator",
      canModerate: actor !== null,
      // The row is deleted at expiry; until that job runs it may already be in the past.
      timedOutUntil: timeouts.length === 0 ? null : Math.max(...timeouts.map((row) => row.expiresAt ?? 0)),
    };
  },
});

/**
 * Removes a message (soft: `deletedAt`, `deletedBy`); it leaves everyone's chat, also
 * after the broadcast ended. Its author may delete it (no log row). Anyone else's is
 * moderation, with one log row: an admin may remove any; the creator and channel
 * moderators may not remove the creator's or an admin's, and a moderator not another
 * moderator's (`FORBIDDEN`). Removing again changes nothing. NOT_FOUND when the message
 * is missing, already removed (to anyone who couldn't remove it), or you can't watch its
 * broadcast; FORBIDDEN for anyone else.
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
    const actor = await channelActor(ctx, user, session.creatorId);
    const isAuthor = message.userId === user._id;
    // A removed message is gone for everyone else (NOT_FOUND); removing it again is a no-op.
    if (message.deletedAt !== undefined) return actor !== null || isAuthor ? null : fail("NOT_FOUND");
    if (isAuthor) {
      // Your own message: deleting it isn't moderation, so nothing is logged.
      await markChatMessageDeleted(ctx, message, user._id);
      return null;
    }
    if (actor === null) return fail("FORBIDDEN");
    const author = await ctx.db.get("users", message.userId);
    if (actor !== "admin" && author !== null) await requireTargetable(ctx, actor, user._id, session.creatorId, author);
    await markChatMessageDeleted(ctx, message, user._id);
    await logAction(ctx, {
      moderatorId: user._id,
      action: "remove_chat_message",
      creatorId: session.creatorId,
      targetUserId: message.userId,
      targetType: "chat_message",
      targetId: message._id,
    });
    return null;
  },
});
