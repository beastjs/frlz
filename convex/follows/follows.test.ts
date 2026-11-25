// Follows and follow requests: following public and private accounts, answering
// requests, the follower/following counters, the relationship the profile page shows,
// and who may read follow lists.
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test } from "../test/helpers.testing";

const PAGE = { numItems: 10, cursor: null };

async function requestRows(t: Test) {
  return await t.run((ctx) => ctx.db.query("follow_requests").collect());
}

async function followRows(t: Test) {
  return await t.run((ctx) => ctx.db.query("follows").collect());
}

/** The usernames on a page of profile cards. */
function names(page: { username: string }[]): string[] {
  return page.map((card) => card.username);
}

describe("follow", () => {
  test("cannot follow self", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    expect(await errorCode(ana.as.mutation(api.follows.follow, { userId: ana.userId }))).toBe("VALIDATION");
    expect(await followRows(t)).toEqual([]);
  });

  test("follow public account is immediate", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    expect(await ana.as.mutation(api.follows.follow, { userId: ben.userId })).toEqual({ status: "following" });
    const rows = await followRows(t);
    expect(rows.map((row) => [row.followerId, row.followingId])).toEqual([[ana.userId, ben.userId]]);
    expect(await requestRows(t)).toEqual([]);
  });

  test("follow private account creates request", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    expect(await ana.as.mutation(api.follows.follow, { userId: ben.userId })).toEqual({ status: "requested" });
    expect(await followRows(t)).toEqual([]);
    const requests = await requestRows(t);
    expect(requests.map((row) => [row.fromId, row.toId])).toEqual([[ana.userId, ben.userId]]);
  });

  test("follow is idempotent", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd", { isPrivate: true });
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    expect(await ana.as.mutation(api.follows.follow, { userId: ben.userId })).toEqual({ status: "following" });
    await ana.as.mutation(api.follows.follow, { userId: cyd.userId });
    expect(await ana.as.mutation(api.follows.follow, { userId: cyd.userId })).toEqual({ status: "requested" });
    expect(await followRows(t)).toHaveLength(1);
    expect(await requestRows(t)).toHaveLength(1);
    expect(await t.query(api.follows.counts, { userId: ben.userId })).toEqual({ followers: 1, following: 0 });
  });

  test("blocked user cannot follow", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ben.as.mutation(api.blocks.block, { userId: ana.userId });
    // The blocked side gets NOT_FOUND, as for a missing account: they mustn't learn of the block.
    expect(await errorCode(ana.as.mutation(api.follows.follow, { userId: ben.userId }))).toBe("NOT_FOUND");
    // The blocker already knows, so they get BLOCKED.
    expect(await errorCode(ben.as.mutation(api.follows.follow, { userId: ana.userId }))).toBe("BLOCKED");
    // In a mutual block both are blockers: BLOCKED both ways.
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    expect(await errorCode(ana.as.mutation(api.follows.follow, { userId: ben.userId }))).toBe("BLOCKED");
    expect(await followRows(t)).toEqual([]);
    expect(await requestRows(t)).toEqual([]);
  });

  test("a private account that blocked you gives NOT_FOUND, with no request left behind", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    await ben.as.mutation(api.blocks.block, { userId: ana.userId });
    expect(await errorCode(ana.as.mutation(api.follows.follow, { userId: ben.userId }))).toBe("NOT_FOUND");
    expect(await requestRows(t)).toEqual([]);
  });

  test("following a deleted account is NOT_FOUND; following needs an active caller", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    await t.run((ctx) => ctx.db.patch("users", ben.userId, { status: "deleted" }));
    expect(await errorCode(ana.as.mutation(api.follows.follow, { userId: ben.userId }))).toBe("NOT_FOUND");
    expect(await errorCode(t.mutation(api.follows.follow, { userId: cyd.userId }))).toBe("UNAUTHENTICATED");
    await t.run((ctx) => ctx.db.patch("users", ana.userId, { status: "suspended" }));
    expect(await errorCode(ana.as.mutation(api.follows.follow, { userId: cyd.userId }))).toBe("ACCOUNT_SUSPENDED");
  });

  test("unfollow ends the follow and is harmless to repeat", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await ana.as.mutation(api.follows.unfollow, { userId: ben.userId });
    expect(await followRows(t)).toEqual([]);
    await ana.as.mutation(api.follows.unfollow, { userId: ben.userId });
    expect(await t.query(api.follows.counts, { userId: ben.userId })).toEqual({ followers: 0, following: 0 });
  });
});

describe("follow requests", () => {
  test("accepting creates follow and deletes request", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    const [request] = await requestRows(t);

    await ben.as.mutation(api.follows.respondToRequest, { requestId: request._id, accept: true });

    expect(await requestRows(t)).toEqual([]);
    const rows = await followRows(t);
    expect(rows.map((row) => [row.followerId, row.followingId])).toEqual([[ana.userId, ben.userId]]);
    expect(await t.query(api.follows.counts, { userId: ben.userId })).toEqual({ followers: 1, following: 0 });
    expect(await t.query(api.follows.counts, { userId: ana.userId })).toEqual({ followers: 0, following: 1 });
  });

  test("declining deletes the request without a follow", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    const [request] = await requestRows(t);

    await ben.as.mutation(api.follows.respondToRequest, { requestId: request._id, accept: false });

    expect(await requestRows(t)).toEqual([]);
    expect(await followRows(t)).toEqual([]);
    expect(await t.query(api.follows.counts, { userId: ben.userId })).toEqual({ followers: 0, following: 0 });
    // Answering a request that is gone is NOT_FOUND.
    expect(
      await errorCode(ben.as.mutation(api.follows.respondToRequest, { requestId: request._id, accept: true })),
    ).toBe("NOT_FOUND");
  });

  test("only the target can respond to a request", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    const cyd = await signUp(t, "cyd");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    const [request] = await requestRows(t);

    for (const who of [ana, cyd]) {
      expect(
        await errorCode(who.as.mutation(api.follows.respondToRequest, { requestId: request._id, accept: true })),
      ).toBe("FORBIDDEN");
    }
    expect(await requestRows(t)).toHaveLength(1);
    expect(await followRows(t)).toEqual([]);
  });

  test("cancelRequest removes the request", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    const cyd = await signUp(t, "cyd");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await cyd.as.mutation(api.follows.follow, { userId: ben.userId });

    await ana.as.mutation(api.follows.cancelRequest, { userId: ben.userId });

    const left = await requestRows(t);
    expect(left.map((row) => row.fromId)).toEqual([cyd.userId]);
    expect(await followRows(t)).toEqual([]);
    // Cancelling again is harmless.
    await ana.as.mutation(api.follows.cancelRequest, { userId: ben.userId });
  });

  test("listRequests shows only your pending requests, newest first", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    const cyd = await signUp(t, "cyd");
    const dee = await signUp(t, "dee", { isPrivate: true });
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await cyd.as.mutation(api.follows.follow, { userId: ben.userId });
    await ana.as.mutation(api.follows.follow, { userId: dee.userId });

    const result = await ben.as.query(api.follows.listRequests, { paginationOpts: PAGE });
    expect(names(result.page)).toEqual(["cyd", "ana"]);
    const [request] = await t.run((ctx) =>
      ctx.db
        .query("follow_requests")
        .withIndex("by_pair", (q) => q.eq("fromId", cyd.userId).eq("toId", ben.userId))
        .collect(),
    );
    expect(result.page[0].requestId).toBe(request._id);
    expect(await errorCode(t.query(api.follows.listRequests, { paginationOpts: PAGE }))).toBe("UNAUTHENTICATED");
  });
});

describe("hasPendingRequests", () => {
  test("true while someone is waiting, false once answered", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    expect(await ben.as.query(api.follows.hasPendingRequests, {})).toBe(false);
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    expect(await ben.as.query(api.follows.hasPendingRequests, {})).toBe(true);
    // Only requests *to* you count.
    expect(await ana.as.query(api.follows.hasPendingRequests, {})).toBe(false);
    const [request] = await requestRows(t);
    await ben.as.mutation(api.follows.respondToRequest, { requestId: request._id, accept: false });
    expect(await ben.as.query(api.follows.hasPendingRequests, {})).toBe(false);
    expect(await errorCode(t.query(api.follows.hasPendingRequests, {}))).toBe("UNAUTHENTICATED");
  });

  test("an older request still counts when the newest is from a deleted account", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    const cyd = await signUp(t, "cyd");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await cyd.as.mutation(api.follows.follow, { userId: ben.userId });
    await t.run((ctx) => ctx.db.patch("users", cyd.userId, { status: "deleted" }));
    // The newest request (cyd's) is filtered out of listRequests' first page of one...
    const first = await ben.as.query(api.follows.listRequests, { paginationOpts: { numItems: 1, cursor: null } });
    expect(first.page).toEqual([]);
    expect(first.isDone).toBe(false);
    // ...but ana is still waiting.
    expect(await ben.as.query(api.follows.hasPendingRequests, {})).toBe(true);
    await t.run((ctx) => ctx.db.patch("users", ana.userId, { status: "deleted" }));
    expect(await ben.as.query(api.follows.hasPendingRequests, {})).toBe(false);
  });
});

describe("counts", () => {
  test("counts update on follow and unfollow", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    expect(await t.query(api.follows.counts, { userId: ben.userId })).toEqual({ followers: 0, following: 0 });

    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await cyd.as.mutation(api.follows.follow, { userId: ben.userId });
    await ben.as.mutation(api.follows.follow, { userId: ana.userId });
    expect(await t.query(api.follows.counts, { userId: ben.userId })).toEqual({ followers: 2, following: 1 });
    expect(await t.query(api.follows.counts, { userId: ana.userId })).toEqual({ followers: 1, following: 1 });

    await ana.as.mutation(api.follows.unfollow, { userId: ben.userId });
    expect(await t.query(api.follows.counts, { userId: ben.userId })).toEqual({ followers: 1, following: 1 });
    expect(await t.query(api.follows.counts, { userId: ana.userId })).toEqual({ followers: 1, following: 0 });
  });

  test("block decrements both counters", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await ben.as.mutation(api.follows.follow, { userId: ana.userId });
    await cyd.as.mutation(api.follows.follow, { userId: ben.userId });

    await ana.as.mutation(api.blocks.block, { userId: ben.userId });

    expect(await t.query(api.follows.counts, { userId: ana.userId })).toEqual({ followers: 0, following: 0 });
    expect(await t.query(api.follows.counts, { userId: ben.userId })).toEqual({ followers: 1, following: 0 });
  });
});

describe("relationship", () => {
  async function stateOf(as: { query: Test["query"] }, userId: Id<"users">) {
    return await as.query(api.follows.relationship, { userId });
  }

  test("names how the viewer and the account are connected", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd", { isPrivate: true });

    expect(await stateOf(ana.as, ana.userId)).toEqual({ state: "self", canViewContent: true });
    expect(await stateOf(ana.as, ben.userId)).toEqual({ state: "none", canViewContent: true });
    expect(await stateOf(ana.as, cyd.userId)).toEqual({ state: "none", canViewContent: false });

    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    expect(await stateOf(ana.as, ben.userId)).toEqual({ state: "following", canViewContent: true });
    expect(await stateOf(ben.as, ana.userId)).toEqual({ state: "follows_you", canViewContent: true });

    await ben.as.mutation(api.follows.follow, { userId: ana.userId });
    expect(await stateOf(ana.as, ben.userId)).toEqual({ state: "mutual", canViewContent: true });

    await ana.as.mutation(api.follows.follow, { userId: cyd.userId });
    expect(await stateOf(ana.as, cyd.userId)).toEqual({ state: "requested", canViewContent: false });

    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    expect(await stateOf(ana.as, ben.userId)).toEqual({ state: "blocked", canViewContent: false });
  });

  test("a block shows only to the blocker; the blocked side sees an unavailable account", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ben.as.mutation(api.follows.follow, { userId: ana.userId });
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });

    expect(await stateOf(ana.as, ben.userId)).toEqual({ state: "blocked", canViewContent: false });
    // ben can't tell ana blocked him: it reads like a missing account.
    expect(await stateOf(ben.as, ana.userId)).toEqual({ state: "none", canViewContent: false });

    // Once ben blocks ana too, he is a blocker and sees his own block.
    await ben.as.mutation(api.blocks.block, { userId: ana.userId });
    expect(await stateOf(ben.as, ana.userId)).toEqual({ state: "blocked", canViewContent: false });
    expect(await stateOf(ana.as, ben.userId)).toEqual({ state: "blocked", canViewContent: false });
  });

  test("relationship.canViewContent is true for a follower of a private account", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    const [request] = await requestRows(t);
    await ben.as.mutation(api.follows.respondToRequest, { requestId: request._id, accept: true });

    expect(await stateOf(ana.as, ben.userId)).toEqual({ state: "following", canViewContent: true });
  });

  test("signed-out callers see none, and content only on public accounts", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    expect(await t.query(api.follows.relationship, { userId: ana.userId })).toEqual({ state: "none", canViewContent: true });
    expect(await t.query(api.follows.relationship, { userId: ben.userId })).toEqual({ state: "none", canViewContent: false });
  });
});

describe("follow lists", () => {
  test("lists followers and following as profile cards, newest first", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    await ben.as.mutation(api.follows.follow, { userId: ana.userId });
    await cyd.as.mutation(api.follows.follow, { userId: ana.userId });
    await ana.as.mutation(api.follows.follow, { userId: cyd.userId });

    const followers = await t.query(api.follows.listFollowers, { userId: ana.userId, paginationOpts: PAGE });
    expect(names(followers.page)).toEqual(["cyd", "ben"]);
    expect(followers.isDone).toBe(true);
    const following = await ben.as.query(api.follows.listFollowing, { userId: ana.userId, paginationOpts: PAGE });
    expect(names(following.page)).toEqual(["cyd"]);
    expect(following.page[0].isSelf).toBe(false);
  });

  test("private account's followers list is FORBIDDEN to strangers", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    const cyd = await signUp(t, "cyd");
    await cyd.as.mutation(api.follows.follow, { userId: ben.userId });
    const [request] = await requestRows(t);
    await ben.as.mutation(api.follows.respondToRequest, { requestId: request._id, accept: true });

    const args = { userId: ben.userId, paginationOpts: PAGE };
    expect(await errorCode(ana.as.query(api.follows.listFollowers, args))).toBe("FORBIDDEN");
    expect(await errorCode(ana.as.query(api.follows.listFollowing, args))).toBe("FORBIDDEN");
    expect(await errorCode(t.query(api.follows.listFollowers, args))).toBe("FORBIDDEN");
    // The owner and its followers may.
    expect(names((await ben.as.query(api.follows.listFollowers, args)).page)).toEqual(["cyd"]);
    expect(names((await cyd.as.query(api.follows.listFollowers, args)).page)).toEqual(["cyd"]);
  });

  test("lists hide users in a block relationship with the viewer", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    const dee = await signUp(t, "dee");
    const eve = await signUp(t, "eve");
    for (const who of [ben, cyd, dee]) await who.as.mutation(api.follows.follow, { userId: eve.userId });
    for (const who of [ben, cyd, dee]) await eve.as.mutation(api.follows.follow, { userId: who.userId });
    // ana blocked ben; dee blocked ana.
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    await dee.as.mutation(api.blocks.block, { userId: ana.userId });

    const args = { userId: eve.userId, paginationOpts: PAGE };
    expect(names((await ana.as.query(api.follows.listFollowers, args)).page)).toEqual(["cyd"]);
    expect(names((await ana.as.query(api.follows.listFollowing, args)).page)).toEqual(["cyd"]);
    // Other viewers still see everyone.
    expect(names((await cyd.as.query(api.follows.listFollowers, args)).page)).toEqual(["dee", "cyd", "ben"]);
  });

  test("lists don't reveal a block to the blocked side", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    const lists = [api.follows.listFollowers, api.follows.listFollowing];

    for (const list of lists) {
      // The blocker already knows: FORBIDDEN.
      expect(await errorCode(ana.as.query(list, { userId: ben.userId, paginationOpts: PAGE }))).toBe("FORBIDDEN");
      // The blocked side gets NOT_FOUND, as for a missing account.
      expect(await errorCode(ben.as.query(list, { userId: ana.userId, paginationOpts: PAGE }))).toBe("NOT_FOUND");
      // Anyone else still sees the lists.
      expect((await cyd.as.query(list, { userId: ana.userId, paginationOpts: PAGE })).page).toEqual([]);
    }

    // In a mutual block both are blockers: FORBIDDEN both ways.
    await ben.as.mutation(api.blocks.block, { userId: ana.userId });
    for (const list of lists) {
      expect(await errorCode(ben.as.query(list, { userId: ana.userId, paginationOpts: PAGE }))).toBe("FORBIDDEN");
      expect(await errorCode(ana.as.query(list, { userId: ben.userId, paginationOpts: PAGE }))).toBe("FORBIDDEN");
    }
  });

  test("a private account that blocked you gives NOT_FOUND for its lists", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    await ben.as.mutation(api.blocks.block, { userId: ana.userId });
    for (const list of [api.follows.listFollowers, api.follows.listFollowing]) {
      // NOT_FOUND, as for a missing account, not the FORBIDDEN a private account gives
      // strangers: FORBIDDEN would tell the blocked side the account is still there.
      expect(await errorCode(ana.as.query(list, { userId: ben.userId, paginationOpts: PAGE }))).toBe("NOT_FOUND");
    }
  });

  test("lists of a deleted account are NOT_FOUND", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    await t.run((ctx) => ctx.db.patch("users", ana.userId, { status: "deleted" }));
    expect(await errorCode(t.query(api.follows.listFollowers, { userId: ana.userId, paginationOpts: PAGE }))).toBe(
      "NOT_FOUND",
    );
  });
});
