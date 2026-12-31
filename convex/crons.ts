// Recurring jobs.
import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
crons.interval("expire API token metadata", { hours: 1 }, internal.apiTokens.cleanup.sweep, {});

// Copies each on-air session's Presence count onto it as `viewerCount` (and raises
// `peakViewerCount`), writing only what changed (live/presence.ts).
crons.interval("snapshot viewer counts", { seconds: 10 }, internal.live.presence.snapshotViewerCounts, {});
crons.interval("advance trending hashtag window", { minutes: 1 }, internal.hashtags.advanceTrendingWindow, {});
crons.interval("refresh discovery post scores", { minutes: 5 }, internal.discovery.scores.refreshPosts, {});
crons.interval("refresh discovery creator scores", { minutes: 5 }, internal.discovery.scores.refreshCreators, {});
crons.interval("refresh news headlines", { hours: 3 }, internal.news.refresh.refresh, {});
crons.interval("refresh featured news", { hours: 3 }, internal.news.refresh.refreshFeatured, {});

export default crons;
