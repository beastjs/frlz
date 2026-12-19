"use node";

import { Resolver } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { load } from "cheerio/slim";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { action, type ActionCtx } from "../_generated/server";
import { messageImageType } from "../messages/attachmentRules";
import { vLinkPreview, type LinkPreview, type StoredLinkPreview } from "./linkPreviews";

const dns = new Resolver({ timeout: 2_000, tries: 1 });
const reserved = new BlockList();
for (const [subnet, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3], ["168.63.129.16", 32],
] as const) reserved.addSubnet(subnet, prefix);

const HTML_TYPES = ["text/html", "application/xhtml+xml"];
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

function previewUrl(url: URL): boolean {
  return (url.protocol === "http:" || url.protocol === "https:") &&
    !url.username && !url.password && !url.port && url.href.length <= 4_096 &&
    url.hostname.includes(".") && isIP(url.hostname) === 0 && !url.hostname.includes(":");
}

async function fetchResource(url: URL, mimeTypes: string[], maxBytes: number, signal: AbortSignal) {
  for (let redirects = 0; redirects <= 4; redirects++) {
    signal.throwIfAborted();
    if (!previewUrl(url)) return null;
    const addresses = await dns.resolve4(url.hostname);
    const address = addresses[0];
    if (address === undefined || addresses.some((ip) => reserved.check(ip))) return null;
    signal.throwIfAborted();

    // Pin the checked address while keeping the URL hostname for Host and TLS verification.
    const request = url.protocol === "https:" ? httpsRequest : httpRequest;
    const response = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
      const outgoing = request(url, {
        signal,
        agent: false,
        family: 4,
        lookup: (_hostname, _options, callback) => callback(null, address, 4),
        headers: { Accept: mimeTypes.join(", "), "Accept-Encoding": "identity", "User-Agent": "SuperCrushLinkPreview/1.0" },
      }, resolve);
      outgoing.on("error", reject);
      outgoing.end();
    });
    const { location } = response.headers;
    if (REDIRECTS.has(response.statusCode ?? 0) && location) {
      response.destroy();
      url = new URL(location, url);
      continue;
    }
    const contentType = response.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
    const encoding = response.headers["content-encoding"];
    if (response.statusCode !== 200 || contentType === undefined || !mimeTypes.includes(contentType) ||
      (encoding && encoding !== "identity") ||
      (mimeTypes === IMAGE_TYPES && Number(response.headers["content-length"]) > maxBytes)) {
      response.destroy();
      return null;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let headTail = "";
    for await (const chunk of response as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > maxBytes) return null;
      chunks.push(chunk);
      if (mimeTypes === HTML_TYPES) {
        const html = headTail + chunk.toString("ascii");
        if (/<\/head\s*>/i.test(html)) break;
        headTail = html.slice(-16);
      }
    }
    return { url, contentType, body: Buffer.concat(chunks) };
  }
  return null;
}

export function readOpenGraph(html: string) {
  const $ = load(html);
  const head = $("head").length > 0 ? "head " : "";
  const meta = (key: string) => {
    const tags = $(`${head}meta[property="${key}"], ${head}meta[name="${key}"]`).toArray();
    return tags.map((tag) => $(tag).attr("content")?.trim()).find(Boolean);
  };
  const clean = (text: string | undefined, limit: number) => {
    const value = text?.replace(/\s+/g, " ").trim();
    if (value) return Array.from(value).slice(0, limit).join("");
  };
  const title = clean(meta("og:title") ?? meta("twitter:title") ?? $(`${head}title`).first().text(), 180);
  const description = clean(meta("og:description") ?? meta("twitter:description") ?? meta("description"), 320);
  const image = meta("og:image:secure_url") ?? meta("og:image") ?? meta("og:image:url") ?? meta("twitter:image");
  return { title, description, image };
}

async function fetchPreviewData(href: string) {
  const page = await fetchResource(new URL(href), HTML_TYPES, 768 * 1024, AbortSignal.timeout(6_000)).catch(() => null);
  if (page === null) return null;
  const { title, description, image } = readOpenGraph(page.body.toString("utf8"));
  let file: Blob | undefined;
  if (image) {
    const imageUrl = URL.parse(image, page.url);
    const thumbnail = imageUrl && await fetchResource(imageUrl, IMAGE_TYPES, 1024 * 1024, AbortSignal.timeout(5_000)).catch(() => null);
    if (thumbnail) {
      const blob = new Blob([new Uint8Array(thumbnail.body)], { type: thumbnail.contentType });
      if (await messageImageType(blob) === thumbnail.contentType) file = blob;
    }
  }
  if (!title && !description && !file) return null;
  return { href, title, description, file };
}

export async function fetchOpenGraphPreview(ctx: ActionCtx, href: string): Promise<StoredLinkPreview | null> {
  const data = await fetchPreviewData(href);
  if (!data) return null;
  const { file, ...metadata } = data;
  return { ...metadata, imageId: file && await ctx.storage.store(file) };
}

// Return checked bytes to the author only. Drafts never create persistent files or
// make the author's browser contact the linked site to load a thumbnail.
export const draft = action({
  args: { href: v.string() },
  returns: v.union(vLinkPreview, v.null()),
  handler: async (ctx, { href }): Promise<LinkPreview | null> => {
    if (href.length > 4096 || !URL.canParse(href) || !previewUrl(new URL(href))) return null;
    if (!await ctx.runMutation(internal.lib.rateLimits.reserveDraftPreview, {})) return null;
    const data = await fetchPreviewData(href);
    if (!data) return null;
    const { file, ...metadata } = data;
    const imageUrl = file ? `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}` : null;
    return { ...metadata, imageUrl };
  },
});
