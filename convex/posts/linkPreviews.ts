import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "../_generated/server";
import { deletePreviewImage, vStoredLinkPreview } from "../lib/linkPreviews";
import { takeLinkPreviewSlot } from "../lib/rateLimits";
import { canViewPost } from "../lib/visibility";
import { firstWebLink } from "../lib/webLinks";
import { scheduleShareCard } from "./shareCardStore";

export async function scheduleLinkPreview(ctx: MutationCtx, post: Doc<"posts">): Promise<void> {
  const href = firstWebLink(post.text ?? "");
  if (href === undefined || post.linkPreview?.href === href || !(await canViewPost(ctx, null, post))) return;
  if (!(await takeLinkPreviewSlot(ctx, post.authorId))) return;
  await ctx.scheduler.runAfter(0, internal.posts.linkPreviewFetch.fetchPreview, { postId: post._id, href });
}

async function stillNeedsPreview(ctx: QueryCtx, post: Doc<"posts">, href: string): Promise<boolean> {
  return post.linkPreview === undefined &&
    firstWebLink(post.text ?? "") === href &&
    await canViewPost(ctx, null, post);
}

export const shouldFetch = internalQuery({
  args: { postId: v.id("posts"), href: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { postId, href }) => {
    const post = await ctx.db.get("posts", postId);
    return post !== null && await stillNeedsPreview(ctx, post, href);
  },
});

export const save = internalMutation({
  args: { postId: v.id("posts"), preview: vStoredLinkPreview },
  returns: v.null(),
  handler: async (ctx, { postId, preview }) => {
    const post = await ctx.db.get("posts", postId);
    if (post !== null && await stillNeedsPreview(ctx, post, preview.href)) {
      await ctx.db.patch("posts", postId, { linkPreview: preview });
      await scheduleShareCard(ctx, postId);
    } else {
      await deletePreviewImage(ctx, preview);
    }
    return null;
  },
});
