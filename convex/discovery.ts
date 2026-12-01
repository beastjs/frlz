import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { query } from "./_generated/server";
import { secondDegreeFollows } from "./discovery/affinity";
import { discoveryVisibility } from "./discovery/visibility";
import { getCurrentUser } from "./lib/auth";
import { authorAccessCache, isFollowing } from "./lib/visibility";
import { sessionAccess } from "./live/access";
import { isOnAir } from "./live/status";
import { vLiveCard } from "./live/types";
import { liveCardFor } from "./live/viewer";
import { type ProfileView, vProfileView } from "./profiles/types";
import { toProfileView } from "./profiles/view";

const MAX_LIMIT = 30;
const CREATOR_CANDIDATES = 120;

function discoveryLimit(input: number | undefined, fallback: number): number {
  return input === undefined || !Number.isFinite(input) ? fallback : Math.max(1, Math.min(MAX_LIMIT, Math.floor(input)));
}

/** Public creators known to the viewer's network, followed by popular accounts. */
export const recommendedCreators = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(vProfileView),
  handler: async (ctx, args): Promise<ProfileView[]> => {
    const limit = discoveryLimit(args.limit, 5);
    const viewerId = (await getCurrentUser(ctx))?._id ?? null;
    const visibility = discoveryVisibility(ctx, viewerId);
    const connected = await secondDegreeFollows(ctx, viewerId);
    const related = Array.from(connected).sort((a, b) => b[1] - a[1]).slice(0, CREATOR_CANDIDATES).map(([userId]) => userId);
    const known = new Set<Id<"users">>();
    const cards: ProfileView[] = [];

    async function add(candidates: Id<"users">[]) {
      // Fill only the still-empty places on each pass, preserving source order.
      let offset = 0;
      while (offset < candidates.length && cards.length < limit) {
        const batch = candidates.slice(offset, offset + limit - cards.length);
        offset += batch.length;
        const visible = await Promise.all(batch.map(async (userId) => {
          if (userId === viewerId || known.has(userId)) return null;
          known.add(userId);
          const [author, follows] = await Promise.all([
            visibility.author(userId),
            viewerId === null ? false : isFollowing(ctx, viewerId, userId),
          ]);
          return author === null || follows ? null : await toProfileView(ctx, author.profile, author.user, viewerId);
        }));
        cards.push(...visible.filter((card) => card !== null));
      }
    }

    await add(related);
    if (cards.length < limit) {
      const popular = await ctx.db.query("creator_scores").withIndex("by_followers").order("desc").take(CREATOR_CANDIDATES);
      await add(popular.map(({ userId }) => userId));
    }
    return cards;
  },
});

/** Trending public broadcasts by viewer count, filtered for the current viewer. */
export const trendingLive = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(vLiveCard),
  handler: async (ctx, args) => {
    const limit = discoveryLimit(args.limit, 6);
    const viewer = await getCurrentUser(ctx);
    const viewerId = viewer?._id ?? null;
    const access = authorAccessCache(ctx, viewerId);
    const visibility = discoveryVisibility(ctx, viewerId);
    const sessions = await ctx.db.query("live_stream_sessions")
      .withIndex("by_listed_and_viewers", (q) => q.eq("listed", true)).order("desc").take(limit + 20);
    const cards = await Promise.all(sessions.map(async (session) => {
      if (session.visibility !== "public" || !isOnAir(session.status) || await visibility.author(session.creatorId) === null) return null;
      const verdict = await sessionAccess(ctx, viewer, session, { access: await access(session.creatorId) });
      return await liveCardFor(ctx, viewer, session, verdict);
    }));
    return cards.filter((card) => card !== null).slice(0, limit);
  },
});
