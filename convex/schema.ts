import { defineSchema } from "convex/server";
import { apiTokenTables } from "./apiTokens/schema";
import { bookmarksTables } from "./bookmarks/schema";
import { chatTables } from "./chat/schema";
import { commentsTables } from "./comments/schema";
import { discoveryTables } from "./discovery/schema";
import { feedTables } from "./feed/schema";
import { graphTables } from "./graph/schema";
import { infraTables } from "./infra/schema";
import { liveTables } from "./live/schema";
import { mediaTables } from "./media/schema";
import { messagesTables } from "./messages/schema";
import { membershipTables } from "./memberships/schema";
import { moderationTables } from "./moderation/schema";
import { notificationsTables } from "./notifications/schema";
import { postsTables } from "./posts/schema";
import { premiumTables } from "./premium/schema";
import { profilesTables } from "./profiles/schema";
import { reactionsTables } from "./reactions/schema";
import { reelsTables } from "./reels/schema";
import { usersTables } from "./users/schema";

// Each domain folder exports a `<domain>Tables` object; spread it in here.
export default defineSchema({
  ...usersTables,
  ...apiTokenTables,
  ...profilesTables,
  ...mediaTables,
  ...membershipTables,
  ...premiumTables,
  ...graphTables,
  ...postsTables,
  ...feedTables,
  ...reactionsTables,
  ...reelsTables,
  ...bookmarksTables,
  ...commentsTables,
  ...discoveryTables,
  ...liveTables,
  ...chatTables,
  ...messagesTables,
  ...moderationTables,
  ...notificationsTables,
  ...infraTables,
});
