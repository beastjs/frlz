# Post Sharing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Share any published post, with a generated Open Graph and X card for each public one.

**Architecture:** One Convex query helper decides whether a signed-out stranger may see a post and returns its card data. A Node action draws the JPEG with satori (layout) and sharp (pictures, rasterizing). The site's Worker exposes it at `/p/<id>/card.jpg` and falls back to `/share.png`.

**Tech Stack:** Convex, satori, sharp, Cloudflare Worker, BTSX, Vitest, node:test.

**Spec:** [2026-12-24-post-sharing-design.md](../specs/2026-12-24-post-sharing-design.md)

## Global Constraints

- Cards are 1200×630 JPEG. Only posts a signed-out visitor may see have one.
- Restricted posts keep the unmodified shell metadata.
- No commits: the owner reviews the working tree first. Leave the existing uncommitted link-preview work alone.

## Review Focus

- A photo that fails to load, or no text: a card is still drawn.
- Emoji and non-Latin text: glyphs, not boxes.
- 2,000 characters or one unbroken long word: clamped inside the panel.
- A post restricted after its link was shared: the card address stops serving it.
- Dismissing the phone's share sheet: no error toast.

### Task 1: Card data

**Files:** Create `convex/posts/share.ts`; modify `convex/posts.ts`; test `convex/posts/share.test.ts`, `convex/posts/posts.test.ts`

**Produces:** `shareCardData(ctx: QueryCtx, postId: string): Promise<ShareCardData | null>`; `internal.posts.share.card({ postId })`; `api.posts.getShareMetadata` → `{ title, description, version } | null`

- [x] Tests: text, photo, video, live and repost data; null for followers-only, private, private account, deleted; `version` changes on edit
- [x] Implement, run `bunx vitest run convex/posts`

### Task 2: Card image

**Files:** Create `convex/posts/shareCardImage.ts`, `convex/posts/shareCardRender.ts`, `convex/posts/serveShareCard.ts`, `scripts/build-share-card-assets.mjs`, generated `convex/posts/shareCardAssets.data.ts`, `convex.json`; modify `convex/http.ts`, `convex/lib/rateLimits.ts`

**Produces:** `drawShareCard(card: ShareCardDrawing): Promise<Buffer>`; `internal.posts.shareCardRender.render({ postId })` → bytes or null; `GET <convex-site>/share/<postId>`

- [x] Tests: 1200×630 JPEG under 600 KB for each layout; missing picture; long and unbroken text; route is 404 for restricted posts and 429 past the limit
- [x] Implement, run tests, look at each rendered card

### Task 3: Worker

**Files:** Modify `scripts/workers/post-share.mjs`, `scripts/workers/production.mjs`; test `scripts/production.test.mjs`

- [x] Tests: metadata uses `/p/<id>/card.jpg?v=<version>`, `image/jpeg` and post alt text; card proxied; failure serves `/share.png`; restricted shell unchanged
- [x] Implement, run `node --test scripts/production.test.mjs`

### Task 4: Share button

**Files:** Create `src/lib/posts/share.ts`, `src/lib/posts/share.vitest.ts`, `src/components/posts/ShareButton.btsx`, icons `share`, `x-logo`, `facebook`; modify `src/components/posts/ReactionBar.btsx`, `CHANGELOG.md`, `docs/runbooks/deploy.md`

**Produces:** `shareUrl(origin, postId)`, `shareTargets(url)`, `shareAccessNote(post): string | null`

- [x] Tests for the three helpers
- [x] Implement, check in the browser on desktop and mobile sizes, signed out

### Task 5: Verify

- [x] `bun run check`, `bun run test`, `bun run test:e2e`; show the owner real cards of each type
