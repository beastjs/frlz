# **Social Network + Live Streaming — App Build Plan**

The goal is to build a platform that's modular enough to launch as an MVP, while having an architecture that can scale toward a full social network.

## **1. Product vision**

A social platform combining:

- **Social feed** — posts, photos, videos, reposts, comments.
- **Live streaming** — creators broadcast using Mux Live Streaming.
- **Real-time interaction** — live chat, reactions, viewers, notifications.
- **Creator profiles** — followers, content, live status, and analytics.
- **Discovery** — trending posts, live streams, creators, and categories.
- **Community** — following, moderation, and reporting (direct messaging after the MVP).

Think of a blend of Instagram, X, Twitch, and TikTok Live, but built around a unified social graph.

## **2. Core modules**

![Social feed](build-assets/ui-01.webp)

**Social Feed**

Posts, images, video, likes, comments, reposts, bookmarks, following feed, algorithmic feed.

![Live streaming](build-assets/super-crush-live.webp)

**Live Streaming**

Stream creation, broadcasting, playback, chat, live reactions, viewer counts, stream replay.

![Creator profile](build-assets/ui-04.webp)

**Creator Profiles**

Bio, profile media, followers, following, posts, live status, verified status, creator analytics.

![Notifications and messaging](build-assets/ui-03.webp)

**Notifications & Messaging**

Follow notifications, mentions, comments, live alerts, unread indicators. Direct messages come after the MVP (see §17).

**Discovery**

Explore creators, trending topics, recommended posts, live streams, search, and categories.

# **3. Technology stack**

The stack is **Convex-centric**: Convex is the backend — database, server functions, realtime sync, background jobs, webhooks, and search. There is no separate Node API server, WebSocket server, Redis, or job queue for the MVP.

| Layer                 | Technology                                    | Purpose                                              |
| --------------------- | --------------------------------------------- | ---------------------------------------------------- |
| Frontend              | Beast (Octane), built with rsbuild            | Web application                                      |
| Language              | TypeScript                                    | Type safety, end to end                              |
| UI                    | Tailwind CSS + `@octanejs/base-ui`            | Component system                                     |
| Client state          | Zustand                                       | Local UI state (modals, player, composer drafts)     |
| Server state          | Convex client (`convex/browser`)              | Reactive query subscriptions, mutations, actions     |
| Backend               | Convex functions                              | Queries, mutations, actions, HTTP actions            |
| Database              | Convex                                        | Persistent data, source of truth                     |
| Authentication        | Firebase Auth                                 | Sign-up, sign-in, OAuth; ID tokens verified by Convex |
| Realtime              | Convex reactive queries + Presence component  | Chat, notifications, live status, viewer presence    |
| Video infrastructure  | Mux                                           | Live streams, video uploads, playback                |
| Object storage        | Cloudflare R2 (presigned uploads from Convex) | Images and miscellaneous files                       |
| Background jobs       | Convex scheduler, crons, Workpool component   | Notification fan-out, feed fan-out, media processing |
| Rate limiting         | Convex Rate Limiter component                 | Chat, reactions, posting, follows                    |
| High-write counters   | Convex Sharded Counter component              | Live reactions, likes, viewer counts                 |
| Search                | Convex search indexes                         | User, post, hashtag, and live stream search          |
| Frontend hosting      | Cloudflare (Wrangler, static assets)          | Serving the built web app                            |
| Backend hosting       | Convex Cloud                                  | Running Convex functions and storage                 |

### **Architecture principles**

- Keep Mux responsible for video processing and delivery. Convex owns user identity, authorization, social relationships, stream metadata, chat permissions, and application-level business logic. Mux should not become your application database.
- Firebase only proves *who* the user is. Everything else about the user (profile, roles, bans, settings) lives in Convex.
- Every permission check happens inside a Convex function. The client is never trusted to decide what it can see.

### **Authentication wiring**

Firebase ID tokens are standard OIDC JWTs, so Convex verifies them directly:

```ts
// convex/auth.config.ts
export default {
  providers: [
    {
      domain: "https://securetoken.google.com/<firebase-project-id>",
      applicationID: "<firebase-project-id>",
    },
  ],
};
```

The web app signs in with the Firebase SDK and passes a token fetcher to the Convex client (`client.setAuth(() => user.getIdToken())`). In functions, `ctx.auth.getUserIdentity()` returns the Firebase identity; the first authenticated call creates or links the matching `users` row via its `tokenIdentifier`.

# **4. High-level architecture**

```mermaid
flowchart TD
    A[Web Client - Beast/Octane] -->|sign in| AUTH[Firebase Auth]
    A -->|queries, mutations, actions + ID token| FN
    FN -->|live query updates| A

    subgraph CVX[Convex]
        FN[Functions] --> DB[(Database)]
        FN --> SCHED[Scheduler / Crons / Workpool]
        FN --> SEARCH[Search indexes]
        HTTP[HTTP actions] --> FN
    end

    FN -->|actions| MUX[Mux API]
    FN -->|presigned URLs| R2[Cloudflare R2]
    A -->|direct upload| R2
    A -->|direct upload| MUX

    MUX --> INGEST[Live Video Ingest]
    INGEST --> PLAYBACK[HLS Playback]
    PLAYBACK --> A

    MUX -->|webhooks| HTTP
    SCHED --> NOTIF[Web push / email providers]
```

### **Repository layout**

One repository, no monorepo tooling needed for the MVP. The web app stays in `src/`; the backend lives in `convex/`, organized by domain so modules can be extracted later if ever needed.

```
src/                  # Beast/Octane web app (exists today)
  lib/
  pages/
  components/

convex/
  schema.ts           # imports table definitions from each domain
  auth.config.ts      # Firebase provider
  http.ts             # HTTP routes (Mux webhooks)
  crons.ts
  convex.config.ts    # components: presence, rate limiter, sharded counter, workpool
  lib/                # auth helpers, permission helpers, validators
  users/
  profiles/
  follows/
  posts/
  feed/
  comments/
  reactions/
  live/
  chat/
  notifications/
  moderation/
  search/
  media/
```

# **5. Live streaming architecture with Mux**

![Viewer experience](build-assets/viewer-exp.webp)

Each creator has **one persistent Mux live stream** (Strategy B, §18). Each broadcast on it is a separate `live_stream_sessions` record.

## **Streaming lifecycle**

### **Step 1 — Creator sets up a stream channel (once)**

The client calls the `live.ensureChannel` action.

1. Authenticate the user.
2. Verify creator permissions.
3. If the creator has no `live_streams` record, create a Mux live stream (with a reconnect window) and store its IDs.
4. Return the RTMP URL. The stream key is fetched from Mux on demand by the owner only (see §9).

### **Step 2 — Creator prepares a broadcast**

The client calls the `live.prepareSession` mutation with:

```json
{
  "title": "Trading live session",
  "description": "Market analysis",
  "visibility": "public",
  "categoryId": "finance"
}
```

Backend:

1. Authenticate the user and verify they own the channel.
2. Check that the creator has no session in a non-final state.
3. Create a `live_stream_sessions` record with status `waiting`.

### **Step 3 — Broadcast**

The creator can stream from:

- OBS Studio
- Streamlabs
- Mobile RTMP encoder
- Browser-based broadcasting (future)
- Future custom broadcast studio

Mux handles:

- RTMP ingest
- Video encoding
- Adaptive bitrate
- Playback
- Live stream recording
- HLS delivery

Mux webhooks move the session through `connecting` → `live` (see §18).

### **Step 4 — Viewers join**

The viewer page subscribes to the `live.getForViewer` query.

The query checks:

- Is the session live?
- Is it public, followers-only, or private?
- Is the viewer allowed?
- Is the stream age restricted?
- Is the viewer banned or blocked by the creator?

For public streams it returns the public playback ID. For restricted streams the client calls the `live.getPlaybackToken` action, which re-checks permissions and returns a signed Mux playback token.

The frontend plays the stream with Mux Player (or any HLS player).

### **Step 5 — Real-time interaction**

There are no socket rooms to manage. The viewer page subscribes to reactive queries scoped to the session, and Convex pushes updates when the underlying data changes:

| Subscription / call                   | Purpose                                 |
| ------------------------------------- | --------------------------------------- |
| `live.getForViewer({ sessionId })`    | Status, title, viewer count             |
| `chat.listRecent({ sessionId })`      | Last 50 chat messages                   |
| `reactions.liveTotals({ sessionId })` | Aggregated reaction counts to animate   |
| Presence component, room `sessionId`  | Join/leave and heartbeats for viewers   |
| `chat.send` (mutation)                | Post a message (rate limited)           |
| `chat.remove` (mutation)              | Delete a message (moderators)           |
| `reactions.sendLive` (mutation)       | Send a reaction (rate limited)          |
| `moderation.timeout` / `ban`          | Moderator actions                       |

### **Step 6 — Stream ends**

The Mux `video.live_stream.idle` webhook arrives (after the reconnect window expires).

The handler records the event, then schedules a job that:

- Marks the session `ended` and sets `endedAt`.
- Updates the session duration and final peak viewer count.
- Updates creator statistics.
- Clears the session's presence room.
- Waits for `video.asset.ready` to attach the replay asset and create a `replay` post.

Followers were already notified when the stream went live (§12).

## **6. Streaming product features**

### **Creator streaming studio**

![Creator studio](build-assets/creator-studio.webp)

The creator's streaming dashboard should include:

- Stream title and description
- Thumbnail upload
- Category selection
- Audience settings
- Stream key management
- RTMP server URL
- Copy stream key
- Reset stream key
- Start / stop broadcast
- Preview monitor
- Connection status
- Stream health indicators
- Live viewer count
- Chat moderation
- Stream analytics

Broadcast states (used everywhere a live status appears):

```ts
type LiveStatus =
  | "waiting"       // session prepared, no signal yet
  | "connecting"    // encoder connected, not yet playable
  | "live"          // playable
  | "reconnecting"  // signal lost, inside the reconnect window
  | "ended"
  | "failed";
```

Do not rely on client-side state to determine whether a broadcast is live. Mux webhook events are the authoritative source of stream status.

Mux's lifecycle events include connected, recording, active, disconnected, idle, and asset events. These drive the application's live status and replay processing.

### **Viewer experience**

The viewer page should contain:

```
┌───────────────────────────────────────────────┐
│                                               │
│               LIVE VIDEO                      │
│                                               │
│               [ LIVE ● ]                      │
│                                               │
├───────────────────────────────────────────────┤
│ Creator avatar   Creator name   Follow        │
│ Stream title                                  │
│ 1,240 viewers                                 │
├───────────────────────────────────────────────┤
│ Chat                                          │
│                                               │
│ User1: Hello!                                 │
│ User2: Great stream                           │
│ User3: 🔥🔥🔥🔥                               │
│                                               │
│ [ Message...                  Send ]          │
├───────────────────────────────────────────────┤
│ ❤️ love   🔥 fire   👏 clap      Share  Report │
└───────────────────────────────────────────────┘
```

Features:

- Adaptive video playback
- Picture-in-picture
- Full-screen mode
- Live chat
- Emoji reactions
- Follow creator
- Share stream
- Report stream
- Block creator
- Viewer count
- Stream quality selection
- Stream replay after broadcast

## **7. Social features**

### **A. User accounts**

![Sign-in and activity reference](build-assets/ui-02.webp)

- Email registration (Firebase)
- OAuth login (Firebase)
- Username
- Display name
- Profile photo
- Cover image
- Bio
- Website
- Verification
- Privacy settings (public / private account)
- Account deletion
- Account suspension

### **B. Follow system**

```
User A → follows → User B
```

Features:

- Follow
- Unfollow
- Follow requests for private accounts (`follow_requests` table)
- Followers
- Following
- Mutual followers
- Creator notifications
- Live notifications

### **C. Posts**

Support multiple post types.

```ts
type PostType =
  | "text"
  | "image"
  | "video"
  | "carousel"
  | "live_announcement"
  | "replay";

type PostVisibility = "public" | "followers" | "private";
```

Post capabilities:

- Text
- Images (R2)
- Videos (Mux direct upload)
- Multiple attachments
- Hashtags
- Mentions
- Location (optional)
- Comments
- Reactions
- Reposts
- Bookmarks
- Share links
- Editing
- Deletion
- Visibility settings

### **D. Comments**

- Nested replies
- Like comments
- Mention users
- Pin creator comments
- Delete comments
- Moderation
- Comment sorting
- Spam detection

### **E. Reactions**

One reaction vocabulary is used everywhere:

```ts
type ReactionType =
  | "like"
  | "love"
  | "laugh"
  | "fire"
  | "clap"
  | "wow";

// Live streams offer a subset in the viewer UI.
type LiveReactionType = Extract<ReactionType, "love" | "fire" | "clap">;
```

Post reactions are stored one row per user per post. Live reactions are not: each tap is a rate-limited mutation that increments a sharded counter for the session. Viewers subscribe to the aggregated totals and animate the difference locally. This avoids one document per tap and avoids a hot single document.

## **8. Feed architecture**

Build two feeds initially.

### **Following feed**

Use **fan-out on write**. When a post is created, a Workpool job inserts a `feed_items` row for each follower (and the author). Reading the feed is then one indexed, paginated query:

```ts
// convex/feed/queries.ts
export const following = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const me = await requireUser(ctx);
    const page = await ctx.db
      .query("feed_items")
      .withIndex("by_user_and_created", (q) => q.eq("userId", me._id))
      .order("desc")
      .paginate(paginationOpts);

    // Hydrate posts; drop deleted posts and authors the viewer has since blocked.
    return { ...page, page: await hydrateVisiblePosts(ctx, me, page.page) };
  },
});
```

Rules:

- Fan out `public` and `followers` posts to followers; `private` posts only to the author.
- On follow, backfill the newest N posts of the followed user; on unfollow or block, filter at read time and clean up in a background job.
- Paginate with cursors (`.paginate()`), never offsets.
- For accounts with very large follower counts, switch those authors to fan-out on read later.

### **Discovery feed**

A ranked feed that combines:

- Popularity
- Recency
- Creator affinity
- Engagement
- Follow relationships
- Topic relevance
- Watch duration
- Content diversity
- User feedback

A simple initial ranking model:

```
score =
  recencyScore * 0.25 +
  engagementScore * 0.25 +
  relationshipScore * 0.20 +
  relevanceScore * 0.20 +
  qualityScore * 0.10
```

Compute non-personal scores (recency, engagement, quality) in a cron job every few minutes and store them on a `post_scores` table with an index on score. Apply the personal parts (relationship, relevance) when the query runs.

Don't start with sophisticated machine learning. Build a transparent ranking system and collect the right signals first.

# **9. Database design**

Convex is the single source of truth. Every table that is queried by anything other than its ID gets an explicit index.

## **Core tables**

Identity

```
users                 # tokenIdentifier (from Firebase), username, role, status
profiles
user_settings
```

Social graph

```
follows
follow_requests
blocks
muted_users
```

Content

```
posts
post_media
comments
reactions
bookmarks
reposts
hashtags
post_hashtags
mentions
categories
feed_items
post_scores
```

Live streaming

```
live_streams              # one per creator: the persistent Mux stream
live_stream_sessions      # one per broadcast
live_stream_chat_messages
live_stream_moderators
live_stream_bans
```

Viewer presence lives in the Presence component, and live reaction totals live in the Sharded Counter component, so neither needs its own table.

Notifications

```
notifications
notification_preferences
push_subscriptions
```

Trust & safety

```
reports               # target type: user | post | comment | live_session | chat_message
moderation_logs
```

Infrastructure

```
webhook_events        # Mux event IDs, for idempotency
media_assets
audit_logs
```

After the MVP (direct messages)

```
conversations
conversation_members
messages
```

### **Live stream schema**

```ts
// convex/live/schema.ts
export const liveTables = {
  live_streams: defineTable({
    creatorId: v.id("users"),
    muxLiveStreamId: v.string(),
    muxPlaybackId: v.string(),        // public playback ID
    muxSignedPlaybackId: v.string(),  // used for followers-only and private sessions
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_creator", ["creatorId"])
    .index("by_mux_live_stream", ["muxLiveStreamId"]),

  live_stream_sessions: defineTable({
    streamId: v.id("live_streams"),
    creatorId: v.id("users"),

    title: v.string(),
    description: v.optional(v.string()),
    thumbnailUrl: v.optional(v.string()),
    categoryId: v.optional(v.id("categories")),

    status: v.union(
      v.literal("waiting"),
      v.literal("connecting"),
      v.literal("live"),
      v.literal("reconnecting"),
      v.literal("ended"),
      v.literal("failed"),
    ),
    visibility: v.union(
      v.literal("public"),
      v.literal("followers"),
      v.literal("private"),
    ),

    muxAssetId: v.optional(v.string()),
    replayPlaybackId: v.optional(v.string()),

    startedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),

    viewerCount: v.number(),     // snapshot written by a cron, not per join
    peakViewerCount: v.number(),

    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_creator_and_status", ["creatorId", "status"])
    .index("by_status_and_started", ["status", "startedAt"])
    .index("by_mux_asset", ["muxAssetId"]),
};
```

**Important:** Do not store the stream key in Convex at all. Mux already holds it. An owner-only action (`live.getStreamKey`, `live.resetStreamKey`) fetches or rotates it from the Mux API on demand. It must never appear in a query result, because query results are pushed to clients and cached. Only the stream owner and authorized administrators can call these actions.

# **10. Backend API (Convex functions)**

There is no REST API for the app. The client calls Convex functions directly: **queries** (reactive reads), **mutations** (transactional writes), and **actions** (calls to Mux, R2, push and email providers). The only HTTP endpoint is the Mux webhook.

## **Authentication**

Sign-up, sign-in, sign-out, and token refresh are handled by the Firebase SDK on the client. Convex only needs:

```
users.me                      query     current user (null if signed out)
users.ensureCurrent           mutation  create/link the users row on first sign-in
```

## **Users**

```
users.getByUsername           query
users.updateMe                mutation
follows.listFollowers         query     paginated
follows.listFollowing         query     paginated
follows.follow                mutation  creates a follow or a follow request
follows.unfollow              mutation
follows.respondToRequest      mutation
blocks.block                  mutation
blocks.unblock                mutation
```

## **Posts**

```
posts.create                  mutation
posts.get                     query
posts.update                  mutation
posts.remove                  mutation

feed.following                query     paginated
feed.discover                 query     paginated

reactions.set                 mutation
reactions.clear               mutation

comments.create               mutation
comments.list                 query     paginated

bookmarks.add                 mutation
bookmarks.remove              mutation

reposts.create                mutation
reposts.remove                mutation

media.createImageUploadUrl    action    R2 presigned PUT
media.createVideoUpload       action    Mux direct upload URL
```

## **Live streams**

```
live.ensureChannel            action    create the creator's Mux stream once
live.prepareSession           mutation
live.updateSession            mutation
live.endSession               action    disables the Mux stream, then marks ended
live.listLive                 query     paginated

live.getStreamKey             action    owner/admin only
live.resetStreamKey           action    owner/admin only
live.getBroadcastConfig       query     RTMP URL, no key

live.getForViewer             query
live.getPlaybackToken         action    signed playback for restricted streams

chat.listRecent               query
chat.send                     mutation  rate limited
chat.remove                   mutation  moderators

live.addModerator             mutation
moderation.banFromStream      mutation
moderation.timeout            mutation
```

## **Notifications**

```
notifications.list            query     paginated
notifications.unreadCount     query
notifications.markRead        mutation
notifications.markAllRead     mutation
notifications.getPreferences  query
notifications.updatePreferences mutation
```

## **Search**

```
search.all                    query
search.users                  query
search.posts                  query
search.live                   query
search.hashtags               query
```

## **HTTP routes**

```
POST /webhooks/mux            convex/http.ts
```

# **11. Realtime architecture**

Convex reactive queries replace a WebSocket server. A client subscribes to a query; whenever any document the query read changes, Convex re-runs it and pushes the new result. Scoping comes from query arguments rather than rooms:

| Old "room"                  | Convex equivalent                                   |
| --------------------------- | --------------------------------------------------- |
| `user:{userId}`             | `notifications.list`, `notifications.unreadCount`   |
| `live:{sessionId}`          | `live.getForViewer`, `chat.listRecent`, presence     |
| `conversation:{id}` (later) | `messages.list({ conversationId })`                  |

## **Document shapes**

### **Chat message**

```ts
interface ChatMessage {
  _id: Id<"live_stream_chat_messages">;
  sessionId: Id<"live_stream_sessions">;
  userId: Id<"users">;
  username: string;          // denormalized for cheap rendering
  avatarUrl?: string;
  content: string;
  deletedAt?: number;
  _creationTime: number;
}
```

### **Viewer presence**

Handled by the Convex Presence component: each viewer heartbeats into a room keyed by `sessionId`, and the component tracks who is online without a database write per heartbeat.

### **Live reaction**

```ts
// Mutation arguments for reactions.sendLive
interface SendLiveReaction {
  sessionId: Id<"live_stream_sessions">;
  reaction: LiveReactionType; // "love" | "fire" | "clap"
}
```

### **Stream status**

`live_stream_sessions.status` (the `LiveStatus` type in §6) is the only status field. Clients read it through `live.getForViewer`; webhooks are the only writer.

## **Scalability strategy**

- Keep subscriptions narrow: chat queries read only the latest 50 messages through an index.
- Avoid hot documents: reactions and likes use sharded counters, not a single count field.
- Viewer counts come from presence; a cron snapshots them into the session every ~10 seconds, so counts are approximate under heavy traffic and joins/leaves cost no writes.
- Rate-limit chat, reactions, posting, and follows with the Rate Limiter component.
- Move fan-out work (feed items, notifications) into Workpool jobs so mutations stay small.
- Denormalize what list views need (username, avatar) to avoid extra reads per row.

# **12. Notifications**

Notification types:

```ts
type NotificationType =
  | "follow"
  | "follow_request"
  | "follow_accepted"
  | "like"
  | "comment"
  | "mention"
  | "repost"
  | "live_started"
  | "live_reminder"
  | "message"; // after the MVP
```

Delivery channels:

1. In-app notifications (reactive query — realtime by default)
2. Web push notifications (action using `push_subscriptions`)
3. Email notifications (action calling an email provider)
4. Mobile push notifications (future)

When a creator starts a live stream:

```
Mux webhook (video.live_stream.active) received by HTTP action
          ↓
Record event in webhook_events (idempotent), return 200
          ↓
Scheduled mutation: session.status = "live", startedAt = now
          ↓
Viewers' subscriptions update automatically
          ↓
Workpool fans out follower notifications in batches
          ↓
Respect notification_preferences; push/email via actions
```

Do not notify followers from inside the webhook handler. Use the scheduler and Workpool, with batches and user notification preferences.

# **13. Moderation and trust & safety**

This is a core system, especially because live video is unpredictable.

### **User moderation**

- Report users
- Block users
- Mute users
- Restrict accounts
- Suspend accounts
- Ban accounts
- Account appeal

### **Post moderation**

- Report posts
- Report comments
- Hide content
- Remove content
- Spam detection
- Automated content checks
- Moderator review queue

### **Live moderation**

- Moderator role
- Slow mode
- Chat cooldown
- Delete message
- Timeout user
- Ban user from stream
- Block viewer
- Disable chat
- Followers-only chat
- Subscribers-only chat (if monetization is added)
- Emergency stream termination (disables the Mux live stream)

### **Admin dashboard**

```
Admin
├── Users
├── Reports
├── Live Streams
├── Content
├── Appeals
├── Moderation Actions
├── Analytics
└── System Health
```

Every moderation action is written to `moderation_logs`:

```ts
interface ModerationLog {
  _id: Id<"moderation_logs">;
  moderatorId: Id<"users">;
  targetUserId?: Id<"users">;
  targetType?: "post" | "comment" | "live_session" | "chat_message";
  targetId?: string;
  action: string;
  reason?: string;
  _creationTime: number;
}
```

# **14. Application pages**

## **Public pages**

```
/
├── Home
├── Explore
├── Live
├── Search
├── Login
├── Register
├── User Profile
├── Post
└── Live Stream Viewer
```

## **Authenticated pages**

```
/app
├── Feed
├── Following
├── Explore
├── Live
├── Notifications
├── Bookmarks
├── Profile
├── Create Post
├── Settings
└── Messages (after MVP)
```

## **Creator pages**

```
/creator
├── Dashboard
├── Go Live
├── Stream Setup
├── Stream Key
├── Analytics
├── Content
└── Settings
```

## **Admin pages**

```
/admin
├── Dashboard
├── Users
├── Moderation
├── Reports
├── Live Monitoring
├── Content
└── Analytics
```

# **15. UI/UX design direction**

A **minimal, premium, dark-first interface** with a neutral palette, compact rounded corners, and subtle borders.

![Feed and profile reference](build-assets/ui-05.webp)

### **Desktop layout**

```
┌────────────┬─────────────────────────┬──────────────┐
│            │                         │              │
│ Navigation │       Main Feed         │  Discovery   │
│            │                         │              │
│ Home       │ Posts                   │ Trending     │
│ Explore    │ Live Streams            │ Creators     │
│ Live       │                         │ Suggestions  │
│ Alerts     │                         │              │
│ Profile    │                         │              │
│            │                         │              │
└────────────┴─────────────────────────┴──────────────┘
```

### **Suggested navigation**

- Home
- Explore
- Live
- Notifications
- Bookmarks
- Profile
- Create
- Go Live
- Messages (after MVP)

### **Visual style**

- Background: near-black or charcoal
- Surfaces: slightly elevated charcoal
- Borders: subtle neutral gray
- Accent: one signature color for live states and primary actions
- Typography: Inter, Geist, or similar
- Motion: subtle and purposeful
- Radius: 8–12px, avoid overly rounded cards
- Video: large, immersive, minimal chrome

# **16. Implementation roadmap**

Build it in **8 phases**.

## **Phase 1 — Foundation**

Weeks 1–2

- Convex project setup (`convex/`, components, dev deployment)
- Convex schema and indexes for identity and profiles
- Firebase Auth + Convex auth config
- User profiles
- Function conventions (auth helpers, permission helpers, validators)
- Design system
- CI/CD (typecheck, build, Convex deploy, Cloudflare deploy)

## **Phase 2 — Social Graph**

Weeks 3–4

- Follow / unfollow
- Followers / following
- Follow requests for private accounts
- Privacy settings
- Blocks / mutes
- User search

## **Phase 3 — Content Engine**

Weeks 5–6

- Posts
- Image uploads (R2)
- Following feed (fan-out on write)
- Likes / reactions
- Comments
- Bookmarks
- Reposts

## **Phase 4 — Mux Integration**

Weeks 7–8

- Mux SDK in Convex actions
- Creator channels (persistent live streams)
- Broadcast sessions and credentials
- OBS integration
- Stream player
- Mux webhooks (HTTP action, signature check, idempotency)
- Video post uploads (Mux direct upload)
- Replay assets
- Stream lifecycle

## **Phase 5 — Realtime**

Weeks 9–10

- Live chat
- Viewer presence (Presence component)
- Live reactions (sharded counters)
- Notifications (in-app + web push)
- Chat moderation
- Rate limiting for chat and reactions

## **Phase 6 — Discovery**

Weeks 11–12

- Explore feed
- Search
- Trending posts
- Trending live streams
- Recommended creators
- Categories
- Hashtags

## **Phase 7 — Safety & Operations**

Weeks 13–14

- Moderation dashboard
- Reports
- Rate limits across all write paths
- Abuse prevention
- Analytics
- Logging
- Monitoring
- Load testing

## **Phase 8 — Beta Launch**

Weeks 15–16

- UX refinement
- Mobile responsiveness
- Security audit
- Performance testing
- Bug fixing
- Creator onboarding
- Beta deployment

These are approximate timelines for a small experienced team. A solo developer could take substantially longer depending on the quality bar and scope.

# **17. MVP scope — what to launch first**

Avoid trying to build every social feature at once. The first release should prove three things:

1. People want to use your social network.
2. Creators can reliably go live.
3. Viewers want to watch and interact.

### **MVP feature checklist**

| Feature                | MVP   |
| ---------------------- | ----- |
| Authentication         | ✅    |
| User profiles          | ✅    |
| Follow / unfollow      | ✅    |
| Text & image posts     | ✅    |
| Video posts            | ✅    |
| Following feed         | ✅    |
| Likes & comments       | ✅    |
| Live streaming via Mux | ✅    |
| OBS broadcasting       | ✅    |
| Live video playback    | ✅    |
| Live chat              | ✅    |
| Viewer count           | ✅    |
| Live reactions         | ✅    |
| Notifications          | ✅    |
| Stream replay          | ✅    |
| Search                 | Basic |
| User blocking          | ✅    |
| Content reporting      | ✅    |
| Admin moderation       | Basic |
| Direct messages        | Later |
| Stories                | Later |
| Monetization           | Later |
| Recommendation ML      | Later |
| Audio rooms            | Later |
| Mobile apps            | Later |

**Recommendation:** Make the first release a web application that's excellent on desktop and mobile browsers. Get the social and streaming workflows working before introducing native iOS and Android applications.

# **18. Mux integration implementation details**

## **Stream creation**

There are two strategies for each creator.

### **Strategy A — One stream resource per broadcast**

```
Creator starts
     ↓
Create Mux Live Stream
     ↓
Broadcast
     ↓
End
     ↓
Persist replay
     ↓
Delete or retain stream resource
```

**Pros:** Clear lifecycle, simpler session management, unique stream keys per event.

**Cons:** Stream setup overhead for each broadcast; key changes every time.

### **Strategy B — Persistent stream resource per creator (chosen)**

```
Creator
  └── Persistent Mux Live Stream   (live_streams)
         ├── Broadcast #1          (live_stream_sessions)
         ├── Broadcast #2
         ├── Broadcast #3
         └── Broadcast #N
```

Mux supports reuse of a live stream resource for repeated broadcasts, with a new recorded asset generated for each broadcast.

**This plan uses Strategy B**, with a separate `live_stream_sessions` record for each broadcast. Creators configure OBS once.

## **Secure playback**

For public streams:

```
Public stream
     ↓
Public Playback ID
     ↓
HLS
     ↓
Player
```

For private or followers-only streams:

```
Viewer opens stream
     ↓
live.getPlaybackToken action validates permissions
     ↓
Action signs a short-lived Mux playback token
     ↓
Client plays with the signed token
```

Mux supports public and signed playback policies. For restricted content, signed playback is the right model instead of simply hiding a playback URL. Every channel is created with both a public and a signed playback ID, so a creator can switch a session's visibility without touching Mux.

## **Webhook handling**

Implemented as a Convex HTTP action:

```
POST /webhooks/mux        (convex/http.ts)
```

Process these event types:

| Event                            | Application action                        |
| -------------------------------- | ----------------------------------------- |
| `video.live_stream.connected`    | Session → `connecting`                    |
| `video.live_stream.recording`    | Recording started (log only)              |
| `video.live_stream.active`       | Session → `live`, set `startedAt`, notify |
| `video.live_stream.disconnected` | Session → `reconnecting`                  |
| `video.live_stream.idle`         | Session → `ended`, set `endedAt`          |
| `video.asset.ready`              | Attach replay, create `replay` post       |
| `video.asset.errored`            | Mark replay failed                        |

The webhook handler must:

- Verify the `mux-signature` header (HMAC-SHA256 over the raw body) before parsing.
- Be idempotent: insert the Mux event ID into `webhook_events` and skip if it already exists.
- Persist received events.
- Schedule the processing mutation with `ctx.scheduler.runAfter(0, ...)` and return 200 quickly.
- Handle events arriving out of order: compare event timestamps and never move a session backwards (for example, ignore `active` after `ended`).

Mux documents webhooks as its asynchronous event mechanism, including live stream state transitions and asset processing.

# **19. Monetization roadmap**

Once you have active creators and viewers:

### **Creator monetization**

- Subscriptions
- Paid live streams
- Tips / donations
- Gifts
- Paid communities
- Premium content
- Sponsorships
- Affiliate links

### **Platform monetization**

- Creator revenue share
- Premium membership
- Promoted content
- Advertising
- Platform transaction fees

### **Suggested monetization flow**

```mermaid
flowchart LR
    A[Viewer] --> B[Subscription / Tip / Gift]
    B --> C[Payment Provider]
    C --> D[Transaction Ledger]
    D --> E[Creator Balance]
    E --> F[Payout]
    D --> G[Platform Revenue]
```

When implementing monetization, build a proper ledger rather than relying on a simple balance column. Track transaction states, refunds, chargebacks, fees, payouts, and reconciliation.

# **20. Performance and scaling strategy**

### **Stage 1 — Launch**

```
Beast/Octane web app on Cloudflare
Convex (database, functions, realtime, jobs, search)
Firebase Auth
Mux
Cloudflare R2
```

### **Stage 2 — Growth**

All still inside Convex; the work is mostly data-shape discipline:

```
Indexes on every list/filter query
Sharded counters for every hot count
Workpool parallelism tuned for fan-out jobs
Narrow, paginated subscriptions
Precomputed tables (post_scores, creator stats) refreshed by crons
Convex production plan limits reviewed against traffic
```

### **Stage 3 — Large scale**

Add external services only when a measured workload justifies it:

- Dedicated search engine (e.g. Meilisearch) if Convex search indexes run out of ranking or faceting features
- Analytics warehouse fed by Convex streaming export
- Dedicated chat service if live chat volume on the largest streams outgrows Convex write throughput
- Fan-out on read for very large creator accounts

Mux takes much of the video delivery and transcoding complexity off your infrastructure. Your major scaling challenges will be feed generation, chat concurrency on big streams, notification delivery, and abuse prevention.

# **21. Suggested development order inside the repository**

```
01. Project infrastructure (Convex, Firebase, CI)
02. Design system
03. Authentication
04. User/profile
05. Follow graph
06. Post/media system
07. Feed
08. Comments/reactions
09. Mux service
10. Live stream management
11. Video player
12. Presence
13. Live chat
14. Live reactions and viewer counts
15. Notifications
16. Discovery
17. Moderation
18. Admin dashboard
19. Analytics
20. Production deployment
```

## **Mux service abstraction**

Avoid calling Mux directly from every function. Wrap it in a provider interface used only by actions:

```ts
interface StreamingProvider {
  createStream(input: CreateStreamInput): Promise<StreamResult>;

  getStream(streamId: string): Promise<StreamResult>;

  deleteStream(streamId: string): Promise<void>;

  getStreamKey(streamId: string): Promise<string>;

  resetStreamKey(streamId: string): Promise<string>;

  createPlaybackToken(
    playbackId: string,
    options: PlaybackTokenOptions,
  ): Promise<string>;

  createDirectUpload(input: DirectUploadInput): Promise<DirectUploadResult>;

  getAsset(assetId: string): Promise<AssetResult>;

  verifyWebhook(headers: Headers, body: string): Promise<WebhookEvent>;
}
```

Then:

```
convex/live/
├── schema.ts           # table definitions (imported by convex/schema.ts)
├── queries.ts
├── mutations.ts
├── actions.ts          # "use node" if the Mux SDK requires Node APIs
├── permissions.ts
├── webhooks.ts         # internal mutations called from convex/http.ts
├── crons.ts            # viewer count snapshots
└── providers/
    └── mux/
        ├── client.ts
        ├── service.ts
        ├── webhooks.ts
        └── types.ts
```

This keeps the application independent of the video vendor. If you later add another streaming provider, you won't have to rewrite your social network.

# **22. Final recommended product blueprint**

## **Social Platform v1**

MVP · Streaming-first

**Core experience**

- Social feed
- Profiles
- Follow graph
- Posts and media
- Comments and reactions

**Live experience**

- Mux-powered live streams
- OBS support
- HLS playback
- Real-time chat
- Viewer presence
- Reactions
- Stream replays

**Platform infrastructure**

- TypeScript
- Beast (Octane) + rsbuild
- Tailwind CSS + `@octanejs/base-ui`
- Convex (database, functions, realtime, scheduler, search)
- Convex components: Presence, Rate Limiter, Sharded Counter, Workpool
- Firebase Auth
- Mux
- Cloudflare R2
- Cloudflare (frontend hosting via Wrangler)

**Security**

- Firebase authentication verified in every Convex function
- Signed playback for restricted content
- Stream keys never stored or returned by queries
- Rate limiting
- Reporting
- Moderation
- Audit logs

The most important design decision is to treat **Live Streaming as a first-class feature of the social graph**, not a standalone streaming page. A live broadcast should automatically connect to a creator's profile, followers, notifications, feed, discovery, chat, and replay content.

That makes the platform feel like one cohesive social network rather than a video player with social features bolted onto it.

### **References**

- [Mux — Start live streaming](https://www.mux.com/docs/guides/start-live-streaming)
- [Mux — Create Live Stream API](https://www.mux.com/docs/api-reference/video/live-streams/create-live-stream)
- [Mux — Webhooks](https://www.mux.com/docs/core/listen-for-webhooks)
- [Mux — Secure video playback](https://www.mux.com/docs/guides/secure-video-playback)
- [Convex — Custom auth (OIDC / JWT)](https://docs.convex.dev/auth/advanced/custom-auth)
- [Convex — HTTP actions](https://docs.convex.dev/functions/http-actions)
- [Convex — Scheduling](https://docs.convex.dev/scheduling)
- [Convex — Components](https://www.convex.dev/components)
