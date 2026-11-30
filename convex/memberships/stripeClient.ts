"use node";

import Stripe from "stripe";
import { fail } from "../lib/errors";
import { stripeTestKey } from "./config";

export function testStripe(): Stripe {
  const key = stripeTestKey();
  if (key === null) return fail("VALIDATION", "Stripe test billing is unavailable.");
  return new Stripe(key, { maxNetworkRetries: 2 });
}
