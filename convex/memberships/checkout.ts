"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { action } from "../_generated/server";
import { fail } from "../lib/errors";
import { billingOrigin, readStripeCheckoutTracking, stripeCheckoutTracking } from "./config";
import { CHECKOUT_LIFETIME_SECONDS } from "./rules";
import { testStripe } from "./stripeClient";

const MANAGE_PATH = "/settings/subscriptions";

export const begin = action({
  args: { creatorId: v.id("users") },
  returns: v.string(),
  handler: async (ctx, { creatorId }): Promise<string> => {
    const stripe = testStripe();
    for (let retry = 0; retry < 2; retry += 1) {
      const attempt = await ctx.runMutation(internal.memberships.reserveCheckout, { creatorId });
      const { id, token, offer, origin, startedAt, sessionId } = attempt;
      const { metadata, idempotencyKey } = stripeCheckoutTracking(id, token);
      const session = sessionId === null
        ? await stripe.checkout.sessions.create({
          mode: "subscription",
          allowed_payment_method_types: ["card"],
          adaptive_pricing: { enabled: false },
          client_reference_id: id,
          metadata,
          subscription_data: { metadata },
          line_items: [{
            quantity: 1,
            price_data: {
              currency: offer.currency,
              unit_amount: offer.amount,
              recurring: { interval: "month" },
              product_data: { name: offer.name },
            },
          }],
          expires_at: Math.floor(startedAt / 1000) + CHECKOUT_LIFETIME_SECONDS,
          success_url: `${origin}${MANAGE_PATH}?checkout=returned`,
          cancel_url: `${origin}${MANAGE_PATH}?checkout=cancelled`,
        }, { idempotencyKey })
        : await stripe.checkout.sessions.retrieve(sessionId);
      const tracking = readStripeCheckoutTracking(session.metadata);
      if (session.livemode || tracking?.membershipId !== id || tracking?.token !== token) {
        throw new Error("Unexpected Stripe Checkout session.");
      }
      await ctx.runMutation(internal.memberships.checkoutUpdate, {
        membershipId: id, token, sessionId: session.id, expired: session.status === "expired",
      });
      if (session.status === "expired") continue;
      if (session.status === "open" && session.url) return session.url;
      return fail("VALIDATION", "Checkout has already finished. Check your subscriptions for its status.");
    }
    return fail("VALIDATION", "This checkout expired. Try again.");
  },
});

export const openPortal = action({
  args: { membershipId: v.id("memberships") },
  returns: v.string(),
  handler: async (ctx, { membershipId }): Promise<string> => {
    const customer = await ctx.runQuery(internal.memberships.portalCustomer, { membershipId });
    const origin = billingOrigin();
    if (origin === null) return fail("VALIDATION", "Test billing settings are unavailable.");
    const session = await testStripe().billingPortal.sessions.create({ customer, return_url: `${origin}${MANAGE_PATH}` });
    if (session.livemode) throw new Error("Unexpected live-mode Stripe Portal session.");
    return session.url;
  },
});
