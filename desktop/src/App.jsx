import { useEffect, useState } from "react";
import TitleBar from "./components/TitleBar.jsx";
import Sidebar from "./components/Sidebar.jsx";
import CamerasPage from "./pages/CamerasPage.jsx";
import CameraDetailPage from "./pages/CameraDetailPage.jsx";
import { configuredCard } from "./lib/cameraView.js";
import LogPage from "./pages/LogPage.jsx";
import DiagnosticsPage from "./pages/DiagnosticsPage.jsx";
import SettingsPage from "./pages/SettingsPage.jsx";
import CloudPage from "./pages/CloudPage.jsx";
import SignInPage from "./pages/SignInPage.jsx";
import AccountMismatchDialog from "./components/AccountMismatchDialog.jsx";
import { useI18n } from "./i18n.jsx";

export default function App() {
  const { t } = useI18n();
  const [nav, setNav] = useState("cameras");
  const [selectedCard, setSelectedCard] = useState(null);
  const [cameraCount, setCameraCount] = useState(0);
  // undefined = still checking for a saved session; null = signed out;
  // an object = signed in. Gates everything below the title bar until
  // resolved, so a fresh launch never flashes the main UI before falling
  // back to sign-in.
  const [session, setSession] = useState(undefined);
  // Connected with a setup code from /ops and nobody signed in (2026-12-04):
  // the app still opens, because the PC runs on its own device key.
  // `ownerSignIn` is the venue's account signing in on such a PC.
  const [deviceOnly, setDeviceOnly] = useState(false);
  const [ownerSignIn, setOwnerSignIn] = useState(false);
  // Whether this machine is registered to the account that's signed in.
  // Checked on launch and after every sign-in: a device connected as
  // somebody else is reporting to the wrong venue right now, so it's
  // asked about before anything else (ADR-094).
  const [registration, setRegistration] = useState(null);
  // Bumped whenever this device's cloud connection changes underneath the
  // UI -- moving the machine to another venue rewrites the brand, agent id
  // and token at once. Sidebar and CloudPage read the connection on their
  // own; without this they showed the old venue's name until their 30s
  // poll came round, which read as "the move didn't work".
  const [connectionEpoch, setConnectionEpoch] = useState(0);

  const checkRegistration = () =>
    window.cloudAPI?.registrationStatus().then(setRegistration).catch(() => setRegistration(null));

  useEffect(() => {
    window.authAPI?.getSession()
      .then(async (s) => {
        if (!s) {
          // Only a PC that joined with a code and no account since; one the owner
          // set up still asks for a sign-in after they sign out, as before.
          const c = await window.cloudAPI?.status().catch(() => null);
          setDeviceOnly(c?.via === "code" && !c.userId);
        }
        setSession(s ?? null);
      })
      .catch(() => setSession(null));
  }, []);

  useEffect(() => {
    if (session) checkRegistration();
    else setRegistration(null);
  }, [session]);

  // Desktop's equivalent of a web pageview -- this app never navigates
  // by URL, so "page" is just the nav key already driving which page
  // component renders below.
  useEffect(() => {
    if (session) window.analyticsAPI?.capture("$pageview", { page: nav });
  }, [nav, session]);

  const openCamera = (card) => {
    setSelectedCard(card);
    setNav("detail");
  };

  const backToGrid = () => {
    setSelectedCard(null);
    setNav("cameras");
  };

  return (
    <div
      style={{
        width: "100vw",
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        borderRadius: 12,
        overflow: "hidden",
        background: "var(--color-bg)",
      }}
    >
      <TitleBar />
      {session && registration?.state === "mismatch" && (
        <AccountMismatchDialog
          status={registration}
          onMoved={() => { setConnectionEpoch((n) => n + 1); checkRegistration(); }}
          onSignedOut={() => { setSession(null); setRegistration(null); }}
        />
      )}
      {(!session && !deviceOnly) || ownerSignIn ? (
        // undefined (still checking) renders the same empty pane as null
        // (signed out) would flash into a moment later -- not worth a
        // separate spinner state for a local electron-store read.
        session !== undefined && (
          <SignInPage
            onSignedIn={(s) => { setSession(s); setDeviceOnly(false); setOwnerSignIn(false); }}
            onCodeConnected={() => { setDeviceOnly(true); setConnectionEpoch((n) => n + 1); }}
            onBack={ownerSignIn ? () => setOwnerSignIn(false) : undefined}
          />
        )
      ) : (
      <>
      {!session && deviceOnly && (
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "6px 16px", fontSize: "var(--fs-fine)", background: "color-mix(in srgb, var(--color-accent) 12%, transparent)", color: "var(--text-2)" }}>
          <span style={{ flex: 1 }}>{t("banner.byCode")}</span>
          <button type="button" className="btn btn-ghost" onClick={() => setOwnerSignIn(true)} style={{ fontWeight: 600 }}>
            {t("cloud.signInOwner")} →
          </button>
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <Sidebar
          // "detail" is reached from the Cameras tab and has no nav entry
          // of its own, so the Cameras item stays lit there. Settings has
          // its own entry again (2026-09-29).
          nav={nav === "detail" ? "cameras" : nav}
          onNavigate={(k) => { setSelectedCard(null); setNav(k); }}
          deviceCount={cameraCount}
          connectionEpoch={connectionEpoch}
        />
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
          {/* Stays mounted (just hidden) even while another page is showing,
              instead of unmounting -- discovery/sweep scan results used to
              reset to nothing on every visit because unmounting wiped them
              (operator report, 2026-09-01: "the scanning screen seems
              stateless"). `active` still drives a cheap refresh of the
              *configured* camera list on return, since that can genuinely
              change elsewhere (a rename/removal on the detail page) while
              this tab was hidden -- only the real network scan is skipped. */}
          <div style={{ display: nav === "cameras" ? "flex" : "none", flex: 1, minWidth: 0, flexDirection: "column" }}>
            <CamerasPage
              onOpenCamera={openCamera}
              onCameraCountChange={setCameraCount}
              onOpenScanSettings={() => setNav("settings")}
              active={nav === "cameras"}
            />
          </div>
          {nav === "detail" && selectedCard && (
            <CameraDetailPage
              card={selectedCard}
              onBack={backToGrid}
              onCameraRemoved={backToGrid}
              // Credentials just verified against the real camera, so
              // unlike a rename this DID change reachability.
              onCameraReconnected={(camera) => setSelectedCard(configuredCard(camera, "ok", t))}
              onCameraRenamed={(camera) => {
                // Keep the card's existing connection state -- a rename
                // doesn't change whether the camera is actually reachable,
                // so resetting to "checking" here would be a lie.
                // The rename response intentionally contains only the
                // persisted camera fields, not heartbeat-owned calibration.
                // Preserve that state so a harmless rename cannot briefly
                // disable the cloud actions until the next heartbeat.
                setSelectedCard((prev) => configuredCard({
                  ...camera,
                  isCalibrated: camera.isCalibrated ?? prev.camera.isCalibrated,
                  calibrationRmseFt: camera.calibrationRmseFt ?? prev.camera.calibrationRmseFt,
                  calibratedAt: camera.calibratedAt ?? prev.camera.calibratedAt,
                }, prev.state, t));
              }}
            />
          )}
          {nav === "log" && <LogPage />}
          {nav === "diagnostics" && <DiagnosticsPage />}
          {nav === "settings" && <SettingsPage />}
          {nav === "cloud" && (
            <CloudPage
              session={session}
              deviceOnly={!session && deviceOnly}
              onSignedOut={() => setSession(null)}
              onSignInAsOwner={() => setOwnerSignIn(true)}
              onDisconnected={() => { if (!session) setDeviceOnly(false); }}
              connectionEpoch={connectionEpoch}
              onConnectionChanged={() => setConnectionEpoch((n) => n + 1)}
            />
          )}
        </div>
      </div>
      </>
      )}
    </div>
  );
}
