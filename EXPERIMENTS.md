# Experiment Log

Append-only. Newest at the bottom. One entry per run that produced a number or changed a conclusion.

The point is to stop re-learning things. If a weight sweep or a threshold change didn't help, that fact is worth more written down than remembered.

**Rules**

- Record the number even when it's bad. Especially when it's bad.
- Record what you *expected*, before the result. A surprise is the useful signal.
- One entry per change. Two changes at once means you learn nothing from either.
- If an entry produces a durable decision, add an ADR to `DECISIONS.md` and link it here.

**Template**

```markdown
## YYYY-MM-DD — <what changed>

**Hypothesis.** What I expected and why.
**Setup.** Dataset, config, commit.
**Result.**

| Metric | Before | After |
|---|---|---|
| Rally recall | | |
| FP / 10 min | | |
| Boundary err | | |

**Conclusion.** Kept / reverted, and what it means.
**Follow-up.** Next thing to try, or ADR filed.
```

---

## Pending — Phase 0 baseline measurements

Nothing recorded yet. These are the first numbers to produce, in order. The first one gates the project (see `PRD.md` §9 Q1).

| # | Measurement | Why it matters | Target |
|---|---|---|---|
| 1 | **Stopped-marker purity.** For each *stopped-play* marker (ADR-026 / ADR-037), count how often it fires *during* a labelled rally on `dev-set-B`, broken out by the known confounders: **lob / wide-shot retrieval** (trips "left the court"), **dinking** (trips "all stationary"), **courtesy returns**. | **The gating experiment** (ADR-026, evolved by ADR-037). Single markers are context-ambiguous; this measures how ambiguous each is. | Net crossing: < 1% of rally samples (trustworthy alone). "Left court" / "all stationary": measured — a high rate means the marker needs live-marker corroboration, not that the design is dead. |
| 1b | **Live-marker purity + coverage.** For each *live-play* marker (ADR-037): how often it fires during a rally (want high) vs. during dead time (want low). Key sub-question: can the **ball-free** live markers (motion, kitchen ready-stance, pose) separate a **dink** from dead time? | A two-sided model only works if the live markers actually discriminate the hard cases. Dinks are low-motion, so the ball may be the only clean live signal. | Live markers fire in > 80% of rally samples, < 10% of dead time. If dinks can't be separated without the ball, ball presence moves earlier than Phase 2. |
| 1c | **Is the recording's audio usable?** Onset density during a labelled dead-time stretch, plus a spectrogram of a known rally by eye. | Determines whether Phase 2.5 happens. **No longer gates the project** (ADR-004) — audio contributes boundary precision only. | Visible transients at impact; near-zero onsets during dead time. Contamination → weight 0. |
| 2 | **Confirm 30 fps CFR once.** Record a 30 s probe, check `nb_read_frames / duration` and the PTS-delta histogram. | The camera is set to a fixed 30 fps (ADR-025). This is a one-time confirmation, not a per-session gate — but worth doing once, since a setting is a request and this camera has surprised us before. | ~30 fps, uniform ~0.0333 s deltas. Then settled. |
| 2b | Audio codec, sample rate, channels from the same recording | Prerequisite for the optional audio path only (§5.1b) | Present, ≥ 16 kHz |
| 3 | VideoToolbox decode throughput, 1080p → 480×270 @ 5 fps sampling | The dominant T0 cost. Validates or breaks the `TECH_SPEC.md` §9 estimate of 4–7 min. | < 10 min per 2 h session |
| 4 | YOLOv8n throughput, CoreML/ANE vs Metal, ROI crop at ~1280 px | Decides whether T1 stays local. The 2–4× CoreML advantage is an assumption. | ≥ 15 fps effective |
| 5 | Sustained-load thermal behaviour over a full session | Fanless machine; the 20–40% throttle allowance is a guess | Documented, not exceeded |
| 6 | End-to-end T0 wall clock on `eval-set-A` | The headline runtime claim | ≤ 0.5× source |

Once these land, replace the `TECH_SPEC.md` §9 table with measured values and note the delta here.

---

## Pending — Phase 0.5 prior-art benchmark

Per ADR-021. Prior art is catalogued in `TECH_SPEC.md` §2. **None of these projects publishes an accuracy number**, so every claim below is currently unverified — that's the point of measuring.

| # | Measurement | Why it matters | Decision it drives |
|---|---|---|---|
| 7 | **vinod-polinati scored on `eval-set-A`** — recall, FP/10 min, boundary error | It implements roughly Phases 1–2 already. Its README reports "87 rallies found" with no ground truth. | Do we improve it, replace it, or adopt it? |
| 8 | Its wall clock on the M2 | YOLOv8x every frame is ~1 TFLOP/frame — expected to be hours, not minutes | Whether the approach is viable locally at all, or needs a smaller model |
| 9 | Same, with YOLOv8**n** or **s** substituted at `imgsz=1280` | Isolates how much of its performance comes from model size versus resolution | Model size for §5.3.1 |
| 10 | **Ball-presence-only recall** — binary "ball visible" as a rally signal, no trajectory | Tests ADR-022 directly | Whether Phase 3 is needed at all |
| 11 | Detection rate at `imgsz` 640 vs 960 vs 1280 on our own footage | Tolone reports 60% → 100%; does it replicate on a C200 at our mount? | Confirms or breaks the ADR-005 revision |
| 12 | **Roboflow dataset assessment** — image count, class list, licence, and above all camera angles | A domain-mismatched dataset is worse than none | Whether Phase 3 labelling can be skipped |

Measurements 7 and 10 are the high-value pair. If prior art already clears the PRD targets, the remaining work is selection and ranking — which nobody else has built.

---

## Pending — signal ablation

Run once the Phase 1 pipeline exists. Settles by measurement what has so far been settled by argument.

| # | Measurement | Why it matters | Decision it drives |
|---|---|---|---|
| 13 | **Three-way ablation on `eval-set-A`:** video-only, audio-only, fused | The relative value of each modality is currently an assumption. Audio was demoted on a structural argument about spatial selectivity (ADR-004), not on data. | Whether audio earns Phase 2.5 at all |
| 14 | Feature ablation — drop each §5.2.2 feature in turn, remeasure | Direction-reversal rate and bilateral coupling are hypotheses. Some may contribute nothing. | What to delete. Dead features in a pipeline are a liability. |
| 15 | **Courtesy-return false-positive rate**, before and after the ≥ 2 side-alternation rule | Systematic, not rare — one after every point (ADR-028) | Whether that single rule is sufficient |
| 16 | Boundary error from each route independently: dense-sampling windows, ball side-alternation, gated audio | Three independent routes to precision; the system needs none of them individually | Which to keep. Possibly only one is needed. |
| 17 | Warm-up misclassification rate | Indistinguishable from play by every available signal. Accepted, not solved — but the size of the problem is unknown. | Whether to trim opening minutes by default |

Measurement 13 is the one to run first. If video-only already clears the targets, audio can be deleted from the codebase entirely rather than carried as optional complexity.

---

## 2026-08-06 — Preliminary marker read on a broadcast clip (dev-scaffold, NOT eval)

**Not an eval result.** One 53 s clip from a PPA broadcast (`austin_rally2`, the fixed "deep court" cam), 3 hand-labelled rallies, pro doubles. Domain-mismatched to the target rig — numbers are directional only, and the pipeline itself is the point, not the accuracy.

**Hypothesis.** Player *motion* separates rallies from dead time; where motion is low (expected: dinks), a *kitchen-formation* position marker rescues them.

**Setup.** YOLOv8n person detection @5 fps → foot point → court coords (calibration RMSE 0.123 ft) → on-court filter (89% of frames = exactly 4 players). Markers: tracking-free mean player motion; players near the NVZ lines. Scored against the labels. Commit `947966b` (branch `feat/detection`).

**Result.**

| Signal | Rally | Dead | Separation |
|---|---|---|---|
| Motion (ft/s) | median 4.2 | median 3.0 | heavy overlap; no clean threshold (th=4 → 53% rallies / 32% dead called live) |
| Players at kitchen | mean 1.61 | mean 0.39 | present but weak |

The low-motion rally frames (n=25) turned out **not to be dinks** — players sit *behind the baselines* (y ≈ −3 and ≈ 50): serve/return setups. The kitchen marker rescued only 4% of them.

**Conclusion.** Single position/motion markers are weak, and the hard rally moments on this clip are **serves**, which are positionally near-identical to dead time (players still, near the baseline). Consistent with ADR-037 (no marker decides alone) and hints the **ball/pose may be needed earlier than Phase 2** for the still moments. Not a verdict — tiny non-domain sample; stopped here to avoid overfitting to one clip.

**Follow-up.** The real read is measurements 1/1b on raw single-camera footage. Carry "does the ball need to move earlier?" as a live hypothesis.

---

## 2026-08-06 — Prior-art assessment: vinod-polinati ball-presence detector (ADR-021)

**Assessment, not a benchmark** — no footage to score against yet. Read the repo's README + `rallysplitv.py`.

**What it is.** ~200 lines, MIT. YOLOv8x on *every* frame → COCO "sports ball" → size / shoe-zone / physics(teleport) filters → binary ball-present timeline → 0.6 s gap-tolerance state machine → rally clips (min 1.0 s). No court geometry; players used only to reject foot-zone ball detections. No accuracy numbers reported.

**Decision — beat it, don't adopt.**
- **Too slow:** YOLOv8x every frame (~1 TFLOP/frame, hours on an M2) vs. the ≤0.5× budget — and the ball can't be subsampled, so the cost is structural, not tunable.
- **Hard-coded pixel thresholds** (65 px size, 300 px jump, 45% shoe) are overfit to the author's rig; violates the "court-units, not pixels" principle (TECH_SPEC §1.1).
- No validation, no court geometry, no temporal smoothing.
- **Untested crux:** whether COCO sports-ball reliably detects a real pickleball at our distance/lighting (the §6 "untrackable smear" risk).

**Keep from it** (for the Phase 2 ball path): the shoe filter, the physics/teleport filter (implausible jump doubles as scene-cut detection), the gap-tolerance state machine.

**The measurement that decides it** (needs footage — rows 10/11): ball-detection recall on our footage. If an off-the-shelf detector reliably finds our ball, the ball-presence approach is viable and complements player-only on the still moments (serves/dinks) that beat it in the read above. Fusion (ADR-022) remains the likely answer.

---

## 2026-08-08 — First real footage (indoor drop-in): compromised by zoom; approach unresolved, ball direction reinforced

**Footage.** Two phone clips from an indoor casual session (IMG_7652 ~13 min, IMG_7655 ~9.4 min), 1080p/30fps, ~0 dropped frames. **Not fixed-camera — the phone zoomed/panned during play**, which invalidates the single homography (calibration only holds for a fixed view) and pushes players out of frame. So the read below is confounded — not a fair test.

**Setup.** Order-independent calibration (RMSE 0.45 ft, borderline far-corner). YOLOv8n @5fps → foot → court coords → on-court filter → motion + kitchen markers, scored vs 32 hand-labeled *plays*. Labels were "any play" (warm-up/casual included), not strict competitive rallies — a target mismatch.

**Result (confounded).**
- Player detection noisy: median **2–3 players/frame, only 21% find 4** (occlusion + nano model + players off-frame from zoom + adjacent-court leakage).
- Markers **inverted** even on clean 4-player frames: motion RALLY 2.4 vs DEAD 3.2 ft/s; kitchen RALLY 0.43 vs DEAD 0.77. No separation.
- Ball probe: COCO sports-ball detected in **5/6 in-play frames** (2 at 0.88–0.91 conf) — **detectable indoors**, but noisy (false positives, misses).

**Conclusion.** Not a verdict on the approach — confounded by zoom (broken calibration + off-frame players), broad labels, and detection noise. Two directions reinforced: (1) player-activity likely can't separate low-energy casual rallies from active dead-time → the **ball / net-crossing count** (ADR-028) is the real rally signal; (2) **tracking (ByteTrack) and the ball are both needed earlier** than planned (revisit ADR-008 / ADR-022). The ball being detectable makes the net-crossing path viable.

**Decisions.** Target = competitive rallies; domain = casual drop-in play. Fixed camera non-negotiable (no zoom/pan). Pivot to the ball-net-crossing rally counter as the next build.

**Follow-up.** Capture clean **fixed** footage (no zoom/pan, whole court). Re-label to competitive rallies only. Build the ball-net-crossing counter + ByteTrack. Then a fair Phase 0.6.

---

## 2026-08-09 — v1 auto-annotator on full 7652 (raw footage → rally segments)

**Hypothesis.** If the ball-net-crossing signal is a real rally detector, scanning the whole raw clip and clustering dense crossing-bursts into segments should cover the hand-labeled rallies. Expected good recall, unknown precision.

**Setup.** `IMG_7652.MOV` (zoom-compromised), whole clip at `sample_fps=10`, `band=15`, `cluster gap_sec=2.0`, `min_crossings=2`. Net line reused from `IMG_7652_calib.json`. Ground truth = curated `IMG_7652.jsonl` (9 competitive rallies). Commit `e47ac73` (branch `feat/v1-annotate`).

**Result.**

| Metric | Value |
|---|---|
| Labels covered (recall) | 9 / 9 (100%) |
| v1 proposed rallies | 96 |
| Spurious vs labels | 78 / 96 (81%) |
| Sampled frames / ball-present | 7769 / 5408 (70%) |

Distribution: MATCH segments median 7 crossings (max 22); spurious median 4 (max 20). **10 spurious segments have ≥10 crossings** — near-certainly real sustained play, just not in the competitive-9. **31 spurious have ≤3 crossings** — likely noise (zoom moving the net line + loose `min_crossings=2`).

**Conclusion.** Kept. Recall is the headline: v1 misses no labeled rally. The 81% "spurious" rate is confounded, not a clean precision number — the labels are a curated *competitive* subset (9 of an original ~32), so much of the "extra" is genuine casual play the crossing signal correctly detects. Confirms crossing-count is a real rally signal (consistent with the 7652/7655 smoke tests). Not validated — compromised footage.

**Follow-up.** (1) Clean fixed footage for a real precision number. (2) Raise `min_crossings` / widen band to shed the ≤3-crossing noise. (3) Separating *competitive* from *casual* likely needs rally length/intensity, not crossings alone — a ranking layer, not a detection fix. (4) Same scan on 7655.

---

## 2026-08-10 — Ball detection: nano vs yolov8x (visual diagnostic, both clips)

**Hypothesis.** The prior-art splitter (Medium, Polinati) uses yolov8**x**; we use nano. A bigger model should cut the false "ball = head" detections we saw.

**Setup.** Annotated a labeled rally with ball boxes + net line drawn on frames. 7652 window 58–77.5s, 7655 window 86–101s (net line reused from IMG_7652_calib.json). nano vs yolov8x. Commit `c10888b`/`8a193a9` (branch `feat/ball-recipe`).

**Result (visual, verified by zooming into detections).**

| Case | Ball detected? | Confidence |
|---|---|---|
| 7652, ball mid-court (t=69) | yes, real ball | **0.91** |
| 7655, ball at the net (t=98) | yes, real ball | **0.20–0.32** |
| Both, false positives (heads/bodies) | — | 0.19–0.4 |

nano crossings 22 → yolov8x 15 (7652); 7655 yolov8x 14. Net line wrong (below the net) on **both** clips — reused calibration + zoom.

**Conclusion.** yolov8x is clearly better than nano — it finds the real ball, and on a **big** (mid-court) ball the 0.9-vs-0.3 gap cleanly separates ball from junk. **But confidence is size-dependent:** the ball *at the net* — small and far from a behind-baseline camera — scores only 0.2–0.3, overlapping the false-positive range. **Sharp implication: the crossing moment (ball at the net) is intrinsically the hardest detection from this camera angle**, because the net is the farthest point. A plain confidence cutoff would drop exactly the frames we care about. Net-line error confirmed on both clips → the derived line is unreliable; mark it.

**Follow-up (filed as ADR-040 candidate).** (1) Ship yolov8x default + `ball_box_ok` size filter + `net_line_y` marked-net (done, `feat/ball-recipe`). (2) Confidence alone insufficient → need size filter + a tracker (bridge/interpolate the small-ball frames) — TrackNet-style is the real answer for the tiny far ball. (3) Camera angle matters: side/elevated so the net isn't the farthest point, or higher resolution — a capture lever, not a software one (ADR-038). (4) Re-test the full recipe only on clean fixed footage with a marked net.

---

## 2026-08-10 — Reprocess with corrected net line: rallies clean, dead time still noisy (needs a tracker)

**Hypothesis.** With the net line hand-placed correctly + yolov8x + size filter, real rallies should show clean crossings AND dead time should go quiet.

**Setup.** Rendered annotated clips (yolov8x, `max_ball_px=50`, per-window hand-measured net line): 7652 rally 58–77.5 (net y=260), 7652 rally 620–638 (y=170), 7655 rally 86–101 (y=210), and a "dead" segment 659–666 (y=160). Crossings counted on the drawn output.

**Result.**

| Window | net y | crossings | read |
|---|---|---|---|
| 7652 rally 58–77.5 | 260 | 33 | clean rally, net line on the net |
| 7652 rally 620–638 | 170 | 12 | clean (vs 20 with the old wrong line — noise removed) |
| 7655 rally 86–101 | 210 | 20 | clean, even with the ball small at the net |
| 7652 DEAD 659–666 | 160 | **18** | **noise persists — 2.6/s, higher than rallies** |

Also: the net line moved **y=260 → 170** between two rallies of the same clip — pure zoom. Confirms one calibration can't hold across a zooming clip.

**Conclusion.** Rallies reprocess cleanly with a correct net line — the net-line + model fixes work *during play*. But **dead time still produces phantom crossings**, and it's a *third* cause the earlier fixes don't touch: in a multi-court gym the detector locks onto **out-of-play balls** (adjacent courts, idle balls, warm-up) — genuine ball-sized detections in the wrong place — and taking "best ball anywhere" per frame makes the pick hop between them, flipping sides. Not a net-line or size problem.

**Follow-up.** Dead-time rejection needs a **ball tracker** (single-ball motion continuity + reject teleports, à la the prior-art cut logic) — this moves tracking from "maybe later" to **required** for dead-time discrimination. Possibly an image-region gate for the active court too. Rendering note: OpenCV writes mp4v (not web-playable) — re-encode to H.264 before delivery.

---

## 2026-08-11 — Ball tracker wired into the crossing pipeline: dead time → 0, rally preserved

**Hypothesis.** The single-ball tracker (`track_ball`, teleport rejection) should drop the 659–666s dead-time phantom crossings toward ~0 *without* erasing a real rally's crossings. Until now the tracker was tested only on synthetic candidate lists — never run against the benchmark that motivated it, because the glue from `detect_candidates` → `track_ball` → `crossing_times` didn't exist.

**Setup.** New `src/pipeline.py` (`rally_segments_from_candidates`, `detect_rallies`) chains detect → track → crossing → cluster. IMG_7652 (compromised/zoomed footage), dense per-frame yolov8x, per-window hand-measured net line, `max_jump=150`, `band=0`, `max_ball_px=None`. commit f28ccba. Compared naive "best ball per frame" vs tracked on the *same* detections.

**Result.**

| Window | net y | naive crossings | tracked crossings | tracked rallies (gap=3s, min=5) |
|---|---|---|---|---|
| DEAD 659–666 | 160 | 22 | **0** | **0** |
| RALLY 58–77.5 | 260 | 36 | 16 | 1 |

Tracked crossings stable across `max_jump` 100–200 (dead=0, rally=16); at 300 the rally dropped to 11. Clustering sweep on the rally (16 crossings, inter-crossing gaps up to ~2s): `gap_sec=1.0` → 0 rallies (dissolved), `2.0` → 2, `3.0–4.0` → 1 (15/16 crossings clustered). Dead time stayed 0 at every gap.

**Conclusion.** The tracker works on real footage: dead-time phantom crossings **22 → 0**, while the real rally keeps a strong 16-crossing signal — clean separation, the core v1 mechanism validated end-to-end for the first time (resolves the prior entry's follow-up). Two findings: (1) `max_jump` 100–200 is safe here; 300 starts dropping real crossings. (2) **`gap_sec=1.0` is too tight** — rally net-crossings are up to ~2s apart, use ~3s; a recipe value, not a code default.

**Caveats.** One rally + one dead-time window, still on **compromised (zoomed)** footage with per-window hand-measured net lines. Validates the *mechanism*, not a benchmark number. Clean fixed-camera footage is still the gate for a real recall/FP measurement and for tuning `max_jump`/`gap_sec`/`max_ball_px` without overfitting to one clip.

**Follow-up.** On clean footage: measure ball pixel size → set `max_ball_px`, compute one net line from calibration, run `detect_rallies` across all labeled rallies vs the harness. Then wire selection/ranking + `cut.py` (footage → clips) — `render.py` primitives already exist.

---

## 2026-08-11 — Alternative ball detector survey: PikleYOLO, TrackNet (badminton), AndrewDettor TrackNet-Pickleball

**Hypothesis.** A domain-specific ball tracker (TrackNet architecture, trained on paddle-sport footage) might outperform the generic yolov8x "sports ball" class, especially for the small ball at the net.

**Setup.** Tested four detectors against two benchmark windows on IMG_7652 — a known rally (58–77.5s, net_y=260, expected: 16 crossings → 1 rally) and a known dead segment (659–666s, net_y=160, expected: 0 crossings). yolov8x result reused from the 2026-08-11 tracker experiment.

| Detector | RALLY crossings | DEAD crossings | Verdict |
|---|---|---|---|
| yolov8x (tracked, baseline) | 16 → 1 rally | 0 → 0 rallies | ✅ clean separation |
| PikleYOLO yolov8n | 0 → 0 | 0 → 0 | ❌ detects at cy=3–47px (ceiling artifacts) |
| TrackNet badminton pretrained | 0 → 0 | 0 → 0 | ❌ detects at y=5–176px (domain gap + temporal mismatch) |
| AndrewDettor TrackNet-Pickleball | cannot run | cannot run | ❌ CUDA-only: TF Conv2D NCHW requires NVIDIA GPU |

**PikleYOLO:** yolov8n trained on pickleball, but appears to have been fine-tuned on a different court setup. On this footage it fires almost exclusively at the ceiling, never detecting the ball in play.

**TrackNet (badminton):** VGG16 encoder-decoder trained on badminton shuttlecock, NCHW input, 9-channel (3 RGB frames stacked). Loaded via community PyTorch port (tf2torch). The model does produce heatmaps but detects at the top of the frame — classic domain gap from a near-overhead camera angle used in badminton vs. behind-baseline pickleball.

**AndrewDettor TrackNet-Pickleball:** TF 2.11 SavedModel, trained on pickleball footage. Loads successfully under TF 2.13 (Keras 2, earliest ARM64-compatible version). But the Conv2D layers use `data_format='channels_first'` (NCHW), which TF only supports on CUDA GPUs — not macOS CPU or Apple Silicon. Cannot run without NVIDIA hardware.

**Conclusion.** yolov8x remains the only working detector for this pipeline on macOS. The alternatives all have blockers: PikleYOLO is overfit to a different court, TrackNet badminton has an irreconcilable domain gap, AndrewDettor requires a CUDA GPU. AndrewDettor is worth re-testing on Jetson Orin (which has CUDA) — it was trained on pickleball footage and the architecture is right for ball tracking.

**Follow-up.** (1) Re-test AndrewDettor on Jetson once it's available. (2) Fine-tune yolov8n on our own fixed-mount footage — this is the production path (see ADR-040).

---

## 2026-08-11 — Auto net-line detection from raw footage (Hough lines on temporal median)

**Hypothesis.** A temporal median of sampled frames erases moving players/ball, leaving static court structure. Hough line detection on the median should find the net line without manual calibration.

**Setup.** `detect_net_y()` in `src/calib.py`. Samples 20 frames from first 20% of video, computes per-pixel median, applies Canny + HoughLinesP restricted to 15–65% of frame height, filters to near-horizontal lines with left-half-frame coverage, takes the topmost sufficient cluster. Tested on IMG_7652 (known net_y=260).

**Result.** Auto-detected net_y = 312 (error = 52px, ~5% of frame height). The algorithm finds the far service line painted on the floor, not the pickleball net itself. Root cause: the net is a dark mesh that creates no strong horizontal Hough edge. The service line at y≈308–312 is the topmost spanning horizontal line the algorithm can reliably find.

At sample_fps=5 (for speed), crossing counts with net_y=312 collapsed to 1 vs 5 with net_y=260 on the rally window — confirming the 52px error degrades detection meaningfully on this footage. Not tested at full fps.

**Conclusion.** Hough-on-median auto-detection is not reliable for this court setup. Kept as a `--auto-detect` flag for rough use. The interactive picker (`pick_net_y`, default mode) is the practical solution: one click on the first frame gives exact net_y in under 5 seconds. See ADR-041.

**Follow-up.** On a court with a white net tape against a dark background, the Hough approach may work — worth re-testing with fixed footage. Long-term, net post detection (find vertical posts → derive net_y from post height) is more robust than line detection.

---

## 2026-08-11 — sample_fps=10 default; hanging on long videos without it

**Observation.** Running `python -m src.cut` on a full 13-minute clip at default `sample_fps=None` (every frame) would take several hours on a MacBook CPU — yolov8x processes ~2 fps, so 23,000 frames = ~3 hours. The CLI had no `--sample-fps` argument, so there was no way to reduce this without editing source code.

**Fix.** Added `--sample-fps` to the CLI defaulting to 10 fps. At 10 fps on a 13-min clip: ~7,800 frames, ~65 minutes on CPU. Reduces to ~30 min at 5 fps (with some crossing miss rate on very fast exchanges). The underlying `detect_candidates` already accepted `sample_fps` — this was a missing CLI wiring.

**Note.** sample_fps=5 in a benchmark test showed 5 crossings vs 16 at full fps for the same rally window — many crossings are missed between samples. At 10 fps the miss rate should be acceptable for rally-level detection (the ball completes a net crossing in ~0.1s; at 10fps there is a 0.1s gap between samples, so some crossings are borderline). Full fps remains the most accurate path if time allows.

---

## 2026-08-12 — TrackNet-Pickleball on RunPod RTX 3090: 25 crossings vs YOLO's 5

**Hypothesis.** AndrewDettor's TrackNet-Pickleball (3-frame heatmap architecture, trained on pickleball) should detect more ball crossings in the benchmark rally window than yolov8x, because it was designed specifically for small, fast-moving ball tracking across a net.

**Setup.** RunPod RTX 3090 community pod ($0.22/hr, CUDA 12.8, TF 2.21). `IMG_7652.MOV` 55–80s clip (covers rally #3: 58–77.5s). Model: **old TrackNetV2 badminton weights** (`TNV2_old_weights`, 130MB HDF5, loaded with `compile=False` to bypass Keras 3 optimizer deserialization failure). The pickleball fine-tuned weights (`weights_k14_epoch19` SavedModel) could not be loaded: TF 2.21 Keras 3 refuses legacy TF 2.11 SavedModel format. Full fps inference, net_y=260 (per-window hand-measured), clip offset=55s. Script: `/workspace/tracknet_infer.py` on pod.

**Result.**

| Metric | YOLO (yolov8x, best params) | TrackNet (old badminton weights) |
|---|---|---|
| Crossings in rally #3 window (58–77.5s) | 5 | **25** |
| Visible frames | ~5 | 409 / 750 (54.5%) |
| Clustered events (gap=2s) | 1 | ~4 |

Raw crossing timestamps (all within 58–77.5s): 62.17, 62.40, 62.90, 62.93, 63.00, 63.13, 63.57, 63.93, 65.30, 66.03, 67.70, 67.73, 68.10, 68.80, 70.40, 71.03, 71.90, 72.00, 72.20, 72.40, 73.83, 74.70, 75.83, 76.07, 76.50.

With gap=2.0s clustering: 4 events (~62–64s, ~65–66s, ~67–69s, ~70–77s). With gap=1.0s: ~9 events.

**Conclusion.** TrackNet detects 5× more crossing evidence than yolov8x on this footage. Even with mismatched badminton weights (wrong domain), the 3-frame heatmap architecture sees the ball across the net where YOLO cannot. The 54.5% visible rate is higher than expected and likely contains false positives from the domain-mismatched model — but the crossing density (25 in a 19.5s window) aligns with observed play intensity.

**Caveats.**
1. **Wrong weights** — badminton-trained, not pickleball fine-tuned. The fine-tuned `weights_k14_epoch19` SavedModel can't load under TF 2.21 due to the Keras 3 format break. Pickleball weights should perform better (or at least differently — lower false positive rate).
2. **54.5% detection rate** is suspicious on handheld indoor footage. Some "visible" frames are almost certainly false positives from the badminton model treating non-ball objects as shuttlecocks.
3. **No dead-time control** — didn't run the equivalent dead-time segment (659–666s) through TrackNet to measure false positive rate. That's the key missing number.
4. **Footage is compromised** — handheld/zoomed; still not a clean benchmark.

**Follow-up.**
1. Re-run with pickleball fine-tuned weights once TF version mismatch is resolved: either use TF 2.13 + Python 3.10 pod image, or re-export the SavedModel to `.keras` format in the original environment.
2. Run the dead-time segment (659–666s) through TrackNet to measure FP rate — essential before concluding TrackNet is better.
3. Add TrackNet as an optional ball detector in the pipeline (`--detector tracknet`) once weights are loadable on macOS (requires CUDA; Jetson Orin is the target deployment).
4. The production path is still fine-tuning yolov8n on fixed-mount footage (ADR-040) — TrackNet requires CUDA which rules it out for the Mac mini / N100 deployment shape. TrackNet is the right answer for the cloud-GPU inference shape (ADR-043).

---

## 2026-08-16 — Pickleball fine-tuned weights (k14) vs badminton weights: full IMG_7655 A/B on local GPU

**Hypothesis.** The pickleball fine-tuned `weights_k14_epoch19` (blocked since 2026-08-12 by the Keras 3 format break) should beat the badminton `TNV2_old_weights` at the source — fewer false positives, better boundaries — making downstream filter tuning easier.

**Unblocking the weights (no Docker needed).** The TF 2.11-era SavedModel loads cleanly under **TF 2.15.1 (last Keras-2 release) with `compile=False`** — same trick as the .h5. Docker daemon was down and sudo unavailable; instead built a standalone env: python-build-standalone 3.11.16 + `tensorflow[and-cuda]==2.15.1` at `/mnt/fast_scratch/tf215_env/` (set `LD_LIBRARY_PATH` to the venv's `nvidia/*/lib` dirs). `tf.saved_model.load` on TF 2.21 still fails (optimizer `add_slot` error) — it's the Keras-2 `load_model` path that works. Weights downloaded from the TrackNet-Pickleball Google Drive ("New Weights") to `/mnt/fast_scratch/tracknet_weights/weights_k14_epoch19/`.

**Throughput (answers the real-time question).** Both weight sets run at **~58 fps on the RTX 2000 Ada** (17,004 frames in 4.9 min, batch-1 `tf.function` call) — ~2× faster than the 30 fps footage. Real-time inference is feasible on this GPU; the batch architecture is a choice, not a compute constraint.

**Setup.** Full IMG_7655.MOV (566.9s, 17,004 frames), local inference mirror of `scripts/pod_infer.py` (same prep, same blob-confidence peak pick). Both CSVs through the identical pipeline: `rally_segments_from_predictions`, net_y=210 (hand-measured at the 86–101s window), gap_sec=3.0, min_crossings=3, band=0, max_jump=150, reset_after=15, no court X-gate (no 7655 calib). Scored with `eval/harness.py` vs the 36 labels in `eval/labels/IMG_7655.jsonl`. CSVs: `IMG_7655_predictions_k14.csv`, `IMG_7655_predictions_badminton.csv`.

| Metric | pickleball k14 | badminton old |
|---|---|---|
| Visible frames | 4,627 (27%) | 5,504 (32%) |
| track_ball teleport drops | 1,108 (24% of visible) | 1,477 (27% of visible) |
| Raw crossings | 238 | 278 |
| Segments (min_crossings=3) | 32 | 36 |
| Recall @ IoU≥0.5 | **11/36 (31%)** | 5/36 (14%) |
| FP /10min @ IoU≥0.5 | **22.2** | 32.8 |
| Boundary error (median) | **1.05 s** | 1.34 s |
| Recall @ IoU≥0.3 | 20/36, 12 FP | 19/36, 17 FP |
| Recall @ IoU≥0.1 | 25/36, 7 FP | 28/36, 8 FP |

**Read.** At loose overlap both arms find roughly the same rallies (25 vs 28 of 36) — but the pickleball weights get the *boundaries* right: strict-IoU recall more than doubles (11 vs 5) and boundary error drops 1.34→1.05s. The badminton arm's segments are longer and blurrier (e.g. 91.5–111.2s spanning past the labeled rally), which inflates loose-overlap recall while failing strict matching. Pickleball is also cleaner upstream: 5% fewer raw detections, a lower teleport-drop rate, fewer sub-threshold noise clusters. Domain-matched weights win on precision and boundary quality at equal recall — as hypothesized.

**Caveats.**
1. **Fixed net_y=210 on zoomed footage** — the net line drifts across the clip, so absolute recall is meaningless; only the A/B delta is meaningful (both arms share the handicap).
2. Labels are "any play", not strict competitive rallies (2026-08-08 caveat still applies).
3. No court X-gate (no 7655 calibration) — adjacent-court noise not filtered.

**Follow-up.**
1. **Make k14 the default weights** for pod/local inference (pod needs the TF 2.15 image or this env, not TF 2.21).
2. Re-run the A/B on clean fixed-mount footage (IMG_7743/7744) with real calibration + court gate — needs the ground-truth labeling pass (benchmark plan step 1).
3. Local GPU at 58 fps makes the RunPod round-trip optional for ≤~30-min footage — prefer local inference for iteration.

---

## 2026-08-16 — First trustworthy benchmark on clean footage: crossing-count alone cannot separate rallies from casual play

**The first eval on genuinely clean fixed-mount footage, against complete hand labels, with both sides blind.** Ground truth: 33 rallies hand-marked on IMG_7743 (11 graded highlight-worthy, 22 ordinary) using the two-pass workflow — mark serve→ball-dead with no judgement, then grade with hindsight (`label_web.py`). The detector ran before labelling and never saw the labels; the labeller never saw the detector's segments.

**Source footage had to be repaired first.** Both IMG_7743.MOV and IMG_7744.MOV carry localized HEVC damage that makes `cv2.VideoCapture` stop silently — a full-video run returned **930 of 121,013 frames with exit code 0**. Repaired with a CFR NVENC re-encode (`-fps_mode cfr -r 30` is load-bearing: passthrough drops frames and shifts every later timestamp). `scripts/pod_infer.py` now aborts when it decodes <98% of the expected frames.

**Setup.** k14 pickleball weights, full 4037s / 121,110 frames (31% visible), real calibration (`IMG_7743_calib.json`, net_y=552 from hand-marked net tape, RMSE 0.85ft), court X-gate derived from the calibration. Scored at IoU≥0.3 against the 33 labels.

| Config | precision | recall | segments proposed |
|---|---|---|---|
| **Shipped defaults** (gap 3.0, min_crossings 3, band 0) | **0.10** | 0.61 (20/33) | 201 |
| Best of a 156-point sweep (min_crossings 9) | 0.25 | 0.45 (15/33) | 60 |
| Best with an added min-duration filter (≥8s) | **0.26** | 0.48 (16/33) | 62 |

**Pass 3 (gap review) is what makes these numbers trustworthy.** 24 of the 181 unmatched detector segments, sampled evenly across the video and stripped of their crossing counts, were hand-judged: **all were junk** — bad serves, idle time, ball-tapping with no exchange. So the labels are not merely sparse; the detector is genuinely over-firing at ~3 segments/minute against ~0.5 real rallies/minute.

**The ceiling is in the signal, not the thresholds.** Tuning doubles F1 (0.17→0.34) and then stops, because the junk is *physically the same event* as a rally — a ball crossing a net. Discriminators that should have worked don't:

| | real rallies | junk segments |
|---|---|---|
| duration (median) | 10.1 s | 4.2 s |
| **crossings per second** | **1.09** | **1.29** |
| ball-tracked frames | 37% | 43% |

Junk has a *higher* crossing rate and *better* ball visibility than real play. Duration is the only separator, and filtering on it buys 0.01 F1. Practice serves and warm-up dinking produce exactly the crossing signature the rule looks for.

**Recall is a second, smaller problem.** Of the 13 rallies missed: 5 had <3 raw crossings inside them (invisible to any threshold — the ball simply wasn't tracked across the net enough), 8 had ≥3 and were lost to clustering/boundary effects (recoverable by tuning).

**CORRECTION (same day, after user review of the pass-3 clips).** The conclusion first drawn from the table above — that junk segments were casual-but-real play, physically identical to a rally, implying a signal ceiling — **was wrong**. It rested entirely on aggregate statistics and never checked *where* the detections were. The user's review forced a recheck: "a lot of them are just people walking, passing the ball back, or dead time."

**Plotting the tracked positions on a frame settled it in one look.** Real rallies plot as clean arcing ball trajectories in a tight column over the near court between the players. Junk plots as a diffuse, structureless cloud over the **adjacent court to the left, the far wall, the barrier netting and the ceiling** — with almost nothing on the near court. The false positives are **hallucinated detections in background clutter**, not real play. Because that cloud straddles the net line, `track_ball` wanders inside it and manufactures crossing bursts. This also explains the paradoxical stats: a distant blob jittering near the net line flips sides constantly, giving junk a *higher* crossings/sec than real play.

**Also checked and found correct: the hand-marked net line (y=552).** It sits above the calibrated far baseline (589), which looks geometrically impossible and was briefly taken as a calibration bug. It isn't. The camera is mounted below net-tape height — the marked tape is below the ground plane's horizon (y=526) — so an elevated object at 22ft legitimately projects above a ground point at 44ft. The homography-derived alternative (y=638) is the net's *base*, and is visibly wrong on the frame. `net_line_y`'s preference for hand-marked points is correct.

**What the correct diagnosis buys.** `court_x_range` is inoperative on this footage: derived from the near-baseline corners it spans x=4..1915 on a 1920px frame and excludes nothing. Replacing it with a **perspective-aware wedge** — the court's x-extent interpolated as a function of image-y, plus a margin — cuts the left adjacent-court cluster and 43% of all detections.

| config | precision | recall | F1 |
|---|---|---|---|
| shipped (x-range gate, min_crossings 3) | 0.10 | 0.61 | 0.17 |
| court wedge +80px, min_crossings 3 | 0.12 | 0.52 | 0.19 |
| **court wedge +80px, min_crossings 7** | **0.31** | 0.45 | **0.37** |

**Still unsolved.** Much remaining junk sits in the column *directly above* the near court, where no spatial gate separates it from real play. The distinguishing feature there is **trajectory coherence** — real balls trace smooth parabolic arcs, junk jumps incoherently — so the indicated next experiment is a velocity/smoothness constraint in `track_ball` (its `max_jump=150` px/frame is permissive enough to let the tracker roam the cloud), not another count threshold.

**Method note worth keeping:** aggregate statistics could not distinguish "casual play looks like a rally" from "the detector is hallucinating in the background"; a scatter plot of detections on the frame distinguished them immediately. Plot before theorising.

**Follow-up.**
1. Implement the perspective-aware court wedge in `src/calib.py` (replacing/alongside `court_x_range`) and re-score.
2. Add a trajectory-smoothness constraint to `track_ball` and re-score.
3. Raise `min_crossings` from 3 to ~7 and settle the long-standing inconsistency.
4. Repeat the benchmark on IMG_7744 (repaired, side-on angle) to see whether the conclusion is angle-dependent.

---

## 2026-08-16 (later) — Capped trapezoid gate works; masking before inference does NOT

Follow-on to the same 33-label IMG_7743 benchmark. All rows: k14 weights, hand-marked net (y=552), IoU≥0.3.

| config | precision | recall | segments |
|---|---|---|---|
| shipped (flat x-interval, min_crossings 3) | 0.10 | 0.61 (20/33) | 201 |
| **capped trapezoid, min_crossings 6** | **0.29** | **0.61 (20/33)** | **69** |
| masked-at-inference + trapezoid, min_crossings 6 | 0.20 | 0.52 (17/33) | 83 |

**The gate shape that works** follows the court's perspective taper (not a straight-sided trapezoid: the taper is strongly non-linear, and a straight shape is still ~half the frame wide at net-line height, exactly where the adjacent court sits — measured precision 0.18 vs 0.29), widens above the far baseline by ~0.5 of the far width (a ball hit high *near the camera* is high in the image but still horizontally wide), and is **hard-capped** ~0.7 court-heights above the far baseline.

**The cap raises recall, which was not expected.** Spurious ceiling/light-fixture detections were hijacking `track_ball` *inside* real rallies — it would jump to a fixture, lose the ball, and the rally would lose crossings and fall under threshold. So the gate does double duty: it drops bad segments *and* protects the tracker during good ones. A fully-open cone recovers the cut detections, finds the same rallies, and only loses precision — width was never the constraint, height was.

**Masking before inference is worse than filtering after** (tested because it should in principle stop hallucinations at the source). Detection rate fell 31%→22% of frames and three real rallies were lost. The hard mask edge is a high-contrast boundary the model never saw in training, and a half-blacked frame is out of distribution — consistent with the frame-edge false positives seen in the preprocessing experiment. **Conclusion: filter geometrically after inference; do not mask the input.**

**Generalisation is unproven and one part is known to break.** The trapezoid outline derives from the calibration, so it adapts to any camera angle. The *cap* is expressed as a fraction of the court's image height, which scales with camera elevation: on IMG_7652 (higher mount, court 717px tall vs 385px) it lands 280px above the top of the frame, silently disabling itself and leaving 78% of the frame open. A cap defined in real ball height would transfer — the marked net tape is a free height ruler (0.86 m ≈ 86 px at the net's depth on 7743, so ~100 px/m). Untested elsewhere: IMG_7744 has a calibration but no labels; IMG_7655 has 36 labels but no calibration; IMG_7652 is zoom-compromised so one homography does not hold.

**Found while checking generalisation: IMG_7652's net line is wrong**, ~130px too low. Its calibration has no `net_image_points`, so `net_line_y` fell back to the homography-derived line — which returns where the net's *base* meets the floor, never its tape. That is a bias, not noise, and it silently corrupts every crossing count from that calibration. `net_line_y` now warns.

---

## 2026-08-17 — PIC-1: the recall ceiling is a mid-session camera bump, not a detection problem

**Hypothesis (going in).** PIC-1's own framing (occlusion / motion blur / low contrast / ball too small) assumed the *detector* was failing during the 13 missed rallies. Checked this by categorizing the misses first, then rendering the actual footage with detections and the net line drawn on — the same method that cracked the earlier false-positive question.

**Setup.** `IMG_7743_fixed.mp4`, `IMG_7743_predictions_k14.csv`, `IMG_7743_calib.json` (`net_y=552`), shipped config (`court_wedge`, `min_crossings=6`, `band=0`). Scored at IoU≥0.3 against the 33 labels.

**Step 1 — categorize the 13 misses by time, not just by crossing count.** Listing all 33 labels as hit/miss in chronological order:

| range | hits | misses |
|---|---|---|
| t=147–2841s (labels 0–21) | 20/22 | 2 (label#3 @475s, label#19 @2378s — isolated) |
| t=2950–3993s (labels 22–32) | 0/11 | **11/11 — every single rally in the last ~18 minutes of the session** |

This is not a scattered pattern. Something changes hard at a single point around t≈2850–2860s and nothing after it is ever detected again, regardless of gate/threshold.

**Step 2 — ruled out band (net hysteresis) as the fix**, since several of the 11 had decent visibility (41–62%, in line with the rest of the video) but almost no registered net crossings (0–2) — the ADR-042 dink-hovering signature. Swept `band` 0→40px × `min_crossings` 3/4/6 (28 configs): **band recovers zero of the 13 misses at any setting, and actively destroys recall on the other 20** (0.61 → as low as 0.00 at band=40). Rejected.

**Step 3 — rendered raw + tracked detections with the net line drawn on, inside label#22 (2949.8–2965.9s, quality-1/highlight).** The tracked `y` sequence shows a real, coherent ball bouncing repeatedly near the net (`y` oscillating 340↔530 many times over 16s — a genuine fast net exchange) but almost never reaching `net_y=552` — only one clean crossing registers. Pulling the actual frame at the one moment it *did* cross (t=2953.70) and zooming on the net: **the ball sits right on the visible net tape, but the calibrated `net_y=552` line is drawn ~50px below it** — visibly wrong. The same check on an early *hit* rally (t=597.9, t=672.1) shows `net_y=552` landing exactly on the net tape — correct there.

**Step 4 — confirmed this is the camera, not the net sagging, and found the exact moment.** Compared clean (no-ball) crops of the net at the same x-position, early vs. late: at t=680 the net tape lines up with `net_y=552`; at t=2900/3500/3990 it sits visibly higher in the frame, a gap that doesn't change across the whole tail (rules out gradual net-tape sag, which would keep growing). Bisecting between the last hit (t=2841) and the first shifted check (t=2900) in ~10s steps: **the shift happens in a 2-second window, t=2858→2860** — a discrete event, not a drift. Far-wall signage (DÉFI logo, banner) sits in the same pixel position before and after, which rules out a camera *tilt* (that shifts near and far objects together); a near-field-only shift is the signature of a camera *translation* — i.e. **the camera was physically bumped or nudged around t≈2859s**, close enough to the net to shift its image position a lot while barely moving the distant back wall.

**Step 5 — measured the new net position and validated the fix.** Sampled pixel brightness along vertical strips near the net post at t=3500 (post-shift): net tape sits at `y≈496–503`, call it 500. Re-scored each of the 11 tail labels' raw crossing count with `net_y=500` instead of 552: **9 of 11 immediately clear `min_crossings=6`** (crossings jump from 0–3 to 5–13 per window). Running the *full* 33-label scoring with a piecewise `net_y` (552 before t=2859, 500 after, everything else — gate, thresholds — unchanged):

| config | precision | recall | segments |
|---|---|---|---|
| shipped (`net_y=552` throughout) | 0.29 | 0.61 (20/33) | 69 |
| **piecewise `net_y` (552 / 500 at t=2859)** | 0.33 | **0.85 (28/33)** | 84 |

Still missed: label#3, #19 (pre-shift, see below), #28, #30, #31 (post-shift, likely needs the full geometry re-derived, not just `net_y` — see Follow-up).

**The two pre-shift misses (label#3 @475s, label#19 @2378s) are a different, smaller issue.** Both already have enough raw crossings (9 and 7, over `min_crossings=6`) but `cluster_crossings`' `gap_sec=3.0` boundary splits real play into fragments that don't line up with the label window (label#3: a real 7-crossing segment exists at 473.4–480.6s, overlapping only 4.8 of the label's 14.3s). This is the already-known `gap_sec` rally-boundary tradeoff (`[[project-tracknet-false-positive]]` 2026-08-16 entry, real-vs-fake serve-pause problem) — not new, and not the dominant cause.

**Conclusion.** The 13-rally recall ceiling is **not** a detection failure (occlusion/blur/contrast/size, PIC-1's original hypothesis) for 11 of 13 cases. **The dominant, named cause: the camera was physically bumped at t≈2859s** (47 minutes into a 67-minute session), shifting the net's image position by ~50px and silently invalidating `net_y=552` for the rest of the recording. TrackNet kept detecting the ball fine throughout (visibility in the tail is 41–62%, normal for this footage) — the crossing *logic*, not the detector, broke. No amount of `min_crossings`/`band`/gate tuning downstream of a wrong `net_y` can recover this, which is exactly why PIC-1 observed "no amount of adjusting settings brings them back." This is a **capture-side** cause — filed as ADR-049.

**Follow-up.**
1. **Fix (recommended, not yet built):** detect the shift automatically (e.g. a periodic frame-diff or feature-match check against the calibration reference frame) and split the session at t≈2859s into two calibration regions; re-run `calibrate.py` on a post-shift frame for the second region rather than reusing a single rough `net_y=500` guess (this validation only patched `net_y`, not the full homography/`court_wedge`, which is why precision only moved 0.29→0.33 instead of further — the wedge gate is still geometrically stale for the tail, likely explaining most of the 84 vs. 69 segment growth).
2. **Mount hardening (capture-side, ADR-049):** a bumped camera is now confirmed to happen mid-session and to be catastrophic for this pipeline (kills every subsequent rally) — worth a physically stiffer mount and/or a start/end-of-session calibration-frame check as a matter of course.
3. label#3/#19's `gap_sec` boundary issue is separate and smaller-scale (2 of 33 labels) — worth revisiting alongside the existing open `gap_sec` finding, not urgent on its own.
4. `label#28`, `#30`, `#31` still miss even under the rough piecewise fix — `#30` in particular has genuinely low visibility (22%, vs ~50% for the rest of the tail) and may have an additional real detection-difficulty cause; worth a second look once a proper post-shift calibration exists.

---

## 2026-08-17 (later) — Real split calibration for IMG_7743: recall 0.61 → 0.91; found and fixed a `calibrate_web.py` regression

**Follow-up to PIC-1/PIC-29.** The rough `net_y≈500` patch above was a proof of concept, not a real calibration. Built the real thing: split `IMG_7743_fixed.mp4` at t=2900s (safely inside the gap between the last pre-bump rally and the first post-bump one) into `IMG_7743_prebump_0-2900s.mp4` and `IMG_7743_postbump_2900s-end.mp4`, split `IMG_7743.jsonl` the same way (postbump labels re-offset by −2900s), reused the existing calibration for the pre-bump half (same camera position, unchanged), and had the user click a fresh 12-point + 2-net calibration for the post-bump half via `calibrate_web.py`.

**Found a real bug while doing this.** The first save came back at **30.3 ft RMSE** — wildly bad, resembling ADR-035's original "mis-ordered clicks" failure (28.2 ft). Investigated instead of re-clicking blind: `calibrate.py`'s interactive tool calls `solve_assignment()` (the ADR-035 order-independent solver) before `compute_calibration()`, but **`calibrate_web.py`'s `/save` handler skips straight to `compute_calibration()`** — the order-independent fix never made it into the browser tool when it was built. Re-ran the user's *exact same clicks* through `solve_assignment()` by hand: RMSE dropped to **0.69 ft**, in line with the original calibration's 0.85 ft. The clicks were fine; the tool was silently reintroducing a bug that was already fixed once, for a different entry point. Fixed `calibrate_web.py` to match `calibrate.py` (one line: call `solve_assignment` before `compute_calibration`), 73 tests still pass, no test previously covered this path (`calibrate_web.py` has no test file at all — untested code, which is how the regression shipped unnoticed).

**Result, scoring each half independently against its own calibration and labels** (same shipped config: `court_wedge`, `min_crossings=6`, `band=0`, reusing the existing `IMG_7743_predictions_k14.csv` sliced by time — no re-inference needed):

| | net_y | calib RMSE | segments | precision | recall |
|---|---|---|---|---|---|
| prebump (0–2900s, 22 labels) | 552.0 | 0.85 ft | 69 | 0.29 | **20/22 (0.91)** |
| postbump (2900s–end, 11 labels) | 494.2 | 0.69 ft | 22 | 0.45 | **10/11 (0.91)** |
| **combined (33 labels)** | — | — | 91 | **0.33** | **30/33 (0.91)** |

Recall clears the PRD's ≥0.90 target for the first time. This is a real jump over the rough patch's 28/33 (0.85) — a proper post-bump calibration recovers `label#28` and `#31` that the single hand-patched `net_y` missed, leaving only `label#30` (22% visibility in-window, a genuinely harder detection case, unrelated to calibration) plus the two pre-bump `gap_sec` boundary misses (`label#3`, `#19`) already characterized above.

**Conclusion.** Confirms PIC-1's diagnosis end to end: the 13-rally recall ceiling was ~entirely a stale-calibration problem, not a detection-quality problem. Per-segment recalibration is sufficient, no model or gating change was needed.

**CORRECTION (same day): the "recall clears the PRD ≥0.90 target" claim above was wrong — it used the wrong IoU threshold.** `TECH_SPEC.md` §11 specifies matching at **IoU≥0.5**, but this entry (and every other IMG_7743 number in this file since the 2026-08-16 baseline) was scored at **IoU≥0.3**, a looser bar adopted informally and never reconciled with the spec. Re-scored the same segments/labels at the actual spec'd threshold:

| IoU threshold | single stale calib (before) | split, real calib (after) |
|---|---|---|
| 0.3 (used above, and throughout this file) | 0.29 precision / 0.61 recall (20/33) | 0.33 / **0.91** (30/33) |
| **0.5 (the actual TECH_SPEC §11 spec)** | 0.25 / 0.52 (17/33) | 0.29 / **0.79** (26/33) |
| 0.7 | 0.09 / 0.18 (6/33) | 0.13 / 0.36 (12/33) |

At the real threshold, recall is **0.79, not 0.91**, and does **not** clear the ≥0.90 target. The underlying finding is unchanged and still large (0.52→0.79 recall from calibration alone) — only the "target cleared" claim was wrong. **Every prior IMG_7743 number in this file (the 2026-08-16 baseline, the capped-trapezoid/min_crossings sweep, the band sweep) was also scored at IoU≥0.3**, so they're mutually consistent, just all looser than `TECH_SPEC.md`'s documented bar. Not yet reconciled project-wide — flag any future "recall/precision" number in this file as IoU≥0.3 unless stated otherwise, until someone re-scores the whole benchmark history at 0.5.

**Follow-up (updates PIC-29).**
1. Two of PIC-29's four checklist items are now done: per-segment calibration works (proven by hand, two calibration files + a manual time-sliced scoring script) and the real post-shift calibration beats the rough-patch baseline on both precision and recall. **Still not built:** automatic drift detection, and wiring per-segment calibration into `src/tracknet.py`/`src/cut.py` itself rather than a one-off script — today this requires manually splitting the video/labels and running two separate scoring passes.
2. `calibrate_web.py` has no test coverage at all — worth a regression test asserting it calls `solve_assignment` before `compute_calibration`, so this specific bug can't silently reappear a third time.
3. Precision (0.33 combined) is still well short of a usable product — this experiment only touched calibration/net_y; the background-clutter false-positive problem (`EXPERIMENTS.md` 2026-08-16) is untouched and still the binding precision constraint.

---

## 2026-08-17 (later) — First second-camera-angle scored benchmark: IMG_7744

**PIC-11.** Every number this project has produced, including everything above, came from one single camera angle (IMG_7743). Built a real hand calibration for IMG_7744 (`calibrate_web.py`, 12 court + 2 net points — the order-independent-solver fix from earlier today applies here too) and a real two-pass hand-labelling session (`label_web.py`) from scratch, since neither existed before today.

**Calibration: 1.60 ft RMSE**, worse than IMG_7743's 0.85 ft or the same day's `pb_draft_cup` calibration (0.34 ft, below). Broken down: 11 of 12 points fit to ~0.36 ft (as good as anything else calibrated this session), but the near-right corner alone is 5.42 ft off — **the camera's framing cuts that corner off the frame at every timestamp** (confirmed fixed-mount, not timestamp-dependent), so it had to be estimated outside the visible image. Accepted as the honest ceiling given the framing, same call as IMG_7743's lens-distortion floor (`[[project-camera-lens-distortion]]`).

**Labelling: 10 rallies** (2 highlight-worthy, 8 ordinary), covering the first ~21 minutes of the 38.9-minute video — the labeller stopped there because the rest of the video only has play on the adjacent court, not ours.

**Note found along the way: `label_web.py` had its own real bug**, unrelated to the `calibrate_web.py`/`solve_assignment` one from earlier today. It used a single-threaded `HTTPServer`; the `/video` streaming endpoint's blocking write loop over the multi-GB file could (and did, once, live) wedge the entire server so a later `/save` POST queued forever and never completed — labelled rallies were lost once already before this run. Fixed by switching to `ThreadingHTTPServer` (`daemon_threads = True`). No test coverage existed for this either.

**Inference:** full-video TrackNet, local GPU, 70,002/70,004 frames (99.997%), 38.1 min at 30.6 fps — noticeably slower than IMG_7743's ~58 fps on the same hardware; not investigated (could be thermal, could be a colder cache, could be something about this video specifically).

**Scored** (shipped config: `court_wedge`, `min_crossings=6`, `band=0`, `gap_sec=3.0`):

| | segments | precision | recall |
|---|---|---|---|
| IoU≥0.3 | 24 | 0.29 | 0.70 (7/10) |
| **IoU≥0.5 (the real spec)** | 24 | **0.25** | **0.60 (6/10)** |

**Conclusion.** In the same ballpark as IMG_7743 (0.25–0.29 precision on both), which is a mildly reassuring sign the pipeline's precision problem isn't specific to one camera/venue. Recall is lower here (0.60 vs. IMG_7743's 0.79 post-calibration-fix) — plausibly explained by the worse calibration (1.60 ft vs 0.85 ft) feeding a less accurate `court_wedge`/`net_y`, plausibly just a smaller, noisier sample (10 labels vs 33). Not enough data yet to tell which.

**Follow-up.**
1. PIC-11 substantially done: real calibration + real labels + a real scored number now exist for a second camera angle. Not fully closed — the calibration's near-right-corner gap and the small label count (10, vs IMG_7743's 33) limit how much confidence to put in the cross-camera comparison above.
2. `label_web.py`'s threading fix should get the same regression-test treatment as `calibrate_web.py`'s `solve_assignment` fix (both bugs shipped with zero test coverage on these tools).
3. The 30.6 fps vs 58 fps inference speed gap is unexplained — worth a look if local-GPU throughput becomes a bottleneck later, not urgent now.

---

## 2026-08-17 (later still) — IMG_7744's false positives are real exchanges, not hallucinated clutter — a different failure mode than IMG_7743's

**Watched all 14 of IMG_7744's within-labelled-region false positives at real playback speed** (cut to individual padded clips, `clips/IMG_7744_fp_review/`, watched end to end — not stills; this project already got burned once trusting stills for a rally-vs-not call, see the 2026-08-16 IMG_7743 correction). Still frames at each segment's midpoint had already hinted at this (real balls/players visible near the net, not empty background), but per house method that's a lead, not a verdict, until someone actually watches it.

**Verdict (user, direct playback): most of the 14 are real ball exchanges, but almost none are real rallies — they're quick exchanges and failed return-of-serve attempts.**

**This is a different root cause than IMG_7743's diagnosed false-positive problem.** IMG_7743 (2026-08-16) traced its false positives to TrackNet *hallucinating* ball-shaped detections in background clutter (adjacent court, wall, ceiling fixtures) — no real ball was there at all, and the fix was geometric (`court_wedge`). IMG_7744's false positives are the opposite: **the ball is real, the crossings are real, the court is right — the exchange itself just didn't develop into what a human would call a rally.** No geometric gate, size filter, or confidence threshold can tell "6 real crossings from a failed serve return" apart from "6 real crossings from a real rally," because both are literally the same signal (a ball legitimately going back and forth over the net) at the same location. `min_crossings=6` was tuned exactly to suppress this class of thing (ADR-028's original "courtesy-return" concern, ADR-048's tuning) and evidently isn't high enough here — these exchanges clear 6+ real crossings before dying.

**This is the already-known, previously-unsolved "warmup/real-rally distinction" problem, now with a second confirmed instance.** `[[project-tracknet-false-positive]]`'s 2026-08-16 entries flagged this same gap on IMG_7743 (serve-pickup-vs-serve, `gap_sec` boundary ambiguity) and concluded it needs "a genuine serve-start signal... crossing-gap clustering fundamentally can't distinguish [this] from timing alone." IMG_7744 confirms the same ceiling on a second camera, with cleaner evidence (direct video confirmation of *what kind* of real exchange these are, not just a boundary-fragmentation guess).

**Conclusion.** IMG_7744's precision problem (0.25) is not, or not only, IMG_7743's problem (background-clutter hallucination). It looks more like a rally-*completeness*/duration problem — real crossings from real but abortive exchanges. `min_crossings` and geometric gating (`court_wedge`, `PIC-2`'s blob filtering, `PIC-3`'s trajectory smoothness) target the hallucination failure mode and won't touch this one.

**Follow-up.**
1. Filed as a new issue (not folded into PIC-2/PIC-3, which target a different cause): distinguishing real rallies from quick/failed exchanges needs a different signal than crossing count or geometry — candidates: minimum sustained-exchange duration tuned specifically for this (distinct from `gap_sec`, which controls clustering gaps not minimum length), rally-length distribution modeling, or point-outcome signals (players resetting position, a clear dead-time pause after) rather than trying to classify the exchange itself.
2. Worth checking whether IMG_7743's remaining (unexplained) false positives, post-`court_wedge`, are more of *this* failure mode rather than more hallucination — the two projects' precision ceilings might be the same problem wearing two different hats.

---

## 2026-08-17 (later still) — Third camera scored: pb_draft_cup, precision holds in the same 0.25–0.29 band

**PIC-11 follow-on.** Calibrated (`calibrate_web.py`, 12 court + 2 net points — 0.34 ft RMSE, the best of the three videos scored so far), hand-labeled (`label_web.py`, 7 rallies over the first ~10.4 minutes), and TrackNet-inferred (local GPU, 18,735/18,736 frames). Scored against the shipped config (`court_wedge`, `min_crossings=6`, `gap_sec=3.0`, `band=0`) — same recipe as IMG_7743/IMG_7744, one-off script (not yet a committed CLI path — see the open follow-up in the 2026-08-17 IMG_7743 split-calibration entry above about wiring `court_wedge` into `src/cut.py` directly).

**Expected:** something in the same ballpark as the other two videos, since neither showed camera-specific behavior so far.

| | net_y | segments | labels | precision | recall |
|---|---|---|---|---|---|
| IoU≥0.3 | 457.7 | 22 | 7 | 0.32 | 1.00 (7/7) |
| **IoU≥0.5 (spec)** | 457.7 | 22 | 7 | **0.27** | **0.86 (6/7)** |
| IoU≥0.7 | 457.7 | 22 | 7 | 0.18 | 0.57 (4/7) |

**Conclusion.** Confirms the cross-camera pattern already suspected from two data points: precision sits in a tight 0.25–0.29 band across three different cameras/venues (IMG_7743 0.29, IMG_7744 0.25, pb_draft_cup 0.27) regardless of recall, which swings much more (0.60–0.86). Precision looks like a property of the pipeline/gating logic itself, not something a specific camera's calibration or footage quality is driving. Recall here is the highest of the three, but the label count (7) is the smallest — treat it as a rough read, not a tight one.

**Follow-up.**
1. Not yet FP-reviewed at real playback speed the way IMG_7744 was — unknown whether pb_draft_cup's false positives are hallucinated clutter (IMG_7743's mode) or real abortive exchanges (IMG_7744's mode), or a third thing. Worth doing before drawing conclusions about which fix path (geometric gating vs. rally-completeness signal) has the bigger cross-camera payoff.
2. Reinforces that the two already-open precision follow-ups (IMG_7743's post-`court_wedge` residual FPs, IMG_7744's rally-completeness problem) are worth prioritizing over further per-camera calibration work — three cameras in, calibration/recall keeps improving per-video but precision hasn't moved.

---

## 2026-08-17 (later still) — PIC-2 spike: blob size and confidence do NOT separate real balls from clutter on IMG_7743 — rejected

**PIC-2.** `scripts/pod_infer.py` has recorded each detection's blob size (`W`, `H`) and peak model confidence (`Conf`) since 2026-08-16, but nothing downstream read them — `src/tracknet.py` parsed only `X`/`Y` and hardcoded every candidate's confidence to `1.0`. Hypothesis: an adjacent/far-court ball renders smaller than one on our own court, and a background hallucination (wall texture, netting) should score lower confidence than a real ball — so these two already-computed, already-discarded numbers might cut false positives with no new model.

**Built** (fail-then-pass evidence in `tests/test_tracknet.py`, 6 new/updated tests, full suite 83/83 green): `load_predictions` now parses `W`/`H`/`Conf`, returning `None` for older CSVs or invisible frames rather than crashing or inventing a value. `rally_segments_from_predictions` gained `min_ball_px`/`min_conf` (both default `None` — off, zero behavior change for existing callers) applied alongside `court_wedge`, and no longer hardcodes confidence to `1.0` downstream.

**Regenerated** `IMG_7743_predictions_k14.csv` with the new columns (local GPU, 121,110/121,111 frames, 35.2 min at 57.3 fps — old file predated the code change that records them). Verified the rerun is faithful before trusting it: identical X/Y positions to the old file for every sampled row (same model, same video, deterministic), and the `(min_ball_px=None, min_conf=None)` row below exactly reproduces the already-documented baseline (0.29/0.79).

**Expected:** some real separation — the whole premise of the spike.

**Step 1 — do the two groups' distributions even look different?** Tagged every visible detection across the full video as "inside one of the 33 labeled rallies" or "outside" (absolute time, same 33 labels used throughout this project), split, and compared:

| | size (max(w,h), px) — median | confidence — median |
|---|---|---|
| in-rally (n=5,160) | 15.0 | 0.642 |
| outside (n=31,866) | 15.0 | 0.627 |

Size: identical medians, heavily overlapping IQRs. Confidence: a 0.015 gap between medians, smaller than either group's own spread (IQR ≈0.10 wide). Bad sign before even trying thresholds.

**Step 2 — sweep real thresholds against the 33 labels anyway** (split pre/post camera-bump, same recipe as the 2026-08-17 split-calibration entry, IoU≥0.5):

| min_ball_px | min_conf | precision | recall | matched |
|---|---|---|---|---|
| – | – | 0.286 | 0.788 | 26/33 |
| – | 0.55 | 0.303 | 0.606 | 20/33 |
| – | 0.58 | 0.346 | 0.545 | 18/33 |
| 8.0 | – | 0.307 | 0.697 | 23/33 |
| 12.0 | – | 0.321 | 0.545 | 18/33 |
| **12.0** | **0.58** | **0.347** | 0.515 | 17/33 |

The best precision found anywhere in the sweep (0.347, `min_ball_px=12, min_conf=0.58`) costs 8 of the 26 currently-matched rallies to gain 6 points of precision — every combination trades recall away faster than it buys precision, and none beats the geometry-only baseline (0.286/0.788) on balance.

**Conclusion — rejected.** Neither blob size nor peak-detection confidence, as this TrackNet checkpoint currently computes them, separates real ball detections from background clutter on IMG_7743. The two numbers cluster in nearly the same range whether or not a real rally is happening, so any floor on either one cuts real detections almost as fast as it cuts junk. `court_wedge` (geometry) remains the whole precision story so far — this spike doesn't add to it. Definition of done from the ticket is met: answer is no, with numbers, not a shrug.

**Follow-up.**
1. `min_ball_px`/`min_conf` are kept in `rally_segments_from_predictions` (tested, off by default) rather than reverted — the mechanism is sound and cheap to keep even though this footage doesn't benefit; a different camera/detector combination could still get value from it later.
2. Doesn't touch the two open, higher-confidence precision leads: IMG_7743's post-`court_wedge` residual FPs (still uncharacterized) and IMG_7744's rally-completeness problem (PIC-31) — this result is a negative finding, not a redirect toward a specific fix.
3. Worth a real cause for *why* confidence doesn't separate the groups, if this gets picked up again — one candidate: the confidence value is the peak pixel probability within the model's own thresholded blob mask, which is somewhat self-selecting (a weak blob might not pass the >0.5 threshold to become a detection at all), which could compress the range for anything that clears detection regardless of whether it's a real ball.

---

## 2026-08-18 — Fourth camera scored: brickwall. Highest raw precision yet (0.59), but rally density explains most of it

**Setup.** `brickwall_pro_series_finals.mp4`, indoor tournament play, 25.2 min. Screened with the new `scripts/check_drift.py` before any manual work: 0.2 px total camera travel over the whole file — the most stable footage in the project. Converted 60→30 fps CFR (`videos/brickwall_30fps.mp4`, 45,397 frames, full decode verified). Calibrated with `calibrate_web.py`: **0.345 ft RMSE**, the best in the project alongside pb_draft_cup (0.341), both net-tape points marked. Hand-labeled with `label_web.py`: 33 rallies, graded. TrackNet inference on local GPU with `--calib` court masking (mask kept 53% of frame), 45,396/45,397 frames. Scored with the shipped config (`court_wedge`, `gap_sec=3.0`, `min_crossings=6`, `band=0`).

**Expected:** precision in the 0.25–0.29 band the three previous cameras all landed in.

| | segments | labels | precision | recall |
|---|---|---|---|---|
| IoU≥0.3 | 44 | 33 | 0.73 | 0.97 (32/33) |
| **IoU≥0.5 (spec)** | 44 | 33 | **0.59** | **0.79 (26/33)** |
| IoU≥0.7 | 44 | 33 | 0.50 | 0.67 (22/33) |

Precision more than doubled against every previous camera. Recall (0.79) exactly ties IMG_7743's post-fix best.

**Before treating that as the precision ceiling breaking, the obvious confound was checked — and it is large.** brickwall is a structurally different kind of footage from the other three:

| video | rallies | mean rally | **% of video that is live rally** |
|---|---|---|---|
| IMG_7744 | 10 | 9.4s | 4.0% |
| IMG_7743 | 33 | 10.8s | 8.8% |
| pb_draft_cup | 7 | 11.0s | 12.3% |
| **brickwall** | 33 | **21.8s** | **47.4%** |

Nearly half of brickwall is live play, in rallies twice as long as anyone else's. Both facts inflate precision mechanically: a spuriously-emitted segment is far more likely to land on real play when real play is everywhere, and a long label is easier to cover at IoU≥0.5 than a short one.

**Quantified with a null model.** For each video, the real predicted segments were re-placed uniformly at random (same count, same duration distribution, 400 trials) and scored the same way. That "chance precision" is what each video's density hands out for free:

| video | precision | chance precision | lift over chance |
|---|---|---|---|
| IMG_7744 | 0.25 | 0.02 | 13.7× |
| pb_draft_cup | 0.27 | 0.05 | 5.8× |
| **brickwall** | **0.59** | **0.14** | **4.3×** |

**Conclusion. The 0.59 is real but is not evidence that the precision problem is solved — measured against chance, brickwall is the *worst* of the three, not the best.** The pipeline is doing less discriminative work here than on footage where rallies are sparse; it simply gets more credit for it. The cross-camera "precision pinned at 0.25–0.29" reading from 2026-08-17 is not overturned. What this run does overturn is the assumption that raw precision is comparable across videos at all — it is not, unless rally density is held roughly constant, which it was for the first three (4–12%) and is not for this one (47%).

**Caveat on the lift column:** IMG_7744's 13.7× rests on a chance estimate of 0.02 from only 10 labels, so the exact ordering of the lift figures is not tight. The direction — brickwall's raw precision is substantially density-inflated — does not depend on that ordering.

**Method note.** The scoring script was validated by reproducing the already-published IMG_7744 (0.25 / 0.60, 6/10) and pb_draft_cup (0.27 / 0.86, 6/7) numbers exactly through the same code path, before brickwall's numbers were trusted.

**Follow-up.**
1. brickwall's 18 false positives at IoU≥0.5 have not been reviewed at playback speed — unknown whether they are IMG_7743's hallucinated clutter or IMG_7744's real-but-abortive exchanges (PIC-31). Same open question as pb_draft_cup.
2. The 7 missed rallies are mostly graded 2 (ordinary): rallies 4, 12, 19, 20, 23, 25 are quality 2, rally 22 is quality 1. Worth checking whether ordinary/lower-intensity play is systematically harder, since that would be a different miss mode than the camera-bump one.
3. **Past cross-camera precision comparisons should be re-read with density in mind**, including the 2026-08-17 conclusion that precision is a pipeline property. That conclusion happened to compare three videos of similar density (4–12%), so it is probably safe — but it was never checked, and this run shows the comparison is not automatically valid.

---

## 2026-08-18 (later) — brickwall's "false positives" are mostly fragments of real rallies: a third, distinct failure mode

**Prompted by an operator observation** that brickwall's exchanges are the highest-quality of any footage supplied so far — almost all sustained, competitive points. That is objectively visible as rally *duration* (21.8s mean vs ~10s on all three earlier videos); it is not visible in the quality grades (brickwall 36% grade-1 vs IMG_7743 33%), because grading is relative within a session and cannot express cross-video quality. The observation reframed the question: on footage that is half live rally with long points, what actually *are* the 18 false positives?

**Anatomy of the 18 false positives at IoU≥0.5** (each FP segment classified by how much of it falls inside any labeled rally):

| kind | count |
|---|---|
| entirely inside a labeled rally (fragment) | **10** |
| partial / boundary overlap | 2 |
| genuine dead-time false positive | 6 |

**And every one of the 7 "missed" rallies contains a fragment or partial segment.** Rallies 4, 19, 22, 23, 25 each have one or two segments sitting entirely inside them; 12 and 20 have partial ones. The detector found all 33 rallies. It split the long ones into pieces, so no single piece reached IoU≥0.5 — and each rally was then charged **twice**: once as a miss, and once (or twice) as a false positive.

**Root cause: `gap_sec=3.0` is too tight for 21.8s rallies.** It was tuned on IMG_7743 (ADR-048), whose rallies average 10.8s. A long point contains lulls — lobs, slow dink exchanges, brief detection dropouts — that exceed 3.0s, so `cluster_crossings` cuts the rally in two.

**Confirmed by sweeping `gap_sec`** (IoU≥0.5, everything else at shipped defaults):

| gap_sec | brickwall prec / recall | pb_draft_cup | IMG_7744 |
|---|---|---|---|
| **3.0 (shipped)** | 0.59 / 0.79 (26/33) | 0.27 / 0.86 | 0.25 / 0.60 |
| **4.0** | **0.68 / 0.91 (30/33)** | 0.22 / 0.71 | 0.21 / 0.60 |
| 5.0 | 0.55 / 0.67 | 0.24 / 0.71 | 0.06 / 0.20 |
| 6.0 | 0.54 / 0.58 | 0.11 / 0.29 | 0.09 / 0.30 |

Precision and recall rise **together** on brickwall at 4.0 — the signature of merging fragments rather than trading one metric for the other. Mechanism verified directly: 4 segments at gap=4.0 swallow more than one gap=3.0 segment, total covered time grows 693s → 785s, and merging also lifts several clusters over the `min_crossings=6` bar (new segments at 6–7 crossings). Segment count coincidentally stays at 44 because merges and promotions cancel out.

**Do NOT ship `gap_sec=4.0`.** It is a sharp, video-specific optimum: it degrades both other cameras (pb_draft_cup 0.27→0.22, IMG_7744 0.25→0.21), and brickwall itself collapses by 5.0. The narrow window is mechanically explainable — at 47% rally density the dead gaps *between* rallies are short, so there is only a thin band where the gap bridges within-rally lulls without bridging between-rally ones.

**Conclusion — this is a third failure mode, distinct from the two already logged.** IMG_7743's is hallucinated clutter (geometric, fixed by `court_wedge`). IMG_7744's is real-but-abortive exchanges (PIC-31, needs a rally-completeness signal). This one is **long rallies fragmented by a clustering gap tuned on shorter ones** — a parameterization problem, not a detection problem. The real lesson is that a single global `gap_sec` cannot serve footage with different rally-length distributions; it wants to scale with observed rally length, or be set per venue.

**The density caveat still stands after the fix.** Recomputed chance-adjusted: gap=3.0 gives 0.59 raw / 4.3× lift; gap=4.0 gives 0.68 raw / 4.5× lift. Even with fragmentation repaired, brickwall's lift over chance stays below pb_draft_cup (5.8×) and IMG_7744 (13.7×). Both things are true at once — fragmentation was really costing real accuracy, *and* brickwall's raw numbers still overstate the pipeline relative to sparser footage.

**Follow-up.**
1. The 6 genuine dead-time false positives are the ones worth watching at playback speed — notably a 40.0s segment at 1290–1330s carrying 66 crossings, which is far too sustained to be clutter and may be unlabeled real play rather than a true false positive.
2. An adaptive or per-venue `gap_sec` is now a concrete, evidence-backed proposal rather than a guess. Not yet designed or filed.
3. This result is unreviewed — it changes the read on brickwall and adds a failure mode, and has not been through adversarial review.

---

## 2026-08-18 (later still) — brickwall false positives reviewed at playback speed: only 2 of 44 segments are actually wrong

**Method.** All 6 of brickwall's dead-time false positives were cut as clips and judged by the operator at real playback speed, per the project rule that a rally-vs-dead-time call is not a verdict until someone watches it. The operator supplied not just verdicts but *true crossing counts*, which is what made the diagnosis below possible.

**Verdicts:**

| clip | flagged span | counted | operator verdict |
|---|---|---|---|
| fp1 | 02:48–02:55 | 6 | **junk** — only 3 real crosses; player tossing the ball, its image-y swings across the net line without the ball crossing the net |
| fp2 | 08:43–08:45 | 6 | borderline — 4 real crosses, "borderline ordinary play" |
| fp3 | 10:56–11:03 | 12 | **real rally** (not yet added to labels) |
| fp4 | 12:41–12:51 | 8 | **junk** — 4 real crosses, players tossing the ball back across the net between points (the *courtesy return*) |
| fp5 | 20:48–20:59 | 15 | **real rally** — added as rally 31 |
| — | 21:30–22:10 | 66 | **real rally** — added as rally 33 |

**Full anatomy of all 44 emitted segments**, combining this with the fragmentation analysis above:

| what the segment actually is | count |
|---|---|
| matched a labeled rally | 26 |
| fragment sitting entirely inside a real rally | 10 |
| partial/boundary overlap with a real rally | 2 |
| real rally the labels didn't have | 3 |
| borderline ordinary play | 1 |
| **genuinely wrong** | **2** |

**Only 2 of 44 segments (4.5%) are things the operator would call outright errors.** The measured precision of 0.59 was charging the detector twice for fragmenting long rallies, and again for correctly finding play that wasn't labeled.

**Rescored after adding the 2 confirmed rallies** (35 labels; fp3 still unlabeled so it still scores as a false positive):

| config | segments | precision | recall |
|---|---|---|---|
| shipped (`gap_sec=3.0`) | 44 | **0.64** | **0.80** (28/35) |
| `gap_sec=4.0` | 44 | **0.73** | **0.91** (32/35) |

FP anatomy at the shipped config is now 16 false positives = 10 fragments + 2 boundary + 4 dead-time (the 4 being fp1, fp2, fp3-unlabeled, fp4).

**Hypothesis tested and REJECTED: the hysteresis band does not fix the toss artefact.** `count_crossings` has a `band` parameter built precisely to stop jitter near the net inflating the count, and it ships at `band=0.0` — off. Turning it on does not touch fp1 (stays 6 crossings) or fp4 (stays 8) at any value from 5 to 30 px, while real rallies start disappearing at 15. The reason: a tossed ball swings through a *large* image-y range, so it clears any sane band in both directions. The band suppresses jitter; this is not jitter. (Incidentally `band=10` does improve brickwall overall — 0.59→0.66 precision, 0.79→0.82 recall on the 33-label set — but by removing other segments, not these. Treat it like `gap_sec=4.0`: a single-video optimum, not a default to ship.)

**Two distinct junk mechanisms, needing different fixes:**
1. **Phantom crossings (fp1)** — the ball never crosses the net, but its image-y crosses `net_y`. This is a limitation of using image-y as a proxy for which side of the net the ball is on: a ball high in the air on the near court has a small image-y and reads as "far side". Neither geometry (`court_wedge`) nor the band addresses it.
2. **Real crossings during dead time (fp4)** — the courtesy return. The ball genuinely crosses the net; it just isn't play. This is the *same shape* as IMG_7744's PIC-31 problem, and it was named as a confounder in `PRD.md` §0.6 and ADR-028 before any of this was built. Still unfixed.

**A caution recorded deliberately.** An attempt to characterise these two windows from aggregate trajectory statistics (x/y spread, side-of-net frame counts) did **not** separate junk from real rallies — fp1 has the *largest* horizontal spread of the four windows examined, contradicting a simple "vertical toss in one spot" model. This mirrors the 2026-08-16 IMG_7743 finding, where an aggregate-stats read of false positives was wrong and only a per-frame scatter plot settled it. Any follow-up on mechanism 1 should go straight to per-frame trajectory plotting, not summary statistics.

**Follow-up.**
1. fp3 (10:56–11:03) was confirmed as a real rally at playback but is not in `eval/labels/brickwall_30fps.jsonl`. Adding it would raise precision further. Left as-is rather than inserting a label using the detector's own boundaries, which would be circular.
2. **The other three cameras have never had this review done.** IMG_7743, IMG_7744 and pb_draft_cup precision figures may be understated for the same two reasons (fragmentation double-charging, unlabeled real play). The cross-camera "precision pinned at 0.25–0.29" conclusion rests on numbers that have not had this correction applied.
3. Density caveat still stands: brickwall is now 51.1% live rally, still far denser than the others (4–12%), so raw precision remains not directly comparable.

---

## 2026-08-18 (addendum) — pb_draft_cup is a SINGLES match; format, not camera, drives rally length

**Operator note, recorded because it changes the reading of everything above:** `pb_draft_cup` is a **singles** match. Every other scored video is doubles (brickwall is doubles tournament play; IMG_7743/7744 are casual drop-in doubles). Singles exchanges are inherently shorter — one player covering the whole court produces more winners and errors and far less dinking than four players at the kitchen line.

**This gives rally length a cause, where previously it was just a per-video number:**

| video | format | mean rally | % of video live |
|---|---|---|---|
| brickwall | doubles, tournament | 21.8s | 47–51% |
| pb_draft_cup | **singles** | 11.0s | 12.3% |
| IMG_7743 | casual doubles | 10.8s | 8.8% |
| IMG_7744 | casual doubles | 9.4s | 4.0% |

**Three earlier observations now have a single explanation.**
1. **Why brickwall fragments and pb_draft_cup doesn't.** brickwall had 10 fragment-type false positives, pb_draft_cup exactly 1. `gap_sec=3.0` was tuned on ~10s rallies; it fits singles and casual doubles fine and is too tight only for long competitive doubles points. The fragmentation failure mode is a property of **rally length**, i.e. of format and skill level — not of the camera.
2. **Why the density confound exists at all.** Rally density follows directly from rally length. brickwall's 47% is doubles tournament play; the others' 4–12% is singles or casual play.
3. **Why a single global `gap_sec` cannot work.** The proposed adaptive `gap_sec` now has a real causal variable behind it rather than a hand-wave: it should track observed rally length, which varies by format (singles vs doubles) and standard of play, both of which change per venue and per session.

**Caution on `min_crossings=6`.** It was tuned on IMG_7743 (casual doubles). A singles rally has fewer net crossings for the same duration, so the same threshold is effectively stricter on singles footage. This has not been measured and is not a claim — just a flag that the one tuned threshold in the pipeline may not transfer across formats either.

**Does this weaken the "pb_draft_cup labels look incomplete" suspicion?** Somewhat, but not much. Singles points are shorter, not rarer — 7 labelled rallies across 10.4 minutes still means one point every 89 seconds, with observed gaps up to 160s. The 15 unlabelled detector segments (3–10s, 6–12 crossings) sit squarely inside the duration range of the 7 labelled singles rallies (6.7–18.3s). The suspicion stands, but it is still a suspicion: **only the playback verdicts settle it**, and they are still outstanding.

---

## 2026-08-18 (key result) — pb_draft_cup relabelled: precision 0.27 → 0.59. The cross-camera precision ceiling was a label artefact

**What changed.** The 15 dead-time false positives from the anatomy above were cut into a single review reel and judged at real playback speed. The operator marked **11 additional rallies**, taking the label file from 7 to 18. Nothing else changed — same `predictions.csv`, same calibration, same shipped config (`court_wedge`, `gap_sec=3.0`, `min_crossings=6`, `band=0`), same scoring code.

| | 7 labels (as scored 2026-08-17) | 18 labels (relabelled) |
|---|---|---|
| **precision @ IoU≥0.5** | **0.27** | **0.59** |
| recall @ IoU≥0.5 | 0.86 (6/7) | 0.72 (13/18) |
| IoU≥0.3 | 0.32 / 1.00 | 0.68 / 0.83 |

**Precision more than doubled on ground-truth correction alone.** Of the 15 flagged segments, 8 were real rallies; 7 were confirmed junk. The operator additionally marked 3 rallies the detector never proposed.

**Both properly-labelled videos now sit near 0.6, not 0.25–0.29:**

| video | precision (as previously published) | precision (after playback review) |
|---|---|---|
| pb_draft_cup | 0.27 | **0.59** |
| brickwall | 0.59 (first scoring) | **0.64** |
| IMG_7743 | 0.29 | not re-reviewed |
| IMG_7744 | 0.25 | not re-reviewed |

**Conclusion — the 2026-08-17 finding that "precision is pinned at 0.25–0.29 across cameras, therefore precision is a property of the pipeline's gating logic" does not survive.** The band was an artefact of how the labels were made, not a property of the detector. Two of the three videos supporting it have now been re-measured against corrected ground truth and both roughly doubled. The remaining two (IMG_7743, IMG_7744) have never had this review and should not be cited as evidence of a precision ceiling until they have.

**Why the labels were incomplete is worth understanding, not just fixing.** `EXPERIMENTS.md` (2026-08-09) records IMG_7652 being deliberately curated from 32 marked rallies down to 9 "competitive" ones. `LABELING.md` and `label_web.py`'s own docstring warn against exactly this — grade ordinary play 2, don't delete it, "or the detector gets charged for correctly finding real play." That is precisely what happened here: pb_draft_cup's original 7 labels behave like a competitive-only subset, and the detector was charged for every ordinary rally it correctly found.

**What is genuinely still wrong on this video:**
- **7 confirmed junk segments**, clustered early (00:48, 01:16, 01:30, 02:34, 03:02) plus 07:48 and 08:06 — the early cluster is consistent with warm-up hitting before the match settles.
- **5 missed rallies** (1, 10, 11, 13, 16). Rally 1 (00:02–00:13, 11.3s) is a fragmentation miss — the detector emitted 00:06–00:11 inside it, too short to reach IoU≥0.5. The rest are short singles points of 4.5–7.9s.

**Follow-up.**
1. **Re-review IMG_7743 and IMG_7744 the same way.** Their precision figures are the last support for the ceiling claim and are measured against labels of unknown completeness. IMG_7743's 33 labels over 67 minutes (8.8% density) look sparse by the same standard that flagged pb_draft_cup.
2. Recompute the chance-adjusted lift for pb_draft_cup — its density moved from 12.3% to 26.7%, so the earlier 5.8× figure is stale.
3. **This result is unreviewed.** It overturns the project's stated direction on the basis of one operator's relabelling pass, and should go through adversarial review before it is treated as settled.

---

## 2026-08-19 — IMG_7743 and IMG_7744 re-reviewed at playback speed: label artefact confirmed on the last two videos, closing ADR-050 follow-up #1

**What was done.** `scripts/review_gaps.py extract` (already run 2026-08-18) had produced detector-only candidate lists for IMG_7743 pre-bump (49), IMG_7743 post-bump (12), and IMG_7744 (17) — every detector segment with no matching label. All 78 were graded at real playback speed in `label_web.py`'s GRADE pass (1/2 = real rally, 3 = drop).

**New capability built for this pass:** `label_web.py` GRADE mode originally only played back a candidate's exact `start`/`end` and looped there — enough to judge real-vs-junk, but not enough to fix a *boundary*, since a detector segment spans only first-to-last net crossing, not serve-to-dead (see 2026-08-18 entries above on the two junk mechanisms; the same crossing-envelope logic also truncates real rallies at both ends). Added in-place boundary correction: `s`/`e` in GRADE mode re-mark the current candidate's true start/end, with the original pipeline value preserved alongside it as `detector_start`/`detector_end` rather than discarded or left as a second, detached entry. This mattered in practice — a large fraction of the real rallies recovered below needed a boundary correction, not just a keep/drop verdict.

**Grading outcome:**

| video | candidates reviewed | kept (real rally) | dropped (junk) |
|---|---|---|---|
| IMG_7743 pre-bump | 49 | 21 | 28 |
| IMG_7743 post-bump | 12 | 0 | 12 |
| IMG_7744 | 17 | 10 | 7 |

Merged via `review_gaps.py merge` (dedup at IoU≥0.3 against existing labels):

| video | labels before | labels after |
|---|---|---|
| IMG_7743 pre-bump | 22 | **42** |
| IMG_7743 post-bump | 11 | 11 (no-op — every post-bump candidate was junk) |
| IMG_7744 | 10 | **20** |

**Rescored** (`src/tracknet.rally_segments_from_predictions`, shipped config — `court_wedge`, `gap_sec=3.0`, `min_crossings=6`, `band=0` — called directly against the cached `*_predictions_k14.csv`, no re-inference; pre/post-bump each scored against their own per-half calibration, matching the 2026-08-17 split-calibration method):

| video | IoU | precision (before) | precision (after) | recall (before) | recall (after) |
|---|---|---|---|---|---|
| IMG_7743 pre-bump | ≥0.5 | — | **0.45** | — | 0.74 (31/42) |
| IMG_7743 post-bump | ≥0.5 | — | **0.41** | — | 0.82 (9/11) |
| IMG_7743 combined | ≥0.5 | 0.29 (26/33) | **0.44** (40/53) | 0.79 | 0.75 |
| IMG_7744 | ≥0.5 | 0.25 | **0.54** | 0.60 | 0.65 (13/20) |

**Conclusion — the label artefact from ADR-050 is now confirmed on all four scored videos, not two.** Precision on IMG_7743 and IMG_7744 moves the same direction and by a similar margin as `pb_draft_cup` (0.27→0.59) and `brickwall` (0.59→0.64) did on 2026-08-18. The "precision pinned at 0.25–0.29" reading was a labelling artefact everywhere it was checked, not a property of any one camera. ADR-050's follow-up #1 ("re-review IMG_7743 and IMG_7744 the same way") is done.

**Two things keep this from reading as a clean win, both expected, neither new:**
1. **Recall dipped slightly on IMG_7743 combined (0.79→0.75)** despite every recovered label coming from a detector-proposed candidate. This is the boundary-truncation mechanism made visible in the score itself: correcting a candidate's boundary to the true serve-to-dead span makes it *larger* than the original detector segment, which lowers IoU against that same (unchanged) detector segment — a previously-passing match can now fall under 0.5. Not a regression in the detector; a side effect of measuring against a wider, more honest ground truth.
2. **Precision is still well under 1.0, and the false-positive mix hasn't been anatomized the way brickwall's was** (fragment vs. boundary vs. dead-time junk, EXPERIMENTS.md 2026-08-18). Some of the 38 pre-bump / 13 post-bump / 11 IMG_7744 false positives are likely fragments of rallies that were just correctly recovered above (same rally, different detector-proposed piece, still short of IoU≥0.5 against the now-correct full span) rather than genuine junk. Not broken out here — would need the same reel-and-grade treatment applied to the *false positives*, not just the gaps.

**Follow-up.**
1. Run the fragment/boundary/junk anatomy (as done for brickwall) on IMG_7743 and IMG_7744's remaining false positives, now that labels are trustworthy — needed before citing these precision numbers as a ceiling on the detector itself.
2. This closes ADR-050 follow-up #1. Follow-up #2 (chance-adjusted lift recompute for pb_draft_cup) is still open. Follow-up #3 (adversarial review of the label-artefact conclusion) has still not been done, and now covers four videos instead of two.
3. Consider wiring `court_wedge`-based, per-segment scoring (used ad hoc here via a scratch script calling `rally_segments_from_predictions` directly) into `src/cut.py` proper — today `src/cut.py`'s CLI still only derives the older flat `court_x_range` from `--calib`, not `court_wedge`, so a real re-run of `python3 -m src.cut` would silently score worse than this entry's numbers unless `in_court` is wired in by hand.

---

## 2026-08-19 (later) — FP anatomy on IMG_7743/7744 (PIC-37): the dominant mechanism is real dead-time crossings, not phantom crossings

**Method.** Built `scripts/fp_anatomy.py`, a reusable version of follow-up #1 above. For each of the 62 false positives left after PIC-32's relabelling (38 pre-bump + 13 post-bump + 11 IMG_7744), it first checks the cheap, fully mechanical case — does the false positive overlap or sit within `gap_sec` of a real label? That's a **fragment**: the same burst as an already-labelled rally, just clustered into a separate piece, not a detector error. For everything left, it plots each candidate's raw image-y (vs. `net_y`) and image-x over time from the predictions CSV and reads the shape — per the 2026-08-18 finding that aggregate x/y-spread statistics do **not** reliably separate these cases (the toss artefact there had the *largest* horizontal spread of the windows examined), only a per-frame plot did.

**Fragment count (mechanical, high confidence):**

| video | false positives | fragments |
|---|---|---|
| IMG_7743 pre-bump | 38 | 11 |
| IMG_7743 post-bump | 13 | 1 |
| IMG_7744 | 11 | 4 |
| **total** | **62** | **16 (26%)** |

**Non-fragment classification (visual read of 46 trajectory plots, lower confidence — see caveat below):**

| pattern | what it looks like | likely mechanism |
|---|---|---|
| smooth, repeated arcs crossing `net_y`, correlated x motion | a real ball being hit back and forth | genuine crossing during dead time — courtesy return / between-point practice (PIC-31) |
| short, high-frequency, erratic jumps inconsistent with ball physics (e.g. IMG_7744 1203.3–1204.9s: 6 "crossings" in 1.6s) | tracking noise | hallucinated detection |

| video | non-fragment | real dead-time crossing | noise/hallucinated | ambiguous |
|---|---|---|---|---|
| IMG_7743 pre-bump | 27 | 14 | 10 | 3 |
| IMG_7743 post-bump | 12 | **12** | 0 | 0 |
| IMG_7744 | 7 | 4 | 3 | 0 |
| **total** | **46** | **30 (65%)** | **13 (28%)** | **3 (7%)** |

**Combined across all 62 false positives: fragment 26%, real dead-time crossing 48%, noise/hallucinated 21%, ambiguous 5%.** No candidate read as a clean example of the previously-known *phantom crossing* signature (large vertical range with no genuine net-side change) — every "real motion" plot showed a genuine, physically coherent crossing, not a toss/bounce artefact. The far-side-bounce trigger noted during PIC-32's review (PIC-34 comment) may still be real; it just didn't show up in this batch's non-fragment population.

**This overturns the working assumption behind PIC-34's priority.** Going in, phantom crossings (a contained geometry fix) looked like the leading junk mechanism on IMG_7743, per the 2026-08-18 brickwall entry's two-mechanism framing. On this video the leading mechanism among genuine junk is **real dead-time play** — courtesy returns, between-point warm-up, dinking while resetting — which is PIC-31's territory (needs a game-state signal, not a geometry fix) and was previously thought to be a smaller, `PRD.md` §0.6-named risk rather than the dominant one. Post-bump in particular is *entirely* real dead-time crossings (12/12) — nothing there is a detector flaw at all.

**Caveat, stated plainly: this is a plot read, not a playback verdict**, and the project's own rule (`CLAUDE.md`, `EXPERIMENTS.md` IMG_7744 review) is that rally-vs-dead-time calls need real playback, not stills or derived statistics — a trajectory plot is closer to the former than the latter but is still not the same thing. Two segments are long/high-value enough that being wrong would matter and deserve an actual playback check before trusting this table further: **IMG_7743 pre-bump 863.5–887.9s (24.4s, 28 crossings)** and **2484.3–2502.2s (17.9s, 18 crossings)** — both plotted as clean, sustained, repeated-arc trajectories indistinguishable in shape from a real labelled rally. If either turns out to be a genuine missed rally rather than dead-time practice, it would be a recall finding on top of everything above, not just a mechanism label.

**Follow-up.**
1. ~~Playback-confirm the two flagged long pre-bump segments before trusting this table as final.~~ **Done.** Both watched at real speed: warm-up with a lot of exchanges, not missed rallies. The trajectory-plot read was correct on both of the highest-stakes calls in the batch — real support for trusting the method on the rest of the 46, though only these two got an actual playback check, not all of them.
2. Re-weight PIC-31 above PIC-34 for this video given the above — a game-state/rally-boundary signal looks like the higher-leverage fix here than further geometry work on the net-crossing gate.
3. `scripts/fp_anatomy.py` is reusable for PIC-36 (pb_draft_cup's junk anatomy) and for pb_draft_cup post-relabelling — not yet run there.

---

## 2026-08-19 (later still) — Adaptive gap_sec (PIC-33): a two-pass self-calibrating design beats the fixed constant on every video tested

**The problem, restated with numbers.** `gap_sec=3.0` (ADR-048) was tuned on IMG_7743 (~10.8s average rally). A fixed sweep against the current (post-relabelling) ground truth on the three other scored videos confirms the fragmentation problem is real and video-specific:

| video | precision/recall @ `gap_sec=3.0` | best fixed `gap_sec` found | precision/recall there |
|---|---|---|---|
| brickwall (doubles, tournament, ~22s rallies) | 0.64 / 0.80 | **3.5** | 0.76 / 0.91 |
| pb_draft_cup (singles, ~9s rallies) | 0.59 / 0.72 | 3.0 (already optimal) | — |
| IMG_7744 (casual doubles, ~9s rallies) | 0.54 / 0.65 | 2.5–3.0 (flat) | ~0.60 / 0.60 |

Confirms the already-known trap: `gap_sec=3.5`–`4.0` is a real win for brickwall alone but a loss everywhere else (IMG_7744 falls to 0.38/0.55 at 4.0) — no single fixed constant is right for every video, because rally length is a property of the video (format, skill level), not the pipeline.

**First design tried and rejected: per-crossing local adaptivity.** Idea: let the allowed gap scale with the *median interval between crossings already seen in the current cluster* (`allowed = k * local_median_gap`, clamped) — a fast-paced rally tolerates less pause, a slow one tolerates more, decided causally as the cluster grows. Swept `k` ∈ [2.0, 4.0], floor ∈ [1.0, 2.0], cap ∈ [4.0, 8.0] (60 combinations): **every single combination scored worse than the fixed `gap_sec=3.0` baseline on all three videos.** Root cause understood after the fact: within an active rally, most inter-crossing gaps are short (successive net crossings during play), so a multiple of the local median is systematically *tighter* than 3.0s for most of a rally's own history — the opposite of what's needed to bridge a genuine lull. Rejected; not pursued further.

**Second design, validated: two-pass self-calibration per video.** `src/ball.py`'s new `adaptive_gap_sec(times, min_crossings, base_gap=3.0, k=0.10, gap_min=2.0, gap_max=5.0, ref_duration=10.0)`:
1. Pass 1 clusters at `base_gap` (the existing shipped constant) — a coarse, still-fragmented-where-it-matters estimate of this video's typical rally span (median cluster duration).
2. Pass 2 nudges `base_gap` toward that estimate, scaled down by `k` and relative to `ref_duration` (~IMG_7743's own average, what `base_gap` was itself tuned against): `gap_sec = clip(base_gap + k·(median_duration − ref_duration), gap_min, gap_max)`. Re-clusters the same raw crossings with the derived `gap_sec`.

This works because even a fragmented long rally's *pieces* are still typically longer than a genuinely short video's clusters — the video-wide median carries enough signal to lengthen the gap where it's needed, without hand-fitting a constant per video.

**Sweep result (`k` ∈ [0.06, 0.15], `gap_max` ∈ [3.5, 5.0], `base_gap=3.0`, `gap_min=2.0`, `ref_duration=10.0`, scored at IoU≥0.5 against current labels):** `k=0.10` sits in the middle of a stable plateau (`k`=0.06–0.10 all pass; breaks down above 0.11 on IMG_7744). Final validated result, same raw crossings/predictions as every other number in this file, no re-inference:

| video | fixed `gap_sec=3.0` | adaptive (derived gap shown) | acceptance criterion (PIC-33) |
|---|---|---|---|
| brickwall | 0.64 / 0.80 | **0.76 / 0.91** (gap→3.49) | improve vs. baseline — ✅ (beats even the single-video-optimum 3.5 fixed result) |
| pb_draft_cup | 0.59 / 0.72 | **0.65 / 0.72** (gap→2.80) | do not regress — ✅ |
| IMG_7744 | 0.54 / 0.65 | **0.64 / 0.70** (gap→2.61) | do not regress — ✅ |
| IMG_7743 (combined, sanity check only, not a formal criterion) | 0.44 / 0.75 | 0.44 / 0.74 (gap→2.61–2.70) | ~unchanged, within one-rally noise |

**All four videos improve or hold, including the one `gap_sec=3.0` was originally tuned on.** This is the property the earlier `gap_sec=4.0` proposal (rejected 2026-08-18) never had — that was a single-video optimum that cost precision everywhere else. This is not: the derived gap moves in the *right direction per video* (wider for brickwall's long rallies, narrower for the two short-rally videos) from one shared formula and shared constants, not four hand-picked numbers.

**Shipped as opt-in, not yet the default.** `src.tracknet.rally_segments_from_predictions(..., adaptive_gap=True)` and `python3 -m src.cut --adaptive-gap` (both default `False`, existing behavior unchanged). Held back from becoming the shipped default for two reasons: (1) `k`/`gap_min`/`gap_max`/`ref_duration` were fit against the same four videos being validated against — the classic risk this file has flagged before (`gap_sec=4.0`) — a genuinely held-out fifth video would be a stronger check; (2) PIC-40 (this file, earlier today) already found `src/cut.py`'s CLI doesn't even apply `court_wedge` correctly — promoting a second unvalidated-in-the-real-CLI-path default at the same time would make a future regression hard to attribute to either change.

Tests: 4 new (`tests/test_ball.py` — merges a lulled rally given long-rally evidence elsewhere in the video, tightens for a short-rally-only video, empty-input case; `tests/test_tracknet.py` — end-to-end CSV-to-segments wiring check for the `adaptive_gap` flag). Suite 94 → 98 green.

**Fragment-type-FP check (PIC-33's own acceptance criterion, not just the aggregate number):**

| video | fragment FPs @ `gap_sec=3.0` | fragment FPs @ adaptive | total FPs @ adaptive |
|---|---|---|---|
| brickwall | 12 of 16 | **5** | 10 |
| pb_draft_cup | 2 of 9 | 2 | 7 |
| IMG_7744 | 4 of 11 | 3 | 8 |

Brickwall's fragment count more than halves (12→5) — the mechanism moved, not just the aggregate precision number.

**Follow-up.**
1. Run `--adaptive-gap` against a video not used to fit `k`/`ref_duration` (once one exists) before considering it for the shipped default.
2. Closes PIC-33's core question (a self-calibrating design exists, is validated, and the fragmentation mechanism itself measurably improved); left open as a promotion decision for a future ADR once the held-out check above is done.

---

## 2026-08-19 (yet later) — PIC-31: a self-calibrated duration/rate threshold does not separate real rallies from real dead-time crossings — tested and rejected

**Motivation.** PIC-37's anatomy found real dead-time crossings (courtesy returns, between-point practice) are the dominant remaining false-positive mechanism on IMG_7743 (48%, 100% on post-bump). PIC-31's candidate #1 — a minimum-duration or crossing-rate threshold — is the cheapest thing to try. It cannot be a fixed constant (the same trap `gap_sec` fell into: rally length is a property of format/skill level, e.g. `pb_draft_cup` singles has real rallies as short as 4.5s), so it would need to be self-calibrated per session, with no ground-truth labels available at inference time in real deployment.

**Sanity check first (IMG_7743 post-bump, where all 12 remaining false positives are confirmed real dead-time crossings — no ambiguity):**

| | duration | crossing rate |
|---|---|---|
| real rallies (n=11) | median 11.8s, all ≥7.3s | median 0.80/s |
| dead-time junk (n=12) | median 5.6s, 11 of 12 <7s | median 1.14/s |

Duration alone gets 11 of 12 right on this one video-half — but one dead-time segment (141.10–152.70s, 11.6s, rate 0.60/s) is indistinguishable from a real rally by either measure, and a fixed "≥7s" cutoff would wrongly kill `pb_draft_cup`'s real short singles points.

**Unsupervised check across all 4 videos (5 video-halves), two methods, labels used only to score afterward, never to pick the threshold:**

1. Largest-gap (sort by duration/rate, split at the single biggest jump): found nothing but a lone extreme outlier every time — e.g. brickwall's "split" isolated 1 segment out of 44, telling us nothing about the other 43.
2. 2-means clustering (proper bimodal split): a real but weak signal on crossing rate — e.g. brickwall below-threshold segments were 73% real (vs. a 64% base rate) but above-threshold were still 50% real; pb_draft_cup 69% vs. 59% base, still 33% real above; IMG_7743 pre-bump 52% vs. 45% base, still 24% real above. IMG_7744 showed no signal at all either way.

**Conclusion: rejected.** No video showed a clean separation with either method. The faint tendency (lower crossing rate leans slightly toward "real") is real but far too weak to use as a filter — deployed as a hard cutoff it would misclassify 24–50% of real rallies as junk, depending on the video. This is not a "wrong threshold" problem; the two populations genuinely overlap in duration and pace. Candidate #2 (statistical rally-length modeling) was not separately tested — it's the same signal shape and would be expected to hit the same overlap.

**Follow-up.**
1. Candidate #3 (a signal beyond ball crossings — player positioning, serve-shape, audio) is the one left standing. Brainstormed candidates filed as PIC-42 (backlog, not scoped or prioritized): serve-shaped ball arc, double-bounce at rally end, reviving the frozen player-position/kitchen-formation signal (`src/players.py`/`src/events.py`, ADR-039/047), audio score-calling, audio hit rhythm.
2. PIC-31 stays open — this closes out candidate #1, not the issue.

---

## 2026-08-19 (final) — Eval-set-A locked (PIC-17): overdue, and today's own tuning work is why

**Why this got picked up.** PIC-17 was filed 2026-08-16, flagging that this project had one set of labels doing two jobs — tuning parameters *and* judging how well they worked — and that a 156-setting sweep had already happened despite the Phase 0 gate naming this as a prerequisite. It sat untouched for three days. Today's session made the problem worse before catching it: PIC-33's `gap_sec` search ran ~100 parameter combinations, and PIC-31's threshold check ran two more sweeps, both against the same four videos this project has always used for both tuning and reporting.

**What changed.** `sessions.jsonl` (referenced in `TECH_SPEC.md`'s repo layout, never actually created) now exists, and `LABELING.md`'s pre-existing `dev`/`eval` role table (also written but never populated) is now populated:

| session | role | reason |
|---|---|---|
| IMG_7743 | **eval** (locked) | most-labelled video (53); PIC-33's adaptive-gap search and PIC-31's threshold check already happened to leave it untouched, by construction, not by policy |
| brickwall | dev | only labelled example of tournament-doubles/long-rally play — locking it out of tuning would remove a whole regime |
| pb_draft_cup | dev | only labelled example of singles play — same reason |
| IMG_7744 | dev | casual doubles, same regime as IMG_7743 — the one video that *can* be spared from `eval` without losing a regime |

**The one clean before/after this project actually has:** PIC-33's `adaptive_gap` was tuned only against `dev` (brickwall, pb_draft_cup, IMG_7744) and checked against `eval` (IMG_7743) afterward, without knowing this lock would later formalize that exact split. Re-stated under the new roles: precision/recall on `eval`, fixed vs. adaptive — **0.44/0.75 → 0.44/0.74**. Flat. That's the result this whole lock exists to produce, and it's reassuring that the one piece of recent parameter-search work already behaved this way by accident.

**What this lock does *not* fix — recorded honestly, not swept under it.** The *currently shipped* `min_crossings=6`, `gap_sec=3.0` base, and `court_wedge`'s cap/spread constants were all originally tuned using IMG_7743 itself (2026-08-16 entries, before any lock existed). That history is real and can't be retroactively undone by locking the video now — the shipped defaults carry a genuine, unquantified amount of overfitting to the video that's now `eval`. Re-deriving them against `dev` only, to see whether the current headline numbers survive, is the actual outstanding risk this issue named and is not resolved by writing the roles down — filed as PIC-43.

**Follow-up.**
1. PIC-43: re-derive `min_crossings`, `gap_sec` base, and `court_wedge`'s cap/spread against `dev` only, then report the result on `eval` for the first time as a true held-out number — the check PIC-17 actually wanted, not yet done.
2. Going forward: no sweep may use IMG_7743's labels to pick a parameter or threshold, only to report a final number, per its `eval` role in `sessions.jsonl`.

---

## 2026-08-19 (truly final) — PIC-43: `min_crossings=6` re-derived dev-only, converges on the exact number already shipped

**What this answers.** ADR-048's `min_crossings=6` was picked on 2026-08-16 using only IMG_7743, because it was the only labelled video that existed at the time — not a shortcut, there was nothing else available. PIC-17/ADR-052 locked IMG_7743 as `eval` three days later, after other videos existed. This entry is the first time `min_crossings` has ever been re-derived using only `dev` (brickwall, pb_draft_cup, IMG_7744) — checking whether the number picked on one video's quirks happens to hold up on three completely different ones, or whether it was quietly overfit.

**Method.** Raw net-crossing timestamps computed once per `dev` video (court-wedge gate + `track_ball`, identical to the shipped pipeline). Swept `min_crossings` ∈ {3..10} × gap mode ∈ {fixed `gap_sec=3.0`, adaptive (PIC-33, same `k=0.10`/`ref_duration=10.0` as shipped)} — 16 combinations, scored against `dev` labels only, IoU≥0.5. `eval` (IMG_7743) not touched anywhere in this search.

| min_crossings | mode | brickwall (p/r) | pb_draft_cup (p/r) | IMG_7744 (p/r) | avg F1 |
|---|---|---|---|---|---|
| 3 | fixed | 0.42/0.80 | 0.39/0.72 | 0.15/0.65 | 0.435 |
| 4 | fixed | 0.51/0.80 | 0.42/0.72 | 0.23/0.65 | 0.497 |
| 5 | fixed | 0.58/0.80 | 0.59/0.72 | 0.38/0.65 | 0.602 |
| 5 | adaptive | 0.62/0.86 | 0.65/0.72 | 0.40/0.60 | 0.629 |
| **6** | **fixed (current default)** | 0.64/0.80 | 0.59/0.72 | 0.54/0.65 | 0.650 |
| **6** | **adaptive** | **0.76/0.91** | **0.65/0.72** | **0.64/0.70** | **0.727** |
| 7 | fixed | 0.67/0.80 | 0.75/0.67 | 0.75/0.60 | 0.700 |
| 7 | adaptive | 0.82/0.91 | 0.75/0.67 | 0.87/0.65 | 0.771 |
| 8 | adaptive | 0.84/0.91 | 0.71/0.56 | 0.82/0.45 | 0.694 |
| 9 | adaptive | 0.89/0.91 | 0.86/0.33 | 0.71/0.25 | 0.584 |
| 10 | adaptive | 0.88/0.86 | 0.80/0.22 | 0.71/0.25 | 0.529 |

(3/4 fixed-only and 8/9/10 fixed rows omitted for space — recall collapses on `pb_draft_cup`/`IMG_7744` past `min_crossings=7` regardless of gap mode, same shape as the rest of the table)

**Result: of all 16 combinations, `min_crossings=6` + adaptive `gap_sec` is the only one that improves or holds on every `dev` video with zero regressions** (tolerance ±0.005) against the current shipped baseline (`min_crossings=6`, fixed). `min_crossings=7` (adaptive) scores a higher average F1 (0.771 vs 0.727) but costs real recall on `pb_draft_cup` (0.72→0.67) and `IMG_7744` (holds at 0.65 — borderline) — a genuine precision/recall tradeoff, not a free win, and it fails the same "no regression" bar PIC-33 held itself to.

**The held-out check, `eval` (IMG_7743), untouched throughout this search — already computed earlier today for other reasons:** precision/recall 0.44/0.75 (fixed) vs 0.44/0.74 (adaptive). Flat. No sign the winning config is fit to `dev`'s quirks.

**Conclusion: `min_crossings=6` survives a genuine, independent re-derivation.** A number chosen out of necessity on a single video three days before `dev`/`eval` even existed turns out, when re-searched blind on three different videos, to still be the answer. This is real evidence against the overfitting risk PIC-17 raised — not proof it's the globally optimal number forever, but proof it wasn't a fluke of IMG_7743 specifically. Paired with adaptive `gap_sec` (PIC-33), it's now the only config in this table with no regression anywhere, confirmed both on `dev` (by construction) and on `eval` (by held-out check).

**Follow-up.**
1. `min_crossings=7`/adaptive is a real, documented alternative — higher precision, lower recall, not selected here because it regresses `pb_draft_cup`'s recall. Worth revisiting if the product ever wants to bias toward precision over recall (e.g. a fully-automated reel with no human review step).
2. `court_wedge`'s `cap_court_heights`/`spread` constants remain unchecked against `dev` — the one piece of PIC-43's original scope not done here.
3. This is the strongest evidence so far for promoting `adaptive_gap` from opt-in to the shipped default — it now has a genuine dev-search / eval-check result, not just "tested on the 4 videos that exist." Not promoted in this entry; left as a decision for whoever reads this next, given `PIC-41`'s dual-report tooling still doesn't exist and no video outside the original 4 has ever been run through either path.

---

## 2026-08-20 — PIC-6: labelling self-consistency measured for the first time — presence disagreement is the real noise floor, not boundary jitter

**Method**, per `LABELING.md`'s own (previously unexecuted) consistency-check protocol: the same 5-minute stretch of IMG_7743 (0–300s, `videos/IMG_7743_consistency_0-300s.mp4`) was labelled a second time, in a separate file, without looking at the original labels first — deliberately done the day *after* PIC-32's boundary-correction work on this exact footage (2026-08-19), not same-day, to avoid the recency-bias risk `PIC-6`'s own description named.

**Result.** 5 rallies in the original pass, 7 in the blind second pass. Matched at IoU≥0.5 (project standard):

| | count |
|---|---|
| matched (both passes agree) | **3** |
| original-only (blind pass missed) | 2 |
| blind-only (not in original at all) | 4 |

Only 3 of 9 total distinct rally-windows identified across the two passes were agreed on by both — roughly a third.

**On the 3 matched rallies, boundary spread is small and in line with the project's stated target:**

| original | blind | IoU | start diff | end diff |
|---|---|---|---|---|
| 86.88–95.97 | 85.84–95.72 | 0.87 | 1.04s | 0.25s |
| 146.90–157.33 | 145.18–157.23 | 0.85 | 1.72s | 0.10s |
| 166.80–175.03 | 166.98–173.53 | 0.80 | 0.18s | 1.50s |

Median boundary diff (start and end combined): **0.64s** — close to `LABELING.md`'s ±0.5s aim, not alarming.

**The headline finding is presence, not boundaries.** Whether a given stretch of footage counts as a rally at all disagreed far more than where its edges fall: 2 of 5 original rallies were missed entirely on the blind repeat (63.23–69.48s, 278.93–285.46s), and 4 more were found that the original pass never marked (23.69–32.09s, 115.52–123.05s, 130.81–137.53s, 254.35–260.47s). Given this project's established finding that original labelling passes tend to be incomplete (the whole reason PIC-32's gap-review process exists), some of the blind-only rallies are plausibly real rallies the first pass missed rather than errors in the second — but that can't be settled without a third opinion, and isn't the point. **The disagreement itself is the noise floor**, regardless of which pass is "more correct."

**What this means for every precision/recall number this project has produced, including this week's:** boundary noise (~0.6s median) is small and was already roughly expected. Presence/absence noise — only ~1/3 agreement on whether a window is a rally at all — is a much larger, previously unmeasured source of disagreement, and it's bigger than several of the fine-grained comparisons made this week (e.g., `min_crossings=6` vs `7`'s ~0.05 precision gap, PIC-43). That doesn't invalidate this week's conclusions, but any comparison finer than roughly this noise floor should be read as possibly indistinguishable from labelling noise, not confirmed signal.

**Follow-up.**
1. This result should feed directly into PIC-39 (adversarial review of the label-artefact conclusion) — a labeller-consistency number this loose is exactly the kind of confound a skeptical review would ask about.
2. Not repeated on a second video/labeller — this is one data point (one person, one 5-minute stretch, one video). Treat the ~1/3 presence-agreement figure as a first estimate, not a precise constant.
3. `LABELING.md`'s rally-start/end definition may be tight enough (boundary noise is fine); the presence disagreement suggests the *edge cases table* (courtesy return, warm-up, interrupted rallies) is where the real ambiguity lives — worth revisiting which specific edge case each of the 6 disagreements falls into, rather than stopping at the aggregate number.

**CORRECTION, same day: the ~1/3 presence-agreement figure above is confounded and likely overstates true ongoing noise.** The operator reports that, until very recently (within the last day or two of sessions), they had been unconsciously applying a stricter personal standard than `LABELING.md` actually specifies — mentally gating which exchanges were "worth" marking as a rally at all (by quality/exchange count), rather than marking every real rally and grading quality separately, which is what the written policy has always said and what ADR-050 named as the root cause of the label-completeness artefact. That understanding only fully settled once the quality-grading mechanism (label/grade as a separate step from mark) was worked with directly.

This matters for the number above because **the "original" pass and the "blind" pass in this test were not drawn from the same standard.** The original IMG_7743 labels predate the operator's settled understanding; today's blind pass was made under it. The direction of disagreement fits this exactly: the blind pass found *more* rallies (7 vs 5), not fewer or just different — consistent with the original pass under-marking ordinary-looking exchanges rather than random per-instance disagreement in either direction. This is very plausibly the same mechanism behind why PIC-32's gap-review recovered so many "missed" rallies on IMG_7743/IMG_7744, and why `pb_draft_cup`/`brickwall` gained so many labels on relabelling (ADR-050) — not scattered inattention, but a consistent quality-gating instinct present until recently.

**Consequence: this test needs to be re-run on footage nobody has ever labeled, with *both* passes made under the now-settled standard, to get a number that isn't measuring "old standard vs. new standard."** Today's ~1/3 figure is retained as a data point (it's real, it happened) but should not be read as an estimate of steady-state labelling noise going forward — see the follow-up entry below for the corrected re-run.

---

## 2026-08-20 — PIC-39: adversarial review of ADR-050/051 — 0/3 survived, blocked

**Method.** Three independent agents (skeptic, red-team, simplifier), each with repo read/Bash access, each instructed to default to trying to overturn the conclusion, run in parallel with no visibility into each other's work, per the project's adversarial-review process. Conclusion under review: "the 0.25–0.29 cross-camera precision ceiling was a label-completeness artefact, confirmed by relabelling on all 4 videos (pb_draft_cup 0.27→0.59, brickwall 0.59→0.64, IMG_7743 0.29→0.44, IMG_7744 0.25→0.54)." Majority-survives rule: ≥2/3 SURVIVED confirms, ≤1/3 blocks.

| Lens | Verdict | Key reasoning |
|---|---|---|
| Skeptic | REFUTED | Reproduced published numbers exactly, then measured precision moving 0.290 (independent labels) → 0.449 (human-corrected while watching the detector's clip) → 0.536 (raw detector boundaries) on IMG_7743 pre-bump — a clean boundary-anchoring gradient nobody had checked for. The one non-detector-seeded label set that exists (PIC-6's blind pass) scores the detector at 0.14 on its window, worse than the retracted band. Half the gap-recovered labels in that window failed independent blind re-confirmation. |
| Red-team | REFUTED | `scripts/review_gaps.py`'s extract→grade→merge process seeds every candidate from the detector's own false positives and only ever adds — precision is mathematically guaranteed to rise regardless of true completeness. Ran the project's own required chance-adjusted-lift check (left undone until now, ADR-050 decision bullet 4): the detector's power relative to chance went *down* on 2 of 3 videos. Found a silently corrupted label file (duplicate/nested ground truth on IMG_7744) and an unguarded `merge` that overwrites committed ground truth in place with no backup. |
| Simplifier | REFUTED | ADR-050 and ADR-051 assert the same thing twice; PIC-6's own correction already names the same cause. Cross-checked PIC-6's blind pass against a stale gap-candidate file (`eval/labels/IMG_7743_gaps_all.jsonl`) and found 3 of 4 "extra" rallies the detector had already flagged but were never merged in — the published 0.44 understates completeness in the same direction it's accused of overstating it. |

**Review result: 0/3 survived → blocked.**

**What holds, what doesn't.** The *retraction* half of ADR-050 — "0.25–0.29 is not a hard property of the detector" — survives independently: the 2026-08-09 curated-label habit is separately documented (`PRD.md` §5 violation), and brickwall's fragment finding (FPs sitting inside already-labelled rallies) is provable from existing labels with zero relabelling. What's refuted is the *replacement* — 0.44/0.54/0.59/0.64 as trustworthy numbers, and "four cameras" as four independent confirmations rather than one labeller's still-settling standard counted four times.

**Concrete mechanisms found, not just "it's confounded":**
1. **Structural monotonicity.** Candidates come only from the detector's own false positives (`review_gaps.py:52-56`); the process can convert a FP into a TP but can never create a new FP or recover a rally the detector never proposed. A keep-rate of k on n candidates raises precision by k/n regardless of whether the keeps are correct — verified numerically: keeping a *random* 21 of 49 IMG_7743 pre-bump candidates yields 0.551 with zero variance across 2000 trials, close to the actual graded result of 0.449.
2. **Boundary anchoring.** Precision on the same rally set moves 0.290 → 0.449 → 0.536 as ground-truth boundaries move from independently-drawn to human-corrected-while-watching-the-detector's-clip to raw-detector-boundaries.
3. **Chance-adjusted lift goes the wrong way.** Re-running the project's own null model (uniform-random segment placement, same count/durations, 400 trials, `EXPERIMENTS.md` 2026-08-18 method): IMG_7743 pre-bump lift 7.9x→7.6x, pb_draft_cup 6.2x→4.9x, both down; IMG_7744 8.6x→10.3x, up. 2 of 3 down.
4. **The one independent check fails.** PIC-6's blind pass (not shown any detector output) scores the shipped detector 0.14 on its window (IoU≥0.5) — worse than 0.25–0.29, not better. n=7 segments, statistically thin alone, but consistent with findings 1–2.
5. **Structural asymmetry.** The process can only fix the precision-lowering half of label incompleteness (add a label where the detector already fired), never the recall-lowering half (a real rally the detector never proposed at all). PIC-6 found exactly this: 4 real rallies in a 300s window with no overlapping detector segment under the shipped config — unrecoverable by `review_gaps.py` by construction.
6. **Data integrity.** `eval/labels/IMG_7744.jsonl` contains a nested-duplicate ground truth pair (817.67–846.29 fully contains 839.22–845.87, IoU 0.232, under `merge`'s 0.3 dedup floor) — the same physical rally can score two true positives. `review_gaps.py merge` writes over `--labels` in place (`label.py` `save_rallies`, plain `open(path, "w")`) with no temp-file-and-rename, no backup, and no guard against a missing/mistyped `--gaps` file silently producing an empty merge. `rally_id`s are renumbered on every save, invalidating any prior citation by ID (verified on pb_draft_cup: old ids 1–7 map to new ids 2,3,4,5,9,11,18).
7. **Knife-edge threshold sensitivity.** Injecting PIC-6's own measured ~0.6s boundary noise as jitter (400 trials/video): precision on IMG_7743 pre-bump swings 0.406–0.478 (p5–p95), IMG_7744 0.458–0.583. The published two-decimal figures sit inside labelling noise at IoU≥0.5, which is knife-edge at these rally lengths (26 boundary-corrected labels cluster within ±0.05 IoU of the 0.5 cutoff against their own source segment).

**What would actually resolve it (not "run more experiments," specific):**
1. A blind full-window relabel under the settled standard, seeing neither detector output nor prior labels, on a contiguous 15–20 min slice of a video *not* already touched by multiple review passes — brickwall or pb_draft_cup, not IMG_7743 (locked `eval` per ADR-052, and now touched by three separate passes: original labels, PIC-32 gap review, PIC-6). Score against it; if precision lands near the original 0.25–0.3 band rather than the relabelled 0.44–0.64 band, the jump was the review loop, not the detector.
2. A decoy control: inject randomly-sampled dead-time intervals of matched duration that the detector did *not* propose, shuffled among real candidates during grading. If the labeller keeps a material fraction of decoys, the keep-rate measures the grading UI, not the footage.
3. A second-grader (or same grader, ≥1 week gap) re-grade of the *same* preserved candidate list, reporting keep/drop agreement — PIC-6 predicts this will be poor.
4. Score with boundaries authored blind vs. detector-anchored on the same rally set, to isolate the anchoring effect measured in finding 2.

**Decision, recorded as ADR-053:** ADR-051's replacement figures are downgraded to provisional. Filed follow-ups: none of #1–4 above are built yet. Separately, and more consequentially — this reopens what the project should spend effort on next. Detection precision was never the actual product goal (a highlight reel is), and "highlight-worthy" has no written definition at all, unlike "what is a rally" (which, even *with* a definition, only got ~1/3 agreement per PIC-6). Reprioritized: define "impressive"/"highlight-worthy" concretely and consistency-check that grading the same way PIC-6 checked rally presence, ahead of further detection-precision cleanup.

**Follow-up.**
1. PIC-40/43/38's remaining pieces (court_wedge wiring, court_wedge dev-only re-derivation, pb_draft_cup lift recompute) are deprioritized, not cancelled — they're real but lower-stakes than the above.
2. `scripts/review_gaps.py` and `label.py`'s `save_rallies` need the data-integrity fixes named in finding 6 (safe write, dedup floor, ID stability) before being trusted for further label work, independent of the bigger methodology question.
3. `CHECKLIST.md`/`PROGRESS.md` annotated provisional per ADR-053.

---

## 2026-08-20 — court_wedge wired into src/cut.py (closes the PIC-40 wiring piece); shape validated on dev, margin_px left open

**Found by.** `/committee-review` (new: a third reviewer, Kimi K3, added alongside Gemini and Claude) run against the full codebase, not a diff. Kimi's pass timed out mid-format but the reasoning transcript survived; two claims in it were concrete enough to verify directly rather than trust: `scripts/scan_crossings.py` imports a function (`detect_candidates`) that no longer exists in `src/ball.py` (confirmed by grep — broken YOLO-era leftover, not touched here), and `src/cut.py` wires the flat `court_x_range` gate, not `court_wedge`. Both confirmed true by reading the code directly.

**The bug.** `src/cut.py:25,115` (before this fix) imported and called only `court_x_range`. `court_wedge` was never reachable through `make process` — the actual, documented CLI entry point — despite being cited as "shipped config" in every scoring entry in this file since ADR-048. This is exactly what the 2026-08-19 entry above (line ~840) already flagged in its own follow-up #3 and never acted on.

**Fix.** `cut_rallies_from_predictions` gained an `in_court` passthrough to `rally_segments_from_predictions` (which already supported it — only `cut.py`'s CLI layer was missing the wiring). `main()` now builds `in_court = court_wedge(calib)` by default whenever `--calib` is given and no explicit `--court-x-min`/`--court-x-max` is set; a new `--flat-court-gate` flag opts back into the old flat behavior. 3 new regression tests cover all three paths. Full suite: 101/101 (`tests/`; the pre-existing `archive/` collection error is unrelated, retired YOLO path).

**Validation.** Scored via `rally_segments_from_predictions` directly against cached predictions (no re-inference), shipped defaults (`gap_sec=3.0`, `min_crossings=6`, `band=0`), IoU≥0.5, **dev sessions only** (`brickwall_30fps`, `pb_draft_cup_30fps`, `IMG_7744` — `IMG_7743` is locked `eval` per ADR-052 and untouched here). First pass compared flat@margin=50 (the actual old CLI default) against wedge@margin=160 (`court_wedge`'s own function default) and looked like a clean win everywhere. That comparison silently changed two variables at once (shape *and* margin), so it was redone as a shape × margin 2×2 to isolate them:

| session | flat@50 | wedge@50 | flat@160 | wedge@160 (shipped) |
|---|---|---|---|---|
| brickwall_30fps | 0.636 / 0.800 | 0.622 / 0.800 | 0.636 / 0.800 | 0.636 / 0.800 |
| pb_draft_cup_30fps | 0.500 / 0.611 | 0.600 / 0.667 | 0.478 / 0.611 | 0.591 / 0.722 |
| IMG_7744 | 0.197 / 0.600 | **0.619** / 0.650 | 0.197 / 0.600 | **0.542** / 0.650 |

(precision / recall, `n=44/22/61→24` segments respectively — see follow-up #1 for raw counts)

**Conclusion.** Shape is real, isolated from margin, and validated: zero cost on brickwall (no adjacent-court noise for either gate to catch there), a consistent ~+0.10 precision gain on pb_draft_cup at fixed margin, and the big one on IMG_7744 — the video documented as having adjacent-court noise — where recall is identical at both margins and only false-positive count moves with shape (61 flat vs 21–24 wedge segments). `court_wedge` is doing the job it was built for.

`margin_px` is a separate, smaller, still-open question. The shipped fix inherits `court_wedge`'s own function default (160px) unexamined — same category of gap as the wiring bug, just lower-stakes. The 2×2 shows a real tradeoff, not noise: IMG_7744 prefers margin=50 (0.619 vs 0.542, same recall), pb_draft_cup prefers margin=160 (better recall, 0.722 vs 0.667, at a small precision cost). Two dev videos disagreeing isn't enough to pick a value, and doing so now would repeat the ad hoc-tuning mistake ADR-053 just spent an adversarial review correcting. Left at 160 (unchanged) by decision, not oversight — recorded here so it isn't silently re-discovered later.

**Methodology note.** The single-column first-pass comparison would have attributed all of IMG_7744's gain to shape (0.542) when margin alone was actually costing ~0.08 of it (0.619→0.542 at fixed shape). Decomposing "does gate/parameter X help" into a small factorial (change one thing at a time) caught this before it became a false conclusion. Worth using this pattern for the next parameter-search-shaped question, including the margin_px one above.

**Follow-up.**
1. `margin_px` needs a proper dev-only search (PIC-43-style — multiple dev videos, no eval) before any value is treated as chosen rather than inherited.
2. Raw segment counts for the table above: brickwall 44/45/44/44, pb_draft_cup 22/20/23/22, IMG_7744 61/21/61/24 (flat@50 / wedge@50 / flat@160 / wedge@160, left out of the table for width).
3. `scripts/scan_crossings.py`'s broken import and `scripts/debug_detections.py`'s live YOLO code outside `archive/` (both flagged by the same committee-review pass) — done same day: both moved to `archive/`, `archive/README.md` updated. `calibrate_web.py`'s unused `threading` import and write-only `STATE["saved"]` (same review pass) also removed.

---

## 2026-08-20 — PIC-7 follow-up: testing the built-but-unwired quality signals (`events.py`), and a hand-label leakage bug caught mid-run

**Context.** PIC-7 (2026-08-18) found crossing count alone separates quality grade 1 (highlight) from grade 2 (ordinary) at 73% balanced accuracy on IMG_7743, and named player movement as an untested candidate ("if the frozen v0 player signals are cheap to run on these windows"). Two signals already exist in `src/events.py` (ADR-026/036/037) but were never wired into any pipeline: `mean_motion` (per-frame player displacement, tracking-free) and `n_at_kitchen` (players within 4ft of the NVZ line). Built a local dashboard (`quality_dashboard.py` + `scripts/compute_quality_signals.py`) to test these, plus rally duration, against quality grades on dev sessions (`brickwall_30fps`, `pb_draft_cup_30fps`, `IMG_7744`; `IMG_7743` untouched, locked `eval`).

**Bug caught before trusting the first result.** The first pass windowed every signal — including `duration` — using the *hand label's* `[start, end]`. Flagged during review: at inference time on new footage there is no hand label, only whatever segment the detector itself proposes. `duration` computed as the label's own `end - start` isn't a signal the deployed pipeline could ever produce; it's the label's own field re-measured. This is a milder version of the same shape of mistake `review_gaps.py` made (ADR-053) — using something adjacent to the ground truth as if it were an independent measurement.

**Fix.** Every graded rally is now matched to its actual shipped-config detector segment (`cluster_crossings`, `court_wedge`, `gap_sec=3.0`, `min_crossings=6` — same chain as `src/cut.py`'s new default) at IoU≥0.5, via `eval.harness.iou`/greedy matching. All signals — `duration`, `crossing_count`, `motion_mean`, `motion_max`, `kitchen_mean`, `kitchen_both_up_frac` — are computed from *that* detector segment's own boundaries, never the label's. A rally with no matching detector segment is dropped from the signal set entirely (nothing to rank), not backfilled from the label.

**Side effect: this directly answers a question PIC-7 flagged and never checked.** Match rate by grade, all three dev sessions:

| session | grade 1 matched | grade 2 matched |
|---|---|---|
| brickwall_30fps | 12/13 (92%) | 16/22 (73%) |
| pb_draft_cup_30fps | 2/2 (100%) | 11/16 (69%) |
| IMG_7744 | 2/2 (100%) | 11/18 (61%) |

Opposite of what PIC-7 worried about (quoting IMG_7743's earlier, differently-measured "6 of 11" figure) — here the detector matches grade-1 rallies *more* reliably than grade-2 on all three dev videos. Plausible mechanism, not yet confirmed: `min_crossings=6` is effectively a length gate, and grade-1 rallies tend to be longer (see below), so they clear it more easily; short grade-2 rallies are the ones most likely to fall under the threshold and never produce a segment at all.

**Result, brickwall only (the sole session with enough grade-1 examples, n=12, to trust — pb_draft_cup/IMG_7744 have n=2 each and are excluded from this table; see dashboard's `low_confidence` flag):**

| signal(s) | balanced acc |
|---|---|
| duration | 0.698 |
| crossing_count | 0.688 |
| motion_max | 0.688 |
| duration + crossing_count | 0.688 |
| duration + crossing_count + motion_max | 0.667 |
| all six signals | ~0.62 (worse than any single length signal) |

Method: per active signal, z-score within session (raw scales don't transfer across format — PIC-7), sum z-scores, single global threshold maximizing balanced accuracy (same method PIC-7 used for crossing count alone). Swept all 63 non-empty signal subsets via the dashboard's `/score` endpoint; reported the top ones by brickwall balanced accuracy.

**Conclusion.** Fixing the leakage bug changed the numbers only slightly (0.708→0.698 for duration, 13→12 usable grade-1 examples) — the original finding wasn't an artifact of it, which is reassuring, but the fixed version is the one that's actually meaningful, since it's now built only from information the deployed pipeline could produce for new, unlabelled footage. `duration` and `crossing_count` remain redundant with each other (both proxy "how much play happened") and dominate: no combination of the built player-motion/kitchen signals beats either one alone, and combining everything is worse than either alone. `motion_max` is a new, mildly interesting entrant (tied at 0.688) that wasn't competitive before the fix — plausibly because it's now measured over the detector's own crossing-defined window rather than the human's padded one — but it's one session's data and shouldn't be trusted further without PIC-45.

**Caveat, the one that matters most.** None of this — PIC-7's original 0.73, this entry's 0.70, or anything the dashboard will produce on a future toggle — has been checked against a `quality` grade that's itself been consistency-checked. PIC-45 (grade the same rallies twice, blind, a day apart, same method as PIC-6) is still not done. Until it is, "length weakly predicts a human's highlight grade" is the right-sized claim; "length predicts highlight-worthiness" is not yet earned.

**Follow-up.**
1. PIC-45's consistency check is now the load-bearing next step for all of PIC-7's work, not just a nice-to-have — flagged, not yet started.
2. `motion_max`'s showing after the fix is worth re-checking once a second large-n session exists; one video isn't enough to act on.
3. `scripts/compute_quality_signals.py` needs re-running (cheap, cached) whenever a new dev session is labelled/graded, or if the shipped `gap_sec`/`min_crossings`/`margin_px` defaults change.

---

## 2026-08-20 — `court_wedge`'s `margin_px` re-derived dev-only, shipped default (160) holds — flat, not a fluke

**What this answers.** The `court_wedge` fix (this file, earlier today) shipped with `margin_px=160` inherited unexamined from `court_wedge`'s own function default — flagged explicitly as an open question, not a validated choice. `margin_px` only became a shipped, CLI-reachable parameter today (`court_wedge` was never wired into `src/cut.py` before this session), so it was never part of PIC-43's original three checklist items — those are `min_crossings` (re-derived 2026-08-19), `gap_sec` base (effectively answered via PIC-33's adaptive-gap template), and `court_wedge`'s `cap_court_heights=0.7`/`spread=0.5`, which remain **fully unchecked, not addressed by this entry**. This entry closes the `margin_px` question specifically, using the same dev-only discipline as PIC-43 — it is not a closure of PIC-43 itself.

**Method.** `scripts/search_margin_px.py` — same chain as the shipped pipeline (`court_wedge` gate → `track_ball` → `crossing_times` → `cluster_crossings`, `gap_sec=3.0`, `min_crossings=6`), swept `margin_px` ∈ {30, 50, 80, 110, 140, 160, 200, 250} against `dev` only (`brickwall`, `pb_draft_cup`, `IMG_7744`), IoU≥0.5. `eval` (IMG_7743) not touched.

| margin | brickwall (p/r) | pb_draft_cup (p/r) | IMG_7744 (p/r) | avg F1 |
|---|---|---|---|---|
| 30 | 0.60/0.80 | 0.67/0.67 | 0.61/0.55 | 0.643 |
| 50 | 0.62/0.80 | 0.60/0.67 | 0.62/0.65 | 0.655 |
| 80 | 0.64/0.80 | 0.62/0.72 | 0.57/0.65 | 0.660 |
| 110 | 0.64/0.80 | 0.65/0.72 | 0.54/0.65 | 0.661 |
| 140 | 0.64/0.80 | 0.59/0.72 | 0.54/0.65 | 0.650 |
| **160 (shipped)** | 0.64/0.80 | 0.59/0.72 | 0.54/0.65 | 0.650 |
| 200 | 0.64/0.80 | 0.59/0.72 | 0.56/0.70 | 0.660 |
| 250 | 0.64/0.80 | 0.59/0.72 | 0.52/0.70 | 0.652 |

**Zero-regression check against the shipped baseline (160), tolerance ±0.005:** 30 and 50 regress recall or precision on 2+ dev videos; 250 regresses IMG_7744's precision (0.542→0.519). **80, 110, 140, 160, and 200 all hold with zero regression anywhere** — a wide, flat band, not a single sharp optimum.

**Conclusion.** Unlike `min_crossings` (PIC-43, 2026-08-19), which had one clear winning combination well above the rest, `margin_px` has no real maximum in this range — the best avg F1 in the zero-regression band (110px, 0.661) beats the shipped default (160px, 0.650) by 0.011, which is inside noise already measured on this project (PIC-6: ~1/3 presence disagreement, ~0.6s boundary noise). **The shipped default survives a genuine dev-only re-derivation** — not because it's provably optimal, but because it already sits inside the flat, safe interior of a wide non-regressing range. No change made. The one-time `eval` (IMG_7743) held-out check was deliberately not spent here — there's no new config to confirm, and burning it only makes sense when a decision actually changes.

**Follow-up.** `cap_court_heights`/`spread` — PIC-43's actual remaining scope — are still untouched; `scripts/search_margin_px.py`'s pattern (grid sweep, zero-regression check against the shipped baseline, dev-only) is directly reusable for them, just swept over `court_wedge`'s other two parameters instead. If a future need (e.g. a specific camera's adjacent-court framing) pushes toward the edges of `margin_px`'s tested range, re-run with a finer grid around that edge rather than assuming the flat interior still holds everywhere.

---

## 2026-08-20 — PIC-43 (final piece): `cap_court_heights`/`spread` re-derived dev-only; the dev-favored candidate does NOT hold on held-out `eval` — the exact failure mode PIC-43 exists to catch

**What this answers.** `cap_court_heights=0.7`/`spread=0.5` (`court_wedge`'s own function defaults, never explicitly chosen) are the last unchecked constants from PIC-43's original three-item scope. `min_crossings` was re-derived 2026-08-19; `gap_sec` base was effectively answered by PIC-33's adaptive-gap template; `margin_px` was a separate, adjacent question closed earlier today. This entry does the actual thing PIC-43 asked for: a dev-only grid search, then — for the first time in this project — a genuine, one-time `eval` (IMG_7743) confirmation of whatever dev picks.

**Dev-only search.** `scripts/search_wedge_shape.py`: grid over `cap_court_heights` ∈ {0.4..1.0, None} × `spread` ∈ {0.0..1.0}, 64 combinations, `margin_px` held at its confirmed value (160), scored against `dev` only at IoU≥0.5. **53 of 64 combinations hold with zero regression against the shipped baseline** (another wide, mostly-flat band, same shape as `margin_px`) — but unlike `margin_px`, one region stands out: `cap_court_heights=0.4` (spread 0.5–0.6) reaches avg F1 0.670 vs shipped's 0.650, driven entirely by IMG_7744 improving on *both* precision and recall (0.54/0.65 → 0.61/0.70) with brickwall/pb_draft_cup completely unchanged. This looked like a clean win, not noise — the kind of candidate that's earned a held-out check, unlike `margin_px`'s genuinely flat result.

**Mechanism check, done initially from a still calibration frame, then corrected against the actual detection data, then confirmed by direct human review of real footage (CLAUDE.md's own rule — verify from playback, not a still frame or assumption).** The first-pass explanation offered here was "a tighter ceiling filters more of IMG_7744's spurious high-frame detections" — plausible-sounding, matching `court_wedge`'s own docstring, and **wrong**. Checked in two steps:

1. Pulled every detection in `cache/IMG_7744_predictions_k14.csv` falling in the band the two caps disagree on (image-y between the cap=0.4 and cap=0.7 lines, 2141 detections). If this were mostly static ceiling-light hallucinations, they'd cluster at a handful of fixed positions. `x` instead spans 586 to 1918, nearly the full 1920px frame width — not the signature of a small number of static false-positive sources.
2. Pulled 12 real frames at actual detection timestamps in that band (4 from the one mildly concentrated spot ~150–180px above the net line, 8 spread across the rest of the band) and marked exactly where TrackNet reported the ball. Operator reviewed all 12 against the real footage: **all 12 are the ball, correctly detected, in real play** — not lights, not clutter, not a tracking artefact.

**The band is genuine signal, confirmed, not junk of any kind.** So the tighter cap's dev-search win came from discarding real ball detections — high, but real, moments of play (plausibly overhead/attacking shots near the net, given the concentration point sits ~150–180px above net height) — not from filtering anything spurious. That doesn't fully explain *why* discarding real data happened to improve `IMG_7744`'s dev-measured precision and recall (a real detection removed mid-rally still leaves `track_ball` able to re-acquire the same ball once it drops back below the cap, so the mechanism for how this nets out at the rally-segment level isn't traced end-to-end here) — but it removes the false explanation cleanly, and it makes the held-out `eval` result make much more sense: discarding genuine ball data is inherently video-dependent and risky, which is exactly consistent with it costing precision on `eval` while happening to help two specific dev metrics on one video.

**Held-out `eval` check (IMG_7743, first genuine use this project has made of this discipline) — same pre/post-bump split-calibration method as 2026-08-17:**

| config | eval precision | eval recall | eval F1 | dev avg F1 |
|---|---|---|---|---|
| shipped (cap=0.7, spread=0.5) | 0.440 | 0.755 | **0.556** | 0.650 |
| candidate (cap=0.4, spread=0.5) | 0.423 | 0.774 | **0.547** | 0.670 |

**The candidate does not hold.** On `eval`, it isn't a clean win at all — it trades precision for recall (0.440→0.423, 0.755→0.774) rather than improving both the way it appeared to on `dev`, and comes out slightly *behind* the shipped default on F1 (0.547 vs 0.556). A config that looked unambiguously better on three dev videos turns out to be a wash — arguably a net loss — on the one video never touched during selection.

**Conclusion.** `cap_court_heights=0.7`/`spread=0.5` are kept, unchanged. This is exactly the outcome PIC-43's own issue text anticipated as a live possibility ("if the eval number is materially worse... that is the real finding this exercise exists to surface, not a failure to hide") — and it's the first time this project has actually run the dev-search → eval-confirm loop all the way through and found the dev winner *doesn't* survive. `min_crossings=6`+adaptive (2026-08-19) and `margin_px=160` (earlier today) both survived this same kind of check when it was available; this is the first constant that didn't, and it's informative precisely because the other two didn't fail the same way — it's evidence the held-out check is doing real work, not passing everything through.

**This closes PIC-43.** All three original constants (`min_crossings`, `gap_sec`, `court_wedge`'s shape parameters) have now been re-derived dev-only and reported against `eval` at least once, per the issue's own checklist. `margin_px`, not part of the original scope, was closed alongside it.

**Follow-up.**
1. The mechanism hypothesis (tighter cap filters IMG_7744-specific spurious high detections) is now weaker evidence than it looked — worth remembering if IMG_7744-specific tuning comes up again, since the same reasoning was used to justify a change that didn't survive held-out validation.
2. `eval` has now been touched once this phase, per `LABELING.md`'s rule — no further `eval` scoring should happen until the next phase boundary, regardless of how promising a future dev candidate looks.

---

## 2026-08-20 — PIC-42 candidate check: zero-shot paddle detection (YOLO-World) works on real footage, untrained

**Context.** PIC-42 (signals beyond ball-crossing for telling a real rally from a casual exchange) is a parking spot for untested candidates; its own rule is to check a signal separates real signal from noise *before* building anything. Paddle tracking wasn't one of the five listed candidates — came up in conversation as an alternative to reviving `src/players.py`'s foot-point data (which is the wrong height for hit detection — it's a ground-contact point, not a hand/paddle position). Plain COCO-pretrained YOLO (`yolov8n.pt`, already used for player detection) has no "paddle" class and won't detect one. Checked whether a zero-shot open-vocabulary detector could, with no training at all, before considering a real custom-training effort.

**Method.** `ultralytics.YOLOWorld` (`yolov8s-world.pt`), prompted with `["paddle", "table tennis paddle", "racket", "tennis racket"]` — no pickleball-specific class exists in its vocabulary, closest concept is "tennis racket." Tested against `cache/IMG_7744_calib_frame.png` (a real, unmodified calibration frame, 4 players visible, 3 holding paddles near the net) two ways: a zoomed-in crop, and the full frame at native resolution with no cropping.

**Result.**
- Zoomed crop: all 3 visible paddles correctly boxed, labeled "tennis racket" (conf 0.10–0.39).
- **Full frame, no cropping, `imgsz=1920`**: correctly detected the paddle at the nearest player's hand (conf=0.50) plus 3 lower-confidence hits on the other players' paddles — all real, all correctly positioned, no manual help.
- At the default `imgsz=640`, this same full frame produced **0 detections** — paddles are too small in a wide establishing shot at that resolution. Needed full resolution to register at all, which costs more per-frame compute than the 640-default inference this project already runs for players/ball.
- One environment side effect: `ultralytics` auto-installed `git+https://github.com/ultralytics/CLIP.git` into `.venv` on first `YOLOWorld` import (needed for its text-prompt encoding) — not requested, flagged rather than left silent.

**Conclusion.** Zero-shot paddle detection is viable on this project's real footage without any custom training or labeled data — genuinely promising as a cheap first move on PIC-42's paddle-tracking idea. Not proven yet: this is one still frame, not a video — fast swing motion and motion blur during an actual hit are the real test, and haven't been checked. Also unresolved (flagged when this idea first came up): even with working paddle detections, naively combining paddle position with ball trajectory isn't guaranteed to help — a 2026 racket-sports benchmark (RacketVision, tennis/table-tennis/badminton) found naive concatenation of racket-pose features *hurt* trajectory prediction; a real fusion mechanism was needed to see any gain. Getting detections is step one, not the whole answer.

**Follow-up.**
1. Run this against a short real clip (not a single frame) to check whether detection holds up through actual swing motion and blur, before investing further.
2. If it holds up on video, the actual product question (does paddle-contact timing help separate real rallies from dead-time, PIC-31's original problem) is still untested — detection working is a prerequisite, not the answer itself.
3. `imgsz=1920`'s compute cost needs to be weighed against just detecting paddles in a lower-res proxy stream if this goes further, similar to the proxy-video idea already on record for the cloud-hybrid architecture (PROGRESS.md, 2026-08-12).

---

## 2026-08-20 — PIC-42 paddle-tracking candidate, follow-up #1: fails on real video — the single-frame test was misleading

**What this checks.** Follow-up #1 from the entry above: does `YOLOWorld` hold up across an actual rally, not one lucky still frame. Ran it at every frame (30fps, `imgsz=1920`) across a full real rally (`IMG_7744` rally 4, grade 1, 390.4–401.0s, 320 frames), `conf>=0.05`.

**Result: it does not hold up. Two distinct, real failure modes, not just occasional noise.**

1. **A systematic false positive.** The blue net-post roller equipment (visible at both net posts in every frame) gets confidently misdetected as "tennis racket" — 0.47 confidence in one frame, 0.06 in another. Same wrong object, not a one-off.
2. **Real paddles frequently missed entirely, even outside fast motion.** In one representative mid-rally frame, all 3–4 paddles visible in normal ready-position (players just standing, not mid-swing) produced **zero detections** — the only box present was, again, the net-post roller. This isn't a motion-blur problem specifically; the detector is unreliable on paddles held plainly in view.
3. **Duplicate/overlapping boxes on the same real paddle** at low confidence thresholds (one frame produced 15 boxes clustered around what's realistically 4 real paddles) — `YOLOWorld`'s NMS isn't cleanly collapsing near-duplicate detections at this threshold.

**No confidence threshold resolves this cleanly.** Swept `conf` from 0.05 to 0.3 across all 320 frames: low thresholds keep the false-positive/duplicate-box noise (many frames with 5–16 "paddles"); raising the threshold to clean that up produces 50–62% of frames with **zero** detections at all. There's no middle value that gives reliable, clean per-frame paddle counts.

**Conclusion.** The earlier single-frame test (this file, entry above) was real but misleading as a signal of readiness — it happened to land on a frame where the zero-shot vocabulary ("tennis racket," the closest concept to a pickleball paddle) worked. Across real play, it doesn't generalize: a systematic false-positive source (net-post equipment) and frequent misses of clearly-visible real paddles make the raw output unusable as-is for anything downstream (contact detection, or even just "how many paddles are in this frame"). This is exactly the caution flagged in the prior entry's follow-up #1, now confirmed.

**Follow-up.**
1. Plain zero-shot `YOLOWorld` is not viable for paddle tracking as tested. Before spending more effort here: try a heavier zero-shot detector (Grounding DINO) to see if the false-positive/miss pattern is `YOLOWorld`-specific or general to zero-shot detection on this footage; or reconsider whether this whole direction is worth a real custom-trained detector instead (RF-DETR, per the earlier model-landscape check) given zero-shot didn't hold up cheaply.
2. The net-post-roller false positive is worth remembering independent of paddle tracking — any future object-detection work on this footage (player detection, paddle detection, anything YOLO-family) should be aware that blue net-post equipment is a recurring confusable object.
3. This does not touch PIC-31's actual question (does *any* non-ball signal separate real rallies from dead-time) — paddle tracking was one candidate way to get at ball-contact timing, and it's now the second candidate (after the duration/rate threshold, PIC-31) to come back negative on this project.

---

## 2026-08-20 — PIC-42 paddle-tracking candidate, follow-up #2: Grounding DINO recovers cleanly where YOLO-World failed

**What this checks.** Follow-up #1's own recommendation: is the zero-shot failure `YOLOWorld`-specific, or general to zero-shot detection on this footage. Installed `transformers` (HuggingFace's `IDEA-Research/grounding-dino-tiny`, the standard way to run Grounding DINO now) and re-ran the identical test — same rally, same frames, prompted `"a paddle. a tennis racket."`.

**Result: meaningfully better, not just different.**
- **99% of frames (316/320)** have at least one plausible paddle-scale detection (`area<15000px²`), versus `YOLOWorld`'s pattern of alternating between noise-heavy and empty. Count distribution peaks at **4** (67 frames) — matching the real number of paddles in view — not scattered 0–16 the way `YOLOWorld`'s was.
- Checked the *exact* frame (t=395.4s) where `YOLOWorld` completely failed — zero real detections, false-positived on the net-post roller instead. Grounding DINO gets **3 of the 4 real paddles correctly, tightly boxed** on that same frame.
- A second spot-check frame (t=390.4s, near serve) again: all 3 visible paddles correctly boxed.

**Two known, filterable failure modes remain — not a clean solve, but a tractable one:**
1. **Whole-body boxes** (a large box spanning an entire player, ~0.15–0.26 confidence — overlapping the real paddle boxes' confidence range, so threshold alone won't separate them). Filterable by size: real paddle boxes are consistently small (tens to low hundreds of px²), whole-body boxes are an order of magnitude larger. The `area<15000px²` filter already used above catches this.
2. **The net-post roller — the same confusable object `YOLOWorld` also misfired on** — persists as a secondary detection in both spot-checked frames, small enough to survive the size filter. Unlike the whole-body case, this needs a different fix: the net-post rollers sit at a roughly fixed position relative to the calibrated net line, so a position-based exclusion (similar in spirit to `court_wedge` excluding off-court regions) is the natural next filter, not a confidence or size threshold.

**Cost.** ~0.4s/frame on GPU (`grounding-dino-tiny`) — about 10x slower than `YOLOWorld`'s ~0.034s/frame, but still under 2 minutes for a full 320-frame, 10.6s rally. Real cost at full-video scale, not free, but not prohibitive for testing.

**Conclusion.** The `YOLOWorld` failure was largely model-specific, not a fundamental limit of zero-shot detection on this footage. Grounding DINO is a real candidate to build on — genuinely usable paddle localization once the two known false-positive sources are filtered (one already solved by size, one with a clear, cheap fix available). This reopens the paddle-tracking direction that follow-up #1 had mostly closed.

**Environment note.** `transformers` (HuggingFace) installed into `.venv` for this test — not previously a project dependency.

**Follow-up.**
1. Build the position-based net-post exclusion (reuse existing calibration data, same pattern as `court_wedge`) and re-run the full-rally check with both filters applied together — the real bar is "clean paddle count per frame across a whole rally," not spot-checked frames.
2. Still unproven end-to-end: even clean paddle positions need to be combined with ball trajectory to detect an actual contact event (the original ask) — detection quality was the blocker being tested here, not the full pipeline.
3. Revisit PIC-31's actual question once contact detection exists: does paddle-contact timing distinguish real rallies from dead-time exchanges any better than the duration/rate threshold already ruled out.

---

## 2026-08-20 — PIC-42 paddle-tracking candidate, follow-up #3: tried a second camera (brickwall) instead of the net-post filter — found different clutter, `court_wedge` solves it only partially

**What this checks.** Follow-up #1/#2 only ever tested one camera (IMG_7744). Before building a filter anchored to IMG_7744's specific false-positive object (the net-post roller), ran the identical Grounding DINO pass against a `brickwall` rally (10s, 300 frames at 30fps, `t=2.55-12.55s`, the session's first labelled rally) — a different camera, different court, different venue entirely. Watched the result as an actual annotated video (all 300 frames re-encoded to mp4 with detection boxes + calibrated net-post markers drawn on, opened in VLC), not stills — this project's own rule for judging real-vs-noise calls.

**Result: brickwall has no net-post roller (checked by eye first — plain black net stand, no equipment) and no false positives near the net posts at all. But it has two different recurring false-positive hot spots, neither related to the net:**

1. **A maintenance pole/squeegee leaning against the wall on the upstairs spectator balcony** (image region ~x=280±60, y=130±60) — 307 detections there across the 300-frame clip. Its rounded white head is genuinely paddle-shaped in silhouette, a real static object, same *category* of mistake as IMG_7744's roller (a fixed off-court object with a paddle-like shape) but a completely different object.
2. **An item near the front check-in desk** (~x=600±60, y=245±60) — 591 detections, persistent across the clip. Possibly a real paddle held by someone off-court, not confirmed a hallucination the way the pole is.

Real paddles were still detected correctly in the same frames (both players' paddles boxed in frame 99, e.g.) — the detector itself keeps working; what it hallucinates is different per venue.

**This ruled out a net-post-specific filter as the next build and motivated trying `court_wedge` (the off-court gate already shipped and validated for ball detections) instead** — the reasoning being that every false-positive source found so far, across two cameras, is a real, static, *off-court* object.

**Built:** `src/paddles.py`'s `filter_paddle_boxes(boxes, calib, area_max=15000.0, **wedge_kwargs)` — area filter for whole-body boxes, then `court_wedge(calib)` applied to each box's center. 5 new tests (`tests/test_paddles.py`), full suite 112/112 (`tests/`; the pre-existing `archive/` collection error is unrelated, retired YOLO path).

**Validated against all 2,289 raw brickwall detections from the video above, not just the spot-checked frames:**

| region | raw count | `court_wedge` @ shipped margin_px=160 | @ margin_px=100 |
|---|---|---|---|
| balcony pole | 307 | 307 survive (untouched) | **0 survive — fully removed** |
| front-desk item | 591 | 591 survive | **591 survive — untouched at any margin, including 0** |
| everything else (likely real) | 1,122 | 1,118 survive | 1,079 survive (~3.5% collateral loss) |

**Mechanism, checked directly rather than assumed:** the balcony pole is only excluded once `margin_px` is tightened well below the shipped 160 (tuned for ball detections, not this) — at 160 the pad is simply wide enough to still include it at that image depth. The front-desk item can't be excluded by `court_wedge` at *any* margin, because at that image height its x-position falls **inside** the court's own reprojected corridor — `court_wedge` only reasons about the court's x-extent at each image depth, with no notion of "behind the baseline fence." A real ball or paddle at that same image position would be geometrically indistinguishable to this gate.

**Conclusion.** `court_wedge` is a real, partial win — it fully solves the balcony-pole-shaped problem (an object off to the side of the court's projected column) once its margin is re-derived for this purpose, but it structurally cannot solve the front-desk-shaped problem (an object that happens to sit inside the column). Reusing the ball-detection gate as-is (shipped margin) does nothing for either case tested here — it must be re-tuned specifically for paddle filtering, not inherited.

**Open question raised by this (not yet answered): there is no single static geometric mask that will generalize across venues.** Two cameras in, already two different confusable objects (net-post roller, balcony pole) plus one filter-proof case (front-desk item) — a real venue will keep introducing new off-court objects a hand-tuned position mask can't anticipate. This argues for a filter based on something that stays true across every venue, not the specific geometry of any one of them — e.g. proximity to an actually-detected player (a real paddle is attached to a person's hand; none of today's three false-positive sources are).

**Same-day addendum: distance-to-nearest-player checked, and it only solves one of the two cases.** Ran `src/players.py`'s existing YOLO person detector (`sample_fps=5.0`, COCO 'person' class, no new training) over the same clip and measured each false-positive/real detection's distance to the nearest detected person box:

| region | n | median dist-to-player |
|---|---|---|
| balcony pole | 307 | 189px |
| front-desk item | 591 | **0px** |
| everything else (likely real) | 1,122 | 0px (p90 = 2px) |

The balcony pole separates cleanly (189px vs. a real-detection band that never exceeds 2px at p90) — a clean binary split, no threshold-picking needed. **The front-desk item does not separate at all** — it sits at the same near-zero distance as genuine paddle detections, because YOLO correctly detects the person standing at the desk holding it; proximity-to-*any*-person can't tell a playing player from a bystander. This is itself informative: it isn't just this instance of the case that fails, it points at *why* the case is hard in a way that generalizes — the missing distinction is "on-court player" vs. "any detected person," which position-based reasoning alone (court_wedge or a simple distance-to-person check) can't supply without also knowing which people are inside the court.

**Follow-up.**
1. Re-derive `margin_px` specifically for paddle filtering (dev-only, same discipline as PIC-43) — the shipped ball-tuned 160 was shown here to do nothing for the one case it can solve.
2. Distance-to-player is a genuine partial win (balcony pole, cleanly), but the front-desk case needs the *on-court* distinction specifically — e.g. gate on distance to a player that itself passes `src/players.py`'s existing `on_court` check, not any detected person. Not yet checked whether that combination actually clears the front-desk case; the desk person may well be standing close enough to the court boundary to pass a loose `on_court` margin too.
3. Both hot spots' `dist_to_post`-style measurements (this file, follow-up #2's net-post radius check) and this margin-based one point the same direction: a purely static, position-based mask is inherently a per-venue patch, not a general solution. Distance-to-player generalizes better (no venue-specific geometry needed) but isn't sufficient alone either — the emerging pattern across `PIC-31`/`PIC-42`'s candidates so far is that no single signal cleanly separates real from spurious; combining weak signals is the likely shape of an eventual answer, not finding the one filter that works.

---

## 2026-08-20 — PIC-42 paddle-tracking candidate, follow-up #4: compound-phrase prompting doesn't fuse concepts (documented, confirmed); explicit on-court-player pairing does, partially — same ceiling as court_wedge, for a confirmed real-world reason

**What this checks.** Two follow-ups on the same open question: does anything cleanly separate a real on-court paddle from the front-desk/balcony false positives without a per-venue geometric mask.

**Attempt 1: prompt Grounding DINO with the compound concept directly** (`"a person holding a paddle."` instead of `"a paddle. a tennis racket."`), on the theory that requiring the joint concept might exclude a real object held by a non-playing person, or a real person standing near a non-paddle object. **Does not work, and the reason is documented, not a quirk of this prompt's wording:** Grounding DINO uses "sub-sentence level text features" specifically to let one query return multiple independently-grounded phrases. Confirmed on the same 300-frame brickwall clip — the compound prompt just adds standalone `"person"`/`"a person"` detections on top of the existing `"paddle"` ones (balcony: 86× "a person", 12× "person", 0 fused detections; desk: 97× "a person", 19× "paddle", 17× "person"). Checked the actual boxes: at the balcony, it now tightly boxes the *real spectator* standing there — a real person, correctly labeled, just not a playing one. The joint concept has to be enforced by code, not by prompt phrasing.

**Attempt 2: explicit fusion in code.** Built `src/paddles.py`'s `filter_paddle_boxes_by_on_court_player(paddle_boxes, player_boxes, calib, max_dist_px=150.0, **on_court_kwargs)` — pairs each paddle box to its nearest detected player box (`src/players.py`'s existing YOLO person detector, already used for `mean_motion`/`n_at_kitchen`), then requires that specific player to pass the existing `on_court` check (via `foot_point` + homography projection), not just any nearby person. 4 new tests added to `tests/test_paddles.py` (9 total in that file, on top of follow-up #3's 5), full suite 116/116 (`tests/`).

**Validated against the same 300-frame brickwall clip and the same three groups (balcony pole, front-desk item, everything else), with real player detections (`detect_players`, `sample_fps=5.0`), not synthetic data:**

| region | raw (paddle-scale) | default (`y_margin=10`) | `y_margin=2.0` |
|---|---|---|---|
| balcony pole | 130 | **1 survives** | 1 survives (unchanged) |
| front-desk item | 591 | 557 survive (barely touched) | **274 survive (54% reduction)** |
| everything else (likely real) | 1,122 | 1,031 survive | 1,031 survive (no extra cost) |

**Balcony: fully and robustly solved** — not near any player, on-court or off, at any margin tested. **Front desk: only partially solved, and the reason was measured directly rather than assumed.** Projected the desk bystander's actual foot point through the calibration: **court coordinates (5.9ft, 53.8ft)** — inside the court's 20ft width, only 9.8ft behind the 44ft baseline. The default `y_margin=10` (deliberately generous — built to keep real players who lunge deep for lobs) lets them through because they are, in real-world feet, that close to the court. Tightening `y_margin` to 2.0 roughly halves the desk survivors with *zero* additional cost to real detections (`rest` holds flat from `y_margin=10` down to `2.0`, then craters past `0.5` — over half of real detections lost below ~1ft margin, a sharp cliff not worth crossing). The remaining 274 desk-area survivors pair with a *different*, genuinely on-court player nearby (plausibly someone near the baseline corner) — not fixable by this lever at all, because the pairing itself is correct; the ambiguity is real.

**Conclusion.** Two independent filters (`court_wedge`'s off-court gate, this on-court-player fusion), tested on two different cameras, hit the *same shape* of ceiling: each fully solves the case that's geometrically/spatially distant, and only partially solves the case that's genuinely close to the court in the real world. This sharpens the open question from the previous entry: it isn't just "every venue has new clutter a hand-tuned mask can't anticipate" — some off-court objects/people are close enough to real play, in actual feet, that position-based reasoning of any kind (geometric mask or player-proximity) structurally cannot separate them from legitimate deep-court play. That's not a bug to keep tuning around; it's a ceiling on what a purely spatial signal can do here.

**Follow-up.**
1. Neither `court_wedge`'s `margin_px` nor this filter's `y_margin` is re-derived/chosen yet — both were spot-checked on one clip. If either direction is pursued further, needs the PIC-43-style dev-only sweep before being called a real default.
2. The next lever that isn't purely spatial: gate on whether the frame falls inside an actual detected rally window (`cluster_crossings`'s own output) — a bystander at the desk has no reason to be active specifically during live points, whereas a real deep-court player does. Untested; would need per-frame rally-window membership, which the pipeline already computes for other purposes.
3. Confirms `PIC-31`/`PIC-42`'s recurring pattern one more time: no single signal (duration/rate, zero-shot detection choice, prompt phrasing, geometric mask, player-proximity) cleanly separates real from spurious on its own.

---

## 2026-08-20 (later) — PIC-10: attempted to score the Gemini rally verifier; blocked before a single clip processed, but the eval-scoring machinery is now real and reusable

**What this attempts.** `PIC-10`'s own spec: standardize clip encoding, run `src/verify.py` over the detector's proposed segments on `IMG_7743`, score its verdicts against the 33 hand labels, compare against just raising `min_crossings`. Motivated by a broader push this session to look past crossing-count arithmetic toward more capable signals.

**Reproduced the detector's segments properly first, and found a real discrepancy worth flagging.** Using the project's own documented split-calibration method for `IMG_7743` (pre/post camera-bump at t=2900s, separate calibration per half, ADR-049) at IoU≥0.5: **91 segments, 26 matches (TP), 65 false positives** — precision 0.286, recall 0.788. This exactly reproduces the *segment count* from the 2026-08-17 split-calibration entry (91), but **not** the precision/recall figure `PIC-43`'s held-out `eval` check reported earlier this session (0.440/0.755) for what should be the same shipped config. Not reconciled — likely an informal-IoU-vs-0.5 difference (the 2026-08-17 entry predates this project's IoU≥0.5 convention per `CLAUDE.md`'s own caveat) or a config difference (`adaptive_gap` on/off) not carried over faithfully here. Flagged, not chased further this session — whoever picks up `PIC-10` next should reconcile which number is right before trusting either for a new comparison.

**Standardized the encoding question `PIC-10` itself asks for**, by fixing it to what's actually true rather than picking a new recipe: clips cut with the exact same `ffmpeg` command production already uses (`src/render.py`'s `clip_command` — libx264, veryfast, no audio) plus the same `pad_sec=3.0` real output gets. This is the fairest test available — it scores the verifier against what a real deployed post-filter would actually see, not an arbitrary third encoding. All 91 clips confirmed well within Gemini's inline-request size limit (max 24.4s + padding ≈ 30s; the earlier project note about a size problem was for a 5-minute clip, not these).

**Blocked immediately, before any real result.** All 6 pilot calls (3 TP, 3 FP) returned `429 RESOURCE_EXHAUSTED — prepayment credits depleted` — the same pre-existing Google AI Studio billing cap already blocking `/committee-review`'s Gemini reviewer all session (`ai.studio/spend`). Zero clips were actually judged; this is not a data point about the verifier's accuracy, just a billing block.

**What's real and reusable from this attempt, despite the block:** the split-calibration segment reproduction + TP/FP labeling (`/tmp/.../img7743_split_segments.py`, not yet moved into `scripts/`) and the resumable scoring script (`/tmp/.../run_gemini_verify.py` — skips already-scored clips, writes incrementally) are both correct and ready to run the moment billing is resolved. Neither is committed to the repo yet (both still in the session's scratch directory).

**Conclusion.** `PIC-10` remains open and blocked on the same operator-only billing issue noted earlier today — not something fixable from a coding session. The segment-count discrepancy against `PIC-43` is a new, small, unresolved loose end worth someone's attention independent of the Gemini question.

**Follow-up.**
1. Resolve the billing cap (`ai.studio/spend`, operator action), then re-run `run_gemini_verify.py` — it will resume from wherever it left off.
2. Reconcile the 0.286/0.788 (this entry, IoU≥0.5, 91 segments) vs. 0.440/0.755 (`PIC-43`, same nominal config) discrepancy before trusting either as *the* current shipped-config eval number.
3. Move `img7743_split_segments.py`'s split-calibration + TP/FP-labeling logic into `scripts/` if this pattern (label detector segments against hand labels for something other than precision/recall — e.g. training data for a classifier, see the same-day direction-setting discussion below) gets reused, which is likely.

---

## 2026-08-20 (end of session) — Direction-setting: moving past crossing-count arithmetic, options researched and scoped, none built yet

**Not a scored experiment — a record of a real planning conversation**, kept here per this project's own convention of recording decisions that change direction, so the next session doesn't re-derive it.

**The question.** Today's whole paddle-tracking arc (this file, follow-ups #1-#4) and the running `PIC-31`/`PIC-42` thread both point at the same ceiling: no single hand-picked signal (duration, crossing rate, geometric masks, player-proximity) cleanly separates a real rally from dead time or clutter. Prompted a broader question: is it time to move from hand-tuned arithmetic to an actual trained model, and if so, which kind.

**Real project history surfaced, not previously connected explicitly:** the current ball-crossing-only approach was not the original design. `ADR-028` (2026-07-30) originally made **player geometry** (direction-reversal rate of player velocity, via the homography) the *primary* rally detector, with ball presence as a secondary refinement. `ADR-047` (2026-08-13) reversed that — but its own text shows this was **retroactive reconciliation of code that had already drifted to ball-first for cost/performance reasons**, not an upfront decision to keep things simple. The player-geometry approach itself was never cleanly validated either way: the one real-footage read available (`ADR-039`, 2026-08-08) suggested it *couldn't* separate rallies from dead time, but that test was confounded by camera zoom, and the direction-reversal hypothesis's own planned ablation test was never run. Net: today's "just arithmetic" state is a real, current fact about the shipped pipeline, but not a settled, deliberate design philosophy the way it was initially characterized in conversation — worth not repeating that overclaim.

**Options researched (web search, not just reasoning from memory), ranked cheapest-to-try:**
1. **Finish scoring the existing Gemini video verifier** (`src/verify.py`, `PIC-10`) — see the entry above. Blocked on billing, not on anything technical.
2. **A small trained classifier** over already-computed per-segment features (duration, crossing count/rate, `mean_motion`/`n_at_kitchen` from `src/events.py`) — realistic at this project's actual data scale (~140 hand-labeled rallies across 4 videos). Not yet built.
3. **A full sequence model (BiLSTM/GRU)**, the shape of approach real badminton research uses for this exact problem (serve-start + rally-end via BiLSTM/CNN + gradient computation, 81% accuracy; hit detection via a GRU fusing court+pose+shuttlecock position, 96% accuracy — closest published precedent found). Requires **an estimated 1,500-3,000+ labeled rallies, ideally from many different venues/cameras**, vs. today's ~140 from 4 videos — roughly 40-100+ additional full sessions at this project's current per-video labeling yield. Not started.
4. **Modern sports action-spotting architectures** (T-DEED and similar, SoccerNet's current state of the art for "rare precise-timing events in long video under class imbalance") — the most powerful, most expensive option; real and current, not started.

**Checked whether option 3 could be fine-tuned from an existing pretrained model instead of trained from scratch, rather than assuming it needs to start from zero.** Found real candidates with actual downloadable weights, not just papers:
- `arthur900530/Automated-Hit-frame-Detection-for-Badminton-Match-Analysis` — pretrained court/pose/hit-detection weights, the exact paper behind the 81%/96% figures above. **Code: MIT.**
- `qaz812345/TrackNetV3` — pretrained shuttlecock-tracking weights, a newer generation than the badminton-derived TrackNet weights this project currently runs. **Code: MIT.**
- `arturxe2/T-DEED` — the soccer action-spotting architecture. **Code: GPL-3.0**, and trained on SoccerNet, whose own dataset carries separate research-use terms — the highest-friction option of the three for eventual commercial use.

**Real gap found in all three: the repos' licenses cover the code, not confirmed to cover the pretrained weights.** Checked each README directly — none disclose usage terms for the weights themselves or the exact dataset they were trained on beyond a name. MIT-licensed code does not, by itself, guarantee the weights are clear to ship in a commercial product; that needs either asking the authors directly, training far enough past the starting weights that the derivative isn't meaningfully "their" model anymore, or accepting a cleaner but less pickleball-specific general-purpose pretrained backbone instead. Not resolved — flagged as the real blocker before committing to this path for anything beyond internal prototyping.

**Also surfaced: the planned 40-100 video data-collection commitment (for option 3, from scratch or fine-tuned) has a real prerequisite that's already sitting open.** This project already found, this session, that its own labeling process had an inconsistency problem (the operator was unconsciously quality-gating which exchanges counted as a rally, contrary to `LABELING.md`'s written binary policy) — recognized and corrected in principle, but the clean re-confirmation test (`PIC-44`, both passes under the now-settled standard, on never-before-labeled footage) hasn't been run. Labeling 40-100 more videos before confirming that fix actually holds risks baking the same inconsistency into a much larger dataset.

**Conclusion.** No new model was built this session. What exists now: a clear-eyed, sourced picture of what's actually achievable at this project's current data scale (option 2, realistic near-term), what a genuinely bigger step would cost in labeled data (option 3, ~1,500-3,000+ rallies, 40-100+ sessions), real fine-tuning candidates for that bigger step with an unresolved licensing gap, and an identified prerequisite (`PIC-44`) that should be cleared cheaply before committing to a large labeling effort.

**Follow-up, in the order they'd actually need to happen:**
1. Run `PIC-44`'s cheap re-test first (one more stretch, labeled twice, under the now-settled binary standard) — the whole large-scale-labeling plan depends on this holding.
2. Resolve the pretrained-weight licensing gap (contact the badminton repo authors, most direct path) before treating fine-tuning as a cleared option, independent of whether it turns out to help.
3. If pursuing the near-term option (2), build the summary-feature classifier described above — it's buildable today, no new data collection required, and provides a real baseline to compare any bigger investment against before committing to it.
4. None of this is committed to Linear as a new tracked issue yet — this entry is the record until that happens.

---

## 2026-08-21 — PIC-47: TrackNetV3 (`qaz812345/TrackNetV3`) first real benchmark, on `brickwall_30fps`

**Hypothesis.** TrackNetV3 is a newer-generation pretrained shuttlecock/ball tracker than the badminton-derived TrackNet weights (k14) this project currently ships. Worth benchmarking as a possible detector replacement, contingent on resolving its weight-licensing gap (2026-08-20 entry above) before shipping — this run is purely a detection-quality data point, not a decision to switch.

**Setup.** `brickwall_30fps` (`dev`), `--eval_mode nonoverlap`, full 25.2-minute video (~15.5 min inference). Scored through the identical shipped pipeline — `court_wedge → track_ball → crossing_times → cluster_crossings → match_intervals`, same `gap_sec=3.0`/`min_crossings=6`, same labels, IoU≥0.5 — as the existing k14 baseline, so the comparison isolates the detector swap.

**Result.**

| Detector | Precision | Recall |
|---|---|---|
| k14 (shipped, fixed `gap_sec`) | 0.64 | 0.80 |
| k14 (adaptive `gap_sec`, PIC-33) | 0.76 | 0.91 |
| **TrackNetV3** | **0.694** | **0.971** |

TrackNetV3 beats the shipped config on both metrics, and beats even the adaptive-gap k14 config on recall (missed only 1 of 35 real rallies) — but trails adaptive-gap k14 on precision.

**Conclusion.** A genuinely promising first data point, not a decision — this is one video, the cleanest one in the project, picked for exactly that reason. It is also a *detector* result, not a downstream one: it cannot touch `PIC-31`'s dominant remaining failure mode (the ball genuinely, correctly crossing the net during dead time), since that's downstream pipeline logic no detector improvement can fix in principle.

**Follow-up.**
1. Run the same benchmark on `pb_draft_cup` and `IMG_7744` before this means anything conclusively — one video is not enough to call it a general win.
2. Before shipping (not before further benchmarking): resolve the weight-license gap flagged in the 2026-08-20 entry above — the checkpoints are pretrained on badminton data, code is MIT, but the weights' own redistribution/usage terms are undisclosed.
3. Filed as Linear PIC-47, with this result as a comment.

---

## 2026-08-21 (later) — Kitchen dinks double-count net crossings: a structural defect of the crossing-count signal itself, not a detector artifact

**What prompted this.** Building a 2-clip highlight reel from the TrackNetV3 brickwall segments (ranked by raw crossing count, the only proxy score `src/cut.py` has), the operator flagged the mechanism directly: near the kitchen, a single return can cross `net_y` twice — once going up and over the net, once again as it drops into the kitchen — before the opponent's return. `crossing_times` (`src/ball.py`) is a 1D signal (image-y vs. one pixel row), blind to court depth, so it has no way to tell "two shots" from "one shot's rise-then-fall through the same row."

**Checked against real tracked-ball data**, not asserted. Pulled `crossing_times` for the two rallies in the reel (TrackNetV3 predictions, same court gate/tracker as shipped) and bucketed the gaps between consecutive crossings:

| gap | count | % |
|---|---|---|
| 0.00–0.15s | 26 | 13% |
| 0.15–0.30s | 34 | 18% |
| 0.30–0.50s | 48 | 25% |
| 0.50–1.00s | 69 | 36% |
| 1.00s+ | 16 | 8% |

193 gaps total, rally 1 (92 "crossings," 41.5s) and rally 2 (106 "crossings," 59.0s). 13% of gaps are under 150ms — not achievable as two independently hit shots — and another 18% sit in a band a fast dink exchange could plausibly explain but a same-shot double-crossing explains just as well. This is exactly the kitchen mechanism described, confirmed on real data rather than assumed from the theory alone.

**This is a property of the crossing-count primitive, not of TrackNetV3 or k14 specifically** — any detector feeding the same `crossing_times`/`cluster_crossings` pipeline inherits it, since it depends only on how the 1D image-y-vs-net_y signal is defined, not on detection quality. **Not a reason to distrust crossing bursts as an activity signal** — a dense burst of crossings still reliably means "something real is happening at the net" — but the raw *count* is not a reliable proxy for shot count, rally intensity, or duration, because the inflation scales with how much kitchen play happened, which varies rally to rally. This is likely why both reel clips (this session) landed on extended dink exchanges rather than a spread of different rally types: ranking by raw crossing count structurally favors kitchen-heavy rallies.

**Considered and rejected a fixed-time debounce (merge crossings within some short window into one) as a fix, per the operator: a real fast exchange with a bounce off the floor before the return can legitimately produce genuine crossings faster than any safe debounce window would allow** — a fixed-gap merge would just trade one systematic miscount for another (now undercounting genuinely fast real exchanges). No time-gap-only fix is safe here; distinguishing the two needs something that looks at trajectory shape (e.g. whether the ball's arc actually goes back over net height, vs. stays low the second time), not just inter-crossing timing.

**Conclusion.** A confirmed, data-backed third failure mode for the crossing-count signal, distinct from `PIC-34`'s phantom crossings (no real rally, ball never crosses) and `PIC-31`'s dead-time crossings (real crossing, wrong context) — this one happens *during* genuine, correctly-detected rally play and just inflates the count. Affects anything treating crossing count as a literal shot-count/intensity proxy: `PIC-46`'s classifier `crossing_rate` feature, `PIC-14`'s stalled ranking-signal question (shot count was supposed to be a ranking input and was never available — this explains why crossing count isn't a clean substitute either), and any future crossing-count-based ranking, including the ad hoc one used for this session's reel.

**Follow-up.**
1. Filed as Linear `PIC-48` — cross-referenced from `PIC-42` (signals beyond ball-crossing), `PIC-46` (classifier features), `PIC-14` (ranking signals).
2. No fix attempted or recommended yet. A trajectory-shape check (real net-height re-crossing vs. a low second dip) is the plausible direction, not a timing threshold — untested.
3. Single-video, two-rally sample (both brickwall, both TrackNetV3). Worth checking whether the same gap-clustering shows up on a non-kitchen-heavy rally, and on k14 predictions for the same clips, before treating the magnitude (not just the mechanism) as general.

---

## 2026-08-22 — Pose-detection sanity check: off-the-shelf YOLO-pose on real footage, before investing in anything trained

**Hypothesis.** Revisiting player-geometry as a rally-boundary signal (superseded direction, `ADR-028`/`ADR-047`, reopened in the 2026-08-20 direction-setting entry above) — specifically whether *pose* (vs. plain bounding-box motion) could separate ready-stance/active-play from relaxed/dead-time posture, addressing the two confounders `STRATEGY.md` §3 names as unsolved (dinks: players barely move but assume a distinct stance; courtesy returns: post-point body language differs from active play). Before investing in anything trained, check the cheap thing first: can an off-the-shelf pose estimator even get usable keypoints at this camera's distance and angle. `STRATEGY.md` §10 (open question 7) already flags far-court pose reliability as an unresolved prototype risk.

**Setup.** `ultralytics` (already installed in `.venv`, no new dependency) — `yolov8n-pose` and `yolov8x-pose`, both pretrained COCO checkpoints, zero-shot, no fine-tuning. Four frames pulled from `brickwall_30fps.mp4` (`dev`, the cleanest footage in the project) via `eval/labels/brickwall_30fps.jsonl` timestamps: two mid-rally (t=15s, t=85s, different rallies), one at a rally's kitchen-line moment (t=20s), and one deliberately picked at a rally *boundary* (t=36s, ~1.5s after rally 1's labeled end) rather than an arbitrary dead-time timestamp, specifically to land on the actually-confounding case (players still on/near the court, not walked off) rather than a trivially-easy one.

**Result.**

| Frame | People detected | Near-player pose quality |
|---|---|---|
| Mid-rally (t=15s, t=85s) | 2 of 4 (near team only) | 12–14/17 keypoints, conf 0.69–0.79 |
| Kitchen-line rally (t=20s) | 2 of 4 (near team only) | 13/17 keypoints, conf ~0.74–0.75 |
| Post-point (t=36s) | 2 of 4 (near team only) | **17/17 and 16/17 keypoints, conf 0.92–0.95** — full clean skeletons |

The t=36s frame landed, unplanned, on a genuinely sharp test case: both near players walking toward each other for a post-point fist-bump, arms flung wide, standing tall — visually and geometrically nothing like the symmetric crouched paddle-up stance in the mid-rally frames. A stance-angle/arm-position feature over these keypoints would very plausibly separate the two classes; this isn't a subtle distinction requiring a trained model to notice.

**The far-court team was never detected, at either model size.** Re-ran the t=15s frame through `yolov8x-pose` (largest variant) with the confidence threshold lowered to 0.15 specifically to surface marginal detections — still only 2 of 4 people found. Cropped and visually inspected the far players directly: they are not badly occluded or too small to make out by eye, which argues this is a net-proximity/occlusion artifact specific to the behind-baseline doubles framing (the net and its signage board partially cut the far team's lower body), not the general "too far, too small" resolution ceiling `STRATEGY.md`'s open question assumed. A model-capacity increase (nano → largest variant) did not fix it, which is itself informative — this needs either a fine-tuned/net-aware detector or a different camera angle for the far team specifically, not just a bigger off-the-shelf model.

**Conclusion.** Pose is a real, cheap, promising signal for the near-court player(s) specifically — reliable keypoints, no fine-tuning, and a visually obvious ready-stance-vs-relaxed contrast at exactly the boundary this project needs to detect. The far-team detection gap is real but matters less for rally-boundary detection than it first appears: both partners on a team transition ready-stance/relaxed together, so even one reliably-detected player's stance is plausibly sufficient for a boundary signal, even though it would matter more for a future all-4-players use case (movement analytics, `STRATEGY.md` §7).

**Follow-up.**
1. Compute an actual stance-angle/geometric feature (e.g. wrist-shoulder angle, knee bend, stance width) across a longer stretch of frames spanning several real rally boundaries, and check whether it tracks the labeled start/end times — this entry only established that keypoints are detectable and visually different, not that a derived feature actually separates the classes at scale.
2. If that holds, investigate the far-team occlusion mechanism properly (net-line geometry vs. camera angle) before ruling out a full-4-player signal.
3. Single-video, four-frame, zero-shot sanity check — not a scored result. No conclusion here should be treated as validated until the above is run.

---

## 2026-08-22 (later) — Near-team pre-serve stillness: a real, sharp, corroborable signal for rally *start* — plus an untested fusion idea for PIC-31

**What prompted this.** Direct follow-up to the pose sanity check above. The operator proposed a specific hypothesis before any measurement was taken: **all 4 players going static (planted, ready) is a signal for rally start** — a sharper, more specific idea than the general "pose looks different during rallies" direction the sanity check above was testing. Scoped down to what's actually measurable today: the far-court team isn't reliably detected by any pose model size (see sanity check above), so this entry tests the **near-team-only proxy** — do the two reliably-tracked players go still right before a serve, even without observing the far team directly.

**Setup.** `yolov8n-pose` run via `ultralytics`' built-in `model.track(..., tracker="bytetrack.yaml")` (not raw per-frame detection — needed actual frame-to-frame identity to compute motion, not just presence) over `brickwall_30fps.mp4`, first 135s, `vid_stride=2` (15fps effective). Per sampled frame, computed each active track's ankle-midpoint position; frame-to-frame Euclidean displacement ("speed") averaged across whichever near-team tracks were active that frame. Track IDs churned every ~30–40s (ByteTrack losing/reacquiring lock, likely during crouches/brief occlusion) — not a problem here since only short-range frame-to-frame continuity was needed, not identity across the whole clip.

**First pass was measured wrong, caught before trusting it.** Initial comparison was "speed in the 1.5s before each labeled rally start" vs. "mean speed during that same rally's middle." Numbers came back inconsistent (rally 2/3 showed the expected dip, rally 1/4 didn't) — looked like a failed hypothesis until the actual time-series plot was inspected. The plot showed why the comparison was wrong: mid-rally speed is *not* uniformly high — during a kitchen-dink exchange, feet stay planted (only arms move), so ankle-speed drops low *during* real play too, for reasons unrelated to the pre-serve moment. "Mid-rally" was the wrong baseline.

**Corrected comparison: immediate pre-serve (last 1s) vs. the general dead-time noise floor right before it (the preceding 4.5s, not mid-rally).**

| Rally | Immediate pre-serve speed (1s) | Preceding dead-time baseline (4.5s) | Ratio |
|---|---|---|---|
| 2 | 0.85 | 10.14 | **0.08** |
| 3 | 1.90 | 11.30 | **0.17** |
| 4 | 0.75 | 10.08 | **0.07** |
| 1 | 5.91 | n/a (video starts at t=0, no prior dead time to baseline against) | — |

For all 3 checkable boundaries, near-team ankle speed drops to **7–17% of the surrounding dead-time activity level** in the final second before serve — a sharp, consistent, visually unmistakable dip in the plotted time series, not a subtle statistical trend.

**Two things the same plot surfaced that the operator's original framing didn't anticipate:**
1. **Dead time is not generally quiet — it's the noisiest part of the signal** (players walking, resetting, ~10 px/frame-step baseline). The pre-serve dip is distinctive precisely because everything around it is loud, not because dead time in general is calm.
2. **Rally *end* shows the opposite pattern**: a sharp motion *spike* right after the labeled end time (post-point ball retrieval, resetting, celebration — the fist-bump frame found in the earlier sanity check entry sits inside the first of these spikes). A second, independently-usable, opposite-polarity signal for the other boundary.

**Conclusion.** The operator's stillness hypothesis holds on the near-team proxy — cleanly and by a wide margin, not marginally. This is meaningfully different from what the earlier player-geometry-era architecture already knew: `DECISIONS.md` ADR-037 ("Two-sided live/stopped evidence; no marker decides alone") already identified that a *dink's* mid-rally stillness is a hard case needing ball-crossing corroboration to correctly read as "live." That's a different physical moment (mid-rally) from what's measured here (pre-serve, before any point activity) — this entry's finding is new, not a rediscovery of ADR-037's case, though it's the same *shape* of idea (pair a motion signal with a ball signal to resolve an ambiguous case).

**Fusion idea raised by the operator, not yet tested: stillness-dip as a rally-start trigger, corroborated by a following net-crossing burst, as a combined "real rally start" detector.** The direct motivation is `PIC-31` — the project's current highest-priority open problem, where crossing-count-alone cannot separate a real rally from a courtesy tap-back/warm-up exchange, because both produce crossing bursts. Every candidate tried against `PIC-31` so far (duration/rate thresholds, geometric masks, player-proximity) failed for the same underlying reason: all of them are still derived from the crossing signal itself. Pre-serve stillness is a genuinely independent signal (player motion, not ball trajectory) — in principle, *stillness-dip → arm a candidate → require a crossing burst within some window after → confirm* could filter out exactly the false positives a crossing-only detector can't, because a real serve requires a formal both-teams-ready pause that a spontaneous courtesy tap generally doesn't have.

**This fusion idea is not yet tested against real false positives — that's the actual next step, not a conclusion.** `PIC-37`'s FP anatomy work already found that 48% of `IMG_7743`/`IMG_7744`'s remaining false positives are confirmed real dead-time crossings (courtesy returns), not phantom ones — those specific, already-known false-positive timestamps are the direct test: do they lack the pre-serve stillness dip this idea predicts they should lack? That would be real evidence the fusion fixes the actual problem, not just a plausible story.

**Follow-up, in the order they'd need to happen.**
1. Not yet run: check the near-team stillness signal at `PIC-31`/`PIC-37`'s known dead-time-crossing false-positive timestamps on `IMG_7743`/`IMG_7744` — do they lack the pre-serve dip, as the fusion hypothesis predicts?
2. Not yet run: confirm the pre-serve dip generalizes past brickwall's 3 boundaries — different rally-length/format regime (singles `pb_draft_cup`, casual doubles `IMG_7743`/`IMG_7744`), and more boundaries within brickwall itself.
3. If both hold, design the actual combined detector (window length between dip and required crossing burst is unpicked; needs a real dev-only sweep, same discipline as `PIC-43`'s parameter work — not eyeballed).
4. Small sample throughout this entry: 3 checkable boundaries, one video, one detector (near-team pose only). Treat the ratio magnitude (0.07–0.17) as a promising first read, not a validated threshold.
5. Not committed to Linear yet — recommend filing under `PIC-31` (it's the problem this is aimed at) or as a new linked issue, whichever the operator prefers next session.

---

## 2026-08-22 (later still) — Near-team court depth at serve splits baseline vs. kitchen line; post-serve transition timing gives a second, corroborating signal for who's serving

**What prompted this.** Direct follow-up to the pre-serve stillness entry above. The operator proposed a second, more specific hypothesis before measurement: **at rally start, the offense (serving) team stands close to the baseline, still; the defense (receiving) team has either both players at baseline or one at the kitchen line** — a positional refinement of the stillness signal, aimed at the same `PIC-31` problem (separating real rallies from courtesy exchanges) but using *where* players stand, not just whether they're moving.

**Setup.** Reused the same near-team ankle tracks from the stillness entry above (`yolov8n-pose` + ByteTrack, `brickwall_30fps.mp4`, first 135s) — no new inference run. Converted ankle pixel positions to real court feet via the video's actual calibration (`calib/brickwall_30fps_calib.json`'s homography: near baseline at y=0ft, near kitchen/NVZ line at y=15ft, net at y=22ft). Checked in three passes of increasing window width, each testing what the previous one couldn't answer.

**Pass 1 — tight window (last 0.7s before each labeled rally start).** Averaged each active track's court depth in this window, for all 4 checkable rally starts (rallies 1–4, the only ones inside the first 135s).

| Rally | Court depth | Court width | Zone |
|---|---|---|---|
| 1 | −1.8 ft | 7.6 ft | baseline |
| 2 | 14.8 ft | 4.8 ft | kitchen line |
| 3 | 14.6 ft | 15.8 ft | kitchen line |
| 4 | −1.8 ft | 6.7 ft | baseline |

A clean binary split, not a gradient — exactly the two positions the hypothesis named. Rally 1 was independently confirmed from the raw frame at t=1.8s: two near-team players at the baseline, one with the ball raised, clearly about to serve. Only one near-team track was found per rally in this tight window, not two — the immediate open question.

**Pass 2 — widened window (6s before serve).** Re-ran the same query over a much wider pre-serve window to check whether the "missing" second player was a tight-window artifact. It wasn't a second player that appeared — the *same single track* turned out to be in transit: in rallies 2 and 3, the one near-team player found was walking the full length from the baseline to the kitchen line over the ~4–5s before serve, arriving right as the point started. In rallies 1 and 4, near-team players were already static at the baseline for the whole window (rally 4 showed two separate tracks, both converging to two different baseline spots — left and right service positions — matching rally 1's confirmed pattern). Cropped and visually inspected the entire near-baseline area at rally 2's exact start: empty, corroborating the tracking result rather than contradicting it.

This directly tested the operator's specific read (that in rallies 2/3 the opposing/far team was serving, so the near-side player *not* at the kitchen line should be a returner planted at the baseline) — and didn't confirm it: no baseline presence, near or far, was found anywhere in the 6s before either rally 2 or 3 started. Three explanations were left open, undistinguished by this data: the labeled "start" timestamp lands after the actual serve (returner already moved before the window begins), the returner is outside this camera's frame entirely (the same camera already can't see the far team at all, per the pose sanity check above), or the near team was serving in rallies 2/3 too and the tracked player is the server's own partner already up at net.

**Pass 3 — post-serve window (13s after serve).** Extended tracking *forward* from each rally's start instead of backward, to see whether a second near-team player would show up running toward the net once the point was live, and whether the timing of that appearance said anything about server identity.

| Rally | Reading | 2nd/other player first seen | Reaches kitchen line | Baseline hold, post-serve |
|---|---|---|---|---|
| 1 | near team serving (confirmed) | t = −2.5s (pre-serve) | +9.7s | ~6.9s |
| 2 | near team receiving (inferred) | t = +1.9s | +3.8s | ~0s (already moving) |
| 3 | near team receiving (inferred) | t = +2.5s | +4.4s | ~0s (already moving) |
| 4 | near team serving (matches R1 pattern) | t = −5.6s (pre-serve) | +5.3 to +6.1s | ~3.4–5.2s |

In rallies 1 and 4, both near-team players are in place before serve and hold the baseline for 3.4–6.9s *after* the point starts before advancing — consistent with a team that just served and has no reason to rush. In rallies 2 and 3, the second near-team player is never seen before the point starts at all; they first appear already near the baseline 1.9–2.5s after serve and reach the kitchen line in under 2s — consistent with a returner who just hit their return and is racing to close the net, the standard aggressive move for a receiving team.

**Conclusion.** Two real, distinct, independently-measured signals came out of this, beyond the original position hypothesis: (1) player court depth at serve is a genuine binary baseline-vs-kitchen-line split, matching real pickleball positioning, not a fuzzy trend; (2) the *tempo* of the post-serve transition to net — hold-then-advance vs. late-arrival-then-sprint — is a second, independent signal that corroborates the operator's serve-direction read for rallies 2/3 without fully proving it. Neither signal identifies a server with certainty on its own; only rally 1 was confirmed by an actual serve-motion frame. Both signals are candidate inputs for the `PIC-31` fusion idea (stillness-dip → armed candidate → crossing-burst confirmation) from the entry above, alongside or instead of the pure stillness ratio.

**Follow-up.**
1. Not yet run: confirm server identity for rallies 2–4 via real playback around the serve moment (motion, not stills) — the project's own established standard for rally/dead-time calls applies equally to a role question like this one.
2. Not yet run: check whether the post-serve transition-timing asymmetry (baseline-hold duration, time-to-kitchen) generalizes past these 4 rally starts and past `brickwall_30fps`.
3. If it holds, fold court-depth-at-serve and transition tempo into the `PIC-31` fusion idea's feature set alongside pre-serve stillness, rather than treating them as a separate signal.
4. Small sample throughout (4 rally starts, one video, near-team pose only, far team never observed). Treat the baseline/kitchen-line split and the timing asymmetry as promising first reads, not validated thresholds.
5. Not committed to Linear yet — same recommendation as the stillness entry: file under `PIC-31`, or as a new issue linked from it, whichever the operator prefers.
6. No new analysis code was written into the repo for any of the three passes above (or for the stillness entry before it) — everything ran from an interactive session against ad hoc scripts in a scratch directory outside the repo, flagged in this session's committee review as a reproducibility gap. Before this direction gets picked up again, the position/timing analysis should be turned into a real `scripts/` entry, not re-derived from scratch.

---

## 2026-08-23 — Pre-serve stillness signal does NOT generalize to IMG_7743: fails the direct PIC-37 test it was proposed to pass

**What this tests.** The 2026-08-22 stillness entry's own next step, run for the first time: check the near-team pre-serve stillness ratio (immediate 1s speed / preceding 4.5s dead-time-baseline speed) at `PIC-37`'s already-known, high-confidence false-positive timestamps — `IMG_7743` post-bump's 12 remaining false positives, all independently confirmed by trajectory-plot read as real dead-time crossings (courtesy returns / between-point practice), none ambiguous. The fusion idea predicted these should *lack* the sharp dip real serves showed on `brickwall_30fps.mp4` (ratio 0.07–0.19, all three checkable boundaries).

**New reusable code.** `scripts/pose_stillness.py` — same method as the 2026-08-22 scratch analysis (`yolov8n-pose` + `model.track(tracker="bytetrack.yaml")`, `vid_stride=2`, ankle-midpoint frame-to-frame displacement in raw pixels, no homography projection), but as a real script instead of interactive scratch code, closing the reproducibility gap the committee review flagged. Re-ran brickwall's 3 known boundaries first as a reimplementation sanity check before trusting it on new data: 0.10 / 0.19 / 0.15 vs. the originally reported 0.08 / 0.17 / 0.07 — same sharp-dip pattern, close enough (different tracker-state history: this run's tracker initializes fresh per window instead of running continuously from t=0) to trust the script measures the same thing.

**IMG_7743 post-bump false positives (n=12, boundary = FP segment start, taken as the candidate "serve" moment):**

| FP start (s) | ratio |
|---|---|
| 11.60 | 1.36 |
| 107.73 | 2.88 |
| 141.10 | 0.58 |
| 199.40 | **0.03** |
| 534.83 | 1.34 |
| 561.33 | 0.80 |
| 587.73 | 1.05 |
| 682.17 | 0.55 |
| 797.10 | 0.67 |
| 885.03 | 0.56 |
| 952.90 | 0.51 |
| 1034.13 | n/a (no pose detected in the pre-window) |

n=11 valid. Mean 0.94, median 0.67 — mostly nowhere near brickwall's <0.2 real-serve range. Only one (199.40s, ratio 0.03) shows a dip as sharp as a real brickwall serve.

**Control: IMG_7743 post-bump's own real rally starts (n=6, first 6 labels), same script, same window:**

| Rally start (s) | ratio |
|---|---|
| 49.75 | 1.36 |
| 88.09 | 1.83 |
| 215.33 | 0.61 |
| 259.53 | 1.47 |
| 340.52 | 2.03 |
| 694.06 | 0.88 |

Mean 1.36, median 1.42 — no dip either. Inspecting the raw per-frame speed series at rally-start 49.75s (the first control point) directly: speed is *rising* through the second before serve (20–35 px/frame-step, vs. brickwall's near-zero), the opposite of the brickwall pattern, not just a weaker version of it.

**Conclusion: this falsifies the fusion idea as originally scoped, not just "needs more data."** Two things distinguish this from an inconclusive result: (1) IMG_7743's real rally starts (mean 1.36) don't show the dip at all — brickwall's <0.2 threshold applied here would reject **6 of 6** real rallies as "not a real serve," a 100% false-negative rate before precision is even measured; (2) IMG_7743's dead-time false positives (mean 0.94, median 0.67) sit in the same range as, if anything slightly *below*, IMG_7743's own real rallies — on this video there is no separation between the two classes on this signal, small-sample caveats aside (n=11 and n=6). The brickwall dip is real (reimplementation confirms it) but appears to be a property of that specific footage/format — likely long-rally tournament doubles with a formal serve pause — not a general pickleball-serve behavior. IMG_7743's casual doubles rallies (per `PROGRESS.md`'s rally-length table, ~10s mean, much shorter than brickwall's ~22s) may simply not have the same ritual pause before serve, or the label `start` timestamp may land at a different point in the serve motion on this video's labels than on brickwall's — undistinguished by this data, would need real playback around 2–3 IMG_7743 serves to settle which.

**This closes out candidate #3's simplest form (raw near-team stillness ratio, brickwall-derived threshold) as a `PIC-31` fix.** It does not close `PIC-31` itself, and does not rule out a per-video-calibrated version of the same signal (the way `gap_sec` and the rate/duration threshold both needed self-calibration, not a fixed constant) — that has not been tried.

**Follow-up.**
1. Not yet run: real playback of 2–3 IMG_7743 serves to check whether the ritual pre-serve pause brickwall shows is genuinely absent on this footage, or whether the label `start` timestamp is landing after it.
2. Not yet run: the same check on `IMG_7744` (this video's dead-time-crossing false positives are less thoroughly anatomized than post-bump's, per the 2026-08-19 FP-anatomy entry — post-bump was chosen here specifically because all 12 were unambiguous).
3. A self-calibrated version (e.g. ratio relative to a per-video baseline distribution rather than a fixed brickwall-derived cutoff) is untested and is the next cheapest thing to try before abandoning the stillness signal entirely — same shape as the `adaptive_gap_sec` fix that rescued `gap_sec` from being a single-video constant.
4. The baseline/kitchen-line position signal and post-serve transition-timing signal (2026-08-22, later still) have not been tested against these same false positives yet — today's result is specific to the stillness-ratio signal, not the whole `PIC-31` fusion direction.
5. Recommend updating `PIC-31` in Linear with this result — the stillness signal is a promising-looking lead that did not survive its first real test, which is exactly the kind of finding that should stop it from being assumed in later work.

## 2026-08-23 (later) — Real playback spot-check of two "confirmed" PIC-37 false positives: both are actual plays, not dead time

**What this tests.** Follow-up item #1 above (playback of real IMG_7743 rally starts) led to also spot-checking the false-positive side while set up to watch: two of PIC-37's 12 "confirmed by trajectory-plot read, no ambiguity" `IMG_7743` post-bump dead-time false positives, rendered as clips in a review artifact and watched directly (`CLAUDE.md`'s video-review-method rule — trajectory-plot reads are not exempt from this; they're a still/aggregate proxy for motion, same failure class as a stills-based verdict).

**Result.** Both spot-checked FPs — **107.73s (stillness ratio 2.88)** and **199.40s (stillness ratio 0.03)** — are, per direct playback, real plays, not dead-time crossings. User's words: "both are actual plays, not deadtime, and they are great." 2 of 2 checked so far have flipped.

**Why this matters, beyond just two mislabeled points.**
1. **PIC-37's confirmation method itself is now suspect.** "All 12 confirmed by trajectory-plot read, no ambiguity" has failed its first real playback check, 2/2. That list should not be treated as ground truth until re-verified by playback, the same way stills-based verdicts were already retired for this reason (see the IMG_7744 false-positive review, referenced in `CLAUDE.md`).
2. **This contaminates ADR-055's negative-class sample.** ADR-055's "no separation" conclusion was computed over IMG_7743's 12 "confirmed" FPs (n=11 valid) as the dead-time/negative class. If some fraction of those are actually real plays, the negative class isn't clean — real plays that leak into what's treated as "dead time" will naturally look statistically like real plays, muddying any separation measurement regardless of whether the underlying signal works.
3. **The specific pattern is not neutral.** 199.40s was the *one* "FP" with a sharp real-serve-like dip (ratio 0.03, the only one under brickwall's 0.2 cutoff) — and it turns out to be a real play, exactly what the fusion hypothesis would have predicted for a real serve. 107.73s (ratio 2.88, no dip) is also a real play, consistent with the already-established pattern that IMG_7743's real rallies mostly don't show the dip. Both reclassifications point the same direction: toward the stillness signal working better than ADR-055 concluded, not worse — but n=2 is not enough to revise ADR-055 on its own.

**Not yet done — this is a lead, not a re-verified conclusion.** The other 10 of PIC-37's 12 "confirmed" FPs haven't been playback-checked. Until they are, neither PIC-37's FP-anatomy numbers (`EXPERIMENTS.md`, 2026-08-19 later) nor ADR-055 should be treated as resting on clean ground truth. See `DECISIONS.md` ADR-056.

## 2026-08-23 (final) — All 12 of PIC-37's "confirmed" IMG_7743 post-bump false positives are real plays. Zero are dead time.

**What this tests.** The remaining 10 of PIC-37's 12 post-bump "confirmed by trajectory-plot read" false positives, rendered as a second review artifact (verdict buttons per clip: real play / dead time / unsure) and watched directly, following up the 2-of-2 flip above.

**Result, in the user's words: "all of them have actual actions in them, just a variety of different duration of start time and end time. none of them are dead time."** Combined with the earlier 2-of-2 check, that's **12 of 12** of PIC-37's post-bump false positives confirmed by real playback to be real plays. Zero confirmed dead time. PIC-37's headline claim for this segment — "post-bump in particular is entirely real dead-time crossings (12/12) — nothing there is a detector flaw at all" — is **fully inverted**: the detector was right all 12 times; the *labels* were incomplete.

**What actually happened, most likely.** These 12 net crossings are real rallies that were never captured by the original hand-labelling pass on `IMG_7743_postbump_2900s-end.mp4`. This is the project's already-named failure mode #2 (`PROGRESS.md`'s three-failure-modes table: "label incompleteness — real play that was never marked scores as a false positive") — just never before confirmed at this scale (12 consecutive misses on one video-half, on top of the 6 rallies that *were* labelled there) or traced back to a specific mechanism (a `fp_anatomy.py` trajectory-plot read that looked confident and was wrong).

**Consequences, worked through:**
1. **IMG_7743 post-bump's true precision is higher than every number computed against its current labels.** All prior precision figures for this video-half (PIC-37's own anatomy, ADR-053's provisional replacement numbers, PIC-33/PIC-43's `dev`-only work doesn't touch `eval` so is unaffected, but any `eval`-scored precision number for IMG_7743 specifically undercounts real detections as false positives.
2. **PIC-31's candidate-#1 rejection (duration/rate threshold, `EXPERIMENTS.md` 2026-08-19 "yet later") partially rests on the same false premise.** Its "sanity check first" table explicitly built the `dead-time junk (n=12)` row from "IMG_7743 post-bump, where all 12 remaining false positives are confirmed real dead-time crossings — no ambiguity." That row is retracted. The broader "unsupervised check across all 4 videos" that actually drove the rejection conclusion scored against the full label set rather than this specific list, so the rejection's headline conclusion is likely still standing on its own legs — but the sanity check that motivated and framed it is not.
3. **ADR-055 and ADR-056 (today, earlier) are further downgraded**, not just "provisional" now — there was **no valid dead-time example anywhere in the sample ADR-055 tested against.** The "no separation between real rallies and FPs" finding was, in hindsight, "no separation between real rallies and *other* real rallies," which is not evidence against the stillness signal at all — it's simply not a valid test of it. `PIC-31` has never yet been tested against a confirmed genuine dead-time example on `IMG_7743`.
4. **Pre-bump's matching numbers are now suspect too.** PIC-37's pre-bump table (14 "real dead-time crossing," 10 "noise/hallucinated," by the same trajectory-plot method) has had zero playback checks. Given the method just failed 12/12 on post-bump, none of the pre-bump classification should be trusted either without the same treatment.

**Recommendation.** This is a labeling-completeness bug on `IMG_7743_postbump_2900s-end.jsonl`, not a detection or `PIC-31` finding — the fix is a proper exhaustive re-label of that segment (`LABELING.md`'s two-layer presence pass), adding the 12 missing rallies with real start/end times, not a code or threshold change. Once relabelled, IMG_7743 post-bump would have a genuine set of dead-time-vs-real examples to test `PIC-31` candidates against for the first time. See `DECISIONS.md` ADR-057.

## 2026-08-23 (postscript) — IMG_7743 postbump exhaustively re-labeled and re-scored: precision is essentially perfect, recall is the real story, and it's a `min_crossings` ceiling, not dead time

**What happened.** Full two-layer presence pass over `IMG_7743_postbump_2900s-end.mp4` (`LABELING.md`), using `label_web.py` over Tailscale. Label count went from **6 to 53** — not just the 12 known FP timestamps, confirming ADR-057's prediction that the false-positive list alone couldn't surface rallies the detector missed entirely. `quality` graded during the same pass: 5 of 53 are `quality:1` (highlight-worthy), 48 are `quality:2` (ordinary).

**Re-scored against the shipped default (`gap_sec=3.0`, `min_crossings=6`, `court_wedge`, `track_ball`), same raw predictions (`cache/IMG_7743_predictions_k14.csv`, offset −2900s), IoU≥0.5:**

| | value |
|---|---|
| labels | 53 |
| predicted segments | 22 |
| matched | 18 |
| missed | 35 |
| false positives | 4 |
| **precision** | **0.818** |
| **recall** | **0.340** |

**The story has flipped: precision is essentially perfect, not 0.82.** All 4 remaining "false positives" were checked against their nearest real label — every one is a near-miss boundary overlap (IoU 0.31–0.47, just under the 0.5 cutoff) with a real, now-labelled rally, not a hallucinated detection. There is **zero genuine junk** left in this segment. This closes the loop `PIC-37`/ADR-057 opened: the whole "false positive" story on IMG_7743 post-bump, from the original 13 down to these last 4, was never a detection-quality problem — it was labels not existing yet to match against.

**The real, newly-visible problem is recall, and it traces cleanly to `min_crossings=6`.** Of the 35 missed labels, 30 have fewer than 6 raw net crossings inside their window — mechanically below the shipped clustering threshold, so `cluster_crossings` never emits a segment for them at all (they were invisible to *every* prior false-positive analysis on this video, including PIC-37's, for the same reason: a rally with no detected segment can't appear on a false-positive list).

**Diagnostic only — `IMG_7743` is `eval`/locked per ADR-052, this is not a parameter pick:**

| `min_crossings` | n predicted | precision | recall |
|---|---|---|---|
| 6 (shipped) | 22 | 0.818 | 0.340 |
| 4 | 49 | 0.490 | 0.453 |
| 3 | 61 | 0.393 | 0.453 |
| 2 | 90 | 0.267 | 0.453 |

Recall plateaus at **0.453 no matter how low `min_crossings` goes** — it does not climb toward 1.0. This means the ceiling isn't purely a badly-tuned constant; a real chunk of these short rallies (failed serves, 1–2-shot points — see the earlier "what counts as a rally" discussion this session) physically produce only 1–2 net crossings, below what *any* crossing-count clustering could ever assemble into a segment. Precision collapses as the threshold drops (0.818 → 0.267) because low crossing counts also admit real background/noise clusters — so this isn't "just lower the constant" either; there's a genuine tradeoff, and part of the gap may need a different mechanism entirely (e.g. detecting a serve event directly, not inferring one from crossing count).

**Practical impact on the current phase is smaller than the raw recall number suggests.** Of the 5 `quality:1` (highlight-worthy) rallies, **4 were matched — only 1 missed** (894.15–906.01s, itself an outlier at only 3 raw crossings for an 11.9s rally). 34 of the 35 total misses are `quality:2` (ordinary, short exchanges). For the project's current phase-1 deliverable (a highlight reel), this gap matters much less than the raw 0.340 recall implies. It would matter more for the longer-term analytics-goal vision (`[[project_vision]]`, counting all real play, not just highlights) — worth keeping both readings in view rather than picking one.

**Open questions this raises, not yet answered.**
1. `min_crossings=6` was originally picked on IMG_7743 itself (ADR-048, 2026-08-16) and re-derived on `dev` only (`PIC-43`, 2026-08-19, landed on the same value). If `dev`'s videos (brickwall, pb_draft_cup, IMG_7744) have the same kind of labeling-completeness gap IMG_7743 just turned out to have, PIC-43's re-derivation would have the same blind spot ADR-048's original pick had — untested.
2. Whether a genuinely different, non-crossing-count mechanism (serve detection, not crossing accumulation) is needed to close the recall ceiling that persists even at `min_crossings=2`, or whether this is an acceptable, even correct, tradeoff given the highlight-reel framing above.
3. Recommend filing both as new Linear issues rather than folding into `PIC-31` (which was about dead-time false positives — now shown to be close to a non-issue on this video) or `PIC-49` (relabeling, now done). See `DECISIONS.md` ADR-058.

## 2026-08-23 (correction) — the "recall ceiling" framing above measured the wrong target. `min_crossings=6` needs no change.

**The catch.** The postscript entry above scored recall against *all* 53 labels uniformly — including the 48 `quality:2` labels, many of which are single failed-return-of-serve points (this session's "what counts as a rally" discussion established these legitimately belong in the presence-pass labels). But the project's actual goal is a highlight reel, not a complete inventory of every point played. Catching a failed return of serve isn't useful even if it's technically a "rally" — the pipeline shouldn't be tuned to chase it.

**Re-run split by quality, same diagnostic sweep:**

| `min_crossings` | n predicted | precision | recall (all 53) | recall (`quality:1` only, n=5) |
|---|---|---|---|---|
| 6 (shipped) | 22 | 0.818 | 0.340 | **0.800 (4/5)** |
| 4 | 49 | 0.490 | 0.453 | 0.800 (4/5) |
| 3 | 61 | 0.393 | 0.453 | 0.800 (4/5) |
| 2 | 90 | 0.267 | 0.453 | 0.800 (4/5) |
| 1 | 132 | 0.182 | 0.453 | 0.800 (4/5) |

**`quality:1` recall is flat at 4/5 across every value down to `min_crossings=1`.** Lowering the threshold recovers zero additional highlight-worthy rallies — it only admits more `quality:2`/noise segments (22→132 predictions) while precision collapses (0.818→0.182). `min_crossings=6` already performs at ceiling on the metric that actually matters, with far better precision than any lower value. **No change to the shipped default is warranted by this data.**

**The one missed `quality:1` rally (894.15–906.01s) is a tracking gap, not a threshold problem.** Its raw crossings are 895.37s, 896.20s, then nothing until 905.37s — a ~9-second stretch with zero detected net crossings in the middle of an 11.86s point. No `min_crossings` value can bridge a gap where the crossings were never detected at all; this is a ball-tracking robustness issue (likely occlusion or a lost-track stretch) during that specific rally, a different problem category entirely.

**Broader methodological point, worth keeping going forward:** presence-pass labels (honest, exhaustive, including trivial points) are the correct *labeling* target per `LABELING.md` — don't curate those. But *evaluation and tuning* should report recall/precision split by `quality` when a `PIC-31`/`min_crossings`-style question is being asked, not just the blended number against all labels — the blended number was actively misleading here. See `DECISIONS.md` ADR-059.

## 2026-08-23 (PIC-51) — IMG_7744 has the same label-completeness gap; relabeled, and ADR-059's correction holds up on a second video

**Motivation.** `IMG_7743`'s original labels missed 47 of 53 real rallies (this file, earlier today). A density sanity-check first: `IMG_7744`'s live-play fraction under its old 20 labels was **8.5%** — a striking outlier against `brickwall` (51.1%) and `pb_draft_cup` (26.7%), despite `IMG_7744` sharing IMG_7743's format (casual doubles) and near-identical mean rally length. Flagged `IMG_7744` as highest-risk for the same gap; `PIC-51` was filed to check.

**Relabeled** (`label_web.py` over Tailscale, full two-layer presence+quality pass): **20 → 75 labels**, live-play fraction 8.5% → **24.2%**. Confirms the same mechanism as `IMG_7743`: 3 `quality:1`, 72 `quality:2`.

**Re-scored against the shipped default and split by quality, same method as the ADR-059 correction:**

| `min_crossings` | n predicted | precision | recall (all 75) | recall (`quality:1`, n=3) |
|---|---|---|---|---|
| 6 (shipped) | 24 | 0.583 | 0.187 | **0.667 (2/3)** |
| 4 | 57 | 0.333 | 0.253 | 0.667 |
| 3 | 86 | 0.244 | 0.280 | 0.667 |
| 2 | 120 | 0.175 | 0.280 | 0.667 |
| 1 | 164 | 0.128 | 0.280 | 0.667 |

Same shape as IMG_7743: `quality:1` recall is flat across every `min_crossings` value — lowering the threshold doesn't recover the missed highlight rally, it only adds junk (predictions 24→164, precision 0.583→0.128). **A second video now confirms ADR-059's correction: `min_crossings=6` is not the bottleneck for what actually matters, and needs no change.** This also strengthens confidence in `PIC-43`'s original `dev`-derived choice — the metric that was contaminated by the labeling bug (blended recall) isn't the one `PIC-43` should have been optimizing anyway.

**Unlike IMG_7743, this video is not fully clean of unexplained false positives.** Precision (0.583) is meaningfully lower than IMG_7743's post-relabel 0.818, and of the 10 residual false positives at `min_crossings=6`, 8 are boundary near-misses (IoU 0.16–0.49) on real labelled rallies — the same fragmentation pattern as IMG_7743 — but **2 have zero relationship to any label** (IoU 0.000, no nearby rally at all): a 10.3s segment at 3.63–13.93s (near the very start of the video) and a very short 1.6s segment at 1203.27–1204.87s. These are either (a) a real short exchange the relabel pass still missed, or (b) genuine noise/hallucinated detection — consistent with the project's existing finding that IMG_7744's false positives were, on 2026-08-17 playback, predominantly real failed exchanges rather than hallucinated clutter (`[[project_second_camera_benchmark]]`), but not confirmed for these two specific segments. **Not yet playback-checked** — flagged as a follow-up rather than resolved here.

**Follow-up.**
1. Playback-check the 2 zero-IoU segments (3.63–13.93s, 1203.27–1204.87s) before treating IMG_7744's precision number as final.
2. `PIC-51` is otherwise answered: yes, `dev` had the same kind of gap. Worth a quick density check on `brickwall`/`pb_draft_cup` too, though their live-play percentages already looked internally consistent (see the earlier density table this session) — lower priority.

## 2026-08-23 (capstone) — the "internally consistent" check on brickwall/pb_draft_cup was circular. Relabeled both; all four videos are now honestly labeled, and the project-wide detection-quality story closes out.

**The check that wasn't a check.** The previous entry deprioritized `brickwall`/`pb_draft_cup` because their live-play percentages matched `PROGRESS.md`'s reference table (~50%, ~27%). User asked "what about the other two dev videos" — prompting a look at where that reference table came from. **It's computed from those same videos' own labels.** Comparing a label-derived density to a label-derived reference is not independent validation; it can't catch the gap IMG_7743/7744 had, because a wrong-but-self-consistent number always matches itself. Corrected in `PROGRESS.md` directly (the whole density table there is now flagged provisional pending relabel-confirmation, not to be trusted as an outlier-detection tool). This is `[[feedback_verify_mechanisms_rigorously]]`'s pattern again, this time about whether a validation check is actually independent.

**Relabeled both properly** (`label_web.py`, full two-layer pass):

| video | labels before | labels after | live % before | live % after |
|---|---|---|---|---|
| brickwall | 35 | **49** | 51.1% | **58.1%** |
| pb_draft_cup | 18 | **34** | 26.7% | **41.8%** |

Real gaps existed on both — smaller in relative terms than IMG_7743/7744's 4–9x jump, but pb_draft_cup's live-play percentage moved by 15 points (a ~57% relative increase), not a minor correction.

**Re-scored, quality-split, same method as ADR-059:**

| video | `min_crossings` | n predicted | precision | recall (all) | recall (`quality:1`) |
|---|---|---|---|---|---|
| brickwall | 6 (shipped) | 44 | 0.705 | 0.633 | **0.923 (12/13)** |
| brickwall | 1 | 103 | 0.340 | 0.714 | 0.923 (flat) |
| pb_draft_cup | 6 (shipped) | 22 | 0.864 | 0.559 | **0.700 (7/10)** |
| pb_draft_cup | 1 | 55 | 0.418 | 0.676 | 0.700 (flat) |

Same shape as IMG_7743/7744 a third and fourth time: `quality:1` recall is flat regardless of `min_crossings` — lowering the threshold recovers zero additional highlight-worthy rallies on either video, it only admits `quality:2`/fragment matches while precision collapses. **`min_crossings=6` is now confirmed adequate for the metric that matters on all four scored videos** (brickwall 12/13, pb_draft_cup 7/10, IMG_7743 4/5, IMG_7744 2/3) — the strongest evidence yet behind `PIC-43`'s original `dev`-derived choice, now checked against honest labels instead of the same kind of gap that motivated re-checking it.

**Residual false positives, checked against nearest label by IoU: all 16 (13 brickwall + 3 pb_draft_cup) are boundary fragments** (IoU 0.18–0.47), none unrelated to a real rally. Combined with IMG_7743 (4/4 fragments) and IMG_7744 (8/10 fragments, 2 unexplained — `PIC-52`), the project-wide false-positive picture is now almost entirely explained by two mechanisms: labeling incompleteness (fixed today, all four videos) and boundary fragmentation (`PIC-33`'s known, already-partially-addressed territory) — not genuine hallucinated junk or unresolved dead-time discrimination. `PIC-31`'s original problem statement (separate real rallies from dead-time junk) has, across every video this project has scored, turned out to be almost entirely a labeling artifact rather than a detection problem.

**`PROGRESS.md`'s density table finalized** with these numbers; no longer flagged provisional.

## 2026-08-23 (PIC-53, part 1) — the duration/rate threshold re-tested against honest labels: duration alone is a real, usable signal now, rate still isn't

**What this re-tests.** `PIC-31` candidate #1 (`EXPERIMENTS.md`, 2026-08-19 "yet later" entry) was rejected: "no video showed a clean separation... would misclassify 24–50% of real rallies as junk." Its sanity-check table was partly built from the now-retracted IMG_7743 post-bump "confirmed dead-time" list, and its broader check scored against the old, incomplete labels on all four videos. Re-run against today's honestly relabeled ground truth (IMG_7743 post-bump, IMG_7744, brickwall, pb_draft_cup — pre-bump excluded, still unverified).

**Method.** All raw crossing-burst candidates generated at `min_crossings=1` (unfiltered — every cluster `cluster_crossings` would ever propose), matched against the new labels at IoU≥0.5 to split real vs. junk, then compared on duration and crossing rate.

**Result: duration separates cleanly by an order of magnitude on medians, though the tails still overlap.**

| video | real median dur | junk median dur | real median rate | junk median rate |
|---|---|---|---|---|
| IMG_7743 postbump | 5.5s | 0.7s | 1.26/s | 1.08/s |
| IMG_7744 | 5.8s | 0.9s | 1.14/s | 1.29/s |
| brickwall | 17.0s | 1.1s | 1.36/s | 1.02/s |
| pb_draft_cup | 7.8s | 0.8s | 1.03/s | 1.34/s |

This is a much bigger gap than 2026-08-19 found (then: real median 11.8s vs. junk median 5.6s — a ~2x ratio with heavy overlap; now: 6–15x ratio). **Crossing rate shows no comparable improvement** — junk's median rate is at or above real's on 3 of 4 videos, because very-short junk clusters (a lone 2-crossing blip in 0.2s) inflate rate by dividing by a tiny duration. Rate is not a usable feature; duration is.

**Real tail overlap still exists — not a clean cut.** Per video, the shortest real rally and the longest junk segment: IMG_7743 postbump (min real 2.4s, max junk 11.6s), IMG_7744 (2.7s / 17.4s), brickwall (3.1s / 17.5s), pb_draft_cup (3.0s / 7.0s). A hard duration cutoff will always trade recall for precision somewhere in this range.

**Pooled threshold sweep (diagnostic — includes `eval`'s IMG_7743, not a parameter pick per ADR-052):**

| duration cutoff | precision | recall |
|---|---|---|
| ≥1.5s | 0.436 | 1.000 |
| ≥2.5s | 0.520 | 0.990 |
| **≥3.0s** | **0.599** | **0.971** |
| ≥4.0s | 0.690 | 0.864 |
| ≥5.0s | 0.775 | 0.767 |

At `≥3.0s`, 97% of real rallies are kept while precision roughly triples over the unfiltered base rate (~23% pooled). This does not match 2026-08-19's "misclassifies 24–50% of real rallies" characterization at any reasonable operating point — the original rejection's numbers were measuring the contaminated-label problem, not a real property of the duration signal.

**But it's largely redundant with what's already shipped.** Checked whether a duration filter would trim any of the current `min_crossings=6` false positives (all previously identified as boundary fragments, this session): almost none are short enough — most residual fragments across all four videos are already ≥3s (the shortest, IMG_7744's `1203.27–1204.87s`, is the one segment flagged as fully unexplained in `PIC-52`, not a typical fragment). **A duration filter does not further clean up the false positives `min_crossings=6` already leaves behind** — it's a comparably effective gate to crossing-count when applied from scratch, not an additive improvement on top of the current pipeline.

**Conclusion.** The 2026-08-19 rejection was a contamination artifact, not a correct negative result — duration (not rate) has real, substantial signal once tested against honest labels. Doesn't change the shipped default (min_crossings=6 already captures the same information this signal would provide), but corrects the project's record: `PIC-31` candidate #1 should not be cited as "tried and failed" going forward. Filed as part of `PIC-53`.

## 2026-08-23 (PIC-53, part 2) — the stillness ratio can't be re-tested: there's no confirmed genuine dead time left anywhere in the project's relabeled footage

**What this re-tests.** The other half of `PIC-53`: re-run `scripts/pose_stillness.py` against genuine dead-time examples, now that all four videos are honestly labeled.

**There's nothing to run it against.** Across all four videos' residual false positives at the shipped `min_crossings=6` (the natural place a sustained courtesy-return/dead-time exchange would show up — short 1–2-crossing noise blips don't cluster this high), the count is **30 total, 28 confirmed boundary fragments (real rallies, ADR-060), 2 unconfirmed (`PIC-52`, IMG_7744), 0 confirmed genuine dead time.** This holds across every format the project has footage for — casual doubles (IMG_7743, IMG_7744), tournament doubles (brickwall), and singles (pb_draft_cup).

**This is itself the finding, not a null result to work around.** `PIC-31`'s founding question — distinguish real rallies from dead-time crossings — doesn't currently have a valid test set anywhere in this project's labeled footage. Not "the stillness signal failed again"; there is no dead-time example left to fail against. Two ways this could change: (1) `PIC-52`'s playback check on the 2 unconfirmed IMG_7744 segments finds real dead time there, giving n=1 or 2 — thin, but something; (2) new footage is captured and labeled with genuine dead time correctly distinguished from missed short rallies from the start (the two-layer presence pass, applied by someone who's now seen today's failure mode, should naturally produce this).

**Conclusion.** `PIC-53` is answered for both halves: the duration signal deserves un-rejecting (part 1), and the stillness signal can't be re-tested at all for lack of material (part 2) — which is a stronger, more informative answer than "still inconclusive." Recommend closing `PIC-53` on this basis rather than leaving it open pending a test that has nothing to run against.

## 2026-08-23 (follow-up, off the back of PIC-53) — does the stillness dip actually mark the rally start? Localization test on brickwall, plus a labeling-convention finding that reframes it

**What this tests.** A different question than PIC-53's presence/absence check: given the stillness dip exists, does its *timing* land on the labeled rally start, or somewhere else? Tested on brickwall specifically (the video with the cleanest established dip) since it now has 49 honest labels spanning the whole video, not just the 3–4 boundaries in the first 135s checked in the original 2026-08-22 entry.

**Method.** 17 rally starts sampled evenly across the full video (every 3rd label). For each, pulled the raw per-frame ankle-speed series (`scripts/pose_stillness.py`'s `track_speeds`) over a `[start−6s, start+1.5s]` window, found the timestamp of minimum speed within a `[start−5s, start+0.5s]` search band, and compared it to the labeled `start`.

**Result: the dip is reliably present, but its timing does not land on the label.**

| | value |
|---|---|
| dip present (ratio < 0.2 at the minimum) | 15 / 17 (88%) |
| offset (dip time − label start), mean | −1.29s |
| offset, median | −1.07s |
| offset, std | 1.31s |
| within ±0.5s of label | 5 / 17 (29%) |
| within ±1.0s of label | 8 / 17 (47%) |
| within ±2.0s of label | 12 / 17 (71%) |

Full per-rally numbers in scratch output (not committed — reusable via `scripts/pose_stillness.py`'s `track_speeds`, this specific windowed-minimum search wasn't turned into a script). The two rallies without a sharp dip: the video's very first labeled rally (no prior dead time to baseline against, same edge case the original entry flagged) and one late-video rally at ratio 0.22 (a near-miss, not a clear failure).

**Then a labeling-convention finding reframed the whole result.** Asked the operator directly why the dip consistently lands *before* the label rather than on it — confirmed today's relabeling pass (`PIC-49`/`PIC-51`) intentionally sets `start` a few seconds before actual serve contact, for viewer lead-in, varying by feel (roughly 0–3s) rather than a fixed or tracked offset (`DECISIONS.md` ADR-062, which also codifies this in `LABELING.md` v4). This median-1.07s/1.3s-spread "imprecision" is consistent with — and largely or fully explained by — that same variable padding, not the dip itself wandering relative to true serve contact.

**Conclusion, properly scoped.** The dip is a reliable *presence* signal (88% of rally starts show it, at scale, across the whole video — not just a handful of early examples) but was never validated as a precise *boundary* marker, and the "imprecision" measured here is now understood to be confounded with an intentional labeling convention, not necessarily a property of the signal itself. Re-measuring against literal serve-contact timestamps (not available in the current labels) would be needed to know how tight the dip-to-contact relationship really is. As originally proposed (2026-08-22 entry), this remains best suited as a **leading-indicator trigger** ("dip fires → watch for a confirming net-crossing burst in the following few seconds") rather than a boundary marker in its own right — this test gives real lead-time numbers (median ~1s+ before the labeled, padded start; true lead before actual contact likely somewhat more) for that window design, still to be picked deliberately rather than guessed.

**Follow-up.**
1. Not yet done: the same localization test on `IMG_7743`, which showed no dip at all in yesterday's test — would help settle whether the pause is genuinely absent there or whether that earlier null result was also a labeling-convention artifact.
2. Not yet done: re-run at the full 49-label scale on brickwall rather than the 17-sample subset.
3. `eval/harness.py`'s IoU matching needs a real design decision for the intentional `start` lead-in (ADR-062) before boundary-sensitive numbers like this one can be fully trusted.

## 2026-08-23 (follow-up) — a first quantitative answer to PIC-55: `src/render.py` already pads clips 3s before cutting them; `eval/harness.py` never sees it. About a third of ADR-060's "boundary fragments" are this, not `gap_sec` imprecision.

**What prompted this.** Direct question: if labels intentionally lead in a few seconds before serve contact, why doesn't the pipeline already do the same for its output? It does — `src/render.py`'s `cut_clips(..., pad_sec=3.0)` subtracts 3s from every segment's start (and adds 3s to `end`) before cutting the actual viewer-facing clip. This has existed the whole project; it was never applied to the scoring path (`eval/harness.py` matches raw, unpadded `rally_segments_from_predictions` output against labels), so the two never lined up.

**Quick check: re-IoU'd all 28 of today's fragment-classified false positives** (ADR-060, IMG_7743/7744/brickwall/pb_draft_cup combined) with the predicted segment's start shifted `max(0, start − 3.0)`, end unchanged (matching `LABELING.md` v4 — `end` isn't padded, only `start` is):

| | count |
|---|---|
| now cross IoU≥0.5 (would flip from FP to matched) | 9 / 28 (32%) |
| IoU improved at all | 21 / 28 (75%) |
| IoU got worse (predicted segment already started before the label) | 7 / 28 (25%) |

**Both explanations are real, not one replacing the other.** Roughly a third of what ADR-060 attributed to `gap_sec`-clustering fragmentation was actually just the scoring path not applying the pipeline's own existing lead-in convention. The rest — including the 7 cases that got *worse* under a flat pad, where the predicted segment already starts earlier than the label — is genuine boundary imprecision, still `PIC-33`'s territory, not resolved by this.

**Consequence.** `PIC-55`'s open question is now partially answered empirically, not just in principle: a flat 3s start-shift is a real, measurable improvement but not a full fix — it's the wrong shape for at least a quarter of cases (should be adaptive per-segment, not a flat constant, the same lesson `gap_sec` and `min_crossings` already learned). Still needs a real implementation decision in `eval/harness.py`, not just this diagnostic.

## 2026-08-23 (selection signals, part 1) — with detection quality resolved, testing candidate quality-ranking signals against today's honest quality grades: duration confirmed, crossing rate confirmed with a caveat

**Motivation.** `PROGRESS.md` has listed selection/ranking ("competitive vs. casual") as **not built**, explicitly gated on precision — which ADR-060 just closed out. Today's relabeling also produced, for the first time, a reasonably-sized set of human quality grades (`quality:1`/`quality:2`) across four independent videos/formats to test candidate signals against, instead of the single small brickwall sample PIC-45 had before.

**Duration.** Median rally duration, `quality:1` vs `quality:2`, all four videos: IMG_7743 postbump 11.8s vs 6.8s (1.7x), IMG_7744 10.6s vs 7.0s (1.5x), brickwall 20.7s vs 11.5s (1.8x), pb_draft_cup 9.1s vs 6.7s (1.4x). Consistent direction on all four, independently. Real signal, small per-video `quality:1` samples (n=3–13).

**Crossing rate — the operator's direct challenge to ADR-054.** ADR-054 rejected raw net-crossing *count* as a shot-count proxy (kitchen dinks double-count, inflating the number relative to true shots hit). Operator's counter: even if inflated, a shorter average time between crossings still indicates a real burst of activity, and that's worth ranking on regardless of exact shot count. Tested directly: crossings-per-second (count within the labelled window ÷ duration), split by quality, all four videos.

| video | `quality:1` crossings/s | `quality:2` crossings/s |
|---|---|---|
| IMG_7743 postbump | 0.80 | 0.71 |
| IMG_7744 | 0.76 | 0.61 |
| brickwall | 1.20 | 0.91 |
| pb_draft_cup | 0.78 | 0.67 |

**Higher for `quality:1` on all four, independently — a real, reproducible signal.** A secondary check (median gap between consecutive crossings, a more direct "tempo" measure than the aggregate rate) was inconsistent — 2 of 4 videos went the wrong direction — so it's specifically the aggregate rate that correlates, not necessarily "burstiness" in a tight tempo-spike sense.

**Caveat, not resolved either way:** can't distinguish from this data whether crossing rate is tracking genuinely more shots exchanged, or tracking kitchen-dink-heavy sequences specifically (which ADR-054's double-counting mechanism would inflate) that happen to often be graded `quality:1` because `LABELING.md`'s checklist names "an extended dinking/kitchen-line battle" as a valid highlight factor in its own right. Doesn't block using the signal for ranking — ADR-054 ruled out crossing count as an *exact shot-count* claim, which this isn't attempting to be — but the causal story is genuinely unresolved.

**Follow-up.** Test ball/player velocity spikes next (not yet run). File this whole thread as tracked selection-signal work rather than leaving it in `EXPERIMENTS.md` only, once velocity is tested too.

## 2026-08-23 (selection signals, part 2) — ball velocity spikes: doesn't survive, and the reason is a duration confound worth naming as a general trap

**Method.** Ball pixel-space frame-to-frame speed within each labelled window, gated the same way the rest of the pipeline gates ball position (`court_wedge`, plus rejecting jumps >150px or across a >0.15s gap — the same teleport-rejection threshold `track_ball` uses elsewhere, applied inline since `track_ball` only returns image-y, not a full (x,y) track). Two statistics per rally: **peak** (single fastest frame-to-frame movement) and **p95** (95th-percentile speed — a "sustained high end," less sensitive to one noisy frame).

**First pass used raw, ungated predictions and produced nonsense** (median "peak" speeds of 9,000–28,000 px/s — physically impossible at 30fps on this frame size) — background/adjacent-court clutter detections, not real ball motion. Caught before reporting it, re-run with the same `court_wedge` + jump-rejection gating every other analysis today used. Flagging this explicitly: it's the same mistake this project has hit before (ADR/EXPERIMENTS history, `PIC-2`/court-wedge work) — an ungated detection stream produces confidently wrong numbers that look like real signal until checked.

**Gated result — peak and p95 disagree in direction:**

| video | q1 peak | q2 peak | q1 p95 | q2 p95 |
|---|---|---|---|---|
| IMG_7743 postbump | 1572 | 1526 | 875 | 935 |
| IMG_7744 | 1931 | 1399 | 975 | 980 |
| brickwall | 3042 | 2535 | 741 | 891 |
| pb_draft_cup | 3762 | 3329 | 1521 | 1672 |

**Peak is higher for `quality:1` on all four videos — but this is very likely a duration confound, not a real velocity effect.** `quality:1` rallies are already established (this file, selection-signals part 1) to run 1.4–1.8x longer than `quality:2`, which means proportionally more frames and more chances to sample one extreme fast frame — the maximum of a larger sample is expected to be higher even under an *identical* underlying speed distribution, independent of anything about quality. **p95 (a statistic much less sensitive to this sample-size effect) shows no positive signal at all — it's lower for `quality:1` on all four videos.** The two statistics point opposite directions, and the more trustworthy one (p95) doesn't support the hypothesis.

**Conclusion: ball velocity does not survive as a candidate ranking signal from this test**, unlike duration and crossing rate. Not ruled out forever — a properly duration-normalized measure (e.g. top-k mean speed with k held constant, or a bootstrap-adjusted peak) might behave differently — but the naive "does the ball move fast at some point" version doesn't hold up, and the reason it looked like it did (raw peak) is a specific, nameable statistical trap worth remembering for any future rally-level feature: **a longer window will show a more extreme max of anything, so raw max/peak features need duration-normalization before they can be trusted as quality signals, separate from duration itself.**

**Player velocity spikes (skill-display moments — a dive, a sprint recovery) were not tested** — this analysis used ball tracking only; player pose tracking would need the same `pose_stillness.py`-style YOLO pipeline used for the stillness signal, not yet run for this purpose.

**Correction, immediately after — the duration-normalized version does survive.** Applied the fix named above: mean of the top-5 fastest frame-to-frame ball speeds within each rally (`K=5`, fixed regardless of rally length, same gating as above), instead of the raw single max.

| video | `quality:1` top-5 mean | `quality:2` top-5 mean | difference |
|---|---|---|---|
| IMG_7743 postbump | 1204 | 1112 | +8% |
| IMG_7744 | 1346 | 1118 | +20% |
| brickwall | 1755 | 1494 | +17% |
| pb_draft_cup | 2566 | 1993 | +29% |

Higher for `quality:1` on all four videos, without the duration-count artifact — this statistic doesn't grow with rally length the way a raw max does. **Ball velocity is a real candidate signal after all; it needed the right statistic, not a different feature.** Third signal validated today (alongside duration and crossing rate), same caveat as the others: real, consistent across four independent videos, small `quality:1` samples per video.

## 2026-08-23 (held-out check) — a genuinely new clip, and the stillness dip mostly doesn't show up when measured against the detector's own boundary instead of a hand label

**Setup.** `videos/raw/brickwall-SEMI.mp4` (a semifinal at the same venue as `brickwall_pro_series_finals.mp4`, different match, never touched by anything in this session) provided as a true held-out check on everything decided today. `check_drift.py` found a camera bump at t≈900–960s; used the clean 0–900s segment only (converted 60→30fps CFR, same recipe as `pb_draft_cup`). Calibrated fresh: **0.178ft RMSE — the best calibration in the project**, no outlier points. Inference ran clean (27,000/27,000 frames, no corruption). `min_crossings=6`/`gap_sec=3.0` (unchanged) produced **31 candidate rally segments** — precision-only check for now; no independent full-timeline label pass has been done on this clip yet, so recall is unknown.

**Productionized `pose_stillness.py`** rather than re-running it as scratch code: added `load_model()` and `stillness_ratios_batch()` so the pose model loads once and is reused across many boundaries, instead of reloading per call (the original was fine for a handful of checks, wasteful for 31). Informational only — doesn't filter or re-rank the 31 candidates.

**Result: only 1 of 31 candidates (3%) shows the sharp dip (ratio < 0.2)** — a stark contrast to the 88% (15/17) found earlier today on `brickwall_30fps.mp4`'s human-labeled starts. One clear data-quality flag in the same run: candidate 3's "immediate" speed reads 309.66 px/frame-step, 15–30x every other value — almost certainly a tracking glitch, not real motion, kept in the record rather than silently dropped.

**Most likely explanation, not yet confirmed: this test asked a different question than the earlier one.** The earlier localization test measured the dip's timing relative to **hand-labeled** `start` — which, per `LABELING.md` v4 (ADR-062), includes an intentional 0–3s viewer lead-in before true serve contact. This run measured it relative to the **detector's own proposed start** (first net crossing — much closer to true contact, no lead-in). If the dip genuinely occurs a couple of seconds before contact, it would fall mostly inside the 4.5s baseline window here rather than the 1s immediate window, diluting the ratio instead of showing a clean drop — not necessarily contradicting the earlier finding, but not confirming it either. This is a real gap in how the two tests compare, not resolved by this entry.

**Follow-up.** Re-run the same batch against hand-labeled starts on this clip once it's been independently labeled, to compare like-for-like with the earlier localization test. Until then, this result should not be read as "the dip doesn't generalize" — it's ambiguous between that and "wrong reference point was used."

**Review artifacts published for the 31 candidates** (two pages, split for the 16MB artifact size limit — not committed to the repo, session-published Claude Artifacts; re-run `scripts/pod_infer.py`'s output through the same detection+signal script to regenerate if needed). Each card shows duration, crossing count/rate, top-5 ball velocity, and the stillness ratio, with verdict buttons (real/highlight, real/ordinary, not real, unsure). **Not yet reviewed as of this writing** — session paused before the operator went through them.

**Concrete fragmentation example found while spot-checking candidate 0** (reported start 19.63s): the operator asked why the clip already looked mid-point at the marked start. Raw crossing data explains it exactly — a group of 4 crossings at 14.87–16.60s immediately precedes candidate 0's first crossing, separated by a gap of **3.03 seconds — 0.03s over the `gap_sec=3.0` cutoff**. That group of 4 never reached `min_crossings=6` on its own, so it was silently dropped rather than flagged as anything; combined with candidate 0's 10 crossings, it's 14 crossings spanning 14.87–29.43s — very likely one continuous rally, split into an invisible dropped fragment plus a reported "start" that's already 5 seconds into the point, purely because one gap missed a fixed threshold by three hundredths of a second. A clean, quantified instance of `PIC-33`'s known fragmentation mechanism — worth keeping as a reference example of how close to the boundary these splits actually happen.

**Session state at pause (2026-08-23, end of day):** `brickwall_semi_30fps.mp4` (0–900s) is calibrated, inferred, and has 31 detector candidates with signals computed — but **zero human labels exist for it yet**. The operator is doing the label pass later, deliberately *after* seeing the detector's output this time (a different order than every other video today, done blind-first) — see the operator's own framing in this session's conversation for why. Recall is therefore completely unknown for this clip; only the 31 candidates' precision can eventually be checked from a blind pass, and only if the labeling captures the whole timeline, not just confirms/denies the 31 already flagged. Session role (`dev` vs `eval`) not yet decided.

## 2026-08-23 (held-out check, continued) — labels arrive: precision holds up, recall does not, and the misses turn out to be truncated real points, not just a lead-in convention gap

**Labeling.** Full-timeline blind PRESENCE+GRADE pass done via `label_web.py` (`eval/labels/brickwall-SEMI.jsonl`), 38 rallies. **Process note:** the labeler was pointed at the raw untrimmed source (`videos/raw/brickwall-SEMI.mp4`, 980.6s) rather than the trimmed 0–900s clean segment the detector actually ran on (camera bump at t≈900–960s, see the entry above). Two labeled rallies (37, 38, both starting after t=900s) fell outside the detector's window and were excluded from scoring rather than mixed in — 36 labels used.

**Precision check (informal, playback, all 31 candidates via the two review artifacts): 30/31 looked like real rallies.** One (candidate 29) was called dead time/a courtesy pass-back on first playback — see the conflict noted below, this call is now in doubt.

**Formal scoring, `TECH_SPEC.md` §11.2 (IoU≥0.5, one-to-one greedy match), the only number comparable to the other three scored videos:**

| metric | value |
|---|---|
| recall | 23/36 = **63.9%** |
| precision | 23/31 = **74.2%** |
| false_pos/10min | 5.33 |
| boundary error (median) | 1.47s |

A softer, non-comparable number for context only: 31/36 (86%) of labels have *some* detector segment nearby (IoU>0 even if <0.5) — reported here explicitly labeled as not the scoring metric, per discussion this session about not quietly redefining the threshold to make the result look better.

**Of the 13 missed labels: 7 have a nearby detector segment that falls just short of IoU≥0.5 (0.43–0.49); 6 are true misses with zero overlap at all.** 3 of the 6 true misses are `quality:1` (highlight-worthy) rallies (rally_ids 23, 30, 31) — the detector isn't just mistiming these, it never proposed anything near them (rally_ids 30 and 31 sit back-to-back at 711–734s with nothing detected in between, worth a closer look separately).

**Playback-verified (frame-level, at the exact label/detector boundary timestamps — not stills-based guessing about rally-vs-dead-time, but confirming an unambiguous "point over" signal like a paddle-tap/handshake or players walking off) all 7 boundary-mismatch cases.** 6 of 7 (rally_ids 1, 8, 14, 32, 33, 35) show the same shape: **the detector's segment sits truncated inside a real, longer point** — its last recorded crossing lands 3–4s before the point actually ends (confirmed by a clear paddle-tap/handshake at the label's end boundary, with the ball still visibly in play at the detector's cutoff), and/or its first crossing lands several seconds after the real start. Rally 32 additionally shows the opposite at its edges — the detector's segment also *over*-extended into real dead time before and after the point.

**Correction, immediately after digging into the raw crossing-time data: this is not a new detection-chain mechanism — it's the same `gap_sec=3.0`/`min_crossings=6` fragmentation already documented as the "candidate 0" example above, just showing up on both ends of a point instead of only at the start.** Checked every truncated boundary against the actual `crossing_times`/`track_ball` output, not just the frames:

| rally, side | what actually happened |
|---|---|
| 1, head | isolated group of 4 crossings, gap of 3.03s to the next group — **0.03s over `gap_sec`** (this *is* candidate 0, from the label side) |
| 14, head | isolated group of 2, gap 3.03s — again 0.03s over |
| 8, head | isolated single crossing, gap 5.1s |
| 35, head | isolated group of 3 (never reaches `min_crossings=6` alone), gap 8.6s |
| 33, tail | isolated single crossing, gap 3.53s |
| 14, tail | isolated single crossing, gap 3.3s |
| 1, tail | a genuine ~2.2s raw TrackNet detection void (confirmed: 0 raw predictions in that stretch, not a court-gate or tracker rejection — `track_ball` passed 41/45 raw detections through untouched elsewhere in this rally), but the crossing that eventually recovers (33.5s) is *also* just isolated by `gap_sec` and dropped the same way as the others |

In every case there were real ball detections at the missing boundary — the crossings just landed on the wrong side of the fixed 3.0s cutoff, or in a group too small to reach `min_crossings=6` on its own, and were silently dropped rather than merged. **Retracting the "detection-chain, not boundary-convention" framing above** — it's boundary-convention after all, just a more common and more symmetric instance of it than previously characterized (both ends of a point, not only the start). Doesn't change the standing `PIC-33` conclusion not to raise `gap_sec` (rally length tracks format, not a fixable global constant, per `project_rally_fragmentation.md`) — if anything this adds more concrete evidence for why that fix doesn't generalize.

**Rally 29 is a genuine, unresolved conflict — not folded into either side above.** Same time window as review candidate 29 (called dead time/courtesy-return on first playback, see above). The fresh blind label marks it a real rally ending at 704.9s. Frame evidence at that exact timestamp shows players still actively crouched exchanging volleys at the net — no point-over signal — while the ball doesn't visibly hit the ground until 709.3s, which is where the *detector's* segment (not the label's) ends. Three different verdicts on the same ~10s window (original playback call, fresh label boundary, frame evidence) don't agree. Needs an actual video rewatch of 697–710s, not another stills check, before either boundary is trusted.

**The 6 true misses checked against raw crossing data too.** All 6 have real crossing activity nearby (4–5 crossings each for 5 of them, 2 for rally 30) — none are a total detection void, they just don't individually reach `min_crossings=6`. Tested whether lowering the threshold would recover them, sweeping `min_crossings` from 6 down to 2 with everything else fixed: recall barely moves (63.9%→66.7%, only 1 of 36 labels recovered) while precision collapses (74.2%→43.6%). **This confirms rather than contradicts this week's ADR-060/061 finding ("`min_crossings=6` confirmed adequate, recall flat regardless of threshold") — on a genuinely new, independently-labeled fifth video, not just the four it was originally checked against.** The 6 true misses stay unexplained by this parameter; whatever's dropping them isn't a threshold that's simply set too high.

**`adaptive_gap_sec` (`PIC-33`) tested against a held-out video for the first time — closes the open `PIC-41` item.** Ran both paths on `brickwall-SEMI`: `adaptive_gap_sec` derives **2.98s** (vs. the fixed 3.0s default) on this video's own crossing data — close enough that the resulting candidates are **identical to the fixed-gap run, segment for segment** (same 31 candidates, same 23/36 recall, same 23/31 precision, same matched rally_ids). Neither better nor worse here; it just converges to essentially the same constant. Doesn't recover any of the `gap_sec`-fragmentation misses documented above (their gaps were 3.03–8.6s, all still well outside a 2.98s cutoff). Not a strong test either way since this video's rally-length profile happens to land close to `ref_duration=10.0s` (the constant adaptive was calibrated against) — a real dual-report divergence would need a video whose rally lengths differ more from IMG_7743's.

**Follow-up, not yet done:** rewatch rally 29's window on real playback; a specific per-rally look at why the 6 true misses' small crossing clusters don't line up with the labels even at low `min_crossings` (rally_ids 30/31's 711–734s gap especially, since 30 only has 2 nearby crossings). Session role (`dev` vs `eval`) still not decided.

**Frame-checked the 5 largest-gap boundary mismatches specifically (rally_ids 1-tail, 8-head, 14-tail, 33-tail, 35-head) to see whether they're one real fixable mechanism.** They're not — they split into two different things:

- **Genuinely continuous live play, tracker briefly lost the ball** (rally_ids 1-tail, 33-tail): all frames across the gap show active engagement. A narrow merge fix (absorb a small failing cluster into a neighboring valid one within a tight secondary gap) would legitimately help here.
- **Genuine dead time, not a rally at all** (rally_ids 8-head, 35-head): mid-gap frames show players standing around or walking, and in rally 35's case a player is visibly holding the ball in hand (not mid-flight) — clearly pre-serve, not a rally in progress. **The label's `start` boundary is placed well before real serve contact here, more than the documented 0–3s lead-in (ADR-062) — this is a labeling-boundary question, not a detector bug.** A merge fix loose enough to catch rally 33 would also incorrectly stitch rally 8/35's real dead time into the segment, recreating the over-extension problem already seen on rally 32.
- Rally 14-tail: ambiguous, frame right after the gap looks more like a post-point walk-off than continued play, not resolved either way.

**Decision (operator, 2026-08-23): accept this as an inherent cost rather than build a merge heuristic.** The signal genuinely doesn't distinguish "real rally, brief tracking gap" from "dead time near the correct boundary" cleanly enough to fix safely — same category of tradeoff as the `min_crossings` true misses above. Not pursuing a `cluster_crossings` merge-step change from this thread. Closing this line of investigation on `brickwall-SEMI`.

## 2026-08-23 (post-detection ranking) — testing the reel-selection step itself; two ranking formulas tried, second one locked in as ADR-063

Separate thread: testing how the 31 `brickwall-SEMI` candidates get *ranked and selected* into a highlight reel, not detection accuracy. `TECH_SPEC.md` §7.2's spec'd formula was never actually built against the TrackNet pipeline; every reel to date used an ad hoc single-feature score (raw crossing count, `scripts/make_brickwall_tv3_highlight.py`), already known bad (ADR-054).

**Attempt 1: `crossing_rate` (crossings÷duration) and `velocity_spike_rate` (top-decile-speed frame count÷duration), min-max normalized, averaged 50/50.** Correctly avoided the ADR-054 problem — the single rally with the most raw crossings (36, at 330–355s) ranked 19th, not 1st. But introduced a new, opposite bias: **duration correlated negatively with both signals** (crossing_rate: -0.335, spike_rate: -0.529, n=31) — splitting at the median duration (9.8s), the shorter half averaged higher on both (crossing rate 1.39 vs 1.29, spike rate 1.87 vs 1.03). Root cause: a rate with a small denominator is noisy and skews toward extremes — a 4s clip only needs one lucky burst to post a high rate; a 20s clip's rate gets diluted by any slower stretch inside it. Built a 4:53 reel on this (19 clips, `clips/brickwall_semi_reel_5min/`), operator watched it and judged it fine, then asked directly to favor long rallies that also contain a fast moment rather than reward brevity — pushed the weighting toward `spike_rate` (0.3/0.7) first, which shifted the selection somewhat (20 clips, ~4:51) but didn't fix the underlying duration bias, since both signals were still rates.

**Attempt 2 (locked in, ADR-063): `duration` (raw, not a denominator) + `peak_crossing_rate` (max crossings/sec in any 3s sliding window inside the segment, not the flat average) + `n_spikes` (raw top-decile-speed count, not a rate), equal 1/3 weights.** Directly fixes attempt 1's bias by construction — `duration` is now a direct positive term, and `n_spikes` is a raw count so a longer clip has more chances to accumulate it. Re-measured: **correlation(duration, score) = +0.822** (vs. the implicit negative correlation in attempt 1). The 24.5s rally that ranked 19th under attempt 1 is now ranked 1st. Rebuilt the reel: 13 clips (fewer, longer), ~4:53. Operator watched and called it "genuinely great... lock in the formula for now."

**Implemented as `src/select.py`'s `rank_segments`** (not left as scratch code — this is now the shipped ranking step), 8 new tests (`tests/test_select.py`, all pass, 124/124 project-wide), weights in `config.yaml`'s new `selection:` section, `TECH_SPEC.md` §7.2 updated (old `n_impacts`/`peak_motion` formula marked superseded, not deleted).

**Not yet done, flagged in ADR-063:** this formula was tuned by live playback review of one reel on one video — a weaker form of evidence than the actual `quality:1`/`quality:2` hand-grade validation duration/crossing-rate/top-5-velocity got earlier the same day as *quality* signals. Checking `rank_segments`'s score against those real grades (on `brickwall-SEMI` and ideally the other three scored videos) is the natural next step before trusting these exact weights beyond a first pass. Also only tested on one doubles/tournament-length video — may not transfer to a short-rally singles video without re-checking, same caution as every other tuned constant in this project.

## 2026-08-24 — first true end-to-end pipeline run on brand-new footage (`Brick-Wall--Mid-Atlantic.mp4`), no labels, sanity-checked by playback frames

**A genuinely new video, provided by the operator, run start to finish: raw file → highlight reel.** Not a held-out *scoring* check like `brickwall-SEMI` (no hand labels exist for this one) — this tests the operational pipeline itself, the first time it's been run this way outside development.

**Source turned out to need a real check before trusting it.** The filename and a matching file in `~/Downloads` (`YTDown.com_YouTube_Brick-Wall-Pickleball-Mid-Atlantic...`) indicated a YouTube download — worth real caution, since this project already archived two YouTube broadcast videos as unusable (19–25 hard scene cuts per 3 minutes, `progress/08.18 progress overview.md`). `check_drift.py` alone wasn't trusted as sufficient here (its dx/dy-averaging design could plausibly mask many hard cuts that happen to average out near zero) — frame-sampled the video directly at 30/300/600/900s and confirmed identical framing throughout, including the same tripod-mounted phone visible in every frame. **Genuinely a single fixed-camera recording** (someone's static tripod capture at a JOOLA/Bounce Pickleball venue, uploaded to YouTube), not a broadcast production. `check_drift.py` also read STABLE (0.2px/0.1px total travel), consistent with the visual check, not contradicting it as initially worried.

**Pipeline, start to finish:**
1. Decode integrity: clean both before and after conversion (32446/32446 raw, 38934/38935 after CFR — 99.997%).
2. Converted 25fps → 30fps CFR (`ffmpeg -err_detect ignore_err ... -c:v h264_nvenc ... -fps_mode cfr -r 30`, the established recipe from `scripts/pod_infer.py`'s own error message).
3. Calibrated via `calibrate_web.py` (operator-clicked, as this project's own `STRATEGY.md` insists calibration stay human-confirmed, never blind-auto): **0.283ft RMSE**, net points captured.
4. TrackNet k14 inference, local GPU (RTX 2000 Ada): 38934/38935 frames, ~24 min at ~27fps.
5. Detection, shipped chain unchanged (`court_wedge` + `track_ball` + `crossing_times` + `cluster_crossings`, `gap_sec=3.0`, `min_crossings=6`): **56 candidate rally segments** over the 1297.8s video.
6. Ranking: `src/select.py`'s locked `rank_segments` (ADR-063).
7. Reel: 12 clips, ~4:58 (target 300s), both chronological (`highlight.mp4`) and rank-ordered (`highlight_by_rank.mp4`) versions cut via `scripts/rank_and_reel.py`.

**Bug found and fixed in the same run:** generalizing `scripts/rank_and_reel.py` for reuse (it previously had `brickwall-SEMI`'s paths hardcoded) accidentally dropped the `concat_clips` call that builds the chronological `highlight.mp4` — only the ranked version was being written. Caught by checking both output files exist before declaring done, not assumed. Fixed (re-added the call), verified both files now produce (297.7s each).

**Review, first pass:** pulled one mid-clip frame from each of the 12 selected clips plus both padded boundaries of the top-ranked (longest, highest-score) clip. All 12 show genuine active rally play — no dead time, no empty court, no obstruction; the top clip's boundaries land on natural pre-serve/post-point moments, not mid-swing. **This is a still-frame spot check, not full playback** — per this project's own standing rule (a stills-based verdict has been wrong before, `IMG_7744` FP review), it should not be treated as a final verdict. Session ended here; full playback review (especially the shortest/lowest-scored clip, #12 at 7.1s) is the explicit next step, not yet done.

**Not done at all yet, for this video:** no hand labels exist, so there is no recall/precision number — this run only checked "does the pipeline run cleanly and does the output look plausible," not detection accuracy. Calibration file and the `rank_and_reel.py` bugfix are uncommitted (operator asked twice, no confirmation received before the session ended — do not assume yes).

## 2026-08-24 — a real coordinate bug found via a visual overlay, confirmed, fixed, and its actual impact measured (ADR-064)

**Found by building a diagnostic, not by looking for a bug.** Asked to show every detection/ranking signal "on a video" — built an actual annotated clip (`ffmpeg`/`cv2`, overlay of the court-wedge boundary, net line, tracked ball position, crossing flashes, velocity-spike rings) burned into 38.7s of the top-ranked `brickwall_mid_atlantic` rally, not just a static-frame Artifact. Watching it, the operator noticed the tracked marker sat *next to* the ball, not on it.

**Root cause: `scripts/pod_infer.py` scaled TrackNet's predictions back to source-pixel coordinates using a single ratio, derived from height only, applied to both x and y.** `prep3` resizes every frame to the model's fixed (512, 288) input **without preserving aspect ratio** — correct scale-back needs its own ratio per axis, and the single height-derived ratio is only right when the source video happens to be exactly 16:9 (512:288's own ratio). **Every prior video in this project (`brickwall_30fps`: 1280×720, `brickwall_semi`/`IMG_7744`/`pb_draft_cup`: 1920×1080) is exactly 16:9** — `brickwall_mid_atlantic` (1280×640, a 2:1 crop) is the first non-16:9 video this pipeline has ever processed, which is exactly why this bug was invisible until now, not something newly introduced.

**Quantified precisely before fixing anything.** height ratio = 640/288 = 2.222; correct width ratio = 1280/512 = 2.5. Predicted math: x-coordinates compressed toward the left edge, up to 142px off at the frame's right edge, zero at x=0, y completely unaffected.

**Fix:** separate `x_ratio`/`y_ratio` in `scripts/pod_infer.py` (also dropped `prep3`'s unused `ratio` parameter, a pre-existing dead argument unrelated to the bug, noticed while in there). Re-ran inference on `brickwall_mid_atlantic` with the fix (~24 min, same as before) rather than assume the fix was correct from reasoning alone.

**Measured the actual before/after shift, confirming the math exactly:** 11,020 frames with a detection in both runs — mean dx 76.5px, max |dx| **142.0px** (exact match to the predicted worst case), mean dy 0.0px, max dy 0.0px. **correlation(old_x, dx) = +1.000** — a pure linear scale error, exactly as diagnosed, not a partial or approximate match.

**Re-ran detection on the corrected data and compared candidate-for-candidate, not just counts.** 56 candidates either way; 51 of 56 identical. Investigated the 5 that differ rather than assuming they're noise:
- 3 are sub-second boundary shifts (0.1–1.8s), consistent with a couple of crossings near the court-wedge's x-boundary flipping in/out.
- **One candidate (721.0–724.6) disappeared entirely.** Traced it: a crossing at 724.633s that only existed because the buggy x-coordinate placed a detection inside the court-wedge gate when the corrected coordinate places it outside — without it, the cluster drops to 5 crossings, below `min_crossings=6`, correctly dropped. **This was a false candidate that only existed because of the bug**, not a real rally the fix broke.
- **One real, reel-selected candidate (963.8–987.0, rank #5 in the original reel) split into two (963.8–971.6 and 975.7–987.0).** Traced it: two crossings at 973.4s/973.9s that existed only under the buggy coordinates disappear under the fix, opening a real 4.17s gap (`> gap_sec=3.0`) that the bug had been papering over. **Also the fix correctly exposing something real, not a regression.**

**Rebuilt the reel with the corrected data and diffed clip-for-clip.** 10 of 12 clips identical. 2 swapped: lost (169.5–174.8) and the now-split (963.8–987.0), gained (359.8–385.4) and (919.4–924.4) — both frame-verified as genuine active rally play before accepting the swap, not assumed clean because the numbers moved. New reel: 299.7s (vs. 297.7s before).

**Conclusion.** A real, previously undetectable bug (every prior video's aspect ratio coincidentally masked it), found through normal use of a diagnostic tool rather than targeted bug-hunting, fully root-caused with exact-match math before being trusted, and its actual downstream impact on both candidate detection and final reel composition measured rather than assumed. Net effect on this specific reel: modest (83% of clips unchanged), but the underlying bug would have quietly corrupted `court_wedge` gating (x-dependent) on any future non-16:9 footage indefinitely if it hadn't been caught here.

**Not done:** the OLD (buggy) `brickwall_mid_atlantic` predictions CSV and reel (`cache/brickwall_mid_atlantic_predictions_k14.csv`, `clips/brickwall_mid_atlantic_reel_5min/`) are left in place, superseded but not deleted — both gitignored/regenerable, not a repo-hygiene issue, but don't confuse them with the corrected versions (`..._k14_fixed.csv`, `..._reel_5min_fixed/`) in a future session.

## 2026-08-24 (later) — signal-overlay diagnostic rebuilt as a reusable script; one more stillness-ratio data point (0.60), consistent with the existing leading-indicator framing

**The ad hoc overlay clip that caught ADR-064 (the coordinate bug above) was never saved as a script** — it was built once, inline, and both it and its output video were gone by the next session. Rebuilt properly as `scripts/visualize_signals.py` (currently uncommitted): takes `--video/--csv/--calib/--start-sec/--end-sec`, runs the exact same signal pipeline `scripts/rank_and_reel.py` uses (court wedge, net line, `track_ball`, `crossing_times`, `cluster_crossings`, `select.py`'s spike threshold), and burns court-wedge boundary, net line, raw/tracked ball position, velocity-spike rings, net-crossing flashes, and rally-segment membership into the actual footage. Rendered on `brickwall_mid_atlantic`'s top-ranked candidate (1128.8–1161.5s, corrected/post-ADR-064 CSV), 38.7s with 3s pad. Spot-checked 3 frames: wedge boundary traces the court's perspective taper correctly (further confirmation ADR-064's fix is sound on this footage), and one frame caught a genuine detector miss — ball clearly visible on screen, `Visibility=0` in the CSV, one frame after a confirmed detection a ball-width away (a real recall gap on this footage, not a tool artifact). Published as a Claude Artifact ("Rally Signal Viewer") for direct playback with a legend, since watching > reading a static frame for this kind of check (`feedback_video_review_method`).

**Then extended with `--stillness` (opt-in): overlays PIC-31's pose-tracking signal (`scripts/pose_stillness.py`) on the same clip** — a live near-team ankle-speed meter (highlighted red during the 1.0s "immediate" pre-boundary window) plus the computed `stillness_ratio` at the in-view segment's start boundary. Explicitly labeled in the legend as "not shipped" — this signal has no caller anywhere in `src/tracknet.py` or `rank_and_reel.py`.

**Measured `stillness_ratio` at `brickwall_mid_atlantic`'s t=1128.8s boundary (the top-ranked candidate's start): 0.60.** This is a third video beyond the original 3-boundary `brickwall_30fps` sample (which showed 7–17%) and the since-abandoned `IMG_7743` generalization test. A real dip, same direction as the original finding, but noticeably milder (60% of baseline vs. 7–17%) — one more data point consistent with the existing PIC-53 conclusion that this is a loose leading indicator, not a precise or reliable discriminator, and does not on its own change that conclusion or warrant re-opening ADR-055/057. Not a systematic re-test (n=1, one video, one boundary) — just what came up while building the visualization tool for an unrelated reason, same as ADR-064 was.

## 2026-08-24 (later still) — first ranked highlight reel produced for IMG_7743, split-calibration reel-cutting generalized

**`scripts/rank_and_reel.py` only takes one `--calib`, which doesn't work for `IMG_7743`** — a mid-session camera bump at t≈2900s (ADR-049) means one calibration is valid for [0, 2900s) and a different one for [2900s, end). Wrote `scripts/rank_and_reel_split.py`: same ranking/cutting logic, but takes repeated `--calib PATH T_MIN T_MAX` pieces, scores each time range against the cached full-session `cache/IMG_7743_predictions_k14.csv` with its own calibration (no re-inference — the same split-calibration method used throughout this log since 2026-08-17), then merges all segments/crossing-times/speeds into one set before calling `src/select.py`'s `rank_segments` so scores are normalized across the whole session rather than per half.

**Sanity check: candidate count matches the number already on record.** 69 prebump + 22 postbump = **91 total candidates**, exactly matching the split-calibration segment count reported in the 2026-08-23 "reproduced the detector's segments properly" entry above — good evidence the split logic here is equivalent to that one, not a new/different computation.

Cut the top 17 by score into a 5-minute reel (`clips/IMG_7743_reel_5min/`, target 300s, `pad_sec=3.0`): `highlight.mp4` (chronological) and `highlight_by_rank.mp4` (best first), 299.2s each. Top-ranked candidate is 863.5–887.9s (24.4s, 18 velocity spikes) — one of the two long pre-bump segments flagged back in the 2026-08-23 PIC-37 entry as plausibly real rally rather than dead time; this reel implicitly treats it as real by ranking it #1, consistent with that flag but not an independent confirmation.

**Not done: full-playback verification of the reel.** Per `CLAUDE.md`/`feedback_video_review_method`, a reel like this needs an actual watch-through before trusting it, not just a candidate-count sanity check — flagged as the next step, same as `brickwall_mid_atlantic`'s corrected reel above.

## 2026-08-24 (later still) — `brickwall_pro_series_finals.mp4` is not new footage; a fresh-inference reel built on it anyway per operator request

**Asked to produce a highlight on `brickwall_pro_series_finals.mp4` (`videos/raw/`).** Checked provenance before processing, per this project's standing rule about trusting a file's name/source (the `brickwall_mid_atlantic` YouTube scare, 2026-08-24 earlier today). Duration matched `videos/brickwall_30fps.mp4` almost exactly (1513.244s vs 1513.233s, both 1280×720), and side-by-side frame extraction at t=500s showed identical scene, players, and positions. `EXPERIMENTS.md` line ~622 (this video's original scoring entry) confirms it directly: `brickwall_pro_series_finals.mp4` **is** the raw source `brickwall_30fps.mp4` was 60→30fps CFR-converted from — already calibrated (`calib/brickwall_30fps_calib.json`, 0.345 ft RMSE), already exhaustively hand-labeled and quality-graded (`eval/labels/brickwall_30fps*.jsonl`), already scored multiple times against the shipped config. Not new content under a new name.

**Operator's call, asked directly: build a fresh reel anyway, re-running inference but reusing the existing calibration** (not the cached `cache/brickwall_30fps_predictions_k14.csv`) — calibration itself needs an interactive click session (`calibrate_web.py`) that can't be done without the operator, so a fully-from-scratch run wasn't an available option in this session. Ran `scripts/pod_infer.py` on `videos/brickwall_30fps.mp4` (the existing CFR conversion — re-deriving it would reproduce the same deterministic re-encode, not meaningfully "fresh") with `calib/brickwall_30fps_calib.json` for court masking, local GPU (RTX 2000 Ada), 45,396/45,397 frames decoded (99.998%), 27.7 min at 27.3fps. Output: `cache/brickwall_pro_series_finals_predictions_k14.csv` — a distinct file from the existing `..._30fps_predictions_k14.csv`, not overwriting it.

**Ranked with `scripts/rank_and_reel.py`** (no split calibration needed here — unlike `IMG_7743`, no camera bump on this video): 44 candidate segments, top 8 selected for a 5-minute reel. `clips/brickwall_pro_series_finals_reel_5min/highlight.mp4` (chronological) + `highlight_by_rank.mp4` (best first), 293.4s each. Top candidate: 350.4–384.2s (33.8s, 37 velocity spikes).

**Not done: full playback verification**, same open item as the other two reels produced today. Also not done: comparing this fresh-inference run's candidates against the existing `cache/brickwall_30fps_predictions_k14.csv` run to see whether re-inference on the identical footage reproduces the same detections (TrackNet inference isn't necessarily deterministic run-to-run — worth checking if this distinction matters to the operator later, not chased here since the request was to produce a reel, not to test inference determinism).

## 2026-08-24 — IMG_7652 and IMG_7655: two confirmed dead ends, both explained (not just re-confirmed)

Asked to build reels for both, "without checking the timestamp" (skip re-calibration where possible). Both hit real, structural walls — worth recording precisely so neither gets re-attempted from scratch later.

**IMG_7652: ran end to end anyway (operator's explicit call), confirming the archive decision quantitatively.** Existing calibration reused (0.45ft RMSE, no `net_image_points` — already known to bias the net line ~130px low, EXPERIMENTS.md 2026-08-16). `check_drift.py` on the raw 778s file: continuous, ever-growing drift (25px x / 41px y by the end) with persistently weak, never-recovering correlation confidence (0.06–0.24) — the signature of genuine continuous pan/zoom, not a discrete bump. Ran full pipeline (fresh 30fps CFR conversion, clean decode, full-video TrackNet inference, detection): **1 candidate rally segment surfaced out of ~13 minutes of real, confirmed active play.** Not a reel — a quantitative demonstration of why this footage doesn't work with the current single-homography pipeline.

**IMG_7655: a different, more promising diagnosis that then hit a separate, harder wall.** `check_drift.py` on the raw 567s file showed a genuinely different pattern from 7652 — mild creep (~11px) for the first 460s, then a sharp, discrete jump at t≈470s (dy: +2px → -25px in one step) that then holds flat — exactly the `IMG_7743`-style single-bump signature, not continuous drift. This looked fixable via the established split-calibration approach (ADR-049). Split the video at t=470s, launched calibration for both segments — **and hit a wall neither segment can clear: the camera is positioned at/near the near baseline, looking down the court's length, so the near corners and near-NVZ points calibrate.py's 12-point protocol requires are out of frame in every sampled timestamp, pre- and post-bump alike.** Not a timing or lighting issue — a fixed property of how the camera was physically mounted for this entire recording.

**This explains something otherwise-unexplained in this project's own history:** `EXPERIMENTS.md` (2026-08-16) already noted "IMG_7655 has 36 labels but no calibration," across 6+ weeks and multiple analysis passes, with no stated reason. The framing problem found today is very likely why — nobody could actually build one, not that nobody tried.

**Decision (operator): drop both, no further work.** Neither needs re-investigation — `IMG_7652` is continuously non-fixed-camera (no split can fix that), `IMG_7655`'s camera framing structurally can't support the current 12-point calibration protocol regardless of the bump. A reduced/partial-point calibration approach could in principle unlock `IMG_7655`, but that's new tooling, not a re-run of anything existing, and wasn't pursued.

## 2026-08-24 — `src/select.py`'s ranking formula validated against real quality:1/quality:2 grades, closing the gap ADR-063 flagged

**Setup.** `ADR-063` locked in the reel-ranking formula (duration + peak crossing rate + velocity-spike count) after tuning it by live playback review of one reel on one video — explicitly flagged as weaker evidence than how duration/crossing-rate/top-5-velocity were validated as *quality* signals on 2026-08-23 against real `quality:1`/`quality:2` hand grades. This closes that gap: `scripts/validate_ranking.py` runs the shipped detector chain on all four graded videos (`brickwall_30fps`, `pb_draft_cup`, `IMG_7744`, `brickwall-SEMI`), matches each candidate to a graded label at IoU≥0.5 (same convention as `compute_quality_signals.py` — detector-matched only, never windowed against the label's own boundary), and compares `rank_segments`' score and its three components by grade.

**Result: the combined score is higher for `quality:1` than `quality:2` on all four videos, no exceptions** (0.425 vs 0.327, 0.350 vs 0.207, 0.405 vs 0.371, 0.449 vs 0.412 — `brickwall_30fps`/`pb_draft_cup`/`IMG_7744`/`brickwall-SEMI` respectively). 88 matched rallies total across the four videos.

**Breaking down why:** `duration` is the strongest single component — higher for `quality:1` on all 4 videos, no exceptions, consistent with the original 2026-08-23 validation of duration as a standalone quality signal. `peak_crossing_rate` and `n_spikes` are each directionally right on 3 of 4 videos individually — `peak_crossing_rate` reverses on `IMG_7744` (but `quality:1` n=2 there, barely a sample), `n_spikes` is essentially a wash on `brickwall-SEMI` (14.4 vs 15.0). **The combined score staying consistent everywhere even where one component wobbles is exactly the intended benefit of combining three signals rather than ranking on one alone.**

**Caveat, same as the original quality-signal validation:** only covers rallies the detector actually matched at IoU≥0.5, not every graded rally in each video, and `IMG_7744`'s `quality:1` sample is small (n=2 matched, 3 total). Directionally strong and consistent, not yet a large-sample statistical result.

**Conclusion: `ADR-063`'s open validation item is closed.** The ranking formula isn't just "looked good on one reel" — it measurably separates real human quality judgments across four independent videos. No changes to the shipped weights (still 1/3 each) — this validates the existing formula, doesn't suggest a different one is needed.

## 2026-08-25 — local GPU inference throughput regression root-caused: `.predict()` overhead, not the GPU, not batching

**Trigger.** The operator ran a real session through the new web UI (`PIC-57`) and asked how long it took: 21.4 min of TrackNet inference for a 16.3-minute (980.6s, 29,418-frame) video — **slower than the video itself** (23fps measured vs. 30fps source). Flagged as a real problem: `EXPERIMENTS.md` 2026-08-16 already recorded a 58fps benchmark on this exact GPU (RTX 2000 Ada) — real-time with a 2× margin — and this run was 2.5× slower than that, continuing a downward drift visible across several runs since (58 → 57.3 → 30.6 → 27.3 → 23fps).

**Ruled out first.** `nvidia-smi -q` during idle and a live `nvidia-smi dmon`/`pmon` sample taken *during* a fresh probe-clip inference run: GPU temp 33-46°C throughout (no `HW Thermal Slowdown`/`SW Thermal Slowdown`), clocks correctly boost to ~2490MHz under load (not stuck at the idle 405MHz P8 state). Neither thermal throttling nor a stuck power state explains the slowdown.

**First hypothesis (wrong): CPU-bound preprocessing starving an idle GPU.** The live probe showed GPU SM utilization averaging only ~40% (one brief spike to 99%) while a single CPU thread stayed pegged at 83-99% (`top -H` during the run). Read as: the per-frame-trio loop in `scripts/pod_infer.py` (decode → preprocess → GPU call → contour-based postprocess, all serial, no overlap) leaves the GPU idle waiting on CPU work each iteration.

**Tested the fix for that hypothesis: batching.** Built `scripts/pod_infer_batched.py` (EXPERIMENTAL, standalone, not wired into the pipeline) — groups `batch_size` frame-trios into one `model.predict()` call instead of one call per trio. **Result: slower, not faster** — 25.6fps at `batch_size=16` vs. 29.2fps unbatched, measured back-to-back on the identical 603-frame/20s probe clip (a 20s cut from a real production `video_cfr.mp4`). This refuted the CPU-bound-preprocessing theory outright — batching should help if it were true.

**Root-caused with per-stage profiling instead of guessing again.** Instrumented decode / court-mask / `prep3` / `model.predict()` / postprocess separately, 200 trios (600 frames), no calibration masking: **`model.predict()` alone is 86.7% of wall time** (17.85s of 20.58s); everything else combined is under 13%. The earlier "GPU idle, CPU pegged" reading was misleading — the pegged thread was inside `.predict()`'s own call, not competing preprocessing work. Ran the same profiling on the batched path too, for a fair comparison: `model.predict()` still dominates (87.8%) and takes *more* absolute time batched (20.74s for 603 frames) than unbatched (17.85s for 600) — batching the call doesn't reduce this cost, confirming it isn't fixed per-call dispatch overhead scaling down with fewer, larger calls.

**The actual cause, found in this project's own prior notes.** The 2026-08-16 58fps benchmark entry says it used a **"batch-1 `tf.function` call"** — never Keras's high-level `.predict()` API, which is what `pod_infer.py` (and the batched experiment) both call in a loop. `.predict()` carries real per-call framework overhead (dataset/iterator setup, retracing checks) that doesn't shrink just because you feed it more data per call — it's paid on every call regardless.

**Verified the fix directly.** Built `scripts/pod_infer_tffunc.py` (EXPERIMENTAL, standalone) — identical to `pod_infer.py` except the model is called via a `@tf.function`-wrapped direct call (`model(x, training=False)`, traced once up front) instead of `.predict()`. On the same probe clip:
- Isolated profiling (no I/O overhead): **57.6fps**, matching the historical 58fps almost exactly.
- Full script run, unmasked: **56.7fps** vs. the current script's 29.2fps on the identical clip.
- Full script run, **with** court calibration masking (the real production path): **36.2fps** vs. the current script's **22.1fps** — masking itself still costs real CPU time (not eliminated by this fix), so the speedup is smaller here (1.64×) than unmasked (1.9-2×), but still a large, real win.
- **Output is byte-identical** to `pod_infer.py`'s CSV in every case tested (unmasked and masked) — same model, same math, only the call path changed. Diffed directly, zero differences.

**Conclusion.** The GPU was never the bottleneck, and neither was batch size — the entire regression traces to one line (`model.predict(...)` vs. a compiled direct call). See `DECISIONS.md` ADR-065.

**Not done:** `pod_infer_tffunc.py` is not wired into `webapp/pipeline.py` or documented as the primary path anywhere — both scripts (`_batched.py`, the rejected experiment, and `_tffunc.py`, the verified fix) are standalone/uncommitted-to-production per explicit operator instruction ("don't change code yet"). Also not done: testing whether the same `.predict()`-vs-`tf.function` gap holds on a full-length (2-hour) video rather than a 20s probe clip — the probe was deliberately short for fast iteration; a full-length confirmation run would be the natural next step before adopting this for real.

## 2026-08-25 (later) — full-length confirmation, two follow-up optimizations tested, fix adopted

**Full-length confirmation, closing the item left open above.** Ran `pod_infer_tffunc.py` on the exact video that surfaced the regression (the operator's real session, `webapp/jobs/20260825-014141-de005c/video_cfr.mp4`, 29,418 frames / 980.6s) instead of the 20s probe clip. **13.5 min at 36.3fps** (vs. the original 21.4 min / 23fps) — matches the probe-clip projection almost exactly. Output diffed against the original production `predictions.csv`: **byte-identical**, all 29,418 rows.

**Follow-up #1: does batching help now that `.predict()`'s overhead is gone?** The original batching test used `.predict()`, whose own overhead was large enough to mask whatever batching's real effect would have been. Re-tested with `tf.function` in place, same probe clip, `batch_size` 1/4/8/16/32:

| batch_size | fps |
|---|---|
| 1 | 56.5 |
| 4 | 55.1 |
| 8 | 49.4 |
| 16 | 39.4 |
| 32 | 38.4 |

Throughput degrades steadily as batch size grows. **`batch_size=1` is genuinely optimal for this model on this GPU** — not an artifact of the previously-removed overhead. Settles the batching question definitively; no further exploration warranted.

**Follow-up #2: mask after resize instead of before (tested, rejected).** Court masking currently zeroes out the full-resolution frame (e.g. 1920×1080) before resizing down to the model's 512×288 input — three full-res element-wise multiplies per iteration, a real cost (36.2fps masked vs. 56.7fps unmasked). Tried masking the already-resized (small) frame instead, using a mask itself resized down once via `cv2.resize(..., INTER_NEAREST)`. Speed: **56.5fps**, nearly closing the entire masking gap. **Correctness: failed.** Diffed the full 603-frame probe-clip CSV against the current (mask-before-resize) output:

| column | rows differing |
|---|---|
| Visibility | 1 |
| X | 5 (max \|dx\| = 1184px) |
| Y | 7 (max \|dy\| = 441px) |
| W / H | 5 / 7 |
| Conf | 123 (max \|dConf\| = 0.500) |

124/603 frames (~20%) differ overall, and not by rounding noise — several are large position swings or a flipped detection. Root cause: resizing the *raw, unmasked* frame first blends real background content (whatever's just outside the true court boundary — wall, adjacent court) into pixels that end up "inside" after downsampling, before the mask (itself separately and more coarsely resized) ever gets applied — a thin ring of leaked background survives right at the edge. In the ~80% of frames where nothing salient sits near that ring, output matches; where something does, the contour-picking logic can grab the leaked clutter instead of the real ball. This is exactly the failure mode `court_mask` exists to prevent (2026-08-16 entry above). Not a bug to fix — a structural property of resizing before masking at all, since resize is a blending operation and mask is a hard cutoff; the two don't commute at the boundary. Mask-before-resize (the current, shipped order) stays as-is.

**Fix adopted.** Merged the `tf.function` change directly into `scripts/pod_infer.py` (kept `pod_infer_batched.py` as an archived negative result, deleted the now-redundant `pod_infer_tffunc.py` once its logic was merged). Re-verified post-merge on both the probe clip (36.0fps) and the full production video (13.6 min / 36.2fps, byte-identical to the original CSV) — confirms the merge itself introduced no regression. `webapp/pipeline.py` needed no change, since it already invokes `pod_infer.py` by path. Full test suite green (130 passed). See `DECISIONS.md` ADR-065 for the durable conclusion.

## 2026-08-25 (later still) — chunk-boundary rally loss under a rolling 10-min-chunk cloud architecture, measured against real labels

**Context.** Exploring `STRATEGY.md` §5's "Option B, rolling delivery" direction concretely: instead of batch-processing a full session after capture completes, analyze each 10-minute capture segment (the same segments `TECH_SPEC.md` §1.2 already produces for crash-safety) as it lands, aggregate detected timestamps across chunks, and cut the final reel from the original full-res recording afterward. Motivation: keeps the GPU busy throughout the session instead of idle for ~2 hours then bursting all the work at the end. This also sharply increases the stakes of the `ADR-065` inference-throughput fix above — every chunk pays its own detector-invocation setup cost, so a per-chunk architecture was paying that cost up to 12x per session before the fix (tens of minutes of pure redundant overhead), vs. ~1.7s x 12 after it.

**The real risk: real rallies don't stop at 10-minute marks.** `crossing_times`/`cluster_crossings` needs `min_crossings=6` within one continuous window. Analyzing each chunk independently, with no overlap, splits any rally whose crossings straddle a chunk boundary across two unaware-of-each-other detector runs.

**Measured directly against real labels, not estimated.** Checked every rally in all 6 labeled videos/segments (`IMG_7743` pre/postbump, `IMG_7744`, `brickwall_30fps`, `pb_draft_cup_30fps`, `brickwall-SEMI` — 291 rallies, 2.34 hours) against hypothetical 600s (10-min) chunk boundaries:

- **5/291 rallies straddle a boundary at all** — a rate of **2.13/hour**, well under a naive "one lost rally per boundary" ceiling (~5-6/hour for this chunk size), because most session time is dead time (`PRD.md`: a 2-hour session holds only 25-40 min of live play), so most boundaries land where nothing is happening.
- **Of those 5, checked actual detector crossing counts on each side of the boundary** (real `cache/*_predictions_k14.csv` + calibration, same `court_wedge`/`track_ball`/`crossing_times` pipeline as production): **3 are full misses** (both halves land under `min_crossings=6` — `IMG_7744` 4/0, `pb_draft_cup` 3/1, `brickwall-SEMI` 0/5, the last just one crossing short) and **2 survive as truncated fragments** on whichever side kept ≥6 crossings (`IMG_7743_prebump` 3/6, `brickwall_30fps` 62/4) — "survive" here means still detected, not intact; the discarded side's portion of the rally is gone either way.
- **Net: ~1.28 fully-missed rallies per hour of session time**, plus roughly that many again damaged (truncated, not lost) — measured, not modeled.

**Decision (operator): accept this as a known cost of the rolling-chunk architecture, rather than build the overlap-and-dedupe fix now.** The fix itself is well-understood (give each chunk a small overlap margin with its neighbors, de-duplicate matching detections when merging timestamps) but not built — this entry exists so the ~1.28/hour figure doesn't need re-deriving if this direction is picked back up. See `DECISIONS.md` ADR-066.

## 2026-08-25 (later still) — TrackNetV3 vs. k14, corrected: the "doubles/tournament vs. singles" pattern does not survive adversarial review; the real driver is an InpaintNet config mismatch, and matching it makes the pb_draft_cup loss worse, not better

**Context.** The 2026-08-25 PIC-47 update (Linear only — not previously recorded here, a gap this entry corrects along with the numbers themselves) claimed TrackNetV3 "wins decisively on doubles/tournament footage, loses on the one singles video tested," based on three videos: `brickwall_30fps` (win), `brickwall-SEMI` (clean win), `pb_draft_cup` (loss). Put through this project's adversarial-review process (skeptic/red-team/simplifier, per `CLAUDE.md`) given it was feeding a live detector-choice decision. **Result: 0/3 survived — blocked.**

**Finding 1 — `brickwall_30fps`'s numbers were stale.** Scored 2026-08-21 against the video's pre-relabel 35-label set. The 2026-08-23 capstone relabel (ADR-060, above) grew it to 49 labels and moved k14's own number on the identical config from 0.64/0.80 to **0.705/0.633** (line ~1783). TrackNetV3's 0.694/0.971 was never rescored. Rescored now, against the current 49-label set: **TrackNetV3 0.878/0.878** (49 preds, 43 matched). The win survives and widens, but every number previously cited for this row was wrong.

**Finding 2 — the two "doubles wins" are not independent samples.** `brickwall_30fps` and `brickwall_pro_series_finals` are the same recording (`cache/brickwall_30fps_predictions_k14.csv` and `cache/brickwall_pro_series_finals_predictions_k14.csv` are md5-identical), and `brickwall-SEMI` is a different match at the same venue (per the 2026-08-23 entry above). "n=1 per format" understates it — it's n=1 venue on the winning side.

**Finding 3 — the real defect: `pb_draft_cup`'s TrackNetV3 run used a different model configuration than both brickwall runs, not just different footage.** Both brickwall runs were made with InpaintNet on (a second network that fills gaps in the raw TrackNet detections with a predicted trajectory). `pb_draft_cup`'s original run was TrackNet-only. Confirmed by raw per-frame visibility rate, counted directly from each predictions CSV:

| video | config | frames visible |
|---|---|---|
| `brickwall_30fps` | TrackNet + InpaintNet | 44,856/45,397 = **98.8%** |
| `brickwall-SEMI` | TrackNet + InpaintNet | 26,960/27,000 = **99.9%** |
| `pb_draft_cup` (original PIC-47 run) | TrackNet only | 7,184/18,736 = **38.3%** |
| `pb_draft_cup` (rerun with InpaintNet, matching brickwall) | TrackNet + InpaintNet | 18,736/18,736 = **100.0%** |

`pb_draft_cup`'s raw (non-inpainted) detection rate is far lower than either brickwall video's — a real, striking difference, but one about the footage's raw detectability (likely camera distance/resolution/lighting), not about singles-vs-doubles as a game format.

**Rescored `pb_draft_cup` with the InpaintNet-matched CSV**, same shipped pipeline (`court_wedge` → `track_ball` → `crossing_times` → `cluster_crossings`, `gap_sec=3.0`, `min_crossings=6`, IoU≥0.5, `scripts/tv3_bench_pb_and_7744.py`'s `score()`, current 34-label set):

| config | precision | recall | n_pred | n_matched |
|---|---|---|---|---|
| k14 (shipped) | **0.864** | 0.559 | 22 | 19 |
| TV3, no InpaintNet (as originally reported) | 0.826 | 0.559 | 23 | 19 |
| **TV3, WITH InpaintNet (config-matched)** | **0.690** | 0.588 | 29 | 20 |

Matching the config does not overturn "loses on singles" — it makes the loss materially worse (precision 0.864→0.690, a real 17-point drop, for one additional recalled rally). Likely mechanism: on `pb_draft_cup`, InpaintNet is fabricating a plausible trajectory across 62% of frames (vs. filling small gaps in the other two videos' ~99%-complete raw tracks), and much of that fabricated trajectory generates net crossings the real ball never made — `false_pos_per_10min` nearly triples (2.88 → 8.65) with InpaintNet on.

**Finding 4 — the false-positive segment in the original (no-InpaintNet) comparison sits right at the scoring threshold.** Its best IoU match against a real label is 0.494, one hundredth under the project's 0.5 cutoff (`TECH_SPEC.md` §11) — the original 0.826 vs. 0.864 read as a near-tie was itself an artifact of a boundary case, before the config-mismatch finding above made it moot.

**Finding 5 — the one video that could actually separate format from venue was never scored.** `IMG_7744` (casual doubles, a different venue than brickwall) was named as a follow-up in the 2026-08-21 entry above and never produced output — `/mnt/fast_scratch/tv3_work/IMG_7744_pred/` is empty, its run log is 0 bytes. `scripts/tv3_bench_pb_and_7744.py`'s `IMG_7744` row does not currently run (points at a nonexistent file). Not yet fixed — next step, tracked in PIC-47.

**Conclusion.** No format-based pattern is established. What's actually known: TrackNetV3 clearly beats k14 on both brickwall-venue videos (now correctly scored); on `pb_draft_cup`, once run in the same configuration as the brickwall videos, it loses clearly on precision for a marginal recall gain, and the likely reason is a big raw-detectability gap on this specific footage (38% vs ~99%) that InpaintNet papers over by fabricating most of the trajectory — a footage/camera-quality question, not a doubles-vs-singles one. `IMG_7744` is the next real test (see PIC-47) — it's the only video that can separate format from venue, and it's already calibrated and labeled, just never successfully inferred.

## 2026-08-26 — `IMG_7744` finally scored (TrackNetV3, InpaintNet on): the InpaintNet-fabrication pattern holds on a second video, and it's worse on the metric that matters

**Setup.** `IMG_7744` (casual doubles, a different venue than brickwall — the one video that can separate format from venue) run through TrackNetV3 with InpaintNet on, matching brickwall's config, per Finding 5 above. `videos/IMG_7744_fixed.mp4`, 70,004 frames (30fps, ~38.9 min). `predict.py --eval_mode nonoverlap --large_video --inpaintnet_file ckpts/InpaintNet_best.pt` (unoptimized script, not `predict_prefetch.py`). Took ~54 min wall clock: ~8.4 min median-image generation (unaffected by the seek-vs-sequential fix found 2026-08-25, since that fix lives in an uncommitted script not used here) + ~45.3 min main detection pass (128 frames/4.92s ≈ 26fps) + <1 min InpaintNet pass. 99.8% of frames got a detection (69,879/70,004), consistent with the InpaintNet-on config used for both brickwall videos.

Scored through the shipped pipeline (`scripts/tv3_bench_pb_and_7744.py`'s `score()`, current 75-label set, `calib/IMG_7744_calib.json`):

| | precision | recall (all 75 labels) | recall (`quality:1`, 3 labels) |
|---|---|---|---|
| k14 (shipped) | 0.583 (14/24) | 0.187 (14/75) | **0.667 (2/3)** |
| TrackNetV3 (InpaintNet on, matched config) | 0.462 (24/52) | 0.320 (24/75) | **0.000 (0/3)** |

**Raw recall looks like a TV3 win (24 vs. 14 matched) — every one of those extra matches is a `quality:2` rally.** On `quality:1` (the metric this project's own ADR-059 established as the one that actually matters for a highlight reel, not raw recall against every label), TrackNetV3 misses all three real highlight-worthy rallies on this video; k14 catches two of three. Precision is also worse (0.462 vs. 0.583).

**This is the second video (after `pb_draft_cup`, 2026-08-25) showing the same shape: TrackNetV3's raw, non-inpainted detection rate is mediocre on non-brickwall footage, InpaintNet fabricates the rest of the trajectory to fill the gap, and that fabricated trajectory generates net crossings that inflate raw recall without recovering the rallies that actually matter — or, on this video, while actively losing ground on them.** Brickwall's near-100% raw detection rate remains the only condition seen so far where TrackNetV3 doesn't show this failure mode. (Raw, non-inpainted detection density for `IMG_7744` itself was not measured this session — worth checking to confirm the same low-raw-detectability mechanism as `pb_draft_cup`, rather than assuming it.)

**Conclusion.** `PIC-47`'s original question is answered in the negative on the evidence gathered so far: TrackNetV3 with InpaintNet is not a detector worth shipping in place of k14. What remains untested and is a genuinely different, narrower question: whether TrackNetV3's raw TrackNet component *without* InpaintNet beats k14 on `IMG_7744` the way it did (partially) on `pb_draft_cup` (0.826/0.559 vs. k14's 0.864/0.559, still short but closer). Not run this session.

## 2026-08-28 — 720p proxy vs. native resolution, measured against real labels (closes `ADR-069`'s open item)

**Context.** `ADR-069` (2026-08-27) made the cloud route upload a 720p proxy instead of full-res to fit RunPod's payload limits, and verified the *coordinate mechanism* is correct (court mask lands right at 720p) but explicitly left "does detection accuracy hold up at 720p" unmeasured. This closes that gap.

**Setup.** `pb_draft_cup_30fps.mp4` (native 1920×1080, 10.4 min, 34 labels / 10 `quality:1`) — chosen because it's already labeled and, unlike `brickwall_30fps`/`brickwall_mid_atlantic` (both already ≤720p natively), it's actually higher-res than the proxy target, so downscaling has something real to measure. Built a 720p proxy with the exact `run_cloud_job.py` command (`ffmpeg -vf scale=-2:720 -c:v h264_nvenc -preset p4`). Added `calibration_resolution: [1920, 1080]` to a copy of the calib (true metadata — the homography was clicked at that resolution — not a re-click). Ran `scripts/pod_infer.py` on both videos with the same calib, same shipped pipeline params (`gap_sec=3.0`, `min_crossings=6`, IoU≥0.5).

**A real mistake caught mid-run, not after.** First pass used `TNV2_old_weights.h5` (a stale file sitting at the repo root) instead of the actual production k14 weights (`webapp/pipeline.py`'s `TRACKNET_MODEL`, `/mnt/fast_scratch/tracknet_weights/weights_k14_epoch19`) — caught by sanity-checking the fresh native run against the existing `cache/pb_draft_cup_predictions_k14.csv` (52% of rows differed, way beyond expected noise). Re-ran both native and 720p with the correct weights.

**Even with correct weights, the fresh native run doesn't byte-match the old cache** (26% of rows differ: ~11% court-mask boundary differences, likely a different `court_margin` or calib provenance on the old cache; ~7% same-position-but-different-confidence, benign GPU float noise; ~7% genuine position swaps at near-tie contour picks — real run-to-run non-determinism in this pipeline, not previously documented, and narrower than `ADR-065`'s "byte-identical" finding covered). Not chased further — the native-vs-720p comparison below is self-consistent (same session, same weights, same calib), which is what actually answers this question, even if it doesn't reconcile with an old cache of unknown provenance.

**Result:**

| | precision | recall | n_pred/n_matched | quality:1 recall |
|---|---|---|---|---|
| native (1920×1080) | 0.714 | 0.441 | 21/15 | 7/10 |
| 720p proxy | 0.773 | 0.500 | 22/17 | 6/10 |

**720p is not worse on raw precision/recall — it's marginally better.** The one `quality:1` rally 720p "misses" that native catches (rally at 33.9–40.7s) isn't a missed detection: both runs found the same 10 crossings inside the rally window (timings within 1s of each other). 720p additionally picked up 2 extra crossings ~5s earlier (28.6s) that `gap_sec=3.0` merged into the same cluster, widening the predicted segment from native's [30.4, 41.7] (IoU 0.602 vs. the label) to [28.6, 42.3] (IoU 0.491) — 0.009 under the 0.5 cutoff. A boundary-threshold artifact, not lost content. The other 3 `quality:1` misses (rallies at 2.4s, 290.5s, 431.4s) are identical between native and 720p — a pre-existing detection ceiling unrelated to resolution.

**Conclusion.** On this one video, 720p detection accuracy holds up — no evidence of degradation, and the single `quality:1` discrepancy traces to an IoU-threshold boundary effect, not a real miss. **Caveats, stated honestly:** n=1 video, one clip; the newly-found run-to-run non-determinism means a second same-resolution rerun might itself land a rally or two differently, so this isn't a zero-noise comparison; and this doesn't test lower-visibility conditions (greater camera distance, worse lighting) where downscaling could plausibly matter more. Good enough to keep trusting `ADR-069`'s shipped 720p proxy for now; not exhaustive enough to declare the resolution question permanently closed.

## 2026-09-04 — `track_ball` re-acquisition: predicted-position matching beats radius-scaling for bridging real detection dropouts

**Hypothesis.** `brickwall-SEMI` rally_id 1 (`quality:1`, labeled `[12.93s, 32.95s]`) was fragmenting under the shipped pipeline. Near-net dink exchanges have short raw-detection dropouts (likely occlusion/small apparent size) that a flat `max_jump` re-check can't bridge, losing the rally's lead-in. Widening the acceptance radius by elapsed gap frames should recover it without hurting anything else.

**Setup.** `cache/brickwall_semi_predictions_k14.csv` + `calib/brickwall_semi_calib.json`, shipped pipeline params (`max_jump=150`, `reset_after=15`, `gap_sec=3.0`, `min_crossings=6`, IoU≥0.5), scored against the 36 in-window (0–900s) hand labels in `eval/labels/brickwall-SEMI.jsonl`.

**Attempt 1 (rejected) — scale the acceptance radius by elapsed gap frames.** Swept `max_jump * scale_fn(gap+1)` for flat/linear/sqrt/capped-linear@3/capped-linear@5/log2+1:

| scale | recall | fp/10min | boundary (s) | n_pred | rally_id 1 best overlap |
|---|---|---|---|---|---|
| flat (old, shipped) | 0.639 (23/36) | 5.33 | 1.47 | 31 | `[19.63,29.43]` ×10, 9.8s |
| linear | 0.694 (25/36) | 6.67 | 1.52 | 35 | `[14.87,29.43]` ×20, 14.6s |
| **sqrt** | **0.694 (25/36)** | **4.67** | 1.40 | 32 | `[14.87,29.43]` ×18, 14.6s |
| capped-linear@3 | 0.694 | 5.33 | 1.49 | 33 | 14.6s |
| capped-linear@5 | 0.694 | 6.00 | 1.49 | 34 | 14.6s |
| log2+1 | 0.694 | 5.33 | 1.49 | 33 | 14.6s |

`sqrt` looked like the winner on `brickwall-SEMI` — best fp rate and boundary error of the scaled family. **But checked against `pb_draft_cup_30fps`'s rally_id 9 (`quality:1`, `[133.86, 144.03]`) before trusting it: `sqrt` drops the rally outright** (no candidate within 5s of the label window), while `flat` and `linear` both still catch it (candidate `[137.17,142.33]`, 7 crossings). A wider radius, however tuned, can't distinguish "the ball, further along its real path" from "something else merely within range" — a few frames of background clutter inside the widened radius pull `last` onto the clutter, and the real ball then falls outside the now-wrongly-anchored radius. Rejected.

**Attempt 2 (shipped) — accept a candidate within `max_jump` of EITHER the last confirmed position OR a velocity-predicted position** (last position + a two-point velocity estimate × elapsed frames), instead of widening the radius at all. Real ball motion does two things a single check can't cover: it reverses direction sharply at every net crossing (breaks a predict-only check, since the first prediction after a reversal points the wrong way), and it also needs re-acquisition further along a straight path after an occlusion dropout (breaks a last-position-only check, since real elapsed distance grows with the gap). Checking both and taking whichever is closer covers both without preferring one.

| | recall | fp/10min | boundary (s) | n_pred | rally_id 1 best overlap |
|---|---|---|---|---|---|
| OLD (shipped, flat) | 0.639 (23/36) | 5.33 | 1.47 | 31 | 9.8s of 20.02s |
| **NEW (predicted-position)** | **0.667 (24/36)** | **4.67** | 1.50 | 31 | **14.57s of 20.02s** |

Matches `sqrt`'s fp/10min improvement without its regression: **re-ran `pb_draft_cup_30fps` rally_id 9 and rally_id 27 against the shipped fix — both identical to the old behavior, byte-for-byte candidate boundaries.** Also re-ran the full locked dev set (`IMG_7744`, `brickwall_30fps`, `pb_draft_cup_30fps`): `IMG_7744` gained one match (14→15/75, fp/10min 2.57→2.06), `brickwall_30fps` and `pb_draft_cup_30fps` unchanged — no regressions anywhere in the locked dev set.

**Not fully closed.** `rally_id 1`'s best-overlapping candidate still only covers 14.57s of its 20.02s label window — real improvement, not a full fix. The dropout-driven fragmentation mechanism (`PIC-33`) is measurably reduced but not eliminated; the remaining gap needs its own investigation, separate from the label lead-in issue already tracked as `PIC-55`.

**Conclusion → `DECISIONS.md` ADR-072.**

---

## 2026-09-06 — Does 15fps footage work? Measured A/B on `IMG_7893_390-690s`: no. Recall halves, and no threshold recovers it

**Why.** `config.yaml` records `fps: 30` as "confirmed once at setup", but nothing has ever confirmed it and no venue-onboarding step checks it. The operator's own Court 1 was then measured at exactly **15.00 fps** (9,000 frames in 600.148s, `ffprobe -count_frames`), which the CFR conversion had been hiding by duplicating every frame up to 30. Question asked directly: is 15fps good enough for the POC?

**Method.** One variable. `videos/IMG_7893_390-690s.mp4` (1920×1080, 300s, 13 labelled rallies) re-encoded to 15fps by dropping every other frame — exactly what a 15fps camera would have delivered. TrackNet k14 inference run locally on the 15fps copy; the 30fps arm reuses `cache/IMG_7893_390-690s_predictions_k14.csv`. Same calibration, same labels, same shipped constants (`gap_sec=3.0`, `min_crossings=6`), matched at IoU≥0.5.

| arm | found | matched | precision | recall | fp/10min | crossings | ball tracked |
|---|---|---|---|---|---|---|---|
| **30fps, max_jump=150 (baseline)** | 8 | 6 | **0.75** | **0.46** | 4.0 | 122 | 1073/9000 |
| 15fps, max_jump=150 (before ADR-086) | 4 | 2 | 0.50 | 0.15 | 4.0 | 100 | 554/4500 |
| 15fps, max_jump=300 (after ADR-086) | 5 | 3 | 0.60 | 0.23 | 4.0 | 112 | 639/4500 |

**ADR-086's frame-rate-aware threshold is a real gain and does not rescue 15fps.** Scaling `max_jump` with the frame rate lifted recall 0.15→0.23 (+53% relative) and precision 0.50→0.60 — worth having, since it costs nothing at 30fps (the value resolves to exactly 150). But 15fps still loses **half the baseline recall**, 0.46→0.23.

**The second frame-rate-dependent constant: `min_crossings`.** Crossings barely fell (122→112, −8%) while detected rallies fell 8→5 (−37%). Mechanism: with the ball tracked in 639 rather than 1073 frames, individual crossings inside a rally go undetected, so rallies drop below `min_crossings=6` and vanish entirely. Lowering it trades precision away far faster than it buys recall:

| 15fps config | found | matched | precision | recall | fp/10min |
|---|---|---|---|---|---|
| `min_crossings=6` | 5 | 3 | 0.60 | 0.23 | 4.0 |
| `min_crossings=5` | 8 | 3 | 0.38 | 0.23 | 10.0 |
| `min_crossings=4` | 12 | 4 | 0.33 | 0.31 | 16.0 |
| `min_crossings=3` | 17 | 5 | 0.29 | 0.38 | 24.0 |

**No setting recovers 30fps quality.** The best 15fps recall reached (0.38, at `min_crossings=3`) is still below the 30fps baseline's 0.46, and costs precision 0.75→0.29 and a 6× false-positive rate. The information isn't there to recover: half the frames means the tracker loses the ball more often, misses crossings within rallies, and whole rallies fall under any sane threshold.

**Conclusion.** 30fps is a **requirement**, not a recommendation, and belongs in venue setup as a check rather than a line of guidance — a camera left on a 15fps default roughly halves the rallies found, silently. ADR-086's scaling ships anyway: it makes a misconfigured camera degrade visibly rather than catastrophically, and is a no-op at 30fps.

**Caveats.** One video, 300s, 13 rallies — small. This arm's 30fps baseline recall (0.46) is itself below the `brickwall-SEMI` held-out figure (0.639, `PIC-56`); different footage, and it doesn't affect the relative comparison, which is the point of the test. Not re-run on a second video.

## 2026-09-23 — Auto-split rehearsal (ADR-127/128): 10-minute parts, fake camera, real cloud

**Setup.** A second copy of the desktop app, with its own settings folder, paired to the Syno Pickleball test venue (not PGC). The "camera" was the 43-minute Court 4 sample clip (IMG_7893) looped over RTSP at 1080p/30fps, ~6 Mbps H.264, with Court 4's real calibration. Recording was started like a console Start (session issued, ADR-128), with auto-split at 10 minutes. Stop was sent after 25 minutes. Production console, Cloudflare orchestrator, RunPod.

**Timeline (UTC).**
| Part | Footage | Sent | Upload done | GPU start | Finished |
|---|---|---|---|---|---|
| 1 | 0–10 min, 451 MB | 16:30:35 | 16:32:21 (~1m45s, ~34 Mbps) | 16:32:41 | 16:49:28 done: 10 rallies + quick hits + full |
| 2 | 10–20 min, 454 MB | 16:40:33 | 16:42:11 | 16:42:31 | 16:49:28 **error: `min() arg is an empty sequence`** |
| 3 | 20–26 min, 266 MB | 16:46:05 (52 s after Stop) | 16:47:16 | 16:47:36 | 16:55:23 done: 2 rallies + quick hits + full |

- **Stop → last part's reels: 10 min 10 s.**
- Part 1 took ~17 min from GPU start for 10 minutes of footage: ~4 min machine setup, ~8.5 min detection, then cutting. Parts run in parallel (cap 4 reel jobs), so one court keeps up. Three courts all sending 10-minute parts would reach ~5 concurrent jobs and queue.
- Every part carried the session. Parts 1 and 3 landed on **one** share link with part numbers; the RPC returned them together.
- Upload speed here was the fast mode (~34 Mbps). The slow mode seen before (~3.5 Mbps) would take ~17 min per 10-minute part at this bitrate, which can't keep up. The venue's own speed is still unmeasured.

**Part 2's failure, root-caused.** Local TrackNet k14 on part 2's recorded file found **one** candidate, with exactly 6 crossings (the minimum). That stretch was nearly empty of play, and the cloud's encode landed at zero. With zero candidates, `rank_segments` min-max normalizes an empty list and raises. Reproduced on this footage by forcing zero candidates (`min_crossings=7`): old code raises the same ValueError, fixed code returns `[]`. The 1-candidate case runs all three reel builders fine. The bug predates the 2026-09-23 refactor (no guard before it either). It surfaces now because 10-minute parts make a no-rally stretch likely. Fix: ADR-129.

## 2026-09-23 — Two-camera auto-split rehearsal: two games at once, 10-minute parts

**Setup.** Same as the one-camera rehearsal above: the test venue, a second desktop copy, stand-in RTSP cameras. **A** = Court 4 clip (IMG_7893) at 1080p, 6 Mbps. **B** = Court 3 clip at 1280×640, 4 Mbps. Both with real calibrations, both started together at 17:34 UTC, both stopped at 17:59:36. First run with ADR-129 and per-job GPU recording live.

**Results.**
- **6/6 parts finished, 0 failures.** A part 2 (the same Court 4 stretch that crashed in the first rehearsal) finished `done` with message "no rallies found" and 0 candidates. **ADR-129 confirmed in the real cloud.**
- **No mixing:** each game's share link holds only its own camera's reels (0 foreign), with part numbers. Both live pages show Rally 1–10 + Quick hits + Full reel.
- **Stop → last reels:** A 9m51s, B 7m33s.
- **Uploads with both cameras sending at once:** ~1m35s (A) and ~2m35s (B) per 10-minute part.
- **Concurrency peaked at 3 running jobs** (cap 4). Nothing queued behind the cap.
- **GPUs (first recorded):** parts 1–2 on RTX 4090, parts 3 on RTX 4000 Ada.

**Machine-to-machine variance is the main latency risk, not the GPU type.**
- **Hire + boot** (claimed → pod's first report): **6.5 and 6.0 min** for the two part-1 pods, against 1.3–2.7 min for every other pod in both rehearsals.
- **Same card, different speed:** on the 1080p footage, A part 1 detected at **91 fps** and A part 2 at **49 fps**, both on an RTX 4090.
- **Other slow steps:** a slow download (2m24s) and a slow convert (2m13s) each appeared on a single host.
- **Conclusion:** reordering GPU types alone wouldn't remove this. Per-job `gpu_type`/`pod_id` now make it traceable.

## 2026-09-24 — Convert skip (ADR-130): does repackaging instead of re-encoding change detection?

**Question.** The pod re-encodes every recording to 30fps CFR H.264 before TrackNet. For a desktop recording that already is 30fps CFR H.264, a repackage (`-c copy`, 0.4 s) would do instead of the encode (34 s locally, 25 s to 2m18s on rented pods). Does skipping the encode change results?

**1. A real desktop recording** (Tournament 1, `session-001.mkv`, 10 min, 1080p H.264, frame gaps 33–34 ms; the skip check passes).
- **TrackNet is deterministic:** two runs on the same encoded file gave 3,152 / 3,152 identical detections and the same 11 rallies.
- **The encode shifts frames by one:** it adds one leading frame (18,001 frames vs 18,000). 1,926 of 3,152 detections match the repackaged copy's at a 1-frame offset.
- **The rest differ:** ~40% of detections change, because the encode is lossy. The rally list went from 11 (encoded) to 9 (repackaged), with 4 in common. Where both found the same rally, the times are identical, so there's no timing drift.
- No labels exist for this footage, so this shows only that the change is real, not which version is better.

**2. Scored against hand labels.** Three labelled IMG_7893 clips (37 rallies; already H.264 30fps CFR). Each was scored as-is (= skip) vs after one more encode with the pod's exact recipe (= today). Shipped constants, IoU ≥ 0.5.

| Clip | Skip: found / matched | Encode: found / matched | Labelled |
|---|---|---|---|
| 390–690s | 8 / 6 | 9 / 6 | 13 |
| 090–390s | 5 / 2 | 5 / 2 | 13 |
| 1230–1590s | 5 / 1 | 6 / 1 | 11 |
| **Total** | **18 / 9: P 0.50, R 0.24** | **20 / 9: P 0.45, R 0.24** | 37 |

The 390–690s encode arm's 6/13 (0.46) matches the 09-06 baseline for that clip (EXPERIMENTS.md 2026-09-06), so the harness agrees with earlier numbers.

**Conclusion.** Recall is identical, and skipping gave one fewer false rally in two of three clips. There is **no measurable accuracy cost** on this sample.

**Caveats.**
- The sample is small: 37 rallies, one camera, phone footage.
- The test is a second-generation encode (the clips were encoded once already), not a camera's own stream.
- The rally-list churn in part 1 shows that borderline rallies flip on small pixel differences either way; this is detection noise, not something the skip introduces.

## 2026-09-24 — Keep-running rehearsal (ADR-130): one camera, 10-minute parts, real cloud

**Setup.** Same stand-in-camera harness as 09-23 (Court 4 clip, 1080p, test venue). Recording ran 01:05–01:38 UTC with 10-minute auto-split: 3 full parts plus a 3-minute last part. Pod code 56ae700; orchestrator with warm-pod env. The convert skip was off.

**What happened** (from the watcher log, job rows and RunPod's pod list):
- **Part 1** went to a fresh pod A (`yegufqcw…`). It finished at 01:30 and **became the session's waiter**.
- **Part 2** had arrived at 01:26 while A was busy, so it went to a fresh pod B (the correct behaviour: a busy machine never delays a part). B finished at 01:35, found A already waiting, and **shut itself down** (one waiter per session).
- **Part 3** arrived at ~01:38 and was **taken by the waiting pod A** (`runner_id = warm-pod`), with no rental and no boot. It finished at 01:48.
- **Part 4** (the last, after Stop) arrived while A was busy, so it went to a fresh pod C and finished at 01:44. C then waited, found no further part, and **shut itself down after its 12-minute idle limit** (01:56).
- **All four parts landed on the one session link:** 30 reels, tagged p1–p4.
- **No machine was left running;** RunPod's pod list was empty at 01:56.
- **Stop → last reels:** 9m 39s (part 3, on the kept pod).

**Takeaway.** The mechanism works end to end. With parts every 10 minutes and ~12–17 minutes of work per part on the cheaper cards, a kept pod is usually still busy when the next part arrives. So it saves rentals on some parts, not every one (here 1 of 3 possible). Saving more would need holding a part briefly for a nearly-finished pod; that isn't built.

## 2026-09-28 — Fixed-scale ("absolute") rally score vs the shipped one, and picking a session's top 10 across 10-minute parts

**Why.** A session sent in parts (ADR-127/128) is ranked part by part, and the shipped score (`rank_segments`, ADR-063) scales each signal within the set it's given, so every part's best rally scores ~1. The share page can therefore only interleave parts by rank (part 1's #1, part 2's #1, …). The question: would a fixed-scale score, given once per rally and sortable across any set, pick at least as well?

**Setup.** `scripts/validate_absolute_ranking.py`. Same detector chain and IoU≥0.5 matching to `quality:1`/`quality:2` grades as `scripts/validate_ranking.py`, on the same four graded videos. The absolute score uses the same three signals on fixed units: duration (s), peak crossing rate (crossings/s in the busiest 3 s), and spike count above a **fixed** speed cut-off in court widths per second (pixel speed ÷ calibrated net width in pixels; 1.80 cw/s = pooled 90th percentile). Each is divided by a fixed reference (the median over all 120 candidates, not the grades) and averaged with equal weights. "Chance q1>q2" = probability a random `quality:1` rally outscores a random `quality:2` one (0.5 = coin flip). 90 graded rallies matched.

| Video | Shipped: chance q1>q2 | Absolute: chance q1>q2 |
|---|---|---|
| brickwall_30fps (12 q1 / 19 q2) | 0.66 | 0.66 |
| pb_draft_cup (7 / 12) | 0.60 | 0.56 |
| IMG_7744 (2 / 14) | 0.46 (q2 higher on mean) | 0.57 |
| brickwall-SEMI (12 / 12) | 0.56 | 0.53 |
| **Pooled across videos** | 0.61 | **0.66** |

**Top 10 when the video is split into 10-minute parts** (q1 / q2 / ungraded in the 10):

| Video | Parts | Today (interleave by rank) | Absolute (sort) |
|---|---|---|---|
| brickwall_30fps | 3 | 5 / 4 / 1 | **6** / 3 / 1 |
| pb_draft_cup | 1 | **5** / 5 / 0 | 3 / 7 / 0 |
| IMG_7744 | 3 | 1 / 6 / 3 | 1 / 6 / 3 |
| brickwall-SEMI | 2 | 4 / 5 / 1 | **5** / 4 / 1 |

**Conclusion.** The absolute score is **about as good as the shipped one, not clearly better or worse.** It is slightly better across videos (0.66 vs 0.61) and picked one more highlight-worthy rally on two of the three multi-part videos. It was worse on the single-part video, where today's method is just the shipped whole-video ranking (3 vs 5). Every difference is 1–2 rallies, inside the labelling noise floor (PIC-6: ~1/3 agreement on rally presence). Both scores agree with the grades only modestly (0.53–0.66). The case for the absolute score is therefore **simplicity**: score each rally once, sort any set (a session, a day), no end-of-session re-ranking. It is not a quality gain.

**Reproduction drift, found in passing.** `scripts/validate_ranking.py` re-run today no longer matches its 2026-08-24 entry: 90 matched (was 88), and IMG_7744's shipped score is now **q2-higher** (0.328 vs 0.341; was 0.405 vs 0.371), so "q1 higher on all four, no exceptions" no longer holds. Labels, cache and calibration for IMG_7744 are unchanged since 08-23, so the detector chain changed. The likeliest cause is `track_ball`'s re-confirmation change (3866f28, 2026-09-04), **not verified**. IMG_7744 has only 2 matched `quality:1` rallies, so the flip is within noise, but the ADR-063 wording overstates today's evidence.

**Caveats.** Four videos, 90 rallies, 33 `quality:1`. The part simulation cuts at fixed 10-minute marks from each video's start, ignoring rallies that cross a boundary. Court-width speed is a flat approximation (the net's pixel width, ignoring perspective across the court).

**Follow-up, same day: an operator-supplied 0–100 formula.** `35·(1 − e^(−length/12)) + 35·min(1, pace/1.0) + 30·hard/(hard+3)`. It was tested as written and "matched": pace capped at our 90th percentile (2.67) and the hard-shot half-point at our median (12). Its constants assume pace ≈ 0.6–1.2 and 0–10 hard shots. On our units, as written, **pace sat at its cap for 119/120 candidates** (so it adds the same 35 to everything) and the hard-shot term was ≥ 0.75 for 81/120. The scale constants in the matched version come from all candidates, never the grades.

| | Shipped | Absolute | Pasted | Pasted, matched |
|---|---|---|---|---|
| Pooled chance q1>q2 | 0.61 | 0.66 | 0.67 | 0.66 |
| q1 in top 10, 4 videos summed (of 33) | 15 | 15 | 16 | 18 |
| q1 in top 10, the 3 multi-part videos | 10 | 12 | 13 | 14 |

Per-video chance q1>q2 for pasted / matched: brickwall_30fps 0.67 / 0.65, pb_draft_cup 0.55 / 0.60, IMG_7744 0.75 / 0.57 (n=2 q1), brickwall-SEMI 0.59 / 0.59.

**Conclusion.** Every fixed-scale variant lands in the same place (pooled 0.66–0.67); the matched version picks 1–3 more highlight-worthy rallies into a top 10 than the others, still within noise. The written version doing as well with pace effectively switched off suggests **length and hard shots carry nearly all the signal these grades can detect**. The pasted shape's real advantages are practical: a bounded 0–100 scale, and diminishing returns so no single outlier dominates. It needs our own constants, not the ones as written.

## 2026-09-28 — The 0–100 rally score's constants, re-measured on PGC field-test footage

**Why.** The matched 0–100 formula (entry above: pace cap 2.67, hard-shot half-point 12, spike cut-off 1.80 court widths/s) took its constants from four older test videos. The product scores PGC's cameras.

**Setup.** `scripts/pgc_score_constants.py`. 13 PGC parts from 9/25–26 (3 each from court 1, Court 2, Court A and Court B, plus Court B 9/26 13:58), re-detected locally with the pod's own convert + `pod_infer.py` + k14 weights + each job's calibration, then `src/rallies.detect_candidates`. 180 candidate rallies (ungraded).

| | Test videos | PGC |
|---|---|---|
| Typical length (median s) | 8.82 | 7.77 |
| Typical pace (median crossings/s) | 1.67 | 1.33 |
| Pace cap (p90) | 2.67 | **2.00** |
| Hard shots, median, at the 1.80 cut-off | 12 | **12** |
| Own p90 speed (court widths/s) | 1.80 | 3.57 |

Per camera, the median hard shots at the same cut-off were court 1 **7**, Court B 10, Court A 14, Court 2 **16**. With the test constants, PGC scores ran from 26 to 93 (median 47, p90 74); 5/180 were at the pace cap.

**Conclusion.** The hard-shot half-point (12) holds exactly, and the length curve is unaffected. PGC's pace runs lower (p90 2.00 vs 2.67), so a 2.0 cap would spread PGC's pace scores across the full range; 2.67 still works, it just compresses them. The finding that matters: **the hard-shot count depends on the camera** (a 2× spread between cameras at one venue). Normalising by the net's pixel width doesn't make speed camera-independent across these angles; that is also why PGC's own p90 speed sits at 3.57 against 1.80. Scores therefore compare fairly **within one camera** (a session's top 10, which is what the share page needs), but not across cameras or venues ("best rally of the day" across courts) until speed is measured in real court units.

**Caveats.** No hand grades at PGC, so this checks the constants' scale, not ranking quality. One chunk per session; the part choice favoured busy parts (10 rally clips).

## 2026-09-28 — 9:16 ball-following crop over a whole session (Court B, 9/26 13:48, 3 parts)

**Why.** The vertical crop had only been tried on single hand-picked rallies. This is a first whole-session run, of everything the share page would show.

**Setup.** `scripts/follow_crop_session.py` on the session's 3 parts (re-detected locally: pod convert + `pod_infer.py` + k14, each job's calibration). It builds the page as it will be once ADR-133 is live: the top 10 rallies across all parts by the 0–100 score (±3 s), a whole-session full reel (those 10 joined, 160 s) and quick hits (5 peak moments, 30 s). The window follows the tracked ball (0.5 s smoothing, pan capped at 0.6 frame widths/s); the PGC logo is burnt in.

**Result.**
- The top 10 came from all three parts (part 1: 3, part 2: 4, part 3: 3); scores 60.9–75.9 out of 41 candidates.
- **Ball inside the window: 1,357 of 1,360 frames where it was tracked (99.8%).** The ball was tracked in only ~30% of frames (1,336 of 4,806); in between, the window glides between known positions.
- **From stills (not yet confirmed by playback): in this doubles game, one of the two near-side players is often outside the window**, usually the right-hand one. The far pair mostly stays in. That was expected: the window is ~1/3 of the frame's width, and this camera is side-on.

**Next.** Watch the 12 clips (reel-page `/demo/vertical`, prototype branch) before deciding. If near-side players are really cut out often, frame on the players (all four when they fit, the ball when they don't) instead of the ball alone. That needs player detection on the clip frames (a GPU model, only on the clips' few seconds).

## 2026-10-06 — Does skipping trios for speed trade acceptably against recall? No — it collapses detection almost immediately

**Why.** A prior Codex session tested something in this area locally; no record of its method or numbers survived anywhere searchable (not this file, not `DECISIONS.md`, not git history, not memory) — redone here from scratch with a clearly-specified method instead of guessing what that run did.

**Not the same thing as the already-answered 15fps question (2026-09-06, above).** That test re-encoded the source to 15fps by *dropping* every other frame, which also halves the real time-spacing TrackNet sees between the 3 frames in its sliding window — a distribution shift from what it was trained on. This test instead evaluates fewer window positions while keeping every *evaluated* trio's three frames genuinely consecutive at the source's native 1/30s spacing (the skipped trios' frames are never decoded at all, via `cap.grab()` instead of `cap.read()`, and get a `Visibility=0` placeholder row so `predictions.csv` stays one row per source frame). New script: `scripts/skip_frame_infer.py`, `--decimate N` keeps 1 trio in every N. `--decimate 1` is a from-scratch reimplementation of `pod_infer.py`'s inference (same model, same `prep3`, same blob-confidence picking), written sequentially rather than with its double-buffered producer/consumer thread, specifically so decimate=1/2/3 are timed by the identical script and are a fair relative comparison with each other (the decimate=1 absolute fps is not meant to match `pod_infer.py`'s own pipelined ~58fps benchmark).

**Setup.** `IMG_7893_390-690s.mp4` (the same clip as the 15fps test: 1920×1080, 300s, 13 labelled rallies), k14 weights, local RTX 2000 Ada (`/mnt/fast_scratch/tf215_env/`, TF 2.15.1). Same calibration, shipped constants (`gap_sec=3.0`, `min_crossings=6`, `margin_px=160`), IoU≥0.5. `decimate=1`'s output was byte-for-byte equivalent to the already-cached official `predictions.csv` (identical found/matched/precision/recall) — confirms the reimplementation is correct, not a different detector by accident.

| Run | Wall speed | Raw crossings | Candidates found | Matched | Precision | Recall |
|---|---|---|---|---|---|---|
| decimate=1 (baseline) | 36 fps | 122 | 8 | 6 | 0.75 | 0.46 |
| decimate=2 (skip half) | 67 fps (+86%) | 81 (−34%) | **1** | **0** | **0.00** | **0.00** |
| decimate=3 (skip 2/3) | 96 fps (+167%) | 68 (−44%) | 1 | 1 | 1.00 | **0.08** |

**Conclusion: worse than the 15fps result, not a gentle tradeoff curve.** 15fps (dropping every other frame) held recall at 0.23 at the shipped threshold; decimate=2 (skipping every other *trio*, while keeping natural frame spacing) collapses recall to 0.00 outright. Same underlying mechanism as the 15fps finding — a rally's crossings fragment across a gap wider than `gap_sec=3.0` and the fragments fall under `min_crossings=6` individually — but sharper here: decimate doesn't thin crossings evenly across every rally, it creates real temporal blind spots, so nearly all 13 rallies in the clip collapse into a single surviving candidate rather than degrading one by one. The raw-crossing count alone (81 of 122, −34%) understates this badly — it looks like a mild loss until you look at what actually survives clustering.

**Speed gain is real (+86% to +167%) but there is no usable middle ground at ratios that would matter.** Not worth re-deriving `min_crossings` downward to compensate, for the same reason the 15fps sweep already found: every lower threshold tried there traded precision away far faster than it recovered recall, and that was at a *milder* information loss than this.

**Not tried, and a genuinely different idea if revisited:** skipping adaptively (e.g. only during stretches already flagged as likely dead-time, PIC-31's stillness signal) rather than on a fixed period — a fixed-period skip has no way to avoid skipping exactly the frames a real crossing happens on, which is the whole failure mode above.

## 2026-10-06 — Where does inference time actually go: local workstation vs a real RunPod pod, on real PGC footage

**Why.** 2026-08-26's CPU-vs-GPU split (`scripts/profile_pod_infer.py`, ADR-043) is almost two months old, measured on a short synthetic clip, and the operator asked directly which optimization (TensorRT, which speeds up GPU inference, vs NVIDIA DALI, which moves CPU preprocessing onto the GPU) is actually worth pursuing. The two target different stages, so the answer depends on which stage actually dominates -- re-measured fresh on real footage instead of trusting a two-month-old number.

**Setup.** Real PGC field-test footage (`recordingSessionId 0ede58e6`, "PGC - Court B", 2026-09-26), not synthetic. Local run: all 7 real 10-minute auto-split parts concatenated into one continuous file (`ffmpeg -c copy`, frame-count-verified clean: 107,806 of ~107,865 expected frames, well inside normal variance, not the catastrophic-truncation pattern real corruption shows) -- a genuine ~60-minute session, run on the local RTX 2000 Ada (`/mnt/fast_scratch/tf215_env/`). Pod run: a real, single 10-minute part (`session-000.mkv`, as production actually sends it -- one part per completed recording chunk, not a continuous hour), on an actual RunPod pod pinned to the identical GPU type as local (`NVIDIA RTX 2000 Ada Generation`, `DEFAULT_GPU_TYPES`) via `cloud_pipeline/runpod_pod.py`'s existing create/ssh/scp/terminate helpers -- same mechanism as ADR-043, not new pod-lifecycle code. Pod was confirmed terminated after (`runpodctl pod list` empty) regardless of the run's outcome, including after a failed first attempt (a `tar --no-same-owner` fix was needed: the local tarball's uid/gid couldn't be applied as root on the pod).

| | Local (60 min, RTX 2000 Ada) | Real pod (10 min, same GPU type) |
|---|---|---|
| decode | 177.9s (6.3%) | 20.0s (3.6%) |
| **preprocess (CPU resize)** | 1224.5s (**43.5%**) | 311.6s (**55.8%**) |
| **GPU infer** | 1385.7s (**49.2%**) | 223.7s (**40.1%**) |
| postprocess | 28.9s (1.0%) | 2.6s (0.5%) |
| overall | 2817.9s total, 38.3fps | 558.4s total, 32.2fps |

**Conclusion: the 2026-08-26 finding holds on fresh real footage, and the local number is a different, machine-specific story, not a correction to it.** On the real pod, CPU preprocessing is still clearly the larger share (55.8% vs 40.1%) -- same GPU card, same weights, same code; RunPod's weaker virtualized CPU cores are still where the extra cost is going. Locally, the balance flips (GPU 49.2% vs preprocess 43.5%), because this workstation's CPU is strong enough to roughly keep pace with its own GPU. **Production runs on RunPod, not locally** -- so for the question that actually matters (what to optimize in the real pipeline), **NVIDIA DALI (GPU-side preprocessing) targets the bigger piece on the hardware that matters; TensorRT would help the smaller 40.1% share but isn't where the real cost is.**

**Not yet done:** actually trying DALI or TensorRT and re-measuring -- this entry only re-confirms where the time goes, not that either fix delivers the hoped-for win in practice.

## 2026-10-06 — Tried NVIDIA DALI: inconclusive, not the closed result this entry originally claimed

**Why.** The entry above identified CPU preprocessing (`cv2.resize`) as the larger cost on real RunPod hardware, and DALI exists specifically to move that step onto the GPU. Installed it locally first (`nvidia-dali-cuda120`, matches this machine's pip-bundled CUDA 12.2) to check correctness and speed before touching a paid pod.

**Correctness, round 1: a real mismatch, found and fixed.** Comparing DALI's GPU decode+resize against the exact frames `cv2`'s pipeline produces (`IMG_7893_390-690s.mp4`, same 3 frames both ways): mean pixel diff 4.67, max 88, 22.8% of pixels off by more than 5. Isolated whether this was the decode or the resize by comparing full-resolution (no resize) output alone: mean diff only 1.60 -- normal hardware-vs-software decoder rounding, not the problem. Swept DALI's resize parameters: `antialias=True` (DALI's default) was the culprit -- `cv2.resize`'s default `INTER_LINEAR` doesn't apply an antialiasing filter on downscale, DALI's does. With `interp_type=LINEAR, antialias=False`, the diff dropped to 1.64 -- back down to decode-noise levels.

**Correctness, round 2: fixing the pixel mismatch did not fix detection.** Ran full inference with DALI's corrected decode+resize replacing only that step (same model, same weights, same postprocessing) on the same labelled clip, same IoU>=0.5 scoring every other experiment in this project uses:

| Run | Found | Matched | Precision | Recall | Raw crossings |
|---|---|---|---|---|---|
| cv2 baseline (official) | 8 | 6 | 0.75 | 0.46 | 122 |
| DALI (corrected interp) | 5 | 2 | 0.40 | 0.15 | 90 (-26%) |

A pixel diff of 1.64 (comparable to harmless decode noise) still produced a real recall collapse. Three specific hypotheses for why, each actually tested rather than left as a guess:

1. **Frame-alignment drift in DALI's video reader, growing over the video.** Re-checked pixel diff at 15 points spread across the full 3000 trios (every 200th), not just the first one. Diff stayed flat at 1.64-1.70 the entire way through, trio 0 to trio 2800 -- **ruled out**, no drift anywhere.
2. **A bug in this test's own warm-up handling** (the original run consumed one real trio from the pipe to warm up `tf.function`, then built a *second* DALI pipeline object to reset back to frame 0 -- an untested assumption that two pipeline objects hand off cleanly in one process). Rewrote to warm up with a dummy zero-tensor instead, using exactly one pipe object for the whole run. Identical results (found=5, matched=2, recall=0.15) -- **ruled out**, not the cause.
3. **Compared predicted ball coordinates directly, not just aggregate scores.** When both pipelines detect *something* in the same frame, coordinates agree almost exactly (median |dx|=0.0px, median |dy|=0.0px over 1,068 frames where both fire). But DALI produces **57% more raw detections overall** (2,191 vs cv2's 1,398 across the same 9,000 frames) -- it isn't missing the ball more often, it's calling "ball" on something else far more often, which is what's degrading precision and, through `min_crossings`/`gap_sec` clustering, recall.

**Originally claimed root-caused to NVDEC hardware decode, not resize -- retracted below, don't trust it.** A hybrid pipeline (DALI decodes, `cv2.resize` does the resize instead of DALI's resize operator) gave scores matching the full DALI decode+resize run, which at the time looked like it isolated NVDEC as the cause. That comparison is undermined by what was found next.

**Retraction, same day, before this entry was ever merged to `main`.** Pursuing the operator's follow-up question (bypass NVDEC entirely: CPU-decode via `cv2`, hand frames to DALI only for the GPU resize, via `ExternalSource`) led to checking something that should have been checked from the very first DALI script and wasn't: **none of this entry's test scripts (`dali_prep_test.py`, `dali_decode_only_test.py`, `dali_cpu_decode_gpu_resize.py`) ever applied the court-wedge mask** (`court_mask()`/`src/calib.py`'s gating) that `pod_infer.py` and the already-proven-correct `scripts/skip_frame_infer.py` both apply before inference. Confirmed the mask is load-bearing, not cosmetic: a from-scratch reproduction of the `cv2`-only baseline, run fresh, matches the official cache exactly (1,398 detections, found=8, matched=6, precision=0.75, recall=0.46, raw_crossings=122 -- byte-for-byte) **only** when masking and the model's 512x288-to-source-resolution coordinate rescaling are both present; two quick ad-hoc diagnostic scripts written in the same session, missing the coordinate rescaling specifically, independently produced the same badly-inflated detection pattern (~2,145) as every DALI run in this entry, with zero DALI or NVDEC involved at all.

That means every "bad" number in this entry -- the recall collapse, the 57% more raw detections, the NVDEC-vs-resize isolation -- was generated by scripts missing a step independently proven necessary, and **none of it was re-tested with that step correctly in place before the investigation was stopped.** The operator called it here: DALI/NVDEC was already a deep, multi-session rabbit hole for what started as a much narrower question (cut RunPod compute cost), and pushing further to actually settle this cleanly wasn't worth it relative to that original goal.

**Honest status: open, not closed, not confirmed either direction.** Not "DALI doesn't work" (the original claim here). Not "DALI does work" either -- that was never cleanly shown. The antialiasing fix (round 1 above) is still believed solid, since it was checked by direct pixel comparison, not through the full detection pipeline. Everything downstream of that (round 2 onward, the NVDEC isolation, the 19.7fps-vs-36fps speed comparison) ran through the same unmasked scripts and should be treated as unreliable, not as evidence against DALI. If this gets revisited, start from `scripts/skip_frame_infer.py`'s proven-correct recipe (masking, coordinate rescaling, warmup, all intact) and change only the resize sub-step to use DALI -- not a fresh rewrite, which is exactly how the missing mask went unnoticed for an entire investigation.

## 2026-10-06 — Tried TensorRT: blocked by tooling, never got to measure anything

**Why.** DALI (above) closed negative on the preprocessing side; TensorRT targets the other stage (GPU inference itself, the smaller share on real pod hardware but still real). Three real blockers hit in sequence, each diagnosed and either fixed or confirmed unfixable within reasonable effort -- recorded because the second one (a kernel-level fix) is reusable elsewhere, and because "we tried and it didn't work" is a different, more useful record than silence when the actual result is "never got far enough to measure."

**Blocker 1 (hard, confirmed dead end): TF-TRT itself doesn't work with this TensorFlow build.** `trt.TrtGraphConverterV2(...)` raised `RuntimeError: Tensorflow has not been built with TensorRT support` -- a compile-time property of the standard pip `tensorflow[and-cuda]` wheel, not fixable by installing the `tensorrt` Python package alongside it (which imports fine on its own). The usual fix is NVIDIA's own prebuilt TF containers, which have it compiled in -- not available here, since Docker Desktop on this workstation already can't do GPU passthrough at all (documented 2026-08-16). Worked around by going around TF-TRT entirely: export to ONNX (`tf2onnx`, succeeded cleanly from the SavedModel), then build a TensorRT engine directly from the ONNX file via TensorRT's own Python API, bypassing TF for the inference step altogether.

**A real environment mistake, caught and fixed immediately.** Installing `tf2onnx` in the shared `tf215_env` (used for every local test all day) pulled in numpy 2.4.6/protobuf 7.36.2/ml-dtypes 0.6.0, silently breaking TF 2.15.1 (`np.complex_` was removed in NumPy 2.0). Caught by testing model-load immediately after, before anything downstream trusted the environment. Fixed by pinning the three packages back to what TF 2.15.1 needs, verified restored. Redone correctly: ONNX export happens in its own separate, throwaway venv (`/mnt/fast_scratch/onnx_export_env/`) that never touches the shared environment again.

**Blocker 2 (fixed): a kernel-level executable-stack restriction, not a TensorRT bug.** `tensorrt.Builder()` failed with `Unable to load library: libnvinfer_builder_resource.so.8.6.1: cannot enable executable stack as shared object requires: Invalid argument`. Confirmed not a Claude Code sandboxing issue (identical failure with the sandbox explicitly disabled) -- a genuine kernel-level refusal, because that one library's ELF `PT_GNU_STACK` header requests `RWE` (every other TensorRT 8.6.1 library requests plain `RW`, checked via `readelf -lW` across all of them). The standard fix is `execstack -c <file>`; neither it nor `patchelf` is installed, and installing packages needs interactive sudo that isn't available here. Patched the one program-header flag by hand instead (clearing the `PF_X` bit in that library's `PT_GNU_STACK` header, a ~40-line Python/`struct` script, not committed -- a one-time local-environment fix, not project code) -- backed up the original first, verified the flag flipped (`RWE` -> `RW`), and confirmed the builder then initializes cleanly. **Worth remembering generally: if any future RunPod pod or other Linux host hits the identical "cannot enable executable stack" error from a TensorRT library, this is why, and the fix is a 20-line, no-sudo-needed binary patch, not a reason to give up on TensorRT there.**

**Blocker 3 (confirmed dead end, not pursued further): TensorRT 8.6.1's ONNX parser rejects this model's upsample layer.** `parser.parse()` failed: `In node 53 (importResize): UNSUPPORTED_NODE: ... This version of TensorRT only support round_prefer_floor nearest mode in tf_half_pixel_for_nn!` -- k14's decoder upsampling exports to an ONNX `Resize` op whose specific `transformationMode`/`nearest_mode` combination (from how `tf2onnx` encodes TF's own resize op) this parser version explicitly doesn't support. Confirmed not an opset artifact: re-exported at opsets 11, 15, and 17, identical failure every time, so the fix isn't "pick a different opset." Tried a newer TensorRT (the `tensorrt==10.0.1` meta-package, which actually installs TensorRT 11.3 libs under `tensorrt-cu12`) on the chance a newer parser handles this correctly -- but that install is itself broken: the real compiled bindings package (`tensorrt_cu12_bindings`) never actually lands on disk despite pip reporting success (the wheel it "builds" is 23KB, far too small to contain a compiled extension). Reverted cleanly to the working 8.6.1 install rather than chase a packaging bug on NVIDIA's side.

**Conclusion: never reached the point of measuring speed or accuracy at all.** Unlike DALI, this isn't "tried it, didn't deliver" -- it's three real tooling walls in a row (compile-time TF-TRT absence, a kernel exec-stack restriction, an ONNX-parser limitation specific to this model's upsample op), two diagnosed and worked around, one confirmed closed. The remaining path (editing the ONNX graph directly to force `nearest_mode=round_prefer_floor` on that one node, e.g. via `onnx-graphsurgeon`) changes the model's own math, not just a preprocessing step -- a higher-risk category of change than anything tried today, needing the same correctness validation as DALI got before it's credible, and not attempted here. Local environment confirmed fully restored and working (TF 2.15.1 + k14 model load verified) before stopping.

## 2026-10-07 — Does raising final-clip encode quality actually look better? Marginal, not worth it

**Why.** The operator was considering raising camera recording resolution for sharper-looking final reels. Checked the real pipeline first rather than assuming: `desktop/electron/capture.js` records via `-c copy` (no transcoding), and `desktop/electron/bandwidth.js` confirms venue upstream is bimodal (~3.5 Mbps slow mode vs ~30 Mbps fast mode) against a camera stream already budgeted at 3 Mbps (measured 1.57-2.84 Mbps on real recordings). With no compression step anywhere between camera and R2 upload, a resolution bump would flow straight into upload time -- real risk of falling behind in real time on the slow end, undermining the rolling-10-minute-chunk delivery design. Found a cheaper, zero-upload-cost lever instead: `src/render.py`'s `clip_command()` (the final cut-and-encode step, runs cloud-side on RunPod *after* upload) uses `-preset veryfast` with no `-crf` flag at all, silently defaulting to x264's CRF 23 -- tuned for encode speed, not output quality. Operator confirmed the motivation was purely visual quality, not detection accuracy (resolution was already found not to matter for recall -- see frame-rate-requirement findings, 720p ~= 1080p).

**Setup.** Cut the same real ~11-second segment (matching the 771-clip average rally-clip duration of 10.8s) from two different real PGC field-test source files (`cache/pgc_fieldtest/3e1caf84...mp4` and `.../7ace7db9...mp4`, both real 1920x1080 h264, ~5.1-5.6 Mbps sources, captured 2026-09-26/28), each two ways: current production settings (`-c:v libx264 -preset veryfast`, no `-crf`) vs. a proposed change (`-preset medium -crf 18`). Served both pairs over Tailscale for the operator to watch on a real phone -- judged from actual playback, not file size or a still frame, per this project's standing rule on verifying visual-quality claims.

| | Current (crf23 default, veryfast) | Proposed (crf18, medium) |
|---|---|---|
| Clip 1 size / bitrate | 1.92 MB / 1.40 Mbps | 4.47 MB / 3.25 Mbps |
| Clip 2 size / bitrate | 2.36 MB / 1.72 Mbps | 5.11 MB / 3.72 Mbps |
| Encode time (clip 1) | 1.29s | 3.52s |

**Conclusion: a real difference exists on paper (bitrate roughly 2.3x higher) but read as marginal on actual phone playback across both test pairs.** Operator's verdict after watching both pairs on a real device: "difference is marginal." More than doubling output size and encode time for a marginal visual gain isn't worth it. **Not changing `render.py`'s encode settings, and not pursuing the original resolution-increase idea either** -- between no detection-accuracy case (already established) and no clearly-visible quality win from the cheaper encode-quality lever (this entry), neither route to "better-looking clips" earns its cost right now.

## 2026-10-11 — Can a ball trace / top-down court map be drawn from one behind-baseline camera? Partly; not worth shipping as a feature

**Why.** PIC-193 (Court Moments) proposed ball overlays and a calibrated top-down trajectory as its first, "independently shippable" step. Tried it on `brickwall_30fps` (pilot set of 9 labelled rallies; deep-dived on r24, 12:43–12:51) before building anything on top of it. Not a scored run: no IoU or precision/recall number; checked by playback and by label-free physical checks.

**Setup.** `scripts/ball_trail_overlay.py` (trail on the video frame), `scripts/ball_court_map.py` (floor projection through the calibration homography), `scripts/ball_court_map_3d.py` (camera pose recovered from the homography alone, then a ballistic arc per flight segment under known gravity; constraints: above the floor, inside a plausible volume; a weak "balls are usually hit low" prior at 8 px/ft; net contact as an event).

**Findings.**
- **Naive floor projection is wrong for airborne balls.** Only 34% of gated detections land on the court, 61% within 6 ft; median projected depth 45 ft on a 44 ft court.
- **Camera pose is recoverable from the calibration** (f≈673 px, camera ≈(9.8, −11.1, 8.4) ft, principal point assumed at image centre, no distortion). Independent check: the net-tape points, not used in the solve, reconstruct at x=−1.1/21.1 ft and z=3.03 ft (net posts are 36 in). The orthogonality-based focal estimate (1164 px) put the posts 9 ft up and was rejected.
- **A non-orthonormal rotation silently broke the arc fit** (~7 px of error on noise-free synthetic data) until snapped to a true rotation by SVD.
- **Arcs fit long flights (0.6–1.2 s, 17–33 detections) well; short arcs are ambiguous** — the image can't tell depth, and pixel error stays small while 3D is wrong. 5–6 of 10–11 arcs pass the physical checks on r24.
- **Far-end depth is near-degenerate from this camera.** A ball 6 ft up at the net (image row 243) and one 3 ft up at the far baseline (row 260) are ~17 px apart; half of all detections sit in rows 240–300. Without the height prior only 2.5% of fitted positions were beyond 33 ft; at 8 px/ft it is ~22%, but that is an assumption, not a measurement.
- **Occlusion produces confident wrong geometry.** At 12:46.5 the white player covers the ball near the kitchen and the fit bridged the gap as a "net crossing" at 1.0 ft. Fixed symptomatically (a crossing below 2 ft is not accepted as contact); the real fix needs player boxes (PIC-197).
- **Net contact at ~12:48.6–12:48.7 on r24** is found by an "arc ends at the net near net height" rule. 1 of 3 candidates was right before tightening, 1 of 1 after. Tuned on one rally; not validated on the other eight.
- **Forcing arcs over the net backfired**: it bent real net hits upward. Net clearance is now an event, not a constraint.

**Conclusion.** A trustworthy top-down ball path is feasible only for long, unoccluded flights; far end and net contacts are the least reliable, and those are exactly the interesting moments. Ball traces are not a deliverable (operator decision, 2026-10-11). The scripts stay as internal diagnostics. Ball-derived *signals* (bounces, net contact, speed) are still candidates if a highlight type needs them. Tickets: PIC-195/204/205/206 parked; PIC-196 (fast exchange, ball-only) is the next step.

## 2026-10-12 — Do ball-only tempo features (pace, kitchen, escalation, finish) separate highlight-worthy rallies from ordinary ones? No clear signal beyond the shipped score

**Why.** PIC-207/208 under PIC-196 (mechanic M1 of the 2026-10-12 detection-mechanics concept plan): before building "fast exchange" / "kitchen battle" detection from ball data alone, check whether simple ball-only features track the human `quality` grades at all. `scripts/ball_tempo_features.py`; table in `cache/ball_tempo_features.csv` (not committed).

**Setup.** Four graded dev videos (`brickwall_30fps`, `pb_draft_cup`, `IMG_7744`, `brickwall-SEMI`); IMG_7743 (the locked eval set) not read. Detection and IoU >= 0.5 matching reused from `scripts/validate_absolute_ranking.py`; speeds in court widths/s; fast-ball cut-off 1.80 (pooled p90). **90 graded rallies matched: quality:1 = 33, quality:2 = 57** (per video q1/q2: brickwall_30fps 12/19, brickwall-SEMI 12/12, pb_draft_cup 7/12, IMG_7744 2/14). Statistic: chance a random quality:1 rally exceeds a random quality:2 one (0.5 = coin flip). **Bar fixed before looking:** pooled >= 0.65 (or <= 0.35) and the same side of 0.5 in at least 3 of 4 videos; redundant if |rank corr with the shipped score| > 0.8.

**Results (pooled chance q1>q2; 95% interval is about +/- 0.12 for every row).**

| Feature | Pooled | Note |
|---|---|---|
| shipped absolute score (ADR-133) | 0.650 | sits exactly on the bar |
| duration | 0.651 | rank corr +0.86 with shipped score: redundant |
| longest exchange | 0.644 | rank corr +0.85: redundant |
| near-net share, band 0.10 | 0.654 | passes the bar, but bands 0.05 / 0.20 give 0.636 / 0.631: band-fragile |
| kitchen score (near-net x low speed) | 0.621 | below bar |
| escalation (peak / mean crossing rate) | 0.544 | no signal |
| pace share (share of readings above cut-off) | 0.505 | coin flip |
| finish speed (last 1 s) | 0.506 | coin flip |
| speed median / p90 / spread | 0.60 / 0.47 / 0.44 | per-video signs disagree |
| visibility fraction | 0.58 | no signal |

**What this does and does not say.**
- **No new feature clearly beats the shipped score**, and none can be separated from another: all the plausible ones sit within one confidence interval of each other. The honest reading is "no measurable gain on the grades with this much data", not "these features are useless".
- **The bar is strict.** The shipped score itself lands exactly on it (0.650), so failing the bar is not the same as being worse than what is deployed. ADR-063's check ("quality:1 scores higher on all four videos") used means, a looser test.
- **IMG_7744 has only 2 quality:1 rallies**; its per-video numbers (e.g. speed spread 0.93, speed median 0.11) are noise.
- **Wrong target for categories.** `quality:1` pools several different kinds of highlight (long rally, sustained kitchen tension, skill display, clean finish; `LABELING.md`). A feature that picks out *fast exchanges* or *kitchen battles* specifically can legitimately fail to predict the pooled grade while still being a good detector of its type. This experiment cannot validate or refute a category; that needs rallies labelled by type (PIC-203 definitions, PIC-219 label-and-detect, PIC-209 playback review).

**Conclusion.** Against the PIC-196 gate as written ("a feature that demonstrably tracks human grades is kept; otherwise record 'no signal' and stop ball-only work"): **no feature demonstrably beats the shipped score**. Whether to stop ball-only work, or to test it against category labels instead of the pooled grade, is the operator's decision (not made here). One analysis over four videos from three venues is not a go/no-go; a second session is still required.

**Next, if ball-only work continues.** Label a small set of rallies by type on the pilot set (PIC-203/219), then test whether pace share / kitchen score / escalation separate *those* types, judged on playback (PIC-209).

## 2026-10-12 (later) — Blind playback check of "fast exchange", and what it exposed: reflections and tosses scored as top rallies (PIC-226)

**Why.** Follow-up to the entry above (ball-only features vs the grades). The grade is the wrong target for a *type* of highlight, so the operator watched 18 silent clips cut by pace share and judged each "fast exchange / not fast". Scripts: `scripts/make_blind_check.py` (4 graded dev videos, 10 clips) and `scripts/make_blind_check_field.py` (PGC field test 9/25-26, 8 clips); answer key in `cache/` (not committed). Clips contain third-party venue footage and are not committed.

**Definition agreed (operator, PIC-203).** A *fast exchange* is a burst **inside** a rally of 3 or more quick hard hits in a row (not 1 or 2); "fast" = ball speed. A single fast ball is a *hard shot*. The first check measured the share of the **whole rally** with fast readings, the wrong shape for a burst.

**Results.**
- The operator called 2 of 18 clips fast (B, C). High-pace group 1 of 9, low-pace group 1 of 9: no separation. The four highest-pace clips (O, M, J, Q) were all "not fast".
- **O and M were not rallies at all** (failed serves). O: most marked points were light reflections. M: a player tossed the ball across the net. Rescored on the 16 real rallies: high 1 of 7, low 1 of 9. A burst-shaped measure (most hard shots in any 3 s) puts B first of 16 (tied with I) and C near the middle; two examples, exploratory, not a result.
- **The shipped scorer ranked O 87/100, 1st of 17 in its session and 6th of 187 field-test "rallies".** M 57/100, 7th of 13.

**Why (all checked in code/data).**
- `track_ball` rejects only jumps > 150 px; no trajectory check (PIC-3 open). TrackNet confidence is passed but unused and does **not** separate ball from reflection (median 0.58 on a real rally, 0.58 on O, 0.64 on M).
- One detection per frame, so two balls are never marked at once, but the single pick can hop between objects.
- Speed / hard shots use **every** in-court detection, not the tracked ball: O has 69 hard readings raw vs 9 tracked-only; median over 187 field rallies 12 vs 3.
- On a real rally (Q) TrackNet detects the ball on ~20% of frames, 14% survive tracking; the court gate is not the cause (in-court share = detected share).
- The detector is the production one: `src/rallies.detect_candidates` unchanged since 9/23, weights `weights_k14_epoch19`; harness and production give identical segments on both sessions.

**Tracked-only speed vs the grades** (`scripts/validate_tracked_speed.py`, rule fixed before running; 90 graded rallies, four dev videos, IMG_7743 not read):

| Variant | Pooled chance q1>q2 | q1 mean higher on |
|---|---|---|
| raw (as shipped) | 0.649 | 2 of 4 videos |
| tracked-only, half-point 12 | 0.660 | 3 of 4 |
| tracked-only, half-point 6 (re-scaled) | 0.660 | 3 of 4 |

By the pre-registered rule (pooled not >0.03 worse **and** q1 higher on all 4) both tracked variants are "not acceptable" on criterion (b). **That rule was set too high: the shipped raw score itself meets only 2 of 4**, so it cannot be what decides. The fair reading: tracked-only is no worse and slightly better (0.660 vs 0.649, far inside noise at n=90), and partially fixes the symptom (O 87 -> 74, rank 1 -> 3 of 17). It is not a demonstrated improvement, and it does not remove O from the top three.

**Conclusion.** Not shipped. Tracked-only speed is a low-risk, partial mitigation worth keeping on the list, but the failed-serve problem has three causes (reflections, tosses, low yield) and none is fixed by it alone. The earlier pace-share "no signal" used raw speeds and is unreliable; fast exchange is unresolved, not refuted. Needs: a second session, an ADR before any change to ADR-133's score, and contact information (players PIC-197 or audio PIC-225) for hit-vs-toss.

**Next.** (1) Redo the fast-exchange check on tracked-only speeds; (2) decide whether to add a trajectory-smoothness constraint (PIC-3) and a minimum-segment filter (`track_ball`'s existing `min_seg_frames`/`min_seg_span`, off by default) and test them against O and M and the graded videos.

## 2026-10-12 (later still) — Does masking fixed "scenery" squares fix false rallies? It removes the sunlight rally but also destroys real ones: FAIL

**Why.** PIC-226. Clip O (a failed serve) was a "rally" built from sunlit spots the detector kept marking; the operator verified from close-ups that every one of the six busiest spots is sunlight or a bright dot, none the ball. A per-video scenery mask was the natural fix. `scripts/validate_scenery_mask.py`, offline only, nothing in the pipeline changes.

**Mask.** Per video, from its own detections only (never the grades): 12x12 px squares; a square is scenery if it holds >= 20x the median count of touched squares; variant `ring1` also masks the 8 neighbours. Masked detections are dropped before tracking, crossing counting and speed. IMG_7743 not read.

**Pass rule, written before running (all four required):** (a) zero of the hand-graded rallies lost; (b) clip O no longer detected as a rally; (c) the six field clips the operator watched and called real (K, L, N, P, Q, R) all still detected; (d) pooled chance quality:1 outscores quality:2 not more than 0.03 below the unmasked run.

| | plain | ring1 |
|---|---|---|
| (a) graded rallies matched 90 -> | **74 (17 lost)** | **58 (34 lost)** |
| (b) O removed | yes | yes |
| (c) 6 real field clips kept | yes | yes |
| (d) pooled chance q1>q2 0.650 -> | 0.603 | 0.606 |
| field test, all detected rallies 187 -> | 167 | 167 |
| **Verdict** | **FAIL** | **FAIL** |

**What it did.** It does what it was built for (O disappears, the six real field clips survive) and it is **destructive on the graded set**: nearly all losses are in `brickwall_30fps`, where 53 squares (34% of all detections, a strip at the net) are "scenery" and masking removes 34% (plain) / 48% (ring1) of that video's in-court detections. `pb_draft_cup` also loses candidates (22 -> 15 segments). `IMG_7744` is untouched.

**Why, honestly: not established.** Two readings fit and the data here cannot choose: (1) the strip is the net itself, and real rallies in that video were being counted partly *because of* detections on it; (2) real ball detections cross the same net squares often enough to trip the 20x rule. Either way the crossing line is exactly where a per-video square count cannot tell scenery from ball. Close-ups at three times (stills) cannot show a ball that passes through occasionally.

**Conclusion.** A global per-video detection mask is **not safe** and is not to be built as specified. The failed-serve problem is real; this fix is the wrong shape. The rally-level alternative (flag a rally when one tiny square holds a large share of *its own* tracked points) flagged 0 of 89 graded real rallies and 0 of 31 unlabelled dev detections, and O at 48% (6 of 187 field rallies); it does not alter tracking. That is the next thing to verify, by watching the other 5 flagged field rallies, before any threshold is trusted (30% was chosen after seeing O).

## 2026-10-12 (last) — Two alternatives to the failed mask: high-confidence-only and a trajectory check. Neither works

**Why.** PIC-226. After the scenery mask failed, the operator asked what happens if we trust only high-confidence detections and add trajectory estimation. `scripts/validate_conf_and_trajectory.py`; same pass rule as the mask test, fixed before running: (a) zero graded rallies lost, (b) clip O gone, (c) the six real field clips kept, (d) pooled chance q1>q2 not >0.03 below unfiltered. IMG_7743 not read.

| Variant | Graded rallies (90) | O | Real field clips kept | Pooled chance | Verdict |
|---|---|---|---|---|---|
| confidence >= 0.60 | **25 lost** | gone | **1 of 6** | 0.650 -> 0.601 | FAIL |
| confidence >= 0.65 | **48 lost** | gone | **1 of 6** | 0.650 -> 0.462 | FAIL |
| trajectory check (no jump-away-and-back-to-the-same-spot within 6 px / 1 s) | 0 lost | **still there** | 6 of 6 | 0.650 -> 0.657 | FAIL (b) |

**Confidence.** There is a weak separation across a whole session: at >= 0.60, 30% of the sunlight detections survive vs 56-61% of the other detections, but the **real ball's confidence is low too** (only 56% of a real rally session's detections reach 0.60, 34% reach 0.65). Any cut-off that removes the sunlight removes most real detections and most real rallies. (This corrects an earlier statement that confidence "does not separate": it separates slightly, uselessly.)

**Trajectory.** Harmless (0 graded lost, 6/6 real field clips kept, score marginally up) but **does not touch O**. Post-hoc sensitivity, labelled as such: tolerance 6 / 12 / 18 / 24 px; O is still there at every setting and a graded rally is lost from 18 px up. So O's crossings are not the simple "A, B, A" return this check assumes (the hops in O are spaced 5-29 frames apart and may not return within 1 s).

**Conclusion.** Neither is the answer. A trajectory estimator in the sense PIC-3 intends (fit a ballistic arc and reject points off it) is not what was tested here and remains untried; the ball-trace experiment (2026-10-11) found arcs fit only long, clean flights. Next candidate: the rally-level flag (one tiny square holding a large share of a rally's own tracked points), verified by watching the 5 other flagged field rallies.

## 2026-10-12 (final) — Blind playback of the rally-level "one tiny spot" flag: catches 4 of 5, wrongly flags 1 real rally, misses a false alarm

**Why.** PIC-226. After the mask, confidence cut-off and simple trajectory check all failed, the rally-level flag (>= 30% of a rally's tracked points in one 12x12 px square; threshold chosen after seeing O at 48%) was the remaining low-risk idea. `scripts/make_flag_check.py`: the 5 other flagged field rallies plus 3 unflagged controls of similar length from the same sessions, shuffled, silent; the operator answered real rally / not a rally per clip. Key `cache/flag_check_key.csv` (not committed).

| Group | n | Judged NOT a rally | Judged real |
|---|---|---|---|
| Flagged (30-39%) | 5 | **4** (shares 30, 32, 32, 39%) | **1** (31%, 18.8 s) |
| Controls (5-10%) | 3 | **1** (10%, 9.5 s) | 2 |
| Plus O (48%, failed serve), known | 1 | 1 | 0 |

**Reading.**
- The flag is right 5 of 6 times counting O, but **wrongly catches one real rally**, at 31%, one point above the line. The false alarms and the real rally overlap in the 30-32% zone, so no clean threshold exists.
- It **misses a false alarm** (control V, 10%): false alarms are not only the sunlight kind, and one of three unflagged "rallies" was not a rally. n = 3 cannot give a rate, but it does say the unflagged pool is not clean.
- One flagged clip was **1.9 s long** (6+ crossings in under 2 s, over 3 crossings/s), a cue the flag did not need: real graded rallies' fastest 3 s windows are around 2-3 crossings/s. Not tested.

**Conclusion.** Not enough to build on. As an automatic drop it would cost a real rally for every ~4 false alarms removed; as a "review this" marker it is reasonable. The bigger finding is that **we do not know the false-alarm rate on real venue footage**: no field-test rallies are labelled. Next: label a random sample of field-test rallies (real / not a rally) to get a precision estimate before choosing any filter.

## 2026-10-12 (precision) — What fraction of detected "rallies" on real venue footage are rallies? About 55%

**Why / objective (fixed before cutting; PIC-226).** Detector precision on the PGC field test (9/25-9/26): of the rallies the production detector reports, what fraction are actually rallies. Only "is it a rally", never "is it a good one"; not recall. "Real rally" per LABELING v5 (PR #37): live ball, at least 3 contacts, until dead. "Very short" (serve + return only) is ticked separately and counted as NOT a rally.

**Sample.** `scripts/make_precision_sample.py`: 40 clips, seeded, silent, 14 sessions; 20 random + 20 from the top 3 by shipped score in each session; the 16 clips already judged excluded. Pool 171 of the 187 detected rallies. Key `cache/precision_sample_key.csv` (not committed). Clips 33-40 failed to play on the operator's first attempt (files valid at my end; resent separately).

**Decision rule, written before looking:** more than 10 false in 40 = first-order problem; 5-10 moderate; 4 or fewer fine.

| Group | n | Real | Very short | Not a rally | Real % (95% interval) |
|---|---|---|---|---|---|
| All | 40 | 22 | 4 | 14 | **55%** (40-70%) |
| Random | 20 | 9 | 3 | 8 | 45% (23-67%) |
| Top 3 per session | 20 | 13 | 1 | 6 | 65% (44-86%) |

**Rule: 18 not-real (14 under the strict reading), well past 10: first-order problem.** Under either reading the real rate is below 75%.

**What the false alarms were (operator):**
- **Ball-machine drills: 4** (clips 03, 21, 30, 36): a serving machine on one side, people returning. Real ball, real hitting, not a game rally.
- **Warm-up: 2** (18, 24): two groups hitting back and forth. LABELING already excludes warm-up.
- **Reason not yet given: 8** (09, 20, 26, 29, 31, 35, 37, 39).
- **Very short (serve + return only): 4** (07, 14, 15, 40). The detector requires >= 6 net crossings, so these have spurious crossings.

**Ranking does not hide them.** 6 of the 14 "not a rally" clips were top 3 in their session; the highest-scoring clip in the whole sample (clip 37, 98/100, 73 s, rank 1 in its session) was judged not a rally; clip 03 (a ball-machine drill) scored 92, rank 1.

**Caveats.** n = 40 and one venue on two days: the interval is about +/-15 points. The top-3 group looking better than random (65% vs 45%) is inside that noise. The sample excludes the 16 clips already judged (which included known false alarms), so this is, if anything, a less pessimistic sample than the full pool. Recall (missed rallies) is not measured.

**Conclusion.** Detection precision on real venue footage is a first-order problem. A large share of it is not tracker error but **context**: real hitting that is practice, not a game (machine drills, warm-up). A better ball detector would not fix those; context signals (session/booking info, number and arrangement of players, machine-regular serve timing) might. Needs the reasons for the 8 unexplained clips before choosing where to spend effort.

## 2026-10-12 (precision, corrected) — Reasons for the unexplained clips change three verdicts; precision is about 60%, and two thirds of the false alarms are practice, not tracking

**Correction to the entry above.** After the operator explained the eight clips left unexplained, three verdicts changed: **20** and **31** are real rallies (single players on a side: >= 3 contacts, so a rally under LABELING v5), and **35** is "can't tell" (the video cut out before the serve was returned). Nothing else was re-judged. The earlier entry is left as written; this supersedes its numbers.

| Group | n | Real | Very short | Not a rally | Can't tell | Real % of decided (95%) |
|---|---|---|---|---|---|---|
| All | 40 | **24** | 4 | **11** | 1 | **62%** (46-77%) |
| Random | 20 | 10 | 3 | 6 | 1 | 53% (30-75%) |
| Top 3 per session | 20 | 14 | 1 | 5 | 0 | 70% (50-90%) |

If "very short" is counted as real: 72% (58-86%) overall.

**Decision rule (more than 10 false in 40):** not-real = 15 (strict "not a rally" only = 11). **Crossed under both readings, but only by one clip under the strict one.** The honest statement is "likely below the 75% bar, not firmly": under the lenient reading the interval straddles it.

**What the 15 not-real clips were (operator):**
- warm-up: **5** (18, 24, 26, 37, 39)
- ball-machine drill: **4** (03, 21, 30, 36)
- serve + return only: **4** (07, 14, 15, 40)
- serve out of bounds (a fault): **1** (09)
- feeding (far-side player hitting the ball back for the near side to serve): **1** (29)

**10 of 15 are practice, not game play.** None of the 40 was a sunlight / reflection false alarm, as far as the operator's notes say. The earlier failed-serve cases (O, M) were excluded from the sample by design, so this does not mean they are rare in the pool, only that none turned up in 40 fresh clips.

**Ranking.** 6 of the 15 not-real clips were top 3 in their session, scoring 82-98: **37 (warm-up, 98/100, 73 s, rank 1)**, 24 (warm-up, 89), 21 (machine, 86), 29 (feeding, 84), 30 (machine, 84), 14 (serve + return only, 82). The top-3 group is cleaner than random (70% vs 53%), but that gap is inside the noise.

**Conclusion.** Detector precision on real venue footage is roughly 60%, probably under the 75% bar. The dominant cause is **practice activity that looks like play** (warm-up, ball-machine drills, feeding), not ball-tracking error. That is a context problem: the ball is real and the crossings are real. Candidate context signals (untested): session / booking information, player count and arrangement, machine-regular serve timing, the same people hitting before the session start. A second class is serve-and-return-only points the detector wrongly extends (4) and a serve fault (1). Needs: a LABELING row for ball-machine drills and feeding, and a decision on whether practice should be excluded from reels or merely ranked lower.

## 2026-10-12 (rhythm) — Is practice more metronomic than a real rally? No: the opposite, and not usably so

**Why.** PIC-226. Practice (warm-up, ball-machine drills, feeding) out-scored real rallies under the shipped score (median 84 vs 65) because it is continuous and fast. Hypothesis: practice is also more *steady* in its hitting rhythm, which would let a score demote it without any context. `scripts/validate_rhythm.py`, offline, crossing times only.

**Setup.** 10 practice clips and 24 real clips from the operator's 40-clip precision sample (reasons given by the operator), plus 90 hand-graded real game rallies from the four dev videos. IMG_7743 not read. Features from the gaps between consecutive net crossings: `cv_gap`, `mad_ratio`, `frac_steady`, `longest_run`, `max_gap_ratio`.

**Pre-registered rule (written before looking):** a feature is useful only if (1) AUC practice-vs-real >= 0.75 in the expected direction (more steady), (2) >= 0.70 within a length-matched subset (8-25 s), (3) at the practice median it flags <= 15% of the 90 graded game rallies.

**Result: no feature passes, and the direction is reversed.**

| Feature | Practice median | Real median | Dev median | AUC (expected: steadier) |
|---|---|---|---|---|
| cv_gap | 0.77 | 0.63 | 0.66 | 0.22 |
| mad_ratio | 0.79 | 0.48 | 0.45 | 0.15 |
| frac_steady | 0.21 | 0.35 | 0.33 | 0.28 |
| longest_run | 0.08 | 0.15 | 0.14 | 0.37 |
| max_gap_ratio | 3.62 | 2.53 | 2.64 | 0.24 |

Practice is **less** regular than real rallies, not more.

**Checks on why.**
- Not a detection-dropout artefact: the ball is seen on **more** of a practice rally's frames (median 0.57 vs 0.44), and gap irregularity is uncorrelated with how often the ball was seen (rank correlation +0.06).
- Reversed direction, **exploratory and not pre-registered**: AUC 0.78 (cv_gap) / 0.76 (max_gap_ratio), but at the practice median it flags 25% / 12% of real field rallies and **20% / 26% of graded dev game rallies**, over the 15% line. Not usable.

**Conclusion.** Crossing rhythm cannot separate practice from real rallies at this sample size, and my hypothesis was wrong in direction. Untested reasons for the reversal: warm-ups and feeding include pick-ups, mishits and casual pauses; machine drills mix a regular serve with irregular returns. Next candidates need context rather than ball-path statistics: booking/session schedule, player count and arrangement (person boxes, PIC-197), time within a session.

## 2026-10-12 (players) — Can an off-the-shelf person detector see the far-side players on real venue footage? Largely yes; count alone does not separate practice from play (PIC-197)

**Why.** PIC-197 gate, agreed with the operator before any number: far-side players boxed on >= 80% of frames in >= 7 of 10 clips; false boxes in <= 10% of frames; judged on playback. `scripts/person_probe.py`: 10 clips from the 40-clip field sample, `yolov8x-pose.pt` (person class only, local weights, no download), imgsz 1280, 5 fps sampling, anonymous boxes, overlays drawn for the operator. Third-party venue footage; clips not committed.

**A method error, caught before reporting.** The first automatic pass split near / far using the net-TAPE line in the image and reported far-side coverage in only 2 of 10 clips. The tape sits ~3 ft above the floor, so a far-side player near the kitchen has feet *below* the tape line and was filed as near. Rebuilt using each person's feet placed on the court through the calibration homography (0.17 ft RMSE): far-side person boxed on 100% of frames in 9 of 10 clips (85% and 32% in the two others). The first number was wrong because of the method, not the detector.

**Operator's playback verdicts (10 clips):**
- Far side boxed: always 5 (01, 20, 24, 31, 37), mostly 4 (02, 03, 04, 21), sometimes 1 (09, the out-of-bounds serve).
- Boxes on non-people: none in 10 of 10.
- People actually playing: 1-2 (20), 3 (31), 4 in the other eight.

**Against the bars.** False boxes: **met** (10 of 10 none). Far side boxed: **depends on the word "mostly"**: strict (only "always" counts) 5 of 10, NOT met; lenient (mostly >= 80%) 9 of 10, met. Left to the operator to define.

**People count.** The automatic median on court is within one person of the operator's count in all 10 clips (exactly equal in 6-7). Over-counts of one in 02 and 24, an under-count of one in 09 (the far side missed).

**Count does not separate practice from play.** Games (01, 02, 04), machine drills (03, 21) and warm-ups (24, 37) all have 4 people. Descriptive arrangement numbers (n = 10 clips, **not a test**):

| Kind | People far / near | Spread across court (ft) | Nearest person to net (ft) |
|---|---|---|---|
| Real doubles (3) | 2/2, 2/3, 2/2 | 10.5-11.6 | 8.1-11.1 |
| Machine drill (2) | 2/2, 1/3 | **19.0-19.4** | **17.1-21.3** |
| Warm-up (2) | 2/3, 2/2 | 12.6-14.4 | 7.6-7.7 |

Machine drills look different (everyone far from the net, spread across nearly the full 20 ft width); warm-ups look like games by position. Two clips each; a lead, not a result.

**Conclusion.** Person detection sees the players at our geometry (no false boxes; far side boxed always or mostly in 9 of 10), so tracks and player count are worth building for their own sake (kitchen presence, chase, funny moments). It will not, by count, tell practice from play; arrangement may catch machine drills but probably not warm-ups. Next: define "mostly" with the operator, then pre-register an arrangement test on the 34 judged field clips (24 real, 10 practice) before concluding anything.

## 2026-10-12 (dwell) — Test A: dropping detections that keep reappearing in the same pixels. Costs real rallies about as fast as it removes false ones: FAIL

**Why.** PIC-226. Idea from the operator: penalise a candidate that sits in the same pixels for many frames (a ball in flight does not; scenery does). Test A applies it to the single-candidate stream already cached, no GPU. `scripts/validate_dwell.py`. For each in-court detection, count earlier detections within R = 6 px in the previous 30 frames; drop it if the count is >= K, before tracking.

**Fixed before running** (physics, not from clips O or M): R = 6 px, window 30 frames, K = 4 (primary) and K = 8 (conservative). **Pass rule:** (a) zero of the 90 graded dev rallies lost, (b) zero of the operator-judged real field clips lost, (c) clip O gone, (d) pooled chance q1>q2 not >0.03 worse. Judged field set: 55 clips (33 real, 22 not a rally; "very short" counted as not a rally per LABELING v5; clip 35 excluded as undecided). IMG_7743 not read.

| K | Graded dev lost | Real field clips lost | Not-a-rally clips removed (of 22) | O gone | Verdict |
|---|---|---|---|---|---|
| 4 | 1 of 90 | **3** (T, X, 32) | 4 (O, U, V, 21) | yes | FAIL (a)(b) |
| 8 | 0 of 90 | 0 | 1 (W) | **no** | FAIL (c) |

**Exploratory sweep, not pre-registered:** K = 5: lose 2 real, remove 3 not-rally, O stays. K = 6: lose 1 real, remove 1. K = 7: nothing lost, nothing removed, O stays. No setting removes more false rallies than it loses real ones by any useful margin; the results are not even monotonic in K (removing detections changes how tracks and crossing clusters form), and the number of detected rallies in those sessions **rises** from 187 to 190-197, i.e. dropping detections also fragments some rallies.

**Reading.** The rule is blunt in the same way as the scenery mask and the one-spot flag: real rallies can contain scenery (the real rally flagged T and the control X lose detections here and were also caught by the one-spot flag). A filter that drops detections can't distinguish "a real rally with a bright spot in the frame" from "a fake rally made of bright spots". Choosing the ball AMONG candidates in each frame (several blobs per frame plus motion consistency) is the idea this does not test.

**Conclusion.** Not shipped. Test B (top 3 blobs per frame from the heatmap, GPU re-inference on the judged clips, candidate choice by expected motion plus a dwell penalty) is the remaining untested form of the idea. Before spending on it: the sunlight-type false alarm is a minority of the 22 not-a-rally clips (most are practice or very short points), so a perfect tracker fix would move precision by a few points, not to 90%.

## 2026-10-12 (top of each session) — Precision where a reel is built from: 66% real, bar was 80%

**Why.** PIC-226. The reel takes each session's top rallies by the shipped score (`build_top_rallies`, n=10), so the head of each session's ranking is what a player sees first. Question and bar fixed before cutting: of the top 5 clips per session, what share are real rallies (LABELING v5)? Bar: >= 80% real. `scripts/make_top_sample.py` (40 new clips, silent, shuffled, numbered 101-140; the 30 slots already judged in earlier samples were excluded), `scripts/summarise_top_sample.py`. 14 field sessions x 5 = 70 slots, all 70 judged by the operator.

| | Count | Share |
|---|---|---|
| Real rally | 46 | **66%** (95% 55-77%) |
| Very short (serve + return only) | 9 | 13% |
| Not a rally | 15 | 21% |

**Bar not met** (79% if very short were counted real).

| Rank in session | Real |
|---|---|
| 1 | 11 of 14 (79%) |
| 2 | 9 of 14 (64%) |
| 3 | 10 of 14 (71%) |
| 4 | 8 of 14 (57%) |
| 5 | 8 of 14 (57%) |
| ranks 1-3 | 30 of 42 (71%) |

A weak downward trend (rank 1 is best); about 14 clips per row, so a lead, not a measurement.

**What the 24 not-real clips were:** serve + return only 9, ball-machine drill 5, warm-up/practice 5, feeding 1, sunlight 1, reason not given 3. **Practice-type 11 of 24**; the sunlight failure that took most of the detector work is **1 of 70**.

**"Cut off".** The operator flagged 7 real review clips as cut off. The source video had 3 to 9 minutes after each rally's end, so it was not the recording; the review clips used a 1 s tail while the reel pipeline pads 3 s each side (`PAD_SEC = 3.0`). Re-cut with 3 s: only clip 139 was reported as still cut off. Read as: mostly my review clips' padding, with at least one residual case (139) where the detector's end is early.

**Conclusion.** Precision at the head of the ranking is about 2 in 3 and about 4 in 5 at rank 1. The largest single false class is very short points (a detector firing on 6 crossings where there were two shots), which is more mechanical than practice and is the next thing to look at. Reel quality for "great rallies only" is not available from the shipped score alone.

## 2026-10-12 (very short) — Can duration or pace remove the "very short" false rallies? No: they are not short and have the same crossing pattern as real rallies

**Why.** PIC-226. 9-10 of the not-real clips in the top-5 sample were "very short" points (serve + return only, which LABELING v5 does not count as a rally) that the detector reported because it counted >= 6 crossings. Hypothesis: they are short, so a minimum-duration or pace rule would remove most of them. `scripts/validate_short_rule.py`.

**Bar, written before running (all three):** removes >= 60% of the very short field clips; loses <= 10% of judged real field clips; loses <= 5% of the 90 hand-graded dev rallies. Grid fixed up front: duration cut-offs 4-9 s, crossings/s cut-offs 2.0-3.5. In-sample, so a pass would only be a candidate for a fresh sample. IMG_7743 not read.

**Result: hypothesis wrong, no rule passes.** Medians over the judged field clips matched to a detected rally:

| | n | Duration (s) | Crossings | Crossings / s |
|---|---|---|---|---|
| Real | 60 | 10.1 | 10 | 1.05 |
| Very short | 10 | **9.0** | **10** | 1.11 |
| Not a rally | 25 | 14.1 | 14 | 1.15 |

"Very short" refers to the PLAY, not the clip: these detected segments are as long as real rallies and carry the same number of crossings. Best duration rule (< 8 s) removes 4 of 10 very short but also 22 of 60 real field clips (37%) and 31 of 90 graded dev rallies (34%). Pace rules remove 0-1 of 10.

**Follow-up (exploratory, formed after the failure, not pre-registered).** If the detector had counted an early burst, a pause, then unrelated activity, "<= 3-5 crossings, a pause >= 1.5-2 s, then >= 3 more" would flag the very short clips. It does not: the very short clips have a median of 8 crossings before their biggest pause (real: 4), and the rule flags 23 of 60 real field clips against 2 of 10 very short.

**Conclusion.** No duration, pace or pause-structure rule on crossing times separates the operator's "very short" points from real rallies. The detector found about 10 crossings in about 9 s where the operator saw a serve and a return, so what produced the other crossings is unknown. Possibilities, untested: ball handling or courtesy returns after the point, another ball, or the ball bouncing over the net line in the picture. Next: look at what the detector actually followed in 2-3 of these clips (ball-path overlay) before choosing a fix.

## 2026-10-12 (scenery verified) — Fixed bright spots are in 8 of 8 answered scenery-heavy clips, and they explain the mystery of some "very short" rallies

**Why.** PIC-226. A fixed-spot measure (share of a rally's tracked points in squares re-detected >= 20x the median across the recording) flagged 9 judged not-real clips with >= 30% in such squares (3 "very short", 6 other not-a-rally), against 2 of 60 real rallies and 0 of 15 practice clips. The operator's own reasons had listed sunlight only once, so this needed checking by eye. `scripts/make_hotspot_check.py`: red rings on the fixed spots, green trail on the detector's path, 3 s padding as the reel, silent, 720p.

**Operator's playback verdicts (9 clips, 201-209).**
- What is inside the rings: **light, glare or bright dots in 8 of 8 answered** (206 not answered).
- Real rally present: only a serve + return **3** (201, 202, 207); no rally at all **5** (203, 204, 205, 206, 209); a real rally **1** (208, glare also present).

**What it explains.** The "very short" mystery (about 10 crossings in about 9 s where a person sees two shots, previous entry): for 3 of the 10 it is fixed bright spots hopping against the real serve and return. The other very short clips (and those below the 30% line) remain unexplained.

**Scenery share of the false alarms.** Top-5 sample, 24 not-real slots: practice 11, **scenery verified 5**, serve + return only with no scenery found 6, other 2. Counting the earlier judged clips outside the top-5 slots (O, S, U, V, W, Z and others), scenery is at least 9 clips in total. The earlier "sunlight is 1 of 70" came from the operator's stated reasons and **understated it**.

**Why every filter failed.** Scenery is present during real play too (208: a real rally with glare), which is why dropping detections (mask, dwell, confidence) cost real rallies.

**Conclusion.** Scenery is the largest false-alarm class that is a TRACKING problem (practice is context). The remaining untested form is choosing the ball AMONG several candidates per frame instead of dropping points: write the top few blobs per frame from the heatmap (GPU re-inference), then choose by expected motion plus a dwell penalty (Test B). Needs a pre-registered bar before running.

## 2026-10-12 (session context) — Practice is re-hit within seconds; real points are followed by a pause. A gap rule removes about half the practice at almost no cost: PASS

**Why.** PIC-226. An external discussion on separating warm-up from match play (written mostly for badminton) suggested temporal structure instead of ball statistics: a real point is followed by a stoppage (players walk back, fetch the ball, reset); warm-up / drills re-hit immediately. Two ideas were testable offline: post-rally gaps, and speed variance. `scripts/validate_session_context.py`, GPU-free, production segments from `base.detect`.

**Direction and bar fixed before running.** Gap before / gap after: practice SHORTER. Rallies within 60 s: practice HIGHER. Speed variability (std/mean of tracked-ball speed): practice LOWER. Bar per feature: AUC practice-vs-real >= 0.75 in the expected direction on the judged field clips AND, at the practice median, flags <= 15% of the 90 hand-graded dev rallies. IMG_7743 not read.

| Feature (medians) | Real field (60) | Practice (15) | Very short (10) | Graded dev (90) | AUC | Flags dev at practice median | |
|---|---|---|---|---|---|---|---|
| Gap before the rally (s) | 18.6 | **4.1** | 23.7 | 14.9 | **0.86** | 3% | **PASS** |
| Gap after the rally (s) | 23.7 | **3.9** | 8.8 | 15.0 | **0.87** | 2% | **PASS** |
| Rallies within +/-60 s | 2 | 4 | 2 | 3 | 0.82 | 36% | fail |
| Speed variability | 0.85 | **1.07** | 1.05 | 0.87 | 0.40 | 78% | fail (reversed) |

**A rule from it (grid not pre-registered): flag as practice-like if the gap before AND the gap after are both <= T s.**

| T | Practice caught (of 15) | Real field lost (of 60) | Graded dev lost (of 90) | Very short caught (of 10) | Other not-a-rally caught (of 10) |
|---|---|---|---|---|---|
| 4 s | 3 | 0 | 0 | 0 | 0 |
| 5-6 s | **8 (53%)** | **1 (2%)** | **0 (0%)** | 0 | 0 |
| 8 s | 8 | 3 (5%) | 0 | 0 | 0 |
| 10 s | 8 | 5 (8%) | 4 (4%) | 0 | 0 |
| 12 s | 8 | 7 (12%) | 8 (9%) | 2 | 1 |

**Reading.** This is the first rally-level rule in this investigation that costs almost nothing: at T = 5-6 s it flags 8 of 15 practice clips, loses 1 of 60 real field clips and 0 of 90 graded dev rallies. It does NOT touch the other classes (very short 0 of 10; scenery / other not-a-rally 0 of 10), and it cannot judge a rally with no neighbour on one side (3 of 15 practice, 10 of 60 real). Speed variability is reversed again, consistent with the rhythm test: practice here is MORE variable, not less, so the suggested "low variance = warm-up" rule does not hold for this footage.

**Caveats.** n = 15 practice clips, one venue, two days, in-sample; the T grid was read off the curve after the AUC bar was passed. Gaps are between DETECTED rallies, so detection misses (about 20% of frames seen) and false detections both move them. Not shipped. Needs a fresh session and an ADR before it touches ranking.

**Conclusion.** Temporal context between rallies separates much of the practice that no ball-path statistic could. It is the strongest lead so far for the 11-of-24 practice class. Untested from the same discussion: serve-position stillness before a rally (needs person tracks), and score-calling by voice (pickleball-specific; audio is recorded; consent-gated).

## 2026-10-13 (Test B) — Choosing the ball among the top 3 heatmap blobs per frame does not remove the scenery fakes: FAIL

**Why.** PIC-226. Scenery (fixed bright spots) is the largest false-alarm class that is a tracking problem, and every filter that drops detections cost real rallies because real rallies contain scenery too (clip 208). The remaining form: give the tracker up to 3 blobs per frame and let it choose. Bar, variants and parameters were posted on PIC-226 before inference ran.

**Setup.** Same model (`weights_k14_epoch19`), court mask, 0.5 threshold and 3-frame trios as production; only the post-processing writes the top 3 blobs per frame (`scripts/infer_topk.py`, run by `scripts/run_topk_windows.py`). Gate: rank 1 reproduces production predictions on the same frames: **100%** (600 of 600). 18 videos, 136 windows (8 s before, 3 s after every judged field clip and graded dev rally), 4140 s of video, about 33 fps. Evaluation `scripts/validate_topk.py`; tracker `scripts/track_choose.py` (6 tests). IMG_7743 not read.

**Candidates are not scarce:** 12.1% of frames with any blob have two or more (5364 of 44158).

**Result, all variants FAIL the pre-registered rule:**

| Variant | Graded dev lost (of 83) | Real field clips lost (of 60) | Scenery fakes removed (of 8) | Not-real removed (of 35) | Chance q1>q2 |
|---|---|---|---|---|---|
| V0 production (top-1) | 0 | 0 | 0 | 0 | 0.615 |
| V1 existing tracker, 3 candidates | 1 | 3 | 0 | 7 | 0.619 |
| V2 choose (free 5, reject 15) | 1 | 3 | **1** (203) | 8 | 0.625 |
| V2b choose (free 1, reject 4; density-adjusted, decided before results) | 1 | **5** | 1 (203) | 9 | 0.633 |

Rule: zero graded lost, zero real field lost, >= 4 of 8 scenery fakes removed, score not worse, fragmentation <= 10%. V1/V2/V2b lose real rallies and remove 0-1 of the 8 scenery fakes.

**Reproduction check.** V0 on the windows matches 83 of the 90 graded dev rallies that production matches over whole videos. All comparisons are made against V0 on the same windows (n = 83), but this is below clean reproduction: window boundaries (a cold tracker at each window start) account for the 7 differences, not the model, which agreed on every frame tested.

**Why it did not work (untested reading).** Scenery fakes are made of the bright spots alone; the real ball is often not among the candidates at all (detected on about 20% of frames). With no ball among the candidates there is nothing to choose; a better chooser only picks a different spot. V2b's extra real losses come from the more aggressive dwell penalty also hitting real play with scenery in frame.

**Conclusion.** Nine ball-path ideas have now failed against pre-registered bars (tracked-only speed, scenery mask, confidence, simple trajectory, one-spot flag, rhythm, dwell, minimum crossings/duration, and this). None is shipped. Practice, the larger class, was separated by temporal context instead (gaps between rallies, previous entry), not by anything in the ball path.

## 2026-10-13 (fresh sessions) — The frozen pause rule flags 0 of 68 rallies on sessions it never saw: not scorable, and not evidence it works

**Why.** PIC-226. The gap rule (flag a rally when the gap before AND the gap after are both <= 6.0 s) passed in-sample on 15 practice clips and was written down as needing a fresh session before it touches ranking (entry 2026-10-12 "session context"). T = 6.0 s and the both-neighbours requirement were frozen before these sessions were processed. Pre-registered check: of the clips the rule flags, at least 70% are not real play.

**Setup.** 8 PGC segments from 2026-09-25/26 that were never read during the investigation (3 courts, 7 x 10-minute segments + one 173 s), production inference run locally (`scripts/run_fresh_inference.py`, k14 weights, court mask, about 67 fps), production detector (`base.detect`, gap_sec 3.0, min_crossings 6). `scripts/apply_pause_rule_fresh.py`. Segment lengths checked: 600 s each at 30 fps, matching 18000 frames.

**Result.**
- 68 detected rallies, 52 of them with a neighbour on both sides. **0 flagged.** The check has no flagged clips to score, so it is neither a pass nor a fail.
- The gap code is not the reason: on the sessions the rule was fitted on it flags 15 of 159 interior rallies (about 9%).
- Gaps are long here: median gap before/after 27.7 s (field clips in the fit: real 18.6 / 23.7 s). The shortest gaps are 3.2, 4.1, 4.1, 4.1, 4.9, then 6.1 s. 9 interior rallies have ONE side <= 6 s, but never both.
- Looser T, read afterwards and NOT a result: both <= 8 s: 1; <= 10 s: 1; <= 12 s: 6; <= 15 s: 7 (of 52).

**Reading.** Two explanations fit and this data cannot tell them apart: (a) these sessions contain little practice, so there was nothing to flag; (b) the rule has low recall out of sample (it caught 8 of 15 practice clips in-sample, and the threshold was read off the curve). Without the operator's judgement of what is in these 68 rallies, neither can be claimed. The earlier "strongest lead" wording stays accurate only as an in-sample lead.

**Next.** 30-clip review sample cut (`scripts/cut_fresh_sample.py`): 10 rallies with one gap <= 6 s (exploratory, not part of the bar) + 20 random of the other unflagged rallies. If the 20 random contain few practice clips, (a) holds and the rule is inert for a boring reason; if they contain many, (b) holds and the rule does not generalise. Awaiting operator verdicts. IMG_7743 not read.

**Caveats.** n = 68 rallies, one venue, one weekend. Rallies are detected ones, so detection misses move the gaps. Footage is third-party: clips are for internal review and are to be deleted afterwards.

## 2026-10-13 (fresh sessions, verdicts) — The unflagged rallies are half not-real, and almost all of that is one camera. The pause rule is inert here, and the cause is not practice

**Why.** Follow-up to the entry above (the frozen rule flagged 0 of 68). The 30-clip sample (`scripts/cut_fresh_sample.py`, playback, silent) was judged by the operator: 10 rallies with one gap <= 6 s (exploratory) and 20 random of the other unflagged rallies.

**Result (operator verdicts, playback).**

| Group | Clips | Real | Very short (serve + return) | Not a rally |
|---|---|---|---|---|
| one gap <= 6 s | 10 | 5 | 0 | 5 |
| random unflagged | 20 | 10 | 2 | 8 |
| All | 30 | 15 (50%) | 2 | 13 |

- Pooled over the 68 detected rallies (random group weighted up) the real share is about 50%, with very wide error (n = 20 random; a 95% interval is roughly 28-72%). Treat it as "about half", not a measured precision. It is lower than the top-5-per-session figure (66%) because this pool is every detected rally, not the head of the ranking.
- **The near-gap group is no different from the random group** (50% not real vs 50% not real or very short). A short gap on one side does not mark a false alarm here.
- **Only 1 of the 13 not-real clips was named practice (319).** The operator gave no reason for the other 12, so what they were is unknown. Their gaps are long (typically 25-130 s on at least one side), which is isolated events, not drills. That is an inference from timing, not a verdict.
- **12 of the 13 not-real clips are from one camera (court 1, `de3d1953`; 3 segments: 5 of 8, 1 of 2, 6 of 10).** The other courts: 1 of 9. n is small and a single day, so this shows concentration, not a cause.
- Two real rallies (310, 327) are cut off at the clip end: the detected end is earlier than the real end.

**Reading.**
- Explanation (a) from the entry above ("these sessions contain little practice") is the closer one, but it is not the whole story: the sessions contain plenty of false alarms (about half of rallies), they are just not practice-shaped. The rule is aimed at practice and had nothing to catch.
- The false alarms at court 1 are the open problem. Candidates, all UNVERIFIED: scenery / glare at that camera, failed serves and feeding (long gaps fit this), a different framing. The operator's reasons are what is missing.
- The earlier claim that gap context is "the strongest lead for the practice class" stays true only as an in-sample lead. It did not transfer, because the fresh sessions' errors are a different class.

**Not done / next.**
- Reasons for the 12 unexplained not-real clips (especially 301, 304, 306, 311, 316 and the others from court 1).
- Fixed-spot share for the 13 not-real vs the 17 other clips (GPU-free, existing script) — a check that scenery explains court 1; then verify by eye.
- Nothing shipped. IMG_7743 not read. Clips are third-party: delete `clips/fresh_sample*` after the reasons are in.

## 2026-10-13 (fresh sessions, reasons) — The false alarms are failed serves, and a single failed serve produces 5-12 "crossings"

**Why.** The operator gave a reason for each not-real clip in the fresh sample (entry above). One verdict changed: 304 is serve + return only (the return touched the net), not "not a rally". Totals now: real 15, very short 3 (304, 305, 312), not a rally 12.

**Reasons (operator, playback).**

| Reason | Clips | n |
|---|---|---|
| Failed serve: net, wrong box, landed in the kitchen, out | 301, 302, 306, 308, 316 | 5 |
| Ball hit the net (328 also: ball tossed back) | 324, 328 | 2 |
| Only the serve was recorded, cut off | 320, 322 | 2 |
| Not play: no serving action at all; ball tossed into the court | 311, 314 | 2 |
| Practice | 319 | 1 |

So 9 of the 12 not-real clips (and 304 of the short ones) are the first shot of a point failing: the serve, or a ball touching the net.

**What the detector saw (GPU-free, `base.detect` crossings inside each clip, 27 clips).** A serve can cross the net at most once, yet these clips carry 5-12 crossings: 301 has 12 (a failed serve into the net), 306 has 7 in 2.8 s, 322 has 10 in 5.8 s. In several the closest two crossings are one frame apart (0.03 s), which no real ball can do. Medians: real 6 crossings (closest pair 0.27 s), not-real 8 (0.15 s), very short 8 (0.10 s). The counted "crossings" are the tracked point wobbling across the net line (ball dying at the net; scenery hops are not excluded), not the ball crossing the net. This is a reading of the numbers; the mechanism (net contact vs. fixed bright spots vs. both) is not verified.

**Exploratory, not a result (not pre-registered, in-sample):** merging crossings closer than G seconds and requiring >= 6 left.

| G | Fresh real kept (of 15) | Very short kept (of 3) | Not-real kept (of 12) |
|---|---|---|---|
| 0 | 13 | 3 | 11 |
| 0.25 s | 10 | 3 | 8 |
| 0.5 s | 8 | 2 | 7 |

It removes real rallies and false alarms at the same rate (-3 and -3 at 0.25 s), so a simple spacing debounce is not a fix. Not pursued.

**Short gaps fit serve retries.** Of the sampled rallies <= 6 s apart: real -> failed serve (303 -> 320, 309 -> 308), failed serve -> failed serve (301 -> 328), failed serve -> real (324 -> 327). A short gap is what a fault followed by a re-serve looks like, which is why gap context could not separate these.

**Open / next.** Operator proposal: use ball landing placement and pickleball rules (service box, kitchen, net) as context. Earlier (2026-10-11) net-contact and bounce detection were weak from a behind-baseline camera, so a serve-landing test has to be narrow and pre-registered first; unprocessed fresh segments remain (64 in `cache/fresh_segments.json`) for a held-out check. Rule details (e.g. serve touching the net) need checking against the rulebook before anything is encoded. Nothing shipped.

## 2026-10-13 (rules probe) — Can we detect net contact and serve faults (net / out / kitchen / wrong box) from the ball track? Not yet, and three of the four cannot be validated with the data we have

**Why.** Operator proposal: encode pickleball rules and detect four dead-ball events: ball hits the net, serve out of bounds, serve into the kitchen, serve into the wrong (adjacent) box. Two GPU-free probes on the 30 judged fresh clips (all in-sample, exploratory, nothing pre-registered, nothing shipped).

**Ground truth we have (operator reasons, playback).** net 4 (301, 306, 324, 328; 304 is a return), serve out 1 (316), kitchen 1 (308), wrong box 1 (302). Rules 2-4 have one example each.

**Probe 1 — can the ball be seen during the serve, and is a landing recoverable?** Window = 1 s before to 3 s after the detected start; raw detections (not court-gated); image-to-court homography; bounce candidate = local maximum of image-y with >= 8 px prominence.
- Ball seen in a median 49% of frames (real), 38% (not real), 18% (very short). Longest blind stretches 10-50 frames (0.3-1.7 s).
- >= 1 bounce candidate: real 12 of 15, not real 9 of 12, very short 2 of 3. Not selective.
- Several candidate "landings" project far outside the court (e.g. y = 49 ft, 67 ft in real clips), so the candidates include non-bounces. The one kitchen clip (308) has 12% coverage and no candidate; the other serve-only clips 320 and 328 have none either.
- This crude detector is not a test of what is possible, but it is not close to calling a service box.

**Probe 2 — is a burst of crossings at the net a net-contact signature?** Burst = 3 crossings within 0.5 s.
- Fresh: not real 4 of 12, very short 1 of 3, real 2 of 15.
- Graded dev rallies (quality 1-2, >= 3 crossings): **49 of 172 (28%)** have one.
- A rule on it would cost more than a quarter of good rallies. Not selective. Rejected as a rule.

**Ceiling.** Of the 12 not-real clips, 7 are covered by rules 1-4 (301, 302, 306, 308, 316, 324, 328). The other 5 (311 no serve, 314 tossed ball, 320 / 322 serve only cut off, 319 practice) are not. Even perfect detection takes this sample from 15 of 30 real (50%) to 15 of 23 (65%).

**What blocks it.** (1) Ground truth: one example each for rules 2-4. (2) A calibration error of 0.17-0.39 ft (this camera's file: 0.39 ft) is larger than a pickleball (about 0.24 ft) when a serve lands near a line. (3) The "wrong box" rule needs to know which side the server stood on, which needs player positions at the serve (the person probe suggests this is possible, untested for this). (4) Bounce detection from a behind-baseline camera was already weak (2026-10-11).

**Next, if pursued.** Collect labelled faults deliberately (own players, own court, calibrated camera, ~10 per fault type, intended outcome noted at the time), then pre-register the bar and fit. Not started.

## 2026-10-13 (diagnosis) — Why the detector is worse than expected: it counts a dot crossing a pixel row, and nothing in it knows what a point is

**Why.** Operator asked for a diagnosis: too much noise, or players / poses not detected? Four GPU-free checks on the 30 judged fresh clips plus the graded dev rallies. All in-sample, exploratory, nothing pre-registered, nothing shipped.

**1. Scenery is not the cause on these sessions.** Same measure as 2026-10-12 (share of tracked points in squares re-detected >= 20x the recording median): 0 of 30 clips reach 30%; 0 hot squares in 7 of 8 recordings (1 in the eighth). The measure was built on 2-hour sessions; on 10-minute segments it only catches persistent spots, so brief glare is not excluded. Scenery is specific to a venue / day, not the general explanation (earlier sample: 5+ of 24 not-real).

**2. The "crossings" in a failed serve are a real ball, counted wrongly.** `crossing_times` counts the tracked point passing the image ROW of the net line (`band=0`). Clip 306 (serve into the net, 2.8 s, 6 crossings by the clip's end): a smooth track with x almost constant (1081 to 960 px over 2 s) and y oscillating around the net row: one ball dropping and bouncing at the net, crossing the pixel row about every 0.3-0.6 s. Clip 301 (12 crossings): 4 come from smooth arcs, the others from isolated off-track points (a jump from x=1318 to 1194, a point 481 px below the net row). So: part real ball motion with the wrong meaning, part stray points.

**3. The designed hysteresis (ADR-042 `band`) does not fix it.** Production and every validation script run `band=0.0`; ADR-042 said to tune 15-30 px per camera and no entry records that. Tested now, rallies kept with >= 6 crossings left:

| Band (px) | Fresh real (of 15) | Very short (of 3) | Not-real (of 12) | Graded dev (of 104) |
|---|---|---|---|---|
| 0 | 13 | 3 | 11 | 104 |
| 10 | 10 | 3 | 10 | 96 |
| 20 | 10 | 3 | 10 | 81 |
| 30 | 6 | 2 | 9 | 66 |
| 45 | 5 | 2 | 6 | 44 |

It removes good rallies faster than false ones. Same shape as the time debounce, the mask, dwell and confidence: both classes carry the same dot signature.

**4. Players are detected; they are just unused.** From the 2026-10-12 person probe (10 clips, earlier footage): far-side players boxed on 100% of frames in 9 of 10 clips, no boxes on non-people in 10 of 10, count within one of the operator's in 10 of 10. Not re-run on fresh court 1. The 2026-08-22 "only 2 of 4" was a single-frame pose check that was superseded. Nothing in the rally detector reads player positions. Count alone does not separate practice from play (4 people in games, drills and warm-ups).

**Conclusion.** The false alarms are not mainly noise and not a player-detector failure. The detector's unit is "N crossings of a pixel row within a gap", and failed serves, ball-machine drills and fault-then-re-serve all produce that pattern with a real ball. Twelve filters on the dot have now failed against pre-registered or exploratory bars with the same trade-off. The information that separates the classes (a serve happened from behind the baseline, a return, at least 3 contacts, who is where) is not in the dot. Candidate sources: player positions at the serve (available, untested for this), the rules, and scene-level facts from a vision model.

## 2026-10-13 (Gemini head-to-head) — Gemini alone on brickwall: unstable timeline, fails both the replacement and the veto bar

**Why.** PIC-226. Operator question: would going straight to Gemini (no TrackNet, no RunPod) with the right system prompt find rallies as well? The 2026-08-16 verifier (ADR-085) was never scored. `scripts/gemini_head_to_head.py`, bar and prompt frozen in its docstring before the first call (commit `ec7a320`).

**Setup.** `gemini-3.8-flash` (pinned id), temperature 0, JSON output. First 900 s of `brickwall_30fps` (30 labels) and `brickwall-SEMI` (36 labels), LABELING v5 rules in the system prompt. Conditions: A original encode 1 fps; B re-encoded (crf 30) 1 fps; C original 5 fps. Scored at IoU >= 0.5, greedy one-to-one (`eval.harness.match_intervals`), against the shipped pipeline on the same excerpts. Raw responses in `cache/gemini/`. 6 calls: 59,681 prompt tokens per 1 fps call, 297,281 per 5 fps call.

**Result (pooled over both excerpts).**

| | Precision | Recall |
|---|---|---|
| Shipped pipeline | 73.3% (44/60) | 66.7% (44/66) |
| Gemini A, 1 fps | 58.6% (34/58) | 51.5% (34/66) |
| Gemini B, re-encoded, 1 fps | 47.5% (29/61) | 43.9% (29/66) |
| Gemini C, 5 fps | 20.8% (11/53) | 16.7% (11/66) |

| Excerpt | Pipeline P / R | A | B | C |
|---|---|---|---|---|
| brickwall_30fps | 69% / 67% | 19% / 17% | 75% / 70% | 26% / 17% |
| brickwall-SEMI | 77% / 67% | 91% / 81% | 24% / 22% | 18% / 17% |

**Bar.** Replacement: FAIL (A precision 58.6% < 73.3%; recall 51.5% < 61.7%; agreement A vs B 0.15 < 0.85). Veto: FAIL (removes 14 of 16 pipeline false positives, 88%, but loses 21 of 44 true positives, 48%, limit 10%). Condition C was reported, not gated.

**What happened.** The same video with the same prompt gives completely different timelines under a different encode, which is ADR-085's failure reproduced and now scored. In the poor runs the reported times run past the end of the clip (last reported rally at 1438 s on a 900 s file; 1449 s and 1489 s on the 1298 s original) so the model lost the time axis. When the timeline held, the judgement was good: 91% / 81% on SEMI A (better than the pipeline) and 75% / 70% on 30fps B. A constant shift or scale does not rescue the poor runs (post hoc check: at most 9 of 30 matched). Sampling at 5 fps was worse, not better.

**Reading, and what it does not show.** Gemini alone is not a replacement and not a safe veto in this form. The semantic judgement may be adequate; the time axis is not trustworthy. That second sentence is a hypothesis from two good runs. Two excerpts, one tournament stream, one model, one prompt, temperature 0; results may differ for other models, shorter chunks or timestamps visible in the picture.

**Untested follow-up (needs its own bar).** Burn a readable clock into the frames and split into about 3-minute chunks so the model reads time instead of counting it.

**Note.** The API key used was pasted into the session by the operator; revoke it after the work.

## 2026-10-13 (corrections) — Numbers I stated earlier today that were wrong or overstated

Found by re-checking against the files after the operator asked for a double-check. The entries above are left as written (append-only); read them with these corrections.

1. **Court 1 vs the other courts (fresh sample).** After 304 was re-judged very short, the 30 clips split as: court 1 (`de3d1953`) 20 clips, 11 not a rally (55%), 2 serve + return only; other courts 10 clips, 1 not a rally (10%), 1 serve + return only. Earlier text said "12 of 13 from one camera" (before the 304 change) and "other courts 1 of 9" (should be 1 of 10). The concentration is real; court 1 is also two thirds of the sample (20 of 30).
2. **"Players are detected on every frame in 9 of 10 clips"** (diagnosis entry, point 4) quoted the automatic measure only. The operator's playback verdicts in the 2026-10-12 (players) entry are: far side boxed always 5, mostly 4, sometimes 1 of 10. The PIC-197 bar depends on what "mostly" means and was never defined. The person count within one of the operator's in 10 of 10 stands. The detector is not in the rally pipeline and was only run on 10 clips.
3. **Calibration error.** All 14 PGC calibration files report a reprojection RMSE of 0.38-0.49 ft (median 0.44). The 0.17 ft quoted in the person probe entry does not match any of them and is not reconciled; do not rely on it.
4. **The 3D arc tool (`scripts/ball_court_map_3d.py`) is a diagnostic, not a pipeline component.** It was run on one rally (brickwall r24) and tuned there; 5-6 of 10-11 arcs passed its physical checks. Far-end depth (where a serve to the far side lands) is the part it reported as least reliable, so "a serve is its best case" was not supported.
5. **Ball size at the network.** The detection blob width is a multiple of the resize factor (3.75 px for 1920-wide, 2.5 px for 1280-wide) and is 4 or 5 network pixels in the three files checked. This is the blob the detector reports, not a measured ball size. Prior art cited in ADR-006 (about 60% at 640 vs about 100% at 1280) is from the retired YOLO design, not TrackNet at 512 x 288.
6. **Gemini token rate.** The docs say about 100 tokens per second of video at 1 fps; this model used 59,681 tokens for 900 s (about 66 per second) at 1 fps and 297,281 at 5 fps.
7. **Brickwall baseline.** The pooled 73.3% / 66.7% (two excerpts) was compared in prose with the earlier brickwall-SEMI-only held-out figure (74% / 64%). Similar, not the same measurement.

## 2026-10-13 (serve landing probe) — The 3D flight fit cannot tell a failed serve from a good one on these clips: FAIL

**Why.** PIC-226. Operator's definition of a failed serve: out of bounds, net, or the adjacent box (plus the kitchen). Before building a serve detector, can the existing flight-fitting tool (`scripts/ball_court_map_3d.py`: camera pose from the calibration, a ballistic arc per flight segment) recover a serve's landing? It had only been tried on one brickwall rally. `scripts/serve_landing_probe.py`; rules and bar fixed in its docstring and committed (`ae572c1`) before the run. One glue-code bug (return-shape mismatch) was fixed after the first crash without touching the rules.

**Set.** 25 eligible of the 30 judged fresh clips: 18 good serves (real 15, serve + return only 3), 7 faults with a stated cause (301 net, 302 adjacent, 306 net, 308 kitchen, 316 out, 324 net, 328 net). Excluded: 311, 314, 319, 320, 322. All 8 calibrations recovered a camera pose (cameras 15-18 ft behind the baseline, 9-13 ft up, f 1090-1529 px) and passed the net-post check.

**Result against the bar.**

| | Result | Bar |
|---|---|---|
| (1) Estimate produced | 7 of 25 (28%) | >= 60% |
| (2) True faults called a fault | 0 of 1 | >= 50% |
| (2) Good serves called a fault | 5 of 6 (83%) | <= 25% |
| **Overall** | **FAIL** | |

**Where the 25 went.** No valid flight segment in the window at all: 5 (304, 308, 309, 312, 316). Segments, but none a serve flight (>= 10 ft of travel): 7 (302, 305, 307, 317, 325, 328, 330). Server side unknown (fitted start in the middle of the court): 4 (306, 310, 321, 326). Landing within 2 ft of a boundary: 2 (301, 327). Estimates: 7: 303 OUT (x=24, y=20), 313 OUT (y=-14), 315 OUT (y=79), 329 OUT (y=85), 323 NET, 318 IN, 324 IN (a net hit called in).

**Reading.** Of the 7 estimates, 4 land 10-40 ft outside any plausible serve position (y = 79 and 85 ft on a 44 ft court): the fit is extrapolating a poorly determined arc, not recovering physics. The one estimate on a true fault (324, net) is wrong. On these clips the tool cannot tell a failed serve from a good one. It does not show the idea is impossible: windows are tied to the detected rally start, which can fall after the serve; the fit was built for one rally; and the far end (where half of all serves land) is the part its own entry reported as near-degenerate. It does show that this tool, as built, is not a base for a serve-fault detector.

**Stop rule applied.** Not building a serve detector or a landing-based rule engine on this. Next candidates (not started): crop-to-court detection test, players at the serve, mining faults for labelled examples, delivery-format changes.

## 2026-10-13 (serve bounce probe) — Finding the serve's first ground contact directly with the calibration also fails, mainly because the ball is not tracked at the moment it lands: FAIL

**Why.** After the 3D arc fit failed, the operator pointed out the goal is simply where the ball lands at the serve. The calibration homography is exact for a ball on the floor, so the direct route is: find the first bounce after the serve in the image and project it. `scripts/serve_bounce_probe.py`; rules and bar fixed in its docstring and committed (`65dd16b`) before the run. Same 25 eligible clips and verdicts, same bar as the arc probe.

**Result.**

| | Result | Bar |
|---|---|---|
| (1) Estimate produced | 9 of 25 (36%) | >= 60% |
| (2) True faults called a fault | 1 of 1 | >= 50% |
| (2) Good serves called a fault | 5 of 8 (62%) | <= 25% |
| **Overall** | **FAIL** | |

13 of the 25 clips had no bounce candidate at all; 1 had the server side unknown; 2 landed near the centre line. The one fault with an estimate (301, net) was called correctly; the other six had none. Four of the five good serves "called a fault" are "lands on the server's half" with the landing at y = 30-34 ft, which most likely means the first tracked point in the window was not the serve (the serve itself was not tracked), so the server's side was assigned wrongly. That is an inference, not checked clip by clip.

**Why there are so few candidates (descriptive, not part of the bar).** In the 4.5 s serve window the tracker confirmed the ball on a median of 32 of 135 frames (24%); 3 of 25 clips had fewer than 10 tracked frames. A bounce candidate needs tracked points on both sides within 0.2 s. Post hoc, with a much looser rule (span 8 frames, 4 px, 1 point per side) 19 of 25 clips have at least one bounce-like point, but a looser rule also admits more non-bounces and was not tested for accuracy; it is not a result.

**Reading.** Two different routes to the landing (a fitted arc, and a direct bounce) fail for the same reason on these clips: the ball is not tracked densely enough around the serve and its landing. Whether the ball can be seen more often at the network is the question that gates any landing work.

**Stop rule applied.** No serve detector or landing rule engine from this camera at 30 fps on current detections. Next, if pursued, is the crop-to-court test, with ball visibility inside serve windows as its first measure.

## 2026-10-13 (pose coverage) — Body points on the venue clips: the far side is far better than the near side, because near players are cut off by the frame edge

**Why.** Operator proposal (2026-10-13): start using player position and pose around the serve; a failed serve has no return, and a return shows up as a swing even when the ball is not tracked. Before building that, measure what the pose model (`yolov8x-pose`, on disk) gives on this footage. `scripts/pose_coverage_probe.py`; decision rule fixed in its docstring and committed (`2aebb11`) before the run. Descriptive; no pass/fail bar on rallies.

**Set.** The 30 judged fresh clips, window rally start - 3 s to + 2 s, 10 fps (50 frames per clip, 1500 frames), imgsz 1280, person class, conf >= 0.25. Persons placed on the court by the box bottom-centre through the calibration homography; on-court = within 6 ft of the court. Keypoint counted as usable at confidence >= 0.5. Raw body points saved in `cache/pose/` (local, not committed).

**Result (30 clips pooled; one row per person detection).**

| Side | Person detections | Median usable body points (of 17) | Both wrists usable | Shoulders + hips usable | Frames with >= 2 persons |
|---|---|---|---|---|---|
| Near the camera (court y < 22) | 3258 | 13 | 53% | 96% | 96% |
| Far side (y >= 22) | 2936 | 16 | 91% | 100% | 72% |

Decision rule (>= 60% with both wrists AND >= 2 persons in >= 70% of frames): near NOT usable (wrists 53%), far usable. The opposite of what I had assumed.

**Why the near side is worse (post hoc, from the saved points).** Near-side players stand at or behind the near baseline (court y median -1 ft) and are large in the frame (median box 334 px tall); **36% of their boxes touch the bottom edge of the frame**, so their feet, and often wrists, are partly out of view. Far-side players are 134 px tall, never cut. Mean wrist confidence: near 0.71-0.73, far 0.90-0.91.

**What this does not show.** These are the model's own confidence numbers, not correctness. A wrist reported at 0.9 on a 134 px person is a few pixels wide and may be in the wrong place. The CLAUDE.md rule (playback, not numbers) applies: nothing here has been watched yet. The near-side feet positions are unreliable for the 36% that are cut off, so the near/far split by feet is itself approximate for those. Also not measured: whether swings can be detected from these points, and whether the person on the far side is a player (spectators within 6 ft of the court are counted).

**Next.** Overlay of body points on a few clips for the operator to judge in playback (swing visible? points on the right body parts?), before any swing logic is written.

## 2026-10-13 (swing count) — Counting arm swings from body points flags most non-rallies as rallies: FAIL

**Why.** Operator proposal: use player position and pose around the serve. Gate first: the operator judged 7 body-point overlays in playback (`scripts/make_pose_review.py`): points on the right body parts near side 7 of 7, far side 7 of 7; swings clearly visible in 5 of 7 (all 4 real rallies; 1 of the 3 faults: 316 out and 306 net showed none, 301 net showed swings). Then `scripts/swing_count_probe.py`: count arm swings by side instead of ball crossings (a rally = at least 3 contacts, LABELING v5). Rules and bar committed (`39c404c`) before the run.

**Rules (fixed before running).** Pose at 30 fps over the clip as the operator saw it (start - 1 s to end + 1 s); players inside x -2..22 ft, y -6..50 ft; a swing = wrist moving >= 4.0 torso lengths per second relative to the mid-shoulder for >= 3 consecutive frames; same-side swings within 0.5 s merged; RALLY = >= 3 swings with >= 2 changes of side.

**Result (30 judged fresh clips).**

| Verdict | n | RALLY | EXCHANGE | ONE_SIDE | NONE |
|---|---|---|---|---|---|
| Real | 15 | 12 | 2 | 1 | 0 |
| Serve + return only | 3 | 2 | 1 | 0 | 0 |
| Not a rally | 12 | 8 | 1 | 2 | 1 |

Bar: RALLY on >= 60% of real (80%, 12 of 15: met) AND on <= 20% of the 15 non-rally clips (67%, 10 of 15: **not met**). **FAIL.** Of the failed serves with a stated cause, 301 was EXCHANGE, 302, 308, 316, 320, 322, 324 and 328 were RALLY and only 306 was NONE.

**Why (post hoc, descriptive; the bar was already scored).** Players move their arms constantly, and a speed threshold cannot tell a hit from other arm movement (picking up balls, walking, adjusting): at 4.0 the median is 7 swings per real clip and 5 per non-rally clip, in clips of 3-16 s. The count separates weakly (AUC 0.64; swings per second 0.73). Raising the threshold removes real clips faster than non-real ones (at 8.0 the real median is 0 swings). Not tuned further: the 30 clips are the test set.

**Reading.** Body points are good enough to draw (7 of 7), and a swing is visible to a person looking at the dots, but swing counting by speed alone is not a contact counter. To tell a hit from other arm movement the check needs to know whether the ball was there, which brings back the ball-visibility problem (tracked on about 24% of frames around a serve). A pose-only route to "was there a return" is not shown to work.

**Stop rule applied.** Not building a pose-based rally or serve detector on this. Open: crop-to-court test for ball visibility; delivery-format change; mining faults for labelled examples.

## 2026-10-13 (serve motion) — A "still at the baseline, then strike below the waist" serve template is found in only 8% of real rally starts: FAIL

**Why.** Operator pasted a description of detecting the mechanical sequence of a serve with pose (stationary at the baseline, paddle drawn back, forward strike below the waist) as an anchor for rally starts and a way to drop no-serve clips. Not a rally detector: failed serves have a perfect serve motion. `scripts/serve_motion_probe.py`; rules and bar committed (`7625d12`) before the run. One crash (a frame where only one wrist was valid) was fixed without touching the rules.

**Set.** Positives 88 (fresh: real 15 + serve-and-return only 3; earlier judged sessions: real + very short 70). Negatives 18 (fresh 311, 314, 319; earlier practice / machine / feeding / warm-up 15). 9 fresh fault or cut-off clips reported, not scored. Window rally start - 4 s to + 0.5 s, pose at 30 fps.

**Rule (fixed before running).** Set phase: >= 0.5 s with both wrists slow (< 1.5 torso lengths/s), feet still (< 1.5 ft) and within 4 ft of a baseline; strike: within 1.5 s a wrist at >= 4.0 torso lengths/s for >= 3 frames with the wrist at or below the hip line.

**Result.**

| | Found | Bar |
|---|---|---|
| Positives (88) | 7 (8%) | >= 70% |
| Negatives (18) | 0 (0%) | <= 25% |
| Fresh faults and cut-off (9, not scored) | 1 (11%) | |

**FAIL.** The negatives passing is not evidence: the rule almost never fires on anything. Where found: near 5, far 2.

**Why (post hoc, descriptive; the bar was already scored).** Stage by stage on the 88 positives: a player at a baseline 92%; and still >= 0.5 s with both wrists valid 52%; a fast arm burst by a baseline player at some point 67%; the full sequence in order (still, then a strike within 1.5 s, below the hip line, feet still) 8%. The individual pieces exist about half the time; requiring them in sequence together almost never holds. Not tuned further: these clips are the test set. The cheapest explanations (unverified): wrists are not confidently seen for half a second in a row, servers are cut off at the near edge, and the sequence is not as regular as the template.

**Reading.** A serve-motion anchor is not available from this pose output with a template this strict, and loosening it by hand on the same clips would not be a fair test. It would not remove failed serves in any case.

**Stop rule applied.** Not building a serve-motion anchor. Open: crop-to-court test for ball visibility; delivery-format change.

## 2026-10-13 (zoom / tile test) — Giving k14 a 1.7x larger ball makes it see the ball far more often, but rally precision falls: does not clear the bar

**Why.** PIC-226. Nothing based on the ball's position around a serve worked because the ball is tracked on only about a quarter of the frames there. The detector sees every frame resized to 512 x 288, so the ball is 4-5 px wide at its input (blob widths are multiples of the resize factor). Does a larger ball help? `scripts/infer_tile_k14.py`, `scripts/eval_detector_arms.py`; rule and bar committed before the run (`215fe03`).

**A first arm was dropped.** The registered arm was a crop to the court. Its own log showed the crop was 99% of the frame width on pb_draft_cup (the court corners span 82-85% of the width on both test videos, 55% on brickwall_30fps), so it zoomed nothing. It was stopped before finishing and not scored; replaced by two overlapping tiles (each 60% of the width, 16:9 over the court band plus airspace, resized to 512 x 288, about 1.7x more pixels on the ball). The bar did not change. One scoring run printed numbers from a still-being-written tile file; they were an artifact and discarded, and the scorer now skips incomplete files. A 'tracked' column (tracker-confirmed positions) was added before any complete result was read; reported, not gated.

**Set.** First 600 s of `pb_draft_cup_30fps` (32 labels) and `brickwall-SEMI` (23 labels), 1080p. Same weights (k14), same court mask, same blob picking, same downstream pipeline; the best blob across the two tiles per frame.

**Result.**

| Arm | Video | Ball seen in real rallies | Tracker-confirmed | Predicted | Matched | Precision | Recall |
|---|---|---|---|---|---|---|---|
| base | pb_draft_cup | 43% | 37% | 22 | 19 | 86% | 59% |
| base | brickwall-SEMI | 46% | 41% | 21 | 18 | 86% | 78% |
| tile | pb_draft_cup | 68% | 54% | 26 | 17 | 65% | 53% |
| tile | brickwall-SEMI | 59% | 52% | 24 | 20 | 83% | 87% |
| **base pooled** | | **45%** | **39%** | 43 | 37 | **86%** | **67%** |
| **tile pooled** | | **63% (+19)** | **53% (+13)** | 50 | 37 | **74% (-12)** | **67% (+0)** |

Bar (seen +10 points AND precision and recall each within 3 points AND one up 5): the first part is met, **precision fell 12 points, so the arm does not help.** Speed 22 fps vs 58, about 2.6x the GPU time.

**Reading.** The ball is seen on far more frames (45% to 63%, tracker-confirmed 39% to 53%), so the ball being small at the network input is a real part of the problem. The extra visibility did not turn into better rallies: on pb_draft_cup the tile arm added false rallies (26 predicted, 17 matched; precision 86% to 65%, recall 59% to 53%), while on brickwall-SEMI recall rose (78% to 87%) at a small precision cost (86% to 83%). One video each way; two excerpts of one footage style. Not verified: whether the extra detections are the ball (no per-frame ball truth exists; playback check not done). A ball seen more often may also mean more hallucinations at the larger scale.

**Next.** The modern-YOLO arm (`scripts/infer_yolo_ball.py`, rule committed `6c35209`) is running on the same excerpts. If a tile-like view is pursued, the question becomes tuning the downstream filters for the extra detections, not seeing the ball.

## 2026-10-13 (60 fps vs 30 fps) — Running k14 at the recording's native 60 fps does not make the ball more visible or the rallies better: does not clear the bar

**Why.** PIC-22 ("is the missed-ball problem a camera problem?") had one half untested: does inference at native 60 fps help, since the ball moves half as far between frames. SwingVision's founder says the bounce is not visible without 60 fps (vendor interview). Our venue cameras and all our footage are 30 fps. `scripts/infer_k14_stride.py`, `scripts/eval_fps_arms.py`; rule and bar committed (`3bb7c27`) before the run.

**Set.** One recording (brickwall, 1280x720): `brickwall_pro_series_finals.mp4` at 59.94 fps, same content as `brickwall_30fps.mp4` (same duration, pixel difference 0.6-2.5). First 900 s, 30 labels (end <= 900 s) of 49. Control = every second frame of the same 60 fps file (exactly 30 fps from the same encode). Same weights, mask, blob picking; downstream frame-rate aware (max_jump = 4500 px/s / fps, reset 0.5 s, gap 3.0 s, min 6 crossings), IoU >= 0.5.

**Result.**

| Arm | fps | Ball tracked in real rallies | Median longest blind stretch | Predicted | Matched | Precision | Recall |
|---|---|---|---|---|---|---|---|
| 30fps_shipped (cached, 30 fps file) | 30 | 40% | 1.42 s | 29 | 20 | 69% | 67% |
| 30fps_src (control) | 30 | 40% | 1.47 s | 30 | 23 | 77% | 77% |
| 60fps | 59.9 | 33% | 1.48 s | 31 | 24 | 77% | 80% |

Against the control: tracked -6 points, precision +1, recall +3 (24 vs 23 matched of 30), blind +0.02 s. **Does not help** (bar needed tracked +10 and a 5-point gain in precision or recall).

**Reading.** On this recording and with k14, doubling the frame rate did not make the ball more visible; the tracked share fell slightly and the blind stretches (about 1.5 s) are unchanged. Rally-level results are within noise (one more rally matched). So the missed-ball problem is not simply "too few frames per second" for this model. Caveats: the weights were trained for about 30 fps, so a 3-frame window at 60 fps spans half the time and may be worse for the model than the frame rate is good for the ball; one recording, 30 labels, 720p tournament footage; a model trained at 60 fps was not tested; the cached 30 fps run and the control differ by 3 matched rallies, which is the size of the noise here.

**Consequence.** Do not require 60 fps at venues on this evidence. PIC-22's open half is answered for k14. Frame rate stays a question only for a differently trained model.

## 2026-10-13 (modern YOLO vs k14) — yolo11x zero-shot is cleaner but finds fewer rallies; it does not clear the bar, and it complements k14

**Why.** PIC-228. ADR-046 retired YOLO in August on one rally window and a zero-shot yolov8x. No current YOLO had been compared with k14 on the labelled videos. `scripts/infer_yolo_ball.py` (rule committed `6c35209` before the run), scored with `scripts/eval_detector_arms.py` on the same two 600 s excerpts and the same downstream pipeline as the tile arm.

**Rule.** `yolo11x.pt` (Ultralytics release, downloaded by the operator; this machine has no outbound network), zero-shot, class 'sports ball', imgsz 1280, conf >= 0.10, the highest-confidence box per frame, the same court mask as k14, calibration-resolution coordinates. 18 fps on 1080p was not reached: about 7-8 fps (32 min per excerpt).

**Result.**

| Arm | Video | Seen | Tracked | Predicted | Matched | Precision | Recall |
|---|---|---|---|---|---|---|---|
| base k14 | pb_draft_cup | 43% | 37% | 22 | 19 | 86% | 59% |
| base k14 | brickwall-SEMI | 46% | 41% | 21 | 18 | 86% | 78% |
| yolo11x | pb_draft_cup | 45% | 41% | 14 | 13 | 93% | 41% |
| yolo11x | brickwall-SEMI | 51% | 50% | 21 | 19 | 90% | 83% |
| **base pooled** | | **45%** | **39%** | 43 | 37 | **86%** | **67%** |
| **yolo pooled** | | **48% (+4)** | **46% (+7)** | 35 | 32 | **91% (+5)** | **58% (-9)** |

Bar (seen +10 points, precision and recall each within 3, one up 5): **does not help**. Seen rose only 4 points and recall fell 9.

**Reading.**
- The detections are cleaner: 96% of YOLO's seen frames were tracker-confirmed vs 87% for k14 and 84% for the tile arm, and precision is higher in both videos (93% and 90%).
- It is video dependent: on brickwall-SEMI it beat k14 on precision and recall (90% / 83% vs 86% / 78%); on pb_draft_cup it lost most of the rallies (recall 41% vs 59%).
- Zero-shot, single frame, one box per frame, untuned confidence: not a ceiling. No fine-tuning, no multi-candidate input.

**Post hoc, descriptive (not part of the bar): do the two find the ball on the same frames?** Inside labelled rallies, share of frames where:

| Video | k14 only | yolo only | both, positions agree (<= 25 px) | both, disagree | neither | either |
|---|---|---|---|---|---|---|
| pb_draft_cup | 16% | 18% | 25% | 3% | 39% | 61% |
| brickwall-SEMI | 8% | 14% | 36% | 2% | 40% | 60% |

When both detect, they agree 89-95% of the time. They find different frames (complementary), and a union reaches 60-61%. About 40% of in-rally frames get no detection from either, with different architectures and input sizes: that part may be truly hard or hidden (occlusion, blur, out of frame), which is not shown here.

**Next.** A multi-candidate arm (both detectors' blobs offered to the tracker per frame) is a cheap test with no GPU: the tracker already accepts a candidate list. Not run. Fine-tuning either model needs frame-level ball labels (PIC-228).

## 2026-10-13 (union arm) — Offering both detectors' blobs to the tracker raises tracked frames from 39% to 54% but not rally recall: does not clear the bar, and it shows visibility is not the recall bottleneck

**Why.** PIC-228. After the YOLO arm, k14 and yolo11x were found to see different frames inside real rallies (k14 only 8-16%, yolo only 14-18%, both agreeing 25-36%, neither about 40%). Does offering both to the tracker (it already accepts a candidate list) turn that into better rallies? `scripts/eval_union_arm.py`; rule and bar committed (`8364950`) before the run; no GPU.

**Rule.** Per frame: the court-gated k14 blob and the court-gated yolo11x blob; if both exist within 25 px, only k14's is offered. Downstream unchanged (track_ball 150 px / 15 frames, crossings, gap 3.0 s, min 6, IoU >= 0.5). Same two 600 s excerpts, 55 labels. Bar: recall +5 points AND precision no worse than -3.

**Result (pooled).**

| Arm | Tracked in real rallies | Predicted | Matched | Precision | Recall |
|---|---|---|---|---|---|
| k14 (base) | 39% | 43 | 37 | 86% | 67% |
| yolo11x | 46% | 35 | 32 | 91% | 58% |
| union | **54%** | 40 | 35 | 88% | 64% |

Union vs k14: recall -4 points, precision +1: **does not help**. By video: pb_draft_cup precision 84% / recall 50% (k14 86% / 59%); brickwall-SEMI 90% / 83% (k14 86% / 78%).

**Post hoc, descriptive (not part of the bar): why more tracked frames did not give more rallies.** For the labelled rallies each arm misses:

| Arm | Missed | A segment overlaps but IoU < 0.5 | Fewer than 6 net crossings in the window | >= 6 crossings but no segment |
|---|---|---|---|---|
| k14 | 18 | 6 | 12 | 0 |
| union | 20 | 5 | 14 | 1 |

Two thirds or more of the misses are rallies with fewer than 6 net crossings in them, so the min_crossings = 6 rule cannot form a segment however many ball frames are tracked. Across every arm so far, tracked share ranged from 39% to 54% (k14, yolo, tile, union) while pooled recall stayed between 58% and 67%, with no relationship between the two.

**Reading.** On these two excerpts, rally-level recall is limited by the crossing-count rule (most plausibly dink and kitchen rallies, where the ball hovers near the net line and image-row crossings are few; compare PIC-48 and the 2026-08-21 entry), not by how often the ball is seen. More detections change which rallies are found only at the margin and cost precision or GPU time. Caveat: two excerpts, 55 labels, in-sample; "few crossings" may include rallies that are not obvious on playback, and this was not watched.

**Consequence.** Detector comparison (PIC-228) has not produced a win on rally-level metrics; the better lever for recall is how a rally is formed from the tracked ball (a different rally-evidence signal than image-row crossings), not more detections.

## 2026-10-13 (background suppression) — Stopped before any result: the registered mask was wrong, and the "fixed spots" are mostly not reflections

**Why.** Operator observation: brickwall footage has no dots or reflections, the PGC footage does; can the picture be cleaned before the model sees it (NVIDIA libraries asked about)? `scripts/infer_k14_suppress.py` and `scripts/eval_suppress.py`, rule and bar committed (`dcfd7f1`) before the run: a per-pixel temporal-median background, white top-hat (31 x 31) at 30 grey levels, components of 12-1500 px that are not elongated, inpainted in every frame before the court mask and inference.

**Stopped, not scored.** The mask image (written at the start of the first run) showed the rule was defective independent of any result: on session 7ace7db9 it covered 69,520 px, 18,956 of them inside the court area, and it flagged the net mesh (a row of blotches exactly on the net line the crossing counter uses), ceiling lights, a window, equipment, plant pots and fence fragments, not floor glare. It would have erased the net. The two runs were killed; their partial outputs deleted; no detection result was read.

**What the fixed spots are (visual, two sessions, one frame each; not a systematic count).** Hot squares from the detector's own re-detections (>= 20x median count) are 14 in 7ace7db9 and 17 in 34fab44c, in about four places: near a far-side player's upper body and clothing; on the kitchen line near its centre-line junction; near the left of the near court; and just beyond the net. In the 34fab44c frame several of these coincide with small yellow-white blobs that look like pickleballs lying on the court. If so, they are real balls at rest (balls lying around during drills), not reflections, and no brightness preprocessing should remove them. Player clothing is the other recurring one. This is a reading of two frames and needs a proper check on playback.

**Consequence.**
- The premise "static bright reflections that preprocessing can erase" is not supported by what the detector fires on, and the NVIDIA-library question does not arise (they would only run the preprocessing faster).
- The existing lever is in `track_ball`: `min_seg_frames` / `min_seg_span` drop a confirmed run that is too short or does not move (its docstring names "a ball resting on the floor" and a sparsely visible adjacent-court ball). Off by default, never tested (mentioned as a next step in the 2026-10-12 diagnosis). A segment-level filter differs from the dwell test that failed (that dropped individual detections at re-fired pixels).
- Not run. A candidate test: the nine hotspot-check clips plus the judged real clips in those two sessions, and the four graded videos for the cost side, with a bar fixed first.

## 2026-10-13 (missed rallies, playback) — The rallies k14 misses are mostly ordinary short rallies, not dinks, and the tracked dot follows the ball: the "6 crossings" rule is cutting real rallies

**Why.** The union arm showed rally recall does not follow ball visibility; 12 of the 18 labelled rallies k14 misses had fewer than 6 net crossings. Operator judged all 18 on playback (`scripts/make_missed_rallies_review.py`, clips 501-518, yellow net row, green tracked dot, crossing counter drawn on; categories hidden).

**What they are (operator).** Normal rally 14, fast exchange 2, slow dinks 1, serve and return only 1. **The tracked dot follows the ball: yes 12, partly 6, no 0.** The hypothesis "the misses are dink / kitchen rallies where the ball hovers at the net" is not supported: 1 of 18.

| Category (hidden) | Clips | Normal | Fast | Dink | Serve + return | Dot yes / partly |
|---|---|---|---|---|---|---|
| Fewer than 6 crossings in the window | 12 | 9 | 1 | 1 | 1 | 7 / 5 |
| A segment overlaps, IoU < 0.5 | 6 | 5 | 1 | 0 | 0 | 5 / 1 |

**Descriptive (from the tracked path, same clips vs the 37 rallies k14 does find):**

| | Duration | Tracked share | Longest blind stretch | Switches of side of the net row |
|---|---|---|---|---|
| Found (37) | 10.0 s | 40% | 1.1 s | 9 |
| Missed (18) | 7.1 s | 36% | 1.2 s | 4 |

The missed rallies are about as visible as the found ones (tracked 36% vs 40%, blind stretch 1.2 vs 1.1 s). What differs is length: 7 s against 10 s, and half as many net-row switches. Typical missed clip: 4-8 s, 2-4 crossings, labelled a normal rally, dot following the ball.

**Reading.**
- Ball visibility is not why these are missed. A 4-8 s rally with 4 crossings has at least the 3 contacts that LABELING v5 requires, but the pipeline demands 6 crossings.
- Crossing count is not a measure of how much real play happened: the same entries show a failed serve (no exchange at all) producing 5-12 crossings from a ball bouncing at the net, while real 4-contact rallies produce 3-4. At this range the count does not rank real above fake; raising or lowering min_crossings trades one for the other.
- 6 clips are fragmentation or boundary problems (IoU < 0.5), the known ADR-072 / PIC-55 class.

**Caveats.** Two excerpts of public tournament footage, 18 clips, all judged by one person, in-sample; the dot being "partly" on 6 means tracking is not always clean. The counted crossings are the image-row crossings the pipeline uses, which is what is under test.

**Next.** A different rally-evidence signal than image-row crossing count, with a bar fixed first, scored on these excerpts plus the failed-serve clips (false-alarm side) and the graded dev videos (cost side).

## 2026-10-13 (why yolo11x loses rallies) — It sees them as often as k14 does, but almost only on the near-camera side of the net row, so its crossings do not accumulate

**Why.** Operator asked why yolo11x lost rallies (pb_draft_cup recall 41% vs k14 59%). Descriptive analysis of the labelled rallies in the two 600 s excerpts, by which arm finds them (both 29, k14 only 8, yolo only 3, neither 15). All 8 "k14 only" rallies are in pb_draft_cup.

| Group | n | Median length | Ball seen: k14 / yolo | Tracked: k14 / yolo | Net crossings: k14 / yolo | Tracked points above the net row: k14 / yolo |
|---|---|---|---|---|---|---|
| Both find | 29 | 11.1 s | 45% / 50% | 40% / 48% | 10 / 10 | 66% / 49% |
| k14 only (yolo loses) | 8 | 7.2 s | 42% / 50% | 39% / 47% | 5 / 3 | 68% / 31% |
| yolo only | 3 | 7.7 s | 49% / 46% | 37% / 39% | 6 / 6 | 84% / 69% |
| Neither | 15 | 7.0 s | 41% / 37% | 33% / 36% | 4 / 4 | 78% / 52% |

**Reading.** YOLO does not lose these rallies by seeing the ball less: on the 8 it loses it sees and tracks the ball more often than k14 (50% vs 42% seen, 47% vs 39% tracked). It loses them because its tracked positions sit mostly below the net row (31% above vs 68% for k14), so there are fewer switches of side and the crossing count stays at 3 against k14's 5. "Above the net row" in the image is the far court plus high balls. The likely mechanism, not verified: a small far-court or high ball at 1280 input is the part a single-frame detector misses, and YOLO does well on the larger, near-camera ball. Caveats: 8 rallies, one video; the effect also shows in the "both" group (49% vs 66%), so it is a general lean, not just these eight.

**Consequence.** YOLO's cleaner detections are not a drop-in for k14 under a crossing-count rule; its blind half is the half the rule needs. Tiled or higher-resolution YOLO, or YOLO's detections used only where it is strong, are untested.

## 2026-10-14 (rally formation) — Lowering the crossing threshold or adding a band recovers 5 of 18 missed rallies but costs 17 points of precision; the segment filters were mis-specified for sparse tracks

**Why.** PIC-228 / PIC-48. The missed rallies are ordinary 4-8 s rallies with 2-4 image-row crossings that the "at least 6 crossings" rule cuts, and a failed serve gets 5-12 jitter crossings from a bouncing ball (2026-10-13 entries). Is there a better rule for forming a rally from the same tracked ball? `scripts/eval_rally_formation.py`; arms, sets and bar committed (`d9ae1d0`) before the run; CPU only.

**Arms (fixed before running).** R0 current (band 0, min 6); E1 band 30 px, min 4; E2 band 15 px, min 4; S1 R0 + the tracker's `min_seg_frames` 8 / `min_seg_span` 60 px; S2 E1 + the same filters; A1 k14-and-yolo11x agreement-only frames, min 4 (brickwall excerpts only, not gated).

**Sets.** MISSED: the 18 labelled rallies R0 misses (two 600 s excerpts). PGC: the 30 judged fresh clips (15 real, 12 not a rally, 3 serve-and-return). DEV: the four graded videos pooled (precision and recall at IoU >= 0.5).

**Bar.** HELPS only if: recovers >= 6 of 18; loses at most 1 of the 15 real PGC clips; DEV recall >= R0 - 0.02 and precision >= R0 - 0.03.

| Arm | Missed recovered (of 18) | PGC real kept (of 15) | PGC non-rally removed (of 15) | DEV precision | DEV recall |
|---|---|---|---|---|---|
| R0 | 0 | 15 | 0 | 74.2% | 45.9% |
| E1 (band 30, min 4) | 5 | 11 | 1 | 41.3% | 25.8% |
| E2 (band 15, min 4) | 5 | 15 | 0 | 57.4% | 47.9% |
| S1 (R0 + segment filters) | 0 | 2 | 13 | 31.4% | 5.7% |
| S2 (E1 + filters) | 2 | 3 | 14 | 24.4% | 5.2% |
| A1 (agreement only) | 0 | | | | |

**Result: no arm helps.** E2 comes closest and shows the trade: it recovers 5 of 18 and keeps every real PGC clip, but pooled DEV precision falls 74.2% to 57.4% (bar: not below 71.2%) and it removes none of the non-rally clips. E1's band costs real rallies (4 of 15 lost, DEV recall 26%).

**S1 and S2 were mis-specified, so they say nothing about resting balls.** `track_ball`'s segment filters act on maximal runs of consecutive accepted frames. With the ball accepted on about 40% of frames, runs are short: on brickwall-SEMI's first 600 s the median run is 3 frames and only 21% of the 1044 runs reach 8 frames, so `min_seg_frames` 8 deletes most of the track. A usable "ball at rest" filter would need to bridge gaps, which the existing code does not. Not re-run with other values: these sets are the test.

**A1** recovered nothing: agreement frames are sparse (25-36% of in-rally frames).

**Reading.** On these sets, forming rallies from image-row crossings has a fixed trade: every variant that recovers more of the short rallies adds false rallies in proportion. That matches the earlier finding that the count is not informative at the 3-6 range. Whatever evidence of a rally replaces it must carry information the net-row crossings do not (real travel between the ends of the court in court coordinates, or contacts), not a different threshold on the same counter.

**Caveats.** DEV baseline here is the four graded videos pooled over their whole length (R0 recall 45.9%), not the 600 s excerpts used elsewhere (67%); comparisons are within this table. PGC clips are by construction all detected by R0.

## 2026-10-14 (ship-only-the-best guardrail) — On PGC field footage the shipped 0-100 score and per-session top-N do not separate real rallies from false ones; precision stays near 50% at every cut-off

**Why.** The operator wants a reliable guardrail against false positives before the data exists for a learned model, and asked whether "9 in 10 shipped clips are real" is realistic. That number had no evidence behind it; this run measures what score-based selection actually delivers on field footage. Public footage (brickwall etc.) is stronger play and flatters the 73% / 67% figures.

**Method.** `scripts/eval_topn_precision.py`. The 30 judged PGC clips (15 real, 3 serve-and-return only, 12 not a rally; verdicts from playback). Every rally detected in the 8 fresh segments (68 total) is scored with the shipped fixed 0-100 score (`score_segments`); detection is the shipped rule (gap 3.0 s, min 6 crossings). Precision of what is kept at each score cut-off and at each per-session top-N. Descriptive, no pass/fail bar (the point was to learn what bar is realistic).

| Score >= | Kept of 30 | Real kept (of 15) | Precision (real only) | Precision (serve+return counted) |
|---|---|---|---|---|
| 0 | 30 | 15 | 50% | 60% |
| 40 | 29 | 14 | 48% | 59% |
| 50 | 21 | 9 | 43% | 57% |
| 55 | 16 | 6 | 38% | 56% |
| 60 | 8 | 4 | 50% | 50% |

| Per-session top-N | Kept | Real kept (of 15) | Precision (real only) |
|---|---|---|---|
| 1 | 2 | 1 | 50% |
| 2 | 7 | 4 | 57% |
| 3 | 9 | 5 | 56% |
| 5 | 15 | 6 | 40% |
| 8 | 22 | 10 | 45% |

**Result.** Raising the cut-off throws away real clips about as fast as false ones. Precision does not climb above roughly 50-57% at any setting, and 4 of the top 8 judged clips by score are not rallies (failed serves score high: long, fast bouncing crossings). The score ranks highlights among real rallies (ADR-063/133, validated on graded public footage); it is not a rally-vs-not-rally filter on this footage.

**Consequence.** A score cut-off or top-N is not a guardrail for field footage. What is left before a learned model exists: human review of each clip before delivery, which also produces the labels. A "9 in 10" bar is not supported by anything measured.

**Caveats.** 30 judged clips, one venue, a sample ("near" and "rand" groups) of the 68 detected rallies, so every percentage above has a wide interval (one clip is 3 points). Verdicts are one operator's; agreement on what counts as a rally was about one in three in earlier labelling (project_labeling_noise_floor).

## 2026-10-14 (ship-only-the-best, public footage) — The same score cut-off and top-N reach 92-95% precision on the four graded public videos, against about 50% on PGC field footage

**Why.** Companion to the PGC run directly above: is the score a usable filter on the footage it was validated on?

**Method.** `scripts/eval_topn_precision_public.py`: the four graded videos (brickwall_30fps, pb_draft_cup, IMG_7744, brickwall-SEMI first 900 s), shipped detection, fixed 0-100 score, a detection counts as real when it matches a hand label at IoU >= 0.5. Pooled: 120 detections, 89 real (74%), 194 labelled rallies.

| Score >= | Kept | Precision | Recall (of 194 labelled) |
|---|---|---|---|
| 0 | 120 | 74% | 46% |
| 50 | 96 | 81% | 40% |
| 55 | 78 | 82% | 33% |
| 60 | 65 | 86% | 29% |
| 65 | 53 | 89% | 24% |

Top-N per video: top 3 = 92% (12 clips), top 5 = 95% (20), top 8 = 94% (32), top 12 = 94% (48).

**Reading.** Here the score does work as a filter: cutting low scorers raises precision steadily, and the top few per video are almost all real. On PGC the same rule left precision at 38-57% (previous entry). The difference is the footage: stronger players, long rallies, and failed serves are rarer, so the long-fast-bouncing look is mostly real rallies.

**Caveats.** Videos are 20-40 detections each; PGC sessions are 2-17, so per-video top-N is not the same quantity as per-session top-N. Public videos are also where the score's constants were tuned (ADR-133), so the margin is optimistic. Recall on IMG_7744 is low by construction (75 labelled, 23 detected).

## 2026-10-14 (bounce check, no labels) — On the 38 pilot clips the bounce finder yields about 0.26 candidates per net crossing on both PGC and public footage; the ball is tracked on about 43% of frames

**Why.** Before spending an hour hand-labelling bounces, look at what the system produces on the clips that would be labelled. Proxy only: with no ground truth this cannot give recall or precision.

**Method.** `scripts/check_bounce_candidates.py` on `eval/labels/bounces/sample.json` (18 PGC, 20 public). Per clip: tracked share of frames, longest blind stretch, bounce candidates from `serve_bounce_probe.candidates` (rules unchanged), candidates inside the court +-3 ft, and net crossings.

| Set | Clips | Mean tracked share | Mean longest blind | Candidates (on court) | Crossings | Candidates per crossing |
|---|---|---|---|---|---|---|
| PGC | 18 | 43% | 1.0 s | 35 (35) | 135 | 0.26 |
| Public | 20 | 42% | 1.2 s | 57 (48) | 209 | 0.27 |

**Reading.** A rally that crosses the net N times has about N flights, and most end in a bounce, though volleys (common at the kitchen) end in none and crossings include jitter. Even allowing for that, 0.26 per crossing says the finder sees only a fraction of the bounces; the 1-1.2 s longest blind stretch is as long as a typical flight, so a bounce can sit entirely inside a gap. PGC is no worse than public on these proxies, which fits the earlier finding that it is the ball not being tracked, not the player level, that limits this. Every PGC candidate is on court; 9 of 57 public candidates are not, so the finder also produces some noise on public footage.

**Does not show.** How many real bounces exist, how many candidates are real, or the court error. Those need the hand labels (`label_bounce_web.py`).

## 2026-10-15 (bounce pilot, PGC, hand labels) — The bounce finder recovers 14% of 42 hand-labelled bounces on 18 PGC clips against a 40% bar; the ball is tracked at 74% of them, so the loss is in the finder, mostly because too few tracked points surround the bounce

**Why.** The pilot's question: is a zone-level landing map a near-term feature? The pass bar was fixed in `scripts/eval_bounce_recovery.py` before any label existed: tracked >= 50%, found >= 40%, near-half median court error <= 1.5 ft.

**Method.** The 18 PGC clips of `eval/labels/bounces/sample.json`, cut to `clips/bounce_pilot/` (re-encoded, 30 fps) and labelled blind in a local CVAT (points, one per bounce; replaces `label_bounce_web.py` for this run). 42 bounces, 2.3 per clip. Completeness is the operator's word: no clip was re-checked by a second pass, and a spot-check of the two sparsest clips (pgc-303, pgc-327) added nothing. Labels read straight from CVAT's database (`scripts/cvat_to_bounce_labels.py`), clip frame -> source frame = ceil(start x 30) + i. Scored with `eval_bounce_recovery.py` (+-3 frames, 15 px; IoU is not involved). Detections: the k14 `cache/fresh/*.csv` of the PGC sample, default finder rules.

| Group | n | seen | tracked | found | median court error (found) |
|---|---|---|---|---|---|
| PGC all | 42 | 81% | 74% | **14%** (6) | 0.28 ft |
| near half | 15 | 73% | 67% | 7% (1) | n=1, not meaningful |
| far half | 27 | 85% | 78% | 19% (5) | 0.93 ft |

**BAR (PGC): tracked 74% (pass), found 14% (FAIL), near-half error not assessable (1 found).** The finder also emitted 35 candidates inside these clips; 6 match a label.

**Why the 36 misses.** For each, the first rule that rejected it (`serve_bounce_probe.candidates`: needs >= 2 tracked points in each of the 6 frames before and after, the point to be the lowest in that window, and an 8 px dip):

| Reason | Bounces |
|---|---|
| Ball not tracked within 3 frames of the bounce | 11 |
| Tracked, but fewer than 2 tracked points before or after within 6 frames | 16 |
| Tracked, but not the lowest point in +-6 frames (track keeps going down) | 8 |
| Dip under 8 px | 1 |

The reading is not "the finder is bad on tracked bounces": tracked-at-the-bounce is 74%, but the rule also needs a short run of tracked points on both sides, and the ball is tracked on only about 43% of frames, so gaps around the bounce kill 16 more. Detection density, not the rule's shape, is the main cause.

**Exploratory: loosening the rule (tuned on the same labels, not shipped).**

| span (frames) | min points each side | min dip (px) | found / 42 | candidates | matching a label |
|---|---|---|---|---|---|
| 6 | 2 | 8 | 6 (14%) | 35 | 6 (17%) |
| 6 | 1 | 8 | 8 (19%) | 46 | 8 (17%) |
| 10 | 1 | 8 | 9 (21%) | 44 | 9 (20%) |
| 10 | 1 | 4 | 10 (24%) | 47 | 10 (21%) |
| 15 | 1 | 4 | 9 (21%) | 50 | 9 (18%) |

No setting gets near 40%, and about four in five candidates match no label, so loosening trades a little recall for no precision. This is optimistic by construction (parameters chosen against the scoring labels).

**Unselected cross-check (one 3-minute PGC chunk, eda301d9 2026-09-25 08:21 session-000, 33 bounces, not a pilot clip).** Camera calibration borrowed from the same camera's 10:01 recording (`365c798c`), so court-error figures there are weak. Seen 55%, tracked 48%, found 15%; 7 of 18 candidates match a label. Tracked coverage at bounces is 74% in the curated pilot clips versus 48% here: the selection effect, since the pilot clips are rallies the system had already flagged and a person judged real.

**Caveats.** 42 bounces, 18 clips, one venue, default rules, single labeller. Labels not independently re-marked, so the "unmatched candidates" may include unmarked bounces. Paddle contacts also reverse the ball in image y; whether the unmatched candidates are mostly hits was not checked. Court errors for 6 matches are not an estimate of anything.

**Does not show.** Whether a better tracker (denser detections) would clear the bar, how many unmatched candidates are real bounces, or line-call accuracy.

## 2026-10-15 (bounce pilot, tile arm) — Running k14 on two zoomed tiles finds 19 of 42 hand-labelled PGC bounces (45%) against 8 (19%) for the whole frame: clears the 40% bar, driven by the far half of the court

**Why.** The entry above found the loss was mostly thin tracking around the bounce, not the finder's rule. `infer_tile_k14.py` (2026-10-13) made k14 see the ball more often on public excerpts but hurt rally precision there; nobody had tried it on bounces. Rule and bar were committed before the run (`ff40b10`): clears the bar at >= 17 of 42 found, informative gain at >= 12, no help below.

**Method.** Both arms run on the 18 cut clips in `clips/bounce_pilot/` (so like for like, not the cached full-session detections): `base` = `scripts/pod_infer.py`, whole frame, court mask; `tile` = `scripts/infer_tile_k14.py`, two 60%-width overlapping tiles, rule unchanged. Same k14 weights, same per-clip calibration, same tracker and finder rules. Same 42 labels, +-3 frames and 15 px. `scripts/eval_bounce_tile.py`.

| Arm | Frames with a detection | Seen | Tracked | Found | Candidates in clips | Matching a label | Median court error (found) |
|---|---|---|---|---|---|---|---|
| base | 36% | 86% | 64% | **8 (19%)** | 17 | 10 | 1.12 ft |
| tile | 37% | 86% | 83% | **19 (45%)** | 28 | 20 | 0.71 ft |

**VERDICT: clears the bar** (>= 40%).

**How robust.** Of the 42 bounces: found by both 5, tile only 14, base only 3, neither 20 (the discordant 14 vs 3 is unlikely to be chance, sign test p about 0.01). By half of the court: far 7 -> 16 of 27, near 1 -> 3 of 15. By clip: tile finds more in 7, fewer in 3, the same in 8.

**Reading.** The raw detection rate barely moves (36% -> 37%, "seen" 86% in both), but the detections the tile arm makes are the ones the tracker accepts: tracked at the bounce rises 64% -> 83%, and the far half of the court, where the ball is smallest, gains most. So more consecutive usable points around a bounce, not more detections overall, is what the finder needed. Zooming is the cheapest lever found so far; a longer frame stack (retraining) was not tested.

**Caveats.** Same 42 labels and 18 clips that motivated the hypothesis, one venue, one labeller (completeness is the operator's word); the arm itself was not tuned on them. The base arm here (19% found, 17 candidates) is not the same run as the cached full-session detections in the entry above (14% found, 35 candidates), because the clips are re-encoded and the tracker starts fresh at each clip; the two arms here are comparable with each other, not with that number. The tile arm costs two network passes per frame, and on public footage it raised false rallies (2026-10-13), so it is a candidate for a bounce pass over already-detected rallies only, not a drop-in replacement for the shipped detector. Near-half evidence is 15 bounces. Court error is measured only on the found ones (8 and 19).

**Does not show.** Whether it holds on unselected stretches or a second camera, whether the unmatched candidates (8 of 28) are real bounces or paddle contacts, line-call accuracy, or the cost and latency in production.

## 2026-10-15 (bounce pilot, tile arm, unselected chunk) — On one continuous 3-minute PGC chunk the tile arm finds 14 of 33 hand-labelled bounces (42%) against 5 (15%) for the whole frame: the gain holds, at the bar's edge

**Why.** The 18 pilot clips are rallies the system had already flagged and a person judged real, and they are where the tile hypothesis came from (entry above). One continuous stretch, with every bounce the operator saw marked, is not selected that way.

**Method.** `eda301d9` 2026-09-25 08:21 `session-000.mkv`, 5,390 frames, 33 bounces labelled in CVAT (the first labelled video, `eval/labels/bounces/cvat_eda301d9_0925T0821_s000.json`). Base = the existing `pod_infer.py` detections of the same video; tile = `infer_tile_k14.py`, rule unchanged. Calibration borrowed from the same camera's 10:01 recording (`365c798c`), used for the court mask and gate in both arms. Rule and bar committed before the run (`da66c31`): holds at >= 14 of 33. `scripts/eval_bounce_tile_chunk.py`.

| Arm | Seen | Tracked | Found | Candidates | Matching a label | Median court error (found) |
|---|---|---|---|---|---|---|
| base | 55% | 48% | **5 (15%)** | 18 | 7 | 0.20 ft |
| tile | 88% | 85% | **14 (42%)** | 37 | 17 | 0.20 ft |

**VERDICT: holds** (>= 40%), by one bounce: 14 is the bar's minimum.

**How robust.** Found by both 5, tile only 9, base only 0. Across the video in thirds: 5 / 5 / 4 found by the tile arm against 4 / 1 / 0 for base, so it is not one stretch. Unlike the pilot clips, here the tile arm also lifts how often the ball is seen at all (55% -> 88%): this footage is harder for the whole-frame detector.

**Caveats.** Single chunk, single camera, single labeller; the result sits exactly at the bar, so a count of 13 would have read "partly holds". The calibration is borrowed, so court error is weak and the mask could clip the ball if the camera moved between recordings (it affects both arms alike). 20 of 37 tile candidates match no label: unmarked bounces, paddle contacts or noise, not separated. The two bounce tests were designed by the person who saw the first.

**Does not show.** A second camera or venue, unlabelled-bounce rate (completeness is the operator's word), runtime cost, or what the extra candidates are.

## 2026-10-15 (bounce pilot, review of the tile arm's unmatched candidates) — Of the 20 tile candidates that matched no label, 6 were real bounces the operator had not marked and 13 were paddle hits; the finder cannot tell the two apart, and the labels were about 85% complete

**Why.** The tile arm on the unselected chunk (entry above) had 37 candidates and 20 matched no label. Unmatched could mean unmarked bounces, hits, or noise, which changes both precision and the labels' completeness.

**Method.** Each of the 20 was cut to a 3 s clip (`clips/candidate_review/`, git-ignored) with a red box on the candidate for 3 frames, loaded as CVAT tasks, and tagged by the operator after watching it: `bounce`, `paddle_hit`, `not_ball`, `unsure`, one tag on the box's frame. Not blind by design: the box shows the finder's guess. Tags read from CVAT's database. Candidate list and clip frames in `cache/bounce_pilot/candidate_review.json`.

| Operator's tag | Candidates | Which |
|---|---|---|
| bounce | 6 | 9, 12, 13, 14, 18, 20 |
| paddle_hit | 13 | 1-6 (all the first 300 frames, before any labelled bounce), 7, 8, 10, 11, 16, 17, 19 |
| not_ball | 1 | 15 |

**What it changes.**
- **Labels were incomplete by at least 6**: 33 marked + 6 found = 39, so the operator marked about 85% of what was there (a floor: only tile candidates were reviewed).
- **The tile arm's precision is higher than 17 of 37**: counting the 17 matched ones as bounces, 23 of 37 candidates (62%) are real bounces. 13 of 37 (35%) are paddle hits, which reverse the ball in image y like a bounce does. Whether any of the 17 matched ones are hits was not reviewed.
- **Recall on the augmented set**: tile 20 of 39 (51%), whole frame 6 of 39 (15%; it also had candidate 20). This is biased toward the tile arm by construction (the 6 were added because the tile arm produced them), so the pre-registered result stays 14 of 33 on the original labels.

**Reading.** The finder's main precision problem is hits, not noise: only 1 of 20 was not the ball (clip 7 was tagged after the first tally: paddle_hit). A bounce needs a different cue from "ball lowest in the window" (a paddle in contact, or the ball's speed change, or a player nearby) to be told from a hit.

**Caveats.** One operator, one chunk, judged by playback at the box; the "bounce" calls were not repeated or second-checked.

**Does not show.** How many of the 17 matched candidates are hits, whether a hit/bounce separator is feasible, or the labelled-bounce completeness on the 18 pilot clips (not reviewed).

## 2026-10-15 (audio check, bounce vs paddle hit) — The recording's audio does not separate a bounce from a paddle hit: only 32% of the 19 tagged events show a sound above the hall noise (random times: 24%), and no feature separates the classes

**Why.** The ball track cannot tell a bounce from a paddle hit (candidate review above: 6 bounces, 13 hits). The PGC recording has a 16 kHz mono audio track (`pcm_mulaw`), and impact sounds need no ball track.

**Method.** `scripts/eval_audio_hit_vs_bounce.py`, rule and bar committed before the run (`21c5566`). For each of the 19 tagged candidate events (6 bounce, 13 paddle_hit; the not_ball excluded): audio high-passed at 300 Hz, 10 ms RMS envelope; R = peak envelope in +-0.15 s of the candidate time over the median envelope in +-1.5 s; "has a sound" if R >= 4. Spectral centroid and high-frequency share at the peak. The 17 matched candidates were held out and not read.

| | Result | Bar |
|---|---|---|
| Events with a sound (R >= 4) | 32% | >= 80% |
| Random times with R >= 4 | 24% | <= 40% (passes) |
| Best single feature (centroid) AUC, bounce vs hit | 0.60 | >= 0.85 or <= 0.15 |
| Median distance of the envelope peak from the candidate | 98 ms (about the window's edge) | n/a |

**FAIL on (a) and (b).** The held-out confirmation (c) was not run.

**Diagnostics after the fail (exploratory, not part of the bar).**
- The audio is loud and not silent: RMS 0.16, 99th-percentile envelope 0.59. It is dominated by hall noise, not by impacts.
- A lag scan from -0.6 to +0.8 s around the **33 original bounce labels** (independent of the 19 tags) shows no onset at any lag: R >= 4 for at most 27% of labels (13% at random times), and below random at +0.1 to +0.3 s. So a ball bouncing on the floor is not audible in this recording, and there is no constant audio/video offset that would rescue it.
- On the 19 tagged events, a mild rise appears at +0.1 to +0.4 s (31% with R >= 4 for hits, 17-33% for bounces, against 12-16% at random), but it is the same for both classes and n is 13 and 6, so it does not separate them.

**Reading.** Audio from this camera is not a usable cue for bounces, and not a bounce/hit separator. The microphone is far from the court and the hall is loud. Venue audio was not tested at any other distance or with a mic near the court.

**Caveats.** One chunk, one camera, 19 events; audio/video sync from the container (start times 0) not independently verified, though the lag scan above found nothing at any lag. A better microphone, or per-frequency-band noise reduction, was not tried.

**Does not show.** That audio could never work, only that this recording does not carry it.

## 2026-10-15 (motion check, bounce vs paddle hit) — Speed after the event divided by speed before separates 23 bounces from 13 hits (AUC 0.88, leave-one-out accuracy 83%); passes the registered bar, with no held-out data

**Why.** The tile arm's candidates are a mix of bounces and hits that the ball track alone cannot tell apart (and the audio could not: entry above). The operator tagged all 37 candidates in CVAT: 23 bounce (17 matched to labels, 6 unmarked), 13 paddle_hit, 1 not_ball. A bounce loses energy; a paddle usually adds it.

**Method.** `scripts/eval_motion_hit_vs_bounce.py`, features and bar committed before the run (`2f40f7b`). Tile-arm tracked points of the unselected chunk (eda301d9 2026-09-25 08:21 session-000); at each candidate, a line fitted to the 8 frames before and after gives (vx, vy) per side; four features. Bar: features computable for >= 80%, best feature AUC >= 0.85 or <= 0.15, label-shuffle p < 0.01 (the shuffle covers picking the best of four).

| Feature | Bounce median | Hit median | AUC (bounce > hit) |
|---|---|---|---|
| speed_ratio (speed out / speed in) | 0.72 | 1.13 | **0.12** |
| side_change | 0.12 | 0.33 | 0.29 |
| speed_out | 6.34 | 7.54 | 0.48 |
| turn_deg | 133 | 151 | 0.45 |

Coverage 36 of 36. Best feature `speed_ratio`, shuffle p = 0.0008. **All three parts of the bar pass.**

**What it looks like as a classifier** (exploratory; threshold not part of the bar). Leave-one-out accuracy 30 of 36 (83%; always saying "bounce" scores 64%). A single threshold at 0.95 catches 11 of 13 hits and keeps 20 of 23 bounces. The bounces above the line are 0.97, 1.39 and 2.46; the hits below it 0.75 and 0.84.

**Reading.** A hit makes the ball leave faster than it arrived (median ratio 1.13, up to 6.9); a bounce loses a quarter to a half of its speed (median 0.72). The ratio is a within-event quantity, which cancels most of the perspective effect on pixel speed. With it, the tile arm's 37 candidates would be pruned to roughly 20 bounces plus 2 hits plus 1 not-a-ball.

**Caveats.** All 36 events come from one 3-minute chunk of one camera and one court, tagged by one operator who also watched the clips knowing the box was the finder's guess. n is 23 vs 13, and the threshold and the "best of four" are chosen on the same events (the leave-one-out and the shuffle test reduce but do not remove that). Speeds come from the same tracked points whose gaps limited the finder, so events with thin tracking around them are underrepresented by construction (36 of 36 had at least 3 points each side only because candidates require them).

**Does not show.** Whether it holds on a second chunk, camera or venue; how it behaves on hits by a ball near the net or volleys; what happens to bounces that the finder did not reach in the first place (14 of 33 found).

## 2026-10-15 (Test C) — A lower-threshold candidate pool chosen by a confidence + physics score loses most real rallies: FAIL, and the choice rule is not what changed the result

**Why.** PIC-226 / PIC-228. Test B gave the tracker 3 blobs cut at heatmap 0.5 and the real ball was often not among them. The operator's design: lower the cut so mid-confidence candidates exist, then choose by confidence x weight + proximity to the predicted path, imposter rejection, short coasting.

**Method.** Same 136 windows / 18 videos as Test B, re-inferred at threshold 0.25, up to 5 blobs (`scripts/infer_topk.py --thresh`, `run_topk_windows.py`, `cache/topk_t25/`). Variants and the pass rule were committed before the run (`c664dfb`, `scripts/validate_topk_c.py`, `scripts/track_associate.py`): C0 production; C1 pool + existing `track_ball`; C2 pool + score 0.5 confidence + 0.5 proximity; C3 C2 + constant-velocity Kalman, coast 3 frames.

| Variant | Graded dev lost (of 83) | Real field clips lost (of 60) | Scenery fakes removed (of 8) | Not-real removed (of 35) | Chance q1>q2 | Segments |
|---|---|---|---|---|---|---|
| C0 production | 0 | 0 | 0 | 0 | 0.615 | 184 |
| C1 pool, existing tracker | 20 | 38 | 4 | 25 | 0.562 | 176 |
| C2 + combined score | 19 | 39 | 4 | 25 | 0.563 | 176 |
| C3 + Kalman, coast 3 | 21 | 40 | 4 | 25 | 0.579 | 177 |

**Result: all FAIL** (rule: zero graded or real field clips lost, >= 4 of 8 scenery fakes removed, score not worse, fragmentation <= 10%). C0 reproduces Test B's V0 exactly (184 segments, 0 lost).

**What the pool looks like.** At 0.25 there are blobs in 89,091 frames against 44,158 at 0.5: 45k extra frames hold only a weak blob. 50% of blob frames have 2+ blobs (12% at 0.5). Rank 1 is unchanged for 93% of the frames that had a 0.5 blob (median shift 2 px).

**Reading (not verified clip by clip).** The three variants lose almost the same clips, so the choice rule (nearest, score, Kalman) is not what separates them from production; the pool is. Weak blobs on frames where the ball is absent give the tracker something to accept, and the extra accepted points change the crossing pattern enough that real rallies no longer match at IoU 0.5. It removes 4 of the 8 scenery fakes (202, 203, 207, 209) but at a cost of most real rallies.

**Does not show.** Whether a pool between 0.5 and 0.25 (say 0.4), or the association with a minimum-confidence floor per frame, would keep the real rallies; whether the lost clips are merged, shortened or split (not inspected); anything about bounces (the 18 bounce clips were not run).

## 2026-10-15 (Test D) — Whole-track scoring over 1.5 s windows removes all 8 scenery fakes and 28 of 35 not-real clips, but loses 25 of 60 real field clips and 33 of 83 graded rallies: FAIL

**Why.** PIC-226. Operator's idea: judge the track, not the dot. Fakes are pixel-locked or crawl; a real ball flies. Windows of 45 frames (step 15), flight pieces (>= 5 points, quadratic fit RMS <= 6 px, >= 80 px path, median >= 4 px/frame), a window is ball-like when >= 50% of its points are in flight pieces; points are dropped when every scored window holding them is not ball-like. Rules and bar committed before the run (`scripts/track_score_windows.py`, `scripts/validate_topk_d.py`); nothing tuned.

**Method.** Production top-1 at 0.5 tracked with `track_ball`, then window scoring; same 136 windows, 18 videos and pass rule as Tests B and C.

| Variant | Graded dev lost (of 83) | Real field clips lost (of 60) | Scenery fakes removed (of 8) | Not-real removed (of 35) | Chance q1>q2 | Segments |
|---|---|---|---|---|---|---|
| C0 production | 0 | 0 | 0 | 0 | 0.615 | 184 |
| D1 window scoring | 33 | 25 | **8** | **28** | **0.707** | 129 |

**Result: FAIL** (rules 1 and 2). It passes (3) scenery fakes, (4) score quality, (5) fragmentation.

**Reading.** First filter in this series that separates the fakes: all 8 scenery clips and 28 of 35 not-real clips go, and the surviving rallies rank better (0.615 -> 0.707). But it also removes about 40% of real rallies. Not checked: why. A likely cause (unverified) is that the ball is accepted on only about 40% of frames, so real flights often lack 5 close points and fail the "flight piece" test; the rule then treats a sparse real ball like a fake.

**Does not show.** Which of the five thresholds drives the real losses; whether looser pieces (more gap, fewer points) keep the real rallies and still drop the fakes; whether it holds out of sample. Changing the rules now would be tuning on the same windows, so any second version needs its own registered bar and a held-out set.

## 2026-10-15 (Test D2/D3) — Tuned window track scoring, cross-validated by session: loses 12 of 60 real field clips (was 25), removes 7 of 8 scenery fakes and 18 of 35 not-real clips: FAIL on the real-clip bar

**Why.** Test D1 separated the fakes but lost 40% of real rallies. Diagnosis of the dropped real rallies (points failing the flight test): poor quadratic fit 37%, fewer than 5 points in the piece 38%, short path 24%, speed 0% (never binds).

**Method.** Grid, split, selection rule and bar committed before each run. D2 (`scripts/tune_window_scoring.py`): tune on the 4 dev videos + 2 field sessions, test on 13 held-out field sessions. D3 (`scripts/tune_window_scoring_cv.py`): 14 field sessions in 5 folds by session; config chosen on dev + the other folds, scored on the held fold. 72 configs: fit RMS {6, 8, 12, 16} px, minimum piece {3, 4, 5} points, minimum path {40, 60, 80} px, ball-like share {0.3, 0.5}.

**D2 (flawed split).** The tune half held only 2 real field clips. Chosen (16, 4, 40, 0.3): dev losses 33 -> 3 of 83, but held-out field lost 12 of 58 real clips (D1: 25), fakes 2 of 2, not-real 11 of 27. Fail; the split let dev videos dominate the choice.

**D3 (cross-validated).** The same config, (RMS 16 px, piece >= 4 points, path >= 40 px, share 0.3), was chosen in all 5 folds.

| Held-out, summed over folds | Result | D3 bar |
|---|---|---|
| Real field clips lost | 12 of 60 | <= 3: FAIL |
| Graded dev rallies lost | 3 of 83 | <= 5: pass |
| Scenery fakes removed | 7 of 8 | >= 60%: pass |
| Not-real clips removed | 18 of 35 (51%) | >= 50%: pass |
| Segments | 98 -> 79 | |

**Result: FAIL** on real field clips. Loosening the flight test cut real field losses from 25 to 12 and kept most of the separation, but one real field clip in five is still removed.

**Does not show.** Which real clips are lost and whether they share a cause (not inspected); whether the config transfers to a second venue; whether any config can reach zero losses (the grid's best on tuning data still lost some). Fold sizes are small (0-5 fakes per fold), so the fakes figure is a count of 8, not a rate.

## 2026-10-15 (Test D4) — Scoring whole rallies instead of deleting points loses 1 of 60 real field clips and 0 of 83 graded rallies while removing 5 of 8 scenery fakes; fails the registered bar only on not-real removal (5 of 35)

**Why.** Point deletion (D1-D3) fragments real rallies: best cross-validated result lost 12 of 60 real field clips. D4 leaves tracking untouched and drops a detected rally whole when its flight score is low.

**Method.** `scripts/tune_rally_scoring_cv.py`, grid (72 configs), 5 session folds, selection rule and bar committed before the run. Flight score: mean over windows of the share of tracked points in flight pieces; drop when below T.

| Held-out, summed over 5 folds | Result | Bar |
|---|---|---|
| Real field clips lost | **1 of 60** | <= 3: pass |
| Graded dev rallies lost | **0 of 83** | <= 5: pass |
| Scenery fakes removed | **5 of 8** (62%) | >= 60%: pass |
| Not-real clips removed | **5 of 35** (14%) | >= 50%: **FAIL** |
| Rallies | 98 -> 92 | |

Config (W 45, gap 3, RMS 8 px, min piece 3 points, T 0.15) chosen in 4 of 5 folds; fold 1 chose W 90, gap 6.

**Result: FAIL on the registered bar** (not-real removal). Reading it honestly: the not-real criterion was inherited from D3 and counts failed serves, practice and serve-and-return clips, which contain a real ball in real flights; a dot filter was not built to remove them and does not. On the dot/light question (the 8 scenery fakes) with almost no real loss it is the best result in this series. That reading was made after seeing the result, so it is not a pass.

**Selection note.** The rule "fewest real lost" drives T to its minimum (0.15), the most conservative drop; the data cannot say whether a higher T would remove more fakes at similar cost because the selection never preferred it.

**Does not show.** Why the 3 unremoved scenery fakes survive; generalisation to a second venue (one venue, 14 sessions, 8 fakes, 3 of them in one fold); that it helps reels, since dots are a minority of the false rallies.

## 2026-10-16 (D4 at scale) — The frozen D4 filter drops 12 of 329 rallies on 36 new PGC sessions; 3 of the 12 are real rallies on the operator's final verdict (pass, exactly at the limit), 5 on the first pass (fail)

**Why.** PIC-226. D4 was tuned on 14 sessions with labelled fakes. Before turning it on, check on sessions it never saw that what it throws away is junk. Pre-registered in `scripts/scale_rally_scoring.py` (`8ee9cf8`) before inference ran.

**Method.** Frozen D4 config (W 45, gap 3, RMS 8 px, min piece 3, T 0.15), production detection (gap 3.0 s, >= 6 crossings, court wedge, `track_ball`). 37 new PGC sessions planned (every 2026-09-26 session + every 2026-09-25 session of camera de3d1953, `scripts/scale_plan.py`), 36 with a calibration match; 15 failed the 98% decode guard and were re-encoded to CFR first (`scripts/reencode_scale.py`). Every dropped rally (12, under the sample-40 cap) was cut to a clip and tagged by the operator from playback in local CVAT (project `scale-dropped-review`, `scripts/cvat_make_scale_review.py`). Verdicts: `eval/labels/scale_dropped_review.jsonl`.

**Bar.** Of the tagged dropped rallies (excluding unsure), >= 70% not_a_rally AND <= 3 real_rally (3 > 10% of 12). Drop rate > 25% = aggressive.

| | First pass | Final verdict |
|---|---|---|
| Not a rally | 6 | **9** (75%) |
| Real rally | 5 (d-03, 05, 07, 09, 11) | **3** (d-03, 05, 09) |
| Mixed / unclear | 1 (d-12, both tags) | 0 |
| Bar | **FAIL** (5 real; 55% junk) | **pass, at the limit** (3 real) |

Drop rate **4%** (12 of 329): not aggressive.

**The revision.** d-07, d-11 and d-12 were moved to not_a_rally on a second look, *after* the operator was told the first pass failed. The operator described them as "barely a rally" on the first pass too. The pass therefore rests on a post-result revision and sits exactly on the limit; it is not a comfortable pass.

**Flight score does not separate the two.** Real: 0.0, 0.087, 0.064. Not-a-rally: seven at 0.0-0.023 plus 0.100, 0.111, 0.120. A lower threshold would not have saved the real ones (d-03 scored 0.0). A post-hoc "cut at 0.05" reading floated on the first-pass tags disappears on the final ones.

**Does not show.** How many fakes D4 keeps (kept rallies were not reviewed), so nothing about whether it removes enough junk to matter in a reel; a second venue (all PGC); a second reviewer (one operator, and `project_labeling_noise_floor` says agreement on "is this a rally" is low).

**Conclusion.** On new sessions D4 is gentle (4% dropped) and what it drops is mostly junk, but it does drop real rallies at about the rate the bar allows (3 of 12, 3 of 329 detected, about 1%). Not enough on its own to switch on; no ADR.

## 2026-10-16 (bounce chunk 2) — On a second camera the tile arm finds 4 of 36 hand-labelled bounces (11%): DOES NOT HOLD; the track is captured by fixed glints on the court

**Why.** Chunk 1 (eda301d9, 3 min) cleared the 40% finding bar exactly (14 of 33) and gave the speed-ratio lead. A second camera/day was the registered next step before any ADR.

**Method.** `scripts/eval_bounce_chunk2.py find`, bar committed before scoring (`0be1848`). Chunk: c199a97c 2026-09-26 05:38 `session-002.mkv`, whole file (7,438 frames, 4.1 min), not chosen for rallies (the choice looked at its detected rallies only to check it had play). 36 bounces labelled by the operator in CVAT project `bounce-chunk2-pgc` (9 jobs of 900 frames), all jobs gone through; `eval/labels/bounces/cvat_c199a97c_0926T0538_s002.json`. Calibration borrowed from the same camera's recording 34fab44c (image-match 0.020).

| Arm | Seen | Tracked | Found | Candidates | Matching a label (frame) |
|---|---|---|---|---|---|
| base (whole frame) | 83% | 67% | 2 (6%) | 9 | 2 |
| tile (two zoomed halves) | 100% | 94% | **4 (11%)** | 20 | 7 |

**Result: DOES NOT HOLD** (bar: >= 40%; partly: 25-40% and more than base).

**Why (diagnosed after the result; a lead from track statistics plus one still frame, not confirmed by playback).** The "tracked" figure is inflated: it counts any tracked point within +-3 frames, and the tracker spends most of its time on fixed spots. Tile arm: about 1,270 of 2,306 tracked points sit within ~20 px of (925, 652), a pale streak on the court surface (likely a ceiling-light reflection), and 132 more at (1067, 553), another glint; 5 of the 20 candidates are at those spots. Base arm: 850 of 1,899 tracked points at (1080, 280), a white object on the back shutter. At the labelled bounce frames themselves a tracked point exists for only 15 of 36, median 110 px from the label. Where a candidate does sit at a real bounce, it agrees with the label within 5-20 px, so this is not a label alignment error.

**Reading.** On chunk 1 the limiter was sparse detection; here it is scenery capture, the PIC-226 failure class (fixed bright spots) that no ball-path filter has fixed for rallies either. The chunk 1 pass was one camera's result and does not transfer to this one. The speed-ratio check (Part B) is not run yet: 20 candidates, a quarter of them glints, are unlikely to give the >= 8 hits it needs.

**Does not show.** Whether removing fixed spots (a per-camera static-spot mask) would restore finding here; past scenery masks cost real rallies (the ball passes through masked areas), and for bounces the glint sits on the court, where bounces happen. Third camera (de3d1953) untested.

## 2026-10-16 (discarded ball points) — On bounce chunk 2 the tracker throws away the ball near 9 of 36 bounces (25%): WEAK case for "tracklets before commitment"; the bigger loss is downstream of the tracker

**Why.** Operator proposal: build short tracklets from all detections, drop stationary ones, judge ~1 s of trajectory, and only then commit (instead of `track_ball` committing frame by frame). That can only help where the detector saw the ball and the tracker discarded it. `scripts/check_discarded_ball_points.py`, definitions and bar committed before the run (`c3f36de`).

| Arm | Raw detections | Held by static cells (>= 100 hits in one 20 px cell) | Ball visible near a bounce (>= 3 non-static raw points, +-8 frames, 100 px) | Visible but discarded by the tracker |
|---|---|---|---|---|
| tile | 4,607 | 2,870 in 4 cells (62%) | 27 of 36 (75%) | **9 of 36 (25%)** |
| base | 2,825 | 1,731 in 6 cells (61%) | 16 of 36 (44%) | 4 of 36 (11%) |

**Result: WEAK** (bar: >= 30% worth building, 15-30% weak, < 15% no).

**Reading.** On this camera the zoomed detector does see the ball near three quarters of the bounces, and three fifths of everything it reports sits in four fixed spots. Tracklets-first could at most give back the 9 bounces the tracker discarded. For 18 bounces the tracker already held >= 3 ball points nearby, yet the finder found only 4 bounces in total: most of the loss is in the bounce finder working on that track, not in the tracker's choice. A plausible but unverified cause is the track interleaving glint points with ball points around the bounce, which breaks the local-low-point rule.

**Does not show.** Whether the 18 "tracked but not found" bounces fail because of glint points mixed into the track or for the chunk-1 reasons (too few points at the bounce itself, no local low point); not inspected.

## 2026-10-16 (overlay review) — Of 14 bounces the tracker held but the finder missed, glare sits in the track within +-10 frames of the bounce for 7, more than once for 2; the operator tagged 13 "glare_mixed" on a looser reading

**Why.** Entry above: for most chunk-2 bounces the tracker held ball points nearby and the finder still missed. Question: is the track interleaving glint points with ball points around the bounce (would favour tracklets-first), or is it sparse at the bounce, or fine?

**Method.** `scripts/make_bounce_overlay_review.py` (`96b7731`). The 14 chunk-2 bounces that were visible, not discarded and not found; 3-s clips with the tile-arm tracked point drawn per frame (green, red when in a static cell), a 6-frame trail and the labelled point. A mechanical call was locked before review (sha256 in the commit): glare_mixed >= 2 static tracked points within +-8 frames; sparse < 2 tracked points within +-3; else tracked_fine. Operator tagged each clip in CVAT project `bounce-chunk2-overlay`.

| | glare_mixed | tracked_fine | sparse | wrong_object |
|---|---|---|---|---|
| Operator | 13 | 1 | 0 | 0 |
| Mechanical (locked) | 2 | 11 | 1 | 0 |

Agreement 3 of 14.

**Why they disagree (counts from the same track).** Red (static) tracked frames within +-10 of the bounce: 0 in 7 clips, 1 in 4, 2-3 in 2 (b-01, b-10), plus b-13 with one at +9. Red anywhere in the 3-s clip: 13 of 14. The operator tagged on red anywhere in the clip; the instructions given during the review drifted ("any red" before "within +-10"), so the looser reading is the instructions' fault, not the reviewer's. The playback does confirm that the red spots are stationary floor dots and reflections, not the ball.

**Reading.** Glare is in nearly every 3-s stretch around these bounces, but the tracker sits on it within +-10 frames of the bounce in only half of them, usually for a single frame among 5-15 ball frames. That can explain at most half of these misses (and only if one outlier point is enough to break the finder's low-point rule); the other 7 have no glare near the bounce and still failed, so a second cause is in the finder itself.

**Does not show.** Whether one glint point near the bounce is in fact what breaks the finder; testable directly by removing static-cell points from the track and re-running the finder (not run).

## 2026-10-16 (glare removed before tracking) — Dropping the 4 fixed glare cells before the tracker lifts chunk-2 bounces found from 4 to 10 of 36: glare is a main cause (exactly at the bar), and still short of the 40% finding bar

**Method.** `scripts/check_static_removed_bounces.py`, bar committed before the run (`fd4b836`). Raw detections in static cells (20 px cells with >= 100 detections over the chunk; 4 cells on the tile arm) removed before `track_ball`; everything else unchanged. Bar on the tile arm: >= 10 found = main cause, 6-9 minor, <= 5 not the cause.

| Arm | Glare in: found | Glare removed: found | Candidates (in -> removed) | Candidates matching a label |
|---|---|---|---|---|
| tile | 4 of 36 | **10 of 36 (28%)** | 20 -> 27 | 7 -> 12 |
| base | 2 of 36 | 2 of 36 | 9 -> 8 | 2 -> 2 |

None of the 36 labelled bounces lies in a static cell, so the removal cost no labelled bounce here. "Glare in" reproduces the earlier 4 of 36.

**Result: MAIN CAUSE** (10, exactly at the line). The whole-frame arm does not move: it rarely sees the ball near these bounces (16 of 36), so there is little to unblock.

**Reading.** On this camera the glints were hiding real ball points from the tracker and corrupting the track near the bounce; removing them gives back 6 bounces. 26 are still missed, and 15 of 27 candidates match no label (hits or noise, not reviewed): the finder itself is the next limit, and the speed-ratio check would be the tool for the extra candidates. For rallies a similar pixel mask failed (2026-10-12: real rallies pass through masked spots); for bounces on this chunk no labelled bounce sat on a glint, but a bounce landing on a reflection would be lost by construction, and the 100-hit cell rule needs a whole session to find the spots.

**Does not show.** A second camera with glare; whether the same removal costs real rallies on this footage (the rally question is separate and has failed before in mask form); whether a dynamic version (drop a tracklet only while it is stationary, the operator's tracklets-first design) recovers as much without the by-construction loss.

## 2026-10-16 (Test E) — Tracklets-first still-site removal: bounces chunk 2 4 -> 6 of 36 (bar 10), chunk 1 unchanged 14; rallies lose 4 of 60 real field clips (bar 3) while removing 6 of 8 scenery fakes: FAIL, narrowly, and the glare mostly survives

**Why.** PIC-226. Operator's design: build short tracklets from all detections, drop stationary ones, then let the existing tracker choose. Unlike the fixed mask (entry above) it never drops points of a moving tracklet, so a ball flying over a reflection survives.

**Method.** `scripts/tracklets_first.py` (`drop_still`, 4 unit tests), `scripts/eval_tracklets_first.py`; one config fixed a priori (link 40 px/frame capped at 150, gap <= 5 frames; moving = tracklet diagonal > 12 px; a non-moving point is dropped when >= 5 other non-moving points lie within 12 px within +-90 frames), committed with the bar before scoring (`1f748dd`).

| | Production | Tracklets-first | Bar |
|---|---|---|---|
| Bounces chunk 2 (tile), found of 36 | 4 | **6** | >= 10: FAIL |
| Bounces chunk 1 (tile), found of 33 | 14 | 14 | >= 13: pass |
| Real field clips lost (of 60) | - | **4** | <= 3: FAIL |
| Graded dev rallies lost (of 83) | - | 2 | <= 5: pass |
| Scenery fakes removed (of 8) | - | 6 | reported |
| Not-real clips removed (of 35) | - | 11 | reported |
| Rallies | 184 | 176 | |

**Result: FAIL** on both parts, each by a small margin.

**Why it under-delivers on bounces (diagnosed after the result).** On chunk 2 the 4 static cells hold 2,870 detections before and 1,685 after: it removes only 41% of the glare. 1,599 of the 1,685 survivors sit in tracklets classed as moving: with glare on about half the frames, linking (nearest open tracklet within up to 150 px) chains glare points to ball and other points, the chain's extent exceeds 12 px, and the whole chain is exempt. The fixed mask removed all of it (4 -> 10). The flaw is in the per-tracklet "moving" exemption, not the idea of judging stillness dynamically.

**Rallies, read against D4** (reading after the result, so not a pass): D4 lost 1 of 60 real, removed 5 of 8 fakes and 5 of 35 not-real; Test E loses 4, removes 6 and 11. More removed, at a higher real cost, with only ~40% of the glare touched on the chunk inspected.

**Does not show.** A version that judges stillness per point or splits tracklets at still sites (the obvious fix) has not been run; it would need its own pre-registration, and chunk 2 has now been used for diagnosis, so its bounce number would no longer be clean: a third camera (de3d1953) would be the honest test.

## 2026-10-16 (Test E2) — Per-point still-site removal (v2): kills 87% of chunk-2 glare and all 8 scenery fakes, but costs 4 of 98 bounces on clean held-out footage (bar: at most 1) and 4 of 60 real field rallies (bar 3): FAIL

**Why.** PIC-226, the fix named in Test E: judge stillness per point, with no tracklet exemption; a glare-site point survives only on a straight moving path between neighbours 1-3 frames either side (`drop_still_v2`, 7 unit tests). Pre-registered at `bb8cf50` with bars; chunk 3 amended twice before any label or score (`a5145e2`, `20bf9e3`: multi-ball practice, then the Tapo camera's frame drops). Final chunk 3 = eda301d9 2026-09-26 05:38 session-000, minutes 2:00-6:00, calib 7358ef3f, CVAT project `bounce-chunk3c-pgc` (task 146), labelled exhaustively by the operator.

**Label export.** 99 point labels; one bounce was labelled twice across the 5-frame job overlap (frames 6268/6269, 2 px apart) and is kept once (rule added to the export after labelling, before scoring; any outcome of that pair moves the chunk-3 gap by at most 1 and cannot flip the verdict). 98 bounces, `eval/labels/bounces/cvat_eda301d9_0926T0538_s000_120-360.json`.

| | Production | v2 | Fixed mask | Bar |
|---|---|---|---|---|
| Chunk 3 (tile, held out), found of 98 | 34 | **30** | 34 | v2 >= production - 1 = 33: **FAIL** |
| Chunk 1 (tile), found of 33 | 14 | 13 | 14 | >= 13: pass |
| Chunk 2 (tile, used for diagnosis), found of 36 | 4 | 6 | 10 | reported |
| Real field clips lost (of 60) | - | **4** | | <= 3: **FAIL** |
| Graded dev rallies lost (of 83) | - | 5 | | <= 5: pass (at the limit) |
| Scenery fakes removed (of 8) | - | 8 | | reported |
| Not-real clips removed (of 35) | - | 13 | | reported |
| Rallies | 184 | 166 | | |

Static-cell share (20 px cells with >= 100 hits): chunk 3 0%, chunk 1 0%, chunk 2 62% (v2 removes 87% of it, vs 41% for v1). As stated in advance, with no glare chunk 3 is only a no-harm check, and v2 fails it.

**Result: FAIL** (chunk-3 no-harm and real field rallies).

**Why it harms on clean footage (diagnosed after the result).** On chunk 3 v2 drops 182 of 2,648 in-wedge detections (7%) with no glare present. All 4 lost bounces are slow, small ones: two soft bounces 12 frames apart near the kitchen at about (935, 468), a ball at (784, 475) and a ball dribbling at (1725, 945). The ball stays within ~12 px often enough over +-90 frames to count as a still site, and its neighbours are too close (span <= 12 px) to qualify as a moving path. The still-site test cannot tell a slow ball from a glint with these constants.

**Also seen.** Production finds 34 of 98 (35%) on this glare-free 9/26 stretch of eda301d9, against 14 of 33 (42%) on its 9/25 stretch and 4 of 36 on the glare-heavy c199a97c court: without glare, the existing finder is near the 40% finding bar.

**Does not show.** Whether a site-level test (a glint holds one spot for minutes; a slow ball for a second) would separate them; that would need its own pre-registration, and chunks 1-3 have now all been looked at. Not switched on; no ADR.

**Follow-up (same day, after the result; diagnosis, not a re-score).** All 4 real field clips v2 loses are on one glare court, 34fab44c (36% static-cell detections; it lost all 4 of its real clips). Clean field courts (13 sessions, 0% static) lost none; the dev losses are brickwall_30fps 1 (40% static), pb_draft_cup 2 (12%), IMG_7744 2 (0%). Inside the 4 lost clips v2 drops 369 of 794 detections, ~80% of them on fixed glare cells (back-shutter object near (1070, 290), court reflection near (930, 670)). Per clip: 69-75 s survives shifted (filter segment 65.4-74.1 s, IoU at the 0.5 edge); 350-355 s vanishes although only 18% of today's path there is glare (unexplained); 451-470 s and 494-521 s vanish, and 44% of today's path in each is on glare cells, i.e. production found them partly by following glare. Operator playback of 451-470 s (overlay video `clips/lost_rallies/34fab44c_lost4.mp4`): "half of the time the ring focuses on the wrong object", consistent with the 44%. Reading: on this court the real ball is weakly detected, and two of production's real rallies were found for the wrong reason; removing glare exposes that rather than cutting the ball.

## 2026-10-17 (Test J) — Jev (TypeSafe jev-1.14, image + Box) as a single-frame ball finder: matches k14 on the clean court (17 vs 18 of 33) but loses on the glare court (6 vs 13 of 36): FAIL

**Why.** PIC-226. Operator's idea: Jev gained image input and a Box (where-is-it) question on 2026-10-14; can it find the ball, and does it avoid the glare that captures k14? Pre-registered at `94c09f7` (`scripts/eval_jev_ball.py`) before any call. Images and Box are labelled prototype-grade by TypeSafe. Frames were sent to TypeSafe by the operator's own run (Claude Code's safety check blocked the agent from sending footage; the operator approved and ran it).

**Method.** Ground truth: the operator's hand-labelled bounce positions (ball visible at that frame). Chunk 2 (c199a97c 9/26 s002, heavy glare): all 36; chunk 3c (eda301d9 9/26 s000, no glare): every 3rd label, 33. Arms on the same frames: k14 tile-arm top-1; jev-A whole frame at 1568 px wide (Noul visible + Box); jev-B the frame in 4 full-resolution quarter tiles, a Choice picks the tile, then a Box on that tile. Hit = centre within 15 px of the label. Bar: the Jev arm with more total hits must reach k14 on chunk 2 and be within 10 points of k14 on chunk 3c.

| | k14 | jev-A (whole frame) | jev-B (tile, then box) |
|---|---|---|---|
| Chunk 2 (glare), hits of 36 | **13** | 1 | 6 |
| Chunk 3c (clean), hits of 33 | 18 | 4 | **17** |
| Chunk 2: picks on the 4 glare cells | 13 | 1 | 1 |
| Median miss distance, chunk 2 / 3c (px) | | 210 / 39 | 201 / 14 |

**Result: FAIL** (jev-B, the better arm: chunk 2 6 < 13; chunk 3c 17 vs 18 passes its half).

**What it shows.**
- On a clean court, Jev on single still frames, with no motion, finds the ball about as often as k14 does with three frames (17 vs 18). The whole-frame arm is far worse (4): the ball is too small at 1568 px; cutting into tiles is what works.
- Jev is not fooled by the court reflection that captures k14 (1 pick on glare cells vs 13), but it is fooled by other still, ball-like objects: 8 chunk-2 misses land on a lime-green disc lying near the near baseline and 8 on a sign/object on the back shutter (checked on a frame with all picks drawn). Same failure class as k14 (static look-alikes), different objects.
- Its Box confidence does not separate hits from misses (misses at 0.76-0.91 confidence exist on both chunks); its "ball visible" answer is ~0.94 almost everywhere.
- Cost and speed: jev-B ~8,400 input tokens and 0.6 s per frame (~$0.00035). A 2-hour session at 30 fps (216k frames) would be ~$76 and ~36 h sequential: not usable per frame, usable for sparse checks.

**Does not show.** Jev as a checker of k14's candidates (crop around each k14 detection: "is this the ball?"): k14 and Jev fail on different objects, so a vote could remove both kinds of look-alike. Not tested; would need its own pre-registration and fresh frames.

## 2026-10-17 (Test K) — Jev as a rally guardrail on 125 operator-judged clips: flags 17 of 37 not-real (bar 19) at the cost of 6 of 75 real (bar 3): FAIL narrowly; catches every ball-machine clip, none of the warm-ups

**Why.** PIC-226, operator's idea: use Jev (TypeSafe jev-1.14, image input) as a guardrail on detected rallies, "real point or practice?". Pre-registered at `1ac446f` (`scripts/eval_jev_rally.py`) before any call; Jev had never seen these clips. Run by the operator (frames go to TypeSafe).

**Method.** 125 PGC clips with playback verdicts (75 real, 37 not real, 13 serve + return only; the one "unsure" excluded). One call per clip: a contact sheet of 6 frames evenly spaced over the detected rally (2 x 3, 784 x 441 each). Noul "is this a real point of a game ...?" plus a Choice of kind (real point / practice / ball machine / failed serve / not play). Rule fixed in advance: flag when the Noul < 0.5. Bar: real flagged <= 3 of 75 and not-real flagged >= 19 of 37.

| | Flagged |
|---|---|
| Real (of 75) | **6** (bar <= 3) |
| Not real (of 37) | **17** (bar >= 19) |
| Serve + return only (of 13) | 0 (reported) |

**Result: FAIL**, narrowly on both halves.

**By reason (not-real flagged / total):** ball machine 6/6, not play 2/2, ball hit the net 2/2, feeding 1/1, serve out 1/1, serve only cut off 1/2, failed serve 1/5, not given 3/7, warm-up 0/5, warm-up/practice 0/3, practice 0/1, sunlight 0/1, tossed ball 0/1.

**Reading.**
- Strong where the scene itself shows it is not a game: all 6 ball-machine clips get 0.06-0.25 (basket and loose balls visible). Caveat: all 6 come from one session (c6a9136a).
- Blind to warm-ups: all 8 score 0.53-0.68, "real point". From six stills a warm-up rally looks like a point.
- Failed serves mostly missed (1 of 5), as expected: the difference is motion at the net, not visible in stills.
- 4 of the 6 real clips flagged sit at 0.47-0.49: the Noul's answers are compressed into roughly 0.4-0.7, so the 0.5 cut sits in a crowded band.
- Its Choice answer adds little: "not real point" flags real 4 / not-real 18, also short of the bar.
- Cost: ~6,000 input tokens and 0.4 s per clip, about $0.00025; well under $0.10 per session.

**Descriptive only (in-sample, cut-offs read after the result, not a pass):** at 0.4 it flags 1 of 75 real and 13 of 37 not-real (35%); at 0.3, 1 and 8.

**Does not show.** Whether a lower cut (e.g. 0.4) holds on clips it has not seen: needs fresh verdicts and its own pre-registration. Whether a ball-machine-only rule (scene shows a ball machine / basket) generalises beyond one session.

## 2026-10-17 (Test L) — Jev guardrail (real < 0.4) on 40 fresh, never-judged top-2 rallies: loses 0 of 23 real but removes only 5 of 13 not-real (bar half): FAIL; safe, but catches about a third

**Why.** PIC-226. Test K's in-sample curve suggested a 0.4 cut (1 of 75 real, 13 of 37 not-real); this is the held-out check, combined with the frozen pause rule. Pre-registered at `07ad81e` (`scripts/eval_guardrail_fresh.py`) after building the sample (key sha256 b00aad41...) and before any verdict or Jev call. The operator judged blind on the usual page; then ran Jev.

**Sample.** The 36 D4-scale sessions (no prior verdicts; the 12 D4-dropped rallies excluded). Per recording, the top 2 rallies by the shipped score (what a reel opens with): pool 60, seed-fixed random 40. Cameras: de3d1953 (Tapo) 23, eda301d9 12, c199a97c 5. Verdicts (`eval/labels/guardrail_fresh_verdicts.jsonl`): real 23, not a rally 13, very short 4. Clip 411 is "real" with the note "warming up", scored as given.

| | Real flagged (of 23) | Not-real flagged (of 13) | Very short flagged (of 4) |
|---|---|---|---|
| Jev < 0.4 | 0 | 5 | 1 |
| Pause rule | 0 | 1 | 0 |
| **Guardrail (either)** | **0** (limit 1: pass) | **5** (need 7: FAIL) | 1 |

**Result: FAIL** on the not-real half.

**By reason (flagged / total):** practice 2/2, coaching session 1/1, two failed serves 1/1, failed serve + ball toss 1/1; missed: warm-ups 0/5 (incl. "5 people on court, 3 talking", "random people on the court"), ball toss 0/1, failed serve + very short 0/1, only the serve 0/1.

**Reading.**
- Across Tests K and L the 0.4 cut is safe: 1 of 98 real clips flagged. It removes about a third of the junk (13 of 37 in-sample, 5 of 13 held out).
- Warm-ups are the blind spot again (0 of 13 across both tests): in six stills a warm-up looks like a point.
- Jev's scores are compressed: real 0.48-0.76, not-real 0.22-0.68 here. The classes overlap in 0.45-0.68, so no cut-off separates them well.
- The pause rule flagged 1 of 40, as stated in advance; it was not usefully tested.

**Does not show.** The effect on reels: if the top picks are ~34% junk (2026-10-12 top-5 check) and a third of it goes at ~1% real cost, the share of real clips would rise to roughly 74%. That is arithmetic, not a measurement.

## 2026-10-18 (Zone test) — Coarse bounce court map: found bounces land in the right zone (kitchen or deep, per side) 23 of 23 near, 28 of 29 far: PASS; but only 52 of 167 bounces are found and ~43% of finder picks are not bounces

**Why.** PIC-226, operator's question after the detection showcase page: can a 2D court map show bounce points? Ball flight is out of scope (a ball in the air cannot be placed on the floor from one camera). Coarse zones first, at the operator's choice. Pre-registered at `e2ca224` (`scripts/eval_bounce_zones.py`, 2 unit tests) before any zone result; finding counts and chunk-3c court errors were already known.

**Method.** Zones per side: deep (y < 15 / >= 29 ft) or kitchen (15-22 / 22-29 ft), x ignored, out-of-bounds counts as deep. Data: the three exhaustively labelled non-Tapo CVAT chunks (chunk 1 eda301d9 9/25, chunk 2 c199a97c 9/26 glare court, chunk 3c eda301d9 9/26), 167 marked bounces; the tiled k14 detections already used for them (not production); matching unchanged (+-3 frames, 15 px). Bar per side, pooled: right zone >= 80% of found bounces, >= 10 found.

| | marked | found | right zone |
|---|---|---|---|
| chunk 1 near | 33 | 14 | 14 |
| chunk 2 near / far | 15 / 21 | 0 / 4 | - / 4 |
| chunk 3c near / far | 51 / 47 | 9 / 25 | 9 / 24 |
| **pooled near** | 99 | **23** | **23 (100%), usable** |
| **pooled far** | 68 | **29** | **28 (97%), usable** |

Candidate precision (a pick within +-3 frames of any mark): chunk 1 17/37, chunk 2 7/20, chunk 3c 45/65; pooled 69/122 (57%). The one wrong zone: far deep marked, placed in far kitchen. Marks within 1 ft of a kitchen line or the net: 15 of 167 (9%). No far-kitchen bounce was found (chunk 1 labels are all near-side).

**Reading, and why the pass is weak.** "Found" already requires the pick to be within 15 px of the operator's mark, so a found bounce can only change zone when it sits within a few px of a line (on the far half 15 px is a few feet). With 9% of marks near a line, a high zone score was close to guaranteed by construction. The test confirms the court mapping adds no gross error; it says nothing new about the two real limits: (1) finding, 23% near and 43% far, below the 40% landing-map bar on the near half; (2) false picks, ~43% of finder candidates are not bounces, and those would appear on a map as dots with no real bounce behind them (their zones were not measured). Tiled detections, not production, two cameras, one venue.

**Next, if pursued.** A demo map is honest only with those two limits shown. The test that matters for a product map is precision of the dots on the map (operator judges each mapped dot from playback), not zone accuracy.

## 2026-10-17/18 (hand keypoint probe) — RTMPose whole-body puts hand points on the hand on 31 of 33 near and 36 of 36 far crops: PASS as registered; MediaPipe Hands finds almost nothing (7 of 40 near, 0 of 36 far): FAIL. Blinding was broken by RTM drawing every point, and far "on" says where the hand is, not its shape

**Why.** PIC-226, operator's idea: infer the paddle from hand keypoints (body is easy to find, the paddle is not). Pre-registered at `26be2b5` (`scripts/hand_keypoint_probe.py`) before any hand model ran. Expectation written in advance: far hands too small, near hands often cut off.

**Method.** 20 frames (1/3 and 2/3 of 10 seed-picked Test L real clips, no Tapo), 76 on-court players (yolov8x-pose boxes; 40 near, 36 far; median box height 240 px near, 114 px far). Per player a zoomed crop, RTMPose whole-body (rtmw-dw-x-l, hand points 91-132, drawn at score >= 0.3) and MediaPipe Hand Landmarker side by side, A/B shuffled. Operator judged each panel on / off / none / hid on a click page (answers in `cache/hand_probe/verdicts.txt`). Bar: "on" >= 70% of judged (not hid) per method per side, >= 8 judged.

| | judged | on | off | none | hid | verdict |
|---|---|---|---|---|---|---|
| RTM near | 33 | 31 (94%) | 2 | 0 | 7 | usable |
| RTM far | 36 | **36 (100%)** | 0 | 0 | 0 | usable |
| MP near | 40 | 7 (18%) | 0 | 33 | 0 | not usable |
| MP far | 36 | 0 | 1 | 35 | 0 | not usable |

**Caveats that limit the pass (stated before reading the result where marked).**
- *Blinding broken (disclosed before the review):* RTM scores run ~3-6, not 0-1, so the 0.3 cut draws all 42 points on every crop. The operator could tell which panel was RTM, and RTM can never score "none".
- *What "on" means on the far side:* far hands are about 8-10 px. 21 points on a hand that size form one blob at the hand; "on" there confirms the hand's location, not finger or wrist orientation. The body model already gives a wrist point, so the far-side pass may add little that is new.
- One operator, single frames, 76 players from 10 clips at one venue on two cameras. The hid counts differ between methods on the same crops (RTM near 7 hid, MP near 0), so "hid" was applied unevenly.

**Reading.** Expectation partly disproved: RTM finds near-side hands reliably and lands on far-side hands too. MediaPipe Hands, a hand-only model expecting large hands, is not usable at this camera distance. Whether hand points tell us anything about the paddle (angle, contact) was not tested: that is the next question, and on the far side the answer is likely limited by pixel count, not by the model.

## 2026-10-18 (hand-ball proximity) — A hand near the ball separates paddle hits from bounces on the 36 tagged events (AUC 0.95, p = 0.0001): PASS in-sample; the body model's wrist does as well (AUC 0.97), so hand points add nothing here

**Why.** PIC-226, operator: can we detect paddle hits? After the hand keypoint probe passed, the simplest use of hand points: is a hand close to the ball when the ball changes direction? Pre-registered at `00bbfd2` (`scripts/eval_hand_hit_vs_bounce.py`) before any hand or wrist point was computed on these events.

**Method.** The 36 operator-tagged finder candidates of chunk 1 (eda301d9 9/25 08:21 s000; 23 bounce, 13 paddle_hit), the same events as the speed-ratio check (whose result was known). Frames g-3..g+3; ball = tile-arm tracked point; on-court yolov8x-pose players; RTMPose whole-body hand points (all 42). hand_dist = min over frames and players of ball-to-nearest-hand distance / box height. wrist_dist (reported) = the same with yolov8x-pose wrists. Bar: coverage >= 80%, AUC(bounce > hit) >= 0.85, shuffle p < 0.01.

| | coverage | bounce median | hit median | AUC (bounce > hit) |
|---|---|---|---|---|
| **hand_dist** | 36/36 | 0.35 | 0.09 | **0.95** (p = 0.0001): PASS |
| wrist_dist (reported) | 36/36 | 0.35 | 0.15 | 0.97 |

Overlap on hand_dist: hits 0.00-0.15; bounces 0.06-0.97, with 4 bounces at or below 0.15. The speed-ratio cut (0.95) is wrong on 5 of these events; a mid-class cut on hand_dist (0.22) gets 3 of those 5 right (descriptive).

**Reading.** At a direction change, a hit has a player's hand within about a tenth of a body height of the ball; a bounce usually does not. The wrist point from the body model already gives this, so the hand model is not needed for hit detection at this level; the extra model only matters if paddle angle or contact detail is wanted later. Ball motion (speed ratio) and player proximity are separate cues and partly fix each other's errors.

**Caveats.** In-sample: one 3-minute chunk, one camera, one operator, 23 vs 13. Bounces close to a hand in the image (a ball landing next to a player's feet on the far side, where a body is short) are the expected failure; 4 bounces sit inside the hit range. Covers only direction changes the finder already found: hits the tracker never sees are not counted, and hit recall was never measured.

**Next.** Held-out confirmation for both cues: the 28 untagged events in CVAT project 5 (pre-registered transfer test `ce54d9a` for the speed ratio; the same events serve this cue).

## 2026-10-18 (hit transfer tests) — Sorting the bounce finder's 25 new candidates into hit or bounce: the wrist rule keeps its signal (AUC 0.83) but misses the pre-set bar (72% correct = the always-"bounce" rate, 3 of 7 hits; bar 75%, 60%): FAIL; speed ratio has no signal (AUC 0.47): FAIL. Finding hits was not tested (there is no hit finder)

**Why.** PIC-226, can we detect paddle hits. Both cues passed in-sample on chunk 1's 36 events (speed ratio AUC 0.12 i.e. 0.88, 2026-10-15; wrist/hand proximity AUC 0.97/0.95, earlier today). Held-out check on the 28 tile-arm candidates of the 18 PGC pilot clips (CVAT project 5). Speed ratio: pre-registered 2026-10-15 at `ce54d9a` (`scripts/eval_motion_transfer.py`). Proximity: pre-registered at `87e767d` (`scripts/eval_proximity_transfer.py`, cut 0.25 fixed from chunk 1, wrist primary), predictions frozen before tagging (`9ef466a`, sha256 b14120af..., verified unchanged at scoring).

**Tags (operator, after watching each clip):** bounce 18, paddle_hit 7, not_ball 3, unsure 0. All 3 not_ball are the 3 events from camera de3d1953, so the primary (no Tapo) and all-28 sets have the same 25 bounce/hit events.

| | computable | correct | hits caught | bounces kept | AUC (bounce > hit) | verdict |
|---|---|---|---|---|---|---|
| **wrist < 0.25** (primary) | 25/25 | 72% (bar 75%) | 3/7 (bar 60%) | 15/18 | 0.83 (bar 0.75) | **FAIL** |
| hand < 0.22 (reported) | 25/25 | 68% | 3/7 | 14/18 | 0.79 | - |
| **speed ratio >= 0.95** | 22/25 | 64% (always "bounce": 77% of the 22) | 1/5 | 13/17 | **0.47** (bar <= 0.25; 0.5 = chance) | **FAIL** |

Cues together: they agree on 13 of 22 events, and are right on 10 of those 13.

**Reading.**
- The speed ratio does not transfer at all (AUC 0.47 = chance). The 2026-10-15 in-sample result (AUC 0.88 on one 3-minute chunk) was not a property of hits and bounces in general. Retire it as a hit cue.
- Proximity keeps its direction (AUC 0.83: hits are still nearer a wrist than bounces) but the fixed cut misses 4 of 7 hits, all at wrist distance 0.36-0.39, and 3 bounces fall below it (0.11, 0.18, 0.23; two in clip pgc-329). A weaker, real signal; not usable as a rule at this cut, and moving the cut now would be fitting to this sample.
- Why the 4 hits sit at 0.36-0.39 was not inspected (candidate frame offset from the contact, the hitting arm's wrist not the nearest point, or the paddle head being a body-height fraction from the wrist are possibilities, none checked).

**Caveats.** 7 hits is small; n = 25 from 18 short clips on two cameras; one operator who saw the finder's box. The candidates are only direction changes the finder found; hit recall is still unmeasured.

## 2026-10-18 (hit visibility, minute 1) — Of 22 paddle hits the operator marked in one minute, the detector sees the ball at 11, the tracker holds 9, and the bounce finder boxes 3; near-side hits are mostly invisible (4 of 11 seen)

**Why.** PIC-226. The hit-sorting tests only ever saw hits the bounce finder happened to box. First exhaustive hit marks, to measure how much of the hit problem is visible at all. Descriptive measurement, no bar.

**Method.** CVAT project 13 / task 147 (`scripts/cvat_make_hit_chunk.py`): chunk 3c (eda301d9 2026-09-26 05:38 s000), source 2:00-4:00, where every bounce is already marked. Operator marked every hit (serves included; ball clicked at contact, paddle if hidden). Minute 1 (task frames 0-1799) read and saved to `eval/labels/hits/cvat_eda301d9_0926T0538_s000_120-180.json`; minute 2 (jobs 181-183) held back unread for a finder test (only its per-job mark counts were seen: 12, 10, 0). Against the tile-arm detections of chunk 3c: seen = a raw detection within +-3 frames and 30 px of the mark; tracked = a tracker point there; both sides = >= 3 tracked points in the 8 frames before and after; boxed = a bounce-finder candidate there. Side: mark below the net line in the image = near.

| | hits | seen (raw) | tracked | tracked both sides | boxed by bounce finder |
|---|---|---|---|---|---|
| near | 11 | 4 | 3 | 2 | 2 |
| far | 11 | 7 | 6 | 6 | 1 |
| **all** | **22** | **11** | **9** | **8** | **3** |

Same minute: 24 marked bounces, 20 finder boxes.

**Reading.**
- The bounce finder boxes 3 of 22 hits (14%). Every earlier hit test drew from that sliver.
- Far side: the ball is tracked through 6 of 11 hits, but only 1 is boxed, consistent with the reasoning that a far hit turns the ball down the screen, the opposite of the dip the finder looks for (consistent, not proven). A finder for any sharp direction change could reach up to ~6 of 11 here.
- Near side: the ball is detected at only 4 of 11 hits. Near the camera the ball is fast, blurred and next to the player's body; this is a detection ceiling, which no hit rule built on the ball track can get past. A ball-free cue (arm swing timing) is the only route for these, and it is untested.
- Overall ceiling for any track-based hit finder on this minute: about 8 of 22 (tracked on both sides).

**Caveats.** One minute, 22 hits, one camera, tile-arm detections (not production). Near/far by the image net line is approximate for a ball in the air.

## 2026-10-19 (hit turn finder, held-out minute 2) — A hit finder built on the ball track (sharp turns and speed-ups, not dips) found 2 of 22 hits on new play, with 2 of 27 picks right: FAIL

**Why.** PIC-226. The bounce finder boxes a hit only when it looks like a dip (3 of 22 in minute 1). Next step from the hit visibility entry: flag any sharp change in the tracked ball's path and see how many hits that reaches.

**Method.** Pre-registered in `scripts/eval_hit_turn_finder.py` (`9f04a56`), rule fixed on minute 1, before minute 2's marks were read. At each tracked frame: incoming and outgoing velocity over 3 frames (4 or 5 if missing), both >= 2 px/frame; pick if the turn is >= 30 deg or the ball speeds up >= 1.8x; drop it if it is a dip (down then up, no sideways reversal); picks within 5 frames merge. Matching: +-3 frames and 30 px. Reachable = >= 3 tracked points in the 8 frames before and after the mark. Held-out data: minute 2 of CVAT task 147 (task frames 1800-3599), 22 hits, saved to `eval/labels/hits/cvat_eda301d9_0926T0538_s000_180-240.json`.

| | minute 1 (developed on) | minute 2 (held out) |
|---|---|---|
| hits marked (near / far) | 22 (11 / 11) | 22 (9 / 13) |
| reachable (near / far) | 8 (2 / 6) | 7 (0 / 7) |
| found by the turn finder | 7 | **2** |
| found, of reachable | 6 of 8 | **2 of 7** (bar 50%: FAIL) |
| boxed by the bounce finder | 3 | 1 (beats: PASS) |
| picks / on a hit / on a bounce | 32 / 7 / 5 | 27 / **2** (7%, bar 15%: FAIL) / 4 |

**Verdict: FAIL** (reach 2/7, precision 7%).

**Why the 5 reachable minute-2 hits were missed** (looked at after scoring, descriptive):
- 1822, 3305: the finder fired on the turn, but 5 and 2 frames early and about 50 px from the mark. The ball was moving 16-23 px a frame, so the 30 px window is about 1.5 frames wide for a fast ball. A wider window would also have changed minute 1; this was not pre-registered and does not change the verdict.
- 3037: a far-side hit that looked like a dip (down, then up the screen), so the bounce-shape filter threw it out.
- 2369: a gentle turn (22 deg, below 30).
- 3325: no tracked ball within 3 frames of contact.

**Reading.**
- Minute 1's 7 of 22 was fitted to those 22 hits. On new play the same rule found 2, so the finder did not transfer.
- Even with looser matching, precision stays poor (3 of 27 picks within 8 frames of a hit). Most picks are wobble in the track: segment ends, the ball slowing after a bounce, and tracker jumps.
- Near side: 0 of 9 hits were reachable in minute 2 (2 of 11 in minute 1). This confirms the detection ceiling: near-camera hits are mostly invisible to the ball detector.
- The bottleneck is the track around contact, not the rule. The ball is lost or jumps exactly where the paddle meets it. Finding hits needs either better ball tracking near the players or a cue that doesn't need the ball (wrist or arm swing).

**Caveats.** Two minutes, one camera, one court, tile-arm detections (not production); 7 reachable held-out hits is a small denominator.

## 2026-10-19 (arm-swing hit finder, held-out minute 2) — Peaks in a player's wrist speed found 12 of 22 hits on new play, including 4 of 9 near-side hits the ball tracker can't see; 22% of swings were hits, 4x chance: PASS (narrowly on every check)

**Why.** PIC-226, after ADR-156 (no hit finding from the ball track). A hit is a fast arm movement by the player next to the ball; pose sees it whether or not the ball is visible.

**Method.** Pre-registered in `scripts/eval_arm_swing_hits.py` (`2731988`), rule fixed on minute 1 and committed before running on minute 2. yolov8x-pose on every frame of chunk 3c 0-3599 (on-court players, cached in `cache/arm_swing/`), players linked frame to frame by feet position. Wrist speed = largest move of either wrist over 2 frames, per frame, in box heights. Swing = speed >= 0.06 and the peak within +-10 frames. A hit is found if a swing is within +-5 frames and the hit mark is inside that player's box grown by half a box height. Chance = the same swings shifted by +-15..150 frames. Minute 2's hit marks had already been read for the ball-track test, but this rule was not looked at against them before scoring.

| | minute 1 (developed on) | minute 2 (held out) | bar |
|---|---|---|---|
| hits found | 16 / 22 (73%) | **12 / 22 (55%)** | >= 50% PASS |
| near-side hits found | 7 / 11 | **4 / 9 (44%)** | >= 40% PASS |
| far-side hits found | 9 / 11 | 8 / 13 | |
| swings on a hit | 16 / 55 (29%) | **12 / 54 (22%)** | >= 20% PASS |
| hits found by time-shifted swings (chance) | 3.0 | 2.9 | real >= 3x: PASS (4.1x) |
| cut-off 0.08 (reported) | 12 found, 38% precise | 8 found, 35% | |
| cut-off 0.10 (reported) | 9 found, 47% | 7 found, 41% | |

**Verdict: PASS**, close to the line on every check (one hit fewer on either side would have failed found or near).

**Reading.**
- This is the first hit cue that reaches near-side hits: 4 of 9 on new play, against 0 of 9 for anything built on the ball track.
- Recall dropped from 16 to 12 on new play; precision dropped from 29% to 22%. Expect numbers like minute 2, not minute 1.
- About 3 in 4 swings are not hits: ready-position moves, practice swings, a player reacting without touching the ball, and swings assigned to the wrong player. It is a candidate generator, not a hit counter. The obvious next step is to combine it with the ball (a swing when the ball is near that player, or the ball changing direction just after), measured against the same 44 marks.
- Ball-track and swing cues fail in different places: the ball is visible mainly on the far side, swings show on both sides.

**Caveats.** Two minutes, 44 hits, one camera, one court, one operator. A narrow pass on 22 held-out hits; a third minute (or another court) is needed before relying on it.

## 2026-10-19 (swing + ball hit rule, held-out minute 3) — Arm swings kept only when the ball is in play and not far from the swinger found 18 of 27 new hits (near 7 of 12), and 56% of its picks were hits: PASS on all five checks; the swing rule alone also replicated (19/27, 37%)

**Why.** PIC-226. The swing rule passed narrowly on minute 2, but about 3 in 4 swings were not hits. The ball track can't find hits (ADR-156), but it can tell whether the ball is in play and whether it is far from the swinging player.

**Method.** Pre-registered in `scripts/eval_swing_ball_hits.py` (`8eaa84b`), rule fixed on minutes 1-2. It was committed, and the minute-3 poses computed, before the operator marked any minute-3 hit (CVAT task 148 had 0 marks at commit). Swings are as in `eval_arm_swing_hits.py`. A swing is kept if there are >= 3 tracked ball points within +-15 frames (in play), unless >= 2 tracked ball points within +-5 frames are all more than 0.5 box heights outside the player's box (ball far). A ball not seen near the swing does not veto. Matching: +-5 frames, mark inside the player box grown by half a box height. New data: chunk 3c minute 3 (source 4:00-5:00), 27 hits, saved to `eval/labels/hits/cvat_eda301d9_0926T0538_s000_240-300.json`.

| | minutes 1-2 (developed on) | **minute 3 (held out)** | bar |
|---|---|---|---|
| hits marked (near) | 44 (20) | 27 (12) | |
| swing + ball: hits found | 27 (61%) | **18 (67%)** | >= 45% PASS |
| swing + ball: near-side found | 11 / 20 | **7 / 12 (58%)** | >= 35% PASS |
| swing + ball: picks on a hit | 27 / 70 (39%) | **18 / 32 (56%)** | >= 30% PASS |
| swing alone: found / on a hit | 28 / 109 (26%) | 19 / 52 (37%) | better: PASS (loses 1 hit) |
| chance (time-shifted picks) | | 1.8 hits | real >= 3x: PASS (10x) |

**Replication.** The swing rule alone, against its own bar (found >= 50%, near >= 40%, precision >= 20%, >= 3x chance), passes on minute 3: 19/27 (70%), near 8/12, 37%, chance 2.4.

**Reading.**
- On new play, the system flags about two-thirds of hits (near side included), and more than half of what it flags is a real hit. That beats every earlier hit result by a wide margin, including the near side, which no ball-based rule reached.
- The ball check removes about 40% of the false swings (52 -> 32 picks) and costs 1 hit.
- Minute 3 came out better than minutes 1-2 on every count; that is likely variation in play (or a busier rally minute), not a reason to expect 56% everywhere. Minutes 1-3 together: 45 of 71 hits, 45 of 102 picks (44%).
- About 1 in 3 hits is still missed and about 4 in 9 picks are wrong. It is a hit candidate generator, good enough to drive a hit count or shot timeline with visible error, not a referee.

**Caveats.** One camera, one court, one session, three consecutive minutes, one operator. Tile-arm ball detections, not production. Nothing tested yet on the glare court or another venue.

## 2026-10-19 (swing + ball hit rule, production detections) — The frozen rule (ADR-157) run on the production ball track instead of the tile-arm one finds 36 of 71 hits (51%, down from 63%); precision holds at 45%

**Why.** The swing + ball rule was developed and tested on the sharper tile-arm detections (`cache/bounce_pilot/*.tile.csv`), not the pipeline's. Robustness check before relying on it: same frozen rule and params (`scripts/eval_swing_ball_hits.py`), same 71 hit marks (minutes 1-3), only the ball track swapped to the production scale pass (`cache/scale/eda301d9_2026-09-26T05-38-19_session-000.csv`, source-frame indexed, shifted by 3600 to chunk frames). Swings (pose) are identical; only the "ball in play / not far" gate sees a different ball track.

| all 3 minutes (71 hits, 32 near) | tile-arm | production |
|---|---|---|
| hits found | 45 (63%) | **36 (51%)** |
| near-side found | 18 / 32 | 16 / 32 |
| picks on a hit | 45 / 102 (44%) | 36 / 80 (45%) |
| tracked ball points, chunk 0-5399 | 1839 | 1146 |
| per minute (found) | 15 / 12 / 18 | 13 / 7 / 16 |

**Reading.**
- The rule degrades but does not break with the production detector: recall 63% -> 51%, precision unchanged (~45%). The loss is almost all recall, from the production track holding the ball through ~40% fewer frames, so the "in play" gate (>= 3 tracked points within +-15 frames) passes less often.
- Minute 2 fell most (12 -> 7); minute 3 held and even gained a near-side hit (7 -> 8). Variation by minute is large on these denominators.
- Precision holding means the gate still removes the right swings; it is recall that depends on detector quality.

**Caveats.** Same single court/session/operator as the tile result; this only swaps the detector. A better production ball track (or the tile-arm pass in the pipeline) would recover recall. Not pre-registered: a frozen-rule robustness check on existing labels, reported as such.

## 2026-10-19 (swing + ball hit rule, second court / glare) — The frozen rule (ADR-157) on a different camera and court finds 16 of 29 hits (55%, near 5/10), 33% of flags real, 7.6x chance: PASS on all four pre-registered checks

**Why.** The rule was built and tested entirely on the clean court (eda301d9). First run on a second camera and court: the glare court c199a97c 2026-09-26 05:38 session-002, where glare is the main cause of lost ball tracking (ADR-154). Tests whether the method is a quirk of one court.

**Method.** Pre-registered in `scripts/eval_swing_ball_glare.py` (`a5f0e4b`), committed while CVAT task 149 had 0 marks; rule and every parameter imported unchanged from `eval_arm_swing_hits.py` / `eval_swing_ball_hits.py`. Operator marked minutes 0-1 (session frames 0-3599, the two busiest; 25 marked bounces already present). 29 hits (13 + 16). Poses `cache/arm_swing/poses_chunk2_glare_0-3599.json`, computed before any mark existed. Scored on the tile-arm track (the detector the rule was tuned on); production track reported.

| glare court, minutes 0-1 (29 hits, 10 near) | tile-arm (gated) | production (reported) |
|---|---|---|
| swing + ball: hits found | **16 (55%)** | 15 (52%) |
| near-side found | 5 / 10 | 5 / 10 |
| picks on a hit | 17 / 51 (33%) | 17 / 57 (30%) |
| chance (time-shifted) | 2.1 (7.6x) | 2.1 |
| swing alone: found / precision | 21 / 29, 23 / 109 (21%) | — |

**Verdict: PASS** (found 55%, near 50%, precision 33%, 7.6x chance).

**Reading.**
- The method is not a quirk of the clean court: on a second camera and the harder glare court it lands in the same band (clean court held-out minute 3: 67% found, 56% precise; pooled clean court: 63%, 44%). Glare pulls recall and precision down a little, as expected, but every check clears.
- Pose makes more, shorter player tracks here (47 vs 27 on the clean court) from glare and occlusion; the finder still holds because swings are scored per track and gated by the ball.
- Production vs tile-arm is a smaller gap than on the clean court (15 vs 16), because on the glare court even the tile-arm ball track is already degraded.
- Both open checks from ADR-157 (another court, production detections) are now answered and passed.

**Caveats.** Still one venue, two courts, three sessions, one operator. The two courts share lighting and camera model; a different venue is untested. Hit marking remains the only ground truth.

## 2026-10-19 (hit accuracy levers, exploration) — The cheap precision lever (ball velocity-change at the swing) has no signal; wrist-speed magnitude AUC 0.68; ball-distance signal already consumed by the gate

**Why.** Before investing in a better hit finder, check whether accuracy can be raised by combining existing signals. Exploration only: pooled over all five already-scored minutes (clean minutes 1-3 + glare minutes 0-1, 153 kept swings, 62 on hits), not pre-registered, not a scored claim — the point is to avoid re-exploring dead levers.

**Findings (on kept swings, i.e. after the ball-in-play/not-far gate).**
- **Ball velocity-change at the swing: no signal.** A direction change (angle >= 30/45/60/90 deg) appears at the same rate in hit-swings and non-hit-swings (~15% vs ~15%), and is computable for only ~28% of swings — the ball is lost at contact. Same root cause as ADR-156. A ball-at-contact confirmation cannot work until the ball track survives contact.
- **Wrist-speed magnitude: AUC 0.68** (hit median 0.108 vs 0.075 box heights/frame). Modest, already exploited by the 0.06 threshold; raising it trades recall for precision monotonically (no free lunch).
- **Ball distance at the swing: AUC 0.50** among kept swings — the "not far" gate already consumed this signal; no residual.
- **The imprecise group is near-side, ball-unseen swings** (34 kept, 29% precision, 24 near-side) — and that is exactly the group giving near-side recall, which nothing else reaches. It cannot be tightened without discarding the method's one advantage.

**Reading.** Rule-tuning on current data is spent. Real accuracy gains need either (1) a ball track that survives contact near players (lifts recall and revives the ball-confirmation cue) — detector work, or (2) a learned classifier on pose features with more labeled hits than the current ~100 (several minutes, ideally a second venue). Recorded so these dead levers are not re-run.

## 2026-10-19 (highlight signals: do movement / swing activity help rank reels?) — Swing-activity rate adds ~+0.08 AUC over rally duration for picking highlight-worthy rallies (LEAD); player movement does not

**Why.** PIC-226. Hits are not a production counter (39% precise), but ranking highlights needs rank-correlation, not per-event accuracy. The quality rubric (LABELING.md) marks highlights by length/intensity, momentum swing (scrambling), and sustained tension (dinking); the shipped ranker (src/select.py) uses duration + peak crossing-rate + velocity and has no movement measure. Test whether the new pose signals separate graded rallies.

**Method.** Pre-registered `scripts/eval_highlight_signals.py` (`1eccc17`), committed before pose ran. brickwall_30fps (dev, not the locked eval), 49 hand-graded rallies (13 grade-1, 36 grade-2). yolov8x-pose over the 49 rally windows (14m39s of play; sequential decode + imgsz 960 on the local RTX 2000 Ada). Features per rally, rate-normalised: duration, crossing_rate, move_rate (court-feet/s travelled by players), peak_speed (5-frame court speed), swing_rate (wrist-speed peaks/s). Target: grade 1 vs 2. Metric: single-feature AUC and leave-one-out logistic AUC.

| feature | AUC(1>2) | median g1 | median g2 |
|---|---|---|---|
| duration | 0.82 | 20.7 s | 11.5 s |
| **swing_rate** | **0.70** | 1.04/s | 0.83/s |
| move_rate | 0.61 | 9.9 | 9.2 |
| peak_speed | 0.61 | 22.7 | 21.5 |
| crossing_rate | 0.52 | 0.19/s | 0.24/s |

Leave-one-out logistic AUC: duration alone 0.76; **duration + swing_rate 0.84 (+0.08)**; duration + move_rate 0.77 (+0.01); duration + peak_speed 0.70 (worse). Pre-registered bar (own AUC >= 0.65 AND +0.03 LOO over the {duration, crossing_rate} baseline of 0.73): **swing_rate PASS (+0.09)**; move_rate, peak_speed FAIL.

**Reading.**
- **swing_rate is a lead:** the pose swing detector — too noisy to count hits — is a useful rally-intensity feature for reel ranking, adding ~+0.08 AUC over duration. Ranking needs correlation, not per-event precision, so the "unusable counter" is still usable here.
- **Player movement failed its hypothesis:** move_rate and peak_speed barely separate and add nothing over duration; "scrambling = highlight" did not hold on this data.
- **Concentrated value:** within already-long rallies (dur > median) swing_rate's AUC falls to 0.54 — it mostly helps among shorter/medium rallies, and is a correlated-but-distinct flavour of intensity, not independent of length.
- crossing_rate (per second) was flat here; note the shipped ranker uses *peak* crossing-rate, not this, so this is not a verdict on the ranker's own feature.

**Caveats.** One video, 49 rallies, grade-1 n=13. The grade rubric is first-draft and never consistency-checked (LABELING.md), so this is a lead to validate on held-out graded footage, not a ranker change. Movement computed from a single-camera homography (feet are floor points, reliable).

## 2026-10-19 (highlight signals, replication on pb_draft_cup) — The brickwall swing_rate lead did NOT replicate: swing and movement each help on one video and not the other; only duration is consistent

**Why.** The brickwall test flagged swing_rate as a +0.08-AUC lead for ranking highlight rallies. A lead on one video with a soft grade rubric needs replication before belief. Same frozen features and bar (`scripts/eval_highlight_signals.py`), new video.

**Method.** pb_draft_cup_30fps (dev), 34 graded rallies (10 grade-1, 24 grade-2). Identical pipeline (pose over rally windows, same features). `--score pbdc`.

| feature | AUC(1>2) pbdc | (brickwall) |
|---|---|---|
| duration | 0.77 | 0.82 |
| move_rate | 0.68 | 0.61 |
| crossing_rate | 0.64 | 0.52 |
| swing_rate | 0.61 | 0.70 |
| peak_speed | 0.49 | 0.61 |

Leave-one-out AUC over **duration alone** (0.72 pbdc): + swing_rate 0.67 (**-0.05**), + move_rate 0.76 (**+0.04**), + peak_speed worse. On brickwall the signs were reversed: + swing_rate +0.08, + move_rate +0.01.

**Reading.**
- **No replication.** swing_rate helped on brickwall and hurt on pb_draft_cup; move_rate did the opposite. A signal that flips sign across two videos is not a reliable ranking feature — the brickwall swing_rate lead was overfitting to one video's grades.
- **Duration is the only consistent strong feature** (0.77-0.82), as the shipped ranker already uses.
- Root cause is likely the target: tiny graded sets (n=34, 49; 10-13 grade-1) and a grade rubric that was never consistency-checked (LABELING.md). With a noisy target, single-video AUC gains of ~0.08 are within noise.

**Conclusion.** Do not wire swing_rate or movement into src/select.py. The new pose signals do not add a reliable highlight-ranking gain over duration on the available graded footage. Revisit only with a consistency-checked grade set (or more graded videos); the signals themselves are cheap to recompute if that target improves.

**Caveats.** Two dev videos, soft grades. This tests ranking value only; it does not change the court-map / bounce / player-position findings.

## 2026-10-19 (highlight signals, CORRECTION) — Tested on top of the REAL production ranker features, swing_rate adds a small positive on BOTH videos (+0.06, +0.03); the prior "did not replicate" used a wrong baseline

**Why this corrects the entry above.** The replication entry compared swing_rate against *duration alone* with a crude crossing feature (whole-rally crossings/sec, AUC 0.52/0.64) and no ball-velocity feature. The shipped ranker (src/select.py rank_segments) actually uses **duration + peak_crossing_rate (busiest 3 s window) + ball-velocity spikes**. Operator asked whether swing was combined with crossing-counting and the production detector — it was not, properly. Redone with the real features.

**Method.** Same two graded videos. Production features per rally computed with src.select (`peak_rate`, `frame_speeds`, `spike_threshold`) from the k14 ball predictions; swing_rate from the cached pose. Leave-one-out logistic AUC.

| per-feature AUC(1>2) | brickwall | pbdc |
|---|---|---|
| duration | 0.82 | 0.77 |
| peak_crossing_rate | 0.73 | 0.79 |
| ball-velocity spikes/s | 0.31 | 0.49 |
| swing_rate | 0.70 | 0.61 |

Leave-one-out AUC: production 3-feature baseline 0.72 (brickwall) / 0.73 (pbdc); **+ swing_rate 0.78 (+0.06) / 0.76 (+0.03)** — positive on both.

**Corrected reading.**
- Against the *actual* production ranker, swing_rate is a small **consistent-sign** positive, not the sign-flip the prior entry reported. That earlier negative was an artifact of a weak baseline (bad crossing feature, no velocity, duration-only comparison).
- The real **peak_crossing_rate** is a strong feature (0.73/0.79); the crude crossing-rate I first used was not — the lesson is to test against the shipped features, not a re-derived proxy.
- The ranker's **ball-velocity-spike** feature looks weak-to-useless on both videos (0.31/0.49) — a separate flag worth revisiting in src/select.py weighting.

**Verdict.** Upgrade from "no" to "small (+0.03 to +0.06), consistent-sign gain on top of the production ranker — worth a proper validation, not a ship." Blocker is still the target: 34-49 rallies, 10-13 grade-1, grade rubric never consistency-checked (LABELING.md); 4 features on that few positives is noise-prone. Do not change src/select.py until swing_rate is validated on a larger, consistency-checked grade set.

**Caveats.** Two dev videos, soft grades, small n. This supersedes the "do not wire into ranker" line of the entry above only in the sense that the earlier *reason* (sign-flip) was wrong; the practical recommendation (validate before shipping) is unchanged.

## 2026-10-19 (E2E: reel pipeline + Jev guardrail, dry run) — Wiring the Jev guardrail into selection lifts the reel's real-share from 66% to 71% (75% to 83% among non-short), removing 6 junk clips for 1 real clip lost, across 14 PGC sessions

**Why.** Operator is implementing Jev for validation and asked to test the pipeline end to end. No integrated pipeline existed (Jev was standalone eval scripts; src/select.py never called it). This runs the real selection path (validate_absolute_ranking.detect -> src.select.score_segments -> top-5/session) with a Jev guardrail applied in selection, using the already-saved Jev scores (`cache/jev_rally/results.jsonl`) so NO footage is sent to TypeSafe. `scripts/eval_reel_guardrail_e2e.py`.

**Rule.** Drop a top-N candidate when its saved Jev "real" score < 0.4 (frozen Test L cut); keep candidates with no Jev score. Truth = operator playback verdicts. 70 candidates (top-5 of 14 sessions), all Jev-scored, all verdict-decided.

| | clips | real | short | not | real among non-short |
|---|---|---|---|---|---|
| before guardrail | 70 | 46 (66%) | 9 | 15 | 75% |
| after guardrail (Jev >= 0.4) | 63 | 45 (71%) | 9 | 9 | **83%** |

Dropped 7: 6 not-real, 1 real (a point Jev read as not_play, 34fab44c @493.5, score 0.22), 0 short. One session (c6a9136a) had all 5 top picks judged not-real (practice/not_play); the guardrail removed 4 of them.

**Reading.**
- The integrated pipeline runs end to end and the guardrail does what Tests K/L predicted: a safe, modest clean-up — +5 pp real-share overall, +8 pp among non-short clips, 6 junk removed for 1 real lost.
- Biggest value is sessions that are mostly non-game (a warm-up/practice court): the guardrail stops a reel being built from them.
- Residual junk after the guardrail is mostly warm-ups and serve+return-only clips, which Jev cannot see in still frames (consistent with Tests K/L).

**Caveats.** Dry run on saved Jev scores (a live run re-sends footage, operator-only). 70 clips, one venue. Not a held-out test — Jev scores and verdicts were already known; this measures the integrated effect, not a new guardrail claim. The live API path (Jev called inside the pipeline) is built but unexercised here.

## 2026-10-19 (highlight-type detection, cross-video consistency) — Of the feasible types, only "long rally" is consistent across both videos; kitchen-war and fast-dink separate highlights on brickwall but collapse on pb_draft_cup

**Why.** Operator wants every highlight type that is feasible (from signals we measure) AND highly consistent. Pre-registered `scripts/highlight_types.py` (`8f17e88`): type definitions + the bar (AUC(grade-1>grade-2) >= 0.65 on BOTH graded videos) committed before pb_draft_cup was scored on the new types. Contact-dependent types (serve/put-away) excluded as not feasible (ball-at-contact, ADR-156).

| type (reliable-signal definition) | brickwall (49) | pb_draft_cup (34) | verdict |
|---|---|---|---|
| long_rally (duration) | 0.82 | 0.77 | KEEP |
| kitchen_war (both kitchen lines occupied, fraction of rally) | 0.70 | 0.55 | drop |
| fast_dink (swings/s during kitchen posture) | 0.81 | 0.48 | drop |

**Reading.**
- Only **long_rally** clears the cross-video bar. kitchen_war and fast_dink looked strong on brickwall (0.70, 0.81) and fell to chance/below on pb_draft_cup (0.55, 0.48) — single-video artifacts, the same failure mode as the 2026-10-19 swing-rate lead. The pre-registered both-videos bar is what caught them.
- **Caveat on the test itself:** grade-separation is an imperfect proxy for type-detector quality. A kitchen-war signature could correctly flag kitchen wars yet not predict the (soft) highlight grade — especially if the two courts differ in style or calibration. So "drop" here means "not confirmed as a consistent highlight *predictor*", not "the geometry is wrong". Confirming kitchen_war/fast_dink as valid *type* detectors needs typed labels (is this clip a kitchen war? y/n) across both courts, which do not exist.
- Root blocker is again the ground truth: 34-49 rallies, ~10 grade-1, grades never consistency-checked (LABELING.md).

**Produced.** Per-rally type manifests `cache/highlight_types/{brickwall,pbdc}.json` (scores + flags + primary type) for eyeballing / reel assembly.

**Conclusion.** The only highlight type that is both feasible and highly consistent on current evidence is **long rally**. kitchen_war / fast_dink are plausible and geometrically sound but unproven across courts; they need typed, consistency-checked labels (or a cross-court clip-review) before shipping. Do not add them to selection on grade-correlation alone.

### Follow-up (same day): the type distributions explain much of the "drop"

Per-rally primary-type counts from the manifests: brickwall = kitchen_war 15 / fast_dink 10 / long_rally 4 (dink-heavy);
pb_draft_cup = long_rally 12 / kitchen_war 2 (rally-heavy, almost no kitchen wars). So kitchen_war/fast_dink likely fail
the grade bar on pb_draft_cup partly because that game *has* few kitchen wars, not because the signature is broken. This
is strong evidence the grade-separation bar is the wrong instrument for a *type detector* (it penalises a type that is
rare in a video) and that the right validation is typed labels or a cross-court clip review. long_rally stays the only
type confirmed consistent; kitchen_war/fast_dink are unvalidated-not-refuted.

### Follow-up 2: does adding a net-cross / swing "exchange" gate to kitchen_war help? No.
Tested kitchen_war gated on >=2 net-crosses or >=3 swings during the posture, and the raw rates, on both videos.
brickwall: posture 0.70, +net-cross 0.59, +swing 0.72, cross-rate 0.65, swing-rate 0.74. pb_draft_cup: every variant
0.50-0.55 (chance). Two findings: (1) if an exchange gate is wanted, swings beat net-crosses (the tracker loses soft
dinks), vindicating leaving net-cross out; (2) no variant rescues pb_draft_cup because that game has ~no kitchen wars
(2 flagged) -- the grade-AUC bar cannot validate a type on a court that lacks it. Confirms the blocker is typed labels /
clip review, not the kitchen_war definition.

### Follow-up 3: fast_dink clip review (operator) + refractory test
Cut two brickwall fast_dink clips (r5 19.7s, r38 12.7s) with each detected swing flashed (near/far) and a running count.
Operator eyeball: "not all but close" -- most flashes are real hits, a minority are not. A same-side refractory (drop a
second same-side swing within 7 frames) barely changed the counts (r5 30->28, r38 13->13), so the over-count is NOT rapid
double-detection; it is the swing detector's ordinary false-positive rate (flashes on some non-hit arm motion). The
true near<->far ALTERNATION count is robust to the refractory (r5 17, r38 8) and is the most meaningful exchange measure.
Reading: fast_dink's counts slightly overstate but track reality -- adequate as a tempo/intensity signal (not an exact
shot tally), and eyeball-confirmed as a sound fast-exchange detector on a dink-heavy court. Consistency across courts
still unconfirmed because pb_draft_cup lacks kitchen wars; needs a SECOND dink-heavy court, not more tuning.

## 2026-10-19 (long_rally robustness: real play vs padding) — Duration tracks real exchange (corr 0.73 with net-crossings) and long rallies' activity spans the whole clip; the padding-proof form is active-span + min_crossings, equally predictive (AUC 0.81 vs 0.82)

**Why.** Operator asked how we ensure long_rally isn't just long footage / dead time / tosses rather than a genuinely long exchange. Checked on the 49 brickwall labelled rallies (duration = hand label, start ~0-3s pre-serve, end ball-dead).

**Findings.**
- corr(labelled duration, # detected net-crossings) = **+0.73** — long rallies really contain more exchanges.
- Active span (first detected crossing -> last) is a median **53%** of the labelled span (the rest is the lead-in + crossings the tracker misses), but for the longest rallies the active span covers almost the whole clip (56.3s rally -> 51.6s active), i.e. activity throughout, not trailing dead time.
- AUC(grade-1>grade-2): raw duration 0.82, **active span 0.81**, crossing count 0.78. Active span is as predictive as raw duration.
- Low crossing density on long rallies (~0.16/s) is the tracker missing soft crossings, not slow play — so crossing *count* is noisy; active *span* (needs only first+last crossing) is the robust form.

**Production safeguards against "long = padded/dead/toss".** (1) Shipped `min_crossings >= 6` means a toss/dead stretch never becomes a rally. (2) The Jev guardrail removes practice/not-play. (3) Define long_rally as active-play span (first-to-last crossing) under the min_crossings gate, NOT raw segment bounds — padding- and merge-proof, equally predictive. Validation used clean hand labels, so its 0.82 is honest; production should use active span.

**Caveat.** One court; crossing detection is noisy on soft play, so active span can under-read a dink-heavy rally's length (it still needs some crossings).

### Follow-up 4: v2 type definitions (robust forms)
Refined each type after scrutiny: long_rally = active-play span (first->last net crossing, >=2 crossings) not raw
duration; kitchen_war = fraction of rally in kitchen posture gated on a swing within +-0.5s (active exchange, not
standing); fast_dink = near<->far alternations/sec during the posture (robust to swing false positives), not raw
swings/sec. Consistency (AUC grade-1>grade-2, both videos): long_rally 0.81/0.70 KEEP (now padding-proof AND
consistent); kitchen_war 0.74/0.51 (brickwall improved with the exchange gate; pbdc still chance); fast_dink 0.81/0.50.
kitchen_war/fast_dink still drop only because pb_draft_cup lacks the type -- definition is now defensible; the gate is
a second dink-heavy graded court, not more tuning.

### Follow-up 5: long_exchange (shot count) is a 2nd consistent type
Added long_exchange = net crossings in the rally (shot count), a different axis from long_rally (time): in the
rally-heavy pb_draft_cup, shot count and duration are nearly uncorrelated (corr 0.11; brickwall 0.75). Consistency
AUC(grade-1>grade-2): net crossings 0.78/0.77 -> KEEP on BOTH courts (total pose swings higher at 0.85/0.75 but
over-count; alternations 0.85/0.65 borderline). Unlike kitchen_war/fast_dink, a long shot exchange occurs in both
baseline and net styles, so both courts have the type and it passes. Two consistent types now: long_rally (time span)
and long_exchange (shot count). kitchen_war/fast_dink remain defined-but-unconfirmed (need a 2nd dink-heavy court).

### Follow-up 6: third court (IMG_7743) + prevalence-aware consistency
Added IMG_7743 (33 rallies, 11 grade-1; locked eval set, used read-only for a frozen-definition consistency check, no
tuning) and made the bar prevalence-aware (a type is judged only on courts where it is prevalent, >=20% of rallies; a
court lacking the type is N/A). Three-court AUC(grade-1>grade-2), with prevalence:
  long_rally    0.81(61%) / 0.70(56%) / 0.67(67%)  -> KEEP on all three.
  long_exchange 0.78(82%) / 0.77(76%) / 0.64(70%)  -> borderline: 2 strong, IMG_7743 just under 0.65 (soft grades, n=33).
  kitchen_war   0.74(65%) / 0.51(6%)  / 0.61(18%)  -> only brickwall prevalent; still 1 dink court.
  fast_dink     0.81(47%) / 0.50(0%)  / 0.50(0%)   -> only brickwall prevalent.
KEY: IMG_7743 is NOT dink-heavy (18% kitchen prevalence, 0% fast dinks); all three graded videos are baseline/rally-
heavy, only brickwall has real dink play. So kitchen_war/fast_dink are NOT dropped -- the blocker is a confirmed footage
gap (no second dink-heavy graded session exists in our set), not a broken detector. long_rally confirmed on 3 courts;
long_exchange holds on 2 and is marginal on the 3rd.

## 2026-10-19 (fourth court, brickwall-SEMI) — No highlight-type metric is consistent across all four courts; the earlier "long_rally KEEP" was a 3-court artifact. Root blocker confirmed: soft, session-varying grades + variable ball-track quality

**Why.** Operator asked to test another brickwall session (the one dink-heavy source) as a second dink court for kitchen_war/fast_dink. Added brickwall-SEMI (38 rallies, 18 grade-1; semifinal, same tournament as brickwall). It IS dink-heavy (kitchen 55%, fast_dink 39% prevalent).

**Result — four-court AUC(grade-1>grade-2):**

| court | raw duration | active span (long_rally v2) | crossings (long_exchange) |
|---|---|---|---|
| brickwall | 0.82 | 0.81 | 0.78 |
| pb_draft_cup | 0.77 | 0.70 | 0.77 |
| img7743 | 0.57 | 0.67 | 0.64 |
| brickwall-SEMI | 0.66 | 0.50 | 0.40 |

**Findings.**
- NO metric clears 0.65 on all four courts. raw duration fails img7743 (0.57); active span fails brickwall-SEMI (0.50); crossings fail img7743 (0.64) and brickwall-SEMI (0.40). Each works on 2-3, fails a different one. The earlier two-/three-court KEEPs (long_rally, long_exchange) do NOT survive the fourth court.
- The active-span change (v2 long_rally) was a mistake: it made long_rally ball-tracker-dependent, and on brickwall-SEMI (poor ball track: 12/38 rallies with <2 crossings, active spans ~1/3 of real durations) it collapsed to 0.50 while raw labelled duration held (0.66). Anti-padding belongs in the upstream min_crossings>=6 gate, not in active-span. Recommend reverting long_rally to raw duration.
- brickwall-SEMI is 47% grade-1 (vs 27-33% elsewhere): a semifinal where nearly every rally is elite, so grade-1 vs grade-2 is a very fine, likely ill-defined distinction -- consistent with nothing separating them. Grades were never consistency-checked (LABELING.md).

**Conclusion.** Do not claim any highlight type as cross-court consistent -- not even long_rally. The practical status quo stands: the shipped ranker (duration + peak crossing-rate + velocity) plus the Jev guardrail for junk. Validating ANY type (length or dink) now has a hard prerequisite: a consistency-checked, comparably-graded set across multiple courts. This supersedes the "two consistent types" and "long_rally KEEP" lines in the entries above.

**Caveat.** 4 courts, soft grades, small n. kitchen_war/fast_dink still only truly testable on dink-heavy courts (brickwall 0.74/0.81, brickwall-SEMI 0.61/0.55) -- both are from the same tournament, so not independent, and neither clears the bar on SEMI. Not refuted, not confirmed.

## 2026-10-19 (reframe: cross-court grade-consistency is the WRONG bar for type detectors) — operator

**Insight (operator).** Each session/court produces different highlight TYPES depending on players and level of play: a dinking match has dink highlights, a banger match has long-shot highlights. The most variable input is the players. So demanding a type separate grade-1 from grade-2 on EVERY court (the bar used in the entries above) is the wrong test -- it penalises a dink detector for a session with no dinks. A type detector's job is to faithfully find its type WHEN PRESENT, not to predict highlights uniformly.

**Supporting evidence (already in the tag manifests).** Per-session dominant detected types: brickwall = kitchen_war 18 / fast_dink 6 (a dinking match); pb_draft_cup = long_rally 9 / long_exchange 7 (a grinding match); IMG_7743 = baseline-heavy. The detectors correctly report each session's character -- the "inconsistency" across courts is the sport, not a detector fault.

**Revised evaluation.** (1) Validate each type as a DETECTOR by its precision ("of what it flags as a kitchen war, how many are real kitchen wars?"), pooled over footage that HAS the type -- court-independent, via clip review / type labels. NOT by grade-AUC across all courts. (2) The reel adapts per session: detect all types, surface the best instances of whichever types that session is rich in; per-session percentile flagging already handles level. (3) This un-blocks kitchen_war/fast_dink -- they need precision-on-their-type (clip-confirmed "close" on brickwall), not a pass on banger courts.

**Supersedes** the "no type is consistent across 4 courts / none shippable" conclusion of the brickwall-SEMI entry: that used grade-consistency, the wrong instrument. The grade-AUC numbers stay as a weak within-session sanity check, not a gate. Next: type-precision validation via clips/type-labels, and a per-session adaptive type-selection for reel assembly.
## 2026-10-23 — First far-side serve ground truth: are the proposer's far-serve candidates real, and does a court-depth floor fix the false ones? Precision 19% → ~47%, recall still unmeasured

**Why.** Serve detection is not in production and far-side serves are the hard case (server small and distant). Before tuning, get a *trustworthy, traceable* far-serve set a human can confirm, replacing the orphaned `cache/pose_serve` set (no videos, no producer, unverifiable). Harness: `scripts/propose_serves.py` anchors to each shipped-detector rally start (`gap_sec=3`, `min_crossings=6`) and takes the earliest self-normalized "deep" arm-swing in `[start-4, start+1]` as the proposed server. 187 rallies → 184 serve proposals (147 near, **37 far**), 3 no-serve. The 37 far clips were cut (`scripts/cut_serve_clips.py`) and reviewed in CVAT.

**Setup.** CVAT project 16 `serve-review-far`, one task per clip, labels `serve_contact` (points, ball at contact), `not_serve`, `wrong_side` (real serve but near-side), `unsure` (tags). Clips first cut at serve_t−3…+5 (8 s); re-cut to serve_t−4…+9 (**13 s**) after the operator hit serves developing late and falling off the tail (clip 34's real contact was ~3.7 s after the proposer's estimate — the estimate runs early). Operator labelled all 37 on the 13 s clips. This scores serve-event classification, not rally intervals, so the IoU≥0.5 rally rule does not apply.

**Results.**

| Verdict | Count |
|---|---|
| `serve` (real far serve) | 7 |
| `not_serve` | 27 |
| `wrong_side` (real serve, near-side) | 2 |
| `unsure` | 1 |

- **Far-serve proposal precision = 7/36 ≈ 19%** (excluding the 1 unsure). Four in five "far serve" proposals are not far serves.
- **Clean cause — depth.** Real far serves sit at court_y 34.7–44.0 (calibrated feet; net=22, far baseline=44). False proposals sit mostly at court_y 28.6–33 — shallow players the self-normalized `DEEP_FRAC` far-cut wrongly classed "far". Two compressed-court sessions (`365c798c`, `52f4de24`) alone produced 20 of 27 false flags and **zero** real serves: nobody reaches the far baseline there, so the per-session far-cut collapses.
- **Fix — a far-depth floor derived from the court's calibrated geometry** (not a hand-tuned constant). court_y is calibrated feet (net=22, far baseline=2*net=44, far kitchen line=net+7=29); the floor is the back `BACKCOURT_SERVE_FRAC=0.33` of the far backcourt behind the kitchen line → `geom_floor = 29 + 0.33*(44-29) = 33.95`, and `far_cut = max(self_norm, geom_floor)`. Deriving it from the court lines (not from where players stood) is what fixes the collapse, and it moves with the calibration instead of being pinned to these cameras. (A first version used an absolute `FAR_DEPTH_MIN=34.0` fit to the shallowest real serve here; replaced because court_y at the far end is itself the unreliable quantity, so a number fit to 7 points on one camera set was the wrong thing to trust.) Re-running the proposer: far proposals **37 → 17** (near 147→159, no-serve 3→11). Against these verdicts, **all 7 real serves survive as far (zero lost)**; new far set composition 7 serve / 6 not_serve / 2 wrong_side / 1 unsure / 1 new. **Precision 19% → ~47% (7/15), no serve recall-of-proposals lost.**

**What this does and does not say.**
- This is **precision of the far-serve proposals, not recall.** It does not measure how many real far serves exist in the footage or how many we catch. Recall needs an independent exhaustive far-serve pass over ≥1 full session (not done).
- **A recall gap is likely.** Serving alternates sides, so ~half of all serves should originate far; the proposer called only 37/184 (20%) far pre-floor (17/176 post). Far serves are probably under-*detected*, not rare — the operator's "not a lot of far-side serve" read.
- The 6 surviving `not_serve`s after the floor are **deep rally shots, not serves** — depth is necessary, not sufficient. A **"first shot of the rally" timing cue was tested and rejected**: `serve_t − rally_start` is ~0.00 for serves and not_serves alike (the proposer already pins the candidate to the rally start = first net crossing), so timing can't separate a real serve from a deep rally shot. Separating the remaining deep false positives needs a genuinely serve-specific signal (serve-motion classifier, or ball starting from rest on the serving side), not another position/timing threshold.

**Serve TIMING — crossing-anchor beats the pose swing (big win).** The operator re-reviewed the 6 surviving false alarms: 3 were mid-rally grabs ("match already started", = rally fragmentation), 2 contained a real serve at a *different* frame than proposed (mis-timed), 1 was wrong-side. That exposed timing, not just precision, as a problem. A serve is struck ~0.5s before the rally's first net crossing, so serve time was re-anchored to `rally_start - 0.5` (rally_start already = the burst's first crossing) instead of the pose swing. On the 7 known serves, **median timing error fell from 3.7s (pose swing) to 0.2s (crossing anchor)** — 6/7 within 0.5s. Shipped into `propose_serves.py`; the deep swing is still used for side/depth gating, only the reported moment changed.

**Cues tested against the 13 labeled clips and REJECTED (so we don't re-test):**
- *Serve-motion shape from pose* — untestable: the `cache/arm_swing` pose is only 16–72% dense (built for swing *speed*, not shape), and 3 of 7 serves fall in frame gaps entirely.
- *Held ball near the hand before the swing* — detectable on only 5/7, and too sparse (1–4 of 35 frames) to confirm "still"; fails as a hard gate.
- *Ball "put into play" (no crossings before the serve)* — crossings too noisy: serves showed 0–3 before, false alarms 0–1, fully overlapping.
- *Quiet-gap-before-rally = true serve-start* — overlapping: real serves 3.0–7.9s, mid-rally false alarms 3.1/3.1/5.7s. Gap length is driven by ball-tracker dropouts, not real dead-ball time.
- *Serve side read from the ball before the first crossing* — only 3/7 correct, failures all where the far-side ball had 0–2 detections.
The common thread: every cue works where the far-side ball/player is detected and fails where it isn't. The limiter is far-side detection quality, not serve logic.

**Conclusion.** First trustworthy far-serve ground truth established (37 clips, CVAT project 16). The far-serve proposer was 19% precise; an absolute court-depth floor (`FAR_DEPTH_MIN=34.0`) raises it to ~47% with zero loss of the 7 known serves, and is physically principled. Serve detection remains **not production-ready**: precision is still ~50% and true far-serve recall is unmeasured. Tooling (`propose_serves.py` with the floor, `cut_serve_clips.py`, `cvat_make_serve_review.py`) is internal/uncommitted; verdict export in session scratchpad. Next: (1) a serve-specific signal (serve-motion classifier or ball-from-rest) for the remaining deep false positives — the first-shot timing cue was tested and does not separate them; (2) exhaustively label all far serves in 1–2 sessions for the first real recall number.

### 2026-10-23 (later) — TrackNet on far-court CROPS: detection solved, discrimination not yet

Tested the one untested lever from the serve-precision effort: run the ball
detector on a **crop of the far court** instead of the full frame, so the far
ball (~13px in 1080p) isn't destroyed by TrackNet's fixed 512×288 resize. k14
weights, local RTX 2000 Ada (`/mnt/fast_scratch/tf215_env`), far-court crop box
derived per session from the calibration homography (net→far-baseline, +180px
upward airspace, +60px sides). Scored against the 13 labeled clips (7 serve /
6 not_serve) with hand-marked ball-at-contact px for the 7 serves.

- **Q1 — detection (WIN).** Crop TrackNet recovers the ball at **7/7** known
  serve contacts (2–18px from the hand-marked ball, conf 0.59–0.68, blob 5–8px).
  **Full-frame k14 gets only 4/7**, and the 3 it misses (clips 30, 32, 37) are
  the deepest serves, where full-frame finds nothing within 500+px. So cropping
  genuinely recovers the far serve ball that full-frame loses — the "ball put
  into play from the hand" cue, declared undetectable after the color-detector
  failure, **is detectable** with a crop. (Overall visible-% is lower on the
  crop only because the crop excludes the rest of the court where full-frame
  still sees the in-flight ball — not a detection deficit.)
- **Q2 — signature visible by eye.** Anchored to the true contact, every serve
  shows a *held/tossed ball → launch*: the ball sits near-stationary for ~0.2–0.5s
  (clip 32 pinned at x=760 for 3f then launches to x=973; clip 13 holds at
  ~(1140,111) for 6f then strikes), then accelerates. False alarms show either
  **no ball** at the flagged moment (clips 1, 33, 34), a ball in **monotonic
  flight** (clip 12: x 990→1113 steady; clip 31), or **jitter** (clip 35).
- **Q3 — blind discriminator FAILS.** A production-style whole-clip scan for a
  "held-ball run (≥5 frames, x-band ≤14px) + launch" fires on **4/7 serves and
  6/6 false alarms**. 13-second clips contain stationary-ball clusters from
  tracker jitter and between-rally rest; and the tossed serve ball drifts >14px
  so 3 serves' real held runs are missed. Tightening thresholds to separate 13
  clips would be overfitting to tiny ground truth (cf. the swing-magnitude
  camera confound, same effort).

**Conclusion.** TrackNet-on-crops **solves the far-ball detection half** (7/7 vs
4/7) — a real, bankable capability finding that overturns "the held ball is
undetectable". It does **not** by itself raise far-serve precision: turning the
now-visible ball into a serve-vs-rally gate needs the ball track **fused with the
event anchor** (launch-from-rest that *starts* the point, i.e. the first far→near
crossing originating at the server) plus more labels — a real serve-event model,
not a blind scan. Scripts in session scratchpad (`tn_crop.py`, `eval_q1/q2/q3.py`),
crop CSVs in `scratchpad/tn_out/`. Not committed (exploratory).

### 2026-10-24 — Brickwall serves: the far gap is pose COVERAGE, not the camera; and the ball-based side fix does NOT generalize

Two questions, on brickwall_30fps (a different, more-elevated camera) + a re-check on PGC.

**1. Does posing the SERVE MOMENT (not just rallies) recover far serves? YES.** The `poses_*_rallies.json` caches cover kitchen play but miss the far server standing back at the baseline before the point. Running dense yolov8x-pose@1280 on just the 44 pre-serve windows ([S-4.5,S+1.5]) lifted pre-serve deep-player coverage **4/44 → 26/44** and far-serve proposals **2 → 13** (servers captured at court_y 44–51, right at the far baseline). Critically, **depth is NOT compressed**: far players reach court_y 37–43 during rallies (18/44) — a deep player maps correctly. This **overturns the earlier "far is camera-geometry-limited" read** (2026-10-23): the far gap was that we weren't posing the serve.

**2. Brickwall serve-review (CVAT project 18, 42 clips = 29 near + 13 far), operator-labelled.** Near 29/29 real serves (**100%**); far 8/13 real serves (**62%**; the 5 misses are dead-time/mid-rally deep swings, not side errors). Of 37 real serves, **7 (19%) got the wrong side** (6 far serves called near, 1 near called far) — side-assignment is the main residual error, confirming the near-side pattern (PGC project 17: 24 serve / 8 wrong_side, ~81% side-correct).

**3. Ball-based side-assignment — looked perfect on brickwall, FAILED on PGC. Do not ship.**
- Rule: the server's side = where the serve ball first appears clearly on one side (|court_y−22|>8) in the serve window (serve originates deep on server's end).
- Brickwall: **37/37 = 100%** (fixed all 7 pose side errors). PGC near: **17/32 = 53%** — worse than pose (75%) and near coin-flip.
- A confidence gate (trust ball only when clear-side detections are dense + coherent) did **not** rescue it: on PGC the gate fired 11× and was right only 3× — the PGC ball at serve time is **coherently on the wrong side** (ball-track noise / timing), so there is no ball-only signal that flags the untrustworthy cases.
- **Conclusion: the ball tells the serving side only where the ball track is clean (brickwall), and misleads where it isn't (PGC), undetectably. Side-assignment stays on pose (~75–81%); not reliably improvable by the ball. Parked** — side only matters for future per-player stats, not the serve gate. This is the 2nd "great on one video, fails on the next" result the cross-venue check killed this session (cf. swing-magnitude camera confound, 2026-10-23).

**Net serve status after two weeks:** near-side detection works (~97–100%); far-side detection is recoverable in software by posing the serve moment (not blocked on a camera); the leftover errors are (a) serve-vs-deep-rally-shot discrimination and (b) side-assignment — both still open, neither solved by any cue tested. Recall still unmeasured on both sides. Footage hygiene enforced (ADR-158). See [[project_far_serve_pose_coverage]].

### 2026-10-25 — The ball-detection bottleneck is input resolution + fps (the pipeline's own downscaling), not TrackNet; far ball is ~9px native, recoverable in software

> ⚠ **CORRECTION 2026-10-26 (see entry at end of this day's block):** every "PGC 60fps / 1080p"
> measurement below (the 60-vs-30 A/B, density 13–18%, native 9px ball, the far-tile 2.7×, and the
> "PGC 1080p generalization") was run on **a pro match downloaded off YouTube** (`sample-clip.mp4`),
> NOT PGC footage. Real PGC records **30fps**. The SPATIAL (resolution) findings and the brickwall
> validations stand; the fps leg and all "PGC"/"production" labels below do not. Details at end.

Chased "the far serve / 2nd shot (return) is missed" to its root across four scored
runs (local, TF2.15 k14; PGC 60fps raw = `pgc-fieldtest-sept2026/4699a817…`,
`brickwall_30fps`). Scratchpad: `far_crop_test.py`, 60-vs-30 analysis,
`pose60.py`/`render_420.py`, native ball-size measure.

**1. Where the ball blacks out = the return/2nd shot.** On brickwall, at the
serve-return moment (src 27891–27903, 929.7–930.1s) TrackNet loses the ball for
~0.5s; the only full-frame detections in that window are adjacent-court phantoms
(x≈1010). Both cues fail at once — the far wrist never wins fastest-swing and one
far player drops out of pose — so the 2nd shot is unidentifiable with current signals.

**2. Far-crop (SAHI) recovers the far ball, but a blind union adds phantoms.** k14
on a far-court bbox over the return window recovered **5/13** blackout frames,
visually on the far returner (vs full-frame's adjacent-court phantoms). BUT on a
near-play window (946–949s) the far crop fired 46/91 frames, **27 in the spectator
stands** → ~30% phantom rate when the ball is near. Cannot union; needs gating
(only-when-full-blank + trajectory-continuity + drop-above-baseline). Camera-dependent, like court_mask.

**3. 60fps vs 30fps, SAME footage — the pipeline downsamples 60→30 (`CFR_FPS=30`).**
PGC raw is 1080p@60; CFR-convert forces 30fps before TrackNet. On a 25s segment,
overall density is similar (60fps 17% / 30fps 18%), but on the FAST shots 30fps goes
blind where 60fps holds: t=23.08s (15,523 px/s) **60fps 8 vs 30fps 1**; t=9.88s **6 vs 0**;
t=4.63s **17 vs 4**. Normalized for the 2× frame count, 60fps's per-frame rate on fast
shots is **~2–4× higher** → each 60fps frame is individually more detectable (less
blur/displacement). Gaps>0.3s: 30fps 19 vs 60fps 15. The pipeline *creates* the
fast-ball blackout by downsampling.

**4. On production (1080p) footage the binding constraint is the spatial downscale,
not fps.** Ball-present density: brickwall (1280×720) **33%**; PGC (1920×1080@60) only
**13–18%** — half, despite higher res + 60fps. TrackNet downscales every frame to
512 wide: 1280→512 = 2.5×, 1920→512 = **3.75×**, so the 1080p ball is SMALLER in the
network than the 720p one (confirms "720p≈1080p, resolution-not-gated" from the other
side). A naive full-court crop made it WORSE (**5%**) — a 2.3:1 box squashed into
512×288 distorts the ball (the old pod_infer x/y-ratio trap); **crops must be aspect-correct (16:9).**

**5. Native far-ball size = ~9px → downscale problem, not optics wall.** HSV ball-blob
measurement in native 1080p (PGC): FAR ball median **9px** (3–13px, n=179), NEAR ~29px.
After the 1920→512 downscale, 9px → **~2.4px** (detection edge); the 3–6px fastest balls
→ sub-pixel → gone. Caveat: measured on *detected* balls, so the undetected blackout
balls are likely smaller/blurrier — 9px is the detectable-subset median.

**Conclusion.** The detector is not the problem (TrackNetV3 was worse; single-frame
YOLO retired). The failure is self-inflicted downscaling — temporal (`CFR_FPS=30`) +
spatial (1920→512). Both recoverable in software for the median (9px) far ball without
a camera change: **aspect-correct far tile** (keeps 9px at ~4.8px) and/or **higher-res
TrackNet retrain** (keeps 9px), plus **60fps** on serve windows. Sub-5px fastest balls
remain a residual floor (optics). Not built. See ADR-159,
[[project_far_serve_pose_coverage]], [[project_frame_rate_requirement]].

**Validation (same day) — aspect-correct far tile recovers the far ball (the ADR-159 fix).**
Redid the crop as a true 16:9 tile (740×416 = 1.78:1, 1.45× downscale vs full 3.75×)
on the PGC 60fps window. In the far court over 18s: full-frame **44** far-ball
detections, aspect-correct tile **95**, **merged ≈120 (2.7×)** — the tile recovered
**76 far balls full-frame missed**. Stand phantoms (tile detections above the far
baseline) were **26/137 (19%)**, all removable by a drop-above-baseline gate. Confirms
the naive 5% result was pure aspect distortion. This validates ball-DETECTION recovery
only; turning it into end-to-end serve/2nd-shot detection (downstream crossing/event
logic on the merged track) and pipeline integration (pod_infer tile+merge, pod_driver
60fps-on-serve-windows, re-score for near-side non-regression) are not yet done.

**End-to-end check (same day) — the far tile adds far-side TRACK, not a new crossing; the "missed 2nd shot" is an overlay/hit-attribution gap, not a rally-detection miss.**
Fed the merged (gated full-frame + aspect-correct far tile) track into the downstream
crossing logic (`src/ball.crossing_times`, net_y 303.5) on the brickwall return window
(929.5–930.3s), to test whether the recovered far ball makes the 2nd shot *detectable*:

| track | pts | far-side pts | net-crossings in window |
|---|---|---|---|
| full-frame RAW (phantoms in) | 45 | 7 | 6 — `[929.2, 929.8, 930.17, 930.3, 930.7, 930.9]` |
| full-frame GATED (off-court phantoms removed) | 29 | 4 | **2** `[929.2, 930.1]` |
| MERGED (gated full + far tile) | 31 | 6 | **2** `[929.2, 930.1]` |

Two findings. (a) **Full-frame's "6 crossings" were mostly phantom noise** — gating the
adjacent-court detections (x≈1010) drops it to 2, so raw full-frame never cleanly
"detected" these shots. (b) **The far tile adds real far-side track (4→6 pts) but NOT a
new crossing.** The return's crossing (930.1, far→near) is already present from the
*near-side* ball; the extra far points reinforce the far side, which a crossing does not
need. net_y (303.5) and the far baseline (296.8) are only ~7px apart (extreme perspective
compression), so crossing detection in the far court is inherently noisy.

**Conclusion (refines ADR-159's "not load-bearing" caveat, does not overturn the bottleneck
finding).** The coarse rally/crossing detector already has the 2nd shot via the near-side
ball; the far-tile recovery is NOT load-bearing even for 2nd-shot *crossing* detection. Its
value is at the finer layers: (1) far-ball TRACK completeness, (2) the hit/serve OVERLAY,
which needs the ball *at the far contact* to place the marker on the far player (the
original "return/third shot are wrong" complaint), (3) far-serve side. I.e. the far-tile +
60fps build is a **serve/analytics/overlay feature enabler with zero value to the core
reel** — worth building only if serve-based features are on the near-term roadmap. Running
pipeline integration before that decision is not warranted.

**Hit-capture mechanism check (same day) — far-hit capture is blocked by the far-court SWING signal, not the ball; the far tile fixes the wrong leg.**
Question (reframed by operator): not the overlay, but *how precisely can we capture
hits*. Ran the ADR-157 v6 gate (swing-peak + ball at the swinger's OWN wrist) on the
brickwall return hit, full-frame ball vs merged (full + far-crop, gated on-court):
- **Leg 1 (ball): recoverable.** Through the full-frame blackout the far crop restores a
  ball; closest approach to the far returner's wrist = **34px** (one frame).
- **Leg 2 (swing): absent — the binding constraint.** The far returner's wrist peaks at
  **234 px/s** across the whole window vs the gate's **1600**; even a 4×-loosened far
  threshold (400 px/s) is never met. Far player ≈100px tall (vs ~350 near) so a real
  swing is a few px of wrist travel, and far pose is low-confidence (one wrist 0.38).
- **Result:** the hit gate does NOT fire with the ball recovered — there is no swing peak
  to gate on. Recovering the far ball fixes the leg that was not binding.

**Conclusion.** Hit-capture splits by court: NEAR works (ADR-157 ~half/half; improvable by
association/threshold tuning + 60fps timing); FAR is blocked by the pose/swing signal at
depth — the SAME wall as far-serve ([[project_far_serve_pose_coverage]]), not the ball or
the detector. **The aspect-correct far-tile + 60fps pipeline work would NOT improve far-hit
capture** (it addresses ball recall, which is leg 1 of 3; leg 2 stays broken). Far-hit
precision needs a better far swing signal first — higher-res far pose and/or a
perspective-normalized swing metric (thresholds scaled by player image-height) — pose
first, ball second. n=1 far hit (mechanism, not a rate), consistent with the far-pose
bottleneck. Scratchpad: `hit_recover_test.py`.

**Far-POSE tile recovers the far swing (same day) — far-court hit capture is a resolution problem, not a floor; partially reverses the prior entry.**
The prior check found the far swing crushed to 234 px/s on full-frame pose. Mirroring the
far-BALL tile for the pose leg: ran yolov8x-pose@1280 on the far-court crop
([359,114,952,426]) upscaled 2.4×, mapped wrists back, recomputed far swing on the same
brickwall return window. Scratchpad: `far_pose_tile.py`.
- **Swing recovered 7×.** Peak far swing **234 → 1626 px/s** (clears the 1600 gate), at
  src 27918 / 930.60s, with the ball **6px** from the wrist → the ADR-157 gate FIRES a HIT.
  A second contact at 930.80s (900 px/s, ball **3px**). Verified real (ball co-located with
  the swing peak, not pose jitter; 121/121 frames had far wrists, 4 stable).
- **⇒ The far court's hit-capture bottleneck is pose RESOLUTION, the same starvation as the
  ball**: full frames → fixed-input nets shrink the far player (~100px) below what pose
  resolves. An upscaled far tile fixes BOTH legs (ball + pose) for DRIVEN far shots. This
  reverses "the far tile fixes the wrong leg" — a far tile *with pose* is the lever.
- **Residual (not resolution): the soft 2nd-shot return itself.** At 929.7–930.1 (the
  original return) the tile swing stays <182 px/s — a soft reset return with almost no wrist
  motion. A swing gate can't catch it at any resolution; ball-trajectory cues for it already
  failed (ADR-156). Soft far returns are a SHOT-TYPE floor, needing a non-swing cue.

**Conclusion.** Far-court hit capture: driven shots are **recoverable** via an upscaled far
tile (ball + pose together); soft/blocked returns remain a floor for a swing gate. Near
works already (ADR-157). Next: a hit-labeled set to turn this mechanism into a precision
number, and a repeat on PGC 1080p (far player even smaller → larger upscale). n=1 rally, 2
recovered contacts (mechanism, not a rate). See [[project_far_serve_pose_coverage]], ADR-159.

**PGC 1080p generalization (same day) — the far-pose tile transfers to production footage: +70% ball-validated far hits.**
Repeated the far-pose-tile check on PGC `scan_420.mp4` (1920×1080@60fps, the production
camera), full-frame pose (`pose420.json`) vs yolov8x-pose on the aspect-correct far tile
[560,380,1300,796] upscaled 2×. Scratchpad: `far_pose_tile_pgc.py`.
- **Gated far hits** (ADR-157 gate: far swing peak with the ball ≤60px of the wrist):
  **full-frame pose 7 → far-pose tile 12** (same 7 + 5 new), **~1.7×**.
- **Smaller lift than brickwall, which confirms the resolution thesis.** On brickwall (720p)
  full-frame pose caught ≈0 far hits (swing 234); the tile was the whole fix. On PGC (1080p)
  the far player has more native pixels, so full-frame pose is less starved (already 7) and
  the tile adds the rest. More native res → less starvation → exactly as predicted. Third
  independent angle, same conclusion (ADR-159).
- **Jitter is gated, not shipped.** Full-frame pose's apparent peak (18494 px/s) was an
  ID-swap spike with the ball 144px away (not a hit); both pose paths throw such spikes, and
  the ball-at-wrist gate removes them — why ADR-157 pairs swing WITH ball. Precision protected.
- **Caveats:** gate firings at ADR-157's ~half-precise rate, NOT verified contacts; not yet
  watched (numbers≠verdict until playback). The transferable signal is the ratio, not the 12.

**Decision gate result:** far-pose/ball tile RECOVERS far-court hits on both 720p and 1080p
→ mechanism validated. Remaining before any build: (1) operator decision whether hit-level
capture is on the near-term roadmap (the reel does not need it), (2) a hand-labeled hit set
for a real precision/recall number. See [[project_far_serve_pose_coverage]], ADR-159.

### 2026-10-26 — CORRECTION: this session's "PGC 60fps/1080p" footage was a downloaded pro match, not PGC

Operator flagged that the `pgc-fieldtest-sept2026/*/sample-clip.mp4` files (4699a817 "Court 4",
etc.) are **a pro pickleball match downloaded off YouTube**, not PGC-camera footage. Verified:
`ffprobe` shows `handler_name=ISO Media file produced by Google Inc.` + `encoder=Lavf…` (a
download/remux signature), and these sessions have **no raw `.mkv`** beside them. The **real PGC
field-test recordings are the 30fps 1080p `.mkv` continuous files** (eda301d9 / c199a97c /
de3d1953[Tapo, excluded]) — all 30fps, no 60fps anywhere in the real capture.

**What this corrects in the 2026-10-25 entry and ADR-159:**
- "PGC raw is 1080p@60", "production (1080p) footage", "PGC density 13–18%", "native 9px far ball
  (PGC)" → all the **downloaded 1080p match**, not PGC. Relabel accordingly.
- **The temporal/fps leg is downgraded.** "The pipeline downsamples 60→30 (`CFR_FPS=30`) and throws
  away half the capture" is FALSE for PGC — PGC **records 30fps natively**, nothing is discarded.
  The 60-vs-30 A/B was me downsampling the downloaded 60fps clip; the benefit only exists if a
  camera actually captures >30fps, which PGC does not. 60fps is a camera-config question, not a
  free pipeline flag.
- **The "PGC 1080p generalization (+70% far hits, 7→12)" is RETRACTED** as a PGC result — it ran on
  the downloaded match. It remains a valid second data point on a different real 1080p source, but
  says little about PGC's behind-baseline camera.

**What STANDS (unaffected):**
- The **spatial downscaling** finding: 1920→512 (3.75×) starves the far ball (~9px→~2.4px) and the
  far pose/swing. The math is general and was also shown on **brickwall (a real 720p camera)**.
- **The far-tile fix** (aspect-correct upscaled crop) recovers far ball + far swing → far-hit
  capture — validated on **brickwall (real)** and the downloaded match. Mechanism holds.
- Far-hit capture = resolution problem, recoverable; soft/no-swing returns are the residual floor
  (brickwall). Near works (ADR-157). The reel does not need any of this (near ball carries crossings).

**Net:** the far-tile is validated on a real camera (brickwall) + a downloaded match, **NOT on the
actual PGC production camera (30fps, behind-baseline)** — that generalization is still open. Keep
TrackNet (ADR-159 unchanged on the detector). See [[project_detection_downscaling_bottleneck]],
[[project_far_serve_pose_coverage]].

### 2026-10-26 — Hit-capture exploration on a real brickwall rally: the gate is a DRIVE detector, not an all-contact detector

Combined near-court gate (full-frame ball+pose, ADR-157) + far-POSE tile (upscaled far crop
for the swing) over the real brickwall rally 928.8–958.5s (29.8s). Full-frame ball used for
the gate (far-ball tile deferred). Scratchpad: `hit_explore_bw.py`, frames in `hit_frames/`.
- **21 hits fired: 2 near, 19 far** (full-frame 12, far-pose tile ADDED 9 far). Verified 4
  frames by eye (project rule): 952.07 far (ball 5px, black player mid-drive), 938.7/939.2 far
  (ball at far players in a fast exchange), 946.53 near (white player deep dig) — **all real
  forceful contacts; the detector is not firing on empty air.**
- **The 2/19 split is shot-type, not a bug:** the far team drives (hard swing → captured), the
  near team mostly digs/resets softly (swing <1600 → missed). ⇒ **our hit capture is a
  DRIVE / hard-swing detector**, systematically catching drives/putaways/speedups and missing
  soft dinks/blocks/resets (no swing signal; ball cues for them failed, ADR-156).
- **Far-tile works** (9 real far drives recovered on a real camera). 
- **Open precision risk (not clearable from stills):** a few far hits cluster ~0.4s apart —
  possibly ball flybys past a far wrist during a firefight, not contacts. Needs full-video /
  labeled-set confirmation. ⇒ next: pick the hit taxonomy (hard shots vs all contacts), which
  decides whether the soft-shot gap matters, then build a hit-labeled set for real P/R.

### 2026-10-26 — Tile vs baseline for "every contact": the far-tile half-lifts the ADR-156 wall, doesn't clear it (real PGC + real hit labels)

Tests whether better contact-time ball tracking (this session's far-tile) revives ball-based
contact detection where ADR-156 failed. Real PGC footage (eda301d9 clean court, chunk3c
min1-2, 44 hand-labeled hits recovered from git: `eval/labels/hits/` in history). Ran k14
full-frame vs far-tile [600,390,1140,694] on the clip; measured **ball visible at the labeled
contact** (±3 frames, 45px). Scratchpad: `hit_vis_infer.py`, `hit_vis_score.py`.

| | baseline full-frame | + far-tile |
|---|---|---|
| FAR (24) | 9/24 (37%) | **13/24 (54%)** (+4 recovered) |
| NEAR (20) | 9/20 (45%) | 10/20 (tile doesn't reach near) |
| ALL (44) | 18/44 (41%) | **23/44 (52%)** |

- **Tile delivers reopening-condition (a) partially:** far contact-time ball visibility 37%→54%
  on real PGC. The resolution lever is real here, not just brickwall.
- **But not enough for "every contact":** even maxed, the ball is visible at only ~52% of
  contacts → a ball-track contact finder stays half-blind (ADR-156 wall half-lifted, not cleared).
- **Near court unmoved (9→10)** — near-contact ball loss is occlusion/motion-blur at the paddle
  (near ball is big, ~29px), NOT resolution; no crop fixes it, and near is ~half the contacts.
- 45px/±3f is a generous "seen" bar, so ~52% is an optimistic ceiling.

**Conclusion.** The far-tile is genuinely useful for far drive/contact RECALL, but **ball-track
"every contact" detection remains blocked even with it.** Complete-rally contact capture
realistically needs reopening-condition (b): a learned classifier on pose+ball+hands over the
existing ~100 labels + more — a model project, not a heuristic. "Hard shots only" (ADR-157) is
what's reachable today. See [[project_paddle_hit_finder]], [[project_detection_downscaling_bottleneck]].

### 2026-10-26 — Hit capture end-to-end P/R vs "every contact" (test A): REPRODUCED the frozen eval = 61% recall / 39% precision

Reproduced the pre-registered ADR-157 evaluator (`scripts/eval_swing_ball_hits.py`, recovered from
git commit 8eaa84b with its deps) in `--dev` on the eda301d9 chunk3c clip (min1-2, 44 hand-labeled
contacts). The real gate: swings = wrist speed >= **0.06 box-heights/frame** (size-relative, ~500 px/s
near / ~110 px/s far), **kept** when the tile-tracked ball is in play (>=3 pts within +-15f) and not
clearly outside the player's box; a ball not seen near the swing does NOT veto. Ball track =
`cache/bounce_pilot/chunk3c_eda301d9_0538_s000.tile.csv` (the far-tile track). Correct calib
(`cache/pgc_fieldtest/7358ef3f...calib.json`, the eda session).

| | recall | precision | near-rec | far-rec |
|---|---|---|---|---|
| min1 | 15/22 | 15/37 (41%) | 7/11 | 8/11 |
| min2 | 12/22 | 12/33 (36%) | 4/9 | 8/13 |
| **min1-2** | **27/44 (61%)** | **27/70 (39%)** | **11/20 (55%)** | **16/24 (67%)** |

Matches the pre-registered committed figure (27/44, 39%). Candidate generator: good recall,
moderate precision — not a shot counter (operator's 2026-10-19 not-production-ready call stands on
the 39% precision). Far recall 67% already uses the far-tile ball track.

**CORRECTION of an earlier same-day draft of this entry.** A first reconstruction hand-rolled the
gate with an ABSOLUTE 1600 px/s swing threshold + a mandatory ball-within-60px-of-wrist veto and
reported 16% recall / a "25% ceiling" / "only 36% of contacts have a swing" / "far tile adds ~1
hit." That was WRONG — the absolute threshold is ~3x too high near and ~15x too high far, and the
veto is not in the real gate. The size-relative gate catches far+soft swings the absolute one
misses, so the "most contacts are soft / physics wall at 25%" framing does not hold; the real
recall is 61% (far 67%). The honest limit is PRECISION (39%, candidate-not-counter), not recall.
For the narrowed scope (rally-level intensity ranking signal), 61%/39% is usable. See
[[project_paddle_hit_finder]].

### 2026-10-26 — Serve side-assignment is a measured hard-wall (~62%), not a quick heuristic fix

GT serves derived free from the hit labels (first hit of each rally cluster, >3s gap; side by
image-y, calib-free) = 26 serves (15 far, 11 near) across eda chunk3c + c199 glare. Scored 4
server-ID rules using the pose caches' correct cached court field (sidesteps the pgc_court_b calib,
which — separate finding — does NOT fit the eda301d9 clip: maps on-court points off-court).
Scratchpad: `serveGT2.py`.

| rule | ALL | FAR | NEAR |
|---|---|---|---|
| fastest swing (current) | 62% | 67% | 55% |
| earliest swing | 58% | 53% | 64% |
| deepest player (position) | 62% | 73% | 45% |
| ball-origin (track direction) | 35% | 33% | 36% |

- **Base rate is 58%** (always-guess-far). Every rule is barely above it — side-assignment does NOT
  work with simple signals, and it's not a threshold-tuning problem (4 different signals all ~55-73%).
- **Structural reason (same wall ×3):** at a serve both players are deep (position symmetric), the far
  serve swing is compression-crushed (swing grabs the near returner), and the far serve ball is
  invisible (ball-origin unavailable, resolves only 14/26).

**Conclusion / redirect.** Serve *side* is a hard problem here, not a quick win — park it unless a
feature needs serve side. The serve **gate** (rally-precision guardrail, drops warmup FPs) only needs
serve *detection* (serve-happened yes/no), where side is irrelevant — redirect far-serve effort there.
See [[project_far_serve_pose_coverage]].

### 2026-10-26 — Serve-review label audit: CVAT is the source of truth; brickwall far-serve precision 54-62%; new far set cut for the current proposer

Audited all serve-review labels before building anything on them. Scratchpad: `cvat_serve_verdicts_now.txt`
(read straight from the CVAT DB), `cut_far_hd.py`, `cvat_far_hd.py`.

- **The scratchpad verdict JSONs (`serve_verdicts_p16/full`, `serve_review_verdicts_p15`) are stale snapshots,
  not ground truth.** All predate both proposal CSVs (verdicts Oct 23 13:19-14:04; `serve_candidates_prefloor`
  15:33; `serve_candidates_HD` Oct 24). The same 8 far clips (proj 16 #30-37, confirmed via
  `cache/serve_review/far/review.csv` timestamps) carry different verdicts in each, because labels were revised
  and **11 CVAT tasks hold two contradictory labels** (e.g. `not_serve` + `wrong_side`) that each export
  collapsed differently. A "~20% serve precision" read off these files during this session was withdrawn (never logged).
- **CVAT current state:** proj 16 serve-review-far (old list, 37): 8 serve_contact / 4 wrong_side / 24 not_serve
  / 1 unsure. **Proj 18 serve-review-brickwall (42, fully labeled): far 7-8/13 (54-62%), near 29/29 (100%)** —
  the first trustworthy far-serve precision (range = task #6 labeled both `wrong_side` and `serve_contact`).
- **The current HD proposer was effectively unreviewed:** only 4 of its 22 far proposals match a proj-16 clip
  (session + serve_t within 2s): 2 serve, 2 not. HD covers only the 8 sessions with HD pose (499ed4b8, 52f4de24,
  72852da9 have none).
- **New review set:** `cache/serve_review/far_hd/` (22 clips, serve_t-4..+9s, timestamped names; manifest
  column `prior_proj16_idx` marks the 4 re-labeled overlaps as a consistency check) -> **CVAT project 19
  `serve-review-far-hd`** (tasks 322-343). Labeling rule: exactly one verdict per clip.

**Conclusion.** Far-serve precision on brickwall is ~54-62% (near is solved). The current PGC proposer's far
precision is unmeasured until project 19 is labeled. Any context-gate (dead-time / follow-on rally) work waits
for that clean set. See [[project_far_serve_pose_coverage]].

### 2026-10-26 — Missed clip starts: the serve is detected, then thrown away (fragmentation); "re-attach the opening" fixes most

Shipped clips run [first crossing - 3s, last crossing + 3s] (`src/render.py`, `pad_sec=3.0`) and sometimes cut
off the serve. Measured with production `rally_segments_from_predictions` (shipped settings: calib net line +
`court_wedge`, gap_sec=3.0, min_crossings=6) on full-session preds (`cache/scale/eda301d9_...session-000`,
`c199a97c_...session-002`) against real serve times = first hit of each hit-label rally (>3s gap). Scratchpad:
`start_miss.py`, `start_miss2.py`, `start_reattach.py`, `start_reattach_cap.py`.

- **Today, 8/17 serves are inside their clip** with >=0.5s lead-in (17 = serves whose point was detected; 8 more
  are short points that never form a rally, by design). Missed starts hit **near and far alike** (near 3/6,
  far 6/11), so the earlier "far serve ball invisible" hypothesis is wrong.
- **Cause (verified):** in 7/9 misses the serve crossing IS detected (a 1-4 crossing cluster at +0.1..+1.9s),
  then the ball goes undetected for 3-8s, the 3s split cuts the opening off, and min_crossings=6 drops it. 2/9
  have no crossings for 5-9s after the serve. Bigger pre-pad barely helps (5s: 9/17, 6s: 10/17, 8s: 12/17);
  `gap_sec=6` catches some but glues the previous rally on (starts 14-41s early) — consistent with not raising gap_sec.
- **Re-attach rule:** walk back from each kept rally, attaching dropped fragments (<6 crossings) that end within 8s
  of the current start and come after the previous kept rally, with a **cap on total move**. Matched against
  today's rallies (same points every variant):

| rule | in-sample (17) | held-out eda min3 (5) | start moves |
|---|---|---|---|
| today | 8 | 3 | — |
| re-attach, cap 10s | 13 | 4 | <=9.6s |
| re-attach, cap 12s | 13 | 5 | <=11.1s |
| re-attach, no cap | 14 | 5 | up to 47s (dead air) |

- Caveats: tiny n (22 points, one clip pair); rule designed on the in-sample points; the cap was chosen after
  seeing the all-rally move distribution (held-out only scored serves); a first held-out read of "6/6" matched
  against the extended starts and was flattering — superseded by the fixed-matching table above. Some clips now
  open with 6-11s before the serve (setup, not dead air). Needs playback review before any ship decision.

**Conclusion.** Most missed starts are a clustering problem, not a detection problem: the serve is seen and then
discarded. A capped re-attach (~10-12s) fixes most of them using only the ball track — no pose model, no extra GPU.
Next: before/after playback review of the moved clips; if it holds, a `src/` change behind a flag with tests.

### 2026-10-26 — Re-attach playback review: REJECTED (4 better / 1 same / 12 worse or wrong); why junk counts as a rally

Operator watched all 17 before/after pairs (cap-12s re-attach vs today; clips cut at detected start + 10s, so this
judges openings). Scratchpad: `render_start_review.py`, `why_rally.py`, `why_rally2.py`.

| verdict | n | clips |
|---|---|---|
| new start better (catches the real serve) | 4 | eda r04, r13, r17, r19 (r17/r19: today opened mid-rally) |
| same | 1 | eda r09 |
| today better: the re-attached piece is a toss or a failed serve | 7 | eda r02, r05, r07, r10, r15; c199 r02, r03 |
| new clip swallows a separate earlier point/rally | 4 | eda r11, r14, r21; c199 r01 |
| not a rally at all (today too) | 1 | eda r01 |

- **Why the numbers lied:** the earlier table scored "a labeled serve falls inside the clip". The fragments being
  re-attached are mostly ball-feeding tosses, failed serves, or the *previous* point, and those can contain a
  labeled serve too, just not *this* rally's. Inclusion is not the same as opening on the right serve. A
  start-quality metric must check that the clip opens on the serve that begins the point it contains.
- **The miss is real** (r13/r17/r19 opened mid-rally today), but a ball-track fragment can't tell "this point's
  opening" from "a toss / the previous point". Re-attach is not shipped.

**Why eda r01 (48.9-62.0s) passes as a rally.** 11 crossings, score **48.9**, *above* the session median (46.4,
range 32.0-64.4), so it would rank in the top half of the reel. Crossing gaps are
[2.0, 2.6, 0.63, 2.63, 0.2, 0.23, 2.3, 0.33, 0.97, 1.23] s. Two things inflate it:
1. **Net-line jitter:** crossing pairs 0.1-0.35s apart with the ball only 20-35px past the net line. No shot
   crosses and comes back that fast. The same pattern appears in r07 (6 → 4 after dropping such pairs) and in
   `c199` 34.5s (11 → 9).
2. **Tosses genuinely cross the net:** after removing jitter, r01 still has 7 slow (~2-2.6s) crossings, i.e. the
   ball being fed back and forth. Crossing count alone cannot separate this from play.
- Jitter de-bounce (drop a cross/re-cross pair < 0.4s) checked against hit labels in the labeled windows
  (eda 120-300s, c199 0-120s): it drops r07 (3-hit point, fine) but also eda 244.1s (a real 7-hit rally, 7 → 5)
  and does not drop r01. **Not a fix on its own.**

**Conclusion.** Rejected: the capped re-attach. Root cause of the r01-type junk: tosses plus net-line jitter pad
the crossing count. Candidate guardrails, untested: the serve/depth gate (built for warmup misses) on r01, and
crossing *cadence*, since tosses run ~2-2.6s per crossing and play runs ~0.6-1.5s.

### 2026-10-26 — Serve/depth gate on eda r01: does NOT catch it; drops 3 real rallies, exactly the mid-rally starts

Ran `scripts/tune_web.compute()` with and without `serve_gate` (net 22 ft, min depth 18 ft, window [start-1s,
start+3s]) on eda301d9 (`cache/pgc_fieldtest/7358ef3f-...csv`, the same footage and frame count as
`cache/scale/eda301d9_...session-000`; pose `cache/arm_swing/poses_pgc_7358ef3f.json`). Rally numbering
matches the playback review. Scratchpad: `gate_r01.py`.

- **r01 (toss junk) is kept:** depth 25.7 ft. Someone stands deep while the ball is fed, so the gate can't see it.
- **Dropped: r13 (17.1), r17 (13.4), r19 (16.7).** Playback (previous entry) confirmed all three are real rallies
  where today's clip starts **mid-rally**, with players already at the kitchen. So on this session the gate
  catches 0 junk and drops 3 real rallies. Every other rally reads 23-28 ft (r02 is borderline at 18.8).
- **Lead (in-sample, n=17, not validated):** low depth at the detected start marks a *late* start. Re-attaching
  only when depth < 18 ft would have changed exactly r13/r17/r19, all three judged "new better", with no
  "worse". It misses r04 (23.5 ft, also judged better). The rule was picked after seeing the verdicts, so it
  needs fresh playback on other sessions before anyone believes it.
- The `c199` pose-paired CSV (`34fab44c`) is a different recording from the `c199` session-002 used in the
  review, so it is not comparable and is skipped here.

**Conclusion.** The depth gate is not a guardrail against toss/feeding junk. Run as a rally filter here, it
removes real rallies whose start was detected late. Its useful reading may be the inverse: a flag that a clip's
start is late.

### 2026-10-26 — CVAT project 19 (far-serve review, current HD proposer, 22 clips): labeled

Operator labeled all 22 clips (13 s each at 30 fps; the proposed far serve sits at frame 120, i.e. 4.0 s). Pulled
via the API with the token minted and deleted per house rule. Scratchpad: `pull_p19.py`, `p19_labels.json`.
Four clips carry `wrong_side` plus a contact point; they are counted as wrong_side.

| verdict | n |
|---|---|
| far serve_contact | 15 |
| wrong_side (near serve) | 4 |
| not_serve | 3 |

- **Loose precision (a far serve somewhere in the clip): 15/22 = 68%.** Brickwall was 54-62%.
- **Timing (contact point vs the proposed moment):** only 5 marks are within ±1 s and 7 within ±2 s, so **strict
  precision is 7/22 = 32%**. The rest are 2.7-4.9 s off (two at frame 0, so possibly even earlier).
- **Swing strength separates on-time from off-time.**
  - Strong-swing proposals (≥4000 px/s, 11 clips): 7 on-time far serves (±2 s), 1 far serve at +2.7 s, 2 wrong_side, 1 not_serve.
  - Weak-swing proposals (<300 px/s, 11 clips; below the ADR-157 swing level): **0 on time**. There are 7 far serves elsewhere in the clip, 2 not_serve and 2 wrong_side.
  - A weak-swing proposal is effectively "a rally started near here", not a detected serve contact.
- **Overlap with the clip-start review:** the 7358ef3f proposals at 48/101/152/335/385/426/463 s are the review's
  rallies r01/r02/r04/r13/r15/r17/r19. A far serve was marked 3-4 s *before* the detected start on r04, r13 and r19,
  which agrees with the playback verdict that those clips start late. r01 has a far serve marked at about +4.8 s,
  which conflicts with the playback verdict "only a toss". This is unresolved.
- **Repeat-clip consistency vs project 16 (4 clips): 3/4 agree.** #10 is `not_serve` in p16 and serve at frame 0
  in p19. p16 used 8 s clips with the moment at 3 s, so the earlier serve may simply have fallen outside its clip.

**Caveat.** Labels were made just after the operator asked whether to mark "any serve". So off-time marks may be
"a far serve exists in the clip" rather than "the proposal is right". The loose and strict numbers bound the truth.

### 2026-10-26 — Project 20: longer lead-in re-cut of 5 p19 clips; slow-swing proposals have no consistent offset

Re-cut p19 #04/#12/#19 (not_serve) and #07/#10 (serve marked at frame 0) with a 10 s lead-in (19 s clips, proposal
at frame 300) → `cache/serve_review/far_hd_ext/`, CVAT project 20 (tasks 344-348). The operator marked the serve
that starts the point. Scratchpad: `cut_far_hd_ext.py`, `pull_p20.py`, `p20_labels.json`.

- Offsets vs the proposal: #04 **-5.4 s**, #07 **-3.9 s**, #10 **-4.4 s**, #12 **-9.6 s**; #19 still has no serve.
  #07 and #10 agree with their p19 frame-0 marks, i.e. the serve was just before the old clip start, which is a
  consistency check that passed.
- **Loose far-serve precision rises to 17/22 = 77%** (2 of 3 "not_serve" had the serve before the clip began).
- **The slow-swing proposals have no fixed offset:** -9.6, -5.4, -4.4, -3.9, -3.1, -2.8, +3.4, +4.8, +4.9 s.
  Shifting them by a constant can't fix them. They mark "rally activity near here", not a contact.
- **Clip-start ground truth for eda (the 7358ef3f proposals = the review's rally starts):**

  | rally | far serve vs detected start | today's clip (start-3 s) | playback verdict |
  |---|---|---|---|
  | r01 | +4.8 s | serve inside, tosses before it | "only a toss" |
  | r02 | -2.8 s | serve 0.2 s after clip start | today better |
  | r04 | -3.9 s | **cut off** | new better |
  | r13 | -4.4 s | **cut off** | new better |
  | r15 | +3.4 s | serve inside, tosses before it | today better |
  | r17 | -9.6 s | **cut off** | new start captures it |
  | r19 | -3.1 s | **cut off** (by 0.1 s) | new start captures it |

  The labeled serves agree with every playback verdict except r01. There, a serve at ~52.8 s follows the toss
  crossings that open the detected rally.

### 2026-10-26 — Stage 1 serve-anchored clip start: FAILS the pre-set bar (worse than today)

Proposed: start each clip 1.5 s before the last confident serve found in [previous rally end, sustained-play
crossing - 0.2 s]. Confident serve = a deep-player wrist swing ≥1600 px/s (`propose_serves.deep_swings`); the anchor
is the start of the last swing burst. If no serve is found, keep today's start and flag "no serve". Rules and bar were
frozen in `score.py` before results. Pose: yolov8x-pose@1280, dense, on every window
(eda 11,299 frames, c199 2,883, 365c 4,588). Scratchpad: `anchor/common.py`, `pose_windows.py`, `score.py`,
`score_rows.json`.

Ground truth = the serve of each rally's own point: the first hit of its hit-label point (eda 120-300 s, c199
0-120 s), or the operator's p19/p20 serve mark (eda r01/r02/r13/r15/r17/r19). Bar: ≥80% open 0.5-3.0 s before
their own serve; 0 swallowed points; "no serve" on most warmups and ≤~10% of real points.

| | today (first crossing - 3 s) | serve anchor |
|---|---|---|
| opens 0.5-3 s before own serve (17 points) | **10/17** | **6/17** |
| serve cut off (<0.5 s) | 4 | 7 |
| too long (>3 s) | 3 | 4 |
| swallowed an earlier point | 0 | 1 (eda r04, anchored 8 s early) |
| "no serve" flag: real points | — | 0/17 |
| "no serve" flag: presumed warmups (365c depth-gate drops, not individually watched) | — | 0/16 |

- **Why:** "deep player + fast swing" is not serve-specific. eda has 865 qualifying frames in ~376 s of windows,
  about 2.3/s (returns, ball chasing, walking, pose jitter). So "last swing before play" lands on the return
  (r08, +3 s), on a mid-rally swing (r13, +6 s) or on the previous point (r04), and some swing is always present,
  so the no-serve flag never fires. Fast-swing far proposals were on time in p19 only because they were already
  pinned to a rally start.
- **Cost (measured):** posing these windows took ~14 min for eda's 9.5 min of video (~1.5× realtime, local
  RTX 2000 Ada), because the [previous rally end, play] windows cover ~2/3 of the session.
- Note: today's start scores 10/17 under this own-serve ground truth, versus 8/17 in the earlier
  serve-in-clip measure.

**Conclusion.** Rejected: the swing-only serve anchor, both as a start fix and as a warmup signal. Not re-tuned on
this data, which is now spent for design. Untested next candidate, to be judged on a fresh session: require the
swing to be followed within ~1 s by a ball crossing heading away from the swinger's side.

**Addendum (same day): part of the Stage 1 failure is an implementation gap, not the idea.** `deep_swings` filters
players only by depth (court-y), never by court width. Of the ≥1600 px/s "serve" swings, **274/865 (32%) on eda and
50/244 (20%) on c199 come from people outside our court's width** (court-x outside -2..22 ft: the neighbouring court,
bystanders). Pose sees a median of 5-7 people per frame (max 11). The other 591/194 swings are on our court
(~1.6/s), so the swing signal stays non-specific even with the filter. Read Stage 1 as "this implementation
failed", not "serve anchoring cannot work". Unchecked suspicion: pose identity jumps (a wrist "moving" because
a different person was matched between frames) may inflate speeds further.

### 2026-10-26 — Why serves split off: the near-side ball is hidden by players at the kitchen (playback-confirmed)

Chart + overlay playback of eda r17 (414-432 s) and r13 (329-343 s), with tracked ball, image net line and counted
crossings drawn (scratchpad `anchor/timeline.py`, `anchor/overlay_clips.py`; served at `:8451/timeline/`). In both,
the ball reads FAR for long stretches mid-point (r17 418-426 s, r13 332-336 s). It is a real moving ball: x
830-1110 px, y 410-500 px against a net line at 512 px. It is not a static phantom.

- **Operator playback verdict:** the ball does come back to the near side, about 3 times in r17 and twice in r13
  (hovering in the near kitchen). It is **occluded by the near players standing at the kitchen**, so it is never
  detected there.
- **Effect:** the tracked side never flips, so no crossings are counted. The 3 s gap expires and the serve's crossings
  form a small group that min_crossings=6 drops. This is the mechanism behind the cut-off clip starts (r13, r17).
- Checked in passing: the phantom/scenery defences in place are `court_wedge` and `track_ball` (teleport rejection,
  2-candidate re-acquisition). The stationary-segment filter (`track_ball(min_seg_span=...)`) and the size/confidence
  floors exist but are off everywhere. None of them is the cause here.

**Conclusion.** Cut-off starts come from near-kitchen occlusion during dinks, not from the image-net-line geometry.
A fix should treat "ball still in play" (seen moving on the far side, disappearing near the net and reappearing)
as keeping the rally alive, rather than requiring counted crossings.

### 2026-10-26 — Bridge rally gaps with "ball seen moving": recovers cut-off serves but merges points (fails bar)

The 3 s gap is measured from the last *moving* tracked-ball frame (≥3 px/frame, within 2 frames) as well as from
crossings; rally = ≥6 crossings; start = first crossing. eda + c199, same own-serve ground truth as Stage 1.
Scratchpad `anchor/bridge.py`. Bar (set before running): merged points ≤ today, and ≥ half of today's cut-off
serves recovered.

| | today | bridged |
|---|---|---|
| opens 0.5-3 s before own serve | 10/18 | 6/16 |
| serve cut off | 5 | **1** |
| more than 3 s of lead-in | 3 | 9 |
| extra labeled points merged into a rally | 2 | **9** |

- It does what occlusion bridging should: r13 (+2.9 s), r17 (+3.6 s) and eda 283 s (+2.3 s) now keep their serve.
- But between-point ball movement (tosses, bounces, pickups) keeps clusters alive too, so neighbouring points merge
  and clips open long before the serve. **Fails the bar** (merges 9 > 2).

**Conclusion.** "Ball moving" is too broad a keep-alive signal. Untested next step: bridge only the occlusion signature,
where the ball is last seen moving toward the net and reappears on the far side within ~2 s.

### 2026-10-26 — Narrow occlusion bridge: no new merges, 2 of 5 cut-off serves recovered (misses the recovery bar by one)

Keep-alive only on the occlusion signature: the ball was last seen on the far side within 80 px of the net line,
moving toward the net, then is unseen for 0.2-2.0 s, then reappears on the far side. Constants were set before
running. Scratchpad `anchor/bridge2.py`. Signatures found: 22 on eda, 8 on c199.

| | today | narrow bridge |
|---|---|---|
| opens 0.5-3 s before own serve | 10/18 | 10/18 |
| serve cut off | 5 | **3** |
| more than 3 s of lead-in | 3 | 5 |
| extra labeled points merged | 2 | **2** |

- Changed starts: r13 331 s (-1.9 → +2.9 s, serve recovered), r17 416 s (-7.1 → +3.6 s, serve recovered), eda 242 s
  (+0.5 → +3.6 s, the serve was barely in and is now comfortably in). No other point moved, and there were no new merges.
- Still cut off: eda 283 s (-8.8), r02 98 s (+0.3), r19 460 s (-0.7). Their gaps don't show the signature.
- **Bar:** merges ≤ today, pass. Recover ≥3 of 5 cut-offs, **fail (2/5)**.
- Metric caveat found here: with today's 3 s pad, a clip starting exactly on the serve crossing (~0.5 s after contact)
  scores lead ≈3.5 s and counts as "long" under the 0.5-3.0 s window. Both +3.6 s cases are that. Separately,
  today's good starts sit at leads of 2.2-2.8 s, i.e. the first crossing is stamped ~0.2-0.8 s *before* the
  labeled serve contact. That is physically odd and suggests a hit-label time offset or a toss crossing just before
  the serve. Unresolved; it does not change which clips recovered.

**Conclusion.** The narrow bridge is safe on this data (no merges, nothing worse), but it only fixes 2-3 clips.
In-sample only; a fresh session (a96cbae3) with playback is needed before any ship decision.

### 2026-10-26 — Narrow occlusion bridge on fresh sessions: 11/12 changed clips judged good by playback

The `bridge2.py` rule was applied unchanged to every clean PGC session not used in its design: 1974ac52, 3e1caf84,
46fe3011, 7ace7db9, 81b38167, 85919543, a96cbae3. Excluded: eda/c199 (design), 365c798c (presumed warmup),
and Tapo/drill sessions via `footage_rules.usable`. The rule changed 12 rallies across 7 sessions; a96cbae3 and
7ace7db9 had no change. Operator watched all 12 (scratchpad `anchor/render_bridge_review.py`,
`:8451/bridge_review/`).

| change | n | operator verdict |
|---|---|---|
| start moved earlier | 5 | **4 captured the serve** (1974ac52 185s, 46fe3011 562s, 85919543 3s, 88s); 1 swallowed a prior rally (1974ac52 204s, moved 12.7 s) |
| two of today's clips merged | 1 | one good point (85919543 298s) |
| new rally (today has no clip) | 6 | **6/6 good points** (3e1caf84 354s, 46fe3011 280s, 81b38167 113s, 455s, 85919543 176s, 187s) |

- Unchanged rallies are identical to today, so there is no regression elsewhere.
- Not measured: cut-off serves the rule failed to recover on these sessions (only changed clips were reviewed).
- The new-rally gain is recall: points whose crossings were split by occlusion into groups under 6, now held
  together past 6.
- 365c798c (excluded): the rule glued 4 pairs of presumed-warmup segments, which shows it can merge.

**Conclusion.** On held-out footage the narrow occlusion bridge is net positive: +6 real points, 4 serves recovered,
1 good merge, and 1 bad move (a 12.7 s jump that pulled in a previous point). Candidate for a `src/` change behind a
flag, with a guard against long backward jumps.

### 2026-10-26 — Narrow occlusion bridge on the hand-labeled non-PGC videos (IoU≥0.5)

The `bridge2.py` rule, unchanged except that the 80 px near-net zone is scaled by frame height (80 px at 1080p,
53 px at 720p; decided before running). Scored with `eval.harness.match_intervals` at IoU≥0.5 against full label
files. IMG_7743 uses the pre-bump half (0-2900 s, pre-bump calib); it is the locked eval set and was only checked,
never tuned on. Scratchpad `anchor/bridge_labeled.py`.

| video | version | rallies | precision | recall | quality-1 recall | median start error |
|---|---|---|---|---|---|---|
| brickwall_30fps | today | 44 | 0.70 | 0.63 | 12/13 | 1.52 s |
| | bridge | 43 | **0.86** | **0.76** | **13/13** | 1.44 s |
| brickwall-SEMI | today | 31 | 0.77 | 0.63 | 12/18 | 1.50 s |
| | bridge | 32 | **0.84** | **0.71** | **13/18** | 1.61 s |
| pb_draft_cup | today | 22 | 0.86 | 0.56 | 7/10 | 1.50 s |
| | bridge | 22 | 0.82 | 0.53 | 6/10 | 1.45 s |
| IMG_7744 | today | 23 | 0.65 | 0.20 | 2/3 | 1.17 s |
| | bridge | 28 | 0.61 | 0.23 | 2/3 | 1.08 s |
| IMG_7743 eval (pre-bump) | today | 69 | 0.45 | 0.74 | 7/10 | 1.06 s |
| | bridge | 71 | 0.46 | **0.79** | **9/10** | 1.16 s |

- Large gains on both brickwall videos (doubles tournament, same venue as each other, different from PGC): precision
  +0.07 to +0.16, recall +0.08 to +0.13, quality-1 recall +1 each.
- Eval set: recall +0.05, quality-1 recall 7/10 → 9/10, precision flat.
- pb_draft_cup (singles): small loss (-0.04 precision, -0.03 recall, quality-1 7 → 6). IMG_7744: +5 rallies,
  precision -0.04, recall +0.03.
- Median start error is unchanged (about ±0.1 s), so the gain is whole rallies held together, not sharper starts.

**Conclusion.** The bridge generalizes beyond PGC: clear wins on brickwall ×2 and the eval set, small losses on
pb_draft_cup and IMG_7744 precision. The pb_draft_cup quality-1 loss is not yet diagnosed (playback needed).

**Follow-ups (same day).**
- **pb_draft_cup "lost" quality-1 rally (label 450.5-458.2 s) is not dropped:** the bridge extended its end from
  457.4 s to 463.8 s, so IoU fell from 0.67 to 0.45. The next labeled rally starts at 467.1 s, so nothing merged.
  This single tail extension accounts for all of pb_draft_cup's precision and recall loss. Playback of the tail is
  pending (`:8451/pb_review/`).
- **Reel ranking (`src/select.score_segments`, top 10).** The bridge swaps 0-3 of the top 10 per video
  (brickwall 2, SEMI 3, pb 0, IMG_7744 2, IMG_7743 1). Quality-1 rallies in the top 10, counted at IoU≥0.3 coverage:
  unchanged on four videos (5/13, 6/18, 5/10, 1/3); IMG_7743 eval drops 1/10 → 0/10. Better detection did not
  translate into more highlight-worthy clips in the top 10 here, which points at the ranker (see ADR-063's
  velocity-feature note), not the detector.
- **pb tail playback (operator):** the extra 6.4 s is the ball being tossed back. The bridge fired on a toss-back
  after the point.
- **Trimming slow bridge-attached pieces (no consecutive crossings <1.5 s apart), tested and rejected.**
  - Both ends: fixes pb (back to 0.86/0.56, 7/10) but undoes 4 of the 11 good held-out PGC changes (two recovered
    serves, two new points) and doesn't fix the bad one. Some real serve openings are slow too.
  - End only: still fixes pb and keeps all recovered serves, but loses 2 of the 6 new PGC points (46fe3011 280 s,
    81b38167 113 s) and part of the brickwall gain (recall 0.76 → 0.73, SEMI 0.71 → 0.66).
  - The harm it prevents (a 6 s toss tail on a clip that still contains its point) is smaller than the harm it causes
    (losing whole real points). Keep the untrimmed bridge; treat toss tails as a known cosmetic cost.

### 2026-10-26 — Highlight badges with the occlusion bridge: Marathon shifts most; occlusion rate is a partial ball-only Kitchen War signal

8 clean PGC sessions (pose caches `cache/arm_swing/poses_pgc_*.json`), rallies built with `cluster_crossings_keepalive`.

- **Marathon (longest) and Firefight (most crossings), top 3 per session.** The bridge changes 10/24 Marathon picks
  and 4/24 Firefight picks. Longest rally grows in 4 sessions (e.g. 1974ac52 16 → 23 s, 85919543 15 → 21 s). The
  1974ac52 23 s rally is the held-out bad case (a 12.7 s backward move that swallowed a prior point), so Marathon is
  the badge most exposed to merge errors.
- **Kitchen War from the ball alone.** Occlusion-keepalive rate per rally vs the pose kitchen-posture share
  (players at both kitchen lines; `pgc_types.in_kitchen_posture`, without the swing gate), 106 rallies with pose
  coverage:
  - Spearman **+0.26** (p=0.007). Crossing rate +0.03, duration +0.15.
  - Top-20% kitchen rallies: median occlusion rate 0.10/s, others 0.00/s.
  - Top-20% by occlusion that are also top-20% kitchen: **9/21** (chance ~4.2).

**Conclusion.** The occlusion rate carries real Kitchen War signal for free (about 2× chance) but is too weak to award
a badge alone, where precision is the bar. Use it as a cheap candidate filter before pose, or as a tiebreak. The
bridge makes the ball-only badges measure whole rallies, but Marathon needs a merge guard before it can be trusted.
## 2026-10-27 — Badges on a full 25-minute YouTube session through the pod's own code: pose cost, and why badges must be decided per session, not per part

**Why.** Before badges go anywhere near production, the operator asked for a full-length session, not just the 5-15 minute clips used so far. Also: is a part's "typical swing" stable enough for each pod to award badges on its own?

**Setup.** `videos/brickwall_30fps.mp4` (YouTube, 1280×720 30 fps, 1513 s — the substream's resolution), cached k14 predictions, occlusion bridge on. Run locally through the same functions the staging pod calls after inference (scratchpad `fullrun/run.py`): `detect_candidates` → `src/pose.py` (yolov8x-pose TorchScript, fp16, batch 8) on rally windows → `src/badges.py` → full / burst / top-10 reels. RTX 2000 Ada (the staging pod's GPU type), local torch 2.13 rather than the pod's 2.1 (same TorchScript file). Code: `staging/badges` 1605a4f (before the measure/decide split; the split reproduces it exactly).

**Cost.**

| step | time | note |
|---|---|---|
| rally detection | 0.4 s | 42 rallies |
| pose | **1394 s (23.2 min)** | 27,329 of 45,396 frames (60%), steady 19.7 fps |
| badges | 3.7 s | 685 swing peaks |
| cut (full + burst + 10 clips) | 31 s | |

- **Pose runs at 0.92× real time on this pro footage**: a 25-minute session adds about 23 minutes of pod time on top of TrackNet. Rec play has more dead time between rallies, so a smaller share of frames. Not yet measured on rec footage or on an L4.

**Badges (whole video as one part).** Typical swing 1.95. 15 candidates: 10 Kitchen War (margins 1.06-1.55), 5 Quick Hands (1.00-1.25; five rallies exactly at the 4-fast-swing bar). Awarded: **Kitchen War 929.2 s, Quick Hands 554.4 s**. No Hardest Swing, First Strike or Killer Shot. Both badged rallies are in the top 10 by score (ranks 3 and 5).

**Per part vs per session (same poses, split by time).**

| split | typical swing per part | badges if each part decides | badges decided per session |
|---|---|---|---|
| 10-min parts (3) | 1.96 / 2.00 / **1.73** | **7** (3 Kitchen War, 3 Quick Hands, 1 First Strike) | 2: Kitchen War 929.2, Quick Hands 1063.6 |
| 15-min parts (2) | 1.95 / 1.95 | 4 | 2: Kitchen War 929.2, Quick Hands 554.4 |

- **Per-part awarding breaks "one per session" outright** (7 badges where the session earns 2), and the last 10-minute part's typical swing was 11% lower, which is what let a First Strike through there.
- Decided per session, the result matches the whole-video run, except Quick Hands with 10-minute parts: the 554.4 s rally crosses the 600 s split, so each half saw fewer fast swings, and the tie-equal 1063.6 s rally won. Real parts split at the same kind of boundary.

**Conclusion.** Badges are decided per session by the console from every part's measurements (pods measure only), which became `feature/pod-badges` ee01dda + console `feature/session-badges`. Pose cost (~0.9× real time on dense play) is the open cost question; measure it on staging with real parts.

## 2026-10-27 — 9:16 framing: ball only vs ball + players vs + serve start (brickwall full run, PGC Court B)

**Why.** The 09-28 ball-following crop cut players out in doubles. The pod now poses every rally (badges), so the window can keep the ball and as many players as fit (`src/framing.py`). The operator also asked whether badges should be known before cropping.

**Setup.** `scripts/vertical_framing_eval.py` on the 10 top clips of two runs, with the poses each run produced: brickwall_30fps (25-min full run, 720p, behind the baseline) and PGC Court B `46fe3011` (1080p, side-on, local only). Ball = the tracked x detection uses; players = on-court pose boxes. Measures from detections, not from watching. Three rules: ball only (09-28), ball + players (the window keeps the ball 0.1 window-widths inside the edge and, within that, shows the most player width, the player nearest the ball counting double; applied on every frame, the ball's unseen frames filled by interpolation), and + serve start (frame the server, the baseline swing `badges.serve_peak` finds, until 0.3 s past the first net crossing).

| | Brickwall: ball / +players / +serve | Court B: ball / +players / +serve |
|---|---|---|
| Swings shown (wrist in window at each swing peak) | 91% / 93% / 94% | 88% / 90% / 87% |
| Players fully in window | 80% / 89% / 90% | 69% / 74% / 73% |
| Ball inside window (frames tracked) | 100% / 99% / 98% | 100% / 100% / 97% |
| All kitchen players in window, during stand-offs | 66% / 97% / 97% | 81% / 97% / 97% |
| Server fully in window at serve contact | 2/9 / 2/9 / 8/9 | 6/10 / 6/10 / 10/10 |

The actual Kitchen War clip: all kitchen players in 65% (ball) vs 99%; Quick Hands 63% vs 97%. Hold past the crossing swept 0 / 0.3 / 0.6 / 1.0 s: brickwall server 5→8→9→9 of 9; Court B swings shown 85→87→84→83% (the return right after the serve is the cost). Applying the player rule only on frames with the ball seen (first try) gave Court B 84% swings shown, since the ball is tracked in few frames there.

**Conclusion.** The player rule is what matters; it fixes the kitchen stand-off, which ball-only cuts in a third of frames. Badge-aware framing would add little: Kitchen War / Quick Hands are already 97–99%, the hardest and last swings' hitters 8–10 of 10, and First Strike is covered by the serve start, which applies to every clip. So framing can be decided before badges; when to crop is a practical choice (only delivered clips, high-res source). Side-on four-player spreads remain the limit (Court B players fully shown ~73%).

**Caveats.** 20 clips, two cameras, two real badged rallies; "first swing" was a poor stand-in for the serve (the serve check above uses the detected serve). Not yet watched — the vertical and side-by-side clips are local (scratchpad `vertical/`).

## 2026-10-27 — Staging: a full live-replayed session with badges on (Lifetime Fall Classic, 3 parts)

**Why.** Players leave ~10-15 min after a game ends (operator), so clips AND badges must be final by then. First multi-part staging session with badges on, on the cloud GPUs.

**Setup.** "Lifetime Fall Classic.mp4" (YouTube, fixed behind-baseline camera, 1080p60, 21.7 min), re-encoded to camera-like 1080p30 parts of 600 / 600 / 102.7 s. Calibration marked by hand from a still (`calib/lifetime_fall_classic_calib.json`, 11 points, RMSE 0.28 ft, overlay checked). Replayed on the game clock: each part uploaded (29-30 s for 10 min) and queued when it would have finished recording. Staging console 76da4fa (badges re-decided when each part's job finishes), staging pod code 11d3934 (BADGES on, clip every rally).

| part | queued after recording ends | GPU | machine start | ball detection | badge pose | done | after game end (06:50:15) |
|---|---|---|---|---|---|---|---|
| 1 (0-10 min) | 1.3 min | RTX 2000 Ada | 1.0 min | 6.8 min | 6.4 min (6,670 frames, 17 fps) | 06:57:22 | +7.1 min |
| 2 (10-20 min) | 0.9 min | RTX 4000 Ada | 1.3 min | 6.1 min | 2.4 min (3,269 frames) | 07:02:11 | **+11.9 min** |
| 3 (20-21.7 min) | 0.6 min | L4 | 2.0 min | 0.7 min | 0.4 min | 06:54:42 | +4.5 min |

A 10-minute part took 13.6-17.4 min from end of recording to done. Badges were re-decided 10 s after part 1 finished and 7 s after part 2 (final at 07:02:18, +12.1 min): Killer Shot (part 1, score 37, rank 18) and Kitchen War (part 2, score 60). 28 rally clips, 10 delivered (badged + best by score).

**Findings.**
- **The deadline is the last full part's processing**, not badges: clips and badges were final 12 min after the game. A game ending exactly on a part boundary puts the last full part at ~14-17 min after the end -- past 10-15 min. Ball detection (6-7 min per 10-min part) is the larger share; pose is 2.4 min on an RTX 4000 Ada but 6.4 min on an RTX 2000 Ada.
- **No clip carried a framing path**: `src/framing.py` was missing from `pod_deps.POD_DEPS_FILES`, the lazy import failed on the pod, and the best-effort step swallowed it. Fixed (dc5661c) with a test over the pod's whole import closure.
- **Pod leak reproduced**: all three pods were still RUNNING 3-10 min after their parts finished; only the L4 was the session's legitimate warm pod. Terminated by id.
- The L4 billed $0.59/hr against the $0.50 cap.

**Caveats.** One session; GPU type is whatever the orchestrator rented. My first read of part 2 ("8 minutes to start") was wrong -- the job's message field lags the stage; stage timestamps showed a 1.3 min start.

## 2026-10-27 (later) — Staging replay #2: framing fixed, sharp + vertical delivered for a sample session

**Setup.** Same Lifetime Fall Classic 3-part replay on the game clock, staging pod code d0539a9 (framing module shipped). Then `desktop/scripts/sample-high-res.mjs` played the venue desktop: heartbeat as the staging agent, trim each offered clip from the original 1080p60 file, crop + upload through the app's own `deliverHighRes`.

**Result.** Game end 07:41:46. Parts done +4.8 min (part 3, RTX 4000 Ada), +9.0 (part 1, RTX 2000 Ada), +13.2 (part 2, RTX 4000 Ada); badges final 07:55:00 (+13.2): Kitchen War (part 2) and Killer Shot (part 1) again. 28/28 rally clips carry a framing path. The console offered exactly the 10 delivered clips; each was trimmed, cropped to 9:16 (608x1080, no upscale) and uploaded in 9.5-17 s (~2 min for all 10, starting 07:59). The share API returned 10 vertical links and `/r/<share>/test` served 200. Pods terminated by id right after (3 were still RUNNING).

**Caveats.** The stand-in desktop ran after the session finished, not alongside it; on a venue Mac clips would sharpen as each part lands. Vertical framing not yet judged by watching. Console deploy of c354bad (video/mp4 override) blocked by a Netlify-GitHub clone failure, so the sharp/vertical files are still served as application/octet-stream on staging.

## 2026-10-27 (evening) — Staging replay #3: 5-min parts + warm machine + GPU order + faster cutting

**Setup.** Lifetime Fall Classic replayed as 5 parts (4 x 300 s + 102.7 s) through the real desktop agent API (create job -> presigned PUT -> complete) on the game clock; recording started 10:17:56 UTC, game end 10:39:38. Staging pod code 138f660, console 8ba1144, orchestrator with the reordered GPU list + live $0.50 cap and the warm-job tick. Stand-in desktop (`desktop/scripts/sample-high-res.mjs --camera`) running alongside. (Part 1 went ~1.5 min late: my driver sent `size` instead of `sizeBytes`.)

| part | machine | queued -> done |
|---|---|---|
| warm job | RTX 4000 Ada, rented 10:20:01, waiting 10:21:49 | — |
| 1 | warm machine | 10:23:39 -> 10:30:18 (6.6 min, 0 s pickup) |
| 2 | new RTX 2000 Ada (no faster card free) | 10:28:15 -> 10:38:13 (10.0 min incl. 0.75 min pickup) |
| 3 | warm (RTX 4000 Ada) | 10:33:15 -> 10:38:58 (5.7 min) |
| 4 | warm (the RTX 2000 Ada, reused) | 10:38:15 -> 10:43:49 (5.6 min) |
| 5 | warm (RTX 4000 Ada) | 10:39:50 -> 10:41:50 (2.0 min) |

**Result.** All clips done **+4.2 min** after the game (13.2 min in replay #2); badges final +4.3 min (Kitchen War part 3, Killer Shot part 1); all 10 shown clips sharp + vertical +4.6 min (10:44:11). Uploads 16-17 s per 5-min part. 19 vertical crops made over the session (clips that were top-10 at the time; some later dropped out).

**Findings.** The warm job queued exactly at part length - 3 min and the machine was waiting before part 1. With 5-minute parts a part takes longer to process (5.6-10 min) than to record, so one warm machine can't keep up: part 2 rented a fresh machine and got the slow RTX 2000 Ada (faster cards out of stock). A second warm machine during play would close that. Two pods were still RUNNING after the session (one is the session's legitimate 12-min waiter).

## 2026-10-27 (night) — Staging replays #4 and #5: idle machines after a session

**#4 (session-end report only).** The console recorded the session's end (5 parts) and told both pods "stop" at ~11:33, but both stayed RUNNING with uptime -7/-9 s and 0% CPU ten minutes later: RunPod restarts a pod's container when pod_driver exits, so a finished pod never shows EXITED -- the only state the orchestrator terminated on. Since PIC-138 removed the pod's own RunPod key, finished pods billed until the 3-hour job deadline (production too). Terminated by id.

**#5 (fix: console `pods/<id>/needed` + orchestrator terminates after two "not needed" polls; done marker; warm pod registers before prefetching).** Recording 11:52:34, game end 12:14:17; warm job 11:55:01 (RTX A5000), part 2 on a fresh RTX 2000 Ada at 12:03.

| | last part done | pod gone (20 s watch) | idle after its last part |
|---|---|---|---|
| RTX A5000 (warm; parts 1, 3, 5) | 12:16:01 | by 12:17:57 | ~1.9 min |
| RTX 2000 Ada (parts 2, 4) | 12:18:35 | by 12:20:44 | ~2.1 min |

All clips +4.3 min after the game, badges final 12:18:40 (Killer Shot, Kitchen War), all 10 shown clips sharp + vertical by 12:19:03. GPU ~ $0.17 for the 21.7-min game (A5000 ~22.6 min, RTX 2000 ~17.7 min), against ~$0.22 for replay #3 cut short by hand and ~$0.27 left alone. After-session idle ~4 machine-minutes (was 13-24). Remaining idle: the warm machine's ~2.5 min head start and short gaps between parts.

## 2026-10-27 (night) — Faster ball detection: cheaper court mask + float16 + XLA (local RTX 2000 Ada)

**Why.** Ball detection was ~3.5 min of each 5-min part on the cloud cards, so one machine couldn't keep up with play. Profiled `scripts/pod_infer.py` (`scripts/profile_pod_infer.py`, 600 trios of a real 1080p30 part): decode 5.1 ms/trio, **CPU prep 37.7**, **GPU model 38.9**, post 0.8. The court mask was a numpy multiply over every full 1080p frame.

**Changes, each measured on 1080p frames (CPU limited to 4 cores to resemble a pod):**
- Mask with `cv2.bitwise_and` (0/255 mask) instead of `img * mask`: prep 40.8 -> 15.1 ms/trio, **bit-identical** model input. (Resizing before masking: 14.3 ms but changes the input -- rejected.)
- Model in float16 (layers rebuilt from config; the saved model pins float32): 40.3 -> 19.6 ms/trio. XLA (`jit_compile`): 24.4 fp32, **13.3 fp16+XLA**. On 1,800 frames all three kept every detection (shifts <= 0.5 px at 512 wide).

**End to end** (`pod_infer.py`, defaults now fp16 + XLA + bitwise mask; `PIC_VISION_INFER_FP16=0` / `_XLA=0` restore):
- LFC 5-min part (9,000 frames, 4 cores): 144 s -> 61 s wall (65 -> 169 fps); 8,997/9,000 detections identical; **the same 8 rallies to the hundredth of a second**.
- brickwall_30fps (45,396 frames, labelled): old 73.8 fps (16 cores) vs new 230 fps (4 cores); 120 frames (0.26%) differ, 12 found/not-found. Scored at IoU>=0.5: old 44 rallies, 31/49 matched, recall 0.633, 5.16 FP/10 min; new 45 rallies, 31/49, **recall 0.633**, 5.55 FP/10 min, boundary 1.42 -> 1.43 s.
- fp32 + XLA alone (119.8 fps): 32 frames differ and **the same extra 45th rally** -- so it is a borderline stretch that flips with any change in arithmetic order, not a float16 effect; float16 + XLA costs nothing more and is faster.

**Not yet measured on the cloud cards** (fewer/slower CPU cores, A5000/RTX 4000 GPUs); next is a staging replay.

## 2026-10-27 (late) — Staging replay #6: faster ball detection on the cloud; orchestrator blind after ~50 requests

**Setup.** Same 5-part replay, pod code 9eccc2f (float16 + XLA + cheaper mask). RunPod had none of the faster cards: every pod was an RTX 2000 Ada. The warm job was claimed at 15:30:00 but its pod only appeared at 15:34:36 (capacity retries), so part 1 rented its own pod at 15:33.

**Result.** Game end 15:48:53; all clips done **15:50:42 (+1.8 min)**. Ball detection ("inference" stage) per 5-min part on the RTX 2000: 68 s, 46 s, 62 s, 44 s (was ~3.5 min). Part totals from claim: part 2 6.3 min (10.0 in replay #3 on the same card), part 3 4.9, part 4 3.2, part 5 1.5 -- under the 5-min real-time line from part 3 on, so one machine keeps up even on the slow card.

**Finding.** Both pods were still RUNNING (restart loop) 9 min after their last part although the console answered `needed: false`. The orchestrator's Workflow instances had every read fail from 15:47:30 (job state, RunPod pod state and needed all null) after ~15 successful polls: Cloudflare Workers **Free** caps a Workflow instance at **50 external subrequests** (Paid: 10,000). Each poll makes 3 (2 before the needed check), so a job Workflow goes blind ~15-25 min in -- no cancel, no finished-pod detection -- and pods run to the 3-hour deadline (enforced from the Workflow's own clock). Replay #5's termination worked only because its instance happened to restart partway. Applies to production too. Pods terminated by id.

## 2026-10-28 (00:30 TW) — Staging replay #7: once-a-minute cleanup removes every machine on its own

**Setup.** Same 5-part replay; console 59f10f6 (GET /api/runner/pods) and the staging orchestrator with the cron cleanup (machines handed off at check-in; cleanup terminates not-needed machines idle 90 s+, past the deadline, or vanished). No manual termination.

**Result.** Game end 16:53:43; all clips 16:55:59 (+2.3 min), badges 16:56:03. Machines: A4500 (warm; parts 2-3) last part 16:51:39 -> gone by 16:54:13; RTX 2000 (parts 1, 4) and a fresh A4500 (part 5) last parts 16:55:51 / 16:55:59 -> RunPod empty at 16:58:20. ~35 machine-minutes, ~$0.14 (~$0.40 per hour of play).

**Seen.** RunPod had no capacity at 16:34 and 16:35 for any card on the list ("There are no instances currently available"); the warm job's third try (after a 3-min backoff) got an A4500 at 16:38, after part 1 (16:37) had been claimed -- part 1's own pod also waited ~4 min for capacity. When the A4500 finished part 3 (16:51:39) another machine was the session's waiter and nothing was uploading, so warm_pod_next told it to stop; the last part (16:53:52) then needed a fresh machine. Next: retry a warm job every ~30 s, start it a little earlier, and keep a second machine for one part length while the session is recording.

## 2026-10-28 (09:30 TW) — Staging replay #8: warm machine rented at recording start; part 1 held for it

**Setup.** Same 5-part replay; console 0b3a4ec (PREWARM_LEAD_SEC 180 -> 360, so with 5-min parts the warm job is queued on the first tick after recording starts; claim_next_job holds a queued part while its session's warm job is queued/starting and < 8 min old).

**Result.** Recording 01:07:52 UTC, game end 01:29:45. Warm job queued 01:08:00, RTX 4000 Ada ($0.28/h) on the first try, checked in 01:09:09; it took part 1 at 01:13:23 (12 s after upload) and parts 2-4 (each 3.1-4.9 min from claim). Part 5 (01:29:36) arrived while it was on part 4, so a fresh RTX 2000 Ada was rented (01:30:00 -> done 01:33:01). All clips done 01:33:01 (**+3.3 min**), badges 01:33:05; all 10 shown clips sharp + vertical by 01:31:54. Machines gone 01:33:07 and 01:35:04 (cleanup, no manual action). ~30 machine-minutes (25 + 5), **~$0.14** (~$0.37 per hour of play).

**Seen.** The hold never had to act (the warm machine was ready 4 min before part 1); idle was the warm machine's 4.2-min wait for part 1, ~2.2 min of gaps between parts, and ~1.5 + ~2 min after each machine's last part. Finish time was set by the end of the session: part 4 (queued 01:27:54) finished 01:31:32 and part 5 needed a machine of its own; replay #7's +2.3 had a faster part 4/5 pair. **Correction to my 10-28 reading of replay #7:** its 5.6-min warm start was RunPod capacity retries (logged in the #7 entry above), not an image download; machine-minutes count from pod creation, so #7's ~35 min / ~$0.14 stands.

## 2026-10-28 (11:00 TW) — Staging replay #9: 720p uploads (the dual-stream design); a stuck machine start nobody caught

**Setup.** Same game and 5-min parts, but the desktop driver uploaded **720p30 ~2 Mbps** copies (cut from the original 1080p60 once, like a camera's sub-stream); the stand-in desktop cut sharp + vertical clips from the 1080p original, as the venue machine does from the main stream. Console 0b3a4ec.

**Detection, 720p vs replay #8's 1080p (parts 1-4; same rally = IoU >= 0.5 within the part).** 1080p 26 rallies, 720p 27; **18 matched** (+1 at 1080p 120-132 vs 720p 115-127, IoU 0.41); 7 found only at 1080p, 8 only at 720p. Of the 10 shown clips, 6 are the same moments. Kitchen War: same rally (p3). Killer Shot: different rally (1080p p1 120-132, 720p p4 268-290). 720p scores generally lower. Part 5: 1 rally each. No collapse here, unlike the 10-27 PGC harness (13 -> 4-6 rallies) -- but this is a YouTube pro match, not a venue camera, and there are no labels to say which list is better. Upload time unchanged (17-19 s per part): the 720p copies' 2 Mbps matches the 1080p copies' ~1.9 Mbps.

**Timing.** Recording 02:31:05 UTC, game end 02:52:58. Warm RTX A5000 ($0.27/h) up 02:32:23, parts 1-4 (3.4-3.6 min each from claim). Part 5 (queued 02:52:5x) got a fresh RTX 4000 Ada in Iceland at 02:53:06 whose container **did not start for 10.2 min** (runtime null until ~03:03:20; a host without our image). Part 5 done 03:04:16, badges final 03:04:19 (**+11.4 min**); the 10 shown clips were sharp + vertical by 02:55:35 (+2.6), and part 5 changed none of them. Machines gone 02:57 and 03:06:10. ~37 machine-minutes, ~$0.17.

**Bug.** The orchestrator's 8-minute stuck-start retry (ADR-101) never fired: `reelJob.ts` treats any change to the job's `updated_at` as the pod checking in, and its own `record-gpu` PATCH (gpu + podId, right after creating the pod) changes `updated_at`, so the first poll a minute later reads "checked in" and hands the pod to the cleanup -- which keeps it because the job is running on it. Same comparison and PATCH on origin/main (production's `checkedIn` path), so a container that never starts is not retried there either; here the job would have hung until the 3-hour deadline had the container never started.

## 2026-10-28 (12:00 TW) — Staging replay #10: 720p, all of today's fixes; one machine for the whole session

**Setup.** Same 720p parts as replay #9 (cloud gets 720p30 ~2 Mbps; stand-in cuts sharp + vertical from 1080p). Console 1befc3c: warm machine at recording start, part held for a starting machine, **part held for a machine finishing the session's previous part** (stage inference or later), staging orchestrator c97c73d0 (check-in = stage moves; stuck start replaced after 4 min).

**Result.** Recording 03:21:10 UTC, game end 03:43:03. One RTX 2000 Ada ($0.24/h, Iceland) rented 03:22:02, started 03:23:15 (1.2 min). It took every part: 1-4 at 4:02-4:16 each from claim; part 5 (queued 03:42:55, while part 4 was at badges) was held and taken by the same machine 5 s after part 4 finished (03:45:53 -> 03:47:03). Final list (badges) 03:47:07, **+4.1 min**; 10 shown clips sharp + vertical by 03:46:40 (+3.6). Machine gone ~03:49:00 (cleanup). **~27 machine-minutes, ~$0.11** (~$0.30 per hour of play).

**Per 5-min part on the RTX 2000 Ada:** prep ~20 s, ball detection ~45 s, **badges (pose) ~2:15-2:35**, cut + upload ~35 s. Badges are now ~60% of each part.

**Seen.** 29 rallies (replay #9, same 720p files on an A5000: 28). Kitchen War is the same rally as #8-#9 (p3 215-232). Killer Shot moved again: p2 23-46 here, p4 268-290 in #9, p1 120-132 at 1080p in #8. So it is not stable across GPU types even on identical input (float16 + XLA arithmetic differs by card); worth checking how close the Killer Shot candidates' measures are.

### 2026-10-27 — Production-faithful harness: 720p input loses ~30% of ball detections on PGC footage (contradicts 08-28 "720p ≈ 1080p")

Built a harness that copies the dual-stream production input (scratchpad `prodtest/harness.py`):
1. Substream copy: 1280×720, 30 fps, 2048 kbps (the camera's VE_1 sub-stream setting).
2. The pod's own 30 fps CFR re-encode (crf 20).
3. `scripts/pod_infer.py` with the production k14 weights and `--calib`, with `calibration_resolution` set, as the console writes it.
4. `src.rallies.detect_candidates` (production rally code, bridge off).
5. Pose on the 720p frames, scaled back to calibration coordinates.

Footage: PGC 7ace7db9 (real camera model, 1920×1080 source, 10 min). The court mask in `pod_infer.py` builds at calibration resolution and resizes, so it is correct at 720p; coordinate ranges match between runs.

| input | ball detected in | rallies |
|---|---|---|
| 1080p, cached pod run (09-28) | 27.1% of frames | 17 |
| 1080p, local harness (control) | 25.6% | 13 |
| 720p, high quality (crf 16) | 18.1% | 4 |
| 720p, 2 Mbps (substream copy) | 17.7% | 6 |

- **Resolution, not compression, is the cause.** High-quality 720p is no better than 2 Mbps. The local 1080p control nearly reproduces the cached pod result, so the harness is sound.
- **This contradicts the 2026-08-28 finding "720p detects as well as 1080p"**, the basis for sending the 720p sub-stream to the cloud (dual-stream architecture).
- **Likely mechanism (unverified):** `pod_infer` resizes every frame to 512×288 with `cv2.resize`. From 1080p that keeps the small far ball sharp; from an already-smoothed 720p frame (ffmpeg here; the camera's scaler in production) the ball may be softened below detection.
- **Not yet tested on a REAL camera sub-stream.** None exists on this machine (the last 720p file is a Sept cloud-job proxy). The copy starts from an already-compressed 1080p file, so it may be harsher than reality.
- **Badge consequence:** the same session's badges at 720p are entirely different rallies than at 1080p, because rally detection changed.

**Conclusion.** Production detection on the 720p sub-stream may be finding far fewer rallies than the 1080p field test. **Needs a real sub-stream recording before the 2026-11-01 Pickleday test.** If confirmed, options include sending a 1080p sub-stream (camera allows 1080p only at 15 fps on these units; ADR-131 floor is 25 fps) or changing pod_infer's resize.

**Follow-up (same day): the shrink step in `pod_infer.py` explains part of the 720p loss.** Same 720p 2 Mbps copy, with only the 1280×720 → 512×288 resize in a scratch copy of `pod_infer.py` changed (scratchpad `resize/`). Rallies compared against the local 1080p control (13).

| resize | detections | rallies | 1080p rallies overlapped | rallies not at 1080p |
|---|---|---|---|---|
| linear (today) | 17.7% | 6 | 4/13 | 3 |
| **nearest** | **21.8%** | 11 | **8/13** | 2 |
| sharpen (unsharp 1.8/-0.8) + linear | 19.9% | 12 | 6/13 | 7 |
| cubic up to 1920×1080, then linear | 18.6% | 8 | — | — |
| area | 15.8% | 4 | — | — |
| 1080p linear (control) | 25.6% | 12 | — | — |

- The ordering confirms the softening mechanism: more smoothing hurts, none helps.
- **Nearest recovers about half the gap** with few extra rallies. Sharpen adds spurious rallies.
- About 4/13 rallies are still lost, so 720p also loses real information.
- Before any change: (1) a real camera sub-stream recording; (2) a no-regression check of nearest on the labeled videos; (3) `pod_infer` behind a setting, through pipeline staging.

**Staging parity (same day): the local harness reproduces the staging pipeline.** A 5-min brickwall-SEMI window was made into a 720p, 2 Mbps sub-stream copy, then run as a real staging reel job (staging code d6f2fcf, bridge on; job 1127d709, RTX 2000 Ada pod) and locally with the pod's exact steps.
- Staging: 11 rally candidates, 10 top-rally clips.
- Local, re-encoded with **h264_nvenc p4 cq20** (the pod's encoder): 11 rallies, and all 10 staging clips match a local rally within 1 s (whole-second rounding). The 11th local rally is simply not in the top 10.
- With the local re-encode on libx264 crf20 instead, two rally starts shifted by 3-4.5 s, so the encoder matters at boundaries.
- The harness now uses NVENC. Local harness results can stand in for staging for experiments; staging remains the final check before production.

### 2026-10-29 — Badge pose with decode/letterbox prefetch: x1.2 on RTX 2000 Ada, identical measures

Why: the 10-29 production run showed pose (badges) at ~2:40 of every 5-min part (25-28 fps on A4500 / RTX 4000 Ada). With it, a part took ~5:40, so one machine fell behind real time.

Change: `src/pose.py` `pose_video` decodes and letterboxes on a background thread, up to 4 batches ahead of the GPU. Same batches in the same order (branch `perf/pose-overlap`, aba92ac).

Measured:
- **Local (RTX 2000 Ada, LFC footage at 30 fps, 3,600 rally-window frames):** 18.9 → 22.9 fps (x1.21), output byte-identical to the old code. Model-only throughput on this card is ~24 fps, so here the GPU itself is the ceiling.
- **Staging replay #12** (LFC part 1, 720p, 2,518 posed frames, RTX 2000 Ada): pose 147.1 s (replay #10, same part, same card type) → 123.9 s (x1.19). `badge_measures` (minus pose_sec) has the same md5 as replays #10 and #11: 65 swings, 7 rallies.
- **Not measured:** the gain on stronger cards (A4500 / A5000 / 4000 Ada), where serial pose is further below the GPU's own ceiling. Staging picks the cheapest available card.

Conclusion: a safe, result-neutral ~20%. That saves ~25-30 s per part, not enough by itself to bring a part (~5:40) under 5 min. Bigger cuts change the posed frames or the input size, and so the badge measures; they need the blind brickwall rerun (src/badges.py header).

### 2026-10-29 — Posing fewer frames for badges: rejected (badges drop with the frames)

Question: can badges pose fewer frames (to keep a 5-min part under 5 min of processing) without changing which badges are awarded?

Method (local only; PGC footage stays on this machine):
- **Sessions:** the 14 PGC field-test sessions that have cached full pose (`cache/arm_swing/poses_pgc_*.json`, the caches the bars were set on).
- **Rallies:** found as the pod finds them (`detect_candidates`, occlusion bridge on).
- **Reference:** `src.badges.measure` + `decide` on every cached frame.
- **Sparse:** the same code on a subset of frames. Every variant keeps the full serve window.

Results (IoU not applicable; per-session badge agreement against the reference's 7 badges):
- **Every frame within ±W of ball-track direction changes, every K-th frame elsewhere** (W 6-12, K 6-10): 27-35% of frames posed, 2/7 reference badges kept, 4-5 changed. Ball-track "hits" come at only 0.15-0.75/s against about 1/s of real play, and only ~15-30% of swing peaks fall near one (the far-side gaps; cf. ADR-156).
- **Two-pass:** pose every K-th frame, then every frame ±W around coarse wrist moves above X× the coarse median:

| K | W | X | Frames posed | Swing peaks kept | Badges kept (of 7) |
|---|---|---|---|---|---|
| 3 | 12 | 1 | 100% | 100% | 7 |
| 3 | 6 | 3 | 81% | 82% | 5 |
| 3 | 6 | 4 | 72% | 67% | 5 |
| 3 | 6 | 6 | 57% | 45% | 3 |
| 6 | 9 | 6 | 32% | 20% | 3 |

Conclusion: every saving in frames costs swing peaks almost one-for-one. Swing speed is a one-frame wrist step sustained into the next frame, so a swing is only seen when both of its frames are posed, and fast swings are spread through rallies, not just at the hits the ball track sees. **Not shipping frame reduction.**

Only 7 reference badges, so the badge counts are small. The swing-peak retention is the stronger evidence. Remaining options to keep a part under 5 min: the result-neutral prefetch (x1.2, above); a second machine when a part has waited too long (no badge change); a smaller pose input size (untested; changes measures and would need the blind brickwall rerun).

### 2026-10-30 — Pose inference batch size: larger batches rejected

**Hypothesis.** The GPU is the pose bottleneck, so raising `pose_video`'s batch from 8 to 16 (or 32) may improve throughput without changing detections or badge measures.

**Setup.** Commit `fcd310c88d0e78ca89f41f5c4a0a92bc0a325d7d`; production `src/pose.py` and the exact production TorchScript object `weights/yolov8x-pose-736x1280-torch21.torchscript`; RunPod RTX 2000 Ada, Torch 2.1.0+cu118, 16 GB VRAM. Used `videos/IMG_7743_consistency_0-300s.mp4` (1920×1080, 30 fps) and the seven blind labels in `eval/labels/IMG_7743_consistency_0-300s_blind.jsonl`, yielding the same 2,353 rally-window frames per run. Kept the production 736×1280 input, CUDA fp16, and decode/letterbox prefetch unchanged. Warmed each batch shape first; ran three full timed passes for each size in alternating order. Pose throughput timing excludes the separate `badges.measure` CPU calculation.

**Result.**

| Batch | Pose seconds (three runs) | Mean fps | Detections | Badge summary | Pose output vs batch 8 |
|---:|---|---:|---:|---|---|
| 8 | 102.635, 102.460, 102.392 | 22.96 | 7,992 | identical hash in all runs; 7 rallies, 62 swings | reference |
| 16 | 102.081, 102.246, 102.566 | 23.00 | 7,992 | identical hash to batch 8 in all runs; 7 rallies, 62 swings | same frame/person counts; mean absolute coordinate delta 0.000030 px, max 0.375 px; badge hash unchanged |
| 32 | 105.934, 105.813, 106.055 | 22.21 | 7,991 | stable hash across runs; 7 rallies, 62 swings, but hash differs from batch 8 | one frame's person count differs; p99 coordinate delta 0.094 px; max 974.2 px on the count-mismatch frame |

**Conclusion.** Batch 16 was only 0.2% faster than batch 8 (0.20 seconds over this sample), within run-to-run variation, with no badge change. Batch 32 was 3.4% slower and changed one detection/output. Keep batch 8; increasing the batch does not reduce processing time on this GPU.

**Cost.** The temporary RTX 2000 Ada pod was billed at $0.24/hour and ran for about 24 minutes, approximately $0.10. It was terminated after the runs.

### 2026-10-30 — Lower pose input and smaller model: faster, with measurement drift

**Hypothesis.** Lowering the image size from 736×1280 to 640×1120 should reduce model compute; replacing YOLOv8x-pose with the much smaller YOLOv8n-pose should cut pose time further. Test them separately and together, keeping batch 8 and the pose/badge code fixed.

**Setup.** Local NVIDIA RTX 2000 Ada, Python 3.10, Torch 2.1.0+cu118, `src/pose.py`, CUDA fp16 and batch 8. Used the exact production TorchScript as the baseline, plus the repo's `yolov8x-pose.pt` exported at 640×1120 and `yolov8n-pose.pt` exported at both 736×1280 and 640×1120 (Ultralytics 8.3.0 exporter). `videos/IMG_7743_consistency_0-300s.mp4`, seven blind-labeled rallies, 2,353 identical pose frames. Two timed passes per variant, alternating order. The second pass also ran `src.badges.measure` and `decide` to inspect measured values and award candidates.

**Result.**

| Variant | Mean pose time | Mean fps | Pose detections | Difference vs production pose output | Badge measurements |
|---|---:|---:|---:|---|---|
| Production YOLOv8x, 736×1280 | 102.644 s | 22.92 | 7,992 | reference | 62 swings; 7 serve windows |
| YOLOv8x, 640×1120 | 75.632 s | 31.11 | 7,242 | 1.36× throughput; 761/2,353 frames differ in person count; matched boxes mean IoU 0.974; matched keypoints shift 2.44 px on average, p95 7.00 px | 63 swings; 6 serve windows; kitchen-share measures shift on two rallies |
| YOLOv8n, 736×1280 | 24.067 s | 97.77 | 6,802 | 4.26× throughput; 1,081/2,353 frames differ in person count; matched boxes mean IoU 0.949; matched keypoints shift 6.46 px on average, p95 19.69 px | 60 swings; 6 serve windows; kitchen-share measures shift |
| YOLOv8n, 640×1120 | 20.981 s | 112.15 | 5,960 | 4.89× throughput; 1,484/2,353 frames differ in person count; matched boxes mean IoU 0.949; matched keypoints shift 6.96 px on average, p95 20.54 px | 57 swings; 6 serve windows; two kitchen-share measures fall from 0.175/0.282 to 0.003/0.000 |

All four variants produced 7 rally measurements, but `decide([measure])` awarded no badges for this seven-rally sample under any variant. Thus this run demonstrates speed and raw-measure changes, not badge-award parity. Timing was measured on the same GPU for every condition. The sample is much smaller than the complete blind brickwall badge set.

**Conclusion.** Input reduction alone gives a useful 26% wall-time cut, but it changes detections and several raw badge measurements; it is a candidate for the full blind badge rerun, not a production change yet. YOLOv8n gives much larger speed gains but diverges substantially from the production pose output; at reduced input it loses 5 of 62 swing peaks and nearly removes two kitchen-share measurements in this sample. Do not replace the production model on this evidence. The full blind brickwall badge comparison is required before selecting either variant.

**Cost.** RunPod had no available GPUs across the same-generation and project-approved fallback list. The experiment ran on the local RTX 2000 Ada, with no cloud GPU charge. The Torch 2.1 and Ultralytics export environment and temporary model artifacts were removed afterward.

### 2026-10-30 — Detailed badge-measure replay for the pose variants

Follow-up replay of the same seven IMG_7743 rallies to inspect the raw fields behind the hashes. This is a detail capture, not another timing comparison; each variant was posed once with the same frames and `src.badges.measure` / `decide` code.

**Kitchen share by labeled rally** (fraction of rally frames with players at both kitchen lines):

| Rally | Production x | x 640×1120 | n 736×1280 | n 640×1120 |
|---:|---:|---:|---:|---:|
| 1 | 0.00000 | 0.00000 | 0.00000 | 0.00000 |
| 2 | 0.17508 | 0.14815 | 0.13131 | 0.00337 |
| 3 | 0.00000 | 0.00000 | 0.00000 | 0.00000 |
| 4 | 0.28218 | 0.25743 | 0.16832 | 0.00000 |
| 5–7 | 0.00000 | 0.00000 | 0.00000 | 0.00000 |

**Estimated serve speed by rally** (box-heights per second; `—` means the serve window had no estimate):

| Rally | Production x | x 640×1120 | n 736×1280 | n 640×1120 |
|---:|---:|---:|---:|---:|
| 1 | 1.162 | 1.537 | 1.637 | 1.533 |
| 2 | 1.220 | 1.341 | 1.815 | 1.421 |
| 3 | 1.488 | 1.682 | 1.618 | 2.925 |
| 4 | 2.821 | 2.510 | 2.393 | 2.496 |
| 5 | 0.675 | 0.844 | 0.622 | 0.101 |
| 6 | 0.532 | — | — | — |
| 7 | 1.189 | 1.237 | 2.615 | 1.593 |

Swing peaks assigned to each rally window were production `[7, 8, 6, 6, 12, 6, 5]`, x 640×1120 `[6, 8, 7, 7, 11, 6, 6]`, n 736×1280 `[8, 9, 7, 6, 10, 7, 4]`, and n 640×1120 `[7, 8, 6, 4, 10, 6, 5]`. Greedy timestamp matching within ±0.5 s paired 42/50 production-window peaks for x 640×1120, 40/50 for n 736×1280, and 37/50 for n 640×1120. This matches time only; it does not establish player identity or that a paired peak is the same physical swing.

`decide([measure])` awarded no badges for the production measurements or any variant, so these seven rallies still cannot tell whether badge awards would agree on a session with actual candidates. The raw-field comparison makes the drift concrete: the reduced-resolution x model retains the two nonzero kitchen-share rallies fairly closely but loses one serve estimate; n at full size lowers both kitchen shares and changes several serve speeds; the combined n + smaller input nearly erases both kitchen-share measurements and reduces the assigned swing peaks from 50 to 46.

### 2026-10-30 — Full blind brickwall badge comparison: YOLOv8x at 640×1120

**Question.** Does reducing the production YOLOv8x-pose input from 736×1280 to 640×1120 preserve the badges awarded for a complete blind brickwall session, and how much pose time does it save?

**Setup.** Full `videos/brickwall_30fps.mp4` session (1280×720, 45,397 source frames, about 25:13). Rally segments were regenerated with `detect_candidates(..., occlusion_bridge=True)` from the cached TrackNet predictions and calibration: 42 rallies and 27,329 identical pose frames for each condition. Both used `src.pose.pose_video`, batch 8, CUDA fp16, and the same RTX 2000 Ada / Torch 2.1.0+cu118 runtime. Baseline was the exact production TorchScript model at 736×1280; variant was the repo's YOLOv8x-pose weights exported at 640×1120 with Ultralytics 8.3.0. `src.badges.measure` and `decide` were unchanged. The production pass took 1,187.3 s (about 19:47). The reduced-size pass was about 868 s (about 14:28; estimated from the final 26,000-frame progress sample at 825.9 s and the remaining frames at that pass's observed rate), approximately 1.37× throughput / 27% less pose time. Both were local runs; no cloud GPU cost.

**Badge result.** This is a failure of award parity, despite the throughput improvement:

| Measure | Production x, 736×1280 | x, 640×1120 |
|---|---:|---:|
| Session swing peaks | 682 | 686 |
| Rally serve windows | 30 | 29 |
| Typical swing | 1.925 | 1.807 |
| Awarded badges | 3 | 4 |
| Kitchen-share mean absolute change across 42 rallies | — | 0.0695 (max 0.2851; 13 rallies change by more than 0.10) |

Production awarded **Quick Hands** at rally 0 (7.4 s), **Hardest Swing** at rally 1 (46.6 s), and **Kitchen War** at rally 28 (929.2 s). Reduced input retained Quick Hands at rally 0, but moved Hardest Swing to rally 12 (350.4 s) and Kitchen War to rally 3 (123.4 s); it also awarded a new **Killer Shot** at rally 34 (1107.7 s). Award margins and underlying serve estimates also shifted. The total swing count being similar (682 vs 686) therefore masks material identity and ranking drift.

**Conclusion.** Do not adopt 640×1120 for badge inference. A roughly 27% pose-time saving does not compensate for changing two of the three production award locations and adding a fourth award. Keep the 736×1280 production input and batch 8; see ADR-163. The comparison is one complete session, so it rejects this candidate on the available blind set but does not estimate generalization across cameras or venues.

**Measurement note.** The candidate pass's exact wall-time summary was not retained in the process output; its approximately 868 s is reconstructed from the last progress record and observed throughput, so the speed ratio is approximate. No cloud GPU was used.

## 2026-10-30 — Staging YOLOv8n speed trial: full Lifetime Fall Classic clip

**Question.** How does the speed-first YOLOv8n build perform in the real staging pipeline on the full Lifetime Fall Classic source?

**Setup.** Staging only, branch commit `798c065` (`codex/staging-yolov8n-pose`), YOLOv8n TorchScript at 736×1280, batch 8. The staged model artifact was `weights/staging-yolov8n-pose-736x1280-torch21-20261030.torchscript` in the staging private ingest bucket. Submitted the full `Lifetime Fall Classic.mp4` (1920×1080, 60000/1001 fps, 1,302.732 s / 21:42.7) through the actual staging agent upload flow as one job; staging converted it to 30 fps. This is a full-file one-job run, not the historical five-part game-clock replay.

**Result.** Job `2a1b5164-e4e8-40ea-8462-5ca83f079837` was created at 09:32:03 UTC, entered the queue at 09:33:44, was first observed running at 09:34:12, and completed at 09:47:10. Queue update to completion was 13 min 25 s; first observed running to completion was about 12 min 58 s. Badge pose processed 11,096 frames in 192 s (57.8 frames/s). It measured 290 swing peaks across 30 rallies. Badge selection produced Kitchen War (rally 22, about 823.3 s) and Hardest Swing (rally 26, about 1047.7 s). Clip cutting produced 30 rally candidates; the full selection contained 10 reels totaling 170.7 s. The staging share is [available here](https://staging--picvision-reel-share.netlify.app/r/e94de081-633a-4e8a-9021-e6493913871b).

**Interpretation.** This confirms YOLOv8n completes on the actual staging pipeline and gives a useful pose-stage measurement. The 192 s pose time is about 2.5× slower than the local seven-rally 97.8 fps result, but that is not a controlled GPU comparison. Do not compare the 13:25 queue-to-done time directly to the old five-part x runs: this run used one 21.7-minute 1080p60 source converted to 30 fps, one job, and an unrecorded cloud GPU type. RunPod billing for this job was not available, so cloud cost is unknown. The staging result's badges have no same-run YOLOv8x baseline; it demonstrates speed, not badge parity. Production remains unchanged.

## 2026-10-30 — Staging YOLOv8n replay: Lifetime Fall Classic in five timed parts

**Question.** What would players wait for if the speed-first YOLOv8n model processed the same five-minute, 720p30 Lifetime Fall Classic parts used in the earlier production-style staging replays?

**Setup.** The five existing 720p30, ~2 Mbps parts cut from `Lifetime Fall Classic.mp4`: 300 / 300 / 300 / 300 / 102.7 seconds. Each part was uploaded through the real staging agent API at the time it would have finished recording, using commit `798c065` and the staging-only YOLOv8n 736×1280 model, batch 8. Uploads took 17–18 seconds for parts 1–4 and 7.3 seconds for part 5. Simulated recording end was about 11:47:11 UTC. The agent access used for this replay could not create a new `recording_sessions` row, so these were five separate jobs and share pages, without a session's warm-machine reuse, cumulative badge redecision, or one shared player link. Their job timings are real staging timings; the overall player wait is a stressed independent-job case, not a faithful measurement of the shared-session production path.

| Part | Attempts to finish | Pose frames / time | Rallies / swings | Time from that part's recording end to reels ready | Share |
|---:|---:|---:|---:|---:|---|
| 1 | 1 | 2,518 / 43.0 s | 7 / 63 | 5:24 | [part 1](https://staging--picvision-reel-share.netlify.app/r/cbd96fe2-7445-4957-b68e-b4a6754ac487) |
| 2 | 3 | 2,770 / 39.0 s | 8 / 68 | 28:51 | [part 2](https://staging--picvision-reel-share.netlify.app/r/e34e5d76-2dd8-4c89-8222-38e5efabb930) |
| 3 | 2 | 2,383 / 37.3 s | 7 / 61 | 15:16 | [part 3](https://staging--picvision-reel-share.netlify.app/r/25fdcba4-9508-4d80-ac02-28f2311e3ec8) |
| 4 | 2 | 2,300 / 37.7 s | 6 / 58 | 10:13 | [part 4](https://staging--picvision-reel-share.netlify.app/r/c691c4f5-53d2-41ac-a279-cc6630a6c086) |
| 5 | 1 | 352 / 8.8 s | 1 / 8 | 3:28 | [part 5](https://staging--picvision-reel-share.netlify.app/r/0e6ec0ad-de20-49ed-a6df-7b805db2ab59) |

**Outcome.** All five were ready at 12:04:19 UTC, **17:08 after recording ended**. Four parts were ready by +8:34; part 2 set the final wait. Successful pose work totaled 10,323 frames / 165.8 s, about 62.3 fps. Part 2's first two jobs were terminated after two stuck container starts each; part 3's first job had the same failure; part 4's first pod stopped without reporting an outcome. The successful retry for part 2 also waited through RunPod capacity failures before a machine started. These delays dominate the player-visible result. GPU types and billing for the successful jobs were unavailable from the agent API, so there is no reliable cost figure or controlled GPU comparison.

**Badge check.** Running the unchanged `src.badges.decide` on the five successful jobs' combined `badge_measures` gives 258 swings and three hypothetical session awards: Kitchen War (part 3, rally 5), Hardest Swing (part 3, rally 2), and Killer Shot (part 4, rally 0). This is an offline calculation because the five jobs do not share a recording session. The earlier five-part YOLOv8x replay #10 on these files awarded Kitchen War in part 3 and Killer Shot in part 2; the current result moves Killer Shot and adds Hardest Swing. Different cloud machines and intervening pipeline changes prevent attributing that badge difference solely to YOLOv8n.

**Conclusion.** YOLOv8n reduced the pose work on each five-minute part to roughly 37–43 seconds in this staging run. A complete player set was still late because machine starts failed. To measure the actual production path and cumulative badge behavior, the replay needs a fresh console-issued recording session so the warm machine and single share link are exercised.

## 2026-10-31 — Shared-session staging replay: Lifetime Fall Classic in five timed parts

**Question.** How long after a 21:43 recording ends are all five parts available when the staging pipeline uses a single recording session and a warm pod?

**Setup.** Replayed the same five 720p30, ~2 Mbps Lifetime Fall Classic files (300 / 300 / 300 / 300 / 102.7 seconds) through the normal staging agent upload API at game-clock times. All five jobs used recording session `25675cf7-31c9-41a7-8a4e-36ed3ead7109` and share ID `315d2f0e-11d7-468d-92f7-3c45a0e03bb0`. The session was created by a temporary staging-only helper route because the agent token cannot create sessions. That route was removed after the replay (staging POST now returns 404). The staged pod code pointer was still `798c065`; it uses YOLOv8n-pose at 736×1280, batch 8. The wider sub-$0.50 GPU fallback list was active. This was a staged replay of pre-encoded files, not a live camera recording.

| Part | Recording finished (UTC) | Upload | Job completed (UTC) | Part-end to ready | Pose frames / time | Rallies / swings |
|---:|---|---:|---|---:|---:|---:|
| 1 | 17:37:51 | 17.8 s | 17:41:55 | 4:04 | 2,518 / 36.6 s | 7 / 63 |
| 2 | 17:42:51 | 17.2 s | 17:45:51 | 3:00 | 2,770 / 34.4 s | 8 / 68 |
| 3 | 17:47:50 | 17.5 s | 17:50:40 | 2:49 | 2,383 / 29.8 s | 7 / 61 |
| 4 | 17:52:50 | 17.6 s | 17:55:39 | 2:49 | 2,366 / 29.1 s | 6 / 59 |
| 5 | 17:54:32 | 7.5 s | 17:56:40 | 2:07 | 352 / 5.8 s | 1 / 8 |

**Result.** The simulated footage ended around 17:54:32 UTC; the end-recording notification was accepted at 17:54:46. Parts 1–3 were already ready, part 4 finished about 1:08 after footage ended, and all five were ready at 17:56:40, **2:08 after footage ended**. All five jobs completed without retries and share one [staging highlight page](https://staging--picvision-reel-share.netlify.app/r/315d2f0e-11d7-468d-92f7-3c45a0e03bb0). Successful pose work totaled 10,389 frames / 135.7 s, about 76.6 frames/s. The prior independent-job replay was 17:08 after recording; its pod failures and lack of session reuse make this a useful operational comparison, not a controlled model or GPU speed comparison.

**Machine and cost.** Warm-pod allocation initially met Secure Cloud capacity failures. One $0.28/hour pod was created at 17:37:29 UTC, about 4:28 after the warm job was queued, and reused for all five parts. It remained active at the last observed poll, 17:58:25 UTC, then was terminated; the exact stop time and invoice are unavailable. Compute through that poll is approximately $0.098 at the reported rate, a lower bound rather than the final charge, excluding storage. The observed rate is consistent with RTX 4000 Ada, but the pod API did not report its GPU type. This run did not select any of the four newly added fallback GPUs, so their performance remains unmeasured.

**Vertical delivery.** The five-part replay had no venue desktop, so its share initially opened wide. On 2026-10-31, the staging desktop stand-in used the original 1080p source and the console's pending fetches for this share only. It trimmed and uploaded all ten selected rally clips through the app's normal high-res and 9:16 crop flow; all ten returned `vertical: true`. The share video API now reports 10 vertical addresses and the same share URL renders the vertical feed (HTTP 200). This was a later post-processing step, not included in the 2:08 game-end-to-ready timing above.

**Limit.** The share page returned HTTP 200. This test confirms the five jobs, one session, one link, and warm-pod reuse in staging; it does not establish production reliability across repeated sessions, badge parity against YOLOv8x, or the final billed cost.

## 2026-10-31 — Five-part staging replay with concurrent vertical delivery

**Question.** When the venue desktop's trim/crop/upload step runs alongside cloud processing, when are all ten final 9:16 highlights available after a 21:43 game?

**Setup.** Replayed the same five pre-encoded 720p30 Lifetime Fall Classic parts at 300 / 300 / 300 / 300 / 102.7-second game-clock boundaries through the normal staging agent job API. All jobs shared recording session `5a1d419d-c526-4967-9cab-38933088348d` and [share page](https://staging--picvision-reel-share.netlify.app/r/3ccb2890-6e7e-4ac5-86e0-b9250f1e96fc). A temporary authenticated, staging-only route issued the session and was removed immediately after creation; POST to it now returns 404. In parallel, the staging desktop stand-in polled this share's pending high-res fetches, trimmed from the original 1080p source, and used the app's own `deliverHighRes` path to upload sharp wide clips and 9:16 crops as each cloud part became available. This is a file replay, not an RTSP camera or a packaged venue desktop. The staging pod still used YOLOv8n-pose at 736×1280, batch 8.

| Part | Part recorded (UTC) | Upload | Cloud done (UTC) | Pose frames / time | Rallies / swings |
|---:|---|---:|---|---:|---:|
| 1 | 07:14:42 | 17.4 s | 07:17:26 | 2,518 / 36.3 s | 7 / 63 |
| 2 | 07:19:42 | 17.4 s | 07:22:29 | 2,770 / 34.1 s | 8 / 68 |
| 3 | 07:24:43 | 17.1 s | 07:27:17 | 2,383 / 29.4 s | 7 / 61 |
| 4 | 07:29:42 | 16.9 s | 07:32:18 | 2,366 / 30.2 s | 6 / 59 |
| 5 | 07:31:24 | 7.9 s | 07:33:10 | 352 / 5.6 s | 1 / 8 |

**Result.** All five jobs finished without retries. The footage ended at 07:31:24 UTC (15:31:24 Taiwan); part 4 finished 54 seconds later. The last of the ten **final selected** vertical crops was uploaded at 07:33:08, and part 5 completed/finalized the set at 07:33:10: **about 1:46 after footage ended**. The first vertical crop had arrived at 07:17:40, 14 seconds after part 1's cloud completion, while recording was still underway. The desktop stand-in uploaded 21 crops as the evolving top-ten set changed; the final share page contains ten selected reels and all ten have vertical addresses. It rendered the vertical feed with HTTP 200; `ffprobe` confirmed all ten selected videos are 608×1080 (9:16). Pose work totaled 10,389 frames / 135.6 s (~76.6 fps).

**Interpretation and limits.** This closes the missing desktop stage in the previous shared-session replay and measures full vertical availability for this staged file replay. Its 1:46 final wait is 22 seconds shorter than that run's 2:08 cloud-only wait, but the runs had different machine allocation and queue conditions, so it is not an estimate of a vertical-cropping speedup. The 21 interim crops reflect the changing provisional top ten; only ten remained selected. GPU type and exact billed cost were not established, and this does not test real camera capture, venue uplink, packaged desktop behavior, or badge parity with production YOLOv8x.

## 2026-10-31 — Five-part staging replay with AAC audio

**Question.** Does preserving source sound through the cloud clip, venue desktop high-res replacement, and vertical crop produce audible reels without a material increase in the final wait?

**Setup.** The same 21:43 Lifetime Fall Classic file was replayed in five parts at 300 / 300 / 300 / 300 / 102.7-second boundaries. This time each 720p upload included the source AAC audio. All jobs shared recording session `5ceffed7-451c-4f74-8e13-a2a006d95b0a` and [staging share](https://staging--picvision-reel-share.netlify.app/r/030f1d5b-1711-4fa5-bbc0-9dfb27dd33bb). The staging desktop stand-in concurrently trimmed the original 1080p source and used the normal `deliverHighRes` path for the sharp wide and 9:16 replacements. The staging reel page enabled its sound control. The temporary authenticated staging session setup route was removed immediately after issuing the session; its POST now returns 404. Pipeline code `3dad7e3`, reel page `d80ce65`; production was unchanged.

| Part | Footage boundary (UTC) | Upload | Cloud done (UTC) | Boundary to done | Pose frames / time | Rallies / swings |
|---:|---|---:|---|---:|---|---:|
| 1 | 07:59:03 | 18.3 s | 08:02:09 | 3:06 | 2,518 / 39.5 s | 7 / 63 |
| 2 | 08:04:03 | 18.1 s | 08:06:56 | 2:53 | 2,770 / 34.1 s | 8 / 68 |
| 3 | 08:09:04 | 18.0 s | 08:11:35 | 2:31 | 2,383 / 32.3 s | 7 / 61 |
| 4 | 08:14:02 | 17.7 s | 08:16:41 | 2:39 | 2,366 / 31.0 s | 6 / 59 |
| 5 | 08:15:46 | 7.7 s | 08:17:38 | 1:52 | 352 / 6.1 s | 1 / 8 |

**Result.** All five jobs completed without retries. The last of the final ten vertical clips uploaded at 08:17:33, and part 5 finalized the set at 08:17:38: **1:52 after the footage ended**, versus 1:46 in the prior silent replay. The share page returned HTTP 200, rendered ten selected reels, and had its sound control enabled. `ffprobe` confirmed every selected vertical file is 608×1080 H.264 with 48 kHz AAC. Five-second decodes of all ten had measurable audio (mean volume −23.1 to −26.0 dB); a cloud 720p clip sampled before desktop replacement also had 48 kHz AAC. Rally and swing counts match the silent run in all five parts.

**Interpretation and limits.** This staging file replay demonstrates working audio through cloud and desktop output. The six-second difference in final wait is too small to attribute to AAC: machine startup, job queueing, and network timing differed between runs. Part upload time increased by about a second for the full-size parts. This test uses the sample video's soundtrack, not a real camera microphone, and does not test packaged desktop capture, iPhone playback controls, or GPU billing. The production branches remain unchanged.

## 2026-11-01 — Why PDSC Court 3 finds no rallies: the far-side ball is lost against the pale wall

**Question.** The 2026-11-01 field test at PDSC Court 3 produced "no rallies found" on every production reel job (three parts of the 02:51 UTC session, finished 03:03, 03:04 and 03:05 UTC). Players were on the court (checked on a still). Why does the shipped pipeline find nothing here when it finds rallies on brickwall?

**Setup.** All runs are local replays of the pod's own steps (30 fps CFR, k14 TrackNet weights, `detect_candidates` at shipped `gap_sec=3.0`, `min_crossings=6`) on the venue recordings: the 02:51 UTC session (2880x1620, six parts, 16-300 s each) and the 03:12 UTC session (1080p, twelve parts, 66-301 s each). Calibration is the console's `live-snapshot` fit at 2880x1620 (RMSE 0.46 ft; it lines up with the net in the frame). "Crop" means cropping the 1080p frame to the court region (x 432-1536, y 300-921) before the model, which cuts the downscale into the 512x288 model input from about 3.75x to 2.2x; the calibration was transformed into crop coordinates. Frame rate was ruled out first: both recordings are a true 30 fps (9,000 frames per 300 s, 10-12 near-duplicate frames per 1,800).

**Result 1: crop finds more crossings but almost no rallies.** Across all 18 parts, full-frame found 0 rallies. Crop found 4 candidate rallies, all in parts 9 and 11, and no more than 55 net crossings per part (needs 6 within one exchange).

| Recording | Net crossings per part, full-frame | Net crossings per part, crop |
|---|---|---|
| 02:51 (parts 0-5) | 8, 2, 10, 6, 0, 0 | 30, 18, 20, 23, 2, 0 |
| 03:12 (parts 0-11) | 8, 4, 12, 0, 4, 4, 2, 12, 4, 4, 4, 18 | 28, 22, 22, 0, 26, 20, 22, 35, 29, 36, 22, 55 |

Ball detected in only about 6-14% of frames in every run. Part 9 crop: one rally, 246.8-255.1 s (6 crossings). Part 11 crop: 102.9-110.9 s (7 crossings), 237.1-242.1 s (6), and 231.2-233.8 s with 10 crossings in 2.6 s, which is not physically a rally (tracker flipping). None of these was watched in playback beyond the part 9 window below.

**Result 2: the pipeline works on brickwall.** Today's code on 3 minutes of `brickwall_semi_30fps`: ball detected in 36.9% of frames, 130 crossings, 7 rallies. Cached full sessions: brickwall-SEMI 31.6% of frames, 31 rallies found against 38 hand-labelled; brickwall_30fps 32.7%, 44 found against 49 labelled. Court 3: about 6-14%, 0 rallies. Brickwall has dark navy walls; Court 3 has a pale cream wall behind the far baseline, and its camera is higher and wider-angle.

**Result 3: washing the brickwall wall to cream reproduces the failure.** Same clip, same code, rows above the far baseline blended 85% toward cream (ball keeps 15% of its contrast): ball detected in 13.3% of frames (from 36.9%), detections above the far baseline 1,292 -> 42, crossings 130 -> 49, rallies 7 -> 4. This is a stress test, not a copy of Court 3 (it also faded the players and background).

**Result 4: hand-marked ball positions in a real rally (part 9 of the 03:12 session, 4:07-4:13).** The operator marked the ball in 60 consecutive steps (0.1 s apart, three flip frames per step): ball marked in 34 steps (12 above the far baseline, i.e. against the wall; 22 against court/net), "can't see ball" in 26. The operator reported the far-side ball over the wall is barely visible by eye. Labels: `eval/labels/pdsc_court3_20261101_ball_marks.jsonl` (also holds the 31 earlier stills, 8 with a ball marked; coordinates are in the crop frame above; frames count from the part's start at 30 fps). A hit is a detection within 20 px of the mark in the same frame +-1. "Ghost steps" are steps with no visible ball where a detection still fired.

| Method (applied to the court crop) | Wall-side balls found | Court-side balls found | Ghost steps (of 26) |
|---|---|---|---|
| Baseline crop | 1 / 12 | 10 / 22 | 0 |
| Far-side 640x360 tile (~1.25x downscale) | 2 / 12 | 6 / 22 | 0 |
| Global saturation x2.5 + contrast x1.15 (part 0, whole part) | 771 vs 759 detections, 24 vs 28 crossings, 0 rallies | | |
| c1 local contrast (CLAHE) | 2 / 12 | 10 / 22 | 1 |
| c2 contrast stretch around the wall's brightness | 3 / 12 | 12 / 22 | 1 |
| c3 green boost on the wall rows | 3 / 12 | 11 / 22 | 0 |
| c4 steep curve darkening the wall | 1 / 12 | 12 / 22 | 0 |
| v1 static wall replaced by dark navy (moving pixels kept, estimated from a per-pixel median) | 7 / 12 | 10 / 22 | 11 |
| v2 soft background difference | 2 / 12 | 12 / 22 | 2 |
| v3 / v4 small moving blobs only | 3-4 / 12 | 0-4 / 22 | 25-26 |
| v1 + neighbour filter (keep a dot only with 2 neighbours within 3 frames) | 5 / 12 | 10 / 22 | 0 |

The v1 ghost dots are scattered noise: median jump 364 px between consecutive 0.1 s steps, against 14 px (90th percentile 31 px) for the marked real ball. The neighbour filter was tuned on these same 60 marks, so its numbers are optimistic.

**Result 5: no end-to-end gain yet.** v1 + neighbour filter over whole parts: part 0 found one unverified candidate (4:23-4:31, 6 crossings, baseline found none); part 9 found none, losing the 4:07-4:15 rally the baseline found and the operator labelled. Detection stays near 11% of frames. The unfiltered v1 run first looked like a 5.6x gain (4,258 detections, 2 rallies in part 0); the operator watched the overlay and saw dots "popping all over", which the ghost-step count above confirms.

**Result 6: first-pass stills.** 31 stills chosen by whole-court motion (not by the detector): ball marked in only 8; TrackNet found 0 of 8 within 18 px (a 20 px match in the right frame on one, one more at 18 px four frames off). Too few to split wall from court; motion peaks also catch serves and resets.

**Conclusion and limits.** The pale wall behind the far baseline is a major cause: the far-side ball is detected 1 time in 12 against the wall and 10 in 22 against the court, and the same pipeline loses most of its detections on a known-good clip when that clip's wall is washed pale. One measured ball (resting at the net) is as bright as the wall (brightness 173 vs wall 156-208; purple court 68-125) and differs only faintly in hue. Higher resolution on the far side did not help against the wall, and none of the contrast tweaks recovers more than 3 of 12 wall-side balls. Simple preprocessing recovers some wall-side balls but has not produced more rallies end to end. This does not say the wall is the only cause: Court 3's camera is higher and wider than brickwall's, so the far ball is smaller, and one rally of 12 wall-side balls is a small sample. Not an ADR: no decision settled. No pod or pipeline code changed; the replays used ad-hoc scripts that are not committed. Not scored at IoU>=0.5 (no rally-level labels for this footage). A fine-tune of the detector on this venue's footage is the remaining software route and needs far more marked frames than the 91 rows here.

**Corrections made during the investigation (kept so they are not re-learned).** A colour-and-motion tracker (yellow-green blobs) reported a ball in 97% of frames and 4 "rallies"; its picks were an orange fence, a hand and an arm, so it proves nothing. An early reading that the wall was not the main cause was based on the crop run recovering wall-region detections and was wrong. Parts the notes called "quiet" were just short (66, 91, 105, 138, 182 s, 16 s); detection rate per minute matches the long parts.

## 2026-11-01 (later) — Fine-tuning the ball detector against the pale wall, and a per-video confidence cut

**Question.** The wall entry above found the far-side ball is lost against Court 3's pale wall and that no inference-time tweak (threshold, contrast, zoom, static-wall replacement) fixes it. Can the detector itself be taught, in software only, to find the ball there without breaking the venue that works?

**Setup.** k14 weights (`weights_k14_epoch19`) fine-tuned on 3,866 three-frame samples cut from `brickwall_30fps` and `brickwall_semi` (1,954 + 1,912). Labels are pseudo-labels: the cached k14 detections kept only with Conf >= 0.5, inside the court wedge, and confirmed by 2 neighbours within 3 frames (about 1,500 of each video's trios chosen to hold a kept ball, half with the ball above the far baseline, plus 500 trios with none). Augmentation: with p = 0.7 the rows above the far baseline are blended toward cream (alpha 0.08-0.45 of the original), plus brightness x0.85-1.15 and a horizontal flip; frames are court-masked as the pod does. Adam 3e-5, batch 8, 483 steps per epoch, 4 epochs, loss 6e-5 -> 5e-5 (the loss barely moves, so it says little). Checkpoints e1-e4 were kept. No Court 3 frame, and none of `brickwall_mid_atlantic`, was in training. Tested on the operator's 60-step marks (part 9, 4:07-4:13), on three full Court 3 parts, and on 4 minutes (240-480 s) of the held-out `brickwall_mid_atlantic_30fps`. Ad-hoc scripts, not committed.

**Result 1: marked balls (crop, threshold 0.35).** Original 2/12 wall-side, 12/22 court-side, 2 ghost steps of 26. e1 5/12, 14/22, 0. **e2 7/12, 17/22, 0.** e3 5/12, 10/22, 0. A swing from 24 to 15 of 34 between epochs 2 and 3 means this test is too small to rank checkpoints; it only says every fine-tuned checkpoint beat the original.

**Result 2: whole parts, pod conditions (full 1080p frame, original calibration, no crop).** Ball found in % of frames / net crossings / rallies, parts 9 | 0 | 11:

| Model, threshold | Part 9 | Part 0 | Part 11 |
|---|---|---|---|
| Original, 0.5 (production) | 9.3 / 4 / 0 | 8.3 / 8 / 0 | 9.8 / 18 / 0 |
| e2, 0.5 | 14.4 / 81 / 3 | 18.7 / 65 / 3 | 22.0 / 77 / 4 |
| **e2, 0.35** | 38.4 / 176 / 10 | 47.0 / 126 / 11 | 42.7 / 115 / 10 |
| e4, 0.5 | 10.2 / 59 / 0 | 10.9 / 50 / 1 | 15.1 / 61 / 2 |
| e4, 0.35 | 25.1 / 144 / 10 | 26.4 / 122 / 7 | 30.1 / 113 / 5 |

Epoch 2 is ahead of epoch 4 on every part at both thresholds, so epoch 2 was chosen; the cropped runs (same three parts) agreed in direction. The cropped evaluation of all four epochs is in the run logs, not repeated here.

**Result 3: the operator's verdicts on the candidate rallies.** Crop-run e2 on part 9 (11 candidates): 7 real, 2 part-real/cut wrong, 2 not (a failed serve, 25 crossings in 23 s; dead time, 8 crossings in 2 s), so 9 of 11 were real play. Pod-conditions e2 at 0.35 (31 candidates; verdicts interim, 9 given when this was committed, all part 9): 4 real, 1 part real, 4 not. That sample is worse than the cropped one, and most of the 31 are unrated; `eval/labels/pdsc_court3_20261101_rally_verdicts.jsonl` holds what was given. Recall is unknown: nobody counted the real plays in the parts.

**Result 4: the lower threshold hurts the venue that works.** Held-out brickwall, 4 min: original 0.5: 28.9% of frames, 197 crossings, 12 rallies. e2 0.5: 30.6%, 197, 15 (no regression). e2 0.35: 49.7%, 283, **9, including a 72 s (80 crossings) and a 45 s (77 crossings) blob** that join separate rallies.

**Result 5: one run can serve both thresholds.** Cutting an e2 run made at 0.35 down to Conf >= 0.5 reproduces the run made at 0.5: found-frame share identical (30.6 / 14.4 / 18.8 vs 30.6 / 14.4 / 18.7), rallies 15 vs 15, 2 vs 3, 3 vs 3. `src/ball_threshold.py` therefore keeps the strict cut when at least 25% of frames hold a Conf >= 0.5 detection, else the low one. On the four videos here: Court 3 parts 9 / 0 / 11 found 14.4 / 18.8 / 22.1% at 0.5, so the low cut, giving 10 / 11 / 10 rallies (longest 23 / 11 / 30 s); held-out brickwall found 30.6%, so the strict cut, giving 15 rallies (longest 16 s).

**Conclusion and limits.** Fine-tuning with a pale-wall augmentation is the first change that raises both wall-side and court-side detection and turns Court 3 from no rallies into about 10 candidates a part, without the crop. It is not shown to be good. The Court 3 candidates are noisier than the cropped ones (4 not-real of the first 9 rated), recall is unmeasured, and the pale-wall hit rate is from 12 marked balls. The threshold rule has a thin margin: Court 3 part 11 sits at 22.1% against the 25% line, brickwall at 30.6%, and only those two venues were checked (not PGC, IMG_7743 or any other). The training labels inherit the original detector's blind spots, and epoch-to-epoch scores swung enough (e3) that picking e2 is a judgement on a small test. No IoU scoring (no rally-level labels beyond the verdicts above). Candidate change: the e2 weights (`weights/pdsc_court3_ft_e2_20261101.tar`, 46,551,040 bytes, sha256 41859a8ba2f1e95b578b973da73d8da2ab57ccaf98335ddf0d7b79a4ce65f6e6; an unpacked copy reproduced the scored epoch-2 output byte for byte) plus `--heat-threshold` in `pod_infer.py` and the per-video cut in `pod_driver.py`. It has not run on the pod; staging is the next gate (CLAUDE.md). Rolling back means reverting the driver's two weights lines and three threshold constants; the previous weights stay in the bucket.

## 2026-11-01 (night) — Cropping to the court before the model; low cut 0.40; false-dot labels and a verifier that did not help

**Correction to the entry above.** Every score on the operator's marked balls was made on a hand-cropped court view (x 432-1536, y 300-921 of the 1080p frame), but the pod runs the whole frame, and the "pod conditions" runs and the staging package above were whole-frame. Scored on the same marks (part 9, epoch 2, 0.40), whole frame found 3 of 12 wall-side and 3 of 22 court-side balls and the crop 8 and 13. The operator's candidate verdicts agree: 9 of 11 real play for the cropped candidates, 12 of 21 for the whole-frame ones. So the crop is part of the fix, and the change now includes it. Whole-frame detection rates (27-47% of frames) were mostly dots that are not the ball.

**Change.** `src/court_crop.py` (tests in `tests/test_court_crop.py`): a fixed crop box from the calibration's clicked court points (court corners, 4% margin, 0.7 court heights of airspace above the far baseline, widened to 16:9, kept inside the frame) and `grid_to_calibration`, which maps a detection on the crop's 512x288 grid back to the calibration's pixels, so tracker, rally rules and reel cutter are unchanged. `scripts/pod_infer.py --crop-to-court` (off by default; without it the output is byte-identical to before, checked on part 9) and `CROP_TO_COURT = True` in `pod_driver.py`. On Court 3 the box is x 357-1565, y 218-897 (1208x679, shrink into the model 2.36x against 3.75x for the whole frame). The earlier docstring said this box matched the court gate; it does not (the gate reaches y 280-1076, below the near baseline). Boxes tried on the 60 marks (part 9, 0.40): this box 8/12 wall-side, 13/22 court-side, 4 ghost steps; the gate's own bounding box (1415x796, 2.76x) 7/12, 9/22, 1; the original hand box (1104x621, 2.16x) 8/12, 13/22, 1. The marked window has no serve, so balls behind the near baseline, outside this box, were not tested. Low cut set to 0.40 (the operator's choice; 70% of 10 rated candidates real or part real against 57% of 21 at 0.35, small samples).

**Whole flow, crop path, real `pod_infer`, epoch-2 weights.** Share of frames with a dot at Conf >= 0.5 / at the 0.35 run, and what the 25% rule picks: part 9 12.4 / 29.6 (low cut), part 0 15.6 / 37.5 (low), part 5 11.1 / 28.4 (low), held-out brickwall 30.6 / 49.6 (strict). Net crossings / rallies at cuts 0.35, 0.40, 0.50: part 9 160/12, 120/8, 81/2; part 0 143/8, 119/8, 88/6; part 5 73/5, 65/6, 42/1. Held-out brickwall (4 min): 0.50 gives 15 rallies, longest 16 s (unchanged by the crop); 0.40 gives 12, longest 35 s; 0.35 gives 9, longest 71 s. Matching the new candidates to the operator's earlier verdicts is thin: most land on unrated windows (part 9 at 0.40: 1 real, 1 part, 2 not, 4 unrated; part 0: 1, 1, 1, 5; part 5, bridge on: 2 real, 1 not, 3 unrated). The operator then rated the 9 unrated ones, so all 22 candidates at 0.40 (parts 9, 0, 5; part 5 with the bridge on) have a verdict: part 9 6 real / 0 part / 2 not, part 0 3 / 3 / 2, part 5 3 / 1 / 2; together **12 real, 4 part real, 6 not: 73% real or part real, 55% real only** (against 57% for the whole-frame candidates and no rallies from production). The 6 false ones are dead time, failed serves and dead balls. Recall is still unmeasured (nobody counted the real plays in these parts).

**Dot labels (300 random dots from the whole-frame 0.40 simulated run, 10 parts, part 11 excluded; operator labels in `eval/labels/pdsc_court3_20261101_dot_labels.jsonl`; x, y are in the calibration's 2880x1620 pixels, frame counts from the part's start at 30 fps, and the dots came from the whole-frame 0.40 simulated run).** 112 were the ball (37%), 180 not, 8 unsure. Share that are the ball by detector confidence: 0.40-0.45 10% (78 dots), 0.45-0.50 18% (56), 0.50-0.60 43% (93), 0.60-0.80 84% (63). Crops show the false dots sit on grey and white shirts, shoes, hair, net mesh and posts, ceiling lights and wall specks; some real balls are on the floor in dead time (dead ball). Dead time and rallies have the same dot density (9.9 and 8.7 per second), median confidence (0.51 and 0.52) and neighbour structure; ball-track features, swing counts and ball-motion chains separate nothing or remove every dot.

**Verifier (not shipped).** A classifier on a crop of each dot separates ball from not-ball: leave-one-part-out AUC 0.82 for confidence alone, 0.99 with all features, 0.98 from the crop alone, 0.93 among dots below 0.5. End to end it did not help: it keeps about one dot in three, the real ball is then found in about 10% of frames, and the shipped rally rule finds no rallies. A relaxed rule tuned on parts 0 and 9 looked clean (5 real, 0 not) and found neither real rally in held-out part 5. At a 0.15 detector threshold plus verifier: 4/12 wall-side, 2/22 court-side, 2 ghost steps, no better. Darkening or washing the wall, CLAHE, a green boost, contrast stretches and a static-background fill were also scored (on the marks, then whole parts) and none beat the plain crop; the dark-fill variants add ghost dots. On the cropped window at a 0.10 threshold the ball is the top blob in 27 of 34 marked frames and in the list in 30, so the one-dot-per-frame output is not what loses the ball.

**Limits.** The dot labels were drawn from whole-frame output, so the verifier was trained on whole-frame dots. One venue's marks, one rally window (12 wall-side balls), no serve in it; candidate precision from the operator's clips is 57-70% on 10-21 rated clips and the cropped candidates are mostly unrated; the 25% rule has been checked on two venues only. The verifier is not part of the change.

## 2026-11-01 (late) — The whole day's footage through the new setup, the top 10, clip start times, and a badge preview

**Setup.** The branch's whole flow (fine-tuned epoch 2 weights, `--crop-to-court`, low cut 0.40, the 25% per-video rule, occlusion bridge on, shipped rally rules), run locally through the real `scripts/pod_infer.py` on every part of the two recordings: 03:12 UTC (1080p, parts 0-10; part 11, a coaching lesson, left out) and 02:51 UTC (2880x1620 shrunk to a 1080p proxy, parts 0-5). Every part picked the low cut.

**Result 1: rallies found.** 113 candidates in 65.0 min of footage (913 s of rally, 23% of the footage). 03:12 parts 0-10: 8, 13, 11, 0 (66 s), 8, 6, 8, 10, 11, 8, 4 = 87. 02:51 parts 0-5: 9, 2, 5, 10, 0 (91 s), 0 (16 s) = 26. Production found none on the first three 02:51 parts; this finds 9, 2 and 5. Three parts found none and were not watched. From the operator's earlier ratings (73% of candidates real or part real) the real count is about 80, not 113.

**Result 2: top 10 by the pipeline's own score (`score_segments`, absolute 0-100, across all parts).** The operator graded all 10: 7 real rally and a good highlight (#1, 2, 4, 5, 6, 9, 10), 2 real rally but not a highlight (#3, 8), 1 not a rally (#7). Nine of 10 real, 7 of 10 good highlights. Labels: `eval/labels/pdsc_court3_20261101_top10_and_badges.jsonl`.

**Result 3: where the clip starts.** The operator typed the true serve time for 16 real or part-real candidates (parts 9, 0, 5) on clips cut 10 s before the system's first counted crossing (`eval/labels/pdsc_court3_20261101_cut_times.jsonl`, with the earlier start/end feedback). The reel starts 3 s before the first crossing. The serve was before the system's start in 14 of 16 clips (median 2.8 s earlier, up to 9 s). Share of serves inside a lead of 3, 4, 5, 6, 7 and 9.5 s: 9, 10, 11, 12, 14 and 16 of 16; average extra footage before the serve at 3, 5 and 7 s: 1.9, 3.3 and 4.4 s. One clip's 9 s may be the previous rally's serve (it opens 1 s into the clip and the operator had rated its start fine). With the 3 s lead, 10 of 16 starts were judged fine, 4 too late and 2 too early; 9 of 16 ends fine, 4 late by 3-7 s, 2 early. The operator rated the end as less important than the start. Nothing predicted the bad cuts: crossing gaps inside a rally look the same in good and bad clips, a baseline-swing "serve finder" anchored to the rally start (last strong baseline swing, 5 s window) lands within 1 / 2 / 3 s of the real serve in 5 / 8 / 9 of 16 cases against 5 / 8 / 10 for just guessing 2 s before the start, and any-swing counts fill every window (players move constantly). A longer start lead is the only lever found; it is not implemented (the reel builder shares one padding value for both ends).

**Result 4: badges (preview, not shipped).** The badge step (`src/badges.py`, pod `measure` over every rally, then the session-wide `decide`) on the 03:12 rallies, with ultralytics `yolov8n-pose.pt` as a stand-in for the pod's TorchScript export: 768 swings, typical speed 2.12; awarded Hardest Swing (part 1, 195.9-213.1 s, 1.5x its bar), Killer Shot (part 7, 9.6-18.7 s, 1.39x), First Strike (part 1, 238.7-245.6 s, 1.06x); 7 candidates, none for Kitchen War or Quick Hands. The operator rated the first two real rallies where the badge does not fit; the third was not graded. The bars were set on yolov8x pose caches and were not re-checked for this venue or the nano model.

**Limits.** All of this is a local replay: nothing ran on a pod or the staging site. 113 is a count of candidates; recall is unmeasured and three empty parts were not watched. The top-10 ranking was graded on one session's best 10 clips only. The start-lead table is from 16 clips of one venue.

## 2026-11-12 — Hit finder on the pod path (staging branch `feat/hit-finder-pod`): equivalence and speed

**What.** `src/hit_finder.py` is a port of `scripts/hit_detector.py` (feat/ball-recall-eval 2abdf2d) for the pod, with the model frozen as `src/hit_finder_v0.json` (sklearn HistGradientBoosting refit exactly as the research `fit()`: both practice videos, YOLOv8n poses, 4,422 labelled swings; exported trees, no sklearn on the pod; setting cut 0.7, gap 3 s). v0 is tournament-trained, not the final model (option A retrain pending).

**Checks (measured, local RTX 2000 Ada).**
- Frozen trees vs sklearn `predict_proba` on 113 embedded rows: worst difference 2.5e-16.
- Port vs research code, same cached ultralytics v8n poses and ball predictions, the 9 PGC test parts at 720p: identical rally lists on all 9 (156 rallies, start/end within 1e-9), each side on its own branch's `src/`.
- Full pod path on pgc_eda301d9_0925T1201_s004 (10 min, 720p): the pod's TorchScript YOLOv8n (736x1280, fp16) on every frame, whole frame + far close-up -> 22 rallies vs the research run's 22, all 22 matched at IoU 0.5; 14 real of 16 labelled for both (greedy IoU 0.5 match); 1,171 vs 1,174 swing candidates.
- Pose time on that part, decode included: 138 s whole frame + 148 s far close-up = 291 s per 10 min of footage, about 2.4 min per 5-min part (budget about 2.5, EXPERIMENTS 2026-11-10). The pod's GPU is not measured.

**Not checked.** One part only for the pod path; the pod's own card; picture-level playback of the clips it cuts. Staging gives the per-part comparison: each job's stats carry `hit_finder` (rallies, crossing rallies, candidates, seconds, which list was used).

## 2026-11-12 — Hit finder, first staging pod run (one part, Court 3)

**Run.** Stand-alone staging job `cb940d72` (no recording session, so the 11:13 share was not re-ranked) on the 11:13 Court 3 recording, part 3 (session-002.mkv, 5 min, 1080p), pod code `3bb1543`, RTX 4000 Ada. Same footage as job `6f9f79e2` on the crossing rallies (11-02). Court 3 is outside the hit finder's training and test footage (far ball hard to see), so this is a function and speed check, not a quality verdict.

**Measured.** Job done, no error, hit-finder rallies used (not the fallback). Pod start (claim to check-in) 2.5 min; inference 80 s; **hit_finder stage 223.6 s** (both passes, 9,000 frames each); badges 32 s; cut 34 s. 543 swing candidates, 80 accepted, **4 rallies against 9 crossing rallies**. Share `ac293ab1`: all 6 videos load.

| Hit finder (score) | Crossing rallies (score, 11-02) |
|---|---|
| 192-210 s (61.4) | 192-206 (51.0) |
| 162-174 (54.8) | 162-174 (53.4) |
| 45-59 (48.5) | none |
| 180-193 (33.3) | none |
| none | 236-261 (78.1, in the 11:13 share's top 10), 16-34, 61-80, 119-136, 221-238, 5-17, 138-151 |

**Reading.** Speed: 3.7 min per 5-min part on the pod's card, about 1.5x the 2.5-min budget and slower than locally (2.4 min at 720p; this part is 1080p). With inference and the rest, one pod takes longer than the footage lasts, so a continuous session falls behind unless more pods run. Quality: unknown until playback; the crossing finder's best clip of this part (236-261) is not among the hit finder's 4.

## 2026-11-12 — TrackNet in PyTorch vs TensorFlow 2.15: same detections, same rallies

**Why.** Pods pulled our 9.3 GB TensorFlow image and stalled on hosts without it (four pods "awaiting_container" past 4 min on 2026-11-12). TensorFlow was there only for TrackNet. `src/tracknet_torch.py` rebuilds the network from the Keras layer list (incl. Keras BatchNormalization(axis=-1) on channels-first data = per-column); `scripts/tracknet_to_torch.py` converts the weights.

**Run (local RTX 2000 Ada).** `scripts/pod_infer.py` on each part twice: the Keras SavedModel in TF 2.15.1 (fp16 + XLA, as the pod) and the converted `.pt` in PyTorch (fp16). The 9 PGC test parts at 720p with k14 on the whole frame at 0.5 (production), and Court 3 11:13 part 3 (1080p) with the Court 3 fine-tune, court crop, 0.40 + adaptive cut (the staging settings then). Rallies by `detect_candidates(occlusion_bridge=True)`; real = matched to v5 labels at IoU 0.5 (greedy).

| | TF 2.15 | PyTorch |
|---|---|---|
| Frames where the ball is seen by one only | 71 of 163,674 (0.04%) | |
| Rallies (10 parts) | 80 | 80, 78 identical (start/end within 0.05 s) |
| Real rallies, 9 PGC parts (89 labelled) | 39 | 39 |
| Heatmaps, 64 real inputs | | max diff 8e-4 fp32, 4e-3 fp16; 0 pixels flip across 0.5 |
| Speed, one 10-min 720p part | 222 fps | 176 fps |

**Reading.** Equivalent for every downstream use measured: same rallies on 8 of 10 parts, the two differences net zero on labelled rallies. PyTorch is about 20% slower than TF with XLA locally; not tuned. The pod's speed is measured on staging.

## 2026-11-12 — Staging end to end on four footage types: stock image, PyTorch ball model, hit finder, stand-in desktop

**Setup.** Staging pod code `dd07e83` (k14 in PyTorch, whole frame, 0.5; hit finder every 2nd frame), staging orchestrator `feat/stock-pod-image` (runpod/pytorch 2.1 image + pinned pip installs). Four stand-alone jobs queued together; then `desktop/scripts/sample-high-res.mjs` (the desktop's own trim/crop/upload code, run on the workstation as the staging test agent) on each share's top 10, from the original 1080p footage. Test-data changes: part_index set on the test clips (stand-alone jobs leave it null, which the heartbeat requires); a fresh token hash on the staging test agent.

| | PGC eda301d9 | PGC c199a97c | Court 3 11:13 p3 | Brickwall SEMI |
|---|---|---|---|---|
| Footage | 10 min 720p | 10 min 720p | 5 min 1080p | 10 min 720p |
| GPU | RTX 2000 Ada | RTX A5000 | RTX A5000 | RTX A5000 |
| Claim to first check-in | 27 s | 19 s | 19 s | 84 s |
| Inference (PyTorch) | 3.4 min | 6.3 min | 3.8 min | 5.5 min |
| Hit finder | 2.2 min | 2.6 min | not run | 2.7 min |
| Check-in to done | 8.2 min | 11.5 min | 4.5 min | ~12 min |
| Rallies: hit finder / crossings | 21 / 11 | 17 / 5 | 0 / 0 ("no rallies found") | 24 / ? |
| Desktop step, top 10 (workstation) | 84 s | 73 s | - | 119 s |

**Reading.** Start-up is fixed for this sample (4 of 4 within 84 s; the custom image had 4 stuck starts the same morning). Inference is now the slowest stage and varies 2x by host: the faster A5000 cards were slower than the RTX 2000 Ada, so per-call overhead or the host CPU limits, not the GPU (not profiled). Only the RTX 2000 Ada run kept up with real time. Court 3: k14 on the whole frame finds no crossing rallies, and the pod stops before the hit finder (by design today). The desktop step is 7-16 s per clip here; an N100 is not measured. All 30 verticals and every clip load on the three shares. Clip quality not judged (no playback yet).

## 2026-11-12 — Pod inference: thread pools sized to the pod's real CPUs (+ CUDA graph): 2-5x faster

**Change** (`92c50a7`, staging): `pod_infer.py` sizes OpenCV's threads to the CPUs the pod may really use (affinity, capped by the cgroup quota), torch CPU threads 2, the PyTorch forward pass as one CUDA graph, and a TIMING line kept in the job's stats (`stats.inference`). Locally: predictions.csv byte-identical, no speed change (local time is GPU compute).

**Run.** The same three stand-alone staging jobs as earlier the same day, re-queued (same footage, calibration, pod image).

| 10 min of footage | GPU | CPUs reported / usable | Inference before -> after | Hit finder before -> after | Check-in to done before -> after |
|---|---|---|---|---|---|
| PGC eda301d9 | RTX 2000 Ada | 48 / 5 | 3.4 -> 1.7 min | 2.2 -> 3.0 min | 8.2 -> 8.2 min |
| PGC c199a97c | RTX A5000 | 96 / 7 | 6.3 -> 1.2 min | 2.6 -> 2.9 min | 11.5 -> 6.7 min |
| Brickwall SEMI | RTX A5000 | 96 / 7 | 5.5 -> 1.2 min | 2.7 -> 3.3 min | ~12 -> 9.5 min |

TIMING (A5000): 46.8 s in the model, 14.5 s waiting for frames, 5.5 s post-processing, 270 fps. RTX 2000 Ada: 92.9 s in the model, 0.2 s waiting, 184 fps (GPU-bound there, as locally).

**Reading.** Confirmed: inside the container the pod reported the host's 48-96 CPUs while 5-7 were usable, and the thread pools sized to the host count were the slowdown; sized correctly, inference is 2-5x faster and A5000 hosts are now the fastest. Which of the two changes did it is not separated (the CUDA graph gave nothing locally). The hit finder, untouched, is now the slowest stage (2.9-3.3 min per 10 min, over its ~2.4 budget) and runs in pod_driver's own process with the same unbounded thread pools -- the same fix there is the likely next step (not yet tested). Rallies hit finder / crossings: 21/11, 17/5, 24/20.

## 2026-11-12 — Hit finder thread limit: no gain (pose is GPU-bound); RunPod capacity shortage

**Change** (`e2dca5c`, staging): the same thread sizing (src/cpus.py) before the hit finder and badges in pod_driver; the hit finder's stats split pose_sec / features_sec.

**Run 3** (same three stand-alone jobs, queued 11:08 UTC). Only PGC c199a97c got a GPU (RTX A5000, after 9 min 37 s of "no instances currently available" on every card under the $0.50/hr cap); PGC eda301d9 and Brickwall were still waiting after 20+ min.

| PGC c199a97c, 10 min | Run 2 | Run 3 |
|---|---|---|
| Inference | 1.2 min | 1.3 min |
| Hit finder | 2.9 min | 3.1 min (pose 181.3 s, features 2.1 s; cv2 threads 7) |
| Check-in to done | 6.7 min | 7.3 min |

**Reading.** The hit finder is GPU-bound on pose: 18,000 pose inferences (9,000 frames x 2 passes) in 181 s, about 100/s, as the v8n model does locally; threads were not its cost and the change gave nothing (kept: harmless, consistent). The pipeline keeps up on an A5000 (7.3 min per 10 min); the hit finder is ~1.5 min of pose per 5-min part, inside the 2.5-min pose budget (EXPERIMENTS 2026-11-10). The new limit is GPU supply: RunPod had nothing under the price cap for 10-20+ min.

## 2026-11-12 — Google Cloud L4 as a second GPU vendor: works, ~1.2x slower than a RunPod A5000

**Why.** RunPod had no GPU under the $0.50/hr cap for 10-20+ min in run 3 (above); testing a second vendor as a fallback (operator: Vast and Google, keep a cap).

**Run.** A stand-alone benchmark (not the pod driver; scratch `vendor_bench/bench.py`): the pod's two GPU stages on PGC eda301d9 0925T1201 s004 (10 min, 1080p) -- `scripts/pod_infer.py` (k14 .pt, 0.5, whole frame), then `detect_candidates` and `hit_finder.find_rallies` with the v8n 736x1280 TorchScript pose. Google VM: spot, asia-east1-a, Google's stock image `pytorch-2-9-cu129-ubuntu-2204-nvidia-580` (torch 2.9.1; it lacks ffprobe -- apt-installed; the pod fetches its own). Code at `5110201`. Deleted after.

| Machine | CPUs | Ball model | Hit finder | Both GPU stages | Rallies |
|---|---|---|---|---|---|
| Workstation RTX 2000 Ada (reference) | 16 | 1.7 min | 2.7 min | 4.4 min | 21 |
| Google L4, g2-standard-4 | 4 | 2.6 min | 3.9 min | 6.5 min | 21 |
| Google L4, g2-standard-8 | 8 | 2.0 min | 3.3 min | 5.4 min | 21 |
| RunPod A5000 (run 2/3 above, in the real pod) | 7 | 1.2 min | 2.9-3.1 min | 4.1-4.4 min | -- |

Ball model TIMING on the L4: 58 s in the model (faster than the RTX 2000 Ada's 95 s), but 52-81 s waiting for frames -- CPU-bound on decode with 4-8 vCPUs. Rallies: 19 of 21 identical to the workstation, 2 with end times 0.6 and 3.1 s apart (different torch/GPU); identical between the 4- and 8-CPU runs.

Start-up: VM request to SSH + CUDA ready 136 s (first boot, 100 GB disk from a large image); a stopped VM restarted in 30 s. Download from the internet 36 MB/s (one GitHub file). Price not confirmed: Google's pricing API refused this account; third-party pages disagree on g2-standard-8 spot in asia-east1 ($0.39-0.74/hr), on demand ~$0.99/hr. Read the real charge from the project's bill.

**Reading.** Google's L4 runs our pipeline unchanged on its own stock image, with the same rallies. It is slower than an A5000 per part (+1.0-1.3 min of GPU stages per 10 min on 8 CPUs, +2.1-2.4 on 4) but would still keep up (A5000 check-in to done 6.7-7.3 min per 10 min, so ~8-8.5 on an L4-8, estimated). As a fallback when RunPod has nothing it is usable; as the main vendor it is slower and, at spot prices above ~$0.50, over the cap. Not tested: the real pod driver on Google (R2 keys, job flow), spot reclaim mid-part, and Vast (needs an account).

## 2026-11-13 — Vast as a second vendor, and cutting start-up time on Vast and Google

**Vast speed.** The same benchmark (`vendor_bench`) on public footage, not venue footage: Vast's machines under $0.50 are almost all individuals' computers (1 datacenter offer under the cap), so PGC footage was not sent. Brickwall SEMI, first 600 s, re-encoded to 2 Mb/s 1080p. Vast RTX 3090, US, $0.19/hr, `pytorch/pytorch:2.4.1-cuda12.4-cudnn9-runtime`.

| Machine | CPUs usable | Ball model | Hit finder | Both | Rallies |
|---|---|---|---|---|---|
| Workstation RTX 2000 Ada (reference) | 16 | 2.0 min | 2.8 min | 4.8 min | 21 |
| Vast RTX 3090 | 23 (of 96 reported) | 1.9 min | 2.9 min | 4.8 min | 21 |

The 3090 host downloaded from the internet at 0.7 MB/s (one GitHub file; Google's L4 got 36 MB/s) -- one sample, but a home line that slow would take ~3 min to fetch a 10-min part.

**Start-up, request to "running"** (Vast's status; SSH-ready not separately timed on Vast):

| Vendor, image | n | Time |
|---|---|---|
| Vast, `pytorch/pytorch` (generic, not cached on the host) | 1 | 8 min 42 s (image pull + Vast's own apt/locale setup layer) |
| Vast, Vast's own template "PyTorch (Vast)" (`vastai/pytorch:cuda-13.x-auto`) | 5 fresh hosts (CZ, US x4) | 29, 45, 54, 80, 104 s |
| Google L4, Google's DL image, to SSH + GPU ready | 2 | 136 s, 180 s |
| Google L4, our prepared image (ffmpeg + pip extras baked in), to SSH + GPU + ffprobe ready | 1 | 89 s (62 s of it the create call) |
| Google L4, stopped VM restarted | 1 | 30 s |
| RunPod stock image (2026-11-12, above) | 4 | 19-84 s |

Vast offer listings carry no field saying which images a host already has; the first run of the 5-host test lost 4 timings to a script bug (`vastai destroy` read the loop's stdin) and was redone on fresh hosts. Vast spend for all of this: $0.18. Google test VMs and the image deleted after.

**Reading.** Start-up is set by whether the host already has the image, and we choose that by choosing the image: Vast's own template starts like RunPod's stock image (under 2 min on 5/5), a generic image does not. On Google, the VM itself is the floor (~60 s for the create call); a prepared image saves the installs (~1.5 min total), a stopped VM restarts in 30 s. A Vast template's torch is newer (cu13) than the pod's 2.1 -- our code ran on torch 2.4 and 2.9 here, not yet on the template's version.

## 2026-11-13 — Google fallback in the orchestrator: a real staging job ran end to end on Google

**Change** (console `feat/gce-fallback` `42aad50` + `106acfc`, staging orchestrator only; pic-vision `8bb1989` image script). When RunPod has no machine, the orchestrator rents a Google spot L4 (`g2-standard-8`, asia-east1 a/b/c) booted from our prepared image family `pic-vision-pod`; the VM's startup script runs the same start command as a RunPod pod. A machine that never checks in is followed by Google first. Production has no Google settings and is unchanged. No vendor race: two machines would both process the same part.

**Run.** Staging orchestrator deployed with the test switch `RUNPOD_DISABLED`, so RunPod reports no capacity. Pod code: staging.json (`e2dca5c`).
- Job f32d6a7a (PGC c199a97c): Google VM created and our code started; failed at download -- its footage had been deleted from the staging bucket after yesterday's run (a test-data gap, not the fallback).
- Job 0cf24639 (PGC eda301d9, `session-005.mkv` re-uploaded -- a different file from the 11-12 run, so its rallies are not comparable): claimed 17:00:00 UTC, code running 17:00:52, done 17:12:19, 17 reels; the cleanup deleted the VM ~2 min after. No VM or disk left.

| Stage | Google L4 g2-standard-8 |
|---|---|
| Claim to code running | 52 s |
| convert | 2.0 min |
| inference | 2.5 min (TIMING: 57 s model, 74 s waiting for frames) |
| hit finder | 3.5 min (pose 205 s; 15 rallies, 12 from crossings) |
| badges + cut + upload | 3.2 min |
| Check-in to done | 11.5 min per 10 min of play |

**Reading.** The fallback works end to end: create, boot, start, process, report, clean up, all automatic. Start-up is fast (52 s claim to running). Processing is slower than a RunPod A5000 (6.7-7.3 min per 10 min, 11-12) and does not keep up with a 10-minute part cadence (11.5 min), so it suits a fallback, not the main path. Not tested: RunPod-first then Google on a real shortage, a spot VM reclaimed mid-part, the real Google price. The Workflow's ~50-request budget is near its limit when both vendors are tried (counted in budget.test.ts).

## 2026-11-13 — Google fallback on 16 CPUs: 9.3 min per 10-min part; NVENC missing on our Google image

**Run.** Same job as above (0cf24639, PGC eda301d9 `session-005.mkv` re-uploaded), staging orchestrator deployed with `RUNPOD_DISABLED` and `GCP_MACHINE_TYPE=g2-standard-16` for this run only, restored after. The VM came up in asia-east1-b (zones are tried a, b, c; why a was skipped is not logged here). Pipeline log from the VM's serial console (`/mnt/fast_scratch/pic-vision-scratch/gce16_log.txt`).

| Stage | g2-standard-8 (above) | g2-standard-16 |
|---|---|---|
| convert | 2.0 min | 1.2 min |
| ball model | 2.5 min (74 s waiting for frames) | 1.9 min (54 s waiting) |
| hit finder | 3.5 min | 3.2 min |
| badges | 1.4 min | 1.4 min |
| clips + upload | ~1.8 min | ~1.4 min |
| Pipeline start to done | 11.5 min (check-in to done) | 9.3 min (first log line to done) |

**Found:** `NVENC is unavailable on this GPU/host, encoding on the CPU with libx264 instead` -- on Google every encode (the 30 fps convert and every clip) runs on the CPU, though the L4 has NVENC. Likely the image's driver install lacks the NVIDIA encode library (libnvidia-encode); not yet checked. That is a large share of the CPU-bound time on both machine sizes.

**Not explained yet:** the same file gave 15 rallies (12 from net crossings) on the 8-CPU run and 18 (8 from crossings) on the 16-CPU run; ball found in 26.3% of frames here (the 8-CPU figure was not kept). Net-crossing rallies depend only on the ball track, so the ball model's input or output differed between the runs. One guess: libx264's output depends on its thread count, so the converted video differs between 8 and 16 CPUs (and between Google's CPU encode and RunPod's NVENC). Unverified.

**Reading.** 16 CPUs bring Google under the 10-min part cadence (9.3 min), but the bigger fix is likely NVENC on the image, which would help either size. The run-to-run rally difference needs checking before Google results are trusted like RunPod's.

## 2026-11-13 — Google fallback with NVENC on the image: 9.8 min per 10-min part on 8 CPUs

**Cause of the CPU encodes (measured):** Google's image installs only the driver's compute library (`libnvidia-compute-580-server`), not `libnvidia-encode`. Adding `libnvidia-encode-580-server` and `libnvidia-decode-580-server` at the driver's exact version made `h264_nvenc` work; `scripts/build_gce_pod_image.sh` now installs them and fails the build if an NVENC encode doesn't work. New image `pic-vision-pod-20261113-0237`; the old one deleted.

**Run.** Same job (0cf24639, `session-005.mkv` re-uploaded), staging in test mode (`RUNPOD_DISABLED`), g2-standard-8, restored after. No NVENC warning in the log (`/mnt/fast_scratch/pic-vision-scratch/gce8nvenc_log.txt`).

| Stage | 8 CPUs, CPU encode | 16 CPUs, CPU encode | 8 CPUs, NVENC |
|---|---|---|---|
| convert | 2.0 min | 1.2 min | 0.8 min |
| ball model | 2.5 min | 1.9 min | 2.2 min |
| hit finder | 3.5 min | 3.2 min | 3.7 min |
| badges | 1.4 min | 1.4 min | 1.7 min |
| clips + upload | ~1.8 min | ~1.4 min | ~1.2 min |
| Pipeline start to done | 11.5 min | 9.3 min | 9.8 min |
| Rallies (from net crossings) | 15 (12) | 18 (8) | 17 (8) |

**Encode determinism, locally** (`/mnt/fast_scratch/pic-vision-scratch/x264det`): libx264 at the pod's settings is byte-identical run to run at the same thread count, but differs between 8 and 16 threads, and NVENC differs again. The ball model on each: 4,737 / 4,762 / 4,653 frames with a ball, crossing rallies 8 / 8 / 8 (local calibration, not the job's). So encoding moves the ball track slightly but did not change the rally count here. The first Google run's 12 crossing rallies is the outlier (1 of 3 Google runs); cause not found.

**Reading.** NVENC buys the cheaper 8-CPU machine what 16 CPUs bought: under the 10-min part cadence (9.8 min). The ball model is still CPU-bound on decode (69 s waiting); GPU decode is the next lever if needed. Hit finder and badges vary ~10-20% run to run on the same machine type.

## 2026-11-13 — Ball model's mask and resize on the GPU: Google part 9.8 -> 8.6 min, ball model no longer waits

**Change** (`28da754`, staging pod code): when the PyTorch model runs on CUDA, the court mask, crop and resize to 512x288 run on the GPU (`gpu_prep` in `scripts/pod_infer.py`); decoding stays cv2 on the CPU. `PIC_VISION_INFER_GPU_PREP=0` forces the old path. Measured locally first: mask + resize cost 6.5-7.0 ms of CPU per frame, decode 2.9-4.0 ms.

**Equivalence, locally** (RTX 2000 Ada, old vs new path, same file; `/mnt/fast_scratch/pic-vision-scratch/gpuprep/compare_cpuall.json`):

| Part | Frames whose detection differs | Crossing rallies (identical) | Hit-finder rallies (identical) |
|---|---|---|---|
| PGC eda301d9, NVENC encode | 33 of 17,940 | 8 / 8 (8) | 18 / 18 (15) |
| PGC eda301d9 s004 | 33 of 18,000 | 14 / 14 (12) | 21 / 21 (21) |
| Brickwall SEMI 600 s | 45 of 18,003 | 20 / 20 (19) | 21 / 21 (20) |

Speed locally: no change with 4+ cores (the RTX 2000 Ada is the limit); with 2 cores the ball model went 174-177 s -> 112 s.

**Google run.** Job 0cf24639 (same re-uploaded file), staging in test mode (`RUNPOD_DISABLED`), g2-standard-8 with NVENC, restored after. Timings from the job's stage_timings and stats.

| Stage | 8 CPUs + NVENC (above) | + mask/resize on GPU |
|---|---|---|
| convert | 0.8 min | 0.7 min |
| ball model | 2.2 min (wait for frames 69 s) | 1.3 min (wait 3.9 s; decode 58 s now overlaps the model's 56 s) |
| hit finder | 3.7 min | 3.7 min |
| badges | 1.7 min | 1.7 min |
| clips + upload | ~1.2 min | ~1.0 min |
| Check-in to done | 9.8 min | 8.6 min |
| Rallies (from crossings) | 17 (8) | 17 (8) |

**Reading.** The ball model on Google is now GPU-bound (3.9 s of waiting, from 69 s), so GPU decode would buy little there now. The slowest stage is the hit finder's pose (GPU-bound, 3.7 min). The Google fallback does a 10-min part in 8.6 min, comfortably inside the cadence. Same rally count as the previous Google run.

## 2026-11-13 — One real session through staging: speed passes; both finders' top 10s fail on the booking's warm-up

**Setup** (pre-registered in `progress/11.13 plan - staging session test.md`; bars set before the run).

- **Footage.** PGC eda301d9 recording `2026-09-25T08-40-00-655Z`: 8 parts (7 × 600 s + 122 s), 1080p30, never used in staging or in the 11-11 fresh-footage check.
- **Drift.** Within 1.6 px of the calibration frame on every part.
- **Calibration.** The eda301d9 one from 25 Sep 10:01, frame 521.3 s, RMSE 0.56 ft. Not `calib/pgc_court_b_0926_calib.json`, which doesn't fit this camera.
- **Code.** Staging pod code `28da754` (hit finder on, badges on). Staging orchestrator `8b7be0ec` in normal mode (RunPod first, Google backup).
- **Replay.** A new driver played the venue desktop on the real clock through the agent API (create job → presigned PUT → complete). Part N was sent at T0 + N × 10 min, and the session end was reported at the last part's close. The stand-in desktop (`sample-high-res.mjs --camera`) ran alongside. Test camera `pgc-eda301d9-test`, session `e462535d`, share `3bb2d260`. Staging test agent `part_minutes` was 10 for the run, restored to 5.

**Speed (measured).**

| Part | Machine | Upload | Queued → done |
|---|---|---|---|
| warm job | Google L4 spot (RunPod had nothing at 06:12) | — | ready 06:14, 4 min before part 1 |
| 1 | same Google L4 | 35 s | 10.2 min |
| 2–7 | same Google L4 | 30–32 s (~37 Mbps) | 8.3–9.3 min, each done 1–2 min before the next part finished uploading |
| 8 (122 s) | RunPod RTX 4000 Ada (new pod; the warm L4 was busy with part 7) | 6 s | 3.6 min |

- Session end → top 10 decided: 7.5 min (bar ≤ 15).
- All 10 delivered clips sharp + vertical (stand-in desktop, 9.5–13 s each).
- Machines removed 2–3 min after their last part (Google VM deleted 07:29, no disk left).
- No Workflow lost its reads.
- Speed bars: all pass.

**RunPod supply (measured).**

- **Stock sampling.** 61 samples every 2 min (06:38–08:37 UTC) of secure-cloud stock for the orchestrator's cards. In 12 (20%), nothing under the $0.50 cap was listed. That was 8 of the last 15, 08:09–08:35. Every listing under the cap was "Low" (105 of 105).
- **Concurrent creates.** Three jobs sent at 07:35–07:36:
  - the 1st got an RTX 4000 Ada;
  - the 2nd was refused for that card ("There are no instances currently available") and got an A5000;
  - the 3rd was refused for 6 card types in a row and got the last option, an RTX 2000 Ada.
- **Reading.** "Low" is about one machine per card type.

**Determinism (measured).** Part 3 (`session-002.mkv`) ran 4 times, always 18 hit-finder and 10 crossing rallies.

| Run | Machine | Compared with the RTX 4000 Ada run |
|---|---|---|
| repeat 1 | RunPod RTX 4000 Ada | reference |
| repeat 3 | RunPod RTX 2000 Ada | identical clip times and scores |
| session | Google L4 | 14 of 18 identical; 4 boundaries shifted 1–3 s |
| repeat 2 | RunPod A5000 | ~11 of 18 identical (one split, one dropped, one added) |

- One rally scored 63.1 / 69.7 / 78.2 across machines, so the top 10 can depend on the machine.
- Cause not tested. A guess: the GPU's own encode in the convert step (NVENC output differs by GPU generation; libx264 output differed by thread count locally, 11-13).
- This also explains the 11-13 "12 vs 8" Google outlier class: machine-dependent, not random.

**Rally finding: blind playback by the operator.**

- **Clips.** 20 clips: the session's 10 delivered clips (hit finder, staging), and 10 by production's crossing finder from the same code locally (`HIT_FINDER = False`, top 10 by score; production also puts badged clips first, but there were none). Both sets were cut identically from the source (no logo, same pad), shuffled, key kept apart.
- **Verdicts.** 19 of 20 scored. c13 (hit finder, part 4, 500–522 s) has no verdict.

| | Real | Part | No rally | Glued | Starts late | Ends early |
|---|---|---|---|---|---|---|
| Hit finder (9 scored) | 2 | 0 | **7** | 0 | 0 | 0 |
| Crossings (10) | 2 | 0 | **6** | 2 | 0 | 0 |

Bars:

| Bar | Result |
|---|---|
| Hit finder ≥ 9/10 real, 0 no-rally | **FAIL** (2/9) |
| Hit finder ≥ crossings | 2 = 2. Met only nominally; both fail |
| ≤ 1 starts late | Pass, but only 4 real clips to judge |

**Where the failures are.**

- **Part 1.** All 13 clips from part 1's first ~5.5 min were "no rally" (6 crossing, 7 hit finder), plus one glued crossing clip at 299–333 s. That stretch is the start of the booking.
- **Why it ranks first.** The pod's badge measures put the 16 hit-finder "rallies" there at 14.3 s average, against 8.5 s for the other 102. The score rewards long continuous hitting.
- **Serve detection doesn't help.** A serve was "detected" on 15 of the 16, so it does not separate them.
- **Outside part 1.** Hit finder 2/2 real (+1 unscored). Crossings 2 real + 2 glued (part 4 555–595 s, part 1 299–333 s).
- **Not judged.** Whether the stretch is warm-up or drills is the reading of a "no rally" verdict whose options were "warm-up / drill / dead". Not separately labelled.

**Badges.** 0 awarded across 118 rally clips.
- Kitchen War is unreachable here: max kitchen share 0.21 against the 0.5 bar, max 1 exchange.
- Every measured rally has its clip (start times match), so it is not a matching bug.
- The speed badges (Hardest Swing, Killer Shot, First Strike) were not replayed through the console's `decide()`. Whether any should have fired is open.

**Reading.**
- **Speed and operations.** Ready: one warm machine keeps a 10-min rhythm, the Google backup took over a real RunPod shortage unaided, and cleanup is clean.
- **Rally finding.** Not ready, and this is **not specific to the hit finder.** Production's crossing finder fails the same way on the same stretch: its top 10 for this session would have shown 6 non-rallies. The ranking puts long continuous non-game hitting at the start of a booking above real points.
- **Before either finder ships to more venues, the top 10 needs a warm-up/drill guard.** Earlier candidates:
  - the 10-13 "pause between rallies" rule, which removed practice on fitted clips and was then tried on 8 unseen PGC segments;
  - the hit finder's "deep start" rule, which clearly did not catch this stretch.
- **Next.** Pick a guard by testing it against this session's verdicts. These are now labelled negatives at the top of a ranking, the exact case that matters.

## 2026-11-13 — Jev guard on staging: removes every ball-machine clip, keeps every real rally judged; two Google-backup failures seen live

**Setup.**
- **Code.** Staging pod code `84142dc` (pic-vision `feat/jev-guard`): every rally clip of a part gets a 6-frame contact sheet, identical to Test K's, and the pod sends it with its job token to the staging console. Console `feat/jev-guard` (`2bec788`): the endpoint calls TypeSafe jev-1.14 with Test K's exact questions. Staging DB migration `20261113100000_reels_jev`: `reels.jev_real/jev_kind`, and a clip with real < 0.4 is not delivered and not returned to the share page.
- **Approval.** PGC frames to TypeSafe allowed by the operator, from staging only (endpoint needs `JEV_IMAGES=on`, set in Netlify Branch deploys only).
- **Runs.** Parts 1, 3, 4 and 5 of the 25 Sep 08:40 recording, as stand-alone jobs. They hold all 19 clips the operator judged earlier the same day (entry above).

**Measured.**

| Part | Clips checked | Failed | Under 0.4 | Jev time |
|---|---|---|---|---|
| 1 (ball machine 0–217 s) | 25 | 0 | 15 | 45.1 s |
| 3 | 18 | 0 | 0 | 30.8 s |
| 4 | 12 | 0 | 0 | 14.2 s |
| 5 | 17 | 0 | 0 | 26.7 s |

- **Ball-machine stretch.** Every clip scored 0.03–0.26 (kinds "practice" / "not_play"). The 7 hit-finder clips judged "no rally" scored 0.05, 0.12, 0.26, 0.19, 0.10, 0.07, 0.10: **7 of 7 removed.** The 6 crossing-finder "no rally" clips lie inside the same stretch, and every hit-finder clip there was removed. The crossing clips themselves were not sent: the pod runs the hit finder.
- **Real rallies judged real.** Part 3 290–316 s (0.68) and 375–395 s (0.62), part 4 283–314 s (0.67), part 5 368–386 s (0.57): **4 of 4 kept.** The unscored c13 (part 4 500–522 s) scored 0.63.
- **Glued crossing clips.**
  - Part 4 555–595 s: overlapping hit-finder clips 0.53 and 0.62, kept.
  - Part 1 299–333 s: 314–334 s at 0.41, kept.
- **Outside the machine stretch.** All 57 clips scored 0.35–0.72. One under the cut: part 1 468–478 s at 0.35, kind "real_point", not judged. One exactly at 0.40 (part 3 145–158 s, "not_play"), kept because the cut is strict.
- **Cost of the step.** 14–45 s per part. The scores agree with Test K: ball machine 0.06–0.25 then, 0.03–0.26 now.

**Google backup failures, live (staging orchestrator `8b7be0ec`).**
- **Instant failure.** Two jobs (parts 3, 4, first round) failed in seconds: "no GPU capacity after 1 attempt... neither RunPod nor Google". RunPod had nothing, and Google's quota of 1 L4 was held by part 1.
- **Phantom machine.** Part 5 (first round) recorded `gce-asia-east1-c-6dss0dro`, whose insert ended `QUOTA_EXCEEDED`; the VM never existed. The orchestrator counts a create it cannot confirm as created. That design is deliberate, so a VM that may exist is watched; the inference is that Google's operation wait did not return DONE in time. The cleanup then saw the machine missing and failed the part ("the GPU machine stopped without reporting how this part ended") instead of retrying.
- **Spot reclaim mid-part.** Part 3 (second round) VM `gce-asia-east1-a-dbkpchmj` was created at 10:56:10 and reclaimed by Google at 11:01:04 (`compute.instances.preempted`). The part failed with the same message and is not retried. It finished only because the test loop resent it.

**Reading.**
- **The Jev guard does what it is for.** On this footage it removed the whole ball-machine stretch and no rally the operator judged real. It is tested on one session, with 4 judged real rallies, so it is a strong first result, not a measured false-drop rate. Test K/L's 1 in 98 remains the best estimate.
- **Not covered.** Warm-ups without a machine (Test K/L: 0 of 13 caught).
- **Before the Google backup can carry real sessions:** a part lost to a reclaim or to an unconfirmed create must be retried, and both vendors being full must wait rather than fail at once. A larger Google quota alone fixes neither.

## 2026-11-13 — imajev-4b (local, open) vs Jev as the top-10 guard: FAIL on the general-junk bar; ties Jev on ball machines; 10x slower

**Why.** Jev sends player frames to TypeSafe. imajev (github.com/mohit67890/imajev @ `318e8da`) is an open, Jev-contract model: LoRA + readout on Qwen3.5-4B, Apache-2.0, image input, runs locally. Checked first: kyegomez/open-jev is untrained (random weights, text only), so it was not testable.

**Pre-registered** (`/mnt/fast_scratch/pic-vision-scratch/imajev_eval/PREREGISTERED.md`, written before any call).
- **Inputs.** Test K + Test L's exact contact sheets and Jev's questions, byte-identical. imajev takes the image as an upload, so the state says "the attached image".
- **Server.** The adapter's own `calibration.json`, 1 rotation, torch backend, local RTX 2000 Ada.
- **Rule.** Flag when real < 0.4.
- **Bars.** Real flagged <= 2 of 98; ball machine 6 of 6; not-real flagged >= 16 of 50.

**Result: FAIL** (bar 3).

| 165 judged clips | imajev-4b | Jev |
|---|---|---|
| Real flagged (of 98) | **0** | 1 |
| Ball machine flagged (of 6) | **6** | 6 |
| Not-real flagged (of 50) | **9** (bar 16) | 18 |
| Serve + return only flagged (of 17) | 1 | 1 |
| Seconds per clip | **4.2** (median; one GPU, serial) | ~0.4 (TypeSafe; pod sends 4 in parallel) |

- **What it caught.** Ball machine 6/6, coaching 1/1, feeding 1/1, failed serve + toss 1/1.
- **What it missed.** Warm-ups 0/13 and failed serves 0/5; Jev also missed warm-ups.
- **Scores.** Real 0.56–0.90, not-real 0.15–0.87.
- **Trade-off at other cuts** (descriptive, in-sample, real/not flagged): 0.3 gave 0/4, 0.5 gave 0/10, 0.6 gave 1/17. That is close to Jev's 1/18 at 0.4. A 0.6 cut needs its own pre-registered test on fresh clips.

**Today's 28 judged clips** (extra, descriptive; sheets built from the source footage over each clip's rally window).

| | imajev-4b, cut 0.4 | imajev-4b, cut 0.6 |
|---|---|---|
| Ball-machine "no rally" (13) | 12 | 13 |
| Real (12) | 0 | 0 |

10 of the 13 ball-machine clips were labelled ball_machine or practice.

**Decision (operator, 2026-11-13).** Keep Jev for the guard. imajev runs on the pod's own GPU one clip at a time, so on 10–25 clips a part it would add about a minute or more where the 10-minute rhythm has almost no margin. Jev adds 14–45 s in all, off the GPU. imajev stays the local fallback if Jev is ruled out on privacy. It would first need a pre-registered test at 0.6 and a speed fix (the 2B model, batching, or a faster pod card; none measured).

## 2026-11-13 (evening) — Full session with Jev on (staging): the share-page top 10 passes, 9 of 10 real

**Setup.** Same replay as the morning session test (25 Sep 08:40, 8 parts on the real clock, session `d080a9a5`, share `536e0fde`), staging pod code `84142dc` (hit finder + Jev on every rally clip), console `2bec788`, staging DB with `20261113100000_reels_jev`. Top 10 rebuilt exactly as the share page picks it (Jev < 0.4 left out, then by score; no badges assumed — the DB was unreachable to confirm), cut blind from the source footage, judged by the operator on playback.

**Result (bars pre-registered 11-13 morning): PASS on all three.**
| | Morning, no Jev (hit finder) | Evening, Jev on |
|---|---|---|
| Real | 2 of 9 | **9 of 10** (c06 "real, starts late", confirmed by the operator) |
| No rally | 7 | **0** |
| Part of a rally | 0 | 1 (part 3 21-50 s, Jev 0.44 "not_play", ends early) |
| Starts late | 0 | 1 (bar <= 1) |
- Jev: 116 clips checked, 0 failed, 15 removed (13 in the ball-machine stretch, 1 each in parts 6 and 7, unjudged), 19-40 s per part.
- Speed: parts done 8.5-12 min after upload on one warm machine; the 10-minute rhythm held, with little margin. Session end to top 10: 8.5 min.

**Reading.** With Jev, the session's top 10 on this footage meets the bar the morning run failed. One session, one venue; the guard covers ball-machine drills, not ordinary warm-ups. Production still runs the crossing finder without any guard; what ships is the operator's call (privacy for Jev, and whether the hit finder goes with it).

## 2026-11-15 — Jev on redacted contact sheets: the wide-margin blur keeps Jev's answers; the tight one loses real rallies

**Why.** Jev contact sheets send six unblurred frames of each rally to TypeSafe, the open privacy item for production. The question is whether Jev still works when faces, heads and everything off the court are blurred before a sheet leaves the pod.

**Redaction** (scratch `jev_blur/build_sheets.py`). It runs on each full-resolution frame before the 784×441 resize.
- **Outside the court is blurred**, using a downscale/upscale soften (factor 24). "The court" is the camera's calibrated footprint expanded by a margin, plus players' standing height above it (7.5 ft, scaled with depth).
- **Two margins:**
  - tight: 2 ft past the sidelines, 3 ft past the baselines;
  - wide: 4 ft past the sidelines, 10 ft past the baselines, which keeps the area behind the baselines where a ball machine stands.
- **Heads are blurred** inside the court area, from the staging YOLOv8n pose model's head keypoints.
- **Faces are blurred** inside the court area, from OpenCV Zoo YuNet (MIT, from `../pic-vision-redaction`, score >= 0.35).
- The layout is otherwise identical to `src/jev_sheet.py`.

**Clips.**
- Test K's 95 clips whose session video and calibration are cached: 60 real, 25 not real (6 of them ball machine), 10 serve + return only.
- 11-13's 28 judged clips: 12 real, 13 ball-machine "no rally", 3 other.
- Test K's 30 fresh clips and Test L were left out: no calibration for their cameras.

Jev jev-1.14, Test K's exact questions; only blurred sheets were sent (246 calls).

| Cut 0.4 | Unblurred Jev (Test K) | Blurred, wide | Blurred, tight |
|---|---|---|---|
| Real flagged | 1 of 60 | **1 of 72** (the same clip: 0.24 unblurred, 0.19 blurred) | 3 of 72 |
| Ball machine flagged | 6 of 6 | **19 of 19** | 19 of 19 |
| Other not-real flagged | 2 of 19 | 1 of 19 | 3 of 19 |
| Score shift vs unblurred (Test K, median / max) | — | +0.000 / 0.20 | -0.010 / 0.21 |

**Reading.**
- **Wide margin.** Redacting the sheets with the wide margin leaves Jev's decisions unchanged on these clips.
- **Tight margin.** It cut into the area behind the baselines and removed two more real rallies.
- **Verification so far.** The redaction was checked by eye on sample sheets: neighbouring court, wall and spectators blurred; ball machine and loose balls kept. It was not audited frame by frame.
- **Scope.** One venue (PGC), a tested set rather than a coverage guarantee.
- **Next.** Build the wide-margin redaction into the pod's sheet step, re-pass it on staging, and leave the production privacy call to the operator.

## 2026-11-15 — Run A: one fresh session through staging with redacted Jev sheets; every bar passes (top 10 = 10 of 10 real)

**Setup** (bars pre-registered in root `progress/11.15 plan - staging e2e review and GPU strategy.md`, revised for this footage before the run started).

- **Footage.** PGC Court B eda301d9 `2026-09-25T11-01-06-540Z` (25 Sep 19:01 Taiwan time), never on staging. The hit finder (v0) was trained on the two tournament practice videos only, so this is unseen footage. Drift ≤ 0.1 px against the camera's calibration; test camera `pgc-eda301d9-test`.
- **Code.** Staging pod code `c7b3727` (hit finder, Jev on **redacted** sheets, parallel pose prep, badge pose reuse, Jev overlapped, parallel uploads). Staging console `2bec788`. Staging orchestrator `cdec7765`, from console `feat/gce-gpu-list` `17fd3ed`: RunPod Secure first, Google fallback limited to machines under the $0.50 cap (T4 n1-standard-8 only; never used in this run).
- **Replay.** Recording session `a42e7331`, share `c3c95b55`, started 07:31:45 UTC. Parts sent on the real clock through the agent API, stand-in desktop alongside. Staging agent `part_minutes` 10, restored to 5 after.
- **Stopped early (operator).** The driver was stopped after part 5 because speed was already shown; the session end was reported with 5 parts (`end_session.mjs`, same call the desktop makes). Part 6 was never sent.

**Speed (measured).** All parts ran on one warm RunPod Secure **RTX 4000 Ada**, rented at 07:36 before part 1.

| Part | Upload | Claimed → done | Hit finder | Rallies (from crossings) | Jev checked / failed / under 0.4 |
|---|---|---|---|---|---|
| 1 | 32 s | 6.3 min | 94 s (pose 88 s) | 15 (9) | 15 / 0 / 0 |
| 2 | 36 s | 5.7 min | 88 s | 13 | 13 / 0 / 0 |
| 3 | 32 s | 5.5 min | 89 s | 13 | 13 / 0 / 0 |
| 4 | 31 s | 5.6 min | — | 13 | 13 / 0 / 1 |
| 5 | 33 s | 5.7 min | — | 13 | 13 / 0 / 0 |

- Median **5.7 min** per 10-min part (bar ≤ 7.5). Part 1 stages: convert 38 s, ball model 72 s, hit finder 94 s, badges 77 s, cut 48 s; Jev (45 s) overlapped.
- Against the 11-13 session (Google L4, 8.3-9.3 min per part): hit finder 3.7 → 1.5 min, badges 1.7 → 1.3 min. On 11-13 the hit finder was 3.2-3.5 min on RunPod A5000s too, so most of the gain is the parallel pose prep (`6f87491`), not the card. Not separated on one machine.
- Session end (08:28:21) → top 10 decided: seconds (last top-10 clip synced 08:28:26; bar ≤ 15 min).
- Cleanup: at 08:34:09 RunPod listed 0 pods (the run's pod 404) and Google 0 instances. Checked 6 min after the last part, not at 5.

**Top 10, blind (operator, playback).** 16 clips shuffled with no labels: the share page's 10 delivered clips plus every clip Jev doubted (under 0.4, or a kind other than `real_point`). Clips cut from the original parts at the reels' clip times. Key: scratch `runa-1101/review_key.json`, verdicts `runa-1101/verdicts.jsonl`.

| | Count |
|---|---|
| Top 10 real | **10 of 10** (bar ≥ 9) |
| Top 10 non-rally | **0** (bar 0) |
| Top 10 starting late | 1 (rank 10, part 3, score 44.5) |

**Jev on all 67 rallies.** 0 failed calls, 0 unanswered (bar 0 failed). The doubted clips, against the operator's verdicts:

| Jev | Kept? | Verdict |
|---|---|---|
| not_play 0.25 | removed (under 0.4) | dead time |
| practice 0.54 | kept, outside top 10 | dead time (ball tossed back) |
| not_play 0.56 | kept, outside top 10 | no rally |
| not_play 0.52 | kept, outside top 10 | no rally |
| not_play 0.53 | kept, outside top 10 | real |
| not_play 0.57 | kept, outside top 10 | real (short point) |

The 0.4 cut removed 1 clip, correctly, and no real rally. Three dead-time clips sat just above it (0.52-0.56); they ranked too low for the top 10. Filtering on `kind != real_point` as well would have removed those 3 and 2 real ones, so no change is proposed from one session.

**Redaction.**
- Code path (`c7b3727`): one place sends sheets (`pod_driver.py` `jev_checks` → console `/jev` → TypeSafe); `src/jev_sheet.contact_sheet` always redacts, with no switch. The console route forwards and stores nothing; only `jev_real`/`jev_kind` are kept on the reel. `tests/test_jev.py` 16 passed.
- Weaker path (not taken in this run): if the pose model cannot load, sheets go out with YuNet face boxes and the off-court blur only. This run used the hit finder's poses.
- Sent sheets are not stored, so 4 were rebuilt with the same code (`runa-1101/rebuild_sheets.py`; original part file instead of the 30 fps convert, poses from the pose model on each sheet frame): part 1 top rally, part 1 not_play 0.56, part 4 practice 0.54, part 4 not_play 0.25. Off-court, the neighbouring court, the chairs area and every head/face zoomed at 3-4x were blurred, including people walking behind the near baseline.
- **Gap:** on a player close to the camera the head box covers the face but not always the top of the head; hair shows above the blur (practice sheet, frames 3-5). No face was identifiable in the frames checked. Candidate fix: a larger head box for large (near) people in `head_boxes`, tested before use.

**Reading.**
- Every pre-registered bar passes on unseen footage: top 10 (10/10), Jev (0 failures, no real rally removed), redaction (with the head-box gap above), speed (median 5.7 min), session end → top 10 (seconds), cleanup (0 machines at 6 min).
- **Limits.** One session, one camera, 5 of 6 parts (50 min); no warm-up without a ball machine checked; Google T4 never exercised; RunPod had stock the whole run.
- **Next.** Operator: the production privacy call on Jev with redacted sheets. Then the production PR stack (each PR with this staging evidence). The head-box fix and the orchestrator's wait-and-retry (checklist item 5) are separate staging changes.

## 2026-11-15 (later) — Release checks: new pod code on production's old image; the console release on staging; first Google T4 job

Three single jobs before the production push (release plan: root `progress/11.15 release plan - hit finder, Jev, stock image.md`). Footage: PGC eda301d9, 25 Sep 19:01 recording.

| Job | What it checks | Machine | Result |
|---|---|---|---|
| `0cd9caa4` stand-alone, part 6 | Pod code `c7b3727` on **production's old 9.3 GB image**: production's orchestrator (`origin/main` `ea838aa`) deployed to staging for this job, then staging restored (`17fd3ed`, version `2b8cb499`) | RunPod RTX A5000, `tf215-cuda118` | Done, no error; hit finder 14 rallies; Jev 14 / 0 failed; 9.2 min claim → done incl. ~2 min start. **The pod-code PR can merge before the orchestrator PR** |
| `d9804af1` one-part session, part 4 | Console without the interface languages (`ac58c99`) | RunPod (stock image) | Done; 13 hit-finder clips; Jev 13 / 0 failed; the dead-time clip (Jev 0.35; 0.25 in Run A) out of the top 10 and the share page; 10 delivered; machine gone in < 5 min |
| `49a26f0c` one-part session, part 4 | Console release head `4fe28e0` (bilingual; content identical to `feat/jev-guard` `d54399d`) | **Google T4** n1-standard-8 spot (RunPod had nothing free) | Done; 12 hit-finder clips; Jev 12 / 0 failed; dead-time clip Jev 0.33, vetoed; 10 delivered; VM gone within ~5 min |

**First Google T4 timing (measured, one 10-min part, stage_timings):** VM start ~2.1 min; convert 0.9 min; ball model 2.8 min (RTX 4000 Ada 1.2); hit finder 2.5 min (1.5); badges 1.0 min; cut 0.6 min; work start → done **8.1 min** (RTX 4000 Ada ~5.7). Keeps one camera's 10-min cadence with ~2 min to spare; not a two-camera machine.

**Reading.**
- The new pod code runs on both images, so the merge order between the pod-code and orchestrator PRs is not critical.
- The Google fallback (T4 list, `17fd3ed`) works end to end on its first real use.
- Rallies differ by GPU type on the same part: 12 on the T4, 13 on the RTX 4000 Ada (the open GPU-dependence item).
- Jev's score for the same clip moved between runs (0.25, 0.35, 0.33): every time under 0.4 here, but a clip near the cut can land on either side.
- **Badge fix not exercised:** one part clears no badge bar under the old or new rule (replayed locally). It rests on its unit tests and the replay of Run A's five parts (Killer Shot no longer awarded to the vetoed clip).

## 2026-11-19 — The workstation as a GPU supplier: staging timings, and why the cloud wasn't enough

**Why.** Rented GPU supply failed this week (measured):
- RunPod had no card under the $0.50 cap: every one read availability `NONE` for over 2 hours (polled every 2 min).
- Google allows 1 GPU in all regions. Requests for 2 were denied on 11-17 (Cloud Quotas API `quotaPreferences`).
- The two staging T4 jobs that "stopped without reporting" (11-17, 11-19) were both a second concurrent job. In Google's audit log, zone a refused it with `QUOTA_EXCEEDED` at once; zone c accepted it, then failed it 2–3 min later. `gce.ts` took the accepted insert as created. No T4 has been preempted.

The operator's RTX 2000 Ada became a third supplier for the pilot phase: console `orchestrator-worker/src/workstation.ts` and `cloud_pipeline/workstation_agent.py`. The switch is per venue device, on `/ops`.

**Runs** (staging, pod code from `staging.json`; footage uploaded to the staging ingest bucket, so the workstation downloads it from R2 as in a pilot):

| Run | Footage | Claim → start | Setup | Claim → reel | Note |
|---|---|---|---|---|---|
| Google T4 (fallback, workstation offline) | 1-min clip | 67 s | 4 s | 154 s | the fallback works |
| Workstation #2 | 1-min clip | — | — | failed | `python3` was the system Python (no cv2); console reports took ~60 s each (IPv6, below) |
| Workstation #3 | 1-min clip | 29 s | 32 s | 125 s | after both fixes |
| **2 cameras at once** | PGC eda301d9 25 Sep 19:01, parts 2 and 3 (10 min each) | 34–36 s | 60 s | **12.3 min each** | both done; 3 s apart |
| Cache run 1 / 2 | 1-min clip | 156 s | 33 s / **1 s** | 257 / 215 s | the cache works; start slowed by the agent's own Python download (IPv6) |
| Cache run 3 (curl) | 1-min clip | 26 s | **1 s** | **85 s** | final agent |

**Two cameras, by stage** (part 3; part 2 within seconds):
- start 34 s, setup 60 s, download 26 s, convert 70 s
- ball model 3.6 min (18,000 frames at 93 fps)
- hit finder 3.1 min
- badges and cut 1.4 min
- upload and finish 62 s

GPU use averaged 50%, peaking at 100% (54 samples, 15 s apart); memory peaked at 3.6 GB.

**Host findings:**
- This workstation's IPv6 route hangs. Python waited about 90 s per IPv6 address before IPv4: 181 s for one console request. Fixed by giving each job a `gai.conf` that puts IPv4 first (1.0 s), and by fetching job code with curl.
- Cloudflare returns 403 to Python's default User-Agent, so the agent sends its own.

**Reading:**
- Processing alone took about 9.2 min per pair, matching the 11-18 local benchmark (9.5 min). The rest of the 12.3 min was overhead the benchmark left out.
- In a recording session a camera's job stays on the workstation, so start and setup are paid once. **Estimate, not measured:** later parts about 10.7 min each, about 40 s behind per part, so the last reel of a 2-hour session lands about 8 min late. Two cameras is the limit; a third goes to the cloud.
- The cache took setup from 33 s to 1 s. It helps each session's first part.
- **Not tested:** a live recording session (warm-up job, several parts on the workstation, the venue's own upload). A venue at about 3.5 Mbps needs about 5.5 min to upload a 145 MB part before its job can start.

## 2026-11-21 — Does a view box hurt the ball model? (operator's gate before any venue gets one)

**Correction (operator, same day): Result 1 is not admissible.** PDSC Court 3 is excluded from all experiments (memory `project_court3_excluded_for_now`: the far ball is not visible against the pale wall), and was used here by mistake because its 11-01 marks were the only hand-marked balls in the repo. Read Result 1 as a record of what was run, not as evidence. The conclusion below rests on Result 2 (brickwall) only, and the detection gate needs a re-run on admissible footage. A staging run on the same Court 3 part (jobs e7b569ad whole frame, fd5c0e24 1.3x box) is likewise not evidence of reel quality; it only shows the crop path runs end to end on a real pod (RunPod RTX 2000 Ada, no errors).

**Question.** A view box (docs/product/2026-11-21-view-box-design.md) crops each job's video at the convert step, so the ball model sees the box instead of the whole frame. The operator asked (2026-11-21) for the ball model on a boxed session to be compared on labels before any venue gets a box.

**Setup.** Production conditions throughout: `tracknet_k14_epoch19.pt` (torch), cut 0.5, the real `scripts/pod_infer.py`, a 30 fps CFR NVENC encode as the pod does, and for the boxed runs the crop and calibration from `src/view_box.py` (`video_crop`, `calib_for_box`), i.e. the step-2 code path. Boxes are `court_crop_box` with a wider margin and airspace, 16:9. Scripts: `scripts/view_box_marks_eval.py`, `scripts/view_box_brickwall_eval.py`.

**Result 1: PDSC Court 3, part 9 of the 03:12 session, the operator's 60 marked steps** (`pdsc_court3_20261101_ball_marks.jsonl`, set seq9: 34 visible balls, 12 against the wall and 22 against the court, 26 "can't see"). Found = a detection in the marked frame within 11 px (20 px gives the same counts).

| Condition | Zoom | Ball in % of frames | Wall-side | Court-side | Ghost steps (of 26) |
|---|---|---|---|---|---|
| Whole frame (production today) | 1.00x | 9.6% | 0 / 12 | 0 / 22 | 1 |
| View box, court + room behind the baselines + lob airspace | 1.30x | 10.2% | 0 / 12 | 3 / 22 | 1 |
| View box, the 11-01 court-crop rectangle | 1.59x | 10.3% | 0 / 12 | 6 / 22 | 0 |
| `--crop-to-court` (inference-only crop, off in production since 11-12), reference | 1.00x | 10.1% | 0 / 12 | 7 / 22 | 0 |

Coordinates were checked: where a run found the ball, it is 1-5 px from the mark. The whole-frame run had no detection at all in any of the 34 marked frames, so its 0 is a real miss, not a mapping error.

**Result 2: held-out brickwall-SEMI, 15 min, 38 hand-labelled rallies, IoU >= 0.5**, crossing-based candidates (`detect_candidates`, shipped gap 3 s, 6 crossings, occlusion bridge on; the hit finder needs the pose model and was not run).

| Condition | Zoom | Ball in % of frames | Crossings | Rallies found | Matched | Precision | Recall |
|---|---|---|---|---|---|---|---|
| Whole frame | 1.00x | 31.2% | 553 | 31 | 26 | 0.84 | 0.68 |
| View box | 1.14x | 33.2% | 589 | 29 | 25 | 0.86 | 0.66 |

Brickwall's court spans 143-1767 px of the 1920 px width, so no box tighter than about 1.18x keeps both sidelines; 1.14x was the realistic one. One rally fewer matched (25 vs 26) is within run-to-run noise on 38 labels.

**Conclusion (after the correction above).** On the one admissible venue, brickwall at 1.14x, a view box leaves rally precision and recall unchanged within one rally. That is a small zoom on a court that already fills the frame, so the operator's gate (decision 5) is **not yet cleared**: it needs a re-run on admissible footage from a camera that sits far enough back for a real box.

**Limits.** One rally window at one venue for the marks (34 balls); one held-out venue for rallies, at a small zoom; crossing-based candidates only, not the hit finder production uses first; the k14 production weights, not the fine-tuned e2 weights.

**Addendum (same day): no admissible labelled footage has room for a box.** Measured with each video's real resolution (a calibration without `calibration_resolution` is at the video's own size, as the pod treats it), the suggested box (`court_crop_box`, margin 0.08, airspace 0.9) is 1.00x on brickwall-SEMI, brickwall_30fps (1280x720), brickwall_mid_atlantic (1280x640), austin_rally2, pb_draft_cup and lifetime_fall_classic, and 1.04x on PGC Court B 09-26 (court 35-85% wide, but the lob airspace needs nearly the full height). A first brickwall_30fps run assumed a 1080p calibration for a 720p video and was discarded; re-run correctly, whole frame gives 43 rallies, 36 of 49 matched, precision 0.84, recall 0.73 (the documented 44-of-49 run, within one), and the box equals the frame. So the only real box test remains brickwall-SEMI at 1.14x, no change within one rally. The detection gate needs a labelled session from a camera that is actually too far back. Script: `scripts/view_box_brickwall30_eval.py`.

## 2026-11-15 — Faces-blurred archive copy of each part, on staging: stored, recorded, 2.4 min and 46 MB per part

**What.** After a part is reported done, the pod writes a 720p silent copy with every face blurred (src/session_archive.py: the hit finder's head boxes, whole frame and far close-up, widened for hair, plus YuNet faces) and nothing else (operator: faces, not zones), uploads it to the reels bucket under `archive/<venue>/<job>/part.mp4`, and the console records a `session_archives` row (30-day delete date). All frames or nothing; the unblurred upload is deleted as before. Staging only (`ARCHIVE_REDACTED=on` on the staging branch site).

**Runs** (PGC eda301d9, 19:01 recording, part 4, one-part sessions on staging):

| Job | Card | Archive time after done | Size | Outcome |
|---|---|---|---|---|
| 78a1c29b | Google T4 | none | none | Machine removed mid-archive by the orchestrator's 90 s idle cleanup. Fixed: the job's `archiving_until` keeps the machine (console) |
| ca260504 | RTX 2000 Ada | 4.8 min | 122 MB (NVENC -cq 26, 1.6 Mbit/s) | Stored. A far main-court player's face visible in 2 of 4 frames checked; YuNet was 79% of the time (local profile) |
| 465157c3 | RTX 2000 Ada | **2.4 min** | **46 MB** (0.6 Mbit/s cap) | Stored, row written, raw deleted, machine removed ~35 s after. Far player blurred at the same two moments (far close-up poses added; faces scanned every 6th frame) |

Locally (i7-7820X, 6 workers, libx264): 147 s per part with faces every 3rd frame, 98 s every 6th.

**Gaps (checked by eye on 4 frames per run, not audited).** People on the neighbouring court and seated spectators are mostly not blurred: too small for YuNet and not posed. That is the faces-only choice; zones would cover them. A large over-blur box sometimes covers part of the net. A part whose session's next part is already waiting keeps no copy (console answers 409), so delivery never waits.

## 2026-11-23 — Clip ending length: the +3 s end padding is too long (PGC owner's report, blind test, two sessions)

**Why.** The PGC owner said clips run on too long after the point. A clip ends at the hit finder's rally end (last accepted hit + 1.5 s, `src/hit_finder.py`, fixed in the 11-09 pre-registration, never varied) plus `PAD_SEC = 3.0` (`src/render.py`, 2026-08-12 `1b5859e`, picked for watchability, never tested). Neither number was tuned for viewing.

**Setup.** PGC Court A, 2026-11-22 22:00 session (share `cfcc8c50`), its 10 delivered top clips, the 9:16 copies players watch. Each was trimmed at the end only (no re-detection; every clip already ends rally end + 3 s): A = as delivered, B = last hit + 3 s, C = last hit + 1.5 s (end padding off). The start was untouched. Labels 1-3 were shuffled per clip (seed 20261123, key kept off the page). The operator watched the three side by side on a phone page and picked the ending that felt right, and could mark any version as cut off.

**Measured on the way.** The delivered 9:16 copies end **4.8-5.4 s** after the last hit, not 4.5: the venue PC cuts them to whole seconds (`part_start_sec`/`part_end_sec`), adding up to 1 s.

**Result.**

| Ending after last hit | Picked |
|---|---|
| A, as delivered (4.8-5.4 s) | 0 / 10 |
| B, 3 s | 3 / 10 |
| C, 1.5 s (end padding off) | 7 / 10 (5 / 8 without the two glued clips) |

No version was marked cut off. Clips 07 and 10 (both part 7) each joined two points into one clip (the open glued-rallies issue); the ending pick there is still C.

**Repeat, same day: 23:00 session** (share `ef3e8b26`, its 10 top clips, new shuffle seed 20261124, the page also asked "two points glued"). Delivered endings 4.5-5.4 s after the last hit. Picks: A 0/10, B 1/10, **C 9/10**; nothing marked cut off; clip 05 glued two points.

| Ending after last hit | 22:00 | 23:00 | Both |
|---|---|---|---|
| A, as delivered | 0/10 | 0/10 | **0/20** |
| B, 3 s | 3/10 | 1/10 | 4/20 |
| C, 1.5 s | 7/10 | 9/10 | **16/20** (13/17 without the 3 glued clips) |

**Glued rallies, measured on the way:** 3 of the 20 delivered top clips (15%) joined two points.

**Conclusion.** Today's ending was never preferred in 20 clips over two sessions; 1.5 s after the last hit won 16/20 and nothing felt cut off. Recommend: end padding 0 (start padding unchanged), and cut the 9:16 copy to the exact clip end instead of rounding up to the next second.

**Limits.** Two sessions on one court, 20 clips, one viewer (the operator, relaying the owner's view). The 2026-10 review found a 1 s tail "cut off" on 7 of 70 tournament clips; 1.5 s was not flagged here. The ending relies on the hit finder's last accepted hit; a missed final hit would end C early.

## 2026-11-25 — Nightly archive on staging: first end-to-end run (CPU machine)

Two PGC parts (2026-09-25T08-40 session-002/003, 10 min each, 1080p proxy) replayed on staging, stashed by the reel pods, then copied by one `archive` job on a Google e2-highcpu-8 spot machine (no GPU), dispatch called by hand (staging has no dispatcher).

- Runs 1 and 2 (02:39, 03:22 Taipei): 0 of 2 copies. Cause, from the job result added in 730909e: `UnicodeDecodeError` on calib.json. R2 sends small JSON with `Content-Encoding: gzip`, and the download copied `r.raw` (still compressed). Reproduced against the staging bucket; fixed in 0a483ba (`iter_content`).
- Run 3 (03:40): **2 of 2 kept**, 29.8 MB and 28.3 MB, 1280x720, 18,000 frames each. Job claimed 19:40:28 UTC, done 19:51:01: about 2 min boot, then about 4 min per part. Same part on the workstation (i7-7820X, 8 workers, libx264): 117 s, 28.2 MB.
- After the run: 0 stash files and 0 `archive_inputs` rows left; `session_archives` rows hold venue, month (2026-11-01) and the random key only.
- Visual check, 4 frames + 2 crops: everything off the main court blurred; every head blurred, including a person crouched at the baseline. Not a full blur audit (todo B13).

## 2026-11-25 — Archive review fixes on staging: background stash upload, retry, 3 night jobs per venue

**What.** A code review of the whole archive found: (1) the stash upload blocked the pod's next part (PGC runs on the office workstation; a 150 MB upload measured 33 s at 36.6 Mbps today, the office has also measured ~3.5 Mbps, i.e. ~6 min against parts every 5 min), and a pod neither working nor waiting is removed after 90 s; (2) a night job failing before taking any part was re-queued every minute until 06:00; (3) one failed `next` request ended the night's job; (4) a stale stop reason. Fixed in pic-vision `fix/archive-review` (fc0af5b) and console `fix/archive-night-job-cap` (3f8510f).

**Staging run.** Two PGC parts (2026-09-25T08-40 session-002/003) replayed; both stashed, part 2's stash landed **97 s** after its job reported done (the pod waited for a next part meanwhile, so it was not idle-removed). Night job (venue clock set to America/Chicago, 02:16 there): **2/2 copies kept**, 0 inputs or stash files left. Cap: with 3 archive jobs already that night and a placeholder stash waiting, two dispatches queued **0** jobs.

**Tests.** pytest 474 passed; console `npm test` 467 passed (with pic-vision's `cloud_pipeline` linked in for the pod-env test).

## 2026-11-25 — Delivery speed: GPU busy per stage, and dropping each part's full reel and quick hits

**GPU usage (workstation RTX 2000 Ada, 70 production jobs on 2026-11-24, nvidia-smi every 5 s against each job's stage times):** ball model p50 **93%** busy (p10 89%), **69 W of the 70 W limit**; hit finder p50 81% (p10 35%), 63 W. Running the two at the same time would mostly slow both: not pursued.

**Dropping the per-part full reel and quick hits** (pic-vision `perf/drop-part-reels` e30e572; they're no longer shown since reel #47). Same PGC part (2026-09-25T08-40 session-002) on staging: before, RunPod RTX 4000 Ada, the final cut stage 30.0 s and the upload stage 18.7 s; after, AWS T4 (a slower machine), **17.2 s and 4.3 s**, so ~27 s saved per 10-min part. No full/burst reels were made; every rally found became a clip.

**Side finding:** the hit finder found **18** rallies on the RTX 4000 and **14** on the T4 from the same footage (net-crossing rallies 10 on both; swing candidates 1205 vs 1220). Its output depends on the GPU type. Not caused by this change; worth checking before any comparison across machines.

**Also changed:** a kept machine asks for the session's next part every 5 s instead of 15 s (2a3a291), ~5 s less waiting per part on average (reasoning, not measured).

## 2026-11-30 — Desktop 720p upload copy: bitrate cap

**Why.** v1.15.0 (`3542f9d`) makes a local 720p copy of each segment from single-stream 4K cameras for upload. Each segment's upload now waits for its conversion, so the copy only pays off if it is much smaller than the original.

**Setup.** The app's exact ffmpeg settings (`libx264 -preset superfast -crf 23`, `scale=-2:720:flags=fast_bilinear`) on 60 s samples of three PGC Court A parts (2880x1620 H.264; no true 3840x2160 footage on disk). Then the same settings with `-maxrate 2500k -bufsize 5000k`. Ball model check: k14 via `scripts/pod_infer.py` on 120 s of 11-22 03:01 part 1, both copies, same calib; crossings from `detect_candidates`, rallies from `cluster_crossings(gap_sec=3.0, min_crossings=6)`.

**Results.**

| Part | Original | 720p uncapped | 720p capped |
|---|---|---|---|
| 11-23 03:01 p0 | 5.3 Mbps | 6.1 Mbps | 2.55 Mbps |
| 11-22 03:01 p1 | 7.3 Mbps | 5.3 Mbps | 2.55 Mbps |
| 11-22 06:01 p1 | 5.0 Mbps | 6.7 Mbps | 2.55 Mbps |

Conversion time, 2 threads on the 16-core workstation: 8.8-10.2 s per 60 s, the same capped or not. Ball seen in 1,493 (uncapped) vs 1,494 (capped) of 3,600 frames, 1,428 at the same spot (≤ 20 px). Net crossings 50 vs 44 (43 matched within 0.3 s; 4 of the 6 lost come in close back-and-forth pairs). Rallies identical: (19.8-23.4), (56.7-62.3) in both.

**Conclusion.** Uncapped, the copy is as large as the original, so it saved no upload time and added the conversion delay. Capped at 2.5 Mbps (a camera sub-stream's rate) it is about 2-3x smaller with the same rallies on this sample. Caveats: one 2-minute sample with only 2 rallies; not measured on true 4K footage or on a venue PC's CPU.

## 2026-11-26 — Permissive pose model, stage 1: RTMO-m (Apache-2.0) vs production YOLOv8n-pose (AGPL-3.0)

**Why.** Ultralytics' YOLOv8 weights are AGPL-3.0 and Ultralytics lists serving them through a SaaS as needing its Enterprise License (price quote-only). Can a permissively licensed model replace YOLOv8n-pose in the hit finder, badges, framing and the archive blur? Branch `exp/permissive-pose`.

**Setup.** RTMO-m body7 640x640, official OpenMMLab ONNX (onnxruntime-gpu 1.32, fp32, separate venv so the workstation's production `.venv` is untouched), wrapped as `src/pose_rtmo.RtmoModel` with `src/pose.PoseModel`'s interface. Reference: the exact production TorchScript (`staging-yolov8n-pose-736x1280-torch21-20261030`, fp16, 736x1280). Same 1,800 frames: PGC 2026-09-25T08-40 session-002, first 2 min, every 2nd frame (the hit finder's stride), 1920x1080. `scripts/pose_compare.py` dumps each, `scripts/pose_compare_report.py` matches people per frame by box IoU >= 0.5. **Agreement with production, not accuracy.**

**Result (whole-frame pass only).**
| | RTMO-m 640 vs YOLOv8n-pose 736x1280 |
|---|---|
| near players (box >= 200 px) | 98% found (5489/5594) |
| mid (80-200 px) | **33%** (37% at IoU 0.3) |
| far (< 80 px) | **3%** (4% at IoU 0.3) |
| keypoint gap on matched people | median 1.9% of the box diagonal, wrists 1.9% |
| model time | 12.5 ms/frame vs 5.4 ms/frame (2.3x slower; fp32 ONNX, unoptimised) |

**Read.** Where RTMO sees a player, its joints match YOLO's closely. It misses most mid and far players because this export is fixed at 640x640 (rejects 736x1280), half YOLO's input width. Not yet a replacement. Not tested yet: RTMO on the hit finder's far close-up crop (the production second pass that enlarges the far court), tiling the frame, fp16/TensorRT, and stage 2 (hit finder rallies and badges end to end against labels). Training-data licence of "body7" (seven datasets) still to check alongside the weights' Apache-2.0.

**Stage 1b (same day): the far close-up, and a top-down pair.** Added production's second pass (the hit finder's far close-up, `src/hit_finder.far_crop_box`, box (468, 15, 1286, 476) on this camera) and **YOLOX-m (Megvii release, Apache-2.0, COCO) + RTMPose-m (OpenMMLab ONNX, Apache-2.0, body7)**, top-down (`src/pose_topdown.TopDownModel`). Same 1,800 frames; agreement with production YOLOv8n-pose.

| | RTMO-m | YOLOX-m + RTMPose-m |
|---|---|---|
| whole frame: near / mid / far | 98% / 33% / 3% | **97% / 96%** / 45% |
| far close-up: mid / far | 79% / 48% | **98% / 88%** |
| extra people per frame (close-up) | 2.25 | **0.05** |
| joint gap (median, % of box diagonal) | 1.5-1.9 | 1.5-2.1 (wrists 1.7-2.1) |
| model time per frame | 12.5 ms | 42.3 ms whole, 24.3 ms close-up (YOLO 5.3 / 5.3) |

**Read.** The top-down pair reproduces production's two passes closely; RTMO is out. It is 6-8x slower as written (one person at a time, fp32, CPU crops): next, batch a frame's people and fp16, then stage 2 (hit finder rallies and badges end to end against labels). Whole-frame extras (2.43 per frame) likely off-court people the hit finder drops; stage 2 will show.

**Stage 1c (speed, same frames, workstation RTX 2000 Ada).** Model-only, TensorRT fp16 (onnxruntime 1.32 TensorRT EP, TensorRT 10.16, Python 3.12 env): YOLOX-m 4.9 ms (CUDA fp32 12.8), YOLOX-s 3.0, YOLOX-tiny 1.4, RTMPose-m for 7 people 2.7 (6.9). End to end through `TopDownModel` (detector input prepared outside the timer, as YOLO's is; a frame's people in one pose call): **YOLOX-m + RTMPose 22.9 ms whole frame, 9.3 ms far close-up** vs YOLO 5.4 / 5.3; agreement unchanged (97/96/45%, close-up 98/88%). YOLOX-s: 24.0 / 11.0 ms but mid 88%, far 6% on the whole frame: not worth it. Profile: the two models ~8.6 ms; the rest is Python glue (float conversion ~2 ms, crops ~1 ms, copies, decode). Closing that needs GPU-side crops and direct TensorRT binding. Engines take ~2.5 min to build per model per GPU type (cached). Next: RF-DETR Keypoint (single model, Apache-2.0 per repo LICENSE and Roboflow's launch post; "preview").

**Stage 1d: RF-DETR Keypoint, and on-court agreement.** RF-DETR Keypoint preview (`rf-detr-keypoint-preview-xlarge.pth`, ships in the base Apache-2.0 `rfdetr` 1.12.1 package; restricted sizes live in `rfdetr-plus`; repo LICENSE Apache-2.0; no ultralytics dependency), 576x576, untuned predict: whole frame near/mid/far 96/29/15%, close-up mid/far 99/89%, 33 ms/frame. New `scripts/pose_compare_court.py` scores only the people `hit_finder.people_per_frame` keeps (near half from the whole frame, far half from the close-up, feet inside COURT_X/COURT_Y):

| candidate | near half found | far half found | extras near / far per frame |
|---|---|---|---|
| RTMO-m | 84.7% | 71.7% | 2.10 / 1.72 |
| **YOLOX-m + RTMPose-m (TRT)** | **90.0%** | **97.9%** | **0.24 / 0.02** |
| YOLOX-s + RTMPose-m (TRT) | 84.1% | 97.1% | 0.06 / 0.01 |
| RF-DETR Keypoint | 86.4% | 98.8% | 1.37 / 0.65 |

(YOLO keeps 3.15 near, 1.74 far per frame.) YOLOX-m + RTMPose leads, with almost no extras; RF-DETR adds people (risk of false swings). The ~10% near-half disagreement is unexplained: YOLO is not ground truth. Next: look at disagreement frames, then stage 2.

**Near-half disagreements, looked at (16 frames, contact sheet).** Most are not people: a black ball bag by the near baseline is called a person by **both** models, on and off frame to frame (YOLO-only in 5 of 8 sampled, candidate-only in 6 of 8). The rest are box-shape differences on real people (crouching at the bag, overlapping players), not misses. No clear real player found only by YOLO. Side finding: production YOLO counts that ball bag as an on-court person in many frames; whether it ever makes a false swing is worth a separate check.

**Wrists during swings (same frames, on-court people only, YOLOX-m + RTMPose vs YOLO).** Wrist speed from YOLO's own track; "swings" = top 10% wrist speed, "calm" = slower half.

| | near half (~279 px tall) | far half, close-up (~102 px tall) |
|---|---|---|
| wrist gap, calm (p50 / p90) | 6.0 / 29.2 px | 1.7 / 3.9 px |
| wrist gap, swings (p50 / p90) | **11.4 / 69.3 px** | **2.9 / 13.6 px** |
| candidate wrist confidence >= 0.5, calm -> swings | 76% -> 70% | 96% -> 80% |

**Read.** The models agree on people but disagree about twice as much on wrists exactly during fast motion (p90 near ~25% of body height). Which is right is unknown (blur). The hit finder (`hit_finder_v0`) and badge bars were trained/tuned on YOLO poses, so a pose swap may need the hit finder retrained, not a drop-in. Stage 2a should measure swings found (near and far) first, then rallies and badges.

**Stage 2a: the production hit finder on both pose models (4 PGC parts, 40 min, 2026-09-25 08:40 #2, 10:01 #3, 11:01 #3, 12:01 #3).** Same ball predictions (k14, `scripts/pod_infer.py`), crossings and `hit_finder_v0`; only the poses differ (`scripts/pose_dump_passes.py` = production's two passes; `scripts/hit_compare.py` = `rallies_from_poses`' own steps). Hits matched by side and +-0.3 s, rallies by IoU >= 0.5.

| | YOLOv8n-pose | YOLOX-m + RTMPose-m | both |
|---|---|---|---|
| swing candidates | 4,251 | 2,882 | |
| accepted hits | 1,210 | 781 | |
| hits near / far | 705 / 505 (58/42%) | 478 / 303 (61/39%) | 332 / 220 (47% / 44% of YOLO's) |
| rallies | **75** | **49** | **37** |
| pose time per 10-min part | 93 s | 200-326 s | |

Per part rallies YOLO -> new (agreed): 18 -> 10 (8), 17 -> 8 (8), 14 -> 9 (3), 26 -> 22 (18).

**Read.** Not a drop-in: with the hit finder as trained, the candidate yields ~35% fewer rallies and half of YOLO's rallies differ, at 2-3.5x the pose time. Most likely the trained swing model fits YOLO's wrist habits (wrist gaps double during swings, above); which rallies are real is not settled (no PGC labels yet). Both models lean ~60/40 to near-court hits, though real rally shots alternate sides: points to false near hits (warm-up, the ball bag) or missed far ones, a hit-finder issue either way and a cheap label-free health check. **Recommendation:** keep YOLO for now (lawyer + Ultralytics quote); move only as part of the hit finder retrain on PGC rec labels, retrained on the new model's poses, switching once it matches YOLO on labelled rallies, after GPU-side speed work.

**Stage 3: the hit finder retrained on the free model's poses, scored against labels (2026-11-26).** Same recipe as `hit_finder_v0` (`scripts/hit_detector.py`, feat/ball-recall-eval 2abdf2d, run from that commit's worktree unchanged): trained on brickwall_30fps + brickwall-SEMI with the v5 hit labels, tested on the 9 labelled PGC parts (`eval/labels/pgc_*`, 89 rallies: 24 graded highlight-worthy (quality 1), 65 ordinary), same k14 ball predictions. Only the poses differ: YOLOv8n-pose (the original cached poses) vs YOLOX-m + RTMPose-m (TensorRT, every frame, both passes; `scripts/stage3_pose_all.py`). Scoring `scripts/stage3_quality_split.py`: rallies by IoU 0.5, split by quality; top 10 per game (game = recording session, 7 games) ranked by production's `score_segments`, before Jev and the warm-up veto (can't run offline). The dev pick reproduced v0's setting for YOLO (cut 0.7, gap 3 s; practice F 0.895); for the free model it picked cut 0.6, gap 4 s (practice F ~0.86).

| PGC test (9 parts, labels) | YOLO, 0.7/3 | free, 0.7/3 | free, own 0.6/4 |
|---|---|---|---|
| **highlight-worthy reaching a top 10** | **15/24** | 13/24 | 13/24 |
| top-10 clips not a rally | 21/66 | 22/63 | 24/64 |
| highlight-worthy found | 21/24 | 18/24 | 18/24 |
| ordinary found | 46/65 | 44/65 | 46/65 |
| all found | 67/89 | 62/89 | 64/89 |
| flags real | 49.6% | 52.5% | 47.8% |

**Read.** Retrained, the free model is close but not equal on what players see: 2 fewer highlight-worthy rallies in the top 10, 3 fewer found (n = 24, so near noise, not proven equal). Tuning its own settings doesn't close it. Also from the baseline itself: about a third of the pre-veto top 10 are not rallies, and 6 of the 21 highlight-worthy rallies YOLO finds are ranked below the top 10 (a ranking issue, independent of poses). A generous on-court filter before the pose step (`src/pose_topdown.on_court`, feet within 30 ft of the court) cut brickwall's far close-up from 13.4 to 5.6 people per frame and 27 -> 15 ms with no on-court person lost; little gain at PGC.

**Stage 3b: why the free model missed highlight rallies, and the fix.** The 3 highlight-worthy rallies only YOLO's arm found: one found 6 s late (IoU just under 0.5), one with hits but not chained, one with few swings (candidates 20 -> 11, near hits 9 -> 2). On frames both models place the same players and near-identical skeletons; wrist confidence passes the swing detector's CONF 0.3 (95% vs 100%). The cause is wrist **speed**: the free model reads fast wrists ~30% slower (missed rally p90 0.047 vs 0.067 body heights/frame), and the swing-pick threshold S = 0.06 (`eval_arm_swing_hits`, hand-set on YOLO poses, applied before the trained model) cuts its swings. **Calibrated on the practice videos only** (brickwall, 247k wrist-speed samples each): YOLO 8.37% of samples >= 0.06, free 4.90%; the same share for the free model is S = **0.048**. Dev pick with S 0.048: cut 0.7, gap 4 s (practice F 0.854). PGC test run once (`scripts/stage3_with_swing_s.py 0.048 scripts/stage3_quality_split.py ... 0.7,4.0`):

| PGC test (9 parts, labels) | YOLO, S 0.06, 0.7/3 | free, S 0.048, 0.7/4 |
|---|---|---|
| **highlight-worthy reaching a top 10** | 15/24 | **15/24** |
| top-10 clips not a rally | 21/66 | 20/67 |
| highlight-worthy found | 21/24 | 20/24 |
| ordinary found | 46/65 | 52/65 |
| all found | 67/89 | 72/89 |
| flags real | 49.6% | 58.1% |

**Read.** With its swing threshold calibrated (on training footage) and the hit finder retrained (v0's recipe), YOLOX-m + RTMPose-m (Apache-2.0) matches YOLOv8n-pose on what players see and does better on the guards, n = 24 highlight-worthy, one run. Not yet checked: badges (bars set on YOLO poses; swing speeds feed them). Still needed before production: badge calibration, GPU-side speed work, porting into pod_driver/hit_finder, staging A/B.

**Stage 4: deployable form and speed (2026-11-26).** Goal: run the free pair on the pod as it is (PyTorch 2.1 image, no new installs), as fast as YOLOv8n-pose. Env: separate `venv-torch21` (Python 3.10, torch 2.1.0, torchvision 0.16; CUDA 12.1 build vs the pod's 11.8), workstation RTX 2000 Ada = the RunPod card. Not in the production `.venv`.
- **Files.** `scripts/export_topdown_torchscript.py` writes TorchScript like the production YOLO file: YOLOX-m/-s from Megvii's own PyTorch code + `yolox_{m,s}.pth` (Apache-2.0); RTMPose-m from the official ONNX via onnx2torch (Apache-2.0), shapes folded by onnxsim at batch 16, one-sided Clip -> Max, constant reshapes. Export-time tools only; loading needs torch alone. RTMPose's trace takes exactly 16 people per call (last call padded).
- **Same output as the official models** (`scripts/check_topdown_torchscript.py`, 60 PGC frames, fp16): every ONNX person found; on-court people identical (98/98); joints median 0.2% body height. Extra people (543 vs 452) are all off court and appear at fp32 too: the .pth weights differ slightly from Megvii's ONNX export.
- **GPU glue** (`src/pose_topdown_torch.TorchTopDownModel`, PoseModel interface): letterbox, decode, NMS, roi_align cut-outs, SimCC on the GPU. Same people as the CPU glue (577/577, 173/173).
- **Speed, production's call** (`scripts/bench_pose_passes.py`: `pose_video_passes`, whole + far close-up, 1,800 posed frames, PGC 09-25 session-002, two alternating rounds, ms per posed frame): YOLOv8n **10.2-10.3**; free pair, CPU-ish first version 21.9-22.3; + detector at 640x384 instead of a 640 square (99.6-99.8% of on-court people kept), channels-last, pinned upload: **13.7-13.9**; + YOLOX-s for the far close-up only: **13.4**. Decode alone 4.4 ms, so neither is decode-bound.
- **Tried, little or no gain:** CUDA graphs (~5%, networks are compute-bound; works only after the shape fixes), freeze + optimize_for_inference (~4% RTMPose, 0 YOLOX), court filter (PGC: everyone within 30 ft). **Rejected:** YOLOX-s for the whole frame (88% of near players); fp16 cut-outs (5% of joints moved half a body height); dropping far-side people from the whole-frame pass (badges, Jev and the archive blur read them).
- **Joint stability of the 640x384 detector input vs square** (128 frames): joints with confidence >= 0.3 p99 0.019 body heights, wrists >= 0.3 jump > 0.1 in 0.06%; the large moves are confidence < 0.3 joints, which the swing detector skips.
- **Stage by stage** (one batch, serial, mix): RTMPose 3.6, YOLOX-m whole 2.5, YOLOX-s far 1.2, cut-outs 0.7, frame stack 1.1 ms; the rest is per-call glue and the loop's per-person records.

**Read.** Deployable with no pod changes, at ~1.3x YOLO's pose time (+3.2 ms per posed frame: ~+14 s per 5-min part on this card). The stage-3 quality result used ONNX poses at a 640 square; the hit finder must be retrained on poses from this exact path before any staging run.

**Stage 5: both passes in one GPU round, RTMPose-s, and quality on the deployable path (2026-11-29).**
- **Paired passes** (`pose_topdown_torch.infer_passes` / `Passes`: both detectors launched before either is read, one pose call for both passes' people, one copy back). Output identical to separate passes (900 frames, 10,422 people, max diff 0.000 px). Speed 14.4 -> 14.1 ms per posed frame: the step is GPU compute, not waiting.
- **RTMPose-s** (official OpenMMLab ONNX, body7, Apache-2.0; same pre/post-processing as m). Its first fp16 export put every joint at one point with confidence 0: ScaleNorm's sum(v*v) overflows fp16. `export_topdown_torchscript.py --fp32-norm` runs just the two ScaleNorms in fp32 (the cast needs copy=True, or the fp32 trace records later uses of v as the cast). After the fix: fp16 vs ONNX argmax agree 88.6% (random input); on PGC, joint confidence median 0.70 (m 0.69), wrists within a median 1.1% body height of m's. 2.9 vs 6.1 ms per 16 people.
- **Speed, production's call, GPU free** (`bench_pose_passes.py --paired`, 1,800 posed frames, three alternating rounds): YOLOv8n 10.2/10.3/10.3; YOLOX-m + RTMPose-m 12.9/13.1/13.1; **YOLOX-m + RTMPose-s 10.5/10.5/10.6** ms per frame.
- **Quality, same recipe as 3b, on poses from this exact path** (`scripts/stage5_pose_all.py`: TorchScript, GPU glue, paired passes, court filter; swing threshold from `scripts/stage5_calibrate_swing.py` on practice videos only; cut/gap picked on the practice set; PGC tested once):

| PGC test (9 parts, 24 highlight-worthy / 65 ordinary) | YOLOv8n (S 0.06, 0.7/3) | RTMPose-m (S 0.0484, 0.6/4) | **RTMPose-s (S 0.0506, 0.6/3)** |
|---|---|---|---|
| highlight-worthy reaching a top 10 | 15/24 | 15/24 | **17/24** |
| top-10 clips not a rally | 21/66 | 27/70 | 25/70 |
| highlight-worthy found | 21/24 | 19/24 | 22/24 |
| all found | 67/89 | 72/89 | 73/89 |
| flags real | 49.6% | 45.0% | 50.0% |

**Read.** YOLOX-m + RTMPose-s (all Apache-2.0) is the candidate: YOLO's speed, and on what players see at least as good (17 vs 15 of 24; one run, a 2-rally difference is within noise). It lets slightly more non-rallies into the top 10 (36% vs 32% of clips). Before production: badge calibration on these poses, porting into pod_driver/hit_finder (new files, retrained hit finder, S 0.0506, cut 0.6 gap 3), staging A/B.

**Stage 6: badges, head blur, and the pod path (2026-11-29, branch feat/free-pose-model).** Research scripts for stages 1-5 stay on `exp/permissive-pose`.
- **Badges** (`scripts/stage6_badges.py` on exp/permissive-pose; origin/main's `src/badges.py` unchanged): every labelled rally of brickwall, brickwall-SEMI and the 9 PGC parts (9 sessions, 170 rallies), same rallies for both pose models. Awarded: YOLO 9, free 9 (frozen ZONE_P90) or 11 (ZONE_P90 re-measured on free poses). Same rally as YOLO for 1-2 of 9; for scale, YOLO itself with a re-measured table keeps 7 of 9. On highlight-worthy rallies: YOLO 1/9, free 4/9 (base rate 37/170). Kept the badge code unchanged; judge badged clips by eye on staging.
- **Head blur** (archive + Jev sheets, `jev_sheet.head_boxes`): 6,734 on-court people matched across models on 4 PGC parts; head boxes from face joints YOLO 99%, free 100%; the free box covers a median 94% of YOLO's, >= 80% for 92.8%, < 50% for 1.1% (74). Viewed 16 of the 74: none uncovers a face; standing players get a tighter box on the same face, people cut off by the frame edge get a box on their head where YOLO's sat on the floor.
- **Hit finder v1** (`src/hit_finder_v1.json`) from the new `scripts/export_hit_finder.py`, which first rebuilt v0 from YOLO poses identically (same 100 trees, 4,422 rows). v1: 4,448 rows, 2,633 positives, trees match sklearn to 4.4e-16; carries `pose` and `swing_speed` (0.0506), cut 0.6, gap 3.
- **Pod path end to end** (`hit_finder.find_rallies`, stride 2, torch 2.1, PGC 09-25 10:01 part 2, 6 labelled): YOLO + v0 12 flagged, 4 real, found 4/6 (highlight-worthy 1/2), pose 92 s; free + v1 14 flagged, 5 real, found 5/6 (2/2), pose 84 s. One part.

**Stage 7: staging A/B, free vs YOLO, full pipeline (2026-11-29).** PGC 11-22 10:01Z (18:01 local), 12 five-minute parts, main-stream file, staging camera `pgc-courtA-warmup-test`, replayed twice through the staging console and pods: free (c602ce2, session f0000000-1122-4000-8000-000000000001) and YOLO (exp/staging-yolo-baseline 2d9565c, session ...0002). Both 12/12 parts done, no errors.
- Rallies flagged: free 150, YOLO 124. Badges 0 and 0. Pose time per part median free 59 s, YOLO 47 s; per part total median 670 vs 580 s (each part on a different cloud card, so noisy).
- Operator's verdict by eye on the two top 10s: warm-ups free 6/10 (positions 1, 2, 6, 7, 9, 10), YOLO 5/10 (1, 2, 3, 5, 8). The one-clip gap is the 18:08 moment (417 s), cut almost identically in both, called warm-up on the free page and not on the YOLO page. **Read: a tie on quality; both top 10s are ruined by warm-ups the same way.** Labels: `freepose-staging/warmup_labels_1122_1001.jsonl` (scratch).

## 2026-11-29 — Why the two-ball rule missed the 11-22 warm-ups, and a swing-side test (negative)

**Two-ball rule (v2: >= 20 s and >= 2.4 side-jumps/s) fired on 0 of 274 clips** of the stage-7 A/B. Reran k14 on part 1 locally: rates match the pod's within noise (free #1 146 s: pod 1.70, 4K rerun 1.51, 720p crop like the sub-stream 1.38), so neither the calibration/view box nor the 4K replay input explains it. The ball is seen in 46-62% of frames of these warm-ups. On the 20 labelled top-10 clips, warm-ups score 0.91-2.47 and real points 0.30-1.05; on 11-24 real points reached 2.35. **Read:** the single-ball model mostly sticks to one ball, so the side-jump count is a weak, overlapping proxy; no fixed cut works across evenings.

**Swing-side test (operator's option 1).** Idea: one ball forces the hitting side to alternate; two pairs dinking give same-side swings within a second. Pod-equivalent run (view-box crop, 1080p proxy, k14, YOLOX-m + RTMPose-s, hit finder v1) on parts 1, 2, 3, 7, 8, 9, 11; per clip, accepted hits, side alternation of consecutive hits, same-side pairs 0.3-1.0 s apart. Script `freepose-staging/swing/` (scratch).

| | warm-ups (10) | real points (8) |
|---|---|---|
| accepted hits per s | 1.41-2.09 | 0.91-1.69 |
| consecutive hits switching side | 0.43-0.61 | 0.47-0.61 |
| same-side pairs per min | 41-123 | 8-78 |

Stricter filters (p >= 0.9, ball crosses the net after) leave alternation at 0.35-0.67 for both. **Negative:** the hit finder finds about 1.5 swings/s in real points, more than the real hit rate (inference, not counted by eye), so its single swings are too noisy for a side pattern; it works as rally activity, not as a hit list. Two-ball separation from video needs a detector that sees both balls (ball model retrained with every ball labelled) or a clip classifier trained on warm-up labels.

**Jev counting balls (same day, pre-registered in `freepose-staging/jev2ball/ask_jev.py` before any call): PASS, worth a fresh test.** Same 20 clips; 12 evenly spaced frames each; full-resolution kitchen-area crop of the 2880x1620 main stream (court x -3..23 ft, y ~8..36 ft plus ball height) scaled to 1568 wide, redacted like Jev sheets; jev-1.14.0, one Choice per frame: none / one / two or more pickleballs on the main court. Bar: one threshold on "share of frames answered two or more" flags >= 8/10 warm-ups and <= 1/8 real.
- Real points: 0 of 96 frames answered "two or more" (0/8 clips). Warm-ups: 13 of 120 frames; 8/10 clips have at least one (8-25% of frames); 2 short ones (17-18 s) have none. The disputed 18:08 clip: 25% and 8% (reads as a warm-up).
- Threshold "any frame of 12": warm-ups 8/10, real 0/8. 240 calls, median 0.26 s each. Answers overall: none 93, one 130, two+ 17.
- Three "two or more" frames checked by eye: two balls really visible in each (one may be lying on the court, not in play).
**Caveats.** 20 clips, threshold read off them; one evening, one court. It used the 4K main stream: production pods for PGC see the 720p sub-stream, where the ball would be ~3-4 px in this crop, so the fresh test must also try the sub-stream resolution. A ball lying on the court during a real point would also read "two".

**Jev two-ball count, fresh test (same day; pre-registered in `freepose-staging/jev2ball/fresh/PREREGISTERED.md` before frames or calls): FAIL, narrowly.** Operator labels from dinkcheck/dinkcheck2 (11-16..24): 17 warm-ups, 28 real points. Method and rule frozen from the 11-22 run (any of 12 frames "two or more" = warm-up). 996 calls, 0 errors.

| | warm-ups flagged | real flagged | bar |
|---|---|---|---|
| MAIN (own resolution, 2504 wide) | 9/17 | 2/21 | >= 9 and <= 1: FAIL |
| SUB (downscaled to the 1112x626 sub-stream box, + 7 native) | 10/17 | 3/28 | >= 9 and <= 1: FAIL |

- The sub-stream did no worse than the main stream, so the pod's 720p input is not the obstacle.
- Real-point false "two" frames, checked by eye (3 frames): a dead ball lying by the net, a ball in a server's hand, balls off court at the sides. Jev counts every ball in view, not balls in play.
- Warm-ups: only about half show two balls in any of 12 stills (two balls are seldom both clear at one instant).
**Read.** Jev sees balls well, but "two balls in view" is not "two balls in play". A next version would ask only about balls in the air, or use pairs of frames. That is fitted after looking at these failures, so it needs fresh labels.

## 2026-11-30 — Warm-ups on 68 fresh labelled clips: live checks, Jev v2, second ball from the heat map

**Data.** 68 rally clips ≥ 15 s from the pod-equivalent pipeline (k14, free pose, hit finder v1): 36 from PGC 11-22/11-23 parts never used before (2 dropped as repeats of an older labelled clip) and 32 from 40 PGC September field-test parts drawn at random (seed 20261130). Labelled blind by the operator from playback: SEPT real 20, warmup_pairs 11, other 1; NOV real 23, warmup_pairs 2, other 9, glued 2. Pre-registration: `/mnt/fast_scratch/pic-vision-scratch/warmup-fresh/PREREGISTERED.md` and `secondball/PREREGISTERED.md`. Caveat for every result: the 11 SEPT warm-ups come from 2 recordings (de3d1953 09-25 08:24 and 11:01).

**1. Live two-ball veto (≥ 20 s and rate ≥ 2.4).** Removes 0 of 13 warm-ups, 0 of 43 real. Rates: warm-ups 0.35–1.43, real 0–1.42; no clip of any length reaches 2.4. It does nothing on fresh footage.

**2. Live Jev guardrail** (console `lib/jev.ts` question verbatim, 6-frame redacted sheets from the review copies; veto = real < 0.4 or kind not_play). Removes warm-ups 6/13, other 8/10, glued 0/2, and real 5/43 (4 of them NOV, called not_play). Counting kind "practice" as a veto too would give warm-ups 8/13, real 6/43 (read off this set).

**3. Jev v2 "balls in flight"** (24 stills per clip, kitchen crop, redacted; rule: any frame "two or more"). Result is INCONCLUSIVE by the bar (13 warm-ups < 15), so descriptive only:

| Arm | Warm-ups flagged | Real flagged | SEPT real | NOV real |
|---|---|---|---|---|
| v2 SUB (primary) | 9/13 | 6/43 | 0/20 | 6/23 |
| v2 MAIN | 8/13 | 5/43 | 0/20 | 5/23 |
| v1 SUB (baseline, any frame) | 12/13 | 13/43 | 5/20 | 8/23 |
| v1 MAIN | 13/13 | 11/43 | 6/20 | 5/23 |

Every v2 real flag is a single frame. Even at an adequate count, v2 would fail its real-flag bar (6/43 = 14% > 5%). Read-off lead (not a test): v1 SUB with ≥ 6 of 24 frames "two or more" flags warm-ups 9/13, real 0/43 (warm-up counts 24, 19, 17, 9, 9, 8, 7, 6, 6, 5, 5, 3, 0; real max 5).

**4. Second ball from k14's heat map** (copy of pod_infer writing every blob, heat ≥ 0.2; per clip share of frames with two blobs of peak ≥ P on court, opposite sides of x = 10 ft, ≥ 6 ft apart). LEAD by the pre-registered bar. At P = 0.5 (the production heat threshold): SEPT warm-ups 1.1–8.4%, SEPT real 0–0.7%; NOV warm-ups 2.5% and 0.2%, NOV real 0–1.8% (false pairs on hands and shirts, checked by eye). One threshold (1.75%) flags 11/13 warm-ups and 1/43 real. Dropping spots that don't move across ±10 frames changes almost nothing. The real points from the two warm-up recordings both score 0.

**Read.** The live checks leave about half the warm-ups in. Two cheap signals separate them on this set: k14's second blob and Jev v1's frame count. Both thresholds are read off this set, and the warm-ups come from only 2 sessions. Next step is a fresh labelled set with warm-ups from many sessions (NOV-style footage), with the thresholds frozen first.

## 2026-11-30 — Held-out test of the two warm-up leads: both FAIL

**Setup.** Thresholds frozen before computing (`/mnt/fast_scratch/pic-vision-scratch/warmup-fresh/heldout/PREREGISTERED.md`). Clips: the operator's 11-24 blind labels on production top-10 PGC Court A clips (`dinkcheck`, 2504x1410 box; `dinkcheck2`, 1112x626 box): warm-ups 17, real 28, glued 10, other 24. Neither threshold was picked on them. Bar per lead: warm-ups ≥ 11/17 and real ≤ 1/28.

| Lead | Warm-ups | Real | Glued | Other | Result |
|---|---|---|---|---|---|
| A. k14 second ball, share ≥ 1.75% at P = 0.5 | 10/17 | 2/28 | 0/10 | 6/24 | FAIL, narrowly |
| B. Jev v1, ≥ 6 of 24 stills "two or more" | 0/17 | 0/28 | 0/10 | 16/24 | FAIL |

A: warm-ups 0.62–4.07% (10 of 17 above 1.75%), real 0–1.79% (the two flagged at 1.77% and 1.79%). The signal leans the right way, but the groups overlap. B: November warm-ups show two balls in at most 4 of 24 stills (real at most 3), while today's September warm-ups showed up to 24. The count threshold came from September footage and does not carry to November. Combining A or B adds nothing (10/17, 2/28).

**Read.** Both leads were fitted on 11 September warm-ups from 2 recordings and did not hold on November production clips from many sessions. Per the pre-registration, two-ball detection now goes to the ball-model retrain (every ball labelled). A's direction holds on held-out data, so the second blob is worth keeping as an input to a trained warm-up classifier, not as a rule on its own.

## 2026-11-30 — Warm-up classifier, leave-one-session-out: strong ranking, misses the pre-registered real-point cap

**Setup** (`/mnt/fast_scratch/pic-vision-scratch/warmup-fresh/clf/PREREGISTERED.md`, written before features). 110 labelled clips (35 warm-ups in 10 sessions, 75 real) from 31 sessions: today's 68, the 11-24 dinkcheck/dinkcheck2 79, the staging free arm 9 (other/glued scored only). One pipeline per clip: pod-resolution video, k14 all blobs, free pose every 6th frame, live Jev question on a redacted sheet. 13 features, logistic regression (standardised, C = 1, balanced). Each session held out in turn; threshold set on the training sessions at ≤ 5% of their real points.

| Scorer | Warm-ups flagged | Real flagged |
|---|---|---|
| Classifier | 33/35 (94%) | 7/75 (9%) |
| Lead A alone (second ball) | 26/35 (74%) | 4/75 (5.3%) |
| Live Jev real score alone | 4/35 (11%) | 4/75 (5.3%) |

By set (classifier): dinkcheck 11/12 vs 1/15 real; dinkcheck2 5/5 vs 3/13; fresh NOV 1/2 vs 2/23; fresh SEPT 11/11 vs 0/20; staging 5/5 vs 1/4. Other 14/34, glued 3/12 (model on all clips). Weights (standardised): second_ball +1.73, duration +1.41, jev_real −1.38, players +1.15, det_share +0.93, two_ball_rate +0.73.

**Verdict by the bar: NOT PROMISING** (real flagged 9% > 5%; the threshold set on training sessions let more real through on unseen ones). Descriptive, threshold read off the pooled held-out scores (not a test): AUC classifier 0.970, lead A 0.941, Jev 0.641; at 1/75 real lost it would catch 27/35 warm-ups, at 3/75 it catches 30/35.

**Read.** Combining signals ranks warm-ups well above real points on unseen sessions; the weak part is where to put the cut. Live Jev adds little as a warm-up signal (11% at 5% real). Caveats: warm-ups come from 10 sessions; duration partly reflects how the 11-24 clips were sampled (≥ 25 s oversampled). Next: freeze the model and a stricter cut, then test on fresh 11-29 parts.

## 2026-12-01 — Frozen warm-up classifier on fresh PGC 11-29: INCONCLUSIVE by the bar, precision far off

**Setup** (pre-registered in `warmup-fresh/t1129/PREREGISTERED.md` before any feature row existed). All 130 parts of PGC Court A 11-29 (main stream 2880x1620, view box crop scaled to 1080 high, pod-equivalent k14 + free pose + hit finder v1); 210 candidate clips ≥ 15 s. Frozen model from `clf/frozen.json` (sha256 e6aeeaea11793b6c, cut 0.79), live Jev question on a redacted sheet per clip. Flagged 13/210. Operator labelled blind: the 13 flagged mixed with 40 random unflagged (seed 20261130), shuffled; 52/53 answered.

| | warm-up pairs | real | glued | other |
|---|---|---|---|---|
| Flagged (13) | 4 | 4 | 4 | 1 |
| Unflagged sample (39 of 197) | 1 | 24 | 8 | 6 |

- Real share of flagged: 4/13 = 31% (bar ≤ 10%).
- Warm-ups caught: 4 of an estimated 9.1 (4 + 1/39 × 197) = 44% (bar ≥ 60%).
- Warm-ups labelled: 5 (bar needs ≥ 8).

**Verdict by the bar: INCONCLUSIVE** (5 < 8 warm-ups). Both rates point the wrong way: precision misses by 3x. The two highest scores (12.2, 6.3) are clear warm-ups; below ~3.3 the flags are real or glued rallies. Warm-ups were rare this day (est. ~4% of clips). The 1112x626 resolution follow-up (Note 1) was conditional on a pass and was not run. Do not build. If revisited: a much higher cut (only the top scores), judged on the top-10 reel, and a day with more warm-ups.

## 2026-12-01 — Frozen warm-up classifier at a strict cut (4.0) on 5 days of delivered PGC top-10 clips: FAIL on recall, no real point flagged

**Setup.** Pre-registered in `/mnt/fast_scratch/pic-vision-scratch/warmup-fresh/top10/PREREGISTERED.md`, written before any clip was scored. Model `clf/frozen.json` unchanged (sha256 e6aeeaea11793b6c); only the cut moved, to score > 4.0. Test set: all 356 delivered top-10 rally clips from 41 PGC share pages created 11-25, 11-26, 11-27, 11-28 and 11-30 (Taipei). The delivered file was scaled to 1080 high, CFR 30. Features: k14 multi-blob at heat 0.2, free pose every 6th frame, production `jev_real` / `jev_kind`. Labels: operator, blind and shuffled, 5 buttons. Every flagged clip was labelled, plus 120 unflagged clips drawn with `random.Random(20261201)`. Scripts `top10/features_top10.py`, `top10/select.py`; labels `top10/review/answers.jsonl` (135 of 135).

**Result.**

| | Clips | Warm-up | Real | Glued | Other |
|---|---|---|---|---|---|
| Flagged | 15 | 13 | 0 | 0 | 2 |
| Unflagged, random sample | 120 | 12 | 73 | 4 | 31 |

- Bar 1, cost (real + glued among flagged): **0 of 15 = 0%** (bar ≤ 10%). PASS.
- Bar 2, recall: 13 of an estimated 47.1 warm-ups (13 + 12/120 × 341) = **28%** (bar ≥ 40%). **FAIL.** The 95% range on the unflagged warm-up share (5.8–16.7%) puts recall at about 19–40%.
- Bar 3, warm-ups labelled: 25 (bar ≥ 8). Met.
- The flagged warm-ups score 4.3–16.8. Both "other" flags score 5.7 and 6.8. The two top scores (16.84 on two different shares, 11-28) look like the same footage delivered on two share pages, so there are 12 or 13 distinct warm-ups.

**Verdict by the bar: FAIL** (recall). No real or glued clip was flagged, but the classifier catches only about a quarter of the warm-ups in the top 10. The 1112x626 follow-up was conditional on a pass and was not run.

**Side result: first multi-day measure of what players get (PGC top 10, Jev and the two-ball rule on).** Estimated over the 356 clips (flagged clips counted directly, unflagged ones from the random sample): real 58% (sample 95% range 52–69%), other 25% (19–34%), warm-up 13% (6–17%), glued 3% (1–8%). Leaving out "other" (coaching, ball machine and drills, which the operator says lessons may legitimately contain), 73 of 89 sampled game clips were real (82%). "Other" clusters by day (11-28: 14 of 29 sampled), consistent with lesson bookings. The reels' `rank` field is not the top-10 position (194 of 356 have rank 1), so no top-3 split is given.

## 2026-12-01 — Does a dead ball (no net crossing) mark where glued clips join? NO, the ball track is too sparse

**Question (operator):** a fault (serve or shot into the net / out) should end a rally. Do glued clips show a dead-ball stretch inside them that real clips don't?

**Data:** every labelled glued or real clip that already had a k14 ball track (`warmup-fresh/gluecheck/gaps.py`): clf set (dinkcheck, fresh NOV/SEPT, staging), t1129 review, top10 review. 28 glued, 177 real. Labels from playback. The 11-29 v2 review (still in progress, blind) was NOT used.

**Method:** best ball per frame (conf ≥ 0.5, on court), net crossings as in `clf/features.py`; longest stretch between two crossings inside the clip. Exploratory, no pre-registered bar.

| | n | crossings/s (median) | longest no-crossing gap (median) | gap ≥ 5 s | gap ≥ 6 s |
|---|---|---|---|---|---|
| glued | 28 | 0.50 | 6.8 s | 79% | 64% |
| real | 177 | 0.41 | 4.7 s | 44% | 30% |
| glued, 20-35 s long | 23 | | 7.8 s | 83% | 74% |
| real, 20-35 s long | 53 | | 5.9 s | 62% | 47% |

**Read:** real points show 0.41 crossings/s, about one every 2.4 s, where real play crosses every ~1-1.5 s, so the track misses about half the crossings (mostly the far ball). At matched length nearly half the real clips already contain a 6 s "dead" stretch, so cutting at a no-crossing gap would split real points about as often as it fixes glued ones. A fault-end cue from the ball track alone is not usable with today's single-ball k14 track. Options: a better ball track (the venue retrain), or pose cues for the dead ball (players walking back, serve set-up; `hit_finder.serve_setups` already does this) plus ball. Not pursued further.

## 2026-12-01 — Warm-up guard v2 (frozen_v2.json, score > 1.0 AND within 25 min of booking start) on all 88 delivered 11-29 top-10 clips: INCONCLUSIVE (only 5 warm-ups)

Pre-registration: `warmup-fresh/v2/PREREGISTERED.md` (frozen_v2.json sha256 f44fac7a… verified at scoring). Operator labelled all 88, blind, shuffled.

**Labels:** real 45, glued 10, warm-up 5, other 28. The 28 "other" are four shares labelled entirely "other" (07ae012a 10, 546eae2b 10, cfd928fa 7, bc4d5eb4 1), likely lessons; not confirmed as lessons. The 6 game shares: 60 clips = real 45 (75%), glued 10 (17%), warm-up 5 (8%).

| bar | result |
|---|---|
| 1. cost ≤ 10% of flagged | 0 of 2 flagged are real/glued (0%) ✔ |
| 2. recall ≥ 40% of warm-ups | 2 of 5 (40%) ✔ (just) |
| 3. ≥ 8 warm-ups labelled | 5 ✘ → **INCONCLUSIVE** |

Warm-up scores: 1.51, 1.07 (flagged), 0.01, −0.75, −1.43. All 5 warm-ups in 2 shares (a68e9f1b 3, c367b3e9 2).

**Side check (pre-registered, no bar): production serve check** (`badges.measure` rally.serve). 9 clips had no serve: 7 other, 2 real, 0 warm-ups. 0 of 5 warm-ups lacked a serve. Useless as a warm-up signal: the check counts any fast baseline swing.

**Post hoc, not a test:** all 5 warm-ups start < 5 min into the booking (1 real point does too); < 10 min: 5 warm-up, 4 real, 1 glued, 1 other. Matches training (24/25 top-10 warm-ups within 24 min). Next: pool 11-29 with 12-01/12-02 fresh top 10 to reach ≥ 8 warm-ups; a "first ~5 min of booking" rule must be pre-registered and tested on fresh days, not chosen here.

## 2026-12-01 — Early-session down-weight / cap, re-ranked on 11-29 with replacements labelled: every variant helps; weight x0.7 chosen

Pre-registration: `warmup-fresh/sim/PREREGISTERED.md`. Production top 10 = 10 highest-score unvetoed rally clips per share (441/444 delivered match 11-25..11-30). The score rewards long continuous exchanges, which is why warm-ups and coaching drills rank high. `sim/sim.py` re-ranks 11-29 (all 88 delivered labelled) under 7 variants; the 28 clips entering under any variant were labelled blind by the operator: real 22, other 6, 0 warm-ups. Operator: "other" on 11-29 is basically coaching (the 4 all-other shares 07ae012a, 546eae2b, bc4d5eb4, cfd928fa = lessons).

| variant (EARLY = first 25 min of the recording session) | real | warm-up | glued | other |
|---|---|---|---|---|
| delivered | 45 | 5 | 10 | 28 |
| score x0.5 at 0 min -> x1 at 25 min | 52 | 0 | 8 | 28 |
| **score x0.7 -> x1 at 25 min (chosen)** | **52** | **0** | **8** | 28 |
| score x0.85 | 51 | 1 | 8 | 28 |
| cap 0 clips from first 25 min | 52 | 0 | 8 | 28 |
| cap 1 | 51 | 1 | 8 | 28 |
| cap 2 | 50 | 2 | 8 | 28 |
| cap 3 | 47 | 4 | 9 | 28 |

Rule: most warm-ups removed with real drop ≤ 2 and warm-up+glued not rising; ties -> gentler. x0.5, x0.7 and cap 0 tie (5/5 removed, real +7); x0.7 is the gentlest. Lesson shares unchanged (other stays 28).

**Back-to-back sessions (checked for the operator's "recording is per session" point):** prod has no booking link (recording_sessions.booking_id null for all 61 shares 11-25..11-30). Shares starting within 10 min of the previous one on the same camera: 31 of 48 labelled shares, holding 24 of 30 labelled warm-ups (7 shares) vs 6 warm-ups in 17 shares after a break. So each hourly session usually brings a new group with its own warm-up: weighting the start of every session, not only the first of a "booking", is right on this data.

Caveat: one day, 5 warm-ups in 2 shares. This picks a variant; it does not prove it. Next: pre-registered fresh test of x0.7 on 12-01/12-02 top 10 (delivered + entrants labelled).

## 2026-12-01 — Glued clips: a missed serve set-up inside the clip? NOT PROMISING

Pre-registration: `warmup-fresh/gluecheck/PREREGISTERED.md`. Question: do glued clips (two rallies in one clip) contain a serve set-up that production's `serve_setups` cut missed, which a looser rule would catch? 260 labelled clips (38 glued, 222 real) from clf, t1129, top10 and v2 sets. Free pose (yolox_m + rtmpose_s) every 3rd frame, feet mapped to court; k14 ball crossings. "Reset" = an interior stretch (3 s after start to 2 s before end) where someone is at y ≤ near AND someone at y ≥ far, held ≥ hold s, with no net crossing.

| variant | glued with a reset | real with a reset |
|---|---|---|
| **PRIMARY (3 ft, 41 ft, 1.0 s)** | **5/38 (13%)** | **59/222 (27%)** |
| production rule (1 ft, 43 ft, 2.0 s), descriptive | 1/38 (3%) | 24/222 (11%) |
| 5 ft variant, descriptive | 4/38 (11%) | 63/222 (28%) |

Bar: glued ≥ 50% AND real ≤ 10%. **NOT PROMISING**: real clips show a "reset" twice as often as glued ones.

Why (descriptive): someone stands near a baseline most of the time anyway. Median per clip, share of pose samples with someone at y ≤ 3 / y ≥ 41 / both: real 64% / 92% / 55%, glued 71% / 91% / 65%. Free pose sees a median 6.5-6.9 people per frame inside the court gate (-3..47 ft), so far-side people beyond the baseline (next court, waiting players) fill the far zone. Production's 1 ft / 2 s rule is not missing glued joins because it is too strict; the position test does not separate a serve set-up from rally play or bystanders. Also dead-ball gaps from the ball track did not separate (entry above), so neither positions nor ball gaps alone find the join.

Caveats: free pose, not production's YOLOv8n-pose + far tile; "glued" labels don't mark where the join is. Next candidates, untested: restrict to the 4 nearest-to-court players (track-based), or a server-stillness + ball-toss cue; or accept glued clips and trim the clip end instead.

## 2026-12-01 — Serve cue from arms + feet (still at baseline, then swing): NOT PROMISING

Pre-registration: `warmup-fresh/servecue/PREREGISTERED.md`. Goal: mark serve moments by pose, to find the missed second serve in glued clips. 71 operator-labelled real clips with raw footage (fresh NOV 43, t1129 28). Free pose (yolox_m + rtmpose_s, far tile) every 2nd frame from clip start - 3 s. SERVE window = clip start - 3 s .. + 1.5 s; MID window = 4.5 s centred in the clip (all 71 clips >= 10.5 s). Signature = a tracked person at a baseline (y <= 3 or >= 41), feet within 1 ft and wrists < 0.25 torso per sample for >= 0.6 s, then a wrist move >= 1 torso within 6 frames, within 1.5 s.

| window | signature | still only | raised hand (descriptive) | signature near / far side |
|---|---|---|---|---|
| SERVE (n=71) | **48 (68%)** | 67 (94%) | 20 (28%) | 38 / 20 |
| MID (n=71) | **26 (37%)** | 41 (58%) | 8 (11%) | 21 / 7 |

Bar: SERVE >= 60% AND MID <= 10%. **NOT PROMISING** (MID 37%).

Post hoc, not a test (baseline zone tightened): zone y -2..3 / 41..46: SERVE 19/71, MID 18/71; zone 0..3 / 41..44: SERVE 8/71, MID 13/71. Most serve-window hits come from people standing well behind the baseline (servers and returners stand deep), but tightening the zone removes serve hits faster than mid-rally ones, so the serve-side lead is mostly "someone deep and still, then swings" — which also happens on deep returns and to bystanders. Raised hand is more common before serves (28% vs 11%) but too rare to use. Pose-only serve detection, as built here, cannot place the glued join. Not pursued further without better player identity (4-player tracking) or ball contact near the server.

## 2026-12-02 — Fresh test of early-session weight x0.7, 12-01 labelled: NOT YET SCORED (5 of 8 warm-ups needed)

Pre-registration: `warmup-fresh/fresh1201/PREREGISTERED.md`. 12-01 PGC: 6 shares with unvetoed rallies (one is a 00:xx 12-02 share, 4 min); delivered = raw-score top 10 in 56/56. 73 clips labelled blind (56 delivered + 17 entrants): real 49, other 17, warm-up 5, glued 2. Lesson shares (>= 6 delivered "other"): 27e1fd5f, 2c661da7.

Sample rule says score only at >= 8 delivered warm-ups; 12-01 holds 5, so 12-02 is added before any verdict. Interim tally, recorded now so it can't be re-read later:

| game shares (4) | real | warm-up | glued |
|---|---|---|---|
| delivered | 30 | 5 | 1 |
| x0.7 top 10 | 34 | 2 | 0 |

All 5 warm-ups sit in one share (1d0701f2: 5 -> 2). Lesson shares: 27e1fd5f real 2 -> 5, 2c661da7 real 3 -> 1 (no bar).

**12-02 added (labelled 12-03, `warmup-fresh/fresh1202`, same procedure).** 3 new game shares (a 4th was the 00:xx share already in the 12-01 set); 34 clips labelled blind: real 31, glued 3, **warm-up 0**. Under x0.7: 4 clips swap places, real 27 -> 27, glued 3 -> 3, nothing else changes. Running total still 5 delivered warm-ups (bar needs >= 8), so still NOT SCORED; 12-03 is added once the day ends. Pooled interim, game shares (7): delivered real 57 / warm-up 5 / glued 4 -> x0.7 real 61 / warm-up 2 / glued 3.

## 2026-12-02 — Does the archive blur change ball tracking and pose? FAIL (blurred copies unusable as detector test input)

Pre-registration: `warmup-fresh/blurtest/PREREGISTERED.md`. 2 raw PGC 12-02 parts (84d5275d, 144b46dd; 1112x626, 30 fps, 3.4 Mbit/s), copied from this workstation's own production jobs. Blurred = origin/main `redact_video` with the poses production stashes (hit-finder whole frame + far close-up), libx264 crf 26 (the CPU path; 0.5 Mbit/s). Control = same raw re-encoded at crf 26, no blur. All three through the origin/main production path (k14 at 0.5, adaptive threshold, detect_candidates, hit finder with YOLOv8n-pose).

| | raw | compression only | blurred (archive) |
|---|---|---|---|
| ball frames detected | 7,183 | 6,961 (-3%) | 4,871 (-32%) |
| hit-finder rallies | 15 | 5 | **0** |
| far-side people per frame (whole-frame pose) | 0.125 | | 0.038 (-70%) |
| far close-up people per frame | 1.96 | | 1.10 (-44%) |
| shared ball detections within 5 px | | | 93% |

Bar (ball within 3%, far people within 10%, >= 90% rallies kept): **FAIL** on every line. Seen on frames: the head blur box covers a raised paddle on near players, and far players are blurred as whole bodies, so swings vanish. Compression alone costs little ball (-3%) but already drops the hit finder from 15 to 5 rallies: it is fragile to bitrate as well.

Consequences: (1) the NAS blurred archive cannot stand in for raw footage in detector A/B tests; (2) it is weak training data for the ball model exactly where the ball is hardest (near paddles and far players); (3) the hit finder's sensitivity to compression is worth knowing for any lower-bitrate input. Two parts only: the direction is not in doubt, the exact sizes are.

## 2026-12-03 — Free pose vs YOLO on fresh raw PGC 12-02: FAIL on the swing bar (free finds MORE, not fewer)

Pre-registration: `warmup-fresh/freevsyolo/PREREGISTERED.md`. 3 raw PGC 12-02 parts (84d5275d, 144b46dd, 17982e8e; captured from this workstation's production jobs). One k14 ball track per part shared by both arms; feat/free-pose-model 16aa161 for both, only pose model + hit-finder file differ (as `pod_driver.POSE`). GPU idle, arm order alternated.

| | YOLO + v0 (production) | free + v1 | bar | |
|---|---|---|---|---|
| hit-finder rallies | 27 | 41 (152%) | free >= 85% of YOLO | pass |
| YOLO rallies matched by free (IoU >= 0.5) | | 22 / 27 (81%) | >= 80% | pass |
| swing candidates | 783 | 912 (+16.5%) | within +/-15% | **FAIL** |
| find_rallies time (3 parts) | 138 s | 95 s (0.69x) | <= 1.2x | pass |

Accepted swings: 474 vs 629 (+33%). Free adds 19 rallies YOLO doesn't have and misses 5 of YOLO's. The YOLO arm reproduces the blur test's raw run on the two shared parts (6 + 9 = 15 rallies).

**Verdict by the pre-registered bar: FAIL** (swing count +16.5% vs +/-15%). The miss is in the "finds more" direction, so not the quality drop the bar was mainly built to catch, but the bar is two-sided on purpose: a different swing count means different rallies reach the top 10, and nobody knows yet whether the 19 extra rallies are real points or warm-ups/noise. No labels in this test. Next (not yet run): label the 24 disagreements (19 free-only, 5 YOLO-only) blind from the raw parts before staging.

## 2026-12-03 — Glued clips: 4-player tracking (Kalman + Hungarian) finds the reset? NOT PROMISING (glued 18%, real 15%)

Pre-registration: `warmup-fresh/track4/PREREGISTERED.md`; code `warmup-fresh/track4/track4.py` (4 unit tests pass: identity through a crossing, a 0.7 s gap bridged, a courtside bystander excluded, still serve set-up vs moving rally). Data: the 12-01 glued-check foot positions (38 glued + 222 real labelled PGC clips, free pose, 10 samples/s, court ft) and the same k14 crossings. Tracker: constant-velocity Kalman per person, Hungarian assignment, gate 4 ft, 1 s coast; the 4 players = per side the 2 tracks longest inside the court. Rule: >= 1 s interior stretch, >= 3 of the 4 seen, all still (< 2 ft/s), one at a baseline and one deep on the other side, no ball crossing.

| rule | glued with a reset | real with a reset |
|---|---|---|
| 4 tracked players (primary) | 7 / 38 (18%) | 33 / 222 (15%) |
| same positions, all detections, no tracking | 12 / 38 (32%) | 89 / 222 (40%) |

Bar: glued >= 50% AND real <= 10%. **NOT PROMISING.** Tracking does what it was meant to do on the false side (real clips with a "reset" 40% -> 15%: bystanders and waiting players are removed), but it finds the true reset in only 18% of glued clips.

Why (post hoc, measured on the same samples): the pose layer doesn't see the players often enough. All 4 players were seen together in a median 24% of the interior time; 2+ people on the near half in 63% of samples, on the far half in 44%, none on the far half in 20%. A 1 s coast can't bridge that, and the rule needs >= 3 of 4 seen and still for a full second. So the next limit for glued clips is player detection (especially far side, every frame rather than every 3rd), not the tracker or the rule. Not tuned further on these clips.

## 2026-12-04 — Free vs YOLO follow-up: the 24 disagreement rallies are all real -> PASS

Pre-registration: `warmup-fresh/freevsyolo/PREREGISTERED_labels.md` (written before any clip was cut). Items: every rally only one model found on the 3 raw 12-02 parts above, 19 free-only + 5 YOLO-only. Clip = rally start - 3 s to rally end. Operator labelled blind, shuffled (seed 1204), page "Pose check 1"; nothing on the page named the model.

| | clips | real | warm-up | glued | other/unsure |
|---|---|---|---|---|---|
| free-only | 19 | 19 (100%) | 0 | 0 | 0 |
| YOLO-only | 5 | 5 (100%) | 0 | 0 | 0 |

Bar: free-only real >= 50% AND free-only warm-up share <= YOLO-only + 10 points. **PASS.** The +16.5% swing count of the free model is more real play found, not noise: on these 3 parts free finds 19 real points YOLO misses and misses 5 YOLO finds. Operator note: on some clips the start is too late or the end too early, but the play is a real point. Boundaries were not scored here (the labels say "is it a point", not "is it cut right"); a free-model boundary check would need its own test. 24 clips from one night at one venue: this says "the extras are not junk", nothing finer.

Next: free model to staging (rebase on main with the archive-on-fallback fix, model files in production R2 first).

## 2026-12-04 — Free vs YOLO, second look on older PGC days (11-22, 11-23, 11-29): FAIL on "real points lost"

Pre-registration: `warmup-fresh/freevsyolo2/PREREGISTERED.md` (written before parts were picked or run). 12 random 5-min PGC parts (4 per day, 09:00-23:00, seed 1205), none used to build or tune the free model. Raw main stream scaled to 1280x720 + production's 1112x626 crop (production uses the sub-stream; framing checked identical to 12-02, 12-02 calib reused). Shared k14 track, arm order alternated, feat/free-pose-model. Operator labelled the 61 disagreement clips blind ("Pose check 2").

Rallies: YOLO 71, free 96, 53 matched at IoU >= 0.5 (75% of YOLO's). 3 parts empty for both.

| | clips | real | other | warm-up |
|---|---|---|---|---|
| free-only | 43 | 34 (79%) | 9 | 0 |
| YOLO-only | 18 | 14 (78%) | 4 | 0 |

| bar | result | |
|---|---|---|
| free-only real >= 70% | 79% | pass |
| free-only warm-up <= YOLO-only + 10 pts | 0% vs 0% | pass |
| YOLO-only real <= 25% of free-only real | 14 vs limit 8.5 | **FAIL** |

**Verdict: FAIL, no staging.** Free finds 34 real points YOLO misses and misses 14 real points YOLO finds (net +20 real, but it loses real points, unlike 12-02's 5/5). By day, YOLO-only real: 11-22 10, 11-23 0, 11-29 4. Post hoc (not a verdict): of the 14 YOLO-only real points, free covers at least half of 4 (cut differently), part of 2, none of 8; of the 34 free-only real, YOLO covers none of 26. Operator labelling rules: partial point = real, dead time only = other. Note the 25% bar was set strict on purpose; it is a "does it lose points" guard, not a "net better" test. Pooled with 12-02: free-only real 53/62, YOLO-only real 19/23.

## 2026-12-04 — Pose check 3: the no-overlap disagreements re-labelled as whole points: free still loses whole points

Pre-registration: `warmup-fresh/freevsyolo2/recheck/PREREGISTERED.md` (after Pose check 2's FAIL, before re-labelling; a failed-serve note was added when 29 of 34 were answered, operator told to revisit). Items: the 34 Pose check 2 "real" clips with no overlap at all with the other model (8 YOLO-only, 26 free-only), new ids, blind. Sharper buttons: whole point / part of a point / 2+ points / not a point / can't tell.

| | clips | whole point | part | not a point |
|---|---|---|---|---|
| YOLO-only | 8 | 7 | 0 | 1 |
| free-only | 26 | 15 | 6 | 5 |

Lost whole points 7 vs found 15 (limit 25% = 3.75): **FAIL**. The loose "real" definition was not the cause: YOLO's extra clips are whole points 7 of 8. Free still nets +8 whole points on these 12 parts but drops 7 that YOLO catches; 5 of the 7 come from two 11-22 evening parts (20:11 x3, 19:26 x2). Next: find why free misses them (pose coverage vs swing threshold) before any staging.

### 2026-12-04 Pose check 3 follow-up: rally scores of the lost and extra rallies (post hoc, not pre-registered)

Scored every rally from both pipelines on the 12 Nov parts with the production 0-100 score (`src/select.py` `score_segments`; ball track only, no pose). Script: scratch `warmup-fresh/freevsyolo2/scores.py`, `score_report.py`. Top 10 pooled per day (4 parts each), a proxy for a session's top 10.

| Day | YOLO top 10 | Free top 10 |
|---|---|---|
| 11-22 | 8 found by both, 2 YOLO-only whole points (74, 70) | 10 found by both |
| 11-23 (quiet, only 2 / 5 rallies) | 1 both, 1 not a point | 1 both, 4 not a point |
| 11-29 | 9 both, 1 YOLO-only real | 9 both, 1 free-only real |

- The 7 lost whole points score 43-74 (median 54). Only 2 would reach their day's top 10 (both p01, 11-22 20:11). The other 5 rank 13th-32nd.
- Rallies found by both: median 59 (YOLO) vs 61 (free).
- Caveat: rallies found by both were never labelled, so a top 10 made of them is not proven clean.

### 2026-12-04 Far-side players: true recall of both pose models (operator count) - free 98.6%, YOLO 97.2%

Pre-registered in scratch `warmup-fresh/farcount/PREREGISTERED.md` before any frame was picked. 86 frames of play (ball-track only, seed 1209; 100 planned, quiet parts had too few) from the 12 November parts of Pose check 2, production input 1112x626. Operator counted the main court's far-side players, blind (whole frame + production's far close-up). Models: each one's far-half on-court people as `hit_finder.people_per_frame` keeps them (close-up pass), production settings, GPU fp16. Scripts `pick.py`, `models.py`, `score.py`.

| | YOLO + v0 (production) | free (YOLOX-m/s + RTMPose-s) |
|---|---|---|
| far players found (of 144 counted) | 140 (97.2%) | **142 (98.6%)** |
| extra people per frame | 0.08 | 0.07 |
| frames with the exact count | 75 / 86 | 79 / 86 |

Operator: 60 frames with 2 far players, 24 with 1, 2 with 0. The models differ on only 6 frames (3 each way).

Decision (pre-registered): free recall >= 95% -> far-side detection is not the problem; methods 1-2 (lower DET_CONF, larger close-up input) dropped. So the free model's lost points (Pose check 3) are not explained by unseen far players; next suspects are swing reading (wrists during fast swings) and hit_finder_v1's cut. Caveat: recall is by count per frame, not matched person by person, so a false person could hide a miss in the same frame (extras are 0.07-0.08 per frame, so at most a few).

## 2026-12-04 — Top-10 check: free vs YOLO top 10s on 6 fresh sessions (operator labels) - FAIL, but mostly lesson hours

Pre-registration: scratch `warmup-fresh/top10pose/PREREGISTERED.md` (written before the run). 6 one-hour PGC sessions (72 parts), 2 each from 11-22, 11-23, 11-29, picked at random from venue hours (seed 1207). Production path for both models; per session, every rally scored with `score_segments`, the two-ball veto applied, top 10 kept (Jev and badges not simulated). Union of both top 10s labelled blind: 103 clips, 11 shared (IoU >= 0.9). Scripts `run.py`, `top10.py`, `score.py`; result `result.json`.

| | top-10 clips | whole point | part | 2+ points | not a point |
|---|---|---|---|---|---|
| YOLO + v0 (production) | 55 | 5 | 1 | 1 | 48 |
| free + v1 | 59 | 3 | 0 | 2 | 54 |

Bar: W_free >= W_yolo - 3 (3 >= 2, met) and N_free <= N_yolo + 3 (54 > 51, missed). **Verdict: FAIL.**

By session, whole points (YOLO / free): only s1 (11-22 18:01) had real play: 5 / 3, plus 2+ points 1 / 2, not a point 4 / 5. The other 5 sessions: every top-10 clip of both models was "not a point". The extra non-points come from s3 (11-23 21:00): YOLO found only 5 rallies there, free 9, all not a point.

Why so few points: stills of the top clip per session (mine, from the served clips) show a coach with ball baskets on court in s4 and s5 and a single player drilling in s2, so most sampled hours were lessons or drills, which no top 10 can fill with points. Picking sessions at random by clock time was a design flaw: the test mostly measured "how many clips does each model make from a lesson" (free makes more). What it says about points rests on one session. Lesson: pick test sessions that contain play (e.g. by Jev real rate) before labelling.

## 2026-12-04 — Top-10 check 2, play hours only: free loses 5 whole points (limit 3) - FAIL, mostly by gluing two points

Pre-registration: scratch `warmup-fresh/top10play/PREREGISTERED.md` (before the run). After check 1 drew 5 coaching hours of 6, the operator said "we should exclude coaching hours". Filter: a session counts as play if >= 50% of its production rallies have jev_real >= 0.5 (matched the operator's labels on all 6 sessions of check 1). 5 new play sessions (11-22 13:01, 11-23 18:00 and 19:00, 11-29 19:01 and 20:03 venue time) plus check 1's play session (11-22 18:01, labels reused). Same path, scoring, veto and blind labelling as check 1. 87 new clips (13 shared). Scripts `pick.py`, `run.py`, `top10.py`, `score.py`; `result.json`.

| | top-10 clips | whole point | 2+ points | not a point |
|---|---|---|---|---|
| YOLO + v0 (production) | 60 | 49 | 3 | 8 |
| free + v1 | 60 | 44 | 7 | 9 |

Bar: W_free >= W_yolo - 3 (44 < 46, missed); N_free <= N_yolo + 3 (9 <= 11, met). **Verdict: FAIL.** Without the reused session the 5 new ones alone give 41 vs 44 (would pass at the limit); the pre-registered set includes it.

Where the gap is: free's top 10s have as many clips with a point in them (whole + 2+: 51 vs 52) but more clips holding two points glued together (7 vs 3; 4 of the 5 multi clips only one model picked are free's). Glued clips are longer (median 26.7 s vs 16.5 s for whole points). So free's loss in the top 10 is mainly that v1 ends rallies late or bridges the dead time between points, not that it misses points. Operator note while labelling: "some ended too late (maybe during dead time people throw ball or air-swing)" (both models; not counted per clip).

Not-a-point is close (9 vs 8), so the coaching-hour excess of check 1 does not carry to play hours.

## 2026-12-05 — Point timing: where top-10 clips start and end vs the real point (operator marks)

Why: top-10 check 2 failed the free model mainly on glued points, and the operator saw clips ending "too late (dead-time throws / air-swings)". Plan written before reading any mark: scratch `warmup-fresh/top10play/timing/PLAN.md`. Operator marked serve contact (S) and point over (E) on all 81 whole/glued clips of check 2, padded 3 s each side, blind (78 complete points in 38 parts). Rallies rebuilt offline from cached poses (`poses/`, verified to reproduce the run exactly). Scripts `timing/truth.py`, `sweep2.py`, `rules2.py`, `../chains.py`, `../dump.py`.

Today's pipelines, all 78 points:

| | glued to another point | clip starts after the serve | clip ends before the point is over | no clip | end after point over: median / 75th pct |
|---|---|---|---|---|---|
| YOLO + v0 (production) | 5 | **25** | 10 | 5 | 1.7 s / 3.9 s |
| free + v1 | 12 | 13 | 10 | 0 | 2.4 s / 5.5 s |

- Production starts after the serve on 32% of points (most by 0.5-3.6 s): a bigger flaw than the late ending.
- Cause of glued points and long tails, seen in the hit chains: swings accepted with p 0.8-0.99 while the ball is barely tracked (ball_near 2-4 detections in +-0.5 s; real hits 10-30) between points, i.e. air-swings and walking. Each keeps the chain alive (gap 3 s), and dead-time tap-backs over the net keep the 6 s no-crossing split from firing (between-point crossing gaps were 3.7-4.9 s).

Pre-planned rule search (dev s0-s2, one test on s3-s4): drop accepted hits with ball_near < 6, end pad +1 s. Dev: YOLO glued 3 -> 0 with no extra cuts. Test: YOLO glued 2 -> 0, end 75th pct 5.5 -> 4.2 s, but cut/missed 12 -> 15 (limit +1); free glued 6 -> 0, cut/missed 7 -> 13. **Does not pass the plan's bar on test.** CROSS_GAP 4-5 s and "needs a crossing" did not help.

Post hoc (seen after the test, not a verdict): adding a 1.5 s earlier start fixes most missed serves. YOLO with ball_near >= 6, start -1.5 s, end +1 s on all 78 points: glued 5 -> 1, serve cut 25 -> 12, end 75th pct 3.9 -> 2.8 s, but no clip 5 -> 9. Free: glued 12 -> 3, serve cut 13 -> 7, no clip 0 -> 3. Next: a fresh blind top-10 check on unused play hours before any staging.

## 2026-12-05 — Serve detector v0 (exploratory): 64% of serves at 81% precision - misses its bar

Plan: scratch `warmup-fresh/serve/PLAN.md` (before building; one amendment after v0, stated there). Operator wants a serve finder first.
Finding that motivated it: on the 86 operator-marked serves, production's swing picker has a candidate at 62 and accepts 46 as hits; serve set-ups fire on 12. A net crossing follows 85/86 serves within 2.3 s.

Detector: one row per net crossing inside the marked clips (1,287 crossings, 84 serve crossings), features from crossings, YOLO poses (positions at both baselines, stillness, server wrist motion), production hits and the ball track; HistGradientBoosting, leave-one-session-out (out-of-fold).

| | serves found | precision |
|---|---|---|
| v0 (after 2 feature bugs fixed + label window -0.6 s) | 73% | 73% |
| + server motion, players resetting, ball near server | 64% | 80% |
| + time since last real hit | 64% | 81% |
| "quiet >= 2.5 s before the crossing" | 70% | 39% |
| production: deep accepted hit before the crossing | 43% | 8% |

Bar 80/80: **missed**. Learning curve flat after 2-3 sessions (average precision 0.69-0.71), so features, not label count, limit it. Missed serves mostly follow a crossing 0.1-2.4 s earlier (ball tapped back to the server). Serve time error when found: median 0.37 s.

In the rally builder (exploratory, all 78 timed points, YOLO + v0; detected serves split chains and set the start):

| | glued | serve cut | end cut | no clip | end late 75th pct |
|---|---|---|---|---|---|
| today | 5 | 25 | 10 | 5 | 3.9 s |
| check 3 B (ball >= 6, start -1.5, end +1) | 1 | 12 | 8 | 9 | 2.8 s |
| detector p >= 0.5 alone | 6 | 15 | 10 | 6 | 3.9 s |
| detector p >= 0.5 + B | 2 | 7 | 9 | 10 | 2.8 s |

The detector adds 5 fewer serve cuts on top of B, not enough to build on yet; the ball rule's cost (no clip 5 -> 9-10) is the main risk, which check 3 measures.

## 2026-12-05 — Top-10 check 3: production + clip-boundary rule gives 50 whole points vs 40 - PASS

Pre-registration: scratch `warmup-fresh/top10rule/PREREGISTERED.md` (before the run; encoder note added before any result). A = production (YOLOv8n-pose + hit_finder_v0); B = A + drop accepted hits with ball_near < 6 before chaining, start 1.5 s earlier, end 1.0 s later. Same poses. 6 play hours never used before (11-22 11:01, 12:01, 14:01, 15:01; 11-29 18:01, 19:03 venue time). 110 blind clips (10 shared). Parts converted with libx264 crf 20 (driver update broke NVENC; production's own fallback).

| | top-10 clips | whole point | part of a point | 2+ points glued | not a point |
|---|---|---|---|---|---|
| A (production) | 60 | 40 | 1 | 11 | 8 |
| B (rule) | 60 | **50** | 1 | 2 | 7 |

Bar W_B >= W_A + 3 (50 >= 43) and N_B <= N_A + 2 (7 <= 10): **PASS**. By session, whole points A / B: 7/7, 10/9, 5/8, 6/10, 4/6, 8/10 (better or equal in 5 of 6). The gain comes from glued clips (11 -> 2) becoming single whole points. Next: implement in `src/hit_finder.py` on a branch, then staging.

## 2026-12-05 — CORRECTION: the 12-04/12-05 top-10 checks and the point-timing study scored clips without production's 3 s lead-in

Production cuts each top-10 clip from `rally start - 3.0 s` to `rally end + 0 s` (`scripts/top_rallies_reel.py` PAD_SEC = 3.0, END_PAD_SEC = 0.0, via `src/render.py` cut_clips). Every clip in top-10 checks 1-3, the point-timing marks' "today" rows and the serve detector's builder test used the hit finder's span (first hit - 0.5 s, last hit + 1.5 s) with no lead-in. Ends were production-correct; starts were 3 s later than players see.

Re-scored on the 78 timed points with the 3 s lead-in (YOLO + v0):

| | glued | serve cut | end cut | no clip | end late 75th pct |
|---|---|---|---|---|---|
| as players see it today | 11 | 5 | 10 | 4 | 3.9 s |
| ball_near >= 6, end +1 s, lead-in 3 s | 3 | 4 | 8 | 9 | 2.8 s |

So: "production starts after the serve on 32% of points" (12-05 entry above) is wrong for what players see: it is 5/78 (6%). The serve detector's main motivation (missed serve starts) mostly disappears. Glued points are real and larger with the lead-in (11/78). The ball rule still removes most of them; its cost is 5 more points with no clip.

Check 3's PASS compared A without lead-in against B with a 1.5 s lead-in. Its gain was glued clips 11 -> 2, a chain property the lead-in does not create, but the labelled clips were not production-shaped. Free vs YOLO checks 1-2 compared both arms on the same unpadded footing, so their verdicts stand as comparisons, not as "what players see".

## 2026-12-05 — Top-10 check 3b (production-shaped clips): ball rule gives 53 whole points vs 42 - PASS

Pre-registration: scratch `warmup-fresh/top10rule/prod/PREREGISTERED.md`. Same top-10 picks as check 3, re-cut as production delivers them (rally start - 3 s to rally end; B also + 1 s at the end), new ids, shuffled (seed 1215), 119 clips, operator blind.

| | whole point | 2+ points glued | not a point |
|---|---|---|---|
| A (production) | 42 | 12 | 6 |
| B (ball_near >= 6 before chaining, end + 1 s) | **53** | 3 | 4 |

Bar W_B >= W_A + 3 (53 >= 45) and N_B <= N_A + 2 (4 <= 8): **PASS**. By session, whole points A / B: 8/8, 10/10, 6/9, 7/10, 3/6, 8/10 (never worse). Matches check 3 (50 vs 40) and the timing re-score (glued 11 -> 3). Next: implement in `src/hit_finder.py`, staging.

## 2026-12-05 — Top-10 check 4: free pose model + ball rule vs YOLO + ball rule - PASS (51 vs 53 whole points)

Pre-registration: scratch `warmup-fresh/top10free/PREREGISTERED.md` (before the run). Both arms with the ball rule of fix/hit-finder-ball-near (applied in the test script; its YOLO arm reproduces check 3's B exactly on 2 parts). Y = YOLOv8n-pose + hit_finder_v0; F = YOLOX-m/s + RTMPose-s + hit_finder_v1. Check 3's 6 play hours, production-shaped clips (start - 3 s), 106 blind clips (14 shared), operator labels; failed serve alone = not a point.

| | whole point | 2+ points | not a point |
|---|---|---|---|
| Y (YOLO + rule) | 53 | 2 | 5 |
| F (free + rule) | 51 | 4 | 5 |

Bar W_F >= W_Y - 3 (51 >= 50) and N_F <= N_Y + 3 (5 <= 8): **PASS**. By session whole points Y / F: 7/8, 10/10, 10/9, 10/10, 6/5, 10/9. First pass for the Apache-2.0 pose path; the rule removed the gluing that failed check 2 (free glued 7 -> 4 of 60). Caveat: these 6 hours were already used once (check 3, testing the rule on YOLO); a confirmation on fresh recordings is still needed before production.

Warm-up follow-up (post hoc, operator: treat every "not a point" here as a warm-up): the early-session down-weight (score x 0.7 at 0 min rising to x1 at 25 min, `warmup-fresh/sim/`) would remove the 5 early ones (11-29 18:01 hour, 3-5 min in) from both arms' top 10s, but not the 4-5 at 27-31 min in the 11-22 11:01 hour (past its 25 min window). Replacement clips are unlabelled.

## 2026-12-05 — Early-session down-weight x0.7, fresh days 12-01..12-04: sample never reached (5 warm-ups), all bars met on what there is

Pre-registration: scratch `warmup-fresh/fresh1201/PREREGISTERED.md` (2026-12-02): score once delivered top 10s hold >= 8 warm-ups, adding whole PGC days. Operator labelled 12-01 (73 clips), 12-02 (34), 12-03 (80), 12-04 (60), blind. Delivered warm-ups: 5, all on 12-01 (12-02..12-04: 0). Sample rule not met; not a verdict.

Game shares (lesson shares = >= 6 "other" delivered, excluded):

| | warm-up | real | glued | other |
|---|---|---|---|---|
| delivered (production) | 5 | 133 | 5 | 3 |
| top 10 under x0.7 | 2 | 139 | 4 | 1 |

Each bar met on these numbers (warm-ups -60%, real +6, warm-up + glued 10 -> 6). Lesson shares: real 9 -> 15, other 46 -> 39. Two-pair warm-ups in delivered top 10s look rare now (5 of ~240 game clips); the larger non-point group is coaching.

Coaching-session signal (post hoc, same 16 labelled shares): share of a session's rallies with jev_real >= 0.5 misfires (a real game, 050baf31, had 0.04 though Jev labelled 25/28 real_point); share of rallies Jev labels "practice" separates all 16 (coaching 0.44-0.56, games <= 0.16). Within coaching shares no labelled clip had jev_real >= 0.7. Mixed game+coaching shares (6-9 "other" each) are not caught by any session rule.

## 2026-12-06 — Free-model confirmation (check 5), session 1 of several: free 10/10 whole points, YOLO 9/10 (interim, no verdict)

Pre-registration: scratch `warmup-fresh/capture1206/PREREGISTERED.md` (before any replay; amendment before results: compare on captured parts only). Y = what production delivered (YOLOv8n-pose + v0 + ball rule). F = the same raw parts replayed through the staging pipeline on cloud T4s with feat/free-pose-model 8440f92 (`"pose": "free"` confirmed in every job's stats), at production resolution (main stream, view-box crop, 1080p proxy). Top 10 per arm by the production rule (vetoes, early-session weight), computed from each database.

Session 53c06b4e (2026-12-06 13:15, ~22 min, play: 10/11 production clips Jev-real, 0 practice). Captured parts 1, 2, 5 (part 3 ran on AWS and cannot be captured; part 4 missed by a copier bug, fixed). 15 blind clips (5 shared), operator labels:

| | whole point | part | not a point |
|---|---|---|---|
| Y (production YOLO) | 9 | 1 | 0 |
| F (free, staging) | 10 | 0 | 0 |

Running total toward the bar (k = ceil(0.5 x sessions)): W_F - W_Y = +1, N_F - N_Y = 0. Needs 4-6 play hours before scoring. Side finding: RunPod balance is empty (staging part 5 first failed with HTTP 402 at the last fallback; production unaffected, workstation + AWS).

## 2026-12-07 — Free-model confirmation (check 5), final: PASS (65 vs 62 whole points, 12 vs 15 not a point)

Pre-registration: scratch `warmup-fresh/capture1206/PREREGISTERED.md` (2026-12-06, before any replay; amendment before results: captured parts only). Y = what production delivered (YOLOv8n-pose + hit_finder_v0 + ball rule). F = the same raw parts replayed through the staging pipeline with feat/free-pose-model 8440f92 (YOLOX-m/s + RTMPose-s + hit_finder_v1 + ball rule; `"pose": "free"` in every job's stats that had ball candidates). Top 10 per arm by the production rule (Jev and two-ball vetoes, early-session weight), from each database. Labels: union per session, blind, shuffled (seed 1217), clips as delivered, one operator; failed serve alone = not a point.

Sessions: 53c06b4e (12-06 13:15, parts 1, 2, 5; scored in the interim entry above) plus 7 fresh PGC play sessions from 12-06, every part captured: 386d9c4a, fd96bf91, e9e5fe25, d692da8b, 9eafe648, 336abcd6, 05fb2b70 (play by production Jev: real >= 50%, practice < 30%). About 6.7 play hours. 121 blind clips for the 7 new sessions (19 shared).

| session | Y whole / part / not | F whole / part / 2+ / not |
|---|---|---|
| 53c06b4e | 9 / 1 / 0 | 10 / 0 / 0 / 0 |
| 386d9c4a | 3 / 0 / 7 | 4 / 0 / 0 / 6 |
| fd96bf91 | 10 / 0 / 0 | 10 / 0 / 0 / 0 |
| e9e5fe25 | 9 / 1 / 0 | 10 / 0 / 0 / 0 |
| d692da8b | 6 / 0 / 4 | 6 / 0 / 0 / 4 |
| 9eafe648 | 6 / 0 / 4 | 7 / 1 / 0 / 2 |
| 336abcd6 | 9 / 1 / 0 | 9 / 1 / 0 / 0 |
| 05fb2b70 | 10 / 0 / 0 | 9 / 0 / 1 / 0 |
| **total** | **62 / 3 / 15** | **65 / 2 / 1 / 12** |

Bar (8 sessions, k = 4): W_F >= W_Y - 4 (65 >= 58) and N_F <= N_Y + 4 (12 <= 19): **PASS**. F is at least as good as Y in 7 of 8 sessions on whole points; one F clip glued two points (05fb2b70). Both arms share the same weak sessions (386d9c4a 7 vs 6 not-a-point, d692da8b 4 vs 4): those misses come from what both pipelines pick, not the pose model.

Run notes: the staging replay ran entirely on the office workstation (RTX 2000 Ada, 2 parts at a time) via the staging orchestrator, 2026-12-07 01:44-06:38 Taipei. 84 parts: 79 full-size 5-min 720p parts took median 259 s per part (min 82, max 327) with 2 in parallel; 5 tiny parts (< 1 MB) and 4 full-size parts gave no ball candidates in either arm. fd96bf91 parts 7, 8 errored once in a ~06:04 DNS outage and finished on retry. Data: `capture1206/check5/result_final.json`, `check5/s2/`.

## 2026-12-08 — Vertical (9:16) pan: smoother, with the server pinned at the serve

**Why.** Players said the vertical crop's side-to-side pan is shaky and abrupt. 400 production paths (12-01..12-07, all PGC Court A): fastest pan in a clip median 0.63 window widths/s, about 2 direction reversals per 10 s; the 0.6 frame-widths/s speed cap was never reached.

**Setup.** 30 parts of PGC Court A 11-29 (`videos/pgc-11-29`), spread across the day, run through origin/main's own pod code (6ec58d7: view box, 720p sub-stream size 1112x626, k14, free pose, hit finder, `clip_framings`) with Court A's production calibration. Rebuild check: on a rally both runs found, the rebuilt path is within 1.4% of a window width of the path production stored (median). Scored on the 92 clips that Jev labelled real points (`warmup-fresh/t1129/results.jsonl`). Measured from detections: jolt = 99th-percentile acceleration (window widths/s²), swings = direction reversals over 15% of a window width, server = whole server box in the window at serve contact, hitter = swinging wrist in the window at each swing peak (`badges.swing_peaks`). Scripts in `/mnt/fast_scratch/pic-vision-scratch/vpan/` (harness.py, eval2/4/5.py).

| 92 real-point clips | jolt | swings / 10 s | server at serve | hitter at each hit | ball in window |
|---|---|---|---|---|---|
| now (smoothing 0.5 s) | 4.30 | 1.90 | 70% (64/91) | 81% | 97.3% |
| smoothing 1.0 s | 1.3 | 1.0 | ~70% | 78% | 95.5% |
| hard limits on every tracked ball | 17.7 | 3.6 | 87% | — | 99.7% |
| hitter pinned at every swing | 15.1 | 3.6 | 90% | 100% | 94.3% |
| **smoothing 1.0 s + server pinned** | **1.34** | **1.06** | **100% (91/91)** | **78%** | **95.6%** |

(The smoothing-1.0 s and hard-limit rows were scored on the first 61–72 clips, before all 30 parts had finished.)

**Conclusion.** Smoothing alone is calmer but loses the serve, because the smoothed window starts gliding to the ball early. Pinning every hit or every ball position whips the window harder than now. The window is a third of the frame wide, and in doubles the next hitter is usually on the other side about a second later. The serve is one moment before the rally, so it can be pinned without jerking. Shipped: `SMOOTH_SEC` 1.0, and `pin_serve` holds the server's whole box in the window from 0.5 s before to 0.2 s after contact (ADMM, jerk penalty). The branch reproduces the experiment within 0.0008 of a frame width. It costs a median 0.6 s per clip (max 1.9 s) on the pod.

**Watched.** The operator watched side-by-side renders of 18 rallies (6 shakiest, 6 where the current pan missed the serve, 6 random). The first Gaussian-only renders missed serves, which is what led to the pin.

**Staging (2026-12-08).** Pushed to `staging` (78e3cae; the pod-deps workflow set the staging pointer at 03:59). 11-29 02:16 part 4 was replayed as a 720p stand-in for the sub-stream (job f36e74f5, AWS T4, about 6 min, hit finder, 8 rallies). The 8 stored paths had a median jolt of about 1.4 (range 0.5–4.3). They were cropped from the main stream with the desktop's own `trimHighRes` + `cropVertical` (not the upload step, which needs the staging agent token). Operator watched them, plus production's delivered vertical of the same rally, and approved.

**Caveats.** One camera (Court A, behind the baseline) and one day. Side-on cameras are not tested. The player at each hit drops 81% → 78%; showing both sides of a fast exchange needs a wider vertical picture (blurred background), a product decision not taken here.

## 2026-12-09 — Point model, development step: choose the ranking strength `a` (formula vs forest)

**Question.** Ranking a session's clips by score × early weight × P(point)^a, with the Jev and two-ball vetoes removed: which model (logistic regression "formula" or random forest) and which `a` give players the fewest non-points in the top 10 without losing real points? Development step under `PREREGISTERED.md` (scratch `/mnt/fast_scratch/pic-vision-scratch/pointmodel/`); not the scored test.

**Offline ranking check (leave-one-day-group-out, session AUC on 1,020 pairs, 29 sessions; ball + pose + Jev, 14 features).** Formula 0.894, random forest 0.907, boosted trees 0.850, Jev alone 0.695. Session bootstrap (4,000 draws): forest − formula +0.009 (95% range −0.055 to +0.057), a tie; formula − boosted trees +0.041 (ahead in 96% of draws). Worst held-out day group: forest 0.758, formula 0.698, boosted trees 0.686.

**Pool.** 69 labelled production share pages (sessions late Nov to 12-04): each session's top 20 clips by score × early weight plus every delivered clip, 1,518 clips, as players received them (production cut, PGC logo, 1112×626). Each clip's P(point) comes from a model trained without that session's day group.

**Baseline correction.** The `reels.delivered` flag is not what the share page shows. Ranking by raw score with the vetoes reproduces 645 of 646 delivered clips; with the early weight, only 515. The early weight applies when the share page lists clips. Baseline here = today's share-page rule rebuilt on the same pool (Jev < 0.4 or not_play veto, two-ball warm-up veto, score × early weight, badges first).

**Labels.** Every unlabelled clip in any candidate top 10 (today's rule; formula and forest at a = 0.5, 1, 2, 3) in 20 random play-hour sessions (Jev real ≥ 50%, practice < 30% over the pool; seed 1208): 186 clips, labelled blind and shuffled by the operator (full 141, part 6, multi 11, not a point 28, unsure 0). All other clips in those top 10s already had labels. Every top-10 slot is labelled.

**Result, 20 sessions (200 top-10 slots).**

| Top 10 by | Points | Non-points |
|---|---|---|
| Today's rule | 148 | 52 |
| Formula a = 0.5 / 1 / 2 / 3 | 155 / 155 / 156 / 155 | 45 / 45 / 44 / 45 |
| Forest a = 0.5 / 1 / 2 / 3 | 155 / 156 / 156 / 157 | 45 / 44 / 44 / 43 |
| Best possible from these candidates | — | 41 |

Four of the 20 sessions are coaching sessions that passed the Jev-based play filter (Jev called most of their clips real point; operator labels: coaching/other or not a point). Their top 10s are 9–10 non-points under every ranking: 39 of the 52. The pre-registration reports coaching sessions separately. **16 play sessions:**

| Top 10 by | Points | Non-points | Change |
|---|---|---|---|
| Today's rule | 147 | 13 | |
| Formula a = 0.5 / 1 / **2** / 3 | 154 / 154 / **155** / 154 | 6 / 6 / **5** / 6 | −54% / −54% / **−62%** / −54% |
| Forest a = 0.5 / 1 / 2 / 3 | 154 / 155 / 155 / 156 | 6 / 5 / 5 / 4 | −54% / −62% / −62% / −69% |
| Best possible | — | 2 | |

No setting loses real points; all gain 7–9.

**Conclusion.** On play sessions, either model removes most avoidable non-points (13 → 4–6, floor 2) and adds real points. The settings differ by one or two clips, which is noise. Chosen for the frozen model: **formula, a = 2**. It ties the forest, its weights are readable, and it is what the labels were sampled around. Coaching sessions cannot be fixed by ranking: every candidate is a non-point, so the fix is a session-level coaching/lesson tag, not the point model. Jev's real-point verdict does not catch them.

**Caveats.** Development data, not the test: the sessions were used to build the label sets (each scored by a model trained without its day group). 13 baseline non-points is below the test's sample rule (N_C ≥ 15). One venue and one camera (PGC); robustness to a new venue is untested for every model. The coaching exclusion was decided after seeing the labels; the pre-registered test's play filter (Jev share) lets these sessions through, so the test needs a better coaching rule or an operator-confirmed play list. The operator noticed that clips with long tails nearly always end with someone hitting or throwing the ball back after the point: a clip-ending issue, not addressed here.

## 2026-12-10 — Point model on the pod (staging): pod P(point) agrees with the trained model — PASS

**Question.** Does the pod's P(point) (feat/pod-point-p d1486c9: ball candidates from the whole part's TrackNet run, the hit finder's poses, the pod's Jev verdict) match the offline P(point) the model was trained on (TrackNet re-run on the delivered clip file at 1112×626, pose on every 6th clip frame)? Bar pre-registered in scratch `pointmodel/PREREGISTERED.md` before the run: median |pod P − offline P| ≤ 0.05 and Spearman ≥ 0.9.

**Run.** `staging` at d1486c9 (pod-deps workflow set the staging pointer). Four captured 12-06 PGC sub-stream parts (1280×720, 5 min) replayed as staging reel jobs on 4-CPU cloud pods: 9eafe648 parts 4 and 5, 386d9c4a part 4, 05fb2b70 part 2. 19 rally clips, every one with `reels[].point` in `jobs.result`. The hit finder posed every needed frame (`posed_here` 0). Offline side on this workstation, with the pod's own Jev verdict so only ball and pose features can differ. Scratch `pointmodel/staging/` (jobs.json, offline.jsonl, agree.py).

**Result.** Median |diff| **0.028**, max 0.148; Spearman **0.979**. **PASS.**

| Feature | Median pod | Median offline | Correlation |
|---|---|---|---|
| players | 3.49 | 3.45 | 0.99 |
| back_court | 0.80 | 0.82 | 0.99 |
| det_share | 0.196 | 0.185 | 0.98 |
| deep_ball | 0.444 | 0.435 | 0.98 |
| second_ball | 0.000 | 0.002 | 0.93 |
| cross_per_s | 0.363 | 0.408 | 0.69 |
| two_ball_rate | 0.080 | 0.055 | 0.68 |

Duration, kitchen3 and the Jev features agree to within 0.04 (correlation ≥ 0.99). The two frame-to-frame features (net crossings, side jumps) drift most: TrackNet reads frames in threes, and a part and a clip cut from it group them differently. Their weights are moderate, so P(point) moves little.

**Cost.** Same 5-minute part, this workstation limited to 4 cores: TrackNet run 49.6 s without the candidate file, 51.4 s with it (+1.8 s, +3.6%; the writing step 2.6 → 4.0 s). The point model itself took 0–0.1 s per part on the staging pods.

**Seen in passing.** Staging Jev answered close to 0.5 on every clip (0.29–0.64), unlike production's spread. That doesn't affect this check (both sides use the same verdict), but staging Jev scores should not be read as production's.

**Caveats.** 19 clips from 3 sessions on one court. Agreement only: says nothing about whether P(point) is right, which is the blind test's job.

## 2026-12-02 — Archive blur v4 (head-sized boxes): ball loss 32% -> 12%, rallies 0 -> 4, no privacy loss

Follow-up to the same day's blur test (`warmup-fresh/blurtest/`; same 2 raw PGC parts, same production path). The v3 head box measured 5.6x a head's size (median) and covered 38% of each body box and 29% of wrists: its size followed body WIDTH (`max(0.16 h, 0.5 w)`), then the archive widened it 50% per side and raised it 80%, so a raised paddle or a whole far player went under it. v4 (branch fix/archive-smaller-blur): a square centred on the face keypoints (else the top 10% of the body), half-side 0.12 x body height (min 6 px), top raised to at least 4% above the body box for hair; YuNet face boxes unchanged; off-court blur unchanged.

| | raw | compression only (crf 26) | v3 blur | v4 blur |
|---|---|---|---|---|
| ball frames detected | 7,183 | 6,961 (-3%) | 4,871 (-32%) | 6,328 (-12%) |
| shared detections within 5 px | | 98% | 93% | 95% |
| hit-finder rallies (matched to raw) | 15 | 5 (4) | 0 | 4 (2) |
| far-side people per frame, whole frame | 0.125 | 0.119 | 0.038 | 0.052 |
| far close-up people per frame | 1.96 | 1.93 | 1.10 | 1.46 |
| faces YuNet still finds, every 30th frame (0.6 / 0.35) | 290 / 688 | | 31 / 142 | 26 / 140 |

Still FAILS the pre-registered bar (ball within 3%, far people within 10%, 90% rallies): a blurred face still costs far-player pose, and compression alone already drops the hit finder from 15 to 5 rallies. Privacy is no worse: fewer faces detectable than v3; the remaining detections looked at are face-shaped blurs (e.g. a near player's blurred head). Not checked here: a person standing beside the neighbouring court on the far right is unblurred in both v3 and v4 (keep-polygon edge, unchanged).

### Follow-up: compression vs blur, split (same 2 parts, both runs of raw identical: the hit finder is deterministic)

Resolution is not a factor: the parts are 1112x626 and the archive keeps that size (out_height 720 caps, doesn't upscale). The archive's libx264 crf 26 gives ~0.46 Mbit/s (~17 MB per 5-min part), ~7x below the camera's 3.4 Mbit/s.

| variant | MB per part | rallies (of 15) | accepted swings (of 259) | ball frames (of 7,183) |
|---|---|---|---|---|
| crf 18, no blur | ~65 | 13 | 255 | 7,194 |
| crf 26, no blur | ~17 | 5 | 193 | 6,961 |
| v4 blur, crf 18 | ~63 | 5 | 189 | 6,695 |
| v4 blur, crf 22 | ~35 | 3 | 164 | 6,644 |
| v4 blur, crf 26 | ~17 | 4 | 160 | 6,328 |
| crf 18 + head squares only | | 10 | 206 | 7,321 |
| crf 18 + YuNet face boxes only | | 12 | 243 | 7,138 |
| crf 18 + off-court blur only | | 15 | 248 | 6,550 |

Read: at crf 18 compression costs nothing measurable. The blur's cost then splits: head squares cost swings (pose on blurred heads), off-court blur costs ~9% of ball detections (balls outside the keep polygon), and together they compound in the hit finder's chains (4+ hits needed per rally). Rally counts move by about +-2 between near-identical variants (off-court-only 15 vs no-blur 13): treat single-digit differences as noise; accepted swings are the steadier measure.

## 2026-12-17 — Archive blur v4 re-check on 6 labelled PGC clips (pre-staging) — v4 keeps more of the inputs, no more faces found

Same path as the 12-16 blur test (1112×626 proxy, hit-finder poses, production `redact_video`, libx264), run with `fix/archive-smaller-blur` rebased on origin/main 7bdce45. 6 clips from dinkcheck (3 warm-ups, 3 real points); v3 copies from the 12-16 run.

| Mean over 6 clips | Sharp | v3 (live) | v4 |
|---|---|---|---|
| Ball found (det_share) | 0.185 | 0.138 (-25%) | 0.173 (-6%) |
| Players counted | 3.39 | 2.72 (-20%) | 3.00 (-12%) |
| Players in kitchen (kitchen3) | 0.267 | 0.137 | 0.183 |
| Faces found by YuNet (every 6th frame) | 1,692 | 10 | 8 |

All 3 faces YuNet finds in one v4 copy where v3 had none were checked by eye: a wall sign, a shirt, a fence; no visible face. v4 copies are 11% smaller. One frame compared by eye (sharp / v3 / v4): v4 blurs every visible head, including spectators and next-court players; v3 also covered a third of the near player's body and most of each far player.

**Caveats.** 6 clips, one court. Detection only, not the 12-16 classifier test. Next-court players' bodies stay visible in both versions (known gap: their area is not outside the keep polygon).
