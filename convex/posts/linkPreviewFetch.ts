"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { fetchOpenGraphPreview } from "../lib/linkPreviewFetch";

export const fetchPreview = internalAction({
  args: { postId: v.id("posts"), href: v.string() },
  returns: v.null(),
  handler: async (ctx, { postId, href }) => {
    if (!await ctx.runQuery(internal.posts.linkPreviews.shouldFetch, { postId, href })) return null;
    const preview = await fetchOpenGraphPreview(ctx, href);
    if (preview === null) return null;
    try {
      await ctx.runMutation(internal.posts.linkPreviews.save, { postId, preview });
    } catch (error) {
      if (preview.imageId !== undefined) await ctx.storage.delete(preview.imageId);
      throw error;
    }
    return null;
  },
});
