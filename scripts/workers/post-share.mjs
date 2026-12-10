import { ConvexHttpClient } from "convex/browser";

const SITE_NAME = "Super Crush";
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
    const canonical = new URL(`/p/${postId}`, url).href;
    const image = metadata.image ?? new URL("/share.png", url).href;
    const openGraph = {
      "og:type": "article",
      "og:site_name": SITE_NAME,
      "og:url": canonical,
      "og:title": title,
      "og:description": description,
      "og:image": image,
    };
    const tags = Object.entries(openGraph).map(([name, value]) =>
      `<meta property="${name}" content="${escapeHtml(value)}">`,
    );
    tags.push('<meta name="twitter:card" content="summary_large_image">');
    html = html.replace(/<title>[^<]*<\/title>/i, () => `<title>${escapeHtml(title)}</title>`);
    html = html.replace(/<\/head>/i, () => `${tags.join("")}</head>`);
  }
  return new Response(html, { status: shell.status, headers });
}
