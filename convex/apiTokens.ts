import { v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalMutation, mutation, query, type QueryCtx } from "./_generated/server";
import { removeToken, revokeToken } from "./apiTokens/cleanup";
import { accessFor, active, configured, DAY, hex, recentGoogleRequest, RETENTION, ROW_CAP, tokenDigest } from "./apiTokens/policy";
import { tokenMetadata } from "./apiTokens/schema";
import { requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { enforceRateLimit } from "./lib/rateLimits";
import { profileForUser } from "./profiles/view";

async function owner(ctx: QueryCtx) {
  const user = await requireUser(ctx);
  if (!(await profileForUser(ctx, user._id))) return fail("FORBIDDEN");
  return user._id;
}

const input = { name: v.string(), days: v.number() };

export const issue = action({
  args: input,
  returns: v.string(),
  handler: async (ctx, args): Promise<string> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return fail("UNAUTHENTICATED");
    if (!configured() || !(await recentGoogleRequest(ctx.meta, identity))) return fail("FORBIDDEN");
    const secret = "sc1_" + hex(crypto.getRandomValues(new Uint8Array(32)));
    await ctx.runMutation(internal.apiTokens.store, { ...args, digest: await tokenDigest(secret) });
    return secret;
  },
});

// Re-read every permission and the owner's bounded set of grants in the insert transaction.
export const store = internalMutation({
  args: { ...input, digest: v.string() },
  returns: v.null(),
  handler: async (ctx, { name, days, digest }) => {
    const ownerId = await owner(ctx);
    const identity = await ctx.auth.getUserIdentity();
    if (!identity || !accessFor(ownerId).issue || !(await recentGoogleRequest(ctx.meta, identity))) return fail("FORBIDDEN");
    const label = name.trim();
    if (!Number.isInteger(days) || days < 1 || days > 7 || !label
      || label.length > 96 || [...label].length > 48 || /\p{Cc}/u.test(name)) return fail("VALIDATION");

    const now = Date.now();
    const rows = await ctx.db.query("api_tokens").withIndex("by_ownerId", q => q.eq("ownerId", ownerId)).take(ROW_CAP + 1);
    if (rows.length > ROW_CAP || rows.some(row => active(row, now))) return fail("VALIDATION", "Revoke the active token first.");
    await enforceRateLimit(ctx, "apiIssue", ownerId);
    if (rows.length === ROW_CAP) await removeToken(ctx, rows[0]!._id);
    const expiresAt = now + days * DAY;
    await ctx.db.insert("api_tokens", {
      ownerId, digest, name: label, scope: "profile:read", fingerprint: digest.slice(0, 10),
      createdAt: now, expiresAt, cleanupAt: expiresAt + RETENTION,
    });
    return null;
  },
});

export const list = query({
  args: { requestId: v.optional(v.number()) },
  returns: v.object({
    enabled: v.boolean(), issue: v.boolean(),
    tokens: v.array(v.object({ id: v.id("api_tokens"), ...tokenMetadata })),
  }),
  handler: async (ctx) => {
    const ownerId = await owner(ctx);
    const rows = await ctx.db.query("api_tokens").withIndex("by_ownerId", q => q.eq("ownerId", ownerId))
      .order("desc").take(ROW_CAP);
    return {
      ...accessFor(ownerId),
      tokens: rows.map(({ _id, name, fingerprint, scope, createdAt, expiresAt, revokedAt }) =>
        ({ id: _id, name, fingerprint, scope, createdAt, expiresAt, revokedAt })),
    };
  },
});

export const revoke = mutation({
  args: { id: v.id("api_tokens") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const ownerId = await owner(ctx);
    const row = await ctx.db.get("api_tokens", id);
    if (!row || row.ownerId !== ownerId) return fail("NOT_FOUND");
    await revokeToken(ctx, row);
    return null;
  },
});
