// Recurring jobs.
import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Copies each on-air session's Presence count onto it as `viewerCount` (and raises
// `peakViewerCount`), writing only what changed (live/presence.ts).
crons.interval("snapshot viewer counts", { seconds: 10 }, internal.live.presence.snapshotViewerCounts, {});
crons.interval("advance trending hashtag window", { minutes: 1 }, internal.hashtags.advanceTrendingWindow, {});

export default crons;
