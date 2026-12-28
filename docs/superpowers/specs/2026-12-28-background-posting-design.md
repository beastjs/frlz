# Background posting

Approved in chat on 2026-12-28.

**Why:** a large video takes minutes to upload. People should press Post once and carry on using the app, not wait to press it.

## What people get

- **Post** works as soon as the images or video are picked and the text is valid, even while they upload. The composer closes and empties, and the person stays on the page they are on.
- A **status card** on every page shows each post on its way: progress and Cancel. It sits above the bottom nav on phones and in a corner on desktop.
- When the last upload finishes, the post is created with the text and audience chosen when Post was pressed. A toast says "Posted" (or "Posted. Your video is processing.") with a **View** link. Nobody is moved to the post.
- If an upload or the post fails, the card stays with the reason, **Retry** and **Discard**. The text and files are kept until then.
- **Cancel** asks before throwing the post away. The post waits for the answer: its files carry on uploading, but it isn't posted meanwhile.
- New posts can be written, and posted, while others upload.
- The browser warns before the tab is closed or reloaded while a post is on its way.
- Signing out or switching accounts stops the uploads and discards the posts, as it does the composer's draft. A post never goes out from another account.

## Approaches

1. **A queue in the app, outside the composer (chosen).** It takes over the composer's running uploads and creates the post when they finish. No server change.
2. Create the post on the server when Post is pressed. The server accepts an unfinished video, but a tab closed mid-upload would leave a post stuck on "processing", and images can't be posted before they are confirmed.
3. Keep the post in the composer and submit it from there. Simplest, but one slow video blocks every other post.

## Constraints

- Uploads in progress when Post is pressed carry on; they never restart.
- The server's posting rules, rate limits and upload pipeline stay as they are.
- A post is created once: no double posts from Retry or repeated events.

## Left out

Resuming after a reload or closed tab, uploading while a phone has the browser suspended, editing a post while it uploads, and scheduling.
