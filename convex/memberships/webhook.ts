import { registerRoutes } from "@convex-dev/stripe";
import type { HttpRouter } from "convex/server";
import { components, internal } from "../_generated/api";
import { readStripeCheckoutTracking, stripeTestKey } from "./config";

export function registerMembershipWebhook(http: HttpRouter) {
  registerRoutes(http, components.stripe, {
    webhookPath: "/webhooks/stripe",
    get STRIPE_SECRET_KEY() {
      const key = stripeTestKey();
      if (key === null) throw new Error("Stripe sandbox webhook is unavailable.");
      return key;
    },
    onEvent: async (ctx, event) => {
      if (event.livemode || stripeTestKey() === null) return;
      switch (event.type) {
        case "customer.subscription.created":
        case "customer.subscription.updated":
        case "customer.subscription.deleted": {
          const subscription = event.data.object;
          const tracking = readStripeCheckoutTracking(subscription.metadata);
          if (tracking) await ctx.runMutation(internal.memberships.checkoutUpdate, {
            ...tracking, subscriptionId: subscription.id,
          });
          break;
        }
        case "checkout.session.completed":
        case "checkout.session.expired": {
          const session = event.data.object;
          const tracking = readStripeCheckoutTracking(session.metadata);
          if (session.mode !== "subscription" || !tracking) break;
          const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
          await ctx.runMutation(internal.memberships.checkoutUpdate, {
            ...tracking, sessionId: session.id,
            ...(subscriptionId ? { subscriptionId } : {}), expired: event.type === "checkout.session.expired",
          });
          break;
        }
      }
    },
  });
}
