// Live chat (Task 17): chat.send, chat.listRecent, chat.remove.
//
// Never reveal a block or a private session (Review Focus 2): both are NOT_FOUND to send
// and null to read, exactly like a missing session. Fake timers drive slow mode and the
// chatSend token bucket (3 per 5 s, capacity 3).
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ErrorData } from "../lib/errors";
import { isListed } from "../live/status";
import { MESSAGE_ATTACHMENT_PATH } from "../messages/attachmentRules";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { CHAT_MESSAGE_MAX, CHAT_RECENT_LIMIT, chatContentProblem, cleanChatContent, hasVisibleText } from "./rules";

const T0 = Date.parse("2026-11-27T12:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
});

const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);

type SessionFields = Partial<Omit<Doc<"live_stream_sessions">, "_id" | "_creationTime">>;

/** A creator with a channel and one session (inserted directly: no Mux here). */
async function broadcast(t: Test, fields: SessionFields = {}, username = "creator_one") {
  const creator = await signUp(t, username);
  const sessionId = await t.run(async (ctx) => {
    const streamId = await ctx.db.insert("live_streams", {
      creatorId: creator.userId,
      muxLiveStreamId: `mux-${username}`,
      muxSignedPlaybackId: `mux-${username}-signed`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    const status = fields.status ?? "live";
    const visibility = fields.visibility ?? "public";
    return await ctx.db.insert("live_stream_sessions", {
      streamId,
      creatorId: creator.userId,
      title: "Chat test",
      chatMode: "open",
      slowModeSeconds: 0,
      viewerCount: 0,
      peakViewerCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...(status === "waiting" ? {} : { startedAt: Date.now() - 60_000 }),
      ...fields,
      status,
      visibility,
      listed: isListed(status, visibility),
    });
  });
  return { creator, sessionId };
}

async function patchSession(t: Test, sessionId: Id<"live_stream_sessions">, fields: SessionFields): Promise<void> {
  await t.run((ctx) => ctx.db.patch("live_stream_sessions", sessionId, fields));
}

async function makeModerator(t: Test, creatorId: Id<"users">, userId: Id<"users">): Promise<void> {
  await t.run((ctx) => ctx.db.insert("live_stream_moderators", { creatorId, userId, createdAt: Date.now() }));
}

function send(as: TestAs, sessionId: Id<"live_stream_sessions">, content: string) {
  return as.mutation(api.chat.send, { sessionId, content });
}

async function contents(as: TestAs | Test, sessionId: Id<"live_stream_sessions">): Promise<string[] | null> {
  const view = await as.query(api.chat.listRecent, { sessionId });
  return view === null ? null : view.messages.map((message) => message.content);
}

/** The ConvexError data a promise rejects with. */
async function errorData(promise: Promise<unknown>): Promise<ErrorData> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ConvexError);
    return (err as ConvexError<ErrorData>).data;
  }
  throw new Error("expected the promise to reject");
}

describe("chat.send", () => {
  test("sends, and listRecent shows it to everyone with access", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    const sent = await send(viewer.as, sessionId, "  hello there  ");
    expect(sent).toMatchObject({ content: "hello there", username: "viewer_one", isOwn: true, byCreator: false });
    expect(sent.createdAt - T0).toBeLessThan(100);
    expect(await contents(viewer.as, sessionId)).toEqual(["hello there"]);
    expect(await contents(creator.as, sessionId)).toEqual(["hello there"]);
    expect(await contents(t, sessionId)).toEqual(["hello there"]);
    const row = await t.run(async (ctx) => (await ctx.db.query("live_stream_chat_messages").collect())[0]!);
    expect(row).toMatchObject({ sessionId, userId: viewer.userId, username: "viewer_one", content: "hello there", createdAt: sent.createdAt });
  });

  test("previews respect broadcast visibility and are removed with live chat messages", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const href = "https://example.com/stream";
    const { messageId } = await send(creator.as, sessionId, href);
    const target = { kind: "live" as const, messageId };
    expect(await t.query(internal.lib.messageLinkPreviews.shouldFetch, { target, href })).toBe(true);
    const imageId = await t.run((ctx) => ctx.storage.store(new Blob(["GIF89a"], { type: "image/gif" })));
    await t.mutation(internal.lib.messageLinkPreviews.save, { target, preview: { href, title: "Stream", imageId } });
    const path = `${MESSAGE_ATTACHMENT_PATH}?message=${messageId}&link=live`;
    const chat = await t.query(api.chat.listRecent, { sessionId });
    expect(chat?.messages[0]?.linkPreview).toEqual({ href, title: "Stream", imageUrl: expect.stringContaining(path) });
    expect((await t.fetch(path)).status).toBe(200);

    await patchSession(t, sessionId, { visibility: "private" });
    expect(await t.query(api.chat.listRecent, { sessionId })).toBeNull();
    expect((await t.fetch(path)).status).toBe(404);
    expect((await creator.as.fetch(path)).status).toBe(200);

    await creator.as.mutation(api.chat.remove, { messageId });
    expect((await creator.as.fetch(path)).status).toBe(404);
    expect(await t.run((ctx) => ctx.db.system.get("_storage", imageId))).toBeNull();
    expect(await t.query(internal.lib.messageLinkPreviews.shouldFetch, { target, href })).toBe(false);
  });

  test("signed out is UNAUTHENTICATED; an account with no username is VALIDATION", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    expect(await errorCode(t.mutation(api.chat.send, { sessionId, content: "hi" }))).toBe("UNAUTHENTICATED");
    const unnamed = await signUp(t, "no_name", { claim: false });
    expect(await errorCode(send(unnamed.as, sessionId, "hi"))).toBe("VALIDATION");
  });

  test("4th message within 5 s is RATE_LIMITED", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    for (const text of ["one", "two", "three"]) await send(viewer.as, sessionId, text);
    advance(1000);
    const data = await errorData(send(viewer.as, sessionId, "four"));
    expect(data.code).toBe("RATE_LIMITED");
    // One token comes back every 5000 / 3 ms: about 667 ms after this second.
    expect(data.retryAfter).toBeGreaterThan(0);
    expect(data.retryAfter).toBeLessThanOrEqual(5000 / 3);
    expect(await contents(viewer.as, sessionId)).toEqual(["one", "two", "three"]);
    advance(data.retryAfter!);
    await send(viewer.as, sessionId, "four");
    // The bucket is per user: someone else isn't slowed by it.
    const other = await signUp(t, "viewer_two");
    await send(other.as, sessionId, "mine");
  });

  test("slow mode 10 s enforced", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t, { slowModeSeconds: 10 });
    const viewer = await signUp(t, "viewer_one");
    // The clock is the fake one, set per step from the first message's time.
    const first = await send(viewer.as, sessionId, "first");
    vi.setSystemTime(first.createdAt + 4000);
    const data = await errorData(send(viewer.as, sessionId, "too soon"));
    expect(data).toMatchObject({ code: "RATE_LIMITED", message: "Slow mode is on" });
    expect(data.retryAfter).toBeGreaterThan(5990);
    expect(data.retryAfter).toBeLessThanOrEqual(6000);
    vi.setSystemTime(first.createdAt + 9990);
    expect(await errorCode(send(viewer.as, sessionId, "still too soon"))).toBe("RATE_LIMITED");
    vi.setSystemTime(first.createdAt + 10_000);
    await send(viewer.as, sessionId, "second");
    expect(await contents(viewer.as, sessionId)).toEqual(["first", "second"]);
  });

  test("followers-only rejects stranger with FORBIDDEN", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t, { chatMode: "followers" });
    const stranger = await signUp(t, "stranger");
    expect(await errorCode(send(stranger.as, sessionId, "hi"))).toBe("FORBIDDEN");
    await stranger.as.mutation(api.follows.follow, { userId: creator.userId });
    await send(stranger.as, sessionId, "hi");
    await send(creator.as, sessionId, "welcome");
    const view = await stranger.as.query(api.chat.listRecent, { sessionId });
    expect(view).toMatchObject({ mode: "followers", role: "viewer", follows: true });
  });

  test("disabled chat rejects all but creator", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t, { chatMode: "disabled" });
    const viewer = await signUp(t, "viewer_one");
    const moderator = await signUp(t, "mod_one");
    await makeModerator(t, creator.userId, moderator.userId);
    const admin = await signUp(t, "admin_one", { role: "admin" });
    for (const as of [viewer.as, moderator.as, admin.as]) {
      expect(await errorCode(send(as, sessionId, "hi"))).toBe("FORBIDDEN");
    }
    const sent = await send(creator.as, sessionId, "only me");
    expect(sent.byCreator).toBe(true);
    expect(await contents(viewer.as, sessionId)).toEqual(["only me"]);
  });

  test("chat closed after session ends", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    await send(viewer.as, sessionId, "before");
    for (const status of ["ended", "failed"] as const) {
      await patchSession(t, sessionId, { status, endedAt: Date.now(), listed: false });
      for (const as of [viewer.as, creator.as]) {
        expect(await errorData(send(as, sessionId, "after"))).toEqual({ code: "FORBIDDEN", message: "Chat has ended" });
      }
    }
  });

  test("open while waiting, connecting, live and reconnecting", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t, { status: "waiting" });
    const viewers = await Promise.all(["a_one", "b_two", "c_three", "d_four"].map((name) => signUp(t, name)));
    const statuses = ["waiting", "connecting", "live", "reconnecting"] as const;
    for (const [i, status] of statuses.entries()) {
      await patchSession(t, sessionId, { status, startedAt: Date.now() });
      await send(viewers[i]!.as, sessionId, status);
    }
    expect(await contents(t, sessionId)).toEqual([...statuses]);
  });

  test("blocked viewer gets NOT_FOUND on send and null on list (both directions)", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const blockedByCreator = await signUp(t, "blocked_one");
    const blocksCreator = await signUp(t, "blocker_one");
    await creator.as.mutation(api.blocks.block, { userId: blockedByCreator.userId });
    await blocksCreator.as.mutation(api.blocks.block, { userId: creator.userId });
    for (const viewer of [blockedByCreator, blocksCreator]) {
      expect(await errorCode(send(viewer.as, sessionId, "hi"))).toBe("NOT_FOUND");
      expect(await viewer.as.query(api.chat.listRecent, { sessionId })).toBeNull();
    }
  });

  test("a missing session reads exactly like a hidden one", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    await t.run((ctx) => ctx.db.delete("live_stream_sessions", sessionId));
    expect(await errorCode(send(viewer.as, sessionId, "hi"))).toBe("NOT_FOUND");
    expect(await viewer.as.query(api.chat.listRecent, { sessionId })).toBeNull();
  });

  test("banned viewer gets BANNED", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const banned = await signUp(t, "banned_one");
    const timedOut = await signUp(t, "timed_out");
    await t.run(async (ctx) => {
      await ctx.db.insert("live_stream_bans", { creatorId: creator.userId, userId: banned.userId, createdAt: Date.now() });
      await ctx.db.insert("live_stream_bans", {
        creatorId: creator.userId,
        userId: timedOut.userId,
        sessionId,
        expiresAt: Date.now() + 60_000,
        createdAt: Date.now(),
      });
    });
    expect(await errorCode(send(banned.as, sessionId, "hi"))).toBe("BANNED");
    expect(await errorCode(send(timedOut.as, sessionId, "hi"))).toBe("BANNED");
    expect(await banned.as.query(api.chat.listRecent, { sessionId })).toBeNull();
    advance(60_001);
    await send(timedOut.as, sessionId, "back");
  });

  test("private session chat is NOT_FOUND for others", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t, { visibility: "private" });
    const follower = await signUp(t, "follower_one");
    await follower.as.mutation(api.follows.follow, { userId: creator.userId });
    expect(await errorCode(send(follower.as, sessionId, "hi"))).toBe("NOT_FOUND");
    expect(await follower.as.query(api.chat.listRecent, { sessionId })).toBeNull();
    expect(await t.query(api.chat.listRecent, { sessionId })).toBeNull();
    await send(creator.as, sessionId, "just me");
    expect(await contents(creator.as, sessionId)).toEqual(["just me"]);
  });

  test("a followers session is FORBIDDEN to send and null to read for a non-follower", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t, { visibility: "followers" });
    const stranger = await signUp(t, "stranger");
    expect(await errorCode(send(stranger.as, sessionId, "hi"))).toBe("FORBIDDEN");
    expect(await stranger.as.query(api.chat.listRecent, { sessionId })).toBeNull();
    await stranger.as.mutation(api.follows.follow, { userId: creator.userId });
    await send(stranger.as, sessionId, "hi");
  });

  test("moderator exempt from slow mode and followers mode", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t, { chatMode: "followers", slowModeSeconds: 30 });
    const moderator = await signUp(t, "mod_one");
    await makeModerator(t, creator.userId, moderator.userId);
    await send(moderator.as, sessionId, "one");
    advance(2000);
    await send(moderator.as, sessionId, "two");
    await send(creator.as, sessionId, "three");
    advance(2000);
    await send(creator.as, sessionId, "four");
    const view = await moderator.as.query(api.chat.listRecent, { sessionId });
    expect(view).toMatchObject({ role: "moderator", canModerate: true, isModerator: true, follows: false });
    // A moderator of another channel isn't one here.
    const other = await broadcast(t, { chatMode: "followers" }, "creator_two");
    await makeModerator(t, other.creator.userId, (await signUp(t, "mod_two")).userId);
    expect(await errorCode(send(moderator.as, other.sessionId, "hi"))).toBe("FORBIDDEN");
  });

  test("creator still hits the token bucket", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t, { slowModeSeconds: 60 });
    const moderator = await signUp(t, "mod_one");
    await makeModerator(t, creator.userId, moderator.userId);
    for (const as of [creator.as, moderator.as]) {
      for (const text of ["one", "two", "three"]) await send(as, sessionId, text);
      const data = await errorData(send(as, sessionId, "four"));
      expect(data.code).toBe("RATE_LIMITED");
      expect(data.retryAfter).toBe(Math.ceil(5000 / 3));
    }
  });

  test("content trimmed, control characters stripped, 501 chars refused", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    const sent = await send(viewer.as, sessionId, "\u0000 \tHi\u0007 there\r\nsecond line‮ \u0085");
    expect(sent.content).toBe("Hi there\nsecond line");
    for (const empty of ["", "   ", "\u0000\u0001\u001F", "\n\n"]) {
      expect(await errorCode(send(viewer.as, sessionId, empty))).toBe("VALIDATION");
    }
    advance(10_000);
    expect(await errorCode(send(viewer.as, sessionId, "a".repeat(CHAT_MESSAGE_MAX + 1)))).toBe("VALIDATION");
    // Counted in characters (code points), after cleaning.
    await send(viewer.as, sessionId, `  ${"😀".repeat(CHAT_MESSAGE_MAX)}\u0000  `);
    expect(await contents(viewer.as, sessionId)).toEqual(["Hi there\nsecond line", "😀".repeat(CHAT_MESSAGE_MAX)]);
    // A refused message spends no token.
    for (const text of ["two", "three"]) await send(viewer.as, sessionId, text);
  });
});

describe("chat.listRecent", () => {
  test("newest 50, oldest first", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert("live_stream_chat_messages", { sessionId, userId: viewer.userId, username: "viewer_one", content: `m${i}`, createdAt: T0 + i });
      }
    });
    const list = await contents(viewer.as, sessionId);
    expect(list).toHaveLength(CHAT_RECENT_LIMIT);
    expect(list![0]).toBe("m10");
    expect(list!.at(-1)).toBe("m59");
  });

  test("removed message hidden from listRecent", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    await send(viewer.as, sessionId, "keep");
    const gone = await send(viewer.as, sessionId, "remove me");
    await creator.as.mutation(api.chat.remove, { messageId: gone.messageId });
    expect(await contents(viewer.as, sessionId)).toEqual(["keep"]);
    expect(await contents(creator.as, sessionId)).toEqual(["keep"]);
    const row = await t.run((ctx) => ctx.db.get("live_stream_chat_messages", gone.messageId));
    expect(row).toMatchObject({ deletedBy: creator.userId, content: "remove me" });
    expect(row?.deletedAt).toBeGreaterThanOrEqual(gone.createdAt);
    // A removed message is gone for anyone else: NOT_FOUND, not FORBIDDEN (its author gets a no-op).
    const other = await signUp(t, "other_one");
    expect(await errorCode(other.as.mutation(api.chat.remove, { messageId: gone.messageId }))).toBe("NOT_FOUND");
    await viewer.as.mutation(api.chat.remove, { messageId: gone.messageId });
    // Removing again changes nothing.
    advance(1000);
    await creator.as.mutation(api.chat.remove, { messageId: gone.messageId });
    expect((await t.run((ctx) => ctx.db.get("live_stream_chat_messages", gone.messageId)))?.deletedAt).toBe(row?.deletedAt);
  });

  test("removed messages don't shrink the list below 50 when older ones exist", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert("live_stream_chat_messages", {
          sessionId,
          userId: viewer.userId,
          username: "viewer_one",
          content: `m${i}`,
          createdAt: T0 + i,
          ...(i >= 55 ? { deletedAt: T0 + 100 } : {}),
        });
      }
    });
    const list = await contents(viewer.as, sessionId);
    expect(list).toHaveLength(CHAT_RECENT_LIMIT);
    expect(list![0]).toBe("m5");
    expect(list!.at(-1)).toBe("m54");
  });

  test("blocked authors' messages are hidden both ways", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const a = await signUp(t, "viewer_a");
    const b = await signUp(t, "viewer_b");
    const c = await signUp(t, "viewer_c");
    await send(a.as, sessionId, "from a");
    await send(b.as, sessionId, "from b");
    await a.as.mutation(api.blocks.block, { userId: b.userId });
    expect(await contents(a.as, sessionId)).toEqual(["from a"]);
    expect(await contents(b.as, sessionId)).toEqual(["from b"]);
    expect(await contents(c.as, sessionId)).toEqual(["from a", "from b"]);
  });

  test("muted author's messages hidden from the muter only", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const muter = await signUp(t, "muter");
    const loud = await signUp(t, "loud_one");
    const other = await signUp(t, "other_one");
    await send(loud.as, sessionId, "noise");
    await send(muter.as, sessionId, "mine");
    await muter.as.mutation(api.mutes.mute, { userId: loud.userId });
    expect(await contents(muter.as, sessionId)).toEqual(["mine"]);
    expect(await contents(other.as, sessionId)).toEqual(["noise", "mine"]);
    expect(await contents(loud.as, sessionId)).toEqual(["noise", "mine"]);
    expect(await contents(t, sessionId)).toEqual(["noise", "mine"]);
  });

  test("ended session lists read-only", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    await send(viewer.as, sessionId, "during");
    await patchSession(t, sessionId, { status: "ended", endedAt: Date.now(), listed: false });
    const view = await viewer.as.query(api.chat.listRecent, { sessionId });
    expect(view).toMatchObject({ state: "ended", role: "viewer" });
    expect(view!.messages.map((m) => m.content)).toEqual(["during"]);
    expect(await errorCode(send(viewer.as, sessionId, "after"))).toBe("FORBIDDEN");
    expect(await errorCode(send(creator.as, sessionId, "after"))).toBe("FORBIDDEN");
  });

  test("a broadcast that never went live has no chat", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t, { status: "ended", endedReason: "never_live" });
    const viewer = await signUp(t, "viewer_one");
    expect(await viewer.as.query(api.chat.listRecent, { sessionId })).toBeNull();
    expect(await errorCode(send(viewer.as, sessionId, "hi"))).toBe("NOT_FOUND");
    expect(await creator.as.query(api.chat.listRecent, { sessionId })).toMatchObject({ state: "ended", role: "creator" });
  });

  test("roles and chat settings", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t, { chatMode: "followers", slowModeSeconds: 10 });
    const viewer = await signUp(t, "viewer_one");
    expect(await t.query(api.chat.listRecent, { sessionId })).toMatchObject({
      state: "open",
      mode: "followers",
      slowModeSeconds: 10,
      role: "signed_out",
      follows: false,
      canModerate: false,
    });
    expect(await viewer.as.query(api.chat.listRecent, { sessionId })).toMatchObject({ role: "viewer", canModerate: false });
    expect(await creator.as.query(api.chat.listRecent, { sessionId })).toMatchObject({ role: "creator", canModerate: true, isModerator: false });
  });

  test("messages carry the author's avatar URL and byCreator", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    await send(creator.as, sessionId, "hello");
    const view = await viewer.as.query(api.chat.listRecent, { sessionId });
    expect(view!.messages[0]).toMatchObject({ username: "creator_one", byCreator: true, isOwn: false, avatarUrl: null });
  });
});

describe("chat.remove", () => {
  test("only creator, moderator or admin can remove", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const author = await signUp(t, "author_one");
    const viewer = await signUp(t, "viewer_one");
    const moderator = await signUp(t, "mod_one");
    await makeModerator(t, creator.userId, moderator.userId);
    const admin = await signUp(t, "admin_one", { role: "admin" });
    const first = await send(author.as, sessionId, "one");
    const second = await send(author.as, sessionId, "two");
    // Someone else can't; the author deletes their own (Task 19 fix round 1), and admins act everywhere.
    expect(await errorCode(viewer.as.mutation(api.chat.remove, { messageId: first.messageId }))).toBe("FORBIDDEN");
    const third = await send(author.as, sessionId, "three");
    await admin.as.mutation(api.chat.remove, { messageId: third.messageId });
    const own = await send(viewer.as, sessionId, "mine");
    await viewer.as.mutation(api.chat.remove, { messageId: own.messageId });
    expect(await errorCode(t.mutation(api.chat.remove, { messageId: first.messageId }))).toBe("UNAUTHENTICATED");
    await moderator.as.mutation(api.chat.remove, { messageId: first.messageId });
    await creator.as.mutation(api.chat.remove, { messageId: second.messageId });
    expect(await contents(viewer.as, sessionId)).toEqual([]);
    const row = await t.run((ctx) => ctx.db.get("live_stream_chat_messages", first.messageId));
    expect(row?.deletedBy).toBe(moderator.userId);
  });

  test("a message the caller can't see is NOT_FOUND", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const author = await signUp(t, "author_one");
    const message = await send(author.as, sessionId, "hi");
    // A moderator who can't watch: blocked by the creator.
    const moderator = await signUp(t, "mod_one");
    await makeModerator(t, creator.userId, moderator.userId);
    await creator.as.mutation(api.blocks.block, { userId: moderator.userId });
    expect(await errorCode(moderator.as.mutation(api.chat.remove, { messageId: message.messageId }))).toBe("NOT_FOUND");
    // Someone the creator blocked gets NOT_FOUND, not FORBIDDEN.
    const blocked = await signUp(t, "blocked_one");
    await creator.as.mutation(api.blocks.block, { userId: blocked.userId });
    expect(await errorCode(blocked.as.mutation(api.chat.remove, { messageId: message.messageId }))).toBe("NOT_FOUND");
    // A missing message.
    await t.run((ctx) => ctx.db.delete("live_stream_chat_messages", message.messageId));
    expect(await errorCode(creator.as.mutation(api.chat.remove, { messageId: message.messageId }))).toBe("NOT_FOUND");
  });

  test("the creator can remove after the broadcast ends", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const author = await signUp(t, "author_one");
    const message = await send(author.as, sessionId, "hi");
    await patchSession(t, sessionId, { status: "ended", endedAt: Date.now(), listed: false });
    await creator.as.mutation(api.chat.remove, { messageId: message.messageId });
    expect(await contents(author.as, sessionId)).toEqual([]);
  });
});

describe("fix round 1", () => {
  test("newline floods are collapsed and capped, the same on client and server", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    const sent = await send(viewer.as, sessionId, `a${"\n".repeat(400)}b\n\nc\nd\ne\nf\ng`);
    expect(sent.content).toBe("a\n\nb\n\nc d e f g");
    expect(sent.content.split("\n").length).toBeLessThanOrEqual(5);
  });

  test("invisible-only messages are refused", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    for (const blank of ["\u200B\u200C\u2060", "\u2800\u2800", "\u3164", " \u200E\u200F \u2063 "]) {
      expect(await errorCode(send(viewer.as, sessionId, blank))).toBe("VALIDATION");
    }
    const sent = await send(viewer.as, sessionId, "hi\u200B there \u2064👩\u200D💻");
    expect(sent.content).toBe("hi there 👩\u200D💻");
  });

  test("messages by suspended or deleted authors are left out", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    const suspended = await signUp(t, "suspended_one");
    const deleted = await signUp(t, "deleted_one");
    await send(suspended.as, sessionId, "from suspended");
    await send(deleted.as, sessionId, "from deleted");
    await send(viewer.as, sessionId, "from viewer");
    await t.run(async (ctx) => {
      await ctx.db.patch("users", suspended.userId, { status: "suspended" });
      await ctx.db.patch("users", deleted.userId, { status: "deleted" });
    });
    expect(await contents(viewer.as, sessionId)).toEqual(["from viewer"]);
    expect(await contents(t, sessionId)).toEqual(["from viewer"]);
  });

  test("an avatar that is no longer a public image has no URL in chat", async () => {
    vi.stubEnv("CONVEX_SITE_URL", "https://test-deployment.convex.site");
    vi.stubEnv("R2_BUCKET", "test-bucket");
    vi.stubEnv("R2_ENDPOINT", "https://test-account.r2.cloudflarestorage.com");
    vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
    try {
      const t = setup();
      const { sessionId } = await broadcast(t);
      const viewer = await signUp(t, "viewer_one");
      const assetId = await t.run(async (ctx) => {
        const id = await ctx.db.insert("media_assets", {
          ownerId: viewer.userId,
          kind: "image",
          status: "ready",
          r2Key: "images/avatar",
          contentType: "image/jpeg",
          size: 1000,
          createdAt: Date.now(),
        });
        const profile = await ctx.db.query("profiles").withIndex("by_user", (q) => q.eq("userId", viewer.userId)).unique();
        await ctx.db.patch("profiles", profile!._id, { avatarAssetId: id });
        return id;
      });
      const sent = await send(viewer.as, sessionId, "hi");
      expect(sent.avatarUrl).toBe(`https://test-deployment.convex.site/img/${assetId}`);
      // The same asset later attached to a post: its /img/ URL now needs a token, so chat shows none.
      await t.run(async (ctx) => {
        const postId = await ctx.db.insert("posts", {
          authorId: viewer.userId,
          type: "image",
          visibility: "followers",
          status: "published",
          createdAt: Date.now(),
        });
        await ctx.db.insert("post_media", { postId, assetId, order: 0 });
      });
      const view = await viewer.as.query(api.chat.listRecent, { sessionId });
      expect(view!.messages[0]!.avatarUrl).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

test("cleanChatContent", () => {
  expect(cleanChatContent("  a\tb  ")).toBe("a b");
  expect(cleanChatContent("a\r\nb\rc")).toBe("a\nb\nc");
  expect(cleanChatContent("‮evil⁦")).toBe("evil");
  // Emoji joiners and variation selectors stay.
  expect(cleanChatContent("👩‍💻 ❤️")).toBe("👩‍💻 ❤️");
});

describe("chat content rules", () => {
  test("blank lines collapse to one, whitespace around line breaks goes", () => {
    expect(cleanChatContent("a\n\n\n\nb")).toBe("a\n\nb");
    expect(cleanChatContent("a \n \n \n \n b")).toBe("a\n\nb");
  });
  test("at most 4 line breaks: the rest joins the last line with spaces", () => {
    expect(cleanChatContent("1\n2\n3\n4\n5")).toBe("1\n2\n3\n4\n5");
    expect(cleanChatContent("1\n2\n3\n4\n5\n6\n\n7")).toBe("1\n2\n3\n4\n5 6 7");
  });
  test("zero-width characters go, the emoji joiner stays", () => {
    expect(cleanChatContent("a\u200Bb\u200Cc\u200Ed\u200Fe\u2060f\u2064g\uFEFF")).toBe("abcdefg");
    expect(cleanChatContent("👨\u200D👩")).toBe("👨\u200D👩");
  });
  test("visible text: blank look-alikes don't count on their own", () => {
    expect(hasVisibleText("\u2800\u3164\u115F\u1160\uFFA0\u200D\uFE0F")).toBe(false);
    expect(hasVisibleText("\u2800a")).toBe(true);
    expect(hasVisibleText("😀")).toBe(true);
    expect(chatContentProblem("\u2800")).toBe("Write a message first.");
    expect(chatContentProblem("ok")).toBeNull();
  });
});

describe("chat content rules (round 2)", () => {
  test("U+2028 and U+2029 are line breaks too, so they can't get past the cap", () => {
    expect(cleanChatContent("a b c")).toBe("a\nb\nc");
    expect(cleanChatContent(`1${" ".repeat(50)}2 3 4 5 6`)).toBe("1\n\n2\n3\n4 5 6");
  });
  test("invisible format characters alone are not visible text", () => {
    for (const blank of ["­­", "؜", "\u{E0067}\u{E0062}\u{E007F}", "­⠀\u{E0020}"]) {
      expect(hasVisibleText(cleanChatContent(blank))).toBe(false);
      expect(chatContentProblem(cleanChatContent(blank))).toBe("Write a message first.");
    }
    // The England flag: a black flag plus tag characters. Still visible.
    const england = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";
    expect(cleanChatContent(england)).toBe(england);
    expect(hasVisibleText(england)).toBe(true);
    expect(hasVisibleText("co­op")).toBe(true);
  });
  test("a send of only format characters is refused", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    expect(await errorCode(send(viewer.as, sessionId, "­؜\u{E0041}"))).toBe("VALIDATION");
  });
});
