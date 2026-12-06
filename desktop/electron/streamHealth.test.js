import assert from "node:assert/strict";
import { test } from "node:test";
import { STALL_AFTER_MS, ackStreamEvents, checkGrowth, pendingStreamEvents, reportStreamEvent } from "./streamHealth.js";

test("a lost stream is kept, with its reason, until the console has it; later ones stay queued", () => {
  ackStreamEvents(pendingStreamEvents().map((e) => e.id));
  reportStreamEvent({ cameraId: "cam", slot: "sub", kind: "lost", reason: "Connection refused" }, Date.parse("2026-12-06T01:55:13Z"));
  const sent = pendingStreamEvents();
  reportStreamEvent({ cameraId: "cam", slot: "sub", kind: "resumed" });
  assert.equal(sent.length, 1);
  assert.deepEqual({ ...sent[0], id: undefined }, { id: undefined, cameraId: "cam", slot: "sub", kind: "lost", at: "2026-12-06T01:55:13.000Z", reason: "Connection refused" });
  ackStreamEvents(sent.map((e) => e.id));
  assert.deepEqual(pendingStreamEvents().map((e) => e.kind), ["resumed"], "reported after that heartbeat left: still waiting");
  ackStreamEvents(pendingStreamEvents().map((e) => e.id));
});

test("an offline PC keeps only the newest 50", () => {
  for (let i = 0; i < 60; i++) reportStreamEvent({ cameraId: "cam", slot: "main", kind: "lost", reason: String(i) });
  const q = pendingStreamEvents();
  assert.equal(q.length, 50);
  assert.equal(q.at(-1).reason, "59");
  ackStreamEvents(q.map((e) => e.id));
});

test("a recording stream is restarted only after its files stop growing for 30 s", () => {
  let { watch, stalled } = checkGrowth(null, 1000, 0);
  assert.equal(stalled, false);
  ({ watch, stalled } = checkGrowth(watch, 5000, 10_000));
  assert.equal(stalled, false, "growing");
  ({ watch, stalled } = checkGrowth(watch, 5000, 10_000 + STALL_AFTER_MS - 1));
  assert.equal(stalled, false, "not yet 30 s since it last grew");
  ({ stalled } = checkGrowth(watch, 5000, 10_000 + STALL_AFTER_MS));
  assert.equal(stalled, true);
});
