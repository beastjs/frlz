import { env } from "../_generated/server";

export function stripeTestKey(): string | null {
  const key = env.STRIPE_SECRET_KEY?.trim();
  return key?.startsWith("sk_test_") ? key : null;
}

export function billingOrigin(): string | null {
  const value = env.STRIPE_BILLING_ORIGIN?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
    if ((!local && url.protocol !== "https:") || value !== url.origin) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function testCheckoutReady(): boolean {
  return stripeTestKey() !== null && env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_") === true && billingOrigin() !== null;
}
