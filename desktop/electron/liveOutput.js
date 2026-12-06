// The live view's footage on disk (2026-12-03): rolling 2-second HLS pieces
// of a camera's sub-stream, which liveStream.js uploads only while someone
// in the console is watching.
//
// Many venue cameras allow only 2 RTSP connections, and a recording already
// uses both (main + sub). So while a camera records, its sub-stream recording
// ffmpeg also writes these pieces through ffmpeg's tee muxer -- no third
// connection. A failing live output drops only itself: measured with the
// bundled ffmpeg 7.0.2 on a synthetic H.264 + pcm_alaw source, a live folder
// made unwritable mid-run or missing at start -> "Slave muxer #1 failed ...
// continuing with 1/2 slaves", every recording piece complete, exit 0
// (liveOutput.test.js). That held even without `onfail=ignore`; it is set
// anyway so the behaviour doesn't hang on a default. Video only: the live
// format can't carry the pcm_alaw audio some cameras send; recordings keep
// their audio.
//
// Kept free of capture.js imports so capture.js can use it without a cycle.
import os from "node:os";
import path from "node:path";

export const LIVE_ROOT = path.join(os.homedir(), "pic-vision-live");
export const LIVE_PLAYLIST = "index.m3u8";
// ffmpeg names pieces after the playlist ("index<number>.ts"), so no path
// ever goes inside the tee options, where Windows' "C:" would need two levels
// of escaping. Numbers start from the clock (hls_start_number_source=epoch),
// so a restarted ffmpeg never reuses a name the uploader already sent.
export const LIVE_PIECE_RE = /^index(\d{1,15})\.ts$/;
export const LIVE_PIECE_SECONDS = 2;

export function liveDirFor(cameraId) {
  return path.join(LIVE_ROOT, String(cameraId).replace(/[^A-Za-z0-9._-]/g, "_"));
}

/** The live view needs an H.264 sub-stream: browsers play H.264, and -c copy keeps the PC's CPU out of it. */
export function canLiveView(camera) {
  return Boolean(camera?.subStreamUri) && String(camera?.subProfile?.codec ?? "").toUpperCase() === "H264";
}

const HLS_OPTIONS = [
  `hls_time=${LIVE_PIECE_SECONDS}`,
  "hls_list_size=6",
  "hls_flags=delete_segments+omit_endlist",
  "hls_start_number_source=epoch",
];

/** One level of ffmpeg's quoting, for a tee output's file name. */
export function teeEscape(s) {
  return String(s).replace(/[\\'|[\]]/g, (c) => `\\${c}`);
}

/**
 * The recording command's output part: the 5-minute pieces exactly as
 * before, or -- when `liveDir` is given -- the same pieces plus the live
 * pieces through tee. With no liveDir the arguments are byte-for-byte what
 * capture.js always used.
 */
export function recordingOutputArgs({ outDir, startNumber, segmentSeconds, liveDir = null }) {
  const pieces = path.join(outDir, "session-%03d.mkv");
  if (!liveDir) {
    return [
      "-c", "copy",
      "-f", "segment",
      "-segment_time", String(segmentSeconds),
      "-segment_start_number", String(startNumber),
      "-reset_timestamps", "1",
      pieces,
    ];
  }
  const recording = `[f=segment:segment_time=${segmentSeconds}:segment_start_number=${startNumber}:reset_timestamps=1]${teeEscape(pieces)}`;
  const live = `[f=hls:select=v:onfail=ignore:${HLS_OPTIONS.join(":")}]${teeEscape(path.join(liveDir, LIVE_PLAYLIST))}`;
  return ["-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-f", "tee", `${recording}|${live}`];
}

/** A live-only ffmpeg's output part, for when the camera isn't recording. */
export function standaloneOutputArgs(liveDir) {
  return [
    "-map", "0:v:0", "-c", "copy",
    "-f", "hls",
    ...HLS_OPTIONS.flatMap((o) => {
      const [k, v] = o.split("=");
      return [`-${k}`, v];
    }),
    path.join(liveDir, LIVE_PLAYLIST),
  ];
}

/** Does this command line belong to the recording writing to `outDir`? A tee output holds the path escaped. */
export function commandLineHasDir(commandLine, outDir) {
  return commandLine.includes(outDir) || commandLine.includes(teeEscape(outDir));
}

/** The pieces a playlist lists, oldest first, with their lengths in seconds. */
export function parsePlaylist(text) {
  const pieces = [];
  let duration = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    const m = /^#EXTINF:([\d.]+)/.exec(line);
    if (m) duration = Number(m[1]);
    else if (LIVE_PIECE_RE.test(line) && duration !== null) {
      pieces.push({ name: line, seconds: duration });
      duration = null;
    }
  }
  return pieces;
}

// Recording start/stop, so the live view can hand the camera's stream over:
// a live-only ffmpeg must have let go of the camera before a recording
// connects (2-connection cameras), and must come back when it stops.
export const recordingHooks = {
  /** Returns a promise when the recording has to wait for the live view to release the camera, else null. */
  beforeStart: (_cameraId) => null,
  afterStop: (_cameraId) => {},
};
