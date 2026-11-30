import { defineTable } from "convex/server";
import { v } from "convex/values";
import { vNotificationType } from "../lib/validators";

export const notificationsTables = {
  // One row per thing someone should hear about. Written only by `notify`
  // (notifications/notify.ts), which checks visibility first; notifications.list checks
  // it again for every row it reads, so a row never shows what the reader may no longer
  // see. Every MVP type has an actor.
  notifications: defineTable({
    /** Who is notified. */
    userId: v.id("users"),
    type: vNotificationType,
    actorId: v.optional(v.id("users")),
    postId: v.optional(v.id("posts")),
    commentId: v.optional(v.id("comments")),
    sessionId: v.optional(v.id("live_stream_sessions")),
    /**
     * A `comment`: true when it answers the recipient's comment ("replied to your
     * comment"), false when it is on their post. Decided when written; rows from before
     * this field existed have none, and notifications/view.ts works it out instead.
     */
    reply: v.optional(v.boolean()),
    /** What the dedupe rules key on: the comment, post or session, or "-" (notify.ts#targetKeyOf). */
    targetKey: v.string(),
    readAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_user_and_created", ["userId", "createdAt"])
    .index("by_actor", ["actorId"])
    .index("by_post", ["postId"])
    .index("by_comment", ["commentId"])
    .index("by_session", ["sessionId"])
    // Unread rows are `eq("readAt", undefined)`, oldest first.
    .index("by_user_unread", ["userId", "readAt"])
    .index("by_user_type_actor_target", ["userId", "type", "actorId", "targetKey"]),

  // A user's changes to the defaults (notifications/preferences.ts), one row per type
  // they changed. A channel left out uses the default; a row with nothing left is deleted.
  notification_preferences: defineTable({
    userId: v.id("users"),
    type: vNotificationType,
    inApp: v.optional(v.boolean()),
    push: v.optional(v.boolean()),
    email: v.optional(v.boolean()),
  }).index("by_user_and_type", ["userId", "type"]),
};
