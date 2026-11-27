// The workpool notification fan-out runs on: telling a creator's followers they went live.
// One-recipient notifications are written inline by `notify`, in the action's own
// mutation; only fan-out to an audience goes through here.
import { Workpool } from "@convex-dev/workpool";
import { components } from "../_generated/api";

export const notifyPool = new Workpool(components.notifyPool, { maxParallelism: 10 });
