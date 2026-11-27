// Reading notifications back: every row is checked again as its recipient sees things
// now, and dropped (not shown, never explained) when what it points at is gone or hidden,
// or its actor is no longer someone the recipient should hear from (Task 12 carry,
// Review Focus 2). The checks are memoised per actor, post and session for one read.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { profileCard } from "../graph/people";
import { authorAccessCache, canViewPostWith, hiddenAuthors } from "../lib/visibility";
import { sessionAccess } from "../live/access";
import type { ProfileView } from "../profiles/types";
import type { NotificationView } from "./types";

/** How long a snippet may be, in characters. */
export const SNIPPET_MAX = 120;

/** `text` on one line, cut to SNIPPET_MAX with an ellipsis; null when there is none. */
export function snippetOf(text: string | undefined): string | null {
  const line = (text ?? "").replace(/\s+/g, " ").trim();
  if (line === "") return null;
  const chars = [...line];
  return chars.length <= SNIPPET_MAX ? line : `${chars.slice(0, SNIPPET_MAX - 1).join("").trimEnd()}…`;
}

function memo<K, V>(load: (key: K) => Promise<V>): (key: K) => Promise<V> {
  const cache = new Map<K, Promise<V>>();
  return (key) => {
    let value = cache.get(key);
    if (value === undefined) {
      value = load(key);
      cache.set(key, value);
    }
    return value;
  };
}

/**
 * Whether `viewer` should still hear from an actor: they are active, and not blocked
 * either way or muted. Memoised per actor for one query run. Shared by the list and the
 * unread count, so the bell never counts what the list leaves out for its actor.
 */
export function actorCheck(ctx: QueryCtx, viewer: Doc<"users">): (actorId: Id<"users">) => Promise<boolean> {
  const isHidden = hiddenAuthors(ctx, viewer._id);
  return memo(async (actorId: Id<"users">): Promise<boolean> => {
    const [actor, hidden] = await Promise.all([ctx.db.get("users", actorId), isHidden(actorId)]);
    return actor !== null && actor.status === "active" && !hidden;
  });
}

/**
 * A reader for `viewer`'s notifications: each row becomes its NotificationView, or null
 * when it should no longer show. One reader per query run; never keep it across runs.
 */
export function notificationReader(ctx: QueryCtx, viewer: Doc<"users">): (row: Doc<"notifications">) => Promise<NotificationView | null> {
  const actorOk = actorCheck(ctx, viewer);
  const accessOf = authorAccessCache(ctx, viewer._id);

  /** The actor's card, or null: not active, no username, blocked either way or muted. */
  const actorCard = memo(async (actorId: Id<"users">): Promise<ProfileView | null> => {
    if (!(await actorOk(actorId))) return null;
    return await profileCard(ctx, actorId, viewer._id);
  });

  /** The post, when the viewer may see it now. */
  const visiblePost = memo(async (postId: Id<"posts">): Promise<Doc<"posts"> | null> => {
    const post = await ctx.db.get("posts", postId);
    if (post === null) return null;
    return canViewPostWith(await accessOf(post.authorId), viewer._id, post) ? post : null;
  });

  /** The session, when the viewer may watch it now. */
  const visibleSession = memo(async (sessionId: Id<"live_stream_sessions">): Promise<Doc<"live_stream_sessions"> | null> => {
    const session = await ctx.db.get("live_stream_sessions", sessionId);
    if (session === null) return null;
    const access = await sessionAccess(ctx, viewer, session, { access: await accessOf(session.creatorId) });
    return access.kind === "granted" ? session : null;
  });

  return async (row) => {
    if (row.actorId === undefined) return null;
    const actor = await actorCard(row.actorId);
    if (actor === null) return null;
    let snippet: string | null = null;
    let reply = false;

    const post = row.postId === undefined ? null : await visiblePost(row.postId);
    if (row.postId !== undefined && post === null) return null;
    if (post !== null) snippet = snippetOf(post.text);

    if (row.commentId !== undefined) {
      const comment = await ctx.db.get("comments", row.commentId);
      if (comment === null || comment.deletedAt !== undefined || post === null) return null;
      snippet = snippetOf(comment.text);
      if (row.type === "comment") {
        if (row.reply !== undefined) reply = row.reply;
        else if (comment.parentId !== undefined) {
          // A row from before `reply` was stored. Only the post's author and the author
          // of the comment answered are told of a comment, so anyone else was answered;
          // the post's author is taken as answered when they wrote the thread's top
          // comment (wrong for a reply to a reply under it, hence the stored field).
          const parent = await ctx.db.get("comments", comment.parentId);
          reply = viewer._id !== post.authorId || parent?.authorId === viewer._id;
        }
      }
    }

    if (row.sessionId !== undefined) {
      const session = await visibleSession(row.sessionId);
      if (session === null) return null;
      snippet = snippetOf(session.title);
    }

    return {
      notificationId: row._id,
      type: row.type,
      createdAt: row.createdAt,
      readAt: row.readAt ?? null,
      actor,
      postId: row.postId ?? null,
      commentId: row.commentId ?? null,
      sessionId: row.sessionId ?? null,
      reply,
      snippet,
    };
  };
}
