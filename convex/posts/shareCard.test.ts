// @vitest-environment node
// Node, as in production: sharp is a native module.
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { setup, signUp } from "../test/helpers.testing";
import type { ShareCard } from "./share";
import { drawShareCard } from "./shareCardImage";

const author = { displayName: "Ana Cruz", username: "ana", verified: true, avatarUrl: null };
const base: ShareCard = { author, text: "Golden hour", picture: null, badge: null };
const photo = () => sharp({ create: { width: 900, height: 1600, channels: 3, background: "#22aa55" } }).webp().toBuffer();

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Whether every pixel of the panel's right edge strip is white: nothing ran past the content's margin. */
async function rightMarginIsClear(jpeg: Buffer): Promise<boolean> {
  // stats() reads its input before any crop, so the strip is cut out first.
  const strip = await sharp(jpeg).extract({ left: 1122, top: 90, width: 20, height: 440 }).png().toBuffer();
  const { channels } = await sharp(strip).stats();
  return channels.every((channel) => channel.min > 235);
}

describe("drawShareCard", () => {
  test.each<[string, Partial<ShareCard>, boolean]>([
    ["text", {}, false],
    ["no text and no picture", { text: "" }, false],
    ["a photo", { picture: { kind: "image", url: "x" } }, true],
    ["only a photo", { text: "", picture: { kind: "image", url: "x" } }, true],
    ["a video", { picture: { kind: "video", playbackId: "x" } }, true],
    ["a live badge", { badge: "LIVE" }, true],
    ["one unbroken word", { text: "x".repeat(420) }, true],
    ["many lines", { text: "line\n".repeat(80) }, false],
    ["emoji whose art can't be fetched", { text: "Hi 🌅" }, false],
    ["a long name", { author: { ...author, displayName: "W".repeat(50), username: "w".repeat(30) } }, true],
  ])("%s", async (_name, card, withPicture) => {
    const jpeg = await drawShareCard({ card: { ...base, ...card }, avatar: null, picture: withPicture ? await photo() : null });
    expect(await sharp(jpeg).metadata()).toMatchObject({ format: "jpeg", width: 1200, height: 630 });
    expect(jpeg.length).toBeLessThan(600_000);
    expect(await rightMarginIsClear(jpeg)).toBe(true);
  });

  test("an unreadable picture is left out", async () => {
    const card: ShareCard = { ...base, picture: { kind: "image", url: "x" } };
    const broken = await drawShareCard({ card, avatar: Buffer.from("nope"), picture: Buffer.from("nope") });
    expect(broken.equals(await drawShareCard({ card, avatar: null, picture: null }))).toBe(true);
  });
});

describe("GET /share/<postId>", () => {
  test("serves a public post's card, and nothing once it is restricted", async () => {
    vi.stubEnv("CONVEX_SITE_URL", "https://test-deployment.convex.site");
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await ana.as.mutation(api.posts.create, { type: "text", text: "Hello", visibility: "public" });
    const served = await t.fetch(`/share/${postId}`, { method: "GET" });
    expect(served.status).toBe(200);
    expect(served.headers.get("Content-Type")).toBe("image/jpeg");
    expect(served.headers.get("Cache-Control")).toBe("no-store");
    expect(await sharp(await served.arrayBuffer()).metadata()).toMatchObject({ width: 1200, height: 630 });

    await ana.as.mutation(api.posts.update, { postId, visibility: "followers" });
    expect((await t.fetch(`/share/${postId}`, { method: "GET" })).status).toBe(404);
    expect((await t.fetch("/share/nope", { method: "GET" })).status).toBe(404);
  });

  test("stops drawing one post over and over", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await ana.as.mutation(api.posts.create, { type: "text", text: "Hello", visibility: "public" });
    const statuses: number[] = [];
    for (let i = 0; i < 25; i++) statuses.push((await t.fetch(`/share/${postId}`, { method: "GET" })).status);
    expect(statuses.slice(0, 20).every((status) => status === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  }, 20_000);
});
