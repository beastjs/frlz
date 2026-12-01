import { defineTable } from "convex/server";
import { v } from "convex/values";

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
  })
    .index("by_conversationId", ["conversationId"])
    .index("by_senderId", ["senderId"]),
};
