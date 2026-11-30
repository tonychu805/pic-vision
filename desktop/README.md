# Desktop client / local agent (POC)

Venue owner-facing local app -- per `DECISIONS.md` ADR-071 (2026-09-02),
this is the **local agent** half of a two-part architecture: it owns
everything that has to run on a machine physically at the venue (camera
discovery/management, recording, and eventually calibration/transcode/
upload), while a separate, not-yet-built cloud web app owns everything
that's just data (scheduling, court/venue management, delivery to
players). See `STRATEGY.md` §5 for the full split and `progress/09.02
progress overview.md` for how it was decided. Built so far: camera
discovery/management, recording (`electron/capture.js`, though as of
2026-09-05's `ADR-080` the desktop app itself only shows read-only
status — Start/Stop is console-only), calibration (`electron/
calibration.js`, 2026-09-03; as of `ADR-080` the same day, desktop only
grabs a snapshot and runs the homography math — the 14-point clicking UI
moved to the cloud console too), triggering transcode/upload/
inference/reel-cutting by invoking the existing Python as a subprocess
(`electron/pipeline.js`, PIC-68), and — as of 2026-09-05 — a mandatory
account sign-in gate (`electron/auth.js`, `src/pages/SignInPage.jsx`) in
front of the rest of the app, using the same Supabase-auth accounts as
`pic-vision-cloud-console`. Signing in also registers this device with
the console automatically (`DECISIONS.md` ADR-079) — since one account
owns exactly one brand, there's no separate pairing code to generate or
type anymore; each machine still gets its own agent row (keyed by its
own local device id), which is what lets one brand account cover
multiple venues, each running its own signed-in desktop. Not yet built:
receiving the cloud pipeline's output back for local review.

Electron + React (Vite), chosen over Tauri for the POC because v1's actual
feature -- ONVIF discovery and RTSP handling -- is Node's ecosystem, not
Rust's; see `progress/` for the fuller stack discussion. All Node/OS access
(ONVIF calls, camera storage, recording) is kept behind `electron/main.js`'s
`ipcMain.handle` calls and `electron/preload.cjs`'s matching
`contextBridge` surface -- the renderer never touches Node directly. That
boundary is deliberate: it's what would let a later Tauri port keep
`electron/cameras/*.js` (and `capture.js`, `schedule.js`) as a Node
"sidecar" process instead of a Rust rewrite -- or, per ADR-071, what
would let this same backend eventually grow a real local-agent API
surface without restructuring it first.

## Install it (macOS)

**Apple silicon, macOS 13 (Ventura) or newer.** Intel Macs are not
supported (operator's call, 2026-09-07) and no x64 build is produced;
macOS 13 is the floor Electron 44 imposes. A venue on an Intel Mac, or on
Monterey, cannot run this -- adding `x64` back to the workflow matrix
covers the first case, and pinning Electron 43 would cover the second.

Download `PicVision-DesktopApp-<version>-arm64.dmg`, open it, and drag
the app to Applications.

**The build is not code-signed yet** (PIC-84 -- an Apple Developer
membership is the missing piece, not a technical blocker), so macOS
refuses it on first launch: *"PicVision Desktop App" can't be opened
because Apple cannot check it for malicious software.* To allow it:

1. Open the app once and dismiss the warning.
2. **System Settings → Privacy & Security**, scroll to Security, and click
   **Open Anyway** next to the app's name.
3. Confirm at the next prompt.

Right-click → Open, the old advice, no longer works on macOS 15+. The
terminal equivalent of the above is
`xattr -cr "/Applications/PicVision Desktop App.app"`.

Nothing else needs installing: ffmpeg is bundled, and the app runs no
Python and holds no cloud credentials (ADR-084 -- see "What this app does
not do" below).

## Install it (Windows)

**Windows 10 or 11, 64-bit (x64).** Download
`PicVision-DesktopApp-<version>-x64.exe` from the release page and run
it. It installs for the current user only -- no administrator prompt -- and
adds a Start-menu entry.

**The build is not code-signed**, so SmartScreen shows *"Windows protected
your PC"* on first run. Click **More info → Run anyway**. (Signing needs a
code-signing certificate; not a technical blocker, same status as the Mac
build.) Windows Firewall may also ask whether the app can reach the local
network the first time it scans for cameras -- allow it on **Private**
networks, or discovery finds nothing.

ffmpeg is bundled, as on macOS. One behavioural difference: if the app is
killed outright (crash, Task Manager), a recording it left running is
stopped hard on the next launch rather than finished cleanly, because
Windows has no signal to ask ffmpeg to wrap up from a different process.
A normal Stop, or quitting the app, is a clean stop.

## Install it (Windows)

**Windows 10 or newer, 64-bit (x64).** Download
`PicVision-DesktopApp-<version>-x64.exe` from the release page and run
it. It installs per-user, so no administrator rights are needed.

**The build is not code-signed**, so SmartScreen shows *"Windows protected
your PC"* on first run. Click **More info → Run anyway**. Windows Firewall
may also ask once to allow the app on private networks; allow it, or camera
discovery will find nothing.

Differences from the macOS build worth knowing:

- Recordings stop cleanly by sending ffmpeg `q` on its stdin (Windows has
  no real SIGINT). A recording orphaned by an app crash can only be
  hard-stopped on the next launch, since its stdin pipe died with the app.
- Hardware encoding tries QSV, NVENC, then AMF before falling back to
  libx264 (`electron/encoderCapability.js`).
- ARM64 Windows is not built.

## Build a release

```
cd desktop
npm ci
npm run build              # vite build + electron-builder -> release/*.dmg
```

`ffmpeg-static` only downloads the architecture it was installed for, so
arm64 and x64 are two separate builds, not one invocation:

```
npm_config_arch=arm64 npm ci && npm run build -- --mac --arm64
npm_config_arch=x64   npm ci && npm run build -- --mac --x64
```

`.github/workflows/desktop-mac.yml` does both on a `desktop-v*` tag.

### Cutting a release

```
cd desktop
npm version minor          # or patch / major -- see below
cd ..
git commit -am "desktop-v1.1.0"          # the number npm just printed
git tag -a desktop-v1.1.0 -m "desktop-v1.1.0"
git push --follow-tags
```

**`npm version` does NOT commit or tag from here, whatever its output
suggests.** It prints `desktop-v1.1.0` and bumps `package.json` +
`package-lock.json`, and stops there -- it looks for a `.git` in the
package's own directory, and `desktop/` has none; the repo root does.
Observed twice on npm 9.2.0 (2026-09-09), once by hand and once here,
both leaving a bumped-but-unreleased version sitting in the working tree
-- which is exactly the "next attempt starts from a number that looks
already-released" trap `.npmrc` warns about. Hence the three explicit
steps above.

`.npmrc` still matters: it sets the `desktop-v` prefix, so the tag name
npm prints is the one to use. Pushing the tag builds and attaches the DMG
to a GitHub Release.

**The tag must match `package.json` exactly.** The tag names the release,
but `package.json` is what the built app reports as its own version and
what the update check compares against. If they disagree, the release says 1.2.0 while every
copy of it calls itself 1.1.0 -- so the update check tells those operators
they're up to date forever, and nothing anywhere looks broken. The
workflow fails the build if they don't match, but the point is not to get
there.

Which number to bump:

| Bump | When |
|---|---|
| `patch` | Fixes and copy changes a venue won't notice |
| `minor` | New capability or visible change |
| `major` | The venue has to *act* -- reinstall, re-pair, or their Mac is now too old |

### How updating works for a venue

There is no auto-update: Squirrel.Mac needs a Developer ID signature, and
these builds are unsigned. The app checks manually instead -- Cloud
console tab, Details, "Check for updates" -- and sends the operator to the
release page to install it themselves.

The app asks `https://console.picvisionai.com/api/desktop/latest`, which
reads the newest `desktop-v*` release from GitHub and caches it for an
hour. Two deliberate choices there:

- **The address is ours, not GitHub's.** It is baked into every copy handed
  to a venue and can never change. Because it points at our own console,
  moving downloads off GitHub later is an edit to that one route, which
  every installed agent picks up on its next check.
- **The answer is derived, not configured.** No version number to type at
  release time, so there is nothing to forget and nothing to be silently
  wrong.

If the check fails or nothing is published, the app says it couldn't check
-- never that you're up to date.

## Camera setup: 30fps target

Set every camera to **30 frames per second** in its own settings page before
adding it here. The app warns at 25–29 fps and, by default, refuses recording
and calibration below 25 fps. On a camera's detail page, **Allow recording
when this camera falls below 25 fps** permits recording below that floor with
a warning; calibration keeps the 25 fps floor. This setting is saved per
camera and applies to console-started and resumed recordings as well.

The reason is measured, not cautious (`EXPERIMENTS.md` 2026-09-06). The same
five minutes of footage, differing only in frame rate:

| | rallies found | correct | precision | recall |
|---|---|---|---|---|
| 30 fps | 8 | 6 | 0.75 | 0.46 |
| 15 fps | 5 | 3 | 0.60 | 0.23 |

Half the rallies, and nothing recovers them — loosening the detector to
claw recall back reached only 0.38 at 0.29 precision with six times the
false alarms, worse than 30fps on both counts. At half the frame rate the
ball moves twice as far between frames, so the tracker loses it more often
and whole rallies fall below the "this is an exchange" bar.

Left unchecked this fails silently: no error, just thinner reels and no
reason given. The warnings and default refusal make the loss visible.

30 is the rate every shipped detection constant was tuned at. The comparison
carries a little slack — anything at or above 29 passes — so that 29.97
(NTSC, which means "30" in practice) and a slightly noisy measurement of a
genuine 30 fps camera aren't false alarms.

## What this app does not do

Since ADR-084 the agent is deliberately thin. It records, manages cameras,
and uploads -- the processing pipeline runs on the operator's own machine
(`cloud_pipeline/job_runner.py`), reached through the cloud console. So
this app contains **no** Python, no OpenCV, no ssh, and no R2/RunPod
credentials. That is what makes it safe to hand to a venue: the machine it
runs on is not worth stealing. If reels stop appearing, the first thing to
check is whether the operator's job runner is up -- jobs sit in "Waiting
for processing" until it claims them.

## Run it from source

```
cd desktop
npm install
npm run dev       # Vite dev server + Electron window, both hot-reloading
```

`dev:electron` passes `--no-sandbox` -- needed in this dev container because
Electron's setuid sandbox helper isn't set up (`chrome-sandbox` isn't
root-owned+4755 here, and fixing that needs sudo this environment doesn't
have non-interactively). That flag is dev-only; a packaged build on a real
venue-owner OS install doesn't need it and shouldn't ship with it.

It also passes `--remote-debugging-port=9223` -- lets a remote/headless dev
session drive the real renderer (the one with `window.cameraAPI` actually
injected) via the Chrome DevTools Protocol instead of needing to see the
window. Also dev-only; do not ship a packaged build with an open debug
port.

`npm run dev` no longer opens a detached DevTools window automatically
(2026-09-01 -- reported as system-wide mouse lag on every dev launch,
plausibly compositor contention from Electron's own GPU-compositing
surfaces on an already-loaded desktop; removing this one, unconditional
extra Chromium window is a real, verified reduction, though not a
confirmed full fix). Set `OPEN_DEVTOOLS=1` before `npm run dev` if you
actually want the visible window -- the CDP port above already gives
full DevTools-equivalent access without it, which is how this project's
own dev sessions have driven verification all along.

## Visual design

The UI (all 5 pages, the "Nocturne" dark design system -- Inter, blurple
accent `#9184d9`, the specific radii/shadow/spacing tokens) was implemented
from a Claude Design handoff bundle, `desktop-utility-by-claude-design.zip`
(repo root, 2026-09-01) -- read in full and recreated in React per its own
README's instruction, not copied structurally (the source is HTML/CSS/JS
prototype markup with a `{{ }}`-templated runtime, `support.js`, not meant
to ship). `src/index.css`'s tokens and component classes (`.btn`, `.tag`,
`.table`, `.dialog`, ...) are copied verbatim from the bundle's
`styles.css` so they stay traceable to the source values.

Two deliberate deviations from the mockup, both documented in the relevant
file's own comments:
- **The window is genuinely frameless** (`main.js`, `frame: false`) with
  real minimize/maximize/close wired to the title bar's buttons
  (`TitleBar.jsx`, `windowAPI`) -- the mockup drew title-bar chrome as
  static decoration, but since this app has no OS-native fallback title
  bar, those buttons have to actually work or the window can't be closed
  from the UI at all.
- **The mac traffic-light dots are colored red/yellow/green**, not the
  mockup's flat grey -- same reasoning: once they're the only way to close
  the window, real semantic color is load-bearing, not decorative.

## Plain-language pass (2026-09-01)

The mockup's UI text (ONVIF, RTSP, "port sweep," raw IPs as card titles)
reads fine for the person who built the discovery mechanism and badly for
the actual audience -- a venue owner with no technical background. A
walkthrough done as that person, screenshot by screenshot, found five real
problems and all five are fixed:

- **The manual-add form was the biggest blocker.** It asked for an IP
  address, a port, and an "ONVIF path" with no explanation and no help
  finding any of it. `CamerasPage.jsx`'s `ManualAddDialog` now shows
  different copy depending on context (found a device vs. starting blank),
  explains where to find an IP address, and moves Port/path behind an
  "Advanced settings" disclosure most people should never need to open.
- **Cards were labeled by raw IP and protocol name.** `cameraView.js`'s
  `buildCards` now names them by what they are and what to do
  ("Synology camera found" / "Tap to set up"), using the vendor lookup
  (`vendorLookup.js`) already built for exactly this. Confidence-
  appropriate wording matters here: an RTSP-confirmed sweep hit is called
  a "camera," an unconfirmed one a "device" -- it might not be a camera
  at all.
- **The Alerts/Credentials/Settings mock content was a real risk, not
  just unpolished.** It read as real data about the venue (a small gray
  "Illustrative" caption was easy to miss under fully realistic fake
  courts and alerts). All three now show a loud, colored `PreviewBanner`
  and the sample content itself is dimmed with its buttons disabled,
  rather than looking fully live.
- **The sidebar's network panel showed a raw CIDR and interface name**
  ("192.168.1.0/24" / "Interface · enp1s0") as the first thing anyone
  sees. Replaced with "Connected / Scanning this network for cameras";
  the technical detail is still available as a hover tooltip, not the
  headline.
- **There was no guidance once something was found.** A one-line banner
  now appears above the grid ("We found something that might be your
  camera below — tap it to finish setting it up") the moment an
  unconfigured card exists.

Verified via the same CDP-driven walkthrough used throughout this
project's other real testing -- actual screenshots of the actual running
app, not a description of the intended change.

## What's real vs. illustrative

**Cameras + camera detail pages are wired to the real backend** -- nothing
shown there is fabricated:

- **Scan for cameras** -- runs two independent methods together, both
  real. **Manual only, never automatic** (operator's call, 2026-09-03,
  reversing the auto-scan-on-launch behavior this page used to have) --
  `startScan` now only ever fires from an explicit "Scan"/"Scan again"
  click, not on mount. State still survives switching tabs regardless
  (2026-09-01 fix, unrelated to when a scan starts): `CamerasPage` used to
  unmount whenever nav left it and remount fresh on return, silently
  wiping its scan results (reported as "the scanning screen seems
  stateless... the cameras are gone," real, especially visible with zero
  configured cameras where the page showed nothing at all). `App.jsx` now
  keeps `CamerasPage` mounted permanently (CSS `display: none` when
  hidden, not unmounted), so its state -- scan results, select-mode, an
  open manual-add dialog, all of it -- survives switching tabs for free.
  A separate, cheap effect (keyed on an `active` prop) re-reads the
  *configured* camera list every time the tab becomes visible again
  (also on the very first mount, so already-added cameras still show up
  immediately despite no scan running), since that can genuinely change
  elsewhere (a rename/removal on a camera's own detail page) while this
  tab was hidden -- that's a local store read + per-camera connection
  re-check, not the real network scan.
  - **ONVIF WS-Discovery** (`electron/cameras/discovery.js`) -- a
    multicast probe; only finds cameras that choose to answer it. Filters
    results by the responder's own declared `<wsd:Types>` -- the `onvif`
    npm package itself doesn't, and two real Synology NAS boxes on this
    network were coming back as "cameras" before that filter was added
    (`progress/09.01 progress overview.md` has the full story, including
    the wrong first guess at why). **That filter had a real latent bug,
    found the same day it first "worked":** it cross-referenced a `Set`
    of confirmed device URNs against `Discovery.probe()`'s resolved list,
    but `cam.urn` is `undefined` on this version of `onvif`'s Cam
    objects -- so the check degenerated into "did *any* device pass,"
    which only happened to filter correctly while zero real cameras had
    ever answered a scan. The moment a real camera (a TP-Link Tapo C200)
    finally responded alongside the NAS boxes, its pass silently
    re-admitted them too. Fixed by building the confirmed list directly
    from the event data instead of cross-referencing anything afterward
    -- verified against the real network twice, including a repeat scan
    to rule out a one-off. **A second real bug surfaced verifying the
    auto-scan fix below:** one physical device commonly answers a single
    probe more than once (multiple interfaces, or the probe going out
    more than once), and building the list from raw events lost the
    deduplication `Discovery.probe()`'s own resolved list had apparently
    been doing for free -- the same Tapo C200 showed up twice in one
    scan. Fixed by keying the accumulated device map by `cam.hostname`
    instead of pushing every event to an array.
  - **RTSP port sweep + protocol confirm** (`electron/cameras/networkSweep.js`)
    -- TCP-probes port 554 against every host in the subnet, in parallel,
    then (if the port is open) sends a real RTSP `OPTIONS` request and
    checks for a genuine RTSP response. `OPTIONS` needs no credentials per
    the RTSP spec (RFC 2326 §10.1), so this is a real protocol-level check,
    not a guess, and it's vendor-neutral -- any RTSP camera answers the
    same way regardless of brand. Built because a real camera on this
    network never answered WS-Discovery at all; the sweep found it in ~4s.
    Cards show one of two confidence levels: **"RTSP confirmed"** (a real
    RTSP handshake completed) or **"Possible camera"** (the port's open
    but nothing recognizable as RTSP came back -- could be any service).
    Both are weaker than a WS-Discovery hit's "Sign-in needed", which
    means ONVIF is confirmed present, just needs credentials.
  - Neither one is the mockup's design (it names 6 protocols as
    checkboxes, all illustrative except these two, see Scan Settings).
  - **One workflow to connect any not-yet-configured camera, however it
    was found** (2026-09-01, unified from two): clicking a card from
    either method used to open two genuinely different UIs -- a
    WS-Discovery hit opened a narrow inline sign-in form on its own
    detail page (ONVIF-only, no fallback if it failed), while a sweep
    hit opened the fuller manual-add dialog with the full RTSP fallback
    ladder. Different capability depending on how a camera happened to
    be found wasn't a deliberate distinction (operator: "i want one
    single workflow") -- both now open the same manual-add dialog,
    pre-filled with whatever's already known (hostname always; the real
    ONVIF port too for a WS-Discovery hit, e.g. a Tapo C200's 2020,
    instead of defaulting to 80 and asking the user to find the real one
    under "Advanced settings"). `CameraDetailPage.jsx` is simpler for it
    -- it only ever shows a *configured* camera now, so its own
    `isDiscoveredOnly` branch and inline sign-in form are gone entirely,
    not just unused. **A real regression from the port pre-fill above,
    caught the same day within one real use:** the pre-fill logic used
    `device.port` for *any* card, but that field means something
    different depending on discovery method -- a WS-Discovery hit's is
    the real ONVIF port, a sweep hit's is the RTSP port it was found on
    (554), not an ONVIF port at all. Passing 554 through as the ONVIF-
    connect port made the initial ONVIF attempt send an HTTP/SOAP request
    at a raw RTSP port, which hangs instead of failing fast -- reproduced
    live on the Synology BC510 (a stuck "Connecting…" that used to fail
    over to the RTSP ladder in about a second). Fixed by only using
    `device.port` for `kind === "discovered"` cards; sweep hits keep the
    plain 80 default.
  - **Dismiss a not-yet-configured card without signing in first**
    (2026-09-01 -- "even before signing in, i should still be able to
    delete a detected camera," e.g. a device that turns out not to be
    the operator's camera at all). A small × on the card
    (`CameraCard.jsx`, hidden during select-mode -- the checkbox takes
    that spot instead) removes it from `discovered`/`sweepHits`.
    Session-local, not persisted anywhere: the device is still really on
    the network, so it's expected to reappear on the next "Scan again" --
    there's no configured record to delete, only a card to hide for now.
  - **The card's ONVIF/RTSP badge is gone, not relabeled** (2026-09-01,
    operator: "i'd rather not having a label on the card, but rather
    just display the detail information as is"). It was never actually
    naming a streaming protocol choice -- every camera streams over RTSP
    regardless of how it was connected (ONVIF just adds device metadata
    on top, via `GetDeviceInformation`), so a two-value "ONVIF"/"RTSP"
    pill implied a distinction that doesn't exist at the video layer.
    Removed outright rather than relabeled -- the subtitle line already
    shows the real thing (actual vendor/model, or an honest "Camera"/
    "Not available" when unknown), so there was nothing worth encoding
    into a second badge.
  - **IP address and vendor/model dropped from the card entirely**
    (2026-09-01, operator: "hide ip and camera information on the card
    too" -- following the detail page's own collapse-by-default a couple
    changes earlier). A configured card now shows just its name and
    connection state; the same detail is still there, one tap away,
    behind that camera's own "Show camera details" toggle. Kept for
    discovered/sweep cards specifically: their subtitle line is an
    action prompt ("Tap to sign in," "Tap to set up"), not device
    information, and removing it would leave a card with no explanation
    of what tapping it actually does.
- **Vendor (brand) identification** -- every discovery/sweep hit is looked
  up by MAC address (ARP -- the OS already knows it from the probe/scan
  itself) against the IEEE OUI registry (`oui-data`, bundled locally as a
  dependency, no live network calls, nothing about the venue's devices
  ever leaves the machine; `electron/cameras/vendorLookup.js`). Generic --
  works for any manufacturer with a registered OUI block, not a curated
  per-vendor list. IEEE registrants are legal entity names ("Hangzhou
  Hikvision Digital Technology Co.,Ltd."), so a blanket suffix-stripping
  rule trims common corporate-entity endings (Inc./Ltd./Co.,Ltd./etc.) --
  the same rule for every vendor, not brand-specific shortening. **Model**
  is a different problem: MAC only encodes manufacturer, never model, and
  there's no protocol-generic way to learn a model name before ONVIF
  actually works (`getDeviceInformation()`, already used once a camera is
  added).
- **Add manually** -- for cameras neither method fully resolves (different
  subnet, no ONVIF support, or -- the real BC510 case above -- an ONVIF
  service that exists but 404s at every path checked so far):
  hostname / port / **ONVIF path** (optional, defaults to
  `/onvif/device_service`) / username / password entered directly. Not
  part of the original mockup (which has no manual-add affordance at all)
  -- added because the gap was real, not hypothetical.
- **RTSP fallback ladder, automatic** (`electron/cameras/rtspProbe.js`,
  `store.js`'s `addCameraViaRtsp`) -- the real payoff of the BC510
  investigation: its ONVIF service turned out to be switched off entirely
  (a Synology-specific "Operation Mode" setting, `svs`/`onvif`/`c2`), yet
  its actual video stream worked the whole time at `rtsp://host:554/1` --
  found by reading the camera's own client JS, then confirmed for real
  with `ffprobe` (2880×1620 H.264 + audio) before building anything.
  ONVIF metadata (model/serial/firmware) isn't actually load-bearing for
  this product -- it needs a stream to cut highlights from, not a model
  name -- so when the manual-add form's ONVIF attempt fails, it now
  automatically tries a short, generic list of common stream paths (`/1`,
  `/2`, `/live`, ... -- deliberately not a per-vendor path table) with the
  same credentials, verified by a real RTSP `DESCRIBE` exchange (Digest
  auth implemented from scratch here, since unlike `OPTIONS` it isn't
  credential-free). A subtle real bug caught before trusting it: the
  first version opened a fresh TCP connection per request and failed
  against a real server (LIVE555) that ties its auth nonce to the
  connection it was issued on -- fixed by holding one connection across
  both the challenge and the authenticated retry. If no common path
  works, the dialog offers a raw-RTSP-URL field as the true last resort
  (found in the camera's own app, works for anything the generic list
  misses). A camera added this way shows "Not available (added without
  ONVIF)" for model/serial/firmware rather than silently leaving them
  blank -- real end-to-end result on the BC510: added and streaming,
  same friction as a normal attempt (IP + username + password), zero
  manual path entry needed.
  For a camera added through RTSP, the app now measures actual video packets
  over TCP first and tries UDP if TCP produces none. It saves the working
  transport with the camera and uses it for recording, live view, snapshots,
  and later stream measurements. UDP can lose packets on a busy network;
  the existing measured-frame-rate guard still applies.
- **Connect & add** -- either ONVIF or the RTSP fallback path verifies
  before saving; only cameras that actually respond get saved.
  **Idempotent by hostname** (2026-09-01, real bug fix) --
  `addCamera`/`addCameraViaRtsp` (`electron/cameras/store.js`) used to
  push a new entry on every successful call with no check against what's
  already configured, so two genuine successful add attempts for the
  same physical camera (a slow first request plus a retry, a double-
  click, reopening the dialog without realizing the first one already
  worked) created two separate entries for it -- found for real (two
  "Synology camera"/"Court 1" entries at the same IP) right after the
  credential-workflow unification made a retry likely. Both functions
  now check for an existing camera at the same hostname first and
  return it unchanged instead of re-verifying and duplicating.
  Identity/network/streams panels on the detail page show real
  manufacturer/model/serial/firmware/stream-URI from ONVIF's
  `GetDeviceInformation`, or "Not available" where ONVIF genuinely has no
  such field (MAC address is never fabricated -- ONVIF doesn't return
  one) -- an RTSP-added camera gets manufacturer from the MAC/vendor
  lookup instead and says so for the rest. **Collapsed by default**
  (2026-09-01, operator's call) behind a "Show camera details" toggle --
  real data (raw stream URLs, ONVIF paths, MAC/serial fields that are
  often just "Not available"), but genuinely technical, not something a
  venue owner needs in front of them every time they open a camera. Same
  disclosure pattern as `ManualAddDialog`'s "Advanced settings"
  elsewhere in this app, not a new one. **A real crash bug here, found
  and fixed 2026-09-01:** signing in to a WS-Discovery-found camera
  directly from its detail page (`CameraDetailPage.jsx`'s inline
  `SignInInline` form -- distinct from the manual-add dialog's flow,
  which was already fine) successfully saved the camera but then crashed
  the whole app to a blank white screen, because the hand-built "now
  configured" card object it switched to was missing every field
  `cardVisuals()`/`STATE_META` expect (only `key`/`kind`/`camera` were
  set), and that lookup has no fallback. Went unexercised all session
  because it needed a camera that both answers WS-Discovery *and* signs
  in via plain ONVIF with no fallback needed -- the first one to do both
  was a real TP-Link Tapo C200, added this same day. Fixed by extracting
  the one correct card-building shape (`cameraView.js`'s new
  `configuredCard()`) and using it in both places that build a
  "configured" card, instead of `buildCards()`'s version being the only
  correct one. Verified against the real network: removed the C200,
  rediscovered it, redid the actual sign-in through the real form fields
  (not a shortcut), confirmed the app rendered its full detail page
  afterward instead of going blank.
- **Test connection** -- run automatically for every configured camera on
  page load, driving each card's Streaming/Not-answering state and dot
  color for real. Branches on how the camera was added (`connectionType`)
  -- an RTSP-added camera is re-checked with the same RTSP `DESCRIBE`
  exchange it was added with, not an ONVIF call it was never going to
  answer.
- **Rename camera** (2026-09-01) -- click a configured camera's name on
  its detail page to edit it in place, `Enter`/blur saves, `Escape`
  cancels. Name only, deliberately -- connection details (hostname/port/
  path/credentials) aren't editable yet; changing those would need the
  same re-verification `addCamera`/`addCameraViaRtsp` already do before
  saving, which `renameCamera` doesn't attempt. Preserves the card's
  existing connection state across a rename (doesn't reset to
  "Checking…" -- a rename doesn't change whether the camera is actually
  reachable). Verified against a throwaway dummy camera, not a real one:
  renamed through the real inline editor, confirmed the new name on disk
  and reflected back on the Cameras grid, cleaned up afterward.
- **Network panel** (sidebar) -- the CIDR shown is this machine's real
  primary interface (`os.networkInterfaces()`, `electron/system.js`), not
  the mockup's hardcoded `10.0.4.0/24` sample.
- **Remove camera** (camera detail page, 2026-09-01) -- the backend
  (`cameraAPI.remove`) existed from the start, but no button ever called
  it; a venue owner who added a camera by mistake had no way to take it
  back out. Two-step (an inline "remove this camera?" confirm, not a
  first-click delete or the OS's native `window.confirm` dialog, which
  would look out of place against this app's own custom chrome).
  Verified against a throwaway dummy camera entry, not the operator's
  real one: added directly to the on-disk store, removed through the new
  UI, confirmed gone from both the list and disk, confirmed the real
  camera was untouched throughout.

**Schedule moved to the cloud console entirely, 2026-09-04 (`ADR-071`/
`PIC-73`).** Built here first 2026-09-01 (`electron/schedule.js`,
`ScheduleOverviewPage.jsx`/`ScheduleEditorPage.jsx`,
`WeekGrid.jsx`/`DayActivityStrip.jsx`) as the reference design, per
`ADR-071`'s explicit plan -- migrated wholesale (data model, overlap-safe
booking logic, and UI, all ported near-verbatim) rather than kept
maintained in two places, and removed from this app entirely in the
same change. See `pic-vision-cloud-console`'s own `TECH_SPEC.md` entry
(`app/(app)/schedule/`) for what it looks like now. **Still not wired to
actually start or stop a recording** (`PIC-72`) -- that gap didn't close
with this move; it still needs the cloud->agent command channel
`ADR-073` flagged as not yet built, so the local agent has a way to learn
about a booked session at all.

**Scan Settings page is real as of 2026-09-05** (`electron/scanSettings.js`)
-- but only the two panels that actually mapped onto an existing
capability: custom extra ranges (`networkSweep.js`'s `sweepNetwork`
already took an arbitrary `cidr`, only the auto-detected one was ever
passed in) and the per-address timeout (already a real `sweepNetwork`
parameter, previously hardcoded to `400` in `CamerasPage.jsx`). Extra
ranges only extend the RTSP port sweep -- ONVIF WS-Discovery is multicast
and can't reach a genuinely separate subnet no matter what's configured.
Two panels from the original mockup were dropped entirely, not left
disabled: the protocol checkboxes (4 of 7 -- mDNS/Bonjour, SSDP/UPnP,
vendor probes, RTSP stream probe -- don't exist in code at all, and the 3
real ones already run unconditionally with nothing to toggle) and the
scan-cadence radios (auto-scan-on-launch was already explicitly removed
once, 2026-09-03, "operator's call" -- rebuilding it as a setting would
quietly reopen that decision). The Cameras page's bulk sign-in/sync-time/
firmware-update dialog (select mode) is still UI-only, says so in the
dialog body, because it depends on stored credential sets that don't
exist anywhere in this app. (The Credentials page itself, which would
have held those, was removed entirely 2026-09-05 -- operator's call, not
necessary on desktop.)

**The "Alerts" page is gone, replaced by a real "Log" tab the same day.**
`AlertsPage.jsx` was 100% mockup (`MOCK_ALERTS`) with no real backend at
all; `LogPage.jsx`/`electron/activityLog.js` replace it with an actual
event history -- camera online/offline transitions, recording started/
stopped/failed, calibration completed/failed (with the real reprojection
error), cloud pipeline jobs started/finished/failed, cloud console
connect/disconnect, sign-in/out. Every event type is a real signal
already computed somewhere else in the app (mostly inside `cloud.js`'s
existing 30s heartbeat tick, or right at the point a real action
succeeds/fails) -- this is a persistence layer, not new detection.
Deliberately narrower than the mockup's 5 sample alerts: gone through one
by one, 2 mapped onto a real signal (camera down/recovered), 1 depended
on the just-removed Credentials feature (saved credential sets), 1 needed
a per-vendor capability nothing here has or could get generically
(firmware-update checking), and 1 named a real but *different* existing
concept (`scripts/check_drift.py` detects the camera's mount physically
moving, not the mockup's NTP clock-sync idea) -- left out of this pass,
since automating that script is itself new scope (deciding when to run a
minutes-long, whole-video analysis), not just wiring an existing signal.

Configured cameras persist via `electron-store` (plain JSON,
`~/.config/pic-vision-desktop/cameras.json` on Linux) -- including the
camera's password in plaintext. Fine for local dev, **not** acceptable for
a client shipped to real venues; STRATEGY.md §5 already flags the sibling
problem for RunPod/R2 credentials ("cannot ship `.env` values to external
venue owners") -- whatever secret-storage fix lands for that should cover
this too, not be solved separately.

## Recording (`electron/capture.js`, 2026-09-02 -- PIC-66)

**Superseded 2026-09-05 (`ADR-080`):** the Start/Stop control described in
this section no longer exists on the desktop app itself -- it moved to
the cloud console (`ADR-077`'s command channel), which calls the exact
same `startRecording`/`stopRecording` functions below, just triggered
remotely instead of by a local button. The detail page now only shows
read-only status (elapsed time, save path). Everything else in this
section (the `ffmpeg` command shape, segment/timestamp handling, clean-
stop behavior) is unchanged.

Real, not a stub: a "Start recording" / "Stop recording" control on each
configured camera's detail page spawns `ffmpeg` and pulls the camera's
actual RTSP stream to local `.mkv` segments -- the first thing in this
whole client that pulls live video rather than just verifying a stream
exists. Command shape is exactly `TECH_SPEC.md` §1.2's spec: `-c copy`
(stream copy, no re-encode -- sidesteps `PIC-67`'s GPU-encoder question
entirely for this step), 10-minute segments (a crash or Wi-Fi drop costs
one segment, not the whole recording, per the real frame-drop testing in
`DECISIONS.md` ADR-030/032), `-use_wallclock_as_timestamps 1` (the
camera's own RTP timestamps are unreliable/non-monotonic, same ADR).
Stopping is always a clean `SIGINT`, never a hard kill (ADR-031 found
that corrupts the output container) -- including on app quit, via a
`before-quit` handler that waits for any active recording to actually
finish stopping first.

**One real bug found and fixed before this was trusted, not by reading
the spec and assuming it was right:** `TECH_SPEC.md`'s own example
command uses a `.mp4` filename, but its own prose two lines later says
`pcm_alaw` audio requires MKV, since MP4 has no codec tag for it -- and
the Tapo C200 streams exactly that. Copying the example literally
produced a real, silent-looking failure (`Could not find tag for codec
pcm_alaw... Could not write header`, 0-byte output file) the first time
this ran against a real camera. Fixed by using `.mkv` -- confirmed
against *two* real cameras with *different* audio codecs (the C200's
`pcm_alaw`, the Synology's `pcm_mulaw`), both producing valid,
ffprobe-clean files.

**A second real gap fixed the same way:** the first version returned
"recording started" the instant `ffmpeg` was spawned, so a fast failure
(like the one above) reported success and then silently reverted to
"Start recording" seconds later with no explanation -- confusing, reads
like a UI bug rather than a diagnosable error. Fixed with a 2-second
startup grace period before trusting a start actually worked; a fast
`ffmpeg` exit within that window now rejects with the real error instead.

Trigger is a manual button only (operator's call, 2026-09-02) -- not
tied to the Schedule page's booked sessions yet, even though the
Schedule page's own copy already promises that ("each booking becomes
its own highlight reel once automatic capture is built"). A manual
button was simpler to get right first; wiring it to sessions is the
natural next step, not a separate mechanism.

Recordings save to `~/pic-vision-recordings/<camera name>/<timestamp>/`
-- outside Electron's own userData directory, deliberately, since these
files need to be findable by a human (and eventually fed into the
Python pipeline in this repo), not buried in an app-private directory.

## Cloud pipeline (`electron/pipeline.js`, 2026-09-02 -- PIC-68)

Each camera's detail page now has a "Cloud pipeline" panel below Recording:
a calibration control (below) and a "Send to cloud" row per past recording
(`capture.js`'s new `listRecordings`, which just lists what's on disk under
`~/pic-vision-recordings/`, since nothing tracked recordings anywhere
before this).

**Calibration (`electron/calibration.js`, 2026-09-03).** **The
click-14-points modal described below moved to the cloud console
2026-09-05 (`ADR-080`)** -- desktop's `CalibrationControl` now only
offers the "Import file…" fallback mentioned at the end of this section;
`calibration.js` itself gained `grabAndUploadSnapshot`/
`applyPendingCalibration` to serve that console flow instead. Kept below
as the accurate history of how the snapshot-grab and homography-fit
mechanisms (still used today, just driven differently) were originally
built and verified. Originally scoped
(PIC-68) to just a native file picker for an existing `calib.json` -- not a
calibration flow. Superseded the same day: `CalibrationControl`
(`CameraDetailPage.jsx`) now takes a real snapshot from the camera's own
live stream (`capture.js`'s `grabSnapshot`, `ffmpeg -frames:v 1` against the
RTSP URL) and opens a modal where the operator clicks the 12 court
intersections + 2 net-tape points directly on the image -- the same
click-collection flow `webapp/templates/calibrate.html`'s browser UI
already offers, ported into React rather than reimplemented from scratch.
The 14 points are handed to `cloud_pipeline/save_calibration.py` (new),
which imports `calibrate.py`'s `solve_assignment`/`compute_calibration`
to fit the homography -- the actual math stays in Python and gets invoked
as a subprocess, per ADR-071, not ported to JS. The result is written to
`~/pic-vision-recordings/<camera>/calib.json` (a sibling of that camera's
recording folders, not nested in one -- a calibration outlives any single
session) and remembered via `store.js`'s `calibPath`, same field PIC-68
already used. The native file picker (`system.js`'s `pickCalibFile`) stays
as a secondary "Import file…" option, for a calibration produced elsewhere
(`cloud_pipeline/setup_venue_calibration.py`, or reusing another camera's
click pass for the same physical mount).

**Verified:** `save_calibration.py`'s homography fit against a real,
already-scored calibration (`calib/IMG_7743_calib.json`) -- feeding its
recorded `image_points`/`net_image_points` back through the new script
reproduced its exact `reprojection_rmse_ft` (0.845 ft) and `point_names`,
confirming the port introduced no drift from `calibrate.py`'s own math.
`grabSnapshot` verified against a real configured camera (a live RTSP
pull, decoded and confirmed valid via `cv2.imread`) -- **not** against
footage of an actual court, since neither camera currently configured on
this machine is pointed at one (a live-snapshot test against the real
"Court 1" camera briefly exposed an unrelated private frame from its
current, non-court position before this was noticed -- the file was
deleted immediately; see the operator's own note for why the click-modal
UI itself has not been exercised end-to-end against a real snapshot the
same way). `vite build` clean; `pytest -q --ignore=archive` unaffected
(132 passed -- `archive/`'s own pre-existing, unrelated collection error
still blocks a bare `pytest -q`, same as before this change).

"Send to cloud" spawns `cloud_pipeline/run_desktop_job.py` -- concatenating
`capture.js`'s 10-minute segments into one file first (`ffmpeg concat`,
stream copy, same `-c copy` capture already uses) -- which itself just
calls `webapp/pipeline.py`'s `run_cloud_job(job_dir)`/`cancel_job(job_dir)`
on a background thread. This is the ADR-071 "reuse the existing Python,
don't reimplement R2 upload/RunPod dispatch/reel-cutting in JS" directive
in its most literal form: `pipeline.js` itself does nothing but spawn a
process, poll the same `status.json` the Flask dashboard already writes,
and relay it to the UI. Cancel sends `SIGINT` (never a hard kill, same
convention as `capture.js`/ADR-031) -- the Python wrapper's own signal
handler calls `cancel_job()`, which terminates any RunPod pod already
created so a cancelled job can't keep billing unattended.

**One real bug found and fixed while wiring this, not assumed away:**
`cloud_pipeline/run_cloud_job.py`'s missing-calibration guard raises
`SystemExit` (reasonable for its own bare-CLI use -- a clean one-line
message instead of a traceback), but `webapp/pipeline.py`'s
`run_cloud_job(job_dir)` only caught `Exception`, which `SystemExit`
isn't a subclass of. A job with no calibration silently escaped that
`except` block, and `status.json` was left stuck at `stage="drift_check"`
forever instead of ever reaching `stage="error"` -- confirmed by actually
running the failure case against this repo (a missing-calibration path,
below), not by reading the code and assuming the existing
`except Exception` was broad enough. This was a live bug in the Flask
dashboard's cloud-job route too, not something new to this caller --
fixed at the shared `except (Exception, SystemExit)` in `webapp/pipeline.py`.

**Not yet exercised against real cloud/GPU resources.** Verified so far:
the missing-calibration failure path end-to-end (subprocess spawn ->
`job.json` -> `status.json`/`log.txt` -> `stage="error"` surfaced back
through `pipelineAPI.status`), plus a renderer build. A full run that
actually uploads to R2 and creates a billed RunPod pod has not been run
from the desktop client -- that needs real per-venue credentials and
should be a deliberate, confirmed test given the cost, not something
exercised casually while wiring the plumbing.

## Sample-clip camera source (`electron/cameras/store.js`'s `addCameraFromSampleClip`, 2026-09-03)

`ManualAddDialog`'s "Add" flow (`CamerasPage.jsx`) now offers a dropdown:
"a live camera" (the existing ONVIF/RTSP flow, unchanged) or "a sample clip"
-- upload a local video file instead of connecting to anything. Built
directly in response to neither camera on this network reliably being
pointed at a real court, which made testing calibration/the cloud pipeline
either impossible or a real privacy risk (see the recording section's
own note on the day's live-snapshot incident).

A sample-clip camera (`connectionType: "sampleClip"`) has no hostname,
credentials, or live stream -- just a `sampleClipPath`, the uploaded file
copied into that camera's own `~/pic-vision-recordings/<camera>/` folder
(so the original, wherever the operator picked it from, can be moved or
deleted afterward without breaking anything). It plugs into the existing
UI with minimal special-casing:

- **Recording control** is hidden (nothing to start/stop); a small info
  line explains why.
- **`capture.js`'s `listRecordings`** returns the one uploaded file as a
  single synthetic "recording" entry, so the existing "Send to cloud" row
  and `pipeline.js` work unchanged -- `pipeline.js` gained one thing:
  a `videoPath` override so it can skip `concatSegments` (there are no
  segments) and hand the file straight to `run_desktop_job.py`.
- **Calibration** grabs its snapshot by seeking into the file
  (`capture.js`'s new `probeDuration`/`grabFrameFromFile`, `ffmpeg -ss`)
  instead of pulling a live RTSP frame, defaulting to 10% into the clip
  (same heuristic `webapp/app.py`'s own frame-grab uses, so an intro/black
  frame at t=0 isn't what gets clicked) -- with a "frame at __ seconds /
  Reload frame" control in the modal to pick a clearer moment.
- `testConnection` for a sample clip just confirms the file still exists
  (nothing to actually connect to); the camera-grid status polling
  (`CamerasPage.jsx`) was switched from keying by hostname to keying by
  camera id in the same change, since a sample-clip camera has no
  hostname and two of them would otherwise collide on `undefined`.

**Verified:** `listRecordings`, `probeDuration`, and `grabFrameFromFile`
against a real (synthetic, `ffmpeg -f lavfi testsrc`, not footage of
anyone or anywhere real) test video -- correct duration, correct frame at
an arbitrary seek point, and a correct, informative failure when seeking
past the end of the file. `addCameraFromSampleClip` itself (the
electron-store-backed persistence) wasn't exercised the same way --
`electron-store` needs a real Electron environment to construct
(`Conf`'s `projectName` requirement), which a bare Node script run for
this verification doesn't provide -- so that path is reviewed, not
runtime-tested, pending the operator trying it in the real app.

**A related real gap found and fixed the same day:** verifying this
surfaced a leftover live-camera snapshot file in `/tmp` -- from Court 1,
the real camera this session's earlier calibration work had already
caused an incident with. Its calibration modal had evidently been closed
(app restarted or navigated away from) without Save or Cancel running,
so nothing ever called `discardSnapshot`. Fixed two ways: `capture.js`
now tracks every outstanding snapshot file and sweeps them up from
`main.js`'s `before-quit` (alongside the existing `stopAllRecordings`),
and `CalibrationModal` itself now discards its current snapshot on
unmount (e.g. navigating to a different camera's page), not only via its
own Save/Cancel buttons. Neither path corrupts anything by discarding a
file that's already gone (both Save and Cancel already remove it; the new
cleanup is a no-op in that case).

**Another real bug found trying this feature, not while building it:**
operator report -- "when i click choose file, nothing happened." Same root
cause as the `calibrationAPI` incident earlier in this file: a
`main.js`/`preload.cjs` change (`pickVideoFile`) hadn't taken effect yet
(a full app restart is needed for those, not Vite's renderer hot-reload),
so `window.systemAPI.pickVideoFile` was undefined -- but unlike the
calibration snapshot flow, `ManualAddDialog`'s `pickClipFile` had no
try/catch, so the thrown error became an unhandled promise rejection with
literally nothing visible happening. Fixed by wrapping the call, with an
explicit `typeof ... !== "function"` check that names the actual cause
("this feature isn't loaded yet -- restart the app") rather than a
generic error. Found and fixed the identical gap in `CalibrationControl`'s
"Import file…" button proactively at the same time -- same missing
try/catch, same silent-failure shape, not yet reported but clearly the
same bug class.

## Camera scanning is manual only (2026-09-03)

Operator: "dont automatically scan everytime i start the app."
`CamerasPage.jsx` used to call `startScan()` unconditionally on mount
(see "What's real vs. illustrative" above); removed outright --
scanning now only ever runs from an explicit "Scan"/"Scan again" click.
Already-configured cameras still load immediately regardless (the
separate `active`-keyed effect that reads the local camera store, kept
as-is), so this doesn't blank the page for anyone with cameras already
added -- only the automatic *network scan* for new/undiscovered ones was
removed. The empty-state copy ("picvision looks for cameras on your
Wi-Fi network automatically...") described the old behavior and no
longer matched reality, so it was reworded to describe scanning as
something the operator triggers.

## Cloud console camera sync now reports more fields (2026-09-03)

`electron/cloud.js`'s heartbeat (`cameraStatuses()`) originally sent only
`label`/`connectionType`/`manufacturer`/`model`/`status`, because that's
all any real per-camera state the cloud console had a use for. The
console's Cameras page (`pic-vision-cloud-console/app/(app)/cameras/`)
grew a click-to-open detail sheet the same day, and the operator asked
what else the desktop side already knows that could go in it. Answer: a
few real fields that were sitting in `cameras/store.js`/`capture.js`
unsent -- `firmwareVersion`/`serialNumber`/`addedAt` (from the camera's
own ONVIF `getDeviceInformation()` + when it was added), `isRecording`
(`capture.js`'s `isRecording(cameraId)`), `isCalibrated` (a boolean
derived from whether `calibPath` is set -- not the path itself), and
`recordingCount`/`lastRecordingAt` (from `listRecordings(camera)`, the
newest session's directory-name timestamp parsed back to ISO). The
privacy boundary from ADR-071/the sample-clip incident is unchanged:
`hostname`/`port`/`username`/`password`/`streamUri` still never leave
this machine, and the raw `calibPath`/`sampleClipPath` filesystem paths
(which can embed the OS username) stay local too -- only derived
booleans/counts cross for those. **Requires restarting the desktop app**
to pick up the `cloud.js` change (a main-process module, same as every
other main-process edit this project has hit before). Migration applied
directly via Supabase MCP (`cameras_add_heartbeat_detail_fields`, adds
`firmware_version`/`serial_number`/`added_at`/`is_recording`/
`is_calibrated`/`recording_count`/`last_recording_at` to `public.cameras`,
all nullable/defaulted so existing rows aren't broken); verified via a
throwaway agent + direct heartbeat POST (test data deleted after,
confirmed the real account's 3 cameras/2 agents were untouched).

## Cameras on a different network than this computer (2026-09-06)

If a venue puts its cameras on a separate subnet or VLAN from the
machine running this app (a common, reasonable setup -- keeps camera
traffic off the same network as guest Wi-Fi/point-of-sale systems),
here's what does and doesn't reach across that boundary, and what to do
about it.

**The short version:** add the camera by its known IP address (see
"Manual add" on the Cameras page, or Scan settings' "Ranges" panel for
the port sweep) -- this always works regardless of network segmentation,
and is how a commercial camera install is normally configured anyway
(a small, known set of cameras on static IPs, not something meant to be
auto-discovered fresh every time). Automatic discovery (the "Scan"
button's ONVIF half) is a nice-to-have for cameras on the *same* network
segment as this computer; it doesn't have to work across subnets for a
real install to succeed.

**Why automatic discovery doesn't cross subnets, if you want to actually
fix it instead of working around it:** ONVIF's "find cameras
automatically" mechanism works by sending one broadcast message on the
local network and listening for replies. Broadcast/multicast traffic
does not cross routers or VLANs by default -- this is true of any
network, for any device or software, not something specific to this
app. The other half of Scan ("Scan settings" > Ranges), which checks a
specific IP range for an open camera port, *does* cross subnets fine
(it's ordinary routed traffic, not a broadcast) -- that's why adding an
extra range there helps for one half of scanning but not the other.

**If you want automatic (ONVIF) discovery to reach a separate VLAN
anyway**, that's a network configuration change, not something this app
can do from software -- ask whoever manages the venue's network
(installer, IT provider, or the router/switch's own admin page) to:

1. Check whether the router/switch separating the two networks supports
   **IGMP Proxy**, **Multicast Routing**, or **PIM** -- look for one of
   those terms in its admin interface, usually under a
   "Routing"/"Advanced"/"Multicast" section. Enabling it between the
   specific VLANs the cameras and this computer are on lets the
   broadcast discovery message cross between them.
2. This is typically only available on prosumer/enterprise-grade gear
   (e.g. Ubiquiti, pfSense, small-business Cisco/Netgear switches) --
   most basic consumer routers don't expose this at all. If the
   hardware doesn't support it, a small dedicated relay device (even a
   Raspberry Pi running an open-source multicast-relay tool, sitting on
   both networks) can rebroadcast the discovery traffic between them
   instead -- a hardware/networking purchase, not a setting.
3. Confirm the fix worked by clicking "Scan" again after the network
   change -- no app restart or setting change needed on this side.

Realistically, for a venue at this product's scale, most installers
will find it faster to just add each camera by its known IP once (the
"short version" above) than to configure multicast routing -- this
section exists for the case where automatic discovery specifically
matters (e.g. camera IPs aren't fixed/known ahead of time).

## Diagnostics tab (`electron/bandwidth.js` + `electron/diagnostics.js`, 2026-09-08 -- ADR-092)

The venue-survey screen: run it standing in the venue with the laptop
that will actually do the recording, before committing to a pilot.

**Upload speed is the load-bearing one.** Recording uses `-c copy` so the
full-resolution original stays on this machine. A new single-stream 4K UHD
recording also makes a 1280×720 H.264 upload copy from each finished
five-minute segment while the next segment records, capped at 2.5 Mbps.
A camera with its own sub-stream uploads that stream instead. Other
single-stream cameras upload their original segments at the camera's own
bitrate. The estimates below apply at 1.6-2.8 Mbps per camera (about 2.5 GB
for a two-hour session), which covers a sub-stream and a capped 720p copy.

| Upstream (effective) | 2-hour session |
|---|---|
| 2 Mbps | ~2.8 hours -- never catches up |
| 5 Mbps | ~67 min |
| 10 Mbps | ~34 min |
| 25 Mbps | ~13 min |

Ask a venue for **25 Mbps per active court**; 10 Mbps is the "acceptable,
reels land late" line. Below ~3 Mbps per camera the upload is slower than
the recording, so back-to-back sessions fall permanently behind -- the tab
calls that out in as many words rather than just printing a number.

How the measurement works, and why it can be trusted:

- It PUTs **synthetic bytes to a presigned R2 URL** the console mints
  (`/api/agents/bandwidth-test` -- the agent holds no R2 credentials),
  through `consoleApi.js`'s `putStream()`, which is the exact request a
  real recording segment goes out on. A speedtest app measures a nearby
  server over parallel connections and routinely reports several times
  what a single stream to our own storage achieves.
- Nothing from the cameras is uploaded, no temp file is written, and the
  test object is deleted afterwards.
- **The first 2 seconds are excluded** -- progress fires when a chunk
  reaches the socket, not the wire, and TLS setup and TCP slow start sit
  in that window too.
- **The size ladder is 8 -> 64 -> 256 MB**, climbing only while a run
  finishes in under 6s. Measured here against real R2: the 8 MB rung
  reported 26.9 Mbps and the 64 MB rung 37.7 Mbps on the same link, so a
  short run understates by ~30%.
- **It takes three samples at the settled size and reports the median**,
  because one sample is not reproducible on this network. Consecutive
  8 MB PUTs measured 28.8, 3.4, 29.0 and 32.3 Mbps minutes apart --
  roughly 3.5 or roughly 30, per connection, for that connection's whole
  life. When fastest/slowest exceeds 2x the tab says so in its own row
  and shows both session estimates rather than one confident number.
  **Whatever causes that also affects real recording uploads**, which go
  out through the same code and the same connection shape.

  Investigated 2026-09-08 (`ADR-092`); the cause is outside this system.
  Ruled out by measurement: the IP family (both produce both modes), the
  Electron runtime and TLS (in-app PUTs to a local server ran at gigabit),
  packet loss (slow flows have *zero* retransmissions), a burst allowance
  (a 128 MB upload held 30-38 Mbps for 37s), and the storage vendor --
  alternating 8 MB uploads between R2 and `speed.cloudflare.com` showed
  both modes on both, uncorrelated. It's a per-flow effect on the ISP
  uplink. **Parallel uploads do not help**: four at once totalled 15-23
  Mbps, less than one good flow, so the link caps around 30 Mbps.

**Measure at the venue's busy hour, over ethernet and over wifi
separately.** Shared uplinks degrade exactly when the building is full,
which is when sessions record, and the laptop's own wifi is often the
real bottleneck rather than the ISP.

The other three rows read what the app already knows: a console round
trip over the same route the heartbeat uses; each camera's reachability
plus the resolution/fps/bitrate measured on its last connect, checked
against the 30fps floor (see "Camera setup" above); and free space where
recordings land, expressed as hours of recording.

**On the fps row specifically:** it reports what the stream actually
delivers, which is the right thing to gate on -- but a camera configured
at 15fps and a wifi camera dropping frames produce the same row and need
different fixes. Court 2 on this network is wifi and reads 17fps, which
is exactly the RTSP-over-wifi frame loss `DECISIONS.md` ADR-030/032
measured. Check how the camera is attached before changing its
settings.

## A venue LAN that isn't a /24 (10.x, and friends)

Scan doesn't care about address class -- it sweeps whatever range the
machine's own interface implies, so what matters is the netmask, not
whether the address starts with 10, 172 or 192.168:

| Netmask | Range Scan derives | What happens |
|---|---|---|
| `255.255.255.0` | `10.17.3.0/24` | 254 addresses -- normal, works |
| `255.255.0.0` | `10.17.0.0/16` | 65,534 -- refused, over the 512 cap |
| `255.0.0.0` | `10.0.0.0/8` | 16.7M -- refused |

The cap exists because sweeping 65,000 addresses at a few hundred
milliseconds each is not a scan, it's an afternoon. **On a /16 or /8, add
the camera's own IP under Scan settings instead** -- a bare address
expands to the /24 around it, which is where the cameras almost always
sit -- or add the camera manually from its IP.

ONVIF discovery is unaffected by any of this (it's multicast, which
doesn't care about netmasks); only the RTSP port sweep is bounded.

Until `ADR-097` (2026-09-09) the /8 case *was* a real problem: the cap was
applied after the address list had been built, so Scan froze the app for
~6.5 seconds and ~1 GB before refusing. Counted first now.

## Languages (2026-11-11, ADR-171)

English and Traditional Chinese, default Traditional Chinese. The language is the saved
choice, else the system language, else Traditional Chinese; the switch is in the sidebar,
Settings and the sign-in screen, and changing it redraws in place and is remembered across
restarts. The dictionaries are `electron/i18n/strings/<area>.js` (English and Chinese side
by side). To add or change a string, edit both languages in the same file; `npm test`
fails if one is missing, if a `{placeholder}` differs, or if a key is unused or unknown.
In React, `const { t } = useI18n()`; in the main process, `tm("key")` from
`electron/language.js`. Camera names, operator-typed text and the Log's event text are
not translated.

## Known gaps (not built)

- RTSP-over-wifi reliability: `DECISIONS.md` ADR-030/032 found real frame
  drops/non-monotonic timestamps pulling RTSP over wifi. Recording now
  exists (`electron/capture.js`, above) and takes the same real risk on
  every session -- 10-minute segmentation bounds the damage, per that
  ADR's own conclusion, but nothing here retries a dropped connection or
  alerts if one segment comes back short.
- No signing configured beyond the bare `electron-builder` target list in
  `package.json`. An app icon (`build/icon.png`, 2026-09-05) is now
  configured -- electron-builder generates `.icns`/`.ico` from it for a
  packaged mac/win build; the dev-mode window/taskbar icon uses it too
  (`main.js`'s `BrowserWindow` icon + `app.dock.setIcon` on macOS).
- Court calibration's flow (`electron/calibration.js`, 2026-09-03) has its
  homography math verified (reproduces a real prior calibration's exact
  RMSE) and its snapshot mechanisms verified for both sources (a real
  camera's live stream, and seeking into an uploaded sample clip). The
  click-collection modal itself moved to the cloud console entirely as of
  2026-09-05's `ADR-080` (never exercised as a *desktop* modal against a
  real court, and now never will be -- it doesn't exist here anymore).
  `ADR-080`'s new desktop-side pieces (`grabAndUploadSnapshot`/
  `applyPendingCalibration` in `calibration.js`) are verified against
  synthetic data and a full browser-driven console test, but not yet run
  through the real, Electron-integrated command-dispatch path
  (`cloud.js`'s `runCommand`) against the operator's actual live app --
  see `DECISIONS.md` ADR-080's own Verification section for exactly what
  is and isn't covered.
- `PIC-67`'s CFR-encode NVIDIA-only gap is still open, but it's no longer
  the local agent's own problem to solve -- `pipeline.js` hands the whole
  job to `run_desktop_job.py`, which is the existing Python doing the
  encoding, same as the Flask dashboard's local-GPU route always has.
- The cloud pipeline trigger (`PIC-68`, above) has not been run
  end-to-end against real R2/RunPod resources from the desktop client --
  only the local, no-cost failure path (missing calibration) has been
  verified live. Per-venue scoped cloud credentials (`PIC-71`) are also
  still a hard prerequisite before this can point at anything but the
  operator's own `.env`.
- The Diagnostics tab is verified end to end against real R2 and a real
  agent token, but only through a *locally run* console -- the route has
  never run on deployed Netlify, and the tab has never run on a venue
  machine. The speeds in `ADR-092` are the operator's own workstation.
- Why the same connection delivers ~3.5 Mbps one minute and ~30 the next
  is unexplained. Ruled out so far: the IP family, the Electron runtime,
  and TLS (in-app PUTs to a local server ran at gigabit). Left: the ISP,
  a Cloudflare edge, or R2. It affects real recording uploads too, so
  it's worth measuring from a second network.
- The Schedule page's on/off toggle still has no real effect -- capture
  now exists, but nothing reads a camera's booked sessions to
  automatically start/stop it yet (`PIC-72`). See Linear `PIC-66`/`PIC-68`
  (Done), `PIC-72`, and `PIC-73` (`Venue Deployment`) for the remaining
  integration scope.
