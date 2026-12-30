import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const productionOutput = join(root, "dist-production");
const stagingFirebaseProjectId = "freshpic-01";
const publicKeys = [
  "PUBLIC_CONVEX_URL",
  "PUBLIC_FIREBASE_PROJECT_ID",
  "PUBLIC_FIREBASE_API_KEY",
  "PUBLIC_FIREBASE_APP_ID",
  "PUBLIC_FIREBASE_STORAGE_BUCKET",
  "PUBLIC_FIREBASE_MESSAGING_SENDER_ID",
];

function requireValue(config, key) {
  const value = config[key];
  if (!value) throw new Error(`Missing ${key} in the production environment file.`);
  return value;
}

function origin(config, key) {
  const raw = requireValue(config, key);
  const url = URL.parse(raw);
  if (url === null || url.protocol !== "https:" || raw.replace(/\/$/, "") !== url.origin ||
      url.port || isIP(url.hostname) || !url.hostname.includes(".") || /(?:^|\.)(?:localhost|local)$/.test(url.hostname)) {
    throw new Error(`${key} must be a canonical HTTPS origin without a port, path or credentials.`);
  }
  return url;
}

export function productionConfig(config, development = {}) {
  for (const key of Object.keys(config)) {
    if (![...publicKeys, "CONVEX_DEPLOYMENT", "PRODUCTION_ORIGIN", "PRODUCTION_R2_ORIGIN"].includes(key)) {
      throw new Error("Use only the public variables documented in .env.production.example.");
    }
  }
  const deployment = requireValue(config, "CONVEX_DEPLOYMENT").match(/^prod:([a-z0-9-]+)$/)?.[1];
  const convex = origin(config, "PUBLIC_CONVEX_URL");
  if (!deployment || convex.hostname !== `${deployment}.convex.cloud`) {
    throw new Error("The public Convex URL must match the named prod: deployment.");
  }
  if (deployment === "cool-cobra-150" || convex.origin === development.PUBLIC_CONVEX_URL ||
      deployment === development.CONVEX_DEPLOYMENT?.split(/[:\s]/)[1]) {
    throw new Error("Select a Convex deployment separate from staging and development.");
  }
  const firebase = requireValue(config, "PUBLIC_FIREBASE_PROJECT_ID");
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(firebase) ||
      firebase === stagingFirebaseProjectId || firebase === development.PUBLIC_FIREBASE_PROJECT_ID) {
    throw new Error("Select a Firebase project separate from staging and development.");
  }
  const firebaseApp = requireValue(config, "PUBLIC_FIREBASE_APP_ID");
  const sender = config.PUBLIC_FIREBASE_MESSAGING_SENDER_ID;
  if (!/^1:\d+:web:[\da-f]+$/i.test(firebaseApp) || (sender && firebaseApp.split(":")[1] !== sender)) {
    throw new Error("Use the Web App ID and sender ID from the same Firebase project.");
  }
  if (config.PUBLIC_FIREBASE_STORAGE_BUCKET && ![
    `${firebase}.appspot.com`, `${firebase}.firebasestorage.app`,
  ].includes(config.PUBLIC_FIREBASE_STORAGE_BUCKET)) {
    throw new Error("Use the storage bucket from the production Firebase project.");
  }
  if (!/^[\w-]{20,}$/.test(requireValue(config, "PUBLIC_FIREBASE_API_KEY"))) {
    throw new Error("Use the API key from the production Firebase web app.");
  }
  const app = origin(config, "PRODUCTION_ORIGIN");
  if (/(^|[.\-])(?:staging|preview)([.\-]|$)/i.test(app.hostname) || app.origin === development.PRODUCTION_ORIGIN) {
    throw new Error("Select a frontend origin separate from staging and development.");
  }
  const r2 = origin(config, "PRODUCTION_R2_ORIGIN");
  if (!/^[a-z0-9-]+\.[a-f\d]{32}\.r2\.cloudflarestorage\.com$/.test(r2.hostname)) {
    throw new Error("Use the virtual-hosted HTTPS origin for the production R2 bucket.");
  }
  return {
    publicValues: Object.fromEntries([
      ...publicKeys.filter((key) => config[key]).map((key) => [key, config[key]]),
      ["PUBLIC_CONVEX_URL", convex.origin],
      ["PUBLIC_SITE_ORIGIN", app.origin],
      ["PUBLIC_FIREBASE_AUTH_DOMAIN", app.hostname],
    ]),
    convexOrigin: convex.origin,
    convexSite: `https://${deployment}.convex.site`,
    firebaseOrigin: `https://${firebase}.firebaseapp.com`,
    r2Origin: r2.origin,
  };
}

export function productionHeaders({ convexOrigin, convexSite, firebaseOrigin, r2Origin }, themeScript) {
  const themeHash = createHash("sha256").update(themeScript).digest("base64");
  const source = {
    "default-src": "'self'",
    "base-uri": "'self'",
    "object-src": "'none'",
    "frame-ancestors": "'none'",
    "form-action": "'self'",
    "script-src": `'self' 'sha256-${themeHash}' https://apis.google.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/`,
    // Mux Player injects shadow styles and app components use inline styles.
    "style-src": "'self' 'unsafe-inline'",
    "connect-src": [
      "'self'", convexOrigin, convexOrigin.replace("https:", "wss:"), convexSite, firebaseOrigin,
      "https://identitytoolkit.googleapis.com", "https://securetoken.googleapis.com", "https://www.googleapis.com",
      "https://www.google.com/recaptcha/", "https://*.mux.com", "https://*.litix.io", "https://storage.googleapis.com", r2Origin,
    ].join(" "),
    "img-src": `'self' data: blob: ${convexOrigin} ${convexSite} ${r2Origin} https://image.mux.com https://*.litix.io`,
    "media-src": "'self' blob: https://*.mux.com",
    "font-src": "'self'",
    "frame-src": `'self' ${firebaseOrigin} https://accounts.google.com https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/`,
    "worker-src": "'self' blob:",
  };
  const csp = Object.entries(source).map(([directive, value]) => `${directive} ${value}`).join("; ");
  const line = `  Content-Security-Policy: ${csp}`;
  if (line.length > 2000) throw new Error("The production CSP exceeds Cloudflare's header-file line limit.");
  return `/*\n${line}\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n`;
}

// MUX_ERROR is a client-side Mux Player event name.
const secretMarkers = /\b(?:MUX_(?!ERROR\b)[A-Z_]+|FIREBASE_PRIVATE_KEY(?:_ID)?|FIREBASE_SERVICE_ACCOUNT(?:_KEY)?|R2_(?:ACCESS_KEY_ID|SECRET_ACCESS_KEY|TOKEN)|CONVEX_DEPLOY_KEY|IMAGE_URL_SECRET|STRIPE_(?:PREMIUM_)?(?:SECRET_KEY|WEBHOOK_SECRET)|VAPID_PRIVATE_KEY)\b|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/;

export function assertPublicBundle(directory, development = {}) {
  for (const file of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const path = join(file.parentPath, file.name);
    if (/\.map$|^\.env(?:\.|$)/.test(file.name)) throw new Error(`Unexpected private build artifact ${file.name}.`);
    if (!/\.(?:html|js|css|json|txt)$/.test(file.name)) continue;
    const contents = readFileSync(path, "utf8");
    if (secretMarkers.test(contents) || /SUPERCRUSH_API_TOKEN|API_(?:ACCESS_ENABLED|ISSUANCE_ENABLED|OWNER_ID)|sc1_[a-f0-9]{64}/.test(contents)) {
      throw new Error(`A server credential marker appeared in ${file.name}.`);
    }
    if (["cool-cobra-150.convex", `${stagingFirebaseProjectId}.firebaseapp.com`, development.PUBLIC_CONVEX_URL, development.PUBLIC_FIREBASE_PROJECT_ID]
      .filter(Boolean).some((value) => contents.includes(value))) {
      throw new Error(`A development provider identifier appeared in ${file.name}.`);
    }
  }
}

function readEnvironment(path) {
  return parseEnv(readFileSync(path, "utf8"));
}

function build() {
  const args = process.argv.slice(2);
  const deploy = args[0] === "--deploy";
  if (deploy) args.shift();
  const dryRun = args[0] === "--dry-run";
  if (dryRun) args.shift();
  const environmentFile = resolve(root, args[0] ?? ".env.production");
  if (!existsSync(environmentFile)) throw new Error("Create .env.production from .env.production.example first.");
  const development = Object.assign({}, ...[".env", ".env.local"].map((file) => {
    const path = join(root, file);
    return existsSync(path) ? readEnvironment(path) : {};
  }));
  const config = productionConfig(readEnvironment(environmentFile), development);
  const scratchRoot = join(root, ".wrangler");
  mkdirSync(scratchRoot, { recursive: true });
  const work = mkdtempSync(join(scratchRoot, "super-crush-production-"));
  try {
    const output = join(work, "assets");
    const result = spawnSync(join(root, "node_modules/.bin/rsbuild"), [
      "build", "--mode", "production", "--env-dir", work, "--dist-path", output,
    ], {
      cwd: root,
      env: { PATH: process.env.PATH, NODE_ENV: "production", ...config.publicValues },
      stdio: "inherit",
    });
    if (result.status !== 0) throw new Error("The production frontend build failed.");
    assertPublicBundle(output, development);
    const html = readFileSync(join(output, "index.html"), "utf8");
    const themeScript = html.match(/<script id="theme-init">([\s\S]*?)<\/script>/)?.[1];
    if (!themeScript) throw new Error("The production HTML is missing its inline theme script.");
    const headerPath = join(output, "_headers");
    writeFileSync(headerPath, productionHeaders(config, themeScript) + "\n" + readFileSync(headerPath, "utf8"));
    if (deploy || dryRun) {
      const worker = spawnSync(join(root, "node_modules/.bin/wrangler"), [
        "deploy", "--env", "production", "--assets", output,
        "--var", `FIREBASE_PROJECT_ID:${config.publicValues.PUBLIC_FIREBASE_PROJECT_ID}`,
        "--var", `PUBLIC_CONVEX_URL:${config.convexOrigin}`,
        ...(dryRun ? ["--dry-run"] : []),
      ], { cwd: root, stdio: "inherit" });
      if (worker.error) throw worker.error;
      if (worker.status !== 0) {
        throw new Error(dryRun ? "The production Worker dry run failed." : "The production Worker deployment failed.");
      }
    }
    rmSync(productionOutput, { recursive: true, force: true });
    renameSync(output, productionOutput);
    console.log("Production assets verified in dist-production/.");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    build();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Production build failed.");
    process.exitCode = 1;
  }
}
