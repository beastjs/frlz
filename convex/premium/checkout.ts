"use node";

import { v } from "convex/values";
import type Stripe from "stripe";
import { internal } from "../_generated/api";
import { action } from "../_generated/server";
import { fail } from "../lib/errors";
import { billingOrigin } from "../memberships/config";
import { PREMIUM_PATH, premiumMode } from "./config";
import { premiumStripe } from "./stripeClient";

export const begin = action({
  args: {},
  returns: v.string(),
  handler: async (ctx): Promise<string> => {
    for (let retry = 0; retry < 2; retry += 1) {
      const { id, token, priceId, live, expiresAt, origin, sessionId } =
        await ctx.runMutation(internal.premium.reserveCheckout, {});
      const stripe = premiumStripe();
      const metadata = { superCrushPremium: id, superCrushPremiumAttempt: token };

      let session: Stripe.Checkout.Session;
      if (sessionId) {
        session = await stripe.checkout.sessions.retrieve(sessionId);
      } else {
        const price = await stripe.prices.retrieve(priceId);
        if (!price.active || price.livemode !== live || price.recurring?.interval !== "month" ||
          price.recurring.interval_count !== 1 || price.recurring.usage_type !== "licensed" || !price.unit_amount) {
          return fail("VALIDATION", "The Premium price is unavailable.");
        }
        session = await stripe.checkout.sessions.create({
          mode: "subscription",
          allowed_payment_method_types: ["card"],
          adaptive_pricing: { enabled: false },
          client_reference_id: id,
          metadata,
          subscription_data: { metadata },
          line_items: [{ price: priceId, quantity: 1 }],
          expires_at: expiresAt / 1000,
          success_url: `${origin}${PREMIUM_PATH}?checkout=returned`,
          cancel_url: `${origin}${PREMIUM_PATH}?checkout=cancelled`,
        }, { idempotencyKey: token });
      }
      if (session.livemode !== live || session.metadata?.superCrushPremium !== id ||
        session.metadata?.superCrushPremiumAttempt !== token) {
        throw new Error("Unexpected Premium Checkout session.");
      }
      const expired = session.status === "expired";
      const saved = await ctx.runMutation(internal.premium.recordSession, { id, token, sessionId: session.id, expired });
      if (!saved) return fail("VALIDATION", "Your Premium checkout changed. Try again if your account is active.");
      if (expired) continue;
      if (session.status === "open" && session.url) return session.url;
      return fail("VALIDATION", "Checkout has finished. Your access updates when Stripe confirms payment.");
    }
    return fail("VALIDATION", "This checkout expired. Try again.");
  },
});

export const openPortal = action({
  args: {},
  returns: v.string(),
  handler: async (ctx): Promise<string> => {
    const customer = await ctx.runQuery(internal.premium.portalCustomer, {});
    const origin = billingOrigin();
    const live = premiumMode();
    if (!origin || live === null || (live && !origin.startsWith("https://"))) {
      return fail("VALIDATION", "Premium billing is unavailable.");
    }
    const session = await premiumStripe().billingPortal.sessions.create({ customer, return_url: `${origin}${PREMIUM_PATH}` });
    if (session.livemode !== live) throw new Error("Unexpected Premium billing portal session.");
    return session.url;
  },
});
