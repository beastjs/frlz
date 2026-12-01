// @vitest-environment node
// Live moderation (Task 19): moderators, timeouts, bans, chat settings, emergency end and
// the moderation log.
//
// Never reveal a block or a private session (Review Focus 2): a moderator who can't watch
// a broadcast gets NOT_FOUND, exactly like a missing one. Every moderation function checks
// the caller's part in the channel itself. Every action writes exactly one
// `moderation_logs` row. Fake timers drive timeout expiry. Emergency end's Mux calls go to
// a fake Mux API on a stubbed global fetch (the Node-runtime client runs in-process).
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ErrorData } from "../lib/errors";
import { INGEST_COOLDOWN_MS } from "../live/channel";
import { viewerPresence } from "../live/presence";
import { isListed } from "../live/status";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { MODERATORS_MAX } from "./rules";
import type { LogPerson } from "./types";

const T0 = Date.parse("2026-11-27T12:00:00.000Z");

type MuxCall = { method: string; path: string };

/** A fake Mux API for enable/disable only. */
function fakeMux() {
  const calls: MuxCall[] = [];
  const state = { failDisables: 0, onDisable: null as null | (() => Promise<void>) };
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname });
    if (url.hostname !== "api.mux.com") throw new Error(`unexpected host ${url.hostname}`);
    if (/\/disable$/.test(url.pathname) && state.failDisables > 0) {
      state.failDisables--;
      return new Response(JSON.stringify({ error: { type: "server_error" } }), { status: 500 });
    }
    if (/\/disable$/.test(url.pathname) && state.onDisable !== null) {
      const hook = state.onDisable;
      state.onDisable = null;
      await hook();
    }
    if (/\/(enable|disable)$/.test(url.pathname) && method === "PUT") return new Response(null, { status: 204 });
    return new Response(JSON.stringify({ error: { type: "not_found" } }), { status: 404 });
  };
  return { fetch, calls, state, paths: () => calls.map((c) => `${c.method} ${c.path}`) };
}

let mux: ReturnType<typeof fakeMux>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  mux = fakeMux();
  vi.stubGlobal("fetch", mux.fetch);
  vi.stubEnv("MUX_TOKEN_ID", "test-token-id");
  vi.stubEnv("MUX_TOKEN_SECRET", "test-token-secret");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/**
 * Under fake timers: move the clock by `ms`, then run every scheduled function now due
 * (not later ones). Callers add a few ms of slack: convex-test's clock ticks during calls.
 */
async function runDue(t: Test, ms: number) {
  let step = ms;
  await t.finishAllScheduledFunctions(() => {
    vi.advanceTimersByTime(step);
    step = 0;
  });
}

type SessionFields = Partial<Omit<Doc<"live_stream_sessions">, "_id" | "_creationTime">>;

/** A creator with a channel and one session (inserted directly: no Mux here). */
async function broadcast(t: Test, fields: SessionFields = {}, username = "creator_one") {
  const creator = await signUp(t, username);
  const { streamId, sessionId } = await t.run(async (ctx) => {
    const streamId = await ctx.db.insert("live_streams", {
      creatorId: creator.userId,
      muxLiveStreamId: `ls-${username}`,
      muxSignedPlaybackId: `pb-${username}-signed`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    const status = fields.status ?? "live";
    const visibility = fields.visibility ?? "public";
    const sessionId = await ctx.db.insert("live_stream_sessions", {
      streamId,
      creatorId: creator.userId,
      title: "Moderation test",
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
    return { streamId, sessionId };
  });
  return { creator, streamId, sessionId };
}

/** A broadcast with a moderator (B) and a viewer (C), the brief's three accounts. */
async function room(t: Test, fields: SessionFields = {}) {
  const b = await broadcast(t, fields);
  const moderator = await signUp(t, "mod_bee");
  const viewer = await signUp(t, "viewer_cee");
  await b.creator.as.mutation(api.live.addModerator, { userId: moderator.userId });
  return { ...b, moderator, viewer };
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

const logs = (t: Test) => t.run((ctx) => ctx.db.query("moderation_logs").collect());
const bans = (t: Test) => t.run((ctx) => ctx.db.query("live_stream_bans").collect());

describe("moderators", () => {
  test("only creator adds moderators", async () => {
    const t = setup();
    const { creator } = await broadcast(t);
    const moderator = await signUp(t, "mod_bee");
    const viewer = await signUp(t, "viewer_cee");
    const other = await signUp(t, "other_dee");
    const admin = await signUp(t, "admin_one", { role: "admin" });

    expect(await errorCode(t.mutation(api.live.addModerator, { userId: viewer.userId }))).toBe("UNAUTHENTICATED");
    await creator.as.mutation(api.live.addModerator, { userId: moderator.userId });
    // A moderator can't add more, nor can anyone else, for this channel.
    expect(await errorCode(moderator.as.mutation(api.live.addModerator, { userId: viewer.userId, creatorId: creator.userId }))).toBe("FORBIDDEN");
    expect(await errorCode(viewer.as.mutation(api.live.addModerator, { userId: other.userId, creatorId: creator.userId }))).toBe("FORBIDDEN");
    expect(await errorCode(moderator.as.mutation(api.live.removeModerator, { userId: moderator.userId, creatorId: creator.userId }))).toBe("FORBIDDEN");
    // Without creatorId, it's your own channel: B adds C as their own moderator.
    await moderator.as.mutation(api.live.addModerator, { userId: viewer.userId });
    // Admins act everywhere.
    await admin.as.mutation(api.live.addModerator, { userId: other.userId, creatorId: creator.userId });

    const list = await creator.as.query(api.moderation.listModerators, {});
    expect(list.map((entry) => entry.profile.username).sort()).toEqual(["mod_bee", "other_dee"]);
    // You can't add yourself; adding twice changes nothing.
    expect(await errorCode(creator.as.mutation(api.live.addModerator, { userId: creator.userId }))).toBe("VALIDATION");
    await creator.as.mutation(api.live.addModerator, { userId: moderator.userId });
    expect((await creator.as.query(api.moderation.listModerators, {})).length).toBe(2);

    await creator.as.mutation(api.live.removeModerator, { userId: other.userId });
    expect((await creator.as.query(api.moderation.listModerators, {})).map((entry) => entry.profile.username)).toEqual(["mod_bee"]);
    // Moderators see the list too; anyone else doesn't.
    expect((await moderator.as.query(api.moderation.listModerators, { creatorId: creator.userId })).length).toBe(1);
    expect(await errorCode(viewer.as.query(api.moderation.listModerators, { creatorId: creator.userId }))).toBe("FORBIDDEN");
  });

  test("adding a blocked user is NOT_FOUND", async () => {
    const t = setup();
    const { creator } = await broadcast(t);
    const blockedByCreator = await signUp(t, "blocked_one");
    const blockedCreator = await signUp(t, "blocker_two");
    const unnamed = await signUp(t, "no_name", { claim: false });
    await creator.as.mutation(api.blocks.block, { userId: blockedByCreator.userId });
    await blockedCreator.as.mutation(api.blocks.block, { userId: creator.userId });
    for (const userId of [blockedByCreator.userId, blockedCreator.userId, unnamed.userId]) {
      expect(await errorCode(creator.as.mutation(api.live.addModerator, { userId }))).toBe("NOT_FOUND");
    }
    const gone = await signUp(t, "gone_one");
    await t.run((ctx) => ctx.db.patch("users", gone.userId, { status: "deleted" }));
    expect(await errorCode(creator.as.mutation(api.live.addModerator, { userId: gone.userId }))).toBe("NOT_FOUND");
    expect(await creator.as.query(api.moderation.listModerators, {})).toEqual([]);
  });

  test("at most 50 moderators", async () => {
    const t = setup();
    const { creator } = await broadcast(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < MODERATORS_MAX; i++) {
        const userId = await ctx.db.insert("users", {
          tokenIdentifier: `firebase|bulk-${i}`,
          firebaseUid: `bulk-${i}`,
          role: "user",
          status: "active",
          verified: false,
          createdAt: 0,
        });
        await ctx.db.insert("live_stream_moderators", { creatorId: creator.userId, userId, createdAt: 0 });
      }
    });
    const one = await signUp(t, "one_more");
    expect(await errorCode(creator.as.mutation(api.live.addModerator, { userId: one.userId }))).toBe("VALIDATION");
  });

  test("a moderator's power is scoped to the creator's channel", async () => {
    const t = setup();
    const mine = await room(t);
    const theirs = await broadcast(t, {}, "creator_two");
    const message = await send(mine.viewer.as, theirs.sessionId, "elsewhere");
    expect(await errorCode(mine.moderator.as.mutation(api.chat.remove, { messageId: message.messageId }))).toBe("FORBIDDEN");
    expect(
      await errorCode(mine.moderator.as.mutation(api.moderation.timeout, { sessionId: theirs.sessionId, userId: mine.viewer.userId, seconds: 60 })),
    ).toBe("FORBIDDEN");
    expect(
      await errorCode(mine.moderator.as.mutation(api.moderation.banFromStream, { userId: mine.viewer.userId, creatorId: theirs.creator.userId })),
    ).toBe("FORBIDDEN");
    expect(await errorCode(mine.moderator.as.mutation(api.moderation.setChatMode, { sessionId: theirs.sessionId, mode: "disabled" }))).toBe(
      "FORBIDDEN",
    );
  });

  test("a moderator who can't watch gets NOT_FOUND, never why", async () => {
    const t = setup();
    const { creator, moderator, viewer, sessionId } = await room(t);
    const privateOne = await t.run(async (ctx) => {
      const session = (await ctx.db.get("live_stream_sessions", sessionId))!;
      const { _id, _creationTime, ...fields } = session;
      return await ctx.db.insert("live_stream_sessions", { ...fields, visibility: "private", listed: false, createdAt: Date.now() + 1 });
    });
    // A private session reads like a missing one, even to the channel's moderators.
    expect(await errorCode(moderator.as.mutation(api.moderation.setChatMode, { sessionId: privateOne, mode: "followers" }))).toBe("NOT_FOUND");
    expect(await errorCode(moderator.as.mutation(api.moderation.timeout, { sessionId: privateOne, userId: viewer.userId, seconds: 60 }))).toBe(
      "NOT_FOUND",
    );
    // Blocked by the creator: no longer a moderator, and the session is hidden.
    await creator.as.mutation(api.blocks.block, { userId: moderator.userId });
    expect(await errorCode(moderator.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 60 }))).toBe("NOT_FOUND");
    expect(await errorCode(moderator.as.mutation(api.moderation.banFromStream, { userId: viewer.userId, creatorId: creator.userId }))).toBe(
      "FORBIDDEN",
    );
    expect(await bans(t)).toEqual([]);
  });
});

describe("chat moderation", () => {
  test("moderator can delete messages, viewer cannot", async () => {
    const t = setup();
    const { creator, moderator, viewer, sessionId } = await room(t);
    const other = await signUp(t, "other_dee");
    const first = await send(viewer.as, sessionId, "first");
    const second = await send(viewer.as, sessionId, "second");
    // A viewer can't remove someone else's message (their own is the author's to delete).
    expect(await errorCode(other.as.mutation(api.chat.remove, { messageId: first.messageId }))).toBe("FORBIDDEN");
    await moderator.as.mutation(api.chat.remove, { messageId: first.messageId });
    expect(await contents(other.as, sessionId)).toEqual(["second"]);
    await creator.as.mutation(api.chat.remove, { messageId: second.messageId });
    expect(await contents(other.as, sessionId)).toEqual([]);
  });

  test("chat.remove writes a log row", async () => {
    const t = setup();
    const { creator, moderator, viewer, sessionId } = await room(t);
    const message = await send(viewer.as, sessionId, "spam");
    const before = (await logs(t)).length;
    await moderator.as.mutation(api.chat.remove, { messageId: message.messageId });
    const after = await logs(t);
    expect(after.length).toBe(before + 1);
    expect(after.at(-1)).toMatchObject({
      moderatorId: moderator.userId,
      targetUserId: viewer.userId,
      targetType: "chat_message",
      targetId: message.messageId,
      creatorId: creator.userId,
      action: "remove_chat_message",
    });
    // Removing it again is a no-op and logs nothing.
    await creator.as.mutation(api.chat.remove, { messageId: message.messageId });
    expect((await logs(t)).length).toBe(before + 1);
  });

  test("chat.remove: the creator and moderators can't remove the creator's, an admin's or (as a moderator) another moderator's message", async () => {
    const t = setup();
    const { creator, moderator, sessionId } = await room(t);
    const second = await signUp(t, "mod_two");
    await creator.as.mutation(api.live.addModerator, { userId: second.userId });
    const admin = await signUp(t, "admin_one", { role: "admin" });
    const byCreator = await send(creator.as, sessionId, "from the creator");
    const byAdmin = await send(admin.as, sessionId, "from an admin");
    const byModerator = await send(moderator.as, sessionId, "from a moderator");
    const bySecond = await send(second.as, sessionId, "from another moderator");
    expect(await errorCode(moderator.as.mutation(api.chat.remove, { messageId: byCreator.messageId }))).toBe("FORBIDDEN");
    expect(await errorCode(moderator.as.mutation(api.chat.remove, { messageId: byAdmin.messageId }))).toBe("FORBIDDEN");
    expect(await errorCode(moderator.as.mutation(api.chat.remove, { messageId: bySecond.messageId }))).toBe("FORBIDDEN");
    expect(await errorCode(creator.as.mutation(api.chat.remove, { messageId: byAdmin.messageId }))).toBe("FORBIDDEN");
    // The creator and admins may act on a moderator.
    await creator.as.mutation(api.chat.remove, { messageId: bySecond.messageId });
    await admin.as.mutation(api.chat.remove, { messageId: byModerator.messageId });
    expect(await contents(t, sessionId)).toEqual(["from the creator", "from an admin"]);
    // Admins may remove any message, the creator's and another admin's included.
    const otherAdmin = await signUp(t, "admin_two", { role: "admin" });
    await otherAdmin.as.mutation(api.chat.remove, { messageId: byAdmin.messageId });
    await admin.as.mutation(api.chat.remove, { messageId: byCreator.messageId });
    expect(await contents(t, sessionId)).toEqual([]);
  });

  test("an author deletes their own message, with no log row", async () => {
    const t = setup();
    const { creator, moderator, viewer, sessionId } = await room(t);
    const other = await signUp(t, "other_dee");
    const mine = await send(viewer.as, sessionId, "oops");
    const theirs = await send(other.as, sessionId, "not yours");
    const byCreator = await send(creator.as, sessionId, "creator typo");
    const byModerator = await send(moderator.as, sessionId, "mod typo");
    const before = (await logs(t)).length;
    await viewer.as.mutation(api.chat.remove, { messageId: mine.messageId });
    await creator.as.mutation(api.chat.remove, { messageId: byCreator.messageId });
    await moderator.as.mutation(api.chat.remove, { messageId: byModerator.messageId });
    // Deleting again is a no-op; someone else's message is still FORBIDDEN to a viewer.
    await viewer.as.mutation(api.chat.remove, { messageId: mine.messageId });
    expect(await errorCode(viewer.as.mutation(api.chat.remove, { messageId: theirs.messageId }))).toBe("FORBIDDEN");
    expect(await contents(t, sessionId)).toEqual(["not yours"]);
    expect((await logs(t)).length).toBe(before);
    const row = await t.run((ctx) => ctx.db.get("live_stream_chat_messages", mine.messageId));
    expect(row?.deletedBy).toBe(viewer.userId);
    // Your own message is removable in your view; others' aren't unless you moderate.
    await send(viewer.as, sessionId, "again");
    const view = (await viewer.as.query(api.chat.listRecent, { sessionId }))!;
    expect(view.messages.map((m) => [m.content, m.removable])).toEqual([
      ["not yours", false],
      ["again", true],
    ]);
  });

  test("listRecent says who moderates, and who you may act on", async () => {
    const t = setup();
    const { creator, moderator, viewer, sessionId } = await room(t);
    await send(viewer.as, sessionId, "from cee");
    await send(moderator.as, sessionId, "from bee");
    await send(creator.as, sessionId, "from the creator");

    const asViewer = (await viewer.as.query(api.chat.listRecent, { sessionId }))!;
    expect(asViewer).toMatchObject({ isModerator: false, canModerate: false, timedOutUntil: null });
    expect(asViewer.messages.map((m) => [m.username, m.authorIsModerator, m.moderatable, m.removable])).toEqual([
      ["viewer_cee", false, false, true],
      ["mod_bee", true, false, false],
      ["creator_one", false, false, false],
    ]);
    const asModerator = (await moderator.as.query(api.chat.listRecent, { sessionId }))!;
    expect(asModerator).toMatchObject({ isModerator: true, canModerate: true, role: "moderator" });
    expect(asModerator.messages.map((m) => [m.moderatable, m.removable])).toEqual([
      [true, true],
      [false, true],
      [false, false],
    ]);
    const asCreator = (await creator.as.query(api.chat.listRecent, { sessionId }))!;
    expect(asCreator).toMatchObject({ isModerator: false, canModerate: true });
    expect(asCreator.messages.map((m) => [m.moderatable, m.removable])).toEqual([
      [true, true],
      [true, true],
      [false, true],
    ]);
    // An admin may remove anything, but not time out or ban the creator.
    const admin = await signUp(t, "admin_one", { role: "admin" });
    const asAdmin = (await admin.as.query(api.chat.listRecent, { sessionId }))!;
    expect(asAdmin.messages.map((m) => [m.moderatable, m.removable])).toEqual([
      [true, true],
      [true, true],
      [false, true],
    ]);
    // Signed out sees the badge, nothing else.
    const signedOut = (await t.query(api.chat.listRecent, { sessionId }))!;
    expect(signedOut.messages.map((m) => [m.authorIsModerator, m.moderatable, m.removable])).toEqual([
      [false, false, false],
      [true, false, false],
      [false, false, false],
    ]);
  });
});

describe("timeouts", () => {
  test("timeout blocks chat until expiry", async () => {
    const t = setup();
    const { moderator, viewer, sessionId } = await room(t);
    await send(viewer.as, sessionId, "hello");
    const { expiresAt } = await moderator.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 300 });
    expect(expiresAt - T0).toBeGreaterThanOrEqual(300_000);
    expect(expiresAt - T0).toBeLessThan(300_000 + 1000);

    const refused = await errorData(send(viewer.as, sessionId, "let me back"));
    expect(refused).toMatchObject({ code: "BANNED", message: "You're timed out" });
    expect(refused.retryAfter).toBeGreaterThan(299_000);
    expect(refused.retryAfter).toBeLessThanOrEqual(300_000);
    // The viewer still reads along and sees their own countdown; nobody else sees it.
    const own = (await viewer.as.query(api.chat.listRecent, { sessionId }))!;
    expect(own.timedOutUntil).toBe(expiresAt);
    expect(own.messages.map((m) => m.content)).toEqual(["hello"]);
    expect((await moderator.as.query(api.chat.listRecent, { sessionId }))!.timedOutUntil).toBeNull();

    vi.setSystemTime(expiresAt - 1000);
    expect(await errorCode(send(viewer.as, sessionId, "almost"))).toBe("BANNED");
    vi.setSystemTime(expiresAt + 10);
    await send(viewer.as, sessionId, "back");
  });

  test("timeout does not deny playback", async () => {
    const t = setup();
    const { moderator, viewer, sessionId } = await room(t);
    await moderator.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 60 });
    expect(await viewer.as.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "granted" });
    expect(await viewer.as.query(api.chat.listRecent, { sessionId })).not.toBeNull();
    expect(await viewer.as.query(api.reactions.liveTotals, { sessionId })).not.toBeNull();
    // Presence still takes their heartbeat.
    await viewer.as.mutation(api.live.heartbeat, { sessionId, sessionToken: "a".repeat(32) });
  });

  test("timeout row removed at expiry", async () => {
    const t = setup();
    const { moderator, viewer, sessionId } = await room(t);
    await moderator.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 60 });
    expect((await bans(t)).map((row) => row.kind)).toEqual(["timeout"]);
    await runDue(t, 59_000);
    expect((await bans(t)).length).toBe(1);
    await runDue(t, 2_000);
    expect(await bans(t)).toEqual([]);
    expect((await viewer.as.query(api.chat.listRecent, { sessionId }))!.timedOutUntil).toBeNull();
    await send(viewer.as, sessionId, "free");
  });

  test("a new timeout replaces the old one", async () => {
    const t = setup();
    const { creator, moderator, viewer, sessionId } = await room(t);
    await moderator.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 600 });
    const { expiresAt } = await creator.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 60 });
    const rows = await bans(t);
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ kind: "timeout", sessionId, expiresAt });
    // The first timeout's job finds nothing to do later; the second's lifts it.
    await runDue(t, 61_000);
    expect(await bans(t)).toEqual([]);
    await runDue(t, 600_000);
    expect(await bans(t)).toEqual([]);
  });

  test("timed-out user's reactions refused", async () => {
    const t = setup();
    const { moderator, viewer, sessionId } = await room(t);
    await viewer.as.mutation(api.reactions.sendLive, { sessionId, reaction: "love" });
    await moderator.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 60 });
    const refused = await errorData(viewer.as.mutation(api.reactions.sendLive, { sessionId, reaction: "fire" }));
    expect(refused).toMatchObject({ code: "BANNED", message: "You're timed out" });
    expect(refused.retryAfter).toBeGreaterThan(0);
    expect(await viewer.as.query(api.reactions.liveTotals, { sessionId })).toEqual({ love: 1, fire: 0, clap: 0 });
  });

  test("a timeout is for one broadcast only", async () => {
    const t = setup();
    const { creator, moderator, viewer, sessionId } = await room(t);
    await moderator.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 600 });
    await t.run((ctx) => ctx.db.patch("live_stream_sessions", sessionId, { status: "ended", endedAt: Date.now(), listed: false }));
    const next = await t.run(async (ctx) => {
      const session = (await ctx.db.get("live_stream_sessions", sessionId))!;
      return await ctx.db.insert("live_stream_sessions", {
        streamId: session.streamId,
        creatorId: creator.userId,
        title: "Next",
        status: "live",
        visibility: "public",
        listed: true,
        chatMode: "open",
        slowModeSeconds: 0,
        viewerCount: 0,
        peakViewerCount: 0,
        startedAt: Date.now(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });
    await send(viewer.as, next, "a fresh start");
  });

  test("clearTimeout lifts it early", async () => {
    const t = setup();
    const { moderator, viewer, sessionId } = await room(t);
    await moderator.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 600 });
    await moderator.as.mutation(api.moderation.clearTimeout, { sessionId, userId: viewer.userId });
    expect(await bans(t)).toEqual([]);
    await send(viewer.as, sessionId, "thanks");
  });

  test("only 1, 5 or 10 minutes, and not once the broadcast has ended", async () => {
    const t = setup();
    const { moderator, viewer, sessionId } = await room(t);
    for (const seconds of [0, 30, 61, 3600]) {
      expect(await errorCode(moderator.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds }))).toBe("VALIDATION");
    }
    await t.run((ctx) => ctx.db.patch("live_stream_sessions", sessionId, { status: "ended", endedAt: Date.now(), listed: false }));
    expect(await errorCode(moderator.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 60 }))).toBe("VALIDATION");
    expect(await bans(t)).toEqual([]);
  });
});

describe("bans", () => {
  test("ban denies playback and chat", async () => {
    const t = setup();
    const { creator, moderator, viewer, sessionId } = await room(t);
    await send(viewer.as, sessionId, "before");
    await moderator.as.mutation(api.moderation.banFromStream, { userId: viewer.userId, creatorId: creator.userId, reason: "  spam  " });
    expect(await bans(t)).toMatchObject([{ kind: "ban", userId: viewer.userId, creatorId: creator.userId, reason: "spam" }]);
    expect((await bans(t))[0]!.sessionId).toBeUndefined();
    expect((await bans(t))[0]!.expiresAt).toBeUndefined();

    expect(await viewer.as.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "denied", reason: "banned" });
    expect(await errorCode(viewer.as.action(api.live.getPlaybackToken, { sessionId }))).toBe("BANNED");
    expect(await errorCode(send(viewer.as, sessionId, "after"))).toBe("BANNED");
    expect(await viewer.as.query(api.chat.listRecent, { sessionId })).toBeNull();
    expect(await errorCode(viewer.as.mutation(api.reactions.sendLive, { sessionId, reaction: "love" }))).toBe("BANNED");
    expect(await errorCode(viewer.as.mutation(api.live.heartbeat, { sessionId, sessionToken: "b".repeat(32) }))).toBe("BANNED");

    // The banned list shows it to the creator and moderators.
    const listed = await creator.as.query(api.moderation.listBans, { paginationOpts: { numItems: 10, cursor: null } });
    expect(listed.page.map((entry) => [entry.profile.username, entry.reason])).toEqual([["viewer_cee", "spam"]]);
    expect((await moderator.as.query(api.moderation.listBans, { creatorId: creator.userId, paginationOpts: { numItems: 10, cursor: null } })).page.length).toBe(1);
    expect(
      await errorCode(viewer.as.query(api.moderation.listBans, { creatorId: creator.userId, paginationOpts: { numItems: 10, cursor: null } })),
    ).toBe("FORBIDDEN");

    await moderator.as.mutation(api.moderation.unban, { userId: viewer.userId, creatorId: creator.userId });
    expect(await bans(t)).toEqual([]);
    expect(await viewer.as.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "granted" });
    await send(viewer.as, sessionId, "after");
  });

  test("legacy ban rows without kind still deny", async () => {
    const t = setup();
    const { creator, viewer, sessionId } = await room(t);
    await t.run((ctx) => ctx.db.insert("live_stream_bans", { creatorId: creator.userId, userId: viewer.userId, createdAt: Date.now() }));
    expect(await viewer.as.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "denied", reason: "banned" });
    expect(await errorCode(send(viewer.as, sessionId, "hi"))).toBe("BANNED");
    // The backfill gives it `kind: "ban"`: then it is on the banned list, and unban lifts it.
    const page = { paginationOpts: { numItems: 10, cursor: null } };
    expect((await creator.as.query(api.moderation.listBans, page)).page).toEqual([]);
    expect(await t.mutation(internal.moderation.backfillBanKinds, { cursor: null })).toEqual({ patched: 1 });
    expect((await bans(t)).map((row) => row.kind)).toEqual(["ban"]);
    const listed = await creator.as.query(api.moderation.listBans, page);
    expect(listed.page.map((entry) => entry.profile.username)).toEqual(["viewer_cee"]);
    await creator.as.mutation(api.moderation.unban, { userId: viewer.userId });
    expect(await viewer.as.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "granted" });
  });

  test("a legacy session-scoped row doesn't count as a channel ban", async () => {
    const t = setup();
    const { creator, viewer, sessionId } = await room(t);
    await t.run((ctx) =>
      ctx.db.insert("live_stream_bans", { creatorId: creator.userId, userId: viewer.userId, sessionId, createdAt: Date.now() }),
    );
    const before = (await logs(t)).length;
    await creator.as.mutation(api.moderation.banFromStream, { userId: viewer.userId });
    expect((await bans(t)).filter((row) => row.kind === "ban" && row.sessionId === undefined).length).toBe(1);
    expect((await logs(t)).length).toBe(before + 1);
  });

  test("a ban takes the viewer out of the count at once", async () => {
    const t = setup();
    const { creator, viewer, sessionId } = await room(t);
    const other = await signUp(t, "other_dee");
    await viewer.as.mutation(api.live.heartbeat, { sessionId, sessionToken: "c".repeat(32) });
    await viewer.as.mutation(api.live.heartbeat, { sessionId, sessionToken: "d".repeat(32) });
    await other.as.mutation(api.live.heartbeat, { sessionId, sessionToken: "e".repeat(32) });
    const size = () => t.run((ctx) => viewerPresence.roomSize(ctx, sessionId));
    const online = () => t.run(async (ctx) => (await viewerPresence.count(ctx, sessionId)).count);
    expect(await online()).toBe(2);
    await creator.as.mutation(api.moderation.banFromStream, { userId: viewer.userId });
    expect(await online()).toBe(1);
    expect(await size()).toBe(1);
  });

  test("banning a moderator takes their role; banning twice changes nothing", async () => {
    const t = setup();
    const { creator, moderator } = await room(t);
    await creator.as.mutation(api.moderation.banFromStream, { userId: moderator.userId });
    expect(await creator.as.query(api.moderation.listModerators, {})).toEqual([]);
    const before = (await logs(t)).length;
    await creator.as.mutation(api.moderation.banFromStream, { userId: moderator.userId });
    expect((await bans(t)).length).toBe(1);
    expect((await logs(t)).length).toBe(before);
    // A banned account can't be made a moderator until it is unbanned.
    expect(await errorCode(creator.as.mutation(api.live.addModerator, { userId: moderator.userId }))).toBe("VALIDATION");
  });

  test("moderator cannot act on creator, admin, self, or another moderator", async () => {
    const t = setup();
    const { creator, moderator, viewer, sessionId } = await room(t);
    const second = await signUp(t, "mod_two");
    await creator.as.mutation(api.live.addModerator, { userId: second.userId });
    const admin = await signUp(t, "admin_one", { role: "admin" });
    // One answer for every refused target, so nobody learns who is an admin.
    for (const userId of [creator.userId, admin.userId, moderator.userId, second.userId]) {
      for (const call of [
        () => moderator.as.mutation(api.moderation.timeout, { sessionId, userId, seconds: 60 }),
        () => moderator.as.mutation(api.moderation.clearTimeout, { sessionId, userId }),
        () => moderator.as.mutation(api.moderation.banFromStream, { userId, creatorId: creator.userId }),
        () => moderator.as.mutation(api.moderation.unban, { userId, creatorId: creator.userId }),
      ]) {
        expect(await errorData(call())).toEqual({ code: "FORBIDDEN", message: "You can't moderate this account." });
      }
    }
    // The creator can't target themselves or an admin either, but can act on a moderator.
    expect(await errorCode(creator.as.mutation(api.moderation.timeout, { sessionId, userId: creator.userId, seconds: 60 }))).toBe("FORBIDDEN");
    expect(await errorCode(creator.as.mutation(api.moderation.banFromStream, { userId: admin.userId }))).toBe("FORBIDDEN");
    await creator.as.mutation(api.moderation.timeout, { sessionId, userId: second.userId, seconds: 60 });
    // Admins act everywhere.
    await admin.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 60 });
    // A missing account is NOT_FOUND.
    const gone = await signUp(t, "gone_one");
    await t.run((ctx) => ctx.db.patch("users", gone.userId, { status: "deleted" }));
    expect(await errorCode(moderator.as.mutation(api.moderation.timeout, { sessionId, userId: gone.userId, seconds: 60 }))).toBe("NOT_FOUND");
    // Only the two allowed timeouts were written.
    expect((await bans(t)).map((row) => row.userId).sort()).toEqual([second.userId, viewer.userId].sort());
  });
});

describe("chat settings", () => {
  test("setChatMode and setSlowMode change the chat; followers-only refuses a stranger", async () => {
    const t = setup();
    const { creator, moderator, viewer, sessionId } = await room(t);
    await moderator.as.mutation(api.moderation.setChatMode, { sessionId, mode: "followers" });
    expect(await errorData(send(viewer.as, sessionId, "hi"))).toMatchObject({ code: "FORBIDDEN", message: "Only followers can chat" });
    await viewer.as.mutation(api.follows.follow, { userId: creator.userId });
    await send(viewer.as, sessionId, "hi");

    await creator.as.mutation(api.moderation.setSlowMode, { sessionId, seconds: 10 });
    expect(await errorData(send(viewer.as, sessionId, "again"))).toMatchObject({ code: "RATE_LIMITED", message: "Slow mode is on" });
    const view = (await viewer.as.query(api.chat.listRecent, { sessionId }))!;
    expect(view).toMatchObject({ mode: "followers", slowModeSeconds: 10 });

    for (const seconds of [1, 15, 120, -5]) {
      expect(await errorCode(creator.as.mutation(api.moderation.setSlowMode, { sessionId, seconds }))).toBe("VALIDATION");
    }
    expect(await errorCode(viewer.as.mutation(api.moderation.setSlowMode, { sessionId, seconds: 0 }))).toBe("FORBIDDEN");
    expect(await errorCode(viewer.as.mutation(api.moderation.setChatMode, { sessionId, mode: "open" }))).toBe("FORBIDDEN");
  });

  test("setChatMode refused on a final session", async () => {
    const t = setup();
    for (const status of ["ended", "failed"] as const) {
      const { creator, sessionId } = await broadcast(t, { status, endedAt: Date.now() }, `creator_${status}`);
      expect(await errorCode(creator.as.mutation(api.moderation.setChatMode, { sessionId, mode: "disabled" }))).toBe("VALIDATION");
      expect(await errorCode(creator.as.mutation(api.moderation.setSlowMode, { sessionId, seconds: 10 }))).toBe("VALIDATION");
    }
    expect(await logs(t)).toEqual([]);
  });
});

describe("emergency end", () => {
  test("emergencyEnd is admin-only, disables ingest, schedules no re-enable, logs the reason", async () => {
    const t = setup();
    const { creator, moderator, viewer, sessionId, streamId } = await room(t);
    const staffModerator = await signUp(t, "staff_mod", { role: "moderator" });
    const admin = await signUp(t, "admin_one", { role: "admin" });
    for (const as of [creator.as, moderator.as, viewer.as, staffModerator.as]) {
      expect(await errorCode(as.mutation(api.moderation.emergencyEnd, { sessionId, reason: "Unsafe content" }))).toBe("FORBIDDEN");
    }
    expect(await errorCode(admin.as.mutation(api.moderation.emergencyEnd, { sessionId, reason: "   " }))).toBe("VALIDATION");
    expect(mux.calls).toEqual([]);

    await admin.as.mutation(api.moderation.emergencyEnd, { sessionId, reason: "  Unsafe content  " });
    // It ends at once, for everyone.
    const session = await t.run((ctx) => ctx.db.get("live_stream_sessions", sessionId));
    expect(session).toMatchObject({ status: "ended", listed: false, viewerCount: 0 });
    expect(await viewer.as.query(api.live.getForViewer, { sessionId })).toMatchObject({ phase: "replay_unavailable" });

    // Ingest is disabled at Mux by the scheduled job, and never turned back on by itself.
    await runDue(t, 10);
    expect(mux.paths()).toEqual(["PUT /video/v1/live-streams/ls-creator_one/disable"]);
    await runDue(t, INGEST_COOLDOWN_MS * 4);
    expect(mux.paths()).toEqual(["PUT /video/v1/live-streams/ls-creator_one/disable"]);
    const stream = await t.run((ctx) => ctx.db.get("live_streams", streamId));
    expect(stream).toMatchObject({ ingestHeld: true });
    expect(stream?.ingestDisabledAt).toBeGreaterThanOrEqual(T0);
    expect(await creator.as.query(api.live.getBroadcastConfig, {})).toMatchObject({ ingestPaused: true, ingestHeld: true, reopensAt: null });

    // The reason is logged, once.
    const rows = (await logs(t)).filter((row) => row.action === "emergency_end");
    expect(rows).toMatchObject([
      {
        moderatorId: admin.userId,
        targetUserId: creator.userId,
        targetType: "live_session",
        targetId: sessionId,
        creatorId: creator.userId,
        reason: "Unsafe content",
      },
    ]);
    // Ending again does nothing more.
    await admin.as.mutation(api.moderation.emergencyEnd, { sessionId, reason: "Again" });
    expect((await logs(t)).filter((row) => row.action === "emergency_end").length).toBe(1);

    // The creator re-enables by preparing a new broadcast.
    await creator.as.mutation(api.live.prepareSession, { title: "Back again", visibility: "public" });
    await runDue(t, 10);
    expect(mux.paths().at(-1)).toBe("PUT /video/v1/live-streams/ls-creator_one/enable");
    const reopened = await t.run((ctx) => ctx.db.get("live_streams", streamId));
    expect(reopened?.ingestDisabledAt).toBeUndefined();
    expect(reopened?.ingestHeld).toBeUndefined();
  });

  test("an endSession racing an emergency end keeps the hold", async () => {
    const t = setup();
    const { creator, sessionId, streamId } = await broadcast(t);
    const admin = await signUp(t, "admin_one", { role: "admin" });
    await admin.as.mutation(api.moderation.emergencyEnd, { sessionId, reason: "Unsafe" });
    const held = await t.run((ctx) => ctx.db.get("live_streams", streamId));
    // The creator's End lands after: its pause must not replace the hold.
    await creator.as.mutation(internal.live.channel.pauseIngest, { sessionId });
    const after = await t.run((ctx) => ctx.db.get("live_streams", streamId));
    expect(after).toMatchObject({ ingestHeld: true, ingestDisabledAt: held!.ingestDisabledAt });
    const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(scheduled.some((job) => job.name.includes("reenableIngest"))).toBe(false);
  });

  test("a hold lifted while Mux disables is turned back on", async () => {
    const t = setup();
    const { creator, sessionId, streamId } = await broadcast(t);
    const admin = await signUp(t, "admin_one", { role: "admin" });
    // While the disable call is in flight, the creator prepares a broadcast and its re-enable completes.
    mux.state.onDisable = async () => {
      await t.run((ctx) => ctx.db.patch("live_streams", streamId, { ingestDisabledAt: undefined, ingestHeld: undefined }));
    };
    await admin.as.mutation(api.moderation.emergencyEnd, { sessionId, reason: "Unsafe" });
    await runDue(t, 10);
    expect(mux.paths()).toEqual([
      "PUT /video/v1/live-streams/ls-creator_one/disable",
      "PUT /video/v1/live-streams/ls-creator_one/enable",
    ]);
    void creator;
  });

  test("a newer pause during the hold's disable keeps Mux disabled", async () => {
    const t = setup();
    const { sessionId, streamId } = await broadcast(t);
    const admin = await signUp(t, "admin_one", { role: "admin" });
    // While the disable is in flight, a newer pause replaces the hold (its own re-enable will reopen).
    mux.state.onDisable = async () => {
      await t.run((ctx) => ctx.db.patch("live_streams", streamId, { ingestDisabledAt: Date.now() + 1, ingestHeld: undefined }));
    };
    await admin.as.mutation(api.moderation.emergencyEnd, { sessionId, reason: "Unsafe" });
    await runDue(t, 10);
    expect(mux.paths()).toEqual(["PUT /video/v1/live-streams/ls-creator_one/disable"]);
  });

  test("preparing during a hold and ending at once pauses as usual", async () => {
    const t = setup();
    const { creator, sessionId, streamId } = await broadcast(t);
    const admin = await signUp(t, "admin_one", { role: "admin" });
    await admin.as.mutation(api.moderation.emergencyEnd, { sessionId, reason: "Unsafe" });
    const held = (await t.run((ctx) => ctx.db.get("live_streams", streamId)))!;
    // The creator prepares (its re-enable is scheduled but hasn't run), goes live and ends.
    const { sessionId: next } = await creator.as.mutation(api.live.prepareSession, { title: "Again", visibility: "public" });
    vi.advanceTimersByTime(5);
    await t.run((ctx) => ctx.db.patch("live_stream_sessions", next, { status: "live", startedAt: Date.now() }));
    await creator.as.action(api.live.endSession, { sessionId: next });
    const paused = (await t.run((ctx) => ctx.db.get("live_streams", streamId)))!;
    expect(paused.ingestHeld).toBeUndefined();
    expect(paused.ingestDisabledAt).toBeGreaterThan(held.ingestDisabledAt!);
    const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(
      scheduled.some((job) => job.name.includes("reenableIngest") && (job.args[0] as { disabledAt: number }).disabledAt === paused.ingestDisabledAt),
    ).toBe(true);
    // The pause's own re-enable reopens the channel after the cool-down.
    await runDue(t, INGEST_COOLDOWN_MS + 1000);
    expect(mux.paths().at(-1)).toBe("PUT /video/v1/live-streams/ls-creator_one/enable");
    expect((await t.run((ctx) => ctx.db.get("live_streams", streamId)))?.ingestDisabledAt).toBeUndefined();
  });

  test("a failed disable is retried", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const admin = await signUp(t, "admin_one", { role: "admin" });
    mux.state.failDisables = 1;
    await admin.as.mutation(api.moderation.emergencyEnd, { sessionId, reason: "Unsafe" });
    await runDue(t, 10);
    await runDue(t, 31_000);
    const disables = mux.paths().filter((path) => path.endsWith("/disable"));
    expect(disables.length).toBe(2);
  });
});

describe("moderation log", () => {
  test("every action writes a log row", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const moderator = await signUp(t, "mod_bee");
    const viewer = await signUp(t, "viewer_cee");
    const admin = await signUp(t, "admin_one", { role: "admin" });
    const message = await send(viewer.as, sessionId, "spam");

    const steps: [string, () => Promise<unknown>][] = [
      ["add_moderator", () => creator.as.mutation(api.live.addModerator, { userId: moderator.userId })],
      ["remove_chat_message", () => moderator.as.mutation(api.chat.remove, { messageId: message.messageId })],
      ["timeout", () => moderator.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 60 })],
      ["clear_timeout", () => moderator.as.mutation(api.moderation.clearTimeout, { sessionId, userId: viewer.userId })],
      ["ban", () => moderator.as.mutation(api.moderation.banFromStream, { userId: viewer.userId, creatorId: creator.userId })],
      ["unban", () => moderator.as.mutation(api.moderation.unban, { userId: viewer.userId, creatorId: creator.userId })],
      ["set_chat_mode", () => moderator.as.mutation(api.moderation.setChatMode, { sessionId, mode: "followers" })],
      ["set_slow_mode", () => moderator.as.mutation(api.moderation.setSlowMode, { sessionId, seconds: 30 })],
      ["remove_moderator", () => creator.as.mutation(api.live.removeModerator, { userId: moderator.userId })],
      ["emergency_end", () => admin.as.mutation(api.moderation.emergencyEnd, { sessionId, reason: "Unsafe" })],
    ];
    for (const [action, run] of steps) {
      const before = (await logs(t)).length;
      await run();
      const after = await logs(t);
      expect(after.length, action).toBe(before + 1);
      expect(after.at(-1)!.action).toBe(action);
      expect(after.at(-1)!.creatorId).toBe(creator.userId);
    }
    const rows = await logs(t);
    expect(rows.find((row) => row.action === "timeout")).toMatchObject({ detail: { seconds: 60 }, targetUserId: viewer.userId, targetId: sessionId });
    expect(rows.find((row) => row.action === "set_chat_mode")).toMatchObject({ detail: { chatMode: "followers" } });
    expect(rows.find((row) => row.action === "set_slow_mode")).toMatchObject({ detail: { seconds: 30 } });

    // No-ops write nothing: the same mode again, unbanning someone not banned, a
    // timeout that isn't there, removing someone who isn't a moderator.
    const count = rows.length;
    const fresh = await broadcast(t, {}, "creator_two");
    await fresh.creator.as.mutation(api.moderation.setChatMode, { sessionId: fresh.sessionId, mode: "open" });
    await fresh.creator.as.mutation(api.moderation.setSlowMode, { sessionId: fresh.sessionId, seconds: 0 });
    await fresh.creator.as.mutation(api.moderation.unban, { userId: viewer.userId });
    await fresh.creator.as.mutation(api.moderation.clearTimeout, { sessionId: fresh.sessionId, userId: viewer.userId });
    await fresh.creator.as.mutation(api.live.removeModerator, { userId: viewer.userId });
    expect((await logs(t)).length).toBe(count);
    // And refusals write nothing.
    expect(await errorCode(viewer.as.mutation(api.moderation.setChatMode, { sessionId: fresh.sessionId, mode: "disabled" }))).toBe("FORBIDDEN");
    expect((await logs(t)).length).toBe(count);
  });

  test("listLog creator-only", async () => {
    const t = setup();
    const { creator, moderator, viewer, sessionId } = await room(t);
    const admin = await signUp(t, "admin_one", { role: "admin" });
    await moderator.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 300 });
    await creator.as.mutation(api.moderation.setSlowMode, { sessionId, seconds: 10 });
    const page = { numItems: 10, cursor: null };

    const own = await creator.as.query(api.moderation.listLog, { paginationOpts: page });
    // Newest first, with names.
    const who = (person: LogPerson | null) => (person === null ? null : "staff" in person ? "staff" : person.username);
    expect(own.page.map((entry) => [entry.action, who(entry.moderator), who(entry.target)])).toEqual([
      ["set_slow_mode", "creator_one", null],
      ["timeout", "mod_bee", "viewer_cee"],
      ["add_moderator", "creator_one", "mod_bee"],
    ]);
    expect(own.page[1]).toMatchObject({ detail: { seconds: 300 } });
    expect(await errorCode(moderator.as.query(api.moderation.listLog, { creatorId: creator.userId, paginationOpts: page }))).toBe("FORBIDDEN");
    expect(await errorCode(viewer.as.query(api.moderation.listLog, { creatorId: creator.userId, paginationOpts: page }))).toBe("FORBIDDEN");
    expect(await errorCode(t.query(api.moderation.listLog, { paginationOpts: page }))).toBe("UNAUTHENTICATED");
    // Without creatorId it is your own (empty) channel log.
    expect((await moderator.as.query(api.moderation.listLog, { paginationOpts: page })).page).toEqual([]);
    expect((await admin.as.query(api.moderation.listLog, { creatorId: creator.userId, paginationOpts: page })).page.length).toBe(3);
  });

  test("staff anonymity is fixed when the action is logged", async () => {
    const t = setup();
    const { creator, viewer, sessionId } = await room(t);
    const admin = await signUp(t, "admin_one", { role: "admin" });
    const later = await signUp(t, "later_admin");
    await creator.as.mutation(api.live.addModerator, { userId: later.userId });
    await admin.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 60 });
    await later.as.mutation(api.moderation.setSlowMode, { sessionId, seconds: 5 });
    // Roles change afterwards: the admin steps down, the moderator becomes an admin.
    await t.run(async (ctx) => {
      await ctx.db.patch("users", admin.userId, { role: "user" });
      await ctx.db.patch("users", later.userId, { role: "admin" });
    });
    const rows = await logs(t);
    expect(rows.find((row) => row.action === "timeout")?.byStaff).toBe(true);
    expect(rows.find((row) => row.action === "set_slow_mode")?.byStaff).toBe(false);
    const own = await creator.as.query(api.moderation.listLog, { paginationOpts: { numItems: 10, cursor: null } });
    expect(own.page.find((entry) => entry.action === "timeout")?.moderator).toEqual({ staff: true });
    expect(own.page.find((entry) => entry.action === "set_slow_mode")?.moderator).toEqual({ userId: later.userId, username: "later_admin" });
    // A row written before byStaff existed falls back to the actor's current role.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("moderation_logs").collect()).find((r) => r.action === "set_slow_mode")!;
      await ctx.db.patch("moderation_logs", row._id, { byStaff: undefined });
    });
    const fallback = await creator.as.query(api.moderation.listLog, { paginationOpts: { numItems: 10, cursor: null } });
    expect(fallback.page.find((entry) => entry.action === "set_slow_mode")?.moderator).toEqual({ staff: true });
  });

  test("listLog never names an admin to anyone but an admin", async () => {
    const t = setup();
    const { creator, viewer, sessionId } = await room(t);
    const admin = await signUp(t, "admin_one", { role: "admin" });
    await admin.as.mutation(api.moderation.timeout, { sessionId, userId: viewer.userId, seconds: 60 });
    await admin.as.mutation(api.moderation.emergencyEnd, { sessionId, reason: "Unsafe" });
    const page = { paginationOpts: { numItems: 10, cursor: null } };
    const own = await creator.as.query(api.moderation.listLog, page);
    const byAdmin = own.page.filter((entry) => entry.action === "timeout" || entry.action === "emergency_end");
    expect(byAdmin.map((entry) => entry.moderator)).toEqual([{ staff: true }, { staff: true }]);
    expect(JSON.stringify(own)).not.toContain(admin.userId);
    expect(JSON.stringify(own)).not.toContain("admin_one");
    // The creator's own actions still name them; admins see who did what.
    expect(own.page.find((entry) => entry.action === "add_moderator")?.moderator).toEqual({ userId: creator.userId, username: "creator_one" });
    const staffView = await admin.as.query(api.moderation.listLog, { creatorId: creator.userId, ...page });
    expect(staffView.page.find((entry) => entry.action === "timeout")?.moderator).toEqual({ userId: admin.userId, username: "admin_one" });
  });
});
