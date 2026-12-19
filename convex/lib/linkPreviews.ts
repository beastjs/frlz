import { v, type Infer } from "convex/values";
import type { MutationCtx } from "../_generated/server";

const previewFields = {
  href: v.string(),
  title: v.optional(v.string()),
  description: v.optional(v.string()),
};

export const vStoredLinkPreview = v.object({ ...previewFields, imageId: v.optional(v.id("_storage")) });
export type StoredLinkPreview = Infer<typeof vStoredLinkPreview>;

export const vLinkPreview = v.object({ ...previewFields, imageUrl: v.union(v.string(), v.null()) });
export type LinkPreview = Infer<typeof vLinkPreview>;

export const vMessageTarget = v.union(
  v.object({ kind: v.literal("comment"), messageId: v.id("comments") }),
  v.object({ kind: v.literal("direct"), messageId: v.id("messages") }),
  v.object({ kind: v.literal("live"), messageId: v.id("live_stream_chat_messages") }),
);
export type MessageTarget = Infer<typeof vMessageTarget>;

export async function deletePreviewImage(ctx: MutationCtx, preview: StoredLinkPreview | undefined): Promise<void> {
  if (preview?.imageId !== undefined) await ctx.storage.delete(preview.imageId);
}
