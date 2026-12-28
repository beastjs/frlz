# Reels

Drafted 2026-12-28. The automatic rule was chosen in chat; items marked *(proposed)* were filled in while writing and are open to change.

**Why:** give people something to watch at any time, including when nobody is streaming. This reason is our reading of the request, not a stated goal.

## What counts as a reel

A post is in Reels, with nothing for its author to do, while all of these hold:

- It is a published video post, not a repost, live announcement or replay.
- It is public, and its author's account is active and not private.
- The video is upright or square: width / height of 1 or less. *(proposed)* 1% of slack, so a video a pixel or two off square still counts.
- It is up to 90 seconds long. *(proposed)* Under 91 seconds passes, because processing can add a fraction of a second.
- Its length and shape are known. A video missing either stays out.

Existing videos that meet the rule are included from the first day. Changing the audience to followers or "Only you", deleting the post, or a moderator removing it takes it out of Reels; making it public puts it in.

## What people get

```
┌──────────────────────┐
│    Reels    Live     │
│                      │
│    (edge-to-edge     │
│       video)       ♥ │
│                    💬│
│ @maria · Follow    ↗ │
│ Caption…           🔖│
└──────────────────────┘
```

**Menu and sections**

- **Reels** takes Live's place in the desktop menu and the phone's bottom bar, with a new icon.
- Reels opens at `/reels`. The Reels and Live sections sit at the top; Live is today's page, unchanged, still at `/live`.
- The menu item is highlighted in both sections. Links to a stream or replay (`/live/…`) work as before.

**Watching**

- One reel fills the screen above the phone's bottom bar. A swipe or scroll settles on the next one, never between two. On desktop it is a centred upright player.
- Up and Down arrows move between reels. Space, or a tap on the video, pauses and plays. Keys do nothing to the video while someone types or has the comments open.
- The reel in view plays and loops; the others are paused. The whole video is always visible: a square one is never cropped to fill the screen. *(proposed)*
- Sound starts off. Turning it on keeps it on for the next reels until the person leaves or reloads the app. If the browser refuses to play with sound, the reel plays muted.
- With reduced motion or data saving on, nothing plays until tapped.

**Look: ultra-modern and elegant**

You asked for this direction; the specifics below are *(proposed)*.

- The video is the interface. On phones it runs edge to edge between the top of the screen and the bottom bar: the app's top bar steps aside, and the Reels and Live switch floats over the video.
- On desktop the upright player has softly rounded corners and generous space around it, with the actions in a slim column beside it.
- Controls are few: thin icons with small counts, no boxes or borders, white over a soft shade that keeps them and the caption readable on any video. The standard player controls are hidden; a hairline at the bottom shows progress.
- Behind a video that doesn't fill the space is a dim, blurred still of it, never plain black bars.
- Type is the app's own, in two sizes: the author's name with some weight, the caption quieter.
- One accent colour, the app's, used only for a like and Follow. No gradients for show, glows or badges.
- Motion is short and calm: reels settle without a bounce, a like gives one small pop, pause and play fade in and out, comments glide up. Under reduced motion these become fades or nothing.
- The Live section keeps its current page design and gets only the new switch at the top.
- Elegance never costs use: touch targets are at least 44 px, text keeps readable contrast, and keyboard focus is always visible.

**On each reel**

- The author, with Follow; the caption, shortened with a way to read it all; like, comment, share and save, with the same rules as on a post.
- Comments open over the video, in a sheet from the bottom on phones and a panel on desktop. The video keeps playing.
- Share gives the post's normal link. Report, and Delete on your own, are in a "more" menu. *(proposed)*
- Signed-out visitors can watch and read comments. Anything else leads to sign in.

**Order**

- Popular reels from the last 3 days first, using Explore's ranking; then older ones, newest first. Loads more while scrolling, and says so at the end.
- Accounts you blocked, that blocked you, or that you muted never appear.
- The order is settled for a visit: new likes or scores never move the reel being watched, and none shows twice. A reel that stops being available is skipped.

**Posting**

- Posting is unchanged. When the picked video fits the rule and the audience is public, the composer says "This will also appear in Reels". Changing the audience updates it. Private accounts never see it.
- The note is a forecast from the file in the browser; the server decides once the video is processed. If the browser can't read the length or shape, there is no note.

**Empty, loading and errors**

- No reels yet: a short message with a button to post a video.
- A reel that can't play says so in place and can still be scrolled past.

## Approaches

1. **A stored list of reels, kept up to date as posts change (recommended).** Fast, with full pages however many other posts there are. Needs a one-off fill for existing videos, and every change of audience, deletion or removal must update it.
2. Look through all public posts each time and pick out the reels. Nothing to store or fill, but slow and gappy when most posts are text or images.
3. Reuse Explore's ranked list and show only the videos. The least work, but it covers 3 days only, so Reels would run dry.

## Constraints

- The list only finds candidates. Who may see a reel is checked again on every read, by the same rules as Explore, so an out-of-date entry never shows a post.
- Playback goes through the existing access-checked, signed playback. The reel list never carries a playback ID.
- Only the reel in view and its nearest neighbours have a player, so a long session stays light.
- Reuse the existing like, save, share, follow and comment behaviour rather than writing it again.
- The posting rules, upload limits and Live page keep working as they do.
- This branch has unfinished background-posting work in the composer and page frame. Reels builds on it and leaves it intact.

## How we'll know it works

- Tests cover the rule at its edges (90 seconds, square, unknown shape), entering and leaving Reels on each change above, blocks, mutes and private accounts, order, and the one-off fill being safe to repeat.
- Checked by hand on a phone-sized and a desktop screen: swiping, keys, sound carrying over, comments over the video, reduced motion, and old Live links.
- The look is reviewed on real videos, bright, dark and square, before it is called done.

## Left out

Choosing or opting out per post, filters, music, an in-app camera, trimming, view counts, a Reels tab on profiles, and ranking by watch time.
