# Private Sharing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Share an "Only you" post with chosen mutual followers, enforced by the server.

**Architecture:** A `post_shares` row per post and person. `canViewPost` (one post) honours it; `canViewPostWith` (lists) does not, so every list stays closed unless it asks for `isSharedWith` itself: only bookmarks and notifications do.

**Tech Stack:** Convex, BTSX/Octane, Base UI, Vitest.

**Spec:** [2026-12-28-private-sharing-design.md](../specs/2026-12-28-private-sharing-design.md)

## Global Constraints

- No commits, stashes or branch switches: the owner reviews the working tree first, and the background posting work in it is uncommitted too.
- A share counts only while both follow each other, neither blocks the other, and it is newer than both follows (so following again never restores it, however late cleanup runs).
- At most 20 people per post. Refusals never say that someone blocked you.
- UI follows `emil-design-eng`; motion also follows `animate`.

## Review Focus

- Unfollow then follow again before cleanup runs: still no access.
- An image address copied by someone who later loses access, or edited to name another viewer: 404.
- A post that was public (reposted, bookmarked, commented on) and is now "Only you": old references show nothing to people it isn't shared with.
- Share pressed twice, or for someone who unfollowed while the dialog was open: one row, or a clear message.
- Someone with access trying to edit, share on, or list who else has access: refused.

### Task 1: Access rule and sharing functions

**Files:** Create `convex/posts/shares.ts`, `convex/postShares.ts`; modify `convex/posts/schema.ts`, `convex/lib/visibility.ts`, `convex/lib/validators.ts`, `convex/lib/rateLimits.ts`, `convex/follows/hooks.ts`, `convex/posts.ts`, `convex/posts/{types,view}.ts`, `convex/bookmarks.ts`, `convex/notifications/{notify,view}.ts`, `convex/users/deletionRows.ts`; test `convex/posts/shares.test.ts`, `convex/lib/visibility.test.ts`

**Produces:** `isSharedWith(ctx, viewer, post)`; `api.postShares.share({ postId, userId })`, `.unshare({ postId, userId })`, `.list({ postId }) → ProfileView[] | null`, `.people({ postId, q }) → ProfileView[] | null`; `PostView.sharedWithCount?: number` (author), `PostView.sharedWithViewer?: true`; notification type `post_share`

- [x] Tests: who sees a shared post (friend yes; one-way follower, stranger, signed out no); feeds, profile, count, search, hashtags, discover and share card stay closed; unfollow either way, refollow, block either way, remove, audience change, delete; refusals; limit of 20; notification rules; comments, reactions, bookmark yes and repost no; video playback; account deletion
- [x] Implement, run `bunx vitest run convex`

### Task 2: Image addresses that check access

**Files:** Modify `convex/media/{tokens,assets,serve}.ts`, `convex/media.ts`, `convex/posts/view.ts`, `convex/admin.ts`; test `convex/posts/shares.test.ts`

**Produces:** `/img/<assetId>?t=<token>&v=<viewerId>` for "Only you" posts

- [x] Tests: owner and friend 302 with `no-store`; 404 after removal, with another viewer's id, and with the plain token of a post that is now "Only you"
- [x] Implement, run `bunx vitest run convex`

### Task 3: Dialog and labels

**Files:** Create `src/components/posts/SharePrivatelyDialog.btsx`; modify `src/components/posts/{ShareButton,PostCard}.btsx`, `src/lib/posts/{share,visibility}.ts`, `src/lib/notifications/notifications.ts`, `CHANGELOG.md`; test the matching `.vitest.ts` files

- [x] Tests for the wording helpers
- [x] Implement; check at phone and desktop sizes

### Task 4: Checks

- [x] `bun run typecheck`, `bun run build`, `bun run test`, `bun run test:e2e`
