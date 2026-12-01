import type { AuthConfig } from "convex/server";

// Firebase ID tokens are OIDC JWTs: issuer https://securetoken.google.com/<project>,
// audience <project>. Each Convex deployment sets its own FIREBASE_PROJECT_ID
// (`bunx convex env set FIREBASE_PROJECT_ID <project>`), so production never accepts
// tokens from the dev Firebase project.
const projectId = process.env.FIREBASE_PROJECT_ID;
if (!projectId) {
  throw new Error("FIREBASE_PROJECT_ID is not set on this Convex deployment.");
}

export default {
  providers: [
    {
      domain: `https://securetoken.google.com/${projectId}`,
      applicationID: projectId,
    },
  ],
} satisfies AuthConfig;
