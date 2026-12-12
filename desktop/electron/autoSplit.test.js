import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync, utimesSync, mkdirSync, statSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { planParts, finishedSegments, makeDueParts, listParts, unsentParts, partSessionId, SETTLE_MS, writeSessionMeta, sessionFieldsFor, stopTargets, readSessionMeta, startMatchesCurrent, sessionEndReport, recentFinishedRecordings, recordingStartMs, RESEND_WINDOW_MS, noteSegmenterStart, readSegmenterRuns } from "./autoSplit.js";

const seg = (i) => `session-${String(i).padStart(3, "0")}.mkv`;

test("planParts: whole parts only while recording; a flush sends whatever is finished", () => {
  const finished = [seg(0), seg(1), seg(2), seg(3), seg(4)];
  assert.deepEqual(planParts({ finished, sent: new Set(), partSegments: 2, flush: false }), [[seg(0), seg(1)], [seg(2), seg(3)]]);
  assert.deepEqual(planParts({ finished, sent: new Set([seg(0), seg(1)]), partSegments: 2, flush: false }), [[seg(2), seg(3)]]);
  assert.deepEqual(planParts({ finished, sent: new Set([seg(0), seg(1), seg(2), seg(3)]), partSegments: 2, flush: true }), [[seg(4)]]);
  assert.deepEqual(planParts({ finished, sent: new Set(finished), partSegments: 2, flush: true }), []);
});

test("finishedSegments: never the file ffmpeg is still writing, nor one written in the last few seconds", () => {
  const now = 1_000_000;
  const mtimes = { [seg(0)]: now - 600_000, [seg(1)]: now - 5_000, [seg(2)]: now - 1_000 };
  const names = [seg(2), seg(0), seg(1), "other.txt"];
  // Recording: seg 2 is being written; seg 1 only just closed -> wait.
  assert.deepEqual(finishedSegments(names, { stillRecording: true, mtimes, now }), [seg(0)]);
  assert.deepEqual(finishedSegments(names, { stillRecording: true, mtimes, now: now + SETTLE_MS }), [seg(0), seg(1)]);
  // Stopped: every segment is final, including the last.
  assert.deepEqual(finishedSegments(names, { stillRecording: false, mtimes, now }), [seg(0), seg(1), seg(2)]);
});

function recording(segments, { ageMs = 60_000 } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "autosplit-"));
  const t = (Date.now() - ageMs) / 1000;
  for (let i = 0; i < segments; i++) {
    const f = path.join(dir, seg(i));
    writeFileSync(f, `segment ${i}`);
    utimesSync(f, t, t);
  }
  return dir;
}

test("a 1-hour recording in 10-minute parts: every segment sent exactly once, in order, the last on stop", () => {
  const dir = recording(12); // 12 x 5 min
  // During recording (segment 11 still being written): 5 whole parts of 2.
  const during = makeDueParts(dir, { stillRecording: true, partMinutes: 10 });
  assert.deepEqual(during.map((p) => p.segments), [[seg(0), seg(1)], [seg(2), seg(3)], [seg(4), seg(5)], [seg(6), seg(7)], [seg(8), seg(9)]]);
  // Another tick with nothing new: nothing more.
  assert.equal(makeDueParts(dir, { stillRecording: true, partMinutes: 10 }).length, 0);
  // Stop: the rest goes as the final part, even though it's a partial part.
  const final = makeDueParts(dir, { stillRecording: false, partMinutes: 10, flush: true });
  assert.deepEqual(final.map((p) => p.segments), [[seg(10), seg(11)]]);
  const all = listParts(dir).flatMap((p) => p.segments);
  assert.deepEqual(all, Array.from({ length: 12 }, (_, i) => seg(i)), "each segment exactly once, in order");
  assert.deepEqual(listParts(dir).map((p) => p.name), ["part-01", "part-02", "part-03", "part-04", "part-05", "part-06"]);
});

test("5-minute parts: each segment goes on its own as soon as it's finished", () => {
  const dir = recording(4); // segment 3 still being written
  const during = makeDueParts(dir, { stillRecording: true, partMinutes: 5 });
  assert.deepEqual(during.map((p) => p.segments), [[seg(0)], [seg(1)], [seg(2)]]);
  assert.equal(makeDueParts(dir, { stillRecording: true, partMinutes: 5 }).length, 0);
  const final = makeDueParts(dir, { stillRecording: false, partMinutes: 5, flush: true });
  assert.deepEqual(final.map((p) => p.segments), [[seg(3)]]);
  assert.deepEqual(listParts(dir).map((p) => p.name), ["part-01", "part-02", "part-03", "part-04"]);
  writeSessionMeta(dir, { recording_session_id: "22222222-2222-4222-8222-222222222222" });
  assert.deepEqual(listParts(dir).map((p) => sessionFieldsFor(p.dir, p.segments).partOffsetSec), [0, 300, 600, 900]);
});

test("parts are hard links: no copy of the footage, and the recording itself is untouched", () => {
  const dir = recording(2);
  const [part] = makeDueParts(dir, { stillRecording: false, partMinutes: 10, flush: true });
  assert.equal(statSync(path.join(part.dir, seg(0))).ino, statSync(path.join(dir, seg(0))).ino);
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith(".mkv")).sort(), [seg(0), seg(1)]);
});

test("send now mid-recording: everything finished goes, the file being written stays", () => {
  const dir = recording(3);
  const [part] = makeDueParts(dir, { stillRecording: true, partMinutes: 30, flush: true });
  assert.deepEqual(part.segments, [seg(0), seg(1)]);
});

test("a part whose send never reached the console is found for a resend -- but not while it's being sent", () => {
  const dir = recording(4);
  const [p1, p2] = makeDueParts(dir, { stillRecording: false, partMinutes: 10 });
  mkdirSync(path.join(p1.dir, "cloud_job"), { recursive: true });
  writeFileSync(path.join(p1.dir, "cloud_job", "job.json"), JSON.stringify({ jobId: "j1" }));
  assert.deepEqual(unsentParts(dir, () => false).map((p) => p.name), [p2.name]);
  assert.deepEqual(unsentParts(dir, (d) => d === p2.dir), [], "an in-flight part must not be sent twice");
});

test("every part gets its own session id (the console cancels an older upload of the same session)", () => {
  const a = partSessionId("Court 5", "/rec/2026-09-26T10-00-00-000Z", "part-01");
  const b = partSessionId("Court 5", "/rec/2026-09-26T10-00-00-000Z", "part-02");
  assert.notEqual(a, b);
  assert.match(a, /^[a-zA-Z0-9._-]+$/);
});


test("session fields: a part carries the session, its number, and where it starts; a whole recording just the session", () => {
  const dir = recording(6);
  writeSessionMeta(dir, { recording_session_id: "11111111-1111-4111-8111-111111111111", schedule_booking_id: "b-1" });
  const [p1, p2] = makeDueParts(dir, { stillRecording: false, partMinutes: 10 });
  assert.deepEqual(sessionFieldsFor(p1.dir, p1.segments), { recordingSessionId: "11111111-1111-4111-8111-111111111111", partIndex: 1, partOffsetSec: 0 });
  assert.deepEqual(sessionFieldsFor(p2.dir, p2.segments), { recordingSessionId: "11111111-1111-4111-8111-111111111111", partIndex: 2, partOffsetSec: 600 });
  assert.deepEqual(sessionFieldsFor(dir, [seg(0)]), { recordingSessionId: "11111111-1111-4111-8111-111111111111" });
});

test("session fields: a stream restarted at the start doesn't push later parts 5 minutes late per restart", () => {
  // PGC 12-12 10:43: the stall watchdog restarted the stream every ~40 s, four times, each restart a new segment.
  const dir = recording(6);
  writeSessionMeta(dir, { recording_session_id: "55555555-5555-4555-8555-555555555555" });
  const t0 = Date.parse("2026-12-12T02:43:20Z");
  for (const [n, s] of [[0, 0], [1, 40], [2, 80], [3, 120]]) noteSegmenterStart(dir, n, t0 + s * 1000);
  const parts = makeDueParts(dir, { stillRecording: false, partMinutes: 5 });
  assert.deepEqual(parts.map((p) => sessionFieldsFor(p.dir, p.segments).partOffsetSec), [0, 40, 80, 120, 420, 720]);
});

test("session fields: a restart that never wrote a segment is superseded by the next one at the same number", () => {
  const dir = recording(2);
  writeSessionMeta(dir, { recording_session_id: "66666666-6666-4666-8666-666666666666" });
  const t0 = Date.parse("2026-12-12T02:43:20Z");
  noteSegmenterStart(dir, 0, t0);
  noteSegmenterStart(dir, 1, t0 + 30_000);
  noteSegmenterStart(dir, 1, t0 + 75_000);
  const [, p2] = makeDueParts(dir, { stillRecording: false, partMinutes: 5 });
  assert.equal(sessionFieldsFor(p2.dir, p2.segments).partOffsetSec, 75);
});

test("session fields: without a readable run note (older recordings), parts keep the segment-count offsets", () => {
  const dir = recording(3);
  writeSessionMeta(dir, { recording_session_id: "77777777-7777-4777-8777-777777777777" });
  writeFileSync(path.join(dir, "segment-runs.json"), "not json");
  assert.deepEqual(readSegmenterRuns(dir), []);
  const parts = makeDueParts(dir, { stillRecording: false, partMinutes: 5 });
  assert.deepEqual(parts.map((p) => sessionFieldsFor(p.dir, p.segments).partOffsetSec), [0, 300, 600]);
  assert.deepEqual(parts.map((p) => p.segments.length), [1, 1, 1], "the run note is never taken for a segment");
});

test("session fields: a recording from before sessions (or a start without one) sends nothing extra", () => {
  const old = recording(2);
  assert.deepEqual(sessionFieldsFor(old, [seg(0)]), {});
  const none = recording(2);
  writeSessionMeta(none, {});
  const [p] = makeDueParts(none, { stillRecording: false, partMinutes: 10, flush: true });
  assert.deepEqual(sessionFieldsFor(p.dir, p.segments), {});
});

test("a booking's stop ends only its own recording (the 2026-09-24 05:00 back-to-back case)", () => {
  const mine = { recordingSessionId: "s-new" };
  // The old booking's stop, arriving after the new booking's recording started: keep recording.
  assert.equal(stopTargets({ schedule_booking_id: "b-old", recording_session_id: "s-old" }, mine), false);
  // The booking's own stop: stop.
  assert.equal(stopTargets({ schedule_booking_id: "b-new", recording_session_id: "s-new" }, mine), true);
  // The console's Stop button (no session named): stop, as always.
  assert.equal(stopTargets(null, mine), true);
  assert.equal(stopTargets({}, mine), true);
  // A recording with no session saved (older build, failed write): stop -- never leave it running.
  assert.equal(stopTargets({ recording_session_id: "s-old" }, null), true);
  assert.equal(stopTargets({ recording_session_id: "s-old" }, {}), true);
});

test("the session saved at start is read back for the stop check", () => {
  const dir = recording(1);
  assert.equal(readSessionMeta(dir), null);
  writeSessionMeta(dir, { recording_session_id: "s-1", schedule_booking_id: "b-1" });
  assert.deepEqual(readSessionMeta(dir), { recordingSessionId: "s-1", bookingId: "b-1" });
});

test("a start that finds the camera recording: the same request again succeeds as it is", () => {
  // Start clicked twice by hand (09-21): the second is the same request.
  assert.equal(startMatchesCurrent({ recording_session_id: "s2" }, { recordingSessionId: "s1", bookingId: null }), true);
  // A hand start during a booking, while that booking is recording.
  assert.equal(startMatchesCurrent({ schedule_booking_id: "b1", recording_session_id: "s2" }, { recordingSessionId: "s1", bookingId: "b1" }), true);
  // A recording with no session file (older build): a hand start is still just "again".
  assert.equal(startMatchesCurrent({}, null), true);
});

// Paired: a DIFFERENT booking, or a booking over a hand recording, must still
// fail -- quietly taking over someone else's recording would put their
// footage under this booking's link (the 09-26 reasoning).
test("a start for a different booking, or a booking over a hand recording, still fails", () => {
  assert.equal(startMatchesCurrent({ schedule_booking_id: "b2" }, { recordingSessionId: "s1", bookingId: "b1" }), false);
  assert.equal(startMatchesCurrent({ schedule_booking_id: "b2" }, { recordingSessionId: "s1", bookingId: null }), false);
  // A hand start with no booking while a booking records: not the same thing either.
  assert.equal(startMatchesCurrent({}, { recordingSessionId: "s1", bookingId: "b1" }), false);
});

test("the end report names the session and how many parts it was sent in", () => {
  const dir = recording(3);
  writeSessionMeta(dir, { recording_session_id: "33333333-3333-4333-8333-333333333333" });
  makeDueParts(dir, { stillRecording: true, partMinutes: 5 });           // parts 1-2 while recording
  makeDueParts(dir, { stillRecording: false, partMinutes: 5, flush: true }); // part 3 on stop
  assert.deepEqual(sessionEndReport(dir), { recordingSessionId: "33333333-3333-4333-8333-333333333333", partCount: 3 });
});

// Paired: a recording outside any session has nothing to report.
test("a recording outside a session sends no end report", () => {
  const dir = recording(2);
  makeDueParts(dir, { stillRecording: false, partMinutes: 5, flush: true });
  assert.equal(sessionEndReport(dir), null);
});

// A dual-stream camera records main into <dir> and the 720p sub-stream into
// <dir>-sub, and uploads from <dir>-sub. The start command's session is saved
// in <dir> only. On 2026-11-20 every upload of such a camera went out with no
// session: the booking's share page got no reel and its warm GPU waited.
function dualStream(segments) {
  const main = recording(segments);
  const subDir = `${main}-sub`;
  mkdirSync(subDir);
  const t = (Date.now() - 60_000) / 1000;
  for (let i = 0; i < segments; i++) {
    writeFileSync(path.join(subDir, seg(i)), `sub segment ${i}`);
    utimesSync(path.join(subDir, seg(i)), t, t);
  }
  return { main, subDir };
}

test("a dual-stream camera's sub-stream uploads carry the session saved on its main recording", () => {
  const { main, subDir } = dualStream(4);
  writeSessionMeta(main, { recording_session_id: "44444444-4444-4444-8444-444444444444", schedule_booking_id: "b-4" });
  const [p1, p2] = makeDueParts(subDir, { stillRecording: false, partMinutes: 5 });
  assert.deepEqual(sessionFieldsFor(p1.dir, p1.segments), { recordingSessionId: "44444444-4444-4444-8444-444444444444", partIndex: 1, partOffsetSec: 0 });
  assert.equal(sessionFieldsFor(p2.dir, p2.segments).partIndex, 2);
  assert.deepEqual(sessionFieldsFor(subDir, [seg(0)]), { recordingSessionId: "44444444-4444-4444-8444-444444444444" });
  assert.deepEqual(sessionEndReport(subDir), { recordingSessionId: "44444444-4444-4444-8444-444444444444", partCount: listParts(subDir).length });
});

// Paired: a hand recording on a dual-stream camera (no session on main) stays unlinked.
test("a dual-stream hand recording still sends no session", () => {
  const { subDir } = dualStream(2);
  const [p] = makeDueParts(subDir, { stillRecording: false, partMinutes: 10, flush: true });
  assert.deepEqual(sessionFieldsFor(p.dir, p.segments), {});
  assert.equal(sessionEndReport(subDir), null);
});

// PGC 2026-11-24: parts whose send failed sat on the venue PC for good. A part
// marked "retry" goes again even though it has a job.json; one cancelled by
// hand never does; one that reached the console is left alone.
test("a part marked retry is resent; a cancelled one and one the console has are not", () => {
  const dir = recording(4);
  const [p1, p2] = makeDueParts(dir, { stillRecording: false, partMinutes: 10 });
  const mark = (part, stage) => {
    mkdirSync(path.join(part.dir, "cloud_job"), { recursive: true });
    writeFileSync(path.join(part.dir, "cloud_job", "job.json"), JSON.stringify({ jobId: part.name }));
    writeFileSync(path.join(part.dir, "cloud_job", "status.json"), JSON.stringify({ stage }));
  };
  mark(p1, "retry");
  mark(p2, "queued");
  assert.deepEqual(unsentParts(dir, () => false).map((p) => p.name), [p1.name]);
  mark(p1, "cancelled");
  assert.deepEqual(unsentParts(dir, () => false), [], "cancelled by hand: never resent");
});

test("a part never sent but cancelled by hand is not resent", () => {
  const dir = recording(2);
  const [p1] = makeDueParts(dir, { stillRecording: false, partMinutes: 10 });
  assert.deepEqual(unsentParts(dir, () => false).map((p) => p.name), [p1.name]);
  mkdirSync(path.join(p1.dir, "cloud_job"), { recursive: true });
  writeFileSync(path.join(p1.dir, "cloud_job", "status.json"), JSON.stringify({ stage: "cancelled" }));
  assert.deepEqual(unsentParts(dir, () => false), []);
});

test("the resend sweep looks only at finished recordings from the last 24 hours", () => {
  const now = Date.parse("2026-11-25T02:00:00.000Z");
  assert.equal(recordingStartMs("2026-11-24T02-00-35-030Z"), Date.parse("2026-11-24T02:00:35.030Z"));
  assert.equal(recordingStartMs("not-a-recording"), null);
  const rows = [
    { name: "2026-11-24T02-00-00-000Z", recording: false },
    { name: "2026-11-24T03-00-00-000Z", recording: false },
    { name: "2026-11-25T01-00-00-000Z", recording: true },
    { name: "notes", recording: false },
  ];
  assert.deepEqual(recentFinishedRecordings(rows, now).map((r) => r.name), ["2026-11-24T02-00-00-000Z", "2026-11-24T03-00-00-000Z"]);
  assert.deepEqual(recentFinishedRecordings(rows, now + 60 * 60 * 1000).map((r) => r.name), ["2026-11-24T03-00-00-000Z"], "older than 24 hours: left alone");
  assert.equal(RESEND_WINDOW_MS, 24 * 60 * 60 * 1000);
});
