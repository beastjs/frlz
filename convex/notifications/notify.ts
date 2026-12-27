// THE one way a notification is written. Every caller passes what happened and to whom;
// `notify` decides whether it is news, by the rules below, and inserts the row in the
// caller's own mutation. notifications.list checks visibility again when rows are read
// (notifications/view.ts), so a row written before a block or a privacy change still
// never shows anything it shouldn't.
//
// Skipped, with nothing written (pre-flight rulings, Task 20):
// - the recipient is the actor;
// - the recipient or the actor isn't active (the actor also needs a username);
// - a block either way between them, or the recipient muted the actor;
// - the recipient's in-app preference for the type is off;
// - the recipient can't see the post, comment or session it is about (`canViewPost`,
//   `sessionAccess`), so a mention in a followers-only post never tells a non-follower;
// - dedupe (`by_user_type_actor_target`): a like, repost, follow, follow request or
//   private share from the same actor on the same target within DEDUPE_WINDOW_MS, and a mention or a
//   live_started for the same post, comment or session ever.
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { NotificationType } from "../lib/validators";
import { canViewPost, isBlockedEither, isMuted } from "../lib/visibility";
import { sessionAccess } from "../live/access";
import { profileForUser } from "../profiles/view";
import { wants } from "./preferences";

export type NotifyArgs = {
  /** Who is told. */
  userId: Id<"users">;
  type: NotificationType;
  /** Who did it. Every MVP type has one. */
  actorId?: Id<"users">;
  postId?: Id<"posts">;
  /** A comment's notifications carry its post too. */
  commentId?: Id<"comments">;
  sessionId?: Id<"live_stream_sessions">;
  /** A `comment`: whether it answers the recipient's own comment (stored as `reply`). */
  reply?: boolean;
};

/** Toggling these (react, clear, react) is told once a week at most. */
export const DEDUPE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const WINDOWED: ReadonlySet<NotificationType> = new Set(["like", "repost", "follow", "follow_request", "post_share"]);
/** Told once per post, comment or session, ever. */
const ONCE: ReadonlySet<NotificationType> = new Set(["mention", "live_started"]);

/** What the dedupe rules key on: the comment, else the post, else the session, else "-". */
export function targetKeyOf(args: Pick<NotifyArgs, "postId" | "commentId" | "sessionId">): string {
  return args.commentId ?? args.postId ?? args.sessionId ?? "-";
}

const isActive = (user: Doc<"users"> | null): user is Doc<"users"> => user !== null && user.status === "active";

/** Whether an earlier row makes this one a repeat (see the file header). */
async function isRepeat(ctx: MutationCtx, args: NotifyArgs, targetKey: string, now: number): Promise<boolean> {
  if (!WINDOWED.has(args.type) && !ONCE.has(args.type)) return false;
  const last = await ctx.db
    .query("notifications")
    .withIndex("by_user_type_actor_target", (q) =>
      q.eq("userId", args.userId).eq("type", args.type).eq("actorId", args.actorId).eq("targetKey", targetKey),
    )
    .order("desc")
    .first();
  if (last === null) return false;
  return ONCE.has(args.type) || now - last.createdAt < DEDUPE_WINDOW_MS;
}

/** Whether `recipient` may see everything the notification points at. */
async function canSeeTarget(ctx: MutationCtx, recipient: Doc<"users">, args: NotifyArgs): Promise<boolean> {
  if (args.postId !== undefined) {
    const post = await ctx.db.get("posts", args.postId);
    if (post === null || !(await canViewPost(ctx, recipient._id, post))) return false;
  }
  if (args.commentId !== undefined) {
    const comment = await ctx.db.get("comments", args.commentId);
    if (comment === null || comment.deletedAt !== undefined || comment.postId !== args.postId) return false;
  }
  if (args.sessionId !== undefined) {
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null || (await sessionAccess(ctx, recipient, session)).kind !== "granted") return false;
  }
  return true;
}

/**
 * Tells `args.userId` about something, unless one of the rules in the file header says
 * not to. Returns whether a row was written. Safe to call again for the same event.
 */
export async function notify(ctx: MutationCtx, args: NotifyArgs): Promise<boolean> {
  if (args.actorId === args.userId) return false;
  const now = Date.now();
  const targetKey = targetKeyOf(args);
  if (await isRepeat(ctx, args, targetKey, now)) return false;
  const recipient = await ctx.db.get("users", args.userId);
  if (!isActive(recipient)) return false;
  if (!(await wants(ctx, recipient._id, args.type, "inApp"))) return false;
  if (args.actorId !== undefined) {
    const [actor, actorProfile, blocked, muted] = await Promise.all([
      ctx.db.get("users", args.actorId),
      profileForUser(ctx, args.actorId),
      isBlockedEither(ctx, recipient._id, args.actorId),
      isMuted(ctx, recipient._id, args.actorId),
    ]);
    if (!isActive(actor) || actorProfile === null || blocked || muted) return false;
  }
  if (!(await canSeeTarget(ctx, recipient, args))) return false;
  await ctx.db.insert("notifications", {
    userId: args.userId,
    type: args.type,
    ...(args.actorId === undefined ? {} : { actorId: args.actorId }),
    ...(args.postId === undefined ? {} : { postId: args.postId }),
    ...(args.commentId === undefined ? {} : { commentId: args.commentId }),
    ...(args.sessionId === undefined ? {} : { sessionId: args.sessionId }),
    ...(args.type === "comment" ? { reply: args.reply ?? false } : {}),
    targetKey,
    createdAt: now,
  });
  return true;
}

/** What one recipient of a new comment qualifies for. */
type CommentRecipient = { mention: boolean; comment: boolean; reply: boolean };

/**
 * Who a new comment tells, and what: one notification per recipient. A `mention` beats a
 * `comment`, unless the recipient turned Mentions off, when they get the `comment` they
 * also qualify for (if any). `notifyAll` writes them.
 */
export class Recipients {
  private readonly byUser = new Map<Id<"users">, CommentRecipient>();

  private entry(userId: Id<"users">): CommentRecipient {
    let entry = this.byUser.get(userId);
    if (entry === undefined) {
      entry = { mention: false, comment: false, reply: false };
      this.byUser.set(userId, entry);
    }
    return entry;
  }

  /** Mentioned in the comment. */
  mentioned(userId: Id<"users">): void {
    this.entry(userId).mention = true;
  }

  /** The post's author (`reply: false`) or the author of the comment answered (`reply: true`). */
  commentedTo(userId: Id<"users">, reply: boolean): void {
    const entry = this.entry(userId);
    entry.comment = true;
    entry.reply ||= reply;
  }

  entries(): [Id<"users">, CommentRecipient][] {
    return [...this.byUser.entries()];
  }
}

/** `notify` for each of `recipients` (see `Recipients`), with the rest of `args` shared. */
export async function notifyAll(
  ctx: MutationCtx,
  recipients: Recipients,
  args: Omit<NotifyArgs, "userId" | "type" | "reply">,
): Promise<void> {
  for (const [userId, entry] of recipients.entries()) {
    if (entry.mention && (!entry.comment || (await wants(ctx, userId, "mention", "inApp")))) {
      await notify(ctx, { ...args, userId, type: "mention" });
    } else if (entry.comment) {
      await notify(ctx, { ...args, userId, type: "comment", reply: entry.reply });
    }
  }
}
