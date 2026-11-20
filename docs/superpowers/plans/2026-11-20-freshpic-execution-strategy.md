# Freshpic Execution Strategy

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn `docs/PLAN.md` into an ordered set of independently testable tasks that take the Beast starter to a beta-ready social + live streaming web app.

**Architecture:** Beast/Octane web app in `src/` talks only to Convex (`convex/`), which owns data, permissions, realtime, jobs and search. Firebase proves identity; Mux handles video; R2 stores images. Every task lands a backend slice with tests first, then the UI that uses it.

**Tech Stack:** Beast (Octane) + rsbuild, TypeScript, Tailwind + `@octanejs/base-ui`, Zustand, Convex (+ components: Presence, Rate Limiter, Sharded Counter, Workpool, R2), Firebase Auth, Mux (`@mux/mux-node`, `@mux/mux-player`), Vitest + `convex-test`, Cloudflare (Wrangler).

**Spec:** `docs/PLAN.md`

## How this strategy works

- **Phases** match PLAN §16. Each phase ends with a **milestone demo** that must work end to end before the next phase starts.
- **Tasks** (`T01`…`T41`) are the unit of work: one branch, one review, one or more commits. Each task lists its files, the interfaces it produces for later tasks, the tests that prove it, and its dependencies.
- **Tracks** let tasks inside a phase run in parallel: **B** = Convex backend, **F** = frontend, **M** = Mux/video, **O** = ops/infra. Tasks on different tracks with no dependency between them can be given to different people or agents at once.
- **Before starting a phase**, the executor may expand that phase's tasks into a finer step-by-step plan with `superpowers:writing-plans`. The tasks here already fix every name, rule and test, so that expansion is mechanical.

### Standard task cycle

Every backend (B/M) task follows this cycle; it is not repeated in each task:

- [ ] **1.** Write the tests listed under **Tests** in the named test file.
- [ ] **2.** Run `bun run test <file>`; expect FAIL (missing function/table).
- [ ] **3.** Implement the interfaces listed under **Produces**.
- [ ] **4.** Run `bun run test <file>`; expect PASS. Run `bun run check`; expect no errors.
- [ ] **5.** Commit with a `feat(<area>): …` message.

Frontend (F) tasks replace steps 1–2 and 4 with: run `bun run dev`, walk through the **Verify** list in the browser at desktop and 375 px widths, then `bun run check`.

### Definition of done (every task)

- Tests listed in the task exist and pass; `bun run check` passes; CI is green.
- Every new Convex function checks auth and permissions itself (never trusts args like `userId` for the caller).
- Every new query that lists or filters uses an index; every list query is paginated or capped.
- No stream key, Firebase token, or secret appears in a query result, log line, or client bundle.

## Global Constraints

Copied from `docs/PLAN.md`; every task inherits them.

- Backend is Convex only. No Node API server, WebSocket server, Redis, BullMQ, or Meilisearch in the MVP.
- Firebase ID tokens verified by Convex via `convex/auth.config.ts` (`domain: "https://securetoken.google.com/<firebase-project-id>"`, `applicationID: "<firebase-project-id>"`).
- `LiveStatus = "waiting" | "connecting" | "live" | "reconnecting" | "ended" | "failed"`.
- `ReactionType = "like" | "love" | "laugh" | "fire" | "clap" | "wow"`; `LiveReactionType = "love" | "fire" | "clap"`.
- `PostType = "text" | "image" | "video" | "carousel" | "live_announcement" | "replay"`; `PostVisibility = "public" | "followers" | "private"`.
- One persistent Mux live stream per creator (`live_streams`); one `live_stream_sessions` row per broadcast.
- Stream keys are never stored in Convex and never returned by a query; only owner/admin actions fetch or reset them.
- Mux webhooks: verify `mux-signature`, dedupe by event ID in `webhook_events`, schedule processing, return 200 fast, never move a session backwards.
- Following feed is fan-out on write into `feed_items`, cursor-paginated.
- Live reactions and hot counts use sharded counters; viewer counts are snapshotted by a cron, not written per join.
- Discovery score = `recency*0.25 + engagement*0.25 + relationship*0.20 + relevance*0.20 + quality*0.10`.
- Notifications fan out through Workpool in batches; never from inside the webhook HTTP action.
- Dark-first UI, 8–12 px radius, Inter or Geist, one accent color for live states and primary actions.

### Conventions fixed by this strategy

- **Errors:** throw `ConvexError({ code })` via `fail(code: ErrorCode, message?: string): never` from `convex/lib/errors.ts`. Codes: `UNAUTHENTICATED`, `ACCOUNT_SUSPENDED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION`, `BLOCKED`, `RATE_LIMITED`, `USERNAME_TAKEN`, `SESSION_ACTIVE`, `BANNED`. Tests assert on the code.
- **Time:** all timestamps are `number` (ms since epoch).
- **Tests:** Vitest + `convex-test`, one `*.test.ts` beside each domain folder's functions (e.g. `convex/follows/follows.test.ts`). Authenticated calls use `t.withIdentity({ tokenIdentifier: "firebase|<uid>", subject: "<uid>" })`.
- **Test helpers:** `convex/test/helpers.ts` exports `setup(): TestConvex`, `signUp(t, username, opts?: { isPrivate?: boolean }): Promise<{ as: TestConvexForIdentity; userId: Id<"users"> }>`.
- **Env vars** (Convex): `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET`, `MUX_WEBHOOK_SECRET`, `MUX_SIGNING_KEY_ID`, `MUX_SIGNING_PRIVATE_KEY`, `R2_*` (per the R2 component), `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `FIREBASE_SERVICE_ACCOUNT`. Frontend (`.env`, `PUBLIC_` prefix for rsbuild): `PUBLIC_CONVEX_URL`, `PUBLIC_FIREBASE_*`, `PUBLIC_VAPID_PUBLIC_KEY`. `.env.example` lists all of them with empty values.

## Review Focus

Failure modes the spec implies but feature tests tend to miss. Each has a pinned test in its owning task.

1. **Duplicate or out-of-order Mux webhooks** — a retried `active` must not re-notify followers; `active` after `idle` must not reopen an ended session. → T19 tests `dedupes by event id`, `ignores active after ended`.
2. **Visibility leaks through side doors** — a followers-only or blocked author's post must not appear via feed, search, hashtag page, profile grid, repost, or notification. → T09 `canViewPost` matrix test, reused by T13, T14, T30.
3. **First sign-in race** — two tabs calling `users.ensureCurrent` at once must yield one `users` row. → T03 `ensureCurrent is idempotent`.
4. **Encoder reconnect** — OBS dropping for 20 s and reconnecting must keep the same session and replay, not create a new one. → T19 `reconnect within window keeps session`.
5. **Stream key exposure** — no query, including admin and creator dashboards, may return a stream key. → T18 `broadcast config has no stream key`, T18 `non-owner cannot read stream key`.

---

## Dependency map

```mermaid
flowchart LR
  subgraph P1[Phase 1 Foundation]
    T01 --> T02 --> T03 --> T04
    T01 --> T05
    T03 --> T06 --> T07
    T01 --> T08
  end
  subgraph P2[Phase 2 Social graph]
    T09 --> T10 --> T11
    T09 --> T12
  end
  subgraph P3[Phase 3 Content]
    T13 --> T14 --> T15
    T14 --> T16
  end
  subgraph P4[Phase 4 Mux]
    T17 --> T18 --> T19 --> T20 --> T22
    T17 --> T21
    T19 --> T21
  end
  subgraph P5[Phase 5 Realtime]
    T23 --> T26
    T24
    T25
    T27 --> T28
    T23 & T24 & T25 & T26 & T27 --> T29
  end
  subgraph P6[Phase 6 Discovery]
    T30 --> T31
    T30 --> T32
    T31 & T32 --> T33
  end
  subgraph P7[Phase 7 Safety & Ops]
    T34 --> T35
    T34 --> T36
    T34 --> T37
    T34 --> T38
  end
  subgraph P8[Phase 8 Beta]
    T39 --> T40 --> T41
  end
  P1 --> P2 --> P3 --> P4 --> P5 --> P6 --> P7 --> P8
  T07 --> T13
  T09 --> T13
  T14 --> T19
  T20 --> T23 & T24 & T25
  T19 --> T27
```

### Parallel lanes per phase

| Phase | Lane B (backend)       | Lane F (frontend)     | Lane M / O              |
| ----- | ---------------------- | --------------------- | ----------------------- |
| 1     | T02, T03, T06          | T04, T05, T07         | T01, T08                |
| 2     | T09, T10, T12          | T11                   | —                       |
| 3     | T13, T14, T15          | T16                   | —                       |
| 4     | T18, T19, T20          | T22                   | T17, T21                |
| 5     | T23, T24, T25, T26, T27 | T29                  | T28                     |
| 6     | T30, T31, T32          | T33                   | —                       |
| 7     | T34, T36, T38          | T35                   | T37                     |
| 8     | T39                    | T40                   | T41                     |

---

## Phase 1 — Foundation (weeks 1–2)

**Milestone demo:** sign in with Google or email on staging, pick a username, upload an avatar, see your profile page in the dark app shell.

### T01: Tooling, Convex project, CI · Track O

**Files:**
- Modify: `package.json` (add `convex`, `vitest`, `convex-test`, `@edge-runtime/vm`; scripts `test`, `convex:dev`)
- Create: `vitest.config.ts` (environment `edge-runtime`, `server.deps.inline: ["convex-test"]`)
- Create: `convex/` via `bunx convex dev --once --configure new`, `convex/tsconfig.json`
- Create: `convex/test/helpers.ts` (`setup`, `signUp` stubs filled in T03)
- Create: `.env.example`, `.github/workflows/ci.yml` (bun install → `bun run check` → `bun run test`)

**Produces:** `bun run test` runs all `convex/**/*.test.ts`; CI on every PR.

**Tests:** `convex/test/smoke.test.ts` → `setup()` returns a client; `expect(1).toBe(1)` is not enough — assert `await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect())` returns `[]`.

**Depends on:** —

### T02: Error helpers and schema root · Track B

**Files:**
- Create: `convex/lib/errors.ts`, `convex/schema.ts` (imports `*Tables` objects from domain folders), `convex/lib/validators.ts` (`vReactionType`, `vLiveReactionType`, `vPostType`, `vVisibility`, `vLiveStatus` matching Global Constraints)
- Test: `convex/lib/errors.test.ts`

**Produces:** `type ErrorCode`, `fail(code, message?): never`, the validators above.

**Tests:** `fail throws ConvexError with code` → `expect(() => fail("FORBIDDEN")).toThrow()` and `err.data.code === "FORBIDDEN"`.

**Depends on:** T01

### T03: Auth and users · Track B

**Files:**
- Create: `convex/auth.config.ts`, `convex/users/schema.ts`, `convex/users/queries.ts`, `convex/users/mutations.ts`, `convex/lib/auth.ts`
- Test: `convex/users/users.test.ts`

**Produces:**
- Table `users`: `tokenIdentifier`, `firebaseUid`, `email?`, `role: "user" | "moderator" | "admin"`, `status: "active" | "suspended" | "deleted"`, `verified: boolean`, `createdAt`; index `by_token`.
- `getCurrentUser(ctx): Promise<Doc<"users"> | null>`, `requireUser(ctx): Promise<Doc<"users">>` (throws `UNAUTHENTICATED` / `ACCOUNT_SUSPENDED`), `requireRole(ctx, role): Promise<Doc<"users">>`.
- `users.me` query → `{ user, profile } | null`; `users.ensureCurrent` mutation → `Id<"users">`.
- `signUp` test helper completed.

**Tests:**
- `me is null when signed out`
- `ensureCurrent creates one user` → one row with `role "user"`, `status "active"`
- `ensureCurrent is idempotent` → two concurrent calls (`Promise.all`) leave exactly one row (Review Focus 3)
- `requireUser rejects suspended user` → code `ACCOUNT_SUSPENDED`

**Depends on:** T02

### T04: Web client wiring (Convex + Firebase + state) · Track F

**Files:**
- Modify: `package.json` (`firebase`, `zustand`, `convex`)
- Create: `src/lib/firebase.ts`, `src/lib/convex.ts` (singleton `ConvexClient`, `setAuth` with Firebase `getIdToken`), `src/lib/live-query.ts`, `src/stores/session.ts`

**Produces:**
- `liveQuery<Q>(query: Q, args: Q["_args"]): { value: Signal<Q["_returnType"] | undefined>; dispose(): void }` — wraps `client.onUpdate` in an Octane signal; the one way UI code reads Convex.
- `useSession` Zustand store: `{ status: "loading" | "signedOut" | "needsUsername" | "ready"; me: MeResult | null; signInWithGoogle(); signInWithEmail(email, password); signUpWithEmail(email, password); signOut() }`. After Firebase sign-in it calls `users.ensureCurrent`.

**Verify:** sign in with Google and email/password; refresh keeps you signed in; sign out clears `me`; Convex dashboard shows one `users` row.

**Depends on:** T03

### T05: Router, design system, app shell · Track F

**Files:**
- Create: `src/lib/router.ts` + `src/lib/router.test.ts`, `src/styles/tokens.css` (imported by `src/style.css`), `src/components/ui/{Button,Input,Avatar,Card,Tabs,Dialog,Badge}.btsx`, `src/components/shell/{AppShell,NavRail,DiscoveryRail}.btsx`
- Modify: `src/App.btsx` (shell + route outlet), `src/style.css`

**Produces:**
- `matchRoute(pattern: string, path: string): Record<string, string> | null` and `navigate(path: string): void` (History API) + `currentRoute` signal.
- Tokens: `--bg`, `--surface`, `--surface-2`, `--border`, `--text`, `--text-muted`, `--accent`, `--live`, `--radius-sm: 8px`, `--radius-md: 12px`; font Inter.
- Three-column desktop shell from PLAN §15; single column + bottom nav below 768 px.

**Tests:** `router.test.ts` → `matchRoute("/u/:username", "/u/ana")` → `{ username: "ana" }`; `matchRoute("/u/:username", "/u")` → `null`; trailing slash tolerated.

**Verify:** nav items from PLAN §15 render; Messages hidden (after MVP); layout correct at 1280 px and 375 px.

**Depends on:** T01

### T06: Profiles and usernames · Track B + F

**Files:**
- Create: `convex/profiles/schema.ts`, `convex/profiles/queries.ts`, `convex/profiles/mutations.ts`, `convex/profiles/username.ts`, `convex/profiles/profiles.test.ts`
- Create: `src/pages/Onboarding.btsx`, `src/pages/Profile.btsx`, `src/pages/settings/EditProfile.btsx`

**Produces:**
- Table `profiles`: `userId`, `username`, `usernameLower`, `displayName`, `bio?`, `website?`, `avatarUrl?`, `coverUrl?`, `isPrivate: boolean`, `searchText` (username + displayName); indexes `by_user`, `by_username_lower`; search index `search_text`.
- `validateUsername(name: string): string | null` (returns error message): 3–30 chars, `^[a-z0-9_]+$` after lowercasing, not in reserved list `["admin","api","app","creator","live","explore","settings","login","register","search"]`.
- `profiles.claimUsername({ username, displayName })`, `users.getByUsername({ username })` (alias in `convex/users/queries.ts`), `users.updateMe({ displayName?, bio?, website?, avatarUrl?, coverUrl? })`.

**Tests:** `username is case-insensitive unique` → `Ana` then `ana` → `USERNAME_TAKEN`; `rejects reserved names`; `rejects bad characters`; `bio over 160 chars rejected`; `website must be https URL`.

**Verify:** new user lands on onboarding, picks a username, sees profile at `/u/:username`.

**Depends on:** T03, T05

### T07: Image uploads to R2 · Track B + F

**Files:**
- Modify: `convex/convex.config.ts` (register `@convex-dev/r2`)
- Create: `convex/media/schema.ts`, `convex/media/r2.ts`, `convex/media/media.test.ts`, `src/components/media/ImageUpload.btsx`

**Produces:**
- Table `media_assets`: `ownerId`, `kind: "image" | "video"`, `status: "pending" | "ready" | "failed"`, `r2Key?`, `muxUploadId?`, `muxAssetId?`, `muxPlaybackId?`, `width?`, `height?`, `contentType`, `createdAt`; indexes `by_owner`, `by_mux_upload`, `by_mux_asset`.
- `media.createImageUploadUrl({ contentType, size })` → `{ assetId, uploadUrl }`; `media.confirmImageUpload({ assetId })` → `{ url }`.
- Allowed types `image/jpeg`, `image/png`, `image/webp`, `image/gif`; max 10 MB.

**Tests:** `rejects non-image content type` → `VALIDATION`; `rejects files over 10 MB`; `confirm by non-owner is FORBIDDEN`.

**Verify:** upload avatar and cover from Edit Profile; images appear on profile.

**Depends on:** T06

### T08: Deploy pipeline (staging) · Track O

**Files:**
- Create: `wrangler.jsonc` (static assets from `dist/`, `not_found_handling: "single-page-application"`), `.github/workflows/deploy.yml` (on `main`: `bunx convex deploy --cmd "bun run build"` then `wrangler deploy`)

**Produces:** a staging URL that updates on every merge to `main`, backed by a Convex staging deployment.

**Verify:** merge a trivial change; staging serves it; deep link `/u/<name>` loads (SPA fallback).

**Depends on:** T01

---

## Phase 2 — Social graph (weeks 3–4)

**Milestone demo:** two accounts; one private. Follow, request, accept, block, mute; search finds users; blocked users disappear.

### T09: Graph schema, privacy, blocks, mutes, visibility rules · Track B

**Files:**
- Create: `convex/graph/schema.ts` (all social-graph tables: `follows`, `follow_requests`, `blocks`, `muted_users`, `user_settings`), `convex/graph/blocks.ts`, `convex/lib/visibility.ts`, `convex/lib/visibility.test.ts`

**Produces:**
- Tables `follows` (`followerId`, `followingId`, `createdAt`; indexes `by_follower`, `by_following`, `by_pair`), `follow_requests` (`fromId`, `toId`, `createdAt`; indexes `by_to`, `by_pair`), `blocks` (`blockerId`, `blockedId`; indexes `by_blocker`, `by_pair`), `muted_users`, `user_settings`. Follow mutations come in T10; tests here seed follows directly.
- `isFollowing(ctx, follower: Id<"users">, following: Id<"users">): Promise<boolean>`
- `isBlockedEither(ctx, a: Id<"users">, b: Id<"users">): Promise<boolean>`
- `canViewProfileContent(ctx, viewer: Id<"users"> | null, owner: Id<"users">): Promise<boolean>` (private account → followers only)
- `canViewPost(ctx, viewer: Id<"users"> | null, post: Doc<"posts">): Promise<boolean>` (written against the `posts` shape defined in T13; until then tested with fixture docs)
- `blocks.block({ userId })`, `blocks.unblock({ userId })`, `mutes.mute`, `mutes.unmute`, `settings.update({ isPrivate?, ... })`

**Tests:** `canViewPost matrix` — table-driven over {anonymous, stranger, follower, author, blocked} × {public, followers, private} × {public account, private account}, plus `deleted post is never visible` (Review Focus 2). `block removes follows in both directions`.

**Depends on:** T06

### T10: Follows and follow requests · Track B

**Files:**
- Create: `convex/follows/mutations.ts`, `convex/follows/queries.ts`, `convex/follows/follows.test.ts`
- Modify: `convex/convex.config.ts` (register Sharded Counter)

**Produces:** (uses the `follows` and `follow_requests` tables from T09)
- `follows.follow({ userId })` → `{ status: "following" | "requested" }`; `follows.unfollow`; `follows.respondToRequest({ requestId, accept: boolean })`; `follows.listFollowers({ userId, paginationOpts })`, `follows.listFollowing(...)`, `follows.listRequests({ paginationOpts })`, `follows.counts({ userId })` → `{ followers, following }` (sharded counter keys `followers:<id>`, `following:<id>`).
- Internal hook `onFollowCreated(ctx, followerId, followingId)` — no-op now; T15 adds feed backfill, T28 adds notifications.

**Tests:** `cannot follow self` → `VALIDATION`; `follow public account is immediate`; `follow private account creates request`; `accepting creates follow and deletes request`; `follow is idempotent`; `blocked user cannot follow` → `BLOCKED`; `private account followers list hidden from strangers` → `FORBIDDEN`.

**Depends on:** T09

### T11: Social graph UI · Track F

**Files:** `src/components/profile/FollowButton.btsx`, `src/pages/Followers.btsx`, `src/pages/Following.btsx`, `src/pages/settings/Privacy.btsx`, `src/pages/settings/Blocked.btsx`, `src/pages/FollowRequests.btsx`

**Verify:** button shows Follow / Requested / Following / Unblock states; private toggle hides posts tab from strangers; blocked list allows unblock.

**Depends on:** T10

### T12: User search · Track B + F

**Files:** `convex/search/users.ts`, `convex/search/search.test.ts`, `src/components/search/SearchBox.btsx`, `src/pages/Search.btsx`

**Produces:** `search.users({ q, limit? = 20 })` → `ProfileCard[]` using `profiles.search_text`, excluding `status !== "active"` users and users in a block relationship with the viewer.

**Tests:** `finds by username prefix`; `excludes suspended users`; `excludes users who blocked viewer`.

**Depends on:** T09

---

## Phase 3 — Content engine (weeks 5–6)

**Milestone demo:** post text and images; followers see them in Following feed; like, comment, reply, bookmark, repost.

### T13: Posts · Track B

**Files:**
- Create: `convex/posts/schema.ts`, `convex/posts/mutations.ts`, `convex/posts/queries.ts`, `convex/posts/parse.ts`, `convex/posts/posts.test.ts`, `convex/posts/parse.test.ts`

**Produces:**
- Tables `posts` (`authorId`, `type`, `text?`, `visibility`, `status: "published" | "processing" | "removed"`, `repostOfId?`, `liveSessionId?`, `location?`, `editedAt?`, `deletedAt?`, `createdAt`; indexes `by_author_and_created`, `by_live_session`; search index `search_text` on `text` filtered by `visibility`), `post_media` (`postId`, `assetId`, `order`), `hashtags` (`tag`, `postCount`), `post_hashtags`, `mentions`.
- `extractHashtags(text): string[]` (lowercased, unique, `#[\p{L}\p{N}_]{1,50}`), `extractMentions(text): string[]` (`@[a-z0-9_]{3,30}`).
- `posts.create({ type, text?, mediaIds?, visibility })` → `Id<"posts">`; `posts.get({ postId })` → `PostView | null` (uses `canViewPost`); `posts.update({ postId, text?, visibility? })`; `posts.remove({ postId })` (soft delete); `posts.listByAuthor({ userId, paginationOpts })`.
- Limits: text ≤ 2,000 chars; ≤ 10 media; `image` needs 1 image, `carousel` 2–10.
- `PostView` = post + author card + media URLs + counts + `viewerReaction?` + `bookmarked`.

**Tests:** `parse` unit tests for hashtags/mentions incl. unicode and duplicates; `followers post hidden from stranger` (reuses `canViewPost`); `only author can edit`; `removed post returns null`; `media must belong to author` → `FORBIDDEN`.

**Depends on:** T07, T09

### T14: Following feed fan-out · Track B

**Files:**
- Modify: `convex/convex.config.ts` (register Workpool `feedPool`, max parallelism 10)
- Create: `convex/feed/schema.ts`, `convex/feed/fanout.ts`, `convex/feed/queries.ts`, `convex/feed/feed.test.ts`
- Modify: `convex/posts/mutations.ts` (enqueue fan-out), `convex/follows/mutations.ts` (`onFollowCreated` → backfill)

**Produces:**
- Table `feed_items` (`userId`, `postId`, `authorId`, `createdAt`; indexes `by_user_and_created`, `by_post`).
- `internal.feed.fanout.fanOutPost({ postId, cursor? })` — batches of 500 followers; reschedules itself with the next cursor.
- `internal.feed.fanout.backfill({ followerId, authorId })` — newest 20 visible posts.
- `feed.following({ paginationOpts })` hydrates through `canViewPost` and drops muted authors.

**Tests:** `follower sees new post`; `stranger does not`; `private post reaches only author`; `fan-out handles 1,200 followers across batches`; `backfill on follow adds 20 newest`; `blocked author's posts disappear from feed` (Review Focus 2); `deleted post disappears`.

**Depends on:** T13

### T15: Reactions, comments, bookmarks, reposts · Track B

**Files:** `convex/reactions/*`, `convex/comments/*`, `convex/bookmarks/*`, `convex/reposts/*` (schema, mutations, queries, one test file each)

**Produces:**
- `reactions.set({ postId, type: ReactionType })` (one row per user per post; changing type replaces), `reactions.clear({ postId })`; counts in sharded counter `post:<id>:reactions`.
- `comments.create({ postId, text, parentId? })` (≤ 1,000 chars; replies one level deep — a reply to a reply attaches to the top-level parent), `comments.list({ postId, sort: "top" | "new", paginationOpts })`, `comments.remove`, `comments.pin({ commentId })` (post author only, one pinned per post), `comments.like`.
- `bookmarks.add/remove`, `bookmarks.list({ paginationOpts })`.
- `reposts.create({ postId })` creates a `posts` row with `repostOfId` and fans out; `reposts.remove`.

**Tests:** `set twice keeps one reaction`; `cannot react to invisible post` → `NOT_FOUND`; `reply to reply flattens to parent`; `only author can pin`; `cannot repost followers-only post` → `FORBIDDEN`; `repost of deleted post renders as unavailable`.

**Depends on:** T14

### T16: Feed and post UI · Track F

**Files:** `src/components/post/{PostCard,Composer,MediaGrid,ReactionBar,CommentThread}.btsx`, `src/pages/{Home,PostDetail,Bookmarks}.btsx`, profile posts grid in `src/pages/Profile.btsx`

**Verify:** composer posts text + up to 10 images with visibility picker; infinite scroll in Following feed; reactions update live in a second tab; comment threads and pinning; bookmarks page.

**Depends on:** T14 (T15 for reactions/comments UI)

---

## Phase 4 — Mux integration (weeks 7–8)

**Milestone demo:** a creator streams from OBS on staging; a follower watches the live HLS stream; after stopping, the replay appears on the creator's profile. A video post uploads and plays.

### T17: Mux provider · Track M

**Files:**
- Create: `convex/live/providers/mux/{client,service,webhooks,types}.ts`, `convex/live/providers/types.ts` (the `StreamingProvider` interface from PLAN §21), `convex/live/providers/mux/mux.test.ts`

**Produces:**
- `muxProvider: StreamingProvider`. `createStream` calls Mux with `playback_policy: ["public", "signed"]`, `reconnect_window: 60`, `new_asset_settings: { playback_policy: ["public", "signed"] }`, `latency_mode: "low"`; returns `{ liveStreamId, publicPlaybackId, signedPlaybackId }`.
- `verifyWebhook(headers, body)` checks `mux-signature` (`t=<ts>,v1=<hex HMAC-SHA256 of "<ts>.<body>">` with `MUX_WEBHOOK_SECRET`) using Web Crypto, rejects timestamps older than 300 s.
- `createPlaybackToken(playbackId, { expiresInSeconds = 3600, type: "video" | "thumbnail" })` signs an RS256 JWT with `MUX_SIGNING_KEY_ID` / `MUX_SIGNING_PRIVATE_KEY`.

**Tests:** `valid signature passes`; `tampered body fails`; `stale timestamp fails`; `createStream sends reconnect_window 60 and both playback policies` (mocked fetch); `playback token has kid, aud "v", sub = playbackId, exp ≈ now+3600`.

**Doc update:** done — PLAN §9 already stores `muxPlaybackId` and `muxSignedPlaybackId`.

**Depends on:** Phase 3 complete

### T18: Channels, sessions, stream keys · Track B

**Files:** `convex/live/schema.ts` (all live tables from PLAN §9 — `live_streams`, `live_stream_sessions`, `live_stream_moderators`, `live_stream_bans` — with the T17 playback ID change), `convex/live/channels.ts` (actions), `convex/live/sessions.ts`, `convex/live/permissions.ts`, `convex/live/live.test.ts`

**Produces:**
- `live.ensureChannel()` action → `{ streamId, rtmpUrl: "rtmps://global-live.mux.com:443/app" }` (creates Mux stream once).
- `live.prepareSession({ title, description?, visibility, categoryId?, thumbnailAssetId? })` → `Id<"live_stream_sessions">`, status `waiting`.
- `live.updateSession({ sessionId, ... })`, `live.endSession({ sessionId })` action (disables Mux stream via `/disable` then re-enables after `idle`), `live.getBroadcastConfig()` query → `{ rtmpUrl, channelExists, activeSession? }`.
- `live.getStreamKey()` / `live.resetStreamKey()` actions (owner or admin).
- `isFinal(status: LiveStatus): boolean` (`ended`, `failed`).

**Tests:** `second prepareSession while one is open` → `SESSION_ACTIVE`; `broadcast config has no stream key` → `expect(JSON.stringify(result)).not.toMatch(/stream_?key/i)` (Review Focus 5); `non-owner cannot read stream key` → `FORBIDDEN`; `admin can reset any key`.

**Depends on:** T17

### T19: Webhook pipeline and session state machine · Track B

**Files:** `convex/http.ts`, `convex/live/webhooks.ts`, `convex/live/stateMachine.ts`, `convex/live/stateMachine.test.ts`, `convex/live/webhooks.test.ts`, `convex/infra/schema.ts` (`webhook_events`: `provider`, `eventId`, `type`, `receivedAt`, `processedAt?`; index `by_provider_event`)

**Produces:**
- `POST /webhooks/mux`: verify → insert `webhook_events` (skip if exists) → `ctx.scheduler.runAfter(0, internal.live.webhooks.process, { eventId })` → 200.
- `nextStatus(current: LiveStatus, event: MuxLiveEvent): LiveStatus | null` — `connected → connecting`, `active → live`, `disconnected → reconnecting` (only from `live`), `idle → ended`; returns `null` for any transition out of `ended`/`failed`.
- Session resolution: newest non-final session for the Mux stream; if `connected` arrives with none, auto-create one titled `"<displayName> is live"`, `visibility: "public"`.
- On first `live`: set `startedAt`, create a `live_announcement` post (fan-out via T14), enqueue `live_started` notifications (hook, implemented in T28).
- On `video.asset.ready` for a live stream asset: set `muxAssetId`, `replayPlaybackId`, create a `replay` post. On `video.asset.errored`: mark replay failed (session keeps `ended`).

**Tests:** `stateMachine` table test for every (status, event) pair; `dedupes by event id` → posting the same `active` twice creates one announcement post (Review Focus 1); `ignores active after ended` (Review Focus 1); `reconnect within window keeps session` → `active, disconnected, active` leaves one session in `live` with original `startedAt` (Review Focus 4); `idle sets endedAt`; `asset.ready creates replay post`; `bad signature returns 401 and stores nothing`; `unknown stream returns 200 and is logged`.

**Depends on:** T18, T14

### T20: Viewer access and playback · Track B

**Files:** `convex/live/viewer.ts`, `convex/live/viewer.test.ts`

**Produces:**
- `live.getForViewer({ sessionId })` → `{ access: "granted"; session; creator; playback: { kind: "public"; playbackId } | { kind: "signed" } } | { access: "denied"; reason: "private" | "followers_only" | "banned" | "blocked" } | null`.
- `live.getPlaybackToken({ sessionId })` action → `{ playbackId, token }` after re-checking access.
- `live.listLive({ categoryId?, paginationOpts })` ordered by `viewerCount` desc (index `by_status_and_viewers`).

**Tests:** `followers-only denies stranger`; `follower gets token`; `stream-banned viewer denied` (seed a `live_stream_bans` row directly); `viewer blocked by creator denied`; `ended session returns replay playback`; `public session never returns a token`.

**Depends on:** T19

### T21: Video posts via Mux direct upload · Track M

**Files:** `convex/media/video.ts`, `convex/media/video.test.ts`; modify `convex/live/webhooks.ts` (route non-live assets by `passthrough`)

**Produces:** `media.createVideoUpload({ size })` action → `{ assetId, uploadUrl }` (Mux direct upload, `passthrough = assetId`, `cors_origin` = app origin, max 2 GB / 10 min); posts with video are created `status: "processing"` and switch to `published` (and fan out) on `video.asset.ready`.

**Tests:** `video post invisible while processing`; `asset.ready publishes and fans out`; `asset.errored marks post failed and notifies author`.

**Depends on:** T17, T19

### T22: Live UI — studio and viewer · Track F

**Files:** `src/pages/creator/{Dashboard,GoLive,StreamKey}.btsx`, `src/pages/live/{LiveList,LiveViewer}.btsx`, `src/components/live/{Player,StatusPill,StreamKeyField}.btsx`; add `@mux/mux-player`

**Verify:** Go Live shows RTMP URL, masked key with reveal/copy/reset (reset asks for confirmation); status pill follows `waiting → connecting → live → reconnecting → ended` as OBS starts/stops; viewer page plays public and followers-only streams; PiP and fullscreen work; replay plays after the stream ends; thumbnail upload uses `ImageUpload`.

**Depends on:** T20

---

## Phase 5 — Realtime (weeks 9–10)

**Milestone demo:** two viewers chat in a live stream, see reactions and the viewer count move, a moderator times one out; followers get a live notification and web push.

### T23: Live chat · Track B

**Files:** `convex/chat/{schema,mutations,queries}.ts`, `convex/chat/chat.test.ts`; modify `convex/convex.config.ts` (Rate Limiter)

**Produces:**
- Table `live_stream_chat_messages` (shape from PLAN §11; index `by_session_and_created`).
- Session field `chatMode: "open" | "followers" | "disabled"` and `slowModeSeconds: 0 | 5 | 10 | 30 | 60`.
- `chat.send({ sessionId, content })` (1–500 chars, rate limit `chatSend` token bucket 3 per 5 s per user), `chat.listRecent({ sessionId })` (newest 50, ascending), `chat.remove({ messageId })`.

**Tests:** `rate limit` → 4th message within 5 s → `RATE_LIMITED`; `slow mode 10 s enforced`; `followers-only chat rejects stranger` → `FORBIDDEN`; `disabled chat rejects all but creator`; `removed message hidden from listRecent`; `chat closed after session ends`.

**Depends on:** T20

### T24: Presence and viewer counts · Track B

**Files:** `convex/live/presence.ts`, `convex/crons.ts`, `convex/live/presence.test.ts`; modify `convex/convex.config.ts` (Presence)

**Produces:** `live.heartbeat({ sessionId, sessionToken })` (10 s interval), `live.leave(...)`; cron `snapshotViewerCounts` every 10 s writes `viewerCount` and raises `peakViewerCount` for sessions in `live`/`reconnecting`.

**Tests:** `snapshot only raises peak`; `snapshot ignores ended sessions`; `count excludes viewers silent > 30 s`.

**Depends on:** T20

### T25: Live reactions · Track B

**Files:** `convex/reactions/live.ts`, `convex/reactions/live.test.ts`

**Produces:** `reactions.sendLive({ sessionId, reaction: LiveReactionType })` (rate limit 5 per second per user), sharded counter key `live:<sessionId>:<reaction>`; `reactions.liveTotals({ sessionId })` → `Record<LiveReactionType, number>`.

**Tests:** `rejects non-live reaction types` → `VALIDATION`; `rejects when session not live`; `rate limited at 6/s`; `totals sum per type`.

**Depends on:** T20

### T26: Live moderation · Track B

**Files:** `convex/moderation/{schema,live}.ts`, `convex/moderation/live.test.ts`

**Produces:** table `moderation_logs` (PLAN §13 shape); fills in `live_stream_bans` rows (`streamId`, `userId`, `until?`) and `live_stream_moderators` from T18. `live.addModerator`, `live.removeModerator`, `moderation.timeout({ sessionId, userId, seconds: 60 | 300 | 600 })`, `moderation.banFromStream`, `moderation.setChatMode`, `moderation.setSlowMode`, `moderation.emergencyEnd({ sessionId, reason })` (admin; calls `endSession`). Every action writes `moderation_logs`.

**Tests:** `moderator can delete messages, viewer cannot`; `timeout blocks chat until expiry`; `ban denies playback` (feeds T20 test); `every action writes a log row`.

**Depends on:** T23

### T27: Notifications · Track B

**Files:** `convex/notifications/{schema,create,queries,mutations,fanout}.ts`, `convex/notifications/notifications.test.ts`; modify follow, reaction, comment, mention, repost, follow-request and live hooks to call `notify`

**Produces:**
- Tables `notifications` (`userId`, `type: NotificationType`, `actorId?`, `postId?`, `sessionId?`, `readAt?`, `createdAt`; index `by_user_and_created`, `by_user_unread`), `notification_preferences` (per type: `inApp`, `push`, `email` booleans).
- `notify(ctx, { userId, type, actorId?, postId?, sessionId? })` — skips self, blocked/muted actors, and disabled prefs; collapses duplicate `like` from same actor+post.
- `internal.notifications.fanout.liveStarted({ sessionId, cursor? })` — Workpool, batches of 500 followers.
- `notifications.list`, `notifications.unreadCount`, `notifications.markRead`, `notifications.markAllRead`, `notifications.getPreferences`, `notifications.updatePreferences`.

**Tests:** `no self-notification`; `respects disabled preference`; `blocked actor does not notify`; `live_started reaches 1,200 followers in batches`; `duplicate webhook does not double notify` (pairs with T19).

**Depends on:** T19

### T28: Web push and email delivery · Track O

**Files:** `public/sw.js`, `src/lib/push.ts`, `convex/notifications/push.ts` (`"use node"`, `web-push`), `convex/notifications/email.ts`, `convex/notifications/delivery.test.ts`

**Produces:** `push.subscribe({ subscription })` / `push.unsubscribe`; table `push_subscriptions`; `internal.notifications.push.deliver({ notificationId })` scheduled by `notify` when the push pref is on; HTTP 404/410 from the push service deletes the subscription. Email only for `follow_request` and `live_started` digests in the MVP, via one provider action.

**Tests:** `410 deletes subscription` (mocked); `push skipped when pref off`.

**Depends on:** T27

### T29: Realtime UI · Track F

**Files:** `src/components/live/{ChatPanel,ReactionBar,ViewerCount,ModTools}.btsx`, `src/components/notifications/{Bell,NotificationItem}.btsx`, `src/pages/Notifications.btsx`, `src/pages/settings/Notifications.btsx`

**Verify:** chat auto-scrolls and shows rate-limit/slow-mode messages; reactions animate from `liveTotals` deltas; viewer count updates within ~10 s; mod tools appear only for moderators; bell badge updates live; push permission prompt works on staging (HTTPS).

**Depends on:** T23, T24, T25, T26, T27

---

## Phase 6 — Discovery (weeks 11–12)

**Milestone demo:** Explore shows trending posts, live now, recommended creators, categories and hashtag pages; search covers users, posts, live and hashtags.

### T30: Categories and hashtags · Track B

**Files:** `convex/discovery/categories.ts` (seed: Gaming, Music, Art, Finance, Fitness, Education, Tech, IRL), `convex/discovery/hashtags.ts`, tests

**Produces:** `categories.list()`, `hashtags.posts({ tag, paginationOpts })` filtered by `canViewPost`, `hashtags.trending({ limit = 10 })` (most posts in the last 24 h).

**Tests:** `hashtag page hides followers-only posts from strangers` (Review Focus 2); `trending counts only last 24 h`.

**Depends on:** Phase 5 complete

### T31: Search across content · Track B

**Files:** `convex/search/{posts,live,hashtags,all}.ts`, extend `convex/search/search.test.ts`

**Produces:** `search.posts`, `search.live`, `search.hashtags`, `search.all({ q })` → `{ users, posts, live, hashtags }` (5 each). Posts search returns only `public` posts.

**Tests:** `post search excludes followers-only and removed`; `live search returns only live sessions`.

**Depends on:** T30

### T32: Discovery ranking · Track B

**Files:** `convex/discovery/score.ts`, `convex/discovery/score.test.ts`, `convex/discovery/feed.ts`; cron in `convex/crons.ts`

**Produces:**
- `baseScore({ ageHours, engagement, quality }): number` with `recencyScore = 1 / (1 + ageHours / 6)`, `engagementScore = log10(1 + reactions + 2*comments + 3*reposts) / 4` capped at 1, weights from Global Constraints.
- Table `post_scores` (`postId`, `baseScore`, `updatedAt`; index `by_score`); cron every 5 min recomputes posts from the last 72 h.
- `feed.discover({ paginationOpts })` adds `relationshipScore` (0.2 if viewer follows author, 0.1 if mutual follower follows author) and `relevanceScore` (shared hashtags with viewer's recent likes) at read time; max 2 posts per author per page.
- `discovery.recommendedCreators({ limit = 5 })`, `discovery.trendingLive({ limit = 6 })`.

**Tests:** `weights match spec` (exact numbers for a fixed input); `newer post outranks older with equal engagement`; `author diversity cap of 2 per page`.

**Depends on:** T30

### T33: Explore UI · Track F

**Files:** `src/pages/Explore.btsx`, `src/pages/Hashtag.btsx`, `src/pages/Category.btsx`, `src/components/shell/DiscoveryRail.btsx` (fill with trending + suggestions)

**Verify:** tabs For you / Live / Creators; search page shows grouped results; category and hashtag pages paginate.

**Depends on:** T31, T32

---

## Phase 7 — Safety & operations (weeks 13–14)

**Milestone demo:** a user reports a post and a chat message; a moderator reviews them in the admin dashboard, removes the post, suspends the account; the suspended user is signed out of all actions.

### T34: Reports and admin actions · Track B

**Files:** `convex/moderation/{reports,admin}.ts`, `convex/moderation/admin.test.ts`

**Produces:** table `reports` (`reporterId`, `targetType: "user" | "post" | "comment" | "live_session" | "chat_message"`, `targetId`, `reason: "spam" | "harassment" | "nudity" | "violence" | "other"`, `details?`, `status: "open" | "actioned" | "dismissed"`, `createdAt`; index `by_status_and_created`). `reports.create`, `admin.listReports`, `admin.resolveReport({ reportId, action: "dismiss" | "hide" | "remove" | "suspend_user" })`, `admin.setVerified({ userId, verified })`, `admin.setRole`, `admin.suspend({ userId, reason })`, `admin.unsuspend`. All write `moderation_logs`.

**Tests:** `non-moderator gets FORBIDDEN`; `remove sets post status removed and hides it from feeds`; `suspended user's mutations throw ACCOUNT_SUSPENDED`; `duplicate report by same user is ignored`.

**Depends on:** Phase 6 complete

### T35: Admin dashboard UI · Track F

**Files:** `src/pages/admin/{Dashboard,Users,Reports,LiveMonitoring,Content}.btsx`, route guard on `role`

**Verify:** reports queue with target preview and actions; live monitoring lists live sessions with emergency end; users page can suspend, verify, change role; non-admins redirected.

**Depends on:** T34

### T36: Rate limits and spam checks everywhere · Track B

**Files:** `convex/lib/rateLimits.ts`, `convex/lib/spam.ts`, `convex/lib/rateLimits.test.ts`

**Produces:** one config: `postCreate` 10/min, `commentCreate` 20/min, `follow` 60/hour, `report` 20/hour, `chatSend` (T23), `liveReaction` (T25), `uploadUrl` 30/hour. `looksLikeSpam(text): boolean` (more than 3 links, or same text posted 3× in 10 min by the user). Applied to every listed mutation.

**Tests:** one `RATE_LIMITED` test per limit; `spam check rejects 4 links`.

**Depends on:** T34

### T37: Analytics, logging, monitoring, load test · Track O

**Files:** `convex/analytics/creator.ts`, `src/pages/creator/Analytics.btsx`, `scripts/load/live-chat.ts`, `docs/runbooks/monitoring.md`

**Produces:** creator analytics per session (duration, peak viewers, chat messages, reactions, new followers during stream); Convex log streaming configured to the team's log tool; frontend error reporting; a load script (Node `ConvexClient`) simulating 1,000 viewers and 20 chat msgs/s on one session.

**Verify:** load test on staging: chat send p95 < 500 ms, no function errors, viewer count within ±5% of simulated viewers.

**Depends on:** T34

### T38: Account deletion · Track B

**Files:** `convex/users/deletion.ts` (`"use node"` for Firebase Admin), `convex/users/deletion.test.ts`

**Produces:** `users.requestDeletion()` → marks `status "deleted"`, schedules `internal.users.deletion.purge` that removes posts, comments, reactions, follows, feed items, notifications, media (R2 + Mux), and deletes the Firebase user.

**Tests:** `deleted user disappears from search and feeds immediately`; `purge removes all owned rows` (counts per table go to 0).

**Depends on:** T34

---

## Phase 8 — Beta launch (weeks 15–16)

**Milestone demo:** production URL; invited creators onboard and stream; the PLAN §17 MVP checklist passes item by item.

### T39: Production environment and security review · Track B + O

**Files:** `docs/runbooks/deploy.md`, `docs/runbooks/security-review.md`, production Convex deployment + Cloudflare route

**Verify:** separate prod Firebase project, Convex prod deployment, Mux prod environment and webhook URL; all env vars set; security checklist run: every public function calls `requireUser`/visibility helpers (grep audit), no secrets in bundle (`grep -r MUX_ dist/` empty), webhook signature enforced, signed playback for non-public sessions, CSP header set in `wrangler.jsonc`.

**Depends on:** Phase 7 complete

### T40: UX polish, mobile, creator onboarding · Track F

**Files:** `src/pages/creator/Onboarding.btsx`, fixes across pages

**Verify:** every page usable at 375 px; creator onboarding walks through channel creation, OBS settings (server URL, key, recommended 1080p30 / 6 Mbps / keyframe 2 s), test stream; empty states and error toasts for every `ErrorCode`.

**Depends on:** T39

### T41: Beta release · Track O

**Verify:** PLAN §17 checklist walked end to end on production by two people; performance pass (Lighthouse ≥ 90 on Home and Live Viewer, mobile); invite list loaded; rollback steps in `docs/runbooks/deploy.md` rehearsed once.

**Depends on:** T40

---

## Spec coverage

| PLAN section                    | Tasks                       |
| ------------------------------- | --------------------------- |
| §3 Stack, auth wiring           | T01–T04, T08                |
| §4 Architecture, repo layout    | T01, T02                    |
| §5 Streaming lifecycle          | T17, T18, T19, T20          |
| §6 Studio, viewer experience    | T22, T29                    |
| §7 Accounts, follows, posts, comments, reactions | T03, T06, T09, T10, T13, T15, T25 |
| §8 Feeds                        | T14, T32                    |
| §9 Database                     | owned by the task that introduces each table |
| §10 Functions                   | each listed in its domain task |
| §11 Realtime                    | T23, T24, T25               |
| §12 Notifications               | T27, T28                    |
| §13 Moderation                  | T26, T34, T35, T36          |
| §14 Pages                       | T05, T06, T11, T16, T22, T29, T33, T35 |
| §15 UI direction                | T05, T40                    |
| §17 MVP checklist               | T41                         |
| §18 Mux details                 | T17, T18, T19, T20, T21     |
| §20 Scaling                     | T24, T25, T36, T37          |
| §21 Provider abstraction        | T17                         |
| Account deletion (§7A)          | T38                         |
| After MVP (DMs, stories, monetization, ML, mobile apps) | not scheduled |
