// Who is watching a broadcast (Task 18, PLAN §11). Viewers heartbeat into one Presence
// room per session (the @convex-dev/presence component, mounted in convex.config.ts), and
// the snapshotViewerCounts cron copies each room's size onto the session as `viewerCount`.
// Joining and leaving write nothing to the session row.
//
// - Clients never call the component: live.heartbeat / live.leave (convex/live.ts) check
//   `sessionAccess` first and call `viewerPresence` here.
// - Who counts: a signed-in viewer is their user ID, so several tabs count once; a
//   signed-out viewer is `anon:<tab token>`, one per tab. The creator and admins never
//   count (an admin reviewing a private broadcast must not show up as "1 watching").
//   Many anonymous tabs can inflate the count: Task 26's limits. A background tab the
//   browser throttles may miss beats, drop out and rejoin: accepted.
// - Only the number ever leaves the server: no query returns the room, a user ID in it,
//   a tab token or the component's own tokens.
// - The snapshot writes a session only when its count changed (and raises the peak only
//   when it rose): a write re-runs every viewer's chat and access queries. Each session
//   is snapshotted in its own transaction, so one busy room's conflicts or failure never
//   hold up the others.
// - When a session becomes final its room is cleared and `viewerCount` set to 0
//   (`closeViewerRoom`, with FINAL_VIEWER_FIELDS in the same patch). The peak stays.
import { Presence } from "@convex-dev/presence";
import { v } from "convex/values";
import { components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "../_generated/server";
import { isOnAir } from "./status";
import { HEARTBEAT_INTERVAL_MS, isTabToken, VIEWER_COUNT_CAP } from "./viewerRules";

export { HEARTBEAT_INTERVAL_MS, isTabToken, VIEWER_COUNT_CAP };

/**
 * How long a silent tab stays counted: the component drops a session that misses
 * heartbeats for 2.5 intervals (its own rule, not ours to test, M22).
 */
export const PRESENCE_TIMEOUT_MS = HEARTBEAT_INTERVAL_MS * 2.5;

/** Sessions on air read per pass of the cron; each is then snapshotted on its own. */
export const SNAPSHOT_PAGE = 25;

/**
 * How many of a viewer's online rooms `leave` reads to see whether they are in this one.
 * A signed-in user is online in one room per broadcast they have open; an anonymous key
 * is a single tab.
 */
const ROOMS_PER_VIEWER_READ = 50;

/** Users removed per transaction when a finished session's room is cleared. */
const CLEAR_BATCH = 100;

/** What a session patch that makes it final also sets (closeViewerRoom does the rest). */
export const FINAL_VIEWER_FIELDS = { viewerCount: 0 } as const;

type RoomId = Id<"live_stream_sessions">;
/** A signed-in viewer's user ID, or `anon:<tab token>`. */
type ViewerKey = Id<"users"> | `anon:${string}`;

const presence = new Presence<RoomId, ViewerKey>(components.presence);

/** Who a heartbeat counts as. */
export function viewerKeyOf(viewer: Doc<"users"> | null, tabToken: string): ViewerKey {
  return viewer === null ? `anon:${tabToken}` : viewer._id;
}

/**
 * The component's session ID for one tab watching one broadcast as one viewer. The
 * component insists a session ID never changes room or user, so all three are in it: the
 * same tab moving to another broadcast, or signing in, is a new session.
 */
function tabSessionId(sessionId: RoomId, viewer: ViewerKey, tabToken: string): string {
  return `${sessionId}|${viewer}|${tabToken}`;
}

/**
 * Presence for viewers, through one object so tests can stub the count (M22). Callers
 * have checked access already.
 */
export const viewerPresence = {
  /** Marks this tab as watching, for PRESENCE_TIMEOUT_MS. */
  async join(ctx: MutationCtx, sessionId: RoomId, viewer: ViewerKey, tabToken: string): Promise<void> {
    await presence.heartbeat(ctx, sessionId, viewer, tabSessionId(sessionId, viewer, tabToken), HEARTBEAT_INTERVAL_MS);
  },

  /**
   * This tab stopped watching. The component disconnects by its own session token, which
   * only a heartbeat hands out: so one more beat for the token, then the disconnect, both
   * in this transaction. The viewer stays counted while another tab of theirs beats.
   */
  async leave(ctx: MutationCtx, sessionId: RoomId, viewer: ViewerKey, tabToken: string): Promise<void> {
    // A viewer who isn't online here has nothing to leave (this tab never joined, or
    // already timed out): no beat, so no row is ever written for them.
    const rooms = await presence.listUser(ctx, viewer, true, ROOMS_PER_VIEWER_READ);
    if (!rooms.some((room) => room.roomId === sessionId)) return;
    const { sessionToken } = await presence.heartbeat(ctx, sessionId, viewer, tabSessionId(sessionId, viewer, tabToken), HEARTBEAT_INTERVAL_MS);
    await presence.disconnect(ctx, sessionToken);
  },

  /**
   * How many distinct viewers are watching now, read up to VIEWER_COUNT_CAP: `capped`
   * when there are more than that.
   */
  async count(ctx: QueryCtx | MutationCtx, sessionId: RoomId): Promise<{ count: number; capped: boolean }> {
    const online = (await presence.listRoom(ctx, sessionId, true, VIEWER_COUNT_CAP + 1)).length;
    return { count: Math.min(online, VIEWER_COUNT_CAP), capped: online > VIEWER_COUNT_CAP };
  },

  /**
   * Takes a signed-in viewer out of the room now (every tab), e.g. when they are banned:
   * they leave the count at once, not after PRESENCE_TIMEOUT_MS. The component's
   * removeRoomUser is a no-op (with a console warning) for someone not in the room, so it
   * is called directly: no listing of the viewer's rooms that could miss this one.
   */
  async removeViewer(ctx: MutationCtx, sessionId: RoomId, userId: Id<"users">): Promise<void> {
    await presence.removeRoomUser(ctx, sessionId, userId);
  },

  /** Rows the room still holds, online or not (tests check a cleared room is empty). */
  async roomSize(ctx: QueryCtx | MutationCtx, sessionId: RoomId): Promise<number> {
    return (await presence.listRoom(ctx, sessionId, false, VIEWER_COUNT_CAP)).length;
  },

  /** Removes up to `limit` viewers from the room; true once it is empty and gone. */
  async clear(ctx: MutationCtx, sessionId: RoomId, limit: number): Promise<boolean> {
    const users = await presence.listRoom(ctx, sessionId, false, limit);
    for (const user of users) await presence.removeRoomUser(ctx, sessionId, user.userId);
    if (users.length === limit) return false;
    // Empty now: drop the room's token as well.
    await presence.removeRoom(ctx, sessionId);
    return true;
  },

  /** Removes a deleted account's presence across rooms, including offline entries. */
  async clearUser(ctx: MutationCtx, userId: Id<"users">, limit: number): Promise<boolean> {
    const rooms = await presence.listUser(ctx, userId, false, limit);
    for (const room of rooms) await presence.removeRoomUser(ctx, room.roomId, userId);
    return rooms.length < limit;
  },
};

/**
 * Clears a session's room as it becomes final, in the same mutation (a first batch;
 * a big room continues in clearViewerRoom). Every write that makes a session final calls
 * this and patches FINAL_VIEWER_FIELDS: markEnded, the webhook processor and
 * expireDroppedConnection.
 */
export async function closeViewerRoom(ctx: MutationCtx, sessionId: RoomId): Promise<void> {
  if (!(await viewerPresence.clear(ctx, sessionId, CLEAR_BATCH))) {
    await ctx.scheduler.runAfter(0, internal.live.presence.clearViewerRoom, { sessionId });
  }
}

/** The rest of a big room, a batch per run. */
export const clearViewerRoom = internalMutation({
  args: { sessionId: v.id("live_stream_sessions") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await closeViewerRoom(ctx, args.sessionId);
    return null;
  },
});

/**
 * The cron (convex/crons.ts, every 10 s): reads a page of the sessions on air (`live`,
 * `reconnecting`) and schedules snapshotSession for each, then the next page. It writes
 * no session itself.
 */
export const snapshotViewerCounts = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.object({ scheduled: v.number() }),
  handler: async (ctx, args) => {
    // `live` and `reconnecting` are neighbours in the index's string order, so one range
    // covers both; isOnAir still guards each row.
    const page = await ctx.db
      .query("live_stream_sessions")
      .withIndex("by_status_and_started", (q) => q.gte("status", "live").lte("status", "reconnecting"))
      .paginate({ numItems: SNAPSHOT_PAGE, cursor: args.cursor ?? null });
    let scheduled = 0;
    for (const session of page.page) {
      if (!isOnAir(session.status)) continue;
      await ctx.scheduler.runAfter(0, internal.live.presence.snapshotSession, { sessionId: session._id });
      scheduled += 1;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.live.presence.snapshotViewerCounts, { cursor: page.continueCursor });
    }
    return { scheduled };
  },
});

/**
 * One session's snapshot, in a transaction of its own. `viewerCount` is patched only when
 * it changed, `peakViewerCount` only when it rose; otherwise nothing is written. A room
 * over VIEWER_COUNT_CAP is stored as VIEWER_COUNT_CAP + 1, which the UI shows as "5K+".
 * Returns whether it wrote.
 */
export const snapshotSession = internalMutation({
  args: { sessionId: v.id("live_stream_sessions") },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null || !isOnAir(session.status)) return false;
    const { count, capped } = await viewerPresence.count(ctx, session._id);
    const stored = capped ? VIEWER_COUNT_CAP + 1 : count;
    const changes: { viewerCount?: number; peakViewerCount?: number } = {};
    if (stored !== session.viewerCount) changes.viewerCount = stored;
    if (stored > session.peakViewerCount) changes.peakViewerCount = stored;
    if (changes.viewerCount === undefined && changes.peakViewerCount === undefined) return false;
    await ctx.db.patch("live_stream_sessions", session._id, changes);
    return true;
  },
});
