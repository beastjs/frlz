// In-app notifications (Task 20): who gets one and who doesn't (`notify`'s skips, the
// dedupe rules, one notification per recipient per action), the live fan-out on the
// notifyPool workpool, and the reads (list re-checks visibility, unreadCount's cap,
// markRead and markAllRead). Scheduled work runs with fake timers (`drain`).
//
// Review Focus 2: a notification never reveals a block, a hidden post or a private
// session, when it is written and again when it is read.
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { DELIVER_CHUNK, LIVE_BATCH } from "./fanout";
import { notifyPool } from "./pool";
import type { NotificationView } from "./types";

const SECRET = "whsec-test-secret";
const MUX_STREAM = "mux-ls-notify";
const T0 = Date.parse("2026-11-26T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.stubEnv("MUX_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("CONVEX_SITE_URL", "https://test-deployment.convex.site");
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Moves the clock on, so each row gets its own `createdAt`. */
function tick(ms = 1000): void {
  vi.setSystemTime(Date.now() + ms);
}

async function drain(t: Test): Promise<void> {
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
}

async function post(as: TestAs, text = "hello", visibility: "public" | "followers" | "private" = "public"): Promise<Id<"posts">> {
  tick();
  return await as.mutation(api.posts.create, { type: "text", text, visibility });
}

async function comment(as: TestAs, postId: Id<"posts">, text: string, parentId?: Id<"comments">): Promise<Id<"comments">> {
  tick();
  const view = await as.mutation(api.comments.create, { postId, text, ...(parentId === undefined ? {} : { parentId }) });
  return view.commentId;
}

async function follow(t: Test, followerId: Id<"users">, followingId: Id<"users">): Promise<void> {
  await t.run((ctx) => ctx.db.insert("follows", { followerId, followingId, createdAt: Date.now() }));
}

/** Every notification row `userId` has, oldest first: what was written, before any read-time check. */
async function rows(t: Test, userId: Id<"users">): Promise<Doc<"notifications">[]> {
  return await t.run((ctx) =>
    ctx.db
      .query("notifications")
      .withIndex("by_user_and_created", (q) => q.eq("userId", userId))
      .collect(),
  );
}

async function types(t: Test, userId: Id<"users">): Promise<string[]> {
  return (await rows(t, userId)).map((row) => row.type);
}

type Page = { page: NotificationView[]; isDone: boolean; continueCursor: string };

/** Everything `as` sees in their notifications, newest first, read a small page at a time. */
async function list(as: TestAs): Promise<NotificationView[]> {
  const all: NotificationView[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: Page = await as.query(api.notifications.list, { paginationOpts: { numItems: 3, cursor } });
    all.push(...result.page);
    if (result.isDone) return all;
    cursor = result.continueCursor;
  }
}

/** Unread rows straight in, for the count and batch tests. */
async function insertUnread(t: Test, userId: Id<"users">, actorId: Id<"users">, count: number): Promise<void> {
  await t.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      await ctx.db.insert("notifications", { userId, type: "follow", actorId, targetKey: `bulk-${i}`, createdAt: Date.now() - (count - i) });
    }
  });
}

// --- Going live through the real webhook path -------------------------------------------

const encoder = new TextEncoder();

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sign(body: string): Promise<string> {
  const t = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey("raw", encoder.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(`${t}.${body}`));
  return `t=${t},v1=${hex(signature)}`;
}

let seq = 0;

function liveEvent(kind: "connected" | "active", at: number, id = `evt-${++seq}`) {
  return {
    id,
    type: `video.live_stream.${kind}`,
    created_at: new Date(at).toISOString(),
    object: { type: "live", id: MUX_STREAM },
    environment: { id: "env-1", name: "Development" },
    attempts: [],
    data: { id: MUX_STREAM, status: kind === "active" ? "active" : "idle", latency_mode: "low", reconnect_window: 60 },
  };
}

async function deliver(t: Test, event: ReturnType<typeof liveEvent>): Promise<void> {
  const body = JSON.stringify(event);
  const response = await t.fetch("/webhooks/mux", {
    method: "POST",
    headers: { "content-type": "application/json", "mux-signature": await sign(body) },
    body,
  });
  expect(response.status).toBe(200);
  await drain(t);
}

/** A creator with a channel (inserted directly: no Mux API here). */
async function creator(t: Test, username = "creator_one") {
  const account = await signUp(t, username);
  await t.run((ctx) =>
    ctx.db.insert("live_streams", {
      creatorId: account.userId,
      muxLiveStreamId: MUX_STREAM,
      muxPlaybackId: `${MUX_STREAM}-public`,
      muxSignedPlaybackId: `${MUX_STREAM}-signed`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  return account;
}

/** `c` prepares a broadcast and Mux takes it live; returns the session. */
async function goLive(t: Test, c: { as: TestAs }, visibility: "public" | "followers" | "private" = "public") {
  const { sessionId } = await c.as.mutation(api.live.prepareSession, { title: "Trading live session", visibility });
  const connected = liveEvent("connected", Date.now() + 1_000);
  const active = liveEvent("active", Date.now() + 2_000);
  await deliver(t, connected);
  await deliver(t, active);
  return { sessionId, active };
}

// --- Who is notified -----------------------------------------------------------------------

describe("notify", () => {
  test("no self-notification", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await post(ana.as, "my own @ana post");
    await ana.as.mutation(api.reactions.set, { postId, type: "like" });
    await comment(ana.as, postId, "talking to myself @ana");
    await ana.as.mutation(api.reposts.create, { postId });
    expect(await rows(t, ana.userId)).toEqual([]);
  });

  test("respects disabled preference", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ben.as.mutation(api.notifications.updatePreferences, { type: "like", inApp: false });
    const prefs = await ben.as.query(api.notifications.getPreferences, {});
    expect(prefs.find((p) => p.type === "like")).toMatchObject({ inApp: false });
    expect(prefs.find((p) => p.type === "comment")).toMatchObject({ inApp: true });
    expect(prefs).toHaveLength(8);

    const postId = await post(ben.as);
    await ana.as.mutation(api.reactions.set, { postId, type: "fire" });
    await comment(ana.as, postId, "nice");
    expect(await types(t, ben.userId)).toEqual(["comment"]);

    // Only overrides are stored: turning it back on leaves nothing behind.
    await ben.as.mutation(api.notifications.updatePreferences, { type: "like", inApp: true });
    expect(await t.run((ctx) => ctx.db.query("notification_preferences").collect())).toEqual([]);
  });

  test("blocked actor does not notify", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    // Ben blocked Ana; Ana blocked Cyd. A mention still resolves, but nobody is told.
    await ben.as.mutation(api.blocks.block, { userId: ana.userId });
    await ana.as.mutation(api.blocks.block, { userId: cyd.userId });
    const postId = await post(ana.as, "hi @ben and @cyd");
    await comment(ana.as, postId, "@ben @cyd again");
    expect(await rows(t, ben.userId)).toEqual([]);
    expect(await rows(t, cyd.userId)).toEqual([]);
  });

  test("muted actor does not notify", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ben.as.mutation(api.mutes.mute, { userId: ana.userId });
    const postId = await post(ben.as);
    await ana.as.mutation(api.reactions.set, { postId, type: "like" });
    await comment(ana.as, postId, "hey @ben");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    expect(await rows(t, ben.userId)).toEqual([]);
  });

  test("an inactive actor or recipient gets nothing", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await t.run((ctx) => ctx.db.patch("users", ben.userId, { status: "suspended" }));
    await post(ana.as, "hi @ben");
    expect(await rows(t, ben.userId)).toEqual([]);
  });

  test("mention in a followers-only post skips a non-follower", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    await follow(t, cyd.userId, ana.userId);
    const postId = await post(ana.as, "for followers: @ben @cyd", "followers");
    expect(await rows(t, ben.userId)).toEqual([]);
    expect(await rows(t, cyd.userId)).toMatchObject([{ type: "mention", actorId: ana.userId, postId, targetKey: postId }]);
  });

  test("a private post's mentions notify nobody", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await follow(t, ben.userId, ana.userId);
    await post(ana.as, "note to self @ben", "private");
    expect(await rows(t, ben.userId)).toEqual([]);
  });

  test("mention in a comment notifies the mentioned user", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    const postId = await post(ana.as);
    const commentId = await comment(ben.as, postId, "look @cyd");
    expect(await rows(t, cyd.userId)).toMatchObject([{ type: "mention", actorId: ben.userId, postId, commentId, targetKey: commentId }]);
    expect(await rows(t, ana.userId)).toMatchObject([{ type: "comment", actorId: ben.userId, postId, commentId }]);
  });

  test("react twice / react-clear-react notifies once", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ben.as);
    await ana.as.mutation(api.reactions.set, { postId, type: "like" });
    await ana.as.mutation(api.reactions.set, { postId, type: "love" });
    await ana.as.mutation(api.reactions.clear, { postId });
    tick();
    await ana.as.mutation(api.reactions.set, { postId, type: "fire" });
    expect(await rows(t, ben.userId)).toMatchObject([{ type: "like", actorId: ana.userId, postId }]);

    // After the 7-day window, reacting again is news again.
    tick(8 * DAY);
    await ana.as.mutation(api.reactions.clear, { postId });
    await ana.as.mutation(api.reactions.set, { postId, type: "clap" });
    expect(await types(t, ben.userId)).toEqual(["like", "like"]);
  });

  test("follow-unfollow-follow within 7 days notifies once", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    await ana.as.mutation(api.follows.unfollow, { userId: ben.userId });
    tick(DAY);
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    expect(await rows(t, ben.userId)).toMatchObject([{ type: "follow", actorId: ana.userId, targetKey: "-" }]);
  });

  test("repost-unrepost-repost notifies once", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ben.as);
    await ana.as.mutation(api.reposts.create, { postId });
    await ana.as.mutation(api.reposts.remove, { postId });
    await ana.as.mutation(api.reposts.create, { postId });
    expect(await rows(t, ben.userId)).toMatchObject([{ type: "repost", actorId: ana.userId, postId }]);
  });

  test("request and accept notify requester with follow_accepted", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    const benPost = await post(ben.as, "for my followers", "followers");
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    expect(await rows(t, ben.userId)).toMatchObject([{ type: "follow_request", actorId: ana.userId }]);
    // Asking again (cancel, ask) doesn't ask twice in a week.
    await ana.as.mutation(api.follows.cancelRequest, { userId: ben.userId });
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    expect(await types(t, ben.userId)).toEqual(["follow_request"]);

    const [request] = await t.run((ctx) => ctx.db.query("follow_requests").collect());
    await ben.as.mutation(api.follows.respondToRequest, { requestId: request!._id, accept: true });
    expect(await rows(t, ana.userId)).toMatchObject([{ type: "follow_accepted", actorId: ben.userId }]);
    // The account owner gets nothing extra.
    expect(await types(t, ben.userId)).toEqual(["follow_request"]);
    // The accept path ran onFollowCreated: Ben's posts were backfilled into Ana's feed.
    await drain(t);
    const feed = await ana.as.query(api.feed.following, { paginationOpts: { numItems: 10, cursor: null } });
    expect(feed.page.map((view: { postId: string }) => view.postId)).toEqual([benPost]);
  });

  test("declining a request notifies nobody", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben", { isPrivate: true });
    await ana.as.mutation(api.follows.follow, { userId: ben.userId });
    const [request] = await t.run((ctx) => ctx.db.query("follow_requests").collect());
    await ben.as.mutation(api.follows.respondToRequest, { requestId: request!._id, accept: false });
    expect(await rows(t, ana.userId)).toEqual([]);
  });

  test("reply notifies parent comment author", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    const dee = await signUp(t, "dee");
    const postId = await post(ana.as);
    const top = await comment(ben.as, postId, "first");
    const reply = await comment(cyd.as, postId, "agreed", top);
    expect(await rows(t, ben.userId)).toMatchObject([{ type: "comment", actorId: cyd.userId, postId, commentId: reply }]);
    expect(await types(t, ana.userId)).toEqual(["comment", "comment"]);

    // A reply to a reply tells the author of the reply it answers.
    await comment(dee.as, postId, "me too", reply);
    expect(await types(t, cyd.userId)).toEqual(["comment"]);

    const [benView] = await list(ben.as);
    expect(benView).toMatchObject({ type: "comment", reply: true, snippet: "agreed" });
    const [cydView] = await list(cyd.as);
    expect(cydView).toMatchObject({ type: "comment", reply: true, snippet: "me too" });
    const anaViews = await list(ana.as);
    expect(anaViews.map((view) => view.reply)).toEqual([false, false, false]);
  });

  test("mentioned post author gets one notification, not two", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as);
    await comment(ben.as, postId, "@ana nice one");
    expect(await types(t, ana.userId)).toEqual(["mention"]);
    // A reply that mentions the comment's author: one, the mention.
    const top = await comment(ana.as, postId, "thanks");
    await comment(ben.as, postId, "@ana you're welcome", top);
    expect(await types(t, ana.userId)).toEqual(["mention", "mention"]);
  });

  test("a mention with Mentions off falls back to the comment notification", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    await ana.as.mutation(api.notifications.updatePreferences, { type: "mention", inApp: false });
    await cyd.as.mutation(api.notifications.updatePreferences, { type: "mention", inApp: false });
    const postId = await post(ana.as);
    // Ana qualifies for a comment (her post): she gets that instead.
    const first = await comment(ben.as, postId, "@ana look");
    expect(await rows(t, ana.userId)).toMatchObject([{ type: "comment", actorId: ben.userId, postId, commentId: first, reply: false }]);
    // Cyd qualifies for nothing else: nothing.
    await comment(ben.as, postId, "@cyd look");
    expect(await rows(t, cyd.userId)).toEqual([]);
    // A replied-to author with Mentions off gets the reply, worded as one.
    const top = await comment(cyd.as, postId, "my take");
    const reply = await comment(ben.as, postId, "@cyd agreed", top);
    expect(await rows(t, cyd.userId)).toMatchObject([{ type: "comment", commentId: reply, reply: true }]);
    // With Comments off too, nothing.
    await cyd.as.mutation(api.notifications.updatePreferences, { type: "comment", inApp: false });
    await comment(ben.as, postId, "@cyd again", top);
    expect(await rows(t, cyd.userId)).toHaveLength(1);
  });

  test("a reply to a reply is a reply only to the author answered", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    const postId = await post(ana.as);
    // Ana writes the thread's top comment; Ben answers it; Cyd answers Ben.
    const top = await comment(ana.as, postId, "kick-off");
    const benReply = await comment(ben.as, postId, "answering ana", top);
    await comment(cyd.as, postId, "answering ben", benReply);
    // Ana was answered by Ben, but only her post was commented on by Cyd.
    expect((await rows(t, ana.userId)).map((row) => [row.type, row.actorId, row.reply])).toEqual([
      ["comment", ben.userId, true],
      ["comment", cyd.userId, false],
    ]);
    expect((await list(ana.as)).map((view) => [view.actor.username, view.reply])).toEqual([
      ["cyd", false],
      ["ben", true],
    ]);
    const [benView] = await list(ben.as);
    expect(benView).toMatchObject({ type: "comment", reply: true, snippet: "answering ben" });
  });

  test("a comment row written before `reply` was stored falls back to the read-time rule", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    const postId = await post(ana.as);
    const top = await comment(ben.as, postId, "first");
    const reply = await comment(cyd.as, postId, "second", top);
    // Strip the field, as on a row from before it existed.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("notifications").collect()) {
        const { reply: _reply, ...rest } = row;
        await ctx.db.replace("notifications", row._id, rest);
      }
    });
    const [benView] = await list(ben.as);
    expect(benView).toMatchObject({ commentId: reply, reply: true });
    expect((await list(ana.as)).map((view) => view.reply)).toEqual([false, false]);
  });

  test("editing a post notifies only newly mentioned users", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    const postId = await post(ana.as, "hi @ben");
    expect(await types(t, ben.userId)).toEqual(["mention"]);
    tick();
    await ana.as.mutation(api.posts.update, { postId, text: "hi @ben and @cyd" });
    expect(await types(t, ben.userId)).toEqual(["mention"]);
    expect(await types(t, cyd.userId)).toEqual(["mention"]);
    // Dropping and re-adding a mention is never news again.
    await ana.as.mutation(api.posts.update, { postId, text: "hi @cyd" });
    await ana.as.mutation(api.posts.update, { postId, text: "hi @ben, @cyd" });
    expect(await types(t, ben.userId)).toEqual(["mention"]);
    expect(await types(t, cyd.userId)).toEqual(["mention"]);
  });
});

// --- Going live ----------------------------------------------------------------------------

describe("live_started", () => {
  test("live_started reaches 1,200 followers in batches", async () => {
    const t = setup();
    const c = await creator(t);
    const followers = 1200;
    expect(followers).toBeGreaterThan(2 * LIVE_BATCH);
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
        await ctx.db.insert("follows", { followerId: userId, followingId: c.userId, createdAt: Date.now() });
        ids.push(userId);
      }
      return ids;
    });
    const enqueue = vi.spyOn(notifyPool, "enqueueMutation");
    const { sessionId } = await goLive(t, c);
    const written = await t.run((ctx) => ctx.db.query("notifications").collect());
    expect(written).toHaveLength(followers);

    // The jobs: onLiveStarted's first page, two continuation pages (500, 500, 200
    // follows), and 12 deliveries of at most DELIVER_CHUNK followers each.
    const jobs = enqueue.mock.calls.map(([, fn, args]) => ({ name: getFunctionName(fn), args: args as Record<string, unknown> }));
    const pages = jobs.filter((job) => job.name === "notifications/fanout:liveStarted");
    expect(pages).toHaveLength(3);
    expect(pages[0]!.args.cursor).toBeUndefined();
    expect(pages.slice(1).every((job) => typeof job.args.cursor === "string")).toBe(true);
    const deliveries = jobs.filter((job) => job.name === "notifications/fanout:deliverLive").map((job) => job.args.userIds as Id<"users">[]);
    expect(deliveries).toHaveLength(12);
    expect(deliveries.every((ids) => ids.length > 0 && ids.length <= DELIVER_CHUNK)).toBe(true);
    expect(deliveries.reduce((sum, ids) => sum + ids.length, 0)).toBe(followers);
    expect(new Set(deliveries.flat()).size).toBe(followers);
    expect(jobs).toHaveLength(pages.length + deliveries.length);
    expect(written.every((row) => row.type === "live_started" && row.sessionId === sessionId && row.actorId === c.userId)).toBe(true);
    const reached = new Set(written.map((row) => row.userId));
    expect(followerIds.every((id) => reached.has(id))).toBe(true);
  }, 60_000);

  test("duplicate webhook does not double notify", async () => {
    const t = setup();
    const c = await creator(t);
    const ben = await signUp(t, "ben");
    await follow(t, ben.userId, c.userId);
    const { sessionId, active } = await goLive(t, c);
    expect(await types(t, ben.userId)).toEqual(["live_started"]);
    // Mux retries the same event, then sends another `active`.
    await deliver(t, active);
    await deliver(t, liveEvent("active", Date.now() + 5_000));
    // Even a fan-out that runs twice writes nothing new.
    await t.mutation(internal.notifications.fanout.liveStarted, { sessionId });
    await drain(t);
    expect(await types(t, ben.userId)).toEqual(["live_started"]);
    const [view] = await list(ben.as);
    expect(view).toMatchObject({ type: "live_started", sessionId, snippet: "Trading live session" });
    expect(view!.actor.username).toBe("creator_one");
  });

  test("followers session notifies followers", async () => {
    const t = setup();
    const c = await creator(t);
    const ben = await signUp(t, "ben");
    await follow(t, ben.userId, c.userId);
    await goLive(t, c, "followers");
    expect(await types(t, ben.userId)).toEqual(["live_started"]);
  });

  test("unreadCount drops a live alert when the viewer loses access", async () => {
    const t = setup();
    const c = await creator(t);
    const ben = await signUp(t, "ben");
    await follow(t, ben.userId, c.userId);
    await goLive(t, c);
    expect(await ben.as.query(api.notifications.unreadCount, {})).toBe(1);

    await c.as.mutation(api.moderation.banFromStream, { userId: ben.userId });
    expect(await list(ben.as)).toEqual([]);
    expect(await ben.as.query(api.notifications.unreadCount, {})).toBe(0);
  });

  test("private session sends no live_started", async () => {
    const t = setup();
    const c = await creator(t);
    const ben = await signUp(t, "ben");
    await follow(t, ben.userId, c.userId);
    await goLive(t, c, "private");
    expect(await rows(t, ben.userId)).toEqual([]);
  });

  test("banned follower gets no live_started", async () => {
    const t = setup();
    const c = await creator(t);
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    await follow(t, ben.userId, c.userId);
    await follow(t, cyd.userId, c.userId);
    await c.as.mutation(api.moderation.banFromStream, { userId: ben.userId });
    await goLive(t, c);
    expect(await rows(t, ben.userId)).toEqual([]);
    expect(await types(t, cyd.userId)).toEqual(["live_started"]);
  });

  test("a follower who muted the creator or turned live alerts off gets none", async () => {
    const t = setup();
    const c = await creator(t);
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    await follow(t, ben.userId, c.userId);
    await follow(t, cyd.userId, c.userId);
    await ben.as.mutation(api.mutes.mute, { userId: c.userId });
    await cyd.as.mutation(api.notifications.updatePreferences, { type: "live_started", inApp: false });
    await goLive(t, c);
    expect(await rows(t, ben.userId)).toEqual([]);
    expect(await rows(t, cyd.userId)).toEqual([]);
  });
});

// --- Reading -------------------------------------------------------------------------------

describe("reading", () => {
  test("list hydrates the actor and a snippet, newest first", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as, "my first post");
    await ben.as.mutation(api.reactions.set, { postId, type: "like" });
    tick();
    await ben.as.mutation(api.follows.follow, { userId: ana.userId });
    const views = await list(ana.as);
    expect(views.map((view) => view.type)).toEqual(["follow", "like"]);
    expect(views[1]).toMatchObject({ postId, snippet: "my first post", readAt: null, reply: false });
    expect(views[1]!.actor).toMatchObject({ username: "ben", userId: ben.userId });
    expect(views[0]).toMatchObject({ postId: null, commentId: null, sessionId: null, snippet: null });
    // Somebody else's notifications are never in your list.
    expect(await list(ben.as)).toEqual([]);
    expect(await errorCode(t.query(api.notifications.list, { paginationOpts: { numItems: 5, cursor: null } }))).toBe("UNAUTHENTICATED");
  });

  test("list drops a notification whose post was deleted or whose actor is now blocked", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    const dee = await signUp(t, "dee");
    const eve = await signUp(t, "eve");
    const first = await post(ana.as, "first");
    const second = await post(ana.as, "second");
    await ben.as.mutation(api.reactions.set, { postId: first, type: "like" });
    await comment(cyd.as, second, "a comment");
    tick();
    await dee.as.mutation(api.follows.follow, { userId: ana.userId });
    tick();
    await eve.as.mutation(api.follows.follow, { userId: ana.userId });
    const deleted = await comment(eve.as, second, "soon gone");
    expect((await list(ana.as)).map((view) => view.type)).toEqual(["comment", "follow", "follow", "comment", "like"]);
    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(5);

    await ana.as.mutation(api.posts.remove, { postId: first });
    await ana.as.mutation(api.blocks.block, { userId: cyd.userId });
    await ana.as.mutation(api.mutes.mute, { userId: dee.userId });
    await eve.as.mutation(api.comments.remove, { commentId: deleted });
    const views = await list(ana.as);
    expect(views.map((view) => [view.type, view.actor.username])).toEqual([["follow", "eve"]]);
    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(1);

    // An account that is no longer active drops out too.
    await t.run((ctx) => ctx.db.patch("users", eve.userId, { status: "suspended" }));
    expect(await list(ana.as)).toEqual([]);
  });

  test("list drops a mention once the post is hidden from the recipient", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await post(ana.as, "hey @ben");
    expect(await list(ben.as)).toHaveLength(1);
    await ana.as.mutation(api.posts.update, { postId, visibility: "followers" });
    expect(await list(ben.as)).toEqual([]);
    expect(await ben.as.query(api.notifications.unreadCount, {})).toBe(0);
  });

  test("unreadCount caps at 100", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(0);
    await insertUnread(t, ana.userId, ben.userId, 150);
    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(100);
    expect(await t.query(api.notifications.unreadCount, {})).toBe(0);
  });

  test("unreadCount checks beyond the first 100 rows when some are hidden", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    await insertUnread(t, ana.userId, cyd.userId, 50);
    tick();
    await insertUnread(t, ana.userId, ben.userId, 100);
    tick();
    await insertUnread(t, ana.userId, cyd.userId, 50);
    await ana.as.mutation(api.mutes.mute, { userId: cyd.userId });

    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(100);
  });

  test("unreadCount leaves out actors you blocked, muted, or who are no longer active", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cyd = await signUp(t, "cyd");
    const dee = await signUp(t, "dee");
    const eve = await signUp(t, "eve");
    for (const other of [ben, cyd, dee, eve]) await other.as.mutation(api.follows.follow, { userId: ana.userId });
    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(4);
    await ana.as.mutation(api.mutes.mute, { userId: ben.userId });
    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(3);
    await ana.as.mutation(api.blocks.block, { userId: cyd.userId });
    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(2);
    // Blocked the other way round counts too.
    await dee.as.mutation(api.blocks.block, { userId: ana.userId });
    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(1);
    await t.run((ctx) => ctx.db.patch("users", eve.userId, { status: "suspended" }));
    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(0);
    // Unmuting brings Ben's back: the row was never touched.
    await ana.as.mutation(api.mutes.unmute, { userId: ben.userId });
    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(1);
  });

  test("markRead owner-only", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await ben.as.mutation(api.follows.follow, { userId: ana.userId });
    const [row] = await rows(t, ana.userId);
    expect(await errorCode(ben.as.mutation(api.notifications.markRead, { notificationId: row!._id }))).toBe("NOT_FOUND");
    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(1);
    tick();
    await ana.as.mutation(api.notifications.markRead, { notificationId: row!._id });
    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(0);
    const [read] = await rows(t, ana.userId);
    expect(read!.readAt).toBe(Date.now());
    // Again: nothing changes.
    tick();
    await ana.as.mutation(api.notifications.markRead, { notificationId: row!._id });
    expect((await rows(t, ana.userId))[0]!.readAt).toBe(read!.readAt);
  });

  test("markAllRead handles >500 in batches", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await insertUnread(t, ana.userId, ben.userId, 620);
    tick();
    const { markedAt } = await ana.as.mutation(api.notifications.markAllRead, {});
    // Something new arrives before the rest of the batches run: it stays unread.
    tick();
    await ben.as.mutation(api.follows.follow, { userId: ana.userId });
    await drain(t);
    const all = await rows(t, ana.userId);
    expect(all).toHaveLength(621);
    expect(all.filter((row) => row.readAt === markedAt)).toHaveLength(620);
    expect(all.filter((row) => row.readAt === undefined).map((row) => row.targetKey)).toEqual(["-"]);
    expect(await ana.as.query(api.notifications.unreadCount, {})).toBe(1);
  });
});
