// Who is watching a broadcast (Task 18, PLAN §11). Viewers heartbeat into one Presence
// room per session (the @convex-dev/presence component, mounted in convex.config.ts), and
// the snapshotViewerCounts cron copies each room's size onto the session as `viewerCount`.
// Joining and leaving write nothing to the session row.
//
// - Clients never call the component: live.heartbeat / live.leave (convex/live.ts) check
//   `sessionAccess` first and call `viewerPresence` here.
// - Who counts: a signed-in viewer is their user ID, so several tabs count once; a
//   signed-out viewer is `anon:<tab token>`, one per tab. The creator doesn't count.
//   Many anonymous tabs can inflate the count: Task 26's limits.
// - Only the number ever leaves the server: no query returns the room, a user ID in it,
//   a tab token or the component's own tokens.
// - The snapshot writes a session only when its count changed (and raises the peak only
//   when it rose): a write re-runs every viewer's chat and access queries.
// - When a session becomes final its room is cleared and `viewerCount` set to 0
//   (`closeViewerRoom`, with FINAL_VIEWER_FIELDS in the same patch). The peak stays.
import { Presence } from "@convex-dev/presence";
import { v } from "convex/values";
import { components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "../_generated/server";
import { isOnAir } from "./status";

/** How often a watching tab heartbeats (src/lib/live/heartbeat.ts uses the same). */
export const HEARTBEAT_INTERVAL_MS = 10_000;

/**
 * How long a silent tab stays counted: the component drops a session that misses
 * heartbeats for 2.5 intervals (its own rule, not ours to test, M22).
 */
export const PRESENCE_TIMEOUT_MS = HEARTBEAT_INTERVAL_MS * 2.5;

/**
 * The most viewers one session's count reads (the component lists a room's online users
 * up to a limit; it has no count). A bigger audience shows as this many. Task 28's load
 * script decides whether that needs an aggregate instead.
 */
export const VIEWER_COUNT_CAP = 5_000;

/** Sessions per snapshot transaction: VIEWER_COUNT_CAP reads each, at worst. */
const SNAPSHOT_BATCH = 4;

/** Users removed per transaction when a finished session's room is cleared. */
const CLEAR_BATCH = 100;

/** A tab's token: 16 to 64 URL-safe characters (src/lib/live/heartbeat.ts makes 32). */
const TAB_TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

/** What a session patch that makes it final also sets (closeViewerRoom does the rest). */
export const FINAL_VIEWER_FIELDS = { viewerCount: 0 } as const;

type RoomId = Id<"live_stream_sessions">;
/** A signed-in viewer's user ID, or `anon:<tab token>`. */
type ViewerKey = Id<"users"> | `anon:${string}`;

const presence = new Presence<RoomId, ViewerKey>(components.presence);

export function isTabToken(token: string): boolean {
  return TAB_TOKEN.test(token);
}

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
    const { sessionToken } = await presence.heartbeat(ctx, sessionId, viewer, tabSessionId(sessionId, viewer, tabToken), HEARTBEAT_INTERVAL_MS);
    await presence.disconnect(ctx, sessionToken);
  },

  /** How many distinct viewers are watching now, up to VIEWER_COUNT_CAP. */
  async count(ctx: QueryCtx | MutationCtx, sessionId: RoomId): Promise<number> {
    return (await presence.listRoom(ctx, sessionId, true, VIEWER_COUNT_CAP)).length;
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
 * The cron (convex/crons.ts, every 10 s): each session on air (`live`, `reconnecting`)
 * gets its room's count. `viewerCount` is patched only when it changed, `peakViewerCount`
 * only when it rose; an unchanged session isn't written at all. A batch of sessions per
 * transaction, continuing until every session on air is done.
 */
export const snapshotViewerCounts = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.object({ checked: v.number(), written: v.number() }),
  handler: async (ctx, args) => {
    // `live` and `reconnecting` are neighbours in the index's string order, so one range
    // covers both; isOnAir still guards each row.
    const page = await ctx.db
      .query("live_stream_sessions")
      .withIndex("by_status_and_started", (q) => q.gte("status", "live").lte("status", "reconnecting"))
      .paginate({ numItems: SNAPSHOT_BATCH, cursor: args.cursor ?? null });
    let checked = 0;
    let written = 0;
    for (const session of page.page) {
      if (!isOnAir(session.status)) continue;
      checked += 1;
      const count = await viewerPresence.count(ctx, session._id);
      const changes: { viewerCount?: number; peakViewerCount?: number } = {};
      if (count !== session.viewerCount) changes.viewerCount = count;
      if (count > session.peakViewerCount) changes.peakViewerCount = count;
      if (changes.viewerCount === undefined && changes.peakViewerCount === undefined) continue;
      await ctx.db.patch("live_stream_sessions", session._id, changes);
      written += 1;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.live.presence.snapshotViewerCounts, { cursor: page.continueCursor });
    }
    return { checked, written };
  },
});
