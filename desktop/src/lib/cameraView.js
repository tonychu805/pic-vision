import { frameRateLevel } from "../../electron/cameras/frameRate.js";
import { translator } from "../../electron/i18n/index.js";

// Every function below that produces words takes the translator last and
// defaults to English, so the logic tests keep reading plain English and the
// UI passes its own `t`.
const english = translator("en");
// Derives the mockup's card/detail view-model (STATE_META, card(), sel())
// from real data: configured cameras (cameraAPI.list()/add()), transient
// discovery results (cameraAPI.discover()), and per-camera live-test status
// (cameraAPI.testConnection()) -- unlike the mockup's static DEVICES
// sample, every field here traces to a real call or is explicitly "Not
// available" rather than invented (ONVIF's GetDeviceInformation has no
// MAC address field, so that one's always "Not available", never guessed).

// The status dot each of these used to carry is gone (2026-09-06): it sat
// next to the tag saying the same thing twice, and three of the six
// states drew it in near-identical greys (neutral-600/500/400), so it
// added noise rather than a second reading of the state. The tag now
// carries a semantic colour instead of every non-ok state being the same
// neutral chip.
//
// "Online", not "Streaming" (2026-09-06): all this state means is that
// testConnection reached the camera. Nothing is being streamed or
// recorded -- recording is started from the cloud console -- and
// "Streaming" invited a venue owner to believe footage was being captured.
export const STATE_META = {
  ok: { labelKey: "state.ok", tagClass: "tag tag-success" },
  checking: { labelKey: "state.checking", tagClass: "tag tag-neutral" },
  offline: { labelKey: "state.offline", tagClass: "tag tag-danger" },
  auth: { labelKey: "state.auth", tagClass: "tag tag-warning" },
  // The camera answered; its ONVIF control service didn't. Distinct from
  // `offline` because the RTSP stream is a different port and may be
  // perfectly fine -- which is exactly the case that made two cameras read
  // "Not answering" while live view played from both (2026-09-07).
  service: { labelKey: "state.service", tagClass: "tag tag-warning" },
  // The camera answered over HTTPS with a certificate we can't verify --
  // same tier as `auth`/`service`: it isn't down, it's a decision, and the
  // only place that decision gets made is the add-flow dialog, not here.
  untrustedCert: { labelKey: "state.untrustedCert", tagClass: "tag tag-warning" },
  // A sample clip whose file has been moved or deleted since it was added.
  missing: { labelKey: "state.missing", tagClass: "tag tag-danger" },
  // Two sweep-hit levels, distinct from `auth` (which means "we know this
  // is ONVIF, just needs credentials"): `rtsp` means an actual RTSP
  // OPTIONS handshake completed (RFC 2326 -- needs no credentials, so this
  // is a real protocol-level confirmation, not a guess) -- something is
  // definitely speaking RTSP, ONVIF support is still unknown. `unconfirmed`
  // is weaker still: the TCP port answered but nothing recognizable as
  // RTSP came back, so this could be any service, camera or not.
  rtsp: { labelKey: "state.rtsp", tagClass: "tag tag-outline" },
  unconfirmed: { labelKey: "state.unconfirmed", tagClass: "tag tag-neutral" },
};

// Builds a full card for one configured (persisted) camera -- the only
// place this shape is assembled, so a card handed to cardVisuals()/JSX
// always has every field STATE_META and the detail page expect. A card
// missing `state` (or any of these) isn't just visually incomplete --
// cardVisuals() does `STATE_META[card.state].label` with no fallback, so
// a card built any other way throws and takes down the whole render tree
// (found 2026-09-01: the post-sign-in flow in App.jsx built one of these
// by hand, missing every field but `key`/`kind`/`camera`, and crashed the
// app the moment a real ONVIF sign-in actually succeeded for the first
// time this session -- the underlying `cameraAPI.add()` call had already
// completed and saved the camera, so it looked like "sign in failed" when
// the save had actually worked and only the *next* render crashed).
export function configuredCard(c, state, tr = english) {
  const isSampleClip = c.connectionType === "sampleClip";
  return {
    key: c.id,
    kind: "configured",
    camera: c,
    name: c.label,
    // A sample-clip camera has no network address -- nothing to show here.
    ip: isSampleClip ? null : c.hostname,
    subtitle: isSampleClip
      ? tr("view.sampleClip")
      : [c.manufacturer, c.model].filter(Boolean).join(" ") || (c.connectionType === "rtsp" ? tr("view.camera") : tr("view.onvifCamera")),
    state,
  };
}

// A "card" is either a configured (persisted) camera, an ONVIF discovery
// result not yet signed in to, or a network-sweep hit (RTSP port open,
// ONVIF unconfirmed) -- unified so the grid can render all three the same
// way the mockup's DEVICES list does (some entries already streaming, some
// needing auth).
export function buildCards({ configured, discovered, sweepHits, statusById }, tr = english) {
  // .filter(Boolean): a sample-clip camera has no hostname, and several
  // configured ones sharing `undefined` here must never be treated as the
  // same discovered/sweep device.
  const configuredHostnames = new Set(configured.map((c) => c.hostname).filter(Boolean));

  // Keyed by id, not hostname -- a sample-clip camera has no hostname at
  // all, and two of them would otherwise collide under the same
  // `undefined` key and show each other's status.
  const configuredCards = configured.map((c) => configuredCard(c, statusById[c.id] ?? "checking", tr));

  // Plain-language names for anything not yet added -- a venue owner has
  // no use for a raw IP or protocol name as the headline.
  //
  // The headline is now whatever the device calls ITSELF, in this order:
  // the name someone set on the camera (SSDP friendlyName, or the ONVIF
  // name scope), then its model, then the MAC vendor, then a generic
  // fallback. Measured on real hardware 2026-09-09: the Synology answers
  // only SSDP ("pic-vision-test-001-BC500", model BC500, serial
  // 2310VSRCJY482) and the Tapo only ONVIF (name/hardware C200, location
  // "Hong Kong"), so both sources feed this and neither alone is enough.
  const discoveredCards = discovered
    .filter((d) => !configuredHostnames.has(d.hostname))
    .map((d) => ({
      key: d.hostname,
      kind: "discovered",
      device: d,
      name: deviceHeadline(d) ?? (d.vendor ? tr("view.vendorCamera", { vendor: d.vendor }) : tr("view.cameraFound")),
      detail: deviceDetail(d, tr),
      ip: `${d.hostname}:${d.port}`,
      // Identity beats an action prompt here: the state tag already says
      // what to do ("Needs sign-in"), and "Tap to sign in" told nobody
      // WHICH camera they were about to sign in to.
      subtitle: deviceDetail(d, tr) ?? tr("view.tapSignIn"),
      state: "auth",
    }));

  const discoveredHostnames = new Set(discovered.map((d) => d.hostname));
  const sweepCards = (sweepHits ?? [])
    .filter((s) => !configuredHostnames.has(s.hostname) && !discoveredHostnames.has(s.hostname))
    .map((s) => ({
      key: s.hostname,
      kind: "sweep",
      device: s,
      // Confidence-appropriate wording: `confirmed` means a real RTSP
      // handshake happened -- safe to call it a camera. `unconfirmed`
      // means only that a port answered -- could be anything, so it's
      // called a "device," not a "camera," until proven otherwise.
      name:
        deviceHeadline(s) ??
        (s.confirmed
          ? s.vendor
            ? tr("view.vendorCameraFound", { vendor: s.vendor })
            : tr("view.cameraFound")
          : s.vendor
            ? tr("view.vendorDeviceFound", { vendor: s.vendor })
            : tr("view.possibleDevice")),
      detail: deviceDetail(s, tr),
      ip: `${s.hostname}:${s.port}`,
      subtitle: deviceDetail(s, tr) ?? (s.confirmed ? tr("view.tapSetUp") : tr("view.tapCheck")),
      // A device that declares itself a camera over SSDP
      // (deviceType IPCamera:1) is a camera, whatever the port sweep
      // could infer on its own.
      state: s.confirmed || s.declaredCamera ? "rtsp" : "unconfirmed",
    }));

  return [...configuredCards, ...discoveredCards, ...sweepCards];
}

// The name the device gives itself, if it gives one. A model number is
// better than "Camera found" but worse than "Court 3 baseline", so the
// operator-set name wins where there is one.
export function deviceHeadline(device) {
  const ssdpName = device.ssdp?.friendlyName;
  const onvifName = device.scopes?.name;
  const model = device.ssdp?.model ?? device.scopes?.hardware;
  const named = ssdpName ?? onvifName ?? null;
  if (named && model && !named.includes(model)) return `${named} · ${model}`;
  return named ?? model ?? null;
}

// The line underneath: what distinguishes two of the same model on the
// same pole. Serial and MAC are both printed on the camera's own body,
// which is what someone standing next to it can compare against.
export function deviceDetail(device, tr = english) {
  const parts = [];
  if (device.ssdp?.manufacturer && device.ssdp.manufacturer !== device.vendor) parts.push(device.ssdp.manufacturer);
  else if (device.vendor) parts.push(device.vendor);
  if (device.scopes?.location) parts.push(device.scopes.location);
  if (device.ssdp?.serial) parts.push(tr("view.serial", { serial: device.ssdp.serial }));
  if (device.mac) parts.push(tr("view.mac", { mac: device.mac.slice(-8) }));
  return parts.length ? parts.join(" · ") : null;
}

/**
 * What a camera that answers is actually ready for (2026-09-29).
 *
 * The list used to say "Online" for any camera it could reach -- including
 * one whose frame rate is too low to record by default, and without saying which
 * camera was recording or still needed calibrating. The list is the home
 * screen; "can I reach it?" is the wrong question for it to answer.
 *
 * Calibration only counts once the console has reported it
 * (`calibrationKnown`); before that "not calibrated" just means "not heard".
 * A sample clip can't record, so it is only ever Ready or Needs calibration.
 */
export function readiness(camera, tr = english) {
  const fps = frameRateLevel(camera);
  if (camera.isRecording) return { label: tr("ready.recording"), tagClass: "tag tag-accent" };
  if (fps === "blocked") return camera.allowLowFpsRecording === true
    ? { label: tr("ready.fpsLow"), tagClass: "tag tag-warning" }
    : { label: tr("ready.fpsBlocked"), tagClass: "tag tag-danger" };
  if (camera.calibrationKnown && !camera.isCalibrated) return { label: tr("ready.needsCalibration"), tagClass: "tag tag-warning" };
  if (fps === "low") return { label: tr("ready.fpsLow"), tagClass: "tag tag-warning" };
  if (!camera.calibrationKnown) return { label: tr(STATE_META.ok.labelKey), tagClass: STATE_META.ok.tagClass };
  return { label: tr("ready.ready"), tagClass: "tag tag-success" };
}

export function cardVisuals(card, tr = english) {
  const meta = STATE_META[card.state];
  const live = card.state === "ok";
  // "Online" reads wrong for a sample-clip camera, which has no network
  // presence at all -- STATE_META's "ok" for one of those just means "its
  // file is there," so say that instead.
  const isSampleClip = card.kind === "configured" && card.camera.connectionType === "sampleClip";
  const ready = card.kind === "configured" && card.state === "ok" ? readiness(card.camera, tr) : null;
  return {
    ...card,
    stateLabel: ready ? (isSampleClip && ready.label === tr(STATE_META.ok.labelKey) ? tr("ready.fileReady") : ready.label) : tr(meta.labelKey),
    stateTagClass: ready ? ready.tagClass : meta.tagClass,
    live,
    thumbIcon: live
      ? "ph ph-video-camera"
      : card.state === "rtsp"
        ? "ph ph-video-camera"
        : card.state === "unconfirmed"
          ? "ph ph-question"
          : card.state === "auth"
            ? "ph ph-lock-simple"
            : "ph ph-plugs",
  };
}

// Identity/network/streams panels for the detail page -- "Not available"
// wherever ONVIF's GetDeviceInformation genuinely has no such field, rather
// than inventing MAC/subnet/gateway values the way the mockup's fixtures do.
// What the camera says it's actually sending, read from its ONVIF profile
// when it was added or last checked (cameras/store.js's streamProfile).
// Shown because all three numbers change how well detection works and none
// of them were visible anywhere before: H.265 has silently broken decoding
// on this project's footage once already, and anything below 30fps makes the
// ball travel further between frames than the tracker was tuned for.
export function profileSpec(camera, tr = english) {
  const p = camera.profile;
  if (!p) return null;
  const parts = [];
  if (p.codec) parts.push(p.codec === "H265" ? "H.265" : p.codec === "H264" ? "H.264" : p.codec);
  if (p.width && p.height) parts.push(`${p.width}x${p.height}`);
  const fps = frameRateSummary(camera, tr);
  if (fps) parts.push(fps);
  if (p.bitrateKbps) parts.push(tr("view.mbps", { n: (p.bitrateKbps / 1000).toFixed(1) }));
  return parts.length ? parts.join(" · ") : null;
}

// Three states, never two. "No warning" previously meant either "checked,
// fine" or "never managed to check" -- indistinguishable, which is the same
// silent-failure shape the frame-rate guard exists to remove, just moved up
// a level. A camera we couldn't measure says so.
export function frameRateSummary(camera, tr = english) {
  const num = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
  const configured = num(camera.profile?.fps);
  const measured = num(camera.profile?.measuredFps);
  if (measured === null && configured === null) return tr("view.fpsNotDetermined");
  if (measured !== null && configured !== null && Math.abs(measured - configured) / configured > 0.15) {
    return tr("view.fpsMismatch", { configured, measured: Math.round(measured) });
  }
  const effective = measured ?? configured;
  return tr(measured !== null ? "view.fpsMeasured" : "view.fps", { fps: Math.round(effective) });
}

export function detailPanels(camera, tr = english) {
  const na = tr("panel.na");
  // A camera added via the RTSP fallback never went through ONVIF's
  // GetDeviceInformation -- model/serial/firmware are genuinely
  // unknown, not just unset, so this says so rather than implying
  // they were looked up and came back empty.
  const naNoOnvif = tr("panel.naNoOnvif");
  const viaRtsp = camera.connectionType === "rtsp";
  if (camera.connectionType === "sampleClip") {
    return {
      identity: [
        { k: tr("panel.source"), v: tr("panel.uploadedClip") },
        { k: tr("panel.vendor"), v: na },
        { k: tr("panel.model"), v: na },
        { k: tr("panel.serial"), v: na },
        { k: tr("panel.firmware"), v: na },
      ],
      network: [{ k: tr("panel.address"), v: na }, { k: tr("panel.mode"), v: tr("panel.notNetworked") }],
      streams: camera.sampleClipPath
        ? [{ label: "FILE", url: camera.sampleClipPath, spec: tr("panel.fileSpec") }]
        : [],
    };
  }
  return {
    identity: [
      { k: tr("panel.vendor"), v: camera.manufacturer || na },
      { k: tr("panel.model"), v: viaRtsp ? naNoOnvif : camera.model || na },
      { k: tr("panel.serial"), v: viaRtsp ? naNoOnvif : camera.serialNumber || na },
      { k: tr("panel.mac"), v: na },
      { k: tr("panel.firmware"), v: viaRtsp ? naNoOnvif : camera.firmwareVersion || na },
    ],
    network: [
      { k: tr("panel.address"), v: `${camera.hostname}:${camera.port}` },
      {
        k: viaRtsp ? tr("panel.streamPath") : tr("panel.onvifPath"),
        v: camera.path || (viaRtsp ? na : tr("panel.onvifDefault")),
      },
      { k: tr("panel.mode"), v: na },
      { k: tr("panel.subnet"), v: na },
      { k: tr("panel.gateway"), v: na },
    ],
    streams: camera.streamUri
      ? [{ label: "MAIN", url: camera.streamUri, spec: profileSpec(camera, tr) || (viaRtsp ? tr("panel.foundDirectly") : tr("panel.reportedByCamera")) }]
      : [],
  };
}
