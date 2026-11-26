// A broadcast's two posts: the `live_announcement` when it first goes live and the
// `replay` once its recording is ready. At most one of each per session, however often
// Mux repeats itself (looked up by `by_live_session`). Each takes the session's audience
// and the creator as author, and fans out like any post, so a private session's posts
// reach only the creator.
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { enqueueFanOut } from "../feed/pool";
import { postCounter, postsKey } from "../posts/counters";
import { syncHashtags, syncMentions } from "../posts/write";

export type LivePostType = "live_announcement" | "replay";

/** The session's post of `type`, or null. A session has at most one of each. */
export async function livePostOf(
  ctx: QueryCtx,
  sessionId: Id<"live_stream_sessions">,
  type: LivePostType,
): Promise<Doc<"posts"> | null> {
  // Reposts don't carry `liveSessionId`, so these are the session's own posts: two at most.
  const rows = await ctx.db
    .query("posts")
    .withIndex("by_live_session", (q) => q.eq("liveSessionId", sessionId))
    .take(10);
  return rows.find((row) => row.type === type) ?? null;
}

/**
 * Publishes the session's post of `type` unless it has one: the session title as its text
 * (hashtags and mentions recorded as for any post), counted on the creator's profile and
 * fanned out. Returns the post's ID either way.
 */
export async function ensureLivePost(ctx: MutationCtx, session: Doc<"live_stream_sessions">, type: LivePostType): Promise<Id<"posts">> {
  const existing = await livePostOf(ctx, session._id, type);
  if (existing !== null) return existing._id;
  const postId = await ctx.db.insert("posts", {
    authorId: session.creatorId,
    type,
    text: session.title,
    visibility: session.visibility,
    status: "published",
    liveSessionId: session._id,
    createdAt: Date.now(),
  });
  const post = (await ctx.db.get("posts", postId))!;
  await syncHashtags(ctx, post, session.title);
  await syncMentions(ctx, post, session.title);
  await postCounter.inc(ctx, postsKey(session.creatorId, session.visibility));
  await enqueueFanOut(ctx, postId);
  return postId;
}

/**
 * The replay post, once both are true: the session has ended (after it went live) and its
 * recording is ready (`replayStatus`). Called whenever either changes: an `idle`, an app
 * End, and the asset events. Safe to call again.
 */
export async function maybePublishReplay(ctx: MutationCtx, session: Doc<"live_stream_sessions">): Promise<void> {
  if (session.status !== "ended" || session.startedAt === undefined || session.replayStatus !== "ready") return;
  await ensureLivePost(ctx, session, "replay");
}
