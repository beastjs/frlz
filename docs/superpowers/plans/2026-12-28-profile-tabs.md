# Profile Tabs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Profiles have Posts, Media and Streaming tabs.

**Architecture:** `posts.listMediaByAuthor` pages through an author's media posts and returns light tiles, not full PostViews. `ProfileMedia` draws them; a video tile gets its still from `posts.getVideoPlayback`'s thumbnail token. `ProfileStreaming` replaces `ProfileLive` and `ProfileReplays` over the existing live queries.

**Tech Stack:** Convex, BTSX/Octane, Tailwind, Vitest.

**Spec:** [2026-12-28-profile-tabs-design.md](../specs/2026-12-28-profile-tabs-design.md)

## Global Constraints

- No schema change. No query returns a playback ID.
- Tab labels: Posts, Media, Streaming.
- No commits: the owner reviews the working tree first.

## Review Focus

- Someone with hundreds of text posts and one photo: the photo still shows up.
- A followers-only or "Only you" photo never appears to someone who can't see it.
- A photo or still that fails to load leaves an icon, not a broken image.
- A stream ends while Streaming is open: the card leaves and the list stays.

### Task 1: Streaming tab

**Files:** Create `src/components/profile/ProfileStreaming.btsx`; modify `src/components/profile/ProfileTabs.btsx`, `src/lib/profile/tabs.ts`; test `src/lib/profile/tabs.vitest.ts`; delete `ProfileLive.btsx`, `ProfileReplays.btsx`.

**Produces:** `ProfileTabValue = 'posts' | 'media' | 'streaming'`; `streamingView(live: 'loading' | 'off' | 'on', replays: ListView): 'loading' | 'empty' | 'content'`

- [x] Tests: loading until both answers are in, unless on air; empty only when off air with no replays
- [x] Implement; tests pass

### Task 2: Media tab

**Files:** Create `convex/posts/mediaTiles.ts`, `src/components/profile/ProfileMedia.btsx`, `src/components/posts/MediaTile.btsx`, `src/lib/posts/mediaTile.ts`; modify `convex/posts.ts`, `convex/posts/types.ts`, `convex/posts/view.ts` (export `mediaFor`); tests `convex/posts/mediaTiles.test.ts`, `convex/media/video.test.ts`, `src/lib/posts/mediaTile.vitest.ts`

**Produces:**
- `MediaTileView { postId, type: 'image' | 'carousel' | 'video', processing: boolean, createdAt: number, imageUrl: string | null, mediaCount: number, durationSeconds: number | null }`
- `api.posts.listMediaByAuthor({ userId, paginationOpts }): PaginationResult<MediaTileView>`
- `videoLength(seconds: number | null): string | null` (`0:42`, `12:05`, `1:02:05`); `videoStillUrl(playback: PlaybackTokens): string`

- [x] Server tests: only media posts, newest first; text, reposts, deleted posts out; each viewer sees what Posts would show them; a private account or block hides all; a photo behind many text posts is found; a processing video is its author's alone, a failed one nobody's; no playback ID in the answer
- [x] Client tests: `videoLength`, `videoStillUrl`
- [x] Implement; tests pass

### Task 3: Check it whole

- [x] Changelog line; full tests, typecheck and build
- [x] In the browser: the three tabs, phone and desktop widths
