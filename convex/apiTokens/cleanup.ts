import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { resetTokenLimit } from "../lib/rateLimits";
import { RETENTION, ROW_CAP } from "./policy";

export async function revokeToken(ctx: MutationCtx, token: Doc<"api_tokens">) {
  if (token.revokedAt !== undefined) return;
  const now = Date.now();
  await ctx.db.patch("api_tokens", token._id, {
    revokedAt: now, cleanupAt: Math.min(token.cleanupAt, now + RETENTION),
  });
}

export async function revokeAll(ctx: MutationCtx, ownerId: Id<"users">) {
  // Issuance enforces the hard row cap, including expired and revoked grants.
  const rows = await ctx.db.query("api_tokens").withIndex("by_ownerId", q => q.eq("ownerId", ownerId)).take(ROW_CAP);
  for (const row of rows) await revokeToken(ctx, row);
}

export async function removeToken(ctx: MutationCtx, id: Id<"api_tokens">) {
  await resetTokenLimit(ctx, id);
  await ctx.db.delete("api_tokens", id);
}

export const sweep = internalMutation({
  args: {},
  returns: v.number(),
  handler: async ctx => {
    const now = Date.now();
    const rows = await ctx.db.query("api_tokens").withIndex("by_cleanupAt", q => q.lte("cleanupAt", now)).take(20);
    for (const row of rows) await removeToken(ctx, row._id);
    return rows.length;
  },
});
