// Local only. Pins come from the owner's private file, never command arguments
// or an API response. No default destination, fallback origin or write operations.
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

function loadSettings() {
  const fd = openSync(new URL("../.env.api-pilot", import.meta.url), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const file = fstatSync(fd);
    if (!file.isFile() || file.uid !== process.getuid() || (file.mode & 0o077) !== 0 || file.size > 4096) {
      throw Error("Private settings required.");
    }
    const settings = parseEnv(readFileSync(fd, "utf8"));
    return {
      pin: { origin: settings.SUPERCRUSH_API_ORIGIN, userId: settings.SUPERCRUSH_USER_ID },
      token: process.env.SUPERCRUSH_API_TOKEN ?? settings.SUPERCRUSH_API_TOKEN,
    };
  } finally {
    closeSync(fd);
  }
}

export async function checkIdentity(pin, token, send) {
  try {
    if (!/^https:\/\/[a-z0-9-]+\.convex\.site$/.test(pin.origin) ||
      typeof pin.userId !== "string" || !pin.userId.trim() || !/^sc1_[a-f0-9]{64}$/.test(token)) {
      throw Error();
    }
    const response = await send(pin.origin + "/api/v1/me", {
      method: "GET", headers: { Authorization: "Bearer " + token },
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000),
    });
    if (response.status !== 200 || response.redirected) throw Error();
    const profile = await response.json();
    if (Object.keys(profile).length !== 3 || profile.userId !== pin.userId ||
      typeof profile.username !== "string" || typeof profile.displayName !== "string") throw Error();
    return profile;
  } catch {
    throw Error("Identity check failed.");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw Error();
    const { pin, token } = loadSettings();
    await checkIdentity(pin, token, fetch);
    console.log("Account identity verified.");
  } catch {
    console.error("Identity check failed.");
    process.exitCode = 1;
  }
}
