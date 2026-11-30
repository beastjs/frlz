import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, query } from "./_generated/server";
import { getCurrentUser } from "./lib/auth";
import { vLiveStatus, vPostStatus, vPostType, vReactionType, vVisibility } from "./lib/validators";
import { authorAccessCache, canViewPostWith, hiddenAuthors } from "./lib/visibility";
import { vReplayStatus } from "./live/schema";
import { normalizeHashtag } from "./posts/parse";
import { toPostView } from "./posts/view";
import { vProfileView } from "./profiles/types";

const vNullableNumber = v.union(v.number(), v.null());
const vNullableString = v.union(v.string(), v.null());

// Only originals have tag rows. Their cards never carry the recursive repost field.
const vTaggedPost = v.object({
  postId: v.id("posts"),
  type: vPostType,
  text: vNullableString,
  visibility: vVisibility,
  status: vPostStatus,
  createdAt: v.number(),
  editedAt: vNullableNumber,
  author: vProfileView,
  media: v.array(v.object({ assetId: v.id("media_assets"), url: vNullableString })),
  counts: v.object({ reactions: v.number(), comments: v.number(), reposts: v.number() }),
  viewerReaction: v.optional(vReactionType),
  bookmarked: v.boolean(),
  viewerReposted: v.boolean(),
  live: v.optional(v.union(v.null(), v.object({
    sessionId: v.id("live_stream_sessions"),
    title: v.string(),
    status: vLiveStatus,
    startedAt: vNullableNumber,
    endedAt: vNullableNumber,
    replayStatus: v.union(vReplayStatus, v.null()),
  }))),
  video: v.optional(v.union(v.null(), v.object({
    aspectRatio: vNullableNumber,
    durationSeconds: vNullableNumber,
  }))),
});

/** Published originals with this tag, newest first, filtered for the current viewer. */
export const posts = query({
  args: { tag: v.string(), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vTaggedPost),
  handler: async (ctx, args) => {
    const viewerId = (await getCurrentUser(ctx))?._id ?? null;
    const access = authorAccessCache(ctx, viewerId);
    const tag = normalizeHashtag(args.tag);
    const result = await ctx.db
      .query("post_hashtags")
      .withIndex("by_tag_and_created", (q) => q.eq("tag", tag))
      .order("desc")
      .paginate(args.paginationOpts);
    const cards = await Promise.all(result.page.map(async (row) => {
      const post = await ctx.db.get("posts", row.postId);
      if (post === null || post.status !== "published" || post.repostOfId !== undefined) return null;
      if (!canViewPostWith(await access(post.authorId), viewerId, post)) return null;
      return await toPostView(ctx, post, viewerId, access);
    }));
    return { ...result, page: cards.filter((card) => card !== null) };
  },
});

const DAY_MS = 24 * 60 * 60 * 1000;
const TRENDING_LINKS_MAX = 1000;
const TRENDING_LIMIT_MAX = 50;

export const advanceTrendingWindow = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const clock = await ctx.db.query("discovery_clock").withIndex("by_key", (q) => q.eq("key", "trending")).unique();
    const at = Date.now();
    if (clock === null) await ctx.db.insert("discovery_clock", { key: "trending", at });
    else await ctx.db.patch("discovery_clock", clock._id, { at });
    return null;
  },
});

/** Rank public posts by tag over the daily window, bounded by the newest tag links. */
export const trending = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(v.object({ tag: v.string(), postCount: v.number() })),
  handler: async (ctx, args) => {
    const limit = args.limit === undefined || !Number.isFinite(args.limit)
      ? 10
      : Math.max(0, Math.min(TRENDING_LIMIT_MAX, Math.floor(args.limit)));
    if (limit === 0) return [];
    const clock = await ctx.db.query("discovery_clock").withIndex("by_key", (q) => q.eq("key", "trending")).unique();
    if (clock === null) return [];
    const viewerId = (await getCurrentUser(ctx))?._id ?? null;
    const publicAccess = authorAccessCache(ctx, null);
    const hidden = hiddenAuthors(ctx, viewerId);
    const links = await ctx.db
      .query("post_hashtags")
      .withIndex("by_created", (q) => q.gt("createdAt", clock.at - DAY_MS))
      .order("desc")
      .take(TRENDING_LINKS_MAX);
    const tagsByPost = new Map<Id<"posts">, string[]>();
    for (const link of links) {
      const tags = tagsByPost.get(link.postId);
      if (tags === undefined) tagsByPost.set(link.postId, [link.tag]);
      else tags.push(link.tag);
    }

    const visibleTags = await Promise.all([...tagsByPost].map(async ([postId, tags]) => {
      const post = await ctx.db.get("posts", postId);
      if (post === null || post.visibility !== "public" || post.status !== "published") return [];
      const [access, isHidden] = await Promise.all([publicAccess(post.authorId), hidden(post.authorId)]);
      return !isHidden && canViewPostWith(access, null, post) ? tags : [];
    }));
    const counts = new Map<string, number>();
    for (const tags of visibleTags) {
      for (const tag of tags) counts.set(tag, 1 + (counts.get(tag) ?? 0));
    }
    return Array.from(counts, ([tag, postCount]) => ({ tag, postCount }))
      .sort((a, b) => b.postCount - a.postCount || a.tag.localeCompare(b.tag))
      .slice(0, limit);
  },
});
