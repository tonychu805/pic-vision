import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FFMPEG, FFPROBE } from "./binaries.js";
import { canLiveView, commandLineHasDir, parsePlaylist, recordingOutputArgs, standaloneOutputArgs, teeEscape } from "./liveOutput.js";

test("with no live folder the recording command is exactly what it always was", () => {
  assert.deepEqual(recordingOutputArgs({ outDir: "/rec/cam/2026", startNumber: 7, segmentSeconds: 300 }), [
    "-c", "copy",
    "-f", "segment",
    "-segment_time", "300",
    "-segment_start_number", "7",
    "-reset_timestamps", "1",
    path.join("/rec/cam/2026", "session-%03d.mkv"),
  ]);
});

test("live view needs an H.264 sub-stream", () => {
  assert.equal(canLiveView({ subStreamUri: "rtsp://x/sub", subProfile: { codec: "H264" } }), true);
  assert.equal(canLiveView({ subStreamUri: "rtsp://x/sub", subProfile: { codec: "H265" } }), false);
  assert.equal(canLiveView({ subStreamUri: "rtsp://x/sub", subProfile: null }), false, "unknown codec: not risked");
  assert.equal(canLiveView({ subStreamUri: null, subProfile: { codec: "H264" } }), false, "single-stream camera");
});

test("a recording left running after a crash is still recognised when its folder sits escaped in a tee output", () => {
  const windowsDir = String.raw`C:\Users\venue\pic-vision-recordings\cam-1\2026-12-03T10-00-00-000Z-sub`;
  const args = recordingOutputArgs({ outDir: windowsDir, startNumber: 0, segmentSeconds: 300, liveDir: String.raw`C:\Users\venue\pic-vision-live\cam-1` });
  const commandLine = `ffmpeg.exe -i rtsp://cam ${args.join(" ")}`;
  assert.ok(!commandLine.includes(windowsDir), "the plain path is not in the command line: the old check alone would miss it");
  assert.ok(commandLineHasDir(commandLine, windowsDir));
  assert.ok(commandLineHasDir(`ffmpeg -i x /rec/a/session-%03d.mkv`, "/rec/a"), "plain recordings still match");
  assert.ok(!commandLineHasDir(`ffmpeg -i x /rec/b/session-%03d.mkv`, "/rec/a"));
});

test("tee quoting escapes only the characters ffmpeg treats as special", () => {
  assert.equal(teeEscape(String.raw`C:\a b\it's [x]|y`), String.raw`C:\\a b\\it\'s \[x\]\|y`);
});

test("the playlist parser lists finished pieces with their lengths, oldest first", () => {
  const text = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:9\n#EXTINF:2.000000,\nindex1764750001.ts\n#EXTINF:1.960000,\r\nindex1764750002.ts\nindex9.tmp\n";
  assert.deepEqual(parsePlaylist(text), [{ name: "index1764750001.ts", seconds: 2 }, { name: "index1764750002.ts", seconds: 1.96 }]);
});

test("a live-only ffmpeg writes video-only HLS into the camera's folder", () => {
  const args = standaloneOutputArgs("/live/cam");
  assert.deepEqual(args.slice(0, 6), ["-map", "0:v:0", "-c", "copy", "-f", "hls"]);
  assert.ok(args.includes("-hls_start_number_source") && args.includes("epoch"));
  assert.equal(args.at(-1), path.join("/live/cam", "index.m3u8"));
});

// --- Real ffmpeg on synthetic video (never a real camera). ---

const SOURCE_SECONDS = 8;

function makeSource(dir) {
  const src = path.join(dir, "source.mkv");
  // H.264 with pcm_alaw audio: the audio that broke MP4 recordings (capture.js) and that HLS can't carry.
  const r = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=8000",
    "-t", String(SOURCE_SECONDS), "-c:v", "libx264", "-g", "25", "-pix_fmt", "yuv420p", "-c:a", "pcm_alaw", src]);
  assert.equal(r.status, 0, r.stderr?.toString());
  return src;
}

function streamsOf(file) {
  const r = spawnSync(FFPROBE, ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", file], { encoding: "utf8" });
  // An MPEG-TS file lists each stream twice (once under its program): count kinds, not entries.
  return [...new Set(r.stdout.trim().split(/\s+/))].sort().join(",");
}

function secondsOf(file) {
  const r = spawnSync(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
  return Number(r.stdout.trim());
}

// Same input options as capture.js's recording, with the synthetic file played in real time instead of RTSP.
function record(src, outArgs, { midway } = {}) {
  return new Promise((resolve) => {
    const proc = spawn(FFMPEG, ["-hide_banner", "-loglevel", "warning", "-re", "-i", src, "-use_wallclock_as_timestamps", "1", ...outArgs]);
    let stderr = "";
    proc.stderr.on("data", (c) => (stderr += c));
    if (midway) setTimeout(midway, (SOURCE_SECONDS * 1000) / 2);
    proc.on("exit", (code) => resolve({ code, stderr }));
  });
}

function setup() {
  // Spaces, an apostrophe and brackets in the path: tee quoting has to survive them.
  const root = mkdtempSync(path.join(os.tmpdir(), "live it's [x] "));
  const outDir = path.join(root, "rec");
  const liveDir = path.join(root, "live");
  mkdirSync(outDir);
  mkdirSync(liveDir);
  return { root, outDir, liveDir, src: makeSource(root) };
}

const pieces = (dir) => readdirSync(dir).filter((f) => /^session-\d+\.mkv$/.test(f)).sort();

test("recording with the live output: the same pieces with audio, plus video-only live pieces", { timeout: 60_000 }, async () => {
  const { root, outDir, liveDir, src } = setup();
  try {
    const { code, stderr } = await record(src, recordingOutputArgs({ outDir, startNumber: 0, segmentSeconds: 2, liveDir }));
    assert.equal(code, 0, stderr);
    const recorded = pieces(outDir);
    assert.ok(recorded.length >= 3, `recorded ${recorded}`);
    for (const f of recorded) assert.equal(streamsOf(path.join(outDir, f)), "audio,video", f);
    const total = recorded.reduce((t, f) => t + secondsOf(path.join(outDir, f)), 0);
    assert.ok(total >= SOURCE_SECONDS - 0.5, `recorded ${total} s of ${SOURCE_SECONDS}`);
    const live = readdirSync(liveDir).filter((f) => f.endsWith(".ts"));
    assert.ok(live.length >= 1 && existsSync(path.join(liveDir, "index.m3u8")), `live: ${readdirSync(liveDir)}`);
    assert.equal(streamsOf(path.join(liveDir, live[0])), "video");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// chmod can't make a folder unwritable on Windows; the property is ffmpeg's, the same on every OS.
test("a live output that fails mid-recording never stops or shortens the recording", { timeout: 60_000, skip: process.platform === "win32" }, async () => {
  const { root, outDir, liveDir, src } = setup();
  try {
    const { code, stderr } = await record(src, recordingOutputArgs({ outDir, startNumber: 0, segmentSeconds: 2, liveDir }), { midway: () => chmodSync(liveDir, 0o000) });
    chmodSync(liveDir, 0o755);
    assert.equal(code, 0, stderr);
    assert.match(stderr, /continuing with 1\/2 slaves/, "the live output really did fail");
    const total = pieces(outDir).reduce((t, f) => t + secondsOf(path.join(outDir, f)), 0);
    assert.ok(total >= SOURCE_SECONDS - 0.5, `recorded ${total} s of ${SOURCE_SECONDS}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a live folder that is missing when the recording starts never stops the recording", { timeout: 60_000 }, async () => {
  const { root, outDir, src } = setup();
  try {
    const { code, stderr } = await record(src, recordingOutputArgs({ outDir, startNumber: 0, segmentSeconds: 2, liveDir: path.join(root, "gone", "live") }));
    assert.equal(code, 0, stderr);
    assert.match(stderr, /continuing with 1\/2 slaves/, "the live output really did fail");
    const total = pieces(outDir).reduce((t, f) => t + secondsOf(path.join(outDir, f)), 0);
    assert.ok(total >= SOURCE_SECONDS - 0.5, `recorded ${total} s of ${SOURCE_SECONDS}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
