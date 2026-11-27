// What the moderation queries return (Task 19).
import type { Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { ProfileView } from "../profiles/types";
import type { vModerationAction, vModerationDetail, vModerationTargetType } from "./schema";

export type ModerationAction = Infer<typeof vModerationAction>;
export type ModerationDetail = Infer<typeof vModerationDetail>;
export type ModerationTargetType = Infer<typeof vModerationTargetType>;

/** moderation.listModerators: one of a channel's moderators. */
export type ModeratorEntry = {
  profile: ProfileView;
  addedAt: number;
};

/** moderation.listBans: someone banned from a channel. */
export type BanEntry = {
  banId: Id<"live_stream_bans">;
  profile: ProfileView;
  reason: string | null;
  bannedAt: number;
};

/**
 * Someone in a log line: null username for a deleted account. `{ staff: true }` is an
 * admin, never named to anyone but an admin.
 */
export type LogPerson = { userId: Id<"users">; username: string | null } | { staff: true };

/** moderation.listLog: one moderation action in a channel. */
export type LogEntry = {
  logId: Id<"moderation_logs">;
  action: ModerationAction;
  moderator: LogPerson;
  target: LogPerson | null;
  targetType: ModerationTargetType | null;
  detail: ModerationDetail | null;
  reason: string | null;
  createdAt: number;
};
