import { env } from "../_generated/server";

const checkoutKeyPrefix = "super-crush-membership-";
// Existing Stripe objects and retried requests must use their original field names and key.
const legacyCheckoutNamespace = "freshpic";

export function newCheckoutToken(): string {
  return `${checkoutKeyPrefix}${crypto.randomUUID()}`;
}

export function stripeCheckoutTracking(membershipId: string, token: string): {
  metadata: Record<string, string>;
  idempotencyKey: string;
} {
  if (token.startsWith(checkoutKeyPrefix)) {
    return { metadata: { superCrushMembership: membershipId, superCrushAttempt: token }, idempotencyKey: token };
  }
  return {
    metadata: { [`${legacyCheckoutNamespace}Membership`]: membershipId, [`${legacyCheckoutNamespace}Attempt`]: token },
    idempotencyKey: `${legacyCheckoutNamespace}-membership-${token}`,
  };
}

export function readStripeCheckoutTracking(metadata: Record<string, string> | null | undefined) {
  if (metadata?.superCrushMembership && metadata.superCrushAttempt) {
    return { membershipId: metadata.superCrushMembership, token: metadata.superCrushAttempt };
  }
  const membershipId = metadata?.[`${legacyCheckoutNamespace}Membership`];
  const token = metadata?.[`${legacyCheckoutNamespace}Attempt`];
  return membershipId && token ? { membershipId, token } : null;
}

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
