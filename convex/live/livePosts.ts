// The announcement when a broadcast first goes live. It takes the session's audience,
// fans out like any post, and links to the same broadcast after it ends.
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { enqueueFanOut, widensFeedAudience } from "../feed/pool";
import type { PostVisibility } from "../lib/validators";
import { postCounter, postsKey } from "../posts/counters";
import { scheduleShareCard } from "../posts/shareCardStore";
import { syncHashtags, syncMentions } from "../posts/write";

function postsOfSession(ctx: QueryCtx, sessionId: Id<"live_stream_sessions">): Promise<Doc<"posts">[]> {
  // A session has at most one announcement and may have a legacy replay post.
  return ctx.db
    .query("posts")
    .withIndex("by_live_session", (q) => q.eq("liveSessionId", sessionId))
    .take(10);
}

/**
 * Publishes the session's announcement once, with the session title as its text.
 */
export async function ensureLiveAnnouncement(ctx: MutationCtx, session: Doc<"live_stream_sessions">): Promise<void> {
  const posts = await postsOfSession(ctx, session._id);
  if (posts.some((post) => post.type === "live_announcement")) return;
  const postId = await ctx.db.insert("posts", {
    authorId: session.creatorId,
    type: "live_announcement",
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
  await scheduleShareCard(ctx, postId);
}

/** Call when what a session's cards show changes: its state, title, thumbnail or audience. */
export async function refreshSessionCards(ctx: MutationCtx, sessionId: Id<"live_stream_sessions">): Promise<void> {
  for (const post of await postsOfSession(ctx, sessionId)) {
    if (post.deletedAt === undefined && post.status === "published") await scheduleShareCard(ctx, post._id);
  }
}

/**
 * A session's posts follow its audience: when live.updateSession changes the visibility,
 * its announcement and any legacy replay post (if still visible) change with it, in the
 * same mutation. They move between the creator's per-visibility counts, and a wider
 * audience is fanned out again, as posts.update does; a narrower one is enforced when
 * feeds are read.
 */
export async function followSessionVisibility(
  ctx: MutationCtx,
  sessionId: Id<"live_stream_sessions">,
  visibility: PostVisibility,
): Promise<void> {
  const rows = await postsOfSession(ctx, sessionId);
  for (const post of rows) {
    if (post.deletedAt !== undefined || post.status === "removed" || post.visibility === visibility) continue;
    await ctx.db.patch("posts", post._id, { visibility });
    await postCounter.dec(ctx, postsKey(post.authorId, post.visibility));
    await postCounter.inc(ctx, postsKey(post.authorId, visibility));
    if (widensFeedAudience(post.visibility, visibility)) await enqueueFanOut(ctx, post._id);
  }
}
