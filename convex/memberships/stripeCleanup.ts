"use node";

import Stripe from "stripe";
import { testStripe } from "./stripeClient";

async function unlessMissing<T>(request: () => Promise<T>): Promise<T | null> {
  try {
    return await request();
  } catch (error) {
    if (error instanceof Stripe.errors.StripeInvalidRequestError && error.code === "resource_missing") return null;
    throw error;
  }
}

export async function closeTestMembership(sessionId?: string, subscriptionId?: string): Promise<void> {
  await closeStripeSubscription(testStripe(), sessionId, subscriptionId);
}

export async function closeStripeSubscription(stripe: Stripe, sessionId?: string, subscriptionId?: string): Promise<void> {
  const ids = new Set(subscriptionId ? [subscriptionId] : []);
  if (sessionId) {
    let checkout = await unlessMissing(() => stripe.checkout.sessions.retrieve(sessionId));
    if (checkout?.status === "open") {
      try {
        checkout = await stripe.checkout.sessions.expire(sessionId);
      } catch (error) {
        checkout = await unlessMissing(() => stripe.checkout.sessions.retrieve(sessionId));
        if (checkout?.status === "open") throw error;
      }
    }
    const subscription = checkout?.subscription;
    if (subscription) ids.add(typeof subscription === "string" ? subscription : subscription.id);
  }
  for (const id of ids) {
    const subscription = await unlessMissing(() => stripe.subscriptions.retrieve(id));
    if (subscription && subscription.status !== "canceled" && subscription.status !== "incomplete_expired") {
      await unlessMissing(() => stripe.subscriptions.cancel(id, { invoice_now: false, prorate: false }));
    }
  }
}
