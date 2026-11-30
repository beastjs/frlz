import { defineTable } from "convex/server";
import { v } from "convex/values";
import { vChatMode } from "../live/schema";
import { vUserRole } from "../users/schema";
import { REPORT_ACTIONS, REPORT_REASONS, REPORT_STATUSES } from "./reportRules";

/** Every moderation action (Task 19; Task 25 adds the admin ones). */
export const vModerationAction = v.union(
  v.literal("add_moderator"),
  v.literal("remove_moderator"),
  v.literal("remove_chat_message"),
  v.literal("timeout"),
  v.literal("clear_timeout"),
  v.literal("ban"),
  v.literal("unban"),
  v.literal("set_chat_mode"),
  v.literal("set_slow_mode"),
  v.literal("emergency_end"),
  v.literal("report_dismiss"),
  v.literal("report_hide"),
  v.literal("report_remove"),
  v.literal("report_suspend_user"),
  v.literal("set_verified"),
  v.literal("set_role"),
  v.literal("suspend_user"),
  v.literal("unsuspend_user"),
  v.literal("bootstrap_admin"),
);

export const vModerationTargetType = v.union(
  v.literal("post"),
  v.literal("comment"),
  v.literal("live_session"),
  v.literal("chat_message"),
  v.literal("user"),
);

/**
 * The setting an action chose, for the log to say it: a timeout's or slow mode's
 * seconds, or a chat mode. Beyond PLAN §13's shape (a log line that says "changed slow
 * mode" without the value is of little use).
 */
export const vModerationDetail = v.union(
  v.object({ seconds: v.number() }),
  v.object({ chatMode: vChatMode }),
  v.object({ verified: v.boolean() }),
  v.object({ role: vUserRole }),
);

export const vReportReason = v.union(...REPORT_REASONS.map((reason) => v.literal(reason)));
export const vReportStatus = v.union(...REPORT_STATUSES.map((status) => v.literal(status)));
export const vReportAction = v.union(...REPORT_ACTIONS.map((action) => v.literal(action)));

export const moderationTables = {
  reports: defineTable({
    reporterId: v.id("users"),
    targetType: vModerationTargetType,
    targetId: v.string(),
    reason: vReportReason,
    details: v.optional(v.string()),
    status: vReportStatus,
    createdAt: v.number(),
    resolvedAt: v.optional(v.number()),
    resolvedBy: v.optional(v.id("users")),
    action: v.optional(vReportAction),
  })
    .index("by_status_and_created", ["status", "createdAt"])
    .index("by_reporter_and_target", ["reporterId", "targetType", "targetId"]),
  // PLAN §13 plus the channel it happened in (`creatorId`; absent for site-wide actions
  // Task 25 adds). Every moderation action writes exactly one row, in the same mutation
  // as the action itself (moderation/log.ts `logAction`). A no-op (unbanning someone who
  // isn't banned, setting the mode it already has) is not an action and writes none.
  moderation_logs: defineTable({
    moderatorId: v.id("users"),
    targetUserId: v.optional(v.id("users")),
    targetType: v.optional(vModerationTargetType),
    targetId: v.optional(v.string()),
    creatorId: v.optional(v.id("users")),
    action: vModerationAction,
    detail: v.optional(vModerationDetail),
    reason: v.optional(v.string()),
    /**
     * The actor was an admin when it was logged (Task 19 fix round 2): moderation.listLog
     * shows such rows to non-admins as staff. Fixed at write time, so a later change of
     * role never renames past rows. Absent on rows written before it: the actor's current role decides.
     */
    byStaff: v.optional(v.boolean()),
    createdAt: v.number(),
  })
    .index("by_creator_and_created", ["creatorId", "createdAt"])
    .index("by_created", ["createdAt"])
    .index("by_target_user", ["targetUserId"])
    .index("by_moderator", ["moderatorId"]),
};
