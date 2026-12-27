import { paginationOptsValidator, paginationResultValidator, type PaginationResult } from "convex/server";
import { type Infer, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, mutation, query, type QueryCtx } from "./_generated/server";
import { requireRole } from "./lib/auth";
import { fail } from "./lib/errors";
import { vLiveStatus } from "./lib/validators";
import { postImageUrl } from "./media/assets";
import { cleanReason, logAction, usernames } from "./moderation/channel";
import { reportTarget } from "./moderation/reportTarget";
import { vModerationAction, vModerationDetail, vModerationTargetType, vReportAction, vReportReason, vReportStatus } from "./moderation/schema";
import { requireAccount, suppressTarget, suspendAccount } from "./moderation/siteActions";
import { POST_MEDIA_MAX } from "./posts/rules";
import { profileForUser, profileForUsername } from "./profiles/view";
import { searchTerms } from "./search/query";
import { vUserRole, vUserStatus } from "./users/schema";
import { setUserStatus } from "./users/status";

const COUNT_CAP = 1000;
const vText = v.union(v.string(), v.null());
const vPreview = v.object({
  username: vText,
  text: vText,
  images: v.array(v.string()),
  postId: v.union(v.id("posts"), v.null()),
  sessionId: v.union(v.id("live_stream_sessions"), v.null()),
});
const vReportRow = v.object({
  reportId: v.id("reports"),
  targetType: vModerationTargetType,
  targetId: v.string(),
  reason: vReportReason,
  details: vText,
  reporter: vText,
  status: vReportStatus,
  action: v.union(vReportAction, v.null()),
  createdAt: v.number(),
  preview: v.union(vPreview, v.null()),
});
const vAccount = v.object({
  userId: v.id("users"), username: vText, displayName: vText, role: vUserRole, status: vUserStatus, verified: v.boolean(),
});
const vLogRow = v.object({
  logId: v.id("moderation_logs"),
  action: vModerationAction,
  actor: vText,
  target: vText,
  targetId: vText,
  targetType: v.union(vModerationTargetType, v.null()),
  detail: v.union(vModerationDetail, v.null()),
  reason: vText,
  createdAt: v.number(),
});
const vStream = v.object({
  sessionId: v.id("live_stream_sessions"), title: v.string(), creator: vText,
  status: vLiveStatus, viewers: v.number(), visibility: v.union(v.literal("public"), v.literal("followers"), v.literal("private")),
});

export type AdminReport = Infer<typeof vReportRow>;
export type AdminAccount = Infer<typeof vAccount>;
export type AdminStream = Infer<typeof vStream>;

async function preview(ctx: QueryCtx, staff: Doc<"users">, report: Doc<"reports">, name: ReturnType<typeof usernames>): Promise<Infer<typeof vPreview> | null> {
  const target = await reportTarget(ctx, report.targetType, report.targetId);
  if (target === null) return null;
  const base = { username: await name(target.userId), text: null, images: [], postId: null, sessionId: null };
  switch (target.type) {
    case "user": {
      const profile = await profileForUser(ctx, target.userId);
      return { ...base, text: profile === null ? null : [profile.displayName, profile.bio].filter(Boolean).join("\n") };
    }
    case "post": {
      const post = target.row;
      const attachments = post.deletedAt !== undefined || post.status === "removed" ? [] : await ctx.db.query("post_media")
        .withIndex("by_post", (q) => q.eq("postId", post._id)).take(POST_MEDIA_MAX);
      const reader = post.visibility === "private" ? ({ userId: staff._id, as: "staff" } as const) : undefined;
      const images = await Promise.all(attachments.sort((a, b) => a.order - b.order).map(({ assetId }) => postImageUrl(ctx, assetId, reader)));
      return { ...base, text: post.text ?? null, images: images.filter((url) => url !== null), postId: post._id };
    }
    case "comment":
      return { ...base, text: target.row.text, postId: target.row.postId };
    case "live_session":
      return { ...base, text: [target.row.title, target.row.description].filter(Boolean).join("\n"), sessionId: target.row._id };
    case "chat_message":
      return { ...base, text: target.row.content, sessionId: target.row.sessionId };
  }
}

export const dashboard = query({
  args: {},
  returns: v.object({ active: v.number(), suspended: v.number(), openReports: v.number(), live: v.number(), countCap: v.number() }),
  handler: async (ctx) => {
    await requireRole(ctx, "moderator");
    const [active, suspended, reports, live, reconnecting] = await Promise.all([
      ctx.db.query("users").withIndex("by_status", (q) => q.eq("status", "active")).take(COUNT_CAP),
      ctx.db.query("users").withIndex("by_status", (q) => q.eq("status", "suspended")).take(COUNT_CAP),
      ctx.db.query("reports").withIndex("by_status_and_created", (q) => q.eq("status", "open")).take(COUNT_CAP),
      ctx.db.query("live_stream_sessions").withIndex("by_status_and_started", (q) => q.eq("status", "live")).take(COUNT_CAP),
      ctx.db.query("live_stream_sessions").withIndex("by_status_and_started", (q) => q.eq("status", "reconnecting")).take(COUNT_CAP),
    ]);
    return { active: active.length, suspended: suspended.length, openReports: reports.length, live: live.length + reconnecting.length, countCap: COUNT_CAP };
  },
});

export const listReports = query({
  args: { status: vReportStatus, paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vReportRow),
  handler: async (ctx, args) => {
    const staff = await requireRole(ctx, "moderator");
    const result = await ctx.db.query("reports").withIndex("by_status_and_created", (q) => q.eq("status", args.status))
      .order("desc").paginate(args.paginationOpts);
    const name = usernames(ctx);
    const page = await Promise.all(result.page.map(async (report) => ({
      reportId: report._id, targetType: report.targetType, targetId: report.targetId, reason: report.reason,
      details: report.details ?? null, reporter: await name(report.reporterId), status: report.status,
      action: report.action ?? null, createdAt: report.createdAt, preview: await preview(ctx, staff, report, name),
    })));
    return { ...result, page };
  },
});

const REPORT_LOG_ACTION = {
  dismiss: "report_dismiss", hide: "report_hide", remove: "report_remove", suspend_user: "report_suspend_user",
} as const;

export const resolveReport = mutation({
  args: { reportId: v.id("reports"), action: vReportAction, reason: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await requireRole(ctx, "moderator");
    const report = await ctx.db.get("reports", args.reportId);
    if (report === null) return fail("NOT_FOUND");
    if (report.status !== "open") return null;
    if (report.targetType === "user" && (args.action === "hide" || args.action === "remove")) {
      return fail("VALIDATION", "Suspend an account to take action on it.");
    }
    const reason = cleanReason(args.reason, false) ?? report.reason;
    const target = await reportTarget(ctx, report.targetType, report.targetId);
    if (args.action === "suspend_user") {
      if (target === null) return fail("NOT_FOUND", "The reported account could not be identified.");
      await suspendAccount(ctx, actor, await requireAccount(ctx, target.userId));
    } else if (args.action !== "dismiss" && target !== null) {
      await suppressTarget(ctx, actor, target, args.action === "hide" ? "hidden" : "removed");
    }
    await ctx.db.patch("reports", report._id, {
      status: args.action === "dismiss" ? "dismissed" : "actioned", action: args.action,
      resolvedAt: Date.now(), resolvedBy: actor._id,
    });
    await logAction(ctx, {
      moderatorId: actor._id, action: REPORT_LOG_ACTION[args.action], targetType: report.targetType, targetId: report.targetId,
      targetUserId: target?.userId, reason,
    });
    return null;
  },
});

function accountView(user: Doc<"users">, profile: Doc<"profiles"> | null): AdminAccount {
  return { userId: user._id, username: profile?.username ?? null, displayName: profile?.displayName ?? null,
    role: user.role, status: user.status, verified: user.verified };
}

export const listUsers = query({
  args: { q: v.optional(v.string()), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vAccount),
  handler: async (ctx, args): Promise<PaginationResult<AdminAccount>> => {
    await requireRole(ctx, "moderator");
    const terms = searchTerms(args.q ?? "");
    if (terms === null) {
      const result = await ctx.db.query("users").withIndex("by_created").order("desc").paginate(args.paginationOpts);
      const page = await Promise.all(result.page.map(async (user) => accountView(user, await profileForUser(ctx, user._id))));
      return { ...result, page };
    }
    const result = await ctx.db.query("profiles").withSearchIndex("search_text", (q) => q.search("searchText", terms)).paginate(args.paginationOpts);
    const page = await Promise.all(result.page.map(async (profile) => {
      const user = await ctx.db.get("users", profile.userId);
      return user === null ? null : accountView(user, profile);
    }));
    return { ...result, page: page.filter((user) => user !== null) };
  },
});

export const setVerified = mutation({
  args: { userId: v.id("users"), verified: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await requireRole(ctx, "admin");
    const user = await requireAccount(ctx, args.userId);
    if (user.verified === args.verified) return null;
    await ctx.db.patch("users", user._id, { verified: args.verified });
    await logAction(ctx, { moderatorId: actor._id, action: "set_verified", targetType: "user", targetId: user._id, targetUserId: user._id, detail: { verified: args.verified } });
    return null;
  },
});

export const setRole = mutation({
  args: { userId: v.id("users"), role: vUserRole },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await requireRole(ctx, "admin");
    const user = await requireAccount(ctx, args.userId);
    if (user.role === args.role) return null;
    if (user._id === actor._id || (args.role === "admin" && user.status !== "active")) return fail("FORBIDDEN");
    await ctx.db.patch("users", user._id, { role: args.role });
    await logAction(ctx, { moderatorId: actor._id, action: "set_role", targetType: "user", targetId: user._id, targetUserId: user._id, detail: { role: args.role } });
    return null;
  },
});

export const suspend = mutation({
  args: { userId: v.id("users"), reason: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await requireRole(ctx, "admin");
    const reason = cleanReason(args.reason, true);
    const user = await requireAccount(ctx, args.userId);
    if (await suspendAccount(ctx, actor, user)) {
      await logAction(ctx, { moderatorId: actor._id, action: "suspend_user", targetType: "user", targetId: user._id, targetUserId: user._id, reason });
    }
    return null;
  },
});

export const unsuspend = mutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await requireRole(ctx, "admin");
    const user = await requireAccount(ctx, args.userId);
    if (user.status !== "suspended") return null;
    await setUserStatus(ctx, user._id, "active");
    await logAction(ctx, { moderatorId: actor._id, action: "unsuspend_user", targetType: "user", targetId: user._id, targetUserId: user._id });
    return null;
  },
});

export const liveNow = query({
  args: {},
  returns: v.array(vStream),
  handler: async (ctx) => {
    await requireRole(ctx, "moderator");
    const groups = await Promise.all((["live", "reconnecting"] as const).map((status) =>
      ctx.db.query("live_stream_sessions").withIndex("by_status_and_started", (q) => q.eq("status", status)).order("desc").take(50),
    ));
    const name = usernames(ctx);
    return await Promise.all(groups.flat().sort((a, b) => (b.startedAt ?? b.createdAt) - (a.startedAt ?? a.createdAt)).slice(0, 50).map(async (row) => ({
      sessionId: row._id, title: row.title, creator: await name(row.creatorId), status: row.status,
      viewers: row.viewerCount, visibility: row.visibility,
    })));
  },
});

export const listLog = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vLogRow),
  handler: async (ctx, args) => {
    await requireRole(ctx, "moderator");
    const result = await ctx.db.query("moderation_logs").withIndex("by_created").order("desc").paginate(args.paginationOpts);
    const name = usernames(ctx);
    const page = await Promise.all(result.page.map(async (row) => ({
      logId: row._id, action: row.action, actor: await name(row.moderatorId), target: await name(row.targetUserId),
      targetId: row.targetId ?? null, targetType: row.targetType ?? null, detail: row.detail ?? null, reason: row.reason ?? null, createdAt: row.createdAt,
    })));
    return { ...result, page };
  },
});

/** Run from the deployment CLI to grant the first active admin. */
export const bootstrap = internalMutation({
  args: { username: v.string() },
  returns: v.object({ username: v.string(), changed: v.boolean() }),
  handler: async (ctx, args) => {
    const profile = await profileForUsername(ctx, args.username.trim());
    if (profile === null) return fail("NOT_FOUND", "No account has that username.");
    const user = await requireAccount(ctx, profile.userId);
    if (user.status !== "active") return fail("FORBIDDEN", "Choose an active account.");
    if (user.role === "admin") return { username: profile.username, changed: false };
    if (await ctx.db.query("users").withIndex("by_role_and_status", (q) => q.eq("role", "admin").eq("status", "active")).first() !== null) {
      return fail("FORBIDDEN", "An active admin already exists. Use the admin console to change roles.");
    }
    await ctx.db.patch("users", user._id, { role: "admin" });
    await logAction(ctx, { moderatorId: user._id, action: "bootstrap_admin", targetType: "user", targetId: user._id,
      targetUserId: user._id, detail: { role: "admin" }, reason: "Bootstrapped from the deployment CLI" });
    return { username: profile.username, changed: true };
  },
});
