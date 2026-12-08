"use node";

import Stripe from "stripe";
import { fail } from "../lib/errors";
import { premiumStripeKey } from "./config";

export function premiumStripe(): Stripe {
  const key = premiumStripeKey();
  if (key === null) return fail("VALIDATION", "Premium billing is unavailable.");
  return new Stripe(key, { maxNetworkRetries: 2 });
}
