// Which videos count as reels. Pure, so the composer can say beforehand whether a video
// will be one; the server decides from what Mux measured (reels/list.ts).

/** Up to 90 seconds. Processing can add a fraction of a second, so anything under 91 passes. */
export const REEL_SECONDS_LIMIT = 91;
/** Width / height: upright or square, with 1% of slack for a video a pixel or two off square. */
export const REEL_RATIO_MAX = 1.01;

/** Whether a video's length and shape make it a reel. One missing either is not. */
export function isReelVideo(video: { durationSeconds?: number | null; aspectRatio?: number | null }): boolean {
  const seconds = video.durationSeconds ?? 0;
  const ratio = video.aspectRatio ?? 0;
  return seconds > 0 && seconds < REEL_SECONDS_LIMIT && ratio > 0 && ratio <= REEL_RATIO_MAX;
}
