"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { fetchOpenGraphPreview } from "./linkPreviewFetch";
import { vMessageTarget } from "./linkPreviews";

export const fetchPreview = internalAction({
  args: { target: vMessageTarget, href: v.string() },
  returns: v.null(),
  handler: async (ctx, { target, href }) => {
    if (!await ctx.runQuery(internal.lib.messageLinkPreviews.shouldFetch, { target, href })) return null;
    const preview = await fetchOpenGraphPreview(ctx, href);
    if (preview === null) return null;
    try {
      await ctx.runMutation(internal.lib.messageLinkPreviews.save, { target, preview });
    } catch (error) {
      if (preview.imageId !== undefined) await ctx.storage.delete(preview.imageId);
      throw error;
    }
    return null;
  },
});
