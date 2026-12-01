import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { canViewPostWith, hiddenAuthors, type AuthorAccess } from "../lib/visibility";
import { extractHashtags } from "../posts/parse";
import { REACTION_WINDOW_MS } from "./score";

const FOLLOWED_ACCOUNTS = 24;
const FOLLOWS_PER_ACCOUNT = 40;
const RECENT_REACTIONS = 30;

/** Counts how many of the viewer's recent follows link to each second-degree account. */
export async function secondDegreeFollows(ctx: QueryCtx, viewerId: Id<"users"> | null) {
  const candidates = new Map<Id<"users">, number>();
  if (viewerId === null) return candidates;
  const hidden = hiddenAuthors(ctx, viewerId);
  const firstHop = await ctx.db.query("follows")
    .withIndex("by_follower", (q) => q.eq("followerId", viewerId)).order("desc").take(FOLLOWED_ACCOUNTS);
  const secondHops = await Promise.all(firstHop.map(async ({ followingId }) => {
    const [user, isHidden] = await Promise.all([ctx.db.get("users", followingId), hidden(followingId)]);
    if (user?.status !== "active" || isHidden) return [];
    return await ctx.db.query("follows")
      .withIndex("by_follower", (q) => q.eq("followerId", followingId)).order("desc").take(FOLLOWS_PER_ACCOUNT);
  }));
  for (const hop of secondHops) {
    for (const { followingId } of hop) {
      if (followingId !== viewerId) candidates.set(followingId, 1 + (candidates.get(followingId) ?? 0));
    }
  }
  return candidates;
}

/** Topics from recent reactions to posts the viewer can still see. */
export async function recentTopics(
  ctx: QueryCtx,
  viewerId: Id<"users"> | null,
  at: number | undefined,
  access: (authorId: Id<"users">) => Promise<AuthorAccess>,
  hidden: (authorId: Id<"users">) => Promise<boolean>,
): Promise<Set<string>> {
  if (viewerId === null || at === undefined) return new Set();
  const reactions = await ctx.db.query("reactions").withIndex("by_user_and_created", (q) =>
    q.eq("userId", viewerId).gte("createdAt", at - REACTION_WINDOW_MS)).order("desc").take(RECENT_REACTIONS);
  const topics = await Promise.all(reactions.map(async ({ postId }) => {
    const post = await ctx.db.get("posts", postId);
    if (post === null || post.status !== "published") return [];
    const [authorAccess, isHidden] = await Promise.all([access(post.authorId), hidden(post.authorId)]);
    return !isHidden && canViewPostWith(authorAccess, viewerId, post) ? extractHashtags(post.text ?? "") : [];
  }));
  return new Set(topics.flat());
}
