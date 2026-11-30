import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { looksLikeSpam } from "./spam";

const T0 = Date.parse("2026-11-27T12:00:55Z");
const JPEG = { contentType: "image/jpeg", size: 1000 };
const VIDEO = { contentType: "video/mp4", size: 1000 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const post = (as: TestAs, text: string) => as.mutation(api.posts.create, { type: "text", visibility: "public", text });

async function seedPosts(t: Test, authorId: Id<"users">, count: number) {
  return await t.run(async (ctx) => {
    const ids: Id<"posts">[] = [];
    for (let i = 0; i < count; i += 1) {
      ids.push(await ctx.db.insert("posts", {
        authorId, type: "text", text: `Post ${i}`, visibility: "public", status: "published", createdAt: T0,
      }));
    }
    return ids;
  });
}

async function liveSession(t: Test, creatorId: Id<"users">) {
  return await t.run(async (ctx) => {
    const streamId = await ctx.db.insert("live_streams", {
      creatorId, muxLiveStreamId: "quota-test", muxSignedPlaybackId: "quota-test-signed", createdAt: T0, updatedAt: T0,
    });
    return await ctx.db.insert("live_stream_sessions", {
      streamId, creatorId, title: "Quota test", status: "live", visibility: "public", listed: true,
      chatMode: "open", slowModeSeconds: 0, viewerCount: 0, peakViewerCount: 0,
      createdAt: T0, updatedAt: T0, startedAt: T0,
    });
  });
}

test("postCreate rate limits the 11th post in a minute and shares its quota with reposts", async () => {
  const t = setup();
  const { as } = await signUp(t, "poster");
  const other = await signUp(t, "other");
  const [original, second] = await seedPosts(t, other.userId, 2);
  const repostId = await as.mutation(api.reposts.create, { postId: original! });
  for (let i = 0; i < 9; i += 1) {
    vi.setSystemTime(T0 + i * 4_000);
    await post(as, `Post ${i}`);
  }
  await expect(post(as, "One too many")).rejects.toMatchObject({
    data: { code: "RATE_LIMITED", retryAfter: expect.any(Number) },
  });
  expect(await errorCode(as.mutation(api.reposts.create, { postId: second! }))).toBe("RATE_LIMITED");
  expect(await as.mutation(api.reposts.create, { postId: original! })).toBe(repostId);
  await post(other.as, "Independent author");
  vi.setSystemTime(T0 + 61_000);
  await post(as, "After the window");
});

test("commentCreate rate limits the 21st comment and shares its quota across posts and replies", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const { as } = await signUp(t, "commenter");
  const [first, second] = await seedPosts(t, author.userId, 2);
  const parent = await author.as.mutation(api.comments.create, { postId: first!, text: "Parent" });
  await as.mutation(api.comments.create, { postId: first!, parentId: parent.commentId, text: "Reply" });
  for (let i = 0; i < 19; i += 1) {
    await as.mutation(api.comments.create, { postId: first!, text: `Comment ${i}` });
  }
  expect(await errorCode(as.mutation(api.comments.create, { postId: second!, text: "One too many" }))).toBe("RATE_LIMITED");
});

test("follow rate limits the 61st follow, counting both public follows and private requests", async () => {
  const t = setup();
  const { as } = await signUp(t, "follower");
  const privateAccount = await signUp(t, "private_one", { isPrivate: true });
  const follow = (userId: Id<"users">) => as.mutation(api.follows.follow, { userId });
  expect(await follow(privateAccount.userId)).toEqual({ status: "requested" });
  for (let i = 0; i < 59; i += 1) await follow((await signUp(t, `target_${i}`)).userId);
  expect(await errorCode(follow((await signUp(t, "last_target")).userId))).toBe("RATE_LIMITED");
  expect(await follow(privateAccount.userId)).toEqual({ status: "requested" });
});

test("report rate limits the 21st distinct report and preserves retries", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const { as } = await signUp(t, "reporter");
  const targets = await seedPosts(t, author.userId, 21);
  const report = (targetId: Id<"posts">) => as.mutation(api.reports.create, { targetId, targetType: "post", reason: "spam" });
  const first = await report(targets[0]!);
  for (const targetId of targets.slice(1, 20)) await report(targetId);
  expect(await errorCode(report(targets[20]!))).toBe("RATE_LIMITED");
  expect(await report(targets[0]!)).toEqual({ reportId: first.reportId, duplicate: true });
});

test("chatSend rate limits the fourth message in a burst", async () => {
  const t = setup();
  const { as, userId } = await signUp(t, "chatter");
  const sessionId = await liveSession(t, userId);
  const send = (content: string) => as.mutation(api.chat.send, { sessionId, content });
  for (const content of ["First", "Second", "Third"]) await send(content);
  expect(await errorCode(send("Fourth"))).toBe("RATE_LIMITED");
});

test("liveReaction rate limits the sixth reaction in a burst", async () => {
  const t = setup();
  const { as, userId } = await signUp(t, "reactor");
  const sessionId = await liveSession(t, userId);
  const react = () => as.mutation(api.reactions.sendLive, { sessionId, reaction: "love" });
  for (let i = 0; i < 5; i += 1) await react();
  expect(await errorCode(react())).toBe("RATE_LIMITED");
});

test("uploadUrl rate limits the 31st upload and shares its quota between images and video", async () => {
  vi.stubEnv("R2_BUCKET", "test-bucket");
  vi.stubEnv("R2_ENDPOINT", "https://test-account.r2.cloudflarestorage.com");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret");
  const t = setup();
  const { as } = await signUp(t, "uploader");
  const image = () => as.mutation(api.media.createImageUploadUrl, JPEG);
  const video = () => as.mutation(internal.media.video.reserveVideoAsset, VIDEO);
  for (let i = 0; i < 29; i += 1) await image();
  await video();
  expect(await errorCode(image())).toBe("RATE_LIMITED");
  expect(await errorCode(video())).toBe("RATE_LIMITED");
});

const THREE_LINKS = "https://one.test http://two.test www.three.test";
const FOUR_LINKS = `${THREE_LINKS} https://four.test`;

test("looksLikeSpam accepts three links and two total copies", () => {
  expect(looksLikeSpam(THREE_LINKS, [])).toBe(false);
  expect(looksLikeSpam(FOUR_LINKS, [])).toBe(true);
  expect(looksLikeSpam("Read this", ["READ THIS"])).toBe(false);
  expect(looksLikeSpam("Read this", ["READ THIS", "Read  this", "Different"])).toBe(true);
});

test("spam check rejects four links in new posts and edits", async () => {
  const t = setup();
  const { as } = await signUp(t, "poster");
  const postId = await post(as, THREE_LINKS);
  expect(await errorCode(post(as, FOUR_LINKS))).toBe("SPAM");
  expect(await errorCode(as.mutation(api.posts.update, { postId, text: FOUR_LINKS }))).toBe("SPAM");
});

test("spam check rejects the third duplicate within ten minutes for the same author", async () => {
  const t = setup();
  const { as } = await signUp(t, "poster");
  const other = await signUp(t, "other");
  await post(as, "Read this");
  vi.setSystemTime(T0 + 5 * 60_000);
  await post(as, " read  THIS ");
  await post(other.as, "Read this");
  expect(await errorCode(post(as, "Read this"))).toBe("SPAM");
  vi.setSystemTime(T0 + 10 * 60_000 + 1);
  await post(as, "Read this");
});

test("recent edits on older posts count once per post", async () => {
  const t = setup();
  const { as } = await signUp(t, "poster");
  const first = await post(as, "First");
  const second = await post(as, "Second");
  const third = await post(as, "Third");
  vi.setSystemTime(T0 + 11 * 60_000);
  const edit = (postId: Id<"posts">, text: string) => as.mutation(api.posts.update, { postId, text });
  await edit(first, "Read this");
  await edit(second, "Read this");
  await edit(second, "READ THIS");
  expect(await errorCode(edit(third, "Read this"))).toBe("SPAM");
});

test("spam checks comments across posts and chat messages in a broadcast", async () => {
  const t = setup();
  const { as, userId } = await signUp(t, "author");
  const [first, second] = await seedPosts(t, userId, 2);
  for (const postId of [first!, second!]) await as.mutation(api.comments.create, { postId, text: "Read this" });
  expect(await errorCode(as.mutation(api.comments.create, { postId: first!, text: "Read this" }))).toBe("SPAM");
  expect(await errorCode(as.mutation(api.comments.create, { postId: second!, text: FOUR_LINKS }))).toBe("SPAM");

  const sessionId = await liveSession(t, userId);
  const send = (content: string) => as.mutation(api.chat.send, { sessionId, content });
  await send("Read this");
  await send("READ THIS");
  expect(await errorCode(send("Read this"))).toBe("SPAM");
  expect(await errorCode(send(FOUR_LINKS))).toBe("SPAM");
});
