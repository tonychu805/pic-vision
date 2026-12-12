// Manual start/stop recording from a configured camera's RTSP stream --
// PIC-66, the first real piece of STRATEGY.md §5's "Local stream/footage
// management" bullet. Command shape is exactly TECH_SPEC.md §1.2's spec,
// not reinvented: `-c copy` (stream copy, no re-encode -- nearly free on
// CPU, and avoids PIC-67's GPU-encoder question entirely for this step),
// SEGMENT_MINUTES-long segments (`-f segment -segment_time`, autoSplit.js -- a crash or Wi-Fi
// drop costs one segment, not the whole recording, per the real frame-
// drop testing in ADR-030/032), and `-use_wallclock_as_timestamps 1`
// (the camera's own RTP timestamps are unreliable/non-monotonic, same
// ADR).
//
// Trigger is a manual Start/Stop button (operator's call, 2026-09-01) --
// not tied to the Schedule feature's booked sessions yet. That's a real
// next step (the Schedule page's own copy already says "each booking
// becomes its own highlight reel once automatic capture is built"), just
// not this one -- a manual button is simpler to get right first.
import { spawn, spawnSync } from "node:child_process";
import { listParts, noteSegmenterStart, partsDir, SEGMENT_MINUTES, SEGMENT_RE } from "./autoSplit.js";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { logEvent, msg } from "./activityLog.js";
import { tm } from "./language.js";
import { FFMPEG, FFPROBE } from "./binaries.js";
import { assertUsableFrameRate } from "./cameras/frameRate.js";
import { hasLocalProxy, localProxyDir, prepareLocalProxy } from "./localProxy.js";
import Store from "electron-store";
import { lastStderrLine } from "./redactText.js";
import { canLiveView, commandLineHasDir, liveDirFor, recordingHooks, recordingOutputArgs } from "./liveOutput.js";
import { checkGrowth, reportStreamEvent, STALL_AFTER_MS } from "./streamHealth.js";

const IS_WINDOWS = process.platform === "win32";

export const RECORDINGS_ROOT = path.join(os.homedir(), "pic-vision-recordings");

// cameraId -> { proc, outDir, startedAt }. Module-level, not per-window --
// a recording must survive the renderer navigating away from this
// camera's detail page (it's a background process, not tied to any
// particular page being open).
const active = new Map();

// Every ffmpeg this app has running, by camera, written to disk the moment
// it starts (2026-09-29). A recording is a separate process: if the app
// CRASHES (as opposed to quitting, which stops recordings cleanly), that
// process carries on alone -- measured: still writing a minute after its
// parent was killed -- with nothing left that knows it exists or can stop
// it. This is how the next launch finds it (cleanUpOrphanedRecordings).
const processStore = new Store({ name: "recordingProcesses", configFileMode: 0o600 });
// What the PREVIOUS run left, read once as this module loads -- before this
// run can start any recording and overwrite a camera's entry with its own.
const leftFromLastRun = processStore.get("byCamera", {});
processStore.set("byCamera", {});

// Keyed by camera, then by slot ("main" or "sub") -- a dual-stream camera
// (Stage 1 of the dual-stream plan) runs two independent ffmpeg processes,
// and a crash needs to find and stop both, not just whichever started first.
function rememberProcess(cameraId, slot, pid, outDir) {
  const all = processStore.get("byCamera", {});
  processStore.set("byCamera", { ...all, [cameraId]: { ...all[cameraId], [slot]: { pid, outDir } } });
}

function forgetProcess(cameraId, slot, pid) {
  const all = processStore.get("byCamera", {});
  const entry = all[cameraId];
  if (entry?.[slot]?.pid !== pid) return; // a newer ffmpeg (a reconnect) already replaced it
  const { [slot]: _removed, ...rest } = entry;
  if (Object.keys(rest).length === 0) {
    const { [cameraId]: _droppedCamera, ...others } = all;
    processStore.set("byCamera", others);
  } else {
    processStore.set("byCamera", { ...all, [cameraId]: rest });
  }
}

// Only the legacy layout below still needs this -- kept exported for
// store.js's one-time migration off it.
export function sanitizeForPath(label) {
  return label.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "camera";
}

// Where one camera's recordings live: RECORDINGS_ROOT/<camera id>/<ISO
// timestamp>/.
//
// Keyed by id since 2026-09-18. It was keyed by sanitizeForPath(label),
// which meant a rename silently pointed both startRecording and
// listRecordings at a directory that did not exist yet: every past
// recording disappeared from the camera's page, taking its "Send to cloud"
// row with it, while the files sat on disk under the old name with nothing
// saying so. Two cameras sharing a label also shared one directory, which
// had already caused a real bug once (the Court 3 sample clip).
//
// The label is what an operator recognises, so this trades some
// browsing-the-disk legibility for a path that survives a rename. The app
// shows the real path on the camera's own page; store.js's
// migrateRecordingDirsToCameraIds() moves directories created under the old
// layout across, once, at startup.
export function cameraRecordingsDir(camera) {
  return path.join(RECORDINGS_ROOT, camera.id);
}

// A camera added via ONVIF (`GetStreamUri`) reports its stream URL
// without embedded credentials -- ONVIF's response just doesn't include
// them, auth happens separately at the RTSP layer. A camera added via
// the RTSP fallback already has them embedded (store.js builds that URL
// by hand). ffmpeg needs them in the URL either way, so this fills them
// in when missing rather than assuming every stored streamUri already
// has what it needs.
function authenticatedUri(streamUri, camera) {
  const url = new URL(streamUri);
  if (!url.username) url.username = encodeURIComponent(camera.username);
  if (!url.password) url.password = encodeURIComponent(camera.password);
  return url.toString();
}

export function authenticatedStreamUri(camera) {
  return authenticatedUri(camera.streamUri, camera);
}

// The sub-stream profile's own RTSP URI (Stage 1 of the dual-stream plan)
// -- same credentials, different stream, only present when ONVIF actually
// resolved a usable second profile for this camera.
export function authenticatedSubStreamUri(camera) {
  return authenticatedUri(camera.subStreamUri, camera);
}

export function rtspTransportFor(camera, slot = "main") {
  const transport = slot === "sub" ? camera.rtspSubTransport ?? camera.rtspTransport : camera.rtspTransport;
  return transport === "udp" ? "udp" : "tcp";
}

// Grabs one still frame from the *live* stream for calibration.js's
// take-a-snapshot-and-click-points flow -- deliberately not a frame pulled
// from a past recording, since the point is to calibrate against what the
// camera sees right now. `-frames:v 1` exits ffmpeg on its own the instant
// it has a frame; the timeout below only matters if the RTSP connect
// itself hangs (bad credentials, camera offline), and SIGKILLing that is
// safe -- unlike stopRecording's SIGINT requirement, there's no in-progress
// container to corrupt, just a single already-complete-or-nonexistent PNG.
const SNAPSHOT_TIMEOUT_MS = 10000;

// Every calibration snapshot currently sitting in the OS tmpdir,
// undiscarded -- tracked so app quit can sweep them up (see
// discardAllSnapshots, called from main.js's before-quit). Real gap found
// 2026-09-03: a snapshot from a real, live (and, that day, non-court-
// facing) camera was left behind when its calibration modal was closed
// without Save or Cancel actually running -- normally harmless leftover
// temp-file clutter, but a live camera snapshot can be a real, private
// frame, not just disposable data, so this shouldn't wait for the OS to
// eventually clean /tmp on its own.
const outstandingSnapshots = new Set();

export function grabSnapshot(camera) {
  const url = authenticatedStreamUri(camera);
  const outPath = path.join(os.tmpdir(), `pic-vision-snapshot-${camera.id}-${Date.now()}.png`);
  const args = ["-y", "-rtsp_transport", rtspTransportFor(camera), "-i", url, "-frames:v", "1", "-f", "image2", outPath];
  const proc = spawn(FFMPEG, args, { stdio: ["ignore", "ignore", "pipe"] });
  let stderrTail = "";
  proc.stderr.on("data", (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-4000);
  });

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => proc.kill("SIGKILL"), SNAPSHOT_TIMEOUT_MS);
    proc.on("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0 || !existsSync(outPath)) {
        reject(new Error(lastStderrLine(stderrTail, "Could not get a snapshot from the camera (timed out or offline)")));
        return;
      }
      outstandingSnapshots.add(outPath);
      resolve({ path: outPath, base64: readFileSync(outPath).toString("base64") });
    });
  });
}

export function discardSnapshot(snapshotPath) {
  outstandingSnapshots.delete(snapshotPath);
  try {
    if (snapshotPath) unlinkSync(snapshotPath);
  } catch {
    // best-effort cleanup of a tmpdir file -- not worth failing over
  }
}

// Called from main.js's before-quit, alongside stopAllRecordings -- a
// calibration snapshot abandoned mid-flow (window closed without Save or
// Cancel) shouldn't linger in /tmp indefinitely, especially one pulled
// from a real, live camera.
export function discardAllSnapshots() {
  for (const p of outstandingSnapshots) discardSnapshot(p);
}

// Sample-clip cameras (2026-09-03, ManualAddDialog's "sample clip" source
// type -- a real camera pointed at a real court hasn't reliably been
// available, see the day's progress notes) stand in for a live camera
// with a single uploaded video file. Calibration needs a frame from *that*
// file instead of a live RTSP pull -- `-ss` seeks before decoding (fast,
// no need to read the whole file), same `-frames:v 1` grab as
// grabSnapshot, same tmpdir output convention.
export function probeDuration(filePath) {
  const result = spawnSync(FFPROBE, [
    "-v", "error", "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1", filePath,
  ], { encoding: "utf8" });
  const seconds = parseFloat(result.stdout);
  return Number.isFinite(seconds) ? seconds : 0;
}

// How many frames actually arrived per second, from raw packet timestamps.
//
// Replaces a median-of-gaps estimate (`fps = 1 / median(gap)`) that was
// chosen to solve one real problem and turned out to create a worse one.
//
// The problem it solved: an RTSP stream ramps up, so the first second
// carries fewer packets while the connection settles. Averaging naively
// over that (frames / total span) under-read a genuine 30fps camera as
// 24.9 -- reported to a venue as "your network is dropping frames" when
// nothing was wrong. The median ignores that slow start, since it only
// cares which gap is typical, not how many outliers surround it.
//
// The problem it created: a median is blind to a BIMODAL gap pattern, and
// picks whichever gap is more common rather than the true average. A
// stream whose packet spacing genuinely alternates -- 20ms, 47ms, 20ms,
// 47ms, averaging 33.3ms per frame, a true ~30fps -- has its median sitting
// on the 20ms side, reading ~50fps. Found live: Diagnostics measured the
// same physical camera (declaring 30fps the entire time) at 51.55fps one
// heartbeat and 49fps a few hours later, on a camera nothing else suggests
// is actually running that fast (PIC-150, 2026-09-18).
//
// The fix keeps the slow-start correction but gets it from trimming a
// warm-up window off the front, not from picking a "typical" gap: discard
// the packets within WARMUP_SEC of the very first one, then take frames
// over the remaining span. Frames-over-span is immune to the ORDER of
// gaps -- an alternating 20/47ms pattern and a steady 33.3ms pattern give
// the same answer, because both spend the same total time on the same
// number of frames. Only trims when there's enough left to be confident;
// a short probe isn't crippled by discarding a whole second of it.
//
// A genuine stall in the middle of the sample (not at the start) still
// pulls the reading down under this method, where a median would have
// hidden it entirely -- treated as correct behaviour, not a regression:
// frames that didn't arrive are exactly what this number exists to catch.
const WARMUP_SEC = 1.0;
const MIN_TRIMMED_SPAN_SEC = 2.0;
const MIN_TRIMMED_PACKETS = 10;

export function estimateFpsFromPacketTimes(times) {
  if (!Array.isArray(times) || times.length < 10) return null;
  const sorted = [...times].sort((a, b) => a - b);
  const totalSpan = sorted[sorted.length - 1] - sorted[0];
  if (!(totalSpan > 0)) return null;

  const warmupCutoff = sorted[0] + WARMUP_SEC;
  const trimmed = sorted.filter((t) => t >= warmupCutoff);
  const trimmedSpan = trimmed.length ? trimmed[trimmed.length - 1] - trimmed[0] : 0;
  const useTrimmed = trimmed.length >= MIN_TRIMMED_PACKETS && trimmedSpan >= MIN_TRIMMED_SPAN_SEC;

  const sample = useTrimmed ? trimmed : sorted;
  const span = useTrimmed ? trimmedSpan : totalSpan;
  if (!(span > 0)) return null;

  const fps = (sample.length - 1) / span;
  return 1 <= fps && fps <= 240 ? fps : null;
}

// Reads what a stream is actually sending -- codec, resolution, frame rate
// and bitrate -- by sampling a few seconds of it.
//
// Needed because only ONVIF cameras report a profile. An RTSP-added camera
// and a sample clip have no such source, so without this they'd show
// nothing and, worse, skip the frame-rate guard entirely (ADR-087) -- the
// exact gap that lets a venue run at 15fps unnoticed.
//
// rtspProbe.js deliberately avoided decoding because bundling ffmpeg was
// "a real packaging concern for something shipped to venue owners"; that
// stopped being true when binaries.js started shipping it (ADR-084).
//
// Counting packets, never decoding frames: no pixels are read, so it stays
// cheap and can never produce an image (see the standing rule about not
// grabbing live frames from real cameras during testing). Bitrate comes
// from the packet sizes for the same reason -- a live stream usually
// reports no bit_rate in its container metadata at all.
//
// Async, not spawnSync: this holds a live connection for several seconds
// and the main process is single-threaded -- a sync version froze the whole
// UI, window controls included, for the duration.
export function measureStreamProfile(uri, { seconds = 5, timeoutMs = 20_000, transport = "tcp" } = {}) {
  const isLive = /^rtsps?:\/\//i.test(uri);
  return new Promise((resolve) => {
    const proc = spawn(FFPROBE, [
      "-v", "error",
      // Only meaningful for a live stream. A finished recording or an
      // uploaded sample clip is a plain file -- no transport, and it reads
      // in milliseconds rather than holding a connection open.
      ...(isLive ? ["-rtsp_transport", transport] : []),
      "-i", uri,
      "-select_streams", "v:0",
      "-read_intervals", `%+${seconds}`,
      "-show_entries", "stream=codec_name,width,height:packet=pts_time,size",
      "-of", "json",
    ], { stdio: ["ignore", "pipe", "ignore"] });

    let out = "";
    const timer = setTimeout(() => proc.kill("SIGKILL"), timeoutMs);
    proc.stdout.on("data", (chunk) => { out += chunk.toString(); });
    proc.on("error", () => { clearTimeout(timer); resolve(null); });
    proc.on("close", () => {
      clearTimeout(timer);
      let parsed;
      try {
        parsed = JSON.parse(out);
      } catch {
        return resolve(null);
      }
      const stream = parsed.streams?.[0] ?? {};
      const packets = parsed.packets ?? [];
      const times = packets.map((pk) => Number(pk.pts_time))
        .filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
      if (times.length < 10) return resolve(null); // too little to conclude anything

      // See estimateFpsFromPacketTimes's own comment for why this isn't a
      // median-of-gaps anymore (PIC-150): that estimate read a steady
      // ~30fps camera as high as 51.55fps when its packet spacing happened
      // to alternate rather than stay even.
      const fps = estimateFpsFromPacketTimes(times);
      if (fps == null) return resolve(null);

      const bits = packets.reduce((sum, pk) => sum + (Number(pk.size) || 0), 0) * 8;
      // The window those bits arrived over. Restored 2026-09-19: PIC-150
      // moved the fps maths into estimateFpsFromPacketTimes and deleted
      // this line with the old estimator, but the bitrate below still
      // referenced it -- so every call threw `ReferenceError: span is not
      // defined` from inside the ffprobe close handler, where nothing
      // catches it, and the packaged app died on launch with an uncaught
      // exception dialog.
      //
      // Deliberately the TOTAL span, not the trimmed one the fps estimate
      // uses: `bits` counts every packet, so pairing it with a window that
      // drops the first second would over-report the rate.
      const span = times[times.length - 1] - times[0];
      const positive = (v) => (Number.isFinite(v) && v > 0 ? v : null);
      resolve({
        codec: stream.codec_name ? String(stream.codec_name).toUpperCase() : null,
        width: positive(Number(stream.width)),
        height: positive(Number(stream.height)),
        fps: Math.round(fps * 100) / 100,
        // A zero-length span drops the bitrate alone rather than the whole
        // profile. The old code bailed out of the entire measurement on
        // `span <= 0`, taking codec/resolution/fps with it; those are
        // perfectly good without it, and fps has its own guard now.
        bitrateKbps: span > 0 ? positive(Math.round(bits / span / 1000)) : null,
      });
    });
  });
}

// Frame rate alone, for callers that only need to re-check that one number
// (a finished recording, or topping up an ONVIF camera that reports
// everything except its rate).
export async function measureStreamFps(uri, opts) {
  return (await measureStreamProfile(uri, opts))?.fps ?? null;
}


export function grabFrameFromFile(filePath, atSec) {
  const outPath = path.join(os.tmpdir(), `pic-vision-snapshot-${Date.now()}.png`);
  const args = ["-y", "-ss", String(atSec), "-i", filePath, "-frames:v", "1", "-f", "image2", outPath];
  const result = spawnSync(FFMPEG, args, { encoding: "utf8" });
  if (result.status !== 0 || !existsSync(outPath)) {
    throw new Error(lastStderrLine(result.stderr, `Could not read a frame at ${atSec}s from ${path.basename(filePath)}`));
  }
  outstandingSnapshots.add(outPath);
  return { path: outPath, base64: readFileSync(outPath).toString("base64"), atSec };
}

export function isRecording(cameraId) {
  return active.has(cameraId);
}

/** Any camera recording on this PC: an update never installs then (updater.js). */
export function anyRecording() {
  return active.size > 0;
}

export function recordingStatus(cameraId) {
  const rec = active.get(cameraId);
  return rec ? { recording: true, outDir: rec.main.outDir, startedAt: rec.startedAt } : { recording: false };
}

// How long to wait before trusting a start actually worked. Real gap
// found and fixed 2026-09-01: this used to return immediately after
// spawning, so a fast failure (wrong codec/container, bad auth, camera
// offline) reported "recording started" to the UI and then silently
// reverted to "Start recording" seconds later with no explanation once
// ffmpeg actually exited -- confusing, looked like a UI bug rather than
// a real, diagnosable ffmpeg error. Caught by testing against a real
// failure (the pcm_alaw/MP4 bug above), not assumed.
const STARTUP_GRACE_MS = 2000;

// A camera stream that drops mid-game (Wi-Fi blip, router or camera
// restart) used to end the recording for good: ffmpeg exited, nothing
// restarted it, nothing said so, and the rest of the game was lost
// (found 2026-09-24). Now the recording reconnects on its own, into the
// same folder, numbering on from the last piece, so the game keeps its one
// session and one link; it keeps trying until the recording is stopped.
export const RECONNECT_DELAYS_MS = [5_000, 10_000, 20_000, 30_000]; // then every 30s
// Treated as reconnected once a restarted ffmpeg has run this long.
const RECONNECTED_AFTER_MS = 10_000;
// ffmpeg gives up on a stream that goes silent after this, instead of
// hanging forever on a dead TCP connection (rtsp demuxer -timeout, in
// microseconds; ffmpeg 5+).
const STREAM_TIMEOUT_US = 15_000_000;

export function reconnectDelayMs(attempt) {
  return RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)];
}

/** The number the next piece of a recording should get: one after the highest there. */
export function nextSegmentNumber(fileNames) {
  let max = -1;
  for (const f of fileNames) {
    const m = /^session-(\d+)\.mkv$/.exec(f);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

// `slot` is `record.main` or `record.sub` -- the piece of per-stream state
// (proc/outDir/stderrTail/retryTimer) this ffmpeg actually belongs to. A
// dual-stream camera (Stage 1 of the dual-stream plan) runs this twice
// concurrently, once per slot, against two different RTSP URLs from the
// same physical camera.
function spawnSegmenter(cameraId, slotName, url, slot, transport = "tcp") {
  const start = nextSegmentNumber(existsSync(slot.outDir) ? readdirSync(slot.outDir) : []);
  // .mkv, not TECH_SPEC.md §1.2's literal .mp4 -- real bug caught by
  // actually running this against a real camera (2026-09-01), not by
  // copying the spec's example verbatim: the Tapo C200 streams pcm_alaw
  // audio, and MP4 has no codec tag for that (ffmpeg: "Could not find
  // tag for codec pcm_alaw in stream #1... Could not write header").
  // TECH_SPEC.md's own prose already says pcm_alaw requires MKV -- its
  // filename in the example command just didn't reflect that. Confirmed
  // fixed against this exact camera: real 1080p h264+pcm_alaw file,
  // ffprobe-valid, before this was trusted. (Also why the sub-stream here
  // needs no special audio handling despite a real pcm_mulaw/MP4 failure
  // hit while *testing* dual capture standalone, 2026-10-08 -- that was
  // an artifact of the throwaway test script using .mp4; production has
  // always used .mkv, which doesn't have this limitation at all.)
  // A sub-stream slot with a liveDir also writes the live view's pieces
  // (liveOutput.js). A folder we can't make never costs the recording: it
  // just records without them, exactly as before.
  let liveDir = slot.liveDir ?? null;
  if (liveDir) {
    try {
      mkdirSync(liveDir, { recursive: true });
    } catch {
      liveDir = null;
    }
  }
  const args = [
    "-rtsp_transport", transport,
    "-timeout", String(STREAM_TIMEOUT_US),
    "-i", url,
    "-use_wallclock_as_timestamps", "1",
    ...recordingOutputArgs({ outDir: slot.outDir, startNumber: start, segmentSeconds: SEGMENT_MINUTES * 60, liveDir }),
  ];
  const proc = spawn(FFMPEG, args, { stdio: [IS_WINDOWS ? "pipe" : "ignore", "ignore", "pipe"] });
  noteSegmenterStart(slot.outDir, start, Date.now());
  // An EPIPE here means ffmpeg already exited; nothing is left to stop.
  proc.stdin?.on("error", () => {});
  slot.proc = proc;
  if (proc.pid) {
    rememberProcess(cameraId, slotName, proc.pid, slot.outDir);
    proc.once("exit", () => forgetProcess(cameraId, slotName, proc.pid));
  }
  slot.stderrTail = "";
  proc.stderr.on("data", (chunk) => {
    slot.stderrTail = (slot.stderrTail + chunk.toString()).slice(-4000); // last ~4KB, enough for a real error
  });
  return proc;
}

function lastError(slot, code) {
  return lastStderrLine(slot.stderrTail, `ffmpeg exited (code ${code})`);
}

// The stream dropped after the recording had started: log it once, then
// retry until it comes back or the recording is stopped. `record` carries
// the shared stopping/interruptions state across both slots of a
// dual-stream camera; `slot` is the specific stream (main or sub) that
// actually dropped.
function reconnect(cameraId, slotName, url, slot, record, cameraLabel, reason, transport, attempt = 0) {
  if (record.stopping) return;
  if (attempt === 0) {
    record.interruptions += 1;
    logEvent("recording_interrupted", msg("log.streamLost", { label: cameraLabel, slot: slotName }), reason);
    reportStreamEvent({ cameraId, slot: slotName, kind: "lost", reason });
  }
  slot.proc = null;
  slot.retryTimer = setTimeout(() => {
    slot.retryTimer = null;
    if (record.stopping) return;
    const proc = spawnSegmenter(cameraId, slotName, url, slot, transport);
    const healthy = setTimeout(() => {
      if (slot.proc === proc && !record.stopping) {
        logEvent("recording_resumed", msg("log.streamResumed", { label: cameraLabel, slot: slotName }), slot.outDir);
        reportStreamEvent({ cameraId, slot: slotName, kind: "resumed" });
      }
    }, RECONNECTED_AFTER_MS);
    const startedAt = Date.now();
    proc.on("exit", (code) => {
      clearTimeout(healthy);
      if (slot.proc !== proc || record.stopping) return;
      // Ran a while, then dropped again: a new interruption. Died straight
      // away: the camera still isn't there -- keep trying, a bit slower.
      if (Date.now() - startedAt >= RECONNECTED_AFTER_MS) reconnect(cameraId, slotName, url, slot, record, cameraLabel, lastError(slot, code), transport, 0);
      else reconnect(cameraId, slotName, url, slot, record, cameraLabel, lastError(slot, code), transport, attempt + 1);
    });
  }, reconnectDelayMs(attempt));
}

// A stream that hangs without exiting (no new video, process still alive)
// never reaches the reconnect above, which only an exit starts: found when
// 三重館's sub-stream recorded 3 seconds of a 5-minute stretch (2026-12-06).
// Each running stream's files must keep growing; one that stops for
// STALL_AFTER_MS is ended, and its own exit handler reconnects it.
const STALL_CHECK_MS = 10_000;

function slotBytes(dir) {
  let total = 0;
  try {
    for (const f of readdirSync(dir)) if (SEGMENT_RE.test(f)) total += statSync(path.join(dir, f)).size;
  } catch {
    return 0;
  }
  return total;
}

function watchForStalls(record, now = Date.now()) {
  if (record.stopping) return;
  for (const slot of [record.main, record.sub]) {
    const proc = slot?.proc;
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) {
      if (slot) slot.growth = null;
      continue;
    }
    if (slot.growth?.proc !== proc) slot.growth = { proc, watch: null };
    const { watch, stalled } = checkGrowth(slot.growth.watch, slotBytes(slot.outDir), now);
    slot.growth.watch = watch;
    if (!stalled) continue;
    slot.stderrTail += `\nNo new video for ${STALL_AFTER_MS / 1000} s: restarting this stream.`;
    slot.growth = null;
    // Forcefully: a hung ffmpeg may never act on a polite stop, and its file has stopped growing anyway.
    proc.kill("SIGKILL");
  }
}

// `resumeInto`: carry on in an existing recording's folder rather than
// start a new one -- after an app restart in the middle of a booking
// (bookingRecordings.js). Pieces number on from the last one there, the
// same way a dropped stream reconnects, so it stays one recording, one
// session, one link.
export function startRecording(camera, options = {}) {
  if (active.has(camera.id)) throw new Error(tm("main.rec.already"));
  // A live view running on its own holds one of the camera's connections;
  // it lets go first (liveStream.js). Nobody watching: no wait, same path as before.
  const waitForLiveView = recordingHooks.beforeStart(camera.id);
  if (waitForLiveView) return waitForLiveView.then(() => startRecordingNow(camera, options));
  return startRecordingNow(camera, options);
}

function startRecordingNow(camera, { resumeInto = null } = {}) {
  if (active.has(camera.id)) throw new Error(tm("main.rec.already"));
  // A low frame rate halves detection, so refuse below 25 fps by default.
  // The operator may enable a per-camera recording override; either low-fps
  // case returns a warning that travels with the recording result.
  const frameRateWarning = assertUsableFrameRate(camera, { recording: true });
  if (frameRateWarning) logEvent("recording_low_fps", frameRateWarning);

  const outDir = resumeInto ?? path.join(cameraRecordingsDir(camera), new Date().toISOString().replace(/[:.]/g, "-"));
  mkdirSync(outDir, { recursive: true });

  // Dual-stream (Stage 2 of the dual-stream plan): a camera whose
  // sub-profile was actually resolved by ONVIF (Stage 1) also records its
  // lower-res stream concurrently, into its own sibling folder -- never
  // uploaded whole (pipeline.js keeps pointing at the main outDir below,
  // unchanged), kept purely so a later step can selectively pull high-res
  // segments out of the main recording once rally timestamps are known.
  // Gated on subStreamUri's mere presence rather than a separate opt-in
  // flag: Stage 1 only ever populates it when ONVIF actually confirmed a
  // usable second profile, which is already the right signal for whether
  // this is worth attempting -- a separate remote-controlled flag can be
  // added later if that ever needs to be overridden, but nothing needs it
  // yet.
  // A resumed recording that already chose the local 720p sibling must not
  // start a newly discovered camera sub-stream into that same folder.
  const hasSubStream = Boolean(camera.subStreamUri) && !hasLocalProxy(outDir);
  const subOutDir = hasSubStream ? `${outDir}-sub` : null;
  if (hasSubStream) mkdirSync(subOutDir, { recursive: true });
  prepareLocalProxy(camera, outDir, { resuming: Boolean(resumeInto) });

  const startedAt = new Date().toISOString();
  const main = { proc: null, outDir, stderrTail: "", retryTimer: null };
  const sub = hasSubStream
    ? { proc: null, outDir: subOutDir, stderrTail: "", retryTimer: null, liveDir: canLiveView(camera) ? liveDirFor(camera.id) : null }
    : null;
  const record = { main, sub, startedAt, stopping: false, interruptions: 0 };
  const transport = rtspTransportFor(camera);
  const proc = spawnSegmenter(camera.id, "main", authenticatedStreamUri(camera), main, transport);
  active.set(camera.id, record);
  record.stallTimer = setInterval(() => watchForStalls(record), STALL_CHECK_MS);

  // The sub-stream's own startup/reconnect handling is deliberately
  // simpler than main's below: it never fails or blocks the overall
  // recording-start, since main is what everything downstream (pipeline
  // upload, the pipeline's own detection input) actually depends on today.
  // A camera that can't get its sub-stream going just records main-only,
  // same as a camera with no sub-profile at all -- a missing future
  // high-res re-upload is a degraded outcome, not a failed recording.
  if (hasSubStream) {
    const subUrl = authenticatedSubStreamUri(camera);
    const subTransport = rtspTransportFor(camera, "sub");
    const subProc = spawnSegmenter(camera.id, "sub", subUrl, sub, subTransport);
    subProc.on("exit", (code) => {
      if (sub.proc !== subProc || record.stopping) return;
      reconnect(camera.id, "sub", subUrl, sub, record, camera.label, lastError(sub, code), subTransport);
    });
  }

  return new Promise((resolve, reject) => {
    let started = false;
    const timer = setTimeout(() => {
      started = true;
      if (resumeInto) logEvent("recording_resumed", msg("log.resumedAfterRestart", { label: camera.label }), outDir);
      else logEvent("recording_started", msg("log.recordingStarted", { label: camera.label }), outDir);
      resolve(frameRateWarning ? { outDir, startedAt, frameRateWarning } : { outDir, startedAt });
    }, STARTUP_GRACE_MS);
    proc.on("exit", (code) => {
      clearTimeout(timer);
      if (main.proc !== proc || record.stopping) return; // stopRecording's own SIGINT, or already replaced
      if (started) {
        // Dropped mid-recording: reconnect, same folder, same session.
        reconnect(camera.id, "main", authenticatedStreamUri(camera), main, record, camera.label, lastError(main, code), transport);
        return;
      }
      // Died before the grace period: a real start failure (bad address,
      // wrong password, camera offline) -- say so rather than retry.
      if (active.get(camera.id) === record) active.delete(camera.id);
      const reason = lastError(main, code);
      logEvent("recording_failed", msg("log.recordingFailed", { label: camera.label }), reason);
      reject(new Error(reason));
    });
  });
}

// Ask a recording ffmpeg we spawned to finish its segment and exit.
// SIGINT where signals exist. On Windows `kill("SIGINT")` is a hard
// TerminateProcess -- exactly the stop ADR-031 forbids -- so ffmpeg's own
// "q" on stdin is the clean channel there (stdin is piped for that reason).
function requestCleanStop(proc) {
  if (!IS_WINDOWS) {
    proc.kill("SIGINT");
    return;
  }
  try {
    proc.stdin.write("q");
    proc.stdin.end();
  } catch {
    proc.kill();
  }
}

// On Windows ffmpeg reads "q" only between blocking calls, so a stop that
// arrives while it is still trying to connect waits out that attempt (~15 s
// to a camera that isn't answering) -- and a wedged one would wait forever,
// which on a signal-capable platform can't happen. Past this the process is
// terminated: a damaged last segment is the lesser evil next to a recording
// that can never be stopped. 0 disables the fallback (POSIX, where SIGINT
// always lands).
const STOP_GRACE_MS = IS_WINDOWS ? 20_000 : 0;

// Stop one ffmpeg the clean way and resolve when it has actually exited.
// `clean` and `graceMs` are parameters only so the fallback is testable on
// any platform.
export function stopProcess(proc, { clean = requestCleanStop, graceMs = STOP_GRACE_MS } = {}) {
  return new Promise((resolve) => {
    let timer = null;
    proc.once("exit", () => {
      if (timer) clearTimeout(timer);
      resolve();
    });
    clean(proc);
    if (graceMs > 0) {
      timer = setTimeout(() => {
        if (proc.exitCode === null && proc.signalCode === null) {
          logEvent("recording_stop_forced", msg("log.stopForced", { seconds: graceMs / 1000 }));
          proc.kill();
        }
      }, graceMs);
    }
  });
}

// Clean stop only -- SIGINT (stdin "q" on Windows), never SIGKILL (ADR-031: a hard kill was
// observed to corrupt the output container). ffmpeg finalizes the
// current segment on SIGINT and exits on its own; this resolves once
// that actually happens rather than assuming it did. A recording that is
// between reconnect attempts has no ffmpeg running: it just stops trying.
//
// Only the FIRST caller gets `stopped: true` (2026-09-29). A booking can now
// be stopped from two places at once -- the machine's own end-of-booking
// timer and the console's stop -- and whoever gets `stopped: true` is the
// one that sends the recording. Both getting it would send it twice.
export function stopRecording(cameraId) {
  const rec = active.get(cameraId);
  if (!rec) return Promise.resolve({ stopped: false });
  if (rec.stopPromise) return rec.stopPromise.then(() => ({ stopped: false }));
  rec.stopPromise = stopActiveRecording(cameraId, rec);
  return rec.stopPromise;
}

// Stops both slots of a dual-stream camera together -- one Start/Stop
// control for the whole camera, not two independent ones. The sub-stream
// stopping cleanly or not doesn't change the public result below: main's
// outDir/measureFrom is the only thing any caller (pipeline.js, the UI)
// has ever depended on, unchanged by Stage 2.
function stopActiveRecording(cameraId, rec) {
  rec.stopping = true;
  clearInterval(rec.stallTimer);
  if (rec.main.retryTimer) clearTimeout(rec.main.retryTimer);
  if (rec.sub?.retryTimer) clearTimeout(rec.sub.retryTimer);

  const stopSlot = (slot) => {
    const proc = slot.proc;
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
    return stopProcess(proc);
  };

  return Promise.all([stopSlot(rec.main), rec.sub ? stopSlot(rec.sub) : Promise.resolve()]).then(() => {
    if (active.get(cameraId) === rec) active.delete(cameraId);
    logEvent("recording_stopped", msg("log.recordingStopped"), rec.main.outDir);
    recordingHooks.afterStop(cameraId);
    // Free, and better evidence than probing the live stream: this is
    // exactly what got captured and what the pipeline will be given. Also
    // how an RTSP camera's rate stays current after someone changes it in
    // the camera's own settings -- nothing else would ever notice.
    return { stopped: true, outDir: rec.main.outDir, measureFrom: newestSegment(rec.main.outDir) };
  });
}

/** Every folder being recorded into right now -- never to be cleaned up. */
export function activeRecordingDirs() {
  const dirs = [];
  for (const rec of active.values()) {
    dirs.push(rec.main.outDir);
    if (rec.sub) dirs.push(rec.sub.outDir);
    if (hasLocalProxy(rec.main.outDir)) dirs.push(localProxyDir(rec.main.outDir));
  }
  return new Set(dirs);
}

/** Where a camera is recording right now, or null. */
export function activeOutDir(cameraId) {
  return active.get(cameraId)?.main.outDir ?? null;
}

// Which directory actually gets uploaded for a recording folder. Stage 2's
// whole reason for recording a sub-stream is so IT reaches the cloud --
// main stays local-only, full-res, for a later selective re-upload once
// rally timestamps are known (Stage 5) -- so every upload path (autoSplit's
// chunking, and a whole-recording send) must read from here, never
// straight from a main outDir. Derived purely from the path (does
// `${outDir}-sub` exist on disk), not from the in-memory `active` map, so
// it works identically for a live recording and a finished, stopped one --
// everything upload-related already only ever has a main outDir in hand
// (started.outDir, note.outDir, activeOutDir()), by long-standing
// convention this keeps rather than changes.
//
// The sibling existing is not enough (2026-10-28): startRecording creates
// it before the sub-stream has connected, so a camera whose sub-stream
// never came up left an empty folder that won every time -- nothing was
// uploaded and the session got no clips, while main recorded fine. So:
//   - once auto-split has made a part in either folder, stay with that one
//     (part numbering and the high-res fetch read one folder per recording);
//   - before that, use the sub-stream only while it keeps up with main (it
//     may trail by the one segment it connected later), else main.
// Uploading main costs bandwidth (~2-3x per part), not correctness: the pod
// takes any resolution, and the high-res fetch re-trims main either way.
export function uploadDirFor(outDir) {
  const subDir = `${outDir}-sub`;
  if (hasLocalProxy(outDir)) return subDir;
  if (!existsSync(subDir)) return outDir;
  if (existsSync(partsDir(subDir))) return subDir;
  if (existsSync(partsDir(outDir))) return outDir;
  return segmentCount(subDir) >= segmentCount(outDir) - 1 ? subDir : outDir;
}

function segmentCount(dir) {
  try {
    return readdirSync(dir).filter((f) => SEGMENT_RE.test(f)).length;
  } catch {
    return 0;
  }
}

// Is `pid` still one of OUR recordings? Checked against its command line,
// not just "is something running with that number": the OS reuses process
// numbers, and after a reboot this one could belong to anything.
function isOurRecordingProcess(pid, outDir) {
  try {
    process.kill(pid, 0);
  } catch {
    return false; // not running (or not ours to signal)
  }
  return commandLineHasDir(commandLineOf(pid), outDir);
}

// The full command line of `pid`, or "" when it can't be read.
function commandLineOf(pid) {
  const cmd = IS_WINDOWS
    ? spawnSync("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`,
      ], { encoding: "utf8", windowsHide: true, timeout: 10_000 })
    : spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" });
  return cmd.status === 0 ? cmd.stdout : "";
}

async function waitForExit(pid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

/**
 * Stop any recording a crashed run of the app left behind. Call once at
 * launch, before anything can start a recording.
 *
 * Stopped the clean way (SIGINT) so ffmpeg finishes its current piece --
 * a hard kill damages the file (ADR-031) -- with a hard kill only if it
 * ignores that. Returns what was stopped, so the caller can decide what
 * each recording should become (bookingRecordings.js).
 */
// `entries` defaults to what the previous run left; a test passes its own.
export async function cleanUpOrphanedRecordings({ graceMs = 15_000, entries = leftFromLastRun } = {}) {
  const stopped = [];
  for (const [cameraId, entry] of Object.entries(entries)) {
    // "main" and "sub" -- a dual-stream camera (Stage 2) left behind two
    // independent ffmpeg processes, not one; both need finding and stopping.
    for (const slotName of ["main", "sub"]) {
      const slot = entry?.[slotName];
      if (!slot?.pid || !slot.outDir) continue;
      if (active.get(cameraId)?.[slotName]?.proc?.pid === slot.pid) continue; // can't be: a new run's ffmpeg has a new pid
      if (!isOurRecordingProcess(slot.pid, slot.outDir)) continue;
      try {
        // An orphan's stdin pipe died with the app that owned it, so on
        // Windows there is no clean channel left: this is a hard stop
        // there. Matroska segments tolerate it far better than MP4 did.
        process.kill(slot.pid, "SIGINT");
        if (!(await waitForExit(slot.pid, graceMs))) process.kill(slot.pid, "SIGKILL");
      } catch {
        // Exited between the check and the signal: nothing left to stop.
      }
      logEvent("recording_orphan_stopped", msg("log.orphanStopped"), slot.outDir);
      stopped.push({ cameraId, outDir: slot.outDir });
    }
  }
  for (const key of Object.keys(entries)) delete entries[key];
  return stopped;
}

export function stopAllRecordings() {
  return Promise.all([...active.keys()].map(stopRecording));
}

// The most recently written segment of a finished session, for measuring
// the frame rate actually captured. Null when nothing landed (a recording
// that failed immediately).
export function newestSegment(outDir) {
  try {
    const segs = readdirSync(outDir).filter((f) => /^session-\d+\.mkv$/.test(f)).sort();
    return segs.length ? path.join(outDir, segs[segs.length - 1]) : null;
  } catch {
    return null;
  }
}

// Every past (and current) recording session for a camera -- PIC-68's
// cloud-pipeline trigger needs something to list and pick from, since
// nothing before this tracked recordings anywhere but the filesystem
// itself. One entry per outDir this module has ever created for this
// camera (cameraRecordingsDir(camera)/<ISO timestamp>/), newest first.
export function listRecordings(camera) {
  // A sample-clip camera (2026-09-03) has exactly one "recording": the
  // file it was added with. No segments, nothing to concatenate -- the
  // cloud-pipeline row's "dir" is just where cloud_job/ output lands
  // alongside it.
  if (camera.connectionType === "sampleClip") {
    if (!camera.sampleClipPath || !existsSync(camera.sampleClipPath)) return [];
    return [{
      name: path.basename(camera.sampleClipPath),
      dir: path.dirname(camera.sampleClipPath),
      segments: 1,
      recording: false,
    }];
  }

  const cameraDir = cameraRecordingsDir(camera);
  if (!existsSync(cameraDir)) return [];
  // .main.outDir, not .outDir -- Stage 2 nested `active`'s per-camera value
  // under main/sub, and this had been left reading the old flat shape,
  // which made it always undefined: a dual-stream OR single-stream
  // camera's recordings list would never mark anything as `recording: true`.
  const activeOutDir = active.get(camera.id)?.main.outDir;
  return readdirSync(cameraDir)
    // A dual-stream camera's sub-stream sibling (<recording>-sub, Stage 2)
    // lives right next to its main folder here, not nested inside it --
    // without this it would show up as its own extra, fake "recording",
    // one row where there should be one.
    .filter((name) => statSync(path.join(cameraDir, name)).isDirectory() && !name.endsWith("-sub"))
    .map((name) => {
      const dir = path.join(cameraDir, name);
      const segments = readdirSync(dir).filter((f) => /^session-\d+\.mkv$/.test(f));
      // Parts auto-split has already sent (autoSplit.js): each is its own
      // cloud job, so the screen shows one row per part instead of the
      // whole recording's single Send button. uploadDirFor, not dir
      // directly: a dual-stream camera's parts live under its sub-stream
      // sibling (Stage 2, uploadDirFor's own doc comment) -- reading `dir`
      // itself here would show this recording as having no parts at all,
      // even while auto-split is actively sending them from next door.
      const parts = listParts(uploadDirFor(dir)).map((p) => ({ name: p.name, dir: p.dir, segments: p.segments.length, recording: false }));
      return { name, dir, segments: segments.length, recording: dir === activeOutDir, parts };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}
