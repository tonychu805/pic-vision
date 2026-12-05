import { useEffect, useState } from "react";
import { cleanIpcError, describeRegisterError } from "../lib/ipcError.js";
import ConnectionStatus from "../components/ConnectionStatus.jsx";
import { useI18n } from "../i18n.jsx";

// Connection status UI for cloud.js's first real outbound link to
// pic-vision-cloud-console (ADR-071) -- a real page, not a PreviewBanner
// mockup like SettingsPage.jsx. Registration itself
// now happens automatically right after sign-in (ADR-079's replacement
// for the pairing-code flow this page used to host); this page just shows
// the result and offers a manual retry if that didn't succeed.
// A main-process/preload change (like cloudAPI itself) only takes effect
// after a full quit-and-relaunch, not a renderer reload -- the same gap
// that silently broke ManualAddDialog's pickVideoFile button 2026-09-03
// (see CameraDetailPage.jsx's importFile). There, the call was behind a
// click handler so the failure was invisible; here refresh() runs
// unconditionally on mount, so calling window.cloudAPI.status() while
// it's still undefined throws synchronously inside an effect with no
// error boundary -- crashes the page instead of failing visibly. Checked
// once, up front, so the whole component can render a real message
// instead of any of that.
const CLOUD_API_MISSING = typeof window !== "undefined" && typeof window.cloudAPI?.status !== "function";

// A read-only fact: label, plain value, optional trailing action. Deliberately
// not an <input readOnly> -- that's what made the page read as a form of
// fields you could type into when only the agent name is actually editable.
function DetailRow({ label, value, mono, hint, children }) {
  return (
    <div style={{ padding: "7px 0", borderTop: "1px solid var(--hairline)" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
        <span style={{ fontSize: "var(--fs-fine)", color: "var(--text-4)", flex: "none", width: 92 }}>
          {label}
        </span>
        <span
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: mono ? 12 : 12.5,
            fontFamily: mono ? "var(--font-mono)" : undefined,
            color: "color-mix(in srgb, var(--color-text) 80%, transparent)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            userSelect: "text",
          }}
          title={value}
        >
          {value}
        </span>
        {children}
      </div>
      {hint && (
        <p style={{ fontSize: "var(--fs-fine)", color: "var(--text-4)", margin: "4px 0 0 102px", lineHeight: 1.5 }}>
          {hint}
        </p>
      )}
    </div>
  );
}

// Version, a check for a newer one, and updating in the app (2026-12-05):
// download here, check it, then restart into the new version (electron/updater.js).
// The browser is only the fallback, for a file the app can't install itself.
function UpdateRow() {
  const { t } = useI18n();
  const [version, setVersion] = useState("");
  const [result, setResult] = useState(null);
  const [checking, setChecking] = useState(false);
  const [update, setUpdate] = useState(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    window.updatesAPI?.check?.().then((r) => {
      setVersion(r.current);
      setResult(r);
    }).catch(() => {});
    window.updatesAPI?.state?.().then(setUpdate).catch(() => {});
  }, []);

  useEffect(() => {
    if (update?.phase !== "downloading") return undefined;
    const id = setInterval(() => window.updatesAPI.state().then(setUpdate).catch(() => {}), 1000);
    return () => clearInterval(id);
  }, [update?.phase]);

  const check = async () => {
    setChecking(true);
    try {
      const r = await window.updatesAPI.check();
      setVersion(r.current);
      setResult(r);
    } catch {
      setResult({ status: "unknown" });
    }
    setChecking(false);
  };

  const download = async () => {
    setProblem("");
    try {
      setUpdate(await window.updatesAPI.download());
    } catch {
      setUpdate({ phase: "failed" });
    }
  };

  const install = async () => {
    setProblem("");
    try {
      const r = await window.updatesAPI.install();
      if (r?.opened) setProblem(t("cloud.updateOpened"));
    } catch (err) {
      setProblem(String(err?.message ?? "").includes("recording") ? t("cloud.updateBlockedRecording") : t("cloud.updateFailed"));
      window.updatesAPI.state().then(setUpdate).catch(() => {});
    }
  };

  const inApp = typeof window.updatesAPI?.download === "function";
  const phase = update?.phase ?? "idle";
  const pct = update?.total ? Math.floor((update.received / update.total) * 100) : 0;
  const link = { fontSize: "var(--fs-fine)", padding: 0, color: "var(--color-accent)" };
  const browserLink = (
    <button type="button" className="btn btn-ghost" style={link} onClick={() => window.systemAPI?.openExternal?.(result.downloadUrl)}>
      {t("cloud.updateBrowser")}<i className="ph ph-arrow-square-out" style={{ fontSize: 12 }} />
    </button>
  );

  let hint =
    result?.status === "outdated" ? t("cloud.updateAvailable", { latest: result.latest })
    : result?.status === "current" ? t("cloud.updateCurrent")
    : result?.status === "unknown" ? t("cloud.updateUnknown")
    : undefined;
  if (phase === "ready" && update?.blocker === "recording") hint = t("cloud.updateBlockedRecording");
  if (problem) hint = problem;

  let action;
  if (result?.status !== "outdated") {
    action = (
      <button type="button" className="btn btn-ghost" style={{ fontSize: "var(--fs-fine)", padding: 0 }} onClick={check} disabled={checking}>
        {checking ? t("cloud.checkingUpdates") : t("cloud.checkUpdates")}
      </button>
    );
  } else if (!inApp) {
    action = browserLink;
  } else if (phase === "downloading") {
    action = <span style={{ fontSize: "var(--fs-fine)", color: "var(--text-3)" }}>{t("cloud.updateDownloading", { pct })}</span>;
  } else if (phase === "ready") {
    action = (
      <button type="button" className="btn btn-primary" style={{ fontSize: "var(--fs-fine)", padding: "4px 10px" }} onClick={install} disabled={update?.blocker === "recording"}>
        {t("cloud.updateInstall", { latest: update.version })}
      </button>
    );
  } else if (phase === "failed") {
    action = (
      <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}>
        <button type="button" className="btn btn-ghost" style={link} onClick={download}>{t("cloud.updateRetry")}</button>
        {browserLink}
      </span>
    );
  } else {
    action = <button type="button" className="btn btn-ghost" style={link} onClick={download}>{t("cloud.updateDownload")}</button>;
  }
  if (phase === "failed" && !problem) hint = t("cloud.updateFailed");

  return (
    <DetailRow label={t("cloud.version")} value={version || "…"} mono hint={hint}>
      {action}
    </DetailRow>
  );
}

export default function CloudPage({ session, onSignedOut, connectionEpoch = 0, onConnectionChanged, deviceOnly, onSignInAsOwner, onDisconnected }) {
  const { t, lang } = useI18n();
  const [connection, setConnection] = useState(undefined); // undefined = loading
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState("");
  const [agentName, setAgentNameField] = useState("");
  const [savedName, setSavedName] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [deviceId, setDeviceId] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  // This venue's other machines, by name, from the last heartbeat. Only
  // used for the warning below.
  const [otherAgentNames, setOtherAgentNames] = useState([]);

  const refresh = () => window.cloudAPI.status().then(setConnection).catch((err) => setError(cleanIpcError(err, t)));
  useEffect(() => {
    if (!CLOUD_API_MISSING) {
      refresh();
      window.cloudAPI.getAgentName().then((name) => {
        setAgentNameField(name);
        setSavedName(name);
      });
      window.cloudAPI.getDeviceId().then(setDeviceId);
      // Optional-chained: an older preload (a renderer reload without a
      // full relaunch) won't have this call, and a missing warning must not
      // take the rest of the page down with it.
      window.cloudAPI.getOtherAgentNames?.().then(setOtherAgentNames).catch(() => {});
    }
    // Re-reads when the connection is replaced elsewhere in the app --
    // the account-mismatch dialog moving this machine to another venue.
  }, [connectionEpoch]);

  // PIC-92: this page used to read the connection once, on mount. Even
  // with the heartbeat's health now in that reply, a page that never asks
  // again would show whatever was true when it opened -- which is how the
  // stale "Connected" survived a revoke long enough to be reported. The
  // heartbeat itself runs every 30s; polling faster than that only costs a
  // cheap main-process read, and means a connection that drops while
  // somebody is looking at this page turns over within a few seconds
  // rather than whenever they next navigate.
  useEffect(() => {
    if (CLOUD_API_MISSING) return undefined;
    // Empty deps on purpose: refresh only closes over state setters, and
    // re-creating the interval each render would reset the 5s clock
    // forever, so it would never actually fire.
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, []);

  // Compared the way a person reads it -- trimmed and case-insensitive.
  // "Front desk" and "front desk " are the same machine to everyone except
  // a string comparison.
  const typedName = agentName.trim().toLowerCase();
  const nameClashesWithAnotherMachine =
    typedName.length > 0 && otherAgentNames.some((n) => String(n).trim().toLowerCase() === typedName);

  const saveAgentName = async () => {
    const trimmed = agentName.trim();
    if (!trimmed || trimmed === savedName) return;
    setSavingName(true);
    try {
      const saved = await window.cloudAPI.setAgentName(trimmed);
      setAgentNameField(saved);
      setSavedName(saved);
    } catch (err) {
      setError(cleanIpcError(err, t));
    }
    setSavingName(false);
  };

  const retryRegister = async () => {
    setRegistering(true);
    setError("");
    try {
      const conn = await window.cloudAPI.register();
      setConnection(conn);
      onConnectionChanged?.();
    } catch (err) {
      // Not cleanIpcError here -- this specific failure is classified on
      // the main-process side (cloud.js's registerAgentOnce), because by
      // the time an error reaches the renderer the HTTP status that
      // distinguishes "you aren't signed in" from "the console's database
      // hiccupped" is already gone (PIC-93).
      setError(describeRegisterError(err, t));
    }
    setRegistering(false);
  };

  const disconnect = async () => {
    try {
      await window.cloudAPI.disconnect();
      setConnection(null);
      onConnectionChanged?.();
      onDisconnected?.();
    } catch (err) {
      setError(cleanIpcError(err, t));
    }
  };

  const signOut = async () => {
    setSigningOut(true);
    try {
      await window.authAPI.signOut();
      onSignedOut?.();
    } catch (err) {
      setError(cleanIpcError(err, t));
      setSigningOut(false);
    }
  };

  if (CLOUD_API_MISSING) {
    return (
      <div className="page">
        <div className="page-title" style={{ marginBottom: 14 }}>{t("cloud.titleMissing")}</div>
        <p style={{ fontSize: "var(--fs-body)", color: "var(--color-danger)" }}>
          {t("cloud.notLoaded")}
        </p>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-title" style={{ marginBottom: 4 }}>{t("cloud.title")}</div>
      <p className="page-sub" style={{ marginBottom: 16 }}>
        {t("cloud.intro")}
      </p>

      {/* One error line for the whole page. It used to live inside the
          disconnected branch only, so a failure from Save / Disconnect /
          Sign out set the state but rendered nothing. */}
      {error && (
        <p style={{ maxWidth: 420, color: "var(--color-danger)", fontSize: "var(--fs-body)", margin: "0 0 12px" }}>{error}</p>
      )}

      {/* One status, not two. Sign-in and the machine's registration used
          to sit in separate cards -- a "Connection" card above a "Signed
          in as" row -- which read as two independent connections you had
          to establish. They aren't: signing in registers the machine
          (ADR-079), and the two exist separately underneath only because
          the machine's identity has to outlive any one person's session,
          or an unattended venue Mac would stop recording the moment
          somebody signed out (ADR-094/096). So: one line saying what this
          machine is doing and who is signed in, and the rarer "hand the
          machine to another venue" action kept away from the everyday
          sign-out. */}
      <div className="card" style={{ maxWidth: 420, marginBottom: 12 }}>
        {connection === undefined ? (
          <p style={{ fontSize: "var(--fs-body)", color: "var(--text-3)", margin: 0 }}>{t("cloud.checking")}</p>
        ) : connection ? (
          <>
            {/* Re-rendered by the 5s poll above, so "Last check-in 2
                minutes ago" keeps counting up instead of freezing at
                whatever it said when the page opened. */}
            <ConnectionStatus connection={connection} onReconnect={retryRegister} reconnecting={registering} />
            {session?.user && (
              <p style={{ fontSize: "var(--fs-body)", color: "var(--text-3)", margin: "6px 0 0" }}>
                {t("cloud.signedInAs", { email: session.user.email })}
              </p>
            )}
            {deviceOnly ? (
              <>
                <p style={{ fontSize: "var(--fs-body)", color: "var(--text-3)", margin: "6px 0 0" }}>{t("cloud.byCode")}</p>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
                  <button type="button" className="btn btn-primary" onClick={onSignInAsOwner}>{t("cloud.signInOwner")}</button>
                  <span style={{ fontSize: "var(--fs-fine)", color: "var(--text-4)", lineHeight: 1.45 }}>{t("cloud.signInOwnerWhy")}</span>
                </div>
              </>
            ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 12 }}>
              <button type="button" className="btn btn-secondary" onClick={signOut} disabled={signingOut}>
                {signingOut ? t("cloud.signingOut") : t("cloud.signOut")}
              </button>
              <span style={{ fontSize: "var(--fs-fine)", color: "var(--text-4)", lineHeight: 1.45 }}>
                {/* Not "and reporting" once the console has removed it
                    (2026-09-29): the card above has just said it stopped. */}
                {connection.removed ? t("cloud.keepsRecording") : t("cloud.keepsRecordingReporting")}
              </span>
            </div>
            )}
          </>
        ) : (
          <>
            <p style={{ fontSize: "var(--fs-body)", color: "var(--text-3)", margin: "0 0 12px" }}>
              {t("cloud.notAttached")}
            </p>
            <button type="button" className="btn btn-primary" onClick={retryRegister} disabled={registering}>
              {registering ? t("cloud.connecting") : t("cloud.connect")}
            </button>
          </>
        )}
      </div>

      <div className="card" style={{ maxWidth: 420, marginBottom: 20 }}>
        <div className="section-label">{t("cloud.agentName")}</div>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            className="input"
            value={agentName}
            onChange={(e) => setAgentNameField(e.target.value)}
            onBlur={saveAgentName}
            onKeyDown={(e) => e.key === "Enter" && saveAgentName()}
            style={{ flex: 1 }}
          />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={saveAgentName}
            disabled={savingName || !agentName.trim() || agentName.trim() === savedName}
          >
            {savingName ? t("cloud.saving") : t("cloud.save")}
          </button>
        </div>
        {nameClashesWithAnotherMachine && (
          // A warning, not a block: nothing in the system identifies a
          // machine by name (pairing is by device id, and every command,
          // job and upload references ids), so a duplicate is legal and
          // sometimes deliberate. What it costs is on the console, where
          // Cameras, Schedule and Reels print this name to tell two
          // venues' "Court 1"s apart.
          <p style={{ fontSize: "var(--fs-fine)", color: "var(--color-warning, var(--color-danger))", margin: "8px 0 0", lineHeight: 1.5 }}>
            {t("cloud.nameClash", { name: agentName.trim() })}
          </p>
        )}
        <p style={{ fontSize: "var(--fs-fine)", color: "var(--text-4)", margin: "8px 0 0", lineHeight: 1.5 }}>
          {t("cloud.nameHint")}
        </p>
      </div>

      {/* Read-only from here down. No surface fill and no input boxes --
          a readOnly <input> is what made the Device ID look editable. */}
      <div className="card-quiet" style={{ maxWidth: 420 }}>
        <div className="section-label section-label-quiet">{t("cloud.details")}</div>
        <DetailRow label={t("cloud.deviceId")} value={deviceId} mono hint={t("cloud.deviceIdHint")} />
        <UpdateRow />
        {connection && (
          <>
            {/* pairedAt fallback: a connection saved before today's ADR-079
                rename (this field used to be called that) still has the
                old name in its local electron-store JSON -- there's no
                migration step for it, so both names need to keep working. */}
            <DetailRow label={t("cloud.registered")} value={new Date(connection.connectedAt ?? connection.pairedAt).toLocaleString(lang)} />
            <DetailRow label={t("cloud.reportingTo")} value={connection.consoleUrl} mono />
          </>
        )}
      </div>

      {/* Deliberately down here and two-step. This is the handover action
          -- the machine stops reporting to this venue until someone
          reconnects it -- not the everyday sign-out it used to sit next
          to as an equal-looking "Disconnect" button. */}
      {/* Nothing to remove it from once the console already has (2026-09-29). */}
      {connection && !connection.removed && (
        <div style={{ maxWidth: 420, marginTop: 14 }}>
          {confirmingRemove ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="text-3" style={{ fontSize: "var(--fs-body)" }}>
                {t("cloud.removeConfirm", { brand: connection.brandName })}
              </span>
              <button className="btn btn-secondary" style={{ fontSize: "var(--fs-fine)" }} onClick={() => setConfirmingRemove(false)}>{t("common.cancel")}</button>
              <button
                className="btn btn-primary"
                style={{ fontSize: "var(--fs-fine)", color: "var(--color-danger)", borderColor: "var(--color-danger)" }}
                onClick={async () => { await disconnect(); setConfirmingRemove(false); }}
              >
                {t("cloud.removeIt")}
              </button>
            </div>
          ) : (
            <button className="btn btn-ghost" style={{ fontSize: "var(--fs-fine)", padding: 0 }} onClick={() => setConfirmingRemove(true)}>
              {t("cloud.removeFrom", { brand: connection.brandName })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
