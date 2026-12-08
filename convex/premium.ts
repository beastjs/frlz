import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, query, type QueryCtx } from "./_generated/server";
import { discoveryVisibility } from "./discovery/visibility";
import { getCurrentUser, requireSignedIn, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { enforceRateLimit } from "./lib/rateLimits";
import { imageUrl } from "./media/assets";
import { CHECKOUT_LIFETIME_SECONDS } from "./memberships/rules";
import { premiumCheckoutConfig, premiumMode } from "./premium/config";

const vStatus = v.union(
  v.literal("available"), v.literal("pending"), v.literal("active"), v.literal("payment_attention")
);
const vCreator = v.object({
  userId: v.id("users"),
  username: v.string(),
  displayName: v.string(),
  avatarUrl: v.union(v.string(), v.null()),
});
const vAttempt = v.object({
  id: v.id("premium_accounts"),
  token: v.string(),
  priceId: v.string(),
  origin: v.string(),
  live: v.boolean(),
  expiresAt: v.number(),
  sessionId: v.union(v.string(), v.null()),
});

export function premiumAccount(ctx: QueryCtx, userId: Id<"users">) {
  return ctx.db.query("premium_accounts").withIndex("by_user", (q) => q.eq("userId", userId)).unique();
}

function providerSubscription(ctx: QueryCtx, account: Doc<"premium_accounts"> | null) {
  const id = account?.stripeSubscriptionId;
  return id ? ctx.runQuery(components.premiumStripe.public.getSubscription, { stripeSubscriptionId: id }) : null;
}

function hasEnded(status?: string) {
  return status === "canceled" || status === "incomplete_expired";
}

async function viewerBilling(ctx: QueryCtx, user: Doc<"users"> | null) {
  const storedAccount = user ? await premiumAccount(ctx, user._id) : null;
  const mode = premiumMode();
  const account = storedAccount?.live === mode ? storedAccount : null;
  const subscription = await providerSubscription(ctx, account);
  const periodEnd = Math.min(account?.paidThrough ?? 0, (subscription?.currentPeriodEnd ?? 0) * 1000);
  const hasAccess = user?.status === "active" && subscription?.status === "active" &&
    subscription.priceId === account?.priceId && periodEnd > Date.now();
  return { storedAccount, account, mode, subscription, accessUntil: hasAccess ? periodEnd : null };
}

export const status = query({
  args: {},
  returns: v.object({
    state: vStatus,
    checkoutReady: v.boolean(),
    canManage: v.boolean(),
    testMode: v.boolean(),
    accessUntil: v.union(v.number(), v.null()),
    cancelAtPeriodEnd: v.boolean(),
  }),
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    const { storedAccount, account, mode, subscription, accessUntil } = await viewerBilling(ctx, user);
    const ongoing = Boolean(account?.stripeSubscriptionId && !hasEnded(subscription?.status));
    const waiting = Boolean(account && !account.stripeSubscriptionId && (account.stripeSessionId || account.expiresAt > Date.now()));
    const needsPayment = ongoing && (account?.paidThrough !== undefined ||
      Boolean(subscription && subscription.status !== "active" && subscription.status !== "incomplete"));
    let state: "active" | "payment_attention" | "pending" | "available" = "available";
    if (accessUntil !== null) state = "active";
    else if (needsPayment) state = "payment_attention";
    else if (waiting || ongoing) state = "pending";
    return {
      state,
      checkoutReady: user?.status === "active" && premiumCheckoutConfig() !== null &&
        storedAccount === account && !ongoing,
      canManage: ongoing && Boolean(subscription?.stripeCustomerId),
      testMode: mode === false,
      accessUntil,
      cancelAtPeriodEnd: subscription?.cancelAtPeriodEnd ?? false,
    };
  },
});

export const listCreators = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vCreator),
  handler: async (ctx, { paginationOpts }) => {
    const viewer = await getCurrentUser(ctx);
    if (!viewer || (await viewerBilling(ctx, viewer)).accessUntil === null) {
      return { page: [], isDone: true, continueCursor: "" };
    }

    const result = await ctx.db.query("membership_offers")
      .withIndex("by_enabled", (q) => q.eq("enabled", true)).order("desc").paginate(paginationOpts);
    const { author } = discoveryVisibility(ctx, viewer._id);
    const cards = await Promise.all(result.page.map(async ({ creatorId }) => {
      const creator = await author(creatorId);
      if (!creator) return null;
      const { username, displayName, avatarAssetId } = creator.profile;
      return { userId: creatorId, username, displayName, avatarUrl: await imageUrl(ctx, avatarAssetId) };
    }));
    return { ...result, page: cards.filter((card) => card !== null) };
  },
});

export const reserveCheckout = internalMutation({
  args: {},
  returns: vAttempt,
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const config = premiumCheckoutConfig();
    if (config === null) return fail("VALIDATION", "Premium checkout is unavailable.");
    const account = await premiumAccount(ctx, user._id);
    const now = Date.now();
    if (account) {
      if (account.live !== config.live) return fail("VALIDATION", "Your Premium billing is unavailable.");
      if (account.stripeSubscriptionId) {
        const subscription = await providerSubscription(ctx, account);
        if (!hasEnded(subscription?.status)) return fail("VALIDATION", "Manage your current Premium subscription.");
      } else if (account.stripeSessionId || account.expiresAt > now) {
        const { _id: id, token, priceId, origin, live, expiresAt } = account;
        return { id, token, priceId, origin, live, expiresAt, sessionId: account.stripeSessionId ?? null };
      }
    }

    await enforceRateLimit(ctx, "premiumCheckout", user._id);
    const fields = {
      ...config, userId: user._id, token: `super-crush-premium-${crypto.randomUUID()}`,
      expiresAt: Math.floor(now / 1000) * 1000 + CHECKOUT_LIFETIME_SECONDS * 1000,
    };
    const id = account?._id ?? await ctx.db.insert("premium_accounts", fields);
    if (account) await ctx.db.replace("premium_accounts", id, fields);
    const { token, priceId, origin, live, expiresAt } = fields;
    return { id, token, priceId, origin, live, expiresAt, sessionId: null };
  },
});

export const recordSession = internalMutation({
  args: { id: v.id("premium_accounts"), token: v.string(), sessionId: v.string(), expired: v.boolean() },
  returns: v.boolean(),
  handler: async (ctx, { id, token, sessionId, expired }) => {
    const account = await ctx.db.get("premium_accounts", id);
    if (!account || account.token !== token || (account.stripeSessionId && account.stripeSessionId !== sessionId)) return false;
    await ctx.db.patch("premium_accounts", id, expired && !account.stripeSubscriptionId
      ? { stripeSessionId: undefined, expiresAt: 0 }
      : { stripeSessionId: sessionId });
    const user = await ctx.db.get("users", account.userId);
    return user?.status === "active";
  },
});

export const syncSubscription = internalMutation({
  args: {
    accountId: v.string(), token: v.string(), subscriptionId: v.string(), live: v.boolean(),
    payment: v.optional(v.object({ priceId: v.string(), periodEnd: v.number() })),
  },
  returns: v.null(),
  handler: async (ctx, { accountId, token, subscriptionId, live, payment }) => {
    const id = ctx.db.normalizeId("premium_accounts", accountId);
    const account = id && await ctx.db.get("premium_accounts", id);
    if (!id || !account || account.token !== token || account.live !== live ||
      (account.stripeSubscriptionId && account.stripeSubscriptionId !== subscriptionId)) return null;
    if (payment && payment.priceId !== account.priceId) return null;
    const paidThrough = payment?.periodEnd;
    if (paidThrough !== undefined && paidThrough > Math.max(account.paidThrough ?? 0, Date.now())) {
      await ctx.db.patch("premium_accounts", id, { stripeSubscriptionId: subscriptionId, paidThrough });
      await ctx.scheduler.runAt(paidThrough, internal.premium.expirePayment, { id, paidThrough });
    } else if (account.stripeSubscriptionId === undefined) {
      await ctx.db.patch("premium_accounts", id, { stripeSubscriptionId: subscriptionId });
    }
    return null;
  },
});

export const expirePayment = internalMutation({
  args: { id: v.id("premium_accounts"), paidThrough: v.number() },
  returns: v.null(),
  handler: async (ctx, { id, paidThrough }) => {
    const account = await ctx.db.get("premium_accounts", id);
    if (account?.paidThrough === paidThrough) {
      await ctx.db.patch("premium_accounts", id, { paidThrough: 0 });
    }
    return null;
  },
});

export const portalCustomer = internalQuery({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    const user = await requireSignedIn(ctx);
    const account = await premiumAccount(ctx, user._id);
    const subscription = account?.live === premiumMode() ? await providerSubscription(ctx, account) : null;
    if (!subscription?.stripeCustomerId || hasEnded(subscription.status)) return fail("VALIDATION", "No current Premium billing to manage.");
    return subscription.stripeCustomerId;
  },
});
