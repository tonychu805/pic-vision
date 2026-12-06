import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { downloadUpdate, installBlocker, installPlan, macBundleOf, macInstallScript, pickInstaller, resetUpdater, updaterState } from "./updater.js";

const PAYLOAD = Buffer.from("pretend installer ".repeat(5000));
const SHA = createHash("sha256").update(PAYLOAD).digest("hex");

async function withInstallerServer(run) {
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-length": PAYLOAD.length });
    res.end(PAYLOAD);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await run(`http://127.0.0.1:${server.address().port}/PicVision-DesktopApp-1.18.0-x64.exe`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("the installer for this OS comes from the console's feed, with its checksum; anything else is not offered", () => {
  const feed = { version: "1.18.0", downloads: { mac: "https://x/a.dmg", windows: "https://x/a.exe" }, checksums: { mac: "a".repeat(64), windows: null } };
  assert.deepEqual(pickInstaller(feed, "darwin"), { version: "1.18.0", url: "https://x/a.dmg", sha256: "a".repeat(64) });
  assert.equal(pickInstaller(feed, "win32").sha256, null, "no checksum from an older console");
  assert.equal(pickInstaller(feed, "linux"), null);
  assert.equal(pickInstaller({ ...feed, downloads: { mac: "http://x/a.dmg" } }, "darwin"), null, "https only");
  assert.equal(pickInstaller(null, "darwin"), null);
});

test("a download that matches its checksum is ready to install", async () => {
  resetUpdater();
  const dir = mkdtempSync(path.join(os.tmpdir(), "upd-"));
  await withInstallerServer(async (url) => {
    const s = await downloadUpdate({ version: "1.18.0", url, sha256: SHA }, dir);
    assert.equal(s.phase, "ready");
    assert.equal(readFileSync(s.file).length, PAYLOAD.length);
    assert.equal(path.basename(s.file), "PicVision-DesktopApp-1.18.0-x64.exe");
  });
  rmSync(dir, { recursive: true, force: true });
});

test("a download that does not match its checksum is thrown away, never kept as ready", async () => {
  resetUpdater();
  const dir = mkdtempSync(path.join(os.tmpdir(), "upd-"));
  await withInstallerServer(async (url) => {
    const s = await downloadUpdate({ version: "1.18.0", url, sha256: "0".repeat(64) }, dir);
    assert.equal(s.phase, "failed");
    assert.equal(s.error, "checksum");
  });
  assert.deepEqual(readdirSync(dir), [], "nothing left on disk");
  rmSync(dir, { recursive: true, force: true });
});

test("without a checksum nothing is downloaded at all", async () => {
  resetUpdater();
  await assert.rejects(downloadUpdate({ version: "1.18.0", url: "https://x/a.exe", sha256: null }, os.tmpdir()), /noChecksum/);
  assert.equal(updaterState().phase, "idle");
});

test("never installs while a camera records", () => {
  assert.equal(installBlocker({ recording: true }), "recording");
  assert.equal(installBlocker({ recording: false }), null);
});

test("on a Mac the app is replaced in place only when it runs from a real install, not the disk image", () => {
  assert.equal(macBundleOf("/Applications/PicVision.app/Contents/MacOS/PicVision"), "/Applications/PicVision.app");
  assert.equal(macBundleOf("/Volumes/PicVision 1.18.0/PicVision.app/Contents/MacOS/PicVision"), null);
  assert.equal(macBundleOf("/private/var/folders/x/AppTranslocation/ABC/d/PicVision.app/Contents/MacOS/PicVision"), null);
  assert.equal(macBundleOf("/usr/bin/node"), null);
});

test("the Mac install waits for the app to quit, keeps the old app until the new one is copied, then reopens it", () => {
  const script = macInstallScript({ dmg: "/u/it's here/PicVision.dmg", bundle: "/Applications/PicVision.app", pid: 4242 });
  const order = ["kill -0 4242", "hdiutil attach", "mv '/Applications/PicVision.app' '/Applications/PicVision.app.previous'", "ditto", "hdiutil detach", "open '/Applications/PicVision.app'"];
  let at = -1;
  for (const step of order) {
    const i = script.indexOf(step, at + 1);
    assert.ok(i > at, `"${step}" in order`);
    at = i;
  }
  assert.match(script, /'\/u\/it'\\''s here\/PicVision\.dmg'/, "a quote in the path can't break out of the command");
  assert.match(script, /else rm -rf '\/Applications\/PicVision\.app'; mv '\/Applications\/PicVision\.app\.previous' '\/Applications\/PicVision\.app'; fi/, "a failed copy puts the old app back");
});

test("how each OS installs: Windows runs the installer silently and reopens; Mac runs the script; elsewhere the file is opened", () => {
  assert.deepEqual(installPlan({ platform: "win32", file: "C:\\u\\a.exe" }), { kind: "spawn", command: "C:\\u\\a.exe", args: ["/S", "--force-run"] });
  assert.deepEqual(installPlan({ platform: "linux", file: "/tmp/a.AppImage" }), { kind: "open", file: "/tmp/a.AppImage" });
  assert.deepEqual(installPlan({ platform: "darwin", file: "/tmp/a.dmg", exePath: "/Volumes/x/PicVision.app/Contents/MacOS/PicVision" }), { kind: "open", file: "/tmp/a.dmg" });
  const dir = mkdtempSync(path.join(os.tmpdir(), "upd-"));
  const mac = installPlan({ platform: "darwin", file: "/tmp/a.dmg", exePath: "/Applications/PicVision.app/Contents/MacOS/PicVision", pid: 1, scriptDir: dir });
  assert.equal(mac.kind, "spawn");
  assert.equal(mac.command, "/bin/bash");
  assert.ok(existsSync(mac.args[0]));
  rmSync(dir, { recursive: true, force: true });
});
