import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { deletePreviewImage } from "../lib/linkPreviews";

export async function markChatMessageDeleted(ctx: MutationCtx, message: Doc<"live_stream_chat_messages">, actorId: Id<"users">): Promise<void> {
  await deletePreviewImage(ctx, message.linkPreview);
  await ctx.db.patch("live_stream_chat_messages", message._id, {
    deletedAt: Date.now(), deletedBy: actorId, linkPreview: undefined,
  });
}
