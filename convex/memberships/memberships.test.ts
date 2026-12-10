import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type Stripe from "stripe";
import { api, internal } from "../_generated/api";
import { errorCode, setup, signUp, type Test } from "../test/helpers.testing";
import * as stripeClient from "./stripeClient";
import { deletionServices } from "../users/deletionProvider";

const TEST_SECRET = "whsec_membership_fixture";
const PLAN = { name: "Studio membership", benefits: ["Monthly Q&A"], amount: 500, currency: "usd", enabled: true } as const;
const plan = { ...PLAN, benefits: [...PLAN.benefits] };
const paginationOpts = { numItems: 12, cursor: null };
const legacyAttemptToken = "87ab3d87-d435-4b25-87de-1ab52d12accc";

beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_membership_fixture");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", TEST_SECRET);
  vi.stubEnv("STRIPE_BILLING_ORIGIN", "http://localhost:3000");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function actors(t: Test) {
  const creator = await signUp(t, "art_creator");
  const fan = await signUp(t, "fan_member");
  const other = await signUp(t, "other_fan");
  await creator.as.mutation(api.memberships.saveOffer, { offer: plan });
  const target = { creatorId: creator.userId };
  return { creator, fan, other, target };
}

async function signedEvent(t: Test, event: object, secret = TEST_SECRET) {
  const body = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${body}`)));
  const hex = Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return t.fetch("/webhooks/stripe", { method: "POST", headers: { "stripe-signature": `t=${timestamp},v1=${hex}` }, body });
}

test("creators own and validate an offer and can hide it from their profile", async () => {
  const t = setup();
  const { creator, fan, target } = await actors(t);
  await expect(creator.as.query(api.memberships.myOffer, {})).resolves.toMatchObject({ offer: plan, checkoutReady: true });
  await expect(fan.as.query(api.memberships.myOffer, {})).resolves.toMatchObject({ offer: null });
  expect(await errorCode(t.mutation(api.memberships.saveOffer, { offer: plan }))).toBe("UNAUTHENTICATED");
  expect(await errorCode(creator.as.mutation(api.memberships.saveOffer, { offer: { ...plan, amount: 4.99 } }))).toBe("VALIDATION");
  await expect(t.query(api.memberships.forCreator, target)).resolves.toMatchObject({ offer: { amount: 500, benefits: ["Monthly Q&A"] }, membership: null });
  await creator.as.mutation(api.memberships.saveOffer, { offer: { ...plan, enabled: false } });
  await expect(fan.as.query(api.memberships.forCreator, target)).resolves.toBeNull();
  expect(await errorCode(fan.as.mutation(internal.memberships.reserveCheckout, target))).toBe("NOT_FOUND");
});

test("checkout refuses self-subscriptions, blocks, and live Stripe keys", async () => {
  const t = setup();
  const { creator, fan, other, target } = await actors(t);
  expect(await errorCode(creator.as.mutation(internal.memberships.reserveCheckout, target))).toBe("VALIDATION");
  await creator.as.mutation(api.blocks.block, { userId: other.userId });
  await expect(other.as.query(api.memberships.forCreator, target)).resolves.toBeNull();
  expect(await errorCode(other.as.mutation(internal.memberships.reserveCheckout, target))).toBe("NOT_FOUND");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_disallowed");
  await expect(fan.as.query(api.memberships.forCreator, target)).resolves.toMatchObject({ checkoutReady: false });
  expect(await errorCode(fan.as.action(api.memberships.checkout.begin, target))).toBe("VALIDATION");
});

test("concurrent checkout retries share a price snapshot and expired attempts get the new price", async () => {
  const t = setup();
  const { creator, fan, target } = await actors(t);
  const [attempt, concurrent] = await Promise.all([
    fan.as.mutation(internal.memberships.reserveCheckout, target), fan.as.mutation(internal.memberships.reserveCheckout, target),
  ]);
  expect(concurrent).toEqual(attempt);
  await creator.as.mutation(api.memberships.saveOffer, { offer: { ...plan, amount: 725 } });
  expect((await fan.as.mutation(internal.memberships.reserveCheckout, target)).offer.amount).toBe(500);
  await t.mutation(internal.memberships.checkoutUpdate, { membershipId: attempt.id, token: attempt.token, expired: true });
  const renewed = await fan.as.mutation(internal.memberships.reserveCheckout, target);
  expect(renewed.id).toBe(attempt.id);
  expect(renewed.token).not.toBe(attempt.token);
  expect(renewed.offer.amount).toBe(725);
  await t.mutation(internal.memberships.checkoutUpdate, { membershipId: attempt.id, token: attempt.token, subscriptionId: "sub_obsolete" });
  await expect(fan.as.query(api.memberships.myMemberships, { paginationOpts })).resolves.toMatchObject({ page: [{ state: "pending", canResume: true }] });
});

test.each(["current", "legacy"] as const)("Stripe Checkout uses the creator's recurring price, approved origin, and stable %s retry key", async (version) => {
  const t = setup();
  const { fan, target } = await actors(t);
  const attempt = await fan.as.mutation(internal.memberships.reserveCheckout, target);
  if (version === "legacy") {
    await t.run((ctx) => ctx.db.patch("memberships", attempt.id, { attempt: legacyAttemptToken }));
  }
  const metadata = version === "legacy"
    ? { freshpicMembership: attempt.id, freshpicAttempt: legacyAttemptToken }
    : { superCrushMembership: attempt.id, superCrushAttempt: attempt.token };
  const idempotencyKey = version === "legacy" ? `freshpic-membership-${legacyAttemptToken}` : attempt.token;
  if (version === "current") expect(idempotencyKey).toMatch(/^super-crush-membership-/);
  const url = "https://checkout.stripe.com/c/pay/cs_test_member";
  const create = vi.fn(async (params: Stripe.Checkout.SessionCreateParams) => ({
    id: "cs_test_member", status: "open", livemode: false, url, metadata: params.metadata,
  }));
  const retrieve = vi.fn(async () => create.mock.results[0]!.value);
  vi.spyOn(stripeClient, "testStripe").mockReturnValue({ checkout: { sessions: { create, retrieve } } } as unknown as Stripe);
  expect(await fan.as.action(api.memberships.checkout.begin, target)).toBe(url);
  expect(await fan.as.action(api.memberships.checkout.begin, target)).toBe(url);
  expect(retrieve).toHaveBeenCalledWith("cs_test_member");
  expect(create).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledWith(expect.objectContaining({
    mode: "subscription",
    metadata,
    subscription_data: { metadata },
    success_url: "http://localhost:3000/settings/subscriptions?checkout=returned",
    cancel_url: "http://localhost:3000/settings/subscriptions?checkout=cancelled",
    line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: 500, recurring: { interval: "month" }, product_data: { name: PLAN.name } } }],
  }), { idempotencyKey });
});

test("a lost checkout response is retried with the same key and original membership price", async () => {
  const t = setup();
  const { creator, fan, target } = await actors(t);
  const url = "https://checkout.stripe.com/c/pay/cs_test_membership_retry";
  const create = vi.fn(async (params: Stripe.Checkout.SessionCreateParams, _options: Stripe.RequestOptions) => ({
    id: "cs_test_membership_retry", status: "open", livemode: false, url, metadata: params.metadata,
  })).mockRejectedValueOnce(new Error("Lost Stripe response"));
  vi.spyOn(stripeClient, "testStripe").mockReturnValue({ checkout: { sessions: { create } } } as unknown as Stripe);
  const begin = () => fan.as.action(api.memberships.checkout.begin, target);

  await expect(begin()).rejects.toThrow("Lost Stripe response");
  await expect(fan.as.query(api.memberships.myMemberships, { paginationOpts })).resolves.toMatchObject({
    page: [{ state: "pending", canManage: false }],
  });
  await creator.as.mutation(api.memberships.saveOffer, { offer: { ...plan, amount: 725 } });
  await expect(begin()).resolves.toBe(url);

  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
  expect(create.mock.calls[1]?.[0].line_items?.[0]?.price_data?.unit_amount).toBe(500);
  expect(create.mock.calls[1]?.[1].idempotencyKey).toMatch(/^super-crush-membership-/);
});

test.each(["current", "legacy"] as const)("only signed sandbox subscription events with %s metadata activate billing, and cancellation is reflected", async (version) => {
  const t = setup();
  const { fan, other, target } = await actors(t);
  const attempt = await fan.as.mutation(internal.memberships.reserveCheckout, target);
  if (version === "legacy") {
    await t.run((ctx) => ctx.db.patch("memberships", attempt.id, { attempt: legacyAttemptToken }));
  }
  const metadata = version === "legacy"
    ? { freshpicMembership: attempt.id, freshpicAttempt: legacyAttemptToken }
    : { superCrushMembership: attempt.id, superCrushAttempt: attempt.token };
  const created = Math.floor(Date.now() / 1000);
  const envelope = (type: string, id: string, status: string, time: number, livemode = false) => ({
    object: "event", id, type, created: time, livemode,
    data: { object: {
      id: "sub_membership", object: "subscription", status, customer: "cus_member",
      items: { data: [{ price: { id: "price_member" }, quantity: 1, current_period_end: created + 3600 }] },
      metadata,
    } },
  });
  const pending = () => fan.as.query(api.memberships.myMemberships, { paginationOpts });
  expect((await pending()).page[0]?.state).toBe("pending");
  const active = envelope("customer.subscription.created", "evt_member_created", "active", created);
  expect((await signedEvent(t, active, "whsec_incorrect")).status).toBe(400);
  expect((await pending()).page[0]?.state).toBe("pending");
  expect((await signedEvent(t, { ...active, id: "evt_live", livemode: true })).status).toBe(200);
  expect((await pending()).page[0]?.state).toBe("pending");
  expect((await signedEvent(t, active)).status).toBe(200);
  expect((await signedEvent(t, active)).status).toBe(200);
  expect((await pending()).page[0]).toMatchObject({ state: "active", canManage: true, canResume: false });
  expect(await errorCode(fan.as.mutation(internal.memberships.reserveCheckout, target))).toBe("VALIDATION");
  expect(await fan.as.query(internal.memberships.portalCustomer, { membershipId: attempt.id })).toBe("cus_member");
  expect(await errorCode(other.as.query(internal.memberships.portalCustomer, { membershipId: attempt.id }))).toBe("NOT_FOUND");
  expect((await other.as.query(api.memberships.myMemberships, { paginationOpts })).page).toEqual([]);
  expect((await signedEvent(t, envelope("customer.subscription.deleted", "evt_member_ended", "canceled", created + 1))).status).toBe(200);
  expect((await signedEvent(t, envelope("customer.subscription.updated", "evt_member_delayed", "active", created))).status).toBe(200);
  expect((await pending()).page[0]).toMatchObject({ state: "ended", canManage: false });
});

test("creator account deletion closes test billing and removes both the offer and membership", async () => {
  vi.useFakeTimers();
  const t = setup();
  const { creator, fan, target } = await actors(t);
  const membership = await fan.as.mutation(internal.memberships.reserveCheckout, target);
  await t.mutation(internal.memberships.checkoutUpdate, { membershipId: membership.id, token: membership.token, sessionId: "cs_test_member", subscriptionId: "sub_member" });
  const close = vi.spyOn(deletionServices, "membership").mockResolvedValue(undefined);
  vi.spyOn(deletionServices, "firebase").mockResolvedValue(undefined);
  await creator.as.mutation(api.users.requestDeletion, { username: "art_creator" });
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
  expect(close).toHaveBeenCalledWith("cs_test_member", "sub_member");
  expect((await fan.as.query(api.memberships.myMemberships, { paginationOpts })).page).toEqual([]);
  expect(await t.query(api.memberships.forCreator, target)).toBeNull();
});
