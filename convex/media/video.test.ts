// @vitest-environment node
// Video posts (Task 16): a Mux direct upload (media.createVideoUpload, signed-only, CORS to
// an APP_ORIGINS origin), a post that waits in `processing` until Mux says the asset is
// ready (through Task 14's webhook processor), and signed playback through
// posts.getVideoPlayback, which checks who may see the post again.
//
// Never reveal a hidden post: a processing or failed post is its author's alone, and a
// playback request for a post the caller can't see is NOT_FOUND. No query result carries
// the playback ID, and the upload URL is never stored.
import { generateKeyPairSync, verify } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { VIDEO_MAX_BYTES } from "./rules";

const T0 = Date.parse("2026-11-26T12:00:00.000Z");
const SECRET = "whsec-test-secret";
const ORIGIN = "http://localhost:3000";
const UPLOAD_SECRET = "upload-signature-do-not-store";
const PLAYBACK_ID = "pb-video-signed";
const MUX_ASSET = "mux-video-asset-1";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SIGNING_KEY = Buffer.from(privateKey.export({ type: "pkcs1", format: "pem" }).toString()).toString("base64");

type Call = { method: string; path: string; body: unknown };

/** A fake Mux API for direct uploads and downloadable renditions. */
function fakeMux() {
  const calls: Call[] = [];
  let next = 0;
  const uploads = new Map<string, Record<string, unknown>>();
  const state = { failCreate: false, failCancel: false, renditionStatus: undefined as "preparing" | "ready" | undefined };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = init?.method ?? "GET";
    const raw = init?.body;
    const body = typeof raw === "string" && raw !== "" ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
    calls.push({ method, path: url.pathname, body });
    if (url.hostname !== "api.mux.com") throw new Error(`unexpected host ${url.hostname}`);
    if (url.pathname === "/video/v1/uploads" && method === "POST") {
      if (state.failCreate) return json({ error: { type: "server_error" } }, 500);
      const id = `up-${++next}`;
      const upload = {
        id,
        status: "waiting",
        timeout: body?.timeout ?? 3600,
        cors_origin: body?.cors_origin,
        new_asset_settings: body?.new_asset_settings,
        url: `https://storage.example.test/${id}?sig=${UPLOAD_SECRET}`,
      };
      uploads.set(id, upload);
      return json({ data: upload }, 201);
    }
    const cancel = /^\/video\/v1\/uploads\/([^/]+)\/cancel$/.exec(url.pathname);
    if (cancel !== null && method === "PUT") {
      if (state.failCancel) return json({ error: { type: "invalid_parameters" } }, 400);
      const upload = uploads.get(cancel[1]!);
      if (upload === undefined) return json({ error: { type: "not_found" } }, 404);
      upload.status = "cancelled";
      return json({ data: upload });
    }
    if (url.pathname === `/video/v1/assets/${MUX_ASSET}` && method === "GET") {
      const files = state.renditionStatus === undefined ? [] : [
        { resolution: "highest", name: "highest.mp4", status: state.renditionStatus },
      ];
      return json({ data: {
        id: MUX_ASSET,
        playback_ids: [{ id: PLAYBACK_ID, policy: "signed" }],
        static_renditions: { files },
      } });
    }
    if (url.pathname === `/video/v1/assets/${MUX_ASSET}/static-renditions` && method === "POST") {
      state.renditionStatus = "preparing";
      return json({ data: { resolution: "highest", status: "preparing" } }, 201);
    }
    return json({ error: { type: "not_found" } }, 404);
  };
  return { fetch, calls, uploads, state, paths: () => calls.map((c) => `${c.method} ${c.path}`) };
}

let mux: ReturnType<typeof fakeMux>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  mux = fakeMux();
  vi.stubGlobal("fetch", mux.fetch);
  vi.stubEnv("MUX_TOKEN_ID", "test-token-id");
  vi.stubEnv("MUX_TOKEN_SECRET", "test-token-secret");
  vi.stubEnv("MUX_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("MUX_SIGNING_KEY_ID", "signing-key-1");
  vi.stubEnv("MUX_SIGNING_PRIVATE_KEY", SIGNING_KEY);
  vi.stubEnv("APP_ORIGINS", "http://localhost:3000, http://localhost:3002");
  vi.stubEnv("CONVEX_SITE_URL", "https://test-deployment.convex.site");
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function drain(t: Test): Promise<void> {
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
}

// ---- Webhooks, signed as Mux signs them (see live/webhooks.test.ts) ----

const encoder = new TextEncoder();

async function sign(body: string): Promise<string> {
  const ts = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey("raw", encoder.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`${ts}.${body}`)));
  return `t=${ts},v1=${Array.from(signature, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

let seq = 0;
type MuxEvent = { id: string; type: string; created_at: string; data: Record<string, unknown> };

async function deliver(t: Test, event: MuxEvent): Promise<void> {
  const body = JSON.stringify(event);
  const response = await t.fetch("/webhooks/mux", {
    method: "POST",
    headers: { "content-type": "application/json", "mux-signature": await sign(body) },
    body,
  });
  expect(response.status).toBe(200);
  await drain(t);
}

/** A `video.upload.*` event: the whole upload in `data`, its URL included, as Mux sends it. */
function uploadEvent(kind: string, uploadId: string, assetId: Id<"media_assets">, opts: { muxAssetId?: string } = {}): MuxEvent {
  return {
    id: `evt-${++seq}`,
    type: `video.upload.${kind}`,
    created_at: new Date(Date.now()).toISOString(),
    data: {
      id: uploadId,
      status: kind === "asset_created" ? "asset_created" : kind === "created" ? "waiting" : kind,
      timeout: 3600,
      cors_origin: ORIGIN,
      url: `https://storage.example.test/${uploadId}?sig=${UPLOAD_SECRET}`,
      new_asset_settings: { playback_policies: ["signed"], passthrough: assetId },
      ...(opts.muxAssetId === undefined ? {} : { asset_id: opts.muxAssetId }),
      ...(kind === "errored" ? { error: { type: "invalid_input", message: "Not a video" } } : {}),
    },
  };
}

/** A `video.asset.*` event for an uploaded (not live) asset. */
function assetEvent(
  kind: string,
  assetId: Id<"media_assets"> | string,
  opts: { muxAssetId?: string; uploadId?: string; duration?: number; aspectRatio?: string; playbackIds?: { id: string; policy: string }[] } = {},
): MuxEvent {
  return {
    id: `evt-${++seq}`,
    type: `video.asset.${kind}`,
    created_at: new Date(Date.now()).toISOString(),
    data: {
      id: opts.muxAssetId ?? MUX_ASSET,
      status: kind === "errored" ? "errored" : kind === "ready" ? "ready" : "preparing",
      passthrough: assetId,
      upload_id: opts.uploadId ?? "up-1",
      duration: opts.duration ?? 12.5,
      aspect_ratio: opts.aspectRatio ?? "9:16",
      playback_ids: opts.playbackIds ?? [{ id: PLAYBACK_ID, policy: "signed" }],
      tracks: [
        { type: "video", max_width: 1080, max_height: 1920 },
        { type: "audio", max_channels: 2 },
      ],
      ...(kind === "errored" ? { errors: { type: "invalid_input", messages: ["Not a video"] } } : {}),
    },
  };
}

// ---- The flow ----

const videoFile = { contentType: "video/mp4", size: 5_000_000, origin: ORIGIN };

async function startUpload(as: TestAs): Promise<{ assetId: Id<"media_assets">; uploadUrl: string; uploadId: string }> {
  const { assetId, uploadUrl } = await as.action(api.media.createVideoUpload, videoFile);
  const uploadId = `up-${mux.uploads.size}`;
  return { assetId, uploadUrl, uploadId };
}

/** Uploads a video and posts it (status `processing`); Mux hasn't finished with it. */
async function postVideo(
  t: Test,
  as: TestAs,
  opts: { visibility?: "public" | "followers" | "private"; text?: string } = {},
): Promise<{ postId: Id<"posts">; assetId: Id<"media_assets">; uploadId: string }> {
  const { assetId, uploadId } = await startUpload(as);
  const postId = await as.mutation(api.posts.create, {
    type: "video",
    mediaIds: [assetId],
    visibility: opts.visibility ?? "public",
    ...(opts.text === undefined ? {} : { text: opts.text }),
  });
  await drain(t);
  return { postId, assetId, uploadId };
}

/** Mux finishes: the upload makes an asset, which becomes ready. */
async function muxFinishes(t: Test, assetId: Id<"media_assets">, uploadId: string): Promise<void> {
  await deliver(t, uploadEvent("asset_created", uploadId, assetId, { muxAssetId: MUX_ASSET }));
  await deliver(t, assetEvent("created", assetId, { uploadId }));
  await deliver(t, assetEvent("ready", assetId, { uploadId }));
}

async function postRow(t: Test, postId: Id<"posts">): Promise<Doc<"posts">> {
  return (await t.run((ctx) => ctx.db.get("posts", postId)))!;
}

async function assetRow(t: Test, assetId: Id<"media_assets">): Promise<Doc<"media_assets">> {
  return (await t.run((ctx) => ctx.db.get("media_assets", assetId)))!;
}

async function feedPostIds(as: TestAs): Promise<Id<"posts">[]> {
  const page = await as.query(api.feed.following, { paginationOpts: { numItems: 50, cursor: null } });
  return page.page.map((post) => post.postId);
}

async function reelIds(t: Test): Promise<Id<"posts">[]> {
  const page = await t.query(api.reels.feed, { paginationOpts: { numItems: 50, cursor: null } });
  return page.page.map((post) => post.postId);
}

/** What the processor recorded for one delivered event. */
async function outcomeOf(t: Test, eventId: string) {
  const rows = await t.run((ctx) => ctx.db.query("webhook_events").collect());
  return rows.find((row) => row.eventId === eventId)?.outcome;
}

async function feedRows(t: Test, userId: Id<"users">): Promise<Id<"posts">[]> {
  const rows = await t.run((ctx) =>
    ctx.db
      .query("feed_items")
      .withIndex("by_user_and_created", (q) => q.eq("userId", userId))
      .collect(),
  );
  return rows.map((row) => row.postId);
}

async function people(t: Test) {
  const ana = await signUp(t, "ana_video");
  const ben = await signUp(t, "ben_follower");
  const cat = await signUp(t, "cat_stranger");
  await ben.as.mutation(api.follows.follow, { userId: ana.userId });
  await drain(t);
  return { ana, ben, cat };
}

function decode(token: string) {
  const [header, payload, signature] = token.split(".") as [string, string, string];
  const json = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  const valid = verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url"));
  return { header: json(header), payload: json(payload), valid };
}

describe("createVideoUpload", () => {
  test("creates a signed-only Mux direct upload for the app origin, passthrough = the asset", async () => {
    const t = setup();
    const { as, userId } = await signUp(t, "ana_video");
    const { assetId, uploadUrl } = await as.action(api.media.createVideoUpload, videoFile);

    expect(uploadUrl).toContain(UPLOAD_SECRET);
    expect(mux.paths()).toEqual(["POST /video/v1/uploads"]);
    expect(mux.calls[0]?.body).toMatchObject({
      cors_origin: ORIGIN,
      new_asset_settings: { playback_policies: ["signed"], passthrough: assetId },
    });
    const asset = await assetRow(t, assetId);
    expect(asset).toMatchObject({ ownerId: userId, kind: "video", status: "pending", contentType: "video/mp4", size: 5_000_000, muxUploadId: "up-1" });
    expect(asset.muxPlaybackId).toBeUndefined();
  });

  test("origin not in APP_ORIGINS refused", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana_video");
    for (const origin of ["https://evil.example", "http://localhost:3001", "http://localhost:3000/", ""]) {
      expect(await errorCode(as.action(api.media.createVideoUpload, { ...videoFile, origin }))).toBe("VALIDATION");
    }
    // The second listed origin works (the list is trimmed).
    await as.action(api.media.createVideoUpload, { ...videoFile, origin: "http://localhost:3002" });
    expect(mux.calls).toHaveLength(1);
    expect(mux.calls[0]?.body).toMatchObject({ cors_origin: "http://localhost:3002" });

    // Without APP_ORIGINS nothing is allowed.
    vi.stubEnv("APP_ORIGINS", "");
    expect(await errorCode(as.action(api.media.createVideoUpload, videoFile))).toBe("VALIDATION");
    expect(mux.calls).toHaveLength(1);
    const assets = await t.run((ctx) => ctx.db.query("media_assets").collect());
    expect(assets).toHaveLength(1);
  });

  test("oversize or non-video refused", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana_video");
    for (const file of [
      { contentType: "video/mp4", size: VIDEO_MAX_BYTES + 1 },
      { contentType: "image/png", size: 1000 },
      { contentType: "application/octet-stream", size: 1000 },
      { contentType: "video/mp4", size: 0 },
      { contentType: "video/mp4", size: 1.5 },
    ]) {
      expect(await errorCode(as.action(api.media.createVideoUpload, { ...file, origin: ORIGIN }))).toBe("VALIDATION");
    }
    // Exactly 2 GB is fine.
    await as.action(api.media.createVideoUpload, { contentType: "video/quicktime", size: VIDEO_MAX_BYTES, origin: ORIGIN });
    expect(mux.calls).toHaveLength(1);
  });

  test("signed out is refused, and a Mux failure leaves the asset failed", async () => {
    const t = setup();
    expect(await errorCode(t.action(api.media.createVideoUpload, videoFile))).toBe("UNAUTHENTICATED");
    const { as } = await signUp(t, "ana_video");
    mux.state.failCreate = true;
    await expect(as.action(api.media.createVideoUpload, videoFile)).rejects.toThrow();
    const assets = await t.run((ctx) => ctx.db.query("media_assets").collect());
    expect(assets).toHaveLength(1);
    expect(assets[0]?.status).toBe("failed");
  });

  test("mirrored upload has no url", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana_video");
    const { assetId, uploadId, uploadUrl } = await startUpload(as);
    expect(uploadUrl).toContain(UPLOAD_SECRET);
    await deliver(t, uploadEvent("created", uploadId, assetId));
    await deliver(t, uploadEvent("asset_created", uploadId, assetId, { muxAssetId: MUX_ASSET }));

    const mirror = await t.query(components.mux.catalog.listUploads, { limit: 100 });
    expect(mirror).toHaveLength(1);
    expect(mirror[0]).toMatchObject({ muxUploadId: uploadId, assetId: MUX_ASSET });
    expect(mirror[0]?.uploadUrl).toBeUndefined();
    const everything = JSON.stringify({
      mirror,
      app: await t.run(async (ctx) => ({
        media_assets: await ctx.db.query("media_assets").collect(),
        webhook_events: await ctx.db.query("webhook_events").collect(),
        scheduled: await ctx.db.system.query("_scheduled_functions").collect(),
      })),
    });
    expect(everything).not.toContain(UPLOAD_SECRET);
    expect(everything).not.toContain("storage.example.test");
  });
});

describe("video posts", () => {
  test("video post invisible to others while processing", async () => {
    const t = setup();
    const { ana, ben, cat } = await people(t);
    const { postId } = await postVideo(t, ana.as, { text: "My first #clip" });

    expect((await postRow(t, postId)).status).toBe("processing");
    const own = await ana.as.query(api.posts.get, { postId });
    expect(own).toMatchObject({ type: "video", status: "processing", text: "My first #clip", media: [], video: { aspectRatio: null, durationSeconds: null } });
    // Only the author has it: in their feed and on their profile.
    expect(await feedPostIds(ana.as)).toEqual([postId]);
    for (const viewer of [ben.as, cat.as, t]) {
      expect(await viewer.query(api.posts.get, { postId })).toBeNull();
      const profile = await viewer.query(api.posts.listByAuthor, { userId: ana.userId, paginationOpts: { numItems: 10, cursor: null } });
      expect(profile.page).toEqual([]);
    }
    expect(await feedRows(t, ben.userId)).toEqual([]);
    expect(await feedPostIds(ben.as)).toEqual([]);
    // Nobody can react to it or repost it.
    expect(await errorCode(ben.as.mutation(api.reposts.create, { postId }))).toBe("NOT_FOUND");
    expect(await errorCode(ben.as.mutation(api.bookmarks.add, { postId }))).toBe("NOT_FOUND");
    // Its hashtags wait for it to be published.
    const tags = await t.run((ctx) => ctx.db.query("post_hashtags").collect());
    expect(tags).toEqual([]);
  });

  test("the Media tab shows a video to its author while processing, to everyone once ready, to nobody once failed", async () => {
    const t = setup();
    const { ana, cat } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as);
    const media = async (as: TestAs | Test) =>
      (await as.query(api.posts.listMediaByAuthor, { userId: ana.userId, paginationOpts: { numItems: 10, cursor: null } })).page;
    const tile = { postId, type: "video", imageUrl: null, mediaCount: 1, createdAt: expect.any(Number) };
    expect(await media(ana.as)).toEqual([{ ...tile, processing: true, durationSeconds: null }]);
    expect(await media(cat.as)).toEqual([]);
    await muxFinishes(t, assetId, uploadId);
    for (const viewer of [ana.as, cat.as, t]) {
      const page = await media(viewer);
      expect(page).toEqual([{ ...tile, processing: false, durationSeconds: 12.5 }]);
      expect(JSON.stringify(page)).not.toContain(PLAYBACK_ID);
    }
    await t.run((ctx) => ctx.db.patch("posts", postId, { status: "failed" }));
    expect(await media(ana.as)).toEqual([]);
  });

  test("asset.ready publishes and fans out", async () => {
    const t = setup();
    const { ana, ben } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as, { text: "My first #clip" });
    await muxFinishes(t, assetId, uploadId);

    expect((await postRow(t, postId)).status).toBe("published");
    expect(await assetRow(t, assetId)).toMatchObject({
      status: "ready",
      muxAssetId: MUX_ASSET,
      muxPlaybackId: PLAYBACK_ID,
      durationSeconds: 12.5,
      aspectRatio: 9 / 16,
      width: 1080,
      height: 1920,
    });
    expect(await feedPostIds(ben.as)).toEqual([postId]);
    expect(await ben.as.query(api.posts.get, { postId })).toMatchObject({ status: "published", video: { aspectRatio: 9 / 16, durationSeconds: 12.5 } });
    expect(await ben.as.query(api.posts.count, { userId: ana.userId })).toBe(1);
    const tags = await t.run((ctx) => ctx.db.query("post_hashtags").collect());
    expect(tags.map((row) => row.tag)).toEqual(["clip"]);
    // Mirrored too.
    const assets = await t.query(components.mux.catalog.listAssets, { limit: 10 });
    expect(assets.map((asset: { muxAssetId: string }) => asset.muxAssetId)).toEqual([MUX_ASSET]);
  });

  test("a video Mux finished before it was posted is published at once", async () => {
    const t = setup();
    const { ana, ben } = await people(t);
    const { assetId, uploadId } = await startUpload(ana.as);
    await muxFinishes(t, assetId, uploadId);
    const postId = await ana.as.mutation(api.posts.create, { type: "video", mediaIds: [assetId], visibility: "public" });
    await drain(t);
    expect((await postRow(t, postId)).status).toBe("published");
    expect(await feedPostIds(ben.as)).toEqual([postId]);
    expect(await ben.as.query(api.posts.count, { userId: ana.userId })).toBe(1);
  });

  test("asset.errored marks post failed", async () => {
    const t = setup();
    const { ana, ben } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as);
    await deliver(t, uploadEvent("asset_created", uploadId, assetId, { muxAssetId: MUX_ASSET }));
    await deliver(t, assetEvent("errored", assetId, { uploadId }));

    expect((await postRow(t, postId)).status).toBe("failed");
    expect((await assetRow(t, assetId)).status).toBe("failed");
    expect(await ana.as.query(api.posts.get, { postId })).toMatchObject({ status: "failed" });
    expect(await ben.as.query(api.posts.get, { postId })).toBeNull();
    expect(await feedRows(t, ben.userId)).toEqual([]);
    // A late `ready` doesn't bring it back.
    await deliver(t, assetEvent("ready", assetId, { uploadId }));
    expect((await postRow(t, postId)).status).toBe("failed");
    expect((await assetRow(t, assetId)).status).toBe("failed");
    expect(await ana.as.query(api.posts.count, { userId: ana.userId })).toBe(0);
    // The author can delete it.
    await ana.as.mutation(api.posts.remove, { postId });
    expect(await ana.as.query(api.posts.get, { postId })).toBeNull();
  });

  test("errored after ready leaves the published video alone", async () => {
    const t = setup();
    const { ana, ben } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as);
    await muxFinishes(t, assetId, uploadId);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const errored = assetEvent("errored", assetId, { uploadId });
    await deliver(t, errored);

    expect((await assetRow(t, assetId)).status).toBe("ready");
    expect((await postRow(t, postId)).status).toBe("published");
    expect((await ben.as.action(api.posts.getVideoPlayback, { postId })).playbackId).toBe(PLAYBACK_ID);
    const rows = await t.run((ctx) => ctx.db.query("webhook_events").collect());
    expect(rows.find((row) => row.eventId === errored.id)?.outcome).toBe("no_change");
    expect(log.mock.calls.map((call) => call.join(" ")).join("\n")).toContain(errored.id);
  });

  test("asset_created after ready changes nothing", async () => {
    const t = setup();
    const { ana, ben } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as);
    await muxFinishes(t, assetId, uploadId);
    const before = await assetRow(t, assetId);
    await deliver(t, uploadEvent("asset_created", uploadId, assetId, { muxAssetId: MUX_ASSET }));
    await deliver(t, assetEvent("created", assetId, { uploadId }));

    expect(await assetRow(t, assetId)).toEqual(before);
    expect((await postRow(t, postId)).status).toBe("published");
    expect(await feedRows(t, ben.userId)).toEqual([postId]);
    expect(await ana.as.query(api.posts.count, { userId: ana.userId })).toBe(1);
  });

  test("upload errored marks the post failed", async () => {
    const t = setup();
    const { ana } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as);
    await deliver(t, uploadEvent("errored", uploadId, assetId));
    expect((await postRow(t, postId)).status).toBe("failed");
    expect((await assetRow(t, assetId)).status).toBe("failed");
  });

  test("upload cancelled marks failed", async () => {
    const t = setup();
    const { ana, ben } = await people(t);
    const { assetId, uploadId } = await startUpload(ana.as);
    // Someone else can't cancel it, and can't tell it exists.
    expect(await errorCode(ben.as.action(api.media.cancelVideoUpload, { assetId }))).toBe("NOT_FOUND");

    await ana.as.action(api.media.cancelVideoUpload, { assetId });
    expect(mux.paths()).toEqual(["POST /video/v1/uploads", `PUT /video/v1/uploads/${uploadId}/cancel`]);
    expect((await assetRow(t, assetId)).status).toBe("failed");
    // Mux confirms; nothing changes. Cancelling again is harmless.
    await deliver(t, uploadEvent("cancelled", uploadId, assetId));
    await ana.as.action(api.media.cancelVideoUpload, { assetId });
    expect((await assetRow(t, assetId)).status).toBe("failed");
    // A cancelled upload can't be posted.
    expect(await errorCode(ana.as.mutation(api.posts.create, { type: "video", mediaIds: [assetId], visibility: "public" }))).toBe("VALIDATION");

    // A cancel Mux reports itself (another tab, a timeout) fails an attached post too.
    const second = await postVideo(t, ana.as);
    await deliver(t, uploadEvent("cancelled", second.uploadId, second.assetId));
    expect((await postRow(t, second.postId)).status).toBe("failed");

    // Mux refusing the cancel (the upload already finished) still leaves the asset failed.
    const third = await startUpload(ana.as);
    mux.state.failCancel = true;
    await ana.as.action(api.media.cancelVideoUpload, { assetId: third.assetId });
    expect((await assetRow(t, third.assetId)).status).toBe("failed");
  });

  test("a post carries one video and no images, and only your own", async () => {
    const t = setup();
    const { ana, ben } = await people(t);
    const video = await startUpload(ana.as);
    const other = await startUpload(ana.as);
    const image = await t.run((ctx) =>
      ctx.db.insert("media_assets", { ownerId: ana.userId, kind: "image", status: "ready", r2Key: "images/x", contentType: "image/png", size: 10, createdAt: Date.now() }),
    );
    const create = (as: TestAs, type: "video" | "image" | "carousel", mediaIds: Id<"media_assets">[]) =>
      as.mutation(api.posts.create, { type, mediaIds, visibility: "public" });
    expect(await errorCode(create(ana.as, "video", []))).toBe("VALIDATION");
    expect(await errorCode(create(ana.as, "video", [video.assetId, other.assetId]))).toBe("VALIDATION");
    expect(await errorCode(create(ana.as, "video", [video.assetId, image]))).toBe("VALIDATION");
    expect(await errorCode(create(ana.as, "video", [image]))).toBe("VALIDATION");
    expect(await errorCode(create(ana.as, "image", [video.assetId]))).toBe("VALIDATION");
    expect(await errorCode(create(ana.as, "carousel", [video.assetId, image]))).toBe("VALIDATION");
    expect(await errorCode(create(ben.as, "video", [video.assetId]))).toBe("FORBIDDEN");

    await create(ana.as, "video", [video.assetId]);
    // Each video goes on one post.
    expect(await errorCode(create(ana.as, "video", [video.assetId]))).toBe("VALIDATION");
    // An attached upload is no longer cancellable from the Composer.
    expect(await errorCode(ana.as.action(api.media.cancelVideoUpload, { assetId: video.assetId }))).toBe("VALIDATION");
  });

  test("repeated asset.ready publishes once and counts once", async () => {
    const t = setup();
    const { ana, ben } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as, { text: "#once" });
    await muxFinishes(t, assetId, uploadId);
    const again = assetEvent("ready", assetId, { uploadId });
    await deliver(t, again);
    await deliver(t, { ...again, id: `evt-${++seq}` });
    await deliver(t, assetEvent("ready", assetId, { uploadId }));

    expect(await ana.as.query(api.posts.count, { userId: ana.userId })).toBe(1);
    expect(await feedRows(t, ben.userId)).toEqual([postId]);
    expect(await feedRows(t, ana.userId)).toEqual([postId]);
    const tags = await t.run((ctx) => ctx.db.query("post_hashtags").collect());
    expect(tags).toHaveLength(1);
    // One more published post makes 2, so nothing was counted twice (or below zero).
    await ana.as.mutation(api.posts.create, { type: "text", text: "hello", visibility: "public" });
    expect(await ana.as.query(api.posts.count, { userId: ana.userId })).toBe(2);
  });

  test("a repeated asset.ready that completes the length and shape puts the video in Reels", async () => {
    const t = setup();
    const { ana } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as);
    const complete = assetEvent("ready", assetId, { uploadId });
    const { duration: _duration, aspect_ratio: _ratio, tracks: _tracks, ...unmeasured } = complete.data;
    await deliver(t, { ...complete, id: `evt-${++seq}`, data: unmeasured });
    expect((await postRow(t, postId)).status).toBe("published");
    expect(await reelIds(t)).toEqual([]);

    await deliver(t, complete);
    expect(await reelIds(t)).toEqual([postId]);
    expect(await outcomeOf(t, complete.id)).toBe("no_change");
  });

  test.each([
    ["too long", { duration: 120 }],
    ["landscape", { aspectRatio: "16:9" }],
  ])("a repeated asset.ready that is %s takes the video out of Reels", async (_, change) => {
    const t = setup();
    const { ana } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as);
    await muxFinishes(t, assetId, uploadId);
    expect(await reelIds(t)).toEqual([postId]);

    const again = assetEvent("ready", assetId, { uploadId, ...change });
    await deliver(t, again);
    expect(await reelIds(t)).toEqual([]);
    expect(await outcomeOf(t, again.id)).toBe("no_change");
    expect((await postRow(t, postId)).status).toBe("published");
  });

  test("a deleted processing post is never published", async () => {
    const t = setup();
    const { ana, ben } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as);
    await ana.as.mutation(api.posts.remove, { postId });
    await muxFinishes(t, assetId, uploadId);
    const post = await postRow(t, postId);
    expect(post.status).toBe("processing");
    expect(post.deletedAt).toBeDefined();
    expect(await feedRows(t, ben.userId)).toEqual([]);
    await ana.as.mutation(api.posts.create, { type: "text", text: "hello", visibility: "public" });
    expect(await ana.as.query(api.posts.count, { userId: ana.userId })).toBe(1);
  });

  test("an asset event that matches nothing is logged as unknown_asset", async () => {
    const t = setup();
    await signUp(t, "ana_video");
    await deliver(t, assetEvent("ready", "not-an-asset", { muxAssetId: "mux-other" }));
    const rows = await t.run((ctx) => ctx.db.query("webhook_events").collect());
    expect(rows.map((row) => row.outcome)).toEqual(["unknown_asset"]);
  });
});

describe("counts and fan-out", () => {
  test("post counts ignore processing and failed posts", async () => {
    const t = setup();
    const { ana, ben } = await people(t);
    const count = (as: TestAs) => as.query(api.posts.count, { userId: ana.userId });

    const processing = await postVideo(t, ana.as);
    expect(await count(ana.as)).toBe(0);
    // A visibility change on it moves no count.
    await ana.as.mutation(api.posts.update, { postId: processing.postId, visibility: "followers" });
    expect(await count(ana.as)).toBe(0);

    const failed = await postVideo(t, ana.as);
    await deliver(t, assetEvent("errored", failed.assetId, { uploadId: failed.uploadId, muxAssetId: "mux-failed" }));
    expect(await count(ana.as)).toBe(0);

    // Removing them takes nothing off (a negative count would hide the next post).
    await ana.as.mutation(api.posts.remove, { postId: processing.postId });
    await ana.as.mutation(api.posts.remove, { postId: failed.postId });
    const published = await postVideo(t, ana.as, { visibility: "followers" });
    await muxFinishes(t, published.assetId, published.uploadId);
    expect(await count(ana.as)).toBe(1);
    expect(await count(ben.as)).toBe(1);
    // A published video's visibility change moves it between counts, as for any post.
    await ana.as.mutation(api.posts.update, { postId: published.postId, visibility: "private" });
    expect(await count(ana.as)).toBe(1);
    expect(await count(ben.as)).toBe(0);
    await ana.as.mutation(api.posts.remove, { postId: published.postId });
    expect(await count(ana.as)).toBe(0);
  });

  test("fan-out skips unpublished posts", async () => {
    const t = setup();
    const { ana, ben } = await people(t);
    const { postId } = await postVideo(t, ana.as);
    await t.mutation(internal.feed.fanout.fanOutPost, { postId });
    await drain(t);
    expect(await feedRows(t, ana.userId)).toEqual([postId]);
    expect(await feedRows(t, ben.userId)).toEqual([]);
    // A new follower's backfill skips it too.
    const dan = await signUp(t, "dan_new");
    await dan.as.mutation(api.follows.follow, { userId: ana.userId });
    await drain(t);
    expect(await feedRows(t, dan.userId)).toEqual([]);
  });

  test("visibility widening on a processing post fans out nothing until published", async () => {
    const t = setup();
    const { ana, ben } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as, { visibility: "private" });
    await ana.as.mutation(api.posts.update, { postId, visibility: "public", text: "now #public" });
    await drain(t);
    const stored = await postRow(t, postId);
    expect(stored).toMatchObject({ visibility: "public", status: "processing", text: "now #public" });
    expect(await feedRows(t, ben.userId)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("post_hashtags").collect())).toEqual([]);

    await muxFinishes(t, assetId, uploadId);
    expect(await feedPostIds(ben.as)).toEqual([postId]);
    expect(await ben.as.query(api.posts.count, { userId: ana.userId })).toBe(1);
    const tags = await t.run((ctx) => ctx.db.query("post_hashtags").collect());
    expect(tags.map((row) => row.tag)).toEqual(["public"]);
  });
});

describe("playback", () => {
  test("video download re-checks access and signs the MP4 after preparation", async () => {
    const t = setup();
    const { ana, ben, cat } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as, { visibility: "followers" });
    await muxFinishes(t, assetId, uploadId);
    mux.calls.length = 0;

    expect(await errorCode(cat.as.action(api.posts.getVideoDownload, { postId }))).toBe("NOT_FOUND");
    expect(mux.calls).toHaveLength(0);
    expect(await ben.as.action(api.posts.getVideoDownload, { postId })).toEqual({ status: "preparing" });
    expect(await ben.as.action(api.posts.getVideoDownload, { postId })).toEqual({ status: "preparing" });
    expect(mux.calls.filter(({ method }) => method === "POST")).toEqual([
      { method: "POST", path: `/video/v1/assets/${MUX_ASSET}/static-renditions`, body: { resolution: "highest" } },
    ]);

    mux.state.renditionStatus = "ready";
    const result = await ben.as.action(api.posts.getVideoDownload, { postId });
    if (result.status !== "ready") throw new Error("Expected a signed download URL");
    const url = new URL(result.url);
    expect(url.origin + url.pathname).toBe(`https://stream.mux.com/${PLAYBACK_ID}/highest.mp4`);
    expect([...url.searchParams.keys()]).toEqual(["token"]);
    expect(decode(url.searchParams.get("token")!)).toMatchObject({
      valid: true, payload: { sub: PLAYBACK_ID, aud: "v", download: "super-crush-video" },
    });

    await ben.as.mutation(api.follows.unfollow, { userId: ana.userId });
    expect(await errorCode(ben.as.action(api.posts.getVideoDownload, { postId }))).toBe("NOT_FOUND");
  });

  test("no query returns a video playback ID", async () => {
    const t = setup();
    const { ana, ben, cat } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as);
    await muxFinishes(t, assetId, uploadId);
    await ben.as.mutation(api.bookmarks.add, { postId });
    const repostId = await ben.as.mutation(api.reposts.create, { postId });
    await drain(t);

    const results: unknown[] = [];
    for (const viewer of [ana.as, ben.as, cat.as, t]) {
      results.push(await viewer.query(api.posts.get, { postId }));
      results.push(await viewer.query(api.posts.get, { postId: repostId }));
      results.push(await viewer.query(api.posts.listByAuthor, { userId: ana.userId, paginationOpts: { numItems: 10, cursor: null } }));
      results.push(await viewer.query(api.posts.listByAuthor, { userId: ben.userId, paginationOpts: { numItems: 10, cursor: null } }));
    }
    for (const viewer of [ana.as, ben.as, cat.as]) results.push(await viewer.query(api.feed.following, { paginationOpts: { numItems: 10, cursor: null } }));
    results.push(await ben.as.query(api.bookmarks.list, { paginationOpts: { numItems: 10, cursor: null } }));
    const json = JSON.stringify(results);
    expect(json).toContain(postId);
    expect(json).not.toContain(PLAYBACK_ID);
    expect(json).not.toMatch(/playbackId/i);
    expect(json).not.toContain(MUX_ASSET);
  });

  test("getVideoPlayback gives signed tokens lasting the video plus an hour", async () => {
    const t = setup();
    const { ana, ben } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as);
    // While processing: nothing to play yet, even for the author.
    expect(await errorCode(ana.as.action(api.posts.getVideoPlayback, { postId }))).toBe("VALIDATION");
    await muxFinishes(t, assetId, uploadId);
    const before = mux.paths();

    for (const viewer of [ana.as, ben.as, t]) {
      const result = await viewer.action(api.posts.getVideoPlayback, { postId });
      expect(result.playbackId).toBe(PLAYBACK_ID);
      const seconds = Math.ceil(12.5) + 3600;
      expect(result.expiresAt).toBe(Date.now() + seconds * 1000);
      const audiences = [];
      for (const token of [result.tokens.playback, result.tokens.thumbnail, result.tokens.storyboard]) {
        const { header, payload, valid } = decode(token);
        expect(valid).toBe(true);
        expect(header.alg).toBe("RS256");
        expect(payload).toMatchObject({ sub: PLAYBACK_ID, kid: "signing-key-1" });
        expect(payload.exp).toBe(Math.floor(Date.now() / 1000) + seconds);
        audiences.push(payload.aud);
      }
      expect(audiences).toEqual(["v", "t", "s"]);
    }
    // Signing is local: none of it reached Mux.
    expect(mux.paths()).toEqual(before);
  });

  test("getVideoPlayback re-checks access", async () => {
    const t = setup();
    const { ana, ben, cat } = await people(t);
    const { postId, assetId, uploadId } = await postVideo(t, ana.as, { visibility: "followers" });
    await muxFinishes(t, assetId, uploadId);

    expect((await ben.as.action(api.posts.getVideoPlayback, { postId })).playbackId).toBe(PLAYBACK_ID);
    expect(await errorCode(cat.as.action(api.posts.getVideoPlayback, { postId }))).toBe("NOT_FOUND");
    expect(await errorCode(t.action(api.posts.getVideoPlayback, { postId }))).toBe("NOT_FOUND");

    await ben.as.mutation(api.follows.unfollow, { userId: ana.userId });
    expect(await errorCode(ben.as.action(api.posts.getVideoPlayback, { postId }))).toBe("NOT_FOUND");
    // A block hides it the same way; so does deleting it.
    await cat.as.mutation(api.follows.follow, { userId: ana.userId });
    await ana.as.mutation(api.blocks.block, { userId: cat.userId });
    expect(await errorCode(cat.as.action(api.posts.getVideoPlayback, { postId }))).toBe("NOT_FOUND");
    await ana.as.mutation(api.posts.remove, { postId });
    expect(await errorCode(ana.as.action(api.posts.getVideoPlayback, { postId }))).toBe("NOT_FOUND");

    // Not a video post: nothing to play.
    const textId = await ana.as.mutation(api.posts.create, { type: "text", text: "hi", visibility: "public" });
    expect(await errorCode(ana.as.action(api.posts.getVideoPlayback, { postId: textId }))).toBe("VALIDATION");
  });
});
