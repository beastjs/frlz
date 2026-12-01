// Notification preferences: the defaults live here in code, and `notification_preferences`
// holds only what a user changed. Push and email are stored now; Task 21 delivers them.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { NOTIFICATION_TYPES, type NotificationType } from "../lib/validators";

export type NotificationChannel = "inApp" | "push" | "email";
export const NOTIFICATION_CHANNELS: readonly NotificationChannel[] = ["inApp", "push", "email"];

export type ChannelSettings = Record<NotificationChannel, boolean>;

/**
 * Every type is on in the app. Push is on too (it only reaches devices you subscribe,
 * Task 21); email is off until Task 21 picks the few types it sends.
 */
export const DEFAULT_CHANNELS: ChannelSettings = { inApp: true, push: true, email: false };

export function defaultChannels(_type: NotificationType): ChannelSettings {
  return { ...DEFAULT_CHANNELS };
}

/** `type`'s settings: the defaults with `row`'s overrides on top. */
export function effectiveChannels(type: NotificationType, row: Doc<"notification_preferences"> | null): ChannelSettings {
  const settings = defaultChannels(type);
  if (row === null) return settings;
  for (const channel of NOTIFICATION_CHANNELS) {
    const value = row[channel];
    if (value !== undefined) settings[channel] = value;
  }
  return settings;
}

export async function preferenceRow(
  ctx: QueryCtx,
  userId: Id<"users">,
  type: NotificationType,
): Promise<Doc<"notification_preferences"> | null> {
  return await ctx.db
    .query("notification_preferences")
    .withIndex("by_user_and_type", (q) => q.eq("userId", userId).eq("type", type))
    .unique();
}

/** Whether `userId` wants `type` on `channel`. */
export async function wants(ctx: QueryCtx, userId: Id<"users">, type: NotificationType, channel: NotificationChannel): Promise<boolean> {
  return effectiveChannels(type, await preferenceRow(ctx, userId, type))[channel];
}

/** All of `userId`'s override rows: at most one per type. */
export async function preferenceRows(ctx: QueryCtx, userId: Id<"users">): Promise<Doc<"notification_preferences">[]> {
  return await ctx.db
    .query("notification_preferences")
    .withIndex("by_user_and_type", (q) => q.eq("userId", userId))
    .take(NOTIFICATION_TYPES.length);
}
