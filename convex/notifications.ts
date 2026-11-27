// In-app notifications (Task 20): your list, the unread count behind the bell, marking
// read, and your preferences. Rows are written by notifications/notify.ts (inline, in the
// mutation that did the thing) and by the live fan-out (notifications/fanout.ts, on
// notifyPool). Every read checks visibility again (notifications/view.ts).
import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx } from "./_generated/server";
import { getCurrentUser, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { NOTIFICATION_TYPES, vNotificationType } from "./lib/validators";
import { defaultChannels, effectiveChannels, NOTIFICATION_CHANNELS, preferenceRow, preferenceRows } from "./notifications/preferences";
import type { NotificationPreference, NotificationView } from "./notifications/types";
import { actorCheck, notificationReader } from "./notifications/view";

/** The bell counts this far, then shows "99+". */
export const UNREAD_CAP = 100;
/** Rows markAllRead marks per transaction; more continue in a scheduled batch. */
export const MARK_BATCH = 200;

/**
 * Your notifications, newest first, each as you see things now: a row whose post or
 * comment is gone or hidden from you, or whose actor you've since blocked or muted (or
 * who is no longer active), is left out, so a page can come back short.
 */
export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<NotificationView>> => {
    const user = await requireUser(ctx);
    const result = await ctx.db
      .query("notifications")
      .withIndex("by_user_and_created", (q) => q.eq("userId", user._id))
      .order("desc")
      .paginate(args.paginationOpts);
    const read = notificationReader(ctx, user);
    const page = await Promise.all(result.page.map(read));
    return { ...result, page: page.filter((view) => view !== null) };
  },
});

/**
 * How many of your notifications are unread, up to UNREAD_CAP, leaving out those from
 * actors the list would drop: blocked either way, muted, or no longer active (checked
 * per actor). Rows whose post or session has since been hidden still count until the
 * list is opened (those checks are left to the list). 0 when signed out.
 */
export const unreadCount = query({
  args: {},
  handler: async (ctx): Promise<number> => {
    const user = await getCurrentUser(ctx);
    if (user === null) return 0;
    const rows = await ctx.db
      .query("notifications")
      .withIndex("by_user_unread", (q) => q.eq("userId", user._id).eq("readAt", undefined))
      .take(UNREAD_CAP);
    const actorOk = actorCheck(ctx, user);
    const shown = await Promise.all(rows.map((row) => (row.actorId === undefined ? false : actorOk(row.actorId))));
    return shown.filter(Boolean).length;
  },
});

/** Marks one of your notifications read. NOT_FOUND for anyone else's. Again changes nothing. */
export const markRead = mutation({
  args: { notificationId: v.id("notifications") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const row = await ctx.db.get("notifications", args.notificationId);
    if (row === null || row.userId !== user._id) return fail("NOT_FOUND");
    if (row.readAt === undefined) await ctx.db.patch("notifications", row._id, { readAt: Date.now() });
    return null;
  },
});

/**
 * Marks up to MARK_BATCH of `userId`'s unread notifications from before `markedAt` read
 * (with `readAt: markedAt`), oldest first. Returns whether more may be left.
 */
async function markBatch(ctx: MutationCtx, userId: Id<"users">, markedAt: number): Promise<boolean> {
  const rows = await ctx.db
    .query("notifications")
    .withIndex("by_user_unread", (q) => q.eq("userId", userId).eq("readAt", undefined))
    .take(MARK_BATCH);
  for (const row of rows) {
    // Oldest first: the rest arrived after the call and stay unread.
    if (row.createdAt > markedAt) return false;
    await ctx.db.patch("notifications", row._id, { readAt: markedAt });
  }
  return rows.length === MARK_BATCH;
}

/**
 * Marks everything you had unread read (opening /notifications does, once per visit).
 * Anything arriving after this call stays unread. Returns `markedAt`, the `readAt` every
 * row it marks gets, so the page can keep this visit's new items highlighted.
 */
export const markAllRead = mutation({
  args: {},
  handler: async (ctx): Promise<{ markedAt: number }> => {
    const user = await requireUser(ctx);
    const markedAt = Date.now();
    if (await markBatch(ctx, user._id, markedAt)) {
      await ctx.scheduler.runAfter(0, internal.notifications.markAllReadBatch, { userId: user._id, markedAt });
    }
    return { markedAt };
  },
});

/** markAllRead's next batch, continuing until nothing from before `markedAt` is unread. */
export const markAllReadBatch = internalMutation({
  args: { userId: v.id("users"), markedAt: v.number() },
  handler: async (ctx, args): Promise<null> => {
    if (await markBatch(ctx, args.userId, args.markedAt)) {
      await ctx.scheduler.runAfter(0, internal.notifications.markAllReadBatch, args);
    }
    return null;
  },
});

/** Your settings for every type: in app, push and email (push and email arrive in Task 21). */
export const getPreferences = query({
  args: {},
  handler: async (ctx): Promise<NotificationPreference[]> => {
    const user = await requireUser(ctx);
    const rows = await preferenceRows(ctx, user._id);
    return NOTIFICATION_TYPES.map((type) => ({ type, ...effectiveChannels(type, rows.find((row) => row.type === type) ?? null) }));
  },
});

/**
 * Turns channels of one type on or off. Only differences from the defaults are stored:
 * setting a channel back to its default removes it, and a type with no changes left has
 * no row.
 */
export const updatePreferences = mutation({
  args: {
    type: vNotificationType,
    inApp: v.optional(v.boolean()),
    push: v.optional(v.boolean()),
    email: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const row = await preferenceRow(ctx, user._id, args.type);
    const defaults = defaultChannels(args.type);
    const overrides: Partial<Record<(typeof NOTIFICATION_CHANNELS)[number], boolean>> = {};
    for (const channel of NOTIFICATION_CHANNELS) {
      const value = args[channel] ?? row?.[channel];
      if (value !== undefined && value !== defaults[channel]) overrides[channel] = value;
    }
    const next = { userId: user._id, type: args.type, ...overrides };
    if (Object.keys(overrides).length === 0) {
      if (row !== null) await ctx.db.delete("notification_preferences", row._id);
    } else if (row === null) {
      await ctx.db.insert("notification_preferences", next);
    } else {
      await ctx.db.replace("notification_preferences", row._id, next);
    }
    return null;
  },
});
