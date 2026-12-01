// Taking a repost away: shared by reposts.remove (undo) and posts.remove (the repost's
// own menu). A repost has no content to keep for moderation, so its row is deleted.
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { enqueuePostCleanup } from "../feed/pool";
import { repostCounter, repostsKey } from "./counters";

export async function deleteRepost(ctx: MutationCtx, repost: Doc<"posts">): Promise<void> {
  if (repost.repostOfId === undefined) throw new Error("deleteRepost needs a repost");
  await ctx.db.delete("posts", repost._id);
  if (repost.status !== "removed") await repostCounter.dec(ctx, repostsKey(repost.repostOfId));
  // Its feed rows go too (removePostItems treats a missing post as gone).
  await enqueuePostCleanup(ctx, repost._id);
}
