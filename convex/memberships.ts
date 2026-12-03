import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { type Infer, v } from "convex/values";
import { components } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, mutation, query, type QueryCtx } from "./_generated/server";
import { getCurrentUser, requireSignedIn, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { enforceRateLimit } from "./lib/rateLimits";
import { isBlockedEither } from "./lib/visibility";
import { billingOrigin, newCheckoutToken, testCheckoutReady } from "./memberships/config";
import { membershipOfferFields, membershipOfferProblem, vMembershipOffer } from "./memberships/rules";
import { profileForUser } from "./profiles/view";

const vEditorOffer = v.object({ ...membershipOfferFields, enabled: v.boolean() });
const vMembershipState = v.union(v.literal("pending"), v.literal("active"), v.literal("payment_attention"), v.literal("ended"));
const vMembershipView = v.object({
  id: v.id("memberships"),
  creatorId: v.id("users"),
  creatorName: v.string(),
  offer: vMembershipOffer,
  state: vMembershipState,
  cancelAtPeriodEnd: v.boolean(),
  periodEnd: v.union(v.number(), v.null()),
  canManage: v.boolean(),
  canResume: v.boolean(),
});

const vCheckoutAttempt = v.object({
  id: v.id("memberships"),
  offer: vMembershipOffer,
  token: v.string(),
  origin: v.string(),
  startedAt: v.number(),
  sessionId: v.union(v.string(), v.null()),
});
type CheckoutAttempt = Infer<typeof vCheckoutAttempt>;

function offerByCreator(ctx: QueryCtx, creatorId: Id<"users">) {
  return ctx.db.query("membership_offers").withIndex("by_creator", (q) => q.eq("creatorId", creatorId)).unique();
}

function membershipForPair(ctx: QueryCtx, fanId: Id<"users">, creatorId: Id<"users">) {
  return ctx.db.query("memberships").withIndex("by_fan_and_creator", (q) => q.eq("fanId", fanId).eq("creatorId", creatorId)).unique();
}

function publicOffer({ name, benefits, amount, currency }: Doc<"membership_offers">) {
  return { name, benefits, amount, currency };
}

async function availableOffer(ctx: QueryCtx, creatorId: Id<"users">, fanId: Id<"users"> | null) {
  const [creator, profile, offer, blocked] = await Promise.all([
    ctx.db.get("users", creatorId), profileForUser(ctx, creatorId), offerByCreator(ctx, creatorId),
    fanId === null || fanId === creatorId ? false : isBlockedEither(ctx, fanId, creatorId),
  ]);
  if (creator?.status !== "active" || profile === null || !offer?.enabled || blocked) return null;
  return { offer: publicOffer(offer), profile };
}

function providerSubscription(ctx: QueryCtx, membership: Doc<"memberships">) {
  if (!membership.stripeSubscriptionId) return null;
  return ctx.runQuery(components.stripe.public.getSubscription, { stripeSubscriptionId: membership.stripeSubscriptionId });
}

async function membershipView(ctx: QueryCtx, membership: Doc<"memberships">): Promise<Infer<typeof vMembershipView>> {
  const subscription = await providerSubscription(ctx, membership);
  let state: Infer<typeof vMembershipState> = "pending";
  if (membership.expired || subscription?.status === "canceled" || subscription?.status === "incomplete_expired") state = "ended";
  else if (subscription?.status === "active") state = "active";
  else if (subscription && subscription.status !== "incomplete") state = "payment_attention";
  return {
    id: membership._id, creatorId: membership.creatorId, creatorName: membership.creatorName, offer: membership.offer, state,
    cancelAtPeriodEnd: subscription?.cancelAtPeriodEnd ?? false,
    periodEnd: subscription?.currentPeriodEnd ? subscription.currentPeriodEnd * 1000 : null,
    canManage: !!subscription?.stripeCustomerId && state !== "ended",
    canResume: state === "pending" && !membership.stripeSubscriptionId && testCheckoutReady(),
  };
}

export const myOffer = query({
  args: {},
  returns: v.object({ offer: v.union(vEditorOffer, v.null()), checkoutReady: v.boolean() }),
  handler: async (ctx) => {
    const creator = await requireSignedIn(ctx);
    const offer = await offerByCreator(ctx, creator._id);
    return { offer: offer ? { ...publicOffer(offer), enabled: offer.enabled } : null, checkoutReady: testCheckoutReady() };
  },
});

export const saveOffer = mutation({
  args: { offer: vEditorOffer },
  returns: v.null(),
  handler: async (ctx, { offer }) => {
    const creator = await requireUser(ctx);
    if (await profileForUser(ctx, creator._id) === null) return fail("VALIDATION", "Choose a username before setting up memberships.");
    const problem = membershipOfferProblem(offer);
    if (problem) return fail("VALIDATION", problem);
    const fields = { ...offer, name: offer.name.trim(), benefits: offer.benefits.map((benefit) => benefit.trim()) };
    const existing = await offerByCreator(ctx, creator._id);
    if (existing) await ctx.db.patch("membership_offers", existing._id, fields);
    else await ctx.db.insert("membership_offers", { ...fields, creatorId: creator._id });
    return null;
  },
});

export const forCreator = query({
  args: { creatorId: v.id("users") },
  returns: v.union(v.null(), v.object({
    offer: vMembershipOffer,
    checkoutReady: v.boolean(),
    membership: v.union(vMembershipView, v.null()),
  })),
  handler: async (ctx, { creatorId }) => {
    const fan = await getCurrentUser(ctx);
    const available = await availableOffer(ctx, creatorId, fan?._id ?? null);
    if (!available) return null;
    const membership = fan === null ? null : await membershipForPair(ctx, fan._id, creatorId);
    return { offer: available.offer, checkoutReady: testCheckoutReady(), membership: membership ? await membershipView(ctx, membership) : null };
  },
});

export const myMemberships = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vMembershipView),
  handler: async (ctx, { paginationOpts }) => {
    const fan = await requireSignedIn(ctx);
    const page = await ctx.db.query("memberships").withIndex("by_fan_and_creator", (q) => q.eq("fanId", fan._id)).paginate(paginationOpts);
    return { ...page, page: await Promise.all(page.page.map((membership) => membershipView(ctx, membership))) };
  },
});

function checkoutAttempt(row: Doc<"memberships">): CheckoutAttempt {
  return { id: row._id, token: row.attempt, offer: row.offer, origin: row.origin, startedAt: row.startedAt, sessionId: row.stripeSessionId ?? null };
}

export const reserveCheckout = internalMutation({
  args: { creatorId: v.id("users") },
  returns: vCheckoutAttempt,
  handler: async (ctx, { creatorId }): Promise<CheckoutAttempt> => {
    const fan = await requireUser(ctx);
    const origin = billingOrigin();
    if (!testCheckoutReady() || origin === null) return fail("VALIDATION", "Test checkout is unavailable.");
    if (fan._id === creatorId) return fail("VALIDATION", "You can’t subscribe to your own plan.");
    const available = await availableOffer(ctx, creatorId, fan._id);
    if (!available) return fail("NOT_FOUND");
    const existing = await membershipForPair(ctx, fan._id, creatorId);
    if (existing) {
      const { state } = await membershipView(ctx, existing);
      if (state !== "ended" && existing.stripeSubscriptionId) return fail("VALIDATION", "Manage your current membership in Settings.");
      if (!existing.expired && state !== "ended") return checkoutAttempt(existing);
    }
    await enforceRateLimit(ctx, "membershipCheckout", fan._id);
    const fields = {
      creatorId, fanId: fan._id, creatorName: available.profile.displayName, offer: available.offer,
      attempt: newCheckoutToken(), origin, startedAt: Date.now(), expired: false,
    };
    const id = existing?._id ?? await ctx.db.insert("memberships", fields);
    if (existing) await ctx.db.replace("memberships", id, fields);
    return { id, token: fields.attempt, offer: fields.offer, origin, startedAt: fields.startedAt, sessionId: null };
  },
});

export const checkoutUpdate = internalMutation({
  args: {
    membershipId: v.string(),
    token: v.string(),
    sessionId: v.optional(v.string()),
    subscriptionId: v.optional(v.string()),
    expired: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, { membershipId, token, sessionId, subscriptionId, expired }) => {
    const id = ctx.db.normalizeId("memberships", membershipId);
    if (!id) return null;
    const row = await ctx.db.get("memberships", id);
    if (!row || row.attempt !== token) return null;
    if (sessionId && row.stripeSessionId && row.stripeSessionId !== sessionId) return null;
    if (subscriptionId && row.stripeSubscriptionId && row.stripeSubscriptionId !== subscriptionId) return null;
    await ctx.db.patch("memberships", id, {
      ...(sessionId ? { stripeSessionId: sessionId } : {}),
      ...(subscriptionId ? { stripeSubscriptionId: subscriptionId, expired: false } : {}),
      ...(expired && !row.stripeSubscriptionId && !subscriptionId ? { expired: true } : {}),
    });
    return null;
  },
});

export const portalCustomer = internalQuery({
  args: { membershipId: v.id("memberships") },
  returns: v.string(),
  handler: async (ctx, { membershipId }): Promise<string> => {
    const fan = await requireSignedIn(ctx);
    const membership = await ctx.db.get("memberships", membershipId);
    if (!membership || membership.fanId !== fan._id) return fail("NOT_FOUND");
    const subscription = await providerSubscription(ctx, membership);
    if (!subscription?.stripeCustomerId) return fail("VALIDATION", "Complete checkout before opening billing settings.");
    return subscription.stripeCustomerId;
  },
});
