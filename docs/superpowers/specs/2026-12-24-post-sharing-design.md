# Post sharing and generated cards

Approved in chat on 2026-12-24.

**Why:** a shared Super Crush link should look like the post it opens, so people outside the app tap through.

## What people get

- **Share** sits beside the bookmark on every published post, signed in or out. Phones open the system share sheet. Desktop opens a menu with Copy link, X and Facebook. A repost shares its original.
- **Public posts** get a generated 1200×630 card, used for both Open Graph and X: avatar, name, handle, verified badge, text, picture and logo. Text posts use the full width with larger type. A video shows a frame with a play badge. A live post shows its thumbnail with LIVE or REPLAY.
- **Followers-only and private posts, and posts on private accounts** keep Share. The menu (on phones too) says who can open the link. Their link shows the standard Super Crush card and reveals nothing about the post.
- An edit gives the card a new address, so platforms fetch it again. Deleting or restricting a post stops the card being served. Platforms may keep a copy they already fetched.
- If a card can't be drawn, its address serves the standard card.

## Approaches

1. **Draw on request in a Convex Node action, served through the site's Worker (chosen).** Every request checks the post is still public. Images, Mux signing and visibility rules are already in Convex. A crawler waits for the drawing, typically once per platform.
2. Draw in the Cloudflare Worker. One hop fewer, but image decoding and rasterizing are heavy for Worker CPU limits, and WebP and rotated photos need more work.
3. Draw when a post is published and store the file. Fast to serve, but every edit, rename, avatar change, live status change and deletion must refresh or remove stored files.

## Left out

Share counts, choosing a card style, cards for profiles or broadcasts' own pages, sharing into direct messages.
