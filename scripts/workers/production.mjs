import { postCardId, publicPostId, servePostCard, servePostPage } from "./post-share.mjs";

const FIREBASE_PROJECT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

function isFirebaseHelper(path) {
  return path === "/__/auth" || path.startsWith("/__/auth/") || path === "/__/firebase/init.json";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const postId = publicPostId(request, url);
    if (postId !== null) return servePostPage(request, env, url, postId);
    const cardId = postCardId(request, url);
    if (cardId !== null) return servePostCard(request, env, url, cardId);
    if (!isFirebaseHelper(url.pathname)) return env.ASSETS.fetch(request);
    if (!FIREBASE_PROJECT.test(env.FIREBASE_PROJECT_ID ?? "")) {
      return new Response("Firebase authentication is unavailable.", { status: 503 });
    }

    // Firebase's redirect helper needs a same-origin URL in browsers that block
    // cross-site storage. The upstream is fixed by this deployment's Firebase project.
    const upstream = new URL(url.href);
    upstream.hostname = `${env.FIREBASE_PROJECT_ID}.firebaseapp.com`;
    upstream.protocol = "https:";
    upstream.port = "";
    const headers = new Headers(request.headers);
    for (const header of ["authorization", "cookie", "host"]) headers.delete(header);
    const response = await fetch(new Request(upstream, request), { headers, redirect: "manual" });
    const responseHeaders = new Headers(response.headers);
    responseHeaders.set("Cache-Control", "no-store");
    const location = responseHeaders.get("Location");
    if (location !== null) {
      const destination = new URL(location, upstream);
      if (destination.origin === upstream.origin && isFirebaseHelper(destination.pathname)) {
        responseHeaders.set("Location", `${url.origin}${destination.pathname}${destination.search}${destination.hash}`);
      }
    }
    return new Response(response.body, { status: response.status, headers: responseHeaders });
  },
};
