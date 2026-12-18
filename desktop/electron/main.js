import { app, BrowserWindow, ipcMain, shell } from "electron";
import { resolveCameraWebPageUrl } from "./cameraWebPage.js";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { discoverCameras } from "./cameras/discovery.js";
import { sweepNetwork } from "./cameras/networkSweep.js";
import { getExtraRanges, addExtraRange, removeExtraRange, getTimeoutMs, setTimeoutMs } from "./scanSettings.js";
import {
  listCameras,
  listCamerasForRenderer,
  publicCamera,
  withStoredSecrets,
  revealStreamUri,
  addCamera,
  removeCamera,
  renameCamera,
  setAllowLowFpsRecording,
  updateCameraCredentials, updateCameraAddress,
  testConnection,
  probeRtspFallback,
  addCameraViaRtsp,
  parseRtspUrl,
  addCameraFromSampleClip,
  migrateRecordingDirsToCameraIds,
} from "./cameras/store.js";
import { getNetworkInfo, pickVideoFile, openExternal } from "./system.js";
import { updateState } from "./version.js";
import { classifyProbeError } from "./cameras/probeResult.js";
import { probeSsdp, describeSsdpHosts, declaresCamera } from "./cameras/ssdp.js";
import { identitiesForIps } from "./cameras/vendorLookup.js";
import { explainEmptyScan } from "./cameras/networkPresence.js";
import { secureStoreFiles } from "./storeFiles.js";
import { stopAllRecordings, recordingStatus, listRecordings, discardAllSnapshots, isRecording, anyRecording, activeOutDir, uploadDirFor } from "./capture.js";
import { downloadUpdate, installBlocker, installPlan, pickInstaller, readyFileExists, updaterState } from "./updater.js";
import { ensureLocalProxySegments } from "./localProxy.js";
import { runCloudJob, pipelineStatus, pipelineStatusForRecording, cancelCloudJob } from "./pipeline.js";
import { DEFAULT_CONSOLE_URL, registerWithCode, reportOwnerSignedIn, disconnectCloud, getCloudConnection, startHeartbeatLoop, whenDatabaseMoves, getAgentName, setAgentName, getOtherAgentNames, getOrCreateDeviceId, getCalibrationState, calibrationKnown, processCommandsNow, getHeartbeatState, autoSplitTick, autoSplitSendNow, bookingEndTick, recoverRecordingsAfterRestart } from "./cloud.js";
import { getAutoSplitMinutes, setAutoSplitMinutes, partSessionId } from "./autoSplit.js";
import { applyPowerSettings, getPowerSettings, setKeepAwake, setOpenAtLogin } from "./power.js";
import { signIn, signOut, getSession, getBrand, registerDevice, registrationStatus, resolveRegistrationForSession, currentAccessToken, expireAccessToken } from "./auth.js";
import { askConsoleForDatabase, currentDatabase } from "./database.js";
import { startCommandChannel, stopCommandChannel } from "./commandChannel.js";
import { retentionSweep, retentionSummary } from "./recordingRetention.js";
import { capture, shutdownAnalytics, isFeatureEnabled } from "./analytics.js";
import { startLiveView, stopLiveView } from "./liveview.js";
import { stopAllConsoleLiveViews } from "./liveStream.js";
import { getEvents, clearEvents, logEvent, msg } from "./activityLog.js";
import { runChecks } from "./diagnostics.js";
import { runBandwidthTest, bandwidthStatus } from "./bandwidth.js";
import { createTray, destroyTray } from "./tray.js";
import { installCrashReporting } from "./crashReport.js";
import { getLanguage, onLanguageChange, tm } from "./language.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Installed before anything else can fail. 2026-09-20: a crash on Retry
// produced no dialog, no message and no log line -- the app simply went
// away -- which left nothing to diagnose from and no way to ask the
// operator for more. Every exit now leaves a trace in the Log tab, in
// crash.log next to it, and on stderr. See crashReport.js for what this
// deliberately cannot cover (a native crash in this very process).
const recordExit = installCrashReporting({
  app,
  logEvent,
  userDataDir: app.getPath("userData"),
});

/**
 * Point the realtime command channel at whatever this machine is
 * currently registered as -- or tear it down when it isn't registered.
 *
 * Wired here rather than inside cloud.js so the session (auth.js) and the
 * connection (cloud.js) stay separately owned: cloud.js imports nothing
 * from auth.js today, and an import cycle between the two isn't worth a
 * shorter call site (ADR-100).
 *
 * Failure is silent on purpose. Every reason this can fail -- signed out,
 * Realtime unreachable, a token that wouldn't refresh -- leaves the 30s
 * heartbeat poll doing exactly what it did before.
 */
async function syncCommandChannel() {
  const connection = getCloudConnection();
  if (!connection?.agentId) return stopCommandChannel();
  try {
    await startCommandChannel({
      url: currentDatabase().url,
      anonKey: currentDatabase().key,
      agentId: connection.agentId,
      getAccessToken: currentAccessToken,
      onCommand: () => { processCommandsNow().catch(() => {}); },
    });
  } catch (err) {
    console.error(`[cloud] realtime command channel unavailable, polling only: ${err.message}`);
  }
}
const isDev = !app.isPackaged;

// Where the app asks "is there a newer version?". Deliberately a constant:
// this URL is baked into every copy handed to a venue and can never
// change, which is exactly why it points at something we own rather than
// at a release host we might swap. Overridable for local testing only.
const UPDATE_FEED_URL =
  process.env.PIC_VISION_UPDATE_URL || "https://console.picvisionai.com/api/desktop/latest";

// All OS/network-touching work (ONVIF discovery, camera connect, persisted
// storage) is registered here, once, behind named ipcMain handlers -- the
// renderer never gets Node/net access directly (preload.js only forwards
// these five calls via contextBridge). Keeping every camera call funneled
// through this one boundary is deliberate: it's what would let a later
// Tauri port keep this whole file as a Node "sidecar" process instead of
// requiring a Rust rewrite (see the Electron-vs-Tauri discussion this came
// out of).
function registerCameraHandlers() {
  ipcMain.handle("cameras:discover", async (_event, options) => {
    // Same enrichment as the sweep. The two protocols find different
    // cameras and describe them differently -- on this network the
    // Synology answers only SSDP and the Tapo only ONVIF -- so each path
    // asks the other for what it's missing (2026-09-09).
    const ssdpResponders = probeSsdp();
    const devices = await discoverCameras(options);
    const ips = devices.map((d) => d.ip).filter(Boolean);
    const descriptions = await describeSsdpHosts(await ssdpResponders, ips);
    return devices.map((d) => {
      const ssdp = d.ip ? descriptions[d.ip] ?? null : null;
      return { ...d, ssdp, declaredCamera: declaresCamera(ssdp) };
    });
  });
  // Calibration state is merged in from the console's last heartbeat
  // response rather than stored locally (ADR-084) -- the fit runs on the
  // operator's job runner and lives on the camera's console row, so this
  // machine has no calib.json to look at.
  // Redacted: no password, credentials starred out of streamUri (PIC-97).
  // listCameras() itself stays for internal callers -- capture.js and the
  // heartbeat genuinely need the real credentials.
  ipcMain.handle("cameras:list", async () => {
    // isRecording and calibrationKnown feed the camera list's readiness
    // label (cameraView.js's readiness): "Recording", "Needs calibration"...
    return listCamerasForRenderer().map((c) => ({
      ...c,
      ...getCalibrationState(c.id),
      calibrationKnown: calibrationKnown(),
      isRecording: isRecording(c.id),
    }));
  });
  // The one deliberate way credentials reach the renderer: the Streams
  // panel's Copy button, so pasting into VLC still works. An explicit act,
  // not something every render does.
  ipcMain.handle("cameras:revealStreamUri", async (_event, id) => {
    return revealStreamUri(id);
  });
  // The camera's own web page in the browser (cameraWebPage.js): an address
  // from the add form, or a stored camera by id, read here as live view does.
  ipcMain.handle("cameras:openDeviceWebPage", async (_event, host) => {
    const url = await resolveCameraWebPageUrl(host);
    if (!url) throw new Error(tm("main.webPage.badAddress"));
    await shell.openExternal(url);
  });
  ipcMain.handle("cameras:openWebPage", async (_event, id) => {
    const camera = listCameras().find((c) => c.id === id);
    const url = await resolveCameraWebPageUrl(camera?.hostname);
    if (!url) throw new Error(tm("main.webPage.badAddress"));
    await shell.openExternal(url);
  });
  ipcMain.handle("cameras:add", async (_event, config) => {
    try {
      return publicCamera(await addCamera(config));
    } catch (err) {
      // Resolves with a classification instead of rejecting, but only for
      // this one state -- the renderer's RTSP fallback ladder depends on
      // every other failure still rejecting exactly as before.
      const { state, detail } = classifyProbeError(err, "onvif");
      if (state === "untrustedCert") return { untrustedCert: true, detail };
      throw err;
    }
  });
  ipcMain.handle("cameras:remove", async (_event, id) => {
    return removeCamera(id);
  });
  // Re-enter credentials for a camera that's refusing them. Verified
  // against the real camera before anything is saved, so a typo can't
  // replace working credentials with broken ones.
  ipcMain.handle("cameras:updateCredentials", async (_event, id, username, password) => {
    return updateCameraCredentials(id, username, password);
  });
  // Same camera, new IP: keeps its id, so its calibration survives (2026-09-29).
  ipcMain.handle("cameras:updateAddress", async (_event, id, hostname, port) => {
    return updateCameraAddress(id, hostname, port);
  });
  ipcMain.handle("cameras:rename", async (_event, id, label) => {
    return publicCamera(await renameCamera(id, label));
  });
  // Returns a classification rather than throwing (PIC-93-adjacent, fixed
  // 2026-09-07). The renderer used to do `.catch(() => "offline")`, which
  // threw the error away and rendered "Not answering" for everything --
  // including a camera that answered "401 Unauthorized", where the fix is
  // a password, not a cable. testConnection itself still throws, because
  // cloud.js's heartbeat and store.js's pre-save check both rely on that.
  ipcMain.handle("cameras:testConnection", async (_event, config) => {
    // Declared out here so the catch can read the camera's connectionType;
    // the call itself stays INSIDE the try, so a failure reading the store
    // still returns a state rather than rejecting the IPC call.
    let camera;
    try {
      // withStoredSecrets: the renderer's copy has no password (ADR-088),
      // and it hands that copy straight back here. Without this every
      // configured camera fails its own check with a 401.
      camera = withStoredSecrets(config);
      const result = await testConnection(camera);
      return { ok: true, state: "ok", ...result };
    } catch (err) {
      // connectionType decides whether "the ONVIF service is unreachable"
      // is even a possible reading of the failure -- an RTSP-direct camera
      // has no such service. Falls back to the renderer's copy, which
      // carries connectionType (publicCamera doesn't strip it), for the
      // case where withStoredSecrets itself is what threw.
      return { ok: false, ...classifyProbeError(err, camera?.connectionType ?? config?.connectionType) };
    }
  });
  ipcMain.handle("system:networkInfo", async () => {
    return getNetworkInfo();
  });
  // Sweeps every directly attached, non-virtual IPv4 subnet -- never just
  // whichever adapter the OS happened to list first -- plus any operator-
  // added camera VLANs. Extra ranges are best-effort: a bad or oversized
  // one is logged and skipped rather than hiding cameras found elsewhere.
  ipcMain.handle("cameras:sweep", async () => {
    const info = getNetworkInfo();
    const automaticRanges = info.networks?.length
      ? info.networks
      : info.cidr ? [{ cidr: info.cidr, addresses: [info.address] }] : [];
    if (automaticRanges.length === 0) throw new Error(tm("main.noIpv4"));
    const timeoutMs = getTimeoutMs();
    // Started now, awaited after the sweep: SSDP is a fixed listening
    // window, so running it alongside the port scan costs nothing, and
    // the descriptions can only be fetched once we know which hosts the
    // scan actually found (2026-09-09).
    const ssdpResponders = probeSsdp();
    const automaticResults = await Promise.allSettled(
      automaticRanges.map(({ cidr, addresses }) => sweepNetwork({ cidr, timeoutMs, excludeHosts: addresses })),
    );
    const primaryHits = [];
    let automaticError = null;
    automaticResults.forEach((result, i) => {
      if (result.status === "fulfilled") primaryHits.push(...result.value);
      else {
        automaticError ??= result.reason;
        console.error(`[scan] local network ${automaticRanges[i].cidr} failed: ${result.reason?.message}`);
      }
    });
    if (automaticResults.every((result) => result.status === "rejected")) throw automaticError;

    const automaticCidrs = new Set(automaticRanges.map((range) => range.cidr));
    const allLocalAddresses = automaticRanges.flatMap((range) => range.addresses);
    const extraRanges = getExtraRanges().filter((r) => !automaticCidrs.has(r));
    const extraResults = await Promise.allSettled(
      extraRanges.map((r) => sweepNetwork({ cidr: r, timeoutMs, excludeHosts: allLocalAddresses })),
    );

    const seen = new Set(primaryHits.map((h) => h.hostname));
    const merged = [...primaryHits];
    extraResults.forEach((result, i) => {
      if (result.status !== "fulfilled") {
        console.error(`[scan] extra range ${extraRanges[i]} failed: ${result.reason?.message}`);
        return;
      }
      for (const hit of result.value) {
        if (seen.has(hit.hostname)) continue;
        seen.add(hit.hostname);
        merged.push(hit);
      }
    });

    // Everything a found host says about itself without being asked for a
    // password: its own name, model and serial over SSDP, and the MAC on
    // its body. A sweep hit is otherwise just "something answered on 554
    // at an address", which is no help when four identical cameras sit on
    // four poles.
    const ips = merged.map((hit) => hit.hostname);
    const [descriptions, identities] = await Promise.all([
      describeSsdpHosts(await ssdpResponders, ips),
      Promise.resolve(identitiesForIps(ips)),
    ]);
    return merged.map((hit) => {
      const ssdp = descriptions[hit.hostname] ?? null;
      return {
        ...hit,
        mac: identities[hit.hostname]?.mac ?? null,
        vendor: identities[hit.hostname]?.vendor ?? null,
        ssdp,
        declaredCamera: declaresCamera(ssdp),
      };
    });
  });
  // Why the scan came up empty. Called by the renderer only when a scan
  // that actually COMPLETED found nothing -- a scan that errored out is
  // already reported as an error, and has no business claiming anything
  // about what's on the network.
  //
  // Takes no arguments for the same reason cameras:sweep stopped taking
  // them: the network it's describing is the one this process detects, not
  // one the renderer gets to name.
  ipcMain.handle("cameras:explainEmptyScan", async () => {
    const { cidr, address } = getNetworkInfo();
    return explainEmptyScan({ cidr, address }, (key, vars) => tm(key, vars));
  });
  // RTSP-direct fallback (2026-09-01) -- for cameras where ONVIF doesn't
  // work at all but a real stream exists anyway. See store.js's own
  // comment on why this isn't a lesser path: the product needs a stream,
  // not ONVIF specifically.
  ipcMain.handle("cameras:probeRtspFallback", async (_event, config) => {
    return probeRtspFallback(config);
  });
  ipcMain.handle("cameras:addRtsp", async (_event, config) => {
    return publicCamera(await addCameraViaRtsp(config));
  });
  ipcMain.handle("cameras:setAllowLowFpsRecording", async (_event, id, on) => {
    return setAllowLowFpsRecording(id, on);
  });
  ipcMain.handle("cameras:parseRtspUrl", async (_event, raw, fallbackUsername, fallbackPassword) => {
    return parseRtspUrl(raw, fallbackUsername, fallbackPassword);
  });
  // "Sample clip" source (2026-09-03) -- ManualAddDialog's dropdown
  // alternative to a live camera, for exercising calibration/the cloud
  // pipeline without one. See store.js's addCameraFromSampleClip.
  ipcMain.handle("cameras:addSampleClip", async (_event, config) => {
    return publicCamera(await addCameraFromSampleClip(config));
  });
  ipcMain.handle("system:pickVideoFile", async () => {
    return pickVideoFile();
  });
  ipcMain.handle("system:openExternal", async (_event, url) => {
    return openExternal(url);
  });

  // Manual update check. Auto-update needs a Developer ID signature that
  // the unsigned venue builds don't have, so the app tells the operator
  // and they install it themselves.
  //
  // The address is fixed rather than read from the paired connection: an
  // agent that was never paired, or whose token was revoked, still needs
  // to be able to find out it's out of date. It points at our own console
  // rather than at GitHub directly so the download location can move later
  // without stranding copies already installed -- see that route's own
  // comment.
  // Downloading and installing an update in the app (updater.js, 2026-12-05).
  // Nothing comes from the renderer: main reads the feed itself, so only the
  // installer the console names, with its checksum, is ever fetched or run.
  const updatesDir = path.join(app.getPath("userData"), "updates");
  ipcMain.handle("updates:download", async () => {
    const res = await fetch(UPDATE_FEED_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const installer = pickInstaller(await res.json(), process.platform);
    if (!installer) throw new Error("noInstaller");
    if (!installer.sha256) throw new Error("noChecksum");
    downloadUpdate(installer, updatesDir).catch((err) => console.error(`[updates] download failed: ${err.message}`));
    return updaterState();
  });
  ipcMain.handle("updates:state", async () => ({ ...updaterState(), blocker: installBlocker({ recording: anyRecording() }) }));
  ipcMain.handle("updates:install", async () => {
    if (!readyFileExists()) throw new Error("notReady");
    if (installBlocker({ recording: anyRecording() })) throw new Error("recording");
    const { file } = updaterState();
    const plan = installPlan({ platform: process.platform, file, exePath: app.getPath("exe"), pid: process.pid, scriptDir: updatesDir });
    if (plan.kind === "open") {
      await shell.openPath(plan.file);
      return { opened: true };
    }
    spawn(plan.command, plan.args, { detached: true, stdio: "ignore" }).unref();
    app.quit();
    return { installing: true };
  });
  ipcMain.handle("updates:check", async () => {
    const current = app.getVersion();
    try {
      const res = await fetch(UPDATE_FEED_URL, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return updateState(current, await res.json(), process.platform === "win32" ? "windows" : "mac");
    } catch (err) {
      // Offline venue, DNS, console down. Reported as "couldn't check",
      // never as "up to date".
      console.error(`[updates] check failed: ${err.message}`);
      return { ...updateState(current, null), error: err.message };
    }
  });
}

// Real scan configuration (scanSettings.js) -- 2026-09-05, replacing
// SettingsPage.jsx's mock "Ranges"/"Behaviour" panels.
// Sending a recording in parts while it records (autoSplit.js). Scalars
// only: a part length, a camera id -- the camera itself is looked up in main.
function registerAutoSplitHandlers() {
  ipcMain.handle("autoSplit:get", async () => ({ minutes: getAutoSplitMinutes() }));
  ipcMain.handle("autoSplit:set", async (_event, minutes) => ({ minutes: setAutoSplitMinutes(minutes) }));
  ipcMain.handle("autoSplit:sendNow", async (_event, cameraId) => autoSplitSendNow(cameraId));
  // Keeping the venue computer awake and opening at login (power.js). Scalars only.
  ipcMain.handle("power:get", async () => getPowerSettings());
  ipcMain.handle("power:setKeepAwake", async (_event, on) => setKeepAwake(on === true));
  ipcMain.handle("power:setOpenAtLogin", async (_event, on) => setOpenAtLogin(on === true));
}

// Every 30s: any recording in progress sends the parts that are due. Cheap
// when off (one settings read) and when nothing is recording.
const AUTO_SPLIT_TICK_MS = 30_000;
// How late a booking's recording can stop past its end time. Short: the
// next booking often starts on the same minute, and every second over is
// the next group's play under this group's link.
const BOOKING_END_TICK_MS = 5_000;

function registerScanSettingsHandlers() {
  ipcMain.handle("scanSettings:get", async () => {
    return { extraRanges: getExtraRanges(), timeoutMs: getTimeoutMs() };
  });
  ipcMain.handle("scanSettings:addRange", async (_event, cidr) => {
    return addExtraRange(cidr);
  });
  ipcMain.handle("scanSettings:removeRange", async (_event, cidr) => {
    return removeExtraRange(cidr);
  });
  ipcMain.handle("scanSettings:setTimeout", async (_event, ms) => {
    return setTimeoutMs(ms);
  });
}

// Recording status/history (capture.js) -- PIC-66, start/stop removed
// 2026-09-05 (ADR-080): the renderer no longer starts or stops a
// recording directly, only the cloud->agent command channel does
// (cloud.js's runCommand, triggered from the console). startRecording/
// stopRecording themselves are unchanged and still called from there.
function registerCaptureHandlers() {
  ipcMain.handle("capture:status", async (_event, cameraId) => {
    return recordingStatus(cameraId);
  });
  ipcMain.handle("capture:listRecordings", async (_event, cameraId) => {
    const camera = listCameras().find((c) => c.id === cameraId);
    if (!camera) throw new Error("Camera not found");
    return listRecordings(camera);
  });
  ipcMain.handle("capture:retentionSummary", async (_event, cameraId) => {
    return retentionSummary({ timezone: getCloudConnection()?.brandTimezone ?? null })[cameraId] ?? {
      recording: 0, waitingForReel: 0, waitingAfterEndOfDay: 0,
      deletesAt: null, readyToDelete: 0,
    };
  });
}

// Hands a finished recording to the cloud for processing (pipeline.js) --
// PIC-68, rewired by ADR-084 to upload to the console rather than run the
// pipeline locally. The camera is looked up here, from its id, rather than
// trusting an object the renderer passes in -- same trust-boundary
// convention as registerCaptureHandlers. The calibration check now lives
// on the console (it holds the calibration), which answers with a real
// message if the camera has never been calibrated.
function registerPipelineHandlers() {
  ipcMain.handle("pipeline:run", async (_event, { cameraId, recordingDir, targetSec }) => {
    const camera = listCameras().find((c) => c.id === cameraId);
    if (!camera) throw new Error("Camera not found");
    // A part folder (autoSplit.js) is <recording>/parts/part-NN: its id must
    // name the recording too, or "part-01" of one recording would collide
    // with another's and the console would cancel that upload as a resend.
    const partName = path.basename(recordingDir);
    const sessionId = /^part-\d+$/.test(partName)
      ? partSessionId(camera.label, path.dirname(path.dirname(recordingDir)), partName)
      : `${camera.label}-${partName}`.replace(/[^a-zA-Z0-9._-]+/g, "_");
    // A sample-clip camera's one "recording" IS the uploaded file already
    // -- no segments to concatenate, so pipeline.js's videoPath override
    // is passed straight through instead of looking for session-*.mkv
    // files that were never written for this camera.
    const videoPath = camera.connectionType === "sampleClip" ? camera.sampleClipPath : undefined;
    await ensureLocalProxySegments(recordingDir, { stillRecording: activeOutDir(camera.id) === recordingDir });
    // uploadDirFor: a manual send on a dual-stream camera's recording must
    // read from its sub-stream sibling too (Stage 2), same as the
    // automatic paths (autoSplit, booking end) -- sessionId above stays
    // keyed off the ORIGINAL folder name so it doesn't pick up a stray
    // "-sub" suffix. A 4K single-stream camera also routes to its local
    // 720p sibling; a part dir is passed through unchanged.
    return runCloudJob({
      recordingDir: uploadDirFor(recordingDir), videoPath, targetSec, sessionId,
      cameraId: camera.id, cameraLabel: camera.label,
    });
  });
  ipcMain.handle("pipeline:status", async (_event, jobDir) => {
    return pipelineStatus(jobDir);
  });
  ipcMain.handle("pipeline:statusForRecording", async (_event, recordingDir) => {
    return pipelineStatusForRecording(recordingDir);
  });
  ipcMain.handle("pipeline:cancel", async (_event, recordingDir) => {
    return cancelCloudJob(recordingDir);
  });
}

// Device registration + heartbeat (cloud.js) -- the desktop agent's first
// outbound connection to pic-vision-cloud-console, ADR-071's "polls or a
// lightweight persistent connection for commands/status, never an inbound
// port" directive. Registration itself now happens automatically right
// after sign-in (auth.js's `registerDevice`, called from `auth:signIn`
// and at startup below) -- `cloud:register` here is just the manual retry
// CloudPage.jsx offers if that didn't succeed the first time.
function registerCloudHandlers() {
  // Is this device waiting on a decision about who it belongs to?
  // Polled by the renderer at launch and after sign-in (ADR-094) -- takes
  // nothing from the renderer, reads the session and connection in main.
  ipcMain.handle("cloud:registrationStatus", async () => {
    return registrationStatus();
  });
  ipcMain.handle("cloud:register", async () => {
    const connection = await registerDevice();
    // Registration mints a new agent id and token, so the channel has to
    // be rebound to it -- a subscription filtered on the old id would go
    // quiet without ever erroring.
    await syncCommandChannel();
    return connection;
  });
  // A setup code from /ops instead of the owner's sign-in (2026-12-04). Two
  // strings typed on the sign-in page; the PC name is saved first so the
  // console shows it from the first heartbeat. The device key stays in main.
  ipcMain.handle("cloud:registerWithCode", async (_event, code, name) => {
    if (String(name ?? "").trim()) setAgentName(name);
    const { apiToken: _apiToken, ...connection } = await registerWithCode(code);
    await syncCommandChannel().catch(() => {});
    return connection;
  });
  ipcMain.handle("cloud:status", async () => {
    // apiToken stripped (PIC-97): it's the long-lived credential a revoked
    // device can never recover, and nothing in the UI reads it -- CloudPage
    // uses brandName/connectedAt/consoleUrl only. It was being handed over
    // on every poll for no reason at all.
    const connection = getCloudConnection();
    if (!connection) return connection;
    const { apiToken: _apiToken, ...rest } = connection;
    // PIC-92: a stored connection is not a working one. Without this the
    // page could only answer "was this machine ever registered", and after
    // a real revoke it kept saying "Connected" while every heartbeat was
    // being rejected -- the truth was only in the Log tab, which is easy
    // to miss. State only, no error text (see getHeartbeatState).
    return { ...rest, ...getHeartbeatState() };
  });
  ipcMain.handle("cloud:disconnect", async () => {
    await stopCommandChannel();
    disconnectCloud();
    return null;
  });
  ipcMain.handle("cloud:getAgentName", async () => {
    return getAgentName();
  });
  ipcMain.handle("cloud:setAgentName", async (_event, name) => {
    return setAgentName(name);
  });
  // The other machines at this venue, by name -- so the rename field can
  // warn before two of them end up called the same thing. Comes from the
  // heartbeat response, so it's empty until the first one lands.
  ipcMain.handle("cloud:getOtherAgentNames", async () => {
    return getOtherAgentNames();
  });
  ipcMain.handle("cloud:getDeviceId", async () => {
    return getOrCreateDeviceId();
  });
}

// Account sign-in (auth.js) -- gates App.jsx's own render. `auth:signIn`
// also triggers registerCloudHandlers()'s device registration internally
// (auth.js's `registerDevice`), so a successful sign-in is what actually
// connects this device to the console.
function registerAuthHandlers() {
  // Both rebind the push channel. It authenticates with the session, so it
  // changes whenever the session does: sign-in is where a fresh install
  // first registers (inside signIn(), not via cloud:register), and until
  // 2026-09-29 nothing bound the channel there -- a new venue's first
  // Calibrate waited on the 60s poll until the app was restarted. Sign-out
  // tears it down (no token, so syncCommandChannel starts nothing); the
  // poll keeps this machine obeying commands either way.
  ipcMain.handle("auth:signIn", async (_event, email, password) => {
    const session = await signIn(email, password);
    await syncCommandChannel().catch(() => {});
    return session;
  });
  ipcMain.handle("auth:signOut", async () => {
    const result = await signOut();
    await syncCommandChannel().catch(() => {});
    return result;
  });
  ipcMain.handle("auth:getSession", async () => {
    return getSession();
  });
  ipcMain.handle("auth:getBrand", async () => {
    return getBrand();
  });
}

// One handler, not one per event type -- renderer calls
// window.analyticsAPI.capture(event, properties) for anything it wants
// to log (currently just $pageview on nav change), same shape
// posthog-js's own .capture() takes so call sites read the same either
// way.
function registerAnalyticsHandlers() {
  ipcMain.handle("analytics:capture", (_event, event, properties) => {
    capture(event, properties);
  });
  ipcMain.handle("analytics:isFeatureEnabled", async (_event, key) => {
    return isFeatureEnabled(key);
  });
}

// Real activity history for the Log tab (2026-09-05, replacing the mock
// "Alerts" page) -- activityLog.js is the only source of truth, this is
// just the IPC bridge to it.
function registerActivityLogHandlers() {
  ipcMain.handle("log:list", async () => {
    return getEvents();
  });
  ipcMain.handle("log:clear", async () => {
    clearEvents();
    return null;
  });
}

// Diagnostics tab: the venue-survey checks (console reachable, cameras
// reachable and at 30fps, disk headroom) plus the upload benchmark.
//
// The benchmark runs for up to a couple of minutes, so it's started and
// then polled -- the same start/poll shape pipeline.js already uses for
// a cloud job, rather than one IPC call the renderer waits on.
//
// Every handler here takes an id or nothing at all: no stored entity
// crosses back from the renderer, so there is no secret to restore
// (ADR-088, electron/ipc-contract.test.js).
function registerDiagnosticsHandlers() {
  ipcMain.handle("diagnostics:run", async () => {
    return runChecks();
  });
  // Fire-and-forget: the renderer polls bandwidthStatus() for progress
  // and the result. Failures land in that status, not as a rejected
  // invoke nobody is awaiting.
  ipcMain.handle("diagnostics:startBandwidth", async () => {
    const cameras = listCameras().length || 1;
    runBandwidthTest({ cameras }).catch(() => {});
    return bandwidthStatus();
  });
  ipcMain.handle("diagnostics:bandwidthStatus", async () => {
    return bandwidthStatus();
  });
}

function registerLiveViewHandlers() {
  ipcMain.handle("liveview:start", async (_event, cameraId) => {
    const camera = listCameras().find((c) => c.id === cameraId);
    if (!camera) throw new Error("camera not found");
    return startLiveView(camera);
  });
  ipcMain.handle("liveview:stop", async () => {
    await stopLiveView();
  });
}

// Registered once against whichever window is currently focused -- a single
// -window POC, but avoids the "second handler for window:minimize" crash
// that registering inside createWindow() would hit on a second
// createWindow() call (e.g. macOS dock re-activate).
function registerWindowControlHandlers() {
  const focused = () => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  // The renderer's own failures, into the same Log tab and crash.log as
  // the main process's (ADR-107). Two strings, never an object -- see
  // ipc-contract.test.js on why an object crossing this boundary has to
  // be classified, and there is nothing here worth classifying.
  ipcMain.handle("app:reportRendererError", async (_event, message, stack) => {
    recordExit("renderer-error", { message, stack });
  });
  // The saved language (or the system's, else Traditional Chinese) and its
  // change. `lang` is a string checked against the supported list in
  // language.js -- no stored entity, nothing to restore.
  ipcMain.handle("language:get", async () => getLanguage());
  // The venue changed its language in the console: every window redraws in it.
  onLanguageChange((lang) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send("language:changed", lang);
  });
  ipcMain.handle("window:minimize", () => focused()?.minimize());
  ipcMain.handle("window:maximize", () => {
    const win = focused();
    if (!win) return;
    win.isMaximized() ? win.unmaximize() : win.maximize();
  });
  ipcMain.handle("window:close", () => focused()?.close());
}

// Frameless -- the mockup (desktop-utility-by-claude-design.zip) draws its
// own title bar (mac traffic-light dots / Windows min-max-close) in HTML
// rather than using the OS chrome, so the real window has to actually be
// frameless for that to be true rather than a decoration drawn under a
// second, real title bar.
function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    frame: false,
    // Taskbar/dock icon while running from source (npm run dev) -- a
    // packaged build gets its icon from package.json's build.icon instead,
    // but that config is only ever read by electron-builder, never by a
    // plain `electron .` launch, so without this the dev window shows
    // Electron's own default icon regardless of what's set there.
    // Dev only, for the same reason as the Dock icon below: build/ isn't
    // packaged, so this path doesn't exist in a built app. A bad `icon`
    // is ignored rather than fatal, unlike app.dock.setIcon -- but a
    // reference to a file that can't be there is a lie either way.
    ...(isDev ? { icon: path.join(__dirname, "..", "build", "icon.png") } : {}),
    // App.jsx's root div already draws borderRadius:12 + overflow:hidden
    // (the mockup's own rounded window) -- but that only clips this
    // window's OWN content. Without the window itself being transparent,
    // the OS still paints a plain opaque rectangle behind it, so the 4
    // corner triangles outside the CSS radius showed as solid squared-off
    // fill instead of true rounded corners. transparent:true lets the
    // desktop show through those corners instead.
    transparent: true,
    backgroundColor: "#00000000",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (isDev) {
    win.loadURL("http://localhost:5173");
    // Used to open unconditionally on every dev launch -- a whole extra
    // Chromium UI surface (detached DevTools window) the compositor has
    // to service on top of the app's own GPU process + 2 renderers,
    // whether or not anyone's actually looking at it. Reported
    // 2026-09-01 as system-wide mouse lag whenever the dev server
    // starts; --remote-debugging-port=9223 (already set in package.json)
    // gives full CDP access without this window at all, which is how
    // this session verifies changes anyway -- opt in with
    // OPEN_DEVTOOLS=1 when actually wanted.
    if (process.env.OPEN_DEVTOOLS) win.webContents.openDevTools({ mode: "detach" });
  } else {
    win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
}

app.whenReady().then(() => {
  // Before anything reads a credential: tightens the store files to 0600
  // and re-encrypts anything a pre-ADR-082 version left in plaintext.
  // Both were real on 2026-09-07 -- see storeFiles.js.
  secureStoreFiles();
  // Before anything lists or writes a recording: moves directories created
  // under the old label-named layout to their camera's id (capture.js's
  // cameraRecordingsDir). A no-op on every launch after the first.
  migrateRecordingDirsToCameraIds();
  registerCameraHandlers();
  registerScanSettingsHandlers();
  registerAutoSplitHandlers();
  registerCaptureHandlers();
  registerPipelineHandlers();
  registerCloudHandlers();
  registerAuthHandlers();
  reportOwnerSignedIn(() => Boolean(getSession()));
  registerAnalyticsHandlers();
  registerActivityLogHandlers();
  registerDiagnosticsHandlers();
  registerLiveViewHandlers();
  registerWindowControlHandlers();
  // BrowserWindow's icon option (createWindow) only ever reaches the
  // taskbar on Windows/Linux -- macOS's Dock icon for an unpackaged
  // `electron .` run needs setting separately, or it shows Electron's own
  // default regardless. A packaged build doesn't need this: its Dock icon
  // comes from the .app bundle's Info.plist, built from build.icon.
  //
  // `isDev &&`, not just the platform check, and this cost a release
  // candidate to find (2026-09-07). `build/` isn't in build.files, so
  // build/icon.png does not exist inside a packaged app -- this line threw
  // BEFORE createWindow() and the app started with no window at all. The
  // process stayed alive with a Dock icon, so it looked like it had opened
  // and simply drawn nothing, which a frameless transparent window is
  // indistinguishable from.
  //
  // try/catch as well as the guard: a Dock icon is decoration, and nothing
  // about it is worth taking the whole app down for.
  if (isDev && process.platform === "darwin") {
    try {
      app.dock.setIcon(path.join(__dirname, "..", "build", "icon.png"));
    } catch (err) {
      console.error(`[app] could not set the dev Dock icon: ${err.message}`);
    }
  }
  createWindow();
  // Closing the last macOS window keeps the agent running so recordings and
  // cloud heartbeats continue. The menu-bar item is the visible proof of
  // that state, plus the deliberate place to reopen or quit the app.
  createTray(() => {
    const cameras = listCameras();
    return {
      recordingLabels: cameras.filter((camera) => isRecording(camera.id)).map((camera) => camera.label),
      connection: getCloudConnection(),
    };
  });
  applyPowerSettings(); // stay awake and open at login, unless turned off in Settings
  // Recordings first: stop anything a crash left running, carry on a booking
  // that is still on, send one that ended while the app was down -- all
  // before the heartbeat or a command can start a recording of its own.
  // Bounded by cleanUpOrphanedRecordings' own grace period, and never allowed
  // to keep the machine from connecting.
  recoverRecordingsAfterRestart()
    .catch((err) => console.error(`[recordings] recovery after restart failed: ${err.message}`))
    .finally(() => {
      // The console moved the venue to another database: renew the session there and reconnect the command channel.
      const databaseMoved = () => {
        logEvent("database_moved", msg("log.databaseMoved"));
        expireAccessToken();
        syncCommandChannel().catch(() => {});
      };
      whenDatabaseMoves(databaseMoved);
      askConsoleForDatabase(DEFAULT_CONSOLE_URL).then((moved) => { if (moved) databaseMoved(); });
      startHeartbeatLoop(); // no-op if never registered; resumes automatically if it was
      syncCommandChannel().catch(() => {}); // instant commands where possible; the poll is the floor
      // A booking's recording stops on this machine's clock, internet or not.
      setInterval(() => { bookingEndTick().catch((err) => console.error(`[recordings] booking end: ${err.message}`)); }, BOOKING_END_TICK_MS);
      // A completed reel lets its source leave at the venue-local end of
      // recording day; a failed one stays only until retry succeeds. After
      // recovery, so nothing it resumes is judged mid-restart. The saved
      // console timezone is deliberately required: if it is unavailable we
      // keep safely rather than deleting against this Mac's clock. Run each
      // minute rather than hourly: this is a local directory scan, and an
      // end-of-day promise cannot be fulfilled up to 59 minutes late.
      const sweep = () => {
        try { retentionSweep({ timezone: getCloudConnection()?.brandTimezone ?? null }); }
        catch (err) { console.error(`[recordings] retention: ${err.message}`); }
      };
      sweep();
      setInterval(sweep, 60 * 1000);
    });
  setInterval(() => { autoSplitTick().catch((err) => console.error(`[autosplit] ${err.message}`)); }, AUTO_SPLIT_TICK_MS);
  // Catches two cases where sign-in's own registration didn't happen or
  // didn't stick: registration never succeeded (console unreachable the
  // first time, or this is a relaunch right after that failure), and a
  // device still connected as a previously signed-in account (ADR-094).
  // signIn() only runs at sign-in time, so a launch that skips it
  // entirely (an existing session) needs its own chance.
  if (getSession()) {
    resolveRegistrationForSession().catch((err) =>
      console.error(`[auth] device registration retry failed: ${err.message}`));
  }
  capture("app_launched");

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// A recording is a background ffmpeg process, not tied to any window --
// quitting the app without this would either orphan it (still running,
// invisible) or leave it to the OS to kill outright (SIGKILL-equivalent,
// which ADR-031 found corrupts the output container). before-quit runs
// before Electron actually tears anything down, so this can await a real
// clean SIGINT stop first.
app.on("before-quit", async (e) => {
  e.preventDefault();
  destroyTray();
  // Before the recordings: a recording stopping restarts a watched camera's live-only ffmpeg.
  await stopAllConsoleLiveViews();
  await stopAllRecordings();
  await stopLiveView(); // no-op if no live-view popup was open
  // A calibration snapshot left over from a modal closed mid-flow
  // (window closed without Save or Cancel) shouldn't linger in /tmp
  // indefinitely -- real gap found 2026-09-03, where one such leftover
  // was a live, private frame from a real camera.
  discardAllSnapshots();
  await shutdownAnalytics(); // flushes posthog-node's batched queue before the process actually exits
  app.exit(0);
});
