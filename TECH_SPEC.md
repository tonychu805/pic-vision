# Tech Spec — Pickleball Rally Cutter

**Status:** Draft · **Owner:** Tony · **Last updated:** 2026-08-12

Requirements and success criteria: [`PRD.md`](./PRD.md). Rationale for the choices below: [`DECISIONS.md`](./DECISIONS.md).

Dev machines:
- **RTX 2000 Ada workstation** (16 GB VRAM, Ada Lovelace, Ubuntu 26.04 LTS) — primary for TrackNet fine-tuning and GPU training. Spec: ASRock X299E-ITX/ac · Corsair H80i · SF450 · MONTECH TEN ITX · NVMe + SATA SSDs.
- **MacBook Air M2** — CoreML (ANE inference, yolov8x.mlpackage) and MLX where applicable. Still in use for lightweight iteration and on-device inference experiments.

Camera: Tapo C200 V3. Production target: N100 edge box + RunPod GPU (ADR-043).

---

## 1. Capture and ingest

Processing operates on a local file. Nothing reads the camera stream live (ADR-013).

**Current camera: Tapo C200 V3, fixed at 1080p / 30 fps.** Its remaining weakness is no manual shutter control (ADR-002), partly mitigated by the fixed frame rate capping exposure at 1/30 s (ADR-025). It satisfies the requirement that outranks everything else: it records standalone at a court with no network. Selection criteria and rejected alternatives are in ADR-029 — that table is the shopping list if Phase 0 shows the blur is fatal.

Judge any replacement on **pixels-on-ball at the far baseline**, not sensor resolution — a wide lens can cancel a resolution gain entirely.

### 1.1 Preflight — before every session

```bash
ffprobe -v error -select_streams v:0 -count_frames \
  -show_entries stream=avg_frame_rate,width,height,nb_read_frames \
  -i "rtsp://user:pass@<cam-ip>/stream1"

ffprobe -v error -select_streams a:0 \
  -show_entries stream=codec_name,sample_rate,channels \
  -i "rtsp://user:pass@<cam-ip>/stream1"
```

**The camera is fixed at 1080p / 30 fps** (ADR-025). This also caps exposure at 1/30 s, since a camera cannot expose longer than its frame interval — a partial mitigation of the blur problem, though lighting is still the binding constraint.

Asserts: 1920×1080. Audio presence is **recorded, not required** (ADR-004) — its absence disables §5.1b and nothing else. **Trust `avg_frame_rate`, not `r_frame_rate`** — the latter is a guess FFmpeg derives from timestamp arithmetic, and it inflates wildly on any irregularity.

**Confirm the rate once, in Phase 0.** Probe a short recording rather than the live stream — on RTSP there is no duration, so `avg_frame_rate` is frequently `0/0`:

```bash
ffmpeg -rtsp_transport tcp -i "rtsp://user:pass@<ip>/stream1" -t 30 -c copy probe.mp4
ffprobe -v error -select_streams v:0 -count_frames \
  -show_entries stream=avg_frame_rate,nb_read_frames,duration -of default=nw=1 probe.mp4
```

`nb_read_frames / duration` is the trustworthy figure. Then confirm the deltas are uniform:

```bash
ffprobe -v error -select_streams v:0 -show_entries frame=pkt_pts_time \
  -read_intervals "%+#300" -of csv=p=0 -i probe.mp4 | \
  awk -F, 'NR>1{d=$1-p; printf "%.4f\n", d} {p=$1}' | sort -n | uniq -c
```

This reads the raw stored timing rather than any derived field. Uniform ≈ 0.0333 deltas confirms CFR at 30. Once confirmed, this is settled — it is not a per-session gate.

Two rules stand regardless, because both are free and both remove classes of silent bug:

1. **All timestamps come from PTS, never `frame_index / fps`.**
2. **All temporal parameters are configured in seconds**, converted to frames at runtime — never hard-coded frame counts. Prior art bakes in "0.6 s = 18 frames @ 30 fps," which breaks the moment anything about capture changes.

### 1.2 Recording

```bash
ffmpeg -rtsp_transport tcp -i "rtsp://user:pass@<cam-ip>/stream1" \
  -c copy -f segment -segment_time 600 -reset_timestamps 1 \
  session-%03d.mp4
```

`-c copy` avoids re-encoding, so this is nearly free on CPU. Segmenting every 10 minutes means a crash or Wi-Fi drop costs one segment, not the session. Concatenate with the concat demuxer before processing.

Rejected: recording to microSD and exporting via the Tapo app — many small segments, manual export, and no certainty about what frame rate and audio actually got written. Pulling RTSP means the file processed is the file preflight validated.

**Timestamps and clean stop.** Include `-use_wallclock_as_timestamps 1` in the capture invocation — the camera's RTP timestamps are unreliable and non-monotonic (ADR-030). End recordings with ffmpeg's own `-t <duration>` flag or SIGINT; never stop with an external hard kill (`timeout`/SIGKILL) — that was observed to corrupt the output container (ADR-031). If the audio codec is `pcm_alaw`, the container **must** be MKV — MP4 does not support that codec tag.

---

## 2. Prior art

Surveyed 2026-07-30. **Benchmark these against `eval-set-A` before writing a detector** (ADR-021).

| Project | What it is | Take from it | Watch out for |
|---|---|---|---|
| [vinod-polinati/pickleball-rally-detection](https://github.com/vinod-polinati/pickleball-rally-detection) · MIT | Roughly our Phases 1–2 in ~200 lines. YOLOv8x @ 1280, conf 0.15, COCO `sports ball` — **no custom training**. Size / shoe / physics filters → binary ball-present timeline → 0.6 s gap tolerance → FFmpeg stream-copy clips. | **The whole approach.** Ball *presence* as the rally signal (ADR-022). The shoe filter — bottom 45% of a player box — addresses the most common false positive in court sports. Physics filter rejecting > 300 px/frame doubles as scene-cut detection. | **Zero accuracy numbers.** "87 rallies found" with no ground truth. YOLOv8x every frame is ~1 TFLOP/frame — hours on an M2. README references `rally_detector.py`; repo contains `rallysplitv.py` (3 commits). |
| [ryan-tolone.com/projects/pickleball](https://ryan-tolone.com/projects/pickleball) | Highest-quality reference. Analytics overlay — speed, distance, shot count, minimap — not rally cutting. YOLOv8 + ResNet50 court keypoint regressor + iterative homography refinement to ~0.2 ft residual. | **Independently confirms three of our decisions** (see below). Anchor-based ball linker with per-frame max-step constraint, "the ball cannot teleport" — halves ID switches vs nearest-neighbour. Detection caching so reruns skip inference. Pure-Python test suite running without torch in < 1 s. | Different product; the rally-segmentation logic isn't there. Not packaged as a library. |
| [5urabhi/Pickle_ball_tracking](https://github.com/5urabhi/Pickle_ball_tracking) · MIT | Thin (2 commits). Bounce detection and in/out calls, Kalman filtering via `filterpy`. | Calibration is **"click the four corners"** — a third vote for manual calibration, and a reminder that **4 points suffice** for a homography. Our 12 buy redundancy and a RANSAC fit; worth asking whether 4 is enough for the prototype. | Minimal, unmaintained, no metrics. |
| [Roboflow: liberin-technologies/pickleball-vision](https://universe.roboflow.com/liberin-technologies/pickleball-vision) | Public dataset, 2023. | Could remove most of the labelling in §11.4. | **Unassessed.** Image count, class list, and licence were not visible; the listed "use cases" are auto-generated filler. **Check camera angles first** — broadcast or mixed-angle footage won't transfer to a fixed baseline mount, and a domain-mismatched dataset is worse than none. |

### What prior art confirms

- **ADR-006 (never 640).** Tolone measures ball detection at **~60% @ 640 → ~100% @ 1280**. This is the number that forced the ADR-005 revision.
- **ADR-007 (hand-click the court).** Tolone's *priority-1* strategy is manual keypoint override — "most accurate option for fixed-camera shots" — after noting a trained ResNet regressor lands 30–100 px off on unfamiliar angles. 5urabhi clicks 4 corners. Three projects, same conclusion.
- **§5.3 trajectory-based association.** Tolone's anchor linker and vinod's physics filter are both the max-step constraint specified here, arrived at independently.

### What none of them do — the actual differentiators

1. **Audio.** Not one uses it. Everyone reaches for CV by reflex.
2. **Selection under a duration budget.** All produce *every* rally. Nobody produces a 10-minute reel.
3. **Any measurement at all.** No recall, no false-positive rate, no boundary error published anywhere. Our harness could evaluate their work — which is a decent sign it was the right thing to build first.

---

## 3. Architecture

> **Current primary approach (2026-08-09): v1 — ball net-crossings.** Real footage showed player dead-time markers inverted on casual play (ADR-039). v0 (T1′ player geometry as primary detector, described below) is frozen as a baseline. v1 wires `detect_candidates → track_ball → crossing_times → cluster_crossings → segment → render`. Both paths share `segment.py`, `render.py`, and the eval harness. The v0 architecture below remains the spec for the frozen baseline.

**Detection is video-primary and works with audio entirely absent** (ADR-004, ADR-028). Rallies are found by detecting *dead time* and taking the complement (ADR-026). *(v0 architecture — frozen baseline)*

```
                    ┌─────────────────────────────────────┐
  session.mp4 ─────►│ T0′ Motion energy in court ROI      │──► coarse regions
   (local)          │     CPU · no model · skips dead     │    (~30–40% skipped)
                    └──────────────┬──────────────────────┘
                                   │
                    ┌──────────────▼──────────────────────┐
                    │ T1′ Player detection + geometry     │──► DEAD-TIME MASK
                    │     YOLOv8n @ 2 fps · ANE           │    complement = rallies
                    │     PRIMARY DETECTOR                │
                    └──────────────┬──────────────────────┘
                                   │
                    ┌──────────────▼──────────────────────┐
                    │ T2′ Ball presence + side-alternation│──► fewer FPs,
                    │     optional · no trajectory        │    tighter bounds
                    └──────────────┬──────────────────────┘
                                   │
                    ┌──────────────▼──────────────────────┐
                    │ (opt) Audio onsets, gated on motion │──► boundary precision
                    │     only if the usability gate pass │    (ADR-027)
                    └──────────────┬──────────────────────┘
                                   │
                    ┌──────────────▼──────────────────────┐
                    │ Invert mask → state machine → pad   │
                    │ → merge overlaps → rallies.json     │
                    └──────────────┬──────────────────────┘
                     ┌─────────────┴─────────────┐
                     ▼                           ▼
         ┌───────────────────────┐  ┌────────────────────────────┐
         │ render all            │  │ rank + budget select (§7)  │
         │ → rallies_full.mp4    │  │ → render → highlights.mp4  │
         └───────────────────────┘  └────────────────────────────┘
```

Every tier below the primary is optional; the pipeline degrades rather than failing (ADR-003). Detection runs once. `rallies.json` is the contract between detection and rendering, and the only artifact the eval harness reads.

### Why this shape

| Modality | Spatial selectivity | Temporal precision |
|---|---|---|
| **Video** | Confined to the calibrated court | Poor — ~500 ms at 2 fps |
| **Audio** | **None** — hears the whole building | Excellent — tens of ms |

A venue has many courts producing acoustically identical impacts, so spatial selectivity is the property that cannot be given up. Video is therefore primary, and audio — where usable — contributes only timing (ADR-027).

---

## 4. Court calibration

Manual, once per camera mount (ADR-007). `calibrate.py`:

1. Grab a clean frame from the session.
2. **Undistort first.** The C200's wide lens has radial distortion a planar homography cannot absorb. Estimate coefficients once with a checkerboard → `camera_intrinsics.json`.
3. Operator clicks 12 court intersections in a fixed prescribed order:
   - 4 outer corners
   - 4 non-volley-zone line × sideline
   - 2 centerline × baseline
   - 2 centerline × NVZ line
4. `cv2.findHomography(..., method=cv2.RANSAC)` → canonical 20 × 44 ft court.
5. Persist `court_calibration.json`. Reprojection RMSE > 5 px fails and prompts a re-click.
6. Emit the **court ROI polygon** (court + 5 ft margin) used to mask T0's motion path and crop T1's input.

Per-session check: re-verify reprojection against the stored calibration; warn if the mount shifted.

---

## 5. Tier specifications

### 5.1 T0′ — motion energy pre-filter

Cheap, model-free, and used only to skip stretches where nothing is happening at all (between games, empty court). It does **not** decide rally boundaries.

- Decode at 5 fps, grayscale, downscale to 480×270, hardware-accelerated:
  ```bash
  ffmpeg -hwaccel videotoolbox -i session.mp4 -vf "fps=5,scale=480:270,format=gray" -f rawvideo -
  ```
- `cv2.absdiff` between consecutive frames, masked to the court ROI polygon, sum of absolute differences → per-timestep motion energy.
- ~0.05 ms/frame. Decode dominates entirely.
- Output: coarse regions where motion exceeds a low threshold. Expect ~30–40% of the session to be skipped, cutting T1′'s frame count proportionally.

Threshold deliberately loose — this stage may over-include freely, but must never exclude a real rally. It is a cost optimization, not a detector.

**Do not use dense optical flow.** Farnebäck at this resolution is 10–20 ms/frame — ~9 minutes per session, making CV the bottleneck instead of decode, for information this stage doesn't need. If direction is ever required, use sparse Lucas-Kanade on a grid (~1–2 ms/frame).

### 5.1b Audio path — optional, gated

Runs only if the usability gate in §1.1 passes (ADR-004).

```bash
ffmpeg -i session.mp4 -vn -ac 1 -ar 22050 audio.wav
```

Onset detection via **spectral flux**, band-limited to roughly 1–8 kHz. Spectral flux rather than an amplitude threshold because a dink is a soft touch shot and a drive is loud — amplitude varies hugely *within* a single rally, so onsets must key on spectral change. STFT with hop 512 at 22.05 kHz gives ~23 ms resolution; ~310k windows per 2-hour session, 20–60 s of compute.

**Cross-modal gating (ADR-027):** an onset counts as an impact only if court-ROI motion is simultaneously above threshold. This rejects adjacent-court impacts, which are acoustically identical to ours and cannot be separated any other way with a single omnidirectional mic.

Audio contributes **boundary precision only** — tens of milliseconds, versus ~500 ms from 2 fps video. It never gates whether a rally exists.

**Audio usability gate.** Measure onset density during a stretch labelled dead time. Dense onsets while nothing is happening on our court means the audio is contaminated; set its weight to zero for that recording and log it. Automatic, not a judgement call.

### 5.2 T1′ — player detection + geometry (PRIMARY)

- YOLOv8n, `person` class, pretrained COCO weights. **No custom training** — off-the-shelf person detection on 1080p is already reliable.
- Input: court-ROI crop, ~1280 px on the long edge (ADR-006).
- **Sample at 2 fps, not 5.** T1′ only answers "are players in serve formation, how fast are they moving" — positions are slowly varying. This is the single biggest cost lever: 2 fps over ~48 min of candidates is ~5,800 frames (~3–6 min) versus ~29,000 at 10 fps (~30 min). Runs across the whole session, not just candidates (ADR-028) — the motion pre-filter is what keeps that affordable.
- **Export to ONNX, then convert to CoreML and run on the Neural Engine** (ADR-023) — not PyTorch/Metal. Small conv nets are memory-bandwidth bound, not compute bound; per-kernel launch overhead leaves the Metal path at 15–30% utilization. The ANE is typically 2–4× faster here.
- Ground position: bounding-box bottom-center ≈ foot contact → project through the homography. **Valid only because feet are on the ground plane** (ADR-009).
- No tracking, no player IDs (ADR-008). Every feature below is computed from per-frame positions plus frame-to-frame differences.

#### 5.2.1 Dead-time events — the primary output

Each fires on geometry, is high-precision on its own, and is unioned into a dead-time mask. Rallies are the complement (ADR-026).

| Event | Test | Default |
|---|---|---|
| **Net crossing** | Any player's court-space y crosses the net line | — |
| **Court exit** | Any player's foot position leaves the court polygon | — |
| **Ball held** | Ball box inside a player box continuously | > 0.5 s |
| **All stationary** | Every player's speed below threshold | > 1.5 s, < 0.5 ft/s |
| **Player shortfall** | Fewer than expected players inside the court | tolerance ≥ 1 frame gap |

**Occlusion tolerance is mandatory.** From a baseline camera the near player regularly occludes the far one, so player count drops spuriously. Require an event to persist over several consecutive samples before it fires; never trigger on a single frame.

#### 5.2.2 Supporting features

Both discriminate better than raw motion magnitude, which conflates "playing hard" with "walking briskly" (ADR-028).

- **Direction-reversal rate** — sign changes in each player's velocity vector, in court feet, over a sliding window. Ball retrieval is smooth and unidirectional for seconds; rally movement reverses constantly (split-step, lateral, forward-back).
- **Bilateral motion coupling** — split the court ROI at the net, compute motion energy per side, cross-correlate over a 2–3 s window with a short lag. During a rally the sides are coupled because players react to each other; during retrieval or discussion they are independent.
- Serve formation: one player behind the baseline, opponents in position.
- Aggregate player speed.

### 5.3 T2′ — ball detection (optional; daylight only)

**Superseded 2026-08-17 (see [`DECISIONS.md`](./DECISIONS.md) ADR-046/047).** This section describes the original design — ball detection as an optional boundary-refinement layer (§5.3.2) on top of a player-primary detector (T0′/T1′), running only on short windows around already-found rallies, with TrackNet as a last-resort rung behind two YOLO tiers. That is not what got built. What actually ships: **TrackNet, on the full video, is the primary and only active detector** (`src/tracknet.py`, GPU inference via `scripts/pod_infer.py`); the YOLO ball path below is archived (`archive/yolo_pipeline.py`, `archive/yolo_detect.py`) and the player-primary path (`src/players.py`/`src/events.py`) is frozen, not the spine. Left in place as a historical record of the reasoning, not as current instructions — do not build against §5.3.1/5.3.2 as written.

Entered only if T0′+T1′ miss the PRD targets (ADR-011). Daylight only — the camera has no manual shutter control, so in low light the ball smears past recovery (ADR-002).

**Two distinct uses, with very different quality bars.** Conflating them is what made the original estimate wrong.

#### 5.3.1 Ball *presence* — a fusion feature, cheap

Per ADR-022, a binary "is a ball visible this frame" signal is a strong rally indicator on its own, and detection misses are bridged by the same debouncing the state machine already applies. It needs no trajectory quality at all.

- Off-the-shelf YOLOv8 on the COCO `sports ball` class, `imgsz=1280`, low confidence (~0.15)
- Three filters, from prior art (§2):
  - **Size** — reject detections above ~65×65 px (net posts, equipment, torsos)
  - **Shoe** — reject detections in the bottom ~45% of a player box plus a small buffer; the most common false positive in court sports
  - **Physics** — reject frame-to-frame jumps above ~300 px; doubles as scene-cut detection
- No labels, no training.

Derived features, none needing trajectory:

- **Ball side-alternation** — detected left of the net at *t*, right at *t+k*, means play is in progress. A weak trajectory in the only dimension that matters.
- **Ball-to-nearest-player distance** — a held ball sits at ~0 px from a person box; a ball in play is far from everyone most of the time. Feeds the "ball held" dead-time event (§5.2.1).
- **Ball visible fraction** over a sliding window.

**Courtesy-return suppression.** After every point someone taps the ball back to the server, producing a net crossing, one side-alternation, and a motion burst. This is systematic, not rare — it happens after *every* rally. Require several side-alternations plus minimum duration: a real rally has several crossings, a courtesy return exactly one (ADR-028). *The **≥ 2** figure below is the original design intent, historical.* The shipped `min_crossings` default is tuned by direct measurement, not restated here — see `src/tracknet.py`'s docstring and DECISIONS.md ADR-048 for the current value and its evidence.

#### 5.3.2 Ball *trajectory* — boundary refinement, expensive

Only for tightening timestamps. Climb this ladder and stop as soon as the boundary target is met (ADR-005 revision):

1. Off-the-shelf YOLOv8 @ 1280 — no labels, no training
2. YOLOv8 fine-tuned on pickleball footage — Tolone reports ~100% detection this way
3. TrackNet-family (3 frames → heatmap) — **fallback only**, if 1–2 miss the target

Applies to all rungs:

- **Boundary windows only** — ±3 s around each detected rally start and end (ADR-015). ~14,000 frames per session instead of ~86,000.
- **Association is trajectory-based, never IoU or nearest-neighbour.** At 30 fps a 40–60 mph ball moves 2–3 ft per frame — 100–200 px, or 15–25× its own diameter. Predict from velocity, search a window around the prediction. Prior art calls this an anchor linker: seed on high-confidence detections, propagate forward and backward under a max-step constraint.
- Gap interpolation: bridge dropouts up to 5 frames with constant-velocity fill.
- **Bounce detection in image space**, from trajectory curvature — not in court space (ADR-009).
- **Auto-disable:** if recall over the first 2 minutes falls below 40%, log a warning, skip refinement, fall back to T1′ boundaries. Lighting was inadequate; the run must still produce output.

**Training** (rungs 2–3 only) runs on the RTX 2000 Ada workstation (16 GB VRAM) — preferred over cloud for iteration speed and zero cost. Use Docker `tensorflow/tensorflow:2.11.0-gpu` for TrackNet fine-tuning (pickleball weights require TF 2.11). Fallback: RunPod (~$0.10–0.30/run) or Kaggle P100 (30 h/week free). Export to ONNX (ADR-023); TensorRT export for Jetson must be done on the Jetson itself.

---

## 6. Segmentation

### 6.1 Mask inversion

Primary path (ADR-026). Inputs are the dead-time events from §5.2.1, not a continuous score.

```
1. dead[t] = OR of all dead-time events at t
2. Debounce: an event must persist N_persist samples to set dead[t]
             (occlusion and detection noise fire single-frame events)
3. Close small holes: dead runs shorter than min_dead_gap (default 1.0 s)
   are filled — a brief detection dropout is not a rally
4. rally[t] = NOT dead[t]
5. Discard rallies shorter than min_rally_duration (default 2.0 s)
6. Require >= 2 ball side-alternations if ball presence is available
   (courtesy-return suppression, §5.3.1)
```

Far fewer parameters than score thresholding, and each one has a physical meaning rather than being a tuned constant.

### 6.2 State machine — fallback path

Retained for the case where the §5.2.1 validation experiment fails and positive scoring is necessary after all. Replaces the unshippable conditions in ADR-010.

```
States: IDLE → ARMED → ACTIVE → COOLDOWN → IDLE

IDLE     → ARMED:     score(t) > enter_threshold
ARMED    → ACTIVE:    score sustained above enter_threshold for N_enter steps
                      (else → IDLE; kills single-event false positives)
ACTIVE   → COOLDOWN:  score < exit_threshold
COOLDOWN → ACTIVE:    score recovers above enter_threshold within N_cool steps
                      (rescues mid-rally dropouts instead of splitting the rally)
COOLDOWN → IDLE:      N_cool steps elapse → emit interval [start, last_active]
```

Requirements: `exit_threshold < enter_threshold` (hysteresis, mandatory); `N_enter`, `N_cool`, and both thresholds fit on `dev-set-B` only; discard intervals shorter than `min_rally_duration`.

### 6.3 Boundary refinement

Coarse sampling finds rallies; dense sampling places their edges. Video at 2 fps gives ~500 ms granularity, which makes the 1.0 s boundary target tight (ADR-028).

Re-run player detection at full frame rate in **±3 s windows around each boundary** — the same trick as ADR-015. About 40 rallies × 2 boundaries × 6 s × 15 fps ≈ 7,000 extra frames.

Where audio passed the usability gate, gated onsets (§5.1b) sharpen boundaries further, to tens of milliseconds.

### 6.4 Learned alternative

The eval labels are also training data: each labelled interval sampled at 5 Hz yields ~6,000 labelled timesteps per 20-minute set over a ~10-dimensional feature vector. Logistic regression or gradient boosting over that would likely beat hand-tuned weights, with **zero new image labelling**.

**Only valid with strict separation: fit on `dev-set-B`, evaluate on `eval-set-A`.** Fitting on the acceptance set turns recall into fiction. This is the trap ADR-016 exists to prevent, and it gets considerably easier to fall into once a model is involved. Treat as a Phase 2.5+ upgrade, never a starting point — an interpretable mask is debuggable, a fitted model is not.

---

## 7. Interval post-processing and selection

One detection pass feeds two renders; only selection differs (ADR-017).

### 7.1 Post-processing — order matters

1. **Pad:** `start -= pre_pad` (1.5 s), `end += post_pad` (2.0 s)
2. **Clamp** to `[0, duration]`
3. **Merge overlaps:** sort by start, merge where `next.start <= current.end`. **Mandatory** — without it, rallies less than 4 s apart produce overlapping clips and duplicated frames.
4. **Drop** intervals below `min_rally_duration`
5. **Emit** `rallies.json`

```json
{
  "source": "session-2026-07-30.mp4",
  "source_fps": 30.0,
  "tier_used": "T1",
  "rallies": [
    {
      "id": 1, "start": 14.53, "end": 28.21, "duration": 13.68,
      "n_impacts": 9, "peak_motion": 0.74,
      "score": 0.81, "selected": true
    }
  ]
}
```

Holds **every** detected rally; `selected` marks the reel. Nothing is discarded, so re-running selection with a different budget or weights never re-runs detection (ADR-018).

### 7.2 Ranking

**Superseded 2026-08-23 (ADR-063) — the features below (`n_impacts`, `peak_motion`) belonged to the pre-`ADR-046` player-signal design and were never produced by the TrackNet pipeline that replaced it.** Current implementation: `src/select.py`'s `rank_segments`, three hand-weighted features already produced by detection — still no model, no new labels, same spirit as the original ADR-019 decision, different feature set:

```
score = w_d · norm(duration) + w_p · norm(peak_crossing_rate) + w_s · norm(n_spikes)
```

- `duration` — the segment's raw length. Used directly, not as a rate denominator, so it's rewarded rather than fought.
- `peak_crossing_rate` — the highest net-crossings/sec in any 3-second sliding window inside the segment, **not** the segment's flat average rate. A flat average was tried first and found to *penalize* long rallies (correlation with duration: -0.53, on `brickwall-SEMI`) — a slower stretch anywhere in a long rally dilutes its average below a short rally's lucky burst. The peak-window version fixes that (correlation +0.82) by asking "was there a fast moment," not "was the whole thing fast."
- `n_spikes` — count of frame-to-frame ball speeds in the top decile observed anywhere in the source video, within the segment. Raw count, not a rate, so a longer rally gets more chances to earn credit rather than being penalized for length.
- Raw net-crossing *count* (uncorrected for duration or peak-vs-average) is explicitly excluded — `DECISIONS.md` ADR-054, confirmed by the 2026-08-21 TrackNetV3 reel it produced (over-selected kitchen-heavy dink exchanges).

Starting weights `1/3, 1/3, 1/3` (`config.yaml`'s `selection.weights`), chosen live against `brickwall-SEMI` playback, not yet checked against the `quality:1`/`quality:2` hand grades that exist for the four other scored videos. Revisit if that check turns up a problem.

### 7.3 Selection — greedy under budget

```
1. Sort by score, descending.
2. Take rallies while cumulative duration + next ≤ budget (default 600 s).
3. Skip-and-continue: if one doesn't fit, try the next — don't stop.
   Fills the budget more completely.
4. Enforce min_selected (default 12). If fewer fit, warn and relax to the
   12 highest-scored that fit.
5. Re-sort CHRONOLOGICALLY before rendering (ADR-020). Not optional.
```

Hard assert on rendered output duration ≤ budget; fail the run rather than emit a non-conforming file.

### 7.4 Config surface

| Flag | Default | Purpose |
|---|---|---|
| `--budget` | `600` | Hard ceiling on the reel, seconds |
| `--min-selected` | `12` | Floor on rally count |
| `--weights` | `0.4,0.4,0.2` | `w_d, w_i, w_m` |
| `--full` | `true` | Also emit `rallies_full.mp4` |
| `--mode` | `accurate` | Rendering path, §8 |

---

## 8. Rendering

**Seeking.** `-ss` before `-i` is fast but keyframe-aligned, and the C200's H.264 GOP can exceed 2 s — fast seeks drift by seconds, unacceptable against a 1.0 s boundary target. Two modes:

- **`accurate`** (default): single ffmpeg invocation, `trim`/`atrim` + `concat` filter graph, one encode pass. Frame-accurate.
- **`fast`**: build a keyframe-dense intermediate (`-g 15`) once, then stream-copy segments and join with the concat demuxer.

Use `h264_videotoolbox` for encoding — the M2's hardware encoder does 1080p at many times realtime.

**Do not use moviepy.** Slow and fragile at 200k-frame scale. ffmpeg directly, via `ffmpeg-python` or `subprocess`.

**Audio must carry through.** Impact sounds are most of what makes the cut watchable.

`--full=false` skips the second render, which is usually what you want — the complete cut is ~3× the encode time for a file that gets watched rarely.

---

## 9. Compute budget

Estimates from FLOPs-and-utilization arithmetic, **not measurement** (ADR-014). Phase 0 replaces this table with benchmarks. Per 2-hour session.

| Stage | Where | Estimate |
|---|---|---|
| Motion pre-filter (VideoToolbox decode) | Media engine + CPU | 4–7 min |
| **T1′ players @ 2 fps over the whole session** | ANE | **10–16 min** |
| Boundary refinement (±3 s windows, full rate) | ANE | +2–3 min |
| Segmentation + selection | CPU | seconds |
| Render 10-min reel | Media engine | 1–2 min |
| **Video-only pipeline** | | **~20–30 min → ~0.2× realtime** |
| Audio onsets (optional) | CPU | +2–4 min |
| Ball presence (optional) | ANE | +5–8 min |
| **Full pipeline** | | **~30–40 min → ~0.3× realtime** |

**v1 ball-net-crossing POC measurements (2026-08-12, MacBook Air M2):**

| Config | Per-frame | 13-min clip @ 10 fps |
|---|---|---|
| yolov8x @ imgsz=1280, PyTorch CPU | ~365 ms | ~70 min |
| yolov8x.mlpackage @ imgsz=1280, CoreML ANE | **~216 ms (1.7×)** | **~14–28 min** |

At 10 fps with CoreML, a 2-hour session takes ~260–520 min — well above realtime on the MacBook. This is why the N100+cloud shape (ADR-043) is the production direction; the MacBook is viable for POC iteration on short clips only.

Notes:

- **Player detection is now the dominant cost**, because it runs across the whole session rather than on candidates (ADR-028). The motion pre-filter clawing back 30–40% of frames is what keeps it affordable.
- **Fanless.** Sustained loads throttle; add 20–40% to any peak figure.
- **Decode is the other half of the budget.** Enabling hardware decode/encode matters far more than a faster GPU.
- **Sampling rate is the lever, and trajectory doesn't have one.** Motion, player position, and ball presence all subsample temporally because their signals are slowly varying. A 3-frame trajectory model needs every consecutive frame by construction — that structural fact, not model size, is why it is ~100× the cost, and why it is restricted to boundary windows (ADR-015). Dropping trajectory is what makes the ~0.2× figure reachable.
- **8 GB RAM:** stream frames through, accumulate only per-timestep scalars. Never hold frame arrays.
- **Storage:** ~6–8 GB per session round (source + intermediates + two renders). Clean up or keep sources on an external drive.
- **If a stage ever does need cloud GPU**, upload candidate segments only (~40% of the session), never the whole file (ADR-012). Cut and render locally from the original.

---

## 10. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR1 | Meet the wall-clock target in `PRD.md` §5 (currently ≤ 0.5× source duration). Single-sourced there — do not restate the number. |
| NFR2 | T0′ runs CPU-only, no GPU dependency |
| NFR3 | Idempotent and resumable — every stage writes `cache/{stage}/{content_hash}.json`; a killed run resumes from cache |
| NFR4 | Deterministic — same input + config + seed → byte-identical `rallies.json`. Non-negotiable for the eval loop to mean anything. |
| NFR5 | Peak GPU memory ≤ 8 GB, keeping free cloud tiers viable for training |
| NFR6 | Local-only storage by default; nothing retained in the cloud past a processing window |
| NFR7 | Single command: `python cut.py session.mp4 --budget 600` |
| NFR8 | Hard budget assert — `ffprobe` the render; fail if duration > budget |
| NFR9 | Structured logging to `run.log`: per-stage timings, detection rates, tier used, rallies detected/selected, budget used |

Deliberately absent (prototype scope, ADR-001): SLOs, alerting, retries with backoff, concurrency, model versioning. Single run, single user, fail loudly.

### 10.1 Portability

Two config keys, no hard-coded accelerators (ADR-023):

| Key | Apple Silicon | Windows | Linux/NVIDIA |
|---|---|---|---|
| `hwaccel` (ffmpeg decode) | `videotoolbox` | `d3d11va` | `cuda` |
| `encoder` | `h264_videotoolbox` | `h264_qsv` / `h264_nvenc` / `h264_amf` | `h264_nvenc` |
| `inference_backend` | CoreML → ANE | ONNX Runtime + DirectML, or OpenVINO | TensorRT / CUDA |

Models are trained anywhere and exported to **ONNX** as the canonical format; per-platform conversion is a deployment step, not a training decision. ~20 lines now versus a rewrite later. Everything else — ffmpeg, OpenCV, librosa, numpy, the state machine, selection — is already cross-platform.

### 10.2 Venue deployment (post-prototype sketch)

Not built now. Recorded so the shape is known if it happens (ADR-024, ADR-043).

**Preferred shape — N100 edge box + cloud GPU (ADR-043):**

```
N100 mini PC (~$150–300, on-site):
  capture full-res → encode 720p 2Mbps proxy (~90MB/hr)
  ── upload proxy only ──►
RunPod serverless GPU (~$0.34/hr):
  yolov8x detection → return timestamps JSON
  ◄── timestamps.json ──
N100:
  cut full-res local footage → assemble highlight
  ── push to S3 ──► LINE Messaging API delivery
```

The **proxy video trick** (ADR-043): upload 720p for detection (~90 MB/hr) instead of full-res (~750 MB/hr) — 8× upload reduction while keeping ball detectable. All cutting happens from the locally-held full-res copy.

**Correction (2026-08-26, twice-revised same day — see `DECISIONS.md` ADR-043 update for the full reasoning):** the "upload proxy only" arrow above (N100 → RunPod serverless direct) doesn't fit RunPod's real payload limits — 10MB (`/run`) / 20MB (`/runsync`) against a ~90MB/hr proxy, checked against RunPod's own docs. The fix is to land the chunk in storage first and pass the worker a reference — **two real options, both checked against primary docs:** RunPod's own Network Volume (platform feature, mounted at `/runpod-volume`, no external-provider integration — confirmed RunPod's S3-compatible gateway is scoped to its own storage only), or **Cloudflare R2, reached directly by the worker's own code via a standard S3 client** (`boto3` + `endpoint_url`/`region_name="auto"`, confirmed against Cloudflare's R2 docs) — this needs no RunPod-side integration since it's just outbound networking from inside the pod. R2 is the more attractive of the two here since the same account/pricing also covers the highlight-delivery leg to end users, which a RunPod Network Volume can't do. Not yet built.

**Alternative: all-local on Jetson Orin / Mac mini**

```
venue: capture + full pipeline on a dedicated edge box
   → render locally → push highlight to delivery channel
```

Viable if the venue has the compute (Jetson Orin NX can run yolov8x in real-time; Mac mini M-series is the zero-port option matching the prototype). No cloud GPU bill; fleet-management (OTA updates) is the main operational cost.

Constraints that apply to both shapes:

- **Bandwidth is the ceiling, not compute.** Full-res upload (~2.7 GB per 2-hour session) stops working at ~6+ courts on a typical venue uplink. The proxy trick pushes this to ~50+ courts on a 50 Mbps line.
- **Do not use the venue's PC.** Hardware is unknown and varied. A dedicated box removes the variable rather than routing around it.
- **Privacy:** raw footage stays on-site with both shapes. With the cloud shape, the proxy (lossy 720p, no faces identifiable at detection resolution) is the only thing leaving the building, plus timestamps. Still requires a data processing agreement and retention policy.
- Indoor venues largely rule out ball trajectory (ADR-002), so audio and player motion carry the product at indoor venues.

---

## 11. Evaluation harness

Metric definitions and targets live in `PRD.md` §5. This is the mechanism.

### 11.1 Datasets

| Set | Content | Labels | Use |
|---|---|---|---|
| `eval-set-A` | 20 min, daylight | Rally start/end only | Acceptance. **Locked — never tuned against.** |
| `dev-set-B` | 20 min, *different* session | Rally start/end only | All threshold and weight fitting |
| `eval-set-C` | 10 min, poor light | Rally start/end only | Graceful-degradation check |

Labeling a rally interval takes a few seconds in any editor. All three ≈ one hour (ADR-016).

### 11.2 Matching

Temporal IoU between predicted and labeled intervals:

```
IoU = overlap / (dur_pred + dur_gt - overlap)
```

Match at IoU ≥ 0.5, with **one-to-one assignment** — greedy by descending IoU. Without it, one prediction spanning two rallies could claim credit for both. Leftover labeled intervals are misses; leftover predictions are false positives.

### 11.3 Harness

`make eval` reads `rallies.json` (never rendered video) and prints both PRD tables. Detection metrics ignore `selected`; selection metrics read it.

Stand this up in Phase 0 against a hand-written `rallies.json` so the harness is proven before any detector exists.

### 11.4 Ball labels — only if Phase 3 is entered

- 800–1200 frames from daylight footage, sampled **from within rallies**. Uniform sampling across the session yields mostly dead-time frames with no ball in flight, and is highly redundant from a fixed camera.
- Consecutive frame **triplets**, since the model consumes 3 frames.
- Ball **center points**, not boxes — matches the heatmap formulation.

### 11.5 Canonical label schema

Every label kind — rally presence, rally quality, bounce, hit, serve — is committed as flat
`eval/labels/<kind>/<source>.jsonl`, one JSON object per line, never a database (ADR-165; a
2026-11-03 audit found every kind up to then had invented its own ad-hoc shape, with real
consequences: `label_web.py`'s grade pass could delete a presence row outright with no record,
and `sessions.jsonl`/`FOOTAGE_INVENTORY.md` went stale because nothing generated them from the
label files themselves).

Every row shares this envelope:

```json
{
  "id": "pdsc_court3_part9_0007",
  "time": {"video": "pdsc-fieldtest-nov2026/.../session-009.mkv", "origin_s": 412.6},
  "provenance": {"tool": "label_web.py", "operator": "tony", "created_at": "2026-11-03T14:02:00+08:00", "candidate_from": "detect_candidates gap_sec=3.0,min_crossings=6"}
}
```

- `id` is assigned once per row and never renumbered, even if the row later turns out not to
  apply — nothing is ever silently removed from a presence file once written.
- `time.video` + `time.origin_s` replace a filename-encoded offset (`_090-390s.jsonl`, a
  `_120-180` suffix) as the thing that actually locates the label.
- `provenance.candidate_from` records what proposed the row (a detector config, a CVAT job, a
  pre-registered test) — the traceability `EXPERIMENTS.md` entries keep needing and
  `sessions.jsonl` never had.

Per-kind payload, appended to the shared envelope:

| Kind | Payload | File |
|---|---|---|
| `rally_presence` | `{"start_s", "end_s"}` | `eval/labels/rally_presence/<source>.jsonl` |
| `rally_quality` | `{"verdict": "highlight" \| "ordinary" \| "not_a_rally"}`, same `id` as its presence row | `eval/labels/rally_quality/<source>.jsonl` |
| `bounce` / `hit` / `serve` | `{"x_px", "y_px", "visible"}` | `eval/labels/bounce/<source>.jsonl` (and `hit/`, `serve/`) |

**Presence and quality are separate files, keyed by `id`, on purpose.** The bug this closes:
`label_web.py`'s old grade pass could run `rallies.splice()` and delete a presence row outright
once a candidate turned out not to be a rally. Under this schema, "not a rally" is a normal
`rally_quality` row (`"verdict": "not_a_rally"`) — the presence row that proposed the candidate is
never touched. A quality file with no row for a given `id` means "not graded yet," never "doesn't
exist."

**Multiple collection surfaces may write these files** — CVAT, `label_web.py`, a one-off scratch
web tool — as long as each emits this envelope. The schema doesn't pick a tool; it picks what
every tool has to agree on.

**The index is generated, not hand-maintained.** `sessions.jsonl` and `FOOTAGE_INVENTORY.md`'s
per-source table are both meant to become the output of a script that reads
`eval/labels/**/*.jsonl` directly, not a hand-kept table — tracked as the next step after this
schema, not built yet.

This is a schema for new labels going forward. Existing files predating it
(`eval/labels/bounces/*`, `eval/labels/hits/*`, the per-session rally `.jsonl` files) are not
migrated by writing this section — each gets a small adapter, or is read as a legacy format,
until it's next touched.

---

## 12. Repository layout

Actual layout as of 2026-08-21 — this section had drifted badly behind the
real repo (it still described the pre-pivot, player-signal design from
before ADR-046). Keep it in sync going forward: when a new top-level tool or
directory lands, update the tree below in the same change, not later.

```
pic-vision/
├── PRD.md                    # what and why
├── TECH_SPEC.md              # this file
├── DECISIONS.md              # decision log (ADRs, append-only)
├── STRATEGY.md               # post-prototype direction (exploratory)
├── EXPERIMENTS.md            # append-only run log
├── RND_REVIEW.md             # synthesis of EXPERIMENTS.md: known / shippable / close / needs work
├── FOOTAGE_INVENTORY.md      # what raw video + hand labels exist, what's been used to train/fine-tune
├── PROGRESS.md               # pointer to progress/ + standing reference material
├── progress/                 # plain-language status, one file per day (MM.DD progress overview.md)
├── CHECKLIST.md              # phase-gate tracker for Phase 0-1 only; Linear is
│                              # authoritative for anything after (see CLAUDE.md)
├── LABELING.md               # rally-labeling + highlight-worthy grading protocol
├── README.md                 # how to run
├── legal/                    # draft contract templates (venue purchase, SI/partner
│                              # revenue-share) -- not lawyer-reviewed, see each file's
│                              # own header before use
├── AGENTS.md                 # agent-facing pointers
├── .github/workflows/        # CI. desktop-mac.yml: builds the venue-facing
│                              # desktop agent as an unsigned macOS DMG on a
│                              # `desktop-v*` tag (ADR-084/PIC-84), one leg per
│                              # arch since ffmpeg-static is arch-specific.
│                              # Also a `build-windows` job: unsigned x64 NSIS
│                              # installer, same gates, same release
├── requirements.txt          # Python dependencies
├── config.yaml               # thresholds and weights
├── Makefile                  # `make test` / `make eval` / `make process`
├── pytest.ini                # testpaths = tests (keeps archive/tests/ out of collection)
├── sessions.jsonl            # eval/dev session-role assignments (ADR-052)
│
├── calibrate.py               # 12-point court calibration, local X11 click UI
├── calibrate_web.py           # same, browser-click UI (for SSH/no-display)
├── label.py                   # rally interval labeller, local X11
├── label_web.py                # same, browser UI + GRADE mode (highlight-worthy pass)
├── label_bounce_web.py         # bounce-labelling pilot (2026-10-14): frame-by-frame, mark where the ball lands
├── webapp.py                    # web UI launcher: upload -> calibrate -> pipeline -> preview/download
│
├── webapp/                     # the web UI (Flask) -- purely additive, CLI tools above unaffected
│   ├── app.py                     # routes: home -> upload -> calibrate -> status polling ->
│   │                                # preview/download. The cloud route (2026-08-26) was
│   │                                # REMOVED 2026-09-20 (PIC-139) along with the pipeline it
│   │                                # drove; the /cloud/new-venue calibration flow that writes
│   │                                # cloud_pipeline/venues/*/calib.json is deliberately kept
│   │                                # -- hand-clicked data, and it touches no R2 and no pod
│   ├── pipeline.py                  # background job orchestration: run_job() (local, drift check ->
│   │                                  # CFR convert -> TrackNet inference -> build_reel).
│   │                                  # run_cloud_job() went with PIC-139 -- its only two
│   │                                  # callers (the /cloud route, run_desktop_job.py) are both
│   │                                  # retired
│   ├── templates/                     # Jinja2 pages (home/upload/new_venue/calibrate/
│   │                                     # status/preview -- cloud_upload.html archived)
│   └── jobs/                           # runtime per-job data -- gitignored, regenerable
│
├── cloud_pipeline/              # R2 + RunPod path (2026-08-26), isolated from webapp/'s
│   │                              # local-GPU inference -- see cloud_pipeline/README.md.
│   │                              # As of PIC-139 (2026-09-20) nothing outside this package
│   │                              # calls into it: webapp/app.py's cloud route and
│   │                              # desktop/electron/pipeline.js's run_desktop_job.py spawn
│   │                              # are both retired (the latter already dead since ADR-084).
│   │                              # cloud_pipeline has never imported webapp/, and now the
│   │                              # reverse is true too -- the only entry point is
│   │                              # job_runner.py, driven by the console's job queue.
│   │                              # RETIRED and DELETED 2026-09-20 (PIC-139, ADR-110):
│   │                              # run_cloud_job.py (the SSH-driven orchestrator),
│   │                              # pod_cut.py (its on-pod reel cutter, absorbed by
│   │                              # pod_driver.py), pod_r2_helper.py (its on-pod R2
│   │                              # transfers, replaced by pod_driver.py's own boto3), and
│   │                              # run_desktop_job.py (PIC-68's desktop CLI wrapper, dead
│   │                              # since ADR-084). Deleted rather than parked in archive/
│   │                              # precisely because the orchestrator stayed runnable from
│   │                              # there and publishes footage to the PUBLIC bucket
│   │                              # (PIC-153). Recover from git if ever needed; the note
│   │                              # lives in archive/README.md.
│   ├── job_runner.py                 # 2026-09-20 (ADR-116): CANCEL now works while a pod
│   │                                # has not checked in. It used to reach a job only
│   │                                # through the POD (every status PATCH is answered
│   │                                # with "cancel requested"), so a pod whose container
│   │                                # never started -- ADR-101 -- never saw it: the click
│   │                                # was recorded and ignored, and the runner then
│   │                                # created a SECOND pod for the cancelled job. Now
│   │                                # get_job_state() reads updated_at + cancel_requested
│   │                                # in one call; checked before EVERY pod is created
│   │                                # and on each poll until the pod's first check-in.
│   │                                # After check-in it is deliberately left to the pod
│   │                                # (graceful, reports its own result). A failed read
│   │                                # never cancels. Pod terminated first, then the job
│   │                                # marked `cancelled` -- not `error`
│   ├── job_runner.py                 # ADR-084 (2026-09-06), reel-job dispatch rebuilt
│   │                                # ADR-093 (2026-09-10): the operator-side half of the
│   │                                # thin-agent split. Polls the cloud console
│   │                                # (POST /api/runner/jobs/claim, RUNNER_TOKEN-authed).
│   │                                # kind='calibration' jobs still run locally via
│   │                                # save_calibration's build_calibration(). kind='reel'
│   │                                # jobs no longer download/join segments or call
│   │                                # webapp.pipeline's run_cloud_job at all -- instead
│   │                                # tars pod_driver.py's dependency closure fresh (not
│   │                                # cached -- it's source code), uploads it to R2, and
│   │                                # creates a self-driving pod (runpod_pod.py's
│   │                                # create_selfdriving_pod) that does everything else
│   │                                # itself and reports straight to the console over
│   │                                # HTTPS. This process just waits for the pod to
│   │                                # disappear (or hits a 3h deadline and terminates it
│   │                                # itself, marking the job errored -- also the fallback
│   │                                # if a pod vanishes for ANY reason without reporting a
│   │                                # terminal status first). See pic-vision-runner.service
│   ├── pic-vision-runner.service     # systemd unit for the above (Restart=always)
│   ├── pic-vision-runner.path         # ADR-101 (2026-09-12): watches cloud_pipeline/ and
│   │                                    # restarts the runner service on change -- a
│   │                                    # job_runner.py fix sat live-but-unused for 2 days
│   │                                    # because the running process never restarted after
│   │                                    # `git pull`; closes that gap instead of relying on
│   │                                    # remembering to restart by hand
│   ├── pic-vision-runner-restart.service  # oneshot unit the .path file above triggers
│   ├── workstation_agent.py          # Pilot phase (2026-11-19): runs reel jobs on this
│   │                                    # workstation's GPU for the orchestrator (console repo,
│   │                                    # orchestrator-worker/src/workstation.ts), asked before
│   │                                    # RunPod and Google while WORKSTATION_FIRST is on. Checks
│   │                                    # in outbound every 10 s; each job is the pod-code tarball +
│   │                                    # pod_driver.py in a bubblewrap sandbox (own /workspace and
│   │                                    # /usr/local/bin, GPU, rest read-only)
│   ├── pic-vision-workstation.service  # systemd user unit for the above (Restart=always)
│   ├── r2_storage.py                 # thin boto3 wrapper for Cloudflare R2 (incl.
│   │                                    # generate_presigned_url, ADR-074) -- also
│   │                                    # what upload_calibration_snapshot.py's
│   │                                    # upload_file() call goes through
│   ├── runpod_pod.py                  # RunPod pod lifecycle. create_pod()/ssh_run()/
│   │                                    # scp_to() (create/SSH/exec/terminate) is the
│   │                                    # original SSH-driven path, still what
│   │                                    # run_cloud_job.py (retired) and webapp/pipeline.py's local
│   │                                    # dashboard use unchanged. create_selfdriving_pod()
│   │                                    # (ADR-093, 2026-09-10) is the new one job_runner.py
│   │                                    # actually calls for real reel jobs: stock,
│   │                                    # never-modified base image + a dockerStartCmd
│   │                                    # bootstrap, no SSH key or port mapping at all --
│   │                                    # built this way after a custom baked image
│   │                                    # reliably failed to start on RunPod for a reason
│   │                                    # never identified (see pod_driver.py, below)
│   ├── pod_driver.py                  # ADR-093 (2026-09-10): the self-driving pod's own
│   │                                    # entrypoint, run via create_selfdriving_pod's
│   │                                    # dockerStartCmd bootstrap (curl a presigned R2
│   │                                    # tarball of this file + its src/scripts deps,
│   │                                    # extract, run -- ffmpeg/ffprobe are static binaries
│   │                                    # pod_driver.py fetches from R2 itself, not apt-get'd
│   │                                    # per job since 2026-09-18). Pulls the venue's
│   │                                    # raw segments straight from R2 (not through this
│   │                                    # workstation), converts, checks, runs
│   │                                    # pod_infer.py unmodified, cuts (build_reel/
│   │                                    # build_burst_reel called in-process, no SSH
│   │                                    # round-trip needed), uploads, and reports every
│   │                                    # stage to the console over HTTPS -- every status
│   │                                    # PATCH doubles as the cancellation check. Has one
│   │                                    # full verified real production-shaped run behind
│   │                                    # it (DECISIONS.md ADR-093); job_runner.py hasn't
│   │                                    # been switched over to route real venue traffic
│   │                                    # through it yet -- every real test so far was a
│   │                                    # manually inserted job, not the real claim queue
│   │                                    # PIC-138 (2026-09-20): runs on TWO SCOPED, EXPIRING
│   │                                    # R2 credentials (R2_READ_* / R2_WRITE_*) the console
│   │                                    # minted for this job, NOT the account's own keys --
│   │                                    # it used to hold read/write/delete across every
│   │                                    # venue. READ: this job's segments + pipeline/ +
│   │                                    # weights/. WRITE: <brand>/reels/ only. Neither can
│   │                                    # list or delete. NOT yet run on a real pod
│   ├── setup_venue_calibration.py        # ONE-TIME per-venue calibration (not per-job --
│   │                                    # the retired run_cloud_job.py had no calibration
│   │                                    # logic of its own either)
│   ├── save_calibration.py               # 2026-09-03: computes+writes calib.json from 14
│   │                                    # clicked points against a snapshot image, reusing
│   │                                    # calibrate.py's homography fit rather than
│   │                                    # reimplementing it. ADR-084 split the fit itself
│   │                                    # out as build_calibration(), which job_runner.py
│   │                                    # imports -- the CLI is now the operator's manual
│   │                                    # path, not something the desktop spawns
│   ├── upload_calibration_snapshot.py    # 2026-09-05, ADR-080 -- thin CLI wrapping
│   │                                    # r2_storage.upload_file, prints back a
│   │                                    # cdn.picvisionai.com URL. DEAD as of ADR-084:
│   │                                    # the desktop uploads snapshots straight to a
│   │                                    # presigned URL from the console instead
│   │                                    # (POST /api/agents/calibration-snapshots)
│   └── jobs/                            # runtime per-job data -- gitignored, regenerable
│
├── desktop/                     # venue owner-facing local agent (2026-09-01,
│   │                              # STRATEGY.md §5; ADR-071 as of 2026-09-02) --
│   │                              # Electron + React, POC scope: camera discovery/
│   │                              # management, a per-camera weekly booked-session
│   │                              # schedule (config only, not wired to capture
│   │                              # yet), and -- as of 2026-09-02, PIC-66 -- real
│   │                              # manual recording (RTSP pull via ffmpeg,
│   │                              # capture.js) and -- as of 2026-09-02, PIC-68 --
│   │                              # a "send to cloud" trigger (pipeline.js) that
│   │                              # invoked run_desktop_job.py (retired, PIC-139) as a
│   │                              # subprocess (concatenating capture.js's segments
│   │                              # first) rather than reimplementing R2 upload/
│   │                              # RunPod dispatch/reel-cutting in JS, per ADR-071.
│   │                              # Court calibration's 14-point clicking UI moved to
│   │                              # the cloud console 2026-09-05 (ADR-080, superseding
│   │                              # ADR-077's same-day "scoped out" call on this) --
│   │                              # desktop now only does the two LAN-bound halves:
│   │                              # calibration.js's grabAndUploadSnapshot (grabs a
│   │                              # frame via capture.js's grabSnapshot, uploads it to
│   │                              # R2 via cloud_pipeline/upload_calibration_snapshot.py)
│   │                              # and applyPendingCalibration (once the console sends
│   │                              # the clicked points back, runs the same unmodified
│   │                              # cloud_pipeline/save_calibration.py homography fit
│   │                              # PIC-68/ADR-080 both keep in Python, not JS, then
│   │                              # backs the finished calib.json up to R2 too). The
│   │                              # native file picker (system.js's pickCalibFile)
│   │                              # stays as the only calibration entry point still on
│   │                              # desktop -- a local-filesystem recovery path, not
│   │                              # "performing calibration" the interactive way. Also 2026-09-03: ManualAddDialog
│   │                              # (CamerasPage.jsx) can add a "sample clip"
│   │                              # camera -- an uploaded local video file
│   │                              # (store.js's addCameraFromSampleClip) standing
│   │                              # in for a live one, so calibration/the cloud
│   │                              # pipeline can be exercised without a real,
│   │                              # court-facing camera (neither one on this
│   │                              # network has reliably been that). PIC-67's
│   │                              # CFR-encode NVIDIA-only gap is
│   │                              # still open (was handled inside run_desktop_job.py's
│   │                              # call into the existing Python, not by desktop/
│   │                              # itself). CDN
│   │                              # delivery is NOT this app's scope -- ADR-071
│   │                              # moved it to the (also unbuilt) cloud web app.
│   │                              # Visual design (originally 5
│   │                              # pages, "Nocturne" design system) implemented
│   │                              # from a Claude Design handoff bundle
│   │                              # (desktop-utility-by-claude-design.zip, repo
│   │                              # root) -- real backend wired only for the
│   │                              # Cameras page and, as of 2026-09-05, Log
│   │                              # (electron/activityLog.js -- real event
│   │                              # history, replacing the mock "Alerts" page
│   │                              # of the same name) and Settings (renamed
│   │                              # "Scan settings," electron/scanSettings.js
│   │                              # -- real custom RTSP-sweep ranges + real
│   │                              # per-address timeout, dropping the
│   │                              # protocol-checkbox and scan-cadence panels
│   │                              # that had no real capability behind them).
│   │                              # Credentials removed entirely 2026-09-05,
│   │                              # operator's call -- not necessary on
│   │                              # desktop. See desktop/README.md.
│   ├── electron/
│   │   ├── main.js                  # frameless BrowserWindow (custom HTML title
│   │   │                              # bar, mockup-driven) + the ipcMain.handle
│   │   │                              # calls the renderer can reach
│   │   ├── preload.cjs                # contextBridge boundary -- .cjs, not .js
│   │   │                              # (Electron's preload loader ignores
│   │   │                              # package.json's "type": "module"; see
│   │   │                              # the file's own comment for how this was
│   │   │                              # found -- CDP against the real renderer,
│   │   │                              # not guessed). logAPI (2026-09-05) is the
│   │   │                              # newest bridge here -- list()/clear()
│   │   │                              # over activityLog.js
│   │   ├── i18n/                    # 2026-11-11 (ADR-171): English + Traditional
│   │   │                              # Chinese dictionaries (strings/<area>.js, en
│   │   │                              # and zh-TW side by side), t()/pickLang(),
│   │   │                              # and i18n.test.js (every key in both
│   │   │                              # languages). Electron-free, so the renderer
│   │   │                              # bundles it too (src/i18n.jsx).
│   │   ├── language.js              # the saved language (else system, else
│   │   │                              # zh-TW) + tm() for main-process wording
│   │   ├── activityLog.js               # 2026-09-05: real event history for the
│   │   │                              # Log tab (replaced the mock "Alerts"
│   │   │                              # page). Deliberately dependency-free
│   │   │                              # (only electron-store) so cloud.js/
│   │   │                              # capture.js/calibration.js/pipeline.js/
│   │   │                              # auth.js can all import logEvent()
│   │   │                              # without any circular-import risk between
│   │   │                              # them -- every event type is a real
│   │   │                              # signal already computed somewhere in
│   │   │                              # the app, this module is purely
│   │   │                              # persistence (capped at 200, electron-
│   │   │                              # store JSON, same per-concern convention
│   │   │                              # as cameras.json/cloud.json/auth.json)
│   │   ├── bookingRecordings.js         # 2026-09-29 (ADR-135): a booking's end
│   │   │                              # time, kept on disk -- the machine stops
│   │   │                              # the recording itself at that time
│   │   │                              # (internet or not), resumes it after a
│   │   │                              # restart, refuses a start that arrives
│   │   │                              # after its booking, and retries the send
│   │   │                              # until the console has it. Driven by
│   │   │                              # cloud.js's bookingEndTick/recoverRecordings-
│   │   │                              # AfterRestart; capture.js stops recordings
│   │   │                              # a crash left running
│   │   ├── commandMemory.js             # 2026-09-29 (ADR-136): results of the
│   │   │                              # last 50 commands carried out, on disk --
│   │   │                              # a command handed over again (its report
│   │   │                              # was lost) is answered, not run again
│   │   ├── recordingRetention.js        # 2026-09-29 (ADR-141): recordings leave
│   │   │                              # this computer 7 days after their reel
│   │   │                              # (30 if none was made, warned the day
│   │   │                              # before); never while recording or
│   │   │                              # uploading. Launch + hourly, from main.js
│   │   ├── system.js                   # real local network CIDR (os.networkInterfaces)
│   │   │                              # for the sidebar's Network panel, plus (PIC-68)
│   │   │                              # pickCalibFile -- native file dialog, now the
│   │   │                              # secondary "import an existing calib.json" path
│   │   ├── scanSettings.js              # 2026-09-05: real scan config --
│   │   │                              # extra RTSP-sweep ranges (persisted CIDR
│   │   │                              # list) + per-address timeout, both
│   │   │                              # already-real networkSweep.js
│   │   │                              # parameters that were previously
│   │   │                              # hardcoded (a single auto-detected
│   │   │                              # cidr, a literal 400ms in
│   │   │                              # CamerasPage.jsx). cameras:sweep's
│   │   │                              # main.js handler now reads both
│   │   │                              # internally and merges the primary
│   │   │                              # range's hits with every extra range's
│   │   │                              # (best-effort -- one bad/oversized
│   │   │                              # extra range is logged and skipped,
│   │   │                              # not allowed to fail the whole scan)
│   │   ├── calibration.js               # live-camera calibration, agent half. ADR-080
│   │   │                              # moved the 14-point click UI to the cloud
│   │   │                              # console; ADR-084 (2026-09-06) moved the
│   │   │                              # homography fit off this machine too, so all
│   │   │                              # that's left here is grabAndUploadSnapshot:
│   │   │                              # grab a frame (the only LAN-bound part) and
│   │   │                              # PUT it to a presigned URL from the console.
│   │   │                              # No Python, no local calib.json, and no
│   │   │                              # pending-snapshot Map -- the runner fits from
│   │   │                              # the copy in storage, so the local file is
│   │   │                              # discarded immediately (which also closes the
│   │   │                              # "a live frame of someone's court sat in /tmp"
│   │   │                              # gap the old version had to sweep for)
│   │   ├── pipeline.js                  # PIC-68, rewritten by ADR-084: asks the console
│   │   │                              # for a job (POST /api/agents/jobs), streams each
│   │   │                              # of capture.js's 10-min segments to the presigned
│   │   │                              # URL it gets back, marks the upload complete, then
│   │   │                              # polls the job and mirrors the console's
│   │   │                              # stage/message/progress into the SAME local
│   │   │                              # status.json contract the renderer already polled
│   │   │                              # -- so main.js's handlers and CloudJobRow didn't
│   │   │                              # change when the work moved off this machine. No
│   │   │                              # local concat (the runner joins them), no calibPath
│   │   │                              # (the console attaches the camera's calibration),
│   │   │                              # no Python. Uploads hold a powerSaveBlocker.
│   │   │                              # Cancel (ADR-104, 2026-09-19) stops the LOCAL
│   │   │                              # upload first -- an AbortController tears down the
│   │   │                              # segment in flight, and the loop refuses the next
│   │   │                              # one -- then PATCHes the console, which cancels a
│   │   │                              # queued/uploading job outright and, for one already
│   │   │                              # running, flags cancel_requested so the runner
│   │   │                              # terminates the RunPod pod on its next status poll.
│   │   │                              # Until that fix Cancel told only the console and
│   │   │                              # the agent uploaded every remaining segment anyway.
│   │   │                              # A job id is recovered from job.json when `active`
│   │   │                              # is empty, so Cancel works after an app restart
│   │   ├── consoleApi.js                # ADR-084: the one place that knows the console URL
│   │   │                              # and bearer token. uploadFile() deliberately uses
│   │   │                              # node:https with an explicit Content-Length rather
│   │   │                              # than fetch(), which sends chunked
│   │   │                              # transfer-encoding for a stream body -- S3-style
│   │   │                              # presigned PUTs (R2 included) reject that
│   │   │                              # putStream() (2026-09-08, ADR-092) is that same
│   │   │                              # request with any readable body, so the Diagnostics
│   │   │                              # tab's upload benchmark measures the real transport
│   │   │                              # rather than a lookalike; uploadFile() is now a
│   │   │                              # two-line wrapper over it. Both take an optional
│   │   │                              # AbortSignal (ADR-104): a segment is hundreds of
│   │   │                              # MB, so stopping at the next segment boundary is
│   │   │                              # not stopping -- the request itself is destroyed,
│   │   │                              # and the rejection is marked `aborted` so a caller
│   │   │                              # doesn't retry it or call it a failed upload
│   │   ├── bandwidth.js                 # ADR-092 (2026-09-08): venue upstream benchmark --
│   │   │                              # synthetic bytes to a presigned R2 PUT, size ladder
│   │   │                              # (8/64/256MB) until one run is long enough to trust,
│   │   │                              # throughput measured after a 2s warmup so TLS setup
│   │   │                              # and the socket buffer aren't counted as wire speed,
│   │   │                              # then 3 samples at that size reported as a median --
│   │   │                              # the same connection measured 3.4 and 29 Mbps minutes
│   │   │                              # apart, so one sample isn't reproducible (cause
│   │   │                              # unexplained; NOT the IP family, runtime or TLS).
│   │   │                              # Reports in venue terms (minutes per 2-hour session)
│   │   ├── bandwidth.test.js            # 9 tests: the throughput maths (incl. both
│   │   │                              # fallbacks) plus a real local HTTP server proving
│   │   │                              # putStream/uploadFile still send Content-Length and
│   │   │                              # not chunked encoding -- the paired assertion for
│   │   │                              # the refactor above
│   │   ├── upload-cancel.test.js        # ADR-104: 3 tests against a real local server that
│   │   │                              # stalls mid-body -- an abort in flight rejects as a
│   │   │                              # cancellation and the server never receives the
│   │   │                              # whole segment, an already-aborted signal opens no
│   │   │                              # connection, and (the paired half) an unused signal
│   │   │                              # leaves a normal upload alone. Bounded timeouts:
│   │   │                              # without the fix these HANG rather than fail
│   │   ├── diagnostics.js               # ADR-092: the rest of the venue survey -- console
│   │   │                              # round-trip (same route the heartbeat uses), per-
│   │   │                              # camera reachability + stored stream profile against
│   │   │                              # the 30fps floor (ADR-086/087), free space where
│   │   │                              # recordings land. Returns renderer-safe summaries
│   │   │                              # only, never a camera record (ADR-088)
│   │   ├── version.js                   # ADR-090: semver compare for the update check.
│   │   │                              # "unknown" is a distinct state from "current" --
│   │   │                              # unreachable/unpublished/unparseable never report
│   │   │                              # "up to date", the one wrong answer with a cost.
│   │   ├── version.test.js              # 5 tests; asserts unparseable returns null, not 0
│   │   ├── storeFiles.js                # one-time REPAIR at startup of what older
│   │   │                              # builds left on disk: re-encrypts any secret
│   │   │                              # a pre-ADR-082 build wrote in plaintext, and
│   │   │                              # chmods files an older build created 664.
│   │   │                              # Both were real on 2026-09-07 -- auth.json
│   │   │                              # still held a plaintext Supabase refresh
│   │   │                              # token (written 43 min before the encryption
│   │   │                              # shipped; nothing migrated it), and every
│   │   │                              # store file was readable by any other local
│   │   │                              # user. Ongoing permissions are NOT this
│   │   │                              # file's job: each `new Store()` passes
│   │   │                              # configFileMode 0o600. A chmod here alone
│   │   │                              # was the first attempt and did nothing --
│   │   │                              # conf writes atomically (temp file, rename),
│   │   │                              # so the next write discarded the chmod'd
│   │   │                              # inode, seconds later for activityLog.json.
│   │   ├── storeFiles.test.js           # the paired assertion that chmod-at-startup
│   │   │                              # lacked: 0600 must SURVIVE repeated writes,
│   │   │                              # not merely be applied once. Also ties
│   │   │                              # STORE_FILES to the real `new Store({name})`
│   │   │                              # call sites, so a store added later can't be
│   │   │                              # silently skipped (the list named a
│   │   │                              # schedules.json nothing has ever created).
│   │   ├── ipc-contract.test.js         # 2026-09-07 gate: every IPC handler taking
│   │   │                              # an OBJECT from the renderer must be
│   │   │                              # classified as receiving a stored entity
│   │   │                              # (must restore secrets) or fresh input.
│   │   │                              # A new unclassified one fails the suite.
│   │   │                              # Written after ADR-088's redaction broke
│   │   │                              # every camera's status check: the renderer
│   │   │                              # handed its stripped copy back to main,
│   │   │                              # which then authenticated with no password.
│   │   │                              # Caught a 6th object-taking handler on its
│   │   │                              # first run that a manual grep had missed.
│   │   │                              # Its own first version matched object-ish
│   │   │                              # parameter NAMES, which missed a destructured
│   │   │                              # parameter -- `(_event, {cameraId, ...})`,
│   │   │                              # already present at pipeline:run -- and any
│   │   │                              # object under an unlisted name. Now inverted:
│   │   │                              # anything not recognisably a scalar must be
│   │   │                              # classified.
│   │   ├── packaged-paths.test.js       # ADR-090: static check that every
│   │   │                              # path.join(__dirname, "..", X) at startup targets
│   │   │                              # a directory build.files actually ships, or sits
│   │   │                              # behind an isDev guard. Written after a packaged
│   │   │                              # build launched with NO WINDOW: an unguarded
│   │   │                              # app.dock.setIcon() pointed at build/icon.png,
│   │   │                              # which isn't packaged, and threw before
│   │   │                              # createWindow(). CI was green.
│   │   ├── binaries.js                  # ADR-084: resolves the bundled ffmpeg/ffprobe
│   │   │                              # (ffmpeg-static/ffprobe-static, asarUnpack'd).
│   │   │                              # These were bare "ffmpeg"/"ffprobe" off PATH,
│   │   │                              # which works from a shell and breaks in a
│   │   │                              # packaged .app: macOS gives a Finder-launched
│   │   │                              # GUI app a minimal PATH with no /opt/homebrew/bin
│   │   ├── capture.js                   # start/stop recording (triggered only from
│   │   │                              # the cloud console since 2026-09-05's ADR-080 --
│   │   │                              # startRecording/stopRecording themselves are
│   │   │                              # unchanged, cloud.js's runCommand calls them
│   │   │                              # now instead of a local renderer button) --
│   │   │                              # spawns
│   │   │                              # ffmpeg per TECH_SPEC §1.2's spec (RTSP pull,
│   │   │                              # -c copy, 10-min segments, wallclock
│   │   │                              # timestamps), .mkv not .mp4 (a real bug: the
│   │   │                              # spec's own .mp4 example silently fails on
│   │   │                              # pcm_alaw audio, which real cameras stream);
│   │   │                              # clean SIGINT stop only (ADR-031), incl. on
│   │   │                              # app quit; also (PIC-68) listRecordings,
│   │   │                              # scanning its own RECORDINGS_ROOT layout for
│   │   │                              # pipeline.js to list and send to the cloud;
│   │   │                              # also (2026-09-03) grabSnapshot -- one still
│   │   │                              # frame from the live stream for
│   │   │                              # calibration.js (`-frames:v 1` + a 10s
│   │   │                              # connect timeout; SIGKILL-safe, unlike
│   │   │                              # stopRecording, since there's no in-
│   │   │                              # progress container to corrupt); also
│   │   │                              # probeDuration/grabFrameFromFile, the
│   │   │                              # same for a "sample clip" camera (a
│   │   │                              # frame seeked out of its uploaded file
│   │   │                              # instead of a live pull); and
│   │   │                              # discardAllSnapshots, called from
│   │   │                              # main.js's before-quit so a snapshot
│   │   │                              # left over from a modal closed
│   │   │                              # mid-flow doesn't linger in /tmp
│   │   │                              # indefinitely -- real gap found the
│   │   │                              # same day, where one such leftover
│   │   │                              # was a live, private frame
│   │   ├── capture-profile.test.js      # ADR-105: runs measureStreamProfile end to end
│   │   │                              # against a real ffprobe on a clip ffmpeg
│   │   │                              # generates from a synthetic pattern (no real
│   │   │                              # hardware -- the rule is about cameras, not
│   │   │                              # about never executing the function). Exists
│   │   │                              # because capture.test.js's 9 passing tests of
│   │   │                              # the pure estimator said the frame-rate work
│   │   │                              # was fine while the wrapper around it could
│   │   │                              # not run at all: PIC-150 deleted a variable
│   │   │                              # the bitrate line still used, and the
│   │   │                              # ReferenceError killed the packaged app on
│   │   │                              # launch. Shipped in 1.5.0
│   │   ├── crashReport.js               # ADR-106 (2026-09-20): every way the app can go
│   │   │                              # away, written down before it goes -- Log tab,
│   │   │                              # crash.log in userData, and stderr. Separates
│   │   │                              # uncaughtException / unhandledRejection /
│   │   │                              # render-process-gone / child-process-gone /
│   │   │                              # a clean quit, which all look identical from
│   │   │                              # outside ("the window vanished") and lead to
│   │   │                              # different investigations. Additive to
│   │   │                              # Electron's own error dialog, never replacing
│   │   │                              # it; the unhandledRejection listener DOES
│   │   │                              # change behaviour (Node 22 otherwise throws),
│   │   │                              # knowingly. Cannot cover a native crash in
│   │   │                              # the main process -- nothing recorded at all
│   │   │                              # is itself the signal to check macOS's
│   │   │                              # DiagnosticReports
│   │   ├── crashReport.test.js          # 7 tests that RUN installCrashReporting
│   │   │                              # against a stand-in process/app and a real
│   │   │                              # temp dir, then fire each event -- ADR-105's
│   │   │                              # lesson applied to the module written
│   │   │                              # because of it, rather than testing only the
│   │   │                              # wording helper beside it
│   │   ├── pipeline.js                 # 2026-09-20 (ADR-117): a job alive in the cloud is
│   │   │                              # now FOLLOWED however the app got here. status.json is
│   │   │                              # advanced only by pollUntilDone, which was started from
│   │   │                              # two places (upload finished, Cancel clicked) and never
│   │   │                              # at launch -- close the app after sending a job and the
│   │   │                              # row froze; for a cancel, at "Stopping…" with no Cancel
│   │   │                              # or Retry button. pipelineStatusForRecording (the
│   │   │                              # renderer's 2s read) now resumes following a non-
│   │   │                              # terminal row nothing is following. NOT "upload" (the
│   │   │                              # transfer died with the process). A 404 ends the loop
│   │   │                              # (else a cloud call every 5s forever for a job that is
│   │   │                              # gone); a 5xx / dropped connection does not.
│   │   │                              # pipeline-resume.test.js: 9 tests, real pipeline.js +
│   │   │                              # real HTTP server, each break checked
│   │   ├── cloud.js                    # 2026-09-20 (ADR-115): EVERY heartbeat now goes
│   │   │                              # through one single-flight runner, and adding /
│   │   │                              # removing / renaming a camera requests one NOW
│   │   │                              # (debounced 400ms, queued if one is mid-flight)
│   │   │                              # instead of waiting for the timer -- the console
│   │   │                              # only learns a camera is gone from a heartbeat.
│   │   │                              # Wired via cameras/store.js's onCamerasChanged
│   │   │                              # registry, NOT from saveCameras (setCameraProfile
│   │   │                              # saves inside every heartbeat: a hook there loops).
│   │   │                              # camera-sync.test.js: 10 tests, real store + real
│   │   │                              # cloud.js + real HTTP server, mutation-checked
│   │   │                              # 2026-09-03: first outbound connectivity
│   │   │                              # to pic-vision-cloud-console (ADR-071) --
│   │   │                              # registerAgent (2026-09-05, ADR-079 --
│   │   │                              # takes the signed-in operator's own
│   │   │                              # access token, exchanges it for a
│   │   │                              # long-lived API token, electron-store;
│   │   │                              # replaced the original pairAgent/
│   │   │                              # pairing-code exchange the same day) +
│   │   │                              # a 30s heartbeat loop reporting online
│   │   │                              # status.
│   │   │                              # Same day: also reports the real camera
│   │   │                              # list -- cameraStatuses() runs
│   │   │                              # cameras/store.js's testConnection
│   │   │                              # against every configured camera in
│   │   │                              # parallel each tick (the same check
│   │   │                              # CamerasPage.jsx's own renderer-only
│   │   │                              # status check already does, just now
│   │   │                              # also from the main process on a
│   │   │                              # schedule). Sends label/connectionType/
│   │   │                              # manufacturer/model/status plus
│   │   │                              # (2026-09-03) firmwareVersion/
│   │   │                              # serialNumber/addedAt (identity, already
│   │   │                              # non-sensitive) and isRecording
│   │   │                              # (capture.js)/isCalibrated (derived
│   │   │                              # boolean from calibPath)/recordingCount/
│   │   │                              # lastRecordingAt (from listRecordings) --
│   │   │                              # never hostname/port/username/password/
│   │   │                              # streamUri, nor the raw calibPath/
│   │   │                              # sampleClipPath (local filesystem paths).
│   │   │                              # Court/reel data still doesn't cross this.
│   │   ├── deadline.js                  # ADR-119 (2026-09-21): withDeadline(), a time
│   │   │                              # limit for a promise with none of its own, so one
│   │   │                              # stuck step can't freeze the command queue or heartbeat.
│   │   ├── commandChannel.js            # ADR-100 (2026-09-09): Supabase Realtime
│   │   │                              # subscription on agent_commands, so a console
│   │   │                              # command lands in ~640ms instead of waiting up
│   │   │                              # to 30s for the heartbeat (measured: 28.7s and
│   │   │                              # 31.4s before). A DOORBELL, not the payload --
│   │   │                              # the agent still fetches commands over its own
│   │   │                              # authenticated route. The 30s poll is unchanged
│   │   │                              # and remains the floor: a signed-out machine
│   │   │                              # can't authenticate a subscription and must
│   │   │                              # still obey commands
│   │   ├── commandChannel.test.js       # 5 tests over the guards -- unregistered,
│   │   │                              # signed out, refresh failure -- i.e. every case
│   │   │                              # that must fall back to polling, not break
│   │   ├── auth.test.js                # ADR-094 (2026-09-09): 6 tests over
│   │   │                              # registrationState()'s four answers -- the
│   │   │                              # mismatch that was reported, and the same-account
│   │   │                              # case the original condition existed to protect
│   │   ├── auth.js                     # 2026-09-05: account sign-in (Supabase Auth
│   │   │                              # REST, same project as the console) --
│   │   │                              # signIn/signOut/getSession/getBrand, plus
│   │   │                              # registerDevice(), which calls cloud.js's
│   │   │                              # registerAgent() right after a successful
│   │   │                              # sign-in (ADR-079) -- there is no separate
│   │   │                              # pairing-code step anymore; signing in IS
│   │   │                              # what connects this device to the console.
│   │   │                              # ADR-094 (2026-09-09) added registrationState():
│   │   │                              # the connection records WHICH account registered
│   │   │                              # this device, so signing in as a different one is
│   │   │                              # noticed instead of silently keeping the old
│   │   │                              # brand's agent id and token. A mismatch is never
│   │   │                              # resolved automatically -- moving a machine takes
│   │   │                              # its cameras to another venue, so a person decides
│   │   │                              # (src/components/AccountMismatchDialog.jsx).
│   │   ├── secureField.js              # 2026-09-05 (ADR-082, PIC-79): OS-vault
│   │   │                              # encryption (Electron safeStorage) for
│   │   │                              # individual secret strings before they
│   │   │                              # reach electron-store's plaintext JSON --
│   │   │                              # camera password/streamUri, the Supabase
│   │   │                              # session, cloud.js's agent apiToken. Falls
│   │   │                              # back to plaintext if no OS vault is
│   │   │                              # available, rather than throwing.
│   │   ├── cameras/ssdp.js              # ADR-098 (2026-09-09): SSDP/UPnP identity for
│   │   │                              # found cameras -- friendlyName/model/serial/
│   │   │                              # deviceType, pre-auth. Exists alongside ONVIF
│   │   │                              # discovery because the two real cameras here
│   │   │                              # answer OPPOSITE protocols (Synology: SSDP only,
│   │   │                              # Tapo: ONVIF only). Descriptions fetched only for
│   │   │                              # hosts the scan already found, and only from the
│   │   │                              # host that answered -- the LOCATION arrives in an
│   │   │                              # unauthenticated UDP packet
│   │   └── cameras/
│   │       ├── discovery.js             # ONVIF WS-Discovery probe (`onvif` pkg);
│   │       │                              # filters by the responder's own declared
│   │       │                              # <wsd:Types> -- the library itself doesn't
│   │       │                              # (real false positives found+fixed 2026-09-01)
│   │       ├── networkSweep.js            # RTSP-port (554) subnet sweep + a real
│   │       │                              # RTSP OPTIONS handshake to confirm the
│   │       │                              # protocol, not just that the port is
│   │       │                              # open -- finds cameras that don't answer
│   │       │                              # WS-Discovery at all (a real one didn't)
│   │       ├── vendorLookup.js             # MAC (via ARP) -> manufacturer (IEEE OUI
│   │       │                              # registry, `oui-data` dep, no network
│   │       │                              # calls); generic, not vendor-curated
│   │       ├── networkPresence.js          # ADR-103 (2026-09-19): WHY a scan found
│   │       │                              # nothing -- "this network hides its
│   │       │                              # devices" vs. "no cameras here", which
│   │       │                              # need opposite responses and used to
│   │       │                              # render as one dead end. Three signals,
│   │       │                              # none of them a probe of anyone's
│   │       │                              # device: the OS's own ARP table (the
│   │       │                              # load-bearing one -- under client
│   │       │                              # isolation only the gateway resolves),
│   │       │                              # SSDP M-SEARCH responder count (already
│   │       │                              # collected every scan), and a passive
│   │       │                              # mDNS listen (supporting only; measured
│   │       │                              # silent for 3s on a live 11-device LAN)
│   │       ├── networkPresence.test.js     # the four situations the verdict
│   │       │                              # separates, pure -- no sockets, no ARP
│   │       ├── rtspProbe.js                # confirms a real RTSP stream (DESCRIBE +
│   │       │                              # Digest auth, no ffmpeg dep) -- the
│   │       │                              # fallback for cameras whose ONVIF doesn't
│   │       │                              # work at all but a stream exists anyway
│   │       ├── probeResult.js              # turns a failed connection check into a
│   │       │                              # state chosen by WHAT THE OPERATOR SHOULD
│   │       │                              # DO (auth / service / missing / offline),
│   │       │                              # not by what broke. Written 2026-09-07,
│   │       │                              # when every failure collapsed into "Not
│   │       │                              # answering" -- including a camera
│   │       │                              # answering 401, where the fix is a
│   │       │                              # password, not a cable. Takes the
│   │       │                              # camera's connectionType: "service" is
│   │       │                              # meaningless for an RTSP-direct camera,
│   │       │                              # which has no ONVIF service and is probed
│   │       │                              # on its stream port. Raw error text goes
│   │       │                              # to `detail` for the Log tab, never the
│   │       │                              # badge (PIC-93). No Electron imports.
│   │       ├── probeResult.test.js         # pinned against error strings this app
│   │       │                              # has actually produced, copied from its
│   │       │                              # own log, not invented ones
│   │       ├── frameRate.js                # ADR-087: the 30fps gate (15fps halved
│   │       │                              # recall). No Electron imports either
│   │       ├── frameRate.test.js
│   │       ├── redaction.test.js           # what the renderer may see (PIC-97), and
│   │       │                              # the round trip back: publicCamera()
│   │       │                              # strips, mergeStoredSecrets() restores,
│   │       │                              # and the result must still authenticate.
│   │       │                              # The second half is the assertion whose
│   │       │                              # absence let ADR-088 ship broken
│   │       └── store.js                  # persisted camera list + connect/test,
│   │                                       # incl. an optional ONVIF path override
│   │                                       # and addCameraViaRtsp (the RTSP fallback),
│   │                                       # and setCalibPath -- a per-camera
│   │                                       # calib.json path, set either by
│   │                                       # calibration.js's live snapshot-and-click
│   │                                       # flow or the pickCalibFile import fallback,
│   │                                       # not computed here itself; also
│   │                                       # (2026-09-03) addCameraFromSampleClip --
│   │                                       # a "sample clip" camera (an uploaded
│   │                                       # video file, connectionType
│   │                                       # "sampleClip", no hostname/credentials)
│   │                                       # for exercising calibration/the cloud
│   │                                       # pipeline without a real camera
│   │                                       # (electron-store; passwords and stream
│   │                                       # URIs encrypted at rest since ADR-082,
│   │                                       # and withStoredSecrets()/publicCamera()
│   │                                       # are the boundary the renderer sees --
│   │                                       # the older "plaintext, see README" note
│   │                                       # here was left behind by that change)
│   ├── .npmrc                            # ADR-090: tag-version-prefix=desktop-v, so
│   │                                       # `npm version` tags what the release
│   │                                       # workflow triggers on. Without it the tag
│   │                                       # is v1.2.0, the workflow never fires, and
│   │                                       # the version is bumped and committed anyway
│   │                                       # -- the next attempt starts from a number
│   │                                       # that looks already-released.
│   ├── build/
│   │   ├── afterPack.cjs                 # ADR-090: deletes ffprobe-static binaries for
│   │   │                                   # platforms this build can't run on.
│   │   │                                   # ffprobe-static ships all six (336 MB) where
│   │   │                                   # one is used; that was over half a 487 MB
│   │   │                                   # DMG. afterPack, NOT beforePack -- beforePack
│   │   │                                   # would delete from the real node_modules and
│   │   │                                   # leave a local build broken until the next
│   │   │                                   # npm install. .cjs because package.json is
│   │   │                                   # "type": "module" (cost one failed build).
│   │   │                                   # Fails the build if the target platform's
│   │   │                                   # binary is missing: shipping without it
│   │   │                                   # breaks recording and ADR-087's frame-rate
│   │   │                                   # gate at a venue, silently.
│   │   ├── icon.svg                      # 2026-11-16: the icon's source (Clubhouse greens:
│   │   │                                 # deep green tile, cream disc, green ball; edit the
│   │   │                                 # colors here, then re-render icon.png from it).
│   │   └── icon.png                      # 2026-09-05: app icon (1024x1024); 2026-11-16 re-rendered
│   │                                       # from icon.svg: rounded tile with a transparent margin.
│   │                                       # electron-builder's own default
│   │                                       # convention (package.json's
│   │                                       # build.icon points here explicitly)
│   │                                       # -- generates .icns/.ico for
│   │                                       # packaged mac/win builds from this
│   │                                       # one source. Also passed directly
│   │                                       # to main.js's BrowserWindow and to
│   │                                       # app.dock.setIcon on macOS -- but BOTH
│   │                                       # are isDev-guarded now (ADR-090). build/
│   │                                       # is not in build.files, so this path does
│   │                                       # not exist inside a packaged app; the
│   │                                       # unguarded dock call threw before
│   │                                       # createWindow() and shipped a build that
│   │                                       # launched with no window at all. Guarded
│   │                                       # by electron/packaged-paths.test.js.
│   ├── scripts/
│   │   └── benchmark-decode.sh            # real N-camera decode/proxy-encode
│   │                                       # capacity test for target hardware
│   │                                       # (N100 etc.) -- checks real Intel
│   │                                       # GPU PCI vendor ID, refuses to run
│   │                                       # on non-Intel/no-iGPU machines
│   ├── eslint.config.js              # ADR-108 (2026-09-20): `no-undef` as a TEST, run as
│   │                              # the first step of `npm test`. Two releases in
│   │                              # three days shipped a crash that was a reference
│   │                              # to a variable that did not exist (1.5.0 `span`,
│   │                              # 1.5.3 `cancelling`) -- a bundler resolves a free
│   │                              # identifier to "some global" and says nothing, and
│   │                              # the suite only fails on code it executes.
│   │                              # Deliberately one error rule + no-unused-vars as a
│   │                              # warning: a gate that floods trains people to
│   │                              # ignore it, and this one has to be believed
│   └── src/                          # React (Vite) renderer
│       ├── App.jsx                      # TitleBar + Sidebar + page switch
│       ├── ErrorBoundary.jsx             # ADR-107 (2026-09-20): the app's last line of
│       │                                  # defence. Without it a React error unmounts
│       │                                  # the whole root, and since the window is
│       │                                  # transparent (frame:false/transparent:true,
│       │                                  # so App.jsx can draw its own rounded
│       │                                  # corners) an unmounted tree is an INVISIBLE
│       │                                  # window, not a blank one -- reported, twice,
│       │                                  # as the app "just disappearing" while its
│       │                                  # process stayed alive. Its opaque background
│       │                                  # is load-bearing, not styling
│       ├── main.jsx                       # renderer entry: installs the window.onerror
│       │                                  # / unhandledrejection reporters BEFORE the
│       │                                  # first render, then mounts App inside the
│       │                                  # boundary above
│       ├── lib/rendererErrors.js          # ADR-107: formats a renderer failure into the
│       │                                  # two strings main stores, and wires the two
│       │                                  # failures a boundary never sees (a throw in
│       │                                  # an event handler or timer, and an uncaught
│       │                                  # promise). Pure + injected DOM target, so
│       │                                  # `node --test` runs it with no jsdom
│       ├── lib/rendererErrors.test.js     # 5 tests: real addEventListener dispatch,
│       │                                  # React's component stack kept alongside the
│       │                                  # JS stack, non-Error throws, and a reporter
│       │                                  # that throws not becoming the failure
│       ├── lib/errorBoundary.test.js      # 3 tests that RENDER the crash screen --
│       │                                  # bundled with node_modules' own esbuild and
│       │                                  # run through react-dom/server (no jsdom, no
│       │                                  # new dep) -- incl. that it paints an opaque
│       │                                  # background, without which it would be as
│       │                                  # invisible as the crash it replaces
│       ├── lib/heartbeatStatus.js         # PIC-92 (2026-09-20): turns cloud:status
│       │                                  # into the words the Cloud page prints --
│       │                                  # "Connected" ONLY when a heartbeat most
│       │                                  # recently succeeded, "Connecting…" before
│       │                                  # the first one, "Connection lost" plus how
│       │                                  # long it's been otherwise. Returns finished
│       │                                  # strings, not a code the JSX re-maps, so
│       │                                  # there's one copy of the decision
│       ├── lib/heartbeatStatus.test.js    # 9 tests: the three states, never-checked-in
│       │                                  # vs. was-working-and-broke, coarse relative
│       │                                  # times, and a clock behind the console's
│       ├── lib/connectionStatus.test.js   # 5 tests that RENDER the status line, same
│       │                                  # esbuild + react-dom/server harness as
│       │                                  # errorBoundary.test.js -- covers the markup
│       │                                  # (icon actually present, no unmapped tone),
│       │                                  # which no test of the helper alone would
│       ├── index.css                     # "Nocturne" design tokens, ported from
│       │                                  # the handoff bundle's styles.css
│       ├── components/                    # TitleBar, Sidebar, CameraCard,
│       │                                    # ConnectionStatus (PIC-92 -- its own
│       │                                    # component only so a test can render it;
│       │                                    # CloudPage can't be, its connection
│       │                                    # arrives through an effect). (WeekGrid/
│       │                                    # DayActivityStrip moved to the cloud
│       │                                    # console 2026-09-04, see below -- Schedule
│       │                                    # no longer lives here at all)
│       ├── pages/                          # CamerasPage (real -- ManualAddDialog's
│       │                                    # "Add" dropdown, 2026-09-03, offers "a
│       │                                    # live camera" or "a sample clip" --
│       │                                    # the latter uploads a local video file
│       │                                    # via cameraAPI.addSampleClip instead of
│       │                                    # connecting to anything), CameraDetailPage
│       │                                    # (real -- RecordingControl is read-only
│       │                                    # since 2026-09-05 (ADR-080): still polls
│       │                                    # captureAPI.status and shows elapsed
│       │                                    # time/save path, but Start/Stop only
│       │                                    # exist on the cloud console now (ADR-077's
│       │                                    # command channel); plus, PIC-68, a "Cloud
│       │                                    # pipeline" panel -- CalibrationControl
│       │                                    # (2026-09-05: the click-14-points modal
│       │                                    # moved to the console too, ADR-080 -- this
│       │                                    # keeps only the "Import file…" fallback,
│       │                                    # system.js's pickCalibFile) + a "Send to
│       │                                    # cloud" row per past recording, polling
│       │                                    # pipeline.js's job status). Schedule
│       │                                    # (ScheduleOverviewPage/ScheduleEditorPage)
│       │                                    # migrated to the cloud console entirely
│       │                                    # 2026-09-04 (ADR-071/PIC-73) -- removed
│       │                                    # from here, not kept in both places.
│       │                                    # AccountMismatchDialog (2026-09-09,
│       │                                    # ADR-094) blocks the app when this
│       │                                    # machine is registered to one venue
│       │                                    # and someone signs in from another --
│       │                                    # move it, or sign out; no "later",
│       │                                    # since it's reporting to the wrong
│       │                                    # venue every 30s meanwhile.
│       │                                    # LogPage (2026-09-05, real -- replaced
│       │                                    # the mock "Alerts" page; polls
│       │                                    # logAPI.list() for activityLog.js's
│       │                                    # real event history, "Clear log"
│       │                                    # button), DiagnosticsPage (2026-09-08,
│       │                                    # ADR-092 -- the venue-survey tab: upload
│       │                                    # benchmark (electron/bandwidth.js, started
│       │                                    # then polled like a cloud job), console
│       │                                    # reachability, per-camera fps/bitrate,
│       │                                    # disk headroom; every row answers in the
│       │                                    # failure's own terms, e.g. "a 2-hour
│       │                                    # session would take 40 minutes to
│       │                                    # upload"), SettingsPage (2026-09-05,
│       │                                    # real -- renamed "Scan settings";
│       │                                    # scanSettingsAPI-backed real extra
│       │                                    # RTSP-sweep ranges + per-address
│       │                                    # timeout, replacing the mock
│       │                                    # protocol-checkbox/scan-cadence
│       │                                    # panels that had no real capability
│       │                                    # behind them. Credentials removed
│       │                                    # entirely the same day, not
│       │                                    # necessary on desktop), CloudPage
│       │                                    # (2026-09-03,
│       │                                    # real -- shows connection status +
│       │                                    # cloudAPI.register retry (ADR-079,
│       │                                    # 2026-09-05 -- registration itself
│       │                                    # now happens automatically right
│       │                                    # after sign-in, this page just
│       │                                    # reports the result), "Connected
│       │                                    # as <brand>" status, Disconnect,
│       │                                    # account email + Sign out),
│       │                                    # SignInPage (2026-09-05, real --
│       │                                    # gates App.jsx's whole render;
│       │                                    # mirrors pic-vision-cloud-console's
│       │                                    # own sign-in page's layout/copy)
│       └── lib/cameraView.js                # real-camera -> mockup card/detail
│                                            # view-model (STATE_META, buildCards).
│                                            # data/mockData.js and components/
│                                            # PreviewBanner.jsx both deleted
│                                            # 2026-09-05 -- Alerts/Credentials/
│                                            # Settings, the last mock-data
│                                            # consumers, are all gone or real
│                                            # now; nothing left imports either
│
├── pic-vision-cloud-console/     # ADR-071's "cloud web app" side, first real code
│   │                              # 2026-09-03 -- its OWN separate git repo (github.com/
│   │                              # tonychu805/pic-vision-cloud-console), just nested
│   │                              # here, not a submodule/subtree; `git status` at the
│   │                              # pic-vision root never sees its changes. Bootstrapped
│   │                              # via v0.app (Next.js App Router, Supabase for DB+
│   │                              # auth, hosted on Netlify not Vercel -- matches
│   │                              # picvisionai.com). public/claude-design.html is the
│   │                              # original static design mockup. It WAS the site --
│   │                              # an iframe at "/" -- until 2026-09-20, when the
│   │                              # root became a redirect to the real console
│   │                              # (/overview signed in, /sign-in signed out, the
│   │                              # same split (app)/layout.tsx already applies).
│   │                              # Visitors were being shown a picture of the
│   │                              # product instead of the product. Still served as a
│   │                              # static file at /claude-design.html for reference,
│   │                              # not deleted -- but every one of its screens
│   │                              # (Overview/Cameras/Courts/Reels/Members/Team/
│   │                              # Settings + sign-in) is now ALSO ported to a real
│   │                              # page below, pixel-matched against a live
│   │                              # screenshot of that mockup (Playwright, since no
│   │                              # browser-automation MCP tool was available). Only
│   │                              # Overview (agents/heartbeat data) and sign-in
│   │                              # (Supabase Auth) are wired to real data; Cameras/
│   │                              # Courts/Reels/Members/Team/most of Settings show
│   │                              # the mockup's own sample data verbatim
│   │                              # (lib/mockData.ts) -- operator's own scope call,
│   │                              # not something to assume is real without checking.
│   ├── app/
│   │   ├── globals.css                 # the "Nocturne" design system (same tokens
│   │   │                              # as desktop/src/index.css, confirmed
│   │   │                              # byte-identical to the mockup's own computed
│   │   │                              # styles) ported in as a `.nocturne`-scoped
│   │   │                              # addition -- doesn't touch the pre-existing
│   │   │                              # light --background/--foreground the "/"
│   │   │                              # mockup wrapper still uses
│   │   ├── sign-in/page.tsx            # Supabase Auth email/password, rebuilt to
│   │   │                              # match the mockup's split-screen design;
│   │   │                              # creates a venues row on first sign-in (1:1
│   │   │                              # owner:venue for now)
│   │   ├── (app)/                      # route group sharing one auth-gated shell
│   │   │   ├── layout.tsx                 # redirects to /sign-in if signed out;
│   │   │   │                             # fetches venue+agents once, passes to
│   │   │   │                             # AppShell (components/app/)
│   │   │   ├── overview/                  # REAL data: page.tsx (server fetch) +
│   │   │   │                             # overview-client.tsx (client, 10s poll) --
│   │   │   │                             # only shows stats with real data behind
│   │   │   │                             # them (agents online, cameras reporting
│   │   │   │                             # summed from heartbeat camera_count); the
│   │   │   │                             # mockup's "Reels delivered"/"Jobs in
│   │   │   │                             # flight" cards are left out rather than
│   │   │   │                             # faked
│   │   │   ├── cameras/                   # REAL as of 2026-09-03 (was mock) --
│   │   │   │                             # page.tsx (server fetch) + cameras-
│   │   │   │                             # client.tsx (10s poll), same split as
│   │   │   │                             # overview/. Table: label/status/
│   │   │   │                             # connection type/model/last synced.
│   │   │   │                             # Clicking a row opens a right-side
│   │   │   │                             # detail sheet (CameraDetailSheet,
│   │   │   │                             # matches public/claude-design.html's
│   │   │   │                             # "CAMERA DETAIL" panel layout) adding
│   │   │   │                             # serial number/firmware/calibration
│   │   │   │                             # state/recording state/recording
│   │   │   │                             # session count+last-started/paired
│   │   │   │                             # date -- all real `cameras` columns
│   │   │   │                             # as of this date, sourced from
│   │   │   │                             # cameras/store.js + capture.js via
│   │   │   │                             # cloud.js's heartbeat. Still no
│   │   │   │                             # Buffer/Queued/pipeline-stage -- none
│   │   │   │                             # of those correspond to any real
│   │   │   │                             # per-camera state yet, dropped rather
│   │   │   │                             # than faked. A Calibration column
│   │   │   │                             # too (2026-09-04) -- see below, Courts
│   │   │   │                             # was merged in here, not kept separate.
│   │   │   │                             # Detail sheet also gets a Start/Stop
│   │   │   │                             # recording button (ADR-077, 2026-09-05,
│   │   │   │                             # disabled for sampleClip cameras) --
│   │   │   │                             # posts to api/commands/route.ts, waits
│   │   │   │                             # for is_recording to flip on the next
│   │   │   │                             # heartbeat sync like every other field
│   │   │   │                             # here, no faster poll invented for it.
│   │   │   │                             # Plus (same file) a Calibrate/Recalibrate
│   │   │   │                             # button (ADR-080, same day) opening
│   │   │   │                             # CalibrationModal -- a direct port of the
│   │   │   │                             # desktop app's own click-14-points modal,
│   │   │   │                             # driven by grab_calibration_snapshot/
│   │   │   │                             # apply_calibration commands instead of
│   │   │   │                             # IPC; polls agent_commands directly (RLS-
│   │   │   │                             # readable by the browser client already)
│   │   │   │                             # rather than a dedicated status endpoint
│   │   │   │   ├── schedule/[cameraId]/week-calendar.tsx  # ADR-095 (2026-09-09):
│   │   │   │                             # dated drag-to-book week grid, restoring
│   │   │   │                             # the interaction desktop's WeekGrid.jsx had
│   │   │   │                             # and the 2026-09-04 migration dropped. Dated,
│   │   │   │                             # not recurring -- a column is Wed the 9th.
│   │   │   │                             # Blocks positioned from real ms offsets
│   │   │   │                             # against each day's own local midnight (DST-
│   │   │   │                             # safe); overlapping bookings refused
│   │   ├── schedule/, schedule/[cameraId]/  # REAL as of 2026-09-04
│   │   │   │                             # (ADR-071/PIC-73 -- migrated wholesale
│   │   │   │                             # from desktop/, not rebuilt from
│   │   │   │                             # scratch). Overview lists every camera's
│   │   │   │                             # booked-session count + DayActivityStrip
│   │   │   │                             # (components/app/), links to the per-
│   │   │   │                             # camera editor (WeekGrid -- drag to book,
│   │   │   │                             # click a booked session to remove it).
│   │   │   │                             # lib/schedule.ts's createSession mirrors
│   │   │   │                             # desktop's old schedule.js subtractRange
│   │   │   │                             # exactly (overlap-safe: booking a new
│   │   │   │                             # range trims/splits any existing session
│   │   │   │                             # it overlaps). Runs client-side straight
│   │   │   │                             # against Supabase (schedule_sessions
│   │   │   │                             # table, RLS scoped to the venue owner --
│   │   │   │                             # select+insert+delete, unlike reels/
│   │   │   │                             # cameras' select-only policies, since this
│   │   │   │                             # is edited directly in the browser, not
│   │   │   │                             # agent-reported). Data/UI migration only --
│   │   │   │                             # not wired to actually trigger local
│   │   │   │                             # recording (PIC-72, needs the cloud->agent
│   │   │   │                             # command channel ADR-073 flagged as not
│   │   │   │                             # yet built)
│   │   │   ├── reels/                      # REAL as of 2026-09-04 (ADR-074, was
│   │   │   │                             # mock) -- queries the real `reels`
│   │   │   │                             # table (agent_id -> agents.venue_id,
│   │   │   │                             # same scoping as every other agent-
│   │   │   │                             # owned table). ADR-076 (same day):
│   │   │   │                             # rows are grouped by share_id into
│   │   │   │                             # one card per SESSION (a session can
│   │   │   │                             # have a "full" row and a "burst" row
│   │   │   │                             # now, both showing their own stats
│   │   │   │                             # on the card), one "Open reel page"
│   │   │   │                             # link per card
│   │   │   │                             # (share.picvisionai.com/r/[share_id],
│   │   │   │                             # not /api/reels/[id]/video directly --
│   │   │   │                             # see reel-page/ below, that's the
│   │   │   │                             # actual venue-goer-facing artifact).
│   │   │   │                             # No status filter (a reel row only
│   │   │   │                             # exists once its job
│   │   │   │                             # already finished, no partial state
│   │   │   │                             # to filter on) and no thumbnail (no
│   │   │   │                             # frame capture exists anywhere in
│   │   │   │                             # the pipeline) -- dropped rather than
│   │   │   │                             # faked, same as Courts/Cameras above.
│   │   │   │                             # Courts itself (real as of 09-04
│   │   │   │                             # morning, then merged into Cameras
│   │   │   │                             # that afternoon -- one camera is one
│   │   │   │                             # court in this system, a separate
│   │   │   │                             # page was redundant) no longer exists
│   │   │   ├── members/, team/             # still mock data (lib/mockData.ts),
│   │   │   │                             # disabled action buttons with a title
│   │   │   │                             # tooltip explaining why (same
│   │   │   │                             # PreviewBanner-style honesty
│   │   │   │                             # convention as desktop/'s mock pages)
│   │   │   └── settings/page.tsx          # mostly mock form fields, EXCEPT brand
│   │   │                                 # name/timezone (PATCH /api/brand) --
│   │   │                                 # the "Pairing code" tab that used to
│   │   │                                 # live under Desktop utility here is
│   │   │                                 # gone (ADR-079, 2026-09-05): a device
│   │   │                                 # registers itself automatically on
│   │   │                                 # sign-in now, nothing left to generate
│   │   │                                 # settings/booking-calendar.tsx (PIC-191,
│   │   │                                 # 2026-10-04): "Booking calendar" section --
│   │   │                                 # Sign in with Google, pick the calendar a
│   │   │                                 # booking system (TinyBook) writes to, map
│   │   │                                 # court labels -> cameras, turn on
│   │   └── api/agents/
│   │       ├── register/route.ts       # ADR-079 (2026-09-05) -- Bearer-token
│   │       │                          # authenticated, but the token is a raw
│   │       │                          # Supabase session access token (the
│   │       │                          # signed-in operator's own), not an
│   │       │                          # agent apiToken; find-or-creates this
│   │       │                          # device's own agents row (by deviceId)
│   │       │                          # under that account's brand and returns
│   │       │                          # a long-lived API token (hash stored
│   │       │                          # only). Replaced pairing-code/route.ts
│   │       │                          # + pair/route.ts, both deleted.
│   │       ├── heartbeat/route.ts        # Bearer-token authenticated -- updates
│   │       │                            # status/camera_count/last_seen_at; as of
│   │       │                            # 2026-09-03 also upserts a `cameras` array
│   │       │                            # if the desktop agent sent one (label/
│   │       │                            # connectionType/manufacturer/model/status/
│   │       │                            # firmwareVersion/serialNumber/addedAt/
│   │       │                            # isRecording/isCalibrated/recordingCount/
│   │       │                            # lastRecordingAt -- hostname/port/
│   │       │                            # username/password/streamUri never leave
│   │       │                            # the agent) into public.cameras, then
│   │       │                            # deletes whatever's NOT in that payload
│   │       │                            # anymore (handles a removed camera, or
│   │       │                            # the whole list going empty)
│   │       ├── bandwidth-test/route.ts    # ADR-092 (2026-09-08): POST mints a presigned
│   │       │                              # PUT to a throwaway bwtest/<agent_id>/ key so
│   │       │                              # the desktop's Diagnostics tab can measure a
│   │       │                              # venue's real upstream against R2 (the agent
│   │       │                              # holds no R2 credentials, ADR-084); DELETE
│   │       │                              # removes it, prefix-scoped to that agent.
│   │       │                              # POST also sweeps that agent's own test objects
│   │       │                              # older than 20 min -- the agent's cleanup DELETE
│   │       │                              # is best-effort (the console can be unreachable
│   │       │                              # exactly when a test ends), and a stray object
│   │       │                              # from that case was found on day one
│   │       └── reels/route.ts             # ADR-074, extended ADR-076, 2026-09-04.
│   │                                    # Bearer-token authenticated, same pattern
│   │                                    # as heartbeat -- cloud_pipeline/
│   │                                    # run_desktop_job.py's (retired) _report_reels()
│   │                                    # posts here once PER REEL after a cloud
│   │                                    # job finishes (1 or 2 calls, not polled).
│   │                                    # Inserts one `reels` row (agent_id from
│   │                                    # the token, camera_id/cameraLabel/
│   │                                    # sessionId/bucket/rankedKey/duration/
│   │                                    # rallyCount from the body -- ranked only,
│   │                                    # no chronologicalKey field). kind
│   │                                    # ('full'/'burst') and shareId now also
│   │                                    # accepted -- shareId falls back to this
│   │                                    # reel's own id (resolved server-side, not
│   │                                    # left to a Postgres default) when
│   │                                    # omitted, so an older caller or a
│   │                                    # burst-less session still gets a working
│   │                                    # single-reel share page at its own id
│   │       ├── commands/route.ts            # ADR-077 (2026-09-05), Bearer-token --
│   │       │                             # GET returns an agent's pending
│   │       │                             # agent_commands rows (id/camera_id/type/
│   │       │                             # params -- params added ADR-080 the same
│   │       │                             # day, for apply_calibration's clicked
│   │       │                             # points); the desktop agent's heartbeat
│   │       │                             # loop polls this on its own existing
│   │       │                             # ~30s cadence, no new timer/connection
│   │       └── commands/[id]/route.ts        # ADR-077, Bearer-token -- the agent
│   │                                     # reports a command's done/error result
│   │                                     # here right after executing it locally
│   ├── api/integrations/google/{start,callback}/route.ts  # PIC-191 (2026-10-04).
│   │                                  # Google OAuth for the booking calendar:
│   │                                  # read-only calendar scope, HMAC state +
│   │                                  # nonce cookie, refresh token stored in
│   │                                  # Supabase Vault (store_booking_calendar_token)
│   ├── api/brand/booking-calendar/route.ts  # PIC-191. Owner-only GET/PATCH/DELETE
│   │                                  # for that Settings section (calendars,
│   │                                  # detected courts, mappings, warnings,
│   │                                  # disconnect)
│   ├── api/commands/route.ts               # ADR-077 (2026-09-05), venue-owner
│   │                                    # session -- first real cloud->agent
│   │                                    # command (the gap ADR-071/ADR-073 both
│   │                                    # flagged as missing). Cameras page's
│   │                                    # Start/Stop recording button POSTs here;
│   │                                    # only inserts an agent_commands row,
│   │                                    # never runs anything itself -- recording
│   │                                    # (ffmpeg pulling RTSP) still has to
│   │                                    # execute wherever the camera actually is.
│   │                                    # ADR-080 (same day) added
│   │                                    # grab_calibration_snapshot/apply_calibration
│   │                                    # to VALID_TYPES plus an optional `params`
│   │                                    # body field, validated as exactly 14
│   │                                    # [x,y] pairs when type is apply_calibration
│   ├── api/reels/[id]/video/route.ts       # ADR-074. Redirects to a stable
│   │                                    # cdn.picvisionai.com R2 URL (lib/r2.ts,
│   │                                    # ADR-075 -- no presigning) for the
│   │                                    # reel's one video (ranked -- no
│   │                                    # [which] segment, 2026-09-04) --
│   │                                    # user-session Supabase client, not
│   │                                    # admin, so `reels`' own RLS policy
│   │                                    # is the actual access boundary
│   ├── components/app/                 # Sidebar (nav groups matching the mockup,
│   │   │                              # real collapse toggle), TopBar (title +
│   │   │                              # real Sign out), AlertBanner (REAL --
│   │   │                              # renders only when an actual agent has
│   │   │                              # gone stale, unlike the mockup's
│   │   │                              # always-on fake "CAM-05 offline" banner),
│   │   │                              # AppShell (client, wires the three above +
│   │   │                              # usePathname()-derived page title),
│   │   │                              # PageHeader, Pill (tone from
│   │   │                              # lib/pillTone.ts), StatCard, WeekGrid +
│   │   │                              # DayActivityStrip (2026-09-04, ported
│   │   │                              # from desktop/src/components/ -- see
│   │   │                              # app/(app)/schedule/)
│   ├── lib/
│   │   ├── supabase/{client,server,admin}.ts  # browser (RLS), server-session (RLS),
│   │   │                                    # and service-role (bypasses RLS -- only
│   │   │                                    # for heartbeat/reels/commands routes,
│   │   │                                    # which authenticate via api_token_hash,
│   │   │                                    # not a Supabase session)
│   │   ├── bookingSync.ts, googleCalendar.ts  # PIC-191 (2026-10-04). Pure: TinyBook
│   │   │                                    # event -> apply/warn/skip (never keeps
│   │   │                                    # title/description), and a fetch-only
│   │   │                                    # Google OAuth/Calendar client; both
│   │   │                                    # unit-tested
│   │   ├── bookingCalendarSync.ts             # PIC-191. Runs inside the once-a-minute
│   │   │                                    # /api/schedule/dispatch call, before
│   │   │                                    # dispatch: syncs each connected venue's
│   │   │                                    # calendar into schedule_sessions
│   │   │                                    # (source 'calendar') via
│   │   │                                    # apply_calendar_booking
│   │   ├── supabase/bearer.ts                 # 2026-09-05 (ADR-079) -- RLS-scoped
│   │   │                                    # client for a raw Supabase access
│   │   │                                    # token arriving as a bearer header
│   │   │                                    # instead of a cookie session; used
│   │   │                                    # only by api/agents/register (the
│   │   │                                    # desktop agent's own sign-in session)
│   │   ├── agentToken.ts                     # API-token generation/hashing, shared
│   │   │                                    # by register.ts/heartbeat.ts (the
│   │   │                                    # pairing-code generator that used to
│   │   │                                    # live here was removed with ADR-079)
│   │   ├── r2.ts                              # ADR-074, 2026-09-04; rewritten same
│   │   │                                    # day for ADR-075. reelVideoUrl(bucket,
│   │   │                                    # key) -> stable cdn.picvisionai.com
│   │   │                                    # URL -- no signing, no SDK client,
│   │   │                                    # no CLOUDFLARE_R2_* credentials
│   │   │                                    # needed here anymore (the presigned-
│   │   │                                    # URL version this replaced did)
│   │   ├── timezone.ts                        # ADR-095: venue wall clock <-> stored UTC
│   │   │                              # instants, extracted from the schedule editor when
│   │   │                              # the week calendar needed the same maths. Two-pass
│   │   │                              # DST correction; weekday/month labels spelled out
│   │   │                              # rather than from toLocaleDateString (ICU builds
│   │   │                              # disagree, and these render on both server and
│   │   │                              # client -- a disagreement is a hydration mismatch)
│   │   ├── timezone.test.ts                   # 8 tests incl. the US DST changeover and
│   │   │                              # "today" differing between venue and viewer
│   │   ├── schedule.ts                        # ADR-071/PIC-73, 2026-09-04. Client-side
│   │   │                                    # CRUD against schedule_sessions --
│   │   │                                    # createSession's overlap-trim logic
│   │   │                                    # ported from desktop/electron/schedule.js's
│   │   │                                    # subtractRange. Runs straight from the
│   │   │                                    # browser (not an API route) since RLS is
│   │   │                                    # the access boundary and this is the
│   │   │                                    # venue owner editing their own data
│   │   ├── mockData.ts                        # sample data for the not-yet-real
│   │   │                                    # sections, ported verbatim from the
│   │   │                                    # mockup's own content, not invented
│   │   ├── r2TempCredentials.ts               # PIC-138 (2026-09-20): signs short-lived,
│   │   │                                    # path-scoped R2 credentials locally (HS256 JWT
│   │   │                                    # over the parent secret; nothing stored, nothing
│   │   │                                    # to revoke). REFUSES the dangerous defaults --
│   │   │                                    # Cloudflare documents that omitting paths grants
│   │   │                                    # the WHOLE bucket, so empty prefixes, a prefix
│   │   │                                    # without a trailing slash, wildcards, traversal,
│   │   │                                    # unknown actions and any ttl > 6h all throw.
│   │   │                                    # Sends `actions` and NEVER `scope`: Cloudflare's
│   │   │                                    # docs show both together and the live service
│   │   │                                    # rejects that with a bare 400 (found by running
│   │   │                                    # it, not by any test)
│   │   ├── podGrants.ts                       # what a pod may touch: READ this job's segments
│   │   │                                    # + pipeline/ + weights/ (Get/Head only); WRITE
│   │   │                                    # <brand>/reels/ (Put + the multipart set, NOT
│   │   │                                    # Delete -- boto3 goes multipart above 8MB). Refuses
│   │   │                                    # rather than widens: segments outside the job
│   │   │                                    # prefix, equal buckets, no segments
│   │   ├── podCredentials.ts                  # which jobs may be issued credentials (running
│   │   │                                    # reel jobs only; 409 otherwise so a replayed call
│   │   │                                    # cannot mint a fresh one) -- the decisions, kept out
│   │   │                                    # of the route so a test can run them
│   │   ├── queueHealth.ts                     # PIC-109 (2026-09-20): is anything stuck?
│   │   │                                    # Thresholds tuned AGAINST false alarms --
│   │   │                                    # queued 30min, uploading 4h (a real 2.5GB
│   │   │                                    # session on a 3.5Mbps venue uplink takes
│   │   │                                    # ~1.6h, ADR-092). An alert that cries
│   │   │                                    # wolf gets switched off
│   │   ├── queueHealth.test.ts                # 11 tests; every "must alert" paired with
│   │   │                                    # a "must stay quiet" for the lookalike case
│   │   ├── ingestLifecycle.ts                 # PIC-158 (2026-09-20): which R2 lifecycle
│   │   │                                    # rules the PRIVATE ingest bucket should
│   │   │                                    # have -- ONE PER VENUE, prefix
│   │   │                                    # `<brandId>/ingest/`. The ticket's own
│   │   │                                    # plan (a single rule on `ingest/`) would
│   │   │                                    # have matched zero objects: real keys
│   │   │                                    # lead with the venue id and R2 prefixes
│   │   │                                    # are literal. DANGER: this bucket also
│   │   │                                    # holds pipeline/ and weights/ at its root
│   │   │                                    # (~620MB every job needs) -- an expiring
│   │   │                                    # rule must never have an empty prefix
│   │   ├── ingestLifecycle.test.ts            # 13 tests, most of them pinning what must
│   │   │                                    # NOT be deleted (pipeline/, weights/, a
│   │   │                                    # venue's reels/, another venue's ingest)
│   │   ├── stageTimings.ts                    # PIC-159 (2026-09-20): when each job
│   │   │                                    # stage started. The first successful
│   │   │                                    # end-to-end run could not say how its
│   │   │                                    # 10m25s split between convert/inference/
│   │   │                                    # cut -- `stage` holds only the latest
│   │   │                                    # value, so each start was overwritten by
│   │   │                                    # the next. Its own jsonb column, NOT a key
│   │   │                                    # in `progress`: that one is pod-owned and
│   │   │                                    # overwritten wholesale every report
│   │   ├── stageTimings.test.ts               # 9 tests incl. the heartbeat case (a
│   │   │                                    # repeated stage must not append) paired
│   │   │                                    # with a real change appending
│   │   ├── jevClassifier.ts                   # 2026-09-20. Wrapper over
│   │   │                                    # @typesafe-ai/sdk (TypeSafe's "Jev"
│   │   │                                    # System One model): classify(state,
│   │   │                                    # questions) -> typed answers +
│   │   │                                    # probabilities, no text to parse.
│   │   │                                    # SERVER-ONLY -- the SDK refuses to
│   │   │                                    # construct in a browser (it would
│   │   │                                    # hand TYPESAFE_API_KEY to anyone
│   │   │                                    # viewing the page) and the override
│   │   │                                    # flag is deliberately not plumbed
│   │   │                                    # through. Maps the SDK's dozen error
│   │   │                                    # classes onto one `kind` set with a
│   │   │                                    # safe message, same policy as
│   │   │                                    # apiError.ts. Nothing imports it yet
│   │   │                                    # -- built to evaluate Jev, not a
│   │   │                                    # committed dependency (no ADR)
│   │   ├── jevClassifier.test.ts              # 28 tests, all with an injected
│   │   │                                    # client -- a real call is billed
│   │   └── pillTone.ts                         # maps a mockup status label (e.g.
│   │                                          # "Offline"/"Uploading"/"Enabled") to
│   │                                          # Pill's neutral/progress/alert tone
│   ├── api/runner/jobs/[id]/credentials/route.ts  # PIC-138. Runner-authenticated. Returns
│   │                                  # the two scoped credentials + the bucket names (the
│   │                                  # console is the single source of truth for both, since
│   │                                  # each credential is bound to exactly one). Never
│   │                                  # cached, never logged. Minted HERE not on the runner
│   │                                  # because the runner is the workstation PIC-123 retires
│   ├── api/health/route.ts             # PIC-109. Public, unauthenticated (a monitor
│   │                                  # needing a credential is one more thing that
│   │                                  # can silently stop working) and carries NO
│   │                                  # venue/camera/job identity -- a duration and a
│   │                                  # sentence. 503 when stuck; the status code is
│   │                                  # the contract, not the JSON
│   ├── .github/workflows/uptime.yml    # PIC-109, new top-level dir. Hits the above
│   │                                  # every 15min FROM GITHUB -- deliberately
│   │                                  # outside both things it watches, since neither
│   │                                  # the console nor the operator's workstation can
│   │                                  # report its own outage. Alerting is GitHub's
│   │                                  # own failed-scheduled-run notification; no
│   │                                  # third-party monitoring account
│   ├── scripts/syncIngestLifecycle.ts  # PIC-158: `pnpm sync:lifecycle` reports which
│   │                                  # venues have no retention rule (their failed
│   │                                  # uploads are kept forever) and exits non-zero
│   │                                  # on drift; `--apply` writes them. A script
│   │                                  # rather than a hook on venue creation: the R2
│   │                                  # endpoint replaces the WHOLE ruleset, so two
│   │                                  # venues created at once could lose each
│   │                                  # other's rule. Run it when onboarding a venue
│   ├── scripts/jevDemo.ts              # 2026-09-20, new top-level dir. The one
│   │                                  # thing lib/jevClassifier.test.ts can't do:
│   │                                  # a single REAL (billed) call to Jev, to
│   │                                  # prove the wrapper works against the live
│   │                                  # API. `pnpm demo:jev ["some text"]`; needs
│   │                                  # TYPESAFE_API_KEY. Compiled via tsc into
│   │                                  # .test-build like the test script -- this
│   │                                  # Node build has no --experimental-strip-
│   │                                  # types support, and tsx wasn't worth a dep
│   ├── netlify.toml                    # Next.js Runtime plugin -- v0.app's own
│   │                                  # auto-deploy-on-merge is Vercel-only, doesn't
│   │                                  # apply here. Live 2026-09-04 at
│   │                                  # console.picvisionai.com (Netlify CLI --
│   │                                  # site created/deployed/env vars set from
│   │                                  # here, no dashboard needed; custom domain
│   │                                  # set via the Netlify API, DNS CNAME added
│   │                                  # by hand in Cloudflare since no Netlify MCP
│   │                                  # tool exists to drive that piece either)
│   └── .env.local.example              # NEXT_PUBLIC_SUPABASE_URL/ANON_KEY pre-filled
│                                      # (from the provisioned project); SUPABASE_
│                                      # SERVICE_ROLE_KEY deliberately blank -- has to
│                                      # be pulled from the Supabase dashboard by hand
│
├── reel-page/                    # Public share page a venue-goer gets once their
│   │                              # highlight is ready (ADR-074's "watch my clips"
│   │                              # promise's actual delivery surface) -- its OWN
│   │                              # separate git repo, same reasoning as
│   │                              # pic-vision-cloud-console/: different domain
│   │                              # (share.picvisionai.com), different audience
│   │                              # (public, unauthenticated venue-goers, not venue
│   │                              # owners). Received 2026-09-04 via Taildrop as a
│   │                              # v0.app mockup the operator built, wired to real
│   │                              # data the same day, live on Netlify same day too.
│   ├── netlify.toml                 # same minimal config as the console's -- Next.js
│   │                              # Runtime plugin handles the app/r/[shareId] dynamic
│   │                              # route as a Netlify Function automatically
│   ├── app/r/[shareId]/page.tsx      # server component -- ADR-076 (2026-09-04):
│   │                              # renamed from [reelId] -- one page per SESSION
│   │                              # now, not per reel, since a session can produce
│   │                              # two reels (full + burst-moments/"quick hits").
│   │                              # Fetches every `reels` row sharing this share_id
│   │                              # (up to 2, oldest-first) via the "anyone with the
│   │                              # id can read" RLS policy (public, no session --
│   │                              # unguessable-UUID access, same pattern as Notion/
│   │                              # Figma/Loom links; share_id is a THIRD id, not
│   │                              # session_id -- that's built from camera label +
│   │                              # recording timestamp, guessable, unsafe as a
│   │                              # public gate), builds each one's stable CDN video
│   │                              # URL server-side (lib/r2.ts, ADR-075 -- no
│   │                              # presigning), 404s when none match
│   ├── app/r/[shareId]/reel-share-client.tsx  # the real interactive page. Hero is a
│   │   │                          # horizontal scroll-snap carousel (ADR-076) when
│   │   │                          # 2 reels exist -- one slide per reel, badge
│   │   │                          # ("Full reel"/"Quick hits"), dot indicators, an
│   │   │                          # IntersectionObserver-driven activeIndex. Every
│   │   │                          # slide's video is prefetched into a Blob on
│   │   │                          # mount (not lazily per-slide -- would reintroduce
│   │   │                          # the exact awaited-fetch-mid-gesture bug fixed
│   │   │                          # the same day) so navigator.share() can fire
│   │   │                          # synchronously off the tap. Instagram/TikTok/
│   │   │                          # Download retarget to the active slide; Copy
│   │   │                          # link and the link-based tiles below don't (one
│   │   │                          # page URL regardless of slide). Download all
│   │   │                          # (ADR-076, after Copy link) shares every slide's
│   │   │                          # video via one multi-file navigator.share() call,
│   │   │                          # falling back to sequential plain downloads. The
│   │   │                          # "Repost it"/"Send to" tiles split into two
│   │   │                          # genuinely different mechanisms, decided after
│   │   │                          # verifying against Meta's own developer docs
│   │   │                          # (not assumed): Facebook/X/WhatsApp/LINE/SMS have
│   │   │                          # real web share-intent URLs (plain links, filled
│   │   │                          # in with the real share URL); Instagram/TikTok do
│   │   │                          # NOT -- Meta's real "Sharing to Reels/Stories" API
│   │   │                          # passes content via native UIPasteboard keys
│   │   │                          # (`com.instagram.sharedSticker.*`) that only
│   │   │                          # compiled native app code can write, confirmed
│   │   │                          # directly from developers.facebook.com, not
│   │   │                          # assumed -- no browser, on any platform, can do
│   │   │                          # this. Built instead: `navigator.share()` with the
│   │   │                          # actual video attached as a File (surfaces "Save
│   │   │                          # Video" in the OS's own native share sheet), then
│   │   │                          # best-effort opens the app right after -- one
│   │   │                          # extra tap instead of zero, everything else
│   │   │                          # automatic. Needs R2 bucket CORS (set 2026-09-04)
│   │   │                          # since attaching a File means fetching the bytes
│   │   │                          # first, not just linking to them
│   ├── lib/supabase.ts              # public anon-key client, no session/cookie
│   │                              # handling at all (unlike the console's
│   │                              # lib/supabase/{client,server}.ts) -- this page has
│   │                              # no logged-in user, ever
│   └── lib/r2.ts                     # reelVideoUrl(bucket, key) -> stable
│                                    # cdn.picvisionai.com URL (ADR-075, no signing/
│                                    # expiry) -- same helper as the console's, copied
│                                    # not imported (genuinely separate deployable app)
│

├── src/                        # the production pipeline
│   ├── cut.py                    # entry point: `python3 -m src.cut` (see Makefile)
│   ├── tracknet.py                # TrackNet prediction parsing (RunPod GPU inference)
│   ├── calib.py                    # calibration geometry incl. court_wedge
│   ├── track.py                     # ball tracker (teleport/re-acquisition confirmation)
│   ├── ball.py                       # crossing_times / cluster_crossings / adaptive_gap_sec
│   ├── select.py                       # rally ranking for reel selection (§7.2)
│   ├── bounce_eval.py                  # bounce-pilot matching / court-error helpers (2026-10-14)
│   ├── drift.py                       # camera-bump/creep detection
│   ├── video_quality.py                # input gate (ADR-087): per-bucket frame-rate
│   │                                     # profile + pass/fail, run first in
│   │                                     # run_cloud_job so a session that can't
│   │                                     # yield rallies is refused before the CFR
│   │                                     # encode, the R2 upload or the GPU pod.
│   │                                     # Packet timestamps only, no decoding
│   ├── court_crop.py                    # crop box for the ball model (the court + its airspace) and the
│   │                                      # grid -> calibration coordinate mapping; EXPERIMENTS.md 2026-11-01
│   ├── ball_threshold.py                # per-video choice of the ball detector's confidence cut
│   ├── two_ball.py                      # sideways ball jumps per second of a clip (two balls = warm-up dinking); EXPERIMENTS.md 2026-11-24
│   ├── jev_sheet.py                     # 6-frame contact sheet of a rally (JPEG) the pod posts to the console for Jev; redacted (off-court, heads, faces)
│   ├── face_detection_yunet_2023mar.onnx # OpenCV Zoo YuNet face detector (MIT, with _LICENSE) used by jev_sheet.py
│   ├── players.py                      # player/court-position helpers
│   ├── events.py                        # motion_series / kitchen_series signals
│   ├── render.py                         # clip rendering
│   └── job_log.py                         # shared timestamped log.txt writer -- used by both
│                                            # webapp/pipeline.py and run_cloud_job.py (both retired)
│
├── scripts/                    # one-off analysis, diagnostics, parameter sweeps --
│                                # not part of the operator's core run-a-session flow
│   ├── pod_infer.py               # RunPod TrackNet inference driver -- calls the model via
│   │                                # a tf.function direct call, not .predict() (ADR-065)
│   ├── finetune_tracknet_data.py   # builds the pale-wall fine-tuning set (pseudo-labels from brickwall)
│   ├── finetune_tracknet.py        # fine-tunes the k14 ball model on it; how the pod's weights were made
│   ├── footage_rules.py           # usable(): excludes unusable PGC footage (frame-dropping
│   │                                # Tapo court-1 camera, coaching/drill sessions) from any
│   │                                # new eval/labelling/serve sample -- ADR-155/158
│   ├── check_drift.py              # camera-drift CLI -- run before calibrating new footage
│   ├── make_bounce_sample.py       # picks the rallies for the bounce pilot (seed 0) -> eval/labels/bounces/sample.json
│   ├── eval_bounce_recovery.py     # bounce pilot: how much of the labelled bouncing the system sees (bar in docstring)
│   ├── fp_anatomy.py                # false-positive mechanism classifier + plots
│   ├── review_gaps.py                # gap-candidate review/merge tool
│   ├── make_review_reel.py            # cut a reel of flagged candidates for playback review
│   ├── compute_quality_signals.py      # feature extraction, feeds quality_dashboard.py
│   ├── quality_dashboard.py             # highlight-worthy signal-exploration dashboard
│   ├── rank_and_reel.py                  # ranks candidates (src/select.py) + cuts a reel
│   │                                      # in both chronological and rank order; its
│   │                                      # build_reel() is also called by webapp/pipeline.py
│   ├── burst_moment_reel.py               # ADR-076 (2026-09-04): cuts just each top-ranked
│   │                                      # rally's own peak-intensity window (src/select.py's
│   │                                      # peak_window), not the whole rally -- "quick hits".
│   │                                      # Was dev-only until this ADR; build_burst_reel() is
│   │                                      # now also called by pod_driver.py (and, before
│   │                                      # PIC-139, pod_cut.py)
│   ├── top_rallies_reel.py                 # ADR-102 (2026-09-12): cuts the top N (default
│   │                                      # 10) ranked rallies into their own un-concatenated
│   │                                      # clips -- same ranking/weights as rank_and_reel.py's
│   │                                      # build_reel(), just delivered as separate files
│   │                                      # instead of one reel. build_top_rallies() is called
│   │                                      # by pod_driver.py (and pod_cut.py, retired, before it)
│   ├── rank_and_reel_split.py             # same, for a session whose calibration is only
│   │                                      # valid in pieces (e.g. IMG_7743's camera bump)
│   ├── validate_ranking.py                 # checks rank_segments' score against real
│   │                                      # quality:1/quality:2 grades (§7.2, ADR-063)
│   ├── search_margin_px.py               # dev-only margin_px sweep
│   └── search_wedge_shape.py              # dev-only court_wedge shape sweep
│
├── eval/
│   ├── harness.py               # IoU matching, detection + selection metrics (§11.3)
│   └── labels/                   # hand labels -- ground truth, committed
├── calib/                       # per-camera calibration JSON, committed (expensive to redo)
├── archive/                     # retired code and process, not maintained -- nothing here is
│                                  # tested, linted or run. YOLO detection, one calibration
│                                  # tool, a workflow template, a rejected perf experiment,
│                                  # the Gemini rally verifier. Two shapes, see its README:
│                                  # most entries KEEP the code (the code is the reference --
│                                  # a negative result, a fallback); the SSH-driven cloud path
│                                  # (PIC-139/ADR-110, 2026-09-20) keeps only the note, its
│                                  # code deleted, because a retired file that still runs is a
│                                  # hazard not a record. Prefer that shape for new retirements
├── docs/                        # misc planning docs
├── tests/                       # pytest suite
├── sbom/                        # CycloneDX SBOMs + vuln scan for the tracked deps
│                                  # (Python requirements.txt, desktop/). Regenerate per
│                                  # sbom/VULNERABILITIES.md. Excludes the nested repos
│                                  # (reel-page/, pic-vision-cloud-console/) and vendored cvat/
│
├── videos/                      # source/derived footage -- gitignored
│   ├── pgc-fieldtest-sept2026/  # PGC field-test recordings as the desktop app wrote them:
│                                  # <camera-id>/<recording start>/{session-NNN.mkv, session.json,
│                                  # parts/} -- gitignored
│   ├── pdsc-fieldtest-nov2026/  # PDSC Court 3 field test, 2026-11-01 (5 recordings, one camera),
│                                  # same layout as above -- gitignored
├── clips/                       # cut rally clips + review reels -- gitignored
├── cache/                       # pipeline stage artifacts -- gitignored, regenerable
└── weights/                     # model weights not covered by the *.pt/*.h5 gitignore rules
```

---

## 13. Build order

Mirrors the PRD milestones. Each phase ends with a working artifact and a number from `make eval`.

| Phase | Work | Gate |
|---|---|---|
| **0** | Preflight, record 50 min, label 3 eval sets, `calibrate.py`, eval harness on a stub | Harness reports both tables |
| **0.5** | **Benchmark prior art** (ADR-021): run vinod-polinati against `eval-set-A`, score with our harness | A baseline number exists. Decides whether Phase 1 improves it or replaces it. |
| **0.6** | **Validate the inversion** (ADR-026): measure how often each dead-time event fires *during* a labelled rally | Net crossings and court exits near zero. **If they aren't, the inversion is unsound** — fall back to §6.2 positive scoring before building the segmenter. |
| **1** | `motion.py` + `players.py` + §5.2.1 events + `segment.py` + `select.py` + `render.py` | Watchable ≤10-min reel; recall and FP measured; subjective gate once |
| **1.5** | Boundary refinement windows (§6.3) | Boundary error ≤ 1.0 s |
| **2** | Ball presence (§5.3.1) + side-alternation + courtesy-return suppression | FP improves, recall doesn't regress — else revert |
| **2.5** | *(conditional)* Audio path (§5.1b) + usability gate + cross-modal gating | Only if the gate passes. Boundary error improves. |
| **3** | *(gated)* trajectory refinement (§5.3.2), climbing the ladder only as far as needed | Only if 1.5 and 2.5 both miss the boundary target |
| **3.5** | Weight sweep, subjective gate × 3 sessions | 2 of 3 pass; utilization ≥ 0.85; ≥ 12 rallies |
| **4** | Resumability, config surface, README | Re-runnable a month later without reading the code |

**Phase 0.6 is the new gate.** The whole detection design rests on dead-time events being clean; one hour of measurement confirms or kills it before any segmenter exists. Occlusion and detection noise are the likely failure mode.

**Phase 0.5 exists so we don't rebuild something that already works.** A day of work with two good outcomes; the harness result governs, not the README (ADR-021).

**Audio moved from Phase 1 to conditional Phase 2.5.** It is no longer load-bearing (ADR-004), so it can't block a working pipeline. There are now three independent routes to boundary precision — dense-sampling windows, ball side-alternation, gated audio — and the system needs none of them individually.
