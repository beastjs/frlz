export const REPORT_REASONS = ["spam", "harassment", "nudity", "violence", "other"] as const;
export const REPORT_STATUSES = ["open", "actioned", "dismissed"] as const;
export const REPORT_ACTIONS = ["dismiss", "hide", "remove", "suspend_user"] as const;
export const REPORT_DETAILS_MAX = 1000;

export type ReportReason = (typeof REPORT_REASONS)[number];
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export type ReportAction = (typeof REPORT_ACTIONS)[number];
