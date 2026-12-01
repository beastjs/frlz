// Live reaction totals, on a Sharded Counter of their own: one key per broadcast per
// reaction type (`live:<sessionId>:<reaction>`). Only reactions.sendLive changes them.
//
// Reactions are hot (a busy broadcast takes many a second), so each key has 16 shards:
// concurrent taps rarely land on the same document. Reading a total reads all 16, so
// liveTotals reads 48 small documents. Every tap re-runs liveTotals for every viewer;
// The analytics timestamp log is kept separately from these reactive totals.
import { ShardedCounter } from "@convex-dev/sharded-counter";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { LiveReactionType } from "../lib/validators";
import { LIVE_REACTION_TYPES } from "./liveRules";

export type LiveReactionCounterKey = `live:${Id<"live_stream_sessions">}:${LiveReactionType}`;

export const liveReactionCounter = new ShardedCounter<LiveReactionCounterKey>(components.shardedCounter, { defaultShards: 16 });

export const liveReactionKey = (sessionId: Id<"live_stream_sessions">, reaction: LiveReactionType): LiveReactionCounterKey =>
  `live:${sessionId}:${reaction}`;

/** How many of each live reaction `sessionId` has had. */
export async function liveReactionTotals(ctx: QueryCtx, sessionId: Id<"live_stream_sessions">): Promise<Record<LiveReactionType, number>> {
  const counts = await Promise.all(LIVE_REACTION_TYPES.map((reaction) => liveReactionCounter.count(ctx, liveReactionKey(sessionId, reaction))));
  const totals = {} as Record<LiveReactionType, number>;
  LIVE_REACTION_TYPES.forEach((reaction, index) => {
    totals[reaction] = Math.max(0, counts[index]!);
  });
  return totals;
}

export async function countLiveReactions(ctx: QueryCtx, sessionId: Id<"live_stream_sessions">): Promise<number> {
  const { love, fire, clap } = await liveReactionTotals(ctx, sessionId);
  return love + fire + clap;
}
