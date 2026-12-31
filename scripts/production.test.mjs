import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assertPublicBundle, productionConfig, productionHeaders } from "./build-production.mjs";
import worker from "./workers/production.mjs";

const fixture = {
  CONVEX_DEPLOYMENT: "prod:release-fixture",
  PRODUCTION_ORIGIN: "https://super-crush.example",
  PUBLIC_CONVEX_URL: "https://release-fixture.convex.cloud",
  PUBLIC_FIREBASE_PROJECT_ID: "super-crush-release-fixture",
  PUBLIC_FIREBASE_API_KEY: "public-firebase-test-key",
  PUBLIC_FIREBASE_APP_ID: "1:123:web:abc",
  PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "123",
  PUBLIC_FIREBASE_STORAGE_BUCKET: "super-crush-release-fixture.firebasestorage.app",
  PRODUCTION_R2_ORIGIN: "https://super-crush-media.0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com",
};

test("production configuration requires deliberate, separate provider targets", () => {
  assert.equal(productionConfig(fixture).publicValues.PUBLIC_FIREBASE_AUTH_DOMAIN, "super-crush.example");
  assert.equal(productionConfig(fixture).publicValues.PUBLIC_SITE_ORIGIN, fixture.PRODUCTION_ORIGIN);
  assert.throws(() => productionConfig({ ...fixture, CONVEX_DEPLOYMENT: "dev:release-fixture" }), /named prod:/);
  assert.throws(() => productionConfig(fixture, { PUBLIC_CONVEX_URL: fixture.PUBLIC_CONVEX_URL }), /separate from staging/);
  assert.throws(() => productionConfig(fixture, { PUBLIC_FIREBASE_PROJECT_ID: fixture.PUBLIC_FIREBASE_PROJECT_ID }), /separate from staging/);
  assert.throws(() => productionConfig({ ...fixture, PRODUCTION_ORIGIN: "https://127.0.0.1" }), /HTTPS origin/);
  assert.throws(() => productionConfig({ ...fixture, PRODUCTION_R2_ORIGIN: fixture.PRODUCTION_R2_ORIGIN + "?v=1" }), /HTTPS origin/);
  assert.throws(() => productionConfig({ ...fixture, FIREBASE_PRIVATE_KEY: "test key" }), /only the public variables/);
});

test("CSP scopes the provider sources and keeps script evaluation restricted", () => {
  const headers = productionHeaders(productionConfig(fixture), "// theme script");
  assert.match(headers, /Content-Security-Policy: default-src 'self'/);
  assert.match(headers, /frame-ancestors 'none'/);
  assert.match(headers, /connect-src [^;]*wss:\/\/release-fixture\.convex\.cloud/);
  assert.match(headers, /img-src [^;]*super-crush-media\.0123456789abcdef0123456789abcdef\.r2\.cloudflarestorage\.com/);
  assert.doesNotMatch(headers, /script-src [^;]*'unsafe-(?:eval|inline)'/);
  assert.match(headers, /script-src [^;]*'sha256-[A-Za-z0-9+/]{43}='/);
});

test("asset check rejects server credential markers and old provider addresses", () => {
  const directory = mkdtempSync(join(tmpdir(), "super-crush-bundle-fixture-"));
  try {
    const file = join(directory, "index.js");
    writeFileSync(file, '["https://release-fixture.convex.cloud","MUX_ERROR"]');
    assert.doesNotThrow(() => assertPublicBundle(directory));
    writeFileSync(file, '"MUX_TOKEN_SECRET"');
    assert.throws(() => assertPublicBundle(directory), /server credential marker/);
    for (const marker of ["STRIPE_SECRET_KEY", "STRIPE_PREMIUM_SECRET_KEY", "STRIPE_PREMIUM_WEBHOOK_SECRET",
      "SUPERCRUSH_API_TOKEN", "API_OWNER_ID", "API_ACCESS_ENABLED", "API_ISSUANCE_ENABLED", "sc1_" + "a".repeat(64)]) {
      writeFileSync(file, JSON.stringify(marker));
      assert.throws(() => assertPublicBundle(directory), /server credential marker/);
    }
    writeFileSync(file, '"https://cool-cobra-150.convex.cloud"');
    assert.throws(() => assertPublicBundle(directory), /development provider identifier/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("production proxies only Firebase helpers to the configured origin", async (t) => {
  const request = new Request("https://super-crush.example/__/auth/handler?state=example", {
    headers: { Cookie: "app=private", Authorization: "Bearer private" },
  });
  const forward = t.mock.method(globalThis, "fetch", async (upstream, options) => {
    assert.equal(upstream.url, "https://super-crush-release-fixture.firebaseapp.com/__/auth/handler?state=example");
    assert.equal(options.headers.has("Cookie"), false);
    assert.equal(options.headers.has("Authorization"), false);
    assert.equal(options.redirect, "manual");
    return new Response(null, { status: 302, headers: { Location: "/__/auth/iframe" } });
  });
  const env = {
    FIREBASE_PROJECT_ID: fixture.PUBLIC_FIREBASE_PROJECT_ID,
    ASSETS: { fetch: () => new Response("app") },
  };
  assert.equal(await (await worker.fetch(new Request("https://super-crush.example/creator"), env)).text(), "app");
  assert.equal((await worker.fetch(request, {})).status, 503);
  const proxied = await worker.fetch(request, env);
  assert.equal(forward.mock.callCount(), 1);
  assert.equal(proxied.headers.get("Location"), "https://super-crush.example/__/auth/iframe");
  assert.equal(proxied.headers.get("Cache-Control"), "no-store");
});

test("public post pages include escaped share metadata in the initial HTML", async (t) => {
  const shell = readFileSync(new URL("../index.html", import.meta.url), "utf8")
    .replace(/<%= (\w+) %>/g, "fixture-$1");
  const env = {
    PUBLIC_CONVEX_URL: fixture.PUBLIC_CONVEX_URL,
    ASSETS: { fetch: (request) => {
      assert.equal(new URL(request.url).pathname, "/");
      return new Response(shell, { headers: { "Content-Type": "text/html", ETag: '"shell"' } });
    } },
  };
  const metadata = { title: 'Post by <Ana>', description: '"Birds" & sunsets', version: "abc123" };
  const uncaptioned = { title: "Post from @ana", description: "", version: "abc123" };
  const forward = t.mock.method(globalThis, "fetch", async (upstream, options) => {
    assert.equal(upstream, fixture.PUBLIC_CONVEX_URL + "/api/query");
    assert.equal(new Headers(options.headers).get("Authorization"), null);
    const { path, args } = JSON.parse(options.body);
    assert.equal(path, "posts:getShareMetadata");
    return Response.json({ status: "success", value: { public123: metadata, uncaptioned123: uncaptioned }[args[0].postId] ?? null });
  });
  const request = new Request(fixture.PRODUCTION_ORIGIN + "/p/public123?utm_source=share", {
    headers: { Cookie: "app=private", Authorization: "Bearer private" },
  });
  const page = await worker.fetch(request, env);
  const html = await page.text();
  assert.match(html, /<title>Post by &lt;Ana&gt;<\/title>/);
  assert.match(html, /<meta name="description" content="&quot;Birds&quot; &amp; sunsets">/);
  assert.match(html, /<meta property="og:type" content="article">/);
  assert.match(html, /<meta property="og:title" content="Post by &lt;Ana&gt;">/);
  assert.match(html, /<meta property="og:description" content="&quot;Birds&quot; &amp; sunsets">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/super-crush\.example\/p\/public123">/);
  assert.match(html, /<meta property="og:image" content="https:\/\/super-crush\.example\/p\/public123\/card\.jpg\?v=abc123">/);
  assert.match(html, /<meta property="og:image:type" content="image\/jpeg">/);
  assert.match(html, /<meta property="og:image:alt" content="&quot;Birds&quot; &amp; sunsets: Post by &lt;Ana&gt;">/);
  assert.match(html, /property="og:image:width" content="1200"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  assert.match(html, /name="twitter:title" content="Post by &lt;Ana&gt;"/);
  assert.match(html, /name="twitter:description" content="&quot;Birds&quot; &amp; sunsets"/);
  assert.match(html, /property="og:image:height" content="630"/);
  assert.match(html, /name="twitter:image" content="https:\/\/super-crush\.example\/p\/public123\/card\.jpg\?v=abc123"/);
  assert.match(html, /name="twitter:image:alt" content="&quot;Birds&quot; &amp; sunsets: Post by &lt;Ana&gt;"/);
  assert.doesNotMatch(html, /share\.png|twitter\.png/);
  assert.doesNotMatch(html, /fixture-(shareTitle|shareDescription|siteOrigin)/);
  assert.match(html, /<div id="app"><\/div>/);
  assert.equal(page.headers.get("Cache-Control"), "no-store");
  assert.equal(page.headers.get("ETag"), null);

  const hidden = await worker.fetch(new Request(fixture.PRODUCTION_ORIGIN + "/p/private123"), env);
  assert.equal(await hidden.text(), shell);

  const plain = await (await worker.fetch(new Request(fixture.PRODUCTION_ORIGIN + "/p/uncaptioned123"), env)).text();
  assert.match(plain, /<meta property="og:title" content="Post from @ana">/);
  assert.match(plain, /<meta property="og:image:alt" content="Post from @ana">/);
  assert.doesNotMatch(plain, /(name|property)="(og:|twitter:)?description"/);
  assert.equal(forward.mock.callCount(), 3);
});

test("a post's card address serves the generated card, or the standard one without saying why", async (t) => {
  const env = {
    PUBLIC_CONVEX_URL: fixture.PUBLIC_CONVEX_URL,
    ASSETS: { fetch: (request) => {
      assert.equal(new URL(request.url).pathname, "/share.png");
      return new Response("standard", { headers: { "Content-Type": "image/png" } });
    } },
  };
  const site = fixture.PUBLIC_CONVEX_URL.replace(".convex.cloud", ".convex.site");
  t.mock.method(globalThis, "fetch", async (upstream, options) => {
    assert.equal(options.headers, undefined);
    if (upstream.href === `${site}/share/public123`) return new Response("generated", { headers: { "Content-Type": "image/jpeg" } });
    if (upstream.href === `${site}/share/slow123`) throw new DOMException("Timed out", "TimeoutError");
    return new Response("Not found", { status: 404 });
  });
  const get = (id, init) => worker.fetch(new Request(`${fixture.PRODUCTION_ORIGIN}/p/${id}/card.jpg?v=1`, init), env);

  const card = await get("public123", { headers: { Cookie: "app=private" } });
  assert.equal(card.headers.get("Content-Type"), "image/jpeg");
  assert.equal(card.headers.get("Cache-Control"), "no-store");
  assert.equal(await card.text(), "generated");
  for (const id of ["private123", "slow123"]) {
    const standard = await get(id);
    assert.equal(standard.status, 200);
    assert.equal(standard.headers.get("Content-Type"), "image/png");
    assert.equal(await standard.text(), "standard");
  }
  const head = await get("public123", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});
