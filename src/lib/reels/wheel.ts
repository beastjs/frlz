// A few notches of a mouse wheel cover too little of a tall reel, and the browser would
// settle back on the same one. When the wheel rests, this says whether to move on.

/** Less than this is a nudge. */
const MIN_PX = 40

/** `turn`: the reel in view when the wheel started, and how far it has gone since, down being positive. */
export function wheelMove(turn: { from: number; distance: number }, activeIndex: number): 1 | -1 | null {
  if (turn.from !== activeIndex || Math.abs(turn.distance) < MIN_PX) return null
  return turn.distance > 0 ? 1 : -1
}
