import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { enforceRateLimit } from "./lib/rateLimits";
import { REPORT_DETAILS_MAX } from "./moderation/reportRules";
import { requireReportable } from "./moderation/reportTarget";
import { vModerationTargetType, vReportReason } from "./moderation/schema";

/** One report per caller and target. A retry returns the caller's original report. */
export const create = mutation({
  args: { targetType: vModerationTargetType, targetId: v.string(), reason: vReportReason, details: v.optional(v.string()) },
  returns: v.object({ reportId: v.id("reports"), duplicate: v.boolean() }),
  handler: async (ctx, args) => {
    const reporter = await requireUser(ctx);
    const existing = await ctx.db.query("reports").withIndex("by_reporter_and_target", (q) =>
      q.eq("reporterId", reporter._id).eq("targetType", args.targetType).eq("targetId", args.targetId),
    ).unique();
    if (existing !== null) return { reportId: existing._id, duplicate: true };
    const targetId = await requireReportable(ctx, reporter, args.targetType, args.targetId);
    const details = args.details?.trim();
    if (details !== undefined && [...details].length > REPORT_DETAILS_MAX) {
      return fail("VALIDATION", `Report details can be up to ${REPORT_DETAILS_MAX} characters.`);
    }
    await enforceRateLimit(ctx, "report", reporter._id);
    const reportId = await ctx.db.insert("reports", {
      reporterId: reporter._id, targetType: args.targetType, targetId, reason: args.reason,
      ...(details ? { details } : {}), status: "open", createdAt: Date.now(),
    });
    return { reportId, duplicate: false };
  },
});
