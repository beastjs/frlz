import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { discoveryVisibility } from "../discovery/visibility";
import { authorAccessCache } from "../lib/visibility";
import { sessionAccess } from "../live/access";
import { liveCardFor } from "../live/viewer";
import { normalizeHashtag } from "../posts/parse";
import { toPostView } from "../posts/view";

export const vHashtagResult = v.object({ tag: v.string() });

const MATCH_SLACK = 10;
const TAG_SLACK = 20;
const POSTS_PER_TAG = 20;

/** Shared lookups keep post, live and tag results on the same public visibility rules. */
export function searchContent(ctx: QueryCtx, viewer: Doc<"users"> | null) {
  const viewerId = viewer?._id ?? null;
  const viewerAccess = authorAccessCache(ctx, viewerId);
  const visibility = discoveryVisibility(ctx, viewerId);

  async function posts(terms: string, limit: number) {
    const matches = await ctx.db.query("posts")
      .withSearchIndex("search_text", (q) => q.search("text", terms).eq("visibility", "public").eq("status", "published"))
      .take(limit + MATCH_SLACK);
    const visible = await Promise.all(matches.map(visibility.post));
    return (await Promise.all(matches.filter((_, index) => visible[index]).slice(0, limit)
      .map((post) => toPostView(ctx, post, viewerId, viewerAccess))))
      .filter((card) => card !== null);
  }

  async function live(terms: string, limit: number) {
    const matches = await ctx.db.query("live_stream_sessions")
      .withSearchIndex("search_title", (q) => q.search("title", terms).eq("status", "live").eq("visibility", "public"))
      .take(limit + MATCH_SLACK);
    const cards = await Promise.all(matches.map(async (session) => {
      if (await visibility.author(session.creatorId) === null) return null;
      const verdict = await sessionAccess(ctx, viewer, session, { access: await viewerAccess(session.creatorId) });
      return await liveCardFor(ctx, viewer, session, verdict);
    }));
    return cards.filter((card) => card !== null).slice(0, limit);
  }

  async function hashtags(terms: string, limit: number) {
    const prefix = normalizeHashtag(terms);
    if (prefix === "" || prefix.includes(" ")) return [];
    const candidates = await ctx.db.query("hashtags")
      .withIndex("by_tag", (q) => q.gte("tag", prefix))
      .take(limit + TAG_SLACK);
    const visible = await Promise.all(candidates.filter(({ tag }) => tag.startsWith(prefix)).map(async ({ tag }) => {
      const links = await ctx.db.query("post_hashtags")
        .withIndex("by_tag_and_created", (q) => q.eq("tag", tag)).order("desc").take(POSTS_PER_TAG);
      for (const { postId } of links) {
        const post = await ctx.db.get("posts", postId);
        if (post !== null && await visibility.post(post)) return { tag };
      }
      return null;
    }));
    return visible.filter((tag) => tag !== null).slice(0, limit);
  }

  return { posts, live, hashtags };
}
