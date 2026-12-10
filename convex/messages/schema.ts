import { defineTable } from "convex/server";
import { v } from "convex/values";
import { vStoredLinkPreview } from "../lib/linkPreviews";

const attachmentFields = {
  name: v.string(),
  size: v.number(),
};

const vR2Image = v.object({ ...attachmentFields, r2Key: v.string(), isImage: v.literal(true) });
const vConvexFile = v.object({ ...attachmentFields, storageId: v.id("_storage"), isImage: v.optional(v.boolean()) });
export const vStoredMessageFile = v.union(vConvexFile, vR2Image);
export const vReservedMessageFile = v.union(v.object(attachmentFields), vR2Image);

export const messagesTables = {
  conversations: defineTable({
    // Sorting the participant IDs makes both directions resolve to the same row.
    firstUserId: v.id("users"),
    secondUserId: v.id("users"),
    lastMessageId: v.optional(v.id("messages")),
  }).index("by_firstUserId_and_secondUserId", ["firstUserId", "secondUserId"]),
  conversation_members: defineTable({
    userId: v.id("users"),
    conversationId: v.id("conversations"),
    lastMessageAt: v.number(),
    unread: v.boolean(),
  })
    .index("by_userId_and_conversationId", ["userId", "conversationId"])
    .index("by_userId_and_lastMessageAt", ["userId", "lastMessageAt"])
    .index("by_conversationId", ["conversationId"]),
  messages: defineTable({
    conversationId: v.id("conversations"),
    senderId: v.id("users"),
    text: v.string(),
    linkPreview: v.optional(vStoredLinkPreview),
    attachments: v.optional(v.array(vStoredMessageFile)),
  })
    .index("by_conversationId", ["conversationId"])
    .index("by_senderId", ["senderId"]),
  message_image_uploads: defineTable({
    conversationId: v.id("conversations"),
    ownerId: v.id("users"),
    files: v.array(vReservedMessageFile),
  }).index("by_conversationId", ["conversationId"]),
};
