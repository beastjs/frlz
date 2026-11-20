// Blocks, mutes and the privacy setting: the mutations people use, and what they do to
// follows, follow requests and profile lookups. Follows and requests are written
// straight to their tables, past the counters (convex/follows/follows.test.ts covers those).
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test } from "../test/helpers.testing";

type Users = Id<"users">;
const PAGE = { numItems: 10, cursor: null };

async function addFollow(t: Test, followerId: Users, followingId: Users): Promise<void> {
  await t.run((ctx) => ctx.db.insert("follows", { followerId, followingId, createdAt: Date.now() }));
}

async function addRequest(t: Test, fromId: Users, toId: Users): Promise<void> {
  await t.run((ctx) => ctx.db.insert("follow_requests", { fromId, toId, createdAt: Date.now() }));
}

/** Every follow row as "<follower>-><following>", by username. */
async function followPairs(t: Test, names: Record<string, Users>): Promise<string[]> {
  const nameOf = (id: Users) => Object.keys(names).find((name) => names[name] === id);
  const rows = await t.run((ctx) => ctx.db.query("follows").collect());
  return rows.map((row) => `${nameOf(row.followerId)}->${nameOf(row.followingId)}`).sort();
}

describe("blocks", () => {
  test("block removes follows in both directions", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cy = await signUp(t, "cyd");
    await addFollow(t, ana.userId, ben.userId);
    await addFollow(t, ben.userId, ana.userId);
    await addFollow(t, cy.userId, ana.userId);
    await addFollow(t, ben.userId, cy.userId);

    await ana.as.mutation(api.blocks.block, { userId: ben.userId });

    const names = { ana: ana.userId, ben: ben.userId, cyd: cy.userId };
    expect(await followPairs(t, names)).toEqual(["ben->cyd", "cyd->ana"]);
  });

  test("block removes pending requests both ways", async () => {
    const t = setup();
    const ana = await signUp(t, "ana", { isPrivate: true });
    const ben = await signUp(t, "ben", { isPrivate: true });
    const cy = await signUp(t, "cyd");
    await addRequest(t, ana.userId, ben.userId);
    await addRequest(t, ben.userId, ana.userId);
    await addRequest(t, cy.userId, ana.userId);

    await ben.as.mutation(api.blocks.block, { userId: ana.userId });

    const left = await t.run((ctx) => ctx.db.query("follow_requests").collect());
    expect(left.map((row) => [row.fromId, row.toId])).toEqual([[cy.userId, ana.userId]]);
  });

  test("cannot block yourself", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    expect(await errorCode(ana.as.mutation(api.blocks.block, { userId: ana.userId }))).toBe("VALIDATION");
    expect(await t.run((ctx) => ctx.db.query("blocks").collect())).toEqual([]);
  });

  test("block is idempotent", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    const rows = await t.run((ctx) => ctx.db.query("blocks").collect());
    expect(rows.map((row) => [row.blockerId, row.blockedId])).toEqual([[ana.userId, ben.userId]]);
  });

  test("blocking a deleted or unknown account is NOT_FOUND", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await t.run((ctx) => ctx.db.patch("users", ben.userId, { status: "deleted" }));
    expect(await errorCode(ana.as.mutation(api.blocks.block, { userId: ben.userId }))).toBe("NOT_FOUND");
  });

  test("blocking needs a signed-in, active caller", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    expect(await errorCode(t.mutation(api.blocks.block, { userId: ben.userId }))).toBe("UNAUTHENTICATED");
    expect(await errorCode(t.mutation(api.blocks.unblock, { userId: ben.userId }))).toBe("UNAUTHENTICATED");
    expect(await errorCode(t.query(api.blocks.list, { paginationOpts: PAGE }))).toBe("UNAUTHENTICATED");
    await t.run((ctx) => ctx.db.patch("users", ana.userId, { status: "suspended" }));
    expect(await errorCode(ana.as.mutation(api.blocks.block, { userId: ben.userId }))).toBe("ACCOUNT_SUSPENDED");
  });

  test("unblock does not restore follows", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await addFollow(t, ana.userId, ben.userId);
    await addFollow(t, ben.userId, ana.userId);
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    await ana.as.mutation(api.blocks.unblock, { userId: ben.userId });
    expect(await t.run((ctx) => ctx.db.query("blocks").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("follows").collect())).toEqual([]);
    // Unblocking someone you never blocked is harmless.
    await ana.as.mutation(api.blocks.unblock, { userId: ben.userId });
  });

  test("unblock removes only your own block", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    await ben.as.mutation(api.blocks.unblock, { userId: ana.userId });
    expect(await t.run((ctx) => ctx.db.query("blocks").collect())).toHaveLength(1);
  });

  test("blocked viewer gets null profile", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cy = await signUp(t, "cyd");
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });

    // Only the blocked side loses the profile. The blocker still sees ben's profile
    // (to show "You blocked @ben" and Unblock); everyone else still sees ana's.
    expect(await ben.as.query(api.users.getByUsername, { username: "ana" })).toBeNull();
    expect(await ana.as.query(api.users.getByUsername, { username: "ben" })).toMatchObject({ username: "ben" });
    expect(await cy.as.query(api.users.getByUsername, { username: "ana" })).toMatchObject({ username: "ana" });
    expect(await t.query(api.users.getByUsername, { username: "ana" })).toMatchObject({ username: "ana" });

    await ana.as.mutation(api.blocks.unblock, { userId: ben.userId });
    expect(await ben.as.query(api.users.getByUsername, { username: "ana" })).toMatchObject({ username: "ana" });
  });

  test("blocked viewer gets null profile when both block each other", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    await ben.as.mutation(api.blocks.block, { userId: ana.userId });
    expect(await ben.as.query(api.users.getByUsername, { username: "ana" })).toBeNull();
    expect(await ana.as.query(api.users.getByUsername, { username: "ben" })).toBeNull();
  });

  test("isBlocked says whether you blocked someone", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    expect(await ana.as.query(api.blocks.isBlocked, { userId: ben.userId })).toBe(false);
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    expect(await ana.as.query(api.blocks.isBlocked, { userId: ben.userId })).toBe(true);
    // Only your own blocks: ben is not told, and signed-out callers get false.
    expect(await ben.as.query(api.blocks.isBlocked, { userId: ana.userId })).toBe(false);
    expect(await t.query(api.blocks.isBlocked, { userId: ben.userId })).toBe(false);
    await ana.as.mutation(api.blocks.unblock, { userId: ben.userId });
    expect(await ana.as.query(api.blocks.isBlocked, { userId: ben.userId })).toBe(false);
  });

  test("list shows your blocked accounts as profile cards, newest first", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cy = await signUp(t, "cyd");
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    await ana.as.mutation(api.blocks.block, { userId: cy.userId });
    await cy.as.mutation(api.blocks.block, { userId: ben.userId });

    const first = await ana.as.query(api.blocks.list, { paginationOpts: { numItems: 1, cursor: null } });
    expect(first.page.map((card) => card.username)).toEqual(["cyd"]);
    expect(first.isDone).toBe(false);
    const second = await ana.as.query(api.blocks.list, { paginationOpts: { numItems: 1, cursor: first.continueCursor } });
    expect(second.page.map((card) => card.username)).toEqual(["ben"]);
    // A ProfileView card and nothing more: no email, uid or role.
    expect(Object.keys(second.page[0]).sort()).toEqual(
      ["avatarUrl", "coverUrl", "displayName", "isPrivate", "isSelf", "userId", "username", "verified"].sort(),
    );
  });
});

describe("mutes", () => {
  test("mute, unmute and list", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cy = await signUp(t, "cyd");
    await ana.as.mutation(api.mutes.mute, { userId: ben.userId });
    await ana.as.mutation(api.mutes.mute, { userId: ben.userId });
    await ana.as.mutation(api.mutes.mute, { userId: cy.userId });

    const listed = await ana.as.query(api.mutes.list, { paginationOpts: PAGE });
    expect(listed.page.map((card) => card.username)).toEqual(["cyd", "ben"]);
    expect(await ana.as.query(api.mutes.isMuted, { userId: ben.userId })).toBe(true);
    expect(await ben.as.query(api.mutes.isMuted, { userId: ana.userId })).toBe(false);
    expect(await t.query(api.mutes.isMuted, { userId: ben.userId })).toBe(false);

    await ana.as.mutation(api.mutes.unmute, { userId: ben.userId });
    await ana.as.mutation(api.mutes.unmute, { userId: ben.userId });
    expect((await ana.as.query(api.mutes.list, { paginationOpts: PAGE })).page.map((card) => card.username)).toEqual(["cyd"]);
    expect(await ana.as.query(api.mutes.isMuted, { userId: ben.userId })).toBe(false);
  });

  test("muting keeps follows and the profile visible", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await addFollow(t, ana.userId, ben.userId);
    await ana.as.mutation(api.mutes.mute, { userId: ben.userId });
    expect(await t.run((ctx) => ctx.db.query("follows").collect())).toHaveLength(1);
    expect(await ana.as.query(api.users.getByUsername, { username: "ben" })).toMatchObject({ username: "ben" });
  });

  test("cannot mute yourself, an unknown account, or while signed out", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    expect(await errorCode(ana.as.mutation(api.mutes.mute, { userId: ana.userId }))).toBe("VALIDATION");
    await t.run((ctx) => ctx.db.patch("users", ben.userId, { status: "deleted" }));
    expect(await errorCode(ana.as.mutation(api.mutes.mute, { userId: ben.userId }))).toBe("NOT_FOUND");
    expect(await errorCode(t.mutation(api.mutes.mute, { userId: ana.userId }))).toBe("UNAUTHENTICATED");
    expect(await errorCode(t.query(api.mutes.list, { paginationOpts: PAGE }))).toBe("UNAUTHENTICATED");
  });
});

describe("settings", () => {
  test("settings.update toggles profiles.isPrivate", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    expect(await t.query(api.users.getByUsername, { username: "ana" })).toMatchObject({ isPrivate: false });
    await ana.as.mutation(api.settings.update, { isPrivate: true });
    expect(await t.query(api.users.getByUsername, { username: "ana" })).toMatchObject({ isPrivate: true });
    await ana.as.mutation(api.settings.update, { isPrivate: false });
    expect(await t.query(api.users.getByUsername, { username: "ana" })).toMatchObject({ isPrivate: false });
  });

  test("settings.update needs a signed-in caller with a username", async () => {
    const t = setup();
    const fresh = await signUp(t, "fresh", { claim: false });
    expect(await errorCode(t.mutation(api.settings.update, { isPrivate: true }))).toBe("UNAUTHENTICATED");
    expect(await errorCode(fresh.as.mutation(api.settings.update, { isPrivate: true }))).toBe("VALIDATION");
  });
});
