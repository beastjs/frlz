// Bookmarks: posts you saved, newest saved first. Saving needs `canViewPost` (NOT_FOUND
// otherwise, so a block or a private post never shows); the list asks the visibility
// rules again on every read, so a post that became invisible drops out, and keeps
// muted authors (you saved it on purpose).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { PostView } from "../posts/types";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CONVEX_SITE_URL", "https://test-deployment.convex.site");
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function tick(): void {
  vi.setSystemTime(Date.now() + 1000);
}

async function post(as: TestAs, text: string, visibility: "public" | "followers" | "private" = "public"): Promise<Id<"posts">> {
  tick();
  return await as.mutation(api.posts.create, { type: "text", text, visibility });
}

async function save(as: TestAs, postId: Id<"posts">): Promise<void> {
  tick();
  await as.mutation(api.bookmarks.add, { postId });
}

/** Every bookmarked post `as` sees, newest saved first, read a small page at a time. */
async function list(as: TestAs): Promise<PostView[]> {
  const posts: PostView[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: { page: PostView[]; isDone: boolean; continueCursor: string } = await as.query(api.bookmarks.list, {
      paginationOpts: { numItems: 2, cursor },
    });
    posts.push(...result.page);
    if (result.isDone) return posts;
    cursor = result.continueCursor;
  }
}

async function texts(as: TestAs): Promise<(string | null)[]> {
  return (await list(as)).map((view) => view.text);
}

async function rows(t: Test, userId: Id<"users">) {
  return await t.run((ctx) =>
    ctx.db
      .query("bookmarks")
      .withIndex("by_user_and_created", (q) => q.eq("userId", userId))
      .collect(),
  );
}

describe("bookmarks", () => {
  test("saved posts list newest saved first, and remove takes one out", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const one = await post(ana.as, "one");
    const two = await post(ana.as, "two");
    const three = await post(ben.as, "three");

    await save(ben.as, two);
    await save(ben.as, one);
    await save(ben.as, three);
    expect(await texts(ben.as)).toEqual(["three", "one", "two"]);
    expect((await list(ben.as)).every((view) => view.bookmarked)).toBe(true);

    await ben.as.mutation(api.bookmarks.remove, { postId: one });
    expect(await texts(ben.as)).toEqual(["three", "two"]);
    expect((await ben.as.query(api.posts.get, { postId: one }))?.bookmarked).toBe(false);
    // Removing again is harmless.
    await ben.as.mutation(api.bookmarks.remove, { postId: one });
    expect(await texts(ben.as)).toEqual(["three", "two"]);
  });

  test("re-adding a bookmark is a no-op", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const first = await post(ana.as, "first");
    const second = await post(ana.as, "second");
    await save(ben.as, first);
    await save(ben.as, second);

    await save(ben.as, first);

    expect(await rows(t, ben.userId)).toHaveLength(2);
    // Still where it was: saving again doesn't move it to the top.
    expect(await texts(ben.as)).toEqual(["second", "first"]);
  });

  test("only your own bookmarks", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cara = await signUp(t, "cara");
    const postId = await post(ana.as, "hello");
    await save(ben.as, postId);

    expect(await texts(cara.as)).toEqual([]);
    expect((await cara.as.query(api.posts.get, { postId }))?.bookmarked).toBe(false);
  });

  test("cannot bookmark an invisible post", async () => {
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
      expect(await errorCode(ben.as.mutation(api.bookmarks.add, { postId }))).toBe("NOT_FOUND");
      expect(await errorCode(ben.as.mutation(api.bookmarks.remove, { postId }))).toBe("NOT_FOUND");
    }
    expect(await rows(t, ben.userId)).toEqual([]);
  });

  test("blocked user cannot bookmark", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cara = await signUp(t, "cara");
    const anaPost = await post(ana.as, "ana");
    const caraPost = await post(cara.as, "cara");
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    await ben.as.mutation(api.blocks.block, { userId: cara.userId });

    expect(await errorCode(ben.as.mutation(api.bookmarks.add, { postId: anaPost }))).toBe("NOT_FOUND");
    expect(await errorCode(ben.as.mutation(api.bookmarks.add, { postId: caraPost }))).toBe("NOT_FOUND");
    expect(await rows(t, ben.userId)).toEqual([]);
  });

  test("bookmark list hides posts that became invisible", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cara = await signUp(t, "cara");
    const narrowed = await post(ana.as, "narrowed");
    const fromPrivate = await post(cara.as, "cara went private");
    const kept = await post(ana.as, "kept");
    await save(ben.as, narrowed);
    await save(ben.as, fromPrivate);
    await save(ben.as, kept);
    expect(await texts(ben.as)).toEqual(["kept", "cara went private", "narrowed"]);

    await ana.as.mutation(api.posts.update, { postId: narrowed, visibility: "followers" });
    await cara.as.mutation(api.settings.update, { isPrivate: true });

    expect(await texts(ben.as)).toEqual(["kept"]);
    // The rows stay: widening again brings the post back.
    expect(await rows(t, ben.userId)).toHaveLength(3);
    await ana.as.mutation(api.posts.update, { postId: narrowed, visibility: "public" });
    expect(await texts(ben.as)).toEqual(["kept", "narrowed"]);
  });

  test("bookmarks keep muted authors, drop blocked and deleted", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const muted = await signUp(t, "muted");
    const blocker = await signUp(t, "blocker");
    const blockedByBen = await signUp(t, "blockedbyben");
    const mutedPost = await post(muted.as, "muted author");
    const blockerPost = await post(blocker.as, "blocker");
    const blockedPost = await post(blockedByBen.as, "blocked by ben");
    const deletedPost = await post(ana.as, "deleted");
    const removedPost = await post(ana.as, "removed");
    const plain = await post(ana.as, "plain");
    for (const postId of [mutedPost, blockerPost, blockedPost, deletedPost, removedPost, plain]) await save(ben.as, postId);

    await ben.as.mutation(api.mutes.mute, { userId: muted.userId });
    await blocker.as.mutation(api.blocks.block, { userId: ben.userId });
    await ben.as.mutation(api.blocks.block, { userId: blockedByBen.userId });
    await ana.as.mutation(api.posts.remove, { postId: deletedPost });
    await t.run((ctx) => ctx.db.patch("posts", removedPost, { status: "removed" }));

    expect(await texts(ben.as)).toEqual(["plain", "muted author"]);
  });

  test("signed out is UNAUTHENTICATED", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await post(ana.as, "hello");
    expect(await errorCode(t.mutation(api.bookmarks.add, { postId }))).toBe("UNAUTHENTICATED");
    expect(await errorCode(t.mutation(api.bookmarks.remove, { postId }))).toBe("UNAUTHENTICATED");
    expect(await errorCode(t.query(api.bookmarks.list, { paginationOpts: { numItems: 5, cursor: null } }))).toBe("UNAUTHENTICATED");
  });
});
