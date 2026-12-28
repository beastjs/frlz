import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { markChatMessageDeleted } from "../chat/write";
import { deleteComment } from "../comments/write";
import { enqueuePostCleanup } from "../feed/pool";
import { fail } from "../lib/errors";
import { deletePreviewImage } from "../lib/linkPreviews";
import { holdAndFinishSession, openSessionOf } from "../live/channel";
import { isFinal } from "../live/status";
import { postCounter, postsKey } from "../posts/counters";
import { deleteShareCard } from "../posts/shareCardStore";
import { syncHashtags, syncMentions } from "../posts/write";
import { syncReel } from "../reels/list";
import { repostCounter, repostsKey } from "../reposts/counters";
import { setUserStatus } from "../users/status";
import type { reportTarget } from "./reportTarget";

type Target = NonNullable<Awaited<ReturnType<typeof reportTarget>>>;
type Disposition = "hidden" | "removed";

export async function requireAccount(ctx: MutationCtx, userId: Id<"users">): Promise<Doc<"users">> {
  const account = await ctx.db.get("users", userId);
  if (account === null || account.status === "deleted") return fail("NOT_FOUND");
  return account;
}

/** Moderators can act on members. Admins can additionally act on moderators. */
export async function suspendAccount(ctx: MutationCtx, actor: Doc<"users">, account: Doc<"users">): Promise<boolean> {
  if (account._id === actor._id || account.role === "admin" || (actor.role === "moderator" && account.role === "moderator")) {
    return fail("FORBIDDEN", "You can't suspend this account.");
  }
  if (account.status === "suspended") return false;
  await setUserStatus(ctx, account._id, "suspended");
  const session = await openSessionOf(ctx, account._id);
  if (session !== null) await holdAndFinishSession(ctx, session);
  return true;
}

async function suppressPost(ctx: MutationCtx, post: Doc<"posts">, disposition: Disposition): Promise<void> {
  if (post.deletedAt !== undefined || post.moderationDisposition === "removed") return;
  if (post.status === "removed" && (post.moderationDisposition !== "hidden" || disposition !== "removed")) return;
  await deletePreviewImage(ctx, post.linkPreview);
  await deleteShareCard(ctx, post._id);
  await ctx.db.patch("posts", post._id, { status: "removed", moderationDisposition: disposition, linkPreview: undefined });
  await syncReel(ctx, post._id);
  if (post.status === "removed") return;
  await syncHashtags(ctx, post, "");
  await syncMentions(ctx, post, "");
  if (post.repostOfId !== undefined) {
    await repostCounter.dec(ctx, repostsKey(post.repostOfId));
  } else if (post.status === "published") {
    await postCounter.dec(ctx, postsKey(post.authorId, post.visibility));
  }
  await enqueuePostCleanup(ctx, post._id);
}

export async function suppressTarget(ctx: MutationCtx, actor: Doc<"users">, target: Target, disposition: Disposition): Promise<void> {
  const account = await ctx.db.get("users", target.userId);
  if (actor.role === "moderator" && account !== null && account.role !== "user") return fail("FORBIDDEN");
  switch (target.type) {
    case "user":
      return fail("VALIDATION", "Suspend an account to take action on it.");
    case "post":
      return await suppressPost(ctx, target.row, disposition);
    case "comment":
      return await deleteComment(ctx, target.row);
    case "chat_message":
      if (target.row.deletedAt === undefined) {
        await markChatMessageDeleted(ctx, target.row, actor._id);
      }
      return;
    case "live_session": {
      const session = target.row;
      if (session.moderationDisposition === "removed") return;
      if (disposition === "removed" && !isFinal(session.status) && actor.role !== "admin") return fail("FORBIDDEN");
      await ctx.db.patch("live_stream_sessions", session._id, { moderationDisposition: disposition, listed: false, updatedAt: Date.now() });
      if (disposition === "removed") await holdAndFinishSession(ctx, session);
      const posts = await ctx.db.query("posts").withIndex("by_live_session", (q) => q.eq("liveSessionId", session._id)).take(10);
      for (const post of posts) await suppressPost(ctx, post, disposition);
      return;
    }
  }
}
