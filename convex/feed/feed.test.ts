// The Following feed: fan-out on write (feed/fanout.ts) and the read-time visibility
// check (feed.following). Scheduled work runs on the feedPool workpool, so each test
// drains it with fake timers (`drain`). Review Focus 2: followers-only, private,
// deleted or removed posts and blocked authors' posts never reach the feed.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import type { PostView } from "../posts/types";
import { FANOUT_BATCH } from "./fanout";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CONVEX_SITE_URL", "https://test-deployment.convex.site");
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Runs every queued fan-out and cleanup job, and whatever they queue in turn. */
async function drain(t: Test): Promise<void> {
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
}

/** Moves the clock on, so each post gets its own `createdAt`. */
function tick(): void {
  vi.setSystemTime(Date.now() + 1000);
}

async function post(
  as: TestAs,
  text: string,
  visibility: "public" | "followers" | "private" = "public",
): Promise<Id<"posts">> {
  tick();
  return await as.mutation(api.posts.create, { type: "text", text, visibility });
}

/** Every post in `as`'s Following feed, newest first, read a small page at a time. */
async function feed(as: TestAs): Promise<PostView[]> {
  const posts: PostView[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: { page: PostView[]; isDone: boolean; continueCursor: string } = await as.query(api.feed.following, {
      paginationOpts: { numItems: 7, cursor },
    });
    posts.push(...result.page);
    if (result.isDone) return posts;
    cursor = result.continueCursor;
  }
}

async function feedTexts(as: TestAs): Promise<(string | null)[]> {
  return (await feed(as)).map((view) => view.text);
}

/** The feed rows written for `postId`: whose feeds it was delivered to. */
async function itemsFor(t: Test, postId: Id<"posts">) {
  return await t.run((ctx) =>
    ctx.db
      .query("feed_items")
      .withIndex("by_post", (q) => q.eq("postId", postId))
      .collect(),
  );
}

/** How many of `authorId`'s rows are in `userId`'s feed. */
async function itemCount(t: Test, userId: Id<"users">, authorId: Id<"users">): Promise<number> {
  const rows = await t.run((ctx) =>
    ctx.db
      .query("feed_items")
      .withIndex("by_user_and_author", (q) => q.eq("userId", userId).eq("authorId", authorId))
      .collect(),
  );
  return rows.length;
}

describe("feed.following", () => {
  test("follower sees new post", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await drain(t);
    await post(ben.as, "hello public");
    await post(ben.as, "hello followers", "followers");
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual(["hello followers", "hello public"]);
    // The author's own posts are on their Home too.
    expect(await feedTexts(ben.as)).toEqual(["hello followers", "hello public"]);
  });

  test("stranger does not", async () => {
    const t = setup();
    const ben = await signUp(t, "ben");
    const cara = await signUp(t, "cara");
    const postId = await post(ben.as, "hello");
    await drain(t);
    expect(await feedTexts(cara.as)).toEqual([]);
    expect((await itemsFor(t, postId)).map((row) => row.userId)).toEqual([ben.userId]);
  });

  test("private post reaches only author", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await drain(t);
    const postId = await post(ben.as, "just me", "private");
    await drain(t);
    expect((await itemsFor(t, postId)).map((row) => row.userId)).toEqual([ben.userId]);
    expect(await feedTexts(ben.as)).toEqual(["just me"]);
    expect(await feedTexts(ana.as)).toEqual([]);
  });

  test("fan-out handles 1,200 followers across batches", async () => {
    const t = setup();
    const ben = await signUp(t, "ben");
    const followers = 1200;
    expect(followers).toBeGreaterThan(2 * FANOUT_BATCH);
    // Rows straight in: 1,200 sign-ups would only slow the test down.
    const followerIds = await t.run(async (ctx) => {
      const ids: Id<"users">[] = [];
      for (let i = 0; i < followers; i++) {
        const userId = await ctx.db.insert("users", {
          tokenIdentifier: `firebase|bulk-${i}`,
          firebaseUid: `bulk-${i}`,
          role: "user",
          status: "active",
          verified: false,
          createdAt: Date.now(),
        });
        await ctx.db.insert("follows", { followerId: userId, followingId: ben.userId, createdAt: Date.now() });
        ids.push(userId);
      }
      return ids;
    });
    const postId = await post(ben.as, "to everyone");
    await drain(t);
    const rows = await itemsFor(t, postId);
    const reached = new Set(rows.map((row) => row.userId));
    expect(rows.length).toBe(followers + 1);
    expect(reached.size).toBe(followers + 1);
    expect(reached.has(ben.userId)).toBe(true);
    expect(followerIds.every((id) => reached.has(id))).toBe(true);
  });

  test("backfill on follow adds 20 newest", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    for (let i = 1; i <= 25; i++) {
      if (i === 11 || i === 21) vi.setSystemTime(Date.now() + 60_000);
      await post(ben.as, `post ${i}`, i % 2 === 0 ? "followers" : "public");
    }
    // Newer than all of those, but not for ana: private, deleted.
    await post(ben.as, "private one", "private");
    const deleted = await post(ben.as, "deleted one");
    await ben.as.mutation(api.posts.remove, { postId: deleted });
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual([]);

    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await drain(t);
    const expected = Array.from({ length: 20 }, (_, index) => `post ${25 - index}`);
    expect(await feedTexts(ana.as)).toEqual(expected);
    expect(await itemCount(t, ana.userId, ben.userId)).toBe(20);
  });

  test("backfill on an accepted follow request", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    await post(ben.as, "for followers", "followers");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual([]);
    const requests = await ben.as.query(api.follows.listRequests, { paginationOpts: { numItems: 5, cursor: null } });
    await ben.as.mutation(api.follows.respondToRequest, { requestId: requests.page[0]!.requestId, accept: true });
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual(["for followers"]);
  });

  test("blocked author's posts disappear", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cara = await signUp(t, "cara");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await cara.as.mutation(api.follows.follow, { userId: ben.userId });
    await drain(t);
    await post(ben.as, "before the block");
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual(["before the block"]);
    expect(await feedTexts(cara.as)).toEqual(["before the block"]);

    // The author blocks the reader, and a reader blocks the author: gone at once,
    // before any cleanup runs.
    await ben.as.mutation(api.blocks.block, { userId: ana.userId });
    await cara.as.mutation(api.blocks.block, { userId: ben.userId });
    expect(await feedTexts(ana.as)).toEqual([]);
    expect(await feedTexts(cara.as)).toEqual([]);

    // Rows planted behind the block (a fan-out that raced it) still never show.
    const late = await post(ben.as, "after the block");
    await drain(t);
    await t.run(async (ctx) => {
      const row = (await ctx.db.get("posts", late))!;
      for (const userId of [ana.userId, cara.userId]) {
        await ctx.db.insert("feed_items", { userId, postId: late, authorId: ben.userId, createdAt: row.createdAt });
      }
    });
    expect(await feedTexts(ana.as)).toEqual([]);
    expect(await feedTexts(cara.as)).toEqual([]);
  });

  test("deleted post disappears", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await drain(t);
    const kept = await post(ben.as, "kept");
    const deleted = await post(ben.as, "deleted");
    const removed = await post(ben.as, "removed by a moderator");
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual(["removed by a moderator", "deleted", "kept"]);

    await ben.as.mutation(api.posts.remove, { postId: deleted });
    await t.run((ctx) => ctx.db.patch("posts", removed, { status: "removed" }));
    // Dropped at read time, for the author too...
    expect(await feedTexts(ana.as)).toEqual(["kept"]);
    expect(await feedTexts(ben.as)).toEqual(["kept"]);
    // ...and the deleted post's rows are cleaned up.
    await drain(t);
    expect(await itemsFor(t, deleted)).toEqual([]);
    expect((await itemsFor(t, kept)).length).toBe(2);
  });

  test("muted author hidden", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cara = await signUp(t, "cara");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await ana.as.mutation(api.follows.follow, { userId: cara.userId });
    await drain(t);
    await post(ben.as, "from ben");
    await post(cara.as, "from cara");
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual(["from cara", "from ben"]);

    await ana.as.mutation(api.mutes.mute, { userId: ben.userId });
    expect(await feedTexts(ana.as)).toEqual(["from cara"]);
    // Muting filters; it deletes nothing, so unmuting brings the posts back.
    await ana.as.mutation(api.mutes.unmute, { userId: ben.userId });
    expect(await feedTexts(ana.as)).toEqual(["from cara", "from ben"]);
  });

  test("unfollow removes the author's items", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cara = await signUp(t, "cara");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await ana.as.mutation(api.follows.follow, { userId: cara.userId });
    await drain(t);
    await post(ben.as, "ben 1");
    await post(ben.as, "ben 2", "followers");
    await post(cara.as, "cara 1");
    await drain(t);
    expect(await itemCount(t, ana.userId, ben.userId)).toBe(2);

    await ana.as.mutation(api.follows.unfollow, { userId: ben.userId });
    await drain(t);
    expect(await itemCount(t, ana.userId, ben.userId)).toBe(0);
    expect(await itemCount(t, ana.userId, cara.userId)).toBe(1);
    expect(await feedTexts(ana.as)).toEqual(["cara 1"]);

    // Following again brings ben's latest posts back.
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual(["cara 1", "ben 2", "ben 1"]);
  });

  test("a quick unfollow and follow again keeps the backfill", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await post(ben.as, "ben 1");
    await drain(t);
    // Both jobs are queued before either runs: the cleanup must not undo the backfill.
    await ana.as.mutation(api.follows.unfollow, { userId: ben.userId });
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual(["ben 1"]);
    expect(await itemCount(t, ana.userId, ben.userId)).toBe(1);
    // The pool runs jobs in parallel, so the unfollow's cleanup can also land after the
    // new follow's backfill: it must leave the rows alone.
    await t.mutation(internal.feed.fanout.removeAuthorItems, { userId: ana.userId, authorId: ben.userId });
    expect(await itemCount(t, ana.userId, ben.userId)).toBe(1);
  });

  test("block removes items both ways", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await ben.as.mutation(api.follows.follow, { userId: ana.userId });
    await drain(t);
    await post(ana.as, "from ana");
    await post(ben.as, "from ben");
    await drain(t);
    expect(await itemCount(t, ana.userId, ben.userId)).toBe(1);
    expect(await itemCount(t, ben.userId, ana.userId)).toBe(1);

    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    await drain(t);
    expect(await itemCount(t, ana.userId, ben.userId)).toBe(0);
    expect(await itemCount(t, ben.userId, ana.userId)).toBe(0);
    // Each keeps their own posts.
    expect(await feedTexts(ana.as)).toEqual(["from ana"]);
    expect(await feedTexts(ben.as)).toEqual(["from ben"]);
  });

  test("widening visibility fans out", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await drain(t);
    const postId = await post(ben.as, "draft thought", "private");
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual([]);

    await ben.as.mutation(api.posts.update, { postId, visibility: "followers" });
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual(["draft thought"]);

    // Narrowing hides it at once (read time) and leaves the rows; widening again
    // delivers it without duplicates.
    await ben.as.mutation(api.posts.update, { postId, visibility: "private" });
    expect(await feedTexts(ana.as)).toEqual([]);
    await ben.as.mutation(api.posts.update, { postId, visibility: "public" });
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual(["draft thought"]);
    expect((await itemsFor(t, postId)).length).toBe(2);
  });

  test("followers-only post hidden after the viewer unfollows", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await drain(t);
    const postId = await post(ben.as, "for followers", "followers");
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual(["for followers"]);

    await ana.as.mutation(api.follows.unfollow, { userId: ben.userId });
    // No cleanup has run: the row is still there, and the read-time check hides it.
    expect((await itemsFor(t, postId)).map((row) => row.userId)).toContain(ana.userId);
    expect(await feedTexts(ana.as)).toEqual([]);
  });

  test("signed out is UNAUTHENTICATED", async () => {
    const t = setup();
    expect(await errorCode(t.query(api.feed.following, { paginationOpts: { numItems: 5, cursor: null } }))).toBe(
      "UNAUTHENTICATED",
    );
  });
});

describe("reposts in the feed", () => {
  test("a followed account's repost carries its original, until the original narrows", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const fan = await signUp(t, "fan");
    await fan.as.mutation(api.follows.follow, { userId: ben.userId });
    const original = await post(ana.as, "worth a share");
    tick();
    const repostId = await ben.as.mutation(api.reposts.create, { postId: original });
    await drain(t);
    const [item] = await feed(fan.as);
    expect(item).toMatchObject({ postId: repostId, text: null, repostOf: { postId: original, text: "worth a share" } });
    await ana.as.mutation(api.posts.update, { postId: original, visibility: "followers" });
    const [after] = await feed(fan.as);
    expect(after.postId).toBe(repostId);
    expect(after.repostOf).toBeNull();
    // Unfollowing the reposter takes the repost away at once.
    await fan.as.mutation(api.follows.unfollow, { userId: ben.userId });
    expect(await feed(fan.as)).toEqual([]);
  });
});

describe("feed/migrations", () => {
  test("backfillFeeds delivers posts written before the feed existed", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await post(ben.as, "old public");
    await post(ben.as, "old private", "private");
    await drain(t);
    // As on a deployment from before Task 10: no rows at all.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("feed_items").collect()) await ctx.db.delete("feed_items", row._id);
    });
    expect(await feedTexts(ana.as)).toEqual([]);

    await t.mutation(internal.feed.migrations.backfillFeeds, { cursor: null });
    await drain(t);
    expect(await feedTexts(ana.as)).toEqual(["old public"]);
    expect(await feedTexts(ben.as)).toEqual(["old private", "old public"]);
    // Running it again adds nothing.
    await t.mutation(internal.feed.migrations.backfillFeeds, { cursor: null });
    await drain(t);
    expect(await itemCount(t, ana.userId, ben.userId)).toBe(1);
    expect(await itemCount(t, ben.userId, ben.userId)).toBe(2);
  });
});
