// People search: matching usernames and display names, and who never shows up
// (suspended or deleted accounts, anyone in a block with the viewer).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { LiveStatus, PostVisibility } from "../lib/validators";
import { errorCode, setup, signUp, type Test } from "../test/helpers.testing";
import { setUserStatus } from "../users/status";

/** The usernames a search returns, in order. */
async function found(t: Test, q: string, as?: { query: Test["query"] }, limit?: number): Promise<string[]> {
  const caller = as ?? t;
  const results = await caller.query(api.search.users, limit === undefined ? { q } : { q, limit });
  return results.map((card) => card.username);
}

async function setStatus(t: Test, userId: Id<"users">, status: "active" | "suspended" | "deleted") {
  await t.run((ctx) => setUserStatus(ctx, userId, status));
}

describe("search.users", () => {
  test("finds by username prefix", async () => {
    const t = setup();
    await signUp(t, "anastasia");
    await signUp(t, "ben");
    expect(await found(t, "anas")).toEqual(["anastasia"]);
    // Any letter case.
    expect(await found(t, "ANA")).toEqual(["anastasia"]);
    expect(await found(t, "  ana  ")).toEqual(["anastasia"]);
  });

  test("finds by display name word", async () => {
    const t = setup();
    const ana = await signUp(t, "ana_b");
    await signUp(t, "ben");
    await ana.as.mutation(api.users.updateMe, { displayName: "Ana Maria Lopez" });
    expect(await found(t, "lopez")).toEqual(["ana_b"]);
    expect(await found(t, "Mari")).toEqual(["ana_b"]);
  });

  test("returns profile cards as the viewer sees them", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    await signUp(t, "anabel", { isPrivate: true });
    const results = await ana.as.query(api.search.users, { q: "ana" });
    const byName = Object.fromEntries(results.map((card) => [card.username, card]));
    expect(byName.ana).toMatchObject({ userId: ana.userId, isSelf: true, isPrivate: false, verified: false });
    expect(byName.anabel).toMatchObject({ isSelf: false, isPrivate: true });
    // Nothing beyond ProfileView.
    expect(Object.keys(byName.ana).sort()).toEqual(
      ["avatarUrl", "coverUrl", "displayName", "isPrivate", "isSelf", "userId", "username", "verified"].sort(),
    );
  });

  test("excludes suspended users", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    await signUp(t, "anabel");
    const cyd = await signUp(t, "anacyd");
    await setStatus(t, ana.userId, "suspended");
    await setStatus(t, cyd.userId, "deleted");
    expect(await found(t, "ana")).toEqual(["anabel"]);
    // Reinstated, they show up again.
    await setStatus(t, ana.userId, "active");
    expect((await found(t, "ana")).sort()).toEqual(["ana", "anabel"]);
  });

  test("excludes suspended users inside the search, so a full page stays full", async () => {
    const t = setup();
    for (let i = 0; i < 6; i++) {
      const who = await signUp(t, `sus${i}`);
      await setStatus(t, who.userId, "suspended");
    }
    for (let i = 0; i < 3; i++) await signUp(t, `sus_ok${i}`);
    // Even with a limit smaller than the suspended crowd, every active match comes back.
    expect((await found(t, "sus", undefined, 3)).sort()).toEqual(["sus_ok0", "sus_ok1", "sus_ok2"]);
  });

  test("excludes users who blocked the viewer", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const anabel = await signUp(t, "anabel");
    await signUp(t, "anacyd");
    await anabel.as.mutation(api.blocks.block, { userId: ana.userId });
    expect((await found(t, "ana", ana.as)).sort()).toEqual(["ana", "anacyd"]);
    // Others, and signed-out visitors, still find anabel.
    expect((await found(t, "ana")).sort()).toEqual(["ana", "anabel", "anacyd"]);
  });

  test("excludes users the viewer blocked", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const anabel = await signUp(t, "anabel");
    await ana.as.mutation(api.blocks.block, { userId: anabel.userId });
    expect(await found(t, "anabel", ana.as)).toEqual([]);
    // And the blocked side doesn't find the blocker either.
    expect(await found(t, "ana", anabel.as)).toEqual(["anabel"]);
  });

  test("empty query returns nothing", async () => {
    const t = setup();
    await signUp(t, "ana");
    expect(await found(t, "")).toEqual([]);
    expect(await found(t, "   \t ")).toEqual([]);
  });

  test("limit defaults to 20 and is capped at 50", async () => {
    const t = setup();
    for (let i = 0; i < 55; i++) await signUp(t, `crowd${String(i).padStart(2, "0")}`);
    expect(await found(t, "crowd")).toHaveLength(20);
    expect(await found(t, "crowd", undefined, 5)).toHaveLength(5);
    expect(await found(t, "crowd", undefined, 500)).toHaveLength(50);
    expect(await found(t, "crowd", undefined, 0)).toHaveLength(1);
  }, 30_000);

  test("accounts without a username never show", async () => {
    const t = setup();
    await signUp(t, "ana", { claim: false });
    expect(await found(t, "ana")).toEqual([]);
  });

  test("a suspended viewer can still search", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    await signUp(t, "ben");
    await setStatus(t, ana.userId, "suspended");
    expect(await found(t, "ben", ana.as)).toEqual(["ben"]);
  });
});

describe("profiles.active", () => {
  test("claiming a username starts active; setUserStatus keeps it in step", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const profile = async () =>
      await t.run((ctx) =>
        ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", ana.userId))
          .unique(),
      );
    expect((await profile())?.active).toBe(true);
    await setStatus(t, ana.userId, "suspended");
    expect((await profile())?.active).toBe(false);
    expect((await t.run((ctx) => ctx.db.get("users", ana.userId)))?.status).toBe("suspended");
    await setStatus(t, ana.userId, "active");
    expect((await profile())?.active).toBe(true);
  });

  test("backfill sets active on profiles written before the field existed", async () => {
    const t = setup();
    await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    // Rows from before Task 8: no `active`, and ben's account was suspended meanwhile.
    await t.run(async (ctx) => {
      for (const profile of await ctx.db.query("profiles").collect()) {
        await ctx.db.replace("profiles", profile._id, { ...profile, active: undefined });
      }
      await ctx.db.patch("users", ben.userId, { status: "suspended" });
    });
    expect(await found(t, "ana")).toEqual([]);

    await t.mutation(internal.profiles.migrations.backfillActive, { cursor: null });

    const rows = await t.run((ctx) => ctx.db.query("profiles").collect());
    expect(Object.fromEntries(rows.map((row) => [row.username, row.active]))).toEqual({ ana: true, ben: false });
    expect(await found(t, "ana")).toEqual(["ana"]);
  });
});

test("search needs no account but still checks its arguments", async () => {
  const t = setup();
  expect(await errorCode(t.query(api.search.users, { q: "a".repeat(101) }))).toBe("VALIDATION");
});

async function searchSession(
  t: Test,
  creatorId: Id<"users">,
  title: string,
  status: LiveStatus = "live",
  visibility: PostVisibility = "public",
) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const streamId = await ctx.db.insert("live_streams", {
      creatorId,
      muxLiveStreamId: `search-stream-${crypto.randomUUID()}`,
      muxSignedPlaybackId: "search-fixture-signed-id",
      createdAt: now,
      updatedAt: now,
    });
    return await ctx.db.insert("live_stream_sessions", {
      streamId, creatorId, title, description: "descriptiononly",
      status, visibility, chatMode: "open", slowModeSeconds: 0,
      ...(status === "live" ? { startedAt: now } : {}),
      viewerCount: 0, peakViewerCount: 0, createdAt: now, updatedAt: now,
    });
  });
}

describe("public content search", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("post search excludes followers-only, removed, deleted and private-account posts", async () => {
    const t = setup();
    const author = await signUp(t, "author");
    const reader = await signUp(t, "reader");
    const privateAccount = await signUp(t, "privateaccount", { isPrivate: true });
    const create = { type: "text", visibility: "public" } as const;
    const postId = await author.as.mutation(api.posts.create, { ...create, text: "Piano lesson" });
    await author.as.mutation(api.posts.create, { ...create, text: "Piano for followers", visibility: "followers" });
    const removed = await author.as.mutation(api.posts.create, { ...create, text: "Removed piano lesson" });
    await t.run((ctx) => ctx.db.patch("posts", removed, { status: "removed" }));
    const deleted = await author.as.mutation(api.posts.create, { ...create, text: "Deleted piano lesson" });
    await author.as.mutation(api.posts.remove, { postId: deleted });
    await privateAccount.as.mutation(api.posts.create, { ...create, text: "Private account piano lesson" });
    await reader.as.mutation(api.follows.follow, { userId: author.userId });

    const args = { q: "pian" };
    expect((await t.query(api.search.posts, args)).map((post) => post.postId)).toEqual([postId]);
    expect((await reader.as.query(api.search.posts, args)).map((post) => post.postId)).toEqual([postId]);
    expect((await privateAccount.as.query(api.search.posts, args)).map((post) => post.postId)).toEqual([postId]);
    await author.as.mutation(api.blocks.block, { userId: reader.userId });
    expect(await reader.as.query(api.search.posts, args)).toEqual([]);
    await setStatus(t, author.userId, "suspended");
    expect(await t.query(api.search.posts, args)).toEqual([]);
  });

  test("live search matches public live sessions by title and respects blocks", async () => {
    const t = setup();
    const creator = await signUp(t, "searchcreator");
    const viewer = await signUp(t, "viewer");
    const banned = await signUp(t, "bannedviewer");
    const live = await searchSession(t, creator.userId, "Piano lesson");
    for (const state of ["waiting", "connecting", "reconnecting", "ended", "failed"] as const) {
      await searchSession(t, creator.userId, "Piano lesson", state);
    }
    await searchSession(t, creator.userId, "Piano lesson", "live", "followers");
    await searchSession(t, creator.userId, "Piano lesson", "live", "private");
    await searchSession(t, creator.userId, "Guitar lesson");
    const args = { q: "pian" };
    const results = await t.query(api.search.live, args);
    expect(results.map((stream) => stream.sessionId)).toEqual([live]);
    expect(JSON.stringify(results)).not.toContain("search-fixture-signed-id");
    expect(await t.query(api.search.live, { q: "descriptiononly" })).toEqual([]);
    await t.run((ctx) => ctx.db.insert("live_stream_bans", {
      creatorId: creator.userId, userId: banned.userId, kind: "ban", createdAt: Date.now(),
    }));
    expect(await banned.as.query(api.search.live, args)).toEqual([]);
    await creator.as.mutation(api.blocks.block, { userId: viewer.userId });
    expect(await viewer.as.query(api.search.live, args)).toEqual([]);
    await t.run((ctx) => ctx.db.patch("live_stream_sessions", live, { status: "ended" }));
    expect(await t.query(api.search.live, args)).toEqual([]);
  });

  test("hashtag search matches normalized prefixes from visible public posts", async () => {
    const t = setup();
    const author = await signUp(t, "author");
    const viewer = await signUp(t, "viewer");
    const create = { type: "text", visibility: "public" } as const;
    const publicPost = await author.as.mutation(api.posts.create, { ...create, text: "#Café #CaféCulture #decafé" });
    await author.as.mutation(api.posts.create, { ...create, text: "#caféhidden", visibility: "followers" });
    const obsolete = await author.as.mutation(api.posts.create, { ...create, text: "#caféobsolete" });
    await author.as.mutation(api.posts.remove, { postId: obsolete });
    await viewer.as.mutation(api.follows.follow, { userId: author.userId });

    const args = { q: "  #CAFE\u0301 " };
    expect(await t.query(api.search.hashtags, args)).toEqual([{ tag: "café" }, { tag: "caféculture" }]);
    expect(await viewer.as.query(api.search.hashtags, args)).toEqual([{ tag: "café" }, { tag: "caféculture" }]);
    expect(await t.query(api.search.hashtags, { ...args, limit: 1 })).toEqual([{ tag: "café" }]);
    await viewer.as.mutation(api.blocks.block, { userId: author.userId });
    expect(await viewer.as.query(api.search.hashtags, args)).toEqual([]);
    await author.as.mutation(api.posts.update, { postId: publicPost, visibility: "private" });
    expect(await t.query(api.search.hashtags, args)).toEqual([]);
  });

  test("all returns up to five matches per group and supports an empty query", async () => {
    const t = setup();
    expect(await t.query(api.search.all, { q: "   " })).toEqual({ users: [], posts: [], live: [], hashtags: [] });
    for (let i = 0; i < 6; i++) {
      const { as, userId } = await signUp(t, `signal${i}`);
      await as.mutation(api.posts.create, { type: "text", visibility: "public", text: `Signal practice #signal${i}` });
      await searchSession(t, userId, "Signal practice");
    }
    const args = { q: "signal" };
    const results = await t.query(api.search.all, args);
    expect(Object.values(results).map((group) => group.length)).toEqual([5, 5, 5, 5]);
    expect(await t.query(api.search.users, args)).toHaveLength(6);
    expect(await t.query(api.search.posts, args)).toHaveLength(6);
    expect(await t.query(api.search.live, args)).toHaveLength(6);
    expect(await t.query(api.search.hashtags, args)).toHaveLength(6);
  });
});
