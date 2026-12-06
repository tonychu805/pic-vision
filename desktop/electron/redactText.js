// Camera addresses carry their password (rtsp://user:pass@host/...), and
// ffmpeg names its input when it fails: "rtsp://user:pass@192.168.2.3:554/1:
// Connection refused". That line became an error message, went into the Log
// tab and, as a command result, into the console's database (one row,
// 2026-09-29). Everything that turns tool output into a message goes through
// here, and so does everything that leaves the app (logEvent, command results).
//
// Same marker as redactStreamUri (cameras/store.js): "***:***@" keeps the
// shape, so "this camera uses credentials" stays visible. Greedy to the last
// @ before the path, because a password may itself contain @.
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/]*@/gi;
const PASSWORD_PARAM = /([?&](?:password|passwd|pwd|pass)=)[^&\s"']*/gi;

export function redactCredentials(value) {
  if (typeof value === "string") return value.replace(URL_USERINFO, "$1***:***@").replace(PASSWORD_PARAM, "$1***");
  if (Array.isArray(value)) return value.map(redactCredentials);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactCredentials(v)]));
  }
  return value;
}

/** The last line a tool printed to stderr, without credentials, or `fallback` when it printed nothing. */
// ffmpeg's progress ("frame= ... time="), its end-of-run summary ("video:1081KiB
// audio:...") and "Last message repeated" are never the reason it stopped. A
// stream the camera ended finishes with all three after the real line,
// "Failed reading RTSP data: End of file" (checked 2026-12-06), which is kept.
const PROGRESS_LINE = /\b(L?size|frame)=.*\btime=|\bvideo:\d+\S*B audio:|^Last message repeated/;

export function lastStderrLine(stderrTail, fallback) {
  const lines = (stderrTail || "").split(/[\r\n]+/).map((l) => l.trim()).filter((l) => l && !PROGRESS_LINE.test(l));
  return redactCredentials(lines.pop() ?? "") || fallback;
}
