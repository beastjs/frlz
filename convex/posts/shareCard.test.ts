// @vitest-environment node
// Node, as in production: sharp is a native module.
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { setup, signUp, type Test } from "../test/helpers.testing";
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

/** Whether every pixel of the card's right edge strip is white: nothing ran past the content's margin. */
async function rightMarginIsClear(jpeg: Buffer): Promise<boolean> {
  // stats() reads its input before any crop, so the strip is cut out first.
  const strip = await sharp(jpeg).extract({ left: 1144, top: 0, width: 56, height: 630 }).png().toBuffer();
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
    const { image: jpeg } = await drawShareCard({ card: { ...base, ...card }, avatar: null, picture: withPicture ? await photo() : null });
    expect(await sharp(jpeg).metadata()).toMatchObject({ format: "jpeg", width: 1200, height: 630 });
    expect(jpeg.length).toBeLessThan(600_000);
    expect(await rightMarginIsClear(jpeg)).toBe(true);
  });

  test("an unreadable picture is left out", async () => {
    const card: ShareCard = { ...base, picture: { kind: "image", url: "x" } };
    const broken = await drawShareCard({ card, avatar: Buffer.from("nope"), picture: Buffer.from("nope") });
    const without = await drawShareCard({ card, avatar: null, picture: null });
    expect(broken.image.equals(without.image)).toBe(true);
    // Unreadable stays unreadable; one that didn't load may load next time.
    expect([broken.complete, without.complete]).toEqual([true, false]);
  });

  test("a card is complete unless something couldn't be fetched this time", async () => {
    const draw = async (text: string) => (await drawShareCard({ card: { ...base, text }, avatar: null, picture: null })).complete;
    expect(await draw("Hello")).toBe(true);
    // No such art: trying again won't help.
    expect(await draw("Hi \u{1f305}")).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await draw("Hi \u{1f30a}")).toBe(false);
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
    for (let i = 0; i < 25; i++) {
      await dropStored(t, postId);
      statuses.push((await t.fetch(`/share/${postId}`, { method: "GET" })).status);
    }
    expect(statuses.slice(0, 15).every((status) => status === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  }, 20_000);
});

const storedCards = (t: Test, postId: Id<"posts">) =>
  t.run((ctx) => ctx.db.query("share_cards").withIndex("by_post", (q) => q.eq("postId", postId)).collect());
const files = async (t: Test) => (await t.run((ctx) => ctx.db.system.query("_storage").collect())).length;
async function dropStored(t: Test, postId: Id<"posts">) {
  for (const row of await storedCards(t, postId)) await t.run((ctx) => ctx.db.delete("share_cards", row._id));
}
/** What publishing and editing schedule, run now. */
async function prepare(t: Test, postId: Id<"posts">) {
  await t.mutation(internal.posts.shareCardStore.prepare, { postId });
  await vi.waitFor(async () => {
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.filter(({ name, state }) => /share/i.test(name) && (state.kind === "pending" || state.kind === "inProgress"))).toEqual([]);
  }, 5_000);
}

describe("cards drawn ahead", () => {
  test("a published post's card is served without drawing it again", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await ana.as.mutation(api.posts.create, { type: "text", text: "Hello", visibility: "public" });
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.some(({ name }) => name.includes("shareCardStore"))).toBe(true);
    await prepare(t, postId);
    const [stored] = await storedCards(t, postId);
    expect(stored).toBeDefined();
    // More requests than the drawing limit allows: none of them draws.
    for (let i = 0; i < 25; i++) expect((await t.fetch(`/share/${postId}`, { method: "GET" })).status).toBe(200);
    expect(await storedCards(t, postId)).toEqual([stored]);
  });

  test("an edit replaces the card and its file", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await ana.as.mutation(api.posts.create, { type: "text", text: "First", visibility: "public" });
    await prepare(t, postId);
    const [first] = await storedCards(t, postId);
    await ana.as.mutation(api.posts.update, { postId, text: "Second" });
    await prepare(t, postId);
    const [second, ...rest] = await storedCards(t, postId);
    expect(rest).toEqual([]);
    expect(second!.version).not.toBe(first!.version);
    expect(await files(t)).toBe(1);
  });

  test("a card drawn on request is kept", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await ana.as.mutation(api.posts.create, { type: "text", text: "Hello", visibility: "public" });
    await prepare(t, postId);
    // Older than what the post says now, as after its author's name changes.
    await t.run(async (ctx) => {
      const [row] = await ctx.db.query("share_cards").collect();
      await ctx.db.patch("share_cards", row!._id, { version: "stale" });
    });
    expect((await t.fetch(`/share/${postId}`, { method: "GET" })).status).toBe(200);
    expect((await storedCards(t, postId))[0]!.version).not.toBe("stale");
    expect(await files(t)).toBe(1);
  });

  test("the card and its file go when the post is restricted or deleted", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    for (const restrict of [
      (postId: Id<"posts">) => ana.as.mutation(api.posts.update, { postId, visibility: "followers" as const }),
      (postId: Id<"posts">) => ana.as.mutation(api.posts.remove, { postId }),
    ]) {
      const postId = await ana.as.mutation(api.posts.create, { type: "text", text: `Hello ${restrict}`, visibility: "public" });
      await prepare(t, postId);
      expect(await files(t)).toBe(1);
      await restrict(postId);
      expect(await storedCards(t, postId)).toEqual([]);
      expect(await files(t)).toBe(0);
      expect((await t.fetch(`/share/${postId}`, { method: "GET" })).status).toBe(404);
    }
  });

  test("a card finished after its post changed is thrown away", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await ana.as.mutation(api.posts.create, { type: "text", text: "Hello", visibility: "followers" });
    const imageId = await t.run((ctx) => ctx.storage.store(new Blob(["late"])));
    await t.mutation(internal.posts.shareCardStore.save, { postId, version: "old", imageId });
    expect(await storedCards(t, postId)).toEqual([]);
    expect(await files(t)).toBe(0);
  });

  test("posts from before get theirs", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await ana.as.mutation(api.posts.create, { type: "text", text: "Old one", visibility: "public" });
    await prepare(t, postId);
    await dropStored(t, postId);
    await t.mutation(internal.posts.shareCardStore.prepareExisting, { cursor: null });
    await vi.waitFor(async () => expect(await storedCards(t, postId)).toHaveLength(1), 5_000);
  });
});
