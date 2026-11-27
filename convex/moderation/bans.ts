// Reading a channel's bans (Task 19). A ban is a `live_stream_bans` row that isn't a
// timeout (live/access.ts `isBan`), including rows written before Task 19 without `kind`.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { isActive, isBan } from "../live/access";

/** Rows read per user and channel: a user has a ban or two, plus at most a timeout per session. */
const USER_ROWS = 100;

/** `userId`'s ban rows in `creatorId`'s channel, in force or not. */
export async function channelBanRows(ctx: QueryCtx, creatorId: Id<"users">, userId: Id<"users">): Promise<Doc<"live_stream_bans">[]> {
  const rows = await ctx.db
    .query("live_stream_bans")
    .withIndex("by_creator_and_user", (q) => q.eq("creatorId", creatorId).eq("userId", userId))
    .take(USER_ROWS);
  return rows.filter(isBan);
}

/**
 * Whether `userId` has a channel-wide ban in force in `creatorId`'s channel: no
 * `sessionId` (a row from before Task 19 scoped to one session doesn't count here).
 */
export async function isChannelBanned(ctx: QueryCtx, creatorId: Id<"users">, userId: Id<"users">, now: number): Promise<boolean> {
  return (await channelBanRows(ctx, creatorId, userId)).some((row) => row.sessionId === undefined && isActive(row, now));
}
