// First real outbound connectivity from the local agent to the cloud
// console (ADR-071's "polls or a lightweight persistent connection for
// commands/status, never an inbound port"). Pairing + a heartbeat that
// also reports the real camera list (2026-09-03). Reel reporting (ADR-074,
// 2026-09-04) happens on the console side now (ADR-084) once the job
// runner reports a finished job, not from this machine. Schedule migrated to
// the cloud console entirely the same day (ADR-071/PIC-73) -- no local
// schedule.js left to report on. Same electron-store-per-concern
// convention as cameras/store.js.
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { app } from "electron";
import Store from "electron-store";
import { listCameras, testConnection, setCameraProfile, onCamerasChanged } from "./cameras/store.js";
import { classifyProbeError, probeStateMsg } from "./cameras/probeResult.js";
import { isRecording, listRecordings, startRecording, stopRecording, measureStreamFps, measureStreamProfile, authenticatedStreamUri, rtspTransportFor, activeOutDir, uploadDirFor, newestSegment, cleanUpOrphanedRecordings } from "./capture.js";
import { ensureLocalProxySegments } from "./localProxy.js";
import { getAutoSplitMinutes, makeDueParts, unsentParts, partSessionId, serialized, writeSessionMeta, readSessionMeta, stopTargets, startMatchesCurrent, listParts, SEGMENT_RE, SEGMENT_MINUTES, sessionEndReport, recentFinishedRecordings, RESEND_EVERY_MS } from "./autoSplit.js";
import { processPendingHighResFetches } from "./highResFetch.js";
import { grabAndUploadSnapshot } from "./calibration.js";
import { startConsoleLiveView, stopConsoleLiveView } from "./liveStream.js";
import { basename, join } from "node:path";
import { existsSync, readdirSync } from "node:fs";
import { bookingEndsAt, startArrivedTooLate, noteBookingRecording, listBookingRecordings, findBookingRecording, updateBookingRecording, forgetBookingRecording, bookingsToFinish, sendDue, planAfterRestart } from "./bookingRecordings.js";
import { runCloudJob, isPipelineRunning } from "./pipeline.js";
import { logEvent, msg } from "./activityLog.js";
import { followVenueLanguage, tm } from "./language.js";
import { encryptField, decryptField } from "./secureField.js";
import { isCommandChannelLive } from "./commandChannel.js";
import { ackStreamEvents, pendingStreamEvents } from "./streamHealth.js";
import { withDeadline } from "./deadline.js";
import { agentBuildInfo } from "./version.js";
import { rememberedResult, rememberResult } from "./commandMemory.js";
import { retentionSummary } from "./recordingRetention.js";
import { adoptDatabase } from "./database.js";
import { needsMeasuring, needsCheckBeforeStart, PROBE_SECONDS } from "./cameras/measureSchedule.js";
import { redactCredentials } from "./redactText.js";

// configFileMode 0600: owner-only, and set here rather than chmod-ed
// afterwards -- see activityLog.js for why that distinction matters.
const store = new Store({ name: "cloud", configFileMode: 0o600 });

// Defaults to the real production console -- same pattern as auth.js's
// database.js's built-in project, overridable via env var for local dev
// against `pnpm dev`'s localhost:3000, never the other way around.
//
// Found 2026-09-05 while QCing the Disconnect feature: this used to
// default to localhost:3000, which only ever worked by accident because
// every call site that mattered already had a real stored consoleUrl to
// reuse. registerDevice() (auth.js) does not -- it's the one path that
// falls all the way back to this default, and it's exactly what the
// "Connect to the cloud console" retry button and the auto-register-at-
// launch check both call. Neither had ever been exercised against a
// live, already-signed-in device without a working connection until
// this session's revoke testing hit it for the first time -- surfaced
// as a generic "TypeError: fetch failed" (a real connection refusal to
// a port nothing was listening on), not an HTTP error, so it looked
// environmental at first rather than a wrong URL.
export const DEFAULT_CONSOLE_URL = process.env.PIC_VISION_CLOUD_URL || "https://console.picvisionai.com";

// 30s until 2026-09-20. Each tick costs TWO cloud-function calls (the
// command sweep below and the heartbeat itself), so one always-on agent
// was ~173k calls a month before a single venue recorded anything --
// which, with the job runner's own idle poll, is what exhausted the
// Netlify quota and took every public site down for five days.
//
// PAIRED with the console's OFFLINE_AFTER_MS (overview-client.tsx),
// which is three of these: raising one without the other would show
// every agent permanently offline. They are changed together, and the
// comment there says so too.
export const HEARTBEAT_INTERVAL_MS = 60_000;

// Every wait in the heartbeat and command paths has a limit (2026-09-21).
// Before, a single call that never settled froze the whole command pass, and
// the tick awaited that pass before sending its heartbeat, so the console
// heard nothing while the app still said "Connected" -- a hang is not a
// failure, so nothing was ever logged. See deadline.js.
//
// A camera on the venue's own LAN answers in well under a second; this is
// generous, and past it the camera is reported offline like any other failed
// probe rather than holding every other camera's status hostage.
const PROBE_DEADLINE_MS = 20_000;
// One small JSON round trip to the console.
const CONSOLE_REQUEST_TIMEOUT_MS = 30_000;
// A single command (grab a frame and upload it, start/stop recording). Long
// enough for a slow upload of one still, short enough that one stuck command
// cannot hold the queue for the rest of the session.
const COMMAND_DEADLINE_MS = 120_000;
// How long a tick waits for the command pass before sending its heartbeat
// anyway. Commands still get first go in the ordinary case (see the tick for
// why), but a stuck pass must not be able to silence the heartbeat.
const SWEEP_WAIT_MS = 15_000;

// The backstop for a push channel that reports itself live but isn't
// actually delivering anything (2026-09-22, ADR-122): a socket can go
// silently dead -- no error, no "closed" status -- while the heartbeat
// keeps succeeding right alongside it, since that's a separate plain HTTPS
// call. `isCommandChannelLive()` has no way to notice that on its own, so
// two calibration snapshot requests for two different cameras sat
// `pending` for the rest of the session with the agent checking in
// normally the whole time. Same as COMMAND_DEADLINE_MS, and for a related
// reason: close to the console's own 90s give-up, so an operator's retry
// click is likely to land after this has already cleared the backlog. The
// ordinary case (a genuinely live channel) still skips the extra
// cloud-function call on all but one tick in two -- the 2026-09-20 cost
// concern above still holds, just with a smaller margin than a longer
// interval would give -- but no wedge can now last longer than this.
export const COMMAND_SWEEP_WATCHDOG_MS = COMMAND_DEADLINE_MS;

// 0, not Date.now(): an app that has never swept must be free to sweep on
// its very first tick regardless of channel state, same as before this fix.
let lastSweepAt = 0;

/**
 * Whether this tick should run the fallback command sweep: always when the
 * push channel isn't live (the original fallback), and once the watchdog
 * interval has passed since the last real attempt even when it claims to be
 * live, so a channel that's live in name only can't block commands forever.
 * Takes the elapsed time rather than reading `lastSweepAt` itself so the
 * decision is a pure, directly testable function of its inputs.
 */
export function shouldSweepCommands(channelLive, msSinceLastSweep) {
  if (!channelLive) return true;
  return msSinceLastSweep >= COMMAND_SWEEP_WATCHDOG_MS;
}

let heartbeatTimer = null;
let fallbackPollTimer = null;
export const FALLBACK_COMMAND_POLL_MS = 5_000;

// Registration is started automatically after sign-in and, if that first
// attempt has not completed when the Cloud console page opens, an operator
// can also click its retry button.  Those are intentionally two ways to
// recover from an offline console, but they must share the *same* request:
// two simultaneous register calls can both observe no agent row and race to
// insert the same stable device_id.  The database correctly rejects the
// second insert as a duplicate.  Keep the promise (rather than only a
// boolean) so every caller receives the successful connection or the same
// actionable failure.
let registrationInFlight = null;

// Transition-tracking for the activity log -- a camera starts undefined
// ("no prior reading yet") so the very first reading doesn't log a
// spurious "recovered" the moment it succeeds; only an actual change from
// a previously-known state logs anything.
const lastCameraStatus = new Map(); // cameraId -> "online" | "offline"

// PIC-92. This was `lastHeartbeatOk = true` -- initialised true purely so
// the first successful tick wouldn't log a false "reconnected". That made
// it unusable as something to SHOW: before the first tick it means
// "assumed fine", and "assumed fine" rendered as "Connected" is exactly
// the lie this ticket is about. Three states instead of two:
//
//   null  -- no attempt has completed yet. Not connected, not broken:
//            unknown, and the UI says so rather than picking one.
//   true  -- the most recent attempt succeeded.
//   false -- the most recent attempt failed.
//
// The log transitions come out identical to the old boolean (a first-ever
// failure still logs "lost", a first-ever success still logs nothing),
// which is why there is one variable here and not two.
let lastAttemptOk = null;

// When a heartbeat last actually SUCCEEDED, so a failure can say how long
// the connection has really been down instead of just "lost". Stays null
// until one succeeds -- a connection that has never once checked in is a
// different thing from one that checked in an hour ago, and the operator
// needs to tell them apart.
let lastHeartbeatAt = null;
// The console's minimum desktop version (operator 2026-11-16), from every heartbeat reply: below it, players
// can't start new check-ins on this machine's courts, and the app shows a must-update banner.
let updateRequired = false;
let minimumVersion = null;

// Called when a heartbeat reply moves the app to another database (database.js); main.js reconnects.
let onDatabaseMoved = null;
export function whenDatabaseMoves(fn) { onDatabaseMoved = fn; }

// Removed from the venue in the console (2026-09-29). A removed machine's
// token is refused (401) on every heartbeat, forever; before this it kept
// trying every minute and the page said "Connection lost" -- the same words
// as a Wi-Fi drop, for a problem only a person can fix.
//
// Three in a row, not one: until the console change of the same day, its
// token check also answered 401 when its own database lookup failed, so a
// single 401 could be a hiccup. Any success, or any other answer, resets
// the count. Once removed, the heartbeat stops and the page offers
// Reconnect. It never reconnects by itself: the venue may have removed the
// machine on purpose, and a launch undoing that is the lesson of ADR-094's
// "Disconnect undid itself".
export const REJECTIONS_BEFORE_REMOVED = 3;
let consecutiveRejections = 0;
let removedFromVenue = false;

/**
 * What the Cloud page shows instead of "is a connection stored locally".
 *
 * Deliberately carries no error text: why a heartbeat failed is already
 * logged (with its HTTP status or message) to the Log tab, and raw thrown
 * text reaching the UI is the exact defect PIC-93 and PIC-144 were about.
 * The renderer gets state, not a message it would be tempted to print.
 */
export function getHeartbeatState() {
  return { lastAttemptOk, lastHeartbeatAt, removed: removedFromVenue, updateRequired, minimumVersion };
}

function resetHealth() {
  updateRequired = false;
  minimumVersion = null;
  lastAttemptOk = null;
  lastHeartbeatAt = null;
  consecutiveRejections = 0;
  removedFromVenue = false;
}

// Calibration state as last reported by the console (ADR-084 -- the
// console owns it now, there's no local calib.json anymore). Refreshed on
// every heartbeat response; read by main.js's cameras:list so the UI can
// show it and gate "send to cloud" on it. Empty until the first heartbeat
// lands, which reads as "not calibrated yet" -- correct for an unpaired
// or freshly-launched agent.
const calibrationByCameraId = new Map(); // cameraId -> { isCalibrated, calibrationRmseFt, calibratedAt }

// The other machines this venue has, by name, from the same heartbeat
// response. Only used to warn before someone names two machines the same
// thing: nothing enforces uniqueness (identity is the agent id), so a
// duplicate breaks nothing technically -- it breaks the console's own
// Cameras/Schedule/Reels pages, which show this name to tell two venues'
// "Court 1"s apart. Empty until the first heartbeat lands, which reads as
// "no known clash" -- the right default for a warning.
let otherAgentNames = [];

export function getOtherAgentNames() {
  return otherAgentNames;
}

// Re-measuring what a camera is actually sending. Deliberately not
// once-per-run: an operator who changes a camera's frame rate in its own
// web page gets no signal from us otherwise, which is exactly what
// happened -- the setting changed and both the app and the console kept
// showing the old number indefinitely.
//
// Three triggers, cheapest first:
//   - never measured, or missing fields this camera type can supply
//   - the ONVIF-reported (configured) rate changed since we last measured,
//     which IS the "someone changed the setting" signal
//   - the measurement has gone stale: after a minute while the camera
//     settles, after 10 minutes once it has (cameras/measureSchedule.js)
//
// Skipped while a camera is recording: the probe opens a second RTSP
// session and some cameras allow only one. A finished recording is
// re-measured on stop anyway (runCommand), which is better evidence.
const APP_STARTED_AT = Date.now();

// Only to stop two probes racing for the same camera -- never to stop a
// repeat, which was the original bug.
const measuringNow = new Set();

// A start its stored reading would refuse gets one fresh look first: that
// reading may be a settling stream or a blip from up to 10 minutes ago.
async function checkedBeforeStart(camera) {
  if (!needsCheckBeforeStart(camera)) return camera;
  await refreshMeasuredProfile(camera, { force: true });
  return listCameras().find((c) => c.id === camera.id) ?? camera;
}

async function refreshMeasuredProfile(camera, { force = false } = {}) {
  if (measuringNow.has(camera.id) || isRecording(camera.id)) return;
  if (!force && !needsMeasuring(camera, { now: Date.now(), appStartedAt: APP_STARTED_AT })) return;

  // A sample clip is a local file (milliseconds); a live camera means
  // holding its stream open for a few seconds. Both land in the same
  // field, so one path covers all three connection types.
  const source = camera.connectionType === "sampleClip"
    ? camera.sampleClipPath
    : camera.streamUri && authenticatedStreamUri(camera);
  if (!source) return;

  measuringNow.add(camera.id);
  try {
    const measured = await measureStreamProfile(source, { seconds: PROBE_SECONDS, timeoutMs: (PROBE_SECONDS + 15) * 1000, transport: rtspTransportFor(camera) });
    if (!measured) return;
    const { fps, ...rest } = measured;
    // An ONVIF camera already reported codec/resolution/bitrate, and those
    // describe what it's configured to send; only its rate is topped up.
    // Everything else has no other source, so take the lot.
    const extra = camera.connectionType === "onvif" ? {} : rest;
    setCameraProfile(camera.id, {
      ...(camera.profile ?? {}), ...extra,
      measuredFps: fps,
      measuredAt: new Date().toISOString(),
      // What the camera said it was set to when this was measured, so a
      // later change to that setting invalidates it.
      measuredAtFps: camera.profile?.fps ?? null,
    });
  } finally {
    measuringNow.delete(camera.id);
  }
}

export function getCalibrationState(cameraId) {
  return calibrationByCameraId.get(cameraId) ?? { isCalibrated: false, calibrationRmseFt: null, calibratedAt: null };
}

// Whether the console has told this machine about calibration at all. Until
// it has (launch, or a machine that isn't connected), "not calibrated" only
// means "not heard yet" -- the camera list must not claim every camera
// needs calibrating on that basis (2026-09-29).
let calibrationHeard = false;
export function calibrationKnown() {
  return calibrationHeard;
}

export function getCloudConnection() {
  const connection = store.get("connection", null);
  if (!connection) return connection;
  return { ...connection, apiToken: decryptField(connection.apiToken) };
}

// Encrypts apiToken before it touches disk -- this is the long-lived
// credential a revoked device can never get back (see the revoke API
// route on the console), so the same class of secret as a camera
// password or a Supabase session token. A decryption failure (vault
// cleared, moved machines) just resolves as a null apiToken above,
// which fails the same normal way a genuinely revoked token already
// does -- a real 401 on the next heartbeat, logged and recoverable via
// the existing "Connect to the cloud console" retry.
function saveConnection(connection) {
  store.set("connection", { ...connection, apiToken: encryptField(connection.apiToken) });
}

// A stable identity for this machine, independent of connection state --
// generated once and kept even across disconnectCloud() (unlike
// "connection", which is cleared there). Without this, every
// re-registration (including a retried/failed attempt against the wrong
// URL) minted a brand-new `agents` row server-side with no way to
// recognize "this is the same desktop as before" -- duplicate agents
// *and* duplicate cameras, since camera-heartbeat sync just re-inserts
// under whatever agent_id the current token maps to. The register
// endpoint uses this to reclaim the existing row for this device instead.
export function getOrCreateDeviceId() {
  let id = store.get("deviceId");
  if (!id) {
    id = randomUUID();
    store.set("deviceId", id);
  }
  return id;
}

// Operator-editable label for this machine on the console's "Connected
// agents" table (Overview page) -- every agent row otherwise shows the
// same DB default ("Desktop agent"), useless once a brand has more than
// one. Defaults to the machine's hostname so it's not blank before the
// operator ever visits the Cloud console page. Synced on every heartbeat
// rather than only at registration time, so a rename takes effect within
// one interval without needing to re-register.
export function getAgentName() {
  return store.get("agentName", hostname());
}

export function setAgentName(name) {
  const trimmed = String(name ?? "").trim();
  if (!trimmed) return getAgentName();
  store.set("agentName", trimmed);
  // Push the rename now rather than at the next interval. Through the shared
  // runner (see runHeartbeat) so it cannot overlap a heartbeat already in
  // flight -- the same out-of-order hazard the camera list has.
  runHeartbeat({ rerunIfBusy: true });
  return trimmed;
}

// Registers this machine as its own agent row, using the signed-in
// operator's own Supabase session instead of a manually-typed pairing
// code (DECISIONS.md ADR-079, superseding ADR-078's "keep both" -- since
// one account owns exactly one brand, signing in already identifies which
// brand this device belongs to, so there's nothing left for a code to
// prove). Called automatically right after a successful sign-in
// (auth.js's `registerDevice`), not something the operator triggers by
// hand. `accessToken` is the caller's problem to keep valid -- this
// function doesn't refresh it, same as it never touched the pairing code
// it replaced.
//
// The returned long-lived API token is OS-vault-encrypted at rest the
// same way camera passwords are (secureField.js, PIC-79) -- see
// saveConnection above.
export function registerAgent(accessToken, userId, consoleUrl = DEFAULT_CONSOLE_URL) {
  if (registrationInFlight) return registrationInFlight;

  registrationInFlight = registerAgentOnce(accessToken, userId, consoleUrl)
    .finally(() => { registrationInFlight = null; });
  return registrationInFlight;
}

// Found live, and the reason this exists at all (PIC-93): a bare network
// failure surfaced as "Error invoking remote method 'cloud:register':
// TypeError: fetch failed" -- meaningless to a venue operator, useless
// even to a technical one without also knowing the URL it failed against
// (which the earlier version discarded along with everything else).
//
// The three throw sites below use short, deliberate sentinel messages
// ("network"/"auth"/"server") instead of whatever the real failure said --
// contract with src/lib/ipcError.js's describeRegisterError, which maps
// each to a plain sentence CloudPage shows, the same "classify near the
// source, translate at the edge" split probeResult.js already established
// for camera failures (PIC-93's own resolution note names that as the
// pattern to copy). The real text isn't lost, just moved: logEvent puts it
// in the Log tab, exactly where a raw camera error already goes.
//
// No timeout on this fetch until now, either -- an unreachable console (a
// host that accepts the connection but never answers, or a network that
// drops the packets silently rather than refusing) left it to whatever
// Node's own default eventually gives up at, long enough that
// "Connecting…" on the button had no real ceiling. Same fix, same
// reasoning, as rtspProbe.js's connect-phase timeout from earlier today --
// found here by this fix's own test hanging past the harness's 300s
// budget against exactly that shape of failure.
const REGISTER_TIMEOUT_MS = 20_000;

// Exported, and timeoutMs is a parameter rather than only the module
// constant above, for cloud.test.js: the classification is worth pinning
// directly against a real local HTTP server (same reasoning
// bandwidth.test.js's own withServer already uses -- a mocked request
// object would only prove the mock), and a test exercising the timeout
// path needs milliseconds, not 20 real seconds, to prove the mechanism
// without a slow test run.
//
// registerAgent() above is still the only real entry point that adds the
// single-flight guard on top of this -- but a successful call through
// EITHER one starts the heartbeat loop (see the tail of this function), so
// a test exercising the success path has to stop that loop again, or the
// interval it creates keeps the process alive indefinitely. Found exactly
// that way: the happy-path test hung past the harness's whole budget with
// no failing assertion anywhere, because the test itself had already
// passed by the time the leftover interval kept running.
export async function registerAgentOnce(accessToken, userId, consoleUrl, timeoutMs = REGISTER_TIMEOUT_MS) {
  let res;
  try {
    res = await fetch(`${consoleUrl}/api/agents/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      // The token this machine was using, if any: when it's moving to another
      // account, that's how the console knows it may release the record in
      // the old one -- only the machine has it (console lib/agentDevice.ts).
      body: JSON.stringify({ deviceId: getOrCreateDeviceId(), agentName: getAgentName(), previousApiToken: getCloudConnection()?.apiToken ?? undefined }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    // A timeout (AbortError/TimeoutError) and a real connection failure
    // both mean the same thing to an operator -- the console couldn't be
    // reached -- so both fall into the same "network" bucket rather than
    // needing their own message.
    logEvent("cloud_register_failed", msg("log.registerUnreachable"),
      `${consoleUrl}: ${err.message}`);
    throw new Error("network");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    // 5xx here is very often a raw Postgres error string in body.error
    // (the console API's own known gap, PIC-144) -- never shown as-is
    // regardless of what it says, only ever "server" plus the real text
    // kept in the Log tab. 4xx (not signed in / session expired / this
    // device's local state is wrong somehow) is real, addressable text
    // from the console, and IS worth keeping close to verbatim -- so it
    // goes to the log too, but classified as "auth" for the plain-language
    // side rather than folded into the same generic bucket as a 500.
    logEvent("cloud_register_failed", msg("log.registerFailed"),
      `HTTP ${res.status}: ${body.error || "(no error body)"}`);
    throw new Error(res.status >= 500 ? "server" : "auth");
  }

  return saveRegistration(body, consoleUrl, userId);
}

/**
 * The console said yes: keep the device key and start reporting. Shared by
 * the owner's sign-in (registerAgentOnce) and a setup code (registerWithCode).
 * `userId` is null for a code -- nobody signed in. The owner signing in later
 * is then accepted as the same venue (auth.js registrationState's "adopt").
 */
function saveRegistration(body, consoleUrl, userId) {
  store.delete("disconnectedByUser"); // a deliberate reconnection
  followVenueLanguage(body.brandLanguage);
  const connection = {
    consoleUrl,
    agentId: body.agentId,
    apiToken: body.apiToken,
    brandName: body.brandName,
    // Retention is a venue policy. Persist the timezone the console owns so
    // the agent can apply end-of-day deletion even while the console is down.
    brandTimezone: typeof body.brandTimezone === "string" ? body.brandTimezone : null,
    // Which account this device is registered AS. Without it, signing out
    // and signing in as a different account left the old account's agent
    // id, token and brand in place -- the app said "Connected as <the
    // other brand>" and, worse, kept heartbeating and would have filed
    // every camera and reel under it (2026-09-09, ADR-094).
    userId,
    // How it joined: "code" lets the app open with nobody signed in (App.jsx).
    via: userId ? "signIn" : "code",
    connectedAt: new Date().toISOString(),
  };
  saveConnection(connection);
  // Fresh connection: back to "not checked yet", so a stale prior failure
  // can't log a false "reconnected" on the first tick AND the page doesn't
  // claim a working link before one heartbeat has proved it (PIC-92). Also
  // how Reconnect clears "removed".
  resetHealth();
  logEvent("cloud_connected", msg("log.cloudConnected", { brand: body.brandName }));
  startHeartbeatLoop();
  return connection;
}

// A setup code from /ops (2026-12-04): deployment staff connect this PC to a
// venue without the owner's password. Same sentinels as registerAgentOnce for
// the renderer to word (src/lib/ipcError.js), plus "code" (wrong, used or
// expired) and "tooMany" (too many wrong codes from this address for now).
export async function registerWithCode(code, consoleUrl = DEFAULT_CONSOLE_URL, timeoutMs = REGISTER_TIMEOUT_MS) {
  let res;
  try {
    res = await fetch(`${consoleUrl}/api/agents/register-with-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: String(code ?? ""), deviceId: getOrCreateDeviceId(), agentName: getAgentName(), previousApiToken: getCloudConnection()?.apiToken ?? undefined }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    logEvent("cloud_register_failed", msg("log.registerUnreachable"), `${consoleUrl}: ${err.message}`);
    throw new Error("network");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    logEvent("cloud_register_failed", msg("log.registerFailed"), `HTTP ${res.status}: ${body.error || "(no error body)"}`);
    throw new Error(res.status === 429 ? "tooMany" : res.status >= 500 ? "server" : "code");
  }
  return saveRegistration(body, consoleUrl, null);
}

/**
 * Stamps the signed-in account onto a connection that predates `userId`
 * (any build before 2026-09-09), without re-registering.
 *
 * Used only when the stored brand still matches the signed-in account's
 * brand -- i.e. nothing actually changed hands, the record was just
 * missing a field. A genuine mismatch is never resolved silently; it
 * asks (ADR-094).
 */
export function adoptConnection(userId) {
  const connection = getCloudConnection();
  if (!connection) return null;
  const adopted = { ...connection, userId };
  saveConnection(adopted);
  return adopted;
}

export function disconnectCloud() {
  stopHeartbeatLoop();
  store.delete("connection");
  // Otherwise a later reconnection inherits this one's health, and the
  // page could show a "last check-in" belonging to a connection that no
  // longer exists.
  resetHealth();
  // Remembered, because the app re-registers a signed-in device that has
  // no connection every time it launches (that retry exists for a first
  // registration that failed). Without this flag, Disconnect undid itself
  // on the next launch and the button was quietly lying. Cleared by any
  // deliberate reconnection: signing in again, or the Connect button.
  store.set("disconnectedByUser", true);
}

/** Did someone press Disconnect, rather than never having connected? */
export function wasDisconnectedByUser() {
  return store.get("disconnectedByUser", false) === true;
}

// startRecording's outDir name is new Date().toISOString() with ':' and
// '.' replaced by '-' (capture.js, filesystem-safe). Reversing that back
// into a real ISO timestamp for the cloud side rather than re-deriving
// "when did this session start" a second way -- the directory name
// already is that answer.
function parseRecordingStartedAt(name) {
  const m = name?.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/);
  return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z` : null;
}

// Live-checks every configured camera the same way CamerasPage.jsx's own
// "checking" -> testConnection -> ok/offline flow already does (no new
// health-check logic invented) -- but from the main process, on the
// heartbeat's own schedule, so status is fresh even with no renderer
// window open. Only non-sensitive identity/state fields are reported --
// hostname/port/username/password/streamUri never leave this machine,
// per ADR-071's "camera-facing data stays local" (a stream URI can embed
// credentials for an RTSP camera, so it's excluded same as the rest).
// calibPath/sampleClipPath are local filesystem paths (can embed the
// OS username), so only a derived boolean/count crosses -- never the
// path itself.
async function cameraStatuses() {
  const cameras = listCameras();
  const localRetention = retentionSummary({ timezone: getCloudConnection()?.brandTimezone ?? null });
  const results = await Promise.allSettled(cameras.map((c) => withDeadline(testConnection(c), PROBE_DEADLINE_MS, `Checking ${c.label}`)));
  return cameras.map((c, i) => {
    const recordings = listRecordings(c);
    const status = results[i].status === "fulfilled" ? "online" : "offline";
    // The connection check above already asked the camera what it's
    // streaming; keep it rather than discard it. Backfills cameras added
    // before this existed, and picks up a setting changed on the camera's
    // own web page without anyone re-adding it here.
    const profile = results[i].status === "fulfilled" ? results[i].value?.profile ?? null : null;
    if (profile) setCameraProfile(c.id, profile);
    // Fire-and-forget: the result lands in the store for the next tick
    // rather than holding this heartbeat open for it.
    if (results[i].status === "fulfilled") {
      refreshMeasuredProfile(c).catch((err) => console.error(`[cloud] fps check failed for ${c.label}: ${err.message}`));
    }
    const previous = lastCameraStatus.get(c.id);
    if (previous && previous !== status) {
      if (status === "online") {
        logEvent("camera_online", msg("log.cameraOnline", { label: c.label }));
      } else {
        // Say WHY, and carry the raw message as the detail line. Without
        // this the log said "went offline" for a camera that had answered
        // "401 Unauthorized", and the actual reason existed nowhere at all
        // -- which is what made the 2026-09-07 report undiagnosable from
        // inside the app. The badge stays two words; this is where the
        // detail lives (Log tab rows expand).
        const { state, detail } = classifyProbeError(results[i].reason, c.connectionType);
        logEvent("camera_offline", probeStateMsg(state, c.label), detail);
      }
    }
    lastCameraStatus.set(c.id, status);
    return {
      cameraId: c.id,
      label: c.label,
      connectionType: c.connectionType,
      manufacturer: c.manufacturer ?? null,
      model: c.model ?? null,
      status,
      firmwareVersion: c.firmwareVersion ?? null,
      serialNumber: c.serialNumber ?? null,
      addedAt: c.addedAt ?? null,
      isRecording: isRecording(c.id),
      // What this camera is actually sending, so the console can see which
      // venues stream H.265 or run below 30fps -- both change how well
      // detection works, and neither was visible anywhere before.
      codec: profile?.codec ?? c.profile?.codec ?? null,
      streamWidth: profile?.width ?? c.profile?.width ?? null,
      streamHeight: profile?.height ?? c.profile?.height ?? null,
      streamFps: profile?.fps ?? c.profile?.fps ?? null,
      // What actually arrives, which is what detection quality depends on.
      // Reported alongside the configured rate rather than instead of it:
      // the console needs both to tell "set wrong" from "network dropping
      // frames", which need opposite advice (ADR-087).
      streamMeasuredFps: c.profile?.measuredFps ?? null,
      streamBitrateKbps: profile?.bitrateKbps ?? c.profile?.bitrateKbps ?? null,
      recordingCount: recordings.length,
      lastRecordingAt: parseRecordingStartedAt(recordings[0]?.name),
      localRetention: localRetention[c.id] ?? {
        recording: 0, waitingForReel: 0, waitingAfterEndOfDay: 0,
        deletesAt: null, readyToDelete: 0,
      },
    };
  });
}

// Whether the venue's account is signed in on this PC, for /ops (2026-12-05):
// a PC set up with a code may have nobody signed in. main.js supplies it
// (auth.js imports this module, so it can't be imported back here).
let ownerSignedIn = () => null;
export function reportOwnerSignedIn(fn) {
  ownerSignedIn = fn;
}

export async function sendHeartbeat(timeoutMs = CONSOLE_REQUEST_TIMEOUT_MS) {
  const connection = getCloudConnection();
  if (!connection) return;

  const cameras = await cameraStatuses();
  const streamEvents = pendingStreamEvents();
  try {
    const res = await fetch(`${connection.consoleUrl}/api/agents/heartbeat`, {
      signal: AbortSignal.timeout(timeoutMs),
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${connection.apiToken}` },
      // appVersion/platform: so the console can show which venues are behind
      // (PIC-222). `app.getVersion` guarded because the test harness's
      // Electron stub has none -- there it is simply not reported.
      body: JSON.stringify({
        cameraCount: cameras.length,
        cameras,
        agentName: getAgentName(),
        ...agentBuildInfo(typeof app.getVersion === "function" ? app.getVersion() : null, process.platform),
        // Part length (0 = whole recordings): the console readies a GPU this
        // long into a session, minus 3 minutes, so part 1 isn't kept waiting
        // for a machine to start (2026-10-27).
        partMinutes: getAutoSplitMinutes(),
        ownerSignedIn: ownerSignedIn(),
        // Recording streams lost and back since the last accepted heartbeat (streamHealth.js).
        streamEvents,
      }),
    });
    if (!res.ok) {
      // A rejected token (e.g. the agent row was deleted server-side)
      // isn't retried forever -- surfaces in status() instead of
      // silently hammering an endpoint that will never accept it again.
      console.error(`[cloud] heartbeat rejected: HTTP ${res.status}`);
      if (lastAttemptOk !== false) logEvent("cloud_disconnected", msg("log.cloudLost"), `HTTP ${res.status}`);
      lastAttemptOk = false;
      consecutiveRejections = res.status === 401 ? consecutiveRejections + 1 : 0;
      if (consecutiveRejections >= REJECTIONS_BEFORE_REMOVED && !removedFromVenue) {
        removedFromVenue = true;
        stopHeartbeatLoop();
        logEvent("cloud_removed", connection.brandName
            ? msg("log.cloudRemoved", { brand: connection.brandName })
            : msg("log.cloudRemovedNoBrand"),
          msg("log.cloudRemovedDetail"));
      }
      return;
    }
    consecutiveRejections = 0;
    if (lastAttemptOk === false) logEvent("cloud_connected", msg("log.cloudReconnected"));
    lastAttemptOk = true;
    ackStreamEvents(streamEvents.map((e) => e.id));
    lastHeartbeatAt = new Date().toISOString();
    // Keeps a Settings-page rename on the console reaching this already-
    // paired agent within one heartbeat cycle, instead of only ever
    // reflecting whatever the brand was named at pairing time.
    const body = await res.json().catch(() => ({}));
    followVenueLanguage(body.brandLanguage);
    if (typeof body.updateRequired === "boolean") updateRequired = body.updateRequired;
    minimumVersion = typeof body.minimumVersion === "string" ? body.minimumVersion : null;
    if (adoptDatabase(body.database)) onDatabaseMoved?.();
    if ((typeof body.brandName === "string" && body.brandName !== connection.brandName)
      || (typeof body.brandTimezone === "string" && body.brandTimezone !== connection.brandTimezone)) {
      saveConnection({
        ...connection,
        ...(typeof body.brandName === "string" ? { brandName: body.brandName } : {}),
        ...(typeof body.brandTimezone === "string" ? { brandTimezone: body.brandTimezone } : {}),
      });
    }
    if (Array.isArray(body.otherAgentNames)) {
      otherAgentNames = body.otherAgentNames.filter((n) => typeof n === "string");
    }
    if (Array.isArray(body.cameras)) {
      calibrationHeard = true;
      calibrationByCameraId.clear();
      for (const c of body.cameras) {
        calibrationByCameraId.set(c.cameraId, {
          isCalibrated: Boolean(c.isCalibrated),
          calibrationRmseFt: c.calibrationRmseFt ?? null,
          calibratedAt: c.calibratedAt ?? null,
        });
      }
    }
    // Dual-stream plan Stage 5: not awaited -- a trim+encode+upload can run
    // well past this heartbeat's own cycle, and the heartbeat's liveness
    // must not wait on it. Each one logs its own failure; one bad fetch
    // must not look like the heartbeat itself failed.
    if (Array.isArray(body.pendingHighResFetches)) {
      processPendingHighResFetches(body.pendingHighResFetches).catch((err) =>
        console.error(`[cloud] high-res fetch pass failed: ${err.message}`));
    }
  } catch (err) {
    // Console unreachable (offline venue, DNS hiccup, console down) --
    // logged, not thrown; the loop just tries again next interval rather
    // than crashing the agent over a transient network blip.
    console.error(`[cloud] heartbeat failed: ${err.message}`);
    if (lastAttemptOk !== false) logEvent("cloud_disconnected", msg("log.cloudLost"), err.message);
    lastAttemptOk = false;
  }
}

// ---- Heartbeats that never overlap, and one that can be asked for now ----
//
// A heartbeat carries the whole camera list, and the console prunes any
// camera that isn't in it. Two in flight at once can therefore arrive out of
// order: an older snapshot that still contains a just-removed camera landing
// AFTER the newer one would re-insert it. So every heartbeat -- the regular
// tick and the ones asked for below -- goes through one runner that allows
// exactly one at a time.
//
// A request that arrives while one is already running sets a flag instead of
// being dropped. The running heartbeat may have taken its snapshot of the
// camera list before the change, so it can't be trusted to include it; a
// second run after it finishes can.
let heartbeatInFlight = null;
let heartbeatRerun = false;

function runHeartbeat({ rerunIfBusy = false } = {}) {
  // Removed: every heartbeat would be refused. A camera change or a rename
  // mustn't restart the knocking.
  if (removedFromVenue) return Promise.resolve();
  if (heartbeatInFlight) {
    if (rerunIfBusy) heartbeatRerun = true;
    return heartbeatInFlight;
  }
  heartbeatInFlight = (async () => {
    try {
      do {
        heartbeatRerun = false;
        try {
          await sendHeartbeat();
        } catch (err) {
          // sendHeartbeat handles a failed POST itself; this is for the
          // part before it, probing the cameras. Never let it escape: the
          // caller is a timer or a fire-and-forget request.
          console.error(`[cloud] heartbeat crashed: ${err.message}`);
        }
      } while (heartbeatRerun);
    } finally {
      heartbeatInFlight = null;
    }
  })();
  return heartbeatInFlight;
}

// Collapses a burst -- adding four cameras in a row, or removing several --
// into one heartbeat. Long enough to catch a burst, short enough that the
// console still hears about a single change within a second or so.
export const HEARTBEAT_DEBOUNCE_MS = 400;
let heartbeatDebounce = null;

/**
 * Tell the console about a change to the camera list now, rather than at the
 * next timer tick. Fire-and-forget: the operator's click never waits on it.
 *
 * A heartbeat probes every camera before it posts, so "now" is as fast as the
 * slowest probe -- a few seconds, not the interval. That is the cost of
 * sending a truthful list; the alternative is reporting a status this machine
 * has not just checked.
 */
export function requestHeartbeat() {
  // Not connected means nothing to tell. sendHeartbeat would return at once
  // anyway; skipping here also avoids arming a timer for nothing.
  if (!getCloudConnection()) return;
  if (heartbeatDebounce) return;
  heartbeatDebounce = setTimeout(() => {
    heartbeatDebounce = null;
    runHeartbeat({ rerunIfBusy: true });
  }, HEARTBEAT_DEBOUNCE_MS);
  // Never the thing keeping the process alive.
  heartbeatDebounce.unref?.();
}

// Wired here, not in main.js, so every path that changes the camera list is
// covered by construction -- including ones added later.
onCamerasChanged(requestHeartbeat);

// The cloud->agent command channel (ADR-071/ADR-073's long-flagged missing
// piece, first built as ADR-077 for start/stop recording, extended by
// ADR-080 for calibration): the console creates a row in `agent_commands`
// (POST /api/commands) and this picks it up here, on the *same* heartbeat
// cadence -- no separate timer, no persistent connection, consistent with
// ADR-071's "polling is fine, none of this is latency-sensitive like live
// video" call. Recording/calibration both still have to run wherever the
// camera actually is, so this just calls the exact same capture.js/
// calibration.js functions desktop's own local controls used to call --
// only the trigger moved, not the action.
async function fetchPendingCommands(connection) {
  try {
    const res = await fetch(`${connection.consoleUrl}/api/agents/commands`, {
      signal: AbortSignal.timeout(CONSOLE_REQUEST_TIMEOUT_MS),
      headers: { Authorization: `Bearer ${connection.apiToken}` },
    });
    if (!res.ok) return [];
    const body = await res.json().catch(() => ({}));
    return Array.isArray(body.commands) ? body.commands : [];
  } catch (err) {
    console.error(`[cloud] fetching commands failed: ${err.message}`);
    return [];
  }
}

async function completeCommand(connection, commandId, status, result) {
  try {
    await fetch(`${connection.consoleUrl}/api/agents/commands/${commandId}`, {
      signal: AbortSignal.timeout(CONSOLE_REQUEST_TIMEOUT_MS),
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${connection.apiToken}` },
      body: JSON.stringify({ status, result: redactCredentials(result ?? null) }),
    });
  } catch (err) {
    console.error(`[cloud] reporting command result failed: ${err.message}`);
  }
}

async function runCommand(command) {
  const camera = listCameras().find((c) => c.id === command.camera_id);
  if (!camera) throw new Error("camera not found");

  // The sample-clip guard only makes sense for recording -- a sample clip
  // has no live stream to capture, but it can absolutely be calibrated
  // (takeCalibrationSnapshot already seeks into the uploaded file for
  // exactly this case), so this can't be a blanket check above the
  // dispatch the way it used to be when recording was the only command.
  if (command.type === "start_recording" || command.type === "stop_recording") {
    if (camera.connectionType === "sampleClip") {
      throw new Error("sample-clip cameras have no live stream to record");
    }
  }

  if (command.type === "start_recording") {
    // Queued while this machine was off or offline, and only reached it
    // after the booking was over. Starting now would record whoever is on
    // the court next, under this booking's link.
    if (startArrivedTooLate(command.params)) {
      throw new Error("The booking had already ended when this machine received its start, so nothing was recorded");
    }
    // Already recording what this start asks for -- Start pressed twice, or
    // this very command run a second time -- so it has succeeded already.
    const current = activeOutDir(camera.id);
    if (current && startMatchesCurrent(command.params, readSessionMeta(current))) {
      return { outDir: current, alreadyRecording: true };
    }
    const started = await startRecording(await checkedBeforeStart(camera));
    // The playing session the console issued with this start (ADR-128):
    // every upload of this recording, whole or in parts, carries it back.
    try {
      writeSessionMeta(started.outDir, command.params);
      const uploadDir = uploadDirFor(started.outDir);
      if (uploadDir !== started.outDir) writeSessionMeta(uploadDir, command.params);
    } catch (err) {
      console.error(`[cloud] could not save the session for ${camera.label}: ${err.message}`);
    }
    // A booking: remember when it ends, so this machine stops it on time
    // with or without the internet, and can pick it back up after a restart.
    const bookingId = command.params?.schedule_booking_id;
    if (bookingId && bookingEndsAt(command.params) != null) {
      noteBookingRecording({ cameraId: camera.id, bookingId, endsAt: command.params.ends_at, outDir: started.outDir });
    }
    return started;
  }
  if (command.type === "stop_recording") {
    // A booking's stop ends that booking's recording, not whatever else this
    // camera is recording now (see stopTargets).
    const current = activeOutDir(camera.id);
    if (current && !stopTargets(command.params, readSessionMeta(current))) {
      logEvent("recording_stop_skipped", msg("log.stopSkipped", { label: camera.label }),
        msg("log.stopSkippedDetail"));
      return { stopped: false, skipped: "the current recording belongs to a different session" };
    }
    const result = await stopRecording(camera.id);
    const scheduled = Boolean(command.params?.schedule_booking_id);
    // A booking this machine is tracking: it sends it, not this stop --
    // one sender, retried until the console has it. Marking it stopped
    // hands it over now rather than at the booking's end on this machine's
    // clock. Covers the recording this stop just ended and one that had
    // already ended (the app restarted mid-booking and couldn't resume).
    const note = (result.stopped && findBookingRecording({ cameraId: camera.id, outDir: result.outDir }))
      || (scheduled && findBookingRecording({ bookingId: command.params.schedule_booking_id }));
    if (note) {
      updateBookingRecording(note, { stopped: true });
      bookingEndTick().catch((err) => console.error(`[recordings] booking end: ${err.message}`));
    }
    if (!result.stopped) return result;
    // Re-measure from what was actually captured. Free (a local file), more
    // truthful than probing the live stream, and the only thing that would
    // ever notice someone changing the camera's frame rate after it was
    // added -- an RTSP camera has no ONVIF profile the heartbeat could
    // refresh instead.
    if (result.measureFrom) {
      measureStreamFps(result.measureFrom)
        .then((fps) => { if (fps != null) setCameraProfile(camera.id, { ...(camera.profile ?? {}), measuredFps: fps }); })
        .catch((err) => console.error(`[cloud] post-recording fps check failed: ${err.message}`));
    }
    // A booked session has to produce a reel without anyone touching
    // anything -- that is the entire point of booking it. A stop the
    // operator triggered themselves keeps its manual send, since silently
    // spending GPU money on a recording someone stopped by hand isn't
    // obviously wanted. (Auto-split sends in parts for any stop; see
    // finishRecording.)
    if (result.outDir && !note) await finishRecording(camera, result.outDir, { send: scheduled });
    return result;
  }
  // A player extended (or otherwise changed) their check-in's end time
  // after it started recording (pic-vision-cloud-console's
  // player_update_check_in_end). The booking's original end time was
  // already noted locally in bookingRecordings' store at start time (see
  // start_recording above) -- bookingEndTick only ever reads that local
  // copy, never the database, so without this command a player's
  // extension would silently do nothing and the camera would still stop
  // at the old, too-early time. No note found means nothing to update --
  // the recording already ended, or this machine never tracked it (an
  // older desktop version, or a restart lost it), either way there is
  // nothing here to correct.
  if (command.type === "update_recording_end") {
    const bookingId = command.params?.schedule_booking_id;
    const newEndsAt = bookingEndsAt(command.params);
    if (!bookingId || newEndsAt == null) {
      throw new Error("update_recording_end needs both schedule_booking_id and ends_at");
    }
    const note = findBookingRecording({ bookingId });
    if (!note) return { updated: false, reason: "no local recording tracked for this booking" };
    updateBookingRecording({ bookingId }, { endsAt: command.params.ends_at });
    return { updated: true };
  }
  // Console-driven calibration (ADR-080) -- see calibration.js's header
  // for why this replaced ADR-077's "scoped out" call on moving it here.
  if (command.type === "grab_calibration_snapshot") return await grabAndUploadSnapshot(camera);
  // The console's live view (liveStream.js): start renews a 90-second lease
  // while its viewer is open; stop is the viewer closing.
  if (command.type === "start_live_view") return startConsoleLiveView(camera);
  if (command.type === "stop_live_view") return await stopConsoleLiveView(camera.id);
  // apply_calibration is no longer an agent command (ADR-084): the fit
  // needs OpenCV, so it runs on the operator's job runner instead and the
  // console turns those clicks into a `jobs` row, not a command for us.
  //
  // send_to_cloud (PIC-136 follow-up, 2026-09-10): deliberately sample-clip
  // only. A live camera has a *history* of past recordings and no console
  // button could say which one it means without the bigger footage-upload-
  // order redesign PIC-136 punted on; a sample-clip camera has exactly one
  // recording (its own file -- see listRecordings' sampleClip branch), so
  // there's no ambiguity and nothing new to build: this just calls the same
  // sendRecordingToCloud() a scheduled booking's auto-send already uses.
  if (command.type === "send_to_cloud") {
    if (camera.connectionType !== "sampleClip") {
      throw new Error("send_to_cloud is only supported for sample-clip cameras");
    }
    const [recording] = listRecordings(camera);
    if (!recording) throw new Error("no sample clip file found for this camera");
    sendRecordingToCloud(camera, recording.dir);
    return { queued: true };
  }
  throw new Error(`unknown command type: ${command.type}`);
}

// Fire-and-forget: runCloudJob uploads in the background and tracks its own
// state in the recording's cloud_job/status.json, exactly as it does for a
// manual send, so nothing here needs to wait for it. Failures are logged to
// the activity log by runCloudJob itself.
function sendRecordingToCloud(camera, recordingDir, sessionIdOverride) {
  const sessionId = sessionIdOverride ?? `${camera.label}-${basename(recordingDir)}`.replace(/[^a-zA-Z0-9._-]+/g, "_");
  return runCloudJob({
    recordingDir,
    videoPath: camera.connectionType === "sampleClip" ? camera.sampleClipPath : undefined,
    targetSec: 180,
    sessionId,
    cameraId: camera.id,
    cameraLabel: camera.label,
  }).catch((err) => {
    console.error(`[cloud] scheduled send failed for ${camera.label}: ${err.message}`);
    logEvent("pipeline_failed", msg("log.scheduledUploadFailed", { label: camera.label }), err.message);
  });
}

// What happens to a recording nobody is tracking as a booking once it has
// stopped -- a hand start, or a booking from a console that doesn't send
// its end time. Auto-split on: whatever hasn't gone out yet leaves now as
// the final part, for any stop, since the operator chose to have
// recordings sent in parts; awaited only as far as creating the part.
// Otherwise the whole recording goes when `send` says so (a booking).
async function finishRecording(camera, outDir, { send }) {
  // outDir is always main's -- everything upload-related routes it through
  // uploadDirFor so a dual-stream camera's sub-stream (Stage 2), not its
  // full-res main, is what actually gets chunked/uploaded.
  await ensureLocalProxySegments(outDir);
  const uploadDir = uploadDirFor(outDir);
  if (getAutoSplitMinutes() > 0) {
    await sendDueParts(camera, uploadDir, { stillRecording: false, flush: true });
    return;
  }
  if (send) sendRecordingToCloud(camera, uploadDir);
}

// ---------- bookings end on this machine's clock (bookingRecordings.js) ----------

// Has this recording reached the console -- a job exists for it (whole),
// or every piece of it is in a part that has one (auto-split)? That, not
// "a send was tried", is when a booking's note can go.
function reachedConsole(outDir) {
  if (getAutoSplitMinutes() > 0) {
    const parts = listParts(outDir);
    const inParts = new Set(parts.flatMap((p) => p.segments));
    return readdirSync(outDir).filter((f) => SEGMENT_RE.test(f)).every((f) => inParts.has(f))
      && parts.every((p) => existsSync(join(p.dir, "cloud_job", "job.json")));
  }
  return existsSync(join(outDir, "cloud_job", "job.json"));
}

// Sends in progress, by recording folder. An upload runs for as long as the
// uplink needs, far longer than one tick; this is what stops the next tick
// starting a second one.
const bookingSendsInFlight = new Set();

let bookingTickRunning = false;

/**
 * Stop, send, and keep sending until the console has it: every booking
 * recording whose booking is over (or whose stop already came). Runs on a
 * short timer from main.js, internet or not, and is the only thing that
 * sends a tracked booking -- the console's stop just marks it.
 *
 * The console's stop may be stopping the same recording at the same moment;
 * stopRecording() gives `stopped: true` to only one of them, and the other
 * is simply seen as "not recording" on the next tick.
 */
export async function bookingEndTick(now = Date.now()) {
  if (bookingTickRunning) return;
  bookingTickRunning = true;
  try {
    for (const note of bookingsToFinish(listBookingRecordings(), now)) {
      const camera = listCameras().find((c) => c.id === note.cameraId);
      if (!camera || !existsSync(note.outDir)) {
        forgetBookingRecording(note);
        continue;
      }
      if (activeOutDir(camera.id) === note.outDir) {
        const result = await stopRecording(camera.id);
        if (!result.stopped) continue; // being stopped elsewhere right now; next tick
        logEvent("recording_stopped", msg("log.bookingStopped", { label: camera.label }), note.outDir);
      }
      if (!newestSegment(note.outDir)) {
        logEvent("pipeline_failed", msg("log.bookingNothingRecorded", { label: camera.label }), note.outDir);
        forgetBookingRecording(note);
        continue;
      }
      await ensureLocalProxySegments(note.outDir);
      // note.outDir is always main's. uploadDirFor resolves the directory
      // that's actually chunked/uploaded for it (a dual-stream camera's
      // sub-stream, Stage 2) -- every check below reads tracking state
      // (cloud_job/, pipeline.js's own active map) that only ever lives
      // under that directory, never under main's.
      const uploadDir = uploadDirFor(note.outDir);
      if (reachedConsole(uploadDir)) {
        forgetBookingRecording(note);
        continue;
      }
      if (bookingSendsInFlight.has(note.outDir) || isPipelineRunning(uploadDir)) continue;
      if (!sendDue(note, now)) continue;
      if (note.lastSendAt) logEvent("pipeline_started", msg("log.bookingRetrySend", { label: camera.label }), note.outDir);
      updateBookingRecording(note, { stopped: true, lastSendAt: now });
      bookingSendsInFlight.add(note.outDir);
      // Not awaited: an upload takes as long as the uplink needs. Whether it
      // reached the console is re-checked on a later tick, from disk.
      Promise.resolve(getAutoSplitMinutes() > 0
        ? sendDueParts(camera, uploadDir, { stillRecording: false, flush: true })
        : sendRecordingToCloud(camera, uploadDir))
        .catch((err) => console.error(`[recordings] sending ${camera.label}: ${err.message}`))
        .finally(() => bookingSendsInFlight.delete(note.outDir));
    }
  } finally {
    bookingTickRunning = false;
  }
}

/**
 * Called once at launch, before the heartbeat or any command can start a
 * recording. First stops anything a crash left running, then carries on
 * every booking that is still on; one that ended while the app was down is
 * left to bookingEndTick, run straight after, to send.
 */
export async function recoverRecordingsAfterRestart(now = Date.now()) {
  await cleanUpOrphanedRecordings();
  const cameras = listCameras();
  const plan = planAfterRestart(listBookingRecordings(), now, {
    cameraIds: new Set(cameras.map((c) => c.id)),
    folderExists: existsSync,
  });
  for (const { note, action } of plan) {
    if (action === "drop") {
      forgetBookingRecording(note);
    } else if (action === "resume") {
      const camera = cameras.find((c) => c.id === note.cameraId);
      try {
        await startRecording(await checkedBeforeStart(camera), { resumeInto: note.outDir });
      } catch (err) {
        // Keep the note: at the booking's end, bookingEndTick sends what
        // was recorded before the restart.
        logEvent("recording_failed", msg("log.bookingNotResumed", { label: camera.label }), err.message);
      }
    }
  }
  await bookingEndTick(now);
}

// ---------- auto-split (autoSplit.js) ----------

// Parts whose send is in progress but hasn't reached a console job yet:
// without this, the retry pass below would see "no job.json" a moment after
// sending and send the same part again.
const partsInFlight = new Set();

function sendPart(camera, recordingDir, part) {
  partsInFlight.add(part.dir);
  logEvent("pipeline_started", msg("log.sendingPart", { label: camera.label, part: part.name, n: part.segments.length, minutes: SEGMENT_MINUTES }));
  Promise.resolve(sendRecordingToCloud(camera, part.dir, partSessionId(camera.label, recordingDir, part.name)))
    .finally(() => partsInFlight.delete(part.dir));
}

function reportSessionEnd(camera, recordingDir) {
  const report = sessionEndReport(recordingDir);
  if (!report) return;
  const connection = getCloudConnection();
  if (!connection?.apiToken) return;
  fetch(`${connection.consoleUrl}/api/agents/recording-sessions/${report.recordingSessionId}/end`, {
    signal: AbortSignal.timeout(30_000),
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${connection.apiToken}` },
    body: JSON.stringify({ partCount: report.partCount }),
  })
    .then((res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); })
    .catch((err) => console.error(`[autosplit] ${camera.label}: could not report the session's end: ${err.message}`));
}

/** Create and send the parts that are due for one recording; resend any whose earlier send never reached the console. */
function sendDueParts(camera, recordingDir, { stillRecording, flush }) {
  const minutes = getAutoSplitMinutes();
  if (!minutes) return Promise.resolve([]);
  return serialized(async () => {
    const isRunning = (dir) => isPipelineRunning(dir) || partsInFlight.has(dir);
    for (const part of unsentParts(recordingDir, isRunning)) sendPart(camera, recordingDir, part);
    const created = makeDueParts(recordingDir, { stillRecording, partMinutes: minutes, flush });
    for (const part of created) sendPart(camera, recordingDir, part);
    // Recording has stopped and the last part is cut: say so, with how many
    // parts there are, so the session's GPUs stop waiting once all arrive.
    // Best effort and safe to repeat; without it they wait one part length.
    if (!stillRecording && flush) reportSessionEnd(camera, recordingDir);
    return created.map((p) => p.name);
  });
}

/** Every recording in progress: send its parts that are due. Called on a timer from main.js. */
let autoSplitTickRunning = false;
export async function autoSplitTick() {
  if (autoSplitTickRunning) return;
  autoSplitTickRunning = true;
  try {
    for (const camera of listCameras()) {
      if (camera.connectionType === "sampleClip") continue;
      const dir = activeOutDir(camera.id);
      if (!dir) continue;
      try {
        // Make a 720p copy only from finalized main segments. This also
        // runs when auto-split is off, so the work keeps pace with filming.
        await ensureLocalProxySegments(dir, { stillRecording: true });
        if (getAutoSplitMinutes()) await sendDueParts(camera, uploadDirFor(dir), { stillRecording: true, flush: false });
      } catch (err) {
        console.error(`[autosplit] ${camera.label}: ${err.message}`);
        logEvent("recording_proxy_failed", `${camera.label}: couldn't prepare the 720p upload copy`, err.message);
      }
    }
  } finally {
    autoSplitTickRunning = false;
  }
  await resendStrandedParts().catch((err) => console.error(`[autosplit] resend sweep: ${err.message}`));
}

// Parts of finished recordings that never reached the console, or whose
// upload gave up: sent again until they do. The pass in sendDueParts only
// covers the recording in progress, so a part stranded by an internet drop
// stayed on the venue machine for good once its recording ended (PGC
// 2026-11-24: parts 3-12 of the 10:00 session).
const lastResendAt = new Map();

async function resendStrandedParts(now = Date.now()) {
  if (!getCloudConnection()?.apiToken) return;
  const isRunning = (dir) => isPipelineRunning(dir) || partsInFlight.has(dir);
  for (const camera of listCameras()) {
    if (camera.connectionType === "sampleClip") continue;
    for (const recording of recentFinishedRecordings(listRecordings(camera), now)) {
      const uploadDir = uploadDirFor(recording.dir);
      await serialized(async () => {
        for (const part of unsentParts(uploadDir, isRunning)) {
          if (now - (lastResendAt.get(part.dir) ?? 0) < RESEND_EVERY_MS) continue;
          lastResendAt.set(part.dir, now);
          sendPart(camera, uploadDir, part);
        }
      });
    }
  }
}

/** "Send what's recorded so far": every finished, unsent segment of this camera's recording goes out now as a part. */
export async function autoSplitSendNow(cameraId) {
  const camera = listCameras().find((c) => c.id === cameraId);
  if (!camera) throw new Error("Camera not found");
  const dir = activeOutDir(cameraId);
  if (!dir) throw new Error(tm("main.parts.notRecording", { label: camera.label }));
  if (!getAutoSplitMinutes()) throw new Error(tm("main.parts.turnOn"));
  await ensureLocalProxySegments(dir, { stillRecording: true });
  const sent = await sendDueParts(camera, uploadDirFor(dir), { stillRecording: true, flush: true });
  return { sent };
}

async function processCommands() {
  const connection = getCloudConnection();
  if (!connection) return;
  // Recorded on every real attempt, however it was triggered (the realtime
  // push or the tick's own fallback) -- this is what shouldSweepCommands()
  // measures its watchdog window from, so commands actually flowing over
  // the push channel keep resetting it and the watchdog only ever fires
  // during a genuine silence.
  lastSweepAt = Date.now();
  const commands = await fetchPendingCommands(connection);
  // Sequential, not Promise.all -- two commands for the same camera
  // arriving in one batch (e.g. a fast double-click before the console's
  // own button re-renders) should apply in order, not race.
  for (const command of commands) {
    // Already carried out; only the report went missing. Say it again
    // rather than do it again (commandMemory.js).
    const earlier = rememberedResult(command.id);
    if (earlier) {
      await completeCommand(connection, command.id, earlier.status, earlier.result);
      continue;
    }
    let status = "done";
    let result;
    try {
      result = await withDeadline(runCommand(command), COMMAND_DEADLINE_MS, command.type);
    } catch (err) {
      status = "error";
      result = { error: err.message };
    }
    // Written down before the report, so a report that never arrives
    // can't make it run again.
    rememberResult(command.id, status, result);
    await completeCommand(connection, command.id, status, result);
  }
}

// Runs the same pending-commands pass the heartbeat tick does, on demand.
//
// Debounced because the realtime channel fires per inserted row: the
// console sending two commands at once would otherwise start two
// overlapping passes, and processCommands() is deliberately sequential.
let commandsRunning = null;
let commandsQueued = false;

export async function processCommandsNow() {
  if (commandsRunning) {
    commandsQueued = true; // something arrived mid-pass; sweep again after
    return commandsRunning;
  }
  commandsRunning = (async () => {
    try {
      await processCommands();
    } finally {
      commandsRunning = null;
      if (commandsQueued) {
        commandsQueued = false;
        await processCommandsNow();
      }
    }
  })();
  return commandsRunning;
}

export function startHeartbeatLoop() {
  if (heartbeatTimer) return; // already running
  if (!getCloudConnection()) return;
  const tick = async () => {
    // processCommands() first, not sendHeartbeat() -- a command executed
    // this tick (e.g. start_recording) changes local state (isRecording())
    // that cameraStatuses() reads; running the heartbeat first would report
    // the *old* state and make the console wait a full extra cycle to see
    // a change that already happened this tick.
    //
    // Mostly skipped while the Realtime push channel is connected
    // (2026-09-20). Commands already arrive over that websocket, which
    // costs nothing per message and is what makes "Calibrate" feel
    // instant; this sweep is the fallback commandChannel.js's own header
    // describes, for a dropped socket or Realtime being down. Running it
    // every tick doubled every agent's cloud-function usage to buy nothing.
    //
    // Not skipped unconditionally, though (2026-09-22, ADR-122):
    // shouldSweepCommands() also runs it on a long watchdog interval even
    // while the channel claims to be live, because "live" is just a status
    // callback that a silently-dead socket may never receive -- see
    // COMMAND_SWEEP_WATCHDOG_MS for the incident that found this.
    //
    // Bounded (2026-09-21): a pass that never finishes used to hold this tick
    // -- and with it the heartbeat -- forever, while the app went on saying
    // "Connected". The pass still gets its head start; it just cannot keep
    // the heartbeat waiting past SWEEP_WAIT_MS.
    if (shouldSweepCommands(isCommandChannelLive(), Date.now() - lastSweepAt)) {
      await withDeadline(processCommandsNow(), SWEEP_WAIT_MS, "command sweep").catch(() => {});
    }
    runHeartbeat(); // don't wait a full interval for the first "online" signal
  };
  tick();
  heartbeatTimer = setInterval(tick, HEARTBEAT_INTERVAL_MS);
  // Without the push channel (a PC set up with a code has no owner session to
  // open it with, or the socket is down) commands are fetched every few
  // seconds, not once a minute: a booking or live view waits seconds, not a minute.
  fallbackPollTimer = setInterval(() => {
    if (!isCommandChannelLive() && !commandsRunning) processCommandsNow().catch(() => {});
  }, FALLBACK_COMMAND_POLL_MS);
}

export function stopHeartbeatLoop() {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = null;
  if (fallbackPollTimer) clearInterval(fallbackPollTimer);
  fallbackPollTimer = null;
}
