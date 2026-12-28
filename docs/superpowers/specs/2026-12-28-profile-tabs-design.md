# Profile tabs: Posts, Media, Streaming

Approved in chat on 2026-12-28.

**Why:** let visitors browse someone's photos and videos at a glance, and find everything live-related in one place.

## What people get

- Tabs read **Posts, Media, Streaming**, on profiles and on the creator dashboard's Content page.
- **Media** is a grid of square tiles, three across, newest first, loading more on scroll. One tile per image, carousel or video post; it opens the post. A carousel has a stack mark, a video a play mark and its length.
- Same privacy rules as Posts. Reposts, live announcements and replays are left out.
- Your own unfinished video is a "Processing" tile only you see. A failed one stays in Posts, where it can be deleted.
- **Streaming** shows the stream on air first, then past streams. Not live: just the past streams. Neither: one empty message, with **Go live** on your own profile.
- The open tab is in the address (`?tab=media`, none on Posts), so Back from a post returns to it and a tab can be linked to. Added after review, with `@octanejs/nuqs`; switching tabs adds no history entries.
- Back and Forward return to the exact scroll position, app-wide (`src/lib/scrollMemory.ts`): the position is kept per history entry and restored as the page loads, until it is reached, the person scrolls, or 8 seconds pass. A reload is left to the browser.
- On your own Media tab, a "sshh" button at the top right shows and hides **Shared with you** (hidden at first; `?shared=true` while open, so Back from a post keeps it, and switching tabs puts it away). It comes above your own media: photo and video posts others shared with you, last shared first. Each is covered, showing only who shared it and what it is; a tap uncovers it in place, a second opens the post. Leaving the tab or the page covers it again. Only you see this section, and a share that ends leaves it at once. Added after review.

## Approaches

1. **A server list that picks out media posts (chosen).** No schema change, full pages.
2. Filter the Posts list in the browser: gaps and slow loading for people who mostly post text.
3. A stored media index: fastest at huge scale, but every existing post must be updated first.

## Constraints

- Video stills come from the same access-checked signed playback the player uses; no query returns a playback ID.
- A tile asks for its still only when it comes near the screen, and once.

## Left out

A lightbox from the grid, filters (photos or videos only).
