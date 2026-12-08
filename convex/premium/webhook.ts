import { registerRoutes } from "@convex-dev/stripe";
import type { HttpRouter } from "convex/server";
import type Stripe from "stripe";
import { components, internal } from "../_generated/api";
import { premiumMode, premiumStripeKey, premiumWebhookSecret } from "./config";

function tracking(metadata: Stripe.Metadata | null | undefined) {
  const accountId = metadata?.superCrushPremium;
  const token = metadata?.superCrushPremiumAttempt;
  return accountId && token ? { accountId, token } : null;
}

export function registerPremiumWebhook(http: HttpRouter) {
  registerRoutes(http, components.premiumStripe, {
    webhookPath: "/webhooks/stripe/premium",
    get STRIPE_WEBHOOK_SECRET() {
      const secret = premiumWebhookSecret();
      if (!secret) throw new Error("Premium Stripe webhook is unavailable.");
      return secret;
    },
    get STRIPE_SECRET_KEY() {
      const key = premiumStripeKey();
      if (!key) throw new Error("Premium Stripe billing is unavailable.");
      return key;
    },
    onEvent: async (ctx, event) => {
      const live = event.livemode;
      if (live !== premiumMode()) return;
      switch (event.type) {
        case "customer.subscription.created":
        case "customer.subscription.updated":
        case "customer.subscription.deleted": {
          const subscription = event.data.object;
          const fields = tracking(subscription.metadata);
          if (fields) await ctx.runMutation(internal.premium.syncSubscription, { ...fields, live, subscriptionId: subscription.id });
          break;
        }
        case "invoice.paid": {
          const invoice = event.data.object;
          const details = invoice.parent?.subscription_details;
          const fields = tracking(details?.metadata);
          if (!details || !fields || invoice.status !== "paid" || invoice.amount_paid <= 0) break;
          const subscriptionId = typeof details.subscription === "string" ? details.subscription : details.subscription.id;
          for (const line of invoice.lines.data) {
            const item = line.parent?.subscription_item_details;
            const price = line.pricing?.price_details?.price;
            if (!item || item.proration || !price || line.amount <= 0) continue;
            if (item.subscription && item.subscription !== subscriptionId) continue;
            await ctx.runMutation(internal.premium.syncSubscription, {
              ...fields, live, subscriptionId,
              payment: { priceId: typeof price === "string" ? price : price.id, periodEnd: line.period.end * 1000 },
            });
          }
          break;
        }
      }
    },
  });
}
