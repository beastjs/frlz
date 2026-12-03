# Super Crush Execution Strategy

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The **Execution configuration** section below overrides that skill's defaults where they differ.

**Goal:** Turn `docs/PLAN.md` into 31 full-stack tasks that take the Beast starter to a beta-ready social + live streaming web app, with something the owner can click through and test after every task.

**Architecture:** Beast/Octane web app in `src/` talks only to Convex (`convex/`), which owns data, permissions, realtime, jobs and search. Firebase proves identity; Mux handles video; R2 stores images. Every task is a vertical slice: the Convex functions (with tests) **and** the screens that use them.

**Tech Stack:** Beast (Octane 0.19) + rsbuild, TypeScript, Tailwind + `@octanejs/base-ui`, Zustand (vanilla stores), Convex (`convex/browser` client; components: Presence, Rate Limiter, Sharded Counter, Workpool, R2), Firebase Auth (generated client in `src/lib/firebase/`), Mux (`@mux/convex` component + `@mux/ts` SDK, `@mux/mux-player`), Vitest + `convex-test`, Cloudflare (Wrangler).

**Spec:** `docs/PLAN.md`

## Execution configuration

Decided by the project owner; binding for the controller.

| Role                                     | Model             | Effort   |
| ---------------------------------------- | ----------------- | -------- |
| Implementer (one per task)               | `opus` (Opus 5.5) | `high`   |
| Fix-loop implementer rounds (incl. 4–5)  | `opus`            | `high`   |
| Pre-flight conflict scan                 | `opus`            | `medium` |
| Task reviewer (spec + quality)           | `opus`            | `medium` |
| Scoped re-reviews in the fix loop        | `opus`            | `medium` |
| Final whole-branch reviewer              | `opus`            | `medium` |
| Any other helper agent                   | `opus`            | `medium` |

Always pass `model` and `effort` explicitly on every dispatch.

### Owner checkpoints (overrides "continuous execution")

The owner wants to test each slice and steer as the build goes. So:

- **After every task** (review clean or parked), the controller stops and posts a short checkpoint: what was built, the task's **You can test** steps, anything parked, and the next task's title. It waits for the owner's go-ahead or change requests before dispatching the next task.
- The owner can switch to **milestone-only checkpoints** (stop only after Tasks 5, 8, 12, 16, 21, 24, 28, 31) by saying so; the controller records that in the Change log.
- **Change requests** from the owner are written to the **Change log** at the end of this file, then applied: changes to future tasks are edited into those tasks before dispatch; changes to finished work become a new task (`Task <N>b: …`) inserted right after the current one.
- The skill's four hard stops still apply at any point (destructive operations, security-sensitive actions, pushes/merges/publishes, a plan too broken to continue).

### Workspace

- Work on branch `build/mvp` **in this checkout** (no separate worktree), so `bun run dev` in the project folder always shows the latest slice. Create the branch from `main` at the start, after committing pending setup changes with the owner's OK.
- Keep `bunx convex dev` running in a terminal during execution; it pushes functions to the **dev** deployment. Never run `convex deploy` to production or `wrangler deploy` to production without asking.
- Secrets live in `.env` (frontend, `PUBLIC_*` only reaches the bundle), `.dev.vars` (Wrangler), and Convex env (`bunx convex env set`, dev deployment). None are ever committed.

## How each task works

Every task is a vertical slice with four parts:

1. **Backend** — Convex tables and functions, test-first.
2. **Frontend** — the pages/components that use them.
3. **Tests** — automated tests the implementer writes first (Vitest + `convex-test`; pure TS helpers under `src/` also use Vitest).
4. **You can test** — the manual walkthrough the owner does at the checkpoint.

### Standard task cycle

- [ ] **1.** Write the tests listed under **Tests**; run `bun run test`; expect FAIL.
- [ ] **2.** Implement the backend **Produces** items; run `bun run test`; expect PASS.
- [ ] **3.** Build the frontend items; run `bun run dev` and walk the **You can test** steps at 1280 px and 375 px widths.
- [ ] **4.** Run `bun run check` and `bun run test`; both pass.
- [ ] **5.** Commit (`feat(<area>): …`). One or more commits per task is fine.

### Definition of done (every task)

- Listed tests exist and pass; `bun run check` passes.
- Every new Convex function checks auth and permissions itself; it never trusts an argument for the caller's identity.
- Every list/filter query uses an index and is paginated or capped.
- No stream key, Firebase token, or secret appears in a query result, log line, or client bundle.
- Every **You can test** step works in the browser against the dev deployment.
- Files marked "Generated by @beastjs/auth" are not edited by hand; wrap them instead.

## Global Constraints

Copied from `docs/PLAN.md`; every task inherits them.

- Backend is Convex only. No Node API server, WebSocket server, Redis, BullMQ, or Meilisearch in the MVP.
- Firebase ID tokens verified by Convex via `convex/auth.config.ts` (`domain: "https://securetoken.google.com/<firebase-project-id>"`, `applicationID: "<firebase-project-id>"`).
- `LiveStatus = "waiting" | "connecting" | "live" | "reconnecting" | "ended" | "failed"`.
- `ReactionType = "like" | "love" | "laugh" | "fire" | "clap" | "wow"`; `LiveReactionType = "love" | "fire" | "clap"`.
- `PostType = "text" | "image" | "video" | "carousel" | "live_announcement" | "replay"`; `PostVisibility = "public" | "followers" | "private"`.
- One persistent Mux live stream per creator (`live_streams`, with `muxPlaybackId` and `muxSignedPlaybackId`); one `live_stream_sessions` row per broadcast.
- Stream keys are never stored in Convex and never returned by a query; only owner/admin actions fetch or reset them.
- Mux webhooks: verify `mux-signature`, dedupe by event ID in `webhook_events`, schedule processing, return 200 fast, never move a session backwards.
- Following feed is fan-out on write into `feed_items`, cursor-paginated.
- Live reactions and hot counts use sharded counters; viewer counts are snapshotted by a cron, not written per join.
- Discovery score = `recency*0.25 + engagement*0.25 + relationship*0.20 + relevance*0.20 + quality*0.10`.
- Notifications fan out through Workpool in batches; never from inside the webhook HTTP action.
- Dark-first UI, 8–12 px radius, Inter, one accent color for live states and primary actions.
- **Frontend skills (owner requirement):** before writing or changing any UI (`.btsx`, CSS, components, pages), the implementer invokes the `anthropic-skills:emil-design-eng` skill and follows it. Before adding or changing any motion (transitions, animated reactions, toasts, dialogs, skeletons, live pill pulses), the implementer also invokes `anthropic-skills:animate` and follows it. Reviewers check UI work against both.

### Conventions fixed by this strategy

- **Errors:** `fail(code: ErrorCode, message?: string): never` in `convex/lib/errors.ts` throws `ConvexError({ code, message })`. Codes: `UNAUTHENTICATED`, `ACCOUNT_SUSPENDED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION`, `BLOCKED`, `RATE_LIMITED`, `USERNAME_TAKEN`, `SESSION_ACTIVE`, `BANNED`. Tests assert on `code`. The UI maps each code to a toast message in `src/lib/errors.ts`.
- **Time:** timestamps are `number` (ms since epoch).
- **Backend tests:** `convex/<domain>/<domain>.test.ts`. Helpers in `convex/test/helpers.testing.ts` (two dots so the Convex CLI does not push it): `setup(): TestConvex`, `signUp(t, username, opts?: { isPrivate?: boolean; role?: "user" | "moderator" | "admin" }): Promise<{ as: TestConvexForIdentity; userId: Id<"users"> }>`. Identity: `t.withIdentity({ tokenIdentifier: "firebase|<uid>", subject: "<uid>" })`.
- **Frontend data access:** only through `src/lib/convex/hooks.ts` (Task 3): `useQuery`, `usePaginatedQuery`, `useMutation`, `useAction`.
- **Routing:** only through `src/lib/router.ts` (Task 2).
- **Env vars** — Convex: `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET`, `MUX_WEBHOOK_SECRET`, `MUX_SIGNING_KEY_ID`, `MUX_SIGNING_PRIVATE_KEY`, `APP_ORIGINS` (comma-separated browser origins allowed to upload videos; Task 16), `R2_*` (per the R2 component), `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `FIREBASE_SERVICE_ACCOUNT`. Frontend `.env`: `PUBLIC_CONVEX_URL`, `PUBLIC_FIREBASE_*`, `PUBLIC_VAPID_PUBLIC_KEY`. `.env.example` lists every name with an empty value.

## Review Focus

Failure modes the spec implies but feature tests tend to miss. Each has a pinned test in its owning task.

1. **Duplicate or out-of-order Mux webhooks** — a retried `active` must not re-notify followers; `active` after `idle` must not reopen an ended session. → Task 14.
2. **Visibility leaks through side doors** — a followers-only or blocked author's post must not appear via feed, search, hashtag page, profile grid, repost, or notification. → Task 6 matrix, reused by Tasks 9, 10, 12, 22, 23.
3. **First sign-in race** — two tabs calling `users.ensureCurrent` at once must yield one `users` row. → Task 3.
4. **Encoder reconnect** — OBS dropping for 20 s and reconnecting must keep the same session and replay. → Task 14.
5. **Stream key exposure** — no query, including creator and admin dashboards, may return a stream key. → Task 13.

## Task overview

| #  | Task                                      | Backend                          | Frontend                              | Milestone |
| -- | ----------------------------------------- | -------------------------------- | ------------------------------------- | --------- |
| 1  | Tooling, test runner, staging deploy      | test harness, errors, validators | env wiring, deploy script             |           |
| 2  | App shell, router, design system          | —                                | tokens, UI kit, 3-column shell        |           |
| 3  | Sign-in end to end                        | auth config, users, ensureCurrent| Convex hooks, session store, sign-in  |           |
| 4  | Usernames and profiles                    | profiles, claim, update          | onboarding, profile, edit profile     |           |
| 5  | Avatars and covers                        | R2 uploads, media_assets         | ImageUpload, edit profile images      | **M1**    |
| 6  | Privacy, blocks, mutes                    | graph tables, visibility helpers | privacy + blocked settings            |           |
| 7  | Follow and follow requests                | follows, requests, counts        | FollowButton, lists, requests inbox   |           |
| 8  | People search                             | user search index                | search box + results                  | **M2**    |
| 9  | Create and view posts                     | posts, media, parsing            | composer, PostCard, post page, grid   |           |
| 10 | Following feed                            | feed_items fan-out, backfill     | Home feed with infinite scroll        |           |
| 11 | Reactions and bookmarks                   | reactions, bookmarks             | reaction bar, bookmarks page          |           |
| 12 | Comments and reposts                      | comments, pins, reposts          | comment thread, repost button         | **M3**    |
| 13 | Creator channel and stream key            | Mux provider, channels, sessions | Go Live page, key reveal/copy/reset   |           |
| 14 | Going live (webhooks)                     | webhook pipeline, state machine  | live status pill, announcement post   |           |
| 15 | Watching a stream                         | viewer access, signed playback   | Live list, viewer page, replay        |           |
| 16 | Video posts                               | Mux direct upload                | video in composer + player in feed    | **M4**    |
| 17 | Live chat                                 | chat, slow mode, chat modes      | chat panel                            |           |
| 18 | Viewers and live reactions                | presence, count cron, counters   | viewer count, reaction bar animation  |           |
| 19 | Live moderation                           | moderators, bans, timeouts, logs | mod tools in chat                     |           |
| 20 | In-app notifications                      | notifications, prefs, fan-out    | bell, notifications page, settings    |           |
| 21 | Push and email                            | web push, email action           | push opt-in, service worker           | **M5**    |
| 22 | Categories and hashtags                   | categories, hashtag queries      | category + hashtag pages              |           |
| 23 | Search everything                         | post/live/hashtag search         | grouped search page                   |           |
| 24 | Explore and recommendations               | scores cron, discover feed       | Explore tabs, discovery rail          | **M6**    |
| 25 | Reporting and admin                       | reports, admin actions, roles    | report dialogs, admin dashboard       |           |
| 26 | Rate limits and spam                      | limits config, spam check        | friendly limit/spam messages          |           |
| 27 | Account deletion                          | deletion + purge                 | delete-account flow                   |           |
| 28 | Creator analytics and monitoring          | session analytics, load script   | analytics page                        | **M7**    |
| 29 | Production environment                    | prod deployment, security review | CSP, prod env wiring                  |           |
| 30 | Polish and creator onboarding             | —                                | mobile pass, onboarding, empty states |           |
| 31 | Beta release                              | —                                | MVP checklist walkthrough             | **M8**    |

Tasks run in order; each depends on all earlier tasks unless noted.

---

## Phase 1 — Foundation

### Task 1: Tooling, test runner, staging deploy

**Goal:** a test harness, shared backend helpers, and a one-command staging deploy, so every later slice can be tested and shown.

**Backend**
- Add `vitest`, `convex-test`, `@edge-runtime/vm`; create `vitest.config.ts` (`environment: "edge-runtime"`, `server.deps.inline: ["convex-test"]`, includes `convex/**/*.test.ts` and `src/**/*.vitest.ts`).
- `package.json` scripts: `"test": "vitest run && bun test src/lib/firebase-admin"` (the generated Firebase admin tests use `node:test`), `"convex:dev": "convex dev"`, and `"typecheck": "tsrx-tsc --noEmit && tsc -p convex/tsconfig.json --noEmit"` so `check` also typechecks `convex/`.
- `convex/lib/errors.ts` (`ErrorCode`, `fail`), `convex/lib/validators.ts` (`vReactionType`, `vLiveReactionType`, `vPostType`, `vVisibility`, `vLiveStatus` per Global Constraints), `convex/schema.ts` (empty `defineSchema({})` that later tasks extend by spreading `*Tables` objects from domain folders), `convex/test/helpers.testing.ts` (`setup` now; `signUp` in Task 3). `setup()` calls `convexTest(schema)` with **no** modules glob (convex-test finds `convex/` itself when inlined), and has a single place where later tasks register Convex components for tests (e.g. `register(t)` from `@convex-dev/<x>/test`). No file under `convex/` may contain `import.meta.glob`.

**Frontend / ops**
- `.env.example`: keep the generated Firebase block untouched; append a separate `# Super Crush` block with `PUBLIC_CONVEX_URL` and every other name in Conventions. `convex dev` writes `CONVEX_URL` to `.env.local`, but the browser only sees `PUBLIC_*`: document in `.env.example` that `PUBLIC_CONVEX_URL` must equal it.
- Add `wrangler` as a pinned devDependency. `wrangler.jsonc`: static assets from `dist/`, `not_found_handling: "single-page-application"`, staging worker name `supercrush-staging`.
- `scripts/deploy-staging.sh` + `"deploy:staging"` script: `bun run check && bun run test && bunx wrangler deploy --env staging`. (CI workflow `.github/workflows/ci.yml` running check + test is added too; it activates once a GitHub remote exists.)

**Tests**
- `convex/lib/errors.test.ts`: `fail throws ConvexError with code` → `err.data.code === "FORBIDDEN"`.
- `convex/test/smoke.test.ts` (harness check only — it proves the test setup starts): `setup()` runs a trivial `t.run` that reads `_scheduled_functions` and gets `[]`.

**You can test**
- `bun run test` shows the new tests plus the 16 existing Firebase admin tests passing.
- `bun run deploy:staging` (after `bunx wrangler login`) prints a `*.workers.dev` URL that serves the current starter screen. Staging uses the **dev** Convex deployment for now.
- With `bunx convex dev` running, nothing under `convex/test/` is pushed and the push succeeds.

### Task 2: App shell, router, design system

**Goal:** the dark three-column shell with working navigation, so every later page has a home.

**Frontend**
- `src/lib/router.ts` + `src/lib/router.vitest.ts`: `matchRoute(pattern: string, path: string): Record<string, string> | null` (pure, no `window` access at module top level so it runs under any test environment), `navigate(path: string, opts?: { replace?: boolean }): void` (History API), `useRoute(): { path: string; params: Record<string, string>; route: RouteDef | null }` (Octane `useSyncExternalStore`), `Link` component in `src/components/ui/Link.btsx`.
- `vitest.config.ts`: give `src/**/*.vitest.ts` its own environment (Node) separate from the Convex `edge-runtime` tests (vitest `projects` or per-glob environment).
- Design tokens: **reuse the token system already in `src/style.css`** (`--background`, `--foreground`, `--muted-foreground`, `--surface`, `--border`, `--accent`, `--primary`, `--destructive`, `--radius`, … mapped into Tailwind `@theme`). Add only what's missing: `--surface-2`, and `--live` as an alias of `--accent` (one accent color). Set `--radius` so `--radius-sm`/`--radius-md` land at 8 px/12 px; put Inter first in `--font-sans`. Dark is the default theme (`.dark` on `<html>`), light stays available. Do not create a parallel token file.
- `src/components/ui/{Button,Input,Textarea,Avatar,Card,Tabs,Dialog,Badge,Toast,Spinner}.btsx` wrapping `@octanejs/base-ui` where it has the primitive.
- `src/lib/errors.ts`: `errorMessage(code: ErrorCode | string | undefined): string` mapping every Convex error code (see Conventions) to a short friendly message, plus a generic fallback; `Toast` uses it. Later tasks only refine copy.
- `src/components/shell/{AppShell,NavRail,BottomNav,DiscoveryRail}.btsx`; `src/App.btsx` renders the shell + route outlet. Route table in `src/routes.ts`: each entry `{ path, page, auth: "required" | "optional", nav?: { label, icon } }`. Use the paths later tasks need: `/` Home (required), `/explore` (optional), `/live` (optional), `/notifications` (required), `/bookmarks` (required), `/u/:username` Profile (optional), `/creator/go-live` Go Live (required), `/settings` (required), `/login` and `/register` (optional), 404. "Create" is a nav button that will open the composer dialog (Task 9), not a route. Pages are placeholders; Task 3's sign-in guard reads the `auth` flag.
- Below 768 px: single column, bottom nav, discovery rail hidden.

**Tests**
- `src/lib/errors.vitest.ts`: every `ErrorCode` has a non-empty message; unknown code → generic fallback.
- `router.vitest.ts`: `matchRoute("/u/:username", "/u/ana")` → `{ username: "ana" }`; `matchRoute("/u/:username", "/u")` → `null`; `"/u/ana/"` matches; params are URI-decoded.

**You can test**
- Every nav item opens its placeholder page; browser back/forward works; an unknown URL shows the 404 page.
- Resize to phone width: bottom nav appears, right rail disappears.

### Task 2b: Shell accessibility polish

**Goal:** fix the accessibility gaps the Task 2 review found, before later tasks build on the shell. Owner-requested.

**Frontend**
- `src/components/shell/BottomNav.btsx`: visible keyboard focus on every item — use the same `focus-visible:ring-2 focus-visible:ring-accent` treatment the other nav surfaces use (the current item is already `text-foreground`, so a colour change alone is invisible).
- Route change: after navigation, move focus to the new page's main heading (`PageHeader` renders its `h1` with `tabIndex={-1}`; focus without scrolling jumps) and set `document.title` per route as `"<Page title> · Super Crush"` (`"Super Crush"` on Home). Route definitions in `src/routes.ts` carry the title. Do not steal focus on the initial page load.
- Touch targets ≥ 44×44 px without changing the visual size (padding or a pseudo-element hit area): mobile app-bar links (`AppShell.btsx`, currently 40 px), Dialog close button (32 px), Toast dismiss button (28 px).
- `src/components/ui/Avatar.btsx`: the fallback exposes the person's name to assistive tech reliably (`role="img"` + `aria-label` on the avatar root, initials `aria-hidden`), and an avatar used purely decoratively next to a visible name can be marked decorative.

**Tests**
- `src/lib/routeTitle.vitest.ts` (or beside wherever the title logic lives as a pure function): `pageTitle(route)` → `"Explore · Super Crush"` for Explore, `"Super Crush"` for Home, `"Page not found · Super Crush"` for the 404.

**You can test**
- Tab through the bottom nav at phone width: every item, including the current one, shows a clear focus ring.
- Click Explore: the browser tab reads "Explore · Super Crush", and a screen reader (VoiceOver, Cmd+F5) announces the Explore heading.
- At phone width, the top-bar icons, dialog close and toast close are easy to tap.

### Task 3: Sign-in end to end

**Goal:** sign in with Google or email, and the app knows who you are in Convex.

**Backend**
- `convex/auth.config.ts` with the Firebase provider, project ID read from `process.env.FIREBASE_PROJECT_ID` (set per Convex deployment: the configured dev project on dev and a separate project in production). Add `FIREBASE_PROJECT_ID` to `.env.example`'s Convex list.
- `convex/users/schema.ts`: `users` — `tokenIdentifier`, `firebaseUid`, `email?`, `role: "user" | "moderator" | "admin"`, `status: "active" | "suspended" | "deleted"`, `verified: boolean`, `createdAt`; index `by_token`.
- `convex/lib/auth.ts`: `getCurrentUser(ctx): Promise<Doc<"users"> | null>`, `requireUser(ctx): Promise<Doc<"users">>` (throws `UNAUTHENTICATED` when signed out or the row is `deleted`, `ACCOUNT_SUSPENDED` when suspended). Never parse `tokenIdentifier`; take `firebaseUid` from `identity.subject`. `requireRole(ctx, role: "moderator" | "admin"): Promise<Doc<"users">>` (admin satisfies moderator).
- `users.me` query → `{ user: Doc<"users">; profile: null } | null` (profiles arrive in Task 4, which widens `profile`); `users.ensureCurrent` mutation → `Id<"users">`, refuses (`UNAUTHENTICATED`) to recreate or reactivate a `deleted` row.
- Complete `signUp(t, username, opts?: { role?: "user" | "moderator" | "admin" })` in `convex/test/helpers.testing.ts`: creates the user only (username is stored from Task 4; `isPrivate` is added in Task 6).

**Frontend**
- `src/lib/convex/client.ts`: singleton `ConvexClient(import.meta.env.PUBLIC_CONVEX_URL)`; `client.setAuth(fetchToken)` where `fetchToken({ forceRefreshToken })` calls `auth.currentUser?.getIdToken(forceRefreshToken)`; cleared on sign-out.
- `src/lib/convex/hooks.ts`:
  - `useQuery<Q extends FunctionReference<"query">>(query: Q, args: FunctionArgs<Q> | "skip"): FunctionReturnType<Q> | undefined`
  - `usePaginatedQuery<Q>(query: Q, args: Omit<FunctionArgs<Q>, "paginationOpts"> | "skip", opts: { initialNumItems: number }): { results: Item[]; status: "loading" | "loadingMore" | "canLoadMore" | "exhausted"; loadMore(n: number): void }` — each loaded page is its own subscription keyed by cursor; results concatenate in order.
  - `useMutation(m)` / `useAction(a)` → `(args) => Promise<Return>`.
- `src/stores/session.ts` (Zustand vanilla + `useSession()` via `useSyncExternalStore`): `{ status: "loading" | "signedOut" | "needsUsername" | "ready"; me: MeResult | null }`. Uses the generated `subscribeToAuthState` / `signInWithGoogle` / `signOutUser` from `src/lib/firebase/`; after Firebase sign-in calls `users.ensureCurrent`.
- Guard redirects must not count as a user navigation for the Task 2b focus rule: a redirect on first load (e.g. signed-out → `/login`) must not move focus to the heading.
- Bottom-nav Create button: give it a 44 px hit area (it renders 36 px tall) with the same `::after` technique Task 2b used, no visual change.
- `src/lib/firebase/email.ts` (hand-written, beside the generated files): `signInWithEmail(email, password)`, `signUpWithEmail(email, password)`, `sendPasswordReset(email)`.
- Pages: `/login`, `/register` (Google button + email form); signed-in user menu in `NavRail` with avatar + sign out; route guard reads each route's `auth` flag from `src/routes.ts` (Task 2): `required` routes redirect to `/login?next=<path>` when signed out and return there after sign-in.

**Tests** (`convex/users/users.test.ts`)
- `me is null when signed out`
- `ensureCurrent creates one active user with role "user"`
- `ensureCurrent is idempotent` → two calls (`Promise.all`) leave exactly one row (Review Focus 3; convex-test serialises mutations, so this checks idempotency, not the real race, which Convex OCC handles)
- `requireUser rejects deleted user` → `UNAUTHENTICATED`; `ensureCurrent refuses a deleted row`
- `requireUser rejects suspended user` → `ACCOUNT_SUSPENDED`

**You can test**
- Sign in with Google, then sign out; sign up and sign in with email/password; refresh keeps you signed in.
- Convex dashboard → `users` table shows exactly one row per account, even after signing in from two tabs at once.
- Visiting `/settings` or `/notifications` while signed out sends you to `/login`, and after signing in you land back where you were going.

### Task 4: Usernames and profiles

**Goal:** a new user picks a username and gets a public profile page.

**Backend**
- `convex/profiles/schema.ts`: `profiles` — `userId`, `username`, `usernameLower`, `displayName`, `bio?`, `website?`, `avatarAssetId?: Id<"media_assets">`, `coverAssetId?: Id<"media_assets">` (declared as optional strings until Task 5 creates `media_assets`, then tightened), `isPrivate: boolean` (the single source of truth for account privacy — Task 6 must not duplicate it), `searchText`; indexes `by_user`, `by_username_lower`; search index `search_text` on `searchText`.
- `convex/profiles/username.ts`: `validateUsername(name: string): string | null` (error message or null): 3–30 chars, `^[a-z0-9_]+$` after lowercasing, not in `["admin","api","app","creator","live","explore","settings","login","register","search","asgard","me","u","p","c","tag","notifications","bookmarks","onboarding","requests"]`.
- `profiles.claimUsername({ username, displayName })`, `users.getByUsername({ username })` → `ProfileView | null`, `users.updateMe({ displayName?, bio?, website? })` (image fields arrive in Task 5 as asset IDs, never client URLs). Bio ≤ 160 chars; website must be `https://`; display name 1–50 chars, trimmed.
- `ProfileView` (exported type in `convex/profiles/types.ts`): `{ userId, username, displayName, bio?, website?, avatarUrl: string | null, coverUrl: string | null, isPrivate, verified, isSelf: boolean }` — URLs resolved server-side at read time (null until Task 5).
- `users.me` widens to `{ user: Doc<"users">; profile: ProfileView | null } | null`; session status `needsUsername` when profile is null. `signUp(t, username, opts?)` in the test helper now also claims the username.
- The Profile nav item links to `/u/<your username>` (replacing the `/u/me` placeholder) and to `/onboarding` when you have none.
- Hardening carried from Task 3 review (do these here, since this task adds the first real query consumers):
  - An error boundary around the route outlet in `App.btsx` so a failing query shows an inline error with Retry instead of blanking the app; it must not reset paginated stores that are still mounted elsewhere.
  - A failing `users.me` subscription must not leave the session stuck in `loading`: surface an error state with Retry and Sign out.
  - Only an `UNAUTHENTICATED` rejection from `ensureCurrent` signs the user out of Firebase; transient errors show a toast and retry.
  - Catch rejections from the generated `consumeRedirectResult()` and show them (e.g. `account-exists-with-different-credential`) instead of dropping them.

**Frontend**
- `/onboarding` (username with live availability check via a `profiles.isUsernameAvailable` query, display name), auto-redirect there while `needsUsername`.
- `/u/:username` profile page: cover, avatar, name, bio, website, counts placeholders, tabs (Posts / Live / Replays — empty states for now).
- `/settings/profile` edit form.

**Tests** (`convex/profiles/profiles.test.ts`, plus `.vitest.ts` tests for any new pure session/boundary logic)
- `me returns ProfileView after claimUsername`; `claimUsername twice is rejected` → `VALIDATION`; `getByUsername returns null for unknown name`
- `username is case-insensitive unique` → `Ana` then `ana` → `USERNAME_TAKEN`
- `rejects reserved names` / `rejects bad characters` / `rejects 2-char and 31-char names`
- `bio over 160 chars rejected` → `VALIDATION`; `website must be https`

**You can test**
- New account lands on onboarding; taken names show "taken" as you type; after saving you see `/u/<you>`.
- Edit bio and website; changes show on the profile without a reload.
- Another account can open your profile URL.

### Task 5: Avatars and covers

**Goal:** upload a profile photo and cover image.

**Backend**
- Register `@convex-dev/r2` in `convex/convex.config.ts`, and register it in the test harness's single component-registration place in `convex/test/helpers.testing.ts` (the component's `/test` helper or `t.registerComponent`).
- `convex/media/schema.ts`: `media_assets` — `ownerId`, `kind: "image" | "video"`, `status: "pending" | "ready" | "failed"`, `r2Key?`, `muxUploadId?`, `muxAssetId?`, `muxPlaybackId?`, `width?`, `height?`, `contentType`, `size`, `createdAt`; indexes `by_owner`, `by_mux_upload`, `by_mux_asset`.
- `media.createImageUploadUrl({ contentType, size })` → `{ assetId, uploadUrl }`; `media.confirmImageUpload({ assetId })` → `{ assetId }` (marks it `ready`). Signed R2 URLs expire, so never store URLs: profiles store `avatarAssetId`/`coverAssetId` and `ProfileView` resolves URLs at read time.
- `users.updateMe` gains `avatarAssetId?` / `coverAssetId?`: the server checks the asset is owned by the caller, is an image and is `ready`. Tighten the profile fields to `v.id("media_assets")`. Allowed `image/jpeg`, `image/png`, `image/webp`, `image/gif`; max 10 MB.

**Frontend**
- `src/components/media/ImageUpload.btsx`: pick/drag file, client-side type/size check, progress, preview, calls the two functions.
- Avatar and cover pickers on `/settings/profile`.

**Fix-ups from the Task 4 review** (same form and page; each needs a test where it has pure logic)
- Usernames: also require the raw input to match `^[A-Za-z0-9_]+$` before lowercasing (rejects e.g. the Kelvin sign "K", which lowercases to "k").
- Website: reject URLs with a username or password part (`https://google.com@evil.example`).
- Edit form (`ProfileSettingsPage`): don't overwrite newer edits made elsewhere — when the live profile changes and the form is not dirty, refresh the fields; when it is dirty, show a "profile changed elsewhere" notice instead of silently overwriting.
- Onboarding: show an inline message (wired with `aria-describedby`) for an empty or invalid display name, and shake/focus the right field; a failed `isUsernameAvailable` check shows "couldn't check right now" inside the page instead of throwing to the route error boundary.
- Session store: once in the `error` state, further `users.me` errors only log (no repeated toasts).
- Tests: add "suspended account cannot claim a username" (the existing test name claims it but only covers `updateMe`).
- Nav: the Profile item is active on `/u/<name>` regardless of letter case.
- Accessibility: SessionError renders an `h1`; the profile page doesn't repeat the display name as both `h1` and `h2`; the tab title on a profile reads `"<Display name> (@username) · Super Crush"`; profile tabs reset when moving from `/u/a` to `/u/b`.

**Tests** (`convex/media/media.test.ts`)
- `rejects non-image content type` → `VALIDATION`; `rejects files over 10 MB`; `confirm by non-owner is FORBIDDEN`.

**Setup the owner does first:** create a Cloudflare R2 bucket and API token, then set the R2 component's env vars on the Convex dev deployment (`bunx convex env set …`, names per the component docs). Without them, uploads are tested only through mocks.

**You can test**
- Upload a JPG avatar and a PNG cover; both show on your profile and in the nav menu.
- Try a PDF or a 15 MB image: you get a clear error and nothing uploads.

**Milestone 1:** sign in, pick a username, set avatar and cover, see the profile — on staging (`bun run deploy:staging`).

---

## Phase 2 — Social graph

### Task 6: Privacy, blocks, mutes

**Goal:** private accounts, blocking and muting, and the single visibility rulebook every later feature uses.

**Backend**
- `convex/graph/schema.ts`: `follows` (`followerId`, `followingId`, `createdAt`; indexes `by_follower`, `by_following`, `by_pair`), `follow_requests` (`fromId`, `toId`, `createdAt`; indexes `by_to`, `by_pair`), `blocks` (`blockerId`, `blockedId`; indexes `by_blocker`, `by_pair`), `muted_users` (`muterId`, `mutedId`; indexes `by_muter`, `by_pair`). **No `user_settings` table:** account privacy lives only in `profiles.isPrivate` (Task 4).
- `convex/graph/follows.ts`: `removeFollow(ctx, followerId, followingId): Promise<boolean>` — the one place a follow row is deleted (returns whether one existed). Block uses it; Task 7 adds counter updates inside it and routes unfollow through it.
- `convex/lib/visibility.ts`: `isFollowing(ctx, follower, following): Promise<boolean>`, `isBlockedEither(ctx, a, b): Promise<boolean>`, `isMuted(ctx, muter, muted): Promise<boolean>`, `canViewProfileContent(ctx, viewer: Id<"users"> | null, owner): Promise<boolean>` (reads `profiles.isPrivate`), `canViewPost(ctx, viewer: Id<"users"> | null, post: { authorId; visibility; status; deletedAt? }): Promise<boolean>`. Status rules: `published` → normal visibility rules; `processing` / `failed` → author only; `removed` or `deletedAt` set → nobody (not even the author). Blocking either way → not visible. Muting never affects `canViewPost` (mutes only filter feeds and notifications later).
- `blocks.block({ userId })` (also deletes follows via `removeFollow` and pending requests both ways; cannot block yourself → `VALIDATION`; idempotent), `blocks.unblock` (does not restore follows), `blocks.list({ paginationOpts })`, `mutes.mute`, `mutes.unmute`, `mutes.list({ paginationOpts })` (lists return `ProfileView` cards; pass `args.paginationOpts` unchanged via `paginationOptsValidator`), `settings.update({ isPrivate })` → writes `profiles.isPrivate`.
- `users.getByUsername` returns `null` to a viewer in a block relationship.

**Frontend**
- `/settings/privacy`: private-account toggle with an explanation.
- `/settings/blocked`: blocked and muted lists with unblock/unmute.
- Profile overflow menu: Block / Mute (with confirm dialog).

**Tests** (`convex/lib/visibility.test.ts`, `convex/graph/blocks.test.ts`)
- `canViewPost matrix` — table-driven over viewer {anonymous, stranger, follower, author, blocked} × visibility {public, followers, private} × account {public, private}; plus status rows: `processing` and `failed` visible to the author only; `deleted or removed post is never visible`, even to the author (Review Focus 2).
- `canViewProfileContent`: private account hides content from strangers and anonymous viewers, shows it to followers and the owner.
- `block removes follows in both directions`; `block removes pending requests both ways`; `cannot block yourself`; `unblock does not restore follows`; `blocked viewer gets null profile`; `settings.update toggles profiles.isPrivate`.

**You can test**
- Account A blocks B: B can no longer open A's profile; A sees B in the blocked list and can unblock.
- Turn on private account: the profile shows a "This account is private" state to signed-out visitors.

### Task 7: Follow and follow requests

**Goal:** follow people; private accounts approve requests.

**Backend**
- Register Sharded Counter in `convex/convex.config.ts` and in the test harness's component-registration place (`convex/test/helpers.testing.ts`).
- Add index `by_following_and_created` (`followingId`, `createdAt`) to `follows` (Task 28 needs new-followers-in-a-window).
- `follows.follow({ userId })` → `{ status: "following" | "requested" }`, `follows.unfollow`, `follows.cancelRequest`, `follows.respondToRequest({ requestId, accept: boolean })`, `follows.listFollowers({ userId, paginationOpts })`, `follows.listFollowing(...)`, `follows.listRequests({ paginationOpts })`, `follows.counts({ userId })` → `{ followers, following }` (counter keys `followers:<id>`, `following:<id>`), `follows.relationship({ userId })` → `{ state: "self" | "none" | "following" | "requested" | "follows_you" | "mutual" | "blocked"; canViewContent: boolean }` where `canViewContent` comes from `canViewProfileContent` (server is the only place privacy is decided). Signed-out callers get `{ state: "none", canViewContent: <public account> }`. List queries (`listFollowers`, `listFollowing`, `listRequests`) take `paginationOptsValidator`, pass `args.paginationOpts` unchanged, and return `ProfileView` cards; followers/following lists of a private account are visible only to the owner and its followers; lists exclude users in a block relationship with the viewer.
- Route every follow deletion (unfollow, block) through Task 6's `removeFollow`, and update the follower/following counters inside it; add test `block decrements both counters`.
- `respondToRequest(accept: true)` also calls `onFollowCreated`.
- Internal hook `onFollowCreated(ctx, followerId, followingId)` in `convex/follows/hooks.ts` — no-op now; Task 10 adds feed backfill, Task 20 adds notifications.

**Frontend**
- Replace the client-side `profileContentHidden` (`src/lib/graph/privacy.ts`, which ignores followers) with `relationship.canViewContent` from the server, so followers of a private account see its content tabs.
- `FollowButton` (Follow / Requested / Following states with optimistic update and rollback; Follow back when `follows_you`; hidden on your own profile; not rendered while you have blocked them — the Task 6 "You blocked @x" + Unblock state already covers that; Unfollow on a private account asks for confirmation because you'd need to request again), counts on profile, `/u/:username/followers` and `/following` lists with infinite scroll, `/requests` inbox with accept/decline, "Follows you" badge.

**Tests** (`convex/follows/follows.test.ts`)
- `cannot follow self` → `VALIDATION`; `follow public account is immediate`; `follow private account creates request`; `accepting creates follow and deletes request`; `follow is idempotent`; `blocked user cannot follow` → `BLOCKED`; `private account's followers list is FORBIDDEN to strangers`; `counts update on follow and unfollow`; `cancelRequest removes the request`; `declining deletes the request without a follow`; `only the target can respond to a request` → `FORBIDDEN`; `relationship.canViewContent is true for a follower of a private account`; `lists hide users in a block relationship with the viewer`.

**You can test**
- With two browsers (or one normal + one private window): follow, unfollow, see counts change live on both screens.
- Make one account private, request from the other, accept from the inbox; the button flips to Following.

### Task 8: People search

**Goal:** find people by name or username.

**Backend**
- Denormalize the account status into `profiles` (e.g. `active: boolean`, kept in sync wherever `users.status` changes, and backfilled for existing rows) and add it as a `filterFields` entry on the `search_text` search index, so suspended/deleted accounts are excluded inside the search rather than after `take` (which would return short pages).
- `search.users({ q, limit? })` (default 20, max 50; empty/whitespace `q` → `[]`) on `profiles.search_text`; excludes non-active accounts and anyone in a block relationship with the viewer (block filtering after the search is acceptable; over-fetch a little so results aren't visibly short). Returns `ProfileView` cards.

**Frontend**
- Search box in the nav rail and on `/search`; results as profile cards with FollowButton; debounced 200 ms; empty and no-result states.
- The query lives in the URL (`/search?q=…`). Fix the router so a change to the query string alone re-renders subscribers (the Task 2 route store snapshots only `pathname`), and so `navigate` doesn't scroll to top when only the query or `#hash` changes. Add router tests for both.

**Carried from the Task 7 review** (follows code; each with a test)
- `follows.follow` must not reveal a block: when the target has blocked the caller, fail with `NOT_FOUND` (as for a missing account); keep `BLOCKED` only when the caller is the blocker. Update Task 7's test "blocked user cannot follow" accordingly.
- Add the missing test: a **private** account that has blocked the viewer still gives `NOT_FOUND` from `listFollowers` / `listFollowing`.
- Lists that filter after `paginate` (followers, following, requests) can return an empty page while more pages exist; `FollowsPage` and `FollowRequestsPage` then show the empty state and stop loading. Show the empty state only when the list is `exhausted`, and keep the load-more sentinel rendered otherwise. Same rule for the new search results if they paginate.
- The profile's Requests button checks `listRequests` with `numItems: 1`, so a filtered-out newest request hides the button while others wait. Add a small `follows.hasPendingRequests()` query (bounded read) and use it instead.

**Tests** (`convex/search/search.test.ts`, plus follows and router tests above)
- `finds by username prefix`; `finds by display name word`; `excludes suspended users`; `excludes users who blocked the viewer`; `excludes users the viewer blocked`; `empty query returns nothing`.

**You can test**
- Search part of a username and a display name; both find the person. A blocked account never appears.
- Type in the search box, then use browser back/forward: the query and results follow the URL.

**Milestone 2:** two accounts can find, follow, request, block and mute each other.

---

## Phase 3 — Content

### Task 9: Create and view posts

**Goal:** write text and image posts and see them on a post page and your profile.

**Backend**
- `convex/posts/schema.ts`: `posts` (`authorId`, `type`, `text?`, `visibility`, `status: "published" | "processing" | "removed" | "failed"`, `repostOfId?`, `liveSessionId?`, `location?`, `editedAt?`, `deletedAt?`, `createdAt`; indexes `by_author_and_created`, `by_live_session`; search index `search_text` on `text` with filter fields `visibility` and `status`), `post_media` (`postId`, `assetId`, `order`; index `by_post`), `hashtags` (`tag`, `postCount`; index `by_tag`), `post_hashtags` (`postId`, `tag`, `createdAt`; indexes `by_tag_and_created`, `by_post`, `by_created`), `mentions` (`userId` (mentioned), `postId?`, `commentId?`, `authorId`, `createdAt`; indexes `by_user`, `by_post`). Mentions resolve usernames to users at write time; unknown usernames are ignored.
- `convex/posts/parse.ts`: `extractHashtags(text): string[]` (lowercased, unique, `#[\p{L}\p{N}_]{1,50}`), `extractMentions(text): string[]` (`@[a-z0-9_]{3,30}`, lowercased, unique).
- `posts.create({ type, text?, mediaIds?, visibility })` → `Id<"posts">`; `posts.get({ postId })` → `PostView | null` (via `canViewPost`); `posts.update({ postId, text?, visibility? })`; `posts.remove({ postId })` (soft delete); `posts.listByAuthor({ userId, paginationOpts })`.
- Limits: text ≤ 2,000 chars; ≤ 10 media; `image` needs exactly 1 image, `carousel` 2–10; `text` needs non-empty text.
- `PostView` = post + author card + media URLs + counts (zeros until Task 11) + `viewerReaction?` + `bookmarked`.
- **Author-scoped access** (carried from the Task 6 review, needed before feeds call the rulebook per post): add `authorAccess(ctx, viewer, authorId): Promise<{ canViewContent: boolean; follows: boolean; blocked: boolean }>` to `convex/lib/visibility.ts` and a `canViewPostWith(access, viewer, post)` that decides from it without more reads; `canViewPost` keeps its signature and uses them. List queries memoise `authorAccess` per author per call. Tests: results match `canViewPost` for the whole existing matrix.
- **Post images must respect post visibility** (carried from Task 5): avatars/covers stay on the public `/img/<assetId>` route. Post media use `/img/<assetId>?t=<token>` where `token = HMAC-SHA256(IMAGE_URL_SECRET, assetId)` (new Convex env var `IMAGE_URL_SECRET`; add it to `.env.example`'s Convex list). The route serves assets attached to a post only with a valid token (constant-time compare), and queries hand out the tokened URL only to viewers `canViewPost` allows. Tests: post image without token → 404; with token → 302; a stranger's `posts.get` for a followers-only post returns null (so never sees a URL). Note in code: tokens don't expire, so a URL copied before a post went private keeps working — acceptable for the MVP.

**Frontend**
- `Composer` (dialog from the Create button): text with live character count, up to 10 images via ImageUpload, visibility picker, post button.
- `PostCard` (author, time, text with linked #hashtags and @mentions, media grid, overflow menu Edit/Delete for the author).
- `/p/:postId` post page; profile Posts tab shows the author's posts (respecting visibility).

**Tests** (`convex/posts/parse.test.ts`, `convex/posts/posts.test.ts`)
- Parse: hashtags and mentions incl. unicode, duplicates, punctuation.
- Router (carried from Task 8): `parseQuery` must use own-property checks so keys like `toString`, `constructor` and `__proto__` parse as ordinary keys (test each).
- `followers post hidden from stranger`; `only author can edit`; `removed post returns null`; `media must belong to author` → `FORBIDDEN`; `2,001-char text rejected`.

**You can test**
- Post text-only, one image, and a 3-image carousel; each opens on its own page.
- Set a post to Followers: a non-follower account sees "not available" at its URL.
- Edit and delete your own post; you get no edit option on others' posts.

### Task 10: Following feed

**Goal:** Home shows posts from people you follow, newest first, with infinite scroll.

**Backend**
- Register Workpool `feedPool` (max parallelism 10) in `convex/convex.config.ts` and in the test harness's component-registration place. Fan-out tests use `vi.useFakeTimers()` + `t.finishAllScheduledFunctions(vi.runAllTimers)`.
- `convex/feed/schema.ts`: `feed_items` (`userId`, `postId`, `authorId`, `createdAt`; indexes `by_user_and_created`, `by_post`, `by_user_and_author`).
- `internal.feed.fanout.fanOutPost({ postId, cursor? })` — batches of 500 followers, reschedules itself; author always gets the item; `private` posts go to the author only.
- `internal.feed.fanout.backfill({ followerId, authorId })` — newest 20 visible posts; called from `onFollowCreated`. Every follow deletion goes through `removeFollow`; hook it so unfollow and block (both directions) schedule a job removing that author's items for that user (batched via `by_user_and_author`).
- Visibility edits: widening a post's audience (e.g. `private` → `followers`/`public`) fans it out; narrowing is handled at read time by `canViewPost` (no cleanup needed). Deleted/removed posts are dropped at read time and their items cleaned up by a job using `by_post`.
- `feed.following({ paginationOpts })` passes `args.paginationOpts` unchanged, hydrates with the memoised `authorAccess` / `canViewPostWith` from Task 9 (one access computation per author per page), and drops muted authors.

**Frontend**
- `/` (signed in) → Following feed with `usePaginatedQuery`, 20 per page, load more on scroll (empty state only when exhausted); "new posts" pill when items arrive above while you're scrolled down (tap → smooth scroll to top); empty state suggesting people to follow.
- Tapping the Home nav item while already on Home scrolls to the top (carried from Task 2).
- This is the first real paginated feed: verify `usePaginatedQuery`'s endCursor pinning against it — new posts arriving at the top must not drop loaded pages or jump the scroll (carried from Task 3); add a test in `src/lib/convex/paginated.vitest.ts` if behaviour needs a change.

**Tests** (`convex/feed/feed.test.ts`)
- `follower sees new post`; `stranger does not`; `private post reaches only author`; `fan-out handles 1,200 followers across batches`; `backfill on follow adds 20 newest`; `blocked author's posts disappear` (Review Focus 2); `deleted post disappears`; `muted author hidden`; `unfollow removes the author's items`; `block removes items both ways`; `widening visibility fans out`; `followers-only post hidden after the viewer unfollows` (read-time check).

**You can test**
- Account B follows A; A posts; the post appears at the top of B's Home within a second, with a "new posts" pill if B has scrolled.
- B unfollows A: A's posts leave B's feed. B follows again: A's latest posts come back.

### Task 11: Reactions and bookmarks

**Goal:** react to posts and save them for later.

**Backend**
- `reactions` (`postId`, `userId`, `type`, `createdAt`; indexes `by_post_and_user`, `by_user`), counts via sharded counter `post:<id>:reactions` and per type `post:<id>:reaction:<type>`.
- `reactions.set({ postId, type })` (one per user per post; replaces type), `reactions.clear({ postId })`, `reactions.summary({ postId })` → `{ total, byType: Record<ReactionType, number>, viewerReaction? }`.
- `bookmarks` (`userId`, `postId`, `createdAt`; indexes `by_user_and_created`, `by_user_and_post`); `bookmarks.add`, `bookmarks.remove`, `bookmarks.list({ paginationOpts })`.
- `PostView` counts and `viewerReaction` / `bookmarked` now filled. `counts.reactions` reads only the total counter (no per-type reads in feeds); `byType` is only in `reactions.summary`. `viewerReaction` / `bookmarked` come from one indexed lookup each, and only when the viewer is signed in.
- Permissions: `reactions.set` / `clear` and `bookmarks.add` / `remove` require `canViewPost` (else `NOT_FOUND`, so a block or private post is never revealed). `reactions.summary` returns `null` for a post the viewer can't see. Setting the same type again, clearing with no reaction, and re-adding a bookmark are no-ops that leave the counters alone. The total and per-type counters change in the same mutation.
- `bookmarks.list` passes `args.paginationOpts` unchanged, filters after paginating using the memoised `authorAccess` (as `feed.following` does), drops deleted/removed posts and blocked authors, and keeps muted authors (you saved it on purpose).
- Reactions map to Task 20's single `like` notification type (pre-flight M16); nothing to build for notifications yet.

**Frontend**
- `ReactionBar` on PostCard: tap = like, long-press/hover = pick from the six reactions; counts update live; bookmark icon.
- `/bookmarks` page with infinite scroll.
- The reaction bar answers a tap at once (local pending state, reconciled with the server's result; on error it reverts and shows the error toast). The picker works by keyboard and screen reader, not only long-press/hover. Signed-out users who tap react or bookmark are sent to sign in, the way `FollowButton` does it. Motion (press, picker open, count change) follows `anthropic-skills:animate` and respects `prefers-reduced-motion`.
- **"New posts" pill fixes (carried from Task 10 review):**
  - Make the pill threshold match the scroll-anchoring threshold, so a post can never arrive above you unseen (today posts land between 1 and 240 px with no pill).
  - Don't clear the pill just because the top row you last saw disappeared (deleted or hidden); clear it only when you reach the top or tap it.
  - The scroll anchor can be up to a frame stale, and it cancels iOS momentum and smooth scrolling. Correct the anchor in the same frame the rows change (before paint), and don't fight a scroll that is in progress (momentum or smooth). Verify in Safari and an iPhone-sized viewport.
  - Accessibility: announce new posts in a polite live region; when the pill hides while focused, move focus to the first new post (or the feed), not nowhere.

**Tests** (`convex/reactions/reactions.test.ts`, `convex/bookmarks/bookmarks.test.ts`)
- `set twice keeps one reaction and switches type`; `clear removes it`; `cannot react to invisible post` → `NOT_FOUND`; `bookmark list hides posts that became invisible`.
- `same type twice leaves counts unchanged`; `total equals sum of byType after switching`; `blocked user cannot react or bookmark` → `NOT_FOUND`; `summary is null for invisible post`; `PostView shows viewer reaction and bookmarked in the feed`; `bookmarks keep muted authors, drop blocked and deleted`.
- Pill logic: pure helpers in `src/lib/feed/` with `*.vitest.ts` tests for the threshold and clear rules.

**You can test**
- React from two accounts; counts change live on both. Switch your reaction type; total stays the same.
- Bookmark three posts; they appear on `/bookmarks` newest first; un-bookmark one.
- Pill: on B, scroll down just a little (less than a screen) and post from A: the pill appears. With VoiceOver on, new posts are announced.

### Task 12: Comments and reposts

**Goal:** conversations under posts and resharing.

**Backend**
- `comments` (`postId`, `authorId`, `parentId?`, `text`, `pinned: boolean`, `deletedAt?`, `createdAt`; indexes `by_post_and_created`, `by_parent`), comment likes via sharded counter `comment:<id>:likes` + `comment_likes` table.
- `comments.create({ postId, text, parentId? })` (≤ 1,000 chars; replies are one level deep — replying to a reply attaches to its top-level parent), `comments.list({ postId, sort: "top" | "new", paginationOpts })` (pinned first), `comments.replies({ commentId, paginationOpts })`, `comments.remove` (author or post author), `comments.pin({ commentId })` (post author only; one pinned per post), `comments.like` / `unlike`.
- `reposts.create({ postId })` creates a `posts` row with `repostOfId` and fans out; `reposts.remove`; only `public` posts can be reposted.

**Pre-flight rulings (Task 12)**
- **Repost rows (S11):** keep the posts-row design, which departs from PLAN §9's `reposts` table. A repost row has `type` = the original's type, no text and no media, `visibility: "public"`, `status: "published"`. Add indexes `by_repost_of` and `by_author_and_repost_of`.
  - One repost per user per post: reposting again is a no-op. Reposting a repost targets its original. Reposting your own public post is allowed.
  - A repost doesn't count toward the author's post counts and isn't parsed for hashtags or mentions.
  - The repost count is the sharded counter `post:<id>:reposts`, and the comment count is `post:<id>:comments` (comments that aren't deleted). Both fill `PostView.counts`.
- **Repost view:** a repost's `PostView` carries `repostOf: PostView | null`. It is `null` ("Post unavailable") when the original is deleted, removed, no longer public, or the viewer can't see it, for example because of a block. "Unavailable" never says why.
  - The original's `PostView` gains `viewerReposted: boolean`, for the undo state.
  - Reacting to or bookmarking a repost card acts on the original.
  - Feeds, profile lists and the post page all render reposts this way. `feed.following` and `posts.listByAuthor` check both the repost row and its original with the memoised `authorAccess`.
- **"Top" sort (S14):** a sharded counter can't back an index. So `comments` also carries a denormalized `likeCount` (changed in `like` / `unlike` in the same mutation) and an index `by_post_and_likes`.
  - This is a recorded exception to "hot counts use sharded counters"; the cost is write contention on a viral comment.
  - Pinned first: read the post's one pinned comment separately (index `by_post_and_pinned`), then paginate the rest without it. Pass `args.paginationOpts` unchanged.
- **Permissions:** creating, liking or listing comments needs `canViewPost` on the post. Writes on an invisible post fail with `NOT_FOUND`; `comments.list` returns an empty page.
  - Comments by authors blocked either way with the viewer are dropped at read time. So are comments by authors the viewer muted.
  - `comments.like` on a comment the viewer can't see fails with `NOT_FOUND`. Liking twice is a no-op.
- **Deleting a comment:** sets `deletedAt` and lowers the comment count. A deleted top-level comment that has replies shows as "Comment deleted"; one without replies disappears. Deleting the pinned comment unpins it.
- **Mentions:** change `mentions.commentId` to `v.id("comments")` and record comment mentions with the existing parser, using the same rules as posts (Task 20 gates who is notified).
- **Replies:** `comments.replies` lists oldest first.

**Frontend**
- `CommentThread` on the post page: sort toggle, reply, like, pin (post author), delete; comment count on PostCard.
- Repost button with undo; reposts render as "<name> reposted" above the original card; deleted originals show "Post unavailable".
- The PostCard comment count links to the post page's thread. Like, repost and comment actions answer at once and revert on error, as the reaction bar does. Signed-out users are sent to sign in. UI follows `emil-design-eng`; motion follows `animate` and respects `prefers-reduced-motion`.
- The comment box has a live character count (1,000 max), Enter-to-send on desktop (Shift+Enter for a newline), and keeps a draft per post only while the page is open.

**Tests** (`convex/comments/comments.test.ts`, `convex/reposts/reposts.test.ts`)
- `reply to reply flattens to parent`; `only post author can pin`; `pinning a second comment unpins the first`; `post author can delete others' comments`; `cannot repost followers-only post` → `FORBIDDEN`; `repost of deleted post renders as unavailable`.
- `cannot comment on invisible post` → `NOT_FOUND`; `blocked commenter's comments hidden both ways`; `top sort orders by likes with pinned first`; `like twice is a no-op`; `deleted comment with replies shows as deleted`; `repost twice keeps one`; `repost of a repost targets the original`; `repost becomes unavailable when the original goes followers-only or its author blocks the viewer`; `repost reaches the reposter's followers' feeds`; `reposts don't change post counts`; `comment and repost counts in PostView`.

**You can test**
- Comment and reply from two accounts; replies nest one level; pin one as the post author.
- Repost a public post: it appears in your followers' feeds with the repost label; the repost button is disabled on followers-only posts.

**Milestone 3:** a small social network — post, follow, feed, react, comment, repost, bookmark.

---

## Phase 4 — Live streaming and video

### Task 13: Creator channel and stream key

**Goal:** a creator sets up their channel and gets RTMP settings for OBS.

**Backend**
- `convex/live/providers/types.ts`: the `StreamingProvider` interface from PLAN §21. `convex/live/providers/mux/{client,service,webhooks,types}.ts` implement it (`"use node"` only in files that import `@mux/ts`).
  - `createStream` → Mux with `playback_policy: ["public", "signed"]`, `reconnect_window: 60`, `latency_mode: "low"`, `new_asset_settings: { playback_policy: ["public", "signed"] }`; returns `{ liveStreamId, publicPlaybackId, signedPlaybackId }`.
  - `verifyWebhook(headers, body)` checks `mux-signature` (`t=<ts>,v1=<hex HMAC-SHA256 of "<ts>.<body>">` with `MUX_WEBHOOK_SECRET`, Web Crypto), rejects timestamps older than 300 s.
  - `createPlaybackToken(playbackId, { expiresInSeconds = 3600, type: "video" | "thumbnail" })` signs RS256 with `MUX_SIGNING_KEY_ID` / `MUX_SIGNING_PRIVATE_KEY` (`aud: "v"` for video, `"t"` for thumbnail).
- `convex/live/schema.ts`: all live tables from PLAN §9 — `live_streams`, `live_stream_sessions`, `live_stream_moderators`, `live_stream_bans` — plus session fields `chatMode: "open" | "followers" | "disabled"` and `slowModeSeconds: number`.
- `live.ensureChannel()` action → `{ streamId, rtmpUrl: "rtmps://global-live.mux.com:443/app" }`; `live.getBroadcastConfig()` query → `{ rtmpUrl, channelExists, activeSession? }` (never a key); `live.getStreamKey()` / `live.resetStreamKey()` actions (owner or admin); `live.prepareSession({ title, description?, visibility, categoryId?, thumbnailAssetId? })`; `live.updateSession`; `live.endSession({ sessionId })` action; `isFinal(status): boolean`.

**Pre-flight rulings (Task 13; owner chose `@mux/convex`)**
- **One SDK, one webhook (S20):** mount `@mux/convex` as component `mux` in `convex/convex.config.ts` and in the test harness's `registerComponents`. Use its peer SDK `@mux/ts` (pin it exactly in `dependencies`) for every Mux API call, and remove `@mux/mux-node`.
  - Do **not** register the component's `/mux/webhook` route, and don't let `@mux/convex-mux-init` overwrite existing files. If you use the scaffolder, review and trim what it generates; hand-written wrappers are fine.
  - Task 14 owns the only Mux webhook (`/webhooks/mux`). Its processor will also call the component's sync mutations to keep the mirror current.
- **Stream keys never reach Convex (Global Constraint, Review Focus 5):** the component's `liveStreams.raw` (and `events.raw`) store the whole Mux payload, and a live-stream payload contains `stream_key`, including any simulcast targets' keys.
  - Every write into the component goes through one app helper, `convex/live/providers/mux/sanitize.ts` (`stripSecrets(payload)`), which deletes `stream_key` and any key named like `*stream_key*` or `*secret*` at any depth before the upsert.
  - Nothing outside that helper calls the component's `upsert*` mutations.
  - Component queries are never exposed to clients. App code reads them only server-side.
- **App tables stay the source of truth:** `live_streams` and `live_stream_sessions` (app tables) hold who owns which Mux stream, both playback IDs, and session state. The component is a mirror of Mux-side objects (also used by Task 16 for uploads and assets). Permissions never read the mirror.
- **S15:** sessions get `lastEventAt?: number` and index `by_stream_and_created`. `providers/mux/webhooks.ts` is pure Web Crypto and must not import the `"use node"` client, so Task 14's `http.ts` can import it.
- **S16, a stronger key test:** mock Mux to return stream key `"sk-test-123"`. Call `ensureChannel`, then every query (`getBroadcastConfig` and any creator or admin query), and dump the component's `liveStreams` and `events` tables and every app live table. Assert `"sk-test-123"` appears nowhere. Keep the regex check as well.
- **S17:** sign playback tokens with `@mux/ts` `jwt.signPlaybackId` in a `"use node"` action; Mux keys are PKCS#1, which Web Crypto can't import. Test files for node modules start with `// @vitest-environment node`.
- **S18:** `live_stream_moderators { creatorId, userId, createdAt; by_creator, by_creator_and_user }`; `live_stream_bans { creatorId, userId, sessionId?, expiresAt?, reason?, createdAt; by_creator_and_user }`. A timeout is a ban row with `sessionId` and `expiresAt`.
- **S19 (schema now, used in 14 and 15):** sessions store `replayPublicPlaybackId?` and `replaySignedPlaybackId?`, not a single `replayPlaybackId`.
- **M17:** leave `categoryId` out until Task 22. Store `thumbnailAssetId: v.id("media_assets")`.
- **M18:** use `vLiveStatus` and `vVisibility` from `convex/lib/validators.ts`.
- `getStreamKey` / `resetStreamKey` fetch the key from Mux inside the action and return it to the owner or an admin only. They never write it anywhere or log it.

**Frontend**
- `/creator/go-live`: "Set up channel" button → shows RTMP URL, masked stream key with Reveal / Copy / Reset (reset needs confirm), and a "Prepare broadcast" form (title, description, visibility, thumbnail).
- OBS help panel: server URL, key, recommended 1080p30, 6 Mbps, keyframe interval 2 s.

**Tests** (`convex/live/providers/mux/mux.test.ts`, `convex/live/live.test.ts`)
- `valid signature passes`; `tampered body fails`; `stale timestamp fails`; `createStream sends reconnect_window 60 and both playback policies` (mocked fetch); `playback token has kid, aud "v", sub = playbackId, exp ≈ now+3600`.
- `second prepareSession while one is open` → `SESSION_ACTIVE`; `broadcast config has no stream key` → `expect(JSON.stringify(result)).not.toMatch(/stream_?key/i)` (Review Focus 5); `non-owner cannot read stream key` → `FORBIDDEN`; `admin can reset any key`.

**Setup the owner does first:** create a Mux account (test environment is fine), an API token, a signing key and a webhook pointing at `<CONVEX_SITE_URL>/webhooks/mux`; set the five `MUX_*` vars with `bunx convex env set`.

**You can test**
- Click "Set up channel": RTMP URL and masked key appear; Reveal and Copy work; Reset gives a new key.
- Paste server + key into OBS and click Start Streaming: OBS connects (status in the app comes in Task 14).

### Task 14: Going live (webhooks)

**Goal:** the app knows, from Mux, when a creator is connecting, live, reconnecting, or done.

**Backend**
- `convex/infra/schema.ts`: `webhook_events` (`provider`, `eventId`, `type`, `receivedAt`, `processedAt?`; index `by_provider_event`).
- `convex/http.ts`: `POST /webhooks/mux` → verify → insert `webhook_events` (skip if the ID exists) → `ctx.scheduler.runAfter(0, internal.live.webhooks.process, { eventId })` → 200. Bad signature → 401, nothing stored.
- `convex/live/stateMachine.ts`: `nextStatus(current: LiveStatus, event: MuxLiveEvent): LiveStatus | null` — `connected → connecting`, `active → live`, `disconnected → reconnecting` (only from `live`), `idle → ended`; `null` for any move out of `ended`/`failed`; out-of-order events older than the session's last applied event timestamp are ignored.
- Session resolution: newest non-final session for that Mux stream; if `connected` arrives with none, create one titled `"<displayName> is live"`, `visibility: "public"`.
- First move to `live`: set `startedAt`, create a `live_announcement` post (fans out via Task 10), call `onLiveStarted(ctx, sessionId)` hook (no-op until Task 20).
- `video.asset.ready` for a live asset → set `muxAssetId`, `replayPlaybackId`, create a `replay` post. `video.asset.errored` → mark replay failed.

**Pre-flight rulings (Task 14)**
- **Raw body (Task 13 carry):** `POST /webhooks/mux` passes `await req.text()` to `verifyWebhook` (from `providers/mux/webhooks.ts`, which has no node imports) and parses JSON only after verification.
- **What gets stored:** `webhook_events` also stores `payload`, after `stripSecrets`. Live-stream webhook payloads contain `stream_key`, so nothing unstripped is ever written. The scheduled processor's args are `{ eventId }` only. The processor sets `processedAt` only on success.
  - Unknown event types and unknown streams are stored, return 200 and are logged by ID only.
  - Don't write to the `mux` component's `events` table; `webhook_events` is the log.
- **Mirror:** the processor keeps the `mux` component's mirror current. `video.live_stream.*` events call the live-stream upsert, and `video.asset.*` events call the asset upsert. Both go through the existing `stripSecrets` helper; nothing else writes into the component.
- **`MuxLiveEvent` (M19):** defined in `stateMachine.ts`: `"connected" | "active" | "disconnected" | "idle"`, mapped from `video.live_stream.{connected,active,disconnected,idle}`. Other live-stream events (`created`, `enabled`, `disabled`, `deleted`, `recording`, …) update the mirror only.
- **Reconnects (S21):** `nextStatus("reconnecting", "connected")` is `null`, so the session stays `reconnecting`. `nextStatus("live", "connected")` is also `null`.
  - Timestamp ordering lives in the processor. It drops an event whose Mux `created_at` is older than the session's `lastEventAt`, and sets `lastEventAt` on every applied event.
  - The reconnect test sequence is `active, disconnected, connected, active`.
- **Opening a session:** "newest non-final session for that stream" uses `openSessionOf` (Task 13), so auto-create and `prepareSession` are OCC-safe against each other.
  - A `waiting` session moves to `connecting` on `connected`.
  - A session the creator already ended in the app stays ended. Later `idle` and `disconnected` events never reopen it, and after an app End a reconnecting OBS does not create a new session until ingest reopens.
- **The replay asset:** at `active`, store `data.active_asset_id` as the session's `muxAssetId` (the index `by_mux_asset` exists).
  - Create the `replay` post once per session, when the session is ended **and** the asset has finished recording. That happens on `video.asset.live_stream_completed`, or on `video.asset.ready` if the session has already ended.
  - Store `replayPublicPlaybackId` and `replaySignedPlaybackId` (S19) from the asset's playback IDs.
  - `video.asset.errored` for a session's asset marks the replay failed. Add a `replayStatus?: "processing" | "ready" | "failed"` field.
- **Posts:** change `posts.liveSessionId` from `v.string()` to `v.id("live_stream_sessions")`, after checking that no dev row has a `liveSessionId` (Task 13 carry).
  - The announcement and replay posts take the session's visibility, `status: "published"`, and the creator as author.
  - They fan out through `enqueueFanOut`, so a private session's post reaches only the creator.
  - At most one announcement post and one replay post per session, even under repeated events (look them up by `by_live_session`).
- **`onLiveStarted(ctx, sessionId)`:** lives in `convex/live/hooks.ts` and is a no-op until Task 20. It is called exactly once per session, on the first move to `live`.

**Frontend**
- `StatusPill` (waiting / connecting / live / reconnecting / ended / failed, `--live` color for live) on Go Live page, updating in real time; "End broadcast" button.
- `live_announcement` and `replay` post cards in feeds (placeholder player link until Task 15).

**Tests** (`convex/live/stateMachine.test.ts`, `convex/live/webhooks.test.ts`)
- State machine table test for every (status, event) pair.
- `stored payload has no stream key` (a webhook body containing `stream_key: "sk-test-123"`; dump `webhook_events` and the component tables); `reconnecting stays on connected`; `older event is ignored`; `app-ended session is not reopened by later events`; `replay post created once, after the session ends and the asset completes`; `asset errored marks replay failed`; `announcement for a followers-only session reaches followers only`; `auto-created session is OCC-safe against prepareSession`.
- `dedupes by event id` → posting the same `active` twice creates one announcement post (Review Focus 1); `ignores active after ended` (Review Focus 1); `reconnect within window keeps session` → `active, disconnected, active` leaves one session in `live` with the original `startedAt` (Review Focus 4); `idle sets endedAt`; `asset.ready creates replay post`; `bad signature returns 401 and stores nothing`; `unknown stream returns 200 and is logged`.

**You can test**
- Start OBS: the pill goes connecting → live within a few seconds; followers see a "<you> is live" post.
- Stop OBS for 20 s and restart: pill shows reconnecting, then live again — same session.
- Stop for over a minute: pill shows ended; a replay post appears once Mux finishes processing.

### Task 15: Watching a stream

**Goal:** viewers find live streams and watch them; restricted streams use signed playback.

**Backend**
- `live.getForViewer({ sessionId })` → `{ access: "granted"; session; creator; playback: { kind: "public"; playbackId } | { kind: "signed" } } | { access: "denied"; reason: "private" | "followers_only" | "banned" | "blocked" } | null`.
- `live.getPlaybackToken({ sessionId })` action → `{ playbackId, token }` after re-checking access.
- `live.listLive({ categoryId?, paginationOpts })` ordered by `viewerCount` desc (index `by_status_and_viewers`).
- Ended sessions return the replay playback when ready.

**Pre-flight rulings (Task 15)**
- **One access rule:** `getForViewer` and `getPlaybackToken` decide access in a single helper, `convex/live/access.ts` (`sessionAccess`). It treats the session like a post by the creator with the session's visibility, using `authorAccess` / `canViewPostWith` from `convex/lib/visibility.ts`, so private accounts, follows and blocks behave exactly as they do for posts. It then adds bans.
  - A ban applies when the row has no `sessionId` (a channel ban), or matches this session, and has no `expiresAt` or an `expiresAt` later than now.
  - The creator and admins always have access.
- **Never reveal a block or a private session:** a viewer blocked by the creator, in either direction, gets `null`, the same as a missing session. The plan's `reason: "blocked"` is dropped. A `private` session gets `null` for anyone except the creator, so the plan's `reason: "private"` is dropped too.
  - `reason: "followers_only"` applies to a followers session, or a public session on a private account, when the viewer doesn't follow the creator. It returns only the creator's card and the reason: no title, description, thumbnail or status.
  - `reason: "banned"` returns the creator card only.
- **Playback IDs:** a `public` session on a public account uses the public playback ID, and every other session uses the signed ID and a token. This also applies to replays (S19), using `replayPublicPlaybackId` / `replaySignedPlaybackId`. A public session never returns a token.
  - Access is checked again when the replay is requested, so a session that has become followers-only stops serving its public ID.
- **Tokens:** `getPlaybackToken` returns `{ playbackId, tokens: { playback, thumbnail, storyboard } }`, signed in the `"use node"` client with a 1-hour expiry. The page asks for a fresh set before it expires.
  - Tokens are never stored or logged. Without signing keys the result is `VALIDATION`, "Private playback isn't set up yet".
  - If the viewer loses access, for example on a visibility change, an unfollow or a ban, the reactive `getForViewer` flips to denied or `null` and the page removes the player. Any token already issued simply runs out.
- **Thumbnails (Task 13 carry):**
  - A session's `thumbnailAssetId` and URL go only to viewers who have access.
  - `/img/` serves a thumbnail of a non-public session only with a capability token, reusing the post-image token scheme in `convex/media/tokens.ts`. A thumbnail of a public session, or a plain avatar, needs no token.
  - Test both cases.
- **The live list (M20):**
  - Add a field `listed: boolean`, true when `visibility === "public"` and the status is `live` or `reconnecting`. Keep it updated everywhere status or visibility changes (the webhook processor, `updateSession`, `markEnded`, the expiry).
  - The index is `by_listed_and_viewers` (`["listed", "viewerCount"]`), replacing the plan's `by_status_and_viewers`.
  - `listLive({ paginationOpts })` passes `args.paginationOpts` through unchanged and drops sessions whose creator the viewer can't see. Leave out `categoryId` until Task 22.
- **Replays:**
  - An ended session with `replayStatus: "ready"` plays the replay, choosing its ID as above.
  - `processing` shows "The replay is being prepared".
  - `failed` or missing shows "Replay unavailable".
  - A never-live session (`endedReason: "never_live"`) is `null` for everyone except the creator.
- **Profiles:**
  - The Live badge goes on the profile header avatar and the `/live` grid only. Avatars in feeds and the rail wait for Task 24/30, which keeps profile cards cheap.
  - The Live tab shows the creator's current session if the viewer may see it.
  - The Replays tab is a paginated list of the creator's ended sessions with ready replays, using index `by_creator_and_status` with `ended`, newest first, filtered by `sessionAccess`.
- **Player:** add `@mux/mux-player`, pinned exactly to a release at least 2 weeks old. Use it as the `<mux-player>` custom element, with `stream-type` set to live or on-demand and `playback-token` / `thumbnail-token` / `storyboard-token` for signed playback, plus PiP, fullscreen and the quality menu.
  - Respect `prefers-reduced-motion` for any UI motion around the player.
  - The viewer count and chat are placeholders until Tasks 17 and 18.
- **`watchPath`:** point the Watch links on live and replay post cards at `/live/:sessionId`.

**Frontend**
- `/live` grid of live streams (thumbnail, title, creator, viewer count placeholder).
- `/live/:sessionId` viewer page per PLAN §6 layout using `@mux/mux-player` (PiP, fullscreen, quality menu); denied states with a Follow CTA for followers-only; replay playback after the stream ends.
- Profile "Live" badge on avatars of creators who are live; Live and Replays tabs on profiles.

**Tests** (`convex/live/viewer.test.ts`)
- `followers-only denies stranger`; `follower gets token`; `stream-banned viewer denied` (seed a `live_stream_bans` row); `viewer blocked by creator gets null` (both directions); `ended session returns replay playback`; `public session never returns a token`.
- `private session is null for everyone but the creator`; `followers-only denial carries no title or thumbnail`; `expired timeout no longer denies`; `session-scoped timeout only blocks that session`; `public session on a private account needs a follow`; `restricted replay uses the signed ID`; `listLive shows only public live and reconnecting sessions, by viewer count`; `listed tracks status and visibility changes`; `restricted session thumbnail needs a token at /img/`; `getPlaybackToken re-checks access` (unfollow, then request → refused).

**You can test**
- Go live from OBS with account A; account B opens `/live`, clicks the stream and watches with low latency.
- Switch the session to Followers only: a signed-out window sees the denied state with a Follow button; a follower still plays (signed playback).
- Open the profile of a live creator: Live badge on the avatar; Replays tab lists finished broadcasts.
- After ending, the same URL plays the replay.

### Task 16: Video posts

**Goal:** upload a video as a post.

**Backend**
- `media.createVideoUpload({ size })` action → `{ assetId, uploadUrl }` (Mux direct upload, `passthrough = assetId`, `cors_origin` = app origin; max 2 GB).
- Video posts are created `status: "processing"`; webhook routes non-live `video.asset.ready` by `passthrough` → asset `ready`, post `published`, fan out. `video.asset.errored` → post `failed`.

**Pre-flight rulings (Task 16)**
- **Signed-only (ruling dc72c23):** video uploads create assets with `playback_policies: ["signed"]`.
  - Playback comes from a new action, `posts.getVideoPlayback({ postId })`. It re-checks `canViewPost` on the server, then returns `{ playbackId, tokens: { playback, thumbnail, storyboard }, expiresAt }`.
  - Tokens last the video's duration + 1 h, capped at 12 h, as replays do.
  - No query returns a video playback ID.
  - The feed fetches tokens lazily, only when a card nears the viewport, and the poster appears only after that.
- **Allowed origins (S24):** `cors_origin` comes from a new Convex env var, `APP_ORIGINS`, a comma-separated allowlist. The client sends `window.location.origin`, and the action refuses origins that aren't on the list (`VALIDATION`). The implementer may set `APP_ORIGINS=http://localhost:3000,http://localhost:3002` on the dev deployment; the value isn't secret. Add the variable to `.env.example` and the Conventions env list.
- **Upload:** use `@mux/upchunk`, pinned exactly to a release at least two weeks old, for chunked direct upload with progress and cancel.
  - The server checks `size ≤ 2 GB` and a `video/*` content type, and the client checks the same before upload.
  - Cancel calls Mux's upload cancel and marks the asset `failed`.
  - A post carries one video and no images.
- **Webhooks:** they go through Task 14's processor and `webhook_events`; there's no second route.
  - An asset event with `live_stream_id` takes the live path.
  - An asset event whose `passthrough` matches a `media_assets` row takes the post path. Otherwise it's logged as `unknown_asset`.
  - `video.upload.asset_created` sets `muxAssetId`.
  - Non-live `video.asset.ready` stores the signed playback ID, `durationSeconds` and `aspectRatio` on the asset. It marks the asset `ready` and the post `published`, then fans the post out and increments the post counters.
  - `video.asset.errored`, `video.upload.errored` and `video.upload.cancelled` mark the asset and the post `failed`.
  - Every step is idempotent under repeated events.
- **Status rules (S10, plus the Task 9/10 carries):**
  - A `processing` or `failed` post is visible to its author only, through the existing `canViewPost` rule.
  - Post counters count only `published` posts. Increment at publish, not create.
  - `posts.update` and `posts.remove` adjust counters only when the post was `published`.
  - `fanOutPost` checks `status === "published"` in code.
  - A visibility edit on a processing post is stored but fans out nothing until it's published.
  - Add tests for each.
- **Mirror secrets:** the component's `uploads` rows store the upload URL. That URL is a capability to upload into the Mux account, so `stripSecrets` now also removes an upload's `url` before mirroring. Test this.
- **Player in PostCard:** reuse Task 15's lazily loaded `MuxPlayer`.
  - It autoplays muted when at least 50 % of it is in view and pauses when out of view, and only one video plays at a time. Tap for sound.
  - There's no autoplay under `prefers-reduced-motion` or when the browser asks to save data.
  - The aspect ratio comes from the asset, so the card doesn't jump.
- **Author's card:** a processing post shows "Processing…" on the author's own card. A failed post shows "This video couldn't be processed" with a Delete action.
- **Deferred:** deleting the Mux asset when a video post is deleted, and cleaning up uploads that were never attached to a post, go to Task 27.

**Frontend**
- Composer accepts one video (progress bar, cancel); "Processing…" state on the author's own post card; inline Mux player in PostCard (muted autoplay when in view, tap for sound).

**Tests** (`convex/media/video.test.ts`)
- `video post invisible to others while processing`; `asset.ready publishes and fans out`; `asset.errored marks post failed`.
- `no query returns a video playback ID`; `getVideoPlayback re-checks access` (followers-only + stranger → refused); `origin not in APP_ORIGINS refused`; `oversize or non-video refused`; `repeated asset.ready publishes once and counts once`; `upload cancelled marks failed`; `mirrored upload has no url`; `post counts ignore processing and failed posts`; `fan-out skips unpublished posts`; `visibility widening on a processing post fans out nothing until published`.

**You can test**
- Upload a short phone video: you see "Processing…", then it plays in your feed and in a follower's feed.

**Milestone 4:** stream from OBS, watch live from another account, replay afterwards, and post videos.

---

## Phase 5 — Realtime

### Task 17: Live chat

**Goal:** viewers chat during a stream.

**Backend**
- Register Rate Limiter. `live_stream_chat_messages` (shape from PLAN §11; index `by_session_and_created`).
- `chat.send({ sessionId, content })` — 1–500 chars; token bucket `chatSend` 3 per 5 s per user; honours `chatMode` and `slowModeSeconds`; banned → `BANNED`; closed after the session ends.
- `chat.listRecent({ sessionId })` (newest 50, returned oldest-first), `chat.remove({ messageId })` (creator or moderator).

**Pre-flight rulings (Task 17)**
- **Rate limiter (S22, S27):**
  - Add `@convex-dev/rate-limiter`, pinned exactly to a release at least 2 weeks old.
  - Register it in `convex/convex.config.ts` and in the test harness's `registerComponents`.
  - Create `convex/lib/rateLimits.ts` with the single shared `RateLimiter` and `chatSend`: a token bucket, rate 3 per 5 s, capacity 3, keyed by user. Tasks 18 and 26 add their limits to this same file.
- **Table:** `live_stream_chat_messages` has these fields:
  - `sessionId`, `userId`, `content`, `deletedAt?`, `deletedBy?`, `createdAt`
  - denormalised `username` and `avatarAssetId?`. Use an asset ID, not a URL (S7); a stale name or avatar after a profile change is acceptable.
  - Indexes: `by_session_and_created`, and `by_session_and_user` as `["sessionId", "userId", "createdAt"]` for slow mode (M21).
- **Who may send (`chat.send`), checked in this order:**
  1. **Watch access:** reuse `sessionAccess` (Task 15).
     - `null` (missing, private, blocked or never-live) → `NOT_FOUND`.
     - Denied as `followers_only` → `FORBIDDEN`.
     - Denied as `banned` → `BANNED`.
  2. **Session status:** chat is open while the session is `waiting`, `connecting`, `live` or `reconnecting`. Once it is final → `FORBIDDEN` with the message "Chat has ended".
  3. **Chat mode:**
     - `disabled` → only the creator may send; anyone else → `FORBIDDEN`.
     - `followers` → the sender must follow the creator. The creator and the channel's moderators (`live_stream_moderators`) are exempt.
  4. **Slow mode:** if `slowModeSeconds > 0` and the sender's last message in this session is newer than that → `RATE_LIMITED`, with `retryAfter` in the error data. The creator and moderators are exempt.
  5. **`chatSend` token bucket:** applies to everyone, the creator included → `RATE_LIMITED` with `retryAfter`.
- **Content:** trim the text and strip control characters, then require 1–500 characters (otherwise `VALIDATION`). No markdown and no link previews.
- **Reading (`chat.listRecent`):**
  - It needs watch access. Without access it returns `null`, with the same no-leak rules as `getForViewer`.
  - It returns the newest 50 messages, oldest first, and drops removed messages.
  - It also drops messages from authors blocked either way with the viewer, and from authors the viewer muted. Look these up once per author per call.
  - An ended session still returns its last 50 messages, read-only.
- **Removing (`chat.remove`):** only the creator or a channel moderator. It soft-deletes by setting `deletedAt` and `deletedBy`. Anyone else → `FORBIDDEN`; a message the caller can't see → `NOT_FOUND`.
- **ChatPanel UI:**
  - **Placement:** on the viewer page and on the Go Live page. On phones it sits under the player.
  - **Scrolling:** auto-scroll only while the viewer is at the bottom. Otherwise show a "jump to latest" pill, using the Task 11 pill learnings: a polite live region, and sensible focus. Respect `prefers-reduced-motion`.
  - **Inline messages:** rate limit and slow mode (with a live countdown), followers-only (with a Follow button), disabled, ended, and signed out (with a sign-in link).
  - **Sending:** the input has a live character counter; Enter sends and Shift+Enter is a newline, with the same IME guard as comments (Task 12). The sent message appears at once and reverts on error.
- **Not in this task:** spam checks (Task 26) and moderator tools beyond remove (Task 19).

**Frontend**
- `ChatPanel` on the viewer page and Go Live page: auto-scroll with "jump to latest" when scrolled up, input with character counter, inline messages for rate limit / slow mode / followers-only.

**Tests** (`convex/chat/chat.test.ts`)
- `4th message within 5 s` → `RATE_LIMITED`; `slow mode 10 s enforced`; `followers-only rejects stranger` → `FORBIDDEN`; `disabled chat rejects all but creator`; `removed message hidden from listRecent`; `chat closed after session ends`.
- `blocked viewer gets NOT_FOUND on send and null on list` (both directions); `banned viewer gets BANNED`; `private session chat is NOT_FOUND for others`; `moderator exempt from slow mode and followers mode`; `creator still hits the token bucket`; `muted author's messages hidden from the muter only`; `only creator or moderator can remove` → `FORBIDDEN`; `content trimmed, control characters stripped, 501 chars refused`; `ended session lists read-only`.

**You can test**
- Chat from two accounts during a stream; messages appear instantly on both and on the creator's Go Live page.
- Send 4 messages fast: the 4th is refused with a friendly message.

### Task 18: Viewers and live reactions

**Goal:** live viewer counts and floating reactions.

**Backend**
- Register Presence. `live.heartbeat({ sessionId, sessionToken })` every 10 s, `live.leave(...)`; cron `snapshotViewerCounts` every 10 s writes `viewerCount` and raises `peakViewerCount` for `live`/`reconnecting` sessions.
- `reactions.sendLive({ sessionId, reaction: LiveReactionType })` — 5 per second per user; sharded counter `live:<sessionId>:<reaction>`; `reactions.liveTotals({ sessionId })` → `Record<LiveReactionType, number>`.

**Pre-flight rulings (Task 18)**
- **Presence:**
  - Add `@convex-dev/presence`, pinned exactly to a release at least two weeks old.
  - Register it in `convex/convex.config.ts` and in `registerComponents`.
  - Wrap it in our own `live.heartbeat` / `live.leave` mutations. They re-check `sessionAccess` (Task 15) and only accept sessions that aren't final.
  - Clients never call the component directly.
  - Octane can't use the component's React hook, so write a small heartbeat loop in `src/lib/live/`. It beats on mount, every 10 s, and when the tab becomes visible again, and calls `leave` on unmount and `pagehide` (best effort).
- **Who counts:**
  - A signed-in viewer counts as their user ID, so several tabs count once.
  - A signed-out viewer of a public session counts as an anonymous per-tab ID (`anon:<random>`) from `sessionStorage`.
  - Inflating the count with many anonymous IDs is a known risk; it's noted for Task 26's limits.
  - No query ever returns *who* is watching, only the number.
- **Snapshot cron (Task 17 carry):**
  - `snapshotViewerCounts` runs every 10 s over `live` and `reconnecting` sessions, in bounded batches, with continuation if there are more.
  - It patches `viewerCount` **only when the number changed**, and `peakViewerCount` only when it rises. Writing the session row re-runs every viewer's chat and access queries, so unchanged numbers must not be written.
  - When a session becomes final, its room is cleared and `viewerCount` is set to 0. `peakViewerCount` is kept.
- **Testing presence (M22):** test our snapshot logic with the presence count stubbed. Don't test the component's own timeout.
- **Live reactions:**
  - Add `liveReaction` to `convex/lib/rateLimits.ts`: a token bucket of rate 5/s, capacity 5, per user. The 6th within a second gets `RATE_LIMITED` with `retryAfter`.
  - Signed-in only.
  - `reactions.sendLive` needs `sessionAccess` granted and status `live` or `reconnecting`. Otherwise:
    - no access → `NOT_FOUND`;
    - access denied as `followers_only` / `banned` → `FORBIDDEN` / `BANNED`;
    - session not live → `FORBIDDEN` "Reactions are closed".
  - A reaction type that isn't in `LiveReactionType` → `VALIDATION`.
  - Use a separate `ShardedCounter` for keys `live:<sessionId>:<reaction>`, with 16 shards (reactions are hot).
  - `reactions.liveTotals` returns `null` without watch access.
- **Cost note for Task 28:** every reaction write re-runs `liveTotals` for every viewer. That's fine for the MVP; Task 28's load script must measure it and, if needed, move totals to a cron snapshot.
- **Floating reactions:**
  - Your own taps float at once.
  - Other people's reactions come from the change in `liveTotals` between updates, minus your own taps still in flight.
  - Show at most about 12 floats at once and drop the rest.
  - Motion follows `animate`: transform and opacity only, randomised drift, interruptible. Under `prefers-reduced-motion` there are no floats; the totals tick instead.
  - Buttons are 44 px targets with accessible names and pressed feedback. A rate-limited tap gives subtle feedback, not a toast per tap.
- **`ViewerCount`:**
  - Shown on the viewer page, the Go Live page and `/live` cards.
  - Compact formatting (1.2K).
  - Updates without layout shift (tabular numbers).
  - Not announced on every change.

**Frontend**
- `ViewerCount` on viewer page, Go Live page and live cards; `LiveReactionBar` (❤️ love, 🔥 fire, 👏 clap) with floating animation driven by `liveTotals` deltas.

**Tests** (`convex/live/presence.test.ts`, `convex/reactions/live.test.ts`)
- `snapshot only raises peak`; `snapshot ignores ended sessions`; `snapshot writes nothing when the count is unchanged`; `ending a session clears its room and zeroes viewerCount`; `count excludes viewers silent > 30 s` (via our snapshot with a stubbed count, M22); `heartbeat refused without watch access` (blocked → NOT_FOUND); `two tabs of one user count once`; `no query returns viewer identities`; `rejects non-live reaction types` → `VALIDATION`; `rejects when session not live` → `FORBIDDEN`; `rate limited at 6/s`; `totals sum per type`; `liveTotals null without access`.

**You can test**
- Open the stream in three windows: the count reaches 3 within ~10 s; close one and it drops.
- Tap reactions in one window: they float up in all windows.

### Task 19: Live moderation

**Goal:** creators and their moderators keep chat under control.

**Backend**
- `moderation_logs` (PLAN §13 shape). `live.addModerator({ userId })`, `live.removeModerator`, `moderation.timeout({ sessionId, userId, seconds: 60 | 300 | 600 })`, `moderation.banFromStream({ userId })`, `moderation.unban`, `moderation.setChatMode`, `moderation.setSlowMode({ seconds: 0 | 5 | 10 | 30 | 60 })`, `moderation.emergencyEnd({ sessionId, reason })` (admin; calls `endSession`). Every action writes `moderation_logs`.

**Pre-flight rulings (Task 19)**
- **`moderation_logs`** follows PLAN §13 plus a scope field.
  - Fields: `moderatorId`, `targetUserId?`, `targetType?` (`"post" | "comment" | "live_session" | "chat_message" | "user"`), `targetId?`, `creatorId?` (the channel it happened in), `action` (a validated union of the actions below), `reason?`, `createdAt`.
  - Indexes: `by_creator_and_created`, `by_target_user`, `by_moderator`.
  - Every action writes exactly one row, in the same mutation: the ones listed in this task, Task 17's `chat.remove`, and a lifted timeout or ban.
- **Bans and timeouts (S18 + Task 15 carry):**
  - Add `kind: "ban" | "timeout"` to `live_stream_bans`. Existing rows without it count as bans.
  - A **ban** is channel-wide (no `sessionId`, no `expiresAt`). It denies playback, chat, reactions and presence. Update `sessionAccess` so that **only bans** count there.
  - A **timeout** is a row with `sessionId` and `expiresAt` (60, 300 or 600 s). It blocks chat and live reactions for that session, **not playback**.
  - `chat.send` / `reactions.sendLive` during a timeout → `BANNED` with `retryAfter`, and the message "You're timed out".
  - When a timeout is written, schedule a job at `expiresAt` that deletes the row (clean-up plus a reactive update). A new timeout for the same user and session replaces the old one.
- **Who may do what:**
  - **Creator only (or admin):** `addModerator` / `removeModerator`.
    - You can't add yourself.
    - Adding someone blocked either way, or missing → `NOT_FOUND`.
    - At most 50 moderators.
  - **Creator or channel moderator:** `timeout`, `banFromStream`, `unban`, `clearTimeout`, `setChatMode`, `setSlowMode`, `chat.remove`.
    - These can't target the creator, an admin, or yourself.
    - A moderator can't act on another moderator; only the creator can.
    - `setChatMode` / `setSlowMode` take `sessionId` and refuse a final session.
  - **Admin only:** `emergencyEnd({ sessionId, reason })`.
    - Per M23, it schedules an internal end action and doesn't call the public `endSession`.
    - It ends the session and disables ingest **without** the 5-minute automatic re-enable. The creator can still re-enable by preparing a new broadcast. Suspensions are Task 25's stronger tool.
    - The reason is logged.
- **Reading moderation state:**
  - `chat.listRecent`'s viewer object gains `timedOutUntil?` (the viewer's own only), `isModerator`, and a per-message `authorIsModerator` badge flag. Moderators are public.
  - Creator and moderators see `moderation.listModerators`, `moderation.listBans` and `moderation.listLog({ paginationOpts })` for their channel. `listLog` is creator-only.
- **UI:**
  - **ChatPanel (creator and moderators):** a per-message menu with Remove, Timeout 1, 5 or 10 min, and Ban from channel. Ban asks for confirmation. The menu is hidden where the rules forbid the action.
  - **Chat settings popover:** mode (Open / Followers / Off) and slow mode (Off / 5 / 10 / 30 / 60 s).
  - **Go Live page:** a Moderators manager (add by username search, remove), a Banned users list with Unban, and the moderation log.
  - **Timed-out viewer:** sees a "You're timed out for N s" banner with a live countdown, and the input is disabled.
  - **Banned viewer:** gets the existing banned state, and the player is removed reactively.
  - Follow `emil-design-eng` and `animate`.

**Frontend**
- In ChatPanel for creator/moderators: per-message menu (delete, timeout, ban), chat settings (mode, slow mode), moderators manager on Go Live page; "You are timed out for N s" banner for the affected viewer.

**Tests** (`convex/moderation/live.test.ts`)
- `moderator can delete messages, viewer cannot`; `timeout blocks chat until expiry`; `ban denies playback and chat`; `every action writes a log row`.
- `timeout does not deny playback`; `timeout row removed at expiry`; `timed-out user's reactions refused`; `moderator cannot act on creator, admin, self, or another moderator`; `only creator adds moderators`; `adding a blocked user is NOT_FOUND`; `setChatMode refused on a final session`; `emergencyEnd is admin-only, disables ingest, schedules no re-enable, logs the reason`; `chat.remove writes a log row`; `listLog creator-only`; `legacy ban rows without kind still deny`.

**You can test**
- As creator, make account B a moderator; B deletes C's message and times C out; C sees the banner and cannot chat for the duration.
- Turn on slow mode 10 s and followers-only; a non-follower is refused.

### Task 20: In-app notifications

**Goal:** a bell that lights up for follows, likes, comments, mentions, reposts and live streams.

**Backend**
- Register Workpool `notifyPool`. `notifications` (`userId`, `type: NotificationType`, `actorId?`, `postId?`, `commentId?`, `sessionId?`, `readAt?`, `createdAt`; indexes `by_user_and_created`, `by_user_unread`), `notification_preferences` (per type: `inApp`, `push`, `email`).
- `notify(ctx, { userId, type, actorId?, postId?, commentId?, sessionId? })` — skips self, blocked/muted actors, disabled prefs; collapses repeat `like` from the same actor on the same post.
- Wire into: follow, follow request, request accepted, reaction, comment, mention (post and comment text), repost, and `onLiveStarted` → `internal.notifications.fanout.liveStarted({ sessionId, cursor? })` in batches of 500.
- `notifications.list`, `notifications.unreadCount`, `notifications.markRead`, `notifications.markAllRead`, `notifications.getPreferences`, `notifications.updatePreferences`.

**Pre-flight rulings (Task 20)**
- **Types:** add `vNotificationType` to `convex/lib/validators.ts` with `follow`, `follow_request`, `follow_accepted`, `like`, `comment`, `mention`, `repost`, `live_started`. `live_reminder` and `message` come after the MVP.
  - Any of the six reactions → `like` (M16).
  - A reply to your comment → `comment` with `commentId` ("replied to your comment").
- **Where the work runs:**
  - A notification for one recipient is inserted **inside the same mutation** as the action.
  - `live_started` fans out through Workpool `notifyPool` (max parallelism 10), in batches of 500 over `follows`. Register the pool in `convex.config.ts` and in `registerComponents` (S27).
  - No notification work happens inside the webhook HTTP action. The processor mutation calls `onLiveStarted`, and `onLiveStarted` enqueues the fan-out.
- **`notify` skips** in these cases:
  - the recipient is the actor;
  - the actor is blocked in either direction;
  - the recipient muted the actor;
  - the actor or the recipient isn't active;
  - the recipient's `inApp` preference for that type is off;
  - the recipient can't see the post, session or comment it refers to. Use `canViewPost` and `sessionAccess`, so a mention in a followers-only post doesn't notify a non-follower (Task 9 carry).
- **Dedupe:**
  - Use an index `by_user_type_actor_target` (`["userId", "type", "actorId", "targetKey"]`), where `targetKey` is the post, comment, session or `"-"`.
  - `like`, `repost` and `follow` from the same actor on the same target within 7 days → no new row, so toggling doesn't spam.
  - `live_started` and `mention` are at most once per recipient per session or per post/comment, ever. This is what makes a repeated webhook unable to double-notify, on top of `onLiveStarted` being called once.
  - One action gives one notification per recipient, with priority `mention` > `comment`. For example, a post author who is also @mentioned in a comment on their own post gets one.
- **Wiring:**
  - **Follow requests (M14):** `follows.follow` notifies with `follow` or `follow_request`. `respondToRequest(accept)` gives the requester `follow_accepted`; the account owner gets nothing extra. Check that the accept path calls `onFollowCreated`, and fix it if it doesn't.
  - **Reactions:** the first `reactions.set` on a post notifies with `like`.
  - **Comments:** `comments.create` notifies the post author and, for a reply, the parent comment's author.
  - **Mentions:** mentions in posts notify at publish time; video posts publish when processing finishes (Task 16). A post edit notifies only users newly mentioned by the edit. Comment mentions notify on create.
  - **Reposts:** `reposts.create` notifies with `repost`.
  - **Live:** `onLiveStarted` fans out only for `public` and `followers` sessions, and never to followers banned from the channel.
- **Reading:**
  - `notifications.list({ paginationOpts })` passes the options through unchanged. It hydrates the actor card and a short target snippet with deep links.
  - It checks visibility again at read time and drops a row whose post or comment was deleted, removed or hidden, or whose actor is now blocked, muted or inactive (Task 12 carry). Memoise the checks per actor and per post.
  - `unreadCount` reads `by_user_unread` capped at 100, and the UI shows "99+".
  - `markRead` is limited to the owner. `markAllRead` works in bounded batches and continues if there's more.
  - Opening `/notifications` marks everything read once per visit. Unread items stay highlighted for that visit.
- **Preferences:** store only the user's overrides; the defaults live in code (`inApp: true` for every type). The push and email columns are stored now but disabled in the UI until Task 21.
- **Out of scope:** cleanup of old read notifications goes to Task 28's crons, and account-deletion purge to Task 27.
- **UI:**
  - The bell in the nav shows a badge that updates live, with the label "Notifications, N unread". Don't announce every increment.
  - The list is grouped by day.
  - Follow `emil-design-eng` and `animate`. Badge motion is subtle and respects reduced motion.

**Frontend**
- Bell with unread badge in nav; `/notifications` grouped by day with deep links; `/settings/notifications` matrix of types × channels (push/email columns disabled until Task 21).

**Tests** (`convex/notifications/notifications.test.ts`)
- `no self-notification`; `respects disabled preference`; `blocked actor does not notify`; `live_started reaches 1,200 followers in batches`; `duplicate webhook does not double notify`; `mention in a comment notifies the mentioned user`.
- `muted actor does not notify`; `mention in a followers-only post skips a non-follower`; `react twice / react-clear-react notifies once`; `follow-unfollow-follow within 7 days notifies once`; `request and accept notify requester with follow_accepted`; `reply notifies parent comment author`; `mentioned post author gets one notification, not two`; `editing a post notifies only newly mentioned users`; `private session sends no live_started`; `banned follower gets no live_started`; `list drops a notification whose post was deleted or whose actor is now blocked`; `unreadCount caps at 100`; `markRead owner-only`; `markAllRead handles >500 in batches`.

**You can test**
- From account B: follow A, like and comment on A's post, mention @A. A's bell counts up live; each item links to the right place.
- Go live as A: B gets a "A is live" notification.

### Task 21: Push and email

**Goal:** notifications reach you when the tab is closed.

**Backend**
- `push_subscriptions` (`userId`, `endpoint`, `keys`, `createdAt`; indexes `by_user`, `by_endpoint`); `push.subscribe({ subscription })`, `push.unsubscribe({ endpoint })`.
- `internal.notifications.push.deliver({ notificationId })` (`"use node"`, `web-push`, VAPID) scheduled by `notify` when the push pref is on; push-service 404/410 deletes the subscription.
- `internal.notifications.email.send(...)` via one email provider action, MVP types only: `follow_request` and `live_started`.

**Frontend**
- `public/sw.js` service worker (shows notification, click opens the deep link); "Enable push" prompt in `/settings/notifications`; push/email columns enabled.

**Tests** (`convex/notifications/delivery.test.ts`)
- `410 deletes subscription` (mocked); `push skipped when pref off`; `email only for allowed types`.

**You can test**
- On staging (HTTPS), enable push, close the tab, have another account follow you: a system notification appears and opens the profile.

**Milestone 5:** a live stream feels alive — chat, viewers, reactions, moderation, notifications and push.

---

## Phase 6 — Discovery

### Task 22: Categories and hashtags

**Goal:** browse by category and by hashtag.

**Backend**
- `categories` seeded: Gaming, Music, Art, Finance, Fitness, Education, Tech, IRL (`slug`, `name`, `order`). `categories.list()`.
- `hashtags.posts({ tag, paginationOpts })` filtered through `canViewPost`; `hashtags.trending({ limit = 10 })` (most posts in the last 24 h).

**Frontend**
- `/c/:slug` category page (live now in that category + recent replays); `/tag/:tag` hashtag page; category picker on Prepare broadcast; trending hashtags in the discovery rail.

**Tests** (`convex/discovery/discovery.test.ts`)
- `hashtag page hides followers-only posts from strangers` (Review Focus 2); `trending counts only last 24 h`; `seed is idempotent`.

**You can test**
- Tag a few posts `#test`; open `/tag/test`; a followers-only tagged post is hidden from a stranger.
- Stream in Music; `/c/music` shows it live.

### Task 23: Search everything

**Goal:** one search for people, posts, streams and hashtags.

**Backend**
- `search.posts` (public posts only), `search.live` (live sessions only, by title), `search.hashtags` (prefix), `search.all({ q })` → `{ users, posts, live, hashtags }` (5 each).

**Frontend**
- `/search?q=` with tabs All / People / Posts / Live / Tags; "see all" per group.

**Tests** (extend `convex/search/search.test.ts`)
- `post search excludes followers-only and removed`; `live search returns only live sessions`; `hashtag prefix match`.

**You can test**
- Search a word from a public post, a stream title, and a hashtag: each shows in its tab; followers-only posts never do.

### Task 24: Explore and recommendations

**Goal:** an Explore page that surfaces good content beyond who you follow.

**Backend**
- `convex/discovery/score.ts`: `baseScore({ ageHours, reactions, comments, reposts, quality }): number` with `recencyScore = 1 / (1 + ageHours / 6)`, `engagementScore = min(1, log10(1 + reactions + 2*comments + 3*reposts) / 4)`; weights from Global Constraints (relationship and relevance added at read time).
- `post_scores` (`postId`, `baseScore`, `updatedAt`; index `by_score`); cron every 5 min recomputes public posts from the last 72 h.
- `feed.discover({ paginationOpts })`: adds `relationshipScore` (0.2 if you follow the author, 0.1 if someone you follow does) and `relevanceScore` (shared hashtags with your recent reactions); max 2 posts per author per page.
- `discovery.recommendedCreators({ limit = 5 })` (followed-by-people-you-follow, then popular), `discovery.trendingLive({ limit = 6 })`.

**Frontend**
- `/explore` with tabs For you / Live / Creators; discovery rail on desktop shows trending live, trending tags, suggested creators.

**Tests** (`convex/discovery/score.test.ts`)
- `weights match spec` (exact number for a fixed input); `newer post outranks older with equal engagement`; `author diversity cap of 2 per page`.

**You can test**
- With a few accounts posting, Explore shows public posts you don't follow, ranked; no author appears more than twice per screen.

**Milestone 6:** discovery works — explore, search, categories, hashtags, recommendations.

---

## Phase 7 — Safety and operations

### Task 25: Reporting and admin

**Goal:** users report content; staff review and act.

**Backend**
- `reports` (`reporterId`, `targetType: "user" | "post" | "comment" | "live_session" | "chat_message"`, `targetId`, `reason: "spam" | "harassment" | "nudity" | "violence" | "other"`, `details?`, `status: "open" | "actioned" | "dismissed"`, `createdAt`; index `by_status_and_created`, `by_reporter_and_target`).
- `reports.create`, `admin.listReports({ status, paginationOpts })`, `admin.resolveReport({ reportId, action: "dismiss" | "hide" | "remove" | "suspend_user" })`, `admin.setVerified`, `admin.setRole`, `admin.suspend({ userId, reason })`, `admin.unsuspend`, `admin.listUsers`, `admin.liveNow`. All need `requireRole`; all write `moderation_logs`.
- `scripts/make-admin.ts`: promotes a user by username on the dev deployment (bootstrap the first admin).

**Frontend**
- Report dialog from post, comment, profile, stream and chat-message menus.
- `/admin` (guarded by role): Dashboard counts, Reports queue with target preview + actions, Users (search, suspend, verify, role), Live monitoring with emergency end, Moderation log.
- Verified badge next to names.

**Tests** (`convex/moderation/admin.test.ts`)
- `non-moderator gets FORBIDDEN`; `remove sets post status removed and hides it from feeds`; `suspended user's mutations throw ACCOUNT_SUSPENDED`; `duplicate report by same user is ignored`; `every admin action writes a log row`.

**You can test**
- Make yourself admin with the script; report a post from another account; resolve it with Remove — it disappears everywhere.
- Suspend a test account: it can read but every action shows "account suspended".

### Task 26: Rate limits and spam

**Goal:** abuse protection on every write path.

**Backend**
- `convex/lib/rateLimits.ts` (one config): `postCreate` 10/min, `commentCreate` 20/min, `follow` 60/hour, `report` 20/hour, `chatSend` 3 per 5 s, `liveReaction` 5/s, `uploadUrl` 30/hour. Applied to every matching mutation.
- `convex/lib/spam.ts`: `looksLikeSpam(text: string, recentTexts: string[]): boolean` — more than 3 links, or the same text 3× in 10 min.

**Frontend**
- `src/lib/errors.ts` maps every `ErrorCode` to a friendly toast (e.g. `RATE_LIMITED` → "Slow down — try again in a moment").

**Tests** (`convex/lib/rateLimits.test.ts`)
- One `RATE_LIMITED` test per limit; `spam check rejects 4 links`; `spam check rejects 3rd duplicate`.

**You can test**
- Post 11 times in a minute: the 11th shows the friendly limit toast. Paste a post with 4 links: it's refused.

### Task 27: Account deletion

**Goal:** users can delete their account and data.

**Backend**
- `users.requestDeletion()` → `status "deleted"`, schedules `internal.users.deletion.purge` (batched) removing posts, comments, reactions, follows, feed items, notifications, media (R2 + Mux), push subscriptions, then deletes the Firebase user (`"use node"`, Firebase Admin with `FIREBASE_SERVICE_ACCOUNT`).

**Frontend**
- `/settings/account` → "Delete account" with typed-username confirmation; signs out after.

**Tests** (`convex/users/deletion.test.ts`)
- `deleted user disappears from search and feeds immediately`; `purge removes all owned rows` (per-table counts reach 0); `deleted user cannot sign back in to the same account`.

**You can test**
- Delete a throwaway account: it signs out, its profile 404s, its posts leave other feeds, and Firebase console no longer lists it.

### Task 28: Creator analytics and monitoring

**Goal:** creators see how streams went; the team can watch the system.

**Backend**
- `analytics.sessionStats({ sessionId })` → duration, peak viewers, chat messages, reactions, new followers during the stream; `analytics.creatorOverview({ days: 7 | 30 })`.
- `scripts/load/live-chat.ts`: Node `ConvexClient` load script simulating 1,000 viewers and 20 chat msgs/s on one session against the dev deployment.
- `docs/runbooks/monitoring.md`: Convex log streaming setup and what to watch.

**Frontend**
- `/creator/analytics`: per-stream table and 7/30-day overview; `/creator` dashboard links Go Live, Analytics, Content.

**Tests** (`convex/analytics/analytics.test.ts`)
- `stats count only events inside the session window`; `new followers counted only during the stream`.

**You can test**
- After a test stream with chat and reactions, `/creator/analytics` shows matching numbers.
- Run the load script: chat send p95 under 500 ms, no function errors in the Convex dashboard.

**Milestone 7:** safe to open to outsiders — reporting, admin, limits, deletion, analytics.

---

## Phase 8 — Beta

### Task 29: Production environment

**Goal:** a production deployment that is separate and locked down.

- Separate production Firebase project, Convex production deployment, Mux production environment and webhook; all env vars set; `wrangler.jsonc` `production` env with CSP header (`default-src 'self'`; allow Convex, Firebase, Mux, R2 origins).
- `docs/runbooks/deploy.md` (deploy + rollback) and `docs/runbooks/security-review.md`: every public Convex function calls `requireUser`/visibility helpers (grep audit), no secrets in `dist/` (`grep -r MUX_ dist/` empty), webhook signature enforced, signed playback for non-public sessions.
- Deploying to production is an owner-approved step (hard stop).

**You can test**
- Production URL loads; sign-in uses the production Firebase project; a test stream works end to end; staging is unaffected.

### Task 30: Polish and creator onboarding

**Goal:** the app feels finished on phones and creators can self-serve.

- Mobile pass on every page at 375 px; empty, loading and error states everywhere; skeleton loaders on feeds.
- `/creator/onboarding`: channel setup, OBS settings walkthrough, test stream check (waits for `connecting`).

**You can test**
- Use the whole app on your phone for 10 minutes; nothing overflows or is unreachable. A new creator can go from sign-up to live without help.

### Task 31: Beta release

**Goal:** ship to invited users.

- Walk the PLAN §17 MVP checklist end to end on production with two people; Lighthouse ≥ 90 (mobile) on Home and Live viewer; rehearse rollback once; load invite list.

**You can test**
- Every ✅ row in PLAN §17 works on production.

**Milestone 8:** beta live.

---

## Change log

Owner change requests and controller rulings that alter this plan, newest last.

- 2026-11-20 — Restructured into 31 full-stack slices with owner checkpoints after every task; execution on Opus 5.5 (implementer `high`, everything else `medium`).
- 2026-11-20 — Owner: all UI work uses the `anthropic-skills:emil-design-eng` and `anthropic-skills:animate` skills (added to Global Constraints).
- 2026-11-20 — Ruling: the owner's uncommitted `@mux/convex`, `@mux/convex-mux-init`, `@mux/mux-node` dependencies in `package.json`/`bun.lock` are left in place; Task 1's commit will include them because the lockfile can't be split. Task 13 should evaluate `@mux/convex` (a Convex component for Mux) before hand-rolling the provider.
- 2026-11-20 — Owner: added Task 2b (shell accessibility polish) from Task 2 review minors #1, #2, #3, #8.
- 2026-11-26 — Owner: the Task 10 "new posts" pill fixes are folded into Task 11. Pre-flight rulings for Task 11: total-only counts in PostView, NOT_FOUND for invisible posts, idempotent no-ops, bookmarks keep muted authors.
- 2026-11-26 — Pre-flight rulings for Task 12: reposts stay as `posts` rows (departs from PLAN §9's `reposts` table; S11); "top" comment sort uses a denormalized `likeCount` (S14, a recorded exception to the sharded-counter rule); repost views show "Post unavailable" without saying why.
- 2026-11-26 — Owner: Task 13 uses the `@mux/convex` component (with its `@mux/ts` SDK; `@mux/mux-node` removed). Ruling: the component's webhook route isn't registered (Task 14 owns the only Mux webhook), and every payload written to the component goes through `stripSecrets`, because its `raw` fields would otherwise store stream keys.
- 2026-11-26 — Pre-flight rulings for Task 14: `webhook_events` stores the payload with secrets stripped; reconnect `connected` keeps `reconnecting` (S21); replay post is created when the session has ended and the asset has completed; `posts.liveSessionId` becomes an ID.
- 2026-11-26 — Pre-flight rulings for Task 15: a block or private session gives `null`, never a denial reason (the plan's "blocked" and "private" reasons are dropped); one shared `sessionAccess` rule; a denormalized `listed` flag replaces `by_status_and_viewers`; thumbnails of restricted sessions need a token.
- 2026-11-26 — Ruling (Task 15 review C1): playback is **signed-only**. A creator's persistent Mux stream would otherwise keep one public playback ID forever, so anyone who once watched a public broadcast could later watch that creator's followers-only or private ones. New channels and replay assets are created with `playback_policies: ["signed"]`, every viewer gets short-lived tokens through `getPlaybackToken` after the access check, and no query returns a playback ID that plays without a token. This replaces the "public session never returns a token" test and the public/signed split in Task 15's rulings. The owner's existing dev channel still has a public playback ID; removing it from Mux needs the owner's OK.
- 2026-11-26 — Ruling (Task 15 re-review): replay tokens last the replay's length plus 1 hour, capped at 12 hours, so long replays don't reload mid-play. A copied replay token keeps working up to that long after the viewer loses access, but the page itself removes the player at once. Live tokens stay at 1 hour. Task 29: recreate any channel created before the signed-only ruling before beta.
- 2026-11-26 — Pre-flight rulings for Task 16: video playback is signed through `posts.getVideoPlayback`; `APP_ORIGINS` is an allowlist for Mux upload CORS; post counters and fan-out apply to `published` posts only; upload URLs are stripped from the Mux mirror.
- 2026-11-26 — Pre-flight rulings for Task 17: chat reuses `sessionAccess` with Task 15's no-leak rules; one shared `convex/lib/rateLimits.ts`; slow mode and followers mode exempt the creator and moderators, but the token bucket applies to everyone; usernames and avatar asset IDs are denormalised onto messages.
- 2026-11-26 — Pre-flight rulings for Task 18: presence goes through our own access-checked mutations and only ever yields a count; the snapshot writes only when a number changes (the Task 17 carry); live reactions use a 16-shard counter and the shared `liveReaction` limit.
- 2026-11-26 — Pre-flight rulings for Task 19: timeouts block chat and reactions but not playback (a `kind` field on `live_stream_bans`; only bans count in `sessionAccess`); expired timeouts are deleted by a job scheduled at expiry; emergency end disables ingest with no automatic re-enable; every action writes one `moderation_logs` row, `chat.remove` included.
- 2026-11-26 — Pre-flight rulings for Task 20: one-recipient notifications are inserted inline and live fan-out uses `notifyPool`; visibility is checked when a notification is written and again when it's read; like, repost and follow dedupe within 7 days; one notification per recipient per action (mention beats comment); opening `/notifications` marks everything read.
