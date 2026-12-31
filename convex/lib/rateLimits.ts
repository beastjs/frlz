import { HOUR, MINUTE, RateLimiter, SECOND } from "@convex-dev/rate-limiter";
import { v } from "convex/values";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { requireUser } from "./auth";
import { fail } from "./errors";

const limits = {
  apiIssue: { kind: "fixed window", rate: 3, period: HOUR },
  apiOwnerRead: { kind: "fixed window", rate: 15, period: MINUTE },
  postCreate: { kind: "fixed window", rate: 10, period: MINUTE },
  linkPreview: { kind: "token bucket", rate: 20, period: MINUTE, capacity: 20 },
  draftLinkPreview: { kind: "token bucket", rate: 20, period: MINUTE, capacity: 10 },
  commentCreate: { kind: "fixed window", rate: 20, period: MINUTE },
  follow: { kind: "fixed window", rate: 60, period: HOUR },
  report: { kind: "fixed window", rate: 20, period: HOUR },
  postShare: { kind: "fixed window", rate: 60, period: HOUR },
  /** chat.send, per user (creators included): bursts of 3, then one every ~1.7 s. */
  chatSend: { kind: "token bucket", rate: 3, period: 5 * SECOND, capacity: 3 },
  directMessage: { kind: "token bucket", rate: 30, period: MINUTE, capacity: 8 },
  directMessageFiles: { kind: "fixed window", rate: 30, period: HOUR },
  /** reactions.sendLive, per user across broadcasts: 5 a second, the 6th waits for a token. */
  liveReaction: { kind: "token bucket", rate: 5, period: SECOND, capacity: 5 },
  uploadUrl: { kind: "fixed window", rate: 30, period: HOUR },
  membershipCheckout: { kind: "fixed window", rate: 15, period: HOUR },
  premiumCheckout: { kind: "fixed window", rate: 15, period: HOUR },
} as const;

/** Drawing share cards, which a post's changes and, when none is stored, anyone with its link can cause: per post, then in all. */
const shareCardLimits = {
  shareCardPost: { kind: "token bucket", rate: 20, period: MINUTE, capacity: 20 },
  shareCard: { kind: "token bucket", rate: 300, period: MINUTE, capacity: 100, shards: 4 },
} as const;

const rateLimiter = new RateLimiter(components.rateLimiter);

const apiLimits = {
  apiOwnerRead: limits.apiOwnerRead,
  apiTokenRead: { kind: "fixed window", rate: 10, period: MINUTE },
  apiRequests: { kind: "fixed window", rate: 120, period: MINUTE },
  apiInvalid: { kind: "fixed window", rate: 30, period: MINUTE },
} as const;

/** Return a delay instead of throwing so rejected HTTP requests still count. */
export async function apiDelay(ctx: MutationCtx, name: keyof typeof apiLimits, key?: Id<"users"> | Id<"api_tokens">) {
  const result = await rateLimiter.limit(ctx, name, { key, config: { ...apiLimits[name], start: Date.now() } });
  return result.ok ? null : Math.max(1, Math.ceil(result.retryAfter / SECOND));
}

export async function resetTokenLimit(ctx: MutationCtx, id: Id<"api_tokens">) {
  await rateLimiter.reset(ctx, "apiTokenRead", { key: id });
}

export async function takeLinkPreviewSlot(ctx: MutationCtx, userId: Id<"users">): Promise<boolean> {
  return (await rateLimiter.limit(ctx, "linkPreview", { key: userId, config: limits.linkPreview })).ok;
}

// Draft edits must not consume the budget for cards on published links.
export const reserveDraftPreview = internalMutation({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    return (await rateLimiter.limit(ctx, "draftLinkPreview", { key: user._id, config: limits.draftLinkPreview })).ok;
  },
});

/** Whether the post's card may be drawn now. */
export async function takeShareCard(ctx: MutationCtx, postId: Id<"posts">): Promise<boolean> {
  const { shareCardPost, shareCard } = shareCardLimits;
  if (!(await rateLimiter.limit(ctx, "shareCardPost", { key: postId, config: shareCardPost })).ok) return false;
  return (await rateLimiter.limit(ctx, "shareCard", { config: shareCard })).ok;
}

export const takeShareCardSlot = internalMutation({
  args: { postId: v.id("posts") },
  returns: v.boolean(),
  handler: async (ctx, args): Promise<boolean> => await takeShareCard(ctx, args.postId),
});

/** Charge the signed-in user inside the write transaction. A failed mutation rolls it back. */
export async function enforceRateLimit(ctx: MutationCtx, name: keyof typeof limits, userId: Id<"users">): Promise<void> {
  const rule = limits[name];
  // The component stores the first window's start for this user and reuses it on subsequent calls.
  const config = rule.kind === "fixed window" ? { ...rule, start: Date.now() } : rule;
  const limit = await rateLimiter.limit(ctx, name, { key: userId, config });
  if (!limit.ok) fail("RATE_LIMITED", undefined, { retryAfter: limit.retryAfter });
}

export async function resetUserRateLimits(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  for (const name of Object.keys(limits)) await rateLimiter.reset(ctx, name, { key: userId });
}
