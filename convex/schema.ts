import { defineSchema } from "convex/server";
import { mediaTables } from "./media/schema";
import { profilesTables } from "./profiles/schema";
import { usersTables } from "./users/schema";

// Each domain folder exports a `<domain>Tables` object; spread it in here.
export default defineSchema({
  ...usersTables,
  ...profilesTables,
  ...mediaTables,
});
