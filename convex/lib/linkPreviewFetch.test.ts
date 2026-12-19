import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { errorCode, setup, signUp } from "../test/helpers.testing";

const { resolve4, request } = vi.hoisted(() => ({ resolve4: vi.fn(), request: vi.fn() }));
vi.mock("node:dns/promises", () => ({ Resolver: class { resolve4 = resolve4; } }));
vi.mock("node:https", () => ({ request }));

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

const href = "https://example.com/article";
function respond(type: string, body: string) {
  request.mockImplementationOnce((_url, _options, callback) => ({
    on() {},
    end() {
      callback({
        statusCode: 200,
        headers: { "content-type": type },
        async *[Symbol.asyncIterator]() { yield Buffer.from(body); },
      });
    },
  }));
}

test("only active accounts can fetch draft cards, and private destinations are skipped", async () => {
  const t = setup();
  expect(await errorCode(t.action(api.lib.linkPreviewFetch.draft, { href }))).toBe("UNAUTHENTICATED");
  expect(resolve4).not.toHaveBeenCalled();
  const { as } = await signUp(t, "ana");
  resolve4.mockResolvedValue(["10.0.0.1"]);
  expect(await as.action(api.lib.linkPreviewFetch.draft, { href })).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

test("a draft uses OG fields and a validated inline thumbnail without saving it", async () => {
  const t = setup();
  const { as } = await signUp(t, "ana");
  resolve4.mockResolvedValue(["93.184.216.34"]);
  respond("text/html", `<head><title>Fallback</title><meta property="og:title" content="Birds &amp; sunsets">
    <meta property="og:description" content="Watch now"><meta property="og:image" content="/cover.gif"></head>`);
  respond("image/gif", "GIF89a");
  const preview = await as.action(api.lib.linkPreviewFetch.draft, { href });
  expect(preview).toEqual({ href, title: "Birds & sunsets", description: "Watch now", imageUrl: "data:image/gif;base64,R0lGODlh" });
  expect(request.mock.calls[1]?.[0].href).toBe("https://example.com/cover.gif");
  expect(await t.run((ctx) => ctx.db.system.query("_storage").first())).toBeNull();
});

test("invalid thumbnails leave the text intact, and empty pages produce no card", async () => {
  const t = setup();
  const { as } = await signUp(t, "ana");
  resolve4.mockResolvedValue(["93.184.216.34"]);
  respond("text/html", '<head><meta name="twitter:title" content="Story"><meta property="og:image" content="/cover"></head>');
  respond("image/png", "not an image");
  expect(await as.action(api.lib.linkPreviewFetch.draft, { href })).toEqual({ href, title: "Story", imageUrl: null });
  respond("text/html", "<head></head>");
  expect(await as.action(api.lib.linkPreviewFetch.draft, { href })).toBeNull();
});

test("draft rate limiting leaves the published preview budget intact", async () => {
  vi.useFakeTimers();
  const t = setup();
  const { as } = await signUp(t, "ana");
  for (let n = 0; n < 10; n++) expect(await as.mutation(internal.lib.rateLimits.reserveDraftPreview, {})).toBe(true);
  expect(await as.action(api.lib.linkPreviewFetch.draft, { href })).toBeNull();
  expect(resolve4).not.toHaveBeenCalled();
  await as.mutation(api.posts.create, { type: "text", visibility: "public", text: href });
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").take(20));
  expect(jobs.some((job) => job.name.includes("linkPreviewFetch"))).toBe(true);
});
