import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { PaginatedQueryStore } from "../../src/lib/convex/paginated";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { MEDIA_SCAN_MAX } from "./mediaTiles";
import type { MediaTileView } from "./types";

// Fake R2 credentials and image secret: signing is local HMAC work, nothing leaves the test.
beforeEach(() => {
  vi.stubEnv("R2_BUCKET", "test-bucket");
  vi.stubEnv("R2_ENDPOINT", "https://test-account.r2.cloudflarestorage.com");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
  vi.stubEnv("CONVEX_SITE_URL", "https://test-deployment.convex.site");
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

type Visibility = "public" | "followers" | "private";

async function uploadImage(as: TestAs): Promise<Id<"media_assets">> {
  const { assetId } = await as.mutation(api.media.createImageUploadUrl, { contentType: "image/jpeg", size: 1000 });
  await as.mutation(api.media.confirmImageUpload, { assetId });
  return assetId;
}

async function photoPost(as: TestAs, visibility: Visibility = "public", photos = 1) {
  const mediaIds: Id<"media_assets">[] = [];
  for (let i = 0; i < photos; i++) mediaIds.push(await uploadImage(as));
  const postId = await as.mutation(api.posts.create, { type: photos === 1 ? "image" : "carousel", mediaIds, visibility });
  return { postId, mediaIds };
}

async function follow(t: Test, followerId: Id<"users">, followingId: Id<"users">): Promise<void> {
  await t.run((ctx) => ctx.db.insert("follows", { followerId, followingId, createdAt: Date.now() }));
}

/** Every tile of `userId`'s that `as` sees, across pages. */
async function tiles(as: TestAs | Test, userId: Id<"users">, numItems = 2): Promise<MediaTileView[]> {
  const all: MediaTileView[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: { page: MediaTileView[]; isDone: boolean; continueCursor: string } = await as.query(api.posts.listMediaByAuthor, {
      userId,
      paginationOpts: { numItems, cursor },
    });
    all.push(...result.page);
    if (result.isDone) return all;
    cursor = result.continueCursor;
  }
}

const ids = (list: MediaTileView[]) => list.map((tile) => tile.postId);

describe("posts.listMediaByAuthor", () => {
  test("one tile per photo post, newest first, with its first image", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const one = await photoPost(ana.as);
    await ana.as.mutation(api.posts.create, { type: "text", text: "words", visibility: "public" });
    const three = await photoPost(ana.as, "public", 3);
    const shown = await tiles(t, ana.userId);
    expect(shown).toMatchObject([
      { postId: three.postId, type: "carousel", processing: false, mediaCount: 3, durationSeconds: null },
      { postId: one.postId, type: "image", processing: false, mediaCount: 1, durationSeconds: null },
    ]);
    expect(shown[0]!.imageUrl).toContain(`/img/${three.mediaIds[0]}?t=`);
    expect(shown[1]!.imageUrl).toContain(`/img/${one.mediaIds[0]}?t=`);
  });

  test("a photo behind many text posts is on the first page", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const { postId } = await photoPost(ana.as);
    await t.run(async (ctx) => {
      for (let i = 1; i <= 60; i++) {
        await ctx.db.insert("posts", { authorId: ana.userId, type: "text", text: `t${i}`, visibility: "public", status: "published", createdAt: Date.now() + i });
      }
    });
    const first = await t.query(api.posts.listMediaByAuthor, { userId: ana.userId, paginationOpts: { numItems: 1, cursor: null } });
    expect(ids(first.page)).toEqual([postId]);
  });

  test("reposts, deleted posts and broadcasts are left out", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const { postId: bens } = await photoPost(ben.as);
    await ana.as.mutation(api.reposts.create, { postId: bens });
    const gone = await photoPost(ana.as);
    await ana.as.mutation(api.posts.remove, { postId: gone.postId });
    await t.run(async (ctx) => {
      for (const type of ["live_announcement", "replay"] as const) {
        await ctx.db.insert("posts", { authorId: ana.userId, type, visibility: "public", status: "published", createdAt: Date.now() });
      }
    });
    expect(await tiles(ana.as, ana.userId)).toEqual([]);
  });

  test("each viewer sees what the Posts tab would show them", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const fan = await signUp(t, "fan");
    const stranger = await signUp(t, "stranger");
    await follow(t, fan.userId, ana.userId);
    const open = (await photoPost(ana.as, "public")).postId;
    const followers = (await photoPost(ana.as, "followers")).postId;
    const own = (await photoPost(ana.as, "private")).postId;
    expect(ids(await tiles(ana.as, ana.userId))).toEqual([own, followers, open]);
    expect(ids(await tiles(fan.as, ana.userId))).toEqual([followers, open]);
    expect(ids(await tiles(stranger.as, ana.userId))).toEqual([open]);
    expect(ids(await tiles(t, ana.userId))).toEqual([open]);
  });

  test("a private account shows followers only; a block hides everything", async () => {
    const t = setup();
    const ana = await signUp(t, "ana", { isPrivate: true });
    const fan = await signUp(t, "fan");
    const ben = await signUp(t, "ben");
    await follow(t, fan.userId, ana.userId);
    await follow(t, ben.userId, ana.userId);
    const { postId } = await photoPost(ana.as);
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    expect(ids(await tiles(fan.as, ana.userId))).toEqual([postId]);
    expect(await tiles(ben.as, ana.userId)).toEqual([]);
    expect(await tiles(t, ana.userId)).toEqual([]);
  });

  test("below the scan limit, hidden media and text give the complete empty-profile response", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const stranger = await signUp(t, "stranger");
    const fan = await signUp(t, "fan");
    await follow(t, fan.userId, ana.userId);
    const first = (as: TestAs | Test, userId = ana.userId) => as.query(api.posts.listMediaByAuthor, { userId, paginationOpts: { numItems: 1, cursor: null } });
    const empty = await first(t);
    expect(empty).toStrictEqual({ page: [], isDone: true, continueCursor: expect.any(String) });
    await t.run(async (ctx) => {
      for (let i = 0; i < 6; i++) {
        await ctx.db.insert("posts", { authorId: fan.userId, type: "text", text: "t", visibility: "public", status: "published", createdAt: Date.now() });
      }
    });
    expect(await first(t, fan.userId)).toStrictEqual(empty);
    for (let i = 0; i < 3; i++) await photoPost(ana.as, "private");
    const followers = await photoPost(ana.as, "followers");
    await photoPost(ana.as, "followers");
    await t.run((ctx) => ctx.db.insert("posts", { authorId: ana.userId, type: "video", visibility: "public", status: "processing", createdAt: Date.now() }));
    expect(await first(t)).toStrictEqual(empty);
    expect(await first(stranger.as)).toStrictEqual(empty);
    // A follower's pages are full, and nothing says there is more than they may see.
    const one = await first(fan.as);
    expect(one).toMatchObject({ isDone: false });
    expect(one.page).toHaveLength(1);
    const two = await fan.as.query(api.posts.listMediaByAuthor, { userId: ana.userId, paginationOpts: { numItems: 2, cursor: one.continueCursor } });
    expect(ids(two.page)).toEqual([followers.postId]);
    expect(two.isDone).toBe(true);
    // The author's own still has the lot, the processing video included.
    expect(await tiles(ana.as, ana.userId, 1)).toHaveLength(6);
  });

  test("the caller can't set how much is read: a small limit would step through what they may not see", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    await photoPost(ana.as);
    for (let i = 0; i < 2; i++) await photoPost(ana.as, "private");
    for (const limit of [{ maximumRowsRead: 1 }, { maximumBytesRead: 1 }]) {
      const first = await t.query(api.posts.listMediaByAuthor, { userId: ana.userId, paginationOpts: { numItems: 5, cursor: null, ...limit } });
      expect(first.page).toHaveLength(1);
      expect(first.isDone).toBe(true);
    }
  });

  test("a mostly text profile past the scan limit: the page is cut short, and splits, without losing media", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const { postId: oldest } = await photoPost(ana.as);
    await t.run(async (ctx) => {
      const from = Date.now() + 1_000_000;
      for (let i = 0; i < MEDIA_SCAN_MAX + 10; i++) {
        await ctx.db.insert("posts", { authorId: ana.userId, type: "text", text: "t", visibility: "public", status: "published", createdAt: from + i });
      }
    });
    const list = (cursor: string | null, endCursor?: string) =>
      t.query(api.posts.listMediaByAuthor, { userId: ana.userId, paginationOpts: { numItems: 24, cursor, endCursor } });
    const first = await list(null);
    expect(first).toMatchObject({ page: [], isDone: false, pageStatus: "SplitRequired" });
    expect(ids((await list(first.continueCursor)).page)).toEqual([oldest]);
    // Its two halves cover the same stretch.
    const upper = await list(null, first.splitCursor!);
    const lower = await list(first.splitCursor!, first.continueCursor);
    expect([upper.page, lower.page]).toEqual([[], []]);
    expect(upper.continueCursor).toBe(first.splitCursor);
    expect(lower.continueCursor).toBe(first.continueCursor);

    // Exercise all replacement subscriptions, including pinned ranges, through the
    // real frontend store. Tiny caller budgets must not change the server's ranges.
    const pending: (() => Promise<void>)[] = [];
    let active = 0;
    let started = 0;
    const store = new PaginatedQueryStore<MediaTileView>((request, answer) => {
      active++;
      started++;
      pending.push(async () => {
        expect(request.numItems).toBe(24);
        const result = await t.query(api.posts.listMediaByAuthor, {
          userId: ana.userId,
          paginationOpts: { ...request, id: 1, maximumRowsRead: 1, maximumBytesRead: 1 },
        });
        if (request.endCursor) expect(result.continueCursor).toBe(request.endCursor);
        answer(result);
      });
      return () => { active--; };
    }, 24, 2);
    const stop = store.subscribe(() => {});
    while (pending.length) {
      expect(started).toBeLessThanOrEqual(4);
      await pending.shift()!();
    }
    expect(started).toBe(4); // original, two halves, then the page containing the photo
    expect(active).toBe(3);
    expect(store.getSnapshot()).toMatchObject({ status: "exhausted", error: null });
    expect(ids(store.getSnapshot().results)).toEqual([oldest]);
    stop();
    expect(active).toBe(0);
  });
});
