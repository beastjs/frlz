import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { errorCode, setup, signUp } from "./helpers.testing";

const paged = { paginationOpts: { cursor: null, numItems: 20 } };

afterEach(() => vi.useRealTimers());

test("narrowing a post's audience revokes access across existing references", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-02T12:00:00Z"));
  const t = setup();
  const author = await signUp(t, "privacy_author");
  const follower = await signUp(t, "privacy_follower");
  const reader = await signUp(t, "privacy_reader");
  await follower.as.mutation(api.follows.follow, { userId: author.userId });

  const postId = await author.as.mutation(api.posts.create, {
    type: "text", visibility: "public", text: "Fieldnotes from the ridge #fieldnotes @privacy_follower @privacy_reader",
  });
  vi.setSystemTime(Date.now() + 1000);
  const controlId = await follower.as.mutation(api.posts.create, {
    type: "text", visibility: "public", text: "Fieldnotes from the valley #fieldnotes",
  });
  const original = { postId };
  const tag = { tag: "fieldnotes", ...paged };
  const search = { q: "fieldnotes" };
  const thread = { postId, sort: "new" as const, ...paged };
  const { commentId } = await follower.as.mutation(api.comments.create, { postId, text: "The ridge was quiet." });
  const repostId = await reader.as.mutation(api.reposts.create, original);
  await reader.as.mutation(api.bookmarks.add, original);
  vi.setSystemTime(Date.now() + 1000);
  await reader.as.mutation(api.bookmarks.add, { postId: controlId });
  await t.mutation(internal.discovery.scores.refreshPosts, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);

  expect(await t.query(api.posts.get, original)).toMatchObject(original);
  expect(await reader.as.query(api.posts.get, { postId: repostId })).toMatchObject({ repostOf: original });
  expect((await reader.as.query(api.bookmarks.list, paged)).page.map((post) => post.postId)).toEqual([controlId, postId]);
  expect((await reader.as.query(api.notifications.list, paged)).page).toMatchObject([{ type: "mention", postId }]);
  expect(await reader.as.query(api.notifications.unreadCount, {})).toBe(1);
  expect((await t.query(api.comments.list, thread)).page).toMatchObject([{ commentId }]);
  expect((await follower.as.query(api.feed.following, paged)).page.map((post) => post.postId)).toContain(postId);
  expect((await t.query(api.hashtags.posts, tag)).page.map((post) => post.postId)).toEqual([controlId, postId]);
  expect((await t.query(api.search.posts, search)).map((post) => post.postId)).toEqual(expect.arrayContaining([controlId, postId]));
  expect((await t.query(api.feed.discover, paged)).page.map((post) => post.postId)).toEqual(expect.arrayContaining([controlId, postId]));

  // Read immediately, with old feed, bookmark, and search references still in place.
  await author.as.mutation(api.posts.update, { postId, visibility: "followers" });
  for (const viewer of [t, reader.as]) {
    expect(await viewer.query(api.posts.get, original)).toBeNull();
    expect((await viewer.query(api.comments.list, thread)).page).toEqual([]);
    expect((await viewer.query(api.hashtags.posts, tag)).page.map((post) => post.postId)).toEqual([controlId]);
    expect((await viewer.query(api.search.posts, search)).map((post) => post.postId)).toEqual([controlId]);
    expect((await viewer.query(api.feed.discover, paged)).page.map((post) => post.postId)).toEqual([controlId]);
  }
  expect(await reader.as.query(api.posts.get, { postId: repostId })).toMatchObject({ repostOf: null });
  expect((await reader.as.query(api.bookmarks.list, paged)).page.map((post) => post.postId)).toEqual([controlId]);
  expect((await reader.as.query(api.notifications.list, paged)).page).toEqual([]);
  expect(await reader.as.query(api.notifications.unreadCount, {})).toBe(0);
  expect(await errorCode(reader.as.mutation(api.comments.create, { postId, text: "Late reply" }))).toBe("NOT_FOUND");

  expect(await author.as.query(api.posts.get, original)).toMatchObject({ visibility: "followers" });
  expect((await follower.as.query(api.comments.list, thread)).page).toMatchObject([{ commentId }]);
  expect((await follower.as.query(api.feed.following, paged)).page.map((post) => post.postId)).toContain(postId);
  expect((await follower.as.query(api.notifications.list, paged)).page).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: "mention", postId }),
  ]));
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
});
