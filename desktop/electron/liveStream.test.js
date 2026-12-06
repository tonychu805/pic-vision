import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAYLIST_PIECES, nextWindow, viewerPlaylist } from "./liveStream.js";

const fresh = () => ({ window: [], seq: 0, lastNumber: null, discontinuities: 0 });

test("the viewer's playlist numbers pieces in the order they were sent, keeping the newest 10 (20 s)", () => {
  assert.equal(PLAYLIST_PIECES, 10);
  const s = fresh();
  for (let n = 100; n < 112; n++) s.window = nextWindow(s, { name: `index${n}.ts`, seconds: 2 });
  assert.deepEqual(s.window.map((p) => p.name), Array.from({ length: 10 }, (_, i) => `index${102 + i}.ts`));
  const text = viewerPlaylist(s.window, s.discontinuities);
  assert.match(text, /#EXT-X-MEDIA-SEQUENCE:2\n/);
  assert.match(text, /#EXT-X-TARGETDURATION:2\n/);
  assert.ok(!text.includes("#EXT-X-DISCONTINUITY\n"), "one unbroken run");
  assert.ok(!text.includes("#EXT-X-ENDLIST"), "a live playlist never ends");
});

test("a break between ffmpeg runs (recording started or stopped) is marked, and counted once it rolls off", () => {
  const s = fresh();
  s.window = nextWindow(s, { name: "index100.ts", seconds: 2 });
  s.window = nextWindow(s, { name: "index101.ts", seconds: 2 });
  s.window = nextWindow(s, { name: "index500.ts", seconds: 2 }); // new ffmpeg: numbers jump
  assert.deepEqual(s.window.map((p) => p.discontinuity), [false, false, true]);
  assert.match(viewerPlaylist(s.window, s.discontinuities), /index101\.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:2\.000,\nindex500\.ts/);
  for (let n = 501; n < 511; n++) s.window = nextWindow(s, { name: `index${n}.ts`, seconds: 2 });
  assert.equal(s.discontinuities, 1, "the marked piece left the window");
  assert.match(viewerPlaylist(s.window, s.discontinuities), /#EXT-X-DISCONTINUITY-SEQUENCE:1\n/);
});
