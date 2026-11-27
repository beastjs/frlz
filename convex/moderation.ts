// Live moderation (Task 19, PLAN §13): timeouts, bans, chat settings, emergency end, and
// what the creator and their moderators read about it. Moderators themselves are added
// and removed in live.ts (`live.addModerator`, `live.removeModerator`); removing a chat
// message is chat.remove.
//
// Who may do what (moderation/channel.ts, Task 19 pre-flight rulings):
// - timeout, clearTimeout, banFromStream, unban, setChatMode, setSlowMode: the creator,
//   one of their moderators, or an admin. Nobody targets themselves, the creator or an
//   admin; a moderator never acts on another moderator.
// - emergencyEnd: admins only.
// - listModerators, listBans: the creator, their moderators, admins. listLog: the
//   creator and admins.
// Every action writes exactly one `moderation_logs` row in its own mutation; a no-op
// (the setting it already has, lifting what isn't there) writes none.
import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, mutation, query } from "./_generated/server";
import { requireRole, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { isActive, timeoutRows } from "./live/access";
import { finishSession, openSessionOf, REENABLE_RETRY_MS } from "./live/channel";
import { viewerPresence } from "./live/presence";
import { vChatMode } from "./live/schema";
import { isFinal } from "./live/status";
import { profileCard } from "./graph/people";
import { channelBanRows, isChannelBanned } from "./moderation/bans";
import {
  cleanReason,
  logAction,
  requireChannelActor,
  requireSessionActor,
  requireTargetable,
  requireTargetUser,
  usernames,
} from "./moderation/channel";
import { isSlowModeSeconds, isTimeoutSeconds, MODERATORS_MAX, SLOW_MODE_SECONDS, TIMEOUT_SECONDS } from "./moderation/rules";
import type { BanEntry, LogEntry, LogPerson, ModeratorEntry } from "./moderation/types";

const ENDED = "This broadcast has ended.";

// ---------------------------------------------------------------------------------------
// Timeouts: one broadcast, 1, 5 or 10 minutes. They block chat and live reactions there
// (chat.send, reactions.sendLive → BANNED "You're timed out" with `retryAfter`), never
// watching. A job at `expiresAt` deletes the row.

/**
 * Times `userId` out of `sessionId`'s chat and reactions for `seconds` (60, 300 or 600),
 * replacing any timeout they already have there. Not once the broadcast has ended
 * (`VALIDATION`). Returns when it ends.
 */
export const timeout = mutation({
  args: { sessionId: v.id("live_stream_sessions"), userId: v.id("users"), seconds: v.number() },
  handler: async (ctx, args): Promise<{ expiresAt: number }> => {
    const user = await requireUser(ctx);
    if (!isTimeoutSeconds(args.seconds)) return fail("VALIDATION", `A timeout is ${TIMEOUT_SECONDS.join(", ")} seconds.`);
    const { session, actor } = await requireSessionActor(ctx, user, args.sessionId);
    if (isFinal(session.status)) return fail("VALIDATION", ENDED);
    const target = await requireTargetUser(ctx, args.userId);
    await requireTargetable(ctx, actor, user._id, session.creatorId, target);

    for (const row of await timeoutRows(ctx, session, target._id)) await ctx.db.delete("live_stream_bans", row._id);
    const now = Date.now();
    const expiresAt = now + args.seconds * 1000;
    const banId = await ctx.db.insert("live_stream_bans", {
      creatorId: session.creatorId,
      userId: target._id,
      kind: "timeout",
      sessionId: session._id,
      expiresAt,
      createdAt: now,
    });
    await ctx.scheduler.runAt(expiresAt, internal.moderation.expireTimeout, { banId });
    await logAction(ctx, {
      moderatorId: user._id,
      action: "timeout",
      creatorId: session.creatorId,
      targetUserId: target._id,
      targetType: "live_session",
      targetId: session._id,
      detail: { seconds: args.seconds },
    });
    return { expiresAt };
  },
});

/** Lifts `userId`'s timeout in `sessionId` now. A no-op when they have none in force. */
export const clearTimeout = mutation({
  args: { sessionId: v.id("live_stream_sessions"), userId: v.id("users") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const { session, actor } = await requireSessionActor(ctx, user, args.sessionId);
    const target = await requireTargetUser(ctx, args.userId);
    await requireTargetable(ctx, actor, user._id, session.creatorId, target);
    const rows = await timeoutRows(ctx, session, target._id);
    const now = Date.now();
    const wasTimedOut = rows.some((row) => isActive(row, now));
    for (const row of rows) await ctx.db.delete("live_stream_bans", row._id);
    if (!wasTimedOut) return null;
    await logAction(ctx, {
      moderatorId: user._id,
      action: "clear_timeout",
      creatorId: session.creatorId,
      targetUserId: target._id,
      targetType: "live_session",
      targetId: session._id,
    });
    return null;
  },
});

/**
 * Deletes a timeout once it has run out (scheduled at its `expiresAt` by `timeout`). A
 * replaced or lifted one is already gone. Not a moderation action: nothing is logged.
 */
export const expireTimeout = internalMutation({
  args: { banId: v.id("live_stream_bans") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("live_stream_bans", args.banId);
    if (row === null || row.kind !== "timeout" || row.expiresAt === undefined) return null;
    if (row.expiresAt > Date.now()) {
      // Ran early: try again when it is due.
      await ctx.scheduler.runAt(row.expiresAt, internal.moderation.expireTimeout, args);
      return null;
    }
    await ctx.db.delete("live_stream_bans", row._id);
    return null;
  },
});

// ---------------------------------------------------------------------------------------
// Bans: channel-wide and until lifted. A ban denies playback, chat, reactions and
// presence (live/access.ts `sessionAccess`); the watch page removes the player at once.

const vChannelTarget = {
  userId: v.id("users"),
  /** The channel; defaults to the caller's own. A moderator names the creator they moderate for. */
  creatorId: v.optional(v.id("users")),
};

/**
 * Bans `userId` from the channel's broadcasts, with an optional reason (up to
 * REASON_MAX characters). A banned moderator loses the role, and a viewer watching the
 * channel's open broadcast leaves its count at once. Banning someone already banned
 * (channel-wide) changes nothing.
 */
export const banFromStream = mutation({
  args: { ...vChannelTarget, reason: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const { creatorId, actor } = await requireChannelActor(ctx, user, args.creatorId);
    const target = await requireTargetUser(ctx, args.userId);
    await requireTargetable(ctx, actor, user._id, creatorId, target);
    const reason = cleanReason(args.reason, false);
    const now = Date.now();
    if (await isChannelBanned(ctx, creatorId, target._id, now)) return null;

    await ctx.db.insert("live_stream_bans", {
      creatorId,
      userId: target._id,
      kind: "ban",
      ...(reason === undefined ? {} : { reason }),
      createdAt: now,
    });
    const moderatorRow = await ctx.db
      .query("live_stream_moderators")
      .withIndex("by_creator_and_user", (q) => q.eq("creatorId", creatorId).eq("userId", target._id))
      .first();
    if (moderatorRow !== null) await ctx.db.delete("live_stream_moderators", moderatorRow._id);
    // The channel has at most one open broadcast, so at most one room to leave.
    const open = await openSessionOf(ctx, creatorId);
    if (open !== null) await viewerPresence.removeViewer(ctx, open._id, target._id);
    await logAction(ctx, {
      moderatorId: user._id,
      action: "ban",
      creatorId,
      targetUserId: target._id,
      targetType: "user",
      targetId: target._id,
      reason,
    });
    return null;
  },
});

/** Lifts `userId`'s ban from the channel (every ban row, older ones included). A no-op when they aren't banned. */
export const unban = mutation({
  args: vChannelTarget,
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const { creatorId, actor } = await requireChannelActor(ctx, user, args.creatorId);
    const target = await requireTargetUser(ctx, args.userId);
    await requireTargetable(ctx, actor, user._id, creatorId, target);
    const rows = await channelBanRows(ctx, creatorId, target._id);
    const now = Date.now();
    const wasBanned = rows.some((row) => isActive(row, now));
    for (const row of rows) await ctx.db.delete("live_stream_bans", row._id);
    if (!wasBanned) return null;
    await logAction(ctx, { moderatorId: user._id, action: "unban", creatorId, targetUserId: target._id, targetType: "user", targetId: target._id });
    return null;
  },
});

// ---------------------------------------------------------------------------------------
// Chat settings: one broadcast's, while it is open.

/** Sets `sessionId`'s chat to `open`, `followers` (followers only) or `disabled`. `VALIDATION` once it has ended. */
export const setChatMode = mutation({
  args: { sessionId: v.id("live_stream_sessions"), mode: vChatMode },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const { session } = await requireSessionActor(ctx, user, args.sessionId);
    if (isFinal(session.status)) return fail("VALIDATION", ENDED);
    if (session.chatMode === args.mode) return null;
    await ctx.db.patch("live_stream_sessions", session._id, { chatMode: args.mode, updatedAt: Date.now() });
    await logAction(ctx, {
      moderatorId: user._id,
      action: "set_chat_mode",
      creatorId: session.creatorId,
      targetType: "live_session",
      targetId: session._id,
      detail: { chatMode: args.mode },
    });
    return null;
  },
});

/** Sets `sessionId`'s slow mode to `seconds` (0 = off, 5, 10, 30 or 60). `VALIDATION` once it has ended. */
export const setSlowMode = mutation({
  args: { sessionId: v.id("live_stream_sessions"), seconds: v.number() },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    if (!isSlowModeSeconds(args.seconds)) return fail("VALIDATION", `Slow mode is ${SLOW_MODE_SECONDS.join(", ")} seconds.`);
    const { session } = await requireSessionActor(ctx, user, args.sessionId);
    if (isFinal(session.status)) return fail("VALIDATION", ENDED);
    if (session.slowModeSeconds === args.seconds) return null;
    await ctx.db.patch("live_stream_sessions", session._id, { slowModeSeconds: args.seconds, updatedAt: Date.now() });
    await logAction(ctx, {
      moderatorId: user._id,
      action: "set_slow_mode",
      creatorId: session.creatorId,
      targetType: "live_session",
      targetId: session._id,
      detail: { seconds: args.seconds },
    });
    return null;
  },
});

// ---------------------------------------------------------------------------------------
// Emergency end (PLAN §13: "disables the Mux live stream"). Admins only.

/**
 * Ends `sessionId` now and turns its channel's ingest off at Mux with no automatic
 * re-enable (M23: the Mux call runs in a scheduled internal action, not through the
 * public live.endSession). The creator reopens the channel by preparing a new broadcast
 * (live.prepareSession re-enables at once); suspending them is Task 25's. `reason` is
 * required and logged. A no-op once the session is final.
 */
export const emergencyEnd = mutation({
  args: { sessionId: v.id("live_stream_sessions"), reason: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireRole(ctx, "admin");
    const reason = cleanReason(args.reason, true)!;
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null) return fail("NOT_FOUND");
    if (isFinal(session.status)) return null;

    // The hold is written before the session ends, so the webhook pipeline opens no new
    // session on this channel ("ingest_paused") even while Mux is still being told.
    const now = Date.now();
    const stream = await ctx.db.get("live_streams", session.streamId);
    if (stream !== null) {
      await ctx.db.patch("live_streams", stream._id, { ingestDisabledAt: now, ingestHeld: true, updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.moderation.holdIngest, { streamId: stream._id, disabledAt: now, attempt: 0 });
    }
    await finishSession(ctx, session);
    await logAction(ctx, {
      moderatorId: user._id,
      action: "emergency_end",
      creatorId: session.creatorId,
      targetUserId: session.creatorId,
      targetType: "live_session",
      targetId: session._id,
      reason,
    });
    return null;
  },
});

/**
 * Disables the channel's ingest at Mux for an emergency end. Does nothing if the hold it
 * was scheduled for is gone (the creator prepared a new broadcast since). A failed call
 * retries on REENABLE_RETRY_MS; after the last, the hold stays in Convex (no new session
 * opens) and the failure is in the logs.
 */
export const holdIngest = internalAction({
  args: { streamId: v.id("live_streams"), disabledAt: v.number(), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const stream = await ctx.runQuery(internal.live.channel.streamById, { streamId: args.streamId });
    if (stream === null || stream.ingestDisabledAt !== args.disabledAt) return null;
    try {
      await ctx.runAction(internal.live.providers.mux.client.setStreamEnabled, { muxLiveStreamId: stream.muxLiveStreamId, enabled: false });
    } catch {
      const wait = REENABLE_RETRY_MS[args.attempt];
      console.error(`holdIngest: Mux disable failed for live stream ${stream.muxLiveStreamId} (attempt ${args.attempt + 1})`);
      if (wait !== undefined) await ctx.scheduler.runAfter(wait, internal.moderation.holdIngest, { ...args, attempt: args.attempt + 1 });
      return null;
    }
    // live.reenableIngest's "after" check, mirrored: if the channel was re-enabled while
    // Mux was disabling (the creator prepared a broadcast and its re-enable finished
    // first), this disable is stale, so turn ingest back on. If a newer pause replaced
    // the hold instead, leave Mux disabled: that pause's own re-enable reopens it.
    const after = await ctx.runQuery(internal.live.channel.streamById, { streamId: args.streamId });
    if (after !== null && after.ingestDisabledAt === null) {
      await ctx.runAction(internal.live.providers.mux.client.setStreamEnabled, { muxLiveStreamId: after.muxLiveStreamId, enabled: true });
    }
    return null;
  },
});

// ---------------------------------------------------------------------------------------
// Reading a channel's moderation state.

const vChannel = { creatorId: v.optional(v.id("users")) };

/** The channel's moderators (`creatorId`, default your own), oldest first, at most MODERATORS_MAX. */
export const listModerators = query({
  args: vChannel,
  handler: async (ctx, args): Promise<ModeratorEntry[]> => {
    const user = await requireUser(ctx);
    const { creatorId } = await requireChannelActor(ctx, user, args.creatorId);
    const rows = await ctx.db
      .query("live_stream_moderators")
      .withIndex("by_creator", (q) => q.eq("creatorId", creatorId))
      .take(MODERATORS_MAX);
    const entries = await Promise.all(
      rows.map(async (row) => {
        const profile = await profileCard(ctx, row.userId, user._id);
        return profile === null ? null : { profile, addedAt: row.createdAt };
      }),
    );
    return entries.filter((entry) => entry !== null);
  },
});

/**
 * Who is banned from the channel (`creatorId`, default your own), newest first: rows with
 * `kind: "ban"` (backfillBanKinds gives older rows theirs). Timeouts aren't listed, and
 * deleted accounts are left out, so a page can come back shorter than asked.
 */
export const listBans = query({
  args: { ...vChannel, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<BanEntry>> => {
    const user = await requireUser(ctx);
    const { creatorId } = await requireChannelActor(ctx, user, args.creatorId);
    const result = await ctx.db
      .query("live_stream_bans")
      .withIndex("by_creator_kind_created", (q) => q.eq("creatorId", creatorId).eq("kind", "ban"))
      .order("desc")
      .paginate(args.paginationOpts);
    const entries = await Promise.all(
      result.page.map(async (row): Promise<BanEntry | null> => {
        const profile = await profileCard(ctx, row.userId, user._id);
        return profile === null ? null : { banId: row._id, profile, reason: row.reason ?? null, bannedAt: row.createdAt };
      }),
    );
    return { ...result, page: entries.filter((entry) => entry !== null) };
  },
});

/**
 * The channel's moderation log (`creatorId`, default your own), newest first. The creator
 * and admins only. An action taken by an admin (`byStaff`, fixed when it was logged) shows
 * as `{ staff: true }` to anyone but an admin: staff are never named to creators.
 */
export const listLog = query({
  args: { ...vChannel, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<LogEntry>> => {
    const user = await requireUser(ctx);
    const { creatorId, actor } = await requireChannelActor(ctx, user, args.creatorId);
    if (actor === "moderator") return fail("FORBIDDEN");
    const result = await ctx.db
      .query("moderation_logs")
      .withIndex("by_creator_and_created", (q) => q.eq("creatorId", creatorId))
      .order("desc")
      .paginate(args.paginationOpts);
    const name = usernames(ctx);
    const person = async (userId: Id<"users">) => ({ userId, username: await name(userId) });
    const viewerIsStaff = user.role === "admin";
    const roles = new Map<Id<"users">, Promise<string | null>>();
    const roleOf = (userId: Id<"users">) => {
      let role = roles.get(userId);
      if (role === undefined) {
        role = ctx.db.get("users", userId).then((row) => row?.role ?? null);
        roles.set(userId, role);
      }
      return role;
    };
    // `byStaff` was fixed when the row was written; older rows use the actor's current role.
    const actorOf = async (userId: Id<"users">, byStaff: boolean | undefined): Promise<LogPerson> =>
      !viewerIsStaff && (byStaff ?? (await roleOf(userId)) === "admin") ? { staff: true } : await person(userId);
    const page = await Promise.all(
      result.page.map(
        async (row): Promise<LogEntry> => ({
          logId: row._id,
          action: row.action,
          moderator: await actorOf(row.moderatorId, row.byStaff),
          target: row.targetUserId === undefined ? null : await person(row.targetUserId),
          targetType: row.targetType ?? null,
          detail: row.detail ?? null,
          reason: row.reason ?? null,
          createdAt: row.createdAt,
        }),
      ),
    );
    return { ...result, page };
  },
});

// ---------------------------------------------------------------------------------------
// Backfill (Task 19 fix round 1): rows written before Task 19 have no `kind` and count as
// bans; this gives them `kind: "ban"` so the Banned list (by_creator_kind_created) shows
// them. Run once per deployment: `bunx convex run moderation:backfillBanKinds '{"cursor":null}'`.

const BACKFILL_BATCH = 100;

/** Gives a batch of `kind`-less ban rows `kind: "ban"`, then continues itself. Returns how many this batch patched. */
export const backfillBanKinds = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({ patched: v.number() }),
  handler: async (ctx, args) => {
    const result = await ctx.db.query("live_stream_bans").paginate({ numItems: BACKFILL_BATCH, cursor: args.cursor });
    let patched = 0;
    for (const row of result.page) {
      if (row.kind !== undefined) continue;
      await ctx.db.patch("live_stream_bans", row._id, { kind: "ban" });
      patched++;
    }
    if (!result.isDone) await ctx.scheduler.runAfter(0, internal.moderation.backfillBanKinds, { cursor: result.continueCursor });
    return { patched };
  },
});
