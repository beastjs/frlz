import { env } from "../_generated/server";
import { billingOrigin } from "../memberships/config";

export const PREMIUM_PATH = "/premium";

export function premiumStripeKey() {
  const key = env.STRIPE_PREMIUM_SECRET_KEY?.trim();
  return key && /^(sk|rk)_(live|test)_/.test(key) ? key : null;
}

export function premiumMode(): boolean | null {
  const key = premiumStripeKey();
  return key === null ? null : /^(sk|rk)_live_/.test(key);
}

export function premiumWebhookSecret() {
  const secret = env.STRIPE_PREMIUM_WEBHOOK_SECRET?.trim();
  return secret?.startsWith("whsec_") ? secret : null;
}

export function premiumCheckoutConfig() {
  const live = premiumMode();
  const origin = billingOrigin();
  const priceId = env.STRIPE_PREMIUM_PRICE_ID?.trim();
  return live !== null && origin && (!live || origin.startsWith("https://")) &&
    priceId?.startsWith("price_") && premiumWebhookSecret() ? { origin, priceId, live } : null;
}
