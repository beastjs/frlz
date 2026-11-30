import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { internalMutation, query } from "./_generated/server";
import { getCurrentUser } from "./lib/auth";
import { authorAccessCache } from "./lib/visibility";
import { sessionAccess } from "./live/access";
import { replayCardOf } from "./live/viewer";
import schema from "./schema";

const DEFAULT_CATEGORIES = [
  ["gaming", "Gaming"],
  ["music", "Music"],
  ["art", "Art"],
  ["finance", "Finance"],
  ["fitness", "Fitness"],
  ["education", "Education"],
  ["tech", "Tech"],
  ["irl", "IRL"],
] as const;

export const seed = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    for (const [order, [slug, name]] of DEFAULT_CATEGORIES.entries()) {
      const existing = await ctx.db
        .query("categories")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique();
      if (existing === null) await ctx.db.insert("categories", { slug, name, order });
      else if (existing.name !== name || existing.order !== order) {
        await ctx.db.patch("categories", existing._id, { name, order });
      }
    }
    return null;
  },
});

export const list = query({
  args: {},
  returns: v.array(schema.doc("categories")),
  handler: (ctx) => ctx.db.query("categories").withIndex("by_order").take(DEFAULT_CATEGORIES.length),
});

const vReplayCard = v.object({
  sessionId: v.id("live_stream_sessions"),
  title: v.string(),
  startedAt: v.union(v.number(), v.null()),
  endedAt: v.union(v.number(), v.null()),
  thumbnailUrl: v.union(v.string(), v.null()),
});

/** Ready public recordings in the category, newest first, that the caller may watch. */
export const replays = query({
  args: { categoryId: v.id("categories"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vReplayCard),
  handler: async (ctx, args) => {
    const viewer = await getCurrentUser(ctx);
    const access = authorAccessCache(ctx, viewer?._id ?? null);
    const result = await ctx.db
      .query("live_stream_sessions")
      .withIndex("by_category_and_status_and_replay_and_visibility_and_ended", (q) =>
        q.eq("categoryId", args.categoryId).eq("status", "ended").eq("replayStatus", "ready").eq("visibility", "public"),
      )
      .order("desc")
      .paginate(args.paginationOpts);
    const cards = await Promise.all(result.page.map(async (session) => {
      if (session.startedAt === undefined || session.replaySignedPlaybackId === undefined) return null;
      const verdict = await sessionAccess(ctx, viewer, session, { access: await access(session.creatorId) });
      return verdict.kind === "granted" ? await replayCardOf(ctx, session) : null;
    }));
    return { ...result, page: cards.filter((card) => card !== null) };
  },
});
