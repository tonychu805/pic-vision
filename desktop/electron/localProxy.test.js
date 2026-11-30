import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FFMPEG, FFPROBE } from "./binaries.js";
import { ensureLocalProxySegments, localProxyDir, prepareLocalProxy } from "./localProxy.js";
import { uploadDirFor } from "./capture.js";

test("a new single-stream 4K recording gets a 720p upload sibling", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "local-proxy-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const mainDir = path.join(root, "recording");
  mkdirSync(mainDir);
  const camera = { profile: { width: 3840, height: 2160 } };
  assert.equal(prepareLocalProxy(camera, mainDir), true);
  assert.equal(uploadDirFor(mainDir), localProxyDir(mainDir));

  const source = path.join(mainDir, "session-000.mkv");
  const generated = spawnSync(FFMPEG, [
    "-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30",
    "-t", "1", "-c:v", "libx264", "-preset", "ultrafast", "-f", "matroska", source,
  ], { timeout: 30_000 });
  assert.equal(generated.status, 0, generated.stderr?.toString());
  utimesSync(source, new Date(Date.now() - 20_000), new Date(Date.now() - 20_000));
  const active = path.join(mainDir, "session-001.mkv");
  copyFileSync(source, active);

  // Convert the completed segment while the next one records. A stop then
  // finalizes that last segment too.
  await ensureLocalProxySegments(mainDir, { stillRecording: true });
  assert.deepEqual(readdirSync(localProxyDir(mainDir)).filter((f) => f.endsWith(".mkv")), ["session-000.mkv"]);
  await ensureLocalProxySegments(mainDir);
  const output = path.join(localProxyDir(mainDir), "session-000.mkv");
  assert.ok(existsSync(output));
  assert.ok(existsSync(path.join(localProxyDir(mainDir), "session-001.mkv")));
  const probed = spawnSync(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", output]);
  assert.equal(probed.status, 0, probed.stderr?.toString());
  assert.equal(probed.stdout.toString().trim(), "1280,720");
  assert.deepEqual(readdirSync(localProxyDir(mainDir)).filter((f) => f.includes("partial")), []);
});

test("older recordings, lower resolutions, and camera sub-streams keep their upload source", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "local-proxy-gates-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cases = [
    [{ profile: { width: 3840, height: 2160 } }, { resuming: true }],
    [{ profile: { width: 1920, height: 1080 } }, {}],
    [{ profile: { width: 4096, height: 2160 } }, {}],
    [{ profile: { width: 3840, height: 2160 }, subStreamUri: "rtsp://camera/sub" }, {}],
    [{ profile: {} }, {}],
  ];
  for (const [index, [camera, options]] of cases.entries()) {
    const mainDir = path.join(root, String(index));
    assert.equal(prepareLocalProxy(camera, mainDir, options), false);
    assert.equal(existsSync(localProxyDir(mainDir)), false);
  }
});

test("the 720p upload copy stays near a sub-stream's bitrate on grainy footage", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "local-proxy-rate-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const mainDir = path.join(root, "recording");
  mkdirSync(mainDir);
  assert.equal(prepareLocalProxy({ profile: { width: 3840, height: 2160 } }, mainDir), true);
  const source = path.join(mainDir, "session-000.mkv");
  const generated = spawnSync(FFMPEG, [
    "-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30",
    "-vf", "noise=alls=40:allf=t", "-t", "12", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "18",
    "-f", "matroska", source,
  ], { timeout: 60_000 });
  assert.equal(generated.status, 0, generated.stderr?.toString());

  await ensureLocalProxySegments(mainDir);
  const probed = spawnSync(FFPROBE, ["-v", "error", "-show_entries", "format=bit_rate", "-of", "csv=p=0",
    path.join(localProxyDir(mainDir), "session-000.mkv")]);
  assert.equal(probed.status, 0, probed.stderr?.toString());
  const mbps = Number(probed.stdout.toString().trim()) / 1e6;
  assert.ok(mbps <= 3.2, `720p copy at ${mbps.toFixed(2)} Mbps`);
});
