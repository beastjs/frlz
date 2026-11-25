import { defineSchema } from "convex/server";
import { feedTables } from "./feed/schema";
import { graphTables } from "./graph/schema";
import { mediaTables } from "./media/schema";
import { postsTables } from "./posts/schema";
import { profilesTables } from "./profiles/schema";
import { usersTables } from "./users/schema";

// Each domain folder exports a `<domain>Tables` object; spread it in here.
export default defineSchema({
  ...usersTables,
  ...profilesTables,
  ...mediaTables,
  ...graphTables,
  ...postsTables,
  ...feedTables,
});
