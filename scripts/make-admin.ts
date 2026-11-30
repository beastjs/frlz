import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { validateUsername } from "../convex/profiles/username";

const [username, ...extra] = process.argv.slice(2);
if (username === "--help" || username === "-h") {
  console.log("Usage: bun scripts/make-admin.ts <username>");
  process.exit(0);
}
if (username === undefined || extra.length > 0 || validateUsername(username) !== null) {
  console.error("Usage: bun scripts/make-admin.ts <username>");
  process.exit(1);
}

const cwd = fileURLToPath(new URL("../", import.meta.url));
const envLocal = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
const deployment = envLocal.match(/^CONVEX_DEPLOYMENT=dev:([a-z\d-]+)(?:[ \t]*(?:#[^\r\n]*)?)?\r?$/m)?.[1];
if (deployment === undefined || process.env.CONVEX_DEPLOY_KEY || process.env.CONVEX_SELF_HOSTED_URL) {
  console.error("A Convex development deployment in .env.local is required.");
  process.exit(1);
}
console.log(`Bootstrapping @${username} on Convex dev deployment ${deployment}.`);
const child = Bun.spawn([
  fileURLToPath(new URL("../node_modules/.bin/convex", import.meta.url)),
  "run", "--deployment", deployment, "admin:bootstrap", JSON.stringify({ username }),
], { cwd, stdout: "inherit", stderr: "inherit" });
process.exitCode = await child.exited;
