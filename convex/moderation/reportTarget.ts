import type { Doc, TableNames } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { requireVisibleComment } from "../comments/view";
import { fail } from "../lib/errors";
import { canViewPost, hiddenAuthors, isBlockedEither } from "../lib/visibility";
import { sessionAccess } from "../live/access";
import { profileForUser } from "../profiles/view";
import type { ModerationTargetType } from "./types";

async function load<Table extends TableNames>(ctx: QueryCtx, table: Table, input: string) {
  const id = ctx.db.normalizeId(table, input);
  return id === null ? null : await ctx.db.get(table, id);
}

export async function reportTarget(ctx: QueryCtx, type: ModerationTargetType, id: string) {
  switch (type) {
    case "user": {
      const row = await load(ctx, "users", id);
      return row === null ? null : { type, row, userId: row._id };
    }
    case "post": {
      const row = await load(ctx, "posts", id);
      return row === null ? null : { type, row, userId: row.authorId };
    }
    case "comment": {
      const row = await load(ctx, "comments", id);
      return row === null ? null : { type, row, userId: row.authorId };
    }
    case "live_session": {
      const row = await load(ctx, "live_stream_sessions", id);
      return row === null ? null : { type, row, userId: row.creatorId };
    }
    case "chat_message": {
      const row = await load(ctx, "live_stream_chat_messages", id);
      return row === null ? null : { type, row, userId: row.userId };
    }
  }
}

export async function requireReportable(ctx: QueryCtx, reporter: Doc<"users">, type: ModerationTargetType, id: string) {
  const target = await reportTarget(ctx, type, id);
  if (target === null) return fail("NOT_FOUND");
  if (reporter._id === target.userId) return fail("VALIDATION", "You can only report someone else's account or content.");
  switch (target.type) {
    case "user":
      if (target.row.status === "deleted" || await profileForUser(ctx, target.userId) === null
        || await isBlockedEither(ctx, reporter._id, target.userId)) return fail("NOT_FOUND");
      break;
    case "post":
      if (target.row.status !== "published" || !(await canViewPost(ctx, reporter._id, target.row))) return fail("NOT_FOUND");
      break;
    case "comment":
      await requireVisibleComment(ctx, reporter._id, target.row._id);
      if (await hiddenAuthors(ctx, reporter._id)(target.userId)) return fail("NOT_FOUND");
      break;
    case "live_session":
      if (target.row.moderationDisposition !== undefined || (await sessionAccess(ctx, reporter, target.row)).kind !== "granted") return fail("NOT_FOUND");
      break;
    case "chat_message": {
      const [session, author] = await Promise.all([
        ctx.db.get("live_stream_sessions", target.row.sessionId),
        ctx.db.get("users", target.userId),
      ]);
      if (target.row.deletedAt !== undefined || author?.status !== "active" || session === null
        || session.moderationDisposition !== undefined || (await sessionAccess(ctx, reporter, session)).kind !== "granted"
        || await hiddenAuthors(ctx, reporter._id)(target.userId)) return fail("NOT_FOUND");
      break;
    }
  }
  return target.row._id;
}
