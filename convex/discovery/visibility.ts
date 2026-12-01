import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { hiddenAuthors } from "../lib/visibility";
import { profileForUser } from "../profiles/view";

export function isPublicOriginal(post: Doc<"posts">): boolean {
  return post.visibility === "public" && post.status === "published" && post.deletedAt === undefined && post.repostOfId === undefined;
}

/** One viewer's public discovery filters, with one account/profile lookup per author. */
export function discoveryVisibility(ctx: QueryCtx, viewerId: Id<"users"> | null) {
  const hidden = hiddenAuthors(ctx, viewerId);
  const authors = new Map<Id<"users">, Promise<{ user: Doc<"users">; profile: Doc<"profiles"> } | null>>();

  function author(userId: Id<"users">) {
    let result = authors.get(userId);
    if (result === undefined) {
      result = Promise.all([ctx.db.get("users", userId), profileForUser(ctx, userId), hidden(userId)])
        .then(([user, profile, isHidden]) =>
          user?.status === "active" && profile !== null && !profile.isPrivate && !isHidden ? { user, profile } : null);
      authors.set(userId, result);
    }
    return result;
  }

  async function post(row: Doc<"posts">): Promise<boolean> {
    return isPublicOriginal(row) && (await author(row.authorId)) !== null;
  }

  return { author, post, hidden };
}
