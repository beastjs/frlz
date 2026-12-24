// Share cards kept ready. Convex can take seconds to start the code that draws one, longer than
// a platform may wait, so a card is drawn when its post changes, not when its link is shared.
// Only an up-to-date card is served (posts/share.ts#card), and only while the post is public.
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "../_generated/server";
import { takeShareCard } from "../lib/rateLimits";
import { shareCard } from "./share";

/** Posts per batch of `prepareExisting`, and the time between two of its drawings. */
const EXISTING_BATCH = 20;
const EXISTING_GAP_MS = 1_500;

export async function storedCard(ctx: QueryCtx, postId: Id<"posts">): Promise<Doc<"share_cards"> | null> {
  return await ctx.db.query("share_cards").withIndex("by_post", (q) => q.eq("postId", postId)).unique();
}

export async function deleteShareCard(ctx: MutationCtx, postId: Id<"posts">): Promise<void> {
  const stored = await storedCard(ctx, postId);
  if (stored === null) return;
  await ctx.storage.delete(stored.imageId);
  await ctx.db.delete("share_cards", stored._id);
}

/** Call after anything a post's card shows has changed. Apart from the change, so a card can never undo it. */
export async function scheduleShareCard(ctx: MutationCtx, postId: Id<"posts">): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.posts.shareCardStore.prepare, { postId });
}

/** Has the post's card drawn, unless the stored one is up to date. A post that can't have one loses it. */
export const prepare = internalMutation({
  args: { postId: v.id("posts") },
  returns: v.null(),
  handler: async (ctx, { postId }) => {
    const current = await shareCard(ctx, postId);
    if (current === null) {
      await deleteShareCard(ctx, postId);
      return null;
    }
    if ((await storedCard(ctx, current.postId))?.version === current.version) return null;
    // Past the limit it is drawn when first asked for.
    if (await takeShareCard(ctx, current.postId)) {
      await ctx.scheduler.runAfter(0, internal.posts.shareCardRender.render, { postId: current.postId });
    }
    return null;
  },
});

/** Keeps a drawn card, or deletes its file when the post has changed since. */
export const save = internalMutation({
  args: { postId: v.id("posts"), version: v.string(), imageId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, { postId, version, imageId }) => {
    const current = await shareCard(ctx, postId);
    if (current?.version !== version) {
      await ctx.storage.delete(imageId);
      return null;
    }
    await deleteShareCard(ctx, postId);
    await ctx.db.insert("share_cards", { postId, version, imageId });
    return null;
  },
});

/** Prepares every existing post's card, a few at a time. For posts older than stored cards, or a new CARD_DESIGN. */
export const prepareExisting = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db.query("posts").order("desc").paginate({ numItems: EXISTING_BATCH, cursor });
    const posts = page.filter((post) => post.repostOfId === undefined && post.status === "published" && post.deletedAt === undefined);
    for (const [index, post] of posts.entries()) {
      await ctx.scheduler.runAfter(index * EXISTING_GAP_MS, internal.posts.shareCardStore.prepare, { postId: post._id });
    }
    if (!isDone) {
      await ctx.scheduler.runAfter(posts.length * EXISTING_GAP_MS, internal.posts.shareCardStore.prepareExisting, { cursor: continueCursor });
    }
    return null;
  },
});
