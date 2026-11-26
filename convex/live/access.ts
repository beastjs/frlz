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
// - Otherwise `granted`. Public playback (no token) only for a public session on a public
//   account; everything else plays signed.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { authorAccess, canViewPostWith, type AuthorAccess } from "../lib/visibility";
import { profileForUser } from "../profiles/view";
import { isFinal } from "./status";

export type SessionAccess =
  | { kind: "hidden" }
  | { kind: "denied"; reason: "followers_only" | "banned" }
  | { kind: "granted"; isCreator: boolean; publicPlayback: boolean };

/** How many ban rows one creator–viewer pair is read for (a ban plus a few timeouts). */
const BAN_ROWS = 50;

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
  const bans = await ctx.db
    .query("live_stream_bans")
    .withIndex("by_creator_and_user", (q) => q.eq("creatorId", session.creatorId).eq("userId", viewerId))
    .take(BAN_ROWS);
  return bans.some(
    (ban) => (ban.sessionId === undefined || ban.sessionId === session._id) && (ban.expiresAt === undefined || ban.expiresAt > now),
  );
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
  const publicPlayback = session.visibility === "public" && profile !== null && !profile.isPrivate;
  if (viewerId === session.creatorId) return { kind: "granted", isCreator: true, publicPlayback };
  if (creator === null || creator.status === "deleted" || profile === null) return { kind: "hidden" };
  if (viewer?.role === "admin") return { kind: "granted", isCreator: false, publicPlayback };
  if (access.blocked || session.visibility === "private" || neverWentLive(session)) return { kind: "hidden" };
  if (viewerId !== null && (await isBannedFrom(ctx, viewerId, session, opts.now ?? Date.now()))) {
    return { kind: "denied", reason: "banned" };
  }
  const asPost = { authorId: session.creatorId, visibility: session.visibility, status: "published" as const };
  if (!canViewPostWith(access, viewerId, asPost)) return { kind: "denied", reason: "followers_only" };
  return { kind: "granted", isCreator: false, publicPlayback };
}
