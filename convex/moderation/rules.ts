// Live moderation rules (Task 19), pure: shared by the Convex functions and the UI
// (src/lib/live/moderation.ts), so the menu shows exactly what the server allows.

/** The timeouts a creator or moderator can give, in seconds (1, 5 and 10 minutes). */
export const TIMEOUT_SECONDS = [60, 300, 600] as const;
export type TimeoutSeconds = (typeof TIMEOUT_SECONDS)[number];

/** Slow mode's settings, in seconds; 0 is off. */
export const SLOW_MODE_SECONDS = [0, 5, 10, 30, 60] as const;
export type SlowModeSeconds = (typeof SLOW_MODE_SECONDS)[number];

/** How many moderators a channel may have. */
export const MODERATORS_MAX = 50;

/** A moderation reason's length, in characters (emergencyEnd needs one; bans may have one). */
export const REASON_MAX = 500;

export function isTimeoutSeconds(seconds: number): seconds is TimeoutSeconds {
  return (TIMEOUT_SECONDS as readonly number[]).includes(seconds);
}

export function isSlowModeSeconds(seconds: number): seconds is SlowModeSeconds {
  return (SLOW_MODE_SECONDS as readonly number[]).includes(seconds);
}

/**
 * Who is acting in a channel: its creator, one of its moderators, or an admin (who acts
 * everywhere).
 */
export type ChannelActor = "creator" | "moderator" | "admin";

/** What the rules need to know about the person an action targets. */
export type ModerationTarget = {
  /** The target is the one acting. */
  isSelf: boolean;
  /** The target is the channel's creator. */
  isCreator: boolean;
  /** The target is an admin. */
  isAdmin: boolean;
  /** The target is one of the channel's moderators. */
  isModerator: boolean;
};

/**
 * Whether `actor` may remove, time out, ban or unban `target` in a channel. Nobody
 * targets themselves, the creator or an admin; a moderator can't act on another
 * moderator (the creator and admins can).
 */
export function canTarget(actor: ChannelActor, target: ModerationTarget): boolean {
  if (target.isSelf || target.isCreator || target.isAdmin) return false;
  return !(actor === "moderator" && target.isModerator);
}

/** Why `canTarget` refused, as the server says it. */
export function targetProblem(actor: ChannelActor, target: ModerationTarget): string | null {
  if (target.isSelf) return "You can't moderate yourself.";
  if (target.isCreator) return "You can't moderate the creator.";
  if (target.isAdmin) return "You can't moderate an admin.";
  if (actor === "moderator" && target.isModerator) return "Only the creator can moderate a moderator.";
  return null;
}

/** A trimmed reason, or a problem with it: empty is allowed only when `required` is false. */
export function reasonProblem(reason: string, required: boolean): string | null {
  const length = [...reason].length;
  if (length === 0) return required ? "Give a reason." : null;
  if (length > REASON_MAX) return `Reasons can be up to ${REASON_MAX} characters.`;
  return null;
}
