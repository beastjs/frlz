// THE rule for who may watch a broadcast. live.getForViewer, live.getPlaybackToken, the
// /live list, the profile's Live badge and Replays all ask `sessionAccess` and never
// re-derive it.
//
// A session is treated as a post by its creator with the session's visibility, through
// lib/visibility.ts, so private accounts, follows and blocks behave exactly as they do for
// posts. Bans from the creator's streams are added on top.
//
// - The creator and admins always have access.
// - `hidden` (the API answers null, exactly like a missing session): a block in either
//   direction, a `private` session, a creator who is deleted or has no username, and a
//   broadcast that never went live (closed before live, or discarded).
// - `denied` `banned`: a channel ban (no `sessionId`) or one on this session, that has no
//   `expiresAt` or one later than now.
// - `denied` `followers_only`: a followers session, or any session of a private account,
//   when the viewer doesn't follow the creator.
// - Otherwise `granted`. Every grant plays signed (playback is signed-only, Task 15
//   review C1), through live.getPlaybackToken.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { authorAccess, canViewPostWith, type AuthorAccess } from "../lib/visibility";
import { profileForUser } from "../profiles/view";
import { isFinal } from "./status";

export type SessionAccess =
  | { kind: "hidden" }
  | { kind: "denied"; reason: "followers_only" | "banned" }
  | { kind: "granted"; isCreator: boolean };

/**
 * How many of a pair's newest rows each ban read looks at: a channel ban is found among
 * the newest channel-wide rows, a timeout among this session's newest, so old expired
 * timeouts can't hide either (Task 15 review M2).
 */
const BAN_ROWS = 20;

/**
 * Whether `viewerId` is banned from `session` now. `now` is server time: a query reads
 * the clock once, so a timeout that runs out while a page is open lifts on its next
 * re-run (any change to the session, a reload), not at the exact second.
 */
export async function isBannedFrom(
  ctx: QueryCtx,
  viewerId: Id<"users">,
  session: Doc<"live_stream_sessions">,
  now: number,
): Promise<boolean> {
  const newest = (sessionId: Id<"live_stream_sessions"> | undefined) =>
    ctx.db
      .query("live_stream_bans")
      .withIndex("by_creator_user_session", (q) => q.eq("creatorId", session.creatorId).eq("userId", viewerId).eq("sessionId", sessionId))
      .order("desc")
      .take(BAN_ROWS);
  const [channelBans, sessionBans] = await Promise.all([newest(undefined), newest(session._id)]);
  return [...channelBans, ...sessionBans].some((ban) => ban.expiresAt === undefined || ban.expiresAt > now);
}

/** True for a broadcast that ended without ever going live: nothing to watch, and nobody else's business. */
function neverWentLive(session: Doc<"live_stream_sessions">): boolean {
  return session.endedReason === "never_live" || (isFinal(session.status) && session.startedAt === undefined);
}

export interface SessionAccessOptions {
  /** `authorAccess(ctx, viewer, session.creatorId)` when the caller already has it (lists memoise it). */
  access?: AuthorAccess;
  /** Server time for ban expiry; defaults to Date.now(). */
  now?: number;
}

/** Who `viewer` (null when signed out) is to `session`: see the file header. */
export async function sessionAccess(
  ctx: QueryCtx,
  viewer: Doc<"users"> | null,
  session: Doc<"live_stream_sessions">,
  opts: SessionAccessOptions = {},
): Promise<SessionAccess> {
  const viewerId = viewer?._id ?? null;
  const [creator, profile, access] = await Promise.all([
    ctx.db.get("users", session.creatorId),
    profileForUser(ctx, session.creatorId),
    opts.access ?? authorAccess(ctx, viewerId, session.creatorId),
  ]);
  if (viewerId === session.creatorId) return { kind: "granted", isCreator: true };
  if (creator === null || creator.status === "deleted" || profile === null) return { kind: "hidden" };
  // Admins come before the block and private checks on purpose (Task 15 review M6: an
  // accepted moderation exception). A creator who blocked an admin, or a private
  // broadcast, must still be reviewable. Making posts follow the same rule is Task 25's.
  if (viewer?.role === "admin") return { kind: "granted", isCreator: false };
  if (access.blocked || session.visibility === "private" || neverWentLive(session)) return { kind: "hidden" };
  if (viewerId !== null && (await isBannedFrom(ctx, viewerId, session, opts.now ?? Date.now()))) {
    return { kind: "denied", reason: "banned" };
  }
  const asPost = { authorId: session.creatorId, visibility: session.visibility, status: "published" as const };
  if (!canViewPostWith(access, viewerId, asPost)) return { kind: "denied", reason: "followers_only" };
  return { kind: "granted", isCreator: false };
}
