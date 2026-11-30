import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { ConvexClient, ConvexHttpClient } from "convex/browser";
import { cert, deleteApp as deleteAdminApp, initializeApp as initializeAdmin } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, signInWithCustomToken } from "firebase/auth";
import { api } from "../../convex/_generated/api.js";
import type { Id } from "../../convex/_generated/dataModel.ts";

const { values } = parseArgs({
  options: {
    session: { type: "string" },
    viewers: { type: "string", default: "1000" },
    connections: { type: "string" },
    rate: { type: "string", default: "20" },
    seconds: { type: "string", default: "30" },
    help: { type: "boolean" },
  },
});
if (values.help) {
  console.log("node --env-file=.env --env-file=.env.local scripts/load/live-chat.ts --session ID [--viewers 1000] [--connections 40] [--rate 20] [--seconds 30]");
  process.exit(0);
}

function integer(value: string, name: string, max: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) throw new Error(`--${name} must be 1–${max}`);
  return parsed;
}

const viewerCount = integer(values.viewers, "viewers", 1000);
const connectionCount = integer(values.connections ?? String(Math.min(40, viewerCount)), "connections", viewerCount);
const rate = integer(values.rate, "rate", 20);
const seconds = integer(values.seconds, "seconds", 120);
if (!values.session) throw new Error("Pass the ID of a disposable public stream with --session.");
const sessionId = values.session as Id<"live_stream_sessions">;
const args = { sessionId };
const deployment = /^dev:([a-z0-9-]+)(?:\s|$)/.exec(process.env.CONVEX_DEPLOYMENT ?? "")?.[1];
const url = process.env.CONVEX_URL;
if (!deployment || url !== `https://${deployment}.convex.cloud` || process.env.PUBLIC_CONVEX_URL !== url) {
  throw new Error("CONVEX_DEPLOYMENT, CONVEX_URL and PUBLIC_CONVEX_URL must identify the same Convex development deployment.");
}

const { FIREBASE_PROJECT_ID: projectId, PUBLIC_FIREBASE_API_KEY: apiKey, FIREBASE_CLIENT_EMAIL: clientEmail } = process.env;
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
if (!projectId || projectId !== process.env.PUBLIC_FIREBASE_PROJECT_ID || !apiKey || !clientEmail || !privateKey) {
  throw new Error("Configure the local Firebase client and Admin variables for the development project.");
}

// Use standard user sessions for chat. Two senders per message/second keep each account
// below its three-in-five-seconds throttle, including when sends briefly queue.
const senderCount = rate * 2;
const runId = randomUUID().slice(0, 8);
const adminApp = initializeAdmin({ credential: cert({ projectId, clientEmail, privateKey }) });
const admin = getAdminAuth(adminApp);
const anonymous = new ConvexHttpClient(url);
const senders: { uid: string; username: string; app: FirebaseApp; http?: ConvexHttpClient; client?: ConvexClient; claimed?: boolean }[] = [];
const viewerClients: ConvexClient[] = [];
const viewerTimers: ReturnType<typeof setInterval>[] = [];
const failures: Record<string, number> = {};
let peakViewers = 0;
let cleaning = false;
const canceled = new AbortController();
const stop = () => canceled.abort();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

class LoadFailure extends Error {}

function codeOf(error: unknown): string {
  if (typeof error !== "object" || error === null) return "UNKNOWN";
  if ("data" in error && typeof error.data === "object" && error.data !== null && "code" in error.data) {
    return String(error.data.code);
  }
  return "code" in error ? String(error.code) : error instanceof Error ? error.name : "UNKNOWN";
}

function countError(operation: string, error: unknown): void {
  if (cleaning && operation !== "cleanup") return;
  const key = `${operation}/${codeOf(error)}`;
  failures[key] = (failures[key] ?? 0) + 1;
}

function percentile95(samples: number[]): number | undefined {
  samples.sort((a, b) => a - b);
  return samples[Math.ceil(samples.length * 0.95) - 1];
}

async function makeSender(index: number): Promise<void> {
  const username = `load_${runId}_${index}`;
  const uid = username;
  const app = initializeApp({ projectId, apiKey }, uid);
  const sender: (typeof senders)[number] = { uid, username, app };
  senders[index] = sender;
  await admin.createUser({ uid });
  const { user } = await signInWithCustomToken(getAuth(app), await admin.createCustomToken(uid));
  const http = new ConvexHttpClient(url!);
  http.setAuth(await user.getIdToken());
  sender.http = http;
  await http.mutation(api.users.ensureCurrent, {});
  await http.mutation(api.profiles.claimUsername, { username, displayName: "Load test viewer" });
  sender.claimed = true;

  const client = new ConvexClient(url!, { logger: false, expectAuth: true });
  sender.client = client;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new LoadFailure("Chat sender authentication timed out.")), 20_000);
    client.setAuth(async ({ forceRefreshToken }) => await user.getIdToken(forceRefreshToken), (signedIn) => {
      if (!signedIn) return;
      clearTimeout(timer);
      resolve();
    });
  });
}

function startViewer(client: ConvexClient, index: number): Promise<void> {
  const sessionToken = `load_${runId}_${index.toString().padStart(4, "0")}`;
  let pending = false;
  const beat = async () => {
    if (pending || cleaning) return;
    pending = true;
    try {
      await client.mutation(api.live.heartbeat, { sessionId, sessionToken });
    } catch (error) {
      countError("heartbeat", error);
    } finally {
      pending = false;
    }
  };
  viewerTimers.push(setInterval(() => void beat(), 10_000));
  return beat();
}

async function run(): Promise<void> {
  const view = await anonymous.query(api.live.getForViewer, args);
  const chat = await anonymous.query(api.chat.listRecent, args);
  if (view?.access !== "granted" || view.phase !== "live" || view.session.visibility !== "public"
      || chat?.state !== "open" || chat.mode !== "open" || chat.slowModeSeconds !== 0) {
    throw new LoadFailure("Use a live public development session with open chat and slow mode off.");
  }
  if (view.session.viewerCount > 0 || chat.messages.length > 0) {
    throw new LoadFailure("Use an empty, disposable session for the load test.");
  }
  console.log(`Development ${deployment}, run ${runId}: preparing ${senderCount} temporary chat senders for ${viewerCount} viewers.`);
  for (let index = 0; index < senderCount; index += 5) {
    canceled.signal.throwIfAborted();
    const batch = await Promise.allSettled(Array.from({ length: Math.min(5, senderCount - index) }, (_, offset) => makeSender(index + offset)));
    const failed = batch.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  }

  console.log(`Starting ${viewerCount} viewer sessions across ${connectionCount} WebSocket connections.`);
  // Distinct presence tokens count independently. Multiplexing avoids measuring IP-based
  // connection admission when the goal is chat throughput under viewer heartbeat load.
  const rampStarted = performance.now();
  const joins: Promise<void>[] = [];
  for (let index = 0; index < viewerCount; index++) {
    const scheduled = rampStarted + index * (10_000 / viewerCount);
    await sleep(Math.max(0, scheduled - performance.now()), undefined, { signal: canceled.signal });
    const slot = index % connectionCount;
    let client = viewerClients[slot];
    if (!client) {
      client = new ConvexClient(url!, { logger: false });
      client.onUpdate(api.chat.listRecent, args, () => {}, (error) => countError("chat subscription", error));
      client.onUpdate(api.live.getForViewer, args, (view) => {
        if (view?.access === "granted") peakViewers = Math.max(peakViewers, view.session.viewerCount);
      }, (error) => countError("viewer subscription", error));
      viewerClients.push(client);
    }
    joins.push(startViewer(client, index));
  }
  await Promise.race([
    Promise.all(joins),
    sleep(30_000, undefined, { ref: false, signal: canceled.signal }).then(() => { throw new LoadFailure("Viewer joins timed out."); }),
  ]);
  for (let attempt = 0; peakViewers < viewerCount && attempt < 20; attempt++) {
    await sleep(1_000, undefined, { signal: canceled.signal });
  }
  if (peakViewers < viewerCount) {
    console.log(JSON.stringify({ peakViewers, targetViewers: viewerCount, failures }));
    throw new LoadFailure("The requested viewers never appeared in the server snapshot.");
  }
  console.log(`Sending ${rate} messages/s for ${seconds}s with ${peakViewers} viewers.`);
  const latencies: number[] = [];
  const mutationLatencies: number[] = [];
  const dispatchDelays: number[] = [];
  const sends: Promise<void>[] = [];
  const loadStarted = performance.now();
  for (let index = 0; index < rate * seconds; index++) {
    const scheduled = loadStarted + index * (1_000 / rate);
    await sleep(Math.max(0, scheduled - performance.now()), undefined, { signal: canceled.signal });
    const client = senders[index % senderCount]!.client!;
    const dispatched = performance.now();
    dispatchDelays.push(Math.max(0, dispatched - scheduled));
    sends.push(client.mutation(api.chat.send, { sessionId, content: `Load test ${runId} message ${index + 1}` }).then(
      () => {
        const acknowledged = performance.now();
        latencies.push(acknowledged - scheduled);
        mutationLatencies.push(acknowledged - dispatched);
      },
      (error) => countError("chat send", error),
    ));
  }
  await Promise.race([
    Promise.all(sends),
    sleep(30_000, undefined, { ref: false, signal: canceled.signal }).then(() => { throw new LoadFailure("Chat acknowledgments timed out."); }),
  ]);
  const p95 = percentile95(latencies);
  console.log(JSON.stringify({
    targetViewers: viewerCount, peakViewers, viewerConnections: connectionCount, targetMessages: rate * seconds,
    acknowledgedMessages: latencies.length, chatP95Ms: p95 === undefined ? null : Math.round(p95),
    mutationP95Ms: Math.round(percentile95(mutationLatencies) ?? 0), dispatchDelayP95Ms: Math.round(percentile95(dispatchDelays) ?? 0),
    failures,
  }));
  if (p95 === undefined || p95 >= 500 || latencies.length !== rate * seconds || Object.keys(failures).length > 0) process.exitCode = 1;
}

try {
  await run();
} catch (error) {
  if (error instanceof LoadFailure) console.error(error.message);
  else console.error(`Load test stopped (${codeOf(error)}).`);
  process.exitCode = canceled.signal.aborted ? 130 : 1;
} finally {
  cleaning = true;
  for (const timer of viewerTimers) clearInterval(timer);
  const clients = [...viewerClients, ...senders.flatMap(({ client }) => client === undefined ? [] : [client])];
  const socketsClosed = await Promise.race([
    Promise.allSettled(clients.map((client) => client.close())).then(() => true),
    sleep(5_000, false),
  ]);
  for (let index = 0; index < senders.length; index += 5) await Promise.all(senders.slice(index, index + 5).map(async (sender) => {
    try {
      if (sender.claimed) await sender.http!.mutation(api.users.requestDeletion, { username: sender.username });
      else await admin.deleteUser(sender.uid);
    } catch (error) {
      countError("cleanup", error);
      console.error(`Cleanup needs attention for test user ${sender.username} (${codeOf(error)}).`);
      process.exitCode = 1;
    } finally {
      await deleteApp(sender.app);
    }
  }));
  await deleteAdminApp(adminApp);
  process.removeListener("SIGINT", stop);
  process.removeListener("SIGTERM", stop);
  if (!socketsClosed) {
    console.error("Closing viewer connections exceeded the shutdown deadline.");
    await new Promise<void>((resolve) => process.stderr.write("", () => resolve()));
    process.exit(1);
  }
}
