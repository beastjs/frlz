import { ConvexHttpClient } from "convex/browser";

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
    const { title, description } = metadata;
    const fields = new Map([
      ["description", description],
      ["og:type", "article"],
      ["og:url", new URL(`/p/${postId}`, url).href],
      ["og:title", title],
      ["og:description", description],
      ["og:image", metadata.image ?? new URL("/share.png", url).href],
      ["twitter:title", title],
      ["twitter:description", description],
      ["twitter:image", metadata.image ?? new URL("/twitter.png", url).href],
    ]);
    // Replace the shell's tags in place. Its dimensions, format and alt text only describe the branded cards.
    html = html.replace(/<title>[^<]*<\/title>/i, () => `<title>${escapeHtml(title)}</title>`);
    html = html.replace(/<meta (name|property)="([^"]+)"[^>]*>/g, (tag, attribute, key) => {
      if (metadata.image && (key.startsWith("og:image:") || key === "twitter:image:alt")) return "";
      const value = fields.get(key);
      return value === undefined ? tag : `<meta ${attribute}="${key}" content="${escapeHtml(value)}">`;
    });
  }
  return new Response(html, { status: shell.status, headers });
}
