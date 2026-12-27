// Reading notifications back: every row is checked again as its recipient sees things
// now, and dropped (not shown, never explained) when what it points at is gone or hidden,
// or its actor is no longer someone the recipient should hear from (Task 12 carry,
// Review Focus 2). The checks are memoised per actor, post and session for one read.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { authorAccessCache, canViewPostWith, hiddenAuthors, isSharedWith } from "../lib/visibility";
import { sessionAccess } from "../live/access";
import { profileForUser, toProfileView } from "../profiles/view";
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

/** The list and the bell use the same checks. Display fields are built only for the list. */
export function notificationVisibility(ctx: QueryCtx, viewer: Doc<"users">) {
  const isHidden = hiddenAuthors(ctx, viewer._id);
  const accessOf = authorAccessCache(ctx, viewer._id);

  const visibleActor = memo(async (actorId: Id<"users">) => {
    const [user, hidden] = await Promise.all([ctx.db.get("users", actorId), isHidden(actorId)]);
    if (user === null || user.status !== "active" || hidden) return null;
    const profile = await profileForUser(ctx, actorId);
    return profile === null ? null : { user, profile };
  });

  /** The post, when the viewer may see it now. */
  const visiblePost = memo(async (postId: Id<"posts">): Promise<Doc<"posts"> | null> => {
    const post = await ctx.db.get("posts", postId);
    if (post === null) return null;
    return canViewPostWith(await accessOf(post.authorId), viewer._id, post) || (await isSharedWith(ctx, viewer._id, post)) ? post : null;
  });

  /** The session, when the viewer may watch it now. */
  const visibleSession = memo(async (sessionId: Id<"live_stream_sessions">): Promise<Doc<"live_stream_sessions"> | null> => {
    const session = await ctx.db.get("live_stream_sessions", sessionId);
    if (session === null) return null;
    const access = await sessionAccess(ctx, viewer, session, { access: await accessOf(session.creatorId) });
    return access.kind === "granted" ? session : null;
  });

  return async (row: Doc<"notifications">) => {
    if (row.actorId === undefined) return null;
    const actor = await visibleActor(row.actorId);
    if (actor === null) return null;

    const post = row.postId === undefined ? null : await visiblePost(row.postId);
    if (row.postId !== undefined && post === null) return null;

    const comment = row.commentId === undefined ? null : await ctx.db.get("comments", row.commentId);
    if (row.commentId !== undefined && (comment === null || comment.deletedAt !== undefined || comment.postId !== post?._id)) return null;

    const session = row.sessionId === undefined ? null : await visibleSession(row.sessionId);
    if (row.sessionId !== undefined && session === null) return null;

    return { actor, post, comment, session };
  };
}

/** One reader per query run, so visibility checks and actor cards are reused within a page. */
export function notificationReader(ctx: QueryCtx, viewer: Doc<"users">): (row: Doc<"notifications">) => Promise<NotificationView | null> {
  const visible = notificationVisibility(ctx, viewer);
  const actorCard = memo(({ user, profile }: { user: Doc<"users">; profile: Doc<"profiles"> }) =>
    toProfileView(ctx, profile, user, viewer._id),
  );

  return async (row) => {
    const target = await visible(row);
    if (target === null) return null;
    const { actor, post, comment, session } = target;
    let reply = false;
    if (row.type === "comment" && comment !== null && post !== null) {
      if (row.reply !== undefined) reply = row.reply;
      else if (comment.parentId !== undefined) {
        // Legacy rows stored the thread's top comment, which is the best clue for replies.
        const parent = await ctx.db.get("comments", comment.parentId);
        reply = viewer._id !== post.authorId || parent?.authorId === viewer._id;
      }
    }

    const snippet = snippetOf(session ? session.title : comment ? comment.text : post?.text);
    return {
      notificationId: row._id,
      type: row.type,
      createdAt: row.createdAt,
      readAt: row.readAt ?? null,
      actor: await actorCard(actor),
      postId: row.postId ?? null,
      commentId: row.commentId ?? null,
      sessionId: row.sessionId ?? null,
      reply,
      snippet,
    };
  };
}
