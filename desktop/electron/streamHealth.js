// Stream drops and recoveries during a recording, sent to the console with
// the next heartbeat so /ops can see them (2026-12-06). Until then they lived
// only in this PC's own Log page: 三重館's sub-stream was lost for 5 minutes of
// a booking and nobody could tell why without someone at the PC.
//
// Also the stall rule: a recording whose files stop growing is treated as a
// dropped stream, because a stream that hangs without exiting never triggers
// the reconnect that an exit does (capture.js).
import { randomUUID } from "node:crypto";

const MAX_QUEUED = 50;
/** A recording stream with no new bytes for this long is restarted. */
export const STALL_AFTER_MS = 30_000;

let queue = [];

/** kind: "lost" (with the reason) or "resumed". Kept until the console has it. */
export function reportStreamEvent({ cameraId, slot, kind, reason = null }, now = Date.now()) {
  queue.push({ id: randomUUID(), cameraId, slot, kind, at: new Date(now).toISOString(), reason: reason ? String(reason).slice(0, 300) : null });
  if (queue.length > MAX_QUEUED) queue = queue.slice(-MAX_QUEUED);
}

export function pendingStreamEvents() {
  return queue.slice();
}

/** The console accepted these: forget them. Anything reported since stays queued. */
export function ackStreamEvents(ids) {
  const sent = new Set(ids);
  queue = queue.filter((e) => !sent.has(e.id));
}

/**
 * One check of one recording stream: has it grown since the last check, and if
 * not, for how long. Returns the next watch state and whether to restart it.
 */
export function checkGrowth(watch, bytes, now, stallAfterMs = STALL_AFTER_MS) {
  if (!watch || bytes > watch.bytes) return { watch: { bytes, since: now }, stalled: false };
  return { watch, stalled: now - watch.since >= stallAfterMs };
}
