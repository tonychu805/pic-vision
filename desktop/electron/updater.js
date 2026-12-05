// Updating from inside the app (2026-12-05): download the new installer here,
// check it against GitHub's SHA-256, then install and reopen on one click.
// No browser and no signed builds: a file the app fetches itself should carry
// no "downloaded from the internet" mark (macOS quarantine, Windows Mark of
// the Web), which is what makes Gatekeeper and SmartScreen stop an unsigned
// browser download. Checked on a real Mac and Windows PC before release.
//
// Never installs while a camera records (installBlocker). Where an in-place
// install isn't possible (an app run from the disk image, an unknown OS, no
// checksum) it hands the downloaded file to the OS instead of failing.
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** idle | downloading { version, received, total } | ready { version, file } | failed { error } */
let state = { phase: "idle" };

export function updaterState() {
  return state;
}

/** What blocks installing right now; null when it may go ahead. */
export function installBlocker({ recording }) {
  return recording ? "recording" : null;
}

/** The installer for this OS from the console's feed (/api/desktop/latest), with its checksum. */
export function pickInstaller(feed, platform) {
  const key = platform === "win32" ? "windows" : platform === "darwin" ? "mac" : null;
  const url = key ? feed?.downloads?.[key] : null;
  const sha256 = key ? feed?.checksums?.[key] : null;
  if (typeof feed?.version !== "string" || typeof url !== "string" || !/^https:\/\//.test(url)) return null;
  return { version: feed.version, url, sha256: typeof sha256 === "string" && /^[0-9a-f]{64}$/.test(sha256) ? sha256 : null };
}

/**
 * Streams the installer into `dir`, hashing as it goes. A file that doesn't
 * match its checksum is deleted, never kept as "ready". Without a checksum
 * nothing is downloaded: an unverified installer is not run by this app.
 */
export async function downloadUpdate(installer, dir, fetchImpl = fetch) {
  if (state.phase === "downloading") return state;
  if (!installer?.sha256) throw new Error("noChecksum");
  mkdirSync(dir, { recursive: true });
  for (const old of readdirSync(dir)) rmSync(path.join(dir, old), { force: true });
  const name = path.basename(new URL(installer.url).pathname).replace(/[^A-Za-z0-9._-]/g, "_");
  const part = path.join(dir, `${name}.part`);
  const file = path.join(dir, name);
  state = { phase: "downloading", version: installer.version, received: 0, total: 0 };
  try {
    const res = await fetchImpl(installer.url, { redirect: "follow" });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    state.total = Number(res.headers.get("content-length")) || 0;
    const hash = createHash("sha256");
    const body = Readable.fromWeb(res.body);
    body.on("data", (chunk) => {
      hash.update(chunk);
      state.received += chunk.length;
    });
    await pipeline(body, createWriteStream(part));
    if (hash.digest("hex") !== installer.sha256) {
      rmSync(part, { force: true });
      throw new Error("checksum");
    }
    renameSync(part, file);
    state = { phase: "ready", version: installer.version, file };
  } catch (err) {
    rmSync(part, { force: true });
    state = { phase: "failed", version: installer.version, error: err.message };
  }
  return state;
}

/** The .app bundle this app runs from, or null when it can't be replaced in place (run from the disk image, or translocated). */
export function macBundleOf(exePath) {
  const match = /^(.*?\.app)\/Contents\/MacOS\//.exec(exePath ?? "");
  if (!match) return null;
  const bundle = match[1];
  if (bundle.includes("/AppTranslocation/") || bundle.startsWith("/Volumes/")) return null;
  return bundle;
}

const sh = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * Runs after this app has quit: open the disk image, swap the new app in
 * (the old one comes back if the copy fails), close the image, reopen.
 */
export function macInstallScript({ dmg, bundle, pid }) {
  return [
    "#!/bin/bash",
    `while kill -0 ${Number(pid)} 2>/dev/null; do sleep 0.5; done`,
    `MNT="$(mktemp -d)"`,
    `hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$MNT" ${sh(dmg)} || { open ${sh(dmg)}; exit 1; }`,
    `APP="$(find "$MNT" -maxdepth 1 -name '*.app' | head -n 1)"`,
    `if [ -z "$APP" ]; then hdiutil detach "$MNT" -quiet; open ${sh(dmg)}; exit 1; fi`,
    `rm -rf ${sh(`${bundle}.previous`)}`,
    `mv ${sh(bundle)} ${sh(`${bundle}.previous`)} || { hdiutil detach "$MNT" -quiet; open ${sh(dmg)}; exit 1; }`,
    `if ditto "$APP" ${sh(bundle)}; then rm -rf ${sh(`${bundle}.previous`)}; else rm -rf ${sh(bundle)}; mv ${sh(`${bundle}.previous`)} ${sh(bundle)}; fi`,
    `hdiutil detach "$MNT" -quiet || true`,
    `xattr -dr com.apple.quarantine ${sh(bundle)} 2>/dev/null || true`,
    `open ${sh(bundle)}`,
    "",
  ].join("\n");
}

/** The Windows installer, silently, reopening the app when done (electron-builder's NSIS: /S and --force-run). */
export function windowsInstallCommand(file) {
  return { command: file, args: ["/S", "--force-run"] };
}

/**
 * How to install the ready update on this machine: "spawn" a command after
 * which the app quits, or "open" the file for the person to install.
 */
export function installPlan({ platform, file, exePath, pid, scriptDir }) {
  if (platform === "win32") return { kind: "spawn", ...windowsInstallCommand(file) };
  if (platform === "darwin") {
    const bundle = macBundleOf(exePath);
    if (!bundle) return { kind: "open", file };
    const script = path.join(scriptDir, "install-update.sh");
    writeFileSync(script, macInstallScript({ dmg: file, bundle, pid }), { mode: 0o700 });
    return { kind: "spawn", command: "/bin/bash", args: [script] };
  }
  return { kind: "open", file };
}

export function resetUpdater() {
  state = { phase: "idle" };
}

export function readyFileExists() {
  return state.phase === "ready" && existsSync(state.file);
}
