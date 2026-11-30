// A single-stream 4K camera has no camera-provided sub-stream. Keep its
// original recording for sharp clips, and make a 720p sibling from each
// completed segment for cloud upload while the next segment records.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { finishedSegments, SEGMENT_RE } from "./autoSplit.js";
import { FFMPEG, FFPROBE } from "./binaries.js";

const MARKER = ".local-720p-proxy";
const pending = new Map();

export function localProxyDir(mainDir) {
  return `${mainDir}-sub`;
}

export function hasLocalProxy(mainDir) {
  return existsSync(path.join(localProxyDir(mainDir), MARKER));
}

// Only new, primary-only 4K recordings use this path. A recording resumed
// from an older build keeps its original upload choice; its parts may
// already have gone to the cloud from main.
export function prepareLocalProxy(camera, mainDir, { resuming = false } = {}) {
  const width = Number(camera.profile?.width);
  const height = Number(camera.profile?.height);
  if (resuming || camera.subStreamUri || !Number.isFinite(width) || !Number.isFinite(height)
      || width < 3840 || height < 2160 || Math.abs(width / height - 16 / 9) > 0.01) return false;
  const dir = localProxyDir(mainDir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, MARKER), "720p\n");
  return true;
}

function run(bin, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    proc.stderr.on("data", (chunk) => { stderr = (stderr + chunk.toString()).slice(-2000); });
    proc.once("error", reject);
    proc.once("close", (code) => code === 0 ? resolve(stdout) : reject(new Error(stderr.trim().split("\n").pop() || `${path.basename(bin)} exited (${code})`)));
  });
}

async function videoInfo(file) {
  const result = JSON.parse(await run(FFPROBE, [
    "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", file,
  ]));
  return { width: result.streams?.[0]?.width, height: result.streams?.[0]?.height, duration: Number(result.format?.duration) };
}

// Capped at a camera sub-stream's rate. Uncapped CRF 23 on grainy indoor
// footage measured 5-7 Mbps, as large as the original, so the copy saved no
// upload time; capped at 2.5 Mbps the ball model found the same rallies.
const PROXY_MAXRATE = "2500k";

async function convertSegment(source, target) {
  // A partial file never has the final segment name, so neither auto-split
  // nor the cloud uploader can mistake it for a completed upload copy.
  const partial = `${target}.${process.pid}.partial`;
  try {
    await run(FFMPEG, [
      "-nostdin", "-y", "-v", "error", "-i", source,
      "-map", "0:v:0", "-map", "0:a:0?",
      "-vf", "scale=-2:720:flags=fast_bilinear",
      "-c:v", "libx264", "-preset", "superfast", "-crf", "23",
      "-maxrate", PROXY_MAXRATE, "-bufsize", "5000k", "-pix_fmt", "yuv420p",
      "-c:a", "copy", "-f", "matroska", partial,
    ]);
    const [input, output] = await Promise.all([videoInfo(source), videoInfo(partial)]);
    if (output.width !== 1280 || output.height !== 720 || !Number.isFinite(output.duration)
        || !Number.isFinite(input.duration) || output.duration < input.duration - 1) {
      throw new Error(`720p copy did not cover its source: ${path.basename(source)}`);
    }
    renameSync(partial, target);
  } finally {
    if (existsSync(partial)) unlinkSync(partial);
  }
}

async function convertAvailable(mainDir, stillRecording) {
  const names = readdirSync(mainDir).filter((name) => SEGMENT_RE.test(name)).sort();
  const mtimes = Object.fromEntries(names.map((name) => [name, statSync(path.join(mainDir, name)).mtimeMs]));
  const finished = finishedSegments(names, { stillRecording, mtimes, now: Date.now() });
  for (const name of finished) {
    const target = path.join(localProxyDir(mainDir), name);
    if (!existsSync(target)) await convertSegment(path.join(mainDir, name), target);
  }
}

// Serial per recording. A stop can arrive while the timer is converting a
// previous segment; its follow-up pass must still include the final one.
export async function ensureLocalProxySegments(mainDir, { stillRecording = false } = {}) {
  if (!hasLocalProxy(mainDir)) return false;
  const prior = pending.get(mainDir) ?? Promise.resolve();
  const work = prior.catch(() => {}).then(() => convertAvailable(mainDir, stillRecording));
  pending.set(mainDir, work);
  try {
    await work;
  } finally {
    if (pending.get(mainDir) === work) pending.delete(mainDir);
  }
  return true;
}
