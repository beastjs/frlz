import { v } from "convex/values";
import { internal } from "./_generated/api";
import { action, type ActionCtx } from "./_generated/server";
import {
  type Activity, type AnalyticsDays, type CreatorOverview, type SessionSource, type SessionsPage, type SessionStats,
  vAnalyticsDays, vCreatorOverview, vSessionsPage, vSessionStats,
} from "./analytics/model";
import { fail } from "./lib/errors";

const DAY_MS = 86_400_000;
const SESSION_PAGE_SIZE = 10;
const ACTIVITY_PAGE_SIZE = 1024;

async function countActivity(
  ctx: ActionCtx, sessionId: SessionSource["sessionId"], kind: Activity, start: number, end: number,
): Promise<number> {
  let cursor: string | null = null;
  let count = 0;
  do {
    const page: { count: number; cursor: string | null } = await ctx.runQuery(internal.analytics.reads.activityPage, {
      sessionId, kind, start, end,
      paginationOpts: { cursor, numItems: ACTIVITY_PAGE_SIZE, maximumRowsRead: ACTIVITY_PAGE_SIZE },
    });
    count += page.count;
    cursor = page.cursor;
  } while (cursor !== null);
  return count;
}

async function statsOf(ctx: ActionCtx, source: SessionSource, asOf: number): Promise<SessionStats> {
  const { sessionId, title, startedAt, endedAt, peakViewers } = source;
  const end = Math.min(endedAt ?? asOf, asOf);
  const durationMs = startedAt === null ? 0 : Math.max(0, end - startedAt);
  const [chatMessages, reactions, newFollowers] = startedAt === null || durationMs === 0 ? [0, 0, 0] : await Promise.all([
    countActivity(ctx, sessionId, "chat", startedAt, end),
    countActivity(ctx, sessionId, "reactions", startedAt, end),
    countActivity(ctx, sessionId, "followers", startedAt, end),
  ]);
  return { sessionId, title, startedAt, endedAt, durationMs, peakViewers, chatMessages, reactions, newFollowers };
}

async function sessionPage(ctx: ActionCtx, days: AnalyticsDays, asOf: number, cursor: string | null): Promise<SessionsPage> {
  const page = await ctx.runQuery(internal.analytics.reads.completedSessions, {
    since: asOf - days * DAY_MS, until: asOf, paginationOpts: { cursor, numItems: SESSION_PAGE_SIZE },
  });
  return { sessions: await Promise.all(page.sessions.map((session) => statsOf(ctx, session, asOf))), cursor: page.cursor };
}

export const sessionStats = action({
  args: { sessionId: v.id("live_stream_sessions") },
  returns: vSessionStats,
  handler: async (ctx, { sessionId }): Promise<SessionStats> => {
    const session = await ctx.runQuery(internal.analytics.reads.ownSession, { sessionId });
    return await statsOf(ctx, session, Date.now());
  },
});

/** The first table page and period totals. Each scan uses bounded indexed reads. */
export const creatorOverview = action({
  args: { days: vAnalyticsDays },
  returns: vCreatorOverview,
  handler: async (ctx, { days }): Promise<CreatorOverview> => {
    const asOf = Date.now();
    const totals: CreatorOverview["totals"] = {
      broadcasts: 0, durationMs: 0, peakViewers: 0, chatMessages: 0, reactions: 0, newFollowers: 0,
    };
    const first = await sessionPage(ctx, days, asOf, null);
    let page = first;
    for (;;) {
      for (const session of page.sessions) {
        totals.broadcasts += 1;
        totals.durationMs += session.durationMs;
        totals.peakViewers = Math.max(totals.peakViewers, session.peakViewers);
        totals.chatMessages += session.chatMessages;
        totals.reactions += session.reactions;
        totals.newFollowers += session.newFollowers;
      }
      if (page.cursor === null) break;
      page = await sessionPage(ctx, days, asOf, page.cursor);
    }
    return { ...first, asOf, totals };
  },
});

export const creatorSessions = action({
  args: { days: vAnalyticsDays, asOf: v.number(), cursor: v.string() },
  returns: vSessionsPage,
  handler: async (ctx, { days, asOf, cursor }): Promise<SessionsPage> => {
    const now = Date.now();
    if (!Number.isFinite(asOf) || asOf > now) return fail("VALIDATION");
    return await sessionPage(ctx, days, asOf, cursor);
  },
});
