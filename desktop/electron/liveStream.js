// The console's live view of a camera (2026-12-03): while someone in the
// console is watching, send the camera's live pieces (liveOutput.js) to the
// cloud, where the console plays them.
//
// Where the pieces come from:
//   - recording: the recording's own sub-stream ffmpeg already writes them,
//     so nothing extra touches the camera (many allow only 2 connections);
//   - not recording: a live-only ffmpeg on the sub-stream, `-c copy`, which
//     lets go of the camera before a recording starts and comes back after.
//
// The console renews a 90-second lease while its viewer is open; no renewal
// (tab closed, network gone) and everything here stops by itself. Nothing is
// kept: pieces roll over on disk, and the bucket deletes its copies after a day.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FFMPEG } from "./binaries.js";
import { activeOutDir, authenticatedSubStreamUri, rtspTransportFor } from "./capture.js";
import { consoleFetch, uploadFile } from "./consoleApi.js";
import { LIVE_PIECE_RE, LIVE_PLAYLIST, canLiveView, liveDirFor, parsePlaylist, recordingHooks, standaloneOutputArgs } from "./liveOutput.js";

export const LEASE_MS = 90_000;
const TICK_MS = 1_000;
// A viewer joining a camera that has been recording for hours starts near now, not at the oldest piece on disk.
const FIRST_PIECES = 3;
// The playlist the viewer reads lists this many of the newest pieces: 20 s, so the console's player can sit a
// cushion behind the newest one (LiveViewModal.tsx) and still have pieces in front of it.
export const PLAYLIST_PIECES = 10;
const RESTART_DELAY_MS = 3_000;
// Some cameras free a connection slot a moment after the client closes it.
const RELEASE_SETTLE_MS = 500;
const STREAM_TIMEOUT_US = 10_000_000;
const UPLOAD_PLAYLIST = "upload.m3u8";

// cameraId -> session
const sessions = new Map();

/** Start (or renew) the live view of `camera`. Idempotent: the console sends it again every 30 s while watching. */
export function startConsoleLiveView(camera, now = Date.now()) {
  if (!canLiveView(camera)) throw new Error("live view needs the camera's H.264 sub-stream");
  const existing = sessions.get(camera.id);
  if (existing) {
    existing.until = now + LEASE_MS;
    existing.camera = camera;
    return { live: true, renewed: true };
  }
  const s = { camera, until: now + LEASE_MS, proc: null, handingOver: false, restartTimer: null, busy: false, sent: new Set(), window: [], seq: 0, lastNumber: null, discontinuities: 0 };
  sessions.set(camera.id, s);
  if (!activeOutDir(camera.id)) startStandalone(s);
  s.timer = setInterval(() => {
    tick(s).catch((err) => console.error(`[live] ${camera.label}: ${err.message}`));
  }, TICK_MS);
  return { live: true, renewed: false };
}

export async function stopConsoleLiveView(cameraId) {
  const s = sessions.get(cameraId);
  if (!s) return { stopped: false };
  sessions.delete(cameraId);
  clearInterval(s.timer);
  clearTimeout(s.restartTimer);
  await stopStandalone(s);
  return { stopped: true };
}

/** App quit: let go of every camera. */
export function stopAllConsoleLiveViews() {
  return Promise.all([...sessions.keys()].map((id) => stopConsoleLiveView(id)));
}

export function isConsoleLiveViewOn(cameraId) {
  return sessions.has(cameraId);
}

function startStandalone(s) {
  if (s.proc || s.handingOver || !sessions.has(s.camera.id) || activeOutDir(s.camera.id)) return;
  const dir = liveDirFor(s.camera.id);
  try {
    mkdirSync(dir, { recursive: true });
  } catch (err) {
    console.error(`[live] ${s.camera.label}: ${err.message}`);
    return;
  }
  const proc = spawn(FFMPEG, [
    "-rtsp_transport", rtspTransportFor(s.camera, "sub"),
    "-timeout", String(STREAM_TIMEOUT_US),
    "-i", authenticatedSubStreamUri(s.camera),
    ...standaloneOutputArgs(dir),
  ], { stdio: ["ignore", "ignore", "ignore"] });
  s.proc = proc;
  proc.once("exit", () => {
    if (s.proc === proc) s.proc = null;
    // Dropped (camera hiccup, network): try again while someone still watches.
    if (!s.handingOver && sessions.get(s.camera.id) === s) s.restartTimer = setTimeout(() => startStandalone(s), RESTART_DELAY_MS);
  });
}

function stopStandalone(s) {
  const proc = s.proc;
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
  // Discard-only output: nothing to finish cleanly, unlike a recording.
  return new Promise((resolve) => {
    proc.once("exit", () => setTimeout(resolve, RELEASE_SETTLE_MS));
    proc.kill("SIGKILL");
  });
}

// A recording is about to connect: a live-only ffmpeg lets go first. The
// recording's own sub-stream then writes the pieces into the same folder.
recordingHooks.beforeStart = (cameraId) => {
  const s = sessions.get(cameraId);
  if (!s?.proc) return null;
  s.handingOver = true;
  clearTimeout(s.restartTimer);
  return stopStandalone(s).finally(() => {
    s.handingOver = false;
  });
};

// The recording stopped while someone still watches: back to live-only.
recordingHooks.afterStop = (cameraId) => {
  const s = sessions.get(cameraId);
  if (s && Date.now() < s.until) startStandalone(s);
};

async function tick(s, now = Date.now()) {
  if (sessions.get(s.camera.id) !== s) return;
  if (now > s.until) {
    await stopConsoleLiveView(s.camera.id);
    return;
  }
  if (s.busy) return;
  s.busy = true;
  try {
    await sendNewPieces(s);
  } finally {
    s.busy = false;
  }
}

async function sendNewPieces(s) {
  const dir = liveDirFor(s.camera.id);
  const playlist = path.join(dir, LIVE_PLAYLIST);
  if (!existsSync(playlist)) return;
  let fresh = parsePlaylist(readFileSync(playlist, "utf8")).filter((p) => !s.sent.has(p.name));
  if (!s.sent.size) fresh = fresh.slice(-FIRST_PIECES);
  if (!fresh.length) return;

  const { urls } = await consoleFetch("/api/agents/live-uploads", {
    method: "POST",
    body: { cameraId: s.camera.id, names: [...fresh.map((p) => p.name), LIVE_PLAYLIST] },
  });
  // The playlist goes up after every piece, not once per batch: a viewer that only learned of new pieces three at a
  // time ran dry between batches, froze, and jumped back to replay what it had just shown (2026-12-06, PGC).
  for (const piece of fresh) {
    s.sent.add(piece.name);
    const file = path.join(dir, piece.name);
    if (!existsSync(file) || !urls?.[piece.name]) continue; // already rolled off disk
    await uploadFile(urls[piece.name], file);
    s.window = nextWindow(s, piece);
    if (urls?.[LIVE_PLAYLIST]) {
      const out = path.join(dir, UPLOAD_PLAYLIST);
      writeFileSync(out, viewerPlaylist(s.window, s.discontinuities));
      await uploadFile(urls[LIVE_PLAYLIST], out);
    }
  }
  if (s.sent.size > 200) s.sent = new Set([...s.sent].slice(-100));
}

/** Adds an uploaded piece to the viewer's window: its own sequence number, and a break when ffmpeg changed (recording started or stopped). */
export function nextWindow(s, piece) {
  const number = Number(LIVE_PIECE_RE.exec(piece.name)?.[1]);
  const discontinuity = s.lastNumber !== null && number !== s.lastNumber + 1;
  s.lastNumber = number;
  const all = [...s.window, { name: piece.name, seconds: piece.seconds, seq: s.seq++, discontinuity }];
  const dropped = all.slice(0, Math.max(0, all.length - PLAYLIST_PIECES));
  s.discontinuities += dropped.filter((p) => p.discontinuity).length;
  return all.slice(-PLAYLIST_PIECES);
}

/** The playlist the console's player reads: only pieces already in the bucket. */
export function viewerPlaylist(window, discontinuities = 0) {
  const target = Math.max(...window.map((p) => Math.ceil(p.seconds)), 1);
  const lines = ["#EXTM3U", "#EXT-X-VERSION:3", `#EXT-X-TARGETDURATION:${target}`, `#EXT-X-MEDIA-SEQUENCE:${window[0].seq}`, `#EXT-X-DISCONTINUITY-SEQUENCE:${discontinuities}`];
  for (const p of window) {
    if (p.discontinuity) lines.push("#EXT-X-DISCONTINUITY");
    lines.push(`#EXTINF:${p.seconds.toFixed(3)},`, p.name);
  }
  return `${lines.join("\n")}\n`;
}
