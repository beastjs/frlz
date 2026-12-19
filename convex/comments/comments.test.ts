// Comments: a conversation under a post. Replies are one level deep, the post author can
// pin one comment and delete any, and likes are counted twice: a Sharded Counter for the
// number shown and a denormalized `likeCount` that backs the "top" sort's index (S14).
// Commenting needs `canViewPost`; an invisible post answers NOT_FOUND to writes and an
// empty page to reads, and comments by authors blocked either way, or muted, are dropped
// when read.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import type { CommentView } from "./types";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CONVEX_SITE_URL", "https://test-deployment.convex.site");
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Moves the clock on, so each row gets its own `createdAt`. */
function tick(): void {
  vi.setSystemTime(Date.now() + 1000);
}

async function post(as: TestAs, text = "hello", visibility: "public" | "followers" | "private" = "public"): Promise<Id<"posts">> {
  tick();
  return await as.mutation(api.posts.create, { type: "text", text, visibility });
}

async function comment(as: TestAs, postId: Id<"posts">, text: string, parentId?: Id<"comments">): Promise<CommentView> {
  tick();
  return await as.mutation(api.comments.create, { postId, text, ...(parentId === undefined ? {} : { parentId }) });
}

async function follow(t: Test, followerId: Id<"users">, followingId: Id<"users">): Promise<void> {
  await t.run((ctx) => ctx.db.insert("follows", { followerId, followingId, createdAt: Date.now() }));
}

type Page = { page: CommentView[]; isDone: boolean; continueCursor: string };

/** Every top-level comment `as` sees, read a small page at a time. */
async function list(as: TestAs | Test, postId: Id<"posts">, sort: "top" | "new" = "new"): Promise<CommentView[]> {
  const comments: CommentView[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: Page = await as.query(api.comments.list, { postId, sort, paginationOpts: { numItems: 2, cursor } });
    comments.push(...result.page);
    if (result.isDone) return comments;
    cursor = result.continueCursor;
  }
}

async function replies(as: TestAs | Test, commentId: Id<"comments">): Promise<CommentView[]> {
  const comments: CommentView[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: Page = await as.query(api.comments.replies, { commentId, paginationOpts: { numItems: 2, cursor } });
    comments.push(...result.page);
    if (result.isDone) return comments;
    cursor = result.continueCursor;
  }
}

const texts = (comments: CommentView[]) => comments.map((c) => c.text);

describe("comments.create", () => {
  test("reply previews respect post visibility and disappear with their images on deletion", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await post(ana.as, "hidden", "private");
    const parent = await comment(ana.as, postId, "parent");
    const href = "https://example.com/news";
    const { commentId } = await comment(ana.as, postId, `See ${href}.`, parent.commentId);
    const target = { kind: "comment" as const, messageId: commentId };
    expect(await t.query(internal.lib.messageLinkPreviews.shouldFetch, { target, href })).toBe(true);
    const imageId = await t.run((ctx) => ctx.storage.store(new Blob(["GIF89a"], { type: "image/gif" })));
    await t.mutation(internal.lib.messageLinkPreviews.save, { target, preview: { href, title: "News", imageId } });
    const path = `/message-attachment?message=${commentId}&link=comment`;
    const [reply] = await replies(ana.as, parent.commentId);
    expect(reply?.linkPreview).toEqual({ href, title: "News", imageUrl: expect.stringContaining(path) });
    expect((await t.fetch(path)).status).toBe(404);
    expect((await ana.as.fetch(path)).status).toBe(200);
    await ana.as.mutation(api.comments.remove, { commentId });
    expect((await ana.as.fetch(path)).status).toBe(404);
    expect(await t.run((ctx) => ctx.db.system.get("_storage", imageId))).toBeNull();
    expect(await t.query(internal.lib.messageLinkPreviews.shouldFetch, { target, href })).toBe(false);
  });

  test("a comment reads back with its author", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as);
    const created = await comment(ben.as, postId, "  Nice one  ");
    expect(created).toMatchObject({
      postId,
      parentId: null,
      text: "Nice one",
      deleted: false,
      pinned: false,
      likes: 0,
      viewerLiked: false,
      replies: 0,
      canDelete: true,
      canPin: false,
    });
    expect(created.author?.username).toBe("ben");
    const [shown] = await list(t, postId);
    expect(shown).toMatchObject({ commentId: created.commentId, text: "Nice one", canDelete: false });
    // The post's author may delete and pin it.
    const [asAuthor] = await list(ana.as, postId);
    expect(asAuthor).toMatchObject({ canDelete: true, canPin: true });
  });

  test("text is required and at most 1,000 characters", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await post(ana.as);
    expect(await errorCode(comment(ana.as, postId, "   "))).toBe("VALIDATION");
    expect(await errorCode(comment(ana.as, postId, "x".repeat(1001)))).toBe("VALIDATION");
    // Characters as people count them: 1,000 emoji are fine.
    await comment(ana.as, postId, "🙂".repeat(1000));
    expect(await list(t, postId)).toHaveLength(1);
  });

  test("signed out is UNAUTHENTICATED", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await post(ana.as);
    expect(await errorCode(t.mutation(api.comments.create, { postId, text: "hi" }))).toBe("UNAUTHENTICATED");
  });

  test("cannot comment on invisible post", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const followersOnly = await post(ana.as, "fans", "followers");
    const privatePost = await post(ana.as, "me", "private");
    const deleted = await post(ana.as, "gone");
    await ana.as.mutation(api.posts.remove, { postId: deleted });
    for (const postId of [followersOnly, privatePost, deleted]) {
      expect(await errorCode(comment(ben.as, postId, "hi"))).toBe("NOT_FOUND");
      // And reading it is an empty page, not an error.
      expect(await list(ben.as, postId)).toEqual([]);
    }
    // A follower may comment on a followers-only post.
    const fan = await signUp(t, "fan");
    await follow(t, fan.userId, ana.userId);
    await comment(fan.as, followersOnly, "first");
    expect(texts(await list(fan.as, followersOnly))).toEqual(["first"]);
    expect(await list(ben.as, followersOnly)).toEqual([]);
    // A block either way hides the post, so commenting is NOT_FOUND too.
    const open = await post(ana.as, "open");
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    expect(await errorCode(comment(ben.as, open, "hi"))).toBe("NOT_FOUND");
    expect(await list(ben.as, open)).toEqual([]);
  });

  test("reply to reply flattens to parent", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as);
    const top = await comment(ben.as, postId, "top");
    const reply = await comment(ana.as, postId, "reply", top.commentId);
    const deeper = await comment(ben.as, postId, "reply to the reply", reply.commentId);
    expect(reply.parentId).toBe(top.commentId);
    expect(deeper.parentId).toBe(top.commentId);
    // The top level holds only the top comment; its replies read oldest first.
    expect(texts(await list(t, postId))).toEqual(["top"]);
    expect(texts(await replies(t, top.commentId))).toEqual(["reply", "reply to the reply"]);
    const [shownTop] = await list(t, postId);
    expect(shownTop.replies).toBe(2);
    // A reply must be on the same post.
    const other = await post(ana.as, "other");
    expect(await errorCode(comment(ben.as, other, "wrong post", top.commentId))).toBe("VALIDATION");
  });

  test("records the accounts a comment mentions", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await signUp(t, "cat");
    const postId = await post(ana.as);
    const created = await comment(ben.as, postId, "@ana @cat @nobody @ben look");
    const mentions = await t.run((ctx) => ctx.db.query("mentions").collect());
    expect(mentions.map((m) => [m.commentId, m.postId, m.authorId]).sort()).toEqual(
      [
        [created.commentId, postId, ben.userId],
        [created.commentId, postId, ben.userId],
      ].sort(),
    );
    // Editing the post's own text leaves the comment's mentions alone.
    await ana.as.mutation(api.posts.update, { postId, text: "edited" });
    expect(await t.run((ctx) => ctx.db.query("mentions").collect())).toHaveLength(2);
    // Deleting the comment takes them away.
    await ben.as.mutation(api.comments.remove, { commentId: created.commentId });
    expect(await t.run((ctx) => ctx.db.query("mentions").collect())).toEqual([]);
  });
});

describe("comments.list", () => {
  test("new sort is newest first", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await post(ana.as);
    for (const text of ["one", "two", "three", "four", "five"]) await comment(ana.as, postId, text);
    expect(texts(await list(t, postId, "new"))).toEqual(["five", "four", "three", "two", "one"]);
  });

  test("top sort orders by likes with pinned first", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const users = await Promise.all(["bee1", "bee2", "bee3"].map((name) => signUp(t, name)));
    const postId = await post(ana.as);
    const one = await comment(ana.as, postId, "one like");
    const three = await comment(ana.as, postId, "three likes");
    const none = await comment(ana.as, postId, "no likes");
    const two = await comment(ana.as, postId, "two likes");
    for (const user of users) await user.as.mutation(api.comments.like, { commentId: three.commentId });
    for (const user of users.slice(0, 2)) await user.as.mutation(api.comments.like, { commentId: two.commentId });
    await users[0].as.mutation(api.comments.like, { commentId: one.commentId });
    expect(texts(await list(t, postId, "top"))).toEqual(["three likes", "two likes", "one like", "no likes"]);
    // The pinned comment comes first in both sorts, once.
    await ana.as.mutation(api.comments.pin, { commentId: none.commentId });
    expect(texts(await list(t, postId, "top"))).toEqual(["no likes", "three likes", "two likes", "one like"]);
    expect(texts(await list(t, postId, "new"))).toEqual(["no likes", "two likes", "three likes", "one like"]);
    const shown = await list(t, postId, "top");
    expect(shown.map((c) => c.likes)).toEqual([0, 3, 2, 1]);
    expect(shown[0].pinned).toBe(true);
  });

  test("blocked commenter's comments hidden both ways", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cat = await signUp(t, "cat");
    const postId = await post(ana.as);
    const bens = await comment(ben.as, postId, "from ben");
    await comment(cat.as, postId, "from cat");
    const reply = await comment(ben.as, postId, "ben replies", (await comment(cat.as, postId, "cat asks")).commentId);
    // Cat blocks Ben: neither sees the other's comments (or replies).
    await cat.as.mutation(api.blocks.block, { userId: ben.userId });
    expect(texts(await list(cat.as, postId))).toEqual(["cat asks", "from cat"]);
    expect(texts(await list(ben.as, postId))).toEqual(["from ben"]);
    expect(texts(await replies(cat.as, reply.parentId!))).toEqual([]);
    // Everyone else still sees them all.
    expect(texts(await list(ana.as, postId))).toEqual(["cat asks", "from cat", "from ben"]);
    // Liking a comment you can't see is NOT_FOUND, like replying to it.
    expect(await errorCode(cat.as.mutation(api.comments.like, { commentId: bens.commentId }))).toBe("NOT_FOUND");
    expect(await errorCode(comment(cat.as, postId, "hey", bens.commentId))).toBe("NOT_FOUND");
  });

  test("a muted author's comments are hidden from the muter only", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cat = await signUp(t, "cat");
    const postId = await post(ana.as);
    await comment(ben.as, postId, "from ben");
    await cat.as.mutation(api.mutes.mute, { userId: ben.userId });
    expect(await list(cat.as, postId)).toEqual([]);
    expect(texts(await list(t, postId))).toEqual(["from ben"]);
    await cat.as.mutation(api.mutes.unmute, { userId: ben.userId });
    expect(texts(await list(cat.as, postId))).toEqual(["from ben"]);
  });

  test("a post that becomes invisible empties its thread", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as);
    const top = await comment(ben.as, postId, "hi");
    await comment(ana.as, postId, "reply", top.commentId);
    await ana.as.mutation(api.posts.update, { postId, visibility: "followers" });
    expect(await list(ben.as, postId)).toEqual([]);
    expect(await replies(ben.as, top.commentId)).toEqual([]);
    expect(await errorCode(ben.as.mutation(api.comments.like, { commentId: top.commentId }))).toBe("NOT_FOUND");
  });
});

describe("comments.pin", () => {
  test("only post author can pin", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as);
    const bens = await comment(ben.as, postId, "pin me");
    expect(await errorCode(ben.as.mutation(api.comments.pin, { commentId: bens.commentId }))).toBe("FORBIDDEN");
    await ana.as.mutation(api.comments.pin, { commentId: bens.commentId });
    expect((await list(t, postId))[0].pinned).toBe(true);
    expect(await errorCode(ben.as.mutation(api.comments.unpin, { commentId: bens.commentId }))).toBe("FORBIDDEN");
    await ana.as.mutation(api.comments.unpin, { commentId: bens.commentId });
    expect((await list(t, postId))[0].pinned).toBe(false);
    // Replies can't be pinned.
    const reply = await comment(ana.as, postId, "a reply", bens.commentId);
    expect(await errorCode(ana.as.mutation(api.comments.pin, { commentId: reply.commentId }))).toBe("VALIDATION");
  });

  test("pinning a second comment unpins the first", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await post(ana.as);
    const first = await comment(ana.as, postId, "first");
    const second = await comment(ana.as, postId, "second");
    await ana.as.mutation(api.comments.pin, { commentId: first.commentId });
    await ana.as.mutation(api.comments.pin, { commentId: second.commentId });
    const pinned = await t.run((ctx) =>
      ctx.db
        .query("comments")
        .withIndex("by_post_and_pinned", (q) => q.eq("postId", postId).eq("pinned", true))
        .collect(),
    );
    expect(pinned.map((c) => c._id)).toEqual([second.commentId]);
    expect(texts(await list(t, postId, "new"))).toEqual(["second", "first"]);
    // Pinning the pinned one again changes nothing.
    await ana.as.mutation(api.comments.pin, { commentId: second.commentId });
    expect((await list(t, postId)).map((c) => c.pinned)).toEqual([true, false]);
  });
});

describe("comments.remove", () => {
  test("post author can delete others' comments", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cat = await signUp(t, "cat");
    const postId = await post(ana.as);
    const bens = await comment(ben.as, postId, "from ben");
    const cats = await comment(cat.as, postId, "from cat");
    // Someone else (neither its author nor the post's) may not.
    expect(await errorCode(cat.as.mutation(api.comments.remove, { commentId: bens.commentId }))).toBe("FORBIDDEN");
    await ana.as.mutation(api.comments.remove, { commentId: bens.commentId });
    await cat.as.mutation(api.comments.remove, { commentId: cats.commentId });
    expect(await list(t, postId)).toEqual([]);
    // Deleting again is harmless for whoever could delete it.
    await ana.as.mutation(api.comments.remove, { commentId: bens.commentId });
    expect(await errorCode(t.mutation(api.comments.remove, { commentId: bens.commentId }))).toBe("UNAUTHENTICATED");
  });

  test("deleted comment with replies shows as deleted", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as);
    const parent = await comment(ben.as, postId, "parent");
    const lonely = await comment(ben.as, postId, "lonely");
    const reply = await comment(ana.as, postId, "a reply", parent.commentId);
    await ben.as.mutation(api.comments.like, { commentId: parent.commentId });
    await ben.as.mutation(api.comments.remove, { commentId: parent.commentId });
    await ben.as.mutation(api.comments.remove, { commentId: lonely.commentId });
    // The one with a reply stays as a placeholder that says nothing about who wrote it.
    const shown = await list(t, postId);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      commentId: parent.commentId,
      deleted: true,
      author: null,
      text: null,
      likes: 0,
      replies: 1,
      canDelete: false,
      canPin: false,
    });
    expect(texts(await replies(t, parent.commentId))).toEqual(["a reply"]);
    // Liking or replying to a deleted comment is NOT_FOUND.
    expect(await errorCode(ana.as.mutation(api.comments.like, { commentId: parent.commentId }))).toBe("NOT_FOUND");
    expect(await errorCode(comment(ana.as, postId, "hello?", parent.commentId))).toBe("NOT_FOUND");
    // Once its last reply goes, the placeholder goes too.
    await ana.as.mutation(api.comments.remove, { commentId: reply.commentId });
    expect(await list(t, postId)).toEqual([]);
  });

  test("deleting the pinned comment unpins it", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await post(ana.as);
    const pinned = await comment(ana.as, postId, "pinned");
    await comment(ana.as, postId, "other");
    await ana.as.mutation(api.comments.pin, { commentId: pinned.commentId });
    await ana.as.mutation(api.comments.remove, { commentId: pinned.commentId });
    const row = await t.run((ctx) => ctx.db.get("comments", pinned.commentId));
    expect(row?.pinned).toBe(false);
    expect(texts(await list(t, postId))).toEqual(["other"]);
  });
});

describe("taking back your own comment and like", () => {
  test("author can delete own comment after the post author blocks them", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as);
    const bens = await comment(ben.as, postId, "regret this");
    const other = await comment(ben.as, postId, "and this");
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    await ben.as.mutation(api.comments.remove, { commentId: bens.commentId });
    expect((await t.run((ctx) => ctx.db.get("comments", bens.commentId)))?.deletedAt).toBeDefined();
    expect(texts(await list(t, postId))).toEqual(["and this"]);
    // The same once the post went followers-only (after an unblock).
    await ana.as.mutation(api.blocks.unblock, { userId: ben.userId });
    await ana.as.mutation(api.posts.update, { postId, visibility: "followers" });
    await ben.as.mutation(api.comments.remove, { commentId: other.commentId });
    expect((await t.run((ctx) => ctx.db.get("comments", other.commentId)))?.deletedAt).toBeDefined();
    expect((await t.query(api.posts.get, { postId }))).toBeNull();
    expect((await ana.as.query(api.posts.get, { postId }))?.counts.comments).toBe(0);
  });

  test("someone else still can't delete a comment on a post hidden from them", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cat = await signUp(t, "cat");
    const postId = await post(ana.as);
    const cats = await comment(cat.as, postId, "cat's");
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    expect(await errorCode(ben.as.mutation(api.comments.remove, { commentId: cats.commentId }))).toBe("NOT_FOUND");
  });

  test("unlike works after the post becomes hidden", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as);
    const anas = await comment(ana.as, postId, "like me");
    await ben.as.mutation(api.comments.like, { commentId: anas.commentId });
    await ana.as.mutation(api.posts.update, { postId, visibility: "followers" });
    // Liking it again is NOT_FOUND, but your like can still be taken back.
    expect(await errorCode(ben.as.mutation(api.comments.like, { commentId: anas.commentId }))).toBe("NOT_FOUND");
    await ben.as.mutation(api.comments.unlike, { commentId: anas.commentId });
    expect(await t.run((ctx) => ctx.db.query("comment_likes").collect())).toEqual([]);
    expect((await t.run((ctx) => ctx.db.get("comments", anas.commentId)))?.likeCount).toBe(0);
    // With no like left, unliking a hidden comment says nothing: NOT_FOUND.
    expect(await errorCode(ben.as.mutation(api.comments.unlike, { commentId: anas.commentId }))).toBe("NOT_FOUND");
    // A block works the same.
    await ana.as.mutation(api.posts.update, { postId, visibility: "public" });
    await ben.as.mutation(api.comments.like, { commentId: anas.commentId });
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    await ben.as.mutation(api.comments.unlike, { commentId: anas.commentId });
    expect((await t.run((ctx) => ctx.db.get("comments", anas.commentId)))?.likeCount).toBe(0);
  });
});

describe("comments.like", () => {
  test("like twice is a no-op", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as);
    const created = await comment(ana.as, postId, "like me");
    await ben.as.mutation(api.comments.like, { commentId: created.commentId });
    await ben.as.mutation(api.comments.like, { commentId: created.commentId });
    const [asBen] = await list(ben.as, postId);
    expect(asBen).toMatchObject({ likes: 1, viewerLiked: true });
    const row = await t.run((ctx) => ctx.db.get("comments", created.commentId));
    expect(row?.likeCount).toBe(1);
    // Unliking twice is harmless too.
    await ben.as.mutation(api.comments.unlike, { commentId: created.commentId });
    await ben.as.mutation(api.comments.unlike, { commentId: created.commentId });
    const [after] = await list(ben.as, postId);
    expect(after).toMatchObject({ likes: 0, viewerLiked: false });
    expect((await t.run((ctx) => ctx.db.get("comments", created.commentId)))?.likeCount).toBe(0);
  });
});

describe("comment count in PostView", () => {
  test("counts live comments and replies", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as);
    const top = await comment(ben.as, postId, "top");
    await comment(ana.as, postId, "reply", top.commentId);
    const lonely = await comment(ben.as, postId, "lonely");
    const count = async () => (await t.query(api.posts.get, { postId }))!.counts.comments;
    expect(await count()).toBe(3);
    await ben.as.mutation(api.comments.remove, { commentId: lonely.commentId });
    await ben.as.mutation(api.comments.remove, { commentId: lonely.commentId });
    expect(await count()).toBe(2);
  });
});
