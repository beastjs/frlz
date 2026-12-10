import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type Stripe from "stripe";
import { api, components, internal } from "../_generated/api";
import { errorCode, setup, signUp, type Test } from "../test/helpers.testing";
import { deletionServices } from "../users/deletionProvider";
import * as stripeClient from "./stripeClient";

const secret = "whsec_premium_fixture";
const priceId = "price_monthly";

beforeEach(() => {
  vi.stubEnv("STRIPE_PREMIUM_SECRET_KEY", "sk_test_premium_fixture");
  vi.stubEnv("STRIPE_PREMIUM_WEBHOOK_SECRET", secret);
  vi.stubEnv("STRIPE_PREMIUM_PRICE_ID", priceId);
  vi.stubEnv("STRIPE_BILLING_ORIGIN", "http://localhost:3000");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function signedEvent(t: Test, id: string, type: string, object: object, options?: { secret?: string; live?: boolean; created?: number }) {
  const timestamp = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({
    object: "event", id, type, created: options?.created ?? timestamp, livemode: options?.live ?? false, data: { object },
  });
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(options?.secret ?? secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${body}`)));
  const hex = Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return t.fetch("/webhooks/stripe/premium", { method: "POST", headers: { "stripe-signature": `t=${timestamp},v1=${hex}` }, body });
}

test("Premium checkout is account-bound, uses the configured recurring price, and reuses an open session", async () => {
  const t = setup();
  const { as } = await signUp(t, "premium_checkout");
  expect(await errorCode(t.action(api.premium.checkout.begin, {}))).toBe("UNAUTHENTICATED");
  await expect(t.query(api.premium.status, {})).resolves.toMatchObject({ state: "available", checkoutReady: false });
  const [attempt, retry] = await Promise.all([
    as.mutation(internal.premium.reserveCheckout, {}),
    as.mutation(internal.premium.reserveCheckout, {}),
  ]);
  expect(retry).toEqual(attempt);

  const url = "https://checkout.stripe.com/c/pay/cs_test_premium";
  const metadata = { superCrushPremium: attempt.id, superCrushPremiumAttempt: attempt.token };
  const session = { id: "cs_test_premium", livemode: false, status: "open", url, metadata };
  const retrievePrice = vi.fn(async () => ({
    active: true, livemode: false, unit_amount: 750, recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  }));
  const create = vi.fn(async () => session);
  const retrieve = vi.fn(async () => session);
  vi.spyOn(stripeClient, "premiumStripe").mockReturnValue({
    prices: { retrieve: retrievePrice }, checkout: { sessions: { create, retrieve } },
  } as unknown as Stripe);

  expect(await as.action(api.premium.checkout.begin, {})).toBe(url);
  expect(await as.action(api.premium.checkout.begin, {})).toBe(url);
  expect(retrievePrice).toHaveBeenCalledWith(priceId);
  expect(create).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledWith(expect.objectContaining({
    mode: "subscription", metadata, subscription_data: { metadata }, line_items: [{ price: priceId, quantity: 1 }],
    success_url: "http://localhost:3000/premium?checkout=returned",
    cancel_url: "http://localhost:3000/premium?checkout=cancelled",
  }), { idempotencyKey: attempt.token });
  expect(retrieve).toHaveBeenCalledWith(session.id);
  await expect(as.query(api.premium.status, {})).resolves.toMatchObject({ state: "pending", accessUntil: null });
});

test("a lost Premium checkout response can be retried without granting access or changing the Stripe key", async () => {
  const t = setup();
  const { as } = await signUp(t, "premium_retry");
  const url = "https://checkout.stripe.com/c/pay/cs_test_premium_retry";
  const create = vi.fn(async (params: Stripe.Checkout.SessionCreateParams, _options: Stripe.RequestOptions) => ({
    id: "cs_test_premium_retry", status: "open", livemode: false, url, metadata: params.metadata,
  })).mockRejectedValueOnce(new Error("Lost Stripe response"));
  vi.spyOn(stripeClient, "premiumStripe").mockReturnValue({
    prices: { retrieve: async () => ({
      active: true, livemode: false, unit_amount: 750, recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
    }) },
    checkout: { sessions: { create } },
  } as unknown as Stripe);

  await expect(as.action(api.premium.checkout.begin, {})).rejects.toThrow("Lost Stripe response");
  await expect(as.action(api.premium.checkout.begin, {})).resolves.toBe(url);
  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
  expect(create.mock.calls[1]?.[1].idempotencyKey).toEqual(expect.any(String));
  await expect(as.query(api.premium.status, {})).resolves.toMatchObject({ state: "pending", accessUntil: null, canManage: false });
});

test("Premium requires a signed matching paid invoice and an active subscription owned by the account", async () => {
  vi.useFakeTimers();
  const t = setup();
  const { as, userId } = await signUp(t, "premium_buyer");
  const { as: other } = await signUp(t, "premium_other");
  const attempt = await as.mutation(internal.premium.reserveCheckout, {});
  const metadata = { superCrushPremium: attempt.id, superCrushPremiumAttempt: attempt.token };
  const now = Math.floor(Date.now() / 1000);
  const periodEnd = now + 3600;
  const invoice = (id: string, price = priceId, amount = 750) => ({
    id, object: "invoice", created: now, status: "paid", customer: "cus_premium",
    amount_due: amount, amount_paid: amount,
    parent: { subscription_details: { subscription: "sub_premium", metadata } },
    lines: { data: [{
      amount,
      parent: { subscription_item_details: { subscription: "sub_premium", proration: false } },
      pricing: { price_details: { price } }, period: { end: periodEnd },
    }] },
  });
  const subscription = {
    id: "sub_premium", object: "subscription", status: "active", customer: "cus_premium", metadata,
    cancel_at_period_end: true,
    items: { data: [{ price: { id: priceId }, quantity: 1, current_period_end: periodEnd }] },
  };
  const access = () => as.query(api.premium.status, {});

  expect((await signedEvent(t, "evt_created", "customer.subscription.created", subscription)).status).toBe(200);
  expect((await signedEvent(t, "evt_invalid", "invoice.paid", invoice("in_invalid"), { secret: "whsec_invalid" })).status).toBe(400);
  expect((await signedEvent(t, "evt_zero", "invoice.paid", invoice("in_zero", priceId, 0))).status).toBe(200);
  expect((await signedEvent(t, "evt_other_price", "invoice.paid", invoice("in_other_price", "price_other"))).status).toBe(200);
  expect((await signedEvent(t, "evt_live", "invoice.paid", invoice("in_live"), { live: true })).status).toBe(200);
  await expect(access()).resolves.toMatchObject({ state: "pending", accessUntil: null });

  expect((await signedEvent(t, "evt_paid", "invoice.paid", invoice("in_paid"))).status).toBe(200);
  expect((await signedEvent(t, "evt_paid", "invoice.paid", invoice("in_paid"))).status).toBe(200);
  await expect(access()).resolves.toMatchObject({ state: "active", accessUntil: periodEnd * 1000, canManage: true, cancelAtPeriodEnd: true });
  await expect(other.query(api.premium.status, {})).resolves.toMatchObject({ state: "available", accessUntil: null, canManage: false });
  expect(await errorCode(other.query(internal.premium.portalCustomer, {}))).toBe("VALIDATION");
  expect(await as.query(internal.premium.portalCustomer, {})).toBe("cus_premium");
  expect(await errorCode(as.mutation(internal.premium.reserveCheckout, {}))).toBe("VALIDATION");

  await t.run((ctx) => ctx.db.patch("users", userId, { status: "suspended" }));
  await expect(access()).resolves.toMatchObject({ accessUntil: null });
  await t.run((ctx) => ctx.db.patch("users", userId, { status: "active" }));

  await vi.advanceTimersByTimeAsync(periodEnd * 1000 - Date.now());
  await t.finishInProgressScheduledFunctions();
  await expect(access()).resolves.toMatchObject({ state: "payment_attention", accessUntil: null });
  expect((await t.run((ctx) => ctx.db.get("premium_accounts", attempt.id)))?.paidThrough).toBe(0);

  const cancelled = { ...subscription, status: "canceled" };
  expect((await signedEvent(t, "evt_deleted", "customer.subscription.deleted", cancelled, { created: now + 2 })).status).toBe(200);
  expect((await signedEvent(t, "evt_stale", "customer.subscription.updated", subscription, { created: now + 1 })).status).toBe(200);
  await expect(access()).resolves.toMatchObject({ state: "available", accessUntil: null, canManage: false, checkoutReady: true });
});

test("deleting an account closes Premium billing before removing the account's billing row", async () => {
  vi.useFakeTimers();
  const t = setup();
  const { as } = await signUp(t, "premium_delete");
  const { id, token } = await as.mutation(internal.premium.reserveCheckout, {});
  await t.mutation(internal.premium.recordSession, { id, token, sessionId: "cs_test_delete", expired: false });
  await t.mutation(internal.premium.syncSubscription, { accountId: id, token, live: false, subscriptionId: "sub_delete" });
  const close = vi.spyOn(deletionServices, "premium").mockResolvedValue(undefined);
  vi.spyOn(deletionServices, "firebase").mockResolvedValue(undefined);

  await as.mutation(api.users.requestDeletion, { username: "premium_delete" });
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
  expect(close).toHaveBeenCalledWith(false, "cs_test_delete", "sub_delete");
  expect(await t.run((ctx) => ctx.db.get("premium_accounts", id))).toBeNull();
});

test("the Premium directory paginates visible creators with enabled offers for paying members only", async () => {
  const t = setup();
  const { as, userId } = await signUp(t, "premium_directory");
  const { as: free } = await signUp(t, "premium_free");
  const visible = await signUp(t, "premium_visible");
  const another = await signUp(t, "premium_another");
  const blocked = await signUp(t, "premium_blocked");
  const privateCreator = await signUp(t, "premium_private", { isPrivate: true });
  const disabled = await signUp(t, "premium_disabled");
  const offer = { name: "Creator membership", amount: 500, currency: "usd", benefits: ["Members' posts"], enabled: true } as const;
  for (const creator of [visible, another, blocked, privateCreator, disabled]) {
    await creator.as.mutation(api.memberships.saveOffer, { offer: { ...offer, benefits: [...offer.benefits], enabled: creator !== disabled } });
  }
  await blocked.as.mutation(api.blocks.block, { userId });

  const firstPage = { paginationOpts: { cursor: null, numItems: 10 } };
  await expect(t.query(api.premium.listCreators, firstPage)).resolves.toMatchObject({ page: [], isDone: true });
  await expect(free.query(api.premium.listCreators, firstPage)).resolves.toMatchObject({ page: [], isDone: true });
  const { id, token } = await as.mutation(internal.premium.reserveCheckout, {});
  const subscriptionId = "sub_directory";
  const currentPeriodEnd = Math.floor(Date.now() / 1000) + 3600;
  await t.run((ctx) => ctx.runMutation(components.premiumStripe.private.handleSubscriptionCreated, {
    stripeSubscriptionId: subscriptionId, stripeCustomerId: "cus_directory", status: "active",
    currentPeriodEnd, cancelAtPeriodEnd: false, priceId, quantity: 1,
  }));
  await t.mutation(internal.premium.syncSubscription, { accountId: id, token, live: false, subscriptionId });
  await expect(as.query(api.premium.listCreators, firstPage)).resolves.toMatchObject({ page: [] });
  await t.mutation(internal.premium.syncSubscription, {
    accountId: id, token, live: false, subscriptionId, payment: { priceId, periodEnd: currentPeriodEnd * 1000 },
  });

  const page = await as.query(api.premium.listCreators, firstPage);
  expect(page.page.map(({ username }) => username)).toEqual(["premium_another", "premium_visible"]);
  expect(page.isDone).toBe(true);

  const partial = await as.query(api.premium.listCreators, { paginationOpts: { cursor: null, numItems: 3 } });
  expect(partial.page.map(({ username }) => username)).toEqual(["premium_another"]);
  expect(partial.isDone).toBe(false);
  const next = await as.query(api.premium.listCreators, { paginationOpts: { cursor: partial.continueCursor, numItems: 3 } });
  expect(next.page.map(({ username }) => username)).toEqual(["premium_visible"]);
});
