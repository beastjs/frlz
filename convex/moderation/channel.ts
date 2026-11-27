// Who may moderate a creator's channel (Task 19 pre-flight rulings), and the one place
// moderation actions are logged. Every moderation function asks these helpers itself:
// - the creator, and admins (who act everywhere), always;
// - a channel moderator (`live_stream_moderators`) in that creator's channel only, and
//   not while either has blocked the other;
// - nobody targets themselves, the creator or an admin, and a moderator never acts on
//   another moderator (moderation/rules.ts `canTarget`).
// Watching still comes first for anything about one broadcast: a moderator who can't
// watch it (a block, a private session) gets NOT_FOUND, exactly like a missing one.
import type { Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { fail } from "../lib/errors";
import { isBlockedEither } from "../lib/visibility";
import { sessionAccess } from "../live/access";
import { profileForUser } from "../profiles/view";
import { canTarget, reasonProblem, TARGET_REFUSED, type ChannelActor, type ModerationTarget } from "./rules";
import type { vModerationAction, vModerationDetail, vModerationTargetType } from "./schema";

/** Whether `userId` is listed as one of `creatorId`'s moderators (public: chat shows a badge). */
export async function isListedModerator(ctx: QueryCtx, creatorId: Id<"users">, userId: Id<"users">): Promise<boolean> {
  const row = await ctx.db
    .query("live_stream_moderators")
    .withIndex("by_creator_and_user", (q) => q.eq("creatorId", creatorId).eq("userId", userId))
    .first();
  return row !== null;
}

/**
 * Who `user` is in `creatorId`'s channel when they act there, or null when they may not
 * moderate it. The creator first, then admins, then a listed moderator who isn't in a
 * block with the creator.
 */
export async function channelActor(ctx: QueryCtx, user: Doc<"users">, creatorId: Id<"users">): Promise<ChannelActor | null> {
  if (user._id === creatorId) return "creator";
  if (user.role === "admin") return "admin";
  if (!(await isListedModerator(ctx, creatorId, user._id))) return null;
  return (await isBlockedEither(ctx, creatorId, user._id)) ? null : "moderator";
}

/** The channel's creator: `NOT_FOUND` when the account is missing or deleted. */
export async function requireCreator(ctx: QueryCtx, creatorId: Id<"users">): Promise<Doc<"users">> {
  const creator = await ctx.db.get("users", creatorId);
  if (creator === null || creator.status === "deleted") return fail("NOT_FOUND");
  return creator;
}

/**
 * For an action on a whole channel (`creatorId`, default the caller's own): the caller's
 * part in it. `NOT_FOUND` for a missing creator, `FORBIDDEN` unless the caller is its
 * creator, one of its moderators or an admin.
 */
export async function requireChannelActor(
  ctx: QueryCtx,
  user: Doc<"users">,
  creatorId: Id<"users"> | undefined,
): Promise<{ creatorId: Id<"users">; actor: ChannelActor }> {
  const id = creatorId ?? user._id;
  await requireCreator(ctx, id);
  const actor = await channelActor(ctx, user, id);
  if (actor === null) return fail("FORBIDDEN");
  return { creatorId: id, actor };
}

/**
 * For an action on one broadcast: the session and the caller's part in it. `NOT_FOUND`
 * when it is missing or the caller can't watch it (a block, a private session, a ban),
 * `FORBIDDEN` unless the caller is its creator, one of the channel's moderators or an admin.
 */
export async function requireSessionActor(
  ctx: QueryCtx,
  user: Doc<"users">,
  sessionId: Id<"live_stream_sessions">,
): Promise<{ session: Doc<"live_stream_sessions">; actor: ChannelActor }> {
  const session = await ctx.db.get("live_stream_sessions", sessionId);
  if (session === null) return fail("NOT_FOUND");
  if ((await sessionAccess(ctx, user, session)).kind !== "granted") return fail("NOT_FOUND");
  const actor = await channelActor(ctx, user, session.creatorId);
  if (actor === null) return fail("FORBIDDEN");
  return { session, actor };
}

/** The account an action targets: `NOT_FOUND` when it is missing or deleted. */
export async function requireTargetUser(ctx: QueryCtx, userId: Id<"users">): Promise<Doc<"users">> {
  const target = await ctx.db.get("users", userId);
  if (target === null || target.status === "deleted") return fail("NOT_FOUND");
  return target;
}

/** What canTarget needs to know about `target` when `actorId` acts in `creatorId`'s channel. */
export async function targetFacts(
  ctx: QueryCtx,
  actorId: Id<"users">,
  creatorId: Id<"users">,
  target: Doc<"users">,
): Promise<ModerationTarget> {
  return {
    isSelf: target._id === actorId,
    isCreator: target._id === creatorId,
    isAdmin: target.role === "admin",
    isModerator: await isListedModerator(ctx, creatorId, target._id),
  };
}

/**
 * Refuses an action `canTarget` forbids (yourself, the creator, an admin, or for a
 * moderator another moderator): `FORBIDDEN` TARGET_REFUSED, the same for all of them.
 */
export async function requireTargetable(
  ctx: QueryCtx,
  actor: ChannelActor,
  actorId: Id<"users">,
  creatorId: Id<"users">,
  target: Doc<"users">,
): Promise<void> {
  if (canTarget(actor, await targetFacts(ctx, actorId, creatorId, target))) return;
  fail("FORBIDDEN", TARGET_REFUSED);
}

/** A trimmed reason, or undefined when empty (and allowed to be): `VALIDATION` otherwise. */
export function cleanReason(reason: string | undefined, required: boolean): string | undefined {
  const trimmed = (reason ?? "").trim();
  const problem = reasonProblem(trimmed, required);
  if (problem !== null) return fail("VALIDATION", problem);
  return trimmed === "" ? undefined : trimmed;
}

export type ModerationAction = Infer<typeof vModerationAction>;

export type LogEntry = {
  moderatorId: Id<"users">;
  action: ModerationAction;
  creatorId?: Id<"users">;
  targetUserId?: Id<"users">;
  targetType?: Infer<typeof vModerationTargetType>;
  targetId?: string;
  detail?: Infer<typeof vModerationDetail>;
  reason?: string;
};

/**
 * Writes the action's one `moderation_logs` row. Call it in the action's own mutation.
 * Records whether the actor is an admin now (`byStaff`), for listLog's anonymity.
 */
export async function logAction(ctx: MutationCtx, entry: LogEntry): Promise<void> {
  const actor = await ctx.db.get("users", entry.moderatorId);
  const byStaff = actor?.role === "admin";
  // Optional fields are left out rather than written as undefined.
  const fields = Object.entries({ ...entry, byStaff, createdAt: Date.now() }).filter(([, value]) => value !== undefined);
  await ctx.db.insert("moderation_logs", Object.fromEntries(fields) as Omit<Doc<"moderation_logs">, "_id" | "_creationTime">);
}

/** Who someone is in moderation lists: their username, or null for a deleted account or one without one. */
export function usernames(ctx: QueryCtx): (userId: Id<"users"> | undefined) => Promise<string | null> {
  const cache = new Map<Id<"users">, Promise<string | null>>();
  return (userId) => {
    if (userId === undefined) return Promise.resolve(null);
    let name = cache.get(userId);
    if (name === undefined) {
      name = Promise.all([ctx.db.get("users", userId), profileForUser(ctx, userId)]).then(([user, profile]) =>
        user === null || user.status === "deleted" || profile === null ? null : profile.username,
      );
      cache.set(userId, name);
    }
    return name;
  };
}
