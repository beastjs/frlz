// The one way to change an account's status. `profiles.active` mirrors it so people
// search can leave non-active accounts out inside the search index; anything that
// suspends, reinstates or deletes an account (admin tools, account deletion) calls this
// instead of patching `users.status` itself.
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { profileForUser } from "../profiles/view";
import { revokeAll } from "../apiTokens/cleanup";

export async function setUserStatus(ctx: MutationCtx, userId: Id<"users">, status: Doc<"users">["status"]): Promise<void> {
  await ctx.db.patch("users", userId, { status });
  if (status !== "active") await revokeAll(ctx, userId);
  const profile = await profileForUser(ctx, userId);
  if (profile !== null) await ctx.db.patch("profiles", profile._id, { active: status === "active" });
}
