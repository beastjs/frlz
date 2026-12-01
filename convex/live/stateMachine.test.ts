// The session state machine (pure): every (status, event) pair, the Mux event mapping and
// the out-of-order rule. The webhook pipeline that applies it is in webhooks.test.ts.
import { describe, expect, test } from "vitest";
import type { LiveStatus } from "../lib/validators";
import { isStaleEvent, muxLiveEventOf, nextStatus, type MuxLiveEvent } from "./stateMachine";

const STATUSES: LiveStatus[] = ["waiting", "connecting", "live", "reconnecting", "ended", "failed"];
const EVENTS: MuxLiveEvent[] = ["connected", "active", "disconnected", "idle"];

// Rows are the current status; columns follow EVENTS. `null` means "no move".
const TABLE: Record<LiveStatus, Record<MuxLiveEvent, LiveStatus | null>> = {
  waiting: { connected: "connecting", active: "live", disconnected: null, idle: null },
  connecting: { connected: null, active: "live", disconnected: null, idle: "ended" },
  live: { connected: null, active: null, disconnected: "reconnecting", idle: "ended" },
  // S21: a reconnecting encoder's `connected` keeps the session reconnecting until `active`.
  reconnecting: { connected: null, active: "live", disconnected: null, idle: "ended" },
  ended: { connected: null, active: null, disconnected: null, idle: null },
  failed: { connected: null, active: null, disconnected: null, idle: null },
};

describe("nextStatus", () => {
  for (const status of STATUSES) {
    for (const event of EVENTS) {
      const expected = TABLE[status][event];
      test(`${status} + ${event} → ${expected ?? "no move"}`, () => {
        expect(nextStatus(status, event)).toBe(expected);
      });
    }
  }

  test("nothing ever moves out of ended or failed", () => {
    for (const event of EVENTS) {
      expect(nextStatus("ended", event)).toBeNull();
      expect(nextStatus("failed", event)).toBeNull();
    }
  });

  test("the reconnect sequence active, disconnected, connected, active ends live", () => {
    let status: LiveStatus = "connecting";
    for (const event of ["active", "disconnected", "connected", "active"] as const) {
      status = nextStatus(status, event) ?? status;
    }
    expect(status).toBe("live");
  });
});

describe("muxLiveEventOf", () => {
  test("maps the four session events", () => {
    expect(muxLiveEventOf("video.live_stream.connected")).toBe("connected");
    expect(muxLiveEventOf("video.live_stream.active")).toBe("active");
    expect(muxLiveEventOf("video.live_stream.disconnected")).toBe("disconnected");
    expect(muxLiveEventOf("video.live_stream.idle")).toBe("idle");
  });

  test("other live-stream events and other types move nothing", () => {
    for (const type of [
      "video.live_stream.created",
      "video.live_stream.recording",
      "video.live_stream.enabled",
      "video.live_stream.disabled",
      "video.live_stream.deleted",
      "video.live_stream.updated",
      "video.asset.ready",
      "video.upload.created",
      "connected",
    ]) {
      expect(muxLiveEventOf(type)).toBeNull();
    }
  });
});

describe("isStaleEvent", () => {
  test("an event older than the last applied one is stale", () => {
    expect(isStaleEvent(1_000, 2_000)).toBe(true);
  });

  test("the same time or newer applies, and anything applies before the first event", () => {
    expect(isStaleEvent(2_000, 2_000)).toBe(false);
    expect(isStaleEvent(3_000, 2_000)).toBe(false);
    expect(isStaleEvent(1_000, undefined)).toBe(false);
  });
});
