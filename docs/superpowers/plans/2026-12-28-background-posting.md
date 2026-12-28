# Background Posting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Press Post while files upload; the post goes out by itself while the person uses the rest of the app.

**Architecture:** Each picked file becomes a `MediaUpload`, an object that owns its upload, preview and retry and outlives any component. The Composer shows its uploads; on Post it hands them to the outbox, a store outside the component tree that creates the post when they finish. The shell shows the outbox in a status card.

**Tech Stack:** BTSX/Octane, zustand vanilla, Convex client, Base UI toast, Vitest.

**Spec:** [2026-12-28-background-posting-design.md](../specs/2026-12-28-background-posting-design.md)

## Global Constraints

- No server changes. Uploads under way when Post is pressed never restart.
- A post is created once, and only while its author is the signed-in account.
- A post whose uploads are already done, or that has none, posts from the dialog as before.
- Copy: "Posted" / "Posted. Your video is processing." with **View**; card buttons **Cancel**, **Retry**, **Discard**.
- No commits: the owner reviews the working tree first.

## Review Focus

- The last upload finishes between pressing Post and the handover: the post still goes out, once.
- The session is reloading or another account is signing in when uploads finish: nothing is posted as the wrong account.
- Mux rejects a video whose bytes all arrived: Retry uploads it again rather than failing forever.
- One of several images fails: Retry sends only that one, and image order is kept.
- The card on a phone while writing a message or comment: it doesn't cover the field.

### Task 1: Uploads that outlive the Composer

**Files:** Create `src/lib/posts/mediaUpload.ts`; test `src/lib/posts/mediaUpload.vitest.ts`

**Produces:**
- `interface UploadState { status: 'uploading' | 'ready' | 'error'; progress: number; assetId: Id<'media_assets'> | null; error: string | null }`
- `interface MediaUpload { key: string; kind: 'image' | 'video'; size: number; previewUrl: string; getState(): UploadState; subscribe(fn: () => void): () => void; restart(): void; stop(opts?: { tellServer?: boolean }): void; release(): void }`
- `startMediaUpload(file: File, kind: 'image' | 'video', deps: MediaUploadDeps): MediaUpload`; `MediaUploadDeps { image(file, onProgress, signal), video(file, hooks: VideoUploadHooks), cancelVideo(assetId), createPreview(file), releasePreview(url) }`

`stop` aborts, releases the preview and, unless `tellServer` is false, cancels a video on the server (also when its asset is only made after the stop). `release` drops the preview alone: the upload now belongs to a post.

- [x] Tests: progress then ready; failure gives the friendly message; news from a stopped or superseded attempt is ignored; `stop` cancels a video on the server, including one still being made, and never with `tellServer: false`; `restart` cancels the old video asset and runs again; `release` neither aborts nor cancels
- [x] Implement, run `bunx vitest run src/lib/posts`

### Task 2: The outbox

**Files:** Create `src/lib/posts/outbox.ts` (pure), `src/lib/posts/postQueue.ts` (wired to Convex, session, toast, `beforeunload`); modify `src/lib/toast.ts`, `src/components/ui/Toast.btsx`; test `src/lib/posts/outbox.vitest.ts`, `src/lib/toast.vitest.ts`

**Consumes:** `MediaUpload`

**Produces:**
- `createOutbox(deps: { create(args): Promise<Id<'posts'>>; session(): { status: SessionStatus; userId: string | null }; onPosted(postId, type): void }): Outbox`
- `Outbox { store: StoreApi<{ items: OutboxItem[] }>; add(draft: OutboxDraft): void; retry(key: string): void; discard(key: string): void; sessionChanged(): void }`
- `OutboxDraft { ownerId: string; type: PostType; text: string; visibility: PostVisibility; uploads: MediaUpload[] }`
- `OutboxItem = OutboxDraft & { key: string; status: 'uploading' | 'posting' | 'failed'; progress: number; error: string | null }`; `progress` is weighted by file size
- `outboxLabel(item): string`: "Posting your video…", "Posting your image…", "Posting 3 images…"; failed "Your video didn't post", and so on
- `postQueue: Outbox`, `usePostQueue(): OutboxItem[]`
- `toast.success(title, description?, action?: { label: string; href: string })`

After a `VALIDATION` or `NOT_FOUND` from `create`, Retry uploads the files again (the server refused the files); after any other error it only posts again.

- [x] Tests: posts once when the last upload finishes, media in order; posts at once when already ready; the five Review Focus lines that apply; a failed `create` keeps the item and Retry posts it; discard stops uploads and does nothing while posting; another account or signing out discards without telling the server; several posts run side by side; the toast carries its action
- [x] Implement, run `bunx vitest run src/lib`

### Task 3: Composer and status card

**Files:** Modify `src/lib/posts/composer.ts`, `src/lib/posts/posts.vitest.ts`, `src/components/posts/Composer.btsx`, `src/components/shell/AppShell.btsx`, `src/components/ui/toast.css`, `src/style.css`, `CHANGELOG.md`; create `src/components/posts/PostStatus.btsx`

**Consumes:** `startMediaUpload`, `postQueue`, `usePostQueue`, `outboxLabel`

**Produces:** `composerSummary` allows `canPost` while uploading, with `type` counted from every picked file; `mediaIds` still lists finished ones only.

- [x] Tests: `canPost` true while images or a video upload, false when one failed, the text is too long or a post is pending
- [x] Composer: uploads are `MediaUpload`s. Submitting while any uploads hands them to the outbox, empties and closes the dialog, and stays on the page. Text with too many links is refused before the handover. A line under the media says the post can go now.
- [x] Card: thumbnail, label, percent, progress bar, Cancel (confirmed first); failed: reason, Retry, Discard. Below 1024 px it is docked above the bottom nav and the page keeps that much room at its end (`--post-status-height`); from 1024 px it floats bottom right. Toasts sit above it.
- [x] Run `bun run test`, `bun run check`, `bun run test:e2e`; try it in a browser at phone and desktop widths, moving between pages mid-upload
