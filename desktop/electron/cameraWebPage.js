// The camera's own built-in web page (its admin settings: turning on ONVIF
// or RTSP, the password, resolution, the sub-stream), opened in the
// computer's browser from the add form and the camera's page (operator,
// 2026-11-21).
//
// Only a private-network address is ever opened, and only as
// http(s)://<address>/ built here: the renderer passes an address the operator
// typed or a scan found, and a renderer bug or injected text must not be
// able to send the browser to an arbitrary site.
//
// HTTPS when the camera answers on 443, else HTTP: a camera set to HTTPS
// only (advised for venues, 2026-12-04) no longer answers on http://.
import net from "node:net";

const PRIVATE_IPV4 = [
  [10, 0, 0, 0, 8],
  [172, 16, 0, 0, 12],
  [192, 168, 0, 0, 16],
  [169, 254, 0, 0, 16],
];

function ipv4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((p) => p <= 255) ? parts : null;
}

function isPrivate(parts) {
  const n = ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
  return PRIVATE_IPV4.some(([a, b, c, d, bits]) => {
    const base = ((a << 24) >>> 0) + (b << 16) + (c << 8) + d;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((base & mask) >>> 0);
  });
}

/** http://<address>/ for a camera on the local network, or null for anything else. */
export function cameraWebPageUrl(host) {
  const h = typeof host === "string" ? host.trim() : "";
  const parts = ipv4(h);
  if (parts && isPrivate(parts)) return `http://${parts.join(".")}/`;
  if (/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.local$/i.test(h)) return `http://${h.toLowerCase()}/`;
  return null;
}

/** Whether something accepts a connection on the HTTPS port. */
export function httpsAnswers(host, { port = 443, timeoutMs = 1500 } = {}) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/** cameraWebPageUrl, as https:// when the camera answers on 443. */
export async function resolveCameraWebPageUrl(host, { probe = httpsAnswers } = {}) {
  const url = cameraWebPageUrl(host);
  if (!url) return null;
  return (await probe(new URL(url).hostname)) ? url.replace(/^http:/, "https:") : url;
}
