import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { finishSession } from "../live/channel";
import { setup, signUp, type Test, type TestAs } from "../test/helpers.testing";

const SITE = "https://test-deployment.convex.site";

beforeEach(() => {
  vi.stubEnv("R2_BUCKET", "test-bucket");
  vi.stubEnv("R2_ENDPOINT", "https://test-account.r2.cloudflarestorage.com");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
  vi.stubEnv("CONVEX_SITE_URL", SITE);
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
});
afterEach(() => vi.unstubAllEnvs());

const card = async (t: Test, postId: string) => (await t.query(internal.posts.share.card, { postId }))?.card ?? null;
const metadata = (t: Test | TestAs, postId: string) => t.query(api.posts.getShareMetadata, { postId });
const textPost = (as: TestAs, text: string, visibility: "public" | "followers" | "private" = "public") =>
  as.mutation(api.posts.create, { type: "text", text, visibility });

async function photo(as: TestAs): Promise<Id<"media_assets">> {
  const { assetId } = await as.mutation(api.media.createImageUploadUrl, { contentType: "image/jpeg", size: 1000 });
  await as.mutation(api.media.confirmImageUpload, { assetId });
  return assetId;
}

async function livePost(
  t: Test,
  creatorId: Id<"users">,
  type: "live_announcement" | "replay",
  session: Partial<Doc<"live_stream_sessions">>,
): Promise<Id<"posts">> {
  return await t.run(async (ctx) => {
    const streamId = await ctx.db.insert("live_streams", {
      creatorId, muxLiveStreamId: "stream", muxSignedPlaybackId: "playback", createdAt: 1, updatedAt: 1,
    });
    const liveSessionId = await ctx.db.insert("live_stream_sessions", {
      streamId, creatorId, title: "Sunset set", status: "live", visibility: "public", chatMode: "open",
      slowModeSeconds: 0, viewerCount: 0, peakViewerCount: 0, startedAt: 1, createdAt: 1, updatedAt: 1, ...session,
    });
    return await ctx.db.insert("posts", { authorId: creatorId, type, visibility: "public", status: "published", liveSessionId, createdAt: 1 });
  });
}

describe("card data", () => {
  test("text and photo posts", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const text = await textPost(ana.as, "Golden hour\n\n\n\nat   the bay");
    expect(await card(t, text)).toEqual({
      author: { displayName: "ana", username: "ana", verified: false, avatarUrl: null },
      text: "Golden hour\nat the bay",
      picture: null,
      badge: null,
    });

    const assetId = await photo(ana.as);
    const image = await ana.as.mutation(api.posts.create, { type: "image", mediaIds: [assetId], visibility: "public" });
    expect(await card(t, image)).toMatchObject({ text: "", picture: { kind: "image", url: `${SITE}/img/${assetId}?share=1` } });
    // No caption: the byline is the title, with nothing under it.
    expect(await metadata(t, image)).toMatchObject({ title: "Post from @ana", description: "" });
  });

  test("a video post gives its playback ID to the renderer only", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await t.run(async (ctx) => {
      const assetId = await ctx.db.insert("media_assets", {
        ownerId: ana.userId, kind: "video", status: "ready", muxPlaybackId: "secret-playback", contentType: "video/mp4", size: 1, createdAt: 1,
      });
      const id = await ctx.db.insert("posts", { authorId: ana.userId, type: "video", visibility: "public", status: "published", createdAt: 1 });
      await ctx.db.insert("post_media", { postId: id, assetId, order: 0 });
      return id;
    });
    expect(await card(t, postId)).toMatchObject({ picture: { kind: "video", playbackId: "secret-playback" } });
    expect(JSON.stringify(await metadata(t, postId))).not.toContain("secret-playback");
  });

  test("live posts carry their title, thumbnail and state", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const thumbnailAssetId = await photo(ana.as);
    const onAir = await livePost(t, ana.userId, "live_announcement", { thumbnailAssetId });
    expect(await card(t, onAir)).toMatchObject({
      text: "Sunset set", badge: "LIVE", picture: { kind: "image", url: `${SITE}/img/${thumbnailAssetId}` },
    });
    expect(await metadata(t, onAir)).toMatchObject({ title: "Sunset set", description: "Post from @ana" });
    const ended = await livePost(t, ana.userId, "live_announcement", { status: "ended", endedAt: 2 });
    expect(await card(t, ended)).toMatchObject({ badge: "ENDED" });
    // The announcement keeps its type when its replay is ready.
    const replayed = await livePost(t, ana.userId, "live_announcement", { status: "ended", endedAt: 2, replayStatus: "ready" });
    expect(await card(t, replayed)).toMatchObject({ badge: "REPLAY" });
    const replay = await livePost(t, ana.userId, "replay", { status: "ended", endedAt: 2, replayStatus: "ready" });
    expect(await card(t, replay)).toMatchObject({ badge: "REPLAY" });
    // The post is public, the broadcast isn't: nothing of the broadcast is shown.
    const restricted = await livePost(t, ana.userId, "live_announcement", { visibility: "followers", thumbnailAssetId: await photo(ana.as) });
    expect(await card(t, restricted)).toMatchObject({ text: "", badge: null, picture: null });
  });

  test("ending a broadcast has its card drawn again", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await livePost(t, ana.userId, "live_announcement", {});
    await t.run(async (ctx) => {
      const post = (await ctx.db.get("posts", postId))!;
      await finishSession(ctx, (await ctx.db.get("live_stream_sessions", post.liveSessionId!))!);
    });
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.filter(({ name }) => name.includes("shareCardStore")).map(({ args }) => args[0])).toEqual([{ postId }]);
  });

  test("a repost shows its original", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const original = await textPost(ana.as, "The original");
    await ben.as.mutation(api.reposts.create, { postId: original });
    const repost = await t.run((ctx) => ctx.db.query("posts").withIndex("by_repost_of", (q) => q.eq("repostOfId", original)).first());
    expect(await card(t, repost!._id)).toMatchObject({ author: { username: "ana" }, text: "The original" });
  });
});

describe("who gets a card", () => {
  test("nobody, once a stranger can't see the post", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    for (const visibility of ["followers", "private"] as const) {
      const postId = await textPost(ana.as, `For ${visibility}`, visibility);
      expect(await card(t, postId)).toBeNull();
      // Independent of who asks: even the author's own request reveals nothing.
      expect(await metadata(ana.as, postId)).toBeNull();
    }
    const postId = await textPost(ana.as, "Open for now");
    expect(await card(t, postId)).not.toBeNull();
    await ana.as.mutation(api.settings.update, { isPrivate: true });
    expect(await card(t, postId)).toBeNull();
    await ana.as.mutation(api.settings.update, { isPrivate: false });
    await ana.as.mutation(api.posts.remove, { postId });
    expect(await card(t, postId)).toBeNull();
    expect(await card(t, "not-an-id")).toBeNull();
  });

  test("the version changes when the card does, and only then", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await textPost(ana.as, "First");
    const first = await metadata(t, postId);
    expect(first).toEqual({
      title: "First", description: "Post from @ana", version: expect.stringMatching(/^[0-9a-f]{12}$/),
    });
    expect((await metadata(t, postId))?.version).toBe(first?.version);
    await ana.as.mutation(api.posts.update, { postId, text: "Second" });
    expect((await metadata(t, postId))?.version).not.toBe(first?.version);
  });
});
