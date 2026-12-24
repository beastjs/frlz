import { ConvexHttpClient } from "convex/browser";

/** Longer than loading a post's pictures may take, and within what crawlers wait. */
const CARD_TIMEOUT_MS = 9_000;

const escapeHtml = (text) => text
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");

async function readMetadata(convexUrl, postId) {
  if (!convexUrl) return null;
  const client = new ConvexHttpClient(convexUrl, {
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(2_000) }),
  });
  return await client.query("posts:getShareMetadata", { postId });
}

export function publicPostId(request, url) {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  return /^\/p\/([a-z0-9]{1,128})\/?$/i.exec(url.pathname)?.[1] ?? null;
}

/** The post in /p/<id>/card.jpg, the picture platforms show for its link. */
export function postCardId(request, url) {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  return /^\/p\/([a-z0-9]{1,128})\/card\.jpg$/i.exec(url.pathname)?.[1] ?? null;
}

/**
 * The post's generated card, or the standard one when there is none (the post isn't public,
 * or it couldn't be drawn in time): the answer never says which.
 */
export async function servePostCard(request, env, url, postId) {
  const card = await readCard(env.PUBLIC_CONVEX_URL, postId).catch(() => null);
  const standard = card === null ? await env.ASSETS.fetch(new Request(new URL("/share.png", url))) : null;
  if (standard !== null && !standard.ok) return standard;
  return new Response(request.method === "HEAD" ? null : card ?? standard.body, {
    headers: {
      "Content-Type": card === null ? "image/png" : "image/jpeg",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

// Read whole, so a card cut off halfway falls back too.
async function readCard(convexUrl, postId) {
  if (!convexUrl) return null;
  const site = new URL(convexUrl);
  site.hostname = site.hostname.replace(/\.convex\.cloud$/, ".convex.site");
  const response = await fetch(new URL(`/share/${postId}`, site), { signal: AbortSignal.timeout(CARD_TIMEOUT_MS) });
  return response.ok ? await response.arrayBuffer() : null;
}

export async function servePostPage(request, env, url, postId) {
  const [shell, metadata] = await Promise.all([
    env.ASSETS.fetch(new Request(new URL("/", url), { method: request.method })),
    request.method === "HEAD" ? null : readMetadata(env.PUBLIC_CONVEX_URL, postId).catch(() => null),
  ]);
  if (!shell.ok) return shell;

  const headers = new Headers(shell.headers);
  headers.set("Cache-Control", "no-store");
  for (const name of ["content-length", "content-encoding", "etag", "last-modified"]) headers.delete(name);
  if (request.method === "HEAD") return new Response(null, { status: shell.status, headers });
  let html = await shell.text();
  if (metadata) {
    const { title, description, version } = metadata;
    // The version changes with the post, so platforms fetch an edited post's card again.
    const image = new URL(`/p/${postId}/card.jpg?v=${encodeURIComponent(version ?? "")}`, url).href;
    const alt = description ? `${description}: ${title}` : title;
    const fields = new Map([
      ["description", description],
      ["og:type", "article"],
      ["og:url", new URL(`/p/${postId}`, url).href],
      ["og:title", title],
      ["og:description", description],
      ["og:image", image],
      ["og:image:type", "image/jpeg"],
      ["og:image:alt", alt],
      ["twitter:title", title],
      ["twitter:description", description],
      ["twitter:image", image],
      ["twitter:image:alt", alt],
    ]);
    // Replace the shell's tags in place. Its dimensions are the generated card's too.
    html = html.replace(/<title>[^<]*<\/title>/i, () => `<title>${escapeHtml(title)}</title>`);
    html = html.replace(/<meta (name|property)="([^"]+)"[^>]*>/g, (tag, attribute, key) => {
      const value = fields.get(key);
      // The shell's own description isn't about this post.
      if (value === "") return "";
      return value === undefined ? tag : `<meta ${attribute}="${key}" content="${escapeHtml(value)}">`;
    });
  }
  return new Response(html, { status: shell.status, headers });
}
