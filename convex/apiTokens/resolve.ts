import { v } from "convex/values";
import { internalMutation } from "../_generated/server";
import { apiDelay } from "../lib/rateLimits";
import { profileForUser } from "../profiles/view";
import { accessFor, active } from "./policy";

const invalid = v.union(v.literal(400), v.literal(401), v.literal(413));
const limited = (retryAfter: number) => ({ status: 429 as const, retryAfter });

export const resolve = internalMutation({
  args: { request: v.union(v.object({ digest: v.string() }), v.object({ status: invalid })) },
  returns: v.union(
    v.object({ status: v.union(invalid, v.literal(403)) }),
    v.object({ status: v.literal(429), retryAfter: v.number() }),
    v.object({
      status: v.literal(200),
      profile: v.object({ userId: v.id("users"), username: v.string(), displayName: v.string() }),
    }),
  ),
  handler: async (ctx, { request }) => {
    const aggregate = await apiDelay(ctx, "apiRequests");
    if (aggregate !== null) return limited(aggregate);
    const deny = async (status: 400 | 401 | 403 | 413) => {
      const retry = await apiDelay(ctx, "apiInvalid");
      return retry === null ? { status } : limited(retry);
    };
    if ("status" in request) return deny(request.status);
    const token = await ctx.db.query("api_tokens").withIndex("by_digest", q => q.eq("digest", request.digest)).unique();
    if (!token || !active(token, Date.now())) return deny(401);
    const user = await ctx.db.get("users", token.ownerId);
    if (!user || user.status !== "active" || !accessFor(user._id).enabled) return deny(401);
    if (token.scope !== "profile:read") return deny(403);
    const profile = await profileForUser(ctx, user._id);
    if (!profile) return deny(401);
    const delay = await apiDelay(ctx, "apiTokenRead", token._id) ?? await apiDelay(ctx, "apiOwnerRead", user._id);
    if (delay !== null) return limited(delay);
    return {
      status: 200 as const,
      profile: { userId: user._id, username: profile.username, displayName: profile.displayName },
    };
  },
});
