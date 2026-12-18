import assert from "node:assert/strict";
import { test } from "node:test";
import net from "node:net";
import { cameraWebPageUrl, httpsAnswers, resolveCameraWebPageUrl } from "./cameraWebPage.js";

test("a camera on the local network opens at its own address", () => {
  assert.equal(cameraWebPageUrl("192.168.2.3"), "http://192.168.2.3/");
  assert.equal(cameraWebPageUrl(" 10.0.0.45 "), "http://10.0.0.45/");
  assert.equal(cameraWebPageUrl("172.20.1.9"), "http://172.20.1.9/");
  assert.equal(cameraWebPageUrl("169.254.10.2"), "http://169.254.10.2/");
  assert.equal(cameraWebPageUrl("Tapo-C200.local"), "http://tapo-c200.local/");
});

test("anything that is not a local camera address is refused", () => {
  for (const host of ["8.8.8.8", "172.32.0.1", "example.com", "http://192.168.1.2", "192.168.1.2/../evil", "javascript:alert(1)",
    "192.168.1.256", "user:pass@192.168.1.2", "", null, undefined, 42]) {
    assert.equal(cameraWebPageUrl(host), null, String(host));
  }
});

test("a camera that answers on the HTTPS port opens over https, otherwise over http", async () => {
  const yes = async () => true;
  const no = async () => false;
  assert.equal(await resolveCameraWebPageUrl("192.168.1.114", { probe: yes }), "https://192.168.1.114/");
  assert.equal(await resolveCameraWebPageUrl("192.168.1.114", { probe: no }), "http://192.168.1.114/");
  assert.equal(await resolveCameraWebPageUrl("Tapo-C200.local", { probe: yes }), "https://tapo-c200.local/");
});

test("an address that is not a local camera is refused before anything is contacted", async () => {
  let contacted = false;
  const probe = async () => (contacted = true);
  for (const host of ["8.8.8.8", "example.com", "javascript:alert(1)", null]) {
    assert.equal(await resolveCameraWebPageUrl(host, { probe }), null, String(host));
  }
  assert.equal(contacted, false);
});

test("httpsAnswers is true for a listening port and false for a closed one", async () => {
  const server = net.createServer((s) => s.destroy());
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  try {
    assert.equal(await httpsAnswers("127.0.0.1", { port }), true);
  } finally {
    await new Promise((r) => server.close(r));
  }
  assert.equal(await httpsAnswers("127.0.0.1", { port, timeoutMs: 500 }), false);
});
