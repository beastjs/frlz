// @vitest-environment node
// The Mux provider with the real `@mux/ts` SDK and a mocked fetch: no test reaches Mux.
import { createHmac, generateKeyPairSync, verify } from "node:crypto";
import Mux from "@mux/ts";
import { describe, expect, test } from "vitest";
import { stripSecrets } from "./sanitize";
import { createMuxProvider } from "./service";
import { MUX_RTMP_URL } from "./types";
import { parseMuxEvent, verifyMuxWebhook, WebhookPayloadError, WebhookSignatureError } from "./webhooks";

const SECRET = "whsec-test";

function sign(body: string, timestamp: number, secret = SECRET): string {
  const hmac = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${hmac}`;
}

const eventBody = JSON.stringify({
  id: "evt-1",
  type: "video.live_stream.active",
  created_at: "2026-11-26T10:00:00.000Z",
  data: { id: "ls-1", status: "active", stream_key: "sk-test-123" },
});

describe("verifyMuxWebhook", () => {
  const now = Date.parse("2026-11-26T10:00:05.000Z");
  const ts = Math.floor(now / 1000);

  test("valid signature passes", async () => {
    const event = await verifyMuxWebhook(new Headers({ "mux-signature": sign(eventBody, ts) }), eventBody, SECRET, now);
    expect(event).toMatchObject({ id: "evt-1", type: "video.live_stream.active", objectId: "ls-1" });
    expect(event.createdAt).toBe(Date.parse("2026-11-26T10:00:00.000Z"));
  });

  test("any of several v1 signatures may match (secret rotation)", async () => {
    const good = sign(eventBody, ts).split("v1=")[1];
    const header = `t=${ts},v1=${"ab".repeat(32)},v1=${good}`;
    await expect(verifyMuxWebhook(new Headers({ "mux-signature": header }), eventBody, SECRET, now)).resolves.toBeDefined();
  });

  test("tampered body fails", async () => {
    const header = sign(eventBody, ts);
    const tampered = eventBody.replace("active", "idle");
    await expect(verifyMuxWebhook(new Headers({ "mux-signature": header }), tampered, SECRET, now)).rejects.toBeInstanceOf(
      WebhookSignatureError,
    );
  });

  test("wrong secret fails", async () => {
    const header = sign(eventBody, ts, "another-secret");
    await expect(verifyMuxWebhook(new Headers({ "mux-signature": header }), eventBody, SECRET, now)).rejects.toBeInstanceOf(
      WebhookSignatureError,
    );
  });

  test("stale timestamp fails", async () => {
    const stale = ts - 301;
    const header = sign(eventBody, stale);
    await expect(verifyMuxWebhook(new Headers({ "mux-signature": header }), eventBody, SECRET, now)).rejects.toThrow(/tolerance/);
    // 300 s old is still inside the window.
    await expect(
      verifyMuxWebhook(new Headers({ "mux-signature": sign(eventBody, ts - 300) }), eventBody, SECRET, now),
    ).resolves.toBeDefined();
  });

  test("future timestamp fails", async () => {
    const header = sign(eventBody, ts + 301);
    await expect(verifyMuxWebhook(new Headers({ "mux-signature": header }), eventBody, SECRET, now)).rejects.toThrow(/tolerance/);
  });

  test("missing or malformed header fails", async () => {
    for (const headers of [new Headers(), new Headers({ "mux-signature": "garbage" }), new Headers({ "mux-signature": `t=${ts}` })]) {
      await expect(verifyMuxWebhook(headers, eventBody, SECRET, now)).rejects.toBeInstanceOf(WebhookSignatureError);
    }
  });

  test("no secret configured fails closed", async () => {
    await expect(verifyMuxWebhook(new Headers({ "mux-signature": sign(eventBody, ts, "") }), eventBody, "", now)).rejects.toBeInstanceOf(
      WebhookSignatureError,
    );
  });

  test("a signed body that isn't an event is a payload error", () => {
    expect(() => parseMuxEvent("not json")).toThrow(WebhookPayloadError);
    expect(() => parseMuxEvent(JSON.stringify({ type: "x" }))).toThrow(WebhookPayloadError);
  });
});

describe("stripSecrets", () => {
  test("removes stream keys, passphrases and *secret* keys at any depth, without changing the input", () => {
    const payload = {
      id: "ls-1",
      stream_key: "sk-test-123",
      srt_passphrase: "pass",
      playback_ids: [{ id: "pb-1", policy: "public" }],
      simulcast_targets: [{ id: "st-1", url: "rtmp://x", stream_key: "sk-test-123", streamKey: "sk-test-123" }],
      nested: { deep: { webhook_secret: "s", ok: 1, backup_stream_key: "sk-test-123" } },
    };
    const clean = stripSecrets(payload);
    expect(JSON.stringify(clean)).not.toContain("sk-test-123");
    expect(JSON.stringify(clean)).not.toMatch(/stream_?key|secret|passphrase/i);
    expect(clean).toEqual({
      id: "ls-1",
      playback_ids: [{ id: "pb-1", policy: "public" }],
      simulcast_targets: [{ id: "st-1", url: "rtmp://x" }],
      nested: { deep: { ok: 1 } },
    });
    expect(payload.stream_key).toBe("sk-test-123");
    expect(payload.simulcast_targets[0]?.stream_key).toBe("sk-test-123");
  });
});

describe("stripSecrets on direct uploads (Task 16)", () => {
  const url = "https://storage.example.test/up-1?sig=capability";
  test("removes an upload's url, alone or as a webhook's data, and keeps other urls", () => {
    const upload = { id: "up-1", status: "waiting", timeout: 3600, cors_origin: "http://localhost:3000", url, new_asset_settings: { passthrough: "a" } };
    expect(stripSecrets(upload)).toEqual({ id: "up-1", status: "waiting", timeout: 3600, cors_origin: "http://localhost:3000", new_asset_settings: { passthrough: "a" } });
    // Without cors_origin it is still an upload (timeout + new_asset_settings).
    const { cors_origin: _drop, ...noOrigin } = upload;
    expect(JSON.stringify(stripSecrets(noOrigin))).not.toContain("capability");
    // As a webhook event's data, whatever fields it has.
    const event = { id: "evt-1", type: "video.upload.created", data: { id: "up-1", url } };
    expect(JSON.stringify(stripSecrets(event))).not.toContain("capability");
    expect(stripSecrets(event)).toEqual({ id: "evt-1", type: "video.upload.created", data: { id: "up-1" } });
    // A simulcast target's url isn't an upload's.
    const stream = { id: "ls-1", new_asset_settings: {}, simulcast_targets: [{ id: "st-1", url: "rtmp://x" }] };
    expect(stripSecrets(stream)).toEqual(stream);
    expect(upload.url).toBe(url);
  });
});

type Captured = { method: string; url: string; body: unknown };

function mockFetch(respond: (req: Captured) => unknown) {
  const calls: Captured[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const raw = init?.body;
    const req: Captured = { method: init?.method ?? "GET", url, body: typeof raw === "string" && raw !== "" ? JSON.parse(raw) : undefined };
    calls.push(req);
    return new Response(JSON.stringify(respond(req)), { status: 201, headers: { "content-type": "application/json" } });
  };
  return { fetch, calls };
}

const liveStream = {
  id: "ls-1",
  status: "idle",
  stream_key: "sk-test-123",
  reconnect_window: 60,
  latency_mode: "low",
  playback_ids: [
    { id: "pb-public", policy: "public" },
    { id: "pb-signed", policy: "signed" },
  ],
  simulcast_targets: [{ id: "st-1", stream_key: "sk-test-123", url: "rtmp://x" }],
};

describe("createStream", () => {
  test("createStream sends reconnect_window 60 and signed-only playback (C1)", async () => {
    const { fetch, calls } = mockFetch(() => ({ data: liveStream }));
    const provider = createMuxProvider(new Mux({ tokenId: "id", tokenSecret: "secret", fetch, maxRetries: 0, logLevel: "off" }));

    const result = await provider.createStream({ passthrough: "user-1" });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "POST", url: "https://api.mux.com/video/v1/live-streams" });
    expect(calls[0]?.body).toEqual({
      playback_policies: ["signed"],
      reconnect_window: 60,
      latency_mode: "low",
      new_asset_settings: { playback_policies: ["signed"] },
      passthrough: "user-1",
    });
    expect(result).toMatchObject({ liveStreamId: "ls-1", signedPlaybackId: "pb-signed" });
    expect(result).not.toHaveProperty("publicPlaybackId");
    // The result (mirror copy included) never carries the key.
    expect(JSON.stringify(result)).not.toContain("sk-test-123");
    expect(JSON.stringify(result)).not.toMatch(/stream_?key/i);
  });

  test("createStream never retries, so a timed-out POST can't make a second stream", async () => {
    const calls: string[] = [];
    const fetch = async (input: string | URL | Request): Promise<Response> => {
      calls.push(String(input));
      return new Response(JSON.stringify({ error: { type: "server_error" } }), { status: 500, headers: { "content-type": "application/json" } });
    };
    // The client itself would retry twice; createStream must override that.
    const provider = createMuxProvider(new Mux({ tokenId: "id", tokenSecret: "secret", fetch, maxRetries: 2, logLevel: "off" }));
    await expect(provider.createStream({})).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  test("a stream without a signed playback ID is an error", async () => {
    const { fetch } = mockFetch(() => ({ data: { ...liveStream, playback_ids: [{ id: "pb-public", policy: "public" }] } }));
    const provider = createMuxProvider(new Mux({ tokenId: "id", tokenSecret: "secret", fetch, maxRetries: 0, logLevel: "off" }));
    await expect(provider.createStream({})).rejects.toThrow(/playback ID/);
  });

  test("removePublicPlaybackIds deletes every public playback ID of a stream and keeps the signed one", async () => {
    const twoPublic = { ...liveStream, playback_ids: [...liveStream.playback_ids, { id: "pb-public-2", policy: "public" }] };
    const { fetch, calls } = mockFetch(() => ({ data: twoPublic }));
    const provider = createMuxProvider(new Mux({ tokenId: "id", tokenSecret: "secret", fetch, maxRetries: 0, logLevel: "off" }));
    expect(await provider.removePublicPlaybackIds("ls-1")).toEqual(["pb-public", "pb-public-2"]);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET https://api.mux.com/video/v1/live-streams/ls-1",
      "DELETE https://api.mux.com/video/v1/live-streams/ls-1/playback-ids/pb-public",
      "DELETE https://api.mux.com/video/v1/live-streams/ls-1/playback-ids/pb-public-2",
    ]);
  });

  test("getStreamKey reads the key and resetStreamKey rotates it", async () => {
    const { fetch, calls } = mockFetch((req) =>
      req.url.endsWith("/reset-stream-key") ? { data: { ...liveStream, stream_key: "sk-test-456" } } : { data: liveStream },
    );
    const provider = createMuxProvider(new Mux({ tokenId: "id", tokenSecret: "secret", fetch, maxRetries: 0, logLevel: "off" }));
    expect(await provider.getStreamKey("ls-1")).toBe("sk-test-123");
    expect(await provider.resetStreamKey("ls-1")).toBe("sk-test-456");
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET https://api.mux.com/video/v1/live-streams/ls-1",
      "POST https://api.mux.com/video/v1/live-streams/ls-1/reset-stream-key",
    ]);
  });

  test("the RTMP URL is Mux's global RTMPS ingest", () => {
    expect(MUX_RTMP_URL).toBe("rtmps://global-live.mux.com:443/app");
  });
});

describe("direct uploads (Task 16)", () => {
  test("createDirectUpload is signed-only with the origin and passthrough, never retried, and its mirror has no url", async () => {
    const upload = { id: "up-1", status: "waiting", timeout: 21600, cors_origin: "http://localhost:3000", url: "https://storage.example.test/up-1?sig=capability" };
    const { fetch, calls } = mockFetch(() => ({ data: upload }));
    const provider = createMuxProvider(new Mux({ tokenId: "id", tokenSecret: "secret", fetch, maxRetries: 2, logLevel: "off" }));
    const result = await provider.createDirectUpload({ corsOrigin: "http://localhost:3000", passthrough: "asset-1" });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["POST https://api.mux.com/video/v1/uploads"]);
    expect(calls[0]?.body).toEqual({
      cors_origin: "http://localhost:3000",
      timeout: 21600,
      new_asset_settings: { playback_policies: ["signed"], passthrough: "asset-1" },
    });
    expect(result.uploadId).toBe("up-1");
    expect(result.uploadUrl).toBe(upload.url);
    expect(JSON.stringify(result.mirror)).not.toContain("capability");
  });

  test("cancelDirectUpload PUTs the cancel", async () => {
    const { fetch, calls } = mockFetch(() => ({ data: { id: "up-1", status: "cancelled" } }));
    const provider = createMuxProvider(new Mux({ tokenId: "id", tokenSecret: "secret", fetch, maxRetries: 0, logLevel: "off" }));
    await provider.cancelDirectUpload("up-1");
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["PUT https://api.mux.com/video/v1/uploads/up-1/cancel"]);
  });
});

describe("createPlaybackToken", () => {
  // Mux hands out its signing key as a base64-encoded PKCS#1 PEM.
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pkcs1 = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
  const provider = createMuxProvider(
    new Mux({
      tokenId: "id",
      tokenSecret: "secret",
      jwtSigningKey: "signing-key-1",
      jwtPrivateKey: Buffer.from(pkcs1).toString("base64"),
      fetch: async () => {
        throw new Error("signing must not hit the network");
      },
      logLevel: "off",
    }),
  );

  function decode(token: string) {
    const [header, payload, signature] = token.split(".") as [string, string, string];
    const json = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    const valid = verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url"));
    return { header: json(header), payload: json(payload), valid };
  }

  test('playback token has kid, aud "v", sub = playbackId, exp ≈ now+3600', async () => {
    const before = Math.floor(Date.now() / 1000);
    const { header, payload, valid } = decode(await provider.createPlaybackToken("pb-signed", { type: "video" }));
    expect(valid).toBe(true);
    expect(header.alg).toBe("RS256");
    expect(payload.kid).toBe("signing-key-1");
    expect(payload.aud).toBe("v");
    expect(payload.sub).toBe("pb-signed");
    expect(payload.exp).toBeGreaterThanOrEqual(before + 3600);
    expect(payload.exp).toBeLessThanOrEqual(before + 3600 + 5);
  });

  test('thumbnail token has aud "t" and honours expiresInSeconds', async () => {
    const before = Math.floor(Date.now() / 1000);
    const { payload, valid } = decode(await provider.createPlaybackToken("pb-signed", { type: "thumbnail", expiresInSeconds: 120 }));
    expect(valid).toBe(true);
    expect(payload.aud).toBe("t");
    expect(payload.exp).toBeGreaterThanOrEqual(before + 120);
    expect(payload.exp).toBeLessThanOrEqual(before + 125);
  });
});
