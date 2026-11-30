import { type Infer, v } from "convex/values";

export const vAnalyticsDays = v.union(v.literal(7), v.literal(30));
export type AnalyticsDays = Infer<typeof vAnalyticsDays>;
export const vActivity = v.union(v.literal("chat"), v.literal("reactions"), v.literal("followers"));
export type Activity = Infer<typeof vActivity>;

const metricFields = {
  durationMs: v.number(),
  peakViewers: v.number(),
  chatMessages: v.number(),
  reactions: v.number(),
  newFollowers: v.number(),
};

export const vSessionSource = v.object({
  sessionId: v.id("live_stream_sessions"),
  title: v.string(),
  startedAt: v.union(v.number(), v.null()),
  endedAt: v.union(v.number(), v.null()),
  peakViewers: v.number(),
});
export type SessionSource = Infer<typeof vSessionSource>;

export const vSessionStats = v.object({
  sessionId: v.id("live_stream_sessions"),
  title: v.string(),
  startedAt: v.union(v.number(), v.null()),
  endedAt: v.union(v.number(), v.null()),
  ...metricFields,
});
export type SessionStats = Infer<typeof vSessionStats>;

export const vSessionsPage = v.object({ sessions: v.array(vSessionStats), cursor: v.union(v.string(), v.null()) });
export type SessionsPage = Infer<typeof vSessionsPage>;

export const vCreatorOverview = vSessionsPage.extend({
  asOf: v.number(),
  totals: v.object({ broadcasts: v.number(), ...metricFields }),
});
export type CreatorOverview = Infer<typeof vCreatorOverview>;
