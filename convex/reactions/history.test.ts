import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ReactionType } from "../lib/validators";
import type { PostView } from "../posts/types";
import { errorCode, setup, signUp, type TestAs } from "../test/helpers.testing";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CONVEX_SITE_URL", "https://test-deployment.convex.site");
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function post(author: TestAs, text: string): Promise<Id<"posts">> {
  vi.setSystemTime(Date.now() + 1000);
  return await author.mutation(api.posts.create, { type: "text", text, visibility: "public" });
}

async function like(viewer: TestAs, postId: Id<"posts">, type: ReactionType = "like"): Promise<void> {
  vi.setSystemTime(Date.now() + 1000);
  await viewer.mutation(api.reactions.set, { postId, type });
}

async function list(viewer: TestAs): Promise<PostView[]> {
  const posts: PostView[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: { page: PostView[]; continueCursor: string; isDone: boolean } = await viewer.query(api.reactions.listLikedPosts, {
      paginationOpts: { numItems: 1, cursor },
    });
    posts.push(...result.page);
    if (result.isDone) return posts;
    cursor = result.continueCursor;
  }
}

describe("private Likes history", () => {
  test("returns only your own reactions, newest first, including all reaction types and removing cleared reactions", async () => {
    const t = setup();
    const author = await signUp(t, "author");
    const viewer = await signUp(t, "viewer");
    const stranger = await signUp(t, "stranger");
    const one = await post(author.as, "one");
    const two = await post(author.as, "two");
    const three = await post(author.as, "three");
    await like(viewer.as, two, "love");
    await like(viewer.as, one, "like");
    await like(stranger.as, three, "fire");
    expect((await list(viewer.as)).map(({ postId, viewerReaction }) => [postId, viewerReaction])).toEqual([[one, "like"], [two, "love"]]);
    expect((await list(stranger.as)).map(({ postId }) => postId)).toEqual([three]);
    expect(await list(author.as)).toEqual([]);
    expect(await errorCode(t.query(api.reactions.listLikedPosts, { paginationOpts: { numItems: 5, cursor: null } }))).toBe("UNAUTHENTICATED");
    await like(viewer.as, two, "wow");
    expect((await list(viewer.as)).map(({ postId, viewerReaction }) => [postId, viewerReaction])).toEqual([[one, "like"], [two, "wow"]]);
    await viewer.as.mutation(api.reactions.clear, { postId: one });
    expect((await list(viewer.as)).map(({ postId }) => postId)).toEqual([two]);
  });

  test("rechecks visibility, including blocked, deleted, and narrowed posts, even over empty pages", async () => {
    const t = setup();
    const author = await signUp(t, "author");
    const blocked = await signUp(t, "blocked");
    const viewer = await signUp(t, "viewer");
    const kept = await post(author.as, "kept");
    const narrowed = await post(author.as, "narrowed");
    const deleted = await post(author.as, "deleted");
    const hidden = await post(blocked.as, "now blocked");
    for (const postId of [kept, narrowed, deleted, hidden]) await like(viewer.as, postId);
    await author.as.mutation(api.posts.update, { postId: narrowed, visibility: "private" });
    await author.as.mutation(api.posts.remove, { postId: deleted });
    await blocked.as.mutation(api.blocks.block, { userId: viewer.userId });
    expect((await list(viewer.as)).map(({ postId }) => postId)).toEqual([kept]);
    await author.as.mutation(api.posts.update, { postId: narrowed, visibility: "public" });
    expect((await list(viewer.as)).map(({ postId }) => postId)).toEqual([narrowed, kept]);
  });
});
