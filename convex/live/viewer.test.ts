// @vitest-environment node
// Watching a stream (Task 15): who may watch a session (live/access.ts `sessionAccess`),
// what live.getForViewer shows them, signed playback through live.getPlaybackToken, the
// /live list (`listed`), session thumbnails at /img/, and the profile's Live and Replays.
//
// Never reveal a block or a private session (Review Focus 2): both read as null, exactly
// like a missing session. A followers-only denial carries the creator's card and nothing
// about the session.
import { generateKeyPairSync, verify } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { PLAYBACK_SIGNING_NOT_CONFIGURED } from "./providers/mux/config";
import { playbackTokenSeconds } from "./rules";
import { isListed } from "./status";

const MUX_STREAM = "mux-ls-1";
const PUBLIC_ID = `${MUX_STREAM}-public`;
const SIGNED_ID = `${MUX_STREAM}-signed`;
const REPLAY_PUBLIC = "asset-1-public";
const REPLAY_SIGNED = "asset-1-signed";
const T0 = Date.parse("2026-11-26T12:00:00.000Z");

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SIGNING_KEY = Buffer.from(privateKey.export({ type: "pkcs1", format: "pem" }).toString()).toString("base64");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.stubEnv("MUX_TOKEN_ID", "test-token-id");
  vi.stubEnv("MUX_TOKEN_SECRET", "test-token-secret");
  vi.stubEnv("MUX_SIGNING_KEY_ID", "signing-key-1");
  vi.stubEnv("MUX_SIGNING_PRIVATE_KEY", SIGNING_KEY);
  vi.stubEnv("CONVEX_SITE_URL", "https://test-deployment.convex.site");
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
  vi.stubEnv("R2_BUCKET", "test-bucket");
  vi.stubEnv("R2_ENDPOINT", "https://test-account.r2.cloudflarestorage.com");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
  // Signing is local: nothing here may reach Mux.
  vi.stubGlobal("fetch", async () => {
    throw new Error("no network in viewer tests");
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function drain(t: Test): Promise<void> {
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
}

/** A creator with a channel on MUX_STREAM (inserted directly: no Mux API here). */
async function creator(t: Test, username = "creator_one", opts: { isPrivate?: boolean } = {}) {
  const account = await signUp(t, username, opts);
  const streamId = await t.run((ctx) =>
    ctx.db.insert("live_streams", {
      creatorId: account.userId,
      muxLiveStreamId: username === "creator_one" ? MUX_STREAM : `mux-${username}`,
      muxPlaybackId: username === "creator_one" ? PUBLIC_ID : `mux-${username}-public`,
      muxSignedPlaybackId: username === "creator_one" ? SIGNED_ID : `mux-${username}-signed`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  return { ...account, streamId };
}

type SessionFields = Partial<Omit<Doc<"live_stream_sessions">, "_id" | "_creationTime">>;

/** A session row as the pipeline would leave it (status, visibility and `listed` consistent). */
async function seedSession(
  t: Test,
  c: { userId: Id<"users">; streamId: Id<"live_streams"> },
  fields: SessionFields = {},
): Promise<Id<"live_stream_sessions">> {
  const status = fields.status ?? "live";
  const visibility = fields.visibility ?? "public";
  return await t.run((ctx) =>
    ctx.db.insert("live_stream_sessions", {
      streamId: c.streamId,
      creatorId: c.userId,
      title: "Trading live session",
      description: "Market analysis",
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
    }),
  );
}

async function follow(as: TestAs, userId: Id<"users">): Promise<void> {
  await as.mutation(api.follows.follow, { userId });
}

async function readyImage(t: Test, ownerId: Id<"users">): Promise<Id<"media_assets">> {
  return await t.run((ctx) =>
    ctx.db.insert("media_assets", {
      ownerId,
      kind: "image",
      status: "ready",
      r2Key: `images/${crypto.randomUUID()}`,
      contentType: "image/jpeg",
      size: 1000,
      createdAt: Date.now(),
    }),
  );
}

function decode(token: string) {
  const [header, payload, signature] = token.split(".") as [string, string, string];
  const json = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  const valid = verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url"));
  return { payload: json(payload), valid };
}

describe("getForViewer: who may watch", () => {
  test("followers-only denies stranger", async () => {
    const t = setup();
    const c = await creator(t);
    const sessionId = await seedSession(t, c, { visibility: "followers" });
    const stranger = await signUp(t, "stranger");

    for (const as of [stranger.as, t]) {
      const result = await as.query(api.live.getForViewer, { sessionId });
      expect(result).toMatchObject({ access: "denied", reason: "followers_only", creator: { username: "creator_one" } });
    }
  });

  test("followers-only denial carries no title or thumbnail", async () => {
    const t = setup();
    const c = await creator(t);
    const thumbnailAssetId = await readyImage(t, c.userId);
    const sessionId = await seedSession(t, c, { visibility: "followers", thumbnailAssetId, title: "Secret plans" });
    const stranger = await signUp(t, "stranger");

    const result = await stranger.as.query(api.live.getForViewer, { sessionId });
    expect(result).not.toBeNull();
    expect(Object.keys(result!).sort()).toEqual(["access", "creator", "reason"]);
    const json = JSON.stringify(result);
    for (const leak of ["Secret plans", "Market analysis", thumbnailAssetId, SIGNED_ID, PUBLIC_ID, '"live"', '"followers"']) {
      expect(json).not.toContain(leak);
    }
  });

  test("follower gets token", async () => {
    const t = setup();
    const c = await creator(t);
    const sessionId = await seedSession(t, c, { visibility: "followers" });
    const fan = await signUp(t, "fan");
    await follow(fan.as, c.userId);
    await drain(t);

    const view = await fan.as.query(api.live.getForViewer, { sessionId });
    expect(view).toMatchObject({ access: "granted", phase: "live", playback: { kind: "signed", streamType: "live" } });
    expect(JSON.stringify(view)).not.toContain(SIGNED_ID);
    expect(JSON.stringify(view)).not.toContain(PUBLIC_ID);

    const before = Math.floor(Date.now() / 1000);
    const result = await fan.as.action(api.live.getPlaybackToken, { sessionId });
    expect(result.playbackId).toBe(SIGNED_ID);
    expect(result.expiresAt).toBe(Date.now() + 3600_000);
    const audiences = { playback: "v", thumbnail: "t", storyboard: "s" } as const;
    for (const [kind, aud] of Object.entries(audiences) as [keyof typeof audiences, string][]) {
      const { payload, valid } = decode(result.tokens[kind]);
      expect(valid).toBe(true);
      expect(payload).toMatchObject({ sub: SIGNED_ID, aud, kid: "signing-key-1" });
      expect(payload.exp).toBeGreaterThanOrEqual(before + 3600);
      expect(payload.exp).toBeLessThanOrEqual(before + 3605);
    }
  });

  test("without signing keys a token is VALIDATION", async () => {
    const t = setup();
    const c = await creator(t);
    const sessionId = await seedSession(t, c, { visibility: "followers" });
    vi.stubEnv("MUX_SIGNING_PRIVATE_KEY", "");
    const error = await c.as.action(api.live.getPlaybackToken, { sessionId }).catch((e: unknown) => e);
    expect(await errorCode(Promise.reject(error))).toBe("VALIDATION");
    expect((error as { data: { message: string } }).data.message).toBe(PLAYBACK_SIGNING_NOT_CONFIGURED);
  });

  test("no query result contains a playback ID", async () => {
    const t = setup();
    // A channel from before the signed-only ruling still has its public ID on the row.
    const c = await creator(t);
    const ended = { status: "ended" as const, endedAt: Date.now(), replayStatus: "ready" as const };
    const sessions = [
      await seedSession(t, c, { visibility: "public", status: "live" }),
      await seedSession(t, c, { visibility: "followers", status: "ended", endedAt: Date.now() }),
      await seedSession(t, c, { ...ended, visibility: "public", replayPublicPlaybackId: REPLAY_PUBLIC, replaySignedPlaybackId: REPLAY_SIGNED }),
    ];
    const fan = await signUp(t, "fan");
    await follow(fan.as, c.userId);
    const stranger = await signUp(t, "stranger");
    await drain(t);

    const page = { paginationOpts: { numItems: 20, cursor: null } };
    for (const as of [t, stranger.as, fan.as, c.as]) {
      const results = [
        ...(await Promise.all(sessions.map((sessionId) => as.query(api.live.getForViewer, { sessionId })))),
        await as.query(api.live.listLive, page),
        await as.query(api.live.liveNow, { userId: c.userId }),
        await as.query(api.live.listReplays, { userId: c.userId, ...page }),
        await as.query(api.live.getBroadcastConfig, {}),
      ];
      const json = JSON.stringify(results);
      for (const id of [PUBLIC_ID, SIGNED_ID, REPLAY_PUBLIC, REPLAY_SIGNED]) expect(json).not.toContain(id);
      expect(json).not.toContain("playbackId");
    }
  });

  test("a public session is playable only via getPlaybackToken", async () => {
    const t = setup();
    const c = await creator(t);
    const sessionId = await seedSession(t, c, { visibility: "public" });
    const stranger = await signUp(t, "stranger");

    for (const as of [stranger.as, t, c.as]) {
      expect(await as.query(api.live.getForViewer, { sessionId })).toMatchObject({
        access: "granted",
        playback: { kind: "signed", streamType: "live" },
      });
      // Signed out too: the signed ID and its tokens, never the public ID.
      const result = await as.action(api.live.getPlaybackToken, { sessionId });
      expect(result.playbackId).toBe(SIGNED_ID);
      expect(decode(result.tokens.playback)).toMatchObject({ valid: true, payload: { sub: SIGNED_ID, aud: "v" } });
      expect(JSON.stringify(result)).not.toContain(PUBLIC_ID);
    }
  });

  test("private session is null for everyone but the creator", async () => {
    const t = setup();
    const c = await creator(t);
    const sessionId = await seedSession(t, c, { visibility: "private" });
    const fan = await signUp(t, "fan");
    await follow(fan.as, c.userId);
    const stranger = await signUp(t, "stranger");
    await drain(t);

    for (const as of [fan.as, stranger.as, t]) {
      expect(await as.query(api.live.getForViewer, { sessionId })).toBeNull();
      expect(await errorCode(as.action(api.live.getPlaybackToken, { sessionId }))).toBe("NOT_FOUND");
    }
    expect(await c.as.query(api.live.getForViewer, { sessionId })).toMatchObject({
      access: "granted",
      isCreator: true,
      playback: { kind: "signed" },
    });
    expect((await c.as.action(api.live.getPlaybackToken, { sessionId })).playbackId).toBe(SIGNED_ID);
  });

  test("a missing session is null", async () => {
    const t = setup();
    const c = await creator(t);
    const sessionId = await seedSession(t, c);
    await t.run((ctx) => ctx.db.delete("live_stream_sessions", sessionId));
    expect(await t.query(api.live.getForViewer, { sessionId })).toBeNull();
  });

  test("viewer blocked by creator gets null (both directions)", async () => {
    const t = setup();
    const c = await creator(t);
    const sessionId = await seedSession(t, c, { visibility: "public" });
    const blockedByCreator = await signUp(t, "blocked_one");
    const blocker = await signUp(t, "blocker_one");
    await c.as.mutation(api.blocks.block, { userId: blockedByCreator.userId });
    await blocker.as.mutation(api.blocks.block, { userId: c.userId });

    for (const viewer of [blockedByCreator, blocker]) {
      expect(await viewer.as.query(api.live.getForViewer, { sessionId })).toBeNull();
      expect(await errorCode(viewer.as.action(api.live.getPlaybackToken, { sessionId }))).toBe("NOT_FOUND");
    }
  });

  test("stream-banned viewer denied", async () => {
    const t = setup();
    const c = await creator(t);
    const sessionId = await seedSession(t, c, { visibility: "followers" });
    const banned = await signUp(t, "banned_one");
    await follow(banned.as, c.userId);
    await drain(t);
    await t.run((ctx) => ctx.db.insert("live_stream_bans", { creatorId: c.userId, userId: banned.userId, createdAt: Date.now() }));

    const result = await banned.as.query(api.live.getForViewer, { sessionId });
    expect(result).toMatchObject({ access: "denied", reason: "banned", creator: { username: "creator_one" } });
    expect(Object.keys(result!).sort()).toEqual(["access", "creator", "reason"]);
    expect(await errorCode(banned.as.action(api.live.getPlaybackToken, { sessionId }))).toBe("BANNED");
  });

  test("expired timeout no longer denies", async () => {
    const t = setup();
    const c = await creator(t);
    const sessionId = await seedSession(t, c);
    const viewer = await signUp(t, "viewer_one");
    const banId = await t.run((ctx) =>
      ctx.db.insert("live_stream_bans", {
        creatorId: c.userId,
        userId: viewer.userId,
        sessionId,
        expiresAt: Date.now() + 60_000,
        createdAt: Date.now(),
      }),
    );
    expect(await viewer.as.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "denied", reason: "banned" });

    await t.run((ctx) => ctx.db.patch("live_stream_bans", banId, { expiresAt: Date.now() - 1 }));
    expect(await viewer.as.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "granted" });
  });

  test("session-scoped timeout only blocks that session", async () => {
    const t = setup();
    const c = await creator(t);
    const earlier = await seedSession(t, c, { status: "ended", endedAt: Date.now(), replayStatus: "ready", replaySignedPlaybackId: REPLAY_SIGNED });
    const current = await seedSession(t, c);
    const viewer = await signUp(t, "viewer_one");
    await t.run((ctx) =>
      ctx.db.insert("live_stream_bans", { creatorId: c.userId, userId: viewer.userId, sessionId: current, createdAt: Date.now() }),
    );
    expect(await viewer.as.query(api.live.getForViewer, { sessionId: current })).toMatchObject({ access: "denied", reason: "banned" });
    expect(await viewer.as.query(api.live.getForViewer, { sessionId: earlier })).toMatchObject({ access: "granted" });
  });

  test("a ban is found behind more than 50 expired timeouts", async () => {
    const t = setup();
    const c = await creator(t);
    const sessionId = await seedSession(t, c);
    const viewer = await signUp(t, "viewer_one");
    const ban = (fields: { sessionId?: Id<"live_stream_sessions">; expiresAt?: number }) =>
      t.run((ctx) => ctx.db.insert("live_stream_bans", { creatorId: c.userId, userId: viewer.userId, createdAt: Date.now(), ...fields }));
    for (let i = 0; i < 60; i++) await ban({ sessionId, expiresAt: Date.now() - 1000 });
    expect(await viewer.as.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "granted" });

    // A channel ban made after them all.
    const channelBan = await ban({});
    expect(await viewer.as.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "denied", reason: "banned" });
    expect(await errorCode(viewer.as.action(api.live.getPlaybackToken, { sessionId }))).toBe("BANNED");

    // And a fresh timeout on this session, with the channel ban lifted.
    await t.run((ctx) => ctx.db.delete("live_stream_bans", channelBan));
    await ban({ sessionId, expiresAt: Date.now() + 60_000 });
    expect(await viewer.as.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "denied", reason: "banned" });
  });

  test("public session on a private account needs a follow", async () => {
    const t = setup();
    const c = await creator(t, "creator_one", { isPrivate: true });
    const sessionId = await seedSession(t, c, { visibility: "public" });
    const stranger = await signUp(t, "stranger");
    const fan = await signUp(t, "fan");
    await follow(fan.as, c.userId);
    const [request] = await c.as.query(api.follows.listRequests, { paginationOpts: { numItems: 5, cursor: null } }).then((r) => r.page);
    await c.as.mutation(api.follows.respondToRequest, { requestId: request!.requestId, accept: true });
    await drain(t);

    for (const as of [stranger.as, t]) {
      expect(await as.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "denied", reason: "followers_only" });
    }
    const view = await fan.as.query(api.live.getForViewer, { sessionId });
    expect(view).toMatchObject({ access: "granted", playback: { kind: "signed" } });
    expect(JSON.stringify(view)).not.toContain(PUBLIC_ID);
    expect((await fan.as.action(api.live.getPlaybackToken, { sessionId })).playbackId).toBe(SIGNED_ID);
  });

  test("admins may watch any session; a never-live one is the creator's alone", async () => {
    const t = setup();
    const c = await creator(t);
    const admin = await signUp(t, "admin_one", { role: "admin" });
    const privateSession = await seedSession(t, c, { visibility: "private" });
    expect(await admin.as.query(api.live.getForViewer, { sessionId: privateSession })).toMatchObject({ access: "granted", isCreator: false });

    const neverLive = await seedSession(t, c, { status: "ended", endedReason: "never_live", startedAt: undefined, endedAt: Date.now() });
    const discarded = await seedSession(t, c, { status: "ended", startedAt: undefined, endedAt: Date.now() });
    const stranger = await signUp(t, "stranger");
    for (const sessionId of [neverLive, discarded]) {
      expect(await stranger.as.query(api.live.getForViewer, { sessionId })).toBeNull();
      expect(await t.query(api.live.getForViewer, { sessionId })).toBeNull();
      expect(await c.as.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "granted", phase: "replay_unavailable", playback: null });
    }
  });

  test("a prepared session is upcoming, with nothing to play", async () => {
    const t = setup();
    const c = await creator(t);
    const sessionId = await seedSession(t, c, { status: "waiting" });
    expect(await t.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "granted", phase: "upcoming", playback: null });
  });

  test("getPlaybackToken re-checks access", async () => {
    const t = setup();
    const c = await creator(t);
    const sessionId = await seedSession(t, c, { visibility: "followers" });
    const fan = await signUp(t, "fan");
    await follow(fan.as, c.userId);
    await drain(t);
    expect((await fan.as.action(api.live.getPlaybackToken, { sessionId })).playbackId).toBe(SIGNED_ID);

    await fan.as.mutation(api.follows.unfollow, { userId: c.userId });
    await drain(t);
    expect(await errorCode(fan.as.action(api.live.getPlaybackToken, { sessionId }))).toBe("FORBIDDEN");
    expect(await fan.as.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "denied", reason: "followers_only" });
  });

  test("a channel ban revokes playback, chat, reactions, and presence for an existing viewer", async () => {
    const t = setup();
    const broadcaster = await creator(t);
    const fan = await signUp(t, "fan");
    const audience = await signUp(t, "other_viewer");
    const session = { sessionId: await seedSession(t, broadcaster) };
    const beat = { ...session, sessionToken: "viewer_test_tab_01" };
    const reaction = { ...session, reaction: "love" };
    const message = await fan.as.mutation(api.chat.send, { ...session, content: "Hello viewers" });
    await fan.as.mutation(api.live.heartbeat, beat);
    await fan.as.mutation(api.reactions.sendLive, reaction);
    expect(await fan.as.action(api.live.getPlaybackToken, session)).toMatchObject({ playbackId: SIGNED_ID });

    const target = { creatorId: broadcaster.userId, userId: fan.userId };
    await broadcaster.as.mutation(api.moderation.banFromStream, target);
    expect(await fan.as.query(api.live.getForViewer, session)).toMatchObject({ access: "denied", reason: "banned" });
    expect(await fan.as.query(api.chat.listRecent, session)).toBeNull();
    expect(await fan.as.query(api.reactions.liveTotals, session)).toBeNull();
    expect(await errorCode(fan.as.action(api.live.getPlaybackToken, session))).toBe("BANNED");
    expect(await errorCode(fan.as.mutation(api.live.heartbeat, beat))).toBe("BANNED");
    expect(await errorCode(fan.as.mutation(api.chat.send, { ...session, content: "After the ban" }))).toBe("BANNED");
    expect(await errorCode(fan.as.mutation(api.reactions.sendLive, reaction))).toBe("BANNED");
    expect(await audience.as.query(api.chat.listRecent, session)).toMatchObject({ messages: [{ messageId: message.messageId }] });
    expect(await audience.as.query(api.reactions.liveTotals, session)).toMatchObject({ love: 1 });

    await broadcaster.as.mutation(api.moderation.unban, target);
    expect(await fan.as.action(api.live.getPlaybackToken, session)).toMatchObject({ playbackId: SIGNED_ID });
    expect(await fan.as.query(api.chat.listRecent, session)).toMatchObject({ messages: [{ messageId: message.messageId }] });
    await fan.as.mutation(api.live.heartbeat, beat);
    await fan.as.mutation(api.live.leave, beat);
    await drain(t);
  });
});

describe("playbackTokenSeconds", () => {
  test("live: an hour; a replay: its length plus an hour, capped at 12 hours; unknown length: an hour", () => {
    expect(playbackTokenSeconds("live", 7200)).toBe(3600);
    expect(playbackTokenSeconds("on-demand", 1800.4)).toBe(5401);
    expect(playbackTokenSeconds("on-demand", 11 * 3600)).toBe(12 * 3600);
    expect(playbackTokenSeconds("on-demand", 30 * 3600)).toBe(12 * 3600);
    expect(playbackTokenSeconds("on-demand", undefined)).toBe(3600);
  });
});

describe("replays", () => {
  test("only viewers with access to a ready replay can download it", async () => {
    const t = setup();
    const c = await creator(t);
    const muxAssetId = "replay-mux-asset";
    const sessionId = await seedSession(t, c, {
      status: "ended",
      visibility: "followers",
      replayStatus: "ready",
      replaySignedPlaybackId: REPLAY_SIGNED,
      muxAssetId,
    });
    const liveId = await seedSession(t, c, { muxAssetId });
    expect(await errorCode(t.action(api.live.getReplayDownload, { sessionId }))).toBe("FORBIDDEN");
    expect(await errorCode(c.as.action(api.live.getReplayDownload, { sessionId: liveId }))).toBe("VALIDATION");

    vi.stubGlobal("fetch", async (input: Request | string) => {
      expect(String(input instanceof Request ? input.url : input)).toBe(`https://api.mux.com/video/v1/assets/${muxAssetId}`);
      return Response.json({ data: {
        playback_ids: [{ id: REPLAY_SIGNED, policy: "signed" }],
        static_renditions: { status: "ready", files: [{ name: "high.mp4", ext: "mp4" }] },
      } });
    });
    const result = await c.as.action(api.live.getReplayDownload, { sessionId });
    if (result.status !== "ready") throw new Error("Expected a replay download URL");
    const url = new URL(result.url);
    expect(url.pathname).toBe(`/${REPLAY_SIGNED}/high.mp4`);
    expect(decode(url.searchParams.get("token")!)).toMatchObject({
      valid: true, payload: { sub: REPLAY_SIGNED, aud: "v", download: "Trading-live-session" },
    });
  });

  test("ended session returns replay playback", async () => {
    const t = setup();
    const c = await creator(t);
    const ended = { status: "ended" as const, endedAt: Date.now(), replayPublicPlaybackId: REPLAY_PUBLIC, replaySignedPlaybackId: REPLAY_SIGNED };
    const ready = await seedSession(t, c, { ...ended, replayStatus: "ready", replayDurationSeconds: 1800 });
    const processing = await seedSession(t, c, { ...ended, replayStatus: "processing" });
    const failed = await seedSession(t, c, { ...ended, replayStatus: "failed" });
    const missing = await seedSession(t, c, { status: "ended", endedAt: Date.now() });
    const publicOnly = await seedSession(t, c, { status: "ended", endedAt: Date.now(), replayStatus: "ready", replayPublicPlaybackId: REPLAY_PUBLIC });

    const view = await t.query(api.live.getForViewer, { sessionId: ready });
    expect(view).toMatchObject({ access: "granted", phase: "replay", playback: { kind: "signed", streamType: "on-demand" } });
    expect(await t.query(api.live.getForViewer, { sessionId: processing })).toMatchObject({ phase: "replay_processing", playback: null });
    expect(await t.query(api.live.getForViewer, { sessionId: failed })).toMatchObject({ phase: "replay_unavailable", playback: null });
    expect(await t.query(api.live.getForViewer, { sessionId: missing })).toMatchObject({ phase: "replay_unavailable", playback: null });
    // Only a signed ID ever plays: a replay with just a public one has nothing to play.
    expect(await t.query(api.live.getForViewer, { sessionId: publicOnly })).toMatchObject({ phase: "replay_unavailable", playback: null });
    expect(await errorCode(t.action(api.live.getPlaybackToken, { sessionId: publicOnly }))).toBe("VALIDATION");

    const result = await t.action(api.live.getPlaybackToken, { sessionId: ready });
    expect(result.playbackId).toBe(REPLAY_SIGNED);
    expect(JSON.stringify(result)).not.toContain(REPLAY_PUBLIC);
  });

  test("replay tokens last the replay plus an hour, capped at 12 hours; live tokens an hour", async () => {
    const t = setup();
    const c = await creator(t);
    const replay = (replayDurationSeconds?: number) =>
      seedSession(t, c, {
        status: "ended",
        endedAt: Date.now(),
        replayStatus: "ready",
        replaySignedPlaybackId: REPLAY_SIGNED,
        ...(replayDurationSeconds === undefined ? {} : { replayDurationSeconds }),
      });
    const cases: [Promise<Id<"live_stream_sessions">>, number][] = [
      [replay(1800.4), 1801 + 3600],
      [replay(20 * 3600), 12 * 3600],
      [replay(), 3600],
      [seedSession(t, c, { status: "live" }), 3600],
    ];
    for (const [pending, seconds] of cases) {
      const sessionId = await pending;
      const before = Math.floor(Date.now() / 1000);
      const result = await t.action(api.live.getPlaybackToken, { sessionId });
      expect(result.expiresAt).toBe(Date.now() + seconds * 1000);
      const { payload } = decode(result.tokens.playback);
      expect(payload.exp).toBeGreaterThanOrEqual(before + seconds);
      expect(payload.exp).toBeLessThanOrEqual(before + seconds + 5);
    }
  });

  test("a replay plays its signed ID whatever its visibility, and follows access", async () => {
    const t = setup();
    const c = await creator(t);
    const sessionId = await seedSession(t, c, {
      status: "ended",
      endedAt: Date.now(),
      visibility: "public",
      replayStatus: "ready",
      replayPublicPlaybackId: REPLAY_PUBLIC,
      replaySignedPlaybackId: REPLAY_SIGNED,
    });
    const fan = await signUp(t, "fan");
    await follow(fan.as, c.userId);
    await drain(t);
    expect(await t.query(api.live.getForViewer, { sessionId })).toMatchObject({ playback: { kind: "signed" } });
    expect((await t.action(api.live.getPlaybackToken, { sessionId })).playbackId).toBe(REPLAY_SIGNED);

    // The session went followers-only afterwards: signed out loses it, a follower keeps it.
    await t.run((ctx) => ctx.db.patch("live_stream_sessions", sessionId, { visibility: "followers" }));
    expect(await t.query(api.live.getForViewer, { sessionId })).toMatchObject({ access: "denied", reason: "followers_only" });
    expect(await errorCode(t.action(api.live.getPlaybackToken, { sessionId }))).toBe("FORBIDDEN");
    expect(await fan.as.query(api.live.getForViewer, { sessionId })).toMatchObject({
      access: "granted",
      phase: "replay",
      playback: { kind: "signed", streamType: "on-demand" },
    });
    expect((await fan.as.action(api.live.getPlaybackToken, { sessionId })).playbackId).toBe(REPLAY_SIGNED);
  });
});

describe("listLive", () => {
  test("listLive shows only public live and reconnecting sessions, by viewer count", async () => {
    const t = setup();
    const a = await creator(t, "creator_one");
    const b = await creator(t, "creator_two");
    const cc = await creator(t, "creator_three");
    const d = await creator(t, "creator_four");
    const hidden = await creator(t, "creator_private", { isPrivate: true });
    const blocker = await creator(t, "creator_blocker");
    const big = await seedSession(t, a, { status: "live", viewerCount: 300 });
    const reconnecting = await seedSession(t, b, { status: "reconnecting", viewerCount: 500 });
    await seedSession(t, cc, { status: "live", visibility: "followers", viewerCount: 900 });
    await seedSession(t, d, { status: "connecting", viewerCount: 0 });
    await seedSession(t, d, { status: "ended", endedAt: Date.now(), viewerCount: 1000 });
    await seedSession(t, hidden, { status: "live", viewerCount: 700 });
    await seedSession(t, blocker, { status: "live", viewerCount: 800 });
    const viewer = await signUp(t, "viewer_one");
    await blocker.as.mutation(api.blocks.block, { userId: viewer.userId });

    const page = await viewer.as.query(api.live.listLive, { paginationOpts: { numItems: 20, cursor: null } });
    expect(page.page.map((card: { sessionId: string }) => card.sessionId)).toEqual([reconnecting, big]);
    expect(page.page[0]).toMatchObject({ title: "Trading live session", status: "reconnecting", creator: { username: "creator_two" } });
    expect(JSON.stringify(page)).not.toContain(PUBLIC_ID);

    const signedOut = await t.query(api.live.listLive, { paginationOpts: { numItems: 20, cursor: null } });
    expect(signedOut.page.map((card: { sessionId: string }) => card.sessionId)).toContain(big);
    expect(signedOut.page).toHaveLength(3);
  });

  test("listed tracks status and visibility changes", async () => {
    const t = setup();
    const c = await creator(t);
    const listed = async () => (await t.run((ctx) => ctx.db.query("live_stream_sessions").collect())).map((s) => [s.status, s.listed]);
    let seq = 0;
    const event = async (kind: string, at: number) => {
      const eventId = await t.run((ctx) =>
        ctx.db.insert("webhook_events", {
          provider: "mux",
          eventId: `evt-${++seq}`,
          type: `video.live_stream.${kind}`,
          objectId: MUX_STREAM,
          occurredAt: at,
          receivedAt: at,
          payload: JSON.stringify({ data: { id: MUX_STREAM, ...(kind === "active" ? { active_asset_id: `asset-${seq}` } : {}) } }),
        }),
      );
      await t.mutation(internal.live.webhooks.process, { eventId });
      await drain(t);
    };

    const { sessionId } = await c.as.mutation(api.live.prepareSession, { title: "Hello", visibility: "public" });
    expect(await listed()).toEqual([["waiting", false]]);
    await event("connected", T0 + 1000);
    expect(await listed()).toEqual([["connecting", false]]);
    await event("active", T0 + 2000);
    expect(await listed()).toEqual([["live", true]]);
    await c.as.mutation(api.live.updateSession, { sessionId, visibility: "followers" });
    expect(await listed()).toEqual([["live", false]]);
    await c.as.mutation(api.live.updateSession, { sessionId, visibility: "public" });
    expect(await listed()).toEqual([["live", true]]);
    await event("disconnected", T0 + 3000);
    expect(await listed()).toEqual([["reconnecting", true]]);
    await event("idle", T0 + 4000);
    expect(await listed()).toEqual([["ended", false]]);

    // An unprepared broadcast opens listed once live; ending it from the app unlists it.
    await event("connected", T0 + 10_000);
    await event("active", T0 + 11_000);
    const auto = (await t.run((ctx) => ctx.db.query("live_stream_sessions").collect())).find((s) => s._id !== sessionId)!;
    expect([auto.status, auto.listed]).toEqual(["live", true]);
    await c.as.mutation(internal.live.channel.markEnded, { sessionId: auto._id, onlyIfWaiting: false });
    expect((await t.run((ctx) => ctx.db.get("live_stream_sessions", auto._id)))?.listed).toBe(false);
  });
});

describe("session thumbnails", () => {
  test("restricted session thumbnail needs a token at /img/", async () => {
    const t = setup();
    const c = await creator(t);
    const restrictedAsset = await readyImage(t, c.userId);
    const publicAsset = await readyImage(t, c.userId);
    const restricted = await seedSession(t, c, { visibility: "followers", thumbnailAssetId: restrictedAsset });
    await seedSession(t, c, { status: "ended", endedAt: Date.now(), visibility: "public", thumbnailAssetId: publicAsset });
    const fan = await signUp(t, "fan");
    await follow(fan.as, c.userId);
    await drain(t);

    const view = await fan.as.query(api.live.getForViewer, { sessionId: restricted });
    const url = new URL(view?.access === "granted" ? (view.session.thumbnailUrl ?? "") : "");
    expect(url.pathname).toBe(`/img/${restrictedAsset}`);
    expect(url.searchParams.get("t")).toMatch(/^[0-9a-f]{64}$/);
    expect((await t.fetch(`/img/${restrictedAsset}`, { method: "GET" })).status).toBe(404);
    expect((await t.fetch(`/img/${restrictedAsset}?t=${"0".repeat(64)}`, { method: "GET" })).status).toBe(404);
    const withToken = await t.fetch(`${url.pathname}${url.search}`, { method: "GET" });
    expect(withToken.status).toBe(302);
    expect(withToken.headers.get("Cache-Control")).toBe("private, max-age=300");

    // A public session's thumbnail is an ordinary image: no token.
    const open = await t.fetch(`/img/${publicAsset}`, { method: "GET" });
    expect(open.status).toBe(302);
    expect(open.headers.get("Cache-Control")).toBe("public, max-age=300");

    // The creator's Go Live view of the restricted session carries the token too.
    const mine = await c.as.query(api.live.getBroadcastConfig, {});
    expect(mine?.activeSession?.sessionId).toBe(restricted);
    expect(new URL(mine?.activeSession?.thumbnailUrl ?? "").searchParams.get("t")).toBe(url.searchParams.get("t"));
  });

  test("live posts include the thumbnail only when the viewer can watch the broadcast", async () => {
    const t = setup();
    const c = await creator(t);
    const fan = await signUp(t, "fan");
    await follow(fan.as, c.userId);
    const thumbnailAssetId = await readyImage(t, c.userId);
    const sessionId = await seedSession(t, c, { visibility: "followers", thumbnailAssetId });
    const postId = await t.run((ctx) => ctx.db.insert("posts", {
      authorId: c.userId,
      type: "live_announcement",
      visibility: "followers",
      status: "published",
      liveSessionId: sessionId,
      createdAt: Date.now(),
    }));
    await drain(t);

    const view = await fan.as.query(api.live.getForViewer, { sessionId });
    expect(view?.access).toBe("granted");
    const thumbnailUrl = view?.access === "granted" ? view.session.thumbnailUrl : null;
    expect(thumbnailUrl).toContain(`/img/${thumbnailAssetId}?t=`);
    expect((await fan.as.query(api.posts.get, { postId }))?.live?.thumbnailUrl).toBe(thumbnailUrl);
    expect(await t.query(api.posts.get, { postId })).toBeNull();

    await t.run((ctx) => ctx.db.insert("live_stream_bans", { creatorId: c.userId, userId: fan.userId, sessionId, createdAt: Date.now() }));
    expect(await fan.as.query(api.posts.get, { postId })).toMatchObject({ live: { thumbnailUrl: null } });

    await c.as.mutation(api.live.updateSession, { sessionId, thumbnailAssetId: null });
    expect(await c.as.query(api.posts.get, { postId })).toMatchObject({ live: { thumbnailUrl: null } });
  });
});

describe("profiles", () => {
  test("liveNow shows the creator's current session to viewers who may watch it", async () => {
    const t = setup();
    const c = await creator(t);
    const stranger = await signUp(t, "stranger");
    expect(await stranger.as.query(api.live.liveNow, { userId: c.userId })).toBeNull();

    const sessionId = await seedSession(t, c, { visibility: "public", status: "live" });
    expect(await stranger.as.query(api.live.liveNow, { userId: c.userId })).toMatchObject({ sessionId, status: "live", title: "Trading live session" });
    expect(await t.query(api.live.liveNow, { userId: c.userId })).toMatchObject({ sessionId });

    await t.run((ctx) => ctx.db.patch("live_stream_sessions", sessionId, { visibility: "followers" }));
    expect(await stranger.as.query(api.live.liveNow, { userId: c.userId })).toBeNull();
    expect(await c.as.query(api.live.liveNow, { userId: c.userId })).toMatchObject({ sessionId });

    await t.run((ctx) => ctx.db.patch("live_stream_sessions", sessionId, { visibility: "public", status: "waiting" }));
    expect(await stranger.as.query(api.live.liveNow, { userId: c.userId })).toBeNull();
  });

  test("listReplays lists ended sessions with ready replays the viewer may watch, newest first", async () => {
    const t = setup();
    const c = await creator(t);
    const ended = (fields: SessionFields) => seedSession(t, c, { status: "ended", endedAt: Date.now(), replayStatus: "ready", ...fields });
    const older = await ended({ visibility: "public", title: "Older" });
    await ended({ visibility: "public", replayStatus: "processing" });
    await ended({ visibility: "public", replayStatus: "failed" });
    const forFans = await ended({ visibility: "followers", title: "Fans" });
    await ended({ visibility: "private" });
    await seedSession(t, c, { status: "live" });
    const newer = await ended({ visibility: "public", title: "Newer" });
    const stranger = await signUp(t, "stranger");
    const fan = await signUp(t, "fan");
    await follow(fan.as, c.userId);
    await drain(t);

    const ids = async (as: TestAs | Test) =>
      (await as.query(api.live.listReplays, { userId: c.userId, paginationOpts: { numItems: 20, cursor: null } })).page.map(
        (card: { sessionId: string }) => card.sessionId,
      );
    expect(await ids(stranger.as)).toEqual([newer, older]);
    expect(await ids(t)).toEqual([newer, older]);
    expect(await ids(fan.as)).toEqual([newer, forFans, older]);
    expect(await ids(c.as)).toHaveLength(4);

    await c.as.mutation(api.blocks.block, { userId: stranger.userId });
    expect(await ids(stranger.as)).toEqual([]);
  });
});

describe("thumbnails can't share an image with an avatar, a cover or a post (M3)", () => {
  async function attachToPost(t: Test, authorId: Id<"users">, assetId: Id<"media_assets">) {
    await t.run(async (ctx) => {
      const postId = await ctx.db.insert("posts", { authorId, type: "image", text: "", visibility: "public", status: "published", createdAt: Date.now() });
      await ctx.db.insert("post_media", { postId, assetId, order: 0 });
    });
  }

  test("a session's thumbnail can't be the creator's avatar or cover, or a post's image", async () => {
    const t = setup();
    const c = await creator(t);
    const avatar = await readyImage(t, c.userId);
    const cover = await readyImage(t, c.userId);
    const postImage = await readyImage(t, c.userId);
    const fresh = await readyImage(t, c.userId);
    await c.as.mutation(api.users.updateMe, { avatarAssetId: avatar, coverAssetId: cover });
    await attachToPost(t, c.userId, postImage);
    const args = { title: "Hello", visibility: "followers" as const };

    for (const thumbnailAssetId of [avatar, cover, postImage]) {
      expect(await errorCode(c.as.mutation(api.live.prepareSession, { ...args, thumbnailAssetId }))).toBe("VALIDATION");
    }
    const { sessionId } = await c.as.mutation(api.live.prepareSession, { ...args, thumbnailAssetId: fresh });
    for (const thumbnailAssetId of [avatar, cover, postImage]) {
      expect(await errorCode(c.as.mutation(api.live.updateSession, { sessionId, thumbnailAssetId }))).toBe("VALIDATION");
    }
    // The avatar still serves publicly.
    expect((await t.fetch(`/img/${avatar}`, { method: "GET" })).status).toBe(302);
  });

  test("a session's thumbnail can't be attached to a post (round 2 m1)", async () => {
    const t = setup();
    const c = await creator(t);
    const thumbnail = await readyImage(t, c.userId);
    await c.as.mutation(api.live.prepareSession, { title: "Hello", visibility: "followers", thumbnailAssetId: thumbnail });
    for (const [type, mediaIds] of [
      ["image", [thumbnail]],
      ["carousel", [thumbnail, await readyImage(t, c.userId)]],
    ] as const) {
      expect(await errorCode(c.as.mutation(api.posts.create, { type, mediaIds: [...mediaIds], visibility: "public" }))).toBe("VALIDATION");
    }
    expect(await t.run((ctx) => ctx.db.query("post_media").collect())).toHaveLength(0);
    // Its own rule still holds at /img/: no token, no image.
    expect((await t.fetch(`/img/${thumbnail}`, { method: "GET" })).status).toBe(404);
  });

  test("a session's thumbnail can't become the avatar or cover", async () => {
    const t = setup();
    const c = await creator(t);
    const thumbnail = await readyImage(t, c.userId);
    await c.as.mutation(api.live.prepareSession, { title: "Hello", visibility: "followers", thumbnailAssetId: thumbnail });
    expect(await errorCode(c.as.mutation(api.users.updateMe, { avatarAssetId: thumbnail }))).toBe("VALIDATION");
    expect(await errorCode(c.as.mutation(api.users.updateMe, { coverAssetId: thumbnail }))).toBe("VALIDATION");
  });
});
