import { defineTable } from "convex/server";
import { v } from "convex/values";
import { vStoredLinkPreview } from "../lib/linkPreviews";

export const chatTables = {
  // Live chat (Task 17, PLAN §11). One row per message in a broadcast. The author's
  // username and avatar are copied in when it is sent, so a list of 50 needs no profile
  // reads; a stale name or avatar after a profile change is accepted. The avatar is an
  // asset ID, resolved to a URL when read (S7). Removing a message (chat.remove) keeps the
  // row with `deletedAt`/`deletedBy`; reads leave it out.
  live_stream_chat_messages: defineTable({
    sessionId: v.id("live_stream_sessions"),
    userId: v.id("users"),
    username: v.string(),
    avatarAssetId: v.optional(v.id("media_assets")),
    /** Cleaned (chat/rules.ts `cleanChatContent`): 1 to CHAT_MESSAGE_MAX characters. */
    content: v.string(),
    linkPreview: v.optional(vStoredLinkPreview),
    deletedAt: v.optional(v.number()),
    deletedBy: v.optional(v.id("users")),
    createdAt: v.number(),
  })
    .index("by_session_and_created", ["sessionId", "createdAt"])
    // Slow mode: the sender's newest message in this session (M21).
    .index("by_session_and_user", ["sessionId", "userId", "createdAt"])
    .index("by_user_and_created", ["userId", "createdAt"]),

  // Anonymous event times for analytics. The live reaction bar still reads sharded totals.
  live_reaction_events: defineTable({
    sessionId: v.id("live_stream_sessions"),
    createdAt: v.number(),
  }).index("by_session_and_created", ["sessionId", "createdAt"]),
};
