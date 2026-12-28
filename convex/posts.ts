// Posts: write text, image and video posts, read them one at a time or by author. Who may
// see a post is decided by lib/visibility.ts alone; every read goes through it before a
// PostView (and with it, the post's image URLs) is built, and video playback
// (getVideoPlayback) asks it again.
import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import { canReadPost, requireOwnLivePost } from "./posts/access";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { action, mutation, query, type MutationCtx } from "./_generated/server";
import { enqueueFanOut, enqueuePostCleanup, widensFeedAudience } from "./feed/pool";
import { getCurrentUser, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { deletePreviewImage } from "./lib/linkPreviews";
import { enforceRateLimit } from "./lib/rateLimits";
import { enforceSpamCheck, SPAM_WINDOW_MS } from "./lib/spam";
import { vPostType, vVisibility } from "./lib/validators";
import { authorAccess, authorAccessCache, canViewPost, canViewPostWith } from "./lib/visibility";
import { firstWebLink } from "./lib/webLinks";
import { requireMuxSigning } from "./live/providers/mux/config";
import { isSessionThumbnail } from "./live/thumbnails";
import { type PlaybackTokens, type VideoDownload, vVideoDownload } from "./live/types";
import { requireOwnReadyImage } from "./media/assets";
import { postCounter, postsKey } from "./posts/counters";
import { scheduleLinkPreview } from "./posts/linkPreviews";
import { MEDIA_SCAN_MAX, toMediaTile } from "./posts/mediaTiles";
import { postByline, postContentProblem, postTextProblem } from "./posts/rules";
import { clip, shareCard } from "./posts/share";
import { deleteShareCard, scheduleShareCard } from "./posts/shareCardStore";
import { clearShares } from "./posts/shares";
import type { MediaTileView, PostView } from "./posts/types";
import { toPostView } from "./posts/view";
import { onPublished } from "./posts/video";
import { notifyMentions, syncHashtags, syncMentions } from "./posts/write";
import { profileForUser } from "./profiles/view";
import { syncReel } from "./reels/list";
import { deleteRepost } from "./reposts/write";

/**
 * The images for a new post, checked: each the caller's own confirmed upload
 * (`FORBIDDEN` for someone else's), listed once, on no other post, and not the caller's
 * avatar or cover (those are served publicly; a post's images need its token) or a
 * broadcast's thumbnail (which follows its broadcast's rule at /img/).
 */
async function requirePostImages(
  ctx: MutationCtx,
  user: Doc<"users">,
  profile: Doc<"profiles">,
  mediaIds: Id<"media_assets">[],
): Promise<void> {
  if (new Set(mediaIds).size !== mediaIds.length) return fail("VALIDATION", "Each image can be added once.");
  for (const assetId of mediaIds) await requireOwnReadyImage(ctx, user._id, assetId);
  for (const assetId of mediaIds) {
    if (assetId === profile.avatarAssetId || assetId === profile.coverAssetId) {
      return fail("VALIDATION", "Upload the image again to post it.");
    }
    const attached = await ctx.db
      .query("post_media")
      .withIndex("by_asset", (q) => q.eq("assetId", assetId))
      .first();
    if (attached !== null) return fail("VALIDATION", "Upload the image again to post it.");
    if (await isSessionThumbnail(ctx, assetId)) return fail("VALIDATION", "Upload the image again to post it.");
  }
}

/**
 * The video for a new video post: the caller's own (`FORBIDDEN` for someone else's) video
 * upload, not failed or cancelled, and on no other post. Returns whether Mux has already
 * finished it (`ready`).
 */
async function requirePostVideo(ctx: MutationCtx, user: Doc<"users">, assetId: Id<"media_assets">): Promise<boolean> {
  const asset = await ctx.db.get("media_assets", assetId);
  if (asset === null) return fail("NOT_FOUND");
  if (asset.ownerId !== user._id) return fail("FORBIDDEN");
  if (asset.kind !== "video") return fail("VALIDATION", "A video post has one video and no images.");
  if (asset.status === "failed" || asset.muxUploadId === undefined) return fail("VALIDATION", "That video didn't upload. Try again.");
  const attached = await ctx.db
    .query("post_media")
    .withIndex("by_asset", (q) => q.eq("assetId", assetId))
    .first();
  if (attached !== null) return fail("VALIDATION", "Upload the video again to post it.");
  return asset.status === "ready";
}

/** Each post contributes its current text once, dated to its last text change. */
async function* recentPosts(ctx: MutationCtx, authorId: Id<"users">, exclude?: Id<"posts">) {
  const since = Date.now() - SPAM_WINDOW_MS;
  const edited = ctx.db.query("posts").withIndex("by_author_and_edited", (q) =>
    q.eq("authorId", authorId).gt("editedAt", since),
  );
  const created = ctx.db.query("posts").withIndex("by_author_and_created", (q) =>
    q.eq("authorId", authorId).gt("createdAt", since),
  );
  for await (const post of edited) {
    if (post._id !== exclude) yield post;
  }
  for await (const post of created) {
    if (post._id !== exclude && post.editedAt === undefined && post.liveSessionId === undefined) yield post;
  }
}

/**
 * Posts now. `text` is trimmed: required for a `text` post, an optional caption otherwise,
 * at most 2,000 characters. `mediaIds` are the caller's uploads in display order: none for
 * `text`, exactly one confirmed image for `image`, 2 to 10 for `carousel`, and one video
 * (media.createVideoUpload) and no images for `video`. Live announcements and replays
 * have their own flow (`VALIDATION` here).
 *
 * A post is `published` at once: its hashtags and the mentioned accounts are recorded, it
 * counts on the profile, and it is fanned out to the author's and their followers'
 * Following feeds. A video Mux hasn't finished is `processing` instead: only its author
 * sees it (in their own feed and profile), and all of that happens when it is published
 * (posts/video.ts).
 */
export const create = mutation({
  args: {
    type: vPostType,
    text: v.optional(v.string()),
    mediaIds: v.optional(v.array(v.id("media_assets"))),
    visibility: vVisibility,
  },
  handler: async (ctx, args): Promise<Id<"posts">> => {
    const user = await requireUser(ctx);
    const profile = await profileForUser(ctx, user._id);
    if (profile === null) return fail("VALIDATION", "Choose a username first.");
    const text = (args.text ?? "").trim();
    const mediaIds = args.mediaIds ?? [];
    const problem = postContentProblem(args.type, text, mediaIds.length);
    if (problem !== null) return fail("VALIDATION", problem);
    await enforceRateLimit(ctx, "postCreate", user._id);
    await enforceSpamCheck(text, recentPosts(ctx, user._id), (post) => post.text);
    const isVideo = args.type === "video";
    const ready = isVideo ? await requirePostVideo(ctx, user, mediaIds[0]!) : true;
    if (!isVideo) await requirePostImages(ctx, user, profile, mediaIds);

    const postId = await ctx.db.insert("posts", {
      authorId: user._id,
      type: args.type,
      ...(text === "" ? {} : { text }),
      visibility: args.visibility,
      status: ready ? "published" : "processing",
      createdAt: Date.now(),
    });
    for (const [order, assetId] of mediaIds.entries()) await ctx.db.insert("post_media", { postId, assetId, order });
    const post = (await ctx.db.get("posts", postId))!;
    if (ready) await onPublished(ctx, post);
    // Processing: the author's own feed only (fanOutPost stops there until it's published).
    else await enqueueFanOut(ctx, postId);
    return postId;
  },
});

/**
 * One post as the caller sees it, or null: when it doesn't exist, is deleted or
 * removed, or the caller may not see it (followers-only, private, a private account,
 * a block). All of these read the same, so nobody learns a post exists, or that they
 * were blocked. Public: signed-out visitors may call it. Takes any string, since it
 * comes from the /p/:postId URL.
 */
export const get = query({
  args: { postId: v.string() },
  handler: async (ctx, args): Promise<PostView | null> => {
    const postId = ctx.db.normalizeId("posts", args.postId);
    if (postId === null) return null;
    const post = await ctx.db.get("posts", postId);
    if (post === null) return null;
    const viewer = await getCurrentUser(ctx);
    const viewerId = viewer?._id ?? null;
    if (!(await canReadPost(ctx, viewer, post))) return null;
    return await toPostView(ctx, post, viewerId);
  },
});

/** What link previews keep of a title (lib/linkPreviewFetch.ts). */
const SHARE_TITLE_MAX = 180;

/** Metadata for an anonymous social crawler, independent of any signed-in viewer (posts/share.ts). */
export const getShareMetadata = query({
  args: { postId: v.string() },
  returns: v.union(v.null(), v.object({
    /** The post's caption, or who it is from when it has none. */
    title: v.string(),
    /** Who it is from, or "" when the title says so. */
    description: v.string(),
    /** Goes in the card's address, so an edited post's card is fetched again. */
    version: v.string(),
  })),
  handler: async (ctx, args) => {
    const current = await shareCard(ctx, args.postId);
    if (current === null) return null;
    const { card, version } = current;
    const caption = clip(card.text.replace(/\s+/g, " "), SHARE_TITLE_MAX);
    const byline = postByline(card.author.username);
    return {
      title: caption || byline,
      description: caption === "" ? "" : byline,
      version,
    };
  },
});

/**
 * Edits your post's text and/or visibility (not a repost's: VALIDATION). Text follows the same rules as `create`
 * (trimmed; a text post can't lose its text; an empty caption clears it) and marks the
 * post edited; its hashtags and mentions follow the new text. A post leaving `private`
 * is fanned out to followers' feeds, and the people it was shared with come off its list
 * (posts/shares.ts); a narrower audience is enforced when feeds are read.
 * A video enters or leaves Reels with its audience (reels/list.ts).
 * A video still `processing` (or `failed`) keeps the changes for when it is published:
 * it counts nowhere and goes to nobody's feed until then.
 */
export const update = mutation({
  args: { postId: v.id("posts"), text: v.optional(v.string()), visibility: v.optional(vVisibility) },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const post = await requireOwnLivePost(ctx, user, args.postId);
    if (post.repostOfId !== undefined) return fail("VALIDATION", "A repost can't be edited.");
    const patch: Partial<Doc<"posts">> = {};
    if (args.visibility !== undefined && args.visibility !== post.visibility) patch.visibility = args.visibility;
    const text = args.text?.trim();
    if (text !== undefined && text !== (post.text ?? "")) {
      const problem = postTextProblem(post.type, text);
      if (problem !== null) return fail("VALIDATION", problem);
      await enforceSpamCheck(text, recentPosts(ctx, user._id, post._id), (recent) => recent.text);
      patch.text = text === "" ? undefined : text;
      patch.editedAt = Date.now();
    }
    if (Object.keys(patch).length === 0) return null;
    const next = { ...post, ...patch };
    if (post.linkPreview !== undefined &&
      (next.visibility !== "public" || firstWebLink(next.text ?? "") !== post.linkPreview.href)) {
      await deletePreviewImage(ctx, post.linkPreview);
      patch.linkPreview = undefined;
      next.linkPreview = undefined;
    }
    await ctx.db.patch("posts", post._id, patch);
    await syncReel(ctx, post._id);
    await scheduleLinkPreview(ctx, next);
    if (next.visibility === "public") await scheduleShareCard(ctx, post._id);
    else await deleteShareCard(ctx, post._id);
    if (next.visibility !== "private") await clearShares(ctx, post._id);
    const published = post.status === "published";
    if (patch.visibility !== undefined && published) {
      await postCounter.dec(ctx, postsKey(user._id, post.visibility));
      await postCounter.inc(ctx, postsKey(user._id, patch.visibility));
      if (widensFeedAudience(post.visibility, patch.visibility)) await enqueueFanOut(ctx, post._id);
    }
    if (patch.editedAt !== undefined && published) {
      await syncHashtags(ctx, post, text ?? "");
      await syncMentions(ctx, post, text ?? "");
    }
    // A wider audience can make a mention news to someone who couldn't see the post before.
    if (patch.visibility !== undefined && published) await notifyMentions(ctx, post);
    return null;
  },
});

/**
 * Deletes your post: it disappears for everyone, you included, and so do its hashtags
 * and mentions, and it leaves every feed. The row stays (`deletedAt`) for moderation and
 * account purge. Deleting again changes nothing. Deleting your repost undoes it. Reposts
 * of a deleted post stay, showing "Post unavailable".
 */
export const remove = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const post = await ctx.db.get("posts", args.postId);
    if (post === null) return fail("NOT_FOUND");
    if (post.authorId !== user._id) return fail((await canViewPost(ctx, user._id, post)) ? "FORBIDDEN" : "NOT_FOUND");
    // Your repost: the same as undoing it (reposts.remove).
    if (post.repostOfId !== undefined) {
      await deleteRepost(ctx, post);
      return null;
    }
    if (post.deletedAt !== undefined) return null;
    await deletePreviewImage(ctx, post.linkPreview);
    await deleteShareCard(ctx, post._id);
    await clearShares(ctx, post._id);
    await ctx.db.patch("posts", post._id, { deletedAt: Date.now(), linkPreview: undefined });
    await syncReel(ctx, post._id);
    await syncHashtags(ctx, post, "");
    await syncMentions(ctx, post, "");
    // Only a published post counts: a processing or failed video never did, and a post a
    // moderator removed was already taken off the count (Task 25).
    if (post.status === "published") await postCounter.dec(ctx, postsKey(user._id, post.visibility));
    await enqueuePostCleanup(ctx, post._id);
    return null;
  },
});

/**
 * How many of `userId`'s live posts the caller may see (the profile's count), by the
 * same rules as `listByAuthor`, leaving out reposts (S11: they never count): the author counts all of theirs; anyone else counts
 * public posts, plus followers-only ones when they follow; nobody counts anything of
 * an account whose content they can't see (private and not followed, a block). Public.
 */
export const count = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<number> => {
    const viewer = await getCurrentUser(ctx);
    const viewerId = viewer?._id ?? null;
    const of = async (visibility: "public" | "followers" | "private") =>
      Math.max(0, await postCounter.count(ctx, postsKey(args.userId, visibility)));
    if (viewerId === args.userId) return (await of("public")) + (await of("followers")) + (await of("private"));
    const access = await authorAccess(ctx, viewerId, args.userId);
    if (!access.canViewContent) return 0;
    return (await of("public")) + (access.follows ? await of("followers") : 0);
  },
});

/**
 * `userId`'s posts the caller may see, newest first (the profile's Posts tab), their
 * reposts among them: a repost shows while its reposter may be seen, carrying its
 * original only while that may be shown too (`repostOf`, else null). A page
 * can come back shorter than asked, even empty while more follow, when it holds posts
 * the caller may not see; when the caller can see none of the author's content (a
 * private account they don't follow, a block, a deleted account) it is empty and done.
 * Public: signed-out visitors see public posts of public accounts.
 */
export const listByAuthor = query({
  args: { userId: v.id("users"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<PostView>> => {
    const viewer = await getCurrentUser(ctx);
    const viewerId = viewer?._id ?? null;
    const access = authorAccessCache(ctx, viewerId);
    if (!(await access(args.userId)).canViewContent) {
      return { page: [], isDone: true, continueCursor: args.paginationOpts.cursor ?? "" };
    }
    const result = await ctx.db
      .query("posts")
      .withIndex("by_author_and_created", (q) => q.eq("authorId", args.userId))
      .order("desc")
      .paginate(args.paginationOpts);
    const views = await Promise.all(
      result.page.map(async (post) =>
        canViewPostWith(await access(post.authorId), viewerId, post) ? await toPostView(ctx, post, viewerId, access) : null,
      ),
    );
    return { ...result, page: views.filter((view) => view !== null) };
  },
});

/**
 * `userId`'s image, carousel and video posts the caller may see, newest first, as tiles
 * (the profile's Media tab), by the same rules as `listByAuthor`. Reposts, live
 * announcements and replays are left out, and so is the author's failed video, which stays
 * on the Posts tab. A page can come back short while more follow, but only when it had read
 * MEDIA_SCAN_MAX posts of any kind, never because of media the caller may not see. Public.
 */
export const listMediaByAuthor = query({
  args: { userId: v.id("users"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<MediaTileView>> => {
    const viewer = await getCurrentUser(ctx);
    const viewerId = viewer?._id ?? null;
    const access = await authorAccess(ctx, viewerId, args.userId);
    if (!access.canViewContent) {
      return { page: [], isDone: true, continueCursor: args.paginationOpts.cursor ?? "" };
    }
    const isAuthor = viewerId === args.userId;
    const { numItems, cursor, endCursor } = args.paginationOpts;
    // Filtered while paginating, so posts without media don't use up the page, and so an
    // empty page can't give away media the caller may not see: the same rules as
    // `canViewPostWith`, which still checks each post below.
    const result = await ctx.db
      .query("posts")
      .withIndex("by_author_and_created", (q) => q.eq("authorId", args.userId))
      .order("desc")
      .filter((q) =>
        q.and(
          q.or(q.eq(q.field("type"), "image"), q.eq(q.field("type"), "carousel"), q.eq(q.field("type"), "video")),
          q.or(q.eq(q.field("status"), "published"), isAuthor && q.eq(q.field("status"), "processing")),
          q.or(isAuthor, q.eq(q.field("visibility"), "public"), access.follows && q.eq(q.field("visibility"), "followers")),
          q.eq(q.field("repostOfId"), undefined),
          q.eq(q.field("deletedAt"), undefined),
        ),
      )
      // Only these: the caller's own read limits would let them step through what is filtered out.
      .paginate({ numItems, cursor, endCursor, maximumRowsRead: MEDIA_SCAN_MAX });
    const tiles = await Promise.all(
      result.page.map(async (post) => (canViewPostWith(access, viewerId, post) ? await toMediaTile(ctx, post, viewerId) : null)),
    );
    const page = tiles.filter((tile) => tile !== null);
    // A recommendation can reveal even a small scan of filtered rows. Only forward
    // mandatory splits. At the scan limit the cursor still reveals generic post activity
    // (text and hidden media alike), never which kinds of rows were skipped.
    return result.pageStatus === "SplitRequired" ? { ...result, page } : { page, isDone: result.isDone, continueCursor: result.continueCursor };
  },
});

/**
 * Plays a video post (playback is signed-only): who may see the post is checked again on
 * the server (`canViewPost`, signed out included), then its signed playback ID with
 * playback, thumbnail and storyboard tokens, lasting the video's length plus an hour
 * (capped at 12 hours, as replays). `NOT_FOUND` for a post the caller may not see, however
 * it is hidden; `VALIDATION` when it isn't a video or its video isn't ready, and "Private
 * playback isn't set up yet" without signing keys. Tokens are never stored or logged.
 */
export const getVideoPlayback = action({
  args: { postId: v.id("posts") },
  handler: async (ctx, args): Promise<PlaybackTokens> => {
    const { playbackId, expiresInSeconds } = await ctx.runQuery(internal.posts.video.videoPlaybackTarget, args);
    requireMuxSigning();
    const expiresAt = Date.now() + expiresInSeconds * 1000;
    const tokens = await ctx.runAction(internal.live.providers.mux.client.createPlaybackTokens, { playbackId, expiresInSeconds });
    return { playbackId, tokens, expiresAt };
  },
});

export const getVideoDownload = action({
  args: { postId: v.id("posts") },
  returns: vVideoDownload,
  handler: async (ctx, args): Promise<VideoDownload> => {
    const { playbackId, assetId, expiresInSeconds } = await ctx.runQuery(internal.posts.video.videoPlaybackTarget, args);
    if (assetId === null) return fail("VALIDATION", "This video isn't available to download.");
    return await ctx.runAction(internal.live.providers.mux.client.getVideoDownload, {
      playbackId, assetId, expiresInSeconds, title: "super-crush-video",
    });
  },
});
