// Post reactions: one per user per post, counted on Sharded Counters (a total and one
// per type, changed in the same mutation). Reacting needs `canViewPost`, and a post you
// may not see answers NOT_FOUND / null, so a block or a private post never shows.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ReactionType } from "../lib/validators";
import type { PostView } from "../posts/types";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { REACTION_TYPES, reactionCounter, reactionTotalKey, reactionTypeKey } from "./counters";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CONVEX_SITE_URL", "https://test-deployment.convex.site");
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Runs every queued fan-out job (posts.create enqueues one). */
async function drain(t: Test): Promise<void> {
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
}

async function post(as: TestAs, text = "hello", visibility: "public" | "followers" | "private" = "public"): Promise<Id<"posts">> {
  vi.setSystemTime(Date.now() + 1000);
  return await as.mutation(api.posts.create, { type: "text", text, visibility });
}

/** The raw counters, read straight from the Sharded Counter. */
async function counters(t: Test, postId: Id<"posts">): Promise<{ total: number; byType: Record<ReactionType, number> }> {
  return await t.run(async (ctx) => {
    const byType = {} as Record<ReactionType, number>;
    for (const type of REACTION_TYPES) byType[type] = await reactionCounter.count(ctx, reactionTypeKey(postId, type));
    return { total: await reactionCounter.count(ctx, reactionTotalKey(postId)), byType };
  });
}

async function reactionRows(t: Test, postId: Id<"posts">) {
  return await t.run((ctx) =>
    ctx.db
      .query("reactions")
      .withIndex("by_post_and_user", (q) => q.eq("postId", postId))
      .collect(),
  );
}

const zeros = (): Record<ReactionType, number> => ({ like: 0, love: 0, laugh: 0, fire: 0, clap: 0, wow: 0 });

describe("reactions.set / clear", () => {
  test("set twice keeps one reaction and switches type", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as);

    await ben.as.mutation(api.reactions.set, { postId, type: "like" });
    await ben.as.mutation(api.reactions.set, { postId, type: "fire" });

    const rows = await reactionRows(t, postId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: ben.userId, type: "fire" });
    const summary = await ben.as.query(api.reactions.summary, { postId });
    expect(summary).toEqual({ total: 1, byType: { ...zeros(), fire: 1 }, viewerReaction: "fire" });
  });

  test("clear removes it", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as);
    await ben.as.mutation(api.reactions.set, { postId, type: "love" });

    await ben.as.mutation(api.reactions.clear, { postId });

    expect(await reactionRows(t, postId)).toEqual([]);
    expect(await counters(t, postId)).toEqual({ total: 0, byType: zeros() });
    const summary = await ben.as.query(api.reactions.summary, { postId });
    expect(summary).toEqual({ total: 0, byType: zeros() });
  });

  test("clearing with no reaction is a no-op", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cara = await signUp(t, "cara");
    const postId = await post(ana.as);
    await cara.as.mutation(api.reactions.set, { postId, type: "clap" });

    await ben.as.mutation(api.reactions.clear, { postId });

    expect(await counters(t, postId)).toEqual({ total: 1, byType: { ...zeros(), clap: 1 } });
  });

  test("same type twice leaves counts unchanged", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as);

    await ben.as.mutation(api.reactions.set, { postId, type: "wow" });
    await ben.as.mutation(api.reactions.set, { postId, type: "wow" });

    expect(await counters(t, postId)).toEqual({ total: 1, byType: { ...zeros(), wow: 1 } });
    expect(await reactionRows(t, postId)).toHaveLength(1);
  });

  test("total equals sum of byType after switching", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cara = await signUp(t, "cara");
    const postId = await post(ana.as);

    await ben.as.mutation(api.reactions.set, { postId, type: "like" });
    await cara.as.mutation(api.reactions.set, { postId, type: "like" });
    await ana.as.mutation(api.reactions.set, { postId, type: "laugh" });
    await ben.as.mutation(api.reactions.set, { postId, type: "love" });
    await cara.as.mutation(api.reactions.set, { postId, type: "laugh" });
    await ana.as.mutation(api.reactions.clear, { postId });

    const summary = await ben.as.query(api.reactions.summary, { postId });
    expect(summary).toEqual({ total: 2, byType: { ...zeros(), love: 1, laugh: 1 }, viewerReaction: "love" });
    const sum = Object.values(summary!.byType).reduce((a, b) => a + b, 0);
    expect(sum).toBe(summary!.total);
    expect(await counters(t, postId)).toEqual({ total: 2, byType: { ...zeros(), love: 1, laugh: 1 } });
  });

  test("cannot react to invisible post", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const priv = await signUp(t, "priv", { isPrivate: true });
    const followersOnly = await post(ana.as, "friends", "followers");
    const onlyMe = await post(ana.as, "me", "private");
    const deleted = await post(ana.as, "gone");
    await ana.as.mutation(api.posts.remove, { postId: deleted });
    const privateAccount = await post(priv.as, "for followers");

    for (const postId of [followersOnly, onlyMe, deleted, privateAccount]) {
      expect(await errorCode(ben.as.mutation(api.reactions.set, { postId, type: "like" }))).toBe("NOT_FOUND");
      expect(await errorCode(ben.as.mutation(api.reactions.clear, { postId }))).toBe("NOT_FOUND");
      expect(await counters(t, postId)).toEqual({ total: 0, byType: zeros() });
    }
  });

  test("blocked user cannot react", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cara = await signUp(t, "cara");
    const anaPost = await post(ana.as);
    const caraPost = await post(cara.as);
    await ben.as.mutation(api.reactions.set, { postId: caraPost, type: "like" });
    // ana blocked ben; ben blocked cara (after reacting): neither direction may react.
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    await ben.as.mutation(api.blocks.block, { userId: cara.userId });

    expect(await errorCode(ben.as.mutation(api.reactions.set, { postId: anaPost, type: "like" }))).toBe("NOT_FOUND");
    expect(await errorCode(ben.as.mutation(api.reactions.set, { postId: caraPost, type: "fire" }))).toBe("NOT_FOUND");
    expect(await errorCode(ben.as.mutation(api.reactions.clear, { postId: caraPost }))).toBe("NOT_FOUND");
    expect(await errorCode(ana.as.mutation(api.reactions.set, { postId: (await post(ben.as)) as Id<"posts">, type: "like" }))).toBe("NOT_FOUND");
    expect(await counters(t, anaPost)).toEqual({ total: 0, byType: zeros() });
  });

  test("a follower may react to a followers-only post", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ben.as.mutation(api.follows.follow, { userId: ana.userId });
    const postId = await post(ana.as, "friends", "followers");

    await ben.as.mutation(api.reactions.set, { postId, type: "clap" });

    expect((await ben.as.query(api.reactions.summary, { postId }))?.total).toBe(1);
  });

  test("signed out is UNAUTHENTICATED", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await post(ana.as);
    expect(await errorCode(t.mutation(api.reactions.set, { postId, type: "like" }))).toBe("UNAUTHENTICATED");
    expect(await errorCode(t.mutation(api.reactions.clear, { postId }))).toBe("UNAUTHENTICATED");
  });
});

describe("reactions.summary", () => {
  test("summary is null for invisible post", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const followersOnly = await post(ana.as, "friends", "followers");
    const blockedAuthor = await post(ana.as, "public");
    await ana.as.mutation(api.reactions.set, { postId: blockedAuthor, type: "like" });

    expect(await ben.as.query(api.reactions.summary, { postId: followersOnly })).toBeNull();
    expect(await t.query(api.reactions.summary, { postId: followersOnly })).toBeNull();
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    expect(await ben.as.query(api.reactions.summary, { postId: blockedAuthor })).toBeNull();
  });

  test("signed out sees counts of a public post, with no viewer reaction", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await post(ana.as);
    await ana.as.mutation(api.reactions.set, { postId, type: "fire" });

    expect(await t.query(api.reactions.summary, { postId })).toEqual({ total: 1, byType: { ...zeros(), fire: 1 } });
  });
});

describe("reposts", () => {
  test("reacting to or saving a repost acts on the original", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cat = await signUp(t, "cat");
    const original = await post(ana.as);
    const repostId = await ben.as.mutation(api.reposts.create, { postId: original });
    await cat.as.mutation(api.reactions.set, { postId: repostId, type: "fire" });
    await cat.as.mutation(api.bookmarks.add, { postId: repostId });
    const view = await cat.as.query(api.posts.get, { postId: repostId });
    expect(view?.repostOf).toMatchObject({ postId: original, viewerReaction: "fire", bookmarked: true, counts: { reactions: 1 } });
    expect((await counters(t, repostId)).total).toBe(0);
    await cat.as.mutation(api.reactions.clear, { postId: repostId });
    expect((await counters(t, original)).total).toBe(0);
  });
});

describe("PostView reactions", () => {
  test("PostView shows viewer reaction and bookmarked in the feed", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ben.as.mutation(api.follows.follow, { userId: ana.userId });
    const liked = await post(ana.as, "liked");
    const saved = await post(ana.as, "saved");
    await drain(t);

    await ben.as.mutation(api.reactions.set, { postId: liked, type: "love" });
    await ana.as.mutation(api.reactions.set, { postId: liked, type: "like" });
    await ben.as.mutation(api.bookmarks.add, { postId: saved });

    const page: { page: PostView[] } = await ben.as.query(api.feed.following, { paginationOpts: { numItems: 10, cursor: null } });
    const byId = new Map(page.page.map((view) => [view.postId, view]));
    expect(byId.get(liked)).toMatchObject({ counts: { reactions: 2 }, viewerReaction: "love", bookmarked: false });
    expect(byId.get(saved)).toMatchObject({ counts: { reactions: 0 }, bookmarked: true });
    expect(byId.get(saved)?.viewerReaction).toBeUndefined();

    // The author sees the same total with their own reaction; a stranger signed out sees no viewer state.
    const anaView = await ana.as.query(api.posts.get, { postId: liked });
    expect(anaView).toMatchObject({ counts: { reactions: 2 }, viewerReaction: "like", bookmarked: false });
    const anonymous = await t.query(api.posts.get, { postId: liked });
    expect(anonymous).toMatchObject({ counts: { reactions: 2 }, bookmarked: false });
    expect(anonymous?.viewerReaction).toBeUndefined();
  });
});
