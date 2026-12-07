# Decision Log

Append-only. Newest at the bottom. Each entry records what was decided, why, and what it costs — so a decision doesn't get silently reversed in six weeks when nobody remembers the reasoning.

**Format:** Context → Decision → Consequences. Keep entries short. If an entry needs more than 20 lines, the detail belongs in [`TECH_SPEC.md`](./TECH_SPEC.md) and the entry should link to it. Requirements live in [`PRD.md`](./PRD.md); measurements in [`EXPERIMENTS.md`](./EXPERIMENTS.md).

**Status values:** `accepted` · `superseded by ADR-NNN` · `revised`

**Tier naming.** Entries before ADR-026 use the original `T0 / T1 / T2` (audio+motion / players / ball). ADR-028 restructured these to `T0′ / T1′ / T2′` (motion pre-filter / players+geometry / ball presence). Older entries are left as written — they record what was decided at the time, which is the point of an append-only log. `TECH_SPEC.md` always uses current naming.

---

## ADR-001 — Prototype scope, not production

**Date:** 2026-07-30 · **Status:** accepted

**Context.** The original plan opened by describing a "production-grade AI video processing pipeline." That framing is what justified two labeled datasets, two trained models, and a seven-week runway before anyone had confirmed the core idea works.

**Decision.** Scope this explicitly as a prototype: one operator, one camera, one court, CLI only. The single production-grade discipline retained is honest measurement against a holdout set.

**Consequences.** No packaging, UI, hosting, or multi-user support. The deliverable is a *decision* about whether the approach works, not a product. If it works, a production PRD gets written with real numbers.

---

## ADR-002 — Lighting, not frame rate, is the binding capture constraint

**Date:** 2026-07-30 · **Status:** accepted

**Context.** The original plan required "30 FPS minimum, 60 recommended." Frame rate turns out to be the wrong variable. Motion blur is governed by *exposure time*: a ball at 40 mph smears ~125 px at 1/30 s and ~8 px at 1/500 s. The Tapo C200 exposes no manual shutter control, so in low light it opens the shutter and the ball becomes untrackable regardless of frame rate.

**Decision.** Make bright outdoor daylight the stated hard requirement for ball tracking. Frame rate is not the headline constraint.

**Partial mitigation (added via the ADR-025 revision).** Locking the camera to 30 fps caps the maximum exposure at 1/30 s, because a camera cannot expose longer than its frame interval. That bounds the worst-case smear at ~125 px instead of the ~250 px that 15 fps would have allowed. It does not deliver the ~1/500 s daylight tracking wants, so **lighting remains the binding constraint** — but the floor is no longer open-ended, and it costs nothing.

**Consequences.** Indoor sessions are expected to fail ball tracking — this drove ADR-003. A low-light eval set exists specifically to measure the degraded path.

---

## ADR-003 — Tiered architecture, each tier independently shippable

**Date:** 2026-07-30 · **Status:** accepted

**Context.** The original design was a single pipeline: detect court keypoints, detect ball and players, apply spatial logic, cut. If ball detection failed — and per ADR-002 it fails in poor light — the pipeline produced nothing.

**Decision.** Three tiers. T0 (audio + motion, CPU) produces a complete rally cut on its own. T1 (players) and T2 (ball) only refine it. Higher tiers are never load-bearing.

**Consequences.** More plumbing, and every tier needs a fallback path. In exchange, there is no single point of total failure, and each phase ends with a working artifact. See `TECH_SPEC.md` §3.

---

## ADR-004 — Audio is an optional refinement signal, not the primary detector

**Date:** 2026-07-30 · **Status:** **revised 2026-07-30** (see revision note)

**Context.** The original plan had no audio component at all. Paddle-on-ball impact is a loud, sharp, spectrally distinctive transient — far easier to detect than a 10-px motion-blurred object. A rally is a dense cluster of impacts; dead time is silence and conversation.

**Original decision.** Lead with audio onset detection. No labels, no training, no GPU. Described as "the highest signal-to-effort ratio in the system."

### Revision — audio has no spatial selectivity

That claim holds for a single court in the open. It fails in a venue, for a reason that isn't about noise levels at all:

> **A camera pointed at one court sees only that court. A microphone hears the entire building.**

In a multi-court hall every court produces *acoustically identical* paddle impacts. That is not noise to be filtered — it is the exact signal being searched for, arriving from the wrong place, and a single omnidirectional mic cannot separate it. Impact density then means "someone, somewhere, is playing," which is worthless.

Three further venue problems, in severity order: adjacent courts (unfixable with one mic), long reverberation smearing the transient attacks that onset detection depends on, and PA music generating continuous false onsets.

**Revised decision.** Audio is **one signal whose weight is context-dependent**, never a dependency:

| Context | Role |
|---|---|
| Single court, outdoor, own camera (the prototype) | Useful. Cheap boundary precision. |
| Multi-court indoor venue | Weight drops to zero. Video carries the product. |

Two mechanisms make this automatic rather than a judgement call:

1. **Audio usability gate** (`TECH_SPEC.md` §1.1) — measure onset density during a known dead-time stretch. Dense onsets while nothing is happening on *your* court means audio is contaminated, and its weight is set to zero for that recording.
2. **Cross-modal gating** (ADR-027) — where audio is used, gate onsets on simultaneous court-ROI motion.

**Consequences.** Detection must work with audio entirely absent, which forced the restructure in ADR-026. Open question #1 is downgraded from "gates the project" to "determines which configuration is used" — a much healthier place for it. The tiered architecture (ADR-003) absorbed this without redesign, which is the third time it has paid for itself.

---

## ADR-005 — Ball detection: high-resolution YOLO first, motion-based architecture as fallback

**Date:** 2026-07-30 · **Status:** **revised 2026-07-30** (see revision note)

**Context.** The original plan used YOLOv8 for the ball. YOLO detects from a single frame, and a 6–15 px motion-blurred ball has little single-frame appearance signal — much of the information lives in motion across frames.

**Original decision.** If ball tracking is built, use a TrackNet-family architecture (3 consecutive frames → heatmap regression, trajectory as a detection cue), on an estimate of ~40–60% recall from single-frame YOLO versus 85%+ from a motion-based model.

### Revision — prior art contradicts the estimate

Three independent pickleball CV projects (see `TECH_SPEC.md` §2, prior art) report workable ball detection from plain YOLOv8:

- Tolone reports **~60% ball detection at `imgsz=640`, rising to ~100% at `imgsz=1280`** with a fine-tuned detector.
- vinod-polinati gets usable rally segmentation from **off-the-shelf YOLOv8x on the COCO `sports ball` class** at 1280, confidence 0.15, with size / shoe / physics filters compensating for the low threshold.

The ~40–60% figure was right — **for 640**, which matches Tolone's 640 number closely. It was wrong as a claim about YOLO in general, because it silently assumed the resolution the original plan specified and ADR-006 rejected.

**Revised decision.** A detection ladder, cheapest first:

1. Off-the-shelf YOLOv8 at `imgsz=1280` on the COCO `sports ball` class, with aggressive filtering
2. YOLOv8 fine-tuned on pickleball footage, same resolution
3. TrackNet-family architecture — **fallback, not default**

**Consequences.** Phase 3 gets substantially cheaper and less risky: rung 1 needs no labels and no training at all. TrackNet stays specified in case rungs 1–2 miss the boundary-error target, but is no longer assumed. This also strengthens ADR-006 — the entire disagreement turned on resolution.

---

## ADR-006 — Never downscale to 640×640

**Date:** 2026-07-30 · **Status:** accepted · **reinforced by the ADR-005 revision**

**Context.** The original plan resized frames to 640×640 "for inference speed." At 1080p the ball is 6–15 px; that downscale leaves 2–3 px, and it also breaks aspect ratio.

**Decision.** Crop to the court region and run at higher resolution, or use sliced inference. Players survive a downscale; the ball does not.

**Consequences.** Higher per-frame cost, offset by running on far fewer frames (ADR-012). Prior art puts a number on this: Tolone measures ball detection going from ~60% at 640 to ~100% at 1280. The entire ADR-005 disagreement turned out to be about this one parameter.

---

## ADR-007 — Calibrate the court by hand, once

**Date:** 2026-07-30 · **Status:** accepted

**Context.** The original plan trained a `yolov8n-pose` model to locate the 12 court intersections, requiring its own labeled dataset. But the camera is fixed by product constraint — the court never moves in frame.

**Decision.** Click the 12 intersections once per mount, store the calibration to JSON, reuse it for every session.

**Consequences.** Roughly 90 seconds of human time replaces ~2 weeks of labeling and training. Deletes an entire dataset. Revisit only if multi-court generalization is ever promoted from deferred — that is the one scenario where a keypoint model earns its cost.

---

## ADR-008 — No player tracking (ByteTrack) in the prototype

**Date:** 2026-07-30 · **Status:** accepted

**Context.** The original plan used ByteTrack to assign persistent IDs to players.

**Decision.** Cut it. Rally detection does not need to know which player is which.

**Consequences.** In doubles, IDs would swap on every crossing and net occlusion anyway, so little is lost. Revisit when per-player statistics become a goal — that feature needs tracking *and* re-identification across occlusions.

---

## ADR-009 — Ground-plane projection applies to feet only

**Date:** 2026-07-30 · **Status:** accepted

**Context.** The original plan mapped all detected entities to court coordinates through the court homography. A homography maps a *plane*. An airborne ball projected through a ground-plane homography yields a meaningless coordinate whose error grows with the ball's height.

**Decision.** Project only player foot positions (bounding-box bottom-center) to court space. Detect ball bounces from trajectory curvature in image space instead.

**Consequences.** Any future feature needing true 3D ball position (shot classification, line calls) requires a second camera or a ballistic model. Noted so nobody assumes court-space ball coordinates are available.

---

## ADR-010 — Rally boundaries come from a debounced state machine

**Date:** 2026-07-30 · **Status:** accepted

**Context.** The original heuristics were "rally ends when ball velocity reaches zero" and "when tracking drops for > 2 s." The first is never observable — the ball is lost long before it stops. The second fires constantly mid-rally on ordinary detection dropouts, splitting single rallies into several.

**Decision.** An explicit state machine with hysteresis: separate enter and exit thresholds, a sustained-signal requirement before arming, and a cooldown that can recover mid-rally rather than terminating. Detail in `TECH_SPEC.md` §6.

**Consequences.** Four tunable parameters instead of one threshold, all of which must be fit on the dev set only (ADR-016).

---

## ADR-011 — Ball tracking is gated on the coarse tiers falling short

**Date:** 2026-07-30 · **Status:** accepted

**Context.** Ball tracking is the most expensive component — a custom training run, new labels, and per ADR-014 the only stage that cannot run locally at full scope.

**Decision.** Phase 3 is entered only if Phases 1–2 miss the PRD's detection targets. If audio and player motion suffice, ball tracking never gets built.

**Consequences.** Total timeline swings between 2.5 and 4.5 weeks. Requires the discipline to actually stop when the numbers pass, rather than building the interesting part anyway.

---

## ADR-012 — Local coarse pass, cloud only for what needs it

**Date:** 2026-07-30 · **Status:** accepted

**Context.** A 2-hour session is ~2.7 GB. Uploading all of it to cloud compute is often slower than the processing, and ~60% of it is dead time nobody needs to process.

**Decision.** Run T0 locally on the full recording. Upload only candidate segments (~40%) if a later tier needs a GPU. Cut and render locally from the original full-quality file.

**Consequences.** Frame budget drops from ~216,000 to ~80,000, and upload volume by more than half. Adds a stage boundary and a caching requirement. Largely superseded in practice by ADR-014 — most tiers turn out to run locally anyway.

---

## ADR-013 — Do not stream live to cloud compute

**Date:** 2026-07-30 · **Status:** accepted · **scope narrowed by ADR-024**

> **Scope note.** This ADR rejects **live streaming** specifically. It does *not* reject recording locally and uploading afterward — that is a different architecture and ADR-024 accepts it for venue deployment.

**Context.** Considered streaming the camera's feed directly to a cloud GPU over the network.

**Decision.** Rejected. Capture to a local file with `ffmpeg`, segmented for crash safety; process afterward.

**Consequences.** Four reasons, each sufficient on its own:

1. **Cost inverts** — streaming means transporting and processing 100% of the footage and renting the GPU for the full session wall-clock, roughly 3–8× the cost for a worse result.
2. **Exposure** — reaching the camera from outside the LAN means exposing a consumer camera's stream to the internet, publishing a live video feed of a public court.
3. **No recovery** — a local recording survives a network hiccup or a preempted cloud session. A live stream doesn't; those two hours are gone.
4. **Loses lookahead** — deciding a rally *ended* requires seeing what happens after it. Batch gets this free; live forces causal-only decisions.

---

## ADR-014 — MacBook Air M2 runs everything except ball tracking

**Date:** 2026-07-30 · **Status:** accepted

**Context.** Target machine is a fanless MacBook Air M2. Two properties matter: a hardware media engine (H.264 encode *and* decode), and a GPU reachable from PyTorch via Metal plus a Neural Engine reachable via CoreML.

**Decision.** Run capture, T0, T1, and rendering locally. Send only ball-tracking *training* to free cloud GPU (Kaggle).

**Consequences.** Rough estimates, to be replaced by Phase 0 measurements:

| Stage | On the M2 | Notes |
|---|---|---|
| Decode + encode | Fast | Hardware media engine; the codec-bound bottleneck largely disappears |
| T0 motion + audio | ~10–15 min per 2 h session | Frame differencing is a few seconds; decode dominates |
| T1 players | ~3–6 min | Requires sampling at ~2 fps and CoreML on the Neural Engine, not Metal |
| T2 ball, full rallies | ~2 h, thermally throttled | Exceeds the runtime budget on its own — drove ADR-015 |

Fanless means sustained loads throttle; add 20–40% to any peak figure.

---

## ADR-015 — Ball tracking runs only in windows around boundaries

**Date:** 2026-07-30 · **Status:** accepted

**Context.** Ball tracking has no temporal sampling lever. Motion energy and player position are slowly varying and can be sampled at 2–5 fps; a 3-frame trajectory model needs *every consecutive frame* by construction. That is what makes it ~100× more expensive than player detection — not model size. At full scope it is ~86,000 frames and ~2 hours on the M2, which alone breaks the runtime budget.

**Decision.** Run it only in ±3 s windows around already-detected rally boundaries — its sole job is tightening timestamps, and detection already works without it.

**Consequences.** ~14,000 frames instead of ~86,000: about 6× cheaper, ~16 min on the M2, and the whole pipeline stays local. Gives up mid-rally ball trajectory, which nothing in scope uses. Full-rally tracking is reserved for whenever shot classification is promoted.

---

## ADR-016 — Build the eval sets before building anything else

**Date:** 2026-07-30 · **Status:** accepted

**Context.** The original plan contained no success metric — no claim in it was falsifiable. Its first two weeks were labeling data for models that ADR-005 and ADR-007 later cut.

**Decision.** Phase 0 labels three sets — a locked acceptance set, a tuning set, and a low-light set — and stands up the eval harness against a hand-written stub before any detector exists. Rally intervals only; a few seconds of labeling each.

**Consequences.** About an hour of work, and it is what makes every subsequent claim checkable. Requires never tuning on the acceptance set, which is easy to violate accidentally and is the quiet high-impact risk in the PRD.

---

## ADR-017 — Two artifacts: a ranked reel and a complete cut

**Date:** 2026-07-30 · **Status:** accepted

**Context.** The original summary promised a reel of "the best moments" while its logic produced *every* rally — two different products described in one document. Then a hard requirement landed: output must be under 10 minutes. A 2-hour session holds 25–40 minutes of live play, so cutting dead time alone cannot reach 10 minutes. Selection is mandatory, which promotes ranking from deferred into the prototype.

**Decision.** One detection pass, two renders: a ranked reel under budget, and the complete cut. They differ only in a selection stage.

**Consequences.** Costs ~30 lines and keeps the study-play use case instead of trading it away. Requires detection and selection metrics to be measured separately (ADR-018).

---

## ADR-018 — Detection and selection are measured separately

**Date:** 2026-07-30 · **Status:** accepted

**Context.** With selection in the pipeline, a rally can be absent from the reel for two very different reasons: it was never detected, or it was detected and deliberately dropped to fit the budget.

**Decision.** Detection metrics are computed on the complete rally list, before selection. Selection metrics are computed on the reel. Never combined.

**Consequences.** Measured together, recall would silently absorb budget decisions and stop meaning anything. The complete list is retained in the output regardless of what's selected, so re-running selection with different weights never requires re-running detection.

---

## ADR-019 — The ranker stays deliberately dumb

**Date:** 2026-07-30 · **Status:** accepted

**Context.** Selection needs a rally score. A learned or preference-validated ranker would need pairwise human judgments and a model — weeks of work, and pointless if detection turns out not to work.

**Decision.** Three hand-weighted features already produced by detection: rally duration, impact count, peak motion. No new model, no new labels.

**Consequences.** Every quantitative metric can pass on a reel that's boring — the highest-impact risk nothing in the metrics catches. Mitigated by making the subjective gate a hard gate. Preference-validated ranking is the first deferred item to revisit.

---

## ADR-020 — Chronological order in the reel

**Date:** 2026-07-30 · **Status:** accepted

**Context.** Selection produces rallies ranked by score. They could be rendered in that order.

**Decision.** Re-sort chronologically before rendering.

**Consequences.** Score order produces a reel that jumps around the session with no narrative and inconsistent light. Chronological is what makes it watchable. Whether building to a climax beats chronological is open question #5 — worth one experiment, not now.

---

## ADR-021 — Benchmark prior art before building a detector

**Date:** 2026-07-30 · **Status:** accepted

**Context.** A survey turned up several open pickleball CV projects (`TECH_SPEC.md` §2). One of them — vinod-polinati, MIT licensed, ~200 lines — implements roughly Phases 1–2 of this plan: YOLO ball detection, filtering, a binary ball-present timeline with gap tolerance, and FFmpeg clip extraction. None of them publishes a single accuracy number.

**Decision.** Phase 1 begins by running existing implementations against `eval-set-A` and scoring them with our harness, **before** writing a detector.

**Consequences.** A day of work with two good outcomes: it performs well and two weeks are saved, or it fails and we know precisely how, with a baseline to beat. The eval harness (ADR-016) is what makes this possible — it is the thing these projects lack, which is a reasonable sign it was the right first build.

Risk: temptation to adopt an unmeasured implementation because it exists. The harness result governs, not the README.

---

## ADR-022 — Ball *presence* may be a sufficient rally signal

**Date:** 2026-07-30 · **Status:** accepted (as a hypothesis to test)

**Context.** This plan assumed rally detection needs good ball *tracking* — trajectory, velocity, bounces. vinod-polinati instead builds a binary "is a ball visible this frame" timeline and applies gap tolerance. Detection quality barely matters, because occasional misses are bridged by the same debouncing the state machine already does.

**Decision.** Treat ball presence as a candidate feature in the fusion score, alongside audio onsets and motion energy — not as a separate tier requiring trajectory quality.

**Consequences.** Substantially weakens the requirement that motivated ADR-005, and reinforces the ADR-011 gate: full trajectory tracking may never be needed for rally detection at all. Trajectory is still required for tight *boundaries* (ADR-015) and for any future shot classification.

---

## ADR-023 — ONNX is the canonical model exchange format

**Date:** 2026-07-30 · **Status:** accepted

**Context.** Local inference was specified as CoreML on Apple Silicon. That is a dead end anywhere else, and it entangles the training framework with the deployment target. Separately, TensorFlow's Metal plugin has documented problems — GPU slower than CPU on small models, unfused op fallbacks, correctness bugs in some layers.

**Decision.** Train in whatever framework the reference implementation uses, export to **ONNX**, then convert per platform: CoreML on Apple Silicon, DirectML or OpenVINO on Windows, TensorRT on NVIDIA. Accelerator selection is a config key (`hwaccel`, `inference_backend`), never hard-coded.

**Consequences.** The training framework becomes an implementation detail of whichever repo we fork — the TensorFlow-versus-PyTorch question disappears. ~20 lines of abstraction now, versus a rewrite later. Prefer PyTorch ports where available anyway: its Metal support is more mature than TensorFlow's.

---

## ADR-024 — Upload-then-process is accepted for venue deployment

**Date:** 2026-07-30 · **Status:** accepted (post-prototype; not built now)

**Context.** Venue deployment would mean unknown, varied Windows hardware — no reliable accelerator, no consistent runtime. Uploading recordings to cloud compute removes hardware variance entirely: the venue machine only records and uploads, which any CPU can do.

This is **not** what ADR-013 rejected. Three of that ADR's four objections don't apply: nothing inbound is exposed, the local recording survives network failure, and processing stays batch so lookahead is preserved. Only the cost objection carries over, and tiering mitigates it.

**Decision.** Accepted as the architecture *if* venue deployment happens. Not built during the prototype.

**Consequences.**

- **Bandwidth becomes the ceiling, not compute.** ~2.7 GB per 2-hour session; a 4-court venue generates ~43 GB/day, roughly 5 hours of saturated 20 Mbps uplink. Beyond ~6 courts it stops working.
- **The tiering already fits:** cheap CPU workers run T0, GPU workers run T1/T2 on candidate segments only. NFR2 becomes a cost lever rather than a laptop constraint.
- **Privacy posture inverts** — this contradicts the prototype's local-only default and becomes a work stream: encryption, retention with hard deletion, per-venue isolation, consent signage, a data processing agreement.
- **It makes you a service operator** — queue, workers, auth, monitoring, result delivery. All currently out of scope (ADR-001).
- **Preferred variant:** put capture *and* T0 on a small dedicated box you control (~$100–200 mini PC or Pi) rather than the venue's PC. Cuts upload and cloud compute ~60%, keeps most footage in the building, and removes the variable hardware instead of routing around it.

---

## ADR-025 — Frame rate is fixed at 30 fps, and that also caps exposure

**Date:** 2026-07-30 · **Status:** **revised 2026-07-30** (see revision note)

**Context.** Earlier drafts required "1080p at 30 fps, set explicitly and verified," on the strength of a spec sheet reading *default 15 fps, max 30 fps*.

**Original decision.** Recorded that the C200 exposes no frame-rate control, that the camera chooses based on light, and that preflight should therefore measure rather than assert — with the pipeline branching on the observed rate.

### Revision — the rate is configurable and has been fixed at 30

The camera **does** expose the control. It is set to 30 fps and does not vary. The premise of the original entry was simply wrong.

**Revised decision.** 30 fps is a fixed property of the capture setup. Preflight **confirms it once** rather than branching on it, and the 15 fps degradation path is retired.

Two consequences follow, and the second is the interesting one:

**1. A fixed rate converts a timing failure into an image-quality failure.** If light is inadequate the camera can no longer drop to 15 fps; it must raise gain instead. That is a much better failure mode. Noise degrades detection gradually and is a detector problem. A varying frame rate silently corrupts every timestamp and is a *correctness* problem — the kind you discover weeks later when boundaries drift for no visible reason.

**2. Locking 30 fps puts a floor under the shutter speed.** A camera cannot expose longer than its frame interval, so the worst case is now 1/30 s rather than the 1/15 s that 15 fps would have permitted. This is a **partial mitigation of ADR-002** — it does not deliver the ~1/500 s that daylight ball tracking wants, but it bounds how bad the smear can get, and it does so without any shutter control. The frame-rate setting is an indirect exposure control.

**What survives from the original entry** — both are cheap and remain good practice regardless:

1. **Timestamps come from PTS, never `frame_index / fps`.** Costs nothing, and removes a whole class of silent drift.
2. **Temporal parameters are configured in seconds and converted at runtime.** Never hard-code frame counts. Prior art bakes in "0.6 s = 18 frames @ 30 fps," which breaks the moment anything about the capture changes.

**Consequences.**

- **Trajectory refinement is available again** if it is ever wanted (§5.3.2 ladder). At 30 fps the ball moves 2–3 ft per frame, which is tractable for velocity-predicted association. Not currently needed — trajectory is out of scope — but the door is open rather than closed by hardware.
- Compute is unchanged. Motion samples at 5 fps and players at 2 fps, so neither cares about the source rate; only trajectory needs every frame.
- Preflight keeps the PTS-delta histogram, but as a **one-time confirmation in Phase 0**, not a per-session gate. Confirm once, then stop thinking about it.
- The ADR-029 shopping-list line "stated, stable frame rate" is satisfied by the current camera. ADR-002's shutter problem is *mitigated but not solved* — lighting remains the binding constraint.

---

## ADR-026 — Detect dead time, not rallies

**Date:** 2026-07-30 · **Status:** accepted

**Context.** With audio demoted (ADR-004) and trajectory dropped, detection rests on video. The obvious approach is to score "rallyness" positively — high motion, players moving, ball around — and threshold it. Every one of those is a matter of degree, and thresholds on degrees are exactly what overfits to a single session (the standing high-likelihood risk).

Dead-time markers, by contrast, are **discrete and geometric**, and a calibrated fixed camera sees them cleanly.

**Decision.** Invert the logic. Detect dead-time events, union them into a mask, and take rallies as the complement filtered by minimum duration.

| Dead-time event | Why it is reliable |
|---|---|
| A player crosses the net line | Never happens during a point |
| A player leaves the court polygon | Ball retrieval, towel, drink |
| Ball held — ball box inside a player box > 0.5 s | A ball in play is never attached to a body |
| All players stationary > 1.5 s | Score discussion, waiting |
| Fewer than N players in court | Between games |

This is also how a person does it: you don't watch for a rally starting, you notice when play stops.

**Consequences.**

- The state machine's job changes from thresholding a fuzzy score to smoothing a mostly-binary mask. Far fewer parameters, far less to overfit.
- Detection quality now depends on **player detection and court calibration**, not on ball quality — which suits a fixed, hand-calibrated camera.
- **Validate before building** (`EXPERIMENTS.md`): measure how often each dead-time event fires *during* a labelled rally. Net crossings and court exits must be near zero. If detection noise or occlusion makes them fire, the inversion is unsound and positive scoring returns. One hour of work; do it before writing the segmenter.
- Near-player occlusion from a baseline camera will drop player counts spuriously, so the count test needs tolerance rather than strictness.

---

## ADR-027 — Where audio is used, gate it on video motion

**Date:** 2026-07-30 · **Status:** accepted

**Context.** Audio and video fail in opposite directions. Audio has excellent temporal precision — an impact transient is sharp to within tens of milliseconds — but no spatial selectivity. Video is spatially confined to the court but temporally smeared, especially when sampled at 2–5 fps.

**Decision.** Count an audio onset as a real impact only when there is simultaneous motion in the court ROI. Video decides *where*, audio decides *when*.

**Consequences.** Adjacent-court impacts are rejected because nothing moved on our court, which addresses the main objection in the ADR-004 revision. Costs a couple of lines on top of features that already exist. Audio's role becomes boundary refinement — the same role trajectory was going to play before it was dropped (ADR-022), so the pipeline has two independent ways to sharpen boundaries and needs neither.

---

## ADR-028 — Player geometry is the primary detector

**Date:** 2026-07-30 · **Status:** accepted

**Context.** ADR-004 removed audio from the lead role and ADR-026 changed what is being detected. The tiering needed to follow.

**Decision.**

```
T0'  motion energy only          → coarse pre-filter, skips dead stretches
T1'  player detection + geometry → dead-time events → segmentation   [PRIMARY]
T2'  ball presence               → refinement, optional
```

Two features carry most of the discrimination, and both are stronger than raw motion magnitude:

- **Direction-reversal rate of player velocity**, in court feet via the homography. Walking to retrieve a ball is smooth and unidirectional for seconds; rally movement reverses constantly — split-step, lateral, forward-back. Counting sign changes separates them, where raw motion magnitude conflates "playing hard" with "walking briskly."
- **Ball side-alternation.** Detected left of the net at *t*, right at *t+k* means play is in progress. A weak trajectory in the only dimension that matters, free on top of presence detection.

**Consequences.**

- Player detection now runs across the whole session rather than on candidates. At 2 fps that is ~14,400 frames for a 2-hour session, roughly 10–16 min on the ANE — still inside the runtime budget.
- **Boundary precision is what is lost.** Video at 2 fps gives ~500 ms granularity, making the 1.0 s target tight. Mitigated by re-running detection at full frame rate in ±3 s windows around boundaries — the same trick as ADR-015, transferred.
- **New systematic false positive: courtesy returns.** After a point, someone taps the ball back to the server, producing a net crossing, a side-alternation, and a motion burst. This happens after *every* point, so it is systematic rather than rare. Mitigation: require ≥ 2 ball side-alternations plus minimum duration — a real rally has several crossings, a courtesy return exactly one.
- Warm-up remains indistinguishable from play by every signal here. Accepted, not solved.

---

## ADR-029 — Camera selection criteria; standalone operation is the hard constraint

**Date:** 2026-07-30 · **Status:** accepted

**Context.** Two cameras have now been evaluated, and the criteria were re-derived from scratch both times. Given that the C200's shutter behaviour (ADR-002) and uncontrollable frame rate (ADR-025) are both unresolved, another camera evaluation is a matter of when, not if. Writing the checklist down once is cheaper than re-deriving it.

**Decision.** A camera must satisfy these to be viable for the prototype:

| Requirement | Why | Source |
|---|---|---|
| **Standalone operation** — no NAS, cloud, or hub in the recording path | Capture happens at courts with no network back to base. This is the hard filter. | CC400W evaluation |
| Local capture: microSD **or** direct RTSP to a laptop | Same | ADR-013 |
| **Fast minimum shutter, ideally controllable** | The actual cause of ball blur — not frame rate | ADR-002 |
| Stated, stable frame rate | The C200 chooses for you and won't say what it picked | ADR-025 |
| FOV matched to the intended mount distance | A very wide lens from a baseline mount compresses the far court badly | CC400W evaluation |
| Power available at the court | Battery or a reachable outlet | — |

**Not on the list: audio.** It would have been critical three revisions ago; ADR-004 removed it as a dependency. Its absence here is a small piece of evidence that the tiering is doing its job.

### Worked example — Synology CC400W, rejected for the prototype

Evaluated 2026-07-30. Strong on paper: 2560×1440 @ 30 fps, published shutter range 1/16000–1/30 s, F2.0, RTSP + ONVIF, built-in mic.

**Rejected because it operates only through Surveillance Station**, which fails the standalone requirement — there is no network path from a pickleball court to a NAS at home.

Two further findings worth keeping:

- **Resolution gains can be cancelled by field of view.** Its 2.12 mm lens gives 125° horizontal FOV. Mounted where the C200 sits, the court occupies less of the frame, and severe foreshortening from a baseline position could leave the far-baseline ball at ~3–4 px — *smaller* than on the 1080p C200. More megapixels do not help when the far half of the court is compressed into a narrow band. Judge cameras on **pixels-on-ball at the far baseline**, not sensor resolution.
- **A published shutter range is a checkable spec.** The CC400W states 1/16000–1/30 s; the C200 states nothing. When shopping against ADR-002, this is the line to look for.

**Consequences.** If Phase 0 shows the C200's shutter behaviour is fatal, this table is the shopping list and the far-baseline pixel calculation is the acceptance test. Separately, **CC400W + Surveillance Station is a good fit for venue deployment** (ADR-024) — fixed mount, wired power, continuous NAS recording, which is exactly the dedicated-capture-box shape that ADR describes. It is a "not for the prototype," not a "no."

---

## ADR-030 — Use wallclock timestamps, not camera RTP timestamps, for RTSP capture

**Date:** 2026-08-04 · **Status:** accepted

**Context.** RTSP capture testing over wifi showed intermittent frame drops — one test captured 113 of 900 expected frames. The TP-Link camera's RTP timestamps proved unreliable and non-monotonic, which compounds the problem of handling dropped frames downstream. Follow-up measurement (n=4 captures, 8–39 s, counting decoded frames) put *typical* delivery at 90–96% of expected @30fps — so the 113/900 (~12.5%) case is the intermittent worst run, not the norm. Loss is bursty (isolated stalls of ~1–4 s), not a steady low rate, and all four were short captures on a network measuring 6–11 ms ping / 0% loss at the time — congestion or a full 2-hour session could still be worse.

**Decision.** Pass `-use_wallclock_as_timestamps 1` to ffmpeg on capture, rather than trusting the camera's RTP timestamps.

**Consequences.** Timestamps reflect local receive time instead of camera-side timing, consistent with PTS already being the source of truth (ADR-025) and never `frame_index / fps`. Does not fix the underlying frame drops — that's ADR-032 — but stops bad timestamps from silently corrupting downstream analysis. **Caveat, observed live:** even with the flag set, ffmpeg still logged `Timestamps are unset in a packet for stream 0` while writing the MKV. The output probed cleanly (PTS present, gaps measurable) so it didn't bite, but the flag isn't fully overriding the muxer path this ADR assumes — verify before trusting it for a real session.

---

## ADR-031 — Clean-stop requirement for recordings

**Date:** 2026-08-04 · **Status:** accepted

**Context.** Hard-killing an ffmpeg capture process (e.g., via `timeout`/SIGKILL) risks corrupting the output container — observed with the pcm_alaw audio codec in an MKV wrapper.

**Decision.** Always stop recordings cleanly: use ffmpeg's own `-t <duration>` flag to end automatically, or send SIGINT and let ffmpeg finalize the file. Never externally hard-kill the process.

**Consequences.** Slightly less flexible for ad-hoc early stops — must send SIGINT, not SIGKILL. In exchange, output files are reliably valid and playable; an external hard kill was observed to corrupt the MKV container.

---

## ADR-032 — Prefer local microSD recording over wifi/RTSP capture, once available

**Date:** 2026-08-04 · **Status:** accepted

**Context.** Wifi RTSP capture testing showed intermittent, severe frame drops (113/900 frames in one test) — a network-reliability problem that timestamp handling (ADR-030) and clean stops (ADR-031) don't fix.

**Decision.** Once the camera has a card installed, prefer recording locally to microSD over pulling RTSP to the Mac. This removes the network-reliability dependency entirely.

**Consequences.** Requires a manual pull/export step after each session — this was previously rejected for the Tapo C200 (`TECH_SPEC.md` §1.2) for different reasons (no certainty about frame rate/audio actually written). The trade-off may differ for this camera; worth re-evaluating card size (PRD §9) and export path once hardware is in hand. Wifi RTSP remains the fallback where local recording isn't available.

---

## ADR-033 — Hybrid local/cloud split for future stats/identity features

**Date:** 2026-08-04 · **Status:** accepted (post-prototype; not built now)

**Context.** Any future score-tracking, player-tracking, or per-player-stats feature (PRD §10, deferred) will eventually raise the question of where data lives. The prototype's privacy stance (PRD §6) is local-only by default.

**Decision.** If these features are ever built: raw video and all detection/inference stay local, always. Only small, consented, non-video data — player profiles, aggregate stats — are candidates for cloud sync, and only with explicit opt-in.

**Consequences.** Keeps the highest-risk data — video of people who haven't consented — off the network categorically, rather than relying on per-feature judgment calls later. Non-video stats sync is deferred design, not a commitment; this just fixes the boundary in advance.

---

## ADR-034 — Check-in/opt-in identity linking over biometric re-identification

**Date:** 2026-08-04 · **Status:** accepted (post-prototype; not built now)

**Context.** Cross-session player identification, needed for any longitudinal stats, requires some form of re-identification. Biometric re-ID (face or gait recognition) is in direct tension with the "no face recognition ever" stance (PRD §6), which is intended to cover non-consented re-identification generally, not just literal facial recognition.

**Decision.** If cross-session identification is ever built, use an opt-in check-in mechanism — a QR code scan or name selection at session start — or a visual marker (wristband/pinnie) for within-session linking, instead of any biometric re-ID.

**Consequences.** Anonymous within-session tracking is unaffected (ADR-008) — it needs no identity linking at all. Cross-session identification becomes opt-in and revocable rather than automatic, at the cost of requiring active participation from players. No biometric data is ever collected.

---

## ADR-035 — Order-independent court calibration

**Date:** 2026-08-06 · **Status:** accepted

**Context.** `calibrate.py` required the 12 court points to be clicked in the tool's prompted sequence (corners → kitchen lines → centerline). A natural near→far clicking order silently mismatched clicks to labels and produced a garbage homography — **28.2 ft reprojection RMSE on correctly-placed clicks**. Click order is an error-prone constraint, and it gets worse anywhere a non-expert calibrates.

**Decision.** Make calibration order-independent. The tool fits a homography from convex-hull corner candidates (trying all orderings), matches the remaining clicks to court points by minimum reprojection error, then resolves the court's near/far and left/right symmetry using the behind-baseline framing (near baseline lower in the image; near-left left of near-right). Points may be clicked in any order.

**Consequences.** Removes an entire class of calibration error — the same 28-ft mis-ordered clicks now yield 0.36–0.42 ft. Assumes the four corners lie on the convex hull (true for any full-court view above the feet-visible elevation) and a standard, non-mirrored behind-baseline camera to fix left/right. A perfectly symmetric projection is ambiguous in principle, but real cameras break the symmetry. `compute_calibration` is split out of the GUI and covered by a synthetic round-trip test plus the real mis-ordered clicks as a fixture.

---

## ADR-036 — Detection runs in court coordinates; calibration absorbs camera pose, not occlusion

**Date:** 2026-08-06 · **Status:** accepted

**Context.** Different courts mount the camera at different heights and positions, so the court's image points differ court by court. Does that break a shared detection model across courts?

**Decision.** Run all detection logic in **court coordinates** (feet, top-down), never raw pixels. Detect players off-the-shelf in pixels, take the **foot point** (bottom-centre of the box), and project it to court coordinates via that court's calibration. Dead-time markers and all geometry are computed in court space.

**Consequences.** Per-court calibration absorbs camera elevation and position, so one model generalises across courts without retraining — "player at the kitchen line" is the same court coordinate everywhere. What calibration does **not** normalise: occlusion (a lower camera hides far players more) and, later, ball parallax (the ball is off the ground plane). So a minimum elevation must be enforced (PRD §6, ≥ 8 ft, feet visible); above it, elevation is a calibration detail, below it occlusion breaks detection regardless of the homography. Ties to the multi-venue architecture in `STRATEGY.md` §4 (universal model in court-normalised space + per-venue calibration).

---

## ADR-037 — Two-sided live/stopped evidence; no marker decides alone

**Date:** 2026-08-06 · **Status:** accepted

**Context.** ADR-026 detects dead time and takes rallies as the complement. But several of its dead-time markers are **context-ambiguous** — they also fire during *live* play. Chasing a lob or a wide shot trips "player left the court" mid-rally; a dink exchange trips "all players stationary" while the point is very much on. A single geometric marker cannot separate "walked off between points" from "sprinted off-court to return a lob."

**Decision.** Keep dead-time inversion as the backbone, but make it two-sided: maintain a **live-play marker list alongside the stopped-play list**, and have the segmenter **weigh live evidence against stopped evidence** per time window. No single marker flips the state; an ambiguous stopped-marker is overridden when live markers corroborate.

- *Stopped-play (dead time):* net-line crossing · ball held/stationary · casual low-energy walking · left the play envelope **and stayed** · players clustered facing each other · sustained stillness in relaxed posture.
- *Live-play (rally ongoing):* ball in fast flight / crossing the net · high player motion (sprint / lunge / backpedal / direction reversal) · athletic ready stance facing the net at kitchen/baseline · recent paddle swing · all four players engaged.

The two hard cases resolve by pairing: a **lob chase** fires "left court" (stopped) but high motion + ball-in-flight (live) win; a **dink** fires "stillness" (stopped) but engaged kitchen stance + ball-crossing (live) win.

**Consequences.** More robust than pure inversion, at the cost of more signals to combine (persistence + corroboration, not raw counting). The two hardest cases split on motion: **lobs are high-motion** (caught without the ball), **dinks are low-motion** — so the cleanest "still live" signal for a dink is the **ball**, which means ball presence may be needed earlier than "just a refinement" for the dink case specifically. Position/pose may suffice (kitchen ready stance ≠ relaxed dead-time posture) — Phase 0.6 must measure it, not assume it. This supersedes nothing in ADR-026; it promotes that ADR's §6.2 positive-scoring fallback to a first-class counter-signal. Validation is now two-directional (`EXPERIMENTS.md`): each stopped marker's fire-rate during rallies, and each live marker's during dead time.

---

## ADR-038 — Prove the ball signal in software (and lighting) before any hardware upgrade

**Date:** 2026-08-08 · **Status:** accepted

**Context.** The rally signal is pivoting toward ball net-crossings (EXPERIMENTS.md 2026-08-08). Ball tracking is the hard part — small, fast, and prone to an indoor "smear" (PRD §6) — which raises the question of whether a hardware upgrade (higher-fps/higher-res camera, or more compute) is needed. Jumping to hardware before proving the mechanism in software risks optimizing for an approach that hasn't been shown to work.

**Decision.** Before any hardware spend, prove the net-crossing count in software:
- **The requirement is coarser than full ball tracking** — count net-side↔far-side sign changes from intermittent/noisy detections, not a complete trajectory. Missing frames are tolerable if enough of the arc is caught.
- **Fix the free lever first — lighting.** Indoor smear (§6) is the root cause; test on daylight / well-lit *fixed* footage before buying anything.
- **Only if software + good lighting still fail, then hardware — and camera over compute.** Detection is capture-limited: a higher frame rate (60–120 fps), faster shutter, and higher resolution make a fast ball detectable far more than raw compute does. Dense per-frame ball-detection *compute* is a deployment-scale concern (STRATEGY), not a prototype blocker (it's just slow on the M2, not impossible).

**Consequences.** Avoids premature hardware optimization for an unproven mechanism and keeps the prototype cheap (current camera + better lighting). Records the hardware priority order if it does become necessary: **camera capture quality (fps/shutter/res) first, compute later.** If the target domain is indoor casual venues, camera spec becomes a real product-design lever — but informed by the prototype, not before it.

---

## ADR-039 — Frozen v0 (player) baseline + additive v1 (ball) challenger, compared by the harness

**Date:** 2026-08-09 · **Status:** accepted (v1 direction proposed, pending clean-footage validation)

**Context.** The 2026-08-08 real-footage read (confounded by camera zoom) suggested player activity can't separate casual rallies from active dead-time, pointing at **ball net-crossings** as the rally signal — which would invert ADR-026/028 (player-primary). But the player approach was never *fairly* tested (the footage was compromised), so it must not be discarded.

**Decision.** Keep two approaches side by side, compared by the eval harness against the same labels — non-destructive:
- **v0 (player, frozen baseline):** player detection → court coords → activity markers (`events.py` motion/kitchen) → `segment.py` → `rallies.json`. This *is* ADR-026/028. Left intact; not altered.
- **v1 (ball, additive challenger):** ball detection → net-crossing count → `segment.py` → `rallies.json`. New modules. Uses the **exchange-based rally definition** (a rally = a continuous ball-in-play exchange with ≥ N net crossings, ≥ min duration; the crossing count doubles as the ranking score).
- Both emit the **same `rallies.json` schema** and feed the **same signal-agnostic segmenter**; the harness scores both → a direct v0-vs-v1 number.

**Consequences.** ADR-026/028 are **not revoked** — they define v0. v1 is a proposed challenger; **clean-footage evidence decides primacy** — v1 may supersede v0, v0 may win on clean daylight competitive footage, or fusion may beat both (ADR-022). No work is thrown away. The full v0 loop (tracks → activity → `segment.py` → `rallies.json` → harness) is proven end-to-end. Firming v1 as primary would be an approach-level decision warranting adversarial review.

---

## ADR-040 — Fine-tuning path: yolov8n on own footage → Jetson TensorRT

**Date:** 2026-08-11 · **Status:** accepted (post-demo; not built now)

**Context.** The generic yolov8x "sports ball" detector works well enough for the demo but has two production blockers: (1) too slow for real-time on Jetson Orin (yolov8x ~1 TFLOP/frame); (2) occasional false positives (ceiling lights, heads at low confidence) that the tracker suppresses but doesn't eliminate. Alternative detectors surveyed (PikleYOLO, TrackNet badminton, AndrewDettor) all have blockers on macOS — see EXPERIMENTS.md 2026-08-11.

**Decision.** Fine-tune yolov8n (tiny model, 6 MB) on our own fixed-mount pickleball footage:
- **Dataset:** 1500–2000 labeled frames, sampled at 1 fps across 4–6 sessions. Variety (lighting, players, ball speed) matters more than quantity. Hard cases (ball near net, motion blur) must be included.
- **Labeling:** Roboflow (free tier covers initial runs; no footage upload required for on-premise alternative).
- **Training:** Roboflow Train (free, 3 credits) or RunPod (~$0.10–0.30/run on RTX 3090).
- **Export:** TensorRT `.engine` file exported on the Jetson Orin itself (not on the training machine — Ada GPU TensorRT ≠ Jetson TensorRT CUDA version).
- **Integration:** single `--weights best.pt` flag in `src/cut.py`; no other pipeline changes.

**Consequences.** Unlocks real-time inference on Jetson Orin and near-zero false positives on our specific court. The blocker is clean fixed-mount footage — handheld/zoomed footage produces a model that learns bad camera habits. Do not attempt until a permanent camera mount is installed. AndrewDettor TrackNet-Pickleball is worth re-testing on Jetson (CUDA available) before committing to a full labeling effort — it may already work.

---

## ADR-041 — Interactive net picker as default calibration; --net-y for reuse

**Date:** 2026-08-11 · **Status:** accepted

**Context.** The calibration JSON (`--calib`) approach requires running a separate calibration tool and clicking multiple court landmarks — overkill for a handheld demo. The Hough-line auto-detection (`detect_net_y`) finds the floor service line at ~52px error rather than the net, because the net mesh creates no strong horizontal edge (EXPERIMENTS.md 2026-08-11). A 52px error in a 1080-tall frame degrades crossing detection for shots near the net.

**Decision.** Default to `pick_net_y()`: on first run, show the first video frame in a window with a horizontal guide line that follows the mouse. One click on the net tape records the exact pixel y-coordinate and the pipeline proceeds. Subsequent runs reuse the known value via `--net-y 260` (no window). Modes in priority order:
1. `--net-y <value>` — explicit, fastest, for repeated use
2. `--calib <json>` — full court geometry, for permanent mounts
3. *(default)* — interactive picker, one click, zero setup
4. `--auto-detect` — headless Hough estimate, rough use / CI only

**Consequences.** One-time 5-second step per camera angle instead of a full calibration session. Net_y must be re-picked if the camera moves. The `--calib` path remains the right choice for a permanent fixed-mount production setup where calibration is done once and never repeated.

---

## ADR-042 — Band tuning for dink rallies; separate from fine-tuning

**Date:** 2026-08-11 · **Status:** accepted

**Context.** During a dink rally, both players are at the kitchen line and the ball stays just above the net. In image space the ball's y-position hovers within ±20px of `net_y`. With `band=0`, detection noise causes the ball to oscillate above/below `net_y` within a single shot, registering phantom crossings. If `net_y` is measured slightly low (ball never clearly crosses to the "far" side), the rally is missed entirely.

**Decision.** Tune `--band` empirically per camera angle; it is not a model parameter. Run the pipeline at band=0, 15, 30 on a known dink-heavy clip and compare crossing counts to ground truth. Pick the band that suppresses noise without dropping real crossings. Expected range: 15–30px for a behind-baseline 1080p view.

This is explicitly **not** a fine-tuning concern — even a perfect ball detector needs the right band, because band encodes court geometry (how much y-range the net zone occupies in pixels at this camera angle), not detection quality. Fine-tuning improves detection confidence; band corrects the geometry.

**Tuning order:** net_y → band → fine-tune model → recheck band (usually stable).

**Consequences.** Band is a per-venue, per-mount constant once tuned. Document it alongside `net_y` when a permanent mount is installed.

---

## ADR-043 — Cloud-hybrid architecture: N100 edge box + RunPod cloud GPU

**Date:** 2026-08-12 · **Status:** accepted (post-prototype; not built now)

**Context.** The laptop-only pipeline processes a 13-min clip in ~14–28 min (1.7× faster with CoreML). A venue-scale deployment needs to process a 2-hour session and deliver results within ~30–60 minutes of the session ending. A discussion evaluated: (1) all-local on Mac mini / Jetson, (2) N100 mini PC + cloud GPU for detection, (3) full cloud.

**Decision.** N100 edge + cloud GPU as the production POC shape:

- N100 mini PC (local, ~$150–300): captures full-res → encodes **720p 2 Mbps proxy** (~90 MB / 60 min) → uploads to RunPod serverless
- RunPod GPU worker (~$0.34/hr): runs yolov8x detection on proxy → returns timestamps JSON only
- N100: cuts full-res local footage using returned timestamps → uploads highlight to S3 → delivers via LINE Messaging API

The **proxy video trick** is the key: send 720p for detection instead of full-res (~750 MB / hr), cutting upload volume ~8×. Timestamps apply to the locally-held full-res copy for cutting.

**Consequences.** Raw footage never leaves the building (privacy preserved). Key risk: measure venue upstream bandwidth before committing — at 2 Mbps required upload, a 50 Mbps venue link supports ~25 courts in parallel. RunPod cost ≈ $0.011/session at prototype scale. For the current POC, the MacBook with CoreML (ADR-044) is used; N100+cloud is the production direction. Ties to ADR-012, ADR-024, ADR-013.

**Update (2026-08-26): the direct-upload-to-serverless mechanism above doesn't fit RunPod's real, documented limits — this was written in 2026-08-12 without checking the API constraints it depends on.** RunPod Serverless caps request payloads at **10MB for `/run` (async) and 20MB for `/runsync` (sync)** (RunPod docs: `serverless/endpoints/operation-reference`, `serverless/workers/handler-functions`, checked 2026-08-26). The ~90MB/60min proxy figure above is 4.5–9× over both limits — a direct single-payload upload of an hour's proxy was never going to work as specified, independent of whether delivery is batch or chunked (`ADR-066`). Even a single 10-minute rolling chunk at the same proxy bitrate (~15MB) is marginal — over `/run`'s limit, under `/runsync`'s — not a safe assumption without testing.

**The fix is to land the proxy in storage first and pass the worker a reference, not the file itself — twice-corrected same day on *which* storage.** Two independent things were being conflated:

1. **RunPod's own built-in S3-compatible gateway** (`docs.runpod.io/storage/s3-api`) is a platform feature scoped entirely to RunPod's own Network Volumes — it lets an S3-compatible client (`aws s3 cp`, boto3, etc.) read/write RunPod's *own* volume storage (mounted at `/runpod-volume` on the worker) using RunPod-issued credentials. It has **no connection to any external S3-compatible provider** — RunPod's docs never mention Cloudflare R2 and confirm no platform-level integration with one. Confirmed directly against RunPod's docs page, not assumed.
2. **That does not mean external S3-compatible storage (Cloudflare R2) can't be used — it means it isn't a RunPod platform feature, it's just normal outbound networking.** A RunPod Pod or Serverless worker is a container with outbound internet access; code running inside it (the worker's own Python handler) can call R2's standard S3 API directly — `boto3.client("s3", endpoint_url="https://<ACCOUNT_ID>.r2.cloudflarestorage.com", region_name="auto", ...)` — with R2's own credentials, no RunPod involvement or integration required. Confirmed against Cloudflare's own R2 API docs (`developers.cloudflare.com/r2/api/s3/api/`): that endpoint format and `region_name="auto"` are real, and R2's S3 API works from any server with outbound internet, no platform-specific requirement.

**Both are real, viable options for the input side — this is a design choice, not a "does it work" question:**

| | RunPod Network Volume | Cloudflare R2 (via boto3 in the worker) |
|---|---|---|
| Mechanism | Platform feature; file appears mounted at `/runpod-volume` | Worker code explicitly fetches the file over HTTPS at job start |
| Tied to RunPod infra/region | Yes — specific datacenters, RunPod pricing (~$0.07/GB/month) | No — independent Cloudflare account |
| Covers output/delivery too (highlight → end user) | No — Network Volumes only exist inside RunPod | Yes — same account, same zero-egress pricing, unifies input and output storage |

R2 is the more architecturally attractive of the two for this project specifically, since it solves both legs (proxy in, highlight out) from one account instead of splitting storage between RunPod's Network Volume and a separate delivery bucket (`ADR-043`'s original plan used plain S3 for that leg).

**Tested end-to-end, 2026-08-26: R2-via-boto3 works.** `boto3` `list_buckets`/`put_object`/`get_object` all succeeded against a real R2 bucket (`test-ingest-runpod`) with real credentials — not simulated. One real, previously-undocumented gotcha found in the process: **Cloudflare does not provision the account's S3-compatible endpoint (`https://<ACCOUNT_ID>.r2.cloudflarestorage.com`) until at least one bucket exists in the account.** With zero buckets, the endpoint fails at the TLS handshake stage — before credentials are even checked, so it looks like a broken account/credential/network problem rather than what it is. Confirmed by direct A/B: identical connection attempt failed consistently (TLS 1.2, TLS 1.3, with/without ALPN, `curl` and raw `openssl s_client` all failed identically) before a bucket existed, and succeeded immediately once one did. Worth remembering — this will look like a mysterious connectivity failure to anyone setting up R2 fresh.

**Second half tested, same day: confirmed from RunPod's actual network, not just the local dev machine.** Spun up a real RunPod pod (`runpod/pytorch` image, RTX 4090, EU-CZ-1 — a CPU-only pod was tried first and cheaper, but hit repeated "no instances available" capacity errors both resuming an old pod and creating a fresh one; the GPU pod succeeded on the first attempt), SSH'd in, installed `boto3`, and ran the identical `list_buckets`/`get_object` calls against the same R2 bucket and object created earlier from the local machine. **Both succeeded, confirming the full input-side path end-to-end: a worker running on RunPod's network can reach R2 directly, with no special network configuration needed.** Pod terminated immediately after (~5 min runtime, real cost ~$0.06). One implementation note for whoever builds this for real: a generic `ubuntu:22.04` image has no SSH daemon running by default — RunPod's own maintained images (like `runpod/pytorch:*`) bundle the startup script that reads `PUBLIC_KEY` and starts `sshd` automatically; a bare Docker Hub image needs that done manually via `dockerStartCmd`.

**Input-side POC is now fully validated, not just designed:** N100/capture device → R2 (tested from a local machine, standing in for the N100) → RunPod worker (tested on RunPod's real network) all confirmed working with real credentials, real network paths, real cloud resources. What's left for a real implementation, not tested here: actually compressing/chunking real footage into the proxy format, wiring this into `pod_infer.py`, and the output/delivery leg (finished highlight → end user).

**Full `cloud_pipeline` run end-to-end for real, 2026-08-26 — the last untested piece (`pod_infer.py` inference on a pod) is no longer untested.** Deliberately fresh test, no reused artifacts: a random 5-minute clip cut from raw, previously-untouched footage (`videos/raw/brickwall-SEMI.mp4`), a *live* calibration the operator clicked through in a real browser session (RMSE 0.166ft), then one real `run_cloud_job.py` invocation start to finish. **Exit code 0.** 13 candidate rally segments detected, both reels produced and playable (209.5s each), ranking scores in the same 0.011–0.850 range as every other scored video this project has produced. Top-ranked clip sent to the operator directly for a real playback check — this project's own rule that a numbers-only verdict isn't sufficient (`feedback_video_review_method`) still applies; mechanical success is confirmed, detection *quality* on this clip is not yet operator-confirmed.

One real, measured number worth recording honestly: **pod inference ran at 29.4fps, wall-clock ratio ~1.02× (essentially real-time)** — slower than the local RTX 2000 Ada's measured 36.2fps for the same masked config (`ADR-065`), despite being pinned to the identical GPU model specifically for consistency. Likely network/disk I/O overhead on the pod, not a GPU difference — not yet root-caused. Neither the local nor the cloud route currently clears `PRD.md`'s ≤0.5× wall-clock target; the cloud route is currently the slower of the two, not faster.

**Root-caused, 2026-08-26 (same day): it's the CPU-side preprocessing, not the GPU and not I/O.** Built a stage-by-stage profiler (`scripts/profile_pod_infer.py`) that times each of decode / preprocess (`cv2.resize` + numpy reshape) / GPU inference / postprocess (contour-finding) separately, over an identical 300-trio budget, run once locally and once on a real freshly-created pod (same GPU type, same weights, same calibration, same clip). Result:

| stage | local (ms/trio) | pod (ms/trio) | delta |
|---|---|---|---|
| decode | 5.53 | 3.33 | pod faster |
| preprocess | 37.25 | 53.29 | **pod +43% slower** |
| GPU infer | 38.28 | 37.76 | ~identical (−1.4%) |
| postprocess | 0.80 | 0.41 | pod faster |

Overall: local 36.6fps, pod 31.6fps on this run (close to the original 29.4fps; some run-to-run variance expected at n=300). **The earlier "likely network/disk I/O" guess was wrong** — decode is a small fraction of the loop on both sides (3–7%) and isn't the bottleneck either way. **GPU inference time is essentially identical**, which is exactly what pinning the pod to the same GPU model (`runpod_pod.py`'s `DEFAULT_GPU_TYPES`) was for — confirms that guarantee holds, not just in theory. The entire gap is in single-threaded CPU preprocessing being slower per-call on the pod, despite the pod nominally having far more vCPUs (48 vs. the local workstation's 16 — `nproc`/`free -h` queried live on the pod). vCPU *count* doesn't help here because `prep3()` runs on one core; what matters is per-core throughput, and RunPod's shared/virtualized hosts give a weaker single-core than a dedicated local workstation. Not investigated further (SIMD/AVX build flags in the `opencv-python-headless` pip wheel vs. local's install, specific host CPU model) — the mechanism is already clear enough to act on if the gap needs closing: the fix, if pursued, is parallelizing or GPU-offloading `prep3()`'s per-frame resize (real headroom exists — the pod's 47 idle vCPUs and the GPU's own idle time between calls), not chasing GPU/network explanations that this measurement rules out. Not pursued today — recorded so the wrong guess doesn't get re-derived.

**Fixed, same day: overlap decode+preprocess with GPU inference on a background thread.** `pod_infer.py`'s loop was fully serial — decode → resize → GPU infer → postprocess, one after another — even though the CPU sits idle during the GPU call and the GPU sits idle during resize. Added a producer thread that decodes+preprocesses the *next* trio into a small bounded queue (`maxsize=3`) while the main thread runs `infer()` on the *current* one; only the scheduling changed, not the per-frame arithmetic or read order. **Verified byte-identical output** against the pre-change version on a 730-frame clip (both locally and on a real pod — `diff` clean both times, including the non-multiple-of-3 tail-frame case), so this is a scheduling fix with zero detection-quality risk, not a numerical change.

**Measured result, real pod, same clip/weights/calib:** **29.4fps → 74.8fps**, a 2.5× win (local also improved, 36.4fps → 66.8fps). Both numbers came from real runs, not the profiler's stage-time arithmetic — the ~56fps ceiling projected from the profiler's separately-timed stages undersold it; some of that is likely the profiler's own per-stage `time.time()` calls adding overhead the real loop doesn't pay, some is ordinary pod-to-pod hardware variance (a different physical host than the profiling run, as usual on RunPod's shared fleet).

**Revisits the rolling-10-min-chunk cadence math from earlier today:** a real 10-min/18,000-frame chunk now takes 18000/74.8 ≈ 241s (~4 min) of inference instead of ~612s (~10.2 min) — comfortably under the 600s chunk budget even before subtracting the ~86s pod-setup tax, which remains unaddressed (still a separate, real question — see the pre-baked-image discussion, not yet built).

**The pre-baked pod image: cold start is real and bad, but caching turned out to be real too — corrected twice in one afternoon, both times by measuring rather than assuming.** Built `cloud_pipeline/Dockerfile` (base image plus `boto3`/`opencv-python-headless`/`tensorflow[and-cuda]==2.15.1`, matching `POD_SETUP_CMD` exactly), pushed to Docker Hub as `tonychu805/pic-vision-tracknet:tf215-cuda118`. The image came out to **17.7GB, with a 4.76GB new layer** (`tensorflow[and-cuda]`'s bundled NVIDIA CUDA wheels) on top of the base — bigger than assumed going in.

*First measurement (one cold pod):* pod-create → ready-to-run-python-imports took **113.4s** — worse than the ~79.6s baseline (13.1s boot + 66.5s `pip install`). Read initially as "reverted, doesn't work."

*Second measurement (5 more pods, created with ~20s gaps over ~10-15 minutes):* every single one beat the cold number, and four of five beat baseline outright: **70.1s, 20.4s, 39.5s, 75.9s, 57.7s — average ~52.7s, a real ~34% win over the ~79.6s baseline.** The image gets cached somewhere in RunPod's pool after the first pull (which physical host, or how broadly, wasn't determined), and subsequent pod creations benefit — this isn't same-host luck on one lucky draw, it held across 5 separate creations.

**Net read:** the ~86s tax is real and payable-once via this image, but the picture isn't fully closed — all 6 measurements happened within about 15 minutes of each other, so whether the cache survives the longer, more realistic gaps between real production jobs (hours, not minutes) is untested. `DEFAULT_IMAGE` has not been switched yet pending that check. Do not re-read the first (113.4s) number in isolation as "doesn't work" — and do not treat the second batch as proof it always works either; both were measured, and the honest state is "promising, gap-persistence unverified."

---

## ADR-044 — CoreML export of yolov8x at imgsz=1280 for Apple Neural Engine inference

**Date:** 2026-08-12 · **Status:** accepted

**Context.** PyTorch/Metal inference of yolov8x at imgsz=1280 measured ~365 ms/frame on the MacBook Air M2, making a 10-fps scan of a 13-min clip take ~70 min — too slow for iteration.

**Decision.** Export yolov8x to CoreML (`yolov8x.mlpackage`, 130.5 MB, in project root) at `imgsz=1280` for the Apple Neural Engine. Pass `--weights yolov8x.mlpackage` in pipeline calls.

**Measured result:** 216 ms/frame ANE vs 365 ms/frame CPU — **1.7× faster**. Export command: `YOLO("yolov8x.pt").export(format="coreml", imgsz=1280, nms=True)`. `imgsz` must match at export and inference (`RuntimeError` otherwise — re-export at 1280 if mismatched). Ties to ADR-023 (ONNX is still the cross-platform canonical format; CoreML is the Apple deployment target).

---

## ADR-045 — `max_ball_px` filter is mandatory; eliminates player-body false positives

**Date:** 2026-08-12 · **Status:** accepted

**Context.** With `conf=0.10` and no size filter, YOLO's `sports ball` class latched onto player bodies (heads/torsos score plausibly at low confidence). The tracker followed players instead of the ball, producing false rallies with no real net crossings. All "players walking, no ball" clips traced to this root cause.

**Decision.** Always set `--max-ball-px` to the measured ball pixel size for the camera geometry. For behind-baseline 1080p handheld footage: ball = 10–21 px; player bodies = 30–60 px → use `--max-ball-px 25`. Also raise `conf` to 0.25 (from 0.10) to suppress the worst player-body hits before the size filter.

**Best working params as of 2026-08-12** (IMG_7652.MOV, 13-min handheld test):
`--conf 0.25 --max-ball-px 25 --band 10 --max-jump 100 --gap-sec 2.0 --sample-fps 10 --weights yolov8x.mlpackage`

**Consequences.** `max_ball_px` is camera-geometry-specific — measure the ball in pixels at the expected distance before setting. `band=10` (±10 px around net_y) suppresses crossing noise from camera jitter; `max-jump=100` rejects position jumps from camera movement. Both work alongside `max_ball_px`. On clean fixed-mount footage with a closer camera, the ball appears larger — increase `max_ball_px` accordingly (e.g. 30–35 px).

---

## ADR-046 — Retire YOLO pipeline; TrackNet/RunPod is the active ball-detection path

**Date:** 2026-08-12 · **Status:** accepted

**Context.** On the rally #3 benchmark window (58–77.5s, IMG_7652.MOV) TrackNet with badminton-trained weights found 25 net-crossings vs YOLO's 5 (5×). On a full 9.4-minute video (IMG_7655.MOV, 36 labeled rallies), TrackNet found 7 matched segments with 5/7 usable after qualitative review. The 5× crossing-count gap on the same footage is too large to bridge with YOLO tuning. TrackNet is CUDA-only and cannot run on the Mac or N100, making RunPod GPU the natural backend — consistent with ADR-043.

**Decision.** Archive the YOLO ball-detection pipeline and make TrackNet/RunPod the default:
- `src/pipeline.py` (YOLO orchestration), `detect_ball`/`detect_candidates` from `src/ball.py` → `archive/`
- `src/tracknet.py` (new) — parses TrackNet `predictions.csv` → rally segments, using the same backend-agnostic `crossing_times`/`cluster_crossings` from `src/ball.py`
- `scripts/pod_infer.py` (new) — runs on the RunPod GPU pod; emits `predictions.csv`
- `scripts/process_footage.py` (new) — local orchestration: `predictions.csv` + video → clips
- `src/cut.py` updated to `cut_rallies_from_predictions`; CLI takes `--predictions`
- `Makefile` gains a `process` target: `make process VIDEO=... CSV=... NET_Y=... OUT=...`

**Consequences.** Inference requires a GPU pod (RunPod, ~$0.28/hr) — no longer runs entirely local. The proxy-video trick from ADR-043 applies: upload 720p for detection, cut full-res locally. The backend-agnostic signal functions (`crossing_times`, `cluster_crossings`, `net_line_y`) are unchanged; they feed TrackNet output the same way they fed YOLO output. The YOLO archive remains recoverable if a future local-inference path (fine-tuned yolov8n on Jetson, ADR-040) outperforms TrackNet on clean footage.

---

## ADR-047 — Ball-first (TrackNet on full video) is the primary segmentation path; player-tracking deferred

**Date:** 2026-08-13 · **Status:** accepted

**Context.** STRATEGY §3 proposed **player-tracking as the foundation, with the ball as a refinement that runs only on selected clips** — justified by two assumptions: ball detection is expensive at full-session scale, and the ball is untrackable in many conditions. Recent results overturn both for our setup: TrackNet on the full video found 25 crossings vs YOLO's 5 on the rally-3 window and 5/7 usable segments on the full 9.4-min IMG_7655 (ADR-046), and cloud GPU (ADR-043/046) makes full-video ball inference cheap enough (~$0.28/hr) that the throughput objection no longer binds. The **built pipeline already runs ball-first on the full video**; the code and STRATEGY §3 currently disagree. This ADR reconciles them.

**Decision.** Ball net-crossing detection (**TrackNet on the full video**) is the primary and current rally-segmentation signal. The v0 player-geometry path (ADR-039; `src/players.py`, `src/events.py`) stays **frozen** — not revoked, not the spine. Player-tracking is **deferred to a later phase**, to be revisited for: (a) movement-analytics second product (STRATEGY §7–8), (b) fusion to sharpen ball-derived boundaries, or (c) a fallback if ball detection proves unreliable on clean fixed-mount footage. STRATEGY §3's "player-first, ball-on-selected-clips" is **superseded as the near-term architecture** (the strategy doc's longer-term framing still stands as an option).

**Consequences.** Full-video ball inference requires a GPU (no local-only path; ties ADR-043/046). The movement-analytics second surface is deferred along with player tracking. The frozen v0 modules stay in-tree but out of the hot path. **Revisit if** the clean-footage benchmark shows ball recall is poor precisely where player geometry would have held, or if full-video ball inference proves impractical at venue scale. Does not unfreeze v0.

---

## ADR-048 — `min_crossings=6` is the one canonical default

**Date:** 2026-08-17 · **Status:** accepted

**Context.** `min_crossings` (the number of net crossings required before a candidate cluster counts as a rally) had drifted to four different values with no single one canonical: `TECH_SPEC.md`/ADR-028 said ≥2 (courtesy-return suppression, a design-intent estimate from before any clean-footage measurement existed); `PROGRESS.md` said ~5; `src/cut.py`'s CLI default was 3; `src/tracknet.py`'s docstring claimed 3 was "validated" (true only for the IMG_7655 run under a different, since-superseded gate). A fresh session reading any one of these first would ship a different rally definition than the last.

**Decision.** `min_crossings=6` is the one canonical default, set in both `src/cut.py` and `src/tracknet.py`. It is not a re-derivation of the ADR-028 courtesy-return estimate — it is the value the 2026-08-16 `court_wedge` sweep on the 33-label IMG_7743 benchmark actually found best: precision 0.29 at recall 20/33 (61%), versus 0.12 at the old default of 3 for the same recall (verified by direct re-run 2026-08-17). See `EXPERIMENTS.md` 2026-08-16 ("capped trapezoid gate works") for the full sweep.

**Consequences.** ADR-028's ≥2 estimate is left as written (append-only) — it recorded the reasoning available at the time, before any clean footage existed to measure against. `TECH_SPEC.md` §5.3.1 now points here instead of restating a number that will drift again. Future re-tuning (e.g. once `PIC-1`'s missed-rally diagnosis or `PIC-2`'s blob-confidence filter lands) should update the default in code first and treat this ADR, not the docstrings, as the place a new value gets recorded.

---

## ADR-049 — A mid-session camera bump invalidates calibration for the rest of the recording; detect it, don't just tune around it

**Date:** 2026-08-17 · **Status:** accepted

**Context.** PIC-1 asked why 13 of 33 labelled rallies on IMG_7743 were missed under every gate shape and threshold tried. Diagnosis (`EXPERIMENTS.md` 2026-08-17) found that 11 of the 13 are not a detection problem at all: **the camera was physically bumped at t≈2859s** (47 minutes into a 67-minute single continuous recording), shifting the net's image position by ~50px. TrackNet kept finding the ball just as well after the bump (41–62% visibility, normal for this footage) — but `net_y=552`, measured once at calibration time, was wrong for the rest of the session, so real net crossings fell short of the threshold and produced almost no crossings. Confirmed by: (1) the miss pattern is a hard boundary in time, not scattered or correlated with rally style/quality; (2) zoomed frames show the net tape sitting ~50px off the calibrated line only after the bump, never before; (3) far-wall signage doesn't move between early and late frames (rules out a tilt, which would move everything), while the near-field net does (the signature of a translation); (4) patching `net_y` for the tail alone recovers recall 0.61→0.85 on the full 33-label set, with no other change.

**Decision.** Treat mid-session camera movement as an expected failure mode to detect, not an edge case to discover after the fact:
- A single calibration is only valid until something bumps the camera. For a ~1 hour continuous recording on a portable mount (not a permanently fixed installation), this is not a rare event.
- Any future capture/processing tooling should include a **calibration-drift check**: periodically (e.g. every few minutes) compare a fixed reference region (the net line, a court corner) against its calibrated position, and flag or auto-split the session when it moves beyond a small tolerance. This is the same category of tooling as the existing frame-count/decode-integrity check in `pod_infer.py` (ADR from the HEVC-corruption fix) — a cheap sanity check that turns a silent, catastrophic failure into a loud, cheap one.
- Until that tooling exists, treat **precision and recall numbers from any session as suspect if the camera might have been bumped** — check for a hard time-boundary in the miss pattern (as done here) before concluding a detection/gating parameter is the problem.

**Consequences.** This reframes the current PIC-1 recall ceiling: it is mostly a **capture robustness problem**, not a model or gating problem — no amount of `min_crossings`/`band`/`court_wedge` tuning on the existing pipeline can fix a wrong `net_y`. The recommended fix (split the session at the detected bump and re-derive calibration for each piece) is not yet built — this ADR records the decision to pursue that direction rather than continuing to tune thresholds against a partially-invalid calibration. A physically stiffer/more secure mount is also worth it independent of software, since one bump silently cost 11 of 33 rallies on this session. Does not change anything about the two remaining pre-shift misses (label#3/#19), which are the unrelated, already-known `gap_sec` boundary tradeoff.

---

## ADR-050 — A precision number is not admissible until its false positives have been reviewed at playback speed

**Date:** 2026-08-18 · **Status:** accepted

**Context.** As of 2026-08-17 the project's headline finding was that precision sat in a tight 0.25–0.29 band across three independent cameras and venues while recall varied widely (0.60–0.86), and the conclusion drawn was that precision must therefore be a property of the pipeline's gating logic rather than of any camera or calibration. That conclusion set the project's direction: stop calibrating, go fix gating.

It does not survive review. On 2026-08-18 the false positives of two videos were cut into clips and judged at real playback speed (`EXPERIMENTS.md`, 2026-08-18 entries). On `pb_draft_cup`, 8 of 15 dead-time "false positives" were real rallies the labels never recorded; the operator marked 11 more, taking the file from 7 to 18 labels. With no change to the predictions, the calibration, the config, or the scoring code, **precision moved 0.27 → 0.59**. On `brickwall` the same review moved precision 0.59 → 0.64 and revealed that 10 of its 18 false positives were *fragments sitting inside real rallies* — the detector had found the rally and split it, so each such rally was charged twice, once as a miss and once as a false positive.

Neither correction involved improving the detector. Both were corrections to how it was being measured.

**Decision.**
- **A precision figure may not be cited as evidence about the detector until the false positives behind it have been reviewed at playback speed.** Until then it is a measurement of the labels as much as of the pipeline. This extends the existing rule that a rally-vs-dead-time call requires playback (`EXPERIMENTS.md`, IMG_7744 review) from individual verdicts to aggregate metrics.
- **Detection metrics are scored against all real play, never a curated subset.** `PRD.md` §5 already required this ("measured on the complete rally list"); the 2026-08-09 habit of curating labels down to "competitive" rallies violated it and is what produced the artefact. Grade ordinary play 2 — never delete it.
- **Report false positives by kind, not as one number.** The three observed kinds have unrelated causes and unrelated fixes: *fragments* of a real rally (clustering parameter), *unlabelled real play* (labelling process), and *genuine junk* — itself two distinct things, phantom crossings from a tossed ball whose image-y crosses `net_y` without the ball crossing the net, and courtesy returns where the ball really does cross during dead time. Aggregating them hides which problem is actually being measured.
- **Raw precision is not comparable across videos of different rally density.** Use the chance-adjusted lift (`EXPERIMENTS.md`, 2026-08-18) when comparing.

**Consequences.** The "precision is pinned at 0.25–0.29" finding is withdrawn as evidence of a pipeline ceiling; both re-measured videos now sit near 0.6. IMG_7743 (0.29) and IMG_7744 (0.25) have **not** been re-reviewed and must not be cited as support for a ceiling until they have — that review is the top priority in `PROGRESS.md`. This does not claim the pipeline is good enough: 7 confirmed junk segments on pb_draft_cup and 2 on brickwall are real errors, and the two junk mechanisms above remain unfixed, with the courtesy return being the same problem named as a risk in `PRD.md` §0.6 and still open as PIC-31. **This ADR records a conclusion reached within a single session, from one operator's relabelling pass, and has not been through adversarial review** — the direction it reverses was itself held with confidence one day earlier.

---


## ADR-051 — ADR-050's label-artefact finding is confirmed on all four scored cameras; treat the pre-2026-08-18 precision ceiling as fully retracted

**Date:** 2026-08-19 · **Status:** accepted

**Context.** ADR-050 (2026-08-18) withdrew the "precision pinned at 0.25–0.29 across cameras" finding after playback review moved `pb_draft_cup` 0.27→0.59 and `brickwall` 0.59→0.64, but explicitly left `IMG_7743` (0.29) and `IMG_7744` (0.25) unreviewed — "the last two data points holding up the ceiling claim" — and named re-reviewing them the top priority in `PROGRESS.md`.

That review is now done (`EXPERIMENTS.md`, 2026-08-19). All 78 outstanding detector-only candidates across IMG_7743 pre-bump, IMG_7743 post-bump, and IMG_7744 were graded at playback speed; labels grew from 33→53 (IMG_7743) and 10→20 (IMG_7744). Rescoring at the shipped config moved precision 0.29→0.44 (IMG_7743 combined) and 0.25→0.54 (IMG_7744) — same direction, same order of magnitude, as the two videos ADR-050 already covered. No exception showed up on a fourth camera the way it might have if the earlier finding had been specific to `pb_draft_cup`/`brickwall`'s rally density or format.

**Decision.** The pre-2026-08-18 "precision ceiling" reading is fully retracted, not just withdrawn pending more evidence — it has now been checked on every camera this project has scored, and failed to hold on every one of them. Future work should not treat 0.25–0.29 as any kind of floor or reference point for this pipeline's precision; the actual, still-open precision numbers are the post-review ones in `CHECKLIST.md`'s four-camera table (0.44–0.64 as of this ADR).

This does not mean precision is solved. ADR-050's three separated failure modes (fragmentation, label incompleteness, genuine junk) still apply, and only `brickwall` has had its false positives broken down by kind. Citing today's 0.44/0.54 figures as clean detector-quality numbers would repeat the same mistake ADR-050 corrected, one level down — a fraction of the remaining false positives on IMG_7743/7744/pb_draft_cup are very likely fragments of rallies the same review pass just recovered, not new junk. That anatomy is unbuilt and is the next thing to do before treating these numbers as a ceiling either.

**Consequences.** ADR-050's follow-up #1 (re-review IMG_7743/IMG_7744) is closed. Follow-up #2 (chance-adjusted lift recompute for `pb_draft_cup`) and follow-up #3 (adversarial review of the label-artefact conclusion) remain open, and #3 now covers a conclusion reached across four videos and two sessions rather than one. `label_web.py` gained a reusable capability from this work — in-place boundary correction in GRADE mode, preserving the original detector timestamp as `detector_start`/`detector_end` — that should be the default tool for any future gap-review pass, not just this one.

---

## ADR-052 — Eval-set roles are locked; IMG_7743 is `eval` and may never again be used to pick a parameter

**Date:** 2026-08-19 · **Status:** accepted

**Context.** `LABELING.md` has documented a `dev`/`eval` session-role system since early in the project, and `TECH_SPEC.md`'s repo layout has referenced a `sessions.jsonl` file to hold the assignments — but `sessions.jsonl` was never actually created, and no session ever received a role. PIC-17 (filed 2026-08-16) named the consequence directly: every parameter this project has tuned — `min_crossings=6`, `gap_sec=3.0`, `court_wedge`'s cap/spread constants, and, before this ADR, PIC-33's adaptive-`gap_sec` search — was tuned and evaluated on the same labelled footage. The Phase 0 gate flagged this as a prerequisite before any tuning run; tuning happened anyway, including a 156-parameter sweep the day the issue was filed, and roughly 100 more parameter combinations in this session's own `gap_sec`/duration-threshold work before this was caught.

**Decision.** `sessions.jsonl` now exists and is populated. `IMG_7743` is `eval` — locked. No future sweep, threshold search, or parameter fit may use its labels to choose a value; it may only be used to report a final number, at most once per phase, per the rule already written (but unenforced) in `LABELING.md`. `brickwall`, `pb_draft_cup`, and `IMG_7744` are `dev` — each is the only labelled example of its rally-length/format regime (tournament doubles, singles, casual doubles-with-adjacent-court-noise), so none of them can be spared for `eval` without losing coverage of that regime entirely; `IMG_7743`'s regime (casual doubles) is the one already duplicated by `IMG_7744`, which is why it is the video that can be locked.

**Consequences.** This is enforced by convention, not by code — there is no technical barrier stopping a future session from scoring against IMG_7743 mid-sweep, only the rule now written in `LABELING.md` and `sessions.jsonl`. The currently shipped `min_crossings`, `gap_sec`, and `court_wedge` constants were tuned against IMG_7743 before this lock existed and cannot be retroactively cleaned; they carry a real, unquantified amount of overfitting to the video that just became `eval`. Re-deriving them against `dev` only is tracked as PIC-43 and is the actual test of whether this project's headline numbers survive honest validation — this ADR fixes the process, not the numbers. The one existing example of a parameter search already following this discipline by construction (PIC-33's `adaptive_gap`, tuned on `dev`, checked flat on what is now `eval`) is recorded in `EXPERIMENTS.md` as the template for what PIC-43 and any future tuning work should look like.

---

## ADR-053 — ADR-051's replacement precision figures are provisional; the retraction stands, the numbers don't

**Date:** 2026-08-20 · **Status:** accepted

**Context.** PIC-39 ran a formal adversarial review (skeptic, red-team, simplifier — three independent agents, majority-survives rule) against ADR-050/051's conclusion that the 2026-08-17 "0.25–0.29 precision ceiling" was a label-completeness artefact, confirmed by relabelling passes moving precision to 0.44/0.54/0.59/0.64 across the four scored videos. **Result: 0/3 survived.** All three lenses independently converged on the same structural problem, verified against the actual repo and label files, not just argued abstractly:

- `scripts/review_gaps.py`'s extract→grade→merge process seeds every candidate from the detector's own false positives and only ever *adds* labels. Precision under this process is mathematically guaranteed to rise regardless of whether the added labels are truly complete — it can convert a false positive into a true positive, never the reverse, and can never discover a rally the detector missed entirely.
- Measured directly: precision on IMG_7743 pre-bump moves 0.290 (independent labels) → 0.449 (human boundary-corrected while watching the detector's own clip) → 0.536 (raw detector boundaries) — a clean anchoring gradient. Boundaries drawn while watching a looping clip the detector proposed drift toward the detector's own guess.
- The project's own required chance-adjusted-lift check (ADR-050's fourth decision bullet, left undone until this review) goes the *wrong direction* on 2 of 3 videos when actually run — the detector's power relative to chance did not improve.
- The one label set on this project made independently of detector output (PIC-6's blind pass, 2026-08-20) scores the shipped detector *worse* (0.14) on its window than the retracted 0.25–0.29 band it was meant to move past — the opposite of what ADR-051 predicts.
- A label file is already silently corrupted (duplicate/nested ground truth on IMG_7744, `merge`'s IoU≥0.3 dedup missed a nested interval), and `review_gaps.py merge` writes over committed ground truth in place with no backup, temp file, or guard against an empty/mistyped `--gaps` argument.

**What survives.** The *retraction* half of ADR-050 — "0.25–0.29 must not be cited as a hard property of the detector" — holds independently of any of the above: the 2026-08-09 curated-label habit is separately documented and violates `PRD.md` §5, and brickwall's fragment finding (false positives sitting inside already-labelled rallies) is provable from existing labels with zero relabelling. What does **not** survive is treating 0.44/0.54/0.59/0.64 as established detector-quality numbers, or treating four relabelled videos as four independent confirmations — all four passes were made by one labeller whose own standard for "what counts as a rally" was still settling during this exact window (PIC-6's correction), so they are closer to one observation counted four times than four independent checks.

**Decision.** ADR-051's replacement precision figures are downgraded from confirmed to **provisional**. `CHECKLIST.md` and `PROGRESS.md` are annotated accordingly. Everything scored against these labels since — PIC-37's false-positive anatomy, PIC-33's `adaptive_gap` selection, PIC-43's `min_crossings` re-derivation — inherits this uncertainty; their *relative* comparisons (dev vs. eval, config A vs. config B) are on firmer ground than their absolute precision figures, since both sides of each comparison share the same contaminated labels, but none of it should be cited as settled.

**Consequences.** Further detection-precision tuning (the remaining pieces of PIC-40, PIC-43, PIC-38) is deprioritized pending real revalidation — a blind relabel of a video *not* already contaminated by multiple review passes (brickwall or pb_draft_cup, not IMG_7743, which ADR-052 already locked and PIC-6/PIC-44 have since touched twice more), made without seeing any detector output, is the concrete next check named by the reviewers and not yet done. Separately, and more fundamentally: this reopens the question of what the project should actually be optimizing. Detection precision was never the product goal — a highlight reel is — and the project has no written definition of "highlight-worthy" at all, only a `quality` grade assigned by feel. That gap (PIC-7, and a new consistency check on quality grading itself, mirroring PIC-6) is now higher priority than further detection-precision cleanup.

---

## ADR-054 — Raw net-crossing count is not a valid shot-count/intensity/ranking proxy; only crossing *bursts* remain trustworthy

**Date:** 2026-08-21 · **Status:** accepted

**Context.** `EXPERIMENTS.md`'s "Kitchen dinks double-count net crossings" entry (2026-08-21) found that `crossing_times` (`src/ball.py`) — a 1D signal comparing the ball's image-y to one pixel row, `net_y` — cannot distinguish two separately hit shots from one shot's rise over the net and fall into the kitchen on the same pass. Checked against real TrackNetV3-tracked data from two brickwall rallies: 13% of the 193 consecutive-crossing gaps were under 150ms, not achievable as two independently hit shots, with another 18% in a band a fast dink exchange could equally explain. This surfaced while building a highlight reel that ranked candidate segments by raw crossing count (`src/cut.py`'s only existing proxy score) — the reel's top picks turned out to be two extended kitchen-dink exchanges rather than a spread of rally types, consistent with the count being structurally inflated by kitchen-heavy play.

A fixed-time debounce (merging crossings within some short window into one) was considered and rejected: a real fast exchange with a floor bounce before the return can legitimately produce genuine crossings faster than any safe debounce window allows, so a timing-only merge would just trade one systematic miscount (kitchen double-counting) for another (undercounting genuinely fast real exchanges).

**Decision.** Raw net-crossing count is not to be used, on its own, as a proxy for shot count, rally intensity/duration, or a ranking signal — this affects `PIC-46`'s classifier (`crossing_rate` feature), `PIC-14`'s stalled ranking-signal question, and any future crossing-count-based selection, including the ad hoc ranking used in the 2026-08-21 TrackNetV3 highlight reel. Crossing **bursts** (a dense cluster of crossings) remain a valid real-activity signal — `cluster_crossings`'s existing role as a rally-presence detector is unaffected — the count *within* a burst is what's unreliable.

**Consequences.** This is a property of the `crossing_times`/`cluster_crossings` pipeline's definition itself — any detector feeding it (k14, TrackNetV3, or a future replacement) inherits the same defect, so switching detectors cannot fix it. No fix has been attempted; the plausible direction is a trajectory-shape check (does the ball's arc actually go back over net height on the second crossing, vs. stay low — a same-shot double-crossing signature) rather than any timing threshold. Filed as Linear PIC-48, cross-referenced from PIC-42 (signals beyond ball-crossing), PIC-46 (classifier features), PIC-14 (ranking signals), and PIC-31/PIC-34 (the two other, previously-documented crossing-signal failure modes this one is distinct from — dead-time crossings and phantom crossings, respectively). Sample is single-video, two-rally (both brickwall, both TrackNetV3) — worth confirming the same gap-clustering shows up on a non-kitchen-heavy rally and on k14 predictions before treating the *magnitude* (not just the mechanism) as general.

---

## ADR-055 — Near-team pre-serve stillness (brickwall-derived) does not transfer to IMG_7743; not adopted as a `PIC-31` signal in its current fixed-threshold form

**Date:** 2026-08-23 · **Status:** accepted

**Context.** `EXPERIMENTS.md`'s 2026-08-22 stillness entry found near-team ankle speed drops to 7–19% of the surrounding dead-time baseline in the last second before serve, on all 3 checkable `brickwall_30fps.mp4` boundaries — proposed as a `PIC-31` fusion signal (stillness-dip gates a crossing burst) precisely because it's independent of the ball-crossing signal every prior `PIC-31` candidate was derived from. The entry's own stated next step — check this ratio at `PIC-37`'s already-known, unambiguous real dead-time-crossing false positives (`IMG_7743` post-bump, all 12 confirmed by trajectory-plot read) — was run today (`EXPERIMENTS.md`, 2026-08-23) using a new reusable script, `scripts/pose_stillness.py`.

**Decision.** The raw stillness ratio, with a brickwall-derived threshold (real serves <0.2), is **not adopted** as a `PIC-31` signal in that form. Two results, together, are why this is a rejection and not just an inconclusive data point: (1) IMG_7743's *own real rally starts* (n=6) don't show the dip either — mean ratio 1.36, none under 0.2 — so a brickwall-calibrated cutoff would reject 100% of real rallies on this video before precision is even measured; (2) IMG_7743's 12 confirmed dead-time false positives (n=11 valid) don't separate from IMG_7743's real rallies either — mean 0.94 vs. 1.36, medians 0.67 vs. 1.42, same range, wrong direction if anything. The brickwall dip is real (script reimplementation reproduced it: 0.10/0.19/0.15 vs. the original 0.08/0.17/0.07) but is evidently a property of that footage or format — long-rally tournament doubles with a formal serve pause — not a general pre-serve behavior.

**Consequences.** `PIC-31` stays open; this closes out the simplest form of candidate #3 (raw near-team stillness, fixed threshold) the same way ADR from 2026-08-19 closed out candidate #1 (duration/rate threshold) — a real, promising-looking signal that did not survive its first real test against known false positives, rather than something to keep assuming true in later work. Two things are explicitly *not* ruled out by this: a self-calibrated per-video version of the same ratio (the `adaptive_gap_sec` playbook — untested), and the sibling position/timing signals from the 2026-08-22 "baseline vs. kitchen-line" entry, which have not yet been checked against these same false positives. Whether IMG_7743's rallies genuinely lack a ritual pre-serve pause, or the label `start` timestamp lands after it, is unresolved — needs real playback of 2–3 IMG_7743 serves, not more tracking data, to settle (`CLAUDE.md`'s video-review-method rule). Recommend recording this against Linear `PIC-31`. **Superseded in part by ADR-056** — two of the false positives this ADR's negative-class sample rests on turned out, on real playback, not to be dead time at all.

---

## ADR-056 — PIC-37's "confirmed by trajectory-plot read" false-positive list is not verified ground truth; ADR-055's confidence is downgraded pending playback re-check

**Date:** 2026-08-23 · **Status:** accepted

**Context.** While setting up real playback of IMG_7743 real-rally starts (ADR-055's own unresolved follow-up), two of PIC-37's 12 "confirmed by trajectory-plot read, no ambiguity" `IMG_7743` post-bump dead-time false positives (107.73s, 199.40s) were also watched directly. Both are real plays, not dead time (`EXPERIMENTS.md`, 2026-08-23 later entry) — 2 of 2 checked so far have flipped. `CLAUDE.md`'s video-review-method rule already retired stills-based verdicts for this project after one went wrong (the IMG_7744 false-positive review); a trajectory-plot read is a different still/aggregate proxy for the same underlying question and has now failed the same way.

**Decision.** PIC-37's 12-item "confirmed" FP list is downgraded from ground truth to **unverified pending playback re-check** — none of it should be cited as settled until re-watched. ADR-055's "no separation" conclusion, which used that list (n=11) as its negative-class sample, is downgraded from accepted to **provisional**: a contaminated negative class (real plays counted as dead time) would suppress any real separation regardless of whether the underlying stillness signal works, so ADR-055's rejection of the signal cannot yet be trusted at face value. Notably, the two reclassified points point toward the signal working better than ADR-055 found, not worse (199.40s — the one "FP" with a real-serve-like dip — turns out to be a real play), which is exactly the kind of directional hint that would be lost by not re-checking.

**Consequences.** `PIC-31` stays open. Before any further conclusion is drawn from PIC-37's FP list (including re-testing the stillness signal, the two untested sibling signals from 2026-08-22, or citing the 48%-real-dead-time-crossings figure from the 2026-08-19 FP-anatomy entry), the remaining 10 of 12 post-bump FPs need the same playback check. This is the same failure mode CLAUDE.md already documents once (stills-based verdicts) recurring in a different guise (trajectory-plot-based verdicts) — worth generalizing the rule: no aggregate or single-frame proxy for motion is trustworthy for a rally/dead-time call on this project without playback confirmation, full stop. **Superseded by ADR-057** — the remaining 10 were checked; all are real plays too.

---

## ADR-057 — PIC-37's "IMG_7743 post-bump is 12/12 real dead-time crossings" finding is retracted; it's 12/12 unlabeled real plays. This is a labeling-completeness bug, not a `PIC-31` finding.

**Date:** 2026-08-23 · **Status:** accepted

**Context.** ADR-056 flagged 2 of PIC-37's 12 "confirmed by trajectory-plot read" `IMG_7743` post-bump false positives as real plays on playback, and downgraded (not yet retracted) PIC-37's finding pending the other 10. All 10 have now been playback-checked (`EXPERIMENTS.md`, 2026-08-23 final entry): every one is a real play. User's verdict, verbatim: "all of them have actual actions in them, just a variety of different duration of start time and end time. none of them are dead time." 12 of 12 checked, 12 of 12 real.

**Decision.** PIC-37's claim that "post-bump in particular is entirely real dead-time crossings (12/12) — nothing there is a detector flaw at all" is **retracted, fully inverted.** The detector was correct on all 12 crossings; `eval/labels/IMG_7743_postbump_2900s-end.jsonl` is missing 12 real rallies. This is the project's already-named failure mode #2 (label incompleteness, `PROGRESS.md`'s three-failure-modes table), not a new `PIC-31` (dead-time signal) finding and not a `PIC-34` (phantom-crossing geometry) finding — the trajectory-plot method that drove PIC-37's classification produced a confident, wrong answer at 100% (12/12) on this video-half, the same failure class `CLAUDE.md` already retired stills-based verdicts for.

**Consequences.**
1. **IMG_7743 post-bump's true precision is higher than every figure computed against its current labels** — 12 real detections are being scored as false positives.
2. **PIC-31's 2026-08-19 duration/rate-threshold rejection partially rests on this same false premise** — its "sanity check first" table's `dead-time junk (n=12)` row is retracted; the table's broader unsupervised-check conclusion (scored against the full label set, not this specific list) likely still stands but wasn't independently re-verified here.
3. **ADR-055/ADR-056's "no separation" test never had a valid negative-class example in it.** Not "provisional" — invalid as run. `PIC-31` has not yet been tested against any confirmed genuine dead-time example on `IMG_7743`.
4. **PIC-37's pre-bump numbers (14 "real dead-time crossing," 10 "noise/hallucinated," same trajectory-plot method, zero playback-checked) are now suspect** and should not be cited until spot-checked the same way — the method just failed 12/12 on the one segment where it *was* checked.
5. **Fix is a relabeling task, not a code change.** `IMG_7743_postbump_2900s-end.jsonl` needs a proper exhaustive re-label pass (`LABELING.md`'s two-layer presence pass — see [[feedback_two_layer_labeling]]) adding the 12 missing rallies with real start/end boundaries. Only after that would this video-half have genuine dead-time examples to test any `PIC-31` candidate signal against. Recommend filing this against Linear `PIC-37` (reopen) and `PIC-31`. **Done — see ADR-058: labels went 6→53, not just +12, and the actual bottleneck this segment has turns out to be recall, not dead-time false positives at all.**

---

## ADR-058 — IMG_7743 post-bump, fully relabeled: false positives are gone (all were boundary fragments), recall is the real remaining problem, and it's a `min_crossings` ceiling

**Date:** 2026-08-23 · **Status:** accepted

**Context.** ADR-057 called for an exhaustive relabel of `IMG_7743_postbump_2900s-end`. Done: 6 → 53 labels (`EXPERIMENTS.md`, 2026-08-23 postscript), far more than the 12 known gaps — confirming the false-positive list could never have surfaced rallies the detector missed with zero output. Re-scored against shipped defaults: precision 0.818, recall 0.340 (18 matched / 22 predicted / 53 labels) at IoU≥0.5.

**Decision.** Two separate findings, not one:

1. **Precision is effectively perfect — no genuine junk remains.** All 4 residual "false positives" are boundary near-misses (IoU 0.31–0.47) on real, now-labelled rallies, not hallucinated detections. This closes the false-positive side of IMG_7743 post-bump entirely; `PIC-31` (dead-time discrimination) has nothing left to solve on this video-half.
2. **Recall (0.340) is the real, previously-invisible problem, and it is mechanically explained**: 30 of 35 misses have fewer than `min_crossings=6` raw net crossings in their window, so `cluster_crossings` never emits a segment — these rallies were invisible to every prior false-positive-based analysis on this video, by construction. A diagnostic-only sweep (not a parameter pick — `IMG_7743` is `eval`, locked, ADR-052) shows recall plateaus at 0.453 regardless of how low `min_crossings` goes, while precision collapses (0.818→0.267) as it drops — this is not simply a mistuned constant; some short rallies (1–2 net crossings) are below what any crossing-count threshold could ever assemble, and a lower threshold mainly admits noise, not more real rallies.

**Consequences.**
- For the current phase-1 deliverable (highlight reel): the practical impact is much smaller than 0.340 suggests — 4 of 5 `quality:1` (highlight-worthy) rallies were matched; 34 of the 35 misses are `quality:2` ordinary short exchanges.
- `min_crossings=6` was picked on IMG_7743 itself (ADR-048) and re-derived on `dev`-only videos (`PIC-43`) landing on the same value — if `dev` (brickwall, pb_draft_cup, IMG_7744) has the same kind of label-completeness gap IMG_7743 just had, PIC-43's re-derivation carries the same untested blind spot. Not yet checked.
- Whether the recall ceiling needs a different mechanism entirely (detecting a serve event, not accumulating crossings) rather than further threshold tuning is open.
- Recommend two new Linear issues rather than reusing `PIC-31` (about dead-time FPs, now near-moot on this video) or `PIC-49` (relabeling, now done): one for re-checking `dev`'s label completeness, one for the `min_crossings` recall ceiling itself. **Corrected same day — see ADR-059: the "recall ceiling" was measured against the wrong target.**

---

## ADR-060 — All four scored videos relabeled and re-checked; `min_crossings=6` confirmed across all of them; `PIC-31`'s dead-time-discrimination problem is, project-wide, almost entirely a labeling artifact

**Date:** 2026-08-23 · **Status:** accepted

**Context.** ADR-057/058/059 found and corrected IMG_7743 post-bump's label-completeness gap; `PIC-51` found the same on IMG_7744. Deprioritizing `brickwall`/`pb_draft_cup` at that point rested on a circular check (their live-play % matched a `PROGRESS.md` reference table computed from those same labels) — caught when asked directly what the plan was for those two. Relabeled both properly.

**Decision.** All four of the project's scored videos have now been exhaustively relabeled and re-checked in one day: IMG_7743 post-bump (6→53), IMG_7744 (20→75), brickwall (35→49), pb_draft_cup (18→34). Every one had a real, previously unmeasured gap. Re-scored, quality-split (per ADR-059's correction): `quality:1` recall is **flat regardless of `min_crossings`** on all four (brickwall 12/13, pb_draft_cup 7/10, IMG_7743 4/5, IMG_7744 2/3) — `min_crossings=6` is confirmed adequate for what the product actually needs, now checked against honest ground truth on the full scored set, not just IMG_7743-derived or `dev`-derived-but-untested numbers. Residual false positives are, project-wide, almost entirely boundary fragments (16 of 18 checked across brickwall/pb_draft_cup/IMG_7743, IoU 0.18–0.47 on real rallies) rather than genuine junk — only 2 (both on IMG_7744, `PIC-52`) remain unexplained.

**Consequences.**
- `PIC-31`'s founding problem statement — find a signal to separate real rallies from dead-time/junk crossings — turns out, once every video's labels are honest, to have almost nothing left to solve. What looked like a detection-quality ceiling across this whole project (ADR-050/051/053's precision-artifact thread, PIC-37's FP anatomy, this session's stillness-signal work) was, to a very large degree, an artifact of labels that silently under-counted short/ordinary real rallies — not a property of the detector.
- `PIC-43`'s `min_crossings=6` choice is now the most-validated constant in the project: derived on `dev`, and independently confirmed adequate against honestly-relabeled ground truth on all four videos including the previously-locked `eval` video.
- `PROGRESS.md`'s rally-length/live-play density table is finalized with real numbers, no longer provisional.
- **General lesson, worth carrying forward explicitly:** a "this number matches what we already expected" check is not validation if the expectation was itself derived from the same data being checked. Before treating agreement with a reference figure as evidence a dataset is fine, trace where that reference figure came from.
- Remaining open threads: `PIC-52` (2 unexplained IMG_7744 segments, low priority); whether `PIC-33`'s adaptive-`gap_sec` or a fragment-aware scoring approach should now be revisited given fragments are the dominant remaining false-positive mechanism everywhere; `PIC-31` itself should probably be closed or substantially re-scoped given this finding.

---

## ADR-061 — `PIC-31` candidate #1 (duration threshold), reversed in part: duration has real signal on honest labels; the 2026-08-19 rejection was measuring label contamination, not the signal

**Date:** 2026-08-23 · **Status:** accepted

**Context.** The 2026-08-19 rejection of a duration/crossing-rate threshold (`EXPERIMENTS.md`, "yet later" entry) partly rested on IMG_7743 post-bump's since-retracted "confirmed dead-time" false positives (ADR-057), and scored its broader check against all four videos' old, incomplete labels. ADR-060 found every one of those labels missed a large share of real rallies, in exactly the way (short rallies undercounted) that would make a duration signal look weaker than it is.

**Decision.** Re-ran the same candidate generation (raw crossing bursts, `min_crossings=1`) against today's honestly relabeled ground truth on the four confirmed videos. **Duration alone separates real from junk far more cleanly than 2026-08-19 found** — median real/junk duration ratios of 6–15x (vs. ~2x before), and a `duration≥3.0s` cutoff gives 97% recall at ~60% precision pooled (vs. ~23% base rate) — nowhere near the "misclassifies 24–50% of real rallies" the original rejection reported. **Crossing rate shows no such improvement and remains an unreliable feature** (very short junk clusters inflate rate by dividing by a near-zero duration); the original candidate bundled duration and rate together, which understated duration's real value.

**This does not change the shipped default.** Checked whether a duration filter would further clean up `min_crossings=6`'s current residual false positives (all boundary fragments per ADR-060): almost none are short enough to be caught by any reasonable duration cutoff — the signal is largely redundant with what `min_crossings` already provides at the current operating point, not additive on top of it.

**Consequences.** `PIC-31` candidate #1 should no longer be cited as "tried and failed" — it wasn't a fair test. It remains not worth shipping *in addition to* `min_crossings=6` (redundant), but would be a reasonable candidate if the project ever needs an alternative or independent gate to crossing-count clustering (e.g. if a future detector's crossing signal changes shape). This diagnostic pooled `IMG_7743` (`eval`) with `dev` for the threshold sweep — any real adoption would need a proper `dev`-only derivation per ADR-052, not the numbers reported here. Filed as `PIC-53`.

---

## ADR-062 — `start` is not literally serve contact; it's an intentional, variable lead-in for viewers. `LABELING.md` v4 codifies this; the eval harness does not yet account for it.

**Date:** 2026-08-23 · **Status:** accepted

**Context.** While digging into whether the pre-serve stillness dip marks the true rally start (a localization test against brickwall's now-honest labels, 17 rally starts spread across the full video, not just the previously-checked opening minutes): the dip's minimum lands a median of 1.07s *before* the labeled `start`, with a ~1.3s spread. Asked directly, the operator confirmed today's relabeling pass (`PIC-49`/`PIC-51`) intentionally set `start` a few seconds before actual serve contact — "for the sake of viewers" — varying by feel per rally (roughly 0–3s), not a fixed or consciously-tracked offset. `LABELING.md` as written defines `start` as literal serve contact.

**Decision.** Codify the lead-in as the documented rule (`LABELING.md` v4) rather than re-tightening to literal contact — a highlight reel benefiting from a few seconds of viewer context before a point starts is plausibly correct product behavior, not a labeling defect. `end` is untouched (still ball-dead, no lead-out padding). This is deliberately **not** resolved as "therefore re-fix the labels" — today's relabel stays as-is.

**Consequences, several threads to pull, not yet done:**
1. **`eval/harness.py`'s IoU matching (`TECH_SPEC.md` §11) now compares predicted segments against a label boundary that moves by an unspecified 0–3s per rally, not a fixed physical event.** This wasn't designed for that. No fix implemented here — needs a real design decision (e.g. a start-tolerant matching mode, or a documented acceptable-offset band) before being trusted for boundary-sensitive comparisons going forward.
2. **This confounds, doesn't necessarily invalidate, today's earlier boundary-fragment characterization (ADR-060).** The 30 residual false positives scored as boundary near-misses (IoU 0.18–0.49 against real rallies) could be partly explained by this lead-in offset dragging IoU down, on top of (or instead of) genuine `gap_sec`-clustering imprecision (`PIC-33`'s territory). The two explanations aren't yet disentangled — a detector segment starting at the true first crossing, compared against a label padded 0–3s earlier, would show reduced IoU for a reason that has nothing to do with fragmentation.
3. **The stillness-localization finding itself likely overstated the dip's imprecision** — much or all of the measured 1.07s median / 1.3s spread offset from `label start` may be lead-in-padding variance, not the dip itself wandering relative to true serve contact. The dip may track true contact considerably more tightly than that number suggests; not yet re-measured with this understanding.
4. **Today's precision/recall numbers for all four relabeled videos (ADR-058/059/060) technically used a boundary convention the eval harness wasn't built around.** Given `IoU≥0.5` is a fairly generous threshold relative to a 0–3s shift on multi-second rallies, this is unlikely to overturn any of today's headline conclusions, but hasn't been quantified.

**Recommend filing as a new Linear issue**: decide and implement how `eval/harness.py` should handle an intentionally-variable `start` lead-in (a tolerance band on the start edge specifically, distinct from `end`, rather than symmetric IoU slack), then re-run today's boundary-fragment and stillness-localization checks with it.

---

## ADR-059 — Correction to ADR-058: the recall "ceiling" was measuring the wrong target. `min_crossings=6` requires no change; recall should be scored per-`quality`, not blended.

**Date:** 2026-08-23 · **Status:** accepted

**Context.** ADR-058 reported IMG_7743 postbump recall of 0.340 against all 53 relabeled rallies, plateauing at 0.453 even as `min_crossings` dropped to 2, and framed this as a structural ceiling needing a new mechanism. The user pointed out the flaw directly: the presence-pass labels were correctly exhaustive (including single-point failed-return-of-serve rallies, which do count per `LABELING.md`), but the *product goal* is a highlight reel, not a complete inventory of every point — scoring recall against every trivial point, then concluding the pipeline needs to catch more of them, was optimizing for the wrong thing.

**Decision.** Re-scored recall split by the `quality` grade already captured during labeling. `quality:1` (highlight-worthy, n=5) recall is **flat at 4/5 (0.800) for every `min_crossings` value from 6 down to 1** — lowering the threshold recovers zero additional good rallies, it only admits `quality:2`/noise (predictions 22→132, precision 0.818→0.182). **`min_crossings=6` is already at ceiling on the metric that matters and needs no change.** The one missed `quality:1` rally traced to a ~9-second stretch with zero detected net crossings mid-rally — a tracking/occlusion gap, not a clustering-threshold problem; no `min_crossings` value could have caught it.

**Consequences.**
- `PIC-50` (filed under ADR-058's now-superseded framing, "needs a different recall mechanism") should be corrected or closed — the data no longer supports it as scoped. The one real open item is investigating the single tracking gap at 894–905s, a much narrower, lower-priority question.
- `PIC-51` (checking `dev` for the same label-completeness gap) still stands — that question is independent of this correction.
- **General methodological point for this project going forward:** presence-pass labels must stay exhaustive and honest (don't curate at label time — `[[feedback_two_layer_labeling]]`), but *evaluation* of anything recall-related should report `quality:1`-specific numbers alongside the blended one, not the blended number alone. A blended recall figure across all labeled points, most of which are `quality:2` filler, is not a reliable guide to whether the pipeline serves the product's actual goal.

---

## ADR-063 — Reel ranking formula locked in: duration + peak crossing rate + spike count, not flat averages

**Date:** 2026-08-23 · **Status:** accepted

**Context.** `TECH_SPEC.md` §7.2's ranking formula (`n_impacts`/`peak_motion`) belonged to the pre-`ADR-046` player-signal design and was never actually implemented against the TrackNet pipeline — every reel built since (`scripts/make_brickwall_tv3_highlight.py`, 2026-08-21) used an ad hoc single-feature score (raw crossing count), which ADR-054 already found structurally favors long kitchen-heavy dink exchanges over a real spread of rally types.

A first attempt this session at a duration-normalized fix (`crossing_rate` + `velocity_spike_rate`, both crossings/spikes ÷ duration, averaged 50/50) tested clean against the ADR-054 problem — the single highest-raw-crossing rally ranked 19th instead of 1st — but introduced the opposite bias: **rate metrics with a small denominator are noisy and skew toward short clips**. Measured directly: duration correlated -0.34 with crossing rate and -0.53 with spike rate across `brickwall-SEMI`'s 31 candidates. A 5-minute reel built on it was real-time-reviewed by the operator and judged fine, but the operator then asked directly to favor genuinely long rallies that also contain a fast/intense moment, rather than reward brevity.

**Decision.** Switched to three signals, live-tuned against `brickwall-SEMI` playback until the operator called the result "genuinely great": `duration` (used directly, not as a denominator), `peak_crossing_rate` (highest crossings/sec in any 3s sliding window inside the segment — a real burst, not diluted by slower stretches elsewhere in a long rally), and `n_spikes` (raw count of top-decile ball speeds in the segment, not a rate — more chances in a longer clip is a feature here, not a bug). Equal weights (1/3 each). Re-measured: duration now correlates **+0.82** with the combined score. Implemented as `src/select.py`'s `rank_segments` (8 new tests, `tests/test_select.py`), wired into `config.yaml`'s `selection.weights`, and `TECH_SPEC.md` §7.2 updated to match (the `n_impacts`/`peak_motion` version marked superseded rather than deleted, for history).

**Consequences.**
- Raw crossing count remains excluded as a ranking signal, per ADR-054 — this ADR doesn't reopen that, it replaces the flat-rate signals that came after it.
- ~~Not yet validated against `quality:1`/`quality:2` hand grades...~~ **Resolved 2026-08-24.** `scripts/validate_ranking.py` ran the shipped formula against all four graded videos (`brickwall_30fps`, `pb_draft_cup`, `IMG_7744`, `brickwall-SEMI`) — the combined score is higher for `quality:1` than `quality:2` on all four, no exceptions (88 matched rallies total). `duration` is the strongest single component (right on all 4 independently); `peak_crossing_rate`/`n_spikes` are each right on 3 of 4 individually, but the combined score stays consistent everywhere even where one component wobbles — exactly the intended benefit of combining three signals. Full numbers: `EXPERIMENTS.md`, 2026-08-24 "ranking formula validated" entry. No change to the shipped weights (still 1/3 each) — this confirms the existing formula, it doesn't suggest a different one.
- The original worry here ("might not transfer to a singles/short-rally video") is specifically resolved — `pb_draft_cup` is a singles match (per `project_key_pivots`/`EXPERIMENTS.md`) and validated cleanly above. Still untested on any footage from a genuinely new venue or play style beyond these four, same caution that applies to every other tuned constant in this project (`gap_sec`, `min_crossings`).

---

## ADR-064 — Fix `pod_infer.py`'s single-ratio coordinate scale-back (silently wrong on non-16:9 video)

**Date:** 2026-08-24 · **Status:** accepted

**Context.** `scripts/pod_infer.py` resizes every frame to TrackNet's fixed input shape (512×288, `prep3`) without preserving aspect ratio, then scales predicted coordinates back to source pixels using one ratio, `img1.shape[0] / HEIGHT` (height only), applied to both x and y. That's only correct when the source video is exactly 16:9 (512:288's own ratio) — every video this project had processed before (`brickwall_30fps`: 1280×720, `brickwall_semi`/`IMG_7744`/`pb_draft_cup`: 1920×1080) happens to be exactly 16:9, so the bug was invisible until `brickwall_mid_atlantic` (1280×640, a 2:1 crop) became the first non-16:9 video run through the pipeline. Found by the operator noticing a tracked-ball marker sitting adjacent to, not on, the ball in a diagnostic overlay video — not a targeted bug search.

**Decision.** Use separate `x_ratio`/`y_ratio` (`img1.shape[1]/WIDTH`, `img1.shape[0]/HEIGHT`) for scaling predicted x and y respectively. Also dropped `prep3`'s `ratio` parameter, unused dead code noticed while fixing this, unrelated to the bug itself.

Verified rather than assumed correct: re-ran inference on `brickwall_mid_atlantic` with the fix and measured the actual before/after shift — 11,020 common-frame detections, mean dx 76.5px, max |dx| 142.0px (exact match to the predicted worst-case math), dy exactly 0 throughout, `correlation(old_x, dx) = +1.000` (a pure linear scale error, confirming the diagnosis precisely, not approximately).

**Consequences.**
- Re-ran detection on the corrected predictions: 51 of 56 candidates identical; the 5 that changed all trace cleanly to a couple of crossings near the `court_wedge`'s x-boundary flipping in/out — one false candidate (that only existed because a bug-inflated crossing hit `min_crossings=6`) disappeared, one real candidate split after losing two crossings that only existed under the bug. Both are the fix correctly exposing something real, not new breakage. Full detail: `EXPERIMENTS.md`, 2026-08-24 "a real coordinate bug" entry.
- Rebuilt `brickwall_mid_atlantic`'s reel on the corrected data: 10 of 12 clips unchanged, 2 swapped for verified-genuine replacements.
- **Only affects x-dependent logic** (`court_wedge` gating, any future x-based signal) — net-crossing detection is y-only and was never affected, so this bug did not change *when* rallies were detected on any video to date, only spatial gating precision, and only on non-16:9 source video (none existed before this session).
- Every prior video's predictions CSV remains valid as-is (their source aspect ratio made the buggy and correct ratios identical). Only re-run inference for a video if it's non-16:9, or if x-precision specifically is being investigated.
- The bug was found through ordinary use of a diagnostic tool built for an unrelated purpose (visualizing signals), not a dedicated audit — worth remembering as a case for building visual diagnostics even when not specifically hunting for bugs.

## ADR-065 — Local GPU inference throughput: the bottleneck is `model.predict()` overhead, not GPU compute or batch size

**Date:** 2026-08-25 · **Status:** accepted, adopted in `scripts/pod_infer.py`

**Context.** The web UI (`PIC-57`) made inference wait time directly visible to a waiting operator for the first time, surfacing a real regression: a 16.3-minute video took 21.4 minutes of TrackNet inference (23fps, slower than the 30fps source) — 2.5× slower than the 58fps benchmark recorded on the same GPU (`EXPERIMENTS.md`, 2026-08-16), continuing a downward drift across several runs in between (58 → 57.3 → 30.6 → 27.3 → 23fps) that had been noted once before as unexplained and not investigated.

**Decision.** The bottleneck is Keras's high-level `model.predict()` API, called once per 3-frame group in a loop — it carries fixed per-call framework overhead (dataset/iterator setup, retracing checks) that doesn't shrink with more data per call, confirmed by profiling (`.predict()` is ~87% of wall time in isolation) and by directly testing the alternative: a `@tf.function`-wrapped direct model call, traced once, recovers the historical throughput (56.7fps unmasked / 36.2fps with court masking, vs. today's 29.2fps / 22.1fps) with byte-identical CSV output. Two other explanations were tested and ruled out first: thermal throttling (GPU stayed 33-46°C, no throttle flags) and GPU clock/power state (correctly boosts to ~2490MHz under load). **Batching (grouping multiple frame-trios into one `.predict()` call) was also tested and rejected** — it made things slower (25.6fps vs. 29.2fps), which is what actually revealed `.predict()` itself as the cost rather than per-call dispatch overhead scaling with call count.

**Consequences.**
- The fix was small: swapped `model.predict(x, batch_size=1)` for a `@tf.function`-wrapped `model(x, training=False)` call directly in `scripts/pod_infer.py` (traced once up front, outside the timed loop). No batching, no CPU/GPU pipelining rearchitecture — the bigger fix originally proposed for the (wrong) CPU-bound-preprocessing theory was unnecessary. `webapp/pipeline.py` needed no change — it already calls `pod_infer.py` by path via subprocess, so the fix is live there automatically.
- **Verified on the full real session that surfaced this**, not just the probe clip: 29,418 frames in 13.6 min at 36.2fps (vs. the original 21.4 min / 23fps), output byte-identical to the pre-fix CSV. Closes the "full-length confirmation" item this ADR originally left open.
- **Batching re-tested with the fix in place, still rejected**: 56.5fps at `batch_size=1` degrading steadily to 38.4fps at `batch_size=32` — confirms `batch_size=1` is genuinely optimal for this model/GPU, not an artifact of the `.predict()` overhead. Settled, not just deferred.
- **A second optimization was tried and explicitly rejected**: applying the court mask after resizing to the model's small input resolution (instead of before, on the full-res frame) recovers nearly all the masking-related slowdown (56.5fps vs. 36.2fps) but is NOT safe — diffed against the current approach, 124/603 frames (~20%) differ, including 5-7 frames with large position swings (up to 1184px) and one flipped detection. Root cause: resizing the *raw* frame first blends real background content into pixels near the court boundary before the (separately, coarsely resized) mask ever gets applied, letting clutter partially survive right at the edge — the opposite of what `court_mask` exists to prevent (`EXPERIMENTS.md` 2026-08-16). Mask-before-resize (today's order) stays as-is; this is not a bug to patch, it's a structural property of doing it in the other order at all.
- `archive/pod_infer_batched.py` holds the rejected batching experiment as a documented negative result (`archive/README.md`); the verified-fix script (`pod_infer_tffunc.py`) was deleted once its logic was merged into `pod_infer.py` directly, to avoid a redundant, drift-prone duplicate. Full detail and exact numbers: `EXPERIMENTS.md`, 2026-08-25 entries.
- Closes the loop on the 2026-08-16 note ("30.6 fps vs 58 fps inference speed gap is unexplained") and the similar unexplained-slowdown flag in the `brickwall_pro_series_finals` entry — same mechanism, not a per-video mystery.

---

## ADR-066 — Rolling 10-min-chunk cloud architecture: accept chunk-boundary rally loss (~1.28/hour) rather than build overlap handling now

**Date:** 2026-08-25 · **Status:** accepted (directional, post-prototype — same status as the `STRATEGY.md` §5 architecture it refines; not built)

**Context.** Exploring `STRATEGY.md` §5's "Option B, rolling delivery" concretely: analyze each 10-minute capture segment (reusing the same segments `TECH_SPEC.md` §1.2 already produces for crash-safety) as it lands during recording, instead of batching the whole session after capture finishes — keeps the GPU busy throughout the session rather than idle for ~2 hours then bursting all the work at the end. This makes each chunk its own independent detector invocation, with no visibility into neighboring chunks.

**The risk.** `crossing_times`/`cluster_crossings` needs `min_crossings=6` within one continuous window. A real rally whose crossings straddle a chunk boundary gets split across two unaware detector runs — best case, truncated to a fragment; worst case, both halves fall under `min_crossings=6` and the rally is never detected at all.

**Decision.** Measured the actual cost against real labels rather than estimate it (291 rallies, 6 videos, 2.34 hours, `EXPERIMENTS.md` same date): **2.13 rallies/hour straddle a 10-min boundary; of those, 1.28/hour are full misses** (both halves under `min_crossings=6`), the rest survive as truncated fragments. **Operator accepted this as a known cost of the architecture rather than building the overlap-and-dedupe fix now** (give each chunk a small overlap margin with its neighbors, de-duplicate matching detections when merging timestamps across chunks — the fix is well-understood, just not built).

**Consequences.**
- If this architecture is picked up for real, ~1 real rally will be fully missed roughly every 45 minutes of session time, plus a comparable rate of truncated (not lost, but incomplete) rallies — a real, non-zero cost, not a rounding error, but small relative to the throughput benefit motivating the architecture (continuous GPU utilization vs. idle-then-burst).
- The overlap/dedupe fix remains available and well-scoped if this cost turns out to matter more in practice than expected here — this ADR is what to revisit, not re-derive, if that happens.
- This decision is specific to the 10-minute chunk size. A different chunk size would change both rates (`EXPERIMENTS.md`'s method reproduces easily for a different `CHUNK` value if that's ever reconsidered).
- Directly reinforced by `ADR-065`: this architecture pays the per-invocation detector setup cost once per chunk, not once per session — the `tf.function` fix (setup cost ~1.7s vs. the pre-fix ~4-7 min) is what makes a 10-minute chunk size viable at all without the setup overhead itself dominating.

---

## ADR-067 — Formal prototype-gate assessment: recall (corrected) and the subjective gate pass; false-positive rate, boundary error, and budget utilization do not

**Date:** 2026-08-26 · **Status:** accepted (measurement record; supersedes the framing in `PRD.md` §5's 2026-08-26 status notes added earlier the same day, which checked only recall and the subjective gate)

**Context.** Asked directly whether `PRD.md`'s prototype gate has been cleared. Earlier the same day, `PRD.md` §5 was given status notes covering only the two criteria already known to look good (quality-split recall, the subjective playback gate) — an incomplete check, not a formal gate assessment. This entry is the complete one: every metric in `PRD.md` §5, checked against real current numbers, not just the ones already believed to pass.

**Method.** Ran the shipped k14 config (`court_wedge`, `gap_sec=3.0`, `min_crossings=6`, IoU≥0.5) through `eval.harness.detection_metrics` against current honest labels on all 5 labeled video/segments — `IMG_7743` postbump (`eval`, locked), `brickwall_30fps`, `pb_draft_cup`, `IMG_7744`, `brickwall-SEMI`. Separately read the four already-built reels' `manifest.json` files for the Selection targets, and used the confirmed post-`ADR-065` wall-clock number from the operator's real full session (`EXPERIMENTS.md`, 2026-08-25).

**Results.**

| Metric | Target | `IMG_7743`(eval) | `brickwall_30fps` | `pb_draft_cup` | `IMG_7744` | `brickwall-SEMI` |
|---|---|---|---|---|---|---|
| Recall (all labels, PRD's literal metric) | ≥0.90 | 0.340 | 0.633 | 0.559 | 0.187 | 0.605 |
| Recall (`quality:1`, the corrected standard, ADR-059/060) | — | 0.80 (4/5) | 0.923 (12/13) | 0.700 (7/10) | 0.667 (2/3) | ungraded |
| FP / 10min | ≤1.0 | 2.11 | 5.15 | 2.88 | 2.57 | 5.33 |
| Boundary error (median) | ≤1.0s | 1.43s | 1.42s | 1.62s | 1.21s | 1.47s |

Wall clock: **0.83×** (13.5 min inference / 16.34 min source, operator's real full session, local GPU, post-`ADR-065`), against a ≤0.5× target.

| Reel (`clips/*/manifest.json`) | Rally count ≥12 | Utilization vs. PRD's 600s budget (≥0.85) | Utilization vs. the 300s the reel script actually defaults to |
|---|---|---|---|
| `IMG_7743_reel_5min` | 17 ✓ | 0.33 | 0.66 |
| `IMG_7744_reel_5min` | 23 ✓ | 0.26 | 0.53 |
| `brickwall_pro_series_finals_reel_5min` | 8 ✗ | 0.41 | 0.82 |
| `brickwall_mid_atlantic_reel_5min_fixed` | 12 ✓ | 0.38 | 0.76 |

All four reels comply with the 600s hard budget. The subjective gate passes cleanly, arguably exceeded (4 reels confirmed good by direct playback 2026-08-25, vs. `PRD.md`'s 3-session/2-of-3 minimum).

**Read — not all failures are equally meaningful.**

1. **Recall-all "failing" is not new news.** Already corrected: `quality:1` is the right standard (ADR-059/060), and scored that way recall is genuinely solid and flat everywhere (0.67–0.92). A target-definition fix already made, not an open gap.
2. **FP rate and boundary error are real, open, and already understood — this just puts a number on a known problem.** ADR-060 found 16/18 checked "false positives" are boundary fragments on real rallies (IoU 0.18–0.47), not hallucinated junk. Both metrics trace to the same two still-open, unfixed items: `gap_sec`-clustering fragmentation (`PIC-33`) and the `LABELING.md` v4 intentional start lead-in the eval harness doesn't account for (`PIC-55`). `PROGRESS.md` already carried the qualitative note ("boundary precision, not detection correctness") — this is the first time it's been checked against PRD's actual numeric bar, and it doesn't clear it.
3. **Budget utilization is a real, previously-unexamined gap.** Even scored against the 300s the reel script actually targets — not PRD's stated 600s — 3 of 4 reels land at 0.53–0.82, still short of ≥0.85. Not diagnosed: could be overly conservative selection, or a real ceiling on available `quality:1` material in some sessions. New open item, not previously checked.
4. **A small, previously-undocumented discrepancy:** `scripts/rank_and_reel.py --target-sec` defaults to 300s, not `PRD.md`'s stated 600s "hard budget." Every reel built so far used the 300s default; whether the intended reel length is 5 or 10 minutes has never been explicitly decided.
5. **Wall clock, even after `ADR-065`'s major fix (23fps → 36fps), is 0.83× — not ≤0.5×.** Measured on local GPU only; `PRD.md` G4 names RunPod GPU as the actual production platform, unmeasured against this bar.

**Decision.** The prototype gate is **not cleanly met**. The two bars that matter most for `PRD.md` §2's original question — does the pipeline find the highlight-worthy rallies, and is the resulting reel something worth watching — are both genuinely solid. But three of `PRD.md`'s own explicit numeric targets (FP rate, boundary error, budget utilization) fail consistently across every scored video, and wall clock fails on the one platform measured. None of this is a surprise discovery about detection quality — `PIC-31`/detector-tuning work is already known (ADR-060) not to be the lever here.

**Consequences.** Do not declare the prototype gate formally passed on this evidence — correcting the framing in `PRD.md` §5's earlier-same-day status notes, which checked only the two passing criteria. The concrete path to actually closing the gate is narrower than continuing detector work: (1) `PIC-33`/`PIC-55`'s boundary-fragmentation fix, which would plausibly move both FP-rate and boundary-error into range — the single highest-leverage remaining item; (2) explicitly decide the real target reel length (5 vs. 10 minutes) and diagnose whether utilization is a selection-tuning problem or a content-availability ceiling; (3) get one real wall-clock number on the actual RunPod production path. Recommend this list as the next deliberate technical direction, ahead of the trained-classifier question (`PIC-46`/`PIC-42`).

---

## ADR-068 — Correction to ADR-067: `PRD.md`'s numeric targets are provisional, not binding gates; the subjective gate is the real objective, and it has been met

**Date:** 2026-08-26 · **Status:** accepted (same-day correction)

**Context.** ADR-067 treated `PRD.md` §5's numeric targets (recall ≥0.90, FP ≤1.0/10min, boundary error ≤1.0s, wall clock ≤0.5×, utilization ≥0.85) as binding gates and concluded the prototype gate was "not cleanly met" because three of them fail. The operator corrected this directly: `PRD.md` was drafted 2026-07-30, before any real footage had been collected, calibrated, labeled, or scored — its numeric targets are hypothetical placeholders, not measurements calibrated against real data. The actual objective, `PRD.md` §2's own framing, is narrower and more concrete: "is the resulting reel something I actually watch?" — the subjective gate, not the numeric scaffolding underneath it.

**Decision.** Re-read ADR-067's findings under this correction, not re-measured — the numbers stand, the verdict built on them does not. The subjective gate, the actual objective, has been passed, arguably exceeded (4 reels confirmed good by direct playback 2026-08-25, vs. `PRD.md`'s 3-session minimum). ADR-067's numeric findings (FP rate, boundary error, wall clock, utilization all short of target) are retained as real, correctly-measured **diagnostic** signals — they correctly locate a real, understood rough edge (`PIC-33`/`PIC-55` boundary fragmentation) worth fixing — but are not gates the prototype needed to clear. **The prototype's core question, as `PRD.md` §2 states it, is answered: yes.**

**Consequences.** Withdraw ADR-067's "not cleanly met" headline verdict. `PRD.md` §1's stated next step ("a production PRD follows, written with real numbers instead of guesses") is a live decision again, not foreclosed by unmet numeric targets that were never real gates. `PIC-33`/`PIC-55`'s boundary-fragmentation work remains genuinely worth doing — a real, fixable rough edge, and the numbers it would move are useful signals of reel quality even if not gates — but as ordinary next-iteration work, not a blocker on treating the prototype as successful. This correction is itself a durable lesson worth generalizing: a spec document's numbers are not automatically ground truth just because they're written down — check when and against what they were set before treating them as binding.

---

## ADR-069 — Upload a 720p proxy to R2/RunPod instead of full resolution; keep the final cut full-res and local

**Date:** 2026-08-27 · **Status:** accepted

**Context.** The cloud route (`cloud_pipeline/run_cloud_job.py`) uploads the full-resolution CFR-converted video to R2 and to the pod — for a 22-minute session, that was a ~1GB transfer each way. Operator asked to shrink this by sending only a 720p proxy for detection, matching `ADR-043`'s original (never-built) "proxy video trick: cut from local full-res" design.

**The risk found before writing any code.** `calib.json`'s `homography`/`image_points` are absolute pixel coordinates with no resolution recorded anywhere — `court_mask()` (`scripts/pod_infer.py`) builds its mask by projecting that homography into pixel space and indexing it directly against whatever frame it's given, assuming the two are the same resolution. They always have been, until now. Feeding `pod_infer.py` a 720p proxy while `calib.json` was calibrated at native resolution would silently misplace the court mask — the same class of bug as `ADR-064`'s coordinate mismatch, but corrupting *what the detector sees* rather than just a reported coordinate.

**Decision.** Record the calibration frame's resolution in `calib.json` (`calibration_resolution: [w, h]`) at every site that writes one (`calibrate.py`, `calibrate_web.py`, `webapp/app.py`'s two save routes). `court_mask()` now builds the mask at the *calibration's* resolution (where the homography is actually valid) and resizes the finished boolean mask to the frame actually being processed via `cv2.resize(..., interpolation=cv2.INTER_NEAREST)`, rather than hand-scaling the intermediate row/column arithmetic — deliberately the simpler, lower-risk option given `ADR-064` was exactly that kind of per-axis scaling mistake. `pod_infer.py`'s output coordinates (`x_ratio`/`y_ratio`) are likewise computed against `calibration_resolution` when present, so predictions.csv always lands in the *calibration's* pixel space regardless of what resolution was actually processed — meaning `build_reel()`, `track_ball`, `crossing_times`, and every other downstream consumer needs zero changes; the proxy is invisible to them. `run_cloud_job.py` uploads a 720p downscale (`ffmpeg -vf scale=-2:720`) instead of the full-res CFR video, but `build_reel()` still cuts the final reel from the untouched full-res local copy. **Old `calib.json` files without `calibration_resolution` fall back to today's exact behavior** (treat the input frame as the calibration resolution) — confirmed byte-identical in testing, not just assumed — and `run_cloud_job.py` refuses to use the 720p proxy for a venue calibrated before this field existed, uploading full-res instead rather than risk a silent scale mismatch.

**Verified, not just reasoned through.** Backward compatibility: ran the pre-change and post-change `pod_infer.py` against the same clip with an old-format `calib.json` — byte-identical output. New behavior: added `calibration_resolution` to a real calib.json, ran `pod_infer.py` once on the native 1920×1080 clip and once on a genuine 720p downscale of the same clip — `x_ratio`/`y_ratio` and the court-mask coverage percentage matched exactly between the two runs, and of 70 frames both runs detected a ball, the mean position distance was 1.8px (max 39.8px, one outlier) *in native-resolution pixel space* — small, expected differences from the lower-res encoding losing fine detail, not a systematic scale mismatch (which would show large, position-dependent errors, not this).

**Consequences.** Detection-accuracy impact of running on 720p versus native resolution is still not measured against real labels — this ADR verifies the coordinate *mechanism* is correct, not that recall/precision hold up at 720p. That's the next thing to check before trusting this in place of full-res for a real scored session. Any venue wanting the bandwidth savings needs to be (re)calibrated after this change to get `calibration_resolution` written; venues calibrated earlier keep working exactly as before, just without the proxy.

**Update, 2026-08-28 (`EXPERIMENTS.md`):** measured against real labels on `pb_draft_cup_30fps` (native 1920×1080, 34 labels). 720p showed no accuracy degradation — precision/recall were marginally *better* than native (0.773/0.500 vs. 0.714/0.441), and the one `quality:1` rally that scored as a miss at 720p turned out to be a boundary-threshold artifact (IoU 0.491 vs. native's 0.602 on an otherwise identically-detected rally), not a real missed detection. Caveat: single video, and this session also surfaced real run-to-run non-determinism in `pod_infer.py` (~7% of frames land a different position on a rerun with identical inputs) that this one comparison can't fully separate from a genuine resolution effect. Good enough to keep shipping the 720p proxy; not exhaustive enough to call the resolution question permanently closed.

---

## ADR-070 — Consistent logging across both pipelines: extend the working per-job pattern, don't add `logging.Logger` as a second system

**Date:** 2026-08-27 · **Status:** accepted

**Context.** Three uncoordinated logging conventions existed: (1) `webapp/pipeline.py`'s per-job `log.txt`/`status.json` pattern, shared by both routes, working well but untimestamped; (2) `cloud_pipeline/run_cloud_job.py`'s bare CLI path, pure `print()`, nothing persisted; (3) `webapp.py` itself, zero logging configuration. (3) caused a real incident the same day: the process was started directly in a terminal, that terminal closed, the process died via SIGHUP with zero trace anywhere (`dmesg`/`journalctl` both empty) — it had to be restarted by hand with an ad hoc `nohup ... > webapp/webapp.log`. Operator asked for "a solid and consistent logging practice across the board."

**Decision.** Don't introduce Python's `logging` module as a second, parallel job-logging system — extend the pattern that already works. A new shared helper, `src/job_log.py`'s `append(job_dir, msg)`, adds a `[HH:MM:SS]` prefix and is the single implementation both `webapp/pipeline.py`'s `_log()` (now a one-line delegate) and `cloud_pipeline/run_cloud_job.py`'s CLI `main()` (via a `_cli_log` closure reusing the existing `log_fn` mechanism, not a new path) call — every `log.txt` line looks identical regardless of which route or entry point produced it, and no caller above `_log()`/`log_fn` needed to change.

`webapp.py` is the one place `logging`'s handler machinery *is* the right tool, not a second system: Werkzeug's request logging and Flask's own error logging already flow through `logging.getLogger('werkzeug')`/`app.logger`, which propagate to root by default, so a `RotatingFileHandler` (5MB × 3 backups) attached to root captures them for free. Also added SIGHUP/SIGTERM/SIGINT handling that logs the signal before exiting — directly closes the "zero trace anywhere" gap the incident exposed. Full `%Y-%m-%d %H:%M:%S` timestamps here (vs. `job_log.append`'s bare `HH:MM:SS`) — deliberate, since this one file spans many days and restarts, unlike a job-scoped log.

**Explicit non-goals:** the five `src/*.py` files' scattered `logging.getLogger`/`basicConfig` usage (different, interactive context, low value to unify, real risk touching detection code for cosmetic benefit); process supervision (nohup/systemd) — this makes a death visible in the log, it doesn't prevent one, confirmed as a separate follow-up with the operator.

**Consequences.** Verified live, not just reasoned through: real startup/request/SIGTERM sequence produced exactly the expected log lines (`2026-08-27 12:27:02 WARNING [webapp] received SIGTERM, shutting down` as the last line before the process died); rotation mechanics confirmed with a small `maxBytes` in isolation; the CLI closure and `webapp/pipeline.py`'s patched `_log()` both confirmed producing matching `[HH:MM:SS]`-prefixed output. Full test suite: 130/130 pass. One pre-existing asymmetry surfaced, not introduced or fixed here: the local route's per-frame inference progress bypasses `_log()` entirely (a raw subprocess-stdout passthrough) while the cloud route's per-frame lines go through `log()`→`_log`, so cloud per-frame lines will carry timestamps and local ones won't — noted so it isn't mistaken for an oversight later.

---

## ADR-071 — Split the venue-side system: a thin local agent (LAN-bound work only) vs. a cloud web app (everything that's just data)

**Date:** 2026-09-02 · **Status:** accepted (architecture only — nothing in this ADR is built yet)

**Context.** `STRATEGY.md` §5 originally scoped the desktop client (`desktop/`) to own the *entire* venue-side pipeline: camera discovery/management, local stream/footage management, local encode, sending to the cloud, receiving cloud output back, and CDN delivery. Two days of building `desktop/` (camera discovery, calibration-adjacent flows, manual recording — `PIC-64`/`PIC-66`) made clear that most of that scope doesn't actually need to run at the venue. The forcing constraint: ONVIF discovery is UDP multicast and a venue's cameras sit on a private LAN with no port-forwarding, so camera-facing work (discovery, RTSP connect/capture) can only run on a machine physically at the venue — that part isn't optional. But scheduling, court/venue management records, footage review, and multi-venue admin are just data, and don't need to be anywhere near the venue at all. Operator: "I was expecting heavy lifting on the web app (including camera management, etc)... schedulers, other court management tasks remain on the web app on the cloud."

No hosted, multi-venue, authenticated web app exists anywhere in this repo today — `webapp/` (Flask) is a single-operator local tool (upload footage, calibrate, run the pipeline, download a reel), not venue-facing or cloud-hosted. This ADR fixes the target shape both existing pieces should grow toward, before either grows further in the wrong direction.

**Decision.**

**Local agent keeps** (LAN-bound or needs the actual local file on disk — can't move):
- Camera discovery/management (`electron/cameras/*`, built)
- Recording/capture (`electron/capture.js`, built)
- Court calibration — currently `setup_venue_calibration.py`, a standalone script never folded into `desktop/`; belongs there, not in the web app, since it needs a live/local frame to click points on and is invalidated by camera movement (ADR-049)
- Transcoding (CFR conversion) — currently ffmpeg calls inside `cloud_pipeline/run_cloud_job.py`/`webapp/pipeline.py`, NVIDIA-only (`PIC-67`), not yet invoked by `desktop/` at all
- Uploading to R2 — currently `cloud_pipeline/r2_storage.py`, real and working, not yet invoked by `desktop/`
- Receiving cloud-pipeline output and cutting the final reel from local full-res footage — per ADR-043's own privacy-driven reasoning (full-res video stays local), this step has to run wherever the full-res file is, i.e. the local agent, not the web app, regardless of how everything else splits

**Cloud web app takes** (pure data/orchestration, no LAN dependency):
- Scheduling — today's `ScheduleOverviewPage`/`ScheduleEditorPage` + `electron/schedule.js`, built in `desktop/` this session, migrates wholesale (data and UI both) once the web app exists. Today's implementation isn't wasted work: it's the real interim mechanism and the reference design for the migrated version, but `desktop/` is not its permanent home.
- Court/venue management records, footage review, multi-venue admin, delivery to players — all new, none of it built yet.

**Reuse, don't reimplement:** the local agent's transcode/upload/calibration work already exists as real, working Python (`cloud_pipeline/r2_storage.py`, the ffmpeg CFR calls, `setup_venue_calibration.py`). The Node/Electron agent should invoke these as subprocesses — the same pattern `capture.js` already uses for `ffmpeg` directly — not port R2 upload or calibration math into JavaScript from scratch. This was already `PIC-68`'s scoped plan; this ADR just confirms it's still the right call under the wider split.

**Connectivity: local agent is outbound-only.** It polls (or maintains a lightweight persistent connection to) a cloud backend for pending commands and reports status back — it never needs an inbound port opened on the venue's router. This was chosen, not defaulted to, because the operator explicitly located the web app "on the cloud" (ruling out a local-only web UI serving the same box), and an outbound-only model needs zero network configuration at the venue, consistent with the project's standing "any camera, no vendor-specific setup" stance extended to networking too. Polling over a persistent WebSocket for the *first* version — camera management, calibration, transcode, and schedule sync are none of them latency-sensitive the way a live video feed would be; a persistent channel is a reasonable later upgrade if command latency becomes a real problem, not a day-one requirement.

**The schedule-ownership/local-trigger split, made explicit:** scheduling *data and UI* move to the cloud, but *actually starting/stopping a recording on time* still has to execute locally (`PIC-72`). The local agent closes that gap by polling/caching the schedule for its own cameras over the same outbound connectivity channel above — not a separate mechanism.

**Consequences.** Nothing here is built — this is the target shape for `PIC-68` (wire capture to `cloud_pipeline`), `PIC-72` (schedule → capture trigger), and the not-yet-created web-app work, not a new implementation task itself. Concretely still missing, now with a fixed target instead of an open question: a local-agent API surface (nothing external can drive `desktop/`'s Node backend today — only its own Electron renderer can, via IPC), the outbound connectivity/relay mechanism itself, a real multi-tenant database and auth system (today everything is flat JSON — `electron-store` locally, R2 objects for footage — with zero user accounts anywhere), and per-venue scoped cloud credentials (`PIC-71`, a hard prerequisite for the web app to trigger any venue's pipeline safely). `desktop/`'s Schedule UI, built earlier this session, is explicitly interim — a future session moving scheduling to the web app should treat it as the reference design to port, not a mystery to re-derive, but should also actually remove it from `desktop/` once the migration lands rather than maintaining the same feature in two places.

---

## ADR-072 — `track_ball` re-acquisition checks a velocity-predicted position too, not radius-widening

**Date:** 2026-09-04 · **Status:** accepted

**Context.** Real footage (`brickwall-SEMI` rally_id 1) exposed a fragmentation mechanism a flat `max_jump` re-check can't handle: near-net dink exchanges have short raw-detection dropouts (likely occlusion/small apparent size), and by the time detection resumes the ball's real elapsed distance from `last` has grown past `max_jump`, even though it's the same ball continuing along its path. See `EXPERIMENTS.md`, 2026-09-04.

**Decision.** `track_ball`'s re-check now accepts a candidate within `max_jump` of *either* the last confirmed position *or* a position predicted from the last confirmed position plus a two-point velocity estimate (no smoothing) times elapsed frames — not a wider flat radius. A radius-scaling alternative (`max_jump * scale_fn(elapsed)`, several scale functions swept) was tried first, recovered `brickwall-SEMI` as well or better, but silently dropped a real `quality:1` rally on `pb_draft_cup_30fps` (rally_id 9) — a wider radius can't distinguish "the ball, further along its real path" from "background clutter merely within range," and clutter inside the widened radius anchors `last` onto itself, after which the real ball falls outside the (now wrongly anchored) radius for good. Prediction avoids this because it uses direction, not just distance: real ball motion continues near its established trajectory through a short gap, and clutter doesn't line up with it. Velocity is unavailable (falls back to last-position-only) for one point after a cold start or reset, since a direction needs two points.

**Consequences.** Re-verified against the full locked dev set (`IMG_7744`/`brickwall_30fps`/`pb_draft_cup_30fps`) and `pb_draft_cup_30fps` rally_id 9/27 specifically — no regressions, one net gain on `IMG_7744` (14→15/75 matched, fp/10min 2.57→2.06). `brickwall-SEMI` rally_id 1 improves (best-overlap 9.8s→14.57s of a 20.02s label window) but is not fully recovered — the remaining gap stays open under `PIC-33`, distinct from the label lead-in issue tracked as `PIC-55`. The post-reset re-acquisition confirmation path (separate from this main-track re-check) still does no prediction — it only ever has one point before a candidate is confirmed, so there's nothing to predict from yet.

---

## ADR-073 — Cloud job API is vendor-neutral; RunPod and R2 are invisible on both sides of the product

**Date:** 2026-09-04 · **Status:** accepted (design only — nothing in this ADR is built yet)

**Context.** `PIC-71` flagged that `cloud_pipeline/r2_storage.py` and `cloud_pipeline/runpod_pod.py` authenticate with the operator's own raw account-level `RUNPOD_API_KEY`/`CLOUDFLARE_R2_*` keys, loaded from a local `.env` — fine for the operator's own CLI, not something that can be embedded in a desktop client distributed to external venues (anyone could extract full account access from the installed app). `pic-vision-cloud-console` already has the missing per-device credential primitive: a per-agent bearer token (`agents.api_token_hash`, issued once via a pairing code, checked on every `/api/agents/heartbeat` call) — real, working, in production. The design question was how to extend that existing mechanism to also cover job execution, without reintroducing raw account keys on the client.

**Decision.**

1. **A new vendor-neutral job API on the cloud console**, authenticated the same way as `/heartbeat` (`Authorization: Bearer <agent's apiToken>`): `POST /api/agents/jobs` → `{job_id}`, `GET /api/agents/jobs/:id` → `{status, output_url}`. The desktop client only ever talks to this contract.
2. **R2 access is via short-lived presigned S3 URLs**, minted server-side by the job API using the real R2 keys (env vars on the Next.js deployment, never shipped to any client), scoped to that agent's own `venue_id` prefix (`venues/<venue_id>/jobs/<job_id>/...`). The desktop client uploads/downloads directly against the presigned URL — no raw R2 credential ever touches it, and a compromised client leaks at most one job's worth of access. **The prefix scoping is a server-side discipline, not an R2-enforced guarantee** — R2 doesn't know or care what prefix a presigned URL points to; the security boundary is entirely the job-API route correctly deriving the prefix from the authenticated agent's own `venue_id` before signing. A bug there defeats the whole point, so this needs a test that asserts an agent can never get a presigned URL outside its own venue's prefix.
3. **RunPod is fully hidden inside the job API's own fulfillment logic** — never named, never exposed, anywhere in the desktop-client-facing or venue-owner-facing surface. Unlike R2, RunPod has no equivalent to a scoped/short-lived presigned URL, so there's no way to hand a venue-scoped credential to the client at all; the only safe shape is the console proxying the whole RunPod interaction server-side, holding the real `RUNPOD_API_KEY` itself. This also means the fulfillment vendor is swappable later without ever touching the desktop-facing contract.
4. **Local GPU inference never touches this API at all.** Whether a venue's box runs detection locally or needs the cloud fallback is a decision the desktop client makes entirely on its own (does this machine have a usable GPU?); the job API exists purely for the cloud-fallback case.
5. **Product-level principle, both surfaces:** a venue owner's mental model, whether they're looking at the desktop client or the cloud console, is "manage my cameras" and "watch my clips" — full stop. Cloudflare, RunPod, R2, presigned URLs, job IDs — none of it is ever visible to them. This is the processing-side extension of the project's existing "any camera, no vendor-specific setup" stance (`ADR-071`). Concretely: the desktop UI shows something like "processing your last session" → "ready to view," not a job-status screen full of infra jargon; the cloud console's Reels tab (already scaffolded, currently mock data) is where a venue owner actually sees output.

**Consequences.** Nothing here is built — this is the target shape for `PIC-71` and a real prerequisite for `PIC-68` (cloud_pipeline wiring) ever running against anything but the operator's own footage. Explicitly out of scope for this ADR, flagged as a related-but-separate follow-up: **per-venue usage/cost limits.** The moment any paired venue can trigger a billed RunPod job through this proxy, "how much spend can one compromised or just-buggy desktop client generate" becomes a real question that this design doesn't answer — rate limits or a budget cap belong in the job API's fulfillment logic, but need their own design pass. Also flagged, not designed here: **an internal operator tool to manage multiple venues/agent instances** (view all paired venues, their job/usage history, revoke a compromised agent's token) — the cloud console built so far is entirely venue-owner-facing; nothing exists yet for the operator's own cross-venue view. Tracked as a new issue rather than folded into this one.

---

## ADR-074 — Cut the final reel cloud-side, from a 1080p proxy, not locally from full-res

**Date:** 2026-09-04 · **Status:** accepted (amends `ADR-043`/`ADR-071`; not yet implemented)

**Context.** The shipped pipeline (`cloud_pipeline/run_cloud_job.py`) uploads a 720p proxy for RunPod inference only, downloads back a small `predictions.csv`, and cuts the actual highlight reel locally from the untouched full-resolution original — a design `ADR-071` explicitly attributed to `ADR-043`'s privacy reasoning ("full-res video stays local"), and listed as a reason the local agent has to keep this step. Two things reopened it: the actual delivery target is social sharing (Instagram), where 720p is below Meta's own recommended 1080p baseline — verified live, not assumed (Instagram compresses everything toward a 1080p target, not from a 720p floor, so a 720p source stays visibly softer after their re-encode); and once that's true, keeping the cut local stops being free — it exists only to avoid re-uploading full-res, which was never the actual privacy line. `ADR-043`'s real rule is narrower than "no video leaves the venue": it's "full-resolution original stays local." A 720p (or 1080p) proxy already leaves for inference either way, so cutting the final reel from that same already-uploaded proxy exposes nothing new.

Checked before deciding, not assumed: `predictions.csv` timestamps are seconds, not pixels — rally detection/ranking/cutting is resolution-independent, so cutting from a proxy instead of full-res changes nothing about which segments get chosen. Also measured on real footage (`IMG_7893_930-1110s`, native 1080p): GPU inference throughput is barely affected by proxy resolution (65.4fps at 1080p vs 71.8fps at 720p, ~9%) because `pod_infer.py` resizes every frame to a fixed 512x288 before the model sees it regardless of source resolution — the real cost of 1080p over 720p is upload bandwidth (~2.4x the data), not compute.

**Decision.**

1. **Upload a 1080p proxy** (not 720p) — for a camera whose native resolution is already ≤1080p (true of every camera in this system so far), this is just the CFR-converted file as-is, no separate downscale step. A higher-res source (4K) still gets downscaled to 1080p, same mechanism as the old 720p step.
2. **Cut the reel on the RunPod pod itself, right after inference, from the uploaded 1080p proxy** — `build_reel()`'s detection/ranking/cutting logic is pure CPU/ffmpeg work with no GPU dependency, so it runs on the same pod before it terminates, not as a separate local step.
3. **Upload the finished reel files (`highlight.mp4`/`highlight_by_rank.mp4`) to R2**, not `predictions.csv` — the desktop client never downloads detection data or runs a local cut again. It polls until the job is done and gets a reference to where the finished reel lives.
4. **The cloud console's Reels tab reads the finished reel directly from that R2 reference** — no separate delivery mechanism needed beyond what the job pipeline already produces.
5. **Superseded from `ADR-071`:** "cutting the final reel from local full-res footage" is no longer something the local agent does. The full-res original still never leaves the venue — that part of `ADR-043` is untouched — but the *finished, shareable* reel is now a 1080p cloud-side artifact, not a full-res local one.

**Consequences.** A venue that later wants a true full-resolution cut of a specific rally (a paying member request, archival, etc.) isn't served by this — the full-res original stays local and untouched, so that's still possible in principle, but nothing in this pipeline produces it automatically anymore. Not designed here, flagged as a future need if it comes up. This also strengthens `ADR-073`'s job-API design (its `output_url` now points at an actual finished reel, not something the client still has to act on) and shrinks `PIC-69`'s scope considerably (per a stale-ticket check the same day, its original scope — "cut from local full-res" — already existed in the code before this ADR; what's left of it after this ADR is much smaller: receive a finished-reel reference, not raw detection output). R2 storage cost grows with reel count now (finished reels persist in R2 for delivery, not just transient job scratch data) — worth watching now that the bucket was just found at 89% of its free tier before a cleanup (see `progress/09.04 progress overview.md`).

---

## ADR-075 — Reel videos served from a stable Cloudflare-fronted CDN URL, not a presigned one; R2 key is the reel's own UUID

**Date:** 2026-09-04 · **Status:** accepted, implemented and deployed

**Context.** The public reel-share page (`reel-page/`, new this session) and the cloud console's authenticated reel-video route both served the finished reel via a short-lived presigned R2 URL (`lib/r2.ts`'s `presignedReelUrl`, mirroring `cloud_pipeline/r2_storage.py`). That made sense for a page requiring its own access check, but neither actually does: the public share page's whole security boundary is already "know the reelId" (the `reels` table's public-SELECT RLS policy, added this session), and the console route's real check happens one step earlier, in its own RLS-scoped `select()` — the presigned URL was solving a problem neither page has. It also actively worked against this page's purpose: a uniquely-signed query string on every request defeats both browser and CDN caching, on a page whose entire point is getting reshared and reopened repeatedly (that's what the "Repost it"/"Send to" sections exist for).

Real timing measurements first, not assumed (see progress notes, same day): presigned-origin fetch showed ~285-337ms TTFB; the R2 object's own `Content-Type`/`ContentLength` were already correct (ruled out as a cause of an unrelated share-sheet icon question the same day). Once `cdn.picvisionai.com` was live as an R2 custom domain with a Cloudflare cache rule, repeat fetches confirmed `cf-cache-status: HIT` — but a controlled comparison from one dev machine (Singapore PoP) showed no clear win over the origin path from that specific vantage point (both ~1-1.3s for the same 8.35MB file) — logged plainly rather than oversold, since R2 itself already rides Cloudflare's network and this dev box's path to both was already short.

**Decision.**

1. **`cloud_pipeline/run_cloud_job.py` mints the reel's UUID before uploading**, not after — `reel_id = str(uuid.uuid4())`, and the R2 object key becomes `reels/<reel_id>.mp4` (previously `jobs/<session_id>/highlight_by_rank.mp4`). Once presigning is gone, the object key *is* the entire access boundary, so it has to be exactly as unguessable as the reelId the share page is already gated on — a job/session-based key would let someone enumerate other venues' reels by guessing court/session names.
2. **That same id is threaded through unchanged**: `webapp/pipeline.py`'s `run_cloud_job` status wrapper carries `reel_id` into `status.json`; `cloud_pipeline/run_desktop_job.py`'s `_report_reel()` sends it as `id` in the `POST /api/agents/reels` body; the console's route accepts an optional client-supplied `id` and uses it as the row's own primary key instead of letting Postgres mint an unrelated one, falling back to the default when omitted (keeps the route working for anything still reporting the old way).
3. **`cdn.picvisionai.com`** is a Cloudflare custom domain bound to the `test-ingest-runpod` R2 bucket, with a Cache Rule (cache eligible, ignore query string, edge TTL). `reel-page/lib/r2.ts` and `pic-vision-cloud-console/lib/r2.ts` both replaced `presignedReelUrl()` with a plain `reelVideoUrl(bucket, key)` → `https://cdn.picvisionai.com/${key}`, no signing, no expiry, no SDK client. (`bucket` is unused inside the function for now — kept in the signature since only one bucket is bound to this domain today, not because a second is imminent.)
4. Both `lib/r2.ts` files still exist as separate per-repo copies (not shared across the repo boundary — an existing, deliberate choice, not new here).

**Consequences.** Verified end-to-end after deploy: `cf-cache-status` flips MISS→HIT on repeat fetch, CORS (`access-control-allow-origin: *`, set on the bucket earlier this session) carries over to the custom domain without extra config, and both `reel-page` and the console's video-redirect route serve the real reel through it. The Cloudflare-side setup (R2 custom domain attach, the cache rule, and both `console.picvisionai.com`/`share.picvisionai.com` DNS records for the same-day Netlify deploy) all had to be done by hand in the dashboard — every write attempted through the Cloudflare API in-session was blocked, either by Claude Code's own auto-mode classifier (the R2 domain attach) or by the API token's own read-only zone-write scope (the cache rule, the DNS records). A reel can no longer be "taken down" by revoking a signed URL's expiry (there wasn't a meaningful revocation story before this either, just a shorter unintentional window — deleting the `reels` row 404s the share page either way, but the R2 object itself was always fetchable by anyone holding a live presigned URL for up to its 1-hour window; a stable URL just removes that cap). Deliberately not addressed here: multiple buckets sharing one CDN domain, if that's ever needed.

---

## ADR-076 — A session can produce two reels (full + burst-moments); one shared page groups them via a new `share_id`, not either reel's own id

**Date:** 2026-09-04 · **Status:** accepted, implemented, not yet run against a real pod job

**Context.** Operator: "provide two forms of content, one is the one we have, the other only includes burst moments." `scripts/burst_moment_reel.py` already existed as exactly this — cutting each top-ranked rally's own peak-intensity window (`src/select.py`'s `peak_window`) instead of the whole rally, weights already tuned to not reward length (`0, 0.5, 0.5`) — but it was dev-only tooling, never wired into `cloud_pipeline/pod_cut.py`, the console, or the share page.

Two decisions were needed before touching code: (1) whether the burst reel should be a fully separate shareable artifact (own row, own page) or a second video bolted onto the existing single-reel-per-row shape — decided **separate row** (`kind` column, `'full'`/`'burst'`), since that's the shape `ADR-074`'s same-day "ranked-only reels" change had just simplified *to*, and every existing consumer's "one video per reel row" assumption stays true. (2) Where it runs — decided **cloud pipeline only** (`pod_cut.py`), not the local Flask webapp's route, since that's the actual product surface and the path already being tested end-to-end.

A third question came from the operator wanting the *share page* itself to show both as one page: "one session id, one share page... hero section as a soft carousel." The obvious candidate for grouping them — the existing `session_id` field — turned out unsafe to expose publicly: `desktop/electron/main.js` builds it from the camera label plus the recording's own timestamp (`"Court_4-2026-09-04T13-01-09-341Z"`), which is guessable, not random — using it as the share page's sole access gate would have quietly undone `ADR-075`'s entire point ("the id has to be as unguessable as it already was"). Confirmed the `reels` table's public read policy is `USING (true)` (fully open, gated only by the app already knowing a value to query on) — so grouping by a *fresh*, separately-minted random UUID needs no RLS change, only a new column.

**Decision.**

1. **`reels` gets two new columns**: `kind text not null default 'full'` (check constraint `in ('full','burst')`) and `share_id uuid not null` (backfilled to each existing row's own `id`, so every pre-existing single-reel share link keeps working unchanged). Indexed for the grouped lookup.
2. **`cloud_pipeline/run_cloud_job.py` mints a third UUID, `share_id`**, alongside the two reel ids (`reel_id` for full, a new `burst_reel_id`) — not reused from either reel's own id (that would make the page's identity depend on which kind happens to exist) and not `session_id` (unsafe, above).
3. **`pod_cut.py` runs both `build_reel()` (full) and `build_burst_reel()` (burst) on the pod**, independently — each recomputes its own detection pass rather than sharing intermediate state with the other; cheap CPU work, not worth coupling two already-separately-reviewed scripts for. Burst's own target duration is fixed at 30s (started at 60s, `burst_moment_reel.py`'s own CLI default, then shortened same-day after seeing real output), not the caller's full-reel `--target-sec` — a 300s target would mean 50+ five-second clips. `reel/stats.json` becomes `{"full": {...}, "burst": {...} | null}` — `null` when burst's candidate pool (identical detection to full) comes up empty, in which case there's no `burst/highlight.mp4` to upload at all.
4. **`run_desktop_job.py`'s `_report_reels()` (renamed from `_report_reel`) POSTs once per reel** in the result (1 or 2), all carrying the same `shareId`. The console's `/api/agents/reels` route accepts `shareId`/`kind`, falling back to `shareId = this reel's own id` and `kind = 'full'` when omitted (older callers).
5. **`share.picvisionai.com/r/[shareId]`** (renamed from `[reelId]`) queries every `reels` row with that `share_id`, oldest-first (full is always reported before burst, so it's always the first slide when both exist), and renders them as a horizontal scroll-snap carousel — a small badge per slide ("Full reel"/"Quick hits"), dot indicators, an `IntersectionObserver`-driven `activeIndex`. The Instagram/TikTok/Download tiles retarget to whichever slide is centered; Facebook/X/Threads/WhatsApp/etc and **Copy link** are unaffected (they all carry the one page URL, not a specific video). A new **Download all** button (after Copy link, per the operator's placement) shares every slide's video at once via a multi-file `navigator.share()`, falling back to sequential plain downloads if the browser doesn't support that.
6. Every slide's video is prefetched as a Blob **eagerly on mount, not lazily per-slide** — at most two short clips, cheap enough, and a lazy per-slide fetch would reintroduce the exact "awaited fetch mid-gesture misses Safari's activation window" bug this page's single-video version already hit and fixed the same day.
7. The console's Reels tab groups rows by `share_id` into one card per session (was one card per row) — a session's full/burst stats both show, but one "Open reel page" link now, since it's one page.

**Consequences.** Schema migration and all code changes (pipeline, console, share page) are in; `python3 -m pytest -q` (132 passed) and both Next.js apps' `tsc --noEmit`/`next build` are clean. **Not yet verified against a real pod run** — the next real cloud-pipeline test (sample-clip upload → calibrate → run) is what will confirm this end-to-end, including whether a real session's burst pool ever legitimately comes up empty in practice. `webapp/app.py`'s local dashboard preview route is deliberately untouched (still only ever shows the "full" reel) per the cloud-only scope decision above.

---

## ADR-077 — First real cloud→agent command channel: piggybacked on the existing heartbeat poll, not a new connection

**Date:** 2026-09-05 · **Status:** accepted, implemented; recording verified against a real camera the same day (see progress notes); the calibration line below is superseded by `ADR-080` the same day.

**Context.** `ADR-071` (2026-09-02) flagged this as the biggest concrete gap in the local-agent/cloud-console split: "nothing external can drive `desktop/`'s Node backend today — only its own Electron renderer can, via IPC." Everything built since (heartbeat, camera sync, reel reporting) is agent→cloud only. Operator, today: "the desktop client only allows to add/remove cameras/sample clip, everything else (calibrate, recording, etc) should be on the console." That's a partial reversal of `ADR-071`'s own "local agent keeps... recording... court calibration... can't move" list — worth being explicit about why part of that reasoning no longer holds: `ADR-071` said calibration "needs a live/local frame to click points on," but `PIC-75` (built the very next day) changed the flow to grab a snapshot first and click points on that static image — only the snapshot *grab* is LAN-bound now, not the point-clicking UI. Recording is a genuine split, not fully movable either way: the capture itself (ffmpeg pulling RTSP) can never leave the venue machine, but the start/stop *trigger* has no such constraint.

**Decision.** Built the recording half first (calibration's command types are a designed, not-yet-built follow-on — needs a second round-trip, see below).

1. **New table `agent_commands`** (`id`, `agent_id`, `camera_id`, `type` — `'start_recording'`/`'stop_recording'` for now, `status` — `'pending'`/`'done'`/`'error'`, `result` jsonb, timestamps). RLS: venue owners get `select`+`insert` scoped through the same `agents`→`venues.owner_user_id` chain every other agent-owned table uses; the agent side always goes through the admin/service-role client, same as `heartbeat`/`reels`.
2. **`POST /api/commands`** (venue-owner session) creates a command — looks up the camera's `agent_id` via `cameras`' own "venue owner reads own cameras" RLS (a camera_id belonging to someone else 404s naturally, no separate ownership check needed), inserts through the session client so `agent_commands`' own insert policy re-validates the same chain.
3. **`GET /api/agents/commands`** (bearer token) returns an agent's `pending` rows. **`POST /api/agents/commands/[id]`** (bearer token) reports `done`/`error` + a result, checked against the calling agent's own id (the admin client bypasses RLS, so this route enforces that by hand).
4. **No new connection or timer** — `desktop/electron/cloud.js`'s existing 30s heartbeat loop also calls `GET /api/agents/commands` on the same tick, executes anything pending by calling the *same* `capture.js` `startRecording`/`stopRecording` functions the desktop app's own button already calls, then reports the result. Consistent with `ADR-071`'s explicit "polling is fine, none of this is latency-sensitive like live video" call — not revisited here.
5. **Console UI**: the Cameras page's detail sheet gets a Start/Stop button (disabled for `sampleClip` cameras, which have no live stream). It just posts a command and waits for `is_recording` to flip on the camera's own next heartbeat sync — no separate faster poll invented just for this button.

**Consequences.** `python3 -m pytest -q` unaffected (no Python touched); both Next.js apps' `tsc --noEmit`/`next build` clean. Verified against a real camera the same day (see progress notes): clicking Start on a live camera from the console started real `ffmpeg` on the desktop agent within one heartbeat cycle. The desktop app's own recording button came out of `desktop/` the same day too, per `ADR-080` — not kept in both places.

**Calibration stays on the desktop app, operator's call (2026-09-05), not migrated** — **superseded the same day by `ADR-080`**, once the operator revisited this specific call and asked for calibration to move too. The two-round-trip `grab_calibration_snapshot`/`apply_calibration` design sketched above is exactly what `ADR-080` built.

---

## ADR-078 — Desktop app gains a mandatory account sign-in gate, separate from (not replacing) device pairing

**Date:** 2026-09-05 · **Status:** superseded by `ADR-079` the same day — point 3 ("pairing is untouched") turned out to be unnecessary, not just imperfect; the rest of this ADR (sign-in itself, `getBrand()`, the render gate) still stands as built.

**Context.** `desktop/` has never had any concept of a user account — `ADR-071` explicitly flagged "a real multi-tenant database and auth system... zero user accounts anywhere" as an open gap, and the only identity mechanism built since (`electron/cloud.js`) is a short-lived pairing code that links one specific machine to a brand's `agents` row, with no credential ever entered on the desktop app itself. Operator asked for a sign-in page on launch that "pulls the relevant data associated to each attribute" once authenticated. Raised and resolved before building: what happens for a brand with multiple locations, each running its own desktop agent? `brands.owner_user_id` is unique (one brand per account, confirmed via the live schema), while `agents.brand_id` is one-to-many — multiple agents per brand is already the multi-location model, driven entirely by pairing (each location's machine gets its own pairing code from the console, its own `agents` row). Sign-in and pairing answer different questions: sign-in is "who is operating this machine," pairing is "which location is this machine." Conflating them (e.g., auto-creating an agent row straight from sign-in with no pairing step) would have broken that story — two machines signed into the same brand account would need some other way to stay distinct locations.

**Decision.**
1. **`electron/auth.js`** signs in directly against the same Supabase project `pic-vision-cloud-console` uses (its public project URL/anon key, already committed in that repo's `.env.local.example` — safe, not a secret), via the plain Auth REST password grant (`POST /auth/v1/token?grant_type=password`) — no `supabase-js` dependency added, consistent with `cloud.js`'s existing plain-`fetch` style. Session (access/refresh token, user id/email) is stored locally via `electron-store`, refreshed 60s ahead of expiry on demand, and never returned to the renderer in full — only `{user, expiresAt}` crosses the IPC boundary.
2. **`src/pages/SignInPage.jsx`** gates `App.jsx`'s entire render (below the title bar, which stays interactive so the frameless window can still be closed pre-auth) — no session, no app, full stop.
3. **Pairing is untouched** — `CloudPage.jsx`'s existing pairing-code flow still runs after sign-in, for exactly the same reason it existed before: it's what makes this specific machine one distinct, nameable agent/location under the signed-in account's brand, and what a second venue's machine would do differently (same account sign-in, its own separate pairing code).
4. **What sign-in actually newly unlocks**: `getBrand()` reads the signed-in user's own `brands` row directly (RLS policy `auth.uid() = owner_user_id`, confirmed live against the schema), letting the sidebar show the real brand name even before this device is paired — previously that name only ever came from `cloud.js`'s post-pairing heartbeat, so a fresh, unpaired install showed nothing. Camera data itself is untouched: still local-only (discovery/manual-add/sample-clip), still pushed to the cloud via the existing per-agent heartbeat — deliberately not fetched from the cloud on sign-in, since a camera's connection details are LAN-bound and agent-scoped by design (`ADR-071`), and pulling a brand-wide camera list would leak one location's cameras into another's UI.

**Consequences.** A brand with N locations means the same account credentials get typed into N desktop installs, each still separately paired — unchanged operationally from today, just gated behind a login first. Nothing here touches `cameras`/`agents` RLS or schema. Known gap, same class already flagged for camera passwords (`cameras/store.js`): the session is stored in plain `electron-store` JSON, not OS-keychain-backed — acceptable for this POC, not for a real multi-operator rollout.

---

## ADR-079 — Device registration happens automatically on sign-in; the pairing-code flow is removed, not just supplemented

**Date:** 2026-09-05 · **Status:** accepted, implemented, verified end-to-end against real infra

**Context.** Same day as `ADR-078`, operator asked directly: "do i even need a log in? the idea is that once i log in, after adding the cameras, the backend knows what to display on the cloud console." That's a fair challenge to `ADR-078` point 3's "pairing is untouched" call — walking through it exposed that the pairing code wasn't actually proving anything sign-in doesn't already prove. `brands.owner_user_id` is unique (one brand per account), so the moment a device signs in, the backend already knows exactly which brand it belongs to. The pairing code's only remaining job was minting *this device's own* `agents` row — and that's a mechanical step (find-or-create by `device_id` under the caller's own brand), not something that needs a human to generate a code on one screen and retype it on another.

**Decision.**
1. **New route `pic-vision-cloud-console/app/api/agents/register`**, authenticated by a raw Supabase access-token bearer header (not a cookie session — the caller is the desktop app) via a new `lib/supabase/bearer.ts` client. Deliberately *not* the service-role admin client, matching `lib/supabase/admin.ts`'s own header warning against using it for a request that's really a signed-in owner acting on their own data — RLS (`auth.uid() = owner_user_id` / `brand_id in (owner's brands)`) is the real access boundary here, same as every cookie-authenticated console route.
2. **Same find-or-create-by-`device_id` reclaim logic `/api/agents/pair` had**, just keyed off the authenticated user's own brand instead of a pairing-code lookup: an unrecognized `device_id` gets a new `agents` row, a known one gets its token rotated (the old plaintext can't be recovered from its stored hash to hand back unchanged, and if the caller lost track of it, nothing else could still be relying on it).
3. **`electron/auth.js`'s `signIn()` calls this automatically** right after a successful password grant, but only if `getCloudConnection()` is currently null — re-signing in on an already-registered machine doesn't rotate its token or touch its `agents` row. A `registerDevice()` retry also runs at app startup (`main.js`) for a device that's signed in but never successfully registered (e.g. the console was unreachable at sign-in time), and `CloudPage.jsx` offers the same retry by hand.
4. **The pairing-code mechanism is deleted, not deprecated-in-place**: `/api/agents/pair` and `/api/agents/pairing-code` routes, `generatePairingCode()`, and the Settings page's "Pairing code" utility tab are all removed — `desktop/electron/cloud.js`'s `pairAgent` is gone too, replaced by `registerAgent(accessToken)`.

**Multi-location, addressed explicitly (this is what the operator's question was really asking):** a brand with two venues still ends up with two distinct `agents` rows — nothing about that changes. What changes is *how* each one gets created: the operator signs in with the same account on each location's machine, and each machine's own locally-generated `device_id` is what keeps them distinct, not a manually-relayed code. Verified directly, not just reasoned through: registering two different `device_id`s under one signed-in session produced two separate `agents` rows under the same brand; re-registering the same `device_id` reused its existing row and only rotated its token.

**Verification.** Ran the full flow against real infra before calling this done, not just read the code: a throwaway, pre-confirmed Supabase user was created via the admin API, signed in through the actual password-grant endpoint, and used to call the new route against a local `next dev` server three times — create, reclaim (same `agentId`, rotated `apiToken`), and a second `device_id` (distinct `agentId`, same brand). All three passed. Test user, brand, and both agent rows were deleted afterward — nothing left behind in the shared project. Separately, the real already-running desktop app (signed in as the actual operator account, already connected from a pre-ADR-078 pairing) surfaced one real regression: `CloudPage.jsx` was renamed to read `connection.connectedAt`, but that operator's already-stored local connection JSON still had the old field name (`pairedAt`), so it rendered "Registered Invalid Date." Fixed with a fallback (`connection.connectedAt ?? connection.pairedAt`) rather than a migration step, since this is local, disposable POC state.

**Consequences.** `desktop/README.md` and `ADR-078`'s own status line updated to point here. No pairing code exists anywhere in the system anymore — a device that can't reach the console at sign-in time has no manual fallback beyond CloudPage's retry button (calling the same automatic path again), which is judged sufficient for this POC's scale (one operator, few venues) but wouldn't be if pairing needed to happen without ever unlocking the full app (e.g. a kiosk-mode install) — not a currently real requirement.

---

## ADR-080 — Recording and calibration controls move to the cloud console; desktop keeps only the LAN-bound halves

**Date:** 2026-09-05 · **Status:** accepted, implemented, verified end-to-end against real infra (not a real camera — see Verification)

**Context.** Operator: "i dont think i want users to calibrate and record on desktop client. they should be performing those tasks on cloud console." Recording already had a console-side control path (`ADR-077`, built and verified against a real camera earlier the same day) — the desktop's own local Start/Stop button was a redundant second way to do the same thing, and `ADR-077`'s own "Consequences" section had already flagged removing it as the next step. Calibration was a real reversal: `ADR-077` explicitly scoped it *out* the same day ("scoped out, not just deferred... the permanent home for it"), reasoning that clicking 14 points needs no LAN access (`PIC-75` already made it snapshot-first) but that a second command round-trip wasn't worth building yet. The operator's new request superseded that call.

Checked before building, not assumed: `save_calibration.py` (the homography fit) needs the snapshot file on local disk to run, and `pipeline.js` requires a real local file path (`--calib <path>`, `existsSync`-checked) to invoke a job — so the finished `calib.json` can't be R2-only, confirmed directly with the operator when they asked "can the calibration file be sent directly onto R2?" The snapshot travels desktop→R2→console; the math still runs on the desktop (unchanged Python); the finished file gets an *additional* R2 backup for durability, but the local copy stays authoritative.

**Decision.**
1. **Recording**: `desktop/src/pages/CameraDetailPage.jsx`'s `RecordingControl` becomes read-only (still polls and shows elapsed time/save path, no Start/Stop buttons). `captureAPI.start`/`stop`, their IPC handlers, and the now-unused `startRecording`/`stopRecording` imports in `main.js` are removed outright, not left as dead code. The console's existing Start/Stop control (`ADR-077`) is untouched.
2. **Calibration — schema**: one migration on `agent_commands` — widened the `type` CHECK to add `grab_calibration_snapshot`/`apply_calibration`, and added a `params jsonb` column (console→agent command input; the existing `result` column is agent→console output only, and had no home for the 14 clicked points `apply_calibration` needs to send down).
3. **New `cloud_pipeline/upload_calibration_snapshot.py`**: a thin CLI wrapping the already-generic `r2_storage.upload_file` — no Node/boto3-equivalent client written, same "invoke the existing Python as a subprocess" convention `calibration.js` already follows for `save_calibration.py`. Snapshot keys are random UUIDs (`calibration-snapshots/<uuid>.png` — ADR-075's "the object key is the entire access boundary," and a calibration snapshot has no reason to be guessable the way a shareable reel does); the backup key is stable per camera (`calibration-backups/<camera_id>.json`, meant to be overwritten each recalibration).
4. **`desktop/electron/calibration.js`** gains `grabAndUploadSnapshot(camera)` (grabs + uploads, tracks the still-needed local snapshot file in a module-level `Map` keyed by camera id instead of discarding it immediately — the gap until the operator finishes clicking on the console is now human-paced, not modal-lifetime-paced, with a 15-minute sweep for abandoned attempts) and `applyPendingCalibration(camera, points)` (calls the **unmodified** `saveCalibration`, then best-effort backs the result up to R2). `desktop/electron/cloud.js`'s `runCommand` gets two new branches following its existing flat-dispatch shape; the sample-clip recording guard moved to only gate the two recording command types, since a sample clip can absolutely be calibrated (`takeCalibrationSnapshot` already seeks into the file for that case).
5. **Console**: `/api/commands` accepts the two new types plus an optional `params` field (validated as exactly 14 `[x,y]` pairs for `apply_calibration`); `/api/agents/commands` now selects `params` too. A new `CalibrationModal` in `cameras-client.tsx` is a direct port of the desktop original's click-scaling math and SVG point overlay, polling `agent_commands` directly (browser client, already RLS-readable) instead of using IPC. `.dialog*` CSS classes, present in desktop's "Nocturne" system but never ported to the console's, were added verbatim (same precedent as `.btn`/`.field`/`.input`/`.radio`).
6. **Desktop keeps** `CalibrationControl`'s "Import file…" fallback (`pickCalibFile`) — a local-filesystem recovery path, not "performing calibration" the interactive way, and it needs to stay local since it reads a file the console has no access to. `CalibrationModal` (the 14-point clicking flow) and its trigger button are removed from desktop entirely.

**Verification.** `python3 -m pytest -q tests/` (132 passed, unaffected — no Python logic changed beyond the new thin upload script and an unmodified `save_calibration.py`/`saveCalibration` call site); `npx tsc --noEmit` clean in `pic-vision-cloud-console/`. Live-infra checks, all using synthetic/throwaway data, never a real camera (per the standing "no live camera snapshot testing" rule — neither configured real camera is confirmed pointed at an actual court): (1) `upload_calibration_snapshot.py` against a synthetic test image, round-tripped through the real R2 bucket and `cdn.picvisionai.com`, confirmed byte-identical and correctly `image/png`; (2) `save_calibration.py` invoked directly with synthetic points against that same image, confirming the exact stdin/CLI contract `applyPendingCalibration` uses; (3) a full browser-driven UI run (throwaway Supabase test account, a fake registered agent/camera, a script standing in for the desktop's heartbeat loop but running the *real* Python scripts) — signed in, opened the fake camera, clicked Calibrate, watched a real snapshot load from R2 in the browser, placed 14 real mouse clicks, saved, and got a real reprojection-error result back, all through the actual `/api/commands`/`/api/agents/commands` routes and the real `agent_commands` table. All test rows/objects/auth users deleted afterward. **Not verified**: the real Electron-integrated code path in `desktop/electron/calibration.js`/`cloud.js` (the Map-based pending-snapshot tracking, the real heartbeat dispatch) — deliberately not run against the operator's actual live app in this session, since that would have required either redirecting their real, currently-connected desktop agent away from production or deploying this to production first; both are real next steps, not yet done.

**Consequences.** `TECH_SPEC.md` §12 and `desktop/README.md` need updating in this same change per repo convention (see next entries). Calibrating now costs two command round-trips (up to ~30s agent heartbeat + a few seconds of console polling, each) instead of an instant local modal — the same latency trade-off `ADR-077`'s recording control already established and the operator already accepted there. Nothing here has been deployed: the console changes are local/uncommitted, and the operator's live desktop app is still running pre-`ADR-080` code until both sides are shipped and it's restarted.

---

## ADR-081 — Desktop app's remaining mock pages resolved: Credentials removed, Alerts replaced by a real Log, Scan settings made real

**Date:** 2026-09-05 · **Status:** accepted, implemented, verified against the operator's real running app

**Context.** Same session as `ADR-080`, continuing the theme of the desktop app doing only what's real. Three separate operator requests, handled one at a time but sharing one throughline: "credentials" as a page never corresponded to anything (no stored-credential-set feature exists or was asked for), "alerts" was pure Claude Design mockup with zero backend, and "scan settings" was mostly mockup too but — checked directly before assuming — two of its four panels actually mapped onto real, already-existing parameters (`networkSweep.js`'s `sweepNetwork` already took an arbitrary `cidr` and a `timeoutMs`; only a single auto-detected range and a hardcoded `400` were ever passed in).

**Decision.**
1. **Credentials removed entirely** — `CredentialsPage.jsx`, its nav entry, and `MOCK_CREDENTIALS` deleted outright, not left disabled. The Cameras page's bulk-select dialog (which referenced "the Credentials page's stored credential sets") now says plainly that no such feature exists.
2. **Alerts replaced by a real "Log"** — new `electron/activityLog.js` (capped-200, `electron-store`-backed, same per-concern convention as `cameras.json`/`cloud.json`/`auth.json`), with `logEvent()` calls added at the real signal each event type already represents: camera online/offline transitions (`cloud.js`'s existing 30s `cameraStatuses()` poll, previously discarded every tick), recording started/stopped/failed (`capture.js`), calibration completed/failed with the real reprojection error (`calibration.js`), cloud pipeline jobs started/finished/failed (`pipeline.js`, logged directly in the job process's own `exit` handler rather than a separate poll — simpler and more immediate than the originally planned "check on the next heartbeat tick"), cloud console connect/disconnect (`cloud.js`), and sign-in/out (`auth.js`). Went through the mockup's original 5 sample alerts one by one before deciding scope: 2 mapped onto a real signal, 1 depended on the just-removed Credentials feature, 1 needed a per-vendor firmware-update-check capability nothing here has or could get generically, and 1 named a real but *different* existing concept (`scripts/check_drift.py` detects camera-mount movement, not the mockup's NTP clock-sync idea) — automating that script is real new scope, left out of this pass. Pipeline logging deliberately reports only start/finish, not every intermediate stage (confirmed with the operator) — that detail already lives in `CameraDetailPage.jsx`'s live `CloudJobRow` progress row; repeating it in a history log would be noise.
3. **Scan settings made real, narrower than the mockup** — new `electron/scanSettings.js` persists extra RTSP-sweep ranges and the per-address timeout; `cameras:sweep`'s handler now sweeps the auto-detected primary range plus every saved extra range, merging hits and treating a bad/oversized extra range as best-effort (logged and skipped, not allowed to fail the whole scan). Two mockup panels dropped entirely rather than left disabled: the protocol checkboxes (4 of 7 don't exist in code — mDNS/Bonjour, SSDP/UPnP, vendor probes, RTSP stream probe — and the 3 real ones already run unconditionally with nothing to toggle) and the scan-cadence radios (auto-scan-on-launch was already explicitly removed once, 2026-09-03, "operator's call" — rebuilding it as a setting would quietly reopen that decision). Extra ranges only ever extend the RTSP sweep, never ONVIF WS-Discovery, which is multicast and can't reach a different subnet regardless of configuration — the UI says so directly rather than implying otherwise.
4. **`mockData.js` and `PreviewBanner.jsx` deleted** — once Settings' real panels replaced its mock ones, nothing left imported either.

**Verification.** All three changes restarted and checked against the operator's real, currently-running desktop app (still signed in, real cameras, real cloud console connection) — not just unit-level: triggered a real calibration on Court 3 through the console and confirmed the resulting "Calibrated Court 3 — reprojection error X ft" entry appeared in the real Log tab (then cleared via the real "Clear log" button and the camera's real `calib.json` restored from backup, since the test used synthetic points); added/removed a real extra scan range and changed the real timeout, then ran an actual "Scan" and confirmed it swept both ranges together without error (then removed the test range and restored the default timeout).

**Consequences.** `TECH_SPEC.md` §12 and `desktop/README.md` updated in the same change. The desktop app's page set is now fully real or fully gone — no illustrative/mock page remains (Alerts/Credentials/Settings were the last three). Not yet deployed/committed at time of writing this entry.

---

## ADR-082 — Console gains an agent Disconnect/revoke control; desktop's local secrets get OS-vault encryption; a real `DEFAULT_CONSOLE_URL` bug found and fixed along the way

**Date:** 2026-09-05 · **Status:** accepted, implemented, verified against real production infrastructure

**Context.** A commercial-venue-readiness review (prompted by the operator asking "is the current design capable of accommodating a commercial sports venue?") surfaced that a lost/stolen laptop's long-lived agent API token had no way to be revoked, and that camera passwords, the Supabase session, and that same API token were all stored in plaintext JSON on disk (`electron-store`'s known, self-documented POC gap — see `cameras/store.js`'s original header comment). Both were tracked as Linear tickets (PIC-79, PIC-84's sibling) before any code was written.

**Decision.**
1. **Console: `POST /api/agents/[id]/revoke`** — cookie-session authenticated, scoped by `brand_id` in the query itself (not just RLS). Nulls `api_token_hash` and sets `status: 'unpaired'` rather than deleting the row, since `cameras`/`reels`/`schedule_sessions`/`agent_commands` all carry a non-nullable FK back to it; reusing `'unpaired'` also means the revoked agent drops out of every existing "connected agents" query for free. A revoked device re-registering later is found again by `device_id`, not status, and reactivated with a fresh token by the existing register route — no desktop-side change needed. Overview page gained a "Disconnect" button + confirm dialog.
2. **Desktop: OS-vault encryption for the three plaintext secrets** — new `electron/secureField.js` wraps `Electron.safeStorage` (macOS Keychain / Windows Credential Manager / Linux Secret Service), with a deliberate plaintext fallback when `isEncryptionAvailable()` is false (a real condition on a headless/minimal Linux box, not hypothetical) rather than throwing — "no worse than before" is the floor, not a regression to guard against. Applied to camera `password`/`streamUri` (`cameras/store.js`), the Supabase session's `accessToken`/`refreshToken` (`auth.js`), and the agent's `apiToken` (`cloud.js`). Centralized at the one read/save choke point in each file (`listCameras`/`saveCameras`, `loadSession`/`saveSession`, `getCloudConnection`/`saveConnection`) rather than at every call site. A value that fails to decrypt (vault cleared, or moved to a different machine/OS user — keys aren't portable) resolves as `null` and degrades the same way a genuinely wrong/revoked credential already does, not as a silent garbage string. Legacy plaintext values already on disk are read transparently (no `enc:v1:` prefix means "already plain") and migrate to encrypted form the next time anything naturally rewrites that store.
3. **Found and fixed while QCing #1: `cloud.js`'s `DEFAULT_CONSOLE_URL` defaulted to `http://localhost:3000`, not the real production console** — backwards from `auth.js`'s own `SUPABASE_URL`/`SUPABASE_ANON_KEY`, which correctly default to production and treat an env var as the local-dev override. This only ever worked by accident: every call site that mattered already had a real stored `consoleUrl` to reuse (the original pairing-era registration, then every heartbeat). `registerDevice()` — the function behind both the "Connect to the cloud console" retry button and the auto-register-at-launch check — has no stored URL to fall back on and hit this default directly, and neither path had ever actually been exercised end-to-end since ADR-079 shipped it. Surfaced as a generic `TypeError: fetch failed` (a real connection refusal, not an HTTP error), which looked environmental at first rather than a wrong URL — confirmed by testing plain Node's own `fetch` against the same hosts at the same moment (succeeded) before finally reading the actual default-parameter value. Fixed by flipping the default itself to `https://console.picvisionai.com`.
4. **Also fixed while QCing #1: the Cameras page had no `status != 'unpaired'` filter on its agent lookup**, unlike Overview. A revoked device's cameras kept showing up normally, and Start/Stop recording on one would queue a command into `agent_commands` that could never be picked up — no error, just a silently stuck `pending` row. Fixed in both the initial server-side query and the client-side poll (which had no agent filter *at all*, relying purely on RLS).

**Verification.** All against real production infrastructure, not synthetic: revoked the operator's one real agent, confirmed a real `401` from the live heartbeat endpoint with the old token; found the `DEFAULT_CONSOLE_URL` bug trying to reconnect through the real UI; fixed it, restarted the real app, and confirmed the actual "Connect to the cloud console" button worked end-to-end for the first time; confirmed the resulting `apiToken` was written encrypted (`enc:v1:` prefix) to `cloud.json`; triggered a no-op camera rename to force a re-save and confirmed `cameras.json`'s `password`/`streamUri` came back encrypted while the two real cameras (Synology, Tapo C200) still connected fine through the decrypt round-trip.

**Consequences.** One real gap intentionally left open, tracked separately (PIC-86): revoking an agent mid-recording has no remote stop path now that ADR-080 removed the desktop's local Start/Stop buttons — needs its own design decision, not a QC-pass fix. A second, lower-priority gap also found and filed (PIC-87): the operator's one real device's local `deviceId` had already drifted from the server's `device_id` before any of this testing, for unknown reasons, causing one duplicate agent row.

---

## ADR-083 — Reel share pages read through a scoped lookup function, not a public SELECT on `reels`; the report route pins ownership

**Date:** 2026-09-06 · **Status:** accepted, code committed; production migration + reel-page deploy pending operator approval (PIC-94)

**Context.** A full codebase review (structure/security/aesthetics across the Python pipeline, `desktop/`, `pic-vision-cloud-console/`, `reel-page/`) checked the live Supabase RLS policies directly rather than trusting the code comments describing them. The `reels` policy "anyone with the id can read a reel (share links)" (migration `20260904090713`) was `USING (true)` for `anon, authenticated`. Since the anon key is bundled into every browser client by design, that meant `GET /rest/v1/reels?select=share_id,r2_key_ranked,brand_name` with no filter returned every reel in every brand — share ids, stable unsigned CDN video URLs, camera labels — verified against production. The comments in `reel-page/lib/supabase.ts` and `app/r/[shareId]/page.tsx` described a "must know the id" gate that PostgREST never enforces: a `USING (true)` policy gates nothing, a `WHERE` clause is the caller's choice. The same policy also let any signed-in user of any brand read any reel row, and therefore fetch any video through `/api/reels/[id]/video`. Two adjacent leaks were found on the same path: `lib/brand.ts` fell back to `user.email` as the brand name, which the reels route denormalized into `reels.brand_name` and the share page rendered as the venue header (the 3 live rows carried the operator's email, stale after the brand was later renamed); and `POST /api/agents/reels` accepted caller-supplied `id`/`shareId`/`bucket`/`rankedKey` with no ownership check, so one brand's bearer token could add a slide to another brand's public share page or point a row at any object in the bucket. Blast radius today is one brand and three reels; none of this is acceptable the day a second venue signs up.

**Decision.**
1. **Share-page reads go through `get_reels_by_share_id(uuid)`**, a `SECURITY DEFINER` SQL function (console `supabase/migrations/20260906120000_reels_share_lookup_function.sql`) granted to `anon`/`authenticated`, returning rows for exactly the one `share_id` passed in. The anon SELECT policy is dropped in a *separate* follow-up migration (`20260906120100`) so it can be applied only after reel-page is deployed on the function — applying it first would 404 every existing share link. reel-page validates the id as a UUID before calling.
2. **Brand name is joined live from `brands` inside that function** rather than read from the denormalized column, so renames propagate; any email-shaped name resolves to null. `ensureBrand()` no longer falls back to the email at all (`'My brand'`), the report route never writes an email-shaped `brand_name`, and the migration backfills the existing rows.
3. **The report route pins what a bearer token may claim:** `id` and `shareId` must be UUIDs; `rankedKey` must equal `reels/<id>.mp4` exactly (the object key is the whole access boundary per ADR-075, so the row must not be able to point elsewhere); a `shareId` already used by another agent's rows is refused with 403; a duplicate `id` returns 409 instead of a raw Postgres message. The pre-ADR-075 "no id, let Postgres default it" path is removed — `cloud_pipeline/run_desktop_job.py`, the only caller, already sends exactly this shape.
4. **The live RLS set is now in version control** (`supabase/policies.snapshot.sql`, a read-only dump) as a stopgap: the 13 earlier migrations were applied through the dashboard/MCP and never exported, which is *why* this policy was only discoverable by querying production. Exporting the real migrations is PIC-103.

**Verification.** Both apps `tsc --noEmit` clean. The enumeration itself was reproduced against production before the fix (`content-range: 0-2/3`, all rows). Post-fix verification is gated on applying the migration and is spelled out step-by-step in PIC-94.

**Consequences.** Share links keep working unchanged for recipients; the only behavior change is that a direct anon select on `reels` returns nothing. Two things this rules out: any future public read of `reels` must be a new function, not a policy; and `reels.brand_name` is now a fallback, not the source of truth. Also filed from the same review, not fixed today: PIC-95–108 (desktop hands decrypted secrets to the renderer, Electron 33 EOL, secrets on argv, no CSP, `webapp.py` on `0.0.0.0` unauthenticated, nested-repo tracking, mock-data pages unbannered, design tokens bypassed, Python hygiene). `pytest.ini` with `testpaths = tests` was added in the same change because the documented `make test` had been silently aborting at collection on `archive/tests/`.

---

## ADR-084 — The desktop agent goes thin: it uploads recordings, and the operator's own machine runs the pipeline

**Date:** 2026-09-06 · **Status:** accepted; console + runner + desktop built and verified end to end, packaging in progress

**Context.** The operator asked to package the desktop app so pilot venues could install it (PIC-84, "I need v1 soon"). Packaging turned out not to be blocked on signing or on `electron-builder` config at all. It was blocked on what the app *does*: `desktop/electron/pipeline.js` spawned `cloud_pipeline/run_desktop_job.py`, which is the entire RunPod orchestrator — it uploads video to R2 with the operator's R2 keys, creates a GPU pod with the operator's `RUNPOD_API_KEY`, and scp/ssh's into it. `calibration.js` likewise spawned `save_calibration.py` (OpenCV) and `upload_calibration_snapshot.py` (R2 keys again). Shipping that to a venue means shipping a Python venv, OpenCV, ssh, and — fatally — the operator's cloud credentials on every venue laptop, where a `.dmg` is trivially unpacked. `desktop/README.md:800` and STRATEGY.md §5 had already called per-venue credential scoping a hard prerequisite (PIC-71). Freezing the Python with PyInstaller would have made the app installable while leaving that exact problem in place, so it was rejected.

**Decision.** Split the work at the network boundary rather than at the language boundary.

1. **The venue's Mac becomes a thin agent.** It does only what must happen on the camera's network: discover/manage cameras, record, grab a calibration snapshot. To process a session it asks the console for a job, streams the raw 10-minute segments to presigned R2 URLs the console issues, and polls for progress. It holds no cloud credentials, no Python, no ssh. Segments are uploaded as-is rather than concatenated locally, so no single object approaches R2's 5 GB single-PUT limit.
2. **The console owns a job queue** (`jobs` table + `claim_next_job()`, `FOR UPDATE SKIP LOCKED`, reclaiming a job whose runner has been silent 15 minutes). Agent routes are bearer-authenticated as before; runner routes use a separate `RUNNER_TOKEN`, because the runner acts across every brand and an agent token must never leave its venue. **The console inserts the `reels` rows itself** from the finished job's `agent_id` — so ADR-083's ownership rules still apply and the runner never needs an agent's identity.
3. **The operator's workstation runs `cloud_pipeline/job_runner.py`**, which claims jobs, downloads the segments, joins them with the same ffmpeg concat `pipeline.js` used to run, and calls `webapp.pipeline.run_cloud_job(job_dir)` **unchanged**. The pipeline itself was not touched.
4. **Calibration follows the same route.** The fit needs OpenCV, so it became a `kind='calibration'` job rather than an agent command; the fitted calib.json lives on the camera's console row and is attached to every later reel job from there. The desktop keeps no calib.json at all, and `is_calibrated` was removed from the heartbeat upsert — otherwise every heartbeat would have overwritten the real value with `false`.
5. **`status.json` stays the UI contract.** `pipeline.js` still writes the same stage/message/progress shape, now mirrored from the console, so `main.js`'s handlers and the renderer's `CloudJobRow` needed no changes. Two new stages (`upload`, `queued`) are the agent's own.
6. ffmpeg/ffprobe are bundled (`ffmpeg-static`, asarUnpack'd — a Finder-launched `.app` gets a minimal PATH with no `/opt/homebrew/bin`) and Inter is bundled instead of fetched from Google Fonts (a venue LAN may have no route out).

**Verification.** Against real infrastructure, not mocks. Seven guard cases first (no/bad token, uncalibrated camera, unknown camera, oversized file, path-traversal filename, wrong runner token) — all correct. Then a real 2-minute recording: uploaded to R2 through a presigned URL, `complete` refused until `HeadObject` confirmed the object, claimed by the runner, run on a real RunPod pod (inference progress mirrored live at 2700/3605 frames), and both reels — full (3 rallies) and burst (5 rallies) — created **by the console** under one `share_id`, with the right `agent_id` and no email in `brand_name`. The share page rendered. Ingest objects and the runner's work dir were cleaned up afterwards. Cross-agent scoping was checked explicitly: a second agent's token got 404 on both GET and cancel. `uploadFile()` was additionally exercised standalone against a real presigned URL (37.7 MB, 576 progress callbacks) to confirm the Content-Length/chunked-encoding handling, which is the one thing a presigned PUT rejects outright.

**Consequences.** The venue machine is now uninteresting to steal, which is the point. The cost is that reels only get produced while the operator's runner is up: if it's offline, jobs sit `queued` and the desktop says "Waiting for processing" — acceptable for pilot venues, but it makes the runner a single point of failure with no alerting yet (filed). `run_desktop_job.py` and `upload_calibration_snapshot.py` are now dead for the desktop path. This supersedes ADR-071/PIC-68's "the local agent invokes the existing Python as a subprocess" directive and the desktop half of ADR-080's calibration flow; ADR-071's outbound-only principle is unchanged and, if anything, more strictly held. Existing local calibrations for the operator's own Court 3/Court 4 were migrated onto their console rows so nothing needed recalibrating.

---

## ADR-085 — Retire the Gemini rally verifier and its API key

**Date:** 2026-09-06 · **Status:** accepted, done

**Context.** Auditing what secrets the desktop app had access to (ADR-084) surfaced a `GOOGLE_API_KEY` in `.env` and prompted the obvious question: what is it for? It belonged to `src/verify.py` (2026-08-16), an attempt to have Gemini Flash watch a clip and judge "rally or dead time" so hand-labelling would cost less. Two facts settled it. The verdicts **changed with the video encoding alone** — the same footage, re-encoded, got different answers — so whatever it was keying on, it wasn't the play. And it was **never actually scored**: PIC-10 was blocked on a Google AI Studio spend cap and never unblocked, so no precision/recall figure for it exists. The file had not been touched since the day it was written, and nothing in the pipeline imported it — only its own test did.

**Decision.** Move `verify.py` and its test to `archive/`, delete `GOOGLE_API_KEY` from `.env`/`.env.example`, and drop `google-genai` from `requirements.txt` — the verifier was the sole user of both. `/committee-review` also uses Gemini, but through OpenRouter on a different credential, and is unaffected. `.env` was also tightened from `0664` to `0600` while in there.

**Consequences.** One fewer live credential, and one fewer thing on disk that has to be explained before shipping anything. The negative result is kept rather than deleted: `archive/README.md` records that an encoding-sensitive judge would quietly corrupt labels, which is worse than labelling by hand — especially given PIC-6's finding that labelling disagreement is already this project's largest measurement error. Anyone rebuilding this should reproduce the encoding sensitivity first. The key itself still needs revoking in Google's console, which is the operator's to do.

---

## ADR-086 — Measure the frame rate instead of assuming 30, and record what each camera is actually streaming

**Date:** 2026-09-06 · **Status:** accepted, implemented; not yet exercised against real cameras

**Context.** A discussion about which codecs real venue cameras support turned up two things nobody could see.

First, **`fps: 30` was an assumption nothing checked.** `config.yaml` records it as "confirmed once at setup (PRD §6)", but no such confirmation step exists anywhere in the venue onboarding flow, and `scripts/rank_and_reel.py` simply hardcoded `FPS = 30.0`. Court 1 was then measured at **exactly 15.00 fps** — 9,000 frames in 600.148s, counted with `ffprobe -count_frames`. The CFR conversion had been papering over this by duplicating every frame up to 30, which means: the GPU was being paid to run inference over twice as many frames as carry information, and TrackNet — which detects the ball by comparing three consecutive frames — was being handed pairs of identical images for half of those comparisons.

Worse, `track_ball`'s `max_jump=150` is a *speed* written as a distance: "how far can the ball move between two frames". It was tuned entirely on 30fps footage. At 15fps a real ball travels twice as far per frame, so a flat 150 rejects genuine fast-ball motion as a teleport — silently, and worst on exactly the shots a highlight reel exists to capture.

Second, **nothing recorded what a camera was streaming.** No codec, resolution, frame rate or bitrate was stored anywhere, despite all four changing how the pipeline behaves — and despite this project having already lost a session to HEVC damage that made `cv2.VideoCapture` stop at 930 of 121,013 frames while exiting 0 (`EXPERIMENTS.md` 2026-08-16).

**Decision.**
1. **`max_jump` and `reset_after` become frame-rate derived** (`src/track.py`): `MAX_JUMP_PX_PER_SEC = 4500` (= 150 px/frame × 30fps) and `RESET_AFTER_SEC = 0.5`. At 30fps both resolve to exactly their previous values, so every scored video and tuned parameter is untouched; only off-30 footage changes. A missing or implausible rate falls back to the 30fps values rather than producing an absurd radius.
2. **`src/render.py`'s `probe_fps()` measures the rate from packet timestamps**, bounded to the first 60 seconds. Deliberately *not* from `r_frame_rate` or `avg_frame_rate`: `capture.js` records with `-c copy`, so the container inherits whatever the camera *declares*. Court 1's file declares `30/1` in both fields while containing 15.00 fps of actual frames — a first implementation of this trusted `avg_frame_rate` and would have silently returned 30 for exactly the case it exists to catch.
3. **The ONVIF stream profile is captured and stored** (`cameras/store.js`): codec, resolution, frame rate, bitrate. This costs no extra network round-trip — `cam.connect()` already calls `getProfiles()` and populates `activeSource`; the values were being discarded. Refreshed on every heartbeat's existing connection check, which also backfills cameras added before this existed. Reported to the console (`cameras.codec/stream_*`) and shown in both UIs, with a sub-30fps rate deliberately un-muted as something to go and fix in the camera.

**Verification.** `probe_fps` measures 14.99 on the real Court 1 recording and 30.00 on the three 30fps files, and falls back to 30 on a missing file. New tests assert the 30fps no-op, the 15fps doubling, the seconds-based `reset_after`, the bad-input fallback, and — directly — that a 200px/frame ball is dropped at the old flat 150 and kept at the frame-rate-derived threshold. 128 tests pass; console `tsc` clean. **Not yet verified against a real camera**: reading a live ONVIF profile needs the camera credentials, which are OS-vault encrypted and reachable only from the running app. It will populate on the operator's next launch.

**Consequences.** 15fps cameras are supported rather than silently degraded, but they are *not* equivalent to 30fps: doubling the acceptance radius admits more background clutter, and a widened radius has already cost a real rally in this project once (see `src/track.py`'s own note on the elapsed-frame-scaling attempt). So 30fps stays the recommendation and belongs in venue setup guidance; this makes the alternative workable, not equal. The frame rate now travels with the video rather than being global, which is also the prerequisite for ever dropping the upsample-to-30 in the CFR step — the change that would halve GPU cost on such cameras, deliberately not made here.

---

## ADR-087 — Refuse to record or calibrate a camera below 30fps, and say how to fix it

**Date:** 2026-09-06 · **Status:** accepted, implemented

**Context.** ADR-086 made the tracker's thresholds frame-rate aware, which raised the obvious question: is 15fps then *good enough*? Measured directly rather than assumed (`EXPERIMENTS.md` 2026-09-06) — the same 300s of labelled footage, differing only in frame rate, scored precision 0.75 / recall 0.46 at 30fps and 0.60 / 0.23 at 15fps. **Half the rallies found, and nothing recovers them:** loosening `min_crossings` to buy recall back reached only 0.38 recall at 0.29 precision with a 6× false-positive rate — worse than the 30fps baseline on both axes. The information isn't there.

The failure mode is what makes this worth a guardrail rather than a note. A camera left on a low factory default produces no error anywhere: the recording succeeds, the job succeeds, the reel is simply thinner, and nobody can say why. With venues installing their own hardware, that is a support burden with no diagnostic trail.

**Decision.** `desktop/electron/cameras/frameRate.js` refuses both recording (`capture.js`'s `startRecording`) and calibration (`calibration.js`'s `grabAndUploadSnapshot`) for a camera reporting under **24fps**, with a message naming the camera's own address and the setting to change. The console mirrors the rule (`cameras-client.tsx`) so the buttons are disabled with the reason visible, rather than the operator discovering it from a failed command a round-trip later; the agent stays the authority, since it holds the real ONVIF profile.

Three deliberate details. **30, the rate everything was actually tuned at** (operator's call, revised from an initial 24 that would have let a 25fps camera through — that leniency was never evidence-backed either, since only 30 and 15 were ever measured). Compared with a little slack — anything at or above **29** passes — because 29.97 (NTSC) is a real rate meaning "30" in practice, and the measured value is sampled off a few seconds of live video, so blocking a genuine 30fps camera that read 29.6 would be a false alarm sending a venue to change a correct setting. **Blocks only on a frame rate actually known** — an RTSP-added camera never went through ONVIF and reports no profile, a sample clip has no camera at all, and guessing for those would refuse real setups over missing data. **Calibration is gated too**, not just recording: clicking 14 court points on a camera that can never yield decent reels is wasted operator time.

**Verification.** Seven tests (`frameRate.test.js`) covering the 30fps pass, the 25fps pass, the 15fps refusal, the message naming address and target setting, the unknown-rate cases (undefined/0/null/string), and boundary inclusivity. These are the desktop app's **first automated tests** — `node --test`, no new dependency, wired to `npm test`, which the 2026-09-06 review had flagged as entirely absent.

**Amended same day (1) — the ONVIF profile alone left two holes.** A camera added through the RTSP fallback never goes through ONVIF and reports no profile at all, so it skipped the guard entirely; and not every ONVIF camera fills in `frameRateLimit`. Both now fall back to measuring the rate off the live stream (`capture.js`'s `measureStreamFps`, counting packet timestamps over 5s — no decoding, so it never produces an image). `rtspProbe.js` had deliberately avoided ffprobe because bundling ffmpeg was "a real packaging concern for something shipped to venue owners"; ADR-084 ships ffmpeg anyway, so that constraint is gone. The measurement is also the *better* evidence — ONVIF reports the camera's configured limit, this reports what actually arrives, and the two diverge under network loss. Validated against files of known rate: 15.01 on the real 15fps recording, 30.02 on a 30fps clip, null (never blocks) on probe failure. `frameRate.js` stays pure of Electron imports so it remains testable under plain `node --test` — caught by the tests themselves when a `binaries.js` import broke them.

**Amended same day (2) — trusting ONVIF's number left the worst case uncovered.** The first amendment only measured when ONVIF reported *nothing*. That still trusted a camera that claims 30 and delivers 15 — weak Wi-Fi, a camera that throttles under low light, a sub-stream slower than its profile — which is precisely the silent halving this ADR exists to prevent, and the one case no other part of the system would ever surface (the recording succeeds; only the reel comes out thin). Now measured on *every* add, with both numbers kept: `profile.fps` (configured, from ONVIF) and `profile.measuredFps` (what actually arrived). The measured value decides pass/fail, since detection quality depends on frames that arrive, not on intent.

The two cases get **different messages**, because they need opposite actions: set to 15 → "change the camera's setting to 30"; set to 30 but 15 arriving → "the camera's settings are fine, this is a network problem — check Wi-Fi or use a cable". Sending a venue to change a setting that is already correct wastes their time and costs trust. An RTSP-added camera has no configured rate at all, so it can't distinguish the two and falls back to the settings advice rather than guessing at the network. The console mirrors all of this (`cameras.stream_measured_fps`), and its Stream column shows both numbers when they diverge by more than 15% — "30fps, 15 arriving" — since that gap *is* the diagnosis. `setCameraProfile` deliberately carries `measuredFps` forward across heartbeats rather than refreshing it: the probe costs ~5s of live connection, fine once on add, not every 30s per camera.

**Amended same day (3) — "no warning" was still ambiguous, and two connection types were never checked.** Relaunching the real app exposed the rest: only the ONVIF camera had a profile. An RTSP camera is measured at add time but nothing ever backfilled the ones added earlier, and a **sample clip had no profile at all** — a local file with a real frame rate, readable in milliseconds, that skipped the guard entirely. Both now measured, backfilled once per camera per app run (in memory, so an unreachable camera retries next launch rather than every 30s). `measureStreamFps` became async in the process: as `spawnSync` it held the single-threaded main process for the full probe and froze the whole UI. It also skips the RTSP transport flag for a plain file, so a finished recording or a sample clip reads instantly.

Two further fixes fell out. `setCameraProfile` force-preserved the stored `measuredFps` — correct for stopping the 30s ONVIF heartbeat wiping it, but it also silently discarded everything the backfill wrote; an explicit value from a caller now wins. And **a finished recording is now re-measured on every stop**: free, more truthful than probing the live stream (it's exactly what the pipeline will be handed), and the only mechanism that would ever notice someone changing an RTSP camera's frame rate after it was added.

Finally, **the UI distinguishes three states, not two**: measured and fine, too low, and *not determined*. Previously "no warning" meant either "checked, fine" or "never managed to check" — indistinguishable, which is the same silent-failure shape this ADR exists to remove, moved up one level.

**Amended same day (4) — the check had to reach the cloud job, not just the desktop.** The desktop guard only covers *starting* a recording, and a camera can degrade mid-session: indoor light falling is the common cause (cameras lengthen exposure and drop frame rate to compensate), and evening is exactly when a venue is busiest. So a session that started fine could still record two hours at 15fps, and `run_cloud_job` had no frame-rate check at all — the venue would upload it, rent a pod, and get a thin reel with the evidence sitting unused. New `src/video_quality.py` gates on the **actual recording**, first thing in `run_cloud_job`, before the CFR encode, the R2 upload or the pod. It costs 0.36s on a 21-minute file (packet timestamps only, no decoding) against the R2 transfer and GPU minutes it can save.

**Reported as a per-bucket profile, not one average, because the two failure shapes need opposite responses.** Measured on the real Court 1 recording: exactly 450 frames in every 30-second bucket, dead flat — that camera is *configured* at 15, so "change the setting" is right and the whole session is degraded. A mid-session drop looks nothing like that: fine, then sagging, then maybe recovering. One averaged number reports "22 fps" for both and hides which happened, so the two get different messages — configured too low, versus conditions changing.

**And the pass/fail rule is the degraded *fraction*, not the median** — caught by building the case rather than reasoning about it. A synthesised session that ran 30fps for half its length and 15fps for the other half has a median of 30 and **passed** an earlier median-based version of this gate: half a session of missing rallies, waved through. It now fails when more than half the input sits below the floor (`MAX_DEGRADED_FRACTION`, a marked judgement call — no partially-degraded session has been scored). Lesser degradation passes with the fraction recorded, so a thinner reel stays explainable.

**What bounds the risk of that number being wrong is the size of a job's input, which is about to change.** Today the runner concatenates a whole session into one job, so a failure here costs the entire session — which is why the threshold is set permissively at half. Under ADR-066's rolling 10-minute chunks (decided, not built) each chunk is its own job, and the same rule would reject only the 10 minutes that were genuinely bad while the rest of the session still produces a reel. The threshold is worth revisiting when chunking lands: it is much safer there, and could reasonably be tightened.

**Amended same day (5) — the measurement never refreshed, so fixing a camera changed nothing.** Reported directly: the operator raised Court 1's frame rate on the camera and neither the app nor the console noticed. The backfill returned early once a profile was complete and its attempt-tracking was per-run, so a measurement taken once was effectively permanent. Worse, `effectiveFps()` prefers the measured value over the configured one, so a stale measurement would override even an ONVIF camera's freshly-reported rate — the guard would keep refusing a camera that had already been fixed, which is the most corrosive failure available here.

Now re-measured on three triggers: never measured or missing fields; **the ONVIF-reported rate having changed since the measurement was taken** (`measuredAtFps`, which is precisely the "someone changed the setting" signal); or the measurement going stale (10 minutes). Skipped while recording, since the probe opens a second RTSP session and some cameras permit only one — and a finished recording is re-measured on stop anyway, which is better evidence.

**Consequences.** A venue cannot silently run a misconfigured *or* under-delivering camera, whichever way it was added, and the fix is self-service. What remains unknown — and so never blocks — is a sample clip and a stream whose probe failed. The floor now matches the only rate the pipeline was tuned at, so nothing rests on inference between the two measured points. Measuring costs a live connection and ~5s on the add path for cameras without an ONVIF frame rate, which is why the ONVIF value is still preferred when present.

---

## Template

```markdown
## ADR-NNN — <short imperative title>

**Date:** YYYY-MM-DD · **Status:** accepted

**Context.** What situation forced a choice? Include the number or observation that mattered.

**Decision.** What was chosen.

**Consequences.** What this costs, what it rules out, and what would make us revisit.
```

## ADR-088 — The renderer never sees a camera password

**Date:** 2026-09-06 · **Status:** accepted, implemented

**Context.** ADR-082 encrypted camera passwords, stream URIs and the agent API token at rest with the OS vault, on the reasoning that a stolen laptop shouldn't hand over a venue's cameras. The 2026-09-06 codebase review then found the obvious hole (PIC-97), confirmed again while assessing packaging readiness: `cameras:list` returned `listCameras()`, which maps `decryptCamera`, so **every page load handed the renderer fully decrypted camera objects**. `cloud:status` did the same with the agent API token on every 30-second poll. The camera detail page rendered `streamUri` on screen with a Copy button — and the RTSP-direct fallback embeds credentials in that URI, as `store.js`'s own comment says.

So the encryption protected the disk and nothing else. Anyone who could open the app, or its DevTools, could read every camera password at a venue.

This was tolerable while the app only ran on the operator's own machine. It stops being tolerable the moment there is an installer: packaging means these credentials sit in the renderer of an Electron app on machines the operator does not control, in venues, around staff and contractors. That is why this blocked packaging rather than being filed as cleanup.

**Decision.** Secrets stop at the main process.

`store.js` gains `publicCamera()` — drops `password` outright, stars the credentials out of `streamUri` — and `listCamerasForRenderer()`. Every IPC handler that returns a camera (`list`, `add`, `addRtsp`, `addSampleClip`, `rename`) goes through it. `cloud:status` strips `apiToken`, which nothing in the UI ever read. `listCameras()` stays as-is for internal callers: capture, live view, calibration and the heartbeat genuinely need the real credentials, and they run in main.

A **redaction, not a whitelist**, for the camera shape: a new harmless field shouldn't need a change here to become visible. The heartbeat's outbound payload is the opposite — an explicit field allowlist — because that crosses to the cloud, and was already correct.

The Streams panel keeps working. What it *displays* is redacted; Copy calls a new `cameras:revealStreamUri` at click time, so a URI you can paste into VLC still reaches the clipboard, but the credentials exist for the length of a clipboard write rather than the length of the session. Exposing them becomes a deliberate act instead of something every render does.

**Verification.** Six tests (`cameras/redaction.test.js`), pinning this specifically because it is the kind of fix a later refactor undoes invisibly — swap `listCamerasForRenderer()` back to `listCameras()` to fix an unrelated bug and the app looks identical. One test serialises the whole redacted object and asserts the password appears nowhere in it, rather than checking named fields.

That test immediately caught a real leak in the first regex: `[^/@]+@` stops at the *first* `@`, so a password containing one — legal, and it happens — left its tail on screen as `rtsp://***:***@ss@10.0.0.5`. Now `[^/]*@`, greedy to the last `@` before the path.

**Not addressed here.** Electron 33 is still end-of-life (PIC-98), and the desktop UI has still never been clicked through since the 2026-09-06 redesign. Both remain packaging blockers.

## ADR-089 — Billing runs on ECPay, not Stripe, because Stripe does not serve Taiwan

**Date:** 2026-09-07 · **Status:** accepted, implemented, not yet charging

**Context.** PIC-83 needed a way to charge venues. The default assumption was Stripe. It doesn't apply: Stripe supports 46 countries and Taiwan is not among them, so a Taiwan-registered business cannot open a merchant account at all. The usual workarounds — a US entity via Stripe Atlas, or a merchant-of-record like Paddle — both add an entity or an intermediary before the first customer exists.

**Decision.** ECPay (綠界), the local gateway, using its 定期定額 recurring credit-card product. Per camera, per month; one camera is one court in this system, so the camera count is the quantity.

Three properties of ECPay shape the implementation and are not Stripe-shaped:

- **Checkout is a browser form POST** to their cashier, not an API call returning a session URL. The Subscribe button fetches a server-signed, self-submitting form.
- **Results arrive as server-to-server POSTs** that must be answered with the literal string `1|OK`, or ECPay redelivers. Those endpoints are necessarily public, so `CheckMacValue` is the entire authentication boundary.
- **The charge amount is fixed for the life of a recurring order.** There is no equivalent of updating a subscription quantity; changing what a venue pays means cancelling and creating a new order. The billing page therefore *reports* camera-count drift rather than reconciling it (operator's call).

Cancellation is a different endpoint family that authenticates by AES-128-CBC encrypting the payload rather than signing it — same secrets, different mechanism, kept in a separate module so the two can't be confused.

**Verification.** Both crypto paths are asserted against ECPay's own published worked examples, because both fail opaquely and identically when wrong: a bad `CheckMacValue` is rejected with no detail, and wrong AES parameters produce ciphertext that looks perfectly valid. `npm test` covers both.

**Deliberately not done.** `PRICE_PER_COURT_TWD` ships as `null` and Subscribe stays disabled — a plausible placeholder is the kind of value that reaches production and bills someone wrongly. The tab is hidden behind the PostHog flag `console-billing` while the merchant application is pending.

**Known gap.** The Invoices table is a payment record, **not** a 統一發票. A company selling to customers in Taiwan is required to issue e-invoices; ECPay's 電子發票 is a separate service with its own credentials and the company tax ID. Required before charging a Taiwanese venue for real.

## ADR-090 — The desktop agent ships Apple silicon only, and asks our own domain for updates

**Date:** 2026-09-07 · **Status:** accepted, implemented (v1.0.0 released)

**Context.** PIC-84 needed an installable build. Three decisions came out of actually producing one.

**Decision 1 — Apple silicon only, macOS 13+.** Every Mac sold since late 2020 is arm64, and a venue capture box is bought for the job rather than inherited. macOS 13 is not a choice but Electron 44's floor (ADR: the Electron bump, PIC-98).

This rules out two distinct populations with two distinct fixes, recorded because they will be asked about separately: a venue on an **Intel Mac** needs `x64` restored to the workflow matrix; a venue on **macOS 12 (Monterey)** needs Electron pinned back to 43. Apple itself stopped patching Monterey in 2024, so the second is defensible to refuse.

Dropping Intel also removed the ambiguity behind a real bug: `build.mac.target` listed both architectures, and electron-builder builds every arch named there **regardless of the `--arm64`/`--x64` flag**, so each matrix leg built both DMGs and the arm64 runner packed its arm64 `ffmpeg` into the Intel installer. Broken on real Intel hardware, green in CI, visible only by reading the build log.

**Decision 2 — no auto-update; a manual check pointed at our own domain.** Squirrel.Mac needs a Developer ID signature these builds don't have. The app checks `console.picvisionai.com/api/desktop/latest`, which derives its answer from the newest `desktop-v*` GitHub release.

The important half is *whose* address it is. Whatever URL ships in v1.0.0 is frozen into every copy handed to a venue — point it at GitHub and moving downloads later strands everyone already installed, with no way to reach them. Pointing at our own console makes that a one-route edit every agent picks up on its next check. The answer is derived rather than configured, so there is no version number to type at release time and nothing to be silently wrong.

"Couldn't check" is deliberately distinct from "up to date". Unreachable, unpublished and unparseable all report the former: claiming currency we haven't verified is the one wrong answer with a cost.

**Decision 3 — the version in `package.json` is the single source of truth.** `npm version` bumps, commits and tags in one step; CI refuses to build if the tag and `package.json` disagree. The failure this prevents is silent: a release tagged 1.2.0 whose app reports 1.1.0 tells every one of its users they are up to date, forever.

**Verification.** v1.0.0 built, published, installed on a real Mac, and confirmed to launch, sign in and complete a camera scan — the last exercising the bundled ffmpeg/ffprobe that this release prunes from 336 MB to 72 MB.

**Two bugs found only by installing it**, both green in CI and both invisible in development: an unguarded dock-icon call referencing a file not in the package, which threw before the window was created (a frameless transparent window makes "no window" and "window that drew nothing" identical); and hand-drawn window buttons overlapping macOS's own, because `titleBarStyle: "hiddenInset"` was added long after the comment explaining why the hand-drawn ones existed. A static test now asserts every startup file path is actually packaged.

**Still open.** Signing and notarization (PIC-84): unsigned means macOS warns on first launch and the installer must be allowed through System Settings once. Acceptable for operator-led pilot installs; needed before a venue self-installs from a link, or before updates should land without a visit.

## ADR-091 — Secrets stop at the main process, and the boundary is enforced by a test

**Date:** 2026-09-07 · **Status:** accepted, implemented

**Context.** ADR-088 stripped camera passwords from everything the renderer receives. The next morning every configured camera read "Not answering" while live view played from the same cameras. The redaction was correct; the round trip was not. `CamerasPage` calls `cameras:list`, holds the result, and hands one of those records back to `cameras:testConnection` — which then authenticated with `password: undefined`. `liveview:start` was unaffected because it takes a camera **id** and reads the real record in main.

Nothing caught it. The redaction tests asserted the password was gone — true, passing, and the app was broken. CI was green. The failure existed only at runtime, in the interaction between two correct-looking halves.

**Decision.** Three things, of which two are gates and one is explicitly not.

**1. `withStoredSecrets()` restores what the renderer isn't allowed to hold.** Any incoming object naming a stored camera gets its secrets merged back from the store before use. An unsaved camera mid-add (no id) passes through untouched, so the add flow still verifies what was typed.

**2. `electron/ipc-contract.test.js` — a gate.** Every IPC handler taking an object from the renderer must be classified as receiving a *stored* entity (must call `withStoredSecrets`) or *freshly-typed input*. A new unclassified handler fails the suite. The gap this closes is the next instance of the class, not this one. Both branches were proved to fire by reintroducing each failure and restoring it.

It justified itself immediately: on its first run it found `cameras:discover`, a sixth object-taking handler that a manual audit an hour earlier had missed because that audit grepped for `config` and this one takes `options`. The reported count was five; it was six.

**3. Paired assertions — a gate by convention.** A test proving a secret is removed must sit beside one proving the feature still works without it. `mergeStoredSecrets()` was split out of `withStoredSecrets()` purely so that round trip is testable without an Electron store to seed.

**Explicitly not a gate.** *An anomaly appearing immediately after your change belongs to your change until proven otherwise.* The "Not answering" badges were in a screenshot one turn after the commit that caused them, and were explained away as pre-existing bad credentials. This is in `CLAUDE.md` labelled as guidance, because `feedback_verify_mechanisms_rigorously` already said as much, was loaded in context at the time, and did not prevent it. Written guidance has a measurable failure rate; that is the argument for converting it into tests wherever it can be.

**Second-order finding, same shape.** Auditing what was actually encrypted on disk found the operator's Supabase session tokens still in plaintext — not a code bug, but a file written 43 minutes before the encryption shipped that nothing ever migrated — and every store file at mode 664, readable by any other local user, while the repo's own `.env` had been locked to 600 the day before. `electron/storeFiles.js` now repairs both at startup. **Both were "the fix was applied to new writes and never to existing state", which is the same failure the ADR itself is about.**

**Still open.** Nothing runs the app in a test. Every guard here is static — it reads source. The class these cannot see is "compiles, passes, launches, behaves wrong", which describes this regression and both of the day's packaging bugs.

**Correction, same day, found by review.** The sentence above about `storeFiles.js` repairing mode 664 "at startup" was wrong, and wrong in the way this ADR is about: applied and never verified to hold. `chmodSync` at launch is undone by the app's own next write — `conf` writes atomically, to a temp file that is then renamed, so the chmod'd inode is discarded and the new one lands at conf's default `0o666` (`0664` after umask). Measured on this machine before the fix: `cameras.json`, the file holding camera passwords, was `-rw-rw-r--` while every untouched file still read `-rw-------`. The mechanism is `configFileMode: 0o600` at each `new Store()` — electron-store forwards its options to conf verbatim — and `storeFiles.js` keeps the chmod only to repair files older builds already wrote. Verified end to end: launched the app, and the file it rewrote came back `0600`.

Two things follow, both now tests (`electron/storeFiles.test.js`):

- **The paired assertion applies to a lock as much as to a secret.** "0600 was applied" is not "0600 holds". The test writes three times and re-`stat`s.
- **A list of protected files that nobody checks is a list that rots.** The hardened list named a `schedules.json` no store has created since 2026-09-03, and would have silently skipped any store added later. It is now checked against the real `new Store({ name })` call sites, with a separate `LEGACY_STORE_FILES` for genuine leftovers still sitting in `userData` on machines that ran an older build.

The `ipc-contract.test.js` gate above had a hole of the same kind: it matched object-ish parameter *names*, so a destructured parameter — `(_event, { cameraId, ... })`, a shape `main.js` already contained at `pipeline:run` — matched nothing at all, and an object under an unlisted name (`properties`) passed too. Inverted: anything not recognisably a scalar must now be classified. A gate written as an allowlist has to predict the name of a parameter nobody has written yet.

---

## ADR-092 — A Diagnostics tab measures the venue's upstream against R2 itself, not a speedtest server

**Date:** 2026-09-08 · **Status:** accepted; built, tested, and verified end to end against real infrastructure from the operator's workstation — not yet deployed, and not yet run at a venue

**Context.** ADR-084 made the venue machine thin: it records with `-c copy` and uploads the raw 10-minute segments as they came off the camera, and every encode — CFR conversion, the 1080p proxy — happens later on the operator's own workstation. That removed Python, ssh and cloud credentials from venue laptops, which was the point. It also moved the whole session's bitrate onto the venue's uplink: the real recordings in `~/pic-vision-recordings` measure 1.57 and 2.84 Mbps (2880×1620 h264, two different sessions), so a two-hour single-court session is ~2.5 GB going out of the building, against ADR-043's original ~90 MB/hr proxy plan.

That makes upstream bandwidth a per-venue gating fact, and until now there was no way to find it out except running a real session and watching. Worse, the obvious way to check — a speedtest app on the venue's laptop — measures a nearby server over parallel connections, which is not the number that matters. What matters is a single-stream presigned PUT to R2 over the venue's actual path, and the two can differ by a lot.

**Decision.** A **Diagnostics** tab in the desktop agent, and one new console route to support it.

1. **The benchmark uploads throwaway synthetic bytes through the real transport.** `electron/consoleApi.js`'s `uploadFile()` was split into `putStream()` (any readable body) plus a two-line file wrapper, so the benchmark sends *the same request* a recording segment does — same `node:https` call, same explicit `Content-Length`, same single stream. A benchmark whose transport merely resembles the real one measures the wrong thing, and the Content-Length lesson in that function is exactly the kind of difference that would go unnoticed. Bytes are generated, not read from disk or from a recording: nothing private leaves the venue for a speed test, no 256 MB temp file is written to a venue laptop, and the test works before a single camera has recorded.
2. **A size ladder (8 / 64 / 256 MB), climbing only while a run finishes too fast to trust.** Measured on this workstation against real R2: the 8 MB rung reported 26.9 Mbps in 2.49s, the 64 MB rung 37.7 Mbps in 14.2s on the same link. The short run understated the link by 30% — which is the entire argument for the ladder, and for not reporting the first rung when it comes back quickly.
3. **Three samples at the settled size, reported as a median with the spread visible.** This was not in the original design; the measurements forced it. Consecutive 8 MB PUTs from this workstation to the same bucket returned **28.8, 3.4, 29.0 and 32.3 Mbps** — same client, minutes apart. The first reading of that pattern was "the slow ones are IPv6", which was **checked and is wrong**: forcing each family gave 28.8 (v4), 29.0 (v6), 3.4 (v4), 32.3 (v6). The path to R2 from this network is bimodal per connection, at roughly 3.5 or roughly 30 Mbps, and which mode a connection lands in looks like luck. One sample therefore cannot characterise a venue, and either number alone would send a survey the wrong way — so the tab takes up to three samples (inside a 60s budget, so a genuinely slow link isn't measured three times), reports the median, and when fastest/slowest exceeds 2× says so in its own row: "runs ranged from 3.6 to 33.3 Mbps minutes apart" with both session estimates, rather than folding that into one confident-looking number.

4. **Throughput is measured after a 2-second warmup, anchored on the response.** A progress callback fires when a chunk is handed to the socket, not when it lands, so early samples partly measure the kernel buffer; TLS setup and TCP slow start sit in the same window. Counting `total − sentAtWarmup` bytes against the time the endpoint acknowledged the last byte keeps the tail exact and confines the buffer error to the warmup boundary. When a run is too short to have a steady state the code falls back to the whole-transfer average, which is the *pessimistic* reading — and that run gets escalated anyway.
5. **The answer is given in the venue's terms.** "8.4 Mbps" is not a finding; "a 2-hour session would take 40 minutes to upload, and reels will land after everyone has gone home" is. Three verdicts: **ok**, **slow** (>30 min per session), and **below** — under 3 Mbps per camera, where uploads can never catch up with recording and every session falls further behind the last.
6. **The console mints the target** (`app/api/agents/bandwidth-test/route.ts`): POST returns a presigned PUT for a `bwtest/<agent_id>/<uuid>.bin` key, DELETE removes it, prefix-scoped to that agent because these routes use the service-role client and RLS will not scope them. The agent holds no R2 credentials (ADR-084), so the target has to come from here. POST also **sweeps that agent's own test objects older than 20 minutes** before issuing a new one. That was added after the first day's testing left a stray 8 MB object behind: the agent's cleanup DELETE is best-effort by construction, because the console can be unreachable at exactly the moment a test finishes — which is one of the conditions a venue survey exists to find. A self-healing sweep beats a hand-configured bucket lifecycle rule for the same reason a test beats a note.
7. **Three more checks share the tab**, each reading something the app already computes rather than inventing a signal: console round-trip over the same route the heartbeat uses, per-camera reachability plus the stored stream profile against the 30fps floor (ADR-086/087), and free space where recordings land expressed as hours of recording. `electron/diagnostics.js` returns renderer-safe summaries only — a label and a verdict, never a camera record (ADR-088).

   The fps row earned itself immediately, and also showed its own limit: it flagged Court 2 at 17fps, and Court 2 is a **wifi** camera. The check reports what the stream delivers, which is the right thing to gate on (ADR-087) — but "the camera is configured at 15fps" and "wifi is dropping frames" (the real risk ADR-030/032 measured) produce the same row and need different fixes. Worth saying so in the row's wording rather than implying a settings change will fix it.

**Verification.** 11 tests in `electron/bandwidth.test.js` cover the maths — both steady-state fallbacks, the ladder, the median, the unstable-spread threshold — plus a real local HTTP server asserting `Content-Length` is sent and chunked encoding is not. That last one is the paired assertion for the `uploadFile` refactor: a benchmark that quietly broke real segment uploads would be a bad trade.

Then the whole feature was run **end to end against real infrastructure**, not mocked: the desktop app pointed at a locally-run console (same production Supabase and R2), the real agent token authenticating, presigned PUTs to real R2, and the tab rendering the result. Two full runs, both showing the design doing its job — one where the link was in its slow mode (3.6, 28.3, 33.3 Mbps → median 28.3, with the "inconsistent" row and both session estimates), one where it wasn't (the ladder escalated to 64 MB, then 37.3, 35.7, 37.6 Mbps — tight, no warning). Guards checked separately: no token and a bogus token both 401 on POST and DELETE. After the sweep landed, `bwtest/` was confirmed **empty** — the 3.5-hour-old stray gone and all three fresh objects deleted by the agent.

The other three rows were verified the same way, against this machine's real cameras: Court 2 correctly flagged "Check fps — 17 fps, below the 30 fps this pipeline needs" while three others passed, and the storage row read 156.7 GB / ~116 hours.

**Still not verified:** the route has never run on deployed Netlify, and no venue Mac has run the tab. The speeds here are the operator's workstation, which is not a venue.

**Consequences.** A site survey becomes one screen. The tab also makes the ADR-084 trade visible where it lands — a venue that cannot upload faster than its cameras record now finds out during setup rather than after the first session.

**The bimodal path is a product finding, not just a measurement nuisance.** Real segment uploads take the same route through the same code, so a session that would upload in 11 minutes at 30 Mbps takes an hour and a half in the slow mode.

It was investigated the same day, and the cause is **outside this system**. What the measurements establish:

- **Not the IP family.** Forced IPv4 and IPv6 each produced both modes.
- **Not the Electron runtime or TLS.** From inside the app, a PUT to a local HTTP server ran at ~18 Gbps and to a local HTTPS server at 1.5–4.6 Gbps.
- **Not packet loss.** Slow connections show *zero* retransmissions, a healthy congestion window, and a low kernel-measured `delivery_rate`. Fast connections, by contrast, do retransmit (4–32 per 8 MB) — they push hard enough to make the network drop something.
- **Not a burst allowance.** A single 128 MB upload sustained 30–38 Mbps for its whole 37 seconds, with dips but no step-down.
- **Not R2, and not Cloudflare.** 8 MB uploads alternating between R2 and `speed.cloudflare.com/__up` — same client, same minute — showed both modes on *both* endpoints, uncorrelated with each other (R2 31.9 / CF 4.2, then R2 3.6 / CF 3.9, then R2 9.9 / CF 35.6). A destination-independent effect is not the storage vendor's.

What's left is the uplink itself: **a per-connection effect on the local ISP path**, where an individual TCP flow lands in a ~4 Mbps regime for its entire life while a flow opened seconds later gets ~30. **Parallelism does not rescue it** — four concurrent 8 MB uploads aggregated to 15–23 Mbps, *less* than a single fast flow, so the link tops out around 30 Mbps in total and multipart upload is not the fix here. Two things follow for the product: measure at a venue rather than assuming this network is representative, and treat a session's upload time as a distribution rather than a number.

One thing left open: a presigned PUT cannot cap the body size, so `bytes` bounds what the agent is *told* to send rather than what R2 would accept — the same trust already extended to an agent uploading real segments.

---

## ADR-093 — One cloud job per camera, driven by a self-sufficient pod: amends the 2026-09-05 "Cloudflare Containers" conclusion

**Date:** 2026-09-09 · **Status:** accepted as direction; nothing built. Supersedes the hosting conclusion recorded in `progress/09.05 progress overview.md` (which was research, not an ADR)

**Context.** Operator, on being told four courts queue behind one job runner: *"I expect each camera spin up each of their cloudflare workers."* That is the right target and was already half-decided — 2026-09-05 evaluated hosting for `run_cloud_job.py`'s orchestration half and landed on Cloudflare Containers. What that research did not examine is *why* the orchestration needs a machine with a shell at all. It does, today, for two reasons, and both are removable.

**Reason 1: the pipeline needs the operator's NVIDIA card before RunPod is involved.** `run_cloud_job.py:226` converts the recording to 30fps CFR with `h264_nvenc`, on whatever machine runs the script. A Cloudflare container has no GPU, so as long as that step is where it is, the orchestrator cannot leave the operator's workstation. It also produces a silly path for the video: venue → R2 → operator's machine → R2 → pod. The operator's own uplink carries a full session *upward twice*, on the same bimodal link measured in ADR-092.

**Reason 2: the orchestrator drives the pod over SSH.** Create pod, `wait_for_ssh`, `ssh_run` a ~900s dependency install, `scp` `pod_infer.py` / `pod_r2_helper.py` / a tarball of reel-cutting deps, then `ssh_run` inference with per-line stdout parsed for progress (`_PROGRESS_RE`), then `ssh_run` the cut. Workers and Workflows cannot reasonably speak SSH. A container can — which is most of why containers looked like the answer.

**Decision — three changes, in this order. None is built.**

1. **Move the CFR convert onto the pod.** The pod has a GPU and already runs ffmpeg there to cut the reels (ADR-074). This deletes the operator's machine from the data path, deletes one upload of the whole session from the operator's uplink, and retires the NVIDIA-only constraint (PIC-67) as a *deployment* problem — it stays true, but only on a machine we rent and choose.
2. **Bake a pod image and let the pod drive itself.** Today's per-job `POD_SETUP_CMD` install and three `scp`s are rebuilt from scratch on every single job; an image with TF 2.15, the scripts and the weights removes minutes per job and the whole `scp` dance. The pod then does what the venue agent already does: fetch its inputs (it already pulls video/calib/weights from R2 through `pod_r2_helper.py`), do the work, report progress and completion to the console over HTTPS, upload the reels, and stop. Progress stops being SSH stdout and becomes the same `status.json`-shaped mirror the console already accepts from the runner.
3. **Then orchestration is HTTPS-only, and one instance per camera job is trivial.** With no shell needed, **Cloudflare Workflows fits better than Containers** — checked against current Cloudflare docs, not assumed: a Workflow instance that is *waiting* does not count toward concurrency limits (50,000 concurrent on the paid plan), whereas Containers default to `max_instances: 20` and sleep after 10 minutes of inactivity, which is a poor fit for a job that is mostly waiting 40 minutes on a GPU. Workflows are durable across the platform stopping an instance — which it may do at any time (host restarts; SIGTERM, then up to 15 minutes) — so the orchestrator must be resumable from stored state rather than holding the job in memory. That is what a Workflow gives by construction. Containers remain the fallback only if something genuinely needs a shell.

**What this fixes.** Four courts stop queueing. Four pods run at once for the same GPU-minutes and therefore the same cost — the difference is four reels within the hour instead of the last one at 2am. The operator's workstation leaves the production path entirely, which is what ADR-084's thin-agent split was for; the runner becomes a development convenience, not infrastructure, and PIC-109's "single point of failure with no alerting" stops being load-bearing.

**Interim, available today with no code:** start two or three `job_runner.py` processes. The queue already hands jobs out safely to multiple workers (`claim_next_job()`, `FOR UPDATE SKIP LOCKED`), so this is an operational change that cuts the wait proportionally while the above is built.

**Risks and open questions, none resolved here.**

- **Who kills an orphaned pod?** Today the runner's `finally` terminates it. A self-driving pod needs its own deadline (self-terminate after N hours) *plus* an external sweep, or a crash leaves a GPU billing quietly. This is the failure mode that makes RunPod-hosted orchestration a bad idea (2026-09-05) and it does not go away here.
- **Four pods at once needs GPU availability and spend controls.** `FALLBACK_GPU_TYPES` already handles capacity for one pod; four is untested. PIC-80 (no spend controls) becomes materially more expensive to ignore.
- **Credentials.** The pod currently receives R2 keys as environment variables *on an SSH command line* (`r2_env`, related to PIC-99). A self-driving pod needs them in its own env, and needs a console token scoped to its one job — not the operator's `RUNNER_TOKEN`, which is valid across every brand.
- **The reel-quality guarantee.** ADR-043's byte-identical claim is pinned to a GPU type; the pinning and its documented fallback are unchanged by this ADR, but a per-job image bakes in a toolchain version that should be pinned as deliberately.

---

## ADR-094 — A device's cloud identity follows the signed-in account, not whoever registered it first

**Date:** 2026-09-09 · **Status:** accepted, fixed in the desktop app; the console-side reclaim question is filed, not answered

**Context.** Operator report, with a screenshot: signed in on a Mac as `blackclub2@gmail.com` (brand *Pickle Day Social Club*), while the app's Cloud console page read **"Connected as Syno Pickleball"** — a brand owned by a different account entirely (`tony.chu805@gmail.com`).

Confirmed against production, not inferred: the device (`0fe6ddc6-…`, agent *11505-DT-002.local*) was attached to the *Syno Pickleball* brand while its human was signed in as the other account.

**Root cause.** The desktop keeps two separate things on disk: a **session** (who is signed in) and a **connection** (this device's agent id, its long-lived agent token, and its brand). They were never tied together.

- `signOut()` deleted only the session, leaving the connection intact — deliberately, so a sign-out doesn't tear down the device's registration.
- `signIn()` registered only `if (!getCloudConnection())` — deliberately too, so an ordinary re-login doesn't mint a new agent row or rotate the token every time.
- `main.js`'s launch-time retry asked the same question.

Each rule is defensible alone. Together they mean **the first account to register a machine owns it forever**: sign out, sign in as anyone else, and the device keeps the previous account's agent identity. The wrong brand name on screen is the harmless symptom. The real one is that the agent token in that connection is what the heartbeat, camera sync and every job use — so this machine's cameras, recordings and reels would have been filed under the other brand, invisible to the account actually using it (ownership derives from `agent_id`, ADR-083/084). Nothing had been misfiled yet: that agent had 0 cameras, 0 jobs, 0 reels, 0 commands when checked.

**Decision.** The connection now records **which account it was registered as** (`userId`), and one pure function decides what to do about it — `registrationState(connection, userId, sessionBrandName)`, with four answers:

- **`none`** — not connected to anything. Register silently: a fresh machine has nothing to lose and nobody to ask.
- **`ok`** — already registered as this account. Do nothing, preserving the original intent (no needless agent rows, no token rotation on every ordinary re-login).
- **`adopt`** — a connection written before `userId` existed whose brand still matches the signed-in account's. Nothing changed hands; the record was missing a field. Stamp it, so upgrading doesn't interrogate every existing user.
- **`mismatch`** — registered as a different account. **Ask. Never resolve this silently.**

The first draft of this ADR had the mismatch case re-register automatically, and the operator rejected that on sight: *"I think it needs a configuration popup wizard to guide the setup."* That is the right call, and for a reason worth writing down — **moving a machine is not a correction, it is a transfer.** The cameras attached to it move with it, along with everything they go on to record, and the venue that had it loses it without being told. A launch sequence should not make that call on someone's behalf, however confident it is about who is "right".

So `AccountMismatchDialog` blocks the app until a person answers: **move it to the signed-in venue**, or **sign out** and sign back in as the venue that actually owns the machine. It states the consequence in the dialog rather than burying it. There is deliberately no "later" — a device in this state is already reporting to the wrong venue every 30 seconds.

The console side already did the right thing: `/api/agents/register` sets `brand_id` to the newly signed-in owner's brand when it reclaims a device by `device_id`. Nothing there needed changing — the desktop simply never called it.

**The reported Mac therefore does not fix itself.** On its next launch with this build it will raise the dialog, naming *Syno Pickleball* and the signed-in account, and wait. If that machine belongs to Syno Pickleball, sign out and sign in as its owner; if it belongs to Pickle Day Social Club, move it.

**Verification.** Six tests in `electron/auth.test.js`, paired on purpose: a mismatch is noticed, the same account is still left alone (the behaviour the original condition existed to protect — a fix that lost it would be its own bug), a legacy connection on the same brand is adopted rather than interrogated, one on a *different* brand still asks, and a failed brand lookup asks rather than assuming the comfortable answer. Then the dialog itself was driven in the real app against a synthetic session: it renders, it blocks, and its failure path was exercised live (the console rejected the fake token and the dialog reported "invalid or expired session" in place, staying open). That last check also caught the raw `Error invoking remote method 'cloud:register'` wrapper leaking into user-facing text — the PIC-93 class of problem — now stripped in this dialog.

**Two follow-ups the same day, both from the operator using it.**

- **Moving a machine took a manual refresh to show.** The dialog moved the device correctly, but the Cloud page and the sidebar each read the connection on their own — the sidebar on a 30-second poll — so the old venue's name stayed on screen, which reads as "the move didn't work". `App` now holds a connection epoch that both read, bumped whenever the connection is replaced.
- **Disconnect undid itself on the next launch.** The launch-time retry registers any signed-in device that has no connection — it exists for a first registration that failed — and could not tell that apart from one that had been deliberately disconnected. The button was quietly lying. A `disconnectedByUser` flag now survives the relaunch; signing in again or pressing Connect clears it, because both are deliberate acts, and the retry is not.

These are the presentational half of a real distinction the operator questioned — *"connection and account sign in seem a bit redundant?"* They aren't: the **session** is who is administering this machine, the **connection** is the machine's own identity and the credential it reports with. That is precisely why this ADR's bug was possible, and why a venue machine keeps recording after whoever set it up signs out. What was redundant was showing them as two independent connections; what was wrong was one of them lying.

**Filed, not fixed: any signed-in account can reclaim any device it can name.** `/api/agents/register` looks a device up by `device_id` globally and re-homes it to the caller's brand, authenticated only as "some signed-in user". That is what makes legitimate re-homing work, and it is also a cross-tenant takeover path: `device_id` is a UUID, but the desktop prints it on screen, and re-homing an agent takes its `cameras` rows with it. The fix is not obvious — refusing the reclaim would break the legitimate case this ADR depends on — so it is a Linear issue with the trade written down rather than a change made in passing.

---

## ADR-095 — Bookings are made on a dated week calendar, not two datetime fields

**Date:** 2026-09-09 · **Status:** accepted, built, driven in a real browser

**Context.** Operator: *"cloud console's schedule tab, calendar view is gone. i want calendar view booking instead of a traditional start / end style booking mechanism."*

Correct, and it was a regression rather than an omission. The desktop app had `WeekGrid.jsx` — a 7×24 grid where you dragged across cells to book and clicked a booking to remove it. When scheduling migrated to the console (ADR-071/PIC-73, 2026-09-04) the *data* moved faithfully but the *interface* did not: two `datetime-local` inputs and a list of timestamps. That is a fine way to enter a booking you have already worked out, and a bad way to see a week — which is what someone deciding when to record actually needs.

**Decision.** A dated week calendar (`week-calendar.tsx`) is the primary control: drag down a column to book, click a booking to remove it, arrows to move between weeks. The old fields remain, collapsed behind "Book by exact time instead", for the two things a grid is bad at — a booking months out, and a time the 30-minute slots can't land on.

**Dated, not recurring — the one real difference from the desktop original.** The desktop grid stored `{day: 0-6, start, end}`: a repeating weekly template. The console stores real instants (`schedule_sessions.starts_at`), so a column here is *Wednesday the 9th*, and next week can differ from this one. That matches how a venue actually books — a tournament weekend is not every weekend — and it is why this is a new component rather than a port.

**Everything is drawn in the venue's timezone**, from `lib/timezone.ts` (extracted from the editor, which already had the conversion inline). Two details worth stating because both are easy to get silently wrong:

- Block positions come from real millisecond offsets against **each day's own local midnight**, not from an assumed 1440-minute day, so the two days a year that aren't 24 hours long render correctly.
- Labels (`Mon`, `9 Sep`) are spelled out rather than taken from `toLocaleDateString`. ICU builds disagree — `en-GB` renders "Sept", `en-US` "Sep" — and these render on the server *and* in the browser, where a disagreement is a hydration mismatch, not a typographic preference.

**Overlapping bookings are refused**, with a message naming why. A camera records one session at a time, so two overlapping bookings aren't a display problem, they're two commands that can't both be obeyed.

**Semantic colour tokens were added to the console** (`--color-danger`, `--color-warning`, `--color-success`, plus `-bg` variants, in all three theme blocks). The console had none, so anything that failed was drawn in `--color-accent-2-400` — a muted lavender a shade from the accent. That is exactly how the desktop's log came to render a failed job and a finished one alike (fixed there 2026-09-06); the console had the same latent problem, and this component would have inherited it.

**Verification.** 8 tests in `lib/timezone.test.ts` cover the conversions, including the US DST changeover, where a single-pass conversion lands an hour out, and "today" differing between the venue and the viewer. Then the calendar itself was **driven in a real browser over CDP** — not screenshotted and eyeballed:

- Dragging Thursday 8:00–10:30 created exactly `2026-09-10T00:00Z → 03:00Z` (8:00–11:00 Taipei).
- A drag from empty space into an existing booking was refused with the overlap message and created nothing; the same drag stopping short created 7:30–9:00, butting against it.
- Clicking a booking selected it and Remove deleted it (3 blocks → 2).
- Hour-label alignment was measured, not judged: the "9am" label centre and the 9–11am block's top edge both sit at y=170.

Two real bugs came out of driving it, neither of which any amount of typechecking would have found:

1. **A plain click booked nothing.** Press and release inside one frame, and the mouseup handler still closed over the render where no drag had started. The drag now lives in a ref and is mirrored into state only for drawing; a click books one 30-minute slot.
2. **Hour labels sat half a row above their lines**, which reads as every booking being an hour earlier than it is. They're positioned against the grid's own origin now.

Worth recording about the harness itself: the Next **dev** server 403s its own JS chunks for this browser, so nothing hydrates and every interaction silently does nothing. A production build (`npm run build && npm start`) hydrates normally. Anyone testing console UI this way should build first, or they'll debug a page that was never alive.

---

## ADR-096 — Signing in *is* connecting: one status, and an hour is the smallest booking

**Date:** 2026-09-09 · **Status:** accepted, built, driven in both apps

**Context.** Two operator questions on the same day, both about a thing being finer-grained than the business it serves.

**1. "Am I able to merge them so I can simply sign in / establish connection altogether?"**

Functionally this was already true and badly told. Signing in registers this machine (ADR-079); the "Connect to the cloud console" button is only a retry for a registration that failed. But the page presented a *Connection* card above a separate *Signed in as* row, which reads as two links you must establish and maintain.

What can't merge, and why: **the machine's identity has to outlive any one person's session.** The connection holds the agent token the heartbeat, camera sync and every job use; the session is who is administering the machine right now. Make sign-out also disconnect and an unattended venue Mac stops recording the moment somebody signs out — including the operator tidying up at the end of a visit. That is a worse failure than a confusing page. It is also exactly the distinction that made ADR-094's wrong-venue bug possible.

So the merge is presentational, and complete at that level:

- One card: **"Recording for <venue>"**, with "Signed in as <email>" under it, and **Sign out** stating in place that *this machine keeps recording and reporting*.
- The page is titled **"This machine"**, and so is its nav entry — naming it "Cloud console" implied a second place to go and connect.
- The old **Disconnect** button — an equal-looking peer of Sign out, which is the confusing part — becomes **"Remove this machine from <venue>"**, moved to the foot of the page and two-step, because it is the handover action, not the everyday one.

**2. "I want the minimum unit to be 1 hour not 30 min."**

Courts are booked by the hour, so half-hour slots offered precision the business doesn't use, and made a stray click a 30-minute booking nobody meant. `SLOT_MINUTES` is 60 and the row height doubled to keep the grid legible. A click books one hour; a drag books whole hours.

**Bookings that don't fall on the hour still render exactly where they are** — the ones made through the exact-time fields, and any made before this. Block positions come from real timestamps, not from slot indices, so the grid's granularity is a property of *input*, not of display. Verified with a 5:30–7pm booking sitting correctly between the 5pm and 7pm lines.

**Verification.** Both driven for real, not compiled and assumed. In the console: a single click created `2026-09-10T00:00Z → 01:00Z` (8–9am Taipei) and a three-row drag created `01:00Z → 04:00Z` (9am–12pm), with the off-hour booking still in place. In the desktop app: the merged card renders "Recording for Pickle Day Social Club / Signed in as …", the Details block keeps Device ID, version, registered-at and console URL, and "Remove this machine from …" opens its confirm and cancels cleanly. 64 desktop tests and 15 console tests pass.

---

## ADR-097 — Count the addresses before building them: a 10.x venue LAN froze Scan

**Date:** 2026-09-09 · **Status:** accepted, fixed, measured

**Context.** Operator: *"what happens when my camera's ip falls under 10.17....., class A private range"* — a fair question to ask before a venue install, and the answer turned out to depend entirely on the netmask, with one case bad enough to matter.

Scan doesn't take an address class; it takes whatever range `system.js`'s `guessCidr()` derives from the interface. So:

| Netmask on the venue LAN | Derived range | What happened |
|---|---|---|
| `255.255.255.0` | `10.17.3.0/24` | 254 addresses — works exactly as on a 192.168 LAN |
| `255.255.0.0` | `10.17.0.0/16` | 65,534 — refused in ~40ms with a clear message |
| `255.0.0.0` | `10.0.0.0/8` | 16,777,214 — **6.5 seconds and ~1 GB of RSS, then refused** |

The last row is the bug, and the cause is ordering: `sweepNetwork` applied its `MAX_HOSTS` cap to `hostsInCidr(cidr).length`, which materialises every address as a string *before* anyone asks whether it should. `scanSettings.addExtraRange` did the same to validate a typed range, so `10.0.0.0/8` in the Add box cost the same.

That happens in the **main process** — the one supervising `ffmpeg`, running the heartbeat, and answering every IPC call — so it isn't a slow dialog, it's the whole app stalling, on a machine that may be recording at the time.

**Decision.** `hostCount(cidr)` does the arithmetic (`2 ** (32 - prefix) - 2`) with no allocation, and both callers check the cap with it *before* building anything. The renderer's live "= N addresses" hint already counted this way, which is why typing an oversized range felt instant while adding it did not.

**Measured, before and after:** `10.0.0.0/8` went from 6.5s / ~1 GB RSS to **1ms** and no list at all. `10.17.0.0/16`, from ~40ms to 0ms. Both still refuse with the same message naming the count and the cap.

**Five tests** (`electron/cameras/networkSweep.test.js`), including one that asserts the refusal takes under a second — the only shape of test that actually catches this returning, since a correct answer arrived slowly is exactly what the bug was.

**What this doesn't change.** A 10.x LAN on a /24 was always fine, and ONVIF discovery is unaffected by any of it — that's UDP multicast, indifferent to address class. A venue on a /16 or /8 still can't sweep its whole range, by design: the answer there is to add the camera's own address in Scan settings, which expands to the /24 around it, or to add the camera manually. Worth saying to a venue rather than leaving them to discover it.

---

## ADR-098 — A found camera says its own name: SSDP alongside ONVIF, and the MAC we already had

**Date:** 2026-09-09 · **Status:** accepted, built, verified against both real cameras

**Context.** Operator: *"when the scan result comes back, what unique identifiers can you also display (before even signing in) to help users recognize the camera"* — because a scan result read `Synology camera · 192.168.1.121:554` and nothing else, which is no help when four identical cameras sit on four poles.

Measured on the two real cameras here rather than reasoned about, and the measurement changed the plan twice:

- **RTSP `Server:` header — my first instinct, and wrong.** Both cameras answer `OPTIONS` with a bare `RTSP/1.0 200 OK` plus CSeq, Date and Public. No product string at all.
- **HTTP :80/:8080** — the Synology answers 200 with no Server header and no parseable title; the Tapo refuses the connection.
- **SSDP/UPnP — not used anywhere in this codebase, and the richest source.** The Synology BC500 volunteers `friendlyName pic-vision-test-001-BC500`, `modelName BC500`, `serialNumber 2310VSRCJY482`, `UDN uuid:Upnp-IPCamera-1_0-9009D03B7A38`, `presentationURL`, and `deviceType urn:schemas-upnp-org:device:IPCamera:1` — the device *declaring* it is a camera, which beats inferring one from an open port.
- **ONVIF scopes — already arriving, thrown away.** `discovery.js` regexes the reply for `Types` and discards the `Scopes` beside it: the C200 sends `name/C200`, `hardware/C200`, `location/Hong Kong`, plus a stable EndpointReference uuid.
- **The MAC — already looked up, then dropped.** `vendorLookup.js` read it via ARP only to derive a vendor string.

**The finding that decided the design: the two cameras identify themselves over opposite protocols.** The Synology never answers ONVIF WS-Discovery at all and describes itself fully over SSDP; the Tapo is silent on SSDP and describes itself over ONVIF. Either source alone leaves half the cameras anonymous, so both scan paths now enrich from both.

**Decision.**

1. **`cameras/ssdp.js`** — one multicast `M-SEARCH`, then a description fetch *only* for hosts the camera scan already found. Everything on a LAN answers SSDP (here: a Chromecast, a Windows box, two NAS boxes), and none of them need an HTTP request from us.
2. **The LOCATION is not trusted.** It arrives in an unauthenticated UDP packet, so a description is fetched only when its host matches the responder's own address, with `redirect: "error"`, a 2.5s timeout and a 64 KB cap. Otherwise any device on the venue LAN could aim this process at a URL of its choosing by answering a probe.
3. **`parseScopes`/`parseEndpointUuid`** keep what ONVIF discovery already receives.
4. **`identitiesForIps`** returns the MAC as well as the vendor; `vendorsForIps` stays, implemented over it.
5. **The card headline is what the device calls itself** — SSDP `friendlyName`, else the ONVIF `name` scope, else the model, else the old vendor phrasing. The subtitle becomes real identity (manufacturer · location · serial · MAC tail) instead of "Tap to sign in", which said nothing about *which* camera you were about to sign in to; the state tag already carries the action.
6. **`deviceType: IPCamera:1` promotes a sweep hit to "camera"** rather than leaving it "Unconfirmed" on port evidence alone.

**Verification.** 6 tests over the real captured payloads — the BC500's actual description XML and the C200's actual scopes string, not invented fixtures, including the empty-element case (`<UPC></UPC>` must be absent, not `""`) and the NAS boxes' scope-less replies. Then end to end in the app against both cameras, from a throwaway profile so they appeared as fresh finds:

```
C200                        TP-Link Systems · Hong Kong · MAC cf:d8:7a      [Sign-in needed]
pic-vision-test-001-BC500   Synology · serial 2310VSRCJY482 · MAC 3b:7a:38  [Ready to add]
```

**Consequences.** A venue installer reads the name they set on the camera, and can match a serial or MAC against the sticker on its body. What this cannot do is identify a camera that answers neither protocol — a bare RTSP responder still shows as vendor-plus-address, which is what both of these looked like before today.

---

## ADR-099 — Every list says which venue, and Reels gets filters and a straight edge

**Date:** 2026-09-09 · **Status:** accepted, built, measured in a browser

**Context.** Two operator reports on the console, with a screenshot: *"camera tab, schedule tab, and reels tab need to list which venue (agent name), or theres a chance i'd have two court 1"*, and *"reels tab, the design needs to be fix and algined. Also, i hope there's a date and venue filter."*

Both are already live conditions rather than hypotheticals: **Pickle Day Social Club has three machines connected right now** (`Zhonghe Store`, `office`, `MacBook-Air-9.local`), and every venue calls its first camera "Court 1".

**Decision.**

**1. The venue appears wherever a camera or reel is listed** — Cameras gets a column, Schedule a suffix on each camera row, Reels a line on each card. Shown only when the brand has more than one machine: with one, a column repeating the same name on every row is noise; with two, it is the only thing telling two "Court 1"s apart. The name is the agent's own (`agents.name`), which the operator sets on the desktop and has already used for exactly this — one of the three is now called "office".

**2. Reels cards are a column with the action pinned to the bottom.** They were plain boxes in a grid, so a session with both a full and a quick-hits reel stood one line taller than a full-only one and its "Open reel page" button sat lower — visible in the screenshot, across every row. Each card is now `display: flex; flex-direction: column; height: 100%` with the body growing (`flex: 1`), so the buttons line up whatever a card contains. Measured after: five cards of differing content, all buttons at y=310, all cards 160px.

**3. Reels gets three filters** — venue, a relative range (all / 7 / 30 / 90 days), and a specific day. The relative ranges are what a venue owner actually asks ("what did we produce this week?"); the exact day is for "the reels from Saturday", matched in the *viewer's* timezone, because that is whose Saturday they mean. The header counts "3 of 5 reels" while filtered, and a Clear appears only when something is filtered.

**One deliberate difference between the pages:** Cameras and Schedule exclude revoked (`unpaired`) agents; **Reels does not**. A reel a venue already produced is still theirs to hand out, and retiring the machine that made it doesn't unmake the reel.

**Verification.** Driven in a real browser against a preview route, since these pages are auth-gated: venue filter 5 → 2, "Last 7 days" 5 → 3, a specific day 5 → 1, Clear back to 5, and the alignment measured rather than eyeballed. Console tests and typecheck pass.

**Not verified:** the Cameras and Schedule venue columns were not driven live — they render only for a signed-in brand, and their change is one conditional cell each. They will appear immediately for this brand, which has three machines.

---

## ADR-100 — Commands are pushed, not waited for: Calibrate went from ~30s to under a second

**Date:** 2026-09-09 · **Status:** accepted, built, measured against the real project

**Context.** Operator: *"when i click calibrate on console, it is extremely slow."*

Measured from their own two attempts rather than guessed at — `agent_commands` records when each command was created and completed: **28.7s and 31.4s** end to end. The camera grab and the R2 upload are a few seconds of that. The rest is the agent's 30-second heartbeat coming round to notice a command exists, because that poll is the only thing that looks.

ADR-071 chose polling deliberately and said so: *"a persistent channel is a reasonable later upgrade if command latency becomes a real problem, not a day-one requirement."* It became one — a person is sitting watching a spinner.

**Decision. Supabase Realtime as a fast path, with the poll untouched underneath.**

- `electron/commandChannel.js` subscribes to `INSERT` on `agent_commands` filtered to this agent, and calls `processCommandsNow()` when one arrives.
- **The push is a doorbell, not the payload.** It carries a row, but the agent ignores it and fetches its pending commands over its own authenticated route, so what actually executes has been through the same server-side check as before.
- **The 30s heartbeat poll is unchanged.** Not a fallback bolted on afterwards — the floor. A machine whose operator signed out has no Supabase session to authenticate a subscription, and that machine may be recording tonight; it must keep obeying commands. A dropped socket, an unreachable Realtime, a refresh that failed: all degrade to exactly the behaviour of yesterday.
- **No new polling cost.** The alternative — polling commands every 5s — would have multiplied Netlify function invocations sixfold for a latency win this gets for free.
- Wired from `main.js` rather than inside `cloud.js`, so the session (auth.js) and the connection (cloud.js) stay separately owned instead of gaining an import cycle.
- `processCommandsNow()` is debounced: the console sending two commands at once fires two pushes, and `processCommands()` is deliberately sequential.

**A migration was required, and it revealed something.** `alter publication supabase_realtime add table public.agent_commands` — **nothing at all was in that publication**, so no table published changes. Only this one is added: it is the single place where latency is a person waiting, and its RLS SELECT policy (verified in `pg_policies`, not inferred) already scopes rows to the brand owner, so Realtime inherits that boundary rather than needing its own.

**Verification.** Against the real project, not a mock: a subscription filtered to a real agent, then a real `INSERT`, and the push arrived in **638ms** — versus 28.7s and 31.4s on the poll. The test row named a camera that doesn't exist, because `runCommand()` throws "camera not found" *before* dispatching on type, so even a live agent picking it up would touch nothing; it was deleted seconds later and the table confirmed clean afterwards.

**Second finding, fixed alongside: the calibration fit has never run in production.** The `jobs` table is empty — no job of any kind has ever been created there. So after clicking 14 points, the console would poll a job nobody claims and fail after three minutes with a message about "the processing service". Now: if nothing has claimed the job after 20 seconds it says so in place ("Waiting for the processing machine to pick this up — it may not be running"), and the timeout names `job_runner.py` and warns that the clicked points are not saved. A live runner claims within ~5s, so 20s of silence is a real signal, not impatience.

**Follow-up the same day — the wait is now the person, not the system.** Operator: *"will it be even faster? for example, for cameras that need to be calibrated/recalibrated, the console just extract snapshot before even accessing the cloud console"*.

Yes, and two of the three remaining seconds were ours:

1. **The console's own poll was the new bottleneck.** It asked whether the command had finished every 3 seconds — so an agent that now answers in 640ms sat with the answer ready while nobody asked. Polling is fast first (400ms), then backs off (1.5s, then 3s) so a genuinely offline agent isn't hammered.
2. **The frame is fetched ahead of time, on intent** — when someone opens a camera's actions menu, which is the menu Calibrate lives in. Clicking Calibrate then finds it already there.

**What was deliberately NOT built: capture on a schedule.** The operator's phrasing allowed for it, and it is the wrong trade twice over. A frame is a picture of a real room, and taking one *because a person is looking at that camera* keeps a human in the loop that a timer removes — on this network a live grab once produced a private, non-court frame. And a cached frame goes stale: you recalibrate **because the camera moved**, so clicking 14 points against a pre-move frame saves a calibration that silently doesn't match the court. That is ADR-049's failure arriving by a new route.

So the rule (`lib/calibrationTiming.ts`, tested): reuse only under two minutes old, never a future timestamp, and always show the frame's age in the dialog — turning warning-coloured past five minutes — with Retake beside it. The pre-warm is best-effort and silent; if it fails, opening Calibrate grabs one the normal way and reports the error where somebody actually asked.

---

## ADR-101 — Zero GPU assumed on every venue device; the encode fallback is physical, not software

**Date:** 2026-09-09 · **Status:** accepted as direction; nothing built

**Context.** Operator, working through where H.264 encoding should run: *"Going forward to support both mac and windows devices, how do i bypass h264 nvenc"*, then, on being told the fallback for an underpowered venue machine would be a slower software encoder: *"You have to assume none of the devices going forward even have gpus"*, then, on that fallback being examined further: *"For 2 i think the fall back should be physical if the venue device is not powerful enuf."*

**First, what "no GPU" actually touches — checked against the code, not assumed.** Recording (`electron/capture.js`) is `-c copy`: stream copy, no encode, confirmed in the code's own comment ("avoids PIC-67's GPU-encoder question entirely for this step"). Live view (`electron/liveview.js`) is an MJPEG remux, not H.264 encoding. **Neither venue-side operation touches an encoder today.** The only place `h264_nvenc` is hardcoded is `run_cloud_job.py`'s CFR-convert and proxy steps, which run on the *operator's* workstation, not a venue device — and ADR-093/PIC-122 already plans to move that onto the rented GPU pod, where hardcoding NVENC is fine because we choose that hardware ourselves.

**So under the ADR-093 target, a venue device never needs to encode at all.** The zero-GPU assumption costs nothing there — it was already true.

**The one real exception: PIC-125's bandwidth-constrained venue.** A venue whose Diagnostics-measured upstream can't carry ~3 Mbps per camera (ADR-092) needs to shrink video *before* it leaves the building — that is the one case where local encoding earns its place at all, established in the same conversation this ADR follows on from. That is the only scenario a zero-GPU venue fleet has to plan for.

**Decision, for that one scenario: the fallback is a physical device, not a slower software path.**

A weak CPU doesn't get asked to do `libx264` in real time on a fallback basis — measured this session, `libx264 -preset veryfast` ran at 5x realtime on a 16-core workstation; a fanless low-power venue machine has no comparable margin and would plausibly fall behind a live 2-hour recording it's supposed to keep pace with. Rather than accept that risk, or mandate a minimum-spec purchase for every venue "just in case," the fix is targeted: when a venue is flagged by Diagnostics as bandwidth-constrained *and* the machine already assigned there has no usable hardware encoder (checked by probing `ffmpeg -encoders` at install, not assumed from the OS), deploy a small dedicated box that does.

**Real current hardware, checked rather than assumed — including one wrong instinct ruled out.** The obvious "cheap small box" reach is a Raspberry Pi. Checked, and it's wrong: **Raspberry Pi 5 removed hardware H.264 encoding entirely** — Pi 4 had a 1080p30 encode block, Pi 5 (BCM2712) has no hardware H.264 or H.265 *encoder* at all, only an HEVC decode block, a deliberate and controversial design choice (confirmed via the Raspberry Pi forums and Hacker News discussion of the change). The real candidate is an **Intel N100 mini PC** (N100 specifically, operator's call 2026-09-09 — not the wider N100/N150 family this ADR first floated) — current retail, ~$150–190 (e.g. Beelink EQ14-class hardware), keeps Intel Quick Sync (hardware H.264/H.265 encode) at under 15W. That is the physical fallback: not a general-purpose beefy PC, one specific ~$150–190 SKU with a real hardware encoder, deployed only to the venues that need it.

**How it fits the existing architecture — it doesn't need a new agent.** ADR-084's thin agent has no Python and no heavy dependency, so the fallback box runs the *same* desktop agent build as every other venue machine. Nothing bespoke: point it at the same cameras, and once the pipeline has an encoder-probe (below), it picks up Quick Sync automatically because the hardware is there.

**Update (2026-09-10): tested RunPod Serverless as an alternative to the raw-Pod-plus-SSH design above — it lost, and lost badly, not marginally.** The 08-26 Pod test measured 79.6s cold / ~52.7s cached, but never checked whether that cache survives real gaps between jobs. Serverless's FlashBoot looked like a purpose-built answer to exactly that risk, and the reason it was ruled out earlier (10MB/20MB `/run`/`/runsync` payload cap, 08-26/09-05) no longer applies now that a job's real bytes move through R2 — a real invocation payload is a few hundred bytes of R2 keys, nowhere near the cap. Built it for real: `cloud_pipeline/Dockerfile.serverless` layers the `runpod` SDK and a handler (`cloud_pipeline/serverless_handler.py`, does a real TF/GPU check, not a no-op) onto the existing baked image; pushed to Docker Hub (only 2 new layers, base already cached there); created a real template + endpoint via RunPod's REST API (`cloud_pipeline/serverless_spike.py`, gpuTypeIds confirmed identical to the Pods API's via the OpenAPI spec) with `flashboot: true`. Fired one real job. **It never left `initializing` in over 18 minutes** (10:17–10:36, confirmed via `/health` polling, then killed and the endpoint/template deleted — nothing left running or billing). FlashBoot snapshots a *previously run* container; this was the one case it structurally can't help — the first-ever cold pull of a brand-new 17.7GB image. That's the honest, disqualifying number for this image size on this path, not a maybe: raw Pods took 79.6–113.4s for the equivalent first run. **Verdict: Serverless is not a drop-in replacement for the Pod-plus-self-driving-image design above, at least not with an image this large** — the ADR-093 plan (bake the Pod image, have it self-drive, orchestrate over HTTPS via a Cloudflare Workflow) stands as the one being pursued. Left open, not tested: whether a *second* invocation of the same Serverless endpoint (this time with FlashBoot's cache actually populated) would perform differently — the first test never got far enough to try a second one within the same session, and the multi-hour-gap question this was originally meant to help answer is accordingly still unanswered by either path.

**Update (2026-09-10, later): rebuilt the image lean on the theory size was the driver of the above — wrong theory, real numbers say so.** `docker history` on the 17.7GB image showed ~10.2GB was dead weight (CUDA *devel* toolchain, PyTorch, an SSH/Jupyter/nginx stack) inherited from choosing `runpod/pytorch` as the base. Rebuilt from the official `tensorflow/tensorflow:2.15.0-gpu` image instead (`cloud_pipeline/Dockerfile.lean`) — 7.25GB, verified working (real bug found and fixed along the way: unpinned `opencv-python-headless` pulled numpy 2.x, breaking TF 2.15's numpy-1.x build; pinned `numpy==1.26.2` to match the base). Tested it the same way as the original baseline, 6 samples: **158.8s, then five straight timeouts (180-240s, one pod orphaned by an interrupted test and manually cleaned up).** Every sample was worse than the original image's *worst* cold number (113.4s).

**Conclusion: image size was never the real variable — fleet-wide layer familiarity is.** `runpod/pytorch` is RunPod's own actively-promoted base; because Docker's layer cache is content-addressed, any image built `FROM runpod/pytorch` shares byte-identical base layers with every other user who has ever done the same, so a host that ran *anyone's* `runpod/pytorch`-derived pod already has those layers cached regardless of having never seen this account's specific tag. `tensorflow/tensorflow:2.15.0-gpu`, despite being smaller and a legitimate public image, isn't a base RunPod's fleet has independent reason to already be holding. This also means "keep `runpod/pytorch` as the base but strip the unused PyTorch/CUDA-devel/Jupyter layers" is not a real option: Docker layers are additive, not shrinkable after the fact — a later `apt-get remove`/`pip uninstall` layer hides files at runtime but the original layer's bytes still have to transfer to a cold host, so stripping would make the real pulled size *larger*, not smaller, for no benefit.

**Decision: keep the original `tf215-cuda118` image (79.6-113.4s cold / ~52.7s cached-within-15-minutes) rather than pursue image size further.** `cloud_pipeline/Dockerfile.lean` and the `lean-tf215` tag are left in place as a documented, tested, and rejected direction, not deleted. The multi-hour cache-persistence question from the first 08-26 test is still open regardless of which image is used, and is now explicitly deprioritized in favor of building ADR-093's actual self-driving-pod design, which is the thing that determines whether this cold-start number matters as much as it currently does (the image only needs to be pulled once per pod's lifetime either way; ADR-093's plan already accepts a pod-per-job model, so this is a fixed per-job tax to design around, not eliminate).

**Update (2026-09-10, later still): built ADR-093 decision items 1+2 for real — `cloud_pipeline/pod_driver.py`, baked into `cloud_pipeline/Dockerfile.selfdriving` on top of the (kept) `tf215-cuda118` base.** This is the pod's own entrypoint now: it pulls the venue's raw recording segments *straight from R2 itself* (the actual "delete the operator's machine from the data path" fix — under the old design those bytes went venue→R2→operator→R2→pod; now they go venue→R2→pod, and the operator's uplink carries zero session bytes), concats them, runs the same input/drift checks, the same `h264_nvenc` CFR-convert + 1080p proxy that used to require the operator's own NVIDIA card, runs `pod_infer.py` unmodified, cuts both reels by calling `build_reel`/`build_burst_reel` directly (no more SSH-and-subprocess for a step already running in-process), uploads the results, and reports every stage to the console over plain HTTPS (`PATCH /api/runner/jobs/<id>`, the same route `job_runner.py` already uses) instead of SSH stdout. The cancellation channel is the same call: every status PATCH doubles as a check for `cancelRequested`/409, exactly like `job_runner.py`'s own `patch_job`.

Verified for real, not assumed: built the image, and inside the actual container (not just locally on the host) confirmed every import resolves (`scripts.check_drift`, `scripts.rank_and_reel`, `scripts.burst_moment_reel`, `src.drift`, `src.video_quality`, all copied in explicitly, not `COPY src/` wholesale — same reasoning as the existing `POD_REEL_DEPS` comment) and that `pod_infer.py` itself still runs unmodified inside the new image. Added `tests/test_pod_driver.py` (6 tests, real local HTTP server, not a mock) covering the one thing that's actually unit-testable here and the most cost-sensitive to get wrong: the cancel channel correctly stops on a 409 or `cancelRequested: true`, and — just as important — does *not* mistake a briefly-unreachable console for a cancel, which would kill a job already running on a GPU being billed for.

**Not yet done, deliberately stopped here before spending real money on it:** `job_runner.py` still routes every job through the old SSH-driven `run_cloud_job.py` path — nothing has been switched over. The new pod hasn't been run end-to-end against a real job yet (real segments, real calibration, a real GPU). That's the next real test, and given today's pattern (two separate live-money spikes each surprised in ways worth stopping and checking on), it's being held for an explicit go-ahead rather than run automatically. Also still open, unchanged from ADR-093's original risk list: per-job-scoped credentials (this pod gets the operator's account-wide R2/console/RunPod keys, same as the SSH path did — not worse, not better), and an external watchdog for a pod that fails to self-terminate (the pod's own `_self_terminate()` covers the normal case; nothing outside the pod polices the case where that call itself fails).

**Update (2026-09-10, later still): wired `job_runner.py` to the new path for real, then ran the first live end-to-end test against a real console job — it surfaced a real infrastructure problem and a real code bug, in that order.**

`job_runner.py::run_reel_job` now creates a self-driving pod (`create_selfdriving_pod`, new in `runpod_pod.py`) instead of touching `run_cloud_job.py`/SSH at all, and just waits for it to disappear or hit a 3-hour deadline. Also fixed, before ever running this for real: `pod_driver.py`'s inference step was a single blocking `subprocess.run()` with zero progress reporting for the whole run — for a real 2-hour session that risks another runner reclaiming the job mid-flight (the console's stale-runner rule reads `updated_at`, which nothing was bumping) and freezes the progress bar. Replaced with the same reader-thread/queue pattern `runpod_pod.py`'s `ssh_run()` already needed for an identical reason, PATCHing real progress every 20s.

**The live test:** a real job row inserted directly into production (Court 3's actual saved calibration, a small 36MB test video already sitting in R2 from a 2026-09-06 test — chosen specifically so this wouldn't need new venue footage or touch a real customer's data). The pod was created successfully, then **sat with zero check-ins for over 31 minutes** — no `patch_job` call ever landed, versus every successful cold start measured earlier today (79.6s-160s). Diagnosed rather than assumed: ran the exact same image locally with no command override (the same way RunPod invokes it), and it correctly reached `pod_driver.py` and made its first real console/R2 calls within seconds. That ruled out the image/entrypoint as the cause — the code path is right. The pod's `machineId` matched a host that had already produced 5 of 6 failures in today's earlier lean-image tests, pointing at a specific bad RunPod host rather than a code problem. Terminated the stuck pod manually.

**That manual termination is what surfaced the second, real bug:** `job_runner.py`'s wait loop treated "the pod is gone" as unconditional success, with no check that it had ever actually reported a terminal status. The test job's console row was left at `status: 'running'` forever — `job_runner.py` had already logged "finished" and moved on. Fixed: on every pod disappearance, unconditionally call `patch_job(error=...)` — a pod that finished properly already flipped its job out of `'running'`, so the console's own `status !== 'running'` guard turns this into a harmless 409 no-op; a pod that vanished without reporting (crash, bad host, a manual kill like this one) now actually gets marked errored instead of silently orphaned. Two existing tests had to be fixed in the same pass — they didn't mock `patch_job` and would have started firing real requests at the production console the moment this new call path existed.

**Net status:** the orchestration code is now verified correct in isolation (real container, no live pod needed) and the one thing verified wrong today (a stuck job with no code fix available) was a RunPod host, not this project's code. A clean end-to-end pass — a real job actually reaching `done` with a real reel uploaded — still hasn't happened. That's the next attempt, on a fresh pod.

**Update (2026-09-10, final): the custom-image approach was abandoned entirely, replaced with a `dockerStartCmd` bootstrap against the stock image -- and a real end-to-end run finally succeeded.**

Nine real pod-creation attempts happened before this landed. The custom Docker image (`tf215-cuda118` + a few `COPY` layers + `pod_driver.py` baked in) reliably hung at container start on RunPod across 5 of those attempts, on at least 4 different physical hosts, and root cause was never pinned down despite real differential testing: the unmodified base image always started (18.5s-158.8s, repeatedly); a byte-identical retag of it also started (58.8s); adding literally any content to it -- a `pip install`, a few `COPY`s, a `CMD` override or not -- reliably broke it, every time, with the platform's own logs showing nothing but a repeating `start container: begin` and zero application output ever, not even the base image's own CUDA license banner. The operator called it: stop trying to explain the mystery and route around it instead.

**The fix that actually worked:** stop building a derived image at all. `runpod_pod.create_selfdriving_pod` now creates a pod from the stock, never-modified `tf215-cuda118` image and overrides its start command via `dockerStartCmd` -- a real, documented field on RunPod's own `/pods` API, no template or custom image required. The override is a short, plain shell command (deliberately not nested Python-inside-bash-inside-JSON, matching `pod_r2_helper.py`'s own stated reasoning for keeping cross-boundary logic in real files): `curl` a presigned R2 URL for a tarball of `pod_driver.py` + its `src/`/`scripts/` dependency closure, extract it, `apt-get install ffmpeg` (never baked into the base image -- the old SSH path always installed it per-job too, so this isn't new overhead), then run `pod_driver.py`. `job_runner.py`'s new `_upload_pod_deps()` builds and uploads that tarball fresh on *every* job rather than caching it the way `ensure_weights_in_r2()` caches the 130MB model weights -- this is a few hundred KB of source code, and a stale cached copy would silently run old code on a real pod with no way to notice.

**Two real, ordinary bugs surfaced immediately once the pod could actually run, both fixed in minutes because they were finally diagnosable:**
1. `pod_driver.py`'s ffmpeg calls swallowed stderr on failure, so the first real attempt through this path only reported "exit status 1" -- fixed with a small `_run_ffmpeg()` wrapper that captures and surfaces it.
2. That surfaced the real bug: `-fps_mode cfr` (ffmpeg 5.1+) isn't recognized by Ubuntu 22.04's default `apt-get install ffmpeg` package. This flag had never run against a pod's own ffmpeg before today -- the old SSH-driven design always ran the CFR convert on the *operator's* much newer ffmpeg. Fixed with `-vsync cfr`, the older, universally-supported equivalent.

**Verified completely, not just "job said done":** the 9th attempt reached `status: done` with no error, and both resulting rows were confirmed to actually exist -- `reels` table entries for a full reel (6/6 candidates, 96.6s) and a burst reel (5/6, 28.5s), correctly attributed to the real agent/camera/brand, and both R2 objects confirmed present with real file sizes (8.1MB, 2.3MB) via a direct `head_object` call, not assumed from the job's own self-reported result.

**Where ADR-093 actually stands now:** items 1 and 2 (move the convert onto the pod; bake -- or in the end, bootstrap -- the pod so it drives itself) are built, tested, and have one real successful production-shaped run behind them. Item 3 (orchestration is HTTPS-only) is functionally true today -- `job_runner.py` never opens an SSH connection for a reel job anymore -- but still runs as a plain Python polling loop on the operator's machine, not yet the Cloudflare Workflow the original decision named; that demotion (`job_runner.py` becomes "a development convenience, not infrastructure") hasn't happened, since `job_runner.py` is still what creates every real pod. `job_runner.py` itself has *not* been switched over to route real production traffic through this path yet -- every test today was a job row inserted directly and run by hand, never through the real claim loop against a real venue upload. Still open, unchanged from the original risk list: per-job-scoped credentials (still the operator's account-wide keys) and Cloudflare Workflow migration for the orchestrator itself.

**Update (2026-09-10): the encoder-probe below is now built and verified, as `desktop/electron/encoderCapability.js`.** It benchmarks (not just lists) each platform's candidate encoders with a synthetic `lavfi testsrc` encode at a bitrate target, exactly as scoped in the next paragraph — same reasoning as `bandwidth.js`'s synthetic upload body, no real footage touched. Verified for real on this Linux workstation: correctly found no hardware H.264 encoder in the bundled ffmpeg-static build, fell back to `libx264`, measured 3.5x realtime (`encoderCapability.test.js`). The hardware branch (VideoToolbox/QSV/NVENC/AMF) is unverified — no such hardware in this session — until it runs on real venue hardware. This module is deliberately **not** part of PIC-118's Diagnostics tab: that tab answers "is a configured camera's stream healthy," a per-camera, post-setup question; this answers "can this machine encode at all," a machine-level property checkable before any camera exists. It's scoped instead as a new step in PIC-128's first-run wizard (comment added there 2026-09-10), which is still Backlog — nothing wired into UI yet.

**One piece of code this still requires, scoped narrowly.** The encoder-probe idea from earlier in this conversation was walked back as solving a problem venue devices don't have — that critique holds for the *default* recording path (`-c copy`, no encode, no probe needed). It is still needed for this one fallback path: whichever machine ends up doing the bandwidth-driven local encode (the assigned venue machine, if it has hardware encode, or the N100 fallback box if it doesn't -- N100 is the standard SKU, not a range) needs to pick its encoder from a per-platform preference list (`h264_videotoolbox` → `libx264` on macOS; `h264_qsv` → `h264_nvenc` → `h264_amf` → `libx264` on Windows) rather than hardcoding NVENC, and target a **bitrate**, not NVENC's `-cq`, since the earlier `-cq 20` measurement this session showed that quality-targeted setting turning a 2.70 Mbps source into a 4.67 Mbps "proxy" — a mistake that would repeat on Quick Sync's own quality knob just as easily. Not built.

**Consequences.** No venue needs a GPU, purchased or assumed, by default. The one class of venue that does — bandwidth-constrained — gets a real, cheap, verified piece of hardware instead of a software path measured to be unreliable on weak CPUs. This is direction only: nothing purchased, nothing deployed, nothing coded. Left for a real decision: whether the fallback box is offered to a venue proactively at signup, or only after Diagnostics flags them — the latter is cheaper and is what this ADR assumes, but is a business call, not a technical one.

**Update (2026-09-12): the "stuck at container start" pattern this ADR already documented (9 attempts, 2026-09-10, root cause never found) recurred live, on a real venue job — confirmed, not just suspected, by the operator watching the raw log directly: the same "start container for tonychu805/pic-vision-tracknet:tf215-cuda118: begin" line repeating with nothing else ever printed, the exact signature already investigated here.** Asked directly why it was failing; the honest answer is still the one this ADR already reached — the container never runs a single line of this project's own code, so nothing in this codebase can see or explain what's happening inside RunPod's own scheduler/host before that point. Re-confirmed rather than re-guessed: the pod used the plain, unmodified `tf215-cuda118` image this ADR already chose to keep, with the same fixed `dockerStartCmd` — nothing about this session's other work (the reel-cutting changes earlier the same day) touches either, ruling those out as a cause. Terminated by hand (RunPod's `DELETE /pods/{id}`, confirmed gone via a fresh pod list) and the job row marked errored directly, since the stuck pod had never itself reported anything for the console's own guard to act on.

**What's fixable, and what's shipped for it: not the hang itself, but how long it takes to notice one.** Before this, a stuck pod like this one would sit silently for up to `JOB_DEADLINE_SEC` (3 hours) before `job_runner.py`'s own deadline path caught it — nobody would have known for hours without watching raw logs by hand, as happened here. Added: a new read-only `GET /api/runner/jobs/[id]` (mirrors the existing `PATCH`'s auth, `isRunner`-gated) that `job_runner.py` now polls after creating a pod. If a job's `updated_at` hasn't moved at all from its value at claim time — and only a real `PATCH` from `pod_driver.py` itself can move it, since this wait loop sends none — within `FIRST_CHECKIN_TIMEOUT_SEC` (8 minutes; generous against every successful cold start this ADR already measured, ~160s worst case, and comfortably under `claim_next_job`'s own 15-minute stale-`running` reclaim window so the two can't race), the pod is terminated and the job errored immediately with a message naming this ADR, instead of waiting out the full 3 hours. A failed *check* (network hiccup reaching the console) is deliberately never treated the same as a *confirmed* unchanged row — only a successful read that matches the baseline counts, so a flaky connection to the console can't itself cause a healthy pod to be killed. Verified: 3 new tests in `tests/test_job_runner.py` (stuck-and-caught-fast, checked-in-and-left-alone, failed-reads-don't-count), full suite (161 passed), `tsc --noEmit` clean on the new `GET` handler. This does not, and cannot, explain *why* a pod gets stuck — that remains exactly the open, unexplained RunPod-side question this ADR already recorded on 2026-09-10.

**Update (2026-09-12, later the same day): the fast-fail fix above sat unused for its own first live test — because `pic-vision-runner.service` had not restarted since 2026-09-10.** Checked directly (`systemctl status`, `journalctl`) after a second real pod got stuck the same way: the service had been `active (running)` continuously since `Thu 2026-09-10 14:51:00`, meaning it was still running the pre-fast-fail code the entire time this ADR's fix above was being written, committed, and pushed. A `git push` alone never affects an already-running process — the same lesson already learned the hard way for the desktop Electron app earlier the same session, now confirmed to apply here too. The second stuck pod had to be killed by hand again, exactly as the first was, because the fix that should have caught it automatically had never actually loaded.

**Root cause of *that* gap, and the actual fix: restarting was a manual step nobody was reliably doing, so it's no longer a manual step.** Two new systemd units, `cloud_pipeline/pic-vision-runner.path` and `cloud_pipeline/pic-vision-runner-restart.service`, alongside the existing `pic-vision-runner.service`: the `.path` unit watches `cloud_pipeline/` for any file change and triggers the oneshot restart unit, which just runs `systemctl restart pic-vision-runner.service`. Scoped to `cloud_pipeline/` specifically, not the whole repo — `job_runner.py`'s own process only ever imports other `cloud_pipeline.*` modules at load time; `src/`/`scripts/` are read fresh off disk per job into the pod's deps tarball, never imported into this process, so a change there doesn't need a restart. Not installed yet — needs `sudo`, which this session doesn't have; the operator installs it by hand (`sudo cp` both units to `/etc/systemd/system/`, `daemon-reload`, `enable --now pic-vision-runner.path`). Once installed, a future `git pull`/checkout that touches `cloud_pipeline/` restarts the runner within moments, on its own, instead of silently running stale code until someone happens to notice.

**Update (2026-09-18): the "does not auto-retry" half of the fast-fail above is reversed — a stuck attempt is now retried exactly once, on a backup image.** The original choice was deliberate ("a human decides whether to try again, same as every other reel-job failure") and it was wrong for this one failure shape, for a reason the other failures don't share: a pod that never checks in never ran a line of this project's code, so nothing is half-done, nothing is uploaded, and there is nothing to reconcile before trying again. Both live occurrences (2026-09-12) were cleared by exactly that — a human clicking Retry, which creates a fresh pod.

**The second attempt uses a different image, which is what makes this worth more than a plain retry.** `runpod_pod.POD_IMAGES` is now a list: the proven `tf215-cuda118`, then `tf215-cuda118-known-good-20260918`, a byte-identical copy pushed 2026-09-18 (same digest, `sha256:47f4c2ec…45a6af`, confirmed on Docker Hub). That covers a second failure this ADR's investigation implies but never had a remedy for: this exact image is the only one RunPod has been observed to start, a rebuild from the Dockerfile is not a safe substitute, and it lived under a single tag in a single account. If that tag ever disappears, every job now falls through to the copy instead of failing at container start until someone edits a hardcoded string.

**Bounded deliberately.** One retry, not a loop. The job's 3-hour deadline is captured once and shared across both attempts, so a retry cannot double how long a venue waits or how long a GPU can bill. The stuck-container error is reported to the console only once both attempts are spent — a job that succeeds on the retry must never flash a failure at the venue on its way there — while every attempt's pod is still terminated, since a stuck container bills either way. Verified by 3 tests in `tests/test_job_runner.py` (stuck twice → two pods on two different images, one error; stuck then rescued → no ADR-101 error reported; checked in → exactly one pod, so a working job can't double the GPU bill). 167 passing.

## ADR-102 — Reel share page leads with the top 10 individual rallies, ranked, ahead of the burst clip and a shorter full reel

**Date:** 2026-09-12 · **Status:** accepted, built, migration applied to production

**Context.** Operator: put the top 10 individual rallies (ranked by score, not chronological) first on the reel share page, then the existing 30-second burst ("quick hits") clip, then a 3-minute full reel — down from the current 5 minutes. Confirmed up front: build and ship this for real (this project's usual mode, no staging environment), and when fewer than 10 rallies qualify, show however many exist rather than padding or hiding the section.

**What already existed, reused rather than reimplemented.** `scripts/rank_and_reel.py`'s `build_reel()` already ranks every candidate rally by score (`src/select.py`'s `rank_segments`, ADR-063's weights) and already cuts each one to its own file via `src/render.py`'s `cut_clips()` before concatenating them into one reel — the per-rally clips existed for a moment on every run and were simply discarded. The new `scripts/top_rallies_reel.py::build_top_rallies()` reuses the identical detect → rank → `cut_clips()` path (same weights, so "top rally" means the same thing here as it already did in the full reel's ranked ordering) but skips the concatenation step and returns the top N clips re-sorted into score order (`cut_clips()` itself always returns chronological order for its own `manifest.json` bookkeeping — re-sorting after is what this function adds). No padding to N when fewer candidates qualify, same as `build_burst_reel` already does for an empty pool.

**Two call sites needed the same change, not one.** `cloud_pipeline/pod_cut.py` (the live SSH-driven path, `run_cloud_job.py`) and `cloud_pipeline/pod_driver.py` (the newer self-driving path from ADR-093, not yet live for real venue sessions) both cut full+burst independently; both now also call `build_top_rallies` and upload each resulting clip. The two paths diverge on *when* a clip's reel_id gets minted: full/burst are always exactly 0-or-1 file, so `job_runner.py` pre-mints `REEL_ID`/`BURST_REEL_ID` as env vars before the pod even starts; top-rally clips are 0-to-10 depending on the session, so each mints its own uuid at upload time instead, in both `run_cloud_job.py` (orchestrator-side, after `stats.json` comes back over SCP) and `pod_driver.py` (in-process, no round trip needed).

**Schema:** live Supabase migration `20260912000000_reels_top_rally_kind` — a new `kind='rally'` value (constraint widened from `('full','burst')`), a `rally_rank` integer column (`NULL` for non-rally rows, enforced by `(kind = 'rally') = (rally_rank is not null)` rather than left to convention), and `get_reels_by_share_id()` recreated with an explicit `ORDER BY` (rally by rank, then burst, then full) replacing the old plain `created_at asc`. That old ordering only ever produced "full-then-burst" because `_report_reels` happened to report full first — a fragile, implicit dependency; the new ordering is encoded in the schema itself, so upload/report order can no longer silently reshuffle the page. `lib/reels.ts`'s `insertReel()` validates `rank` is a positive integer exactly when `kind==='rally'` (matching, not just relying on, the DB check) before either API route (`app/api/agents/reels`, `app/api/runner/jobs/[id]`) ever reaches Postgres.

**Full reel's target duration:** every real call site's default changed 300→180 (`run_cloud_job.py`, `run_desktop_job.py`, `pod_driver.py`'s `TARGET_SEC` env fallback, `job_runner.py`'s `job.get("target_sec") or 180`). `scripts/rank_and_reel.py`'s own CLI default (300) was deliberately left alone — it's a standalone dev tool invoked with an explicit `--target-sec` normally, not one of the real product call sites.

**Share page (reel-page/):** `page.tsx`'s `ShareReel`/slide types gained `rally_rank`; `reel-share-client.tsx`'s carousel (already generic over slide count, built for full+burst) needed its `kind` union widened to include `'rally'` and its static `KIND_LABEL` record replaced with a `kindLabel()` function (a `'rally'` slide's label needs its own rank number, e.g. "Rally 3" — a fixed 2-entry lookup table can't express that). Download filenames get a `_rally_<rank>` suffix, mirroring `_quick_hits`.

**Deliberately not touched:** the cloud console's own Reels tab (operator-facing, not the public share page) groups reels by `kind==='full'`/`'burst'` via `.find()` — `'rally'` rows are simply invisible there, not shown and not causing any error. That tab wasn't part of this request; making it show rally-clip counts is a separate, smaller follow-up if wanted.

**Verified before calling this done:** full Python test suite (158 passed, 3 new for `build_top_rallies` — chronological-vs-rank-order re-sorting, capping at N, returning fewer than N without padding), `tsc --noEmit` clean on both `pic-vision-cloud-console/` and `reel-page/`, and a real end-to-end run of `build_top_rallies` against real cached data (`brickwall_30fps`, live video + real TrackNet predictions + real calibration) — 10 real playable H.264 clips produced, confirmed via `ffprobe`, in the correct score-descending rank order. The migration itself was verified against the live schema (`pg_constraint`, `get_advisors`) after applying, not just assumed to have landed correctly.

**Not yet run for real:** no actual venue session has gone through either pod path with these changes — this is built and locally/directly verified, the same standing as `pod_driver.py` itself was left at after ADR-093/101's work. The next real reel job (either path) is the first live confirmation.

**Correction (2026-09-12, same day): the "full reel's target duration" claim above was wrong for the path that actually matters — the real desktop app's own trigger, not the Python call sites listed.** Surfaced by the operator hitting a real, live "Send to cloud" job (below) and asking about it directly rather than the claim being independently re-checked first. The real chain for both a scheduled auto-send and the console's manual "Send to cloud" button never touches `run_cloud_job.py`'s or `run_desktop_job.py`'s Python argparse defaults at all: `desktop/electron/cloud.js`'s `sendRecordingToCloud()` posts a literal `targetSec: 300` to `POST /api/agents/jobs`, which lands in `jobs.target_sec`; `job_runner.py`'s `job.get("target_sec") or 180` fix (real, correct) never gets a chance to apply its fallback because the row already holds an explicit, valid 300. Three more sites fixed: `desktop/electron/cloud.js`'s literal (300→180), `desktop/electron/pipeline.js`'s own `targetSec || 300` fallback (→ `|| 180`, dead in practice today since its one caller always passes an explicit value, but wrong on its own terms), and `pic-vision-cloud-console/app/api/agents/jobs/route.ts`'s `... : 300` fallback (→ `180`, same reasoning). Verified: `node --check` on both edited `.js` files, `tsc --noEmit` clean, and the desktop Electron test suite (87 tests, unaffected — none pinned the old value). No live job has yet gone through this corrected chain end-to-end; the next real "Send to cloud" run is the actual confirmation.

## PIC-141 — "Send to cloud" accepted a second click while a job was already in flight

**Date:** 2026-09-12 · **Status:** fixed

**Context.** Operator, live: the desktop app showed a sample-clip camera's cloud job as "waiting for processing" (a job already in flight), but the console's "Send to cloud" button was still clickable for the same camera.

**Root cause.** `SendToCloudControl` (`app/(app)/cameras/cameras-client.tsx`) only ever disabled its button for two reasons — agent offline, or the camera uncalibrated. It had no idea whether a `jobs` row already existed for this camera, so nothing stopped a second (or third) click from queuing another `send_to_cloud` `agent_commands` row while the first was still `queued`/`uploading`/`running` — each of which the desktop agent would process into its own separate, separately-billed reel job for the same recording. The button is new (PIC-136 follow-up, 2026-09-10) and PIC-137 (a live job-progress readout) was explicitly deferred at the time — but not queuing a *second* job is a correctness guard, not a progress UI, and should not have waited on PIC-137.

**Fix.** `SendToCloudControl` now polls `jobs` (same `POLL_INTERVAL_MS` cadence the rest of this page already uses, RLS already scopes it to the signed-in brand owner's own agents) for any non-terminal (`queued`/`uploading`/`running`) `kind='reel'` row matching this camera's `camera_id`, and disables the button with a reason while one exists. A second, narrower gap the DB alone can't cover: the desktop agent only picks up a queued command on its own ~30s heartbeat cadence, so for a few seconds after a click there is no `jobs` row yet to find — a `justQueued` flag (cleared after 45s, matching the notice text's own "usually reflects within 30 seconds" promise) blocks a second click during exactly that window.

**Verified:** confirmed live against the real `jobs` table (the actual in-flight "Sample 1" row from this incident, `status='running'`, `camera_id` matching `cameras.camera_id` — the join field the new query relies on) matches the guard's query shape; `tsc --noEmit` clean.

## ADR-103 — An empty scan gets explained, not scanned harder; and the explanation never probes anyone's devices

**Date:** 2026-09-19 · **Status:** built

**Context.** A venue visit: the operator was on the venue's guest WiFi looking for cameras that belong to the venue owner (confirmed afterwards to be Tapo — TP-Link cloud cameras). Nothing was findable. The desktop app would have reported exactly what a manual scan did: nothing. Its empty state said **"Nothing found on this network"**, which is equally true of four situations that need four different responses:

1. there are no cameras here,
2. the cameras are on a different subnet,
3. the network isolates its clients, so nothing is reachable from here at all,
4. a camera is reachable in principle, but its RTSP/ONVIF was never switched on in the vendor's app.

Only (2) is something the operator can act on alone. (3) and (4) both require asking the venue owner for something specific, and the app gave no way to tell which.

**Decision, part one: the fix is explanation, not more detection.** The detection half was already complete — WS-Discovery (`discovery.js`), SSDP (`ssdp.js`), an RTSP port sweep with operator-configurable extra ranges (`networkSweep.js`, `scanSettings.js`), ARP/OUI vendor lookup, and manual add by IP or full RTSP URL. None of it would have helped, because client isolation and VLAN separation are enforced at the access point. No client-side change crosses them; `scanSettings.js` already said so in a comment nobody surfaced to the operator. Wider port lists, vendor fingerprinting and auto-expanding into neighbouring subnets were all considered and rejected: they don't cross the obstacle, and they turn the agent into a network scanner running on infrastructure we don't own.

**Decision, part two: the explanation uses only signals that aren't probes of third-party devices.** This is the load-bearing constraint, and it comes straight from the visit — the session that prompted this declined to scan for the venue's cameras, and it would be incoherent to then ship an automated version of the same thing. `networkPresence.js` uses three signals, none of which touches anyone's device:

- **The OS's own ARP table** (`vendorLookup.js`'s `neighborIps()`, filtered to our subnet). Reading our own kernel's neighbour cache is not a probe. It is also the *load-bearing* signal, because of a specific property: under client isolation the access point still forwards to the gateway but drops client-to-client frames, so ARP for every other host goes unanswered and the cache ends up holding the router and nothing else — even though the sweep just asked about all 254 addresses. That signature is the thing being recognised.
- **SSDP M-SEARCH responder count** — a multicast question every scan already asks. Not new behaviour, just a count that was previously discarded.
- **A passive mDNS listen** — we join the group and read what devices volunteer, and never transmit.

**Decision, part three: the verdict errs against claiming isolation.** `ISOLATION_MAX_NEIGHBORS = 1` (the gateway, and nothing above it), and *any* peer seen by *any* of the three signals rules isolation out. A wrong "this network is isolated" verdict sends the operator to argue with a venue owner about their WiFi configuration, which is a far worse failure than falling through to the vaguer "devices here, none of them a camera". States are named by what the operator should do — `isolated` / `no-cameras` / `off-network` / `unknown` — the same rule `probeResult.js` follows, for the same reason.

**Measured, and it changed the design.** On a real LAN with 11 live devices, one 3-second mDNS window heard 2 peers and the *next heard none*. mDNS is bursty, so silence over a few seconds is not evidence of an empty network. That is why mDNS is allowed to argue only *against* isolation and never for it, and why an mDNS listen that never bound at all (something else holding 5353 — macOS runs mDNSResponder) reports `supported: false` rather than a zero: "we didn't look" and "nothing was there" are different facts, and only the second is evidence.

**Cost:** the check runs only when a sweep that actually *completed* found nothing, and only when there is an empty page to explain. Zero cost on the normal path; ~3 seconds at the one moment the operator is stuck.

**Verified:** 140 desktop tests pass (8 new for the verdict, 1 new for `ipInCidr`'s subnet-membership arithmetic including the above-2^31 signed-int32 case and the /23 boundary); renderer builds clean; and the module was run end-to-end against this machine's real network, where all three signals fired (11 ARP neighbours, 7 SSDP responders, mDNS bound successfully) and produced the correct `no-cameras` verdict. **Not verified at runtime:** the renderer's new empty-state branch. CDP was unreachable from this session (the DevTools endpoint served exactly one HTTP request and then stopped answering, on two fresh launches), so the JSX is backed by a clean build and the pure verdict tests, not by a screenshot of the real panel. The app itself boots clean.

**Still open, deliberately not built here:** a per-vendor "what to ask the owner for" card (Tapo's RTSP account lives behind Settings → Advanced → Camera Account), an exportable venue-readiness sheet from the Diagnostics tab (ADR-092), and — the governance question this visit raised — the fact that `cameras:sweep` port-scans the whole local /24 on a button press with no notion of whose network it is. That is plainly authorised on a venue where the agent was installed as part of a deal, and not authorised on an exploratory visit over guest WiFi. Today they are the same button.

## ADR-104 — Cancel stops the upload, not just the job row

**Date:** 2026-09-19 · **Status:** fixed

**Context.** Operator, live: "clicking cancel while the desktop send to cloud does not work" — then, refining it, "it appears to stop after a while, just not immediately."

**Root cause.** Cancel told the console and nothing else. `cancelCloudJob` fired one PATCH and returned; the console handled it correctly (`app/api/agents/jobs/[id]/route.ts:93` — a job in `uploading` or `queued` is moved to `cancelled` immediately). Everything on the agent side kept going:

- `uploadSegments` had no cancellation check of any kind — no flag between segments, no abort into the request in flight. Every remaining segment still went to R2. On a two-hour session that is gigabytes over a venue's uplink, after the operator asked it to stop, on a link already measured as bimodal (ADR-092).
- The local `status.json` was never touched, and the renderer fired `pipeline:cancel` without awaiting it or using the result. So the row kept counting segments upward with a Cancel button that looked inert.
- When the upload eventually finished, `PATCH action: "complete"` hit the console's 409 (`job is already cancelled`), `consoleFetch` threw, and the catch wrote `stage: "error"`, *"upload failed"*.

So the operator's "stops after a while" was the rest of the upload running to completion, and the stop they saw was a *failure* being reported for a cancellation they had asked for. Nothing observed the cancelled job row in the meantime, because `pollUntilDone` — the only thing that watches for terminal states — doesn't start until the upload is done.

The in-flight-job map's own comment documented its shape as `{ jobId, cancelled }`. Nothing ever set `cancelled`. The flag was designed and never wired, which is how the upload loop ended up with nothing to check.

**Fix.** Local first, then the console — deliberately in that order, because the upload is the half that spends the venue's bandwidth:

- `putStream`/`uploadFile` take an optional `AbortSignal` and destroy the request. A segment is hundreds of MB, so "stop at the next segment boundary" is not stopping. The rejection is marked `aborted`, so `uploadWithRetry` doesn't cheerfully restart the transfer the operator just stopped, and `runCloudJob` writes `cancelled` rather than `upload failed`.
- `uploadSegments` also checks the flag between segments, for a cancel that lands in the gap where there is no request to tear down.
- `runCloudJob` skips the `complete` PATCH when cancelled, so the console is never asked to queue a job it has already cancelled.
- `cancelCloudJob` is now awaited and writes `stage: "cancelling"` **before** the network call, so the button visibly takes. Not `cancelled`: a job already running on a pod has not stopped until the pod says so, and claiming otherwise is the same confident-wrong-status this file's poll loop exists to avoid. The console's answer decides which: cancelled outright (written terminal here, since during an upload no poll loop has started and after a restart none ever will) or `cancel_requested` on a running pod (left to `pollUntilDone`).
- `pollUntilDone` shows "stopping" while `cancel_requested` is set and the job isn't terminal — otherwise it would overwrite "Stopping…" with "Running TrackNet inference" one tick later, looking like the button was ignored *again*.
- Two adjacent gaps closed: the job id is recovered from `job.json` when the in-memory map is empty, so Cancel works after an app restart instead of silently doing nothing; and that path starts a poll loop, so the row reaches a real terminal state rather than sitting at "Stopping…" forever.

**Verified:** 143 desktop tests (3 new), renderer builds clean. The new tests run against a real local HTTP server that stalls mid-body — the state a real upload spends nearly all its time in — and assert that an abort in flight rejects as a cancellation *and that the server never receives the whole segment*, which is the assertion that actually distinguishes this fix from the bug. **The tests were confirmed to fail with the fix removed**, not merely to pass with it: tests 1 and 3 fail, while the paired happy-path test still passes. They carry explicit timeouts because the regression's natural failure mode is a hang, not an assertion.

**Not verified:** no live cancel has been pressed against a real in-flight upload since the change. The next real "Send to cloud" is the first chance, and is the same run that will first exercise the five never-yet-successful pod stages.

## ADR-105 — A tested pure function said the feature worked; nothing ever ran the function around it

**Date:** 2026-09-19 · **Status:** fixed

**Context.** Operator, opening the freshly released 1.5.0 build:

```
A JavaScript error occurred in the main process
Uncaught Exception:
ReferenceError: span is not defined
    at ChildProcess.<anonymous> (.../app.asar/electron/capture.js:277:49)
```

**Root cause.** `d4f8be9` (PIC-150, 2026-09-18) moved the frame-rate maths out of `measureStreamProfile` into a new pure `estimateFpsFromPacketTimes`, and deleted the old estimator along with the `const span = times[times.length - 1] - times[0]` line it used. The bitrate field in the enclosing function still referenced `span`. The new `span` lives inside the extracted function, a different scope, so the reference resolved to nothing.

Every call therefore threw — and threw from inside the ffprobe `close` handler, which is registered inside a `new Promise` executor but runs long after it, so the rejection path doesn't exist. An uncaught exception in the main process is a modal crash dialog, and `measureStreamProfile` runs when a camera's profile needs checking, which is on launch. The app was unopenable for anyone with a camera configured.

**Why the tests passed.** `capture.test.js` covers `estimateFpsFromPacketTimes` with nine cases and its header explains, correctly, that keeping the maths pure makes it testable "without a real camera or a real ffprobe process". That reasoning is sound about cameras and was silently extended to the wrapper: **nothing in the suite ever executed `measureStreamProfile` itself.** So a refactor that moved logic out of a function could break what remained, and nine green tests reported the frame-rate work as fine.

This is the same shape as the `redaction.test.js` lesson already in CLAUDE.md — a test asserting the new behaviour passed while the feature was broken — arriving from the other direction: there, removal was proven without proving the feature still worked; here, the extracted logic was proven without proving its caller still ran.

**Why review didn't catch it either.** The release that shipped it (1.5.0) bundled five commits that had never been in an installed build, and the app was never opened against any of them. A ~12-second dev launch earlier the same day checked only that the process started; it never reached a camera profile measurement.

**Fix.** `span` restored in `measureStreamProfile`, deliberately as the *total* packet span rather than the trimmed one the fps estimate now uses — `bits` counts every packet, so pairing it with a window that drops the first second would over-report the rate. A zero-length span now drops the bitrate field alone instead of failing the whole measurement; codec, resolution and fps are perfectly good without it, and fps has its own guard.

**The test that should have existed.** `capture-profile.test.js` runs `measureStreamProfile` end to end against a real ffprobe, on a clip ffmpeg generates from a synthetic pattern. This project's standing rule is against pulling frames or streams from **real hardware**; a generated file is not that, and treating "no real camera" as "never execute the function" is what left this uncovered. Paired, per CLAUDE.md: one test that a measurable clip returns every field including the bitrate, one that an unreadable file still comes back as a clean `null` rather than a throw — they share the close handler, so a throw in there takes both down.

**Verified:** the new tests were confirmed to fail with the fix removed, reproducing the operator's exact `ReferenceError`, and to pass with it. 145 desktop tests.

**Scope:** 1.5.0 only. `d4f8be9` landed after the `desktop-v1.4.0` tag, so 1.4.0 is unaffected and remains the last good build.

## ADR-106 — The app is no longer allowed to disappear without saying why

**Date:** 2026-09-20 · **Status:** built

**Context.** Two crashes in two days, and the difference between them was entirely about what they reported. The first said `ReferenceError: span is not defined at capture.js:277` and was diagnosed and fixed in minutes (ADR-105). The second, on Retry in 1.5.1, produced nothing: "there's no error text, it just disappears." That left no file, no line, no log entry, and no way to ask the operator for more — only a round trip asking them to reproduce it under a terminal.

**Decision.** Reporting a failure is a feature, not a debugging convenience, and it should not depend on which kind of failure happened. `crashReport.js` records every way the app can go away — to the Log tab, to `crash.log` in userData, and to stderr — and, more importantly, distinguishes cases that are indistinguishable from outside:

| what happened | what it looks like to the operator |
|---|---|
| `uncaughtException` | a dialog, or nothing |
| `unhandledRejection` | **nothing** — Node 22 throws by default, and the process can go without a dialog |
| `render-process-gone` | a blank window, or nothing |
| `child-process-gone` | usually nothing |
| a clean quit | the window vanishes |

The last row is why a clean quit is logged too. "It crashed" and "something asked it to quit" look identical to someone watching a window disappear, and they lead to completely different investigations. Logging only crashes would leave that ambiguity exactly where it is.

**Two deliberate choices.**

- **Additive to Electron's own dialog, never replacing it.** Electron installs its own `uncaughtException` listener that shows "A JavaScript error occurred in the main process"; both listeners run, and this module neither exits nor swallows. That dialog is what made ADR-105 a five-minute fix, and a test asserts this module isn't the only handler so a later change can't quietly make it so.
- **The `unhandledRejection` listener does change behaviour, knowingly.** Node 22's default is to throw, which can take the process down with no dialog. With a listener attached it doesn't. Staying alive with a logged failure is better than vanishing with nothing — and it is exactly the failure shape the operator hit.

**What this deliberately cannot do:** a native crash in the main process itself. No JavaScript runs after that. macOS writes those to `~/Library/Logs/DiagnosticReports`, so *nothing recorded at all* becomes a signal in its own right rather than a dead end.

**Verified:** 151 desktop tests (6 new). The tests run `installCrashReporting` for real against a stand-in process and app and a real temp directory, then fire each event — ADR-105's lesson applied to the module written because of it, instead of testing only the pure wording helper next to it. One covers the reporter's own failure path: a logging call that throws must not become the crash, since this runs while the app is already falling over. The app was also launched and confirmed to boot with the handlers installed.

**This is instrumentation, not a fix.** The 1.5.1 Retry crash is still unexplained. What changes is that its next occurrence names itself instead of costing a round trip.

## ADR-107 — A transparent window turns any renderer error into a disappearing app

**Date:** 2026-09-20 · **Status:** fixed

**Context.** Operator on 1.5.1 and 1.5.2: clicking Retry on a recording made the app "just disappear" — no dialog, no message, nothing in the Log tab, nothing in `crash.log`, nothing on stderr when launched from a terminal.

**What it actually was.** Nothing crashed. Two observations settled it: launched from a terminal, the shell **did not** return to a prompt when the window vanished, and the only line ever printed was `[crash] quit` — hours later, when the operator quit the app themselves. So the process was alive the whole time, with no window.

Three things compounded into that:

1. **There is no error boundary in the renderer.** `src/main.jsx` rendered `<App/>` straight into the root. React 18 unmounts the *entire* root on an uncaught render error, by design.
2. **The window is deliberately transparent** — `frame: false`, `transparent: true`, `backgroundColor: "#00000000"` — so `App.jsx` can draw its own rounded corners (the alternative was the OS painting squared-off fill outside the CSS radius). With the tree unmounted there is nothing to paint, so the window isn't blank. It's invisible. You see the desktop through it.
3. **On macOS the app deliberately outlives its windows** (`window-all-closed` doesn't quit there, per the tray work), so the process stays up and nothing anywhere reports a problem.

Every one of those is individually correct and deliberate. Together they mean any error in the React tree presents as the application ceasing to exist, silently, with the process still running.

ADR-106's crash reporting, added the day before for exactly this complaint, could not have caught it: it covers the main process, and this happened in the other one. That is worth recording as its own lesson — instrumentation aimed at the half you were looking at proves nothing about the half you weren't.

**Fix.** Three parts, none of which depends on knowing what threw:

- **An error boundary at the root**, whose fallback paints an **opaque** background. That is the load-bearing detail, not styling: on a transparent window a fallback without its own background is exactly as invisible as the unmounted tree it replaces, which would make the whole component decorative. It shows the message and stack directly rather than behind a disclosure — that text is precisely what the last two crashes cost a round trip to obtain — and offers a reload, which recovers without restarting the app.
- **`window.onerror` and `unhandledrejection` handlers**, for the failures a boundary never sees: a throw in an event handler or a timer, and a promise nobody caught. Both were previously printed only to a DevTools console nobody has open.
- **A reporting channel to main**, so renderer failures land in the same Log tab and `crash.log` as the main process's, under their own `renderer-error` kind — distinct from `render-process-gone`, because "React died in a healthy process" and "the process died" look identical from outside and send you looking in different places.

**Verified:** 160 desktop tests (9 new). The crash screen is **actually rendered** and asserted on — bundled with the esbuild already in `node_modules` and run through `react-dom/server`, no jsdom and no new dependency — including that it paints an opaque background, and the paired assertion that with no error it renders its children and nothing else. The wiring is exercised too, not just the formatter beside it: real `addEventListener` dispatch, and the reporter's own failure path, since it runs while the app is already broken.

**Still unknown: what actually throws on Retry.** This makes it visible rather than fixing it. The next occurrence puts the message, the JS stack and the React component stack on screen and in the log.

**The general rule this project keeps relearning, from a third direction:** a window that can render nothing must never be able to render nothing silently. ADR-105 was logic no test executed; ADR-106 was a process that could die without reporting; this is a UI that could vanish without reporting. Same shape each time.

## ADR-108 — Two shipped crashes were undefined variables; a linter is now a test

**Date:** 2026-09-20 · **Status:** fixed

**Context.** The Retry crash, finally named by ADR-107's error boundary on its first real use:

```
cancelling is not defined
ReferenceError: cancelling is not defined
    at Qf (.../app.asar/dist/assets/index-Bec8qfbR.js:40:96533)
```

**Root cause, and it is mine.** ADR-104's cancel work added `const [cancelling, setCancelling] = useState(false)` to `CameraDetailPage.jsx` with a scripted edit anchored on `const [starting, setStarting] = useState(false);`. That string's **first** occurrence in the file is in `LiveViewButton` (line 63), not `CloudJobRow` (line 282) where the code using it lives. So the declaration landed in a component that never referenced it, and `CloudJobRow` referenced a free identifier that resolved to nothing.

It only surfaced on Retry because the Cancel button renders solely while a job is running, so nothing evaluated `cancelling` until a job was started — and then, per ADR-107, the whole interface vanished rather than reporting it.

**The pattern, not the instance.** This is the *second* release in three days whose crash was a reference to a variable that did not exist:

| build | error | how it got there |
|---|---|---|
| 1.5.0 | `span is not defined` | a refactor deleted the variable, left one use three lines below (ADR-105) |
| 1.5.3 | `cancelling is not defined` | a scripted edit put a declaration in the wrong component |

Neither is subtle. Neither was catchable by what was running: a bundler resolves a free identifier to "some global, decided at runtime" and says nothing, and the test suite only fails on code it executes — neither line was executed by any test. Both reached an operator.

**Decision: `no-undef` is a test, not a style preference.** ESLint (flat config, `eslint.config.js`) runs as the first step of `npm test`, so a lint error fails the suite before 160 tests pass over code that cannot run.

Deliberately minimal — one error-level rule plus `no-unused-vars` as a warning, no formatting, no hook rules, nothing opinionated. A gate that emits a wall of findings on existing code trains everyone to ignore its output, and this one has to be believed. `no-unused-vars` earns its place as the other half of the same mistake: in `LiveViewButton`, the misplaced declaration was *exactly* an unused variable.

**Verified the gate, not just the fix.** Both shipped bugs were reintroduced and the linter was run against them: `cancelling` produces 4 errors, `span` produces 2. Both releases would have been blocked. With the fix in place: 0 errors, 2 pre-existing warnings, 160 tests still passing.

**What could not be verified here, and why.** The actual re-render of `CloudJobRow`'s Cancel button was not exercised on a running app: this machine's app sits at a sign-in screen (its session expired), and reaching the camera detail page would mean signing in against production. For this specific class that is an acceptable gap rather than a hand-wave — a `ReferenceError` on a free identifier is purely a scope question, and static scope analysis answers it completely. Running React would confirm the same fact less directly.

---

## ADR-109 — "Connected" now means a heartbeat succeeded, not that a record exists

**Date:** 2026-09-20 · **Status:** fixed · **Ticket:** PIC-92

**Context.** The desktop Cloud page answered the wrong question. `cloud:status` returned `getCloudConnection()` — "is a connection stored on this machine" — and the page rendered a green tick and "Connected to \<venue\>" whenever that was truthy. Whether the machine was *reporting* was tracked separately, by `lastHeartbeatOk` in `cloud.js`, and never left the main process.

Found 2026-09-05 while testing revoke: after a real revoke the page kept saying Connected, with a stale "Registered …" line, while every heartbeat was being rejected with a 401. The only honest account was in the Log tab — which an operator glancing at the Cloud page has no reason to open.

**Two separate defects, and fixing either alone leaves the bug.**

1. *The state wasn't exposed.* `lastHeartbeatOk` existed and was correct.
2. *The page never asked again.* `refresh()` ran once on mount. Even with health in the reply, a page read once at open would still have shown a connection that died five minutes later as alive.

**Decision: three states, not two.** `lastHeartbeatOk` was initialised `true`, purely so the first successful tick wouldn't log a spurious "reconnected". That made it unusable as something to *show*: before the first heartbeat it means "assumed fine", and "assumed fine" rendered as "Connected" is the very lie being fixed. It is now `lastAttemptOk`, tri-state:

| value | meaning | page says |
|---|---|---|
| `null` | no attempt has completed | "Connecting to \<venue\>…" |
| `true` | most recent attempt succeeded | "Connected to \<venue\>" + last check-in |
| `false` | most recent attempt failed | "Connection lost" + how long since one worked |

Alongside it, `lastHeartbeatAt` records the last *success*. A machine that has never once checked in and one that checked in an hour ago are different problems — usually a wrong console URL or a revoked machine versus a network that dropped — and "lost" alone cannot tell them apart.

The log transitions come out identical to the old boolean (a first-ever failure still logs "lost"; a first-ever success still logs nothing), which is why this is one variable rather than two living side by side.

**No error text crosses to the renderer.** `getHeartbeatState()` returns state only. Why a heartbeat failed is already logged, with its status or message, to the Log tab. Handing the reason to the UI would invite printing it, which is exactly PIC-93 and PIC-144.

**Verified, including the part ADR-105 warns about.** The decision logic is a pure function (`src/lib/heartbeatStatus.js`, 9 tests) — but ADR-105's whole lesson is that a well-tested helper with nothing running the code around it ships crashes anyway. So the status line is its own component and 5 further tests *render* it through the same esbuild + `react-dom/server` harness `errorBoundary.test.js` established, asserting on the markup an operator would see: that the icon is really present, that no tone renders `undefined`, and that "Connected to" does **not** appear when heartbeats are failing. Six more tests in `cloud.test.js` drive real local HTTP servers through register → succeed → revoke → disconnect. 160 → 180 tests, renderer build clean.

Writing those tests found a real race in the tests themselves, worth recording: registration starts the heartbeat loop, whose first tick fires immediately, and `stopHeartbeatLoop()` clears the interval without recalling a tick already in flight. That tick landed between two assertions and overwrote the timestamp one had just captured.

**Not verified:** nobody has watched this on a running app against a genuinely revoked token. The states are covered by tests that execute them; the end-to-end "revoke it and watch the page turn over" is not, for the same reason ADR-108 gives — this machine's app sits at a sign-in screen, and reaching the page means signing in against production.

---

## ADR-110 — The SSH-driven cloud path is retired, not patched

**Date:** 2026-09-20 · **Status:** retired to `archive/` · **Ticket:** PIC-139

**Context.** PIC-139 filed a real secret leak: `run_cloud_job.py` interpolated the R2 credentials into the command string handed to `ssh_run()`, so the secret sat in the pod's process table for every transfer. Its recommendation was to delete the file as dead code — but it also said to confirm that first.

**Confirming it changed the answer twice.**

1. *It was not dead.* `webapp/pipeline.py` imported it twice — `STAGES` at import time, and `run_cloud_job()` for the Flask dashboard's `/cloud` route. So the leak was fixed in place first (`6832a40`), because deleting it right then would have broken a working route.
2. *The leak was wider than filed.* `ssh_run` passes the command as an argv element to a **local** `ssh` process, so the secret was in this workstation's process table too. And it was 4–15 transfers per job, not the six the call sites suggest — the clip upload is a loop.

**Decision: retire the whole path, rather than keep a patched copy.** Three reasons, in order of weight:

- **Running it publishes venue footage.** Its own `BUCKET` comment, added 2026-09-18, records that a real run still uploads to the **public** bucket — the exposure PIC-153 closed everywhere else. Fixing the credential leak made it less dangerous, not safe.
- **Nothing production depends on it.** Venue traffic is desktop → console → `job_runner.py` → `pod_driver.py`. Checked beyond imports, because the live pipeline ships source to the pod as a tarball and a file need not be imported to be load-bearing: `POD_DEPS_FILES` is `pod_driver.py` plus ten `src/` and five `scripts/` modules, and contains none of the retired files.
- **Keeping it costs maintenance, already paid once.** ADR-102 records wiring `top_rallies_reel.py` into *both* reel-cutting paths specifically so they would not drift apart.

**Archived, not deleted**, per this repo's `archive/` convention — `git mv`, so history follows. Retired: `run_cloud_job.py`, `pod_cut.py`, `pod_r2_helper.py`, `run_desktop_job.py` (already dead for the desktop since ADR-084 — `desktop/electron/pipeline.js` spawns no Python at all), `cloud_upload.html`, and the credential test. `webapp/pipeline.py`'s `run_cloud_job()` and `webapp/app.py`'s `/cloud` routes went with them.

**Archiving is weaker than deleting, and the file says so.** `REPO_ROOT` resolves identically from `archive/`, so the orchestrator is still importable and still runnable from where it now sits. A DO-NOT-RUN block at the top of the file and a section in `archive/README.md` carry the public-bucket warning, since the move alone does not.

**Deliberately kept:** `cloud_pipeline/venues/*/calib.json` (three venues of hand-clicked calibration, which `CLAUDE.md` treats as expensive to lose) and the `/cloud/new-venue` flow that writes it — it touches neither R2 nor a pod. `runpod_pod.py` stays; `job_runner.py` uses it.

**Two live breaks found while removing the routes**, neither of which a test would have caught: `url_for("cloud_index")` at the end of the *venue calibration save* would have raised `BuildError` right after an operator finished clicking through a calibration, losing the work at the final step; and `new_venue.html`'s back link pointed at the deleted `/cloud`.

**Correction recorded in the archived file.** Its docstring claimed it had never been run end-to-end with real GPU inference. That was stale — `PROGRESS.md` records a real invocation on 2026-08-26, exit code 0, 13 rally segments — and it misled a reader into repeating the claim on the day it was retired.

**Verified:** 175 tests pass (182 − 7: the credential tests moved to `archive/tests/`, which `pytest.ini` does not collect). `job_runner`, `pod_driver`, `runpod_pod`, `r2_storage`, `setup_venue_calibration`, `save_calibration` and both `webapp` modules all still import, and every one of the 15 files `job_runner.py` ships to the pod still exists. **Not verified:** no live pod run — the pipeline has still never completed one.

### Update, same day: archived → deleted

The decision above landed the retired files in `archive/`. Within the hour that was reversed, on the operator's question of whether deleting is simply neater — it is, and the reason is specific rather than stylistic.

**Archiving did not remove the hazard it was supposed to contain.** `REPO_ROOT` resolves identically from `archive/`, so `run_cloud_job.py` stayed importable and runnable from where it sat, and running it publishes venue footage to the public bucket. The ADR above already conceded this and compensated with a DO-NOT-RUN banner — which is the tell: a mitigation written in prose, guarding a file that nothing tests, lints or runs.

**This repo had already recorded the same failure twice**, in `archive/README.md`'s own entries: `scan_crossings.py` sat archived with an import that had been broken "for some time before anyone noticed", and `debug_detections.py` was flagged because anyone using it would have "silently gotten the wrong detector's output". Three instances is a pattern, not bad luck.

**The rule, applied from here: write the note, delete the code.** Git is the archive — `git log --diff-filter=D --oneline -- <path>` finds anything deleted. `archive/` earns its place only when the *code itself* is the reference: a negative result you would otherwise re-attempt (`pod_infer_batched.py`), or a documented fallback (`calibrate_headless.py`). In every other case the value is in the README prose, and the file adds only surface — greppable, importable, runnable, untested.

Deleted accordingly: `run_cloud_job.py`, `pod_cut.py`, `pod_r2_helper.py`, `run_desktop_job.py`, `cloud_upload.html`, `test_run_cloud_job_secrets.py`. The `archive/README.md` section and this ADR are what remain, which is the whole point — nothing recorded above was lost, because none of it lived in the code.

**Against it, and worth stating:** `archive/` is this project's documented convention (`CLAUDE.md` names it), and a codebase where "retired" means two different things is worse than one that is consistently either. That is now resolved in the README's own preamble rather than left implicit — it distinguishes the two shapes and points new retirements at this one.

---

## ADR-111 — The cloud pipeline completed end to end, and now measures itself

**Date:** 2026-09-20 · **Status:** done · **Ticket:** PIC-159

**The run.** First successful end-to-end cloud pipeline run, on Court 4. Every stage that had never executed successfully did: convert (the BtbN NVENC ffmpeg from PIC-156, first real use), inference, reel cutting, output upload, final report. 20 candidate rallies → a 175.0s full reel, a 30s burst reel, and 10 individual ranked clips. Claimed 06:52:03Z, done 07:02:28Z — **10m25s**.

**Verified independently rather than taken from the runner's "finished" line**, which PIC-157 established is printed on failures too: job row `status: done` / `error: null`; all 12 reels present in R2 at real sizes; the full reel ffprobe'd straight from the CDN as h264 1920×1080, 175.0s, 5250 frames, 2.67 Mbps; share page 200; **zero pods left on the RunPod account**; and the job's input segment deleted while the two failed 09-19 segments remain — PIC-157's "delete only on `done`" behaving exactly as designed, in both directions, on real data. The PIC-153 bucket split held: input from `pic-vision-ingest-private`, output to the public bucket. `target_sec` was 180, confirming ADR-102's correction is live.

**What the run could not tell us, and why that mattered more than the success.** `progress` was `null` and nothing recorded when each stage began. The pod reports `stage` on every transition but the column holds only the latest, so each stage's start was overwritten by the next; the runner log carries only claim, pod-created and finished. So the run proved the pipeline works and left the question behind every scaling decision — what does a session cost in GPU time — exactly as unanswerable as before.

That is the second time in two days a number was missing when it was needed. The architecture discussion earlier the same day was built on a 1.02×-realtime figure from 2026-08-26 that the operator correctly flagged as stale; the real figures (ADR-065's 36.2fps local, a 09-05 pod run at ~102fps) were already in the repo. A pipeline that does not measure itself leaves every cost model resting on whatever number someone last wrote down.

**Decision: stamp every stage transition into `jobs.stage_timings`**, a new nullable jsonb column of `[{stage, at}]`, appended by the runner-jobs PATCH route when the reported stage differs from the stored one.

- **Not a key inside `progress`.** That column is pod-owned and overwritten wholesale on every report, so anything the server accumulated there would be destroyed by the next heartbeat.
- **Stamped after the terminal-status block**, so `done`/`error`/`cancelled` are recorded too — that block sets `update.stage` itself rather than taking it from the request, and without this the last real stage would have no end and read as `null` forever.
- **Compared against the stored stage**, because the runner sends an empty PATCH every few seconds purely to bump `updated_at`; a nine-minute inference would otherwise append ~100 identical entries.
- **Capped at 64.** Written by a caller holding a runner token; an unbounded append is row bloat nobody notices until a job row stops fitting comfortably.

Durations are derived from consecutive entries rather than stored, so nothing needs changing when a stage is added, renamed or reordered. A still-running stage reports `null`, not zero — "unknown" and "instant" are different answers.

**Migration applied to production before the code deployed**, deliberately: the route now selects `stage_timings`, so the code landing first would have failed every job update. Additive and nullable, so the running code ignored it until the deploy.

**Not yet verified:** no job has run since this shipped, so the column has never actually been written. The next run is the confirmation — and is also the first run that will report its own cost.

---

## ADR-112 — Failed venue uploads expire per venue, not per bucket

**Date:** 2026-09-20 · **Status:** applied to production · **Ticket:** PIC-158

**Context.** PIC-157 stopped `job_runner.py` deleting a job's uploaded segments unless it reached `done`, because deleting them on failure meant a venue had to re-upload an entire session to retry. That left the opposite gap: nothing reclaimed the footage of a job that never succeeded. Two dead files from the 09-19 failures were 543 MB — about half the bucket.

**The filed plan could not have worked.** PIC-158 asked for a lifecycle rule scoped to the prefix `ingest/`. Real keys lead with the venue id — `<brandId>/ingest/<agentId>/<jobId>/<name>`, per `r2Keys.ts` — and R2 lifecycle prefixes are literal, with no wildcards, exactly like S3. A rule on `ingest/` matches zero objects: it would have been switched on, looked correct, and reclaimed nothing indefinitely.

**Decision: one rule per venue**, prefix `<brandId>/ingest/`, expiring after **14 days**.

This is the key layout working as intended rather than a workaround — PIC-153 put the brand first specifically to allow per-venue retention, per-venue storage accounting, and a clean single-prefix delete when a venue churns. R2 caps a bucket at 1000 lifecycle rules, so this scales to 1000 venues; past that the design has to change, and that is the ceiling to remember.

Retention errs long deliberately. Too short costs a venue their footage; too long costs some storage. The number is one line.

**The real hazard is a rule that is too broad.** This bucket also holds project-wide files at its root — `pipeline/` (~486 MB of ffmpeg and ffprobe) and `weights/` (~135 MB of TrackNet model) — which every job downloads. A bucket-wide expiry would delete them out from under the pipeline and break every future job. Several tests exist only to pin that no expiring rule has an empty prefix, and that those keys, a venue's `reels/`, and another venue's `ingest/` are all unmatched.

**Verified against the live bucket, not only in tests.** A probe object written under a venue's ingest prefix came back with `expiry-date="Sun, 04 Oct 2026"` carrying that venue's own `rule-id`; probes under `pipeline/`, `weights/` and a venue's `reels/` got no expiry at all. All probes deleted afterwards. Cloudflare's docs explain why the two existing dead objects show no expiry yet: new uploads reflect a new rule immediately, existing objects may take up to 24 hours.

**A script, not a hook on venue creation.** Writing this config replaces the entire ruleset, so two venues created concurrently could lose each other's rule, and sign-in is a poor place to depend on a storage API being reachable. `pnpm sync:lifecycle` reports drift, names any venue with no rule, and exits non-zero; `--apply` writes. Onboarding is manual and rare today; when it stops being either, this belongs in it — and the report mode is what makes a missed run visible instead of silent.

**Found by running it rather than by reasoning:** the drift comparison used raw `JSON.stringify`, and R2 returns a rule's fields in its own order, so an identical ruleset always read as drifted. The script would have exited non-zero on every run — and a check that is always red is a check nobody reads, which is the same reason ADR-108's linter was kept deliberately minimal. Now compared canonically, with a test using R2's real field order beside one proving a genuine difference is still caught.

**Note for PIC-138 and beyond:** the same fact that made this work — venue-prefixed keys — is what will let a job-scoped R2 credential be restricted to one venue's paths. The two tickets depend on the same property.

---

## ADR-113 — Something outside the system watches the system

**Date:** 2026-09-20 · **Status:** live · **Ticket:** PIC-109 (partial, deliberately)

**Context.** Three incidents in nine days, every one found by luck rather than by any signal:

| found | what | how it surfaced |
|---|---|---|
| 09-12 | the runner had been on stale code for two days | noticed while checking something else |
| 09-20 | every console calibration had failed since 09-18 | the operator happened to try one |
| 09-20 | console, share links and marketing site 503 for **five days** | the operator asked why a test could not run |

The five-day outage is the one that settles it. A signal existed the whole time — the runner logged a failed claim every twenty seconds — and it went to journald, which nobody reads. PIC-109 predicted this shape in September and had sat in the backlog since.

**Decision: check from outside, on a schedule, and alert through something already in the operator's life.** `GET /api/health` reports whether anything is stuck; `.github/workflows/uptime.yml` polls it every fifteen minutes and fails loudly. It runs on GitHub on purpose — the two things worth watching are the console (Netlify) and the runner (the operator's workstation), and **neither can report its own outage**. Alerting is GitHub's own failed-scheduled-run notification, so there is no third-party monitoring account to sign up for, pay for, or forget the password to.

**Only half of PIC-109, and the half chosen matters.** The ticket leads with "the runner is a single point of failure" — runner redundancy, restart handling, the machine being off. None of that is built, because **PIC-123 dissolves it**: moving orchestration to Cloudflare Workflows removes the single point of failure rather than mitigating it. Building redundancy for a component scheduled for deletion is throwaway work. Knowing when jobs are stuck, by contrast, outlives that change entirely.

**The ticket's own proposed check would not have caught this week's outage.** PIC-109 suggests "alert when a job has been queued > 30 min". With the console down, the desktop could not create jobs at all — nothing was ever queued, and that check would have stayed silent for all five days. Hence the separate reachability checks, which are the part that actually earns its place.

**Unauthenticated on purpose.** A monitor that needs a credential is one more thing that can silently stop working, and one more holder of a secret PIC-138 wants to scope down. The response carries no venue, camera or job identity — a duration and a sentence — and a test pins that no id can appear in it.

**Thresholds are set against false alarms, not against tidiness.** Queued: 30 minutes. Uploading: **4 hours**, deliberately generous, because a two-hour session is ~2.5 GB and venue uplink was measured as bimodal at roughly 3.5 vs 30 Mbps (ADR-092) — at the slow end a legitimate upload runs about 1.6 hours. That threshold still catches PIC-155's failure, where a job sat in `uploading` forever after its completion call threw. Same reasoning ADR-108 used for the linter: a gate that cries wolf gets ignored, and is then worse than no gate. Every "must alert" test is paired with a "must stay quiet" test for the case that looks like it.

**Verified, including the half that is easy to skip.** The workflow was run for real (`workflow_dispatch`) and passed against live infrastructure: `/` → 307, `/api/health` → 200, the runner claim endpoint → 401. Then the failure branches were exercised separately against simulated status codes, because a monitor that has only ever passed is an untested monitor — 503, 000, 404 and 502 all fail correctly on the root check, and a 200 on the claim endpoint fails as "accepted an unauthenticated request". The 503 case is this week's outage exactly.

**What this does not cover:** a venue's own question, "where is my reel". That needs the console Jobs page PIC-109 also asks for, which is larger product work — and a page tells nobody anything while nobody is looking at it, which is why the alert came first.

---

## ADR-114 — A pod holds two scoped, expiring R2 credentials, not the account's keys

**Date:** 2026-09-20 · **Status:** built, deployed and verified except on a real pod · **Ticket:** PIC-138 (one third)

**Context.** Every RunPod pod was handed the account's full R2 credentials: read, write and delete across every venue's footage and every finished reel. A pod is disposable, internet-facing hardware running ffmpeg, OpenCV and TensorFlow over footage a stranger recorded. If one is ever compromised, "read and delete everything for every customer" is not a survivable outcome. PIC-138 was filed 2026-09-10 and deferred until the pipeline completed a real run; it did, earlier today (ADR-111).

**Decision.** The console mints two credentials per job and the pod runs on those.

| | bucket | may | may not |
|---|---|---|---|
| **read** | private ingest | `GetObject`, `HeadObject` on this job's segments, `pipeline/`, `weights/` | list, write, delete, read any other job or venue |
| **write** | public output | `PutObject` + the multipart set on `<brand>/reels/` | delete, list, read back, write outside its venue's folder |

Both expire in 4 hours (the runner's 3h deadline plus a margin). Two credentials because R2 binds each to exactly one bucket — which is also the private/public split PIC-153 exists to keep. The grant is derived from what `pod_driver.py` actually does: its entire S3 surface is six calls, three downloads and three uploads.

**The multipart set is required, not incidental.** boto3's `upload_file` goes multipart above 8 MB and a full reel is ~58 MB. A `PutObject`-only grant would pass every "cannot delete" test and then 403 the final upload of every real job — the most expensive place to find out.

**Minted on the console, not the runner.** The runner is the operator's workstation, which PIC-123 retires. The parent secret already lives in the console's environment for presigning, so signing there exposes nothing new, and the pod-side contract stays identical whoever asks: the runner today, a Cloudflare Workflow later. The runner asks `POST /api/runner/jobs/<id>/credentials` with its existing token, and there is deliberately **no fallback** to the account keys in its own environment — quietly falling back would keep the pipeline working while undoing the whole point, and nobody would ever notice.

**What checking Cloudflare's docs against the live service found.**

1. *Lifetimes are not capped by R2 in practice* — 365 days were accepted — which is precisely why the ceiling has to be ours. `MAX_TTL_SEC` is 6h.
2. *The docs are wrong about `scope` + `actions`.* Cloudflare's own example signs both together. The live service rejects that with a bare `400 Bad Request` on **every** call — a token it cannot parse, not a denial. Every operation failed the first time this was run. `actions` alone works, so credentials carry `actions` and never `scope`, and a test pins it.
3. *R2 silently accepts claim names it doesn't recognise* (`action`, `permissions` both returned success) and mints a credential that works but is **not narrowed at all**. "It didn't error" is therefore not evidence a restriction applies; only a 403 on the forbidden thing is. The verification counts a denial only when R2 answers 403 — an earlier draft treated any client error as a denial, and the 400 above would have passed as one.

None of these three was findable by a unit test. All were found by running the TypeScript's output against the real bucket with the same boto3 calls the pod makes.

**Refuses rather than widens.** The signer throws on the dangerous defaults — Cloudflare documents that omitting paths grants the *whole bucket*, so an empty prefix list from a bug or a missing brand id must be an error and never "everything". Also: a prefix with no trailing slash (`pipeline` would match `pipeline-secrets/`), wildcards, traversal, unknown action names, any lifetime over the ceiling. The grants throw on a job whose segments are not under its own key prefix (legacy or corrupt) instead of granting something broader that happens to cover them; and a job that is not `running` is a 409, so a stale or replayed call cannot mint a fresh working credential for a job that ended.

**Verified.** Against real R2, with credentials minted by the TypeScript and the exact boto3 calls the pod makes, including a 12 MB multipart upload: everything the pod needs works, and all eleven things a compromised pod must not do return a genuine 403 — another job's segment (same venue), another venue's reel folder, writing outside `reels/`, deleting the reel it just wrote, reading it back, listing either bucket, and using each credential on the other's bucket. Then again through the **deployed** route, using a temporary `running` job row that was deleted immediately afterwards: 200, `Cache-Control: no-store`, no account secret in the body, the designed scopes, a 4h lifetime, and the credentials behaved correctly against R2 — which also confirms Netlify's environment can sign. Refusals live: no token and wrong token → 401, a finished job → 409, an unknown job → 404.

Tests are paired per `CLAUDE.md`: *no account key reaches the pod* beside *the scoped credentials do*, mutation-checked both ways — put the keys back and the first fails; drop the credentials too and only the second fails, which is exactly why they're paired, since the first passes for a pod holding nothing. Pod-side tripwires each verified to trip: a shared file moved off its granted prefix, a reel written outside `<brand>/reels/`, and code reading the account key again. 111 → 159 console tests, 175 → 201 Python.

**A near-miss worth recording.** The first existing runner test to reach the new console call made a **real HTTP request to the production console** and got a genuine 401 back, because its token is fake. Nothing leaked, only because the token was fake. The shared test stand-in now isolates both network calls.

**Not verified: a real pod.** Everything is proven except the one thing that needs a billed GPU run — that RunPod passes six extra environment variables (one ~700-character session token each) through to the container, and that the pod's boto3 talks to R2 with them from RunPod's network. Low risk, not zero, and it is the first thing the next real job will show. **If that job fails at its first download, revert the two Python files** (`git revert` of the runner/pod commit); the console endpoint is additive and unaffected.

**Remaining two thirds of PIC-138, unchanged.** The pod still holds the **global runner token** and the **full RunPod account key**. The token can claim any venue's next job and bypasses the per-venue access rules; the RunPod key can create pods and is held solely so a pod can terminate itself. Neither narrows the same way — see the ticket. The RunPod key in particular needs a watchdog on the other side before it comes off, because self-termination is what protects the account if the runner dies mid-job.

---

## ADR-115 — A change to the camera list reaches the console now, not at the next heartbeat

**Date:** 2026-09-20 · **Status:** built, tested, ships in the next desktop release

**Context.** Reported as "if I remove a camera on the desktop and add one with the same name, it shows as calibrated." The premise was wrong, and checking why is worth recording, because the wrong premise led straight at a plausible-looking bug that doesn't exist.

**What was checked, and what it found.**

- *A re-added camera never inherits calibration.* Every camera gets a fresh random id on add; the console keys its rows by `(agent_id, camera_id)`; the heartbeat's calibration reply is keyed by id. The database confirms it: the re-added Court 4 has a new id and `is_calibrated = false`.
- *The renderer holds nothing keyed by label* — React keys, the calibration refresh (`c.id === camera.id`) and the status map are all id-based.
- *What was actually happening:* the console learns that a camera is gone only from the next heartbeat, which sends the whole list and prunes anything missing. Until then the removed camera's row sits there, **still calibrated**, beside its uncalibrated same-named replacement. The data shows the cost: a Calibrate was sent to the *removed* camera's id 36 seconds after its replacement was added, and errored.

The operator concluded "it's just not synced immediately," which is right. The bug was real but was staleness, not inheritance.

**Made worse the same day.** ADR-113's neighbour change took the heartbeat from 30s to 60s to cut cloud-function usage, doubling how long a removed camera could linger.

**Decision.** Adding, removing or renaming a camera, or replacing its credentials, requests a heartbeat immediately.

- **`onCamerasChanged` registry in the store, not a hook in `saveCameras`.** `setCameraProfile` also saves, and the heartbeat calls it for every camera on every tick. A hook in the shared save would make each heartbeat trigger the next forever. Only the six user-facing functions notify. A registry rather than an import because `cloud.js` already imports the store.
- **Debounced 400ms.** A heartbeat probes *every* camera before it posts, so four adds in a row must not become four full sweeps against cameras that may allow only one RTSP session.
- **Every heartbeat goes through one single-flight runner** — the timer's, the requested ones, and the existing immediate push after the *machine* is renamed, which had been calling `sendHeartbeat()` directly. The console prunes any camera absent from a heartbeat, so two in flight can arrive out of order: an older list still containing a just-removed camera landing *after* the newer one would put it back.
- **A request that arrives mid-flight queues a rerun rather than being dropped.** The running heartbeat took its snapshot before the change and cannot be trusted to include it. Dropping the request would recreate the bug at smaller scale.
- **Fire-and-forget.** The operator's click never waits. "Immediately" means as fast as the slowest camera probe, a few seconds, not the interval; the alternative is reporting a status this machine hasn't just checked.

**What the tests found about themselves.** Ten tests, real store and real `cloud.js` against a real local HTTP server. First run: all green. Breaking the implementation five ways caught three of five. **Two slipped through**, and the reason is instructive: the server held each heartbeat open for 250–400ms against a 400ms debounce, so the follow-up request only ever fired *after* the first had finished — nothing was ever in flight to overlap with or to queue behind. Both the "never overlap" and "queue a mid-flight change" tests passed with the very logic they exist to check deleted. Fixed by holding heartbeats open for several times the debounce and asserting, as a precondition, that one is genuinely in flight. All five breaks are now caught, each by the right test; the file was restored byte-identical after every mutation.

**Not covered.** The immediate heartbeat probes every camera, so a venue with a dead camera waits out that probe before the console hears about *any* change. Not measured against real hardware, and no real camera was touched. If it proves slow, the fix is to reuse recent statuses for cameras that weren't the subject of the change.

---

## ADR-116 — Stop works when the pod never started

**Date:** 2026-09-20 · **Status:** built, deployed, tested — not yet exercised against a real stuck pod · **Ticket:** PIC-161

**Context.** The first real job after the scoped-credentials change (ADR-114) got a pod whose container never started — ADR-101's documented failure, on a specific RunPod host. The runner's 8-minute first-check-in safeguard worked: it terminated the pod and retried on the backup image. The operator had clicked Stop on the desktop before either of us looked. It did nothing.

**Why Stop did nothing.** Cancel reaches a running job only through the pod. Every status PATCH the pod sends is answered with whether the operator asked to cancel, and the pod stops itself. A pod that never starts sends nothing. The runner's own wait loop never read `cancel_requested`, so the click was recorded and ignored — and the runner then created a **second** pod for a job that had already been cancelled. Both billed: about 12 minutes of GPU between them, for a job the operator had stopped.

**A correction to my own report.** I first told the operator "nothing is broken beyond a stuck pod". That was wrong. The stuck pod was ADR-101; the ignored Stop was a separate, real defect, and it was the operator — not I — who noticed it ("I manually clicked stop on desktop before you intervene"). I read the job as an infrastructure fault and never looked at whether the cancel flag on the row had been honoured. It is the same shape as the ticket-reading mistake earlier today: answering the question I had assumed instead of the one that was asked.

**What was done in the moment.** With the operator's Stop as the instruction, I marked the job `cancelled` first — as the pod would have — so the runner's later "pod disappeared" report became a harmless 409, then terminated the pod. Verified: 0 pods billing, and the runner logged that it was keeping the uploaded segment because the status was `cancelled`, not `done` — PIC-157's rule, confirmed live on a cancel for the first time.

**Decision.**

- **The console's runner job read returns `cancel_requested`** (additive; deployed and confirmed live against the cancelled job before any runner code changed). A runner talking to an older console omits it, which reads as not-cancelled — the behaviour before the field existed, and the safe direction to fail.
- **The runner reads it in one call with `updated_at`** (`get_job_state`, replacing `get_job_updated_at`), so the wait loop does not double its Netlify calls.
- **It is checked before every pod is created, on every attempt** — this alone is what would have prevented the second pod — **and on each poll until the pod's first check-in**, the one window in which nothing else can see the cancel.
- **After first check-in it is deliberately left to the pod**, which stops gracefully and reports its own final result. Hard-killing it from the runner would pre-empt that. A test pins it.
- **A failed read never cancels.** PIC-157's rule from the pipeline, again: a check that failed is not a check that came back negative — and equally not one that came back positive. A console blip must not kill a healthy pod.
- **The pod is terminated first, then the job marked `cancelled`.** Termination is what stops the billing. Marked `cancelled` rather than errored, because "the pod disappeared" — what the runner would otherwise report — tells the operator something that is not true.
- **Never retried.** The operator said stop.

**What the tests found about themselves — for the third time today.** Seven breaks of the implementation, checked individually. The first version of the suite caught six. The seventh, deleting the wait-loop cancel branch, **passed**: the assertions were about the outcome (pod terminated, one cancelled patch, no second pod), and that outcome is reachable a second way — the 5-second first-check-in timeout fires, terminates the pod, and the *retry's* pre-create check catches the cancel. Same result, five seconds late, by a different path. The test now makes both slow paths fatal (timeout out of reach, a one-second job deadline), so only a prompt cancel passes; the break is caught. The pattern across ADR-115 and this one is the same: **a test asserting only an outcome passes when the outcome is reachable by a path the test was meant to rule out.** Nine new Python tests, 201 → 210, every one of the seven breaks now caught by the right test with the file restored byte-identical after each.

**Still open — not resolved by this.**

1. **Host or env?** The retry pod landed on the **same machine** as the stuck one, so it cannot separate a bad host from the six new credential env vars. ADR-101 recorded this exact hang on a specific bad host before any of today's changes, which makes the host likelier, and RunPod accepted all six variables intact (2 tokens of 904 and 848 characters). But it is undecided. The next fresh job decides: if it starts, the env is cleared; if it hangs on a *different* host, revert `a8a7625`.
2. **The retry cannot avoid a host that just failed.** The pod-creation call has no data-center or machine control (`create_selfdriving_pod` sets one GPU type and nothing else), so a same-host retry is possible by design.
3. **The first-check-in timeout is 8 minutes.** Against a normal cold start of ≤160s, that is a long time to bill an idle GPU, and a stuck first attempt plus a stuck retry costs 16. Not changed here.

---

## ADR-117 — A cloud job is followed however the app got here

**Date:** 2026-09-20 · **Status:** built and tested; ships in the next desktop release, not 1.6.1 · **Ticket:** PIC-163

**Context.** After the runner-side fix for a Stop that was ignored (ADR-116), the operator's desktop row still said "Stopping…". The job was `cancelled` on the console. The row showed no Cancel button (hidden while stopping) and no Retry (only shown for error/cancelled), so there was no way out.

**Cause.** The row is a mirror of a local `status.json`, refreshed every 2 seconds by the renderer. That file is advanced by exactly one thing — `pollUntilDone` in the main process — and it was started from exactly two places: an upload finishing, and the Cancel click (only when nothing was already following). **Nothing started it when the app launched.** Close or restart the app after sending a job and the file froze at whatever it last said, permanently. The console had said `cancelled` long before; nothing was asking. The existing comment in `cancelCloudJob` even names "the restarted-app case" — but handled it only at the instant of the click, not for a restart after it.

I could not read the operator's local file (their desktop is not on this machine), so the restart is the diagnosis the code supports, not one I observed. The fix does not depend on it: it also covers a poll loop that died for any other reason.

**Decision: resume following on the read path.** `pipelineStatusForRecording` — the renderer's existing 2-second read, for every visible row — now starts a follower for a non-terminal row that has none, using the job id already saved in `job.json` (`recoverJobRecord`, which existed for Cancel). No startup scan, which would have to know which rows matter; a row that is on screen is re-examined by construction.

What it deliberately does not resume:
- **A terminal status** — finished, nothing to follow.
- **`upload`** — the transfer died with the process that was doing it, so following the console would mirror a job that can never advance and hide that the upload needs redoing. That is a real, separate problem; this must not quietly make it look like progress.
- **A recording with no `job.json`** — nothing to follow.

**A 404 ends the loop.** A resumed loop polls the console every 5 seconds per row. A job that no longer exists for this agent (deleted, or the machine moved to another venue, ADR-094) will never change, so polling on would burn a cloud-function call every few seconds forever for a job that is not there — precisely how idle polling exhausted the Netlify quota and took every public site down for five days. Only a 404 ends it, with a plain "this job no longer exists on the console". A 5xx or a dropped connection says nothing about the job, and ending on one would freeze a healthy job on a blip. Paired tests pin both directions.

**A stop still in progress keeps saying "Stopping…"** — the mirroring logic that shows the honest state while a pod winds down is unchanged and now pinned by a test, since resuming must not turn it into a confident stage name.

**Tests.** Nine, against the real `pipeline.js`, a real local HTTP server and real status files, including the exact reported state. Each of seven breaks of the implementation is caught by exactly the right test.

**A mistake of mine during that checking, recorded because it nearly shipped a broken fix.** I told the operator the interrupted mutation command "never ran, so nothing was changed". That was false. It had been running — hung through two slow breaks — when it was interrupted, and it was killed *after* one break (deleting the guard against starting a second follower) had been applied and before the restore. My "clean state" check then looked for the pieces I remembered rather than for the whole file, missed the missing guard, and my next script saved the broken file as its "clean" backup and restored it. It was caught only because the restore verification listed the guard as absent. Two things changed as a result:

1. **A checksum of a known-good file, not a grep for what I remember.** The check is now "identical to the saved good copy", which cannot miss something I forgot to look for.
2. **A restore trap on every mutation run**, so an interruption cannot leave a break applied.

**And the tests had a flaw that made the whole thing slower and blurrier.** A failed assertion — or a broken implementation — leaves polling loops running, a loop keeps the process alive, and the run hangs to its timeout printing nothing: the break is detected but attributed to nothing. Two breaks did exactly that. The suite's `after` hook now ends every loop it started, so a broken implementation fails loudly and in seconds. This is the fourth time today the *checking* had to be checked.

**Not covered.** The operator's actual row is still frozen: it needs a desktop build with this fix, which means the next release. 212 desktop tests (was 203), stable across two full runs, lint clean.

---

## ADR-118 — Calibration waits out the runner's idle sleep; the console must not call that "not running"

**Date:** 2026-09-20 · **Status:** warning fixed; the wait itself is an open decision

**What happened.** Submitting a calibration on the console showed "Waiting for the processing machine to pick this up — it may not be running." The calibration then succeeded, after "quite a while". The job was created 12:35:06 UTC, claimed 12:36:04 (58s), finished 12:36:08 (4s of work).

**Cause: my change from the same day.** The runner now sleeps up to 60s between empty checks (`IDLE_MAX_SEC`, to stop idle polling exhausting the Netlify quota). I justified that as "nothing against a ~10 minute job" — true for reels, wrong for calibration, where someone is watching a spinner. The console's warning fired at 20s, a threshold from when the runner polled every 5s. So one change produced two visible faults: a slow calibration, and a false alarm about a healthy machine.

**Fix (this ADR): the warning, not the wait.** `unclaimedNotice` (`lib/calibrationTiming.ts`): silent for 6s, then "queued — the processing machine checks about once a minute, so this can take up to a minute", and only past 75s (a full idle sleep + 15s) "it may not be running". The 60s constant mirrors the runner's and both files say to change them together. Paired tests: a runner asleep for up to 60s is never called "not running", and one silent past 75s is. Three breaks of the helper (alarm back at 20s; says nothing; never alarms) each fail the right tests.

**Not fixed: the up-to-60s wait.** Options, recorded rather than decided: (2) idle sleep ~15s, ~173k calls/month; (3) the runner subscribes to Supabase Realtime, so pickup is near-instant with no function calls — fits with PIC-123 retiring this runner.

**A slip while doing it:** I told the operator I had "changed nothing" after they interrupted my edit command. It had already applied. `git status` showed it, and I only checked because my next append left a duplicate block. Interrupting a tool call does not undo it; check the tree.

---

## ADR-119 — One stuck step must not freeze the venue agent's commands or its heartbeat

**Date:** 2026-09-21 · **Status:** fix built and tested locally; **not released, not verified on the Office machine**

**What happened.** The Office agent went silent to the console for 30+ minutes (last heartbeat 05:29:33 UTC) while its own app said "Connected" and its Log tab recorded nothing. Cameras read "Agent offline" and the console refused Start/Stop. A restart fixed it. Later the same day a new camera's calibration snapshot requests sat `pending` for 10+ minutes, six of them (one per click), while the agent *was* heartbeating.

**Cause, as far as it is known.** The command pass runs one command at a time and several of its steps had no time limit: the request to the console, the presigned upload (`putStream` had no socket timeout at all), the report-back, and the camera probe the heartbeat waits on. One call that never settles freezes the pass. And `startHeartbeatLoop`'s tick awaited that pass before sending its heartbeat, so the console went dark too. A hang is not a failure, so nothing was logged, and `lastAttemptOk` stayed true from the last success — hence "Connected".

**What is NOT established.** Which specific call hung either time. The evidence is circumstantial: the stalled queue, the 17-minute-old stop command that only errored ("camera not found") after the restart, and the code paths above having no limit. The Office machine's Log tab was never read. This ADR fixes the *class* (nothing may wait forever) and not a proven instance; if it recurs after the release, the stuck step is somewhere these deadlines don't cover.

**Fix — desktop.** `deadline.js` `withDeadline()`; a 30s timeout on every console request (heartbeat, command fetch, command report, `consoleFetch`); a 60s **idle** limit on uploads (idle, not total — a recording segment legitimately takes as long as the uplink needs); a 20s limit on each camera probe (a slow camera reads offline instead of holding every other camera's status); a 120s limit per command; and the tick now waits at most 15s for the command pass before sending its heartbeat. The status line no longer says "Connected" when the last success is over 3 minutes old and nothing has failed since (`heartbeatStatus.js`).

**Fix — console.** A second Calibrate click within 2 minutes reuses the pending snapshot request instead of queuing another; pending snapshot requests older than 10 minutes are closed as `error: expired` (`lib/commandExpiry.ts`). Scoped to snapshots on purpose: expiring a scheduled `stop_recording` would leave a camera recording indefinitely.

**Checked.** Desktop 221 tests and lint clean; console 169 tests and `tsc` clean. Paired tests: an upload that stops moving is torn down, *and* one that keeps moving is not cut off; a stale heartbeat stops saying Connected, *and* a recent one still does. One bug caught in my own helper by its test: the deadline timer was `unref`'d, so a deadline could be skipped when nothing else held the process open.

**Not covered.** The per-command deadline and the tick's bounded wait are exercised only through `withDeadline`'s unit tests, not end to end. The console routes were typechecked but not run against the live database. Neither repo is committed or deployed; the Office machine needs a new desktop build to get any of it. **Correction (same day):** an earlier draft of this ADR said six stale snapshot commands were still `pending` in production. They were not left there — checked afterwards, all 8 snapshot requests for that camera ended `done`: restarting the Office app drained the backlog, one snapshot per queued click, exactly the pile-up the console change now prevents. I had written the claim from a query taken minutes earlier and not re-checked it before recording it.

## ADR-120 — Two RTSP streams on one host are two cameras

**Date:** 2026-09-21 · **Status:** fix built and tested locally; **not released, not tried against a real two-stream device**

**What happened.** Adding two RTSP streams with the same IP and port but different paths produced one camera. The second add returned the first camera's record, so nothing appeared and no error was shown.

**Cause.** `addCamera` and `addCameraViaRtsp` both used `existingByHostname()`, added on 2026-09-01 to stop one Synology camera being added twice. Hostname is the wrong identity for RTSP: an NVR or a multi-stream camera serves every channel from one host and port, and the path is the only thing that differs.

**Fix.** The rule now lives in `desktop/electron/cameras/identity.js`. ONVIF still matches on hostname alone (its port and path describe the control service, not a stream). RTSP matches on host + port + path, with port defaulting to 554 and hostname compared case-insensitively. An ONVIF entry and an RTSP entry are never treated as the same camera.

**Checked.** `identity.test.js`, paired: different paths are different cameras, *and* the exact same stream added twice is still one. Desktop suite and lint clean.

**Not covered.** `addCameraViaRtsp` itself was not run end to end (the store imports Electron, so only the pure rule is unit-tested). A same-stream duplicate is still swallowed silently rather than reported to the operator. An RTSP add on a host that already has an ONVIF entry now creates a second entry where it used to return the first.

## ADR-121 — The pod's video convert falls back to libx264 when NVENC is unavailable

**Date:** 2026-09-21 · **Status:** built and tested locally; the re-queued Tournament 2 job then completed (8 rallies, 175s) — but on the pinned RTX 2000 Ada, so **the fallback itself has still not run on a real non-NVENC card**

**What happened.** Tournament 2's cloud job failed at the first ffmpeg step: `h264_nvenc ... OpenEncodeSessionEx failed: unsupported device (2) / No capable devices found`. Its pod had landed on an RTX 4090. Tournament 1's job, same code and image 15 minutes earlier, converted fine on an RTX 6000 Ada.

**Cause, as far as it is known.** `runpod_pod.FALLBACK_GPU_TYPES` lets the runner take any of 8 cards when the pinned RTX 2000 Ada is busy (that day both jobs ran on fallback cards), but the pinned ffmpeg build in `pod_driver.py` was only ever verified on the 2000 Ada, and the convert step had no software path. **Not established:** *why* that 4090 host could not open an encode session (container capability, driver age, host config). The pod deleted itself, so it could not be inspected. This corrects the same-day reading of the fallback list as only an unverified-consistency caveat (ADR-064/065): it is also a hard failure mode.

**Fix.** `pod_driver._encode_h264()` runs `h264_nvenc` first and, only when ffmpeg's own stderr names nvenc, redoes the step with `libx264 -preset veryfast -crf 20 -pix_fmt yuv420p`. Applied to both encodes (30fps CFR convert, 1080p proxy). A failure that doesn't mention nvenc (bad input) is raised as before, not retried.

**Checked.** Paired tests: falls back on the real captured stderr, *and* does not retry when NVENC works or when the error is about the input. The pinned BtbN ffmpeg (downloaded from R2) contains libx264 and, run through `_encode_h264` with NVENC forced to fail, produced valid 30fps yuv420p output for both steps. Full suite 214 passed.

**Not covered.** No real 4090 pod was run. The libx264 conversion speed on a pod's CPUs for a full two-hour session is unmeasured. Nothing yet stops other, non-NVENC differences between fallback cards.

## ADR-122 — A live-looking push channel can silently stop delivering commands

**Date:** 2026-09-22 · **Status:** fix built and tested locally; **not yet run against a real dead-socket incident**

**What happened.** On the "Office" agent, two `grab_calibration_snapshot` requests for two different cameras (added the same session) sat `pending` for 8+ minutes. The console's own 90s wait gave up on both with "Still not reflected." Meanwhile the agent's heartbeat was completely normal — last check-in 27 seconds old when checked directly in `agents.last_seen_at`.

**Cause.** `cloud.js`'s heartbeat tick skips its fallback command-poll entirely whenever `isCommandChannelLive()` says the Realtime push channel is connected (2026-09-20), on the reasoning that a dropped socket would flip that flag and bring the fallback back. That reasoning assumes a dead socket always announces itself. It doesn't: a connection can go silently dead — no error, no `CLOSED` status — and the client library has no way to notice on its own. The heartbeat kept succeeding right alongside it because it's a separate plain HTTPS call on the same tick, unaffected by the socket's state, so nothing about the app's own status ever looked wrong.

**Fix.** `shouldSweepCommands(channelLive, msSinceLastSweep)`: still always sweeps when the channel isn't live, and now also sweeps once `COMMAND_SWEEP_WATCHDOG_MS` has passed since the last real attempt even while the channel claims to be live. `processCommands()` stamps `lastSweepAt` on every real attempt, however triggered (the realtime push or the tick's own fallback), so commands actually flowing over the push channel keep resetting the watchdog and it only ever fires during a genuine silence. Set equal to `COMMAND_DEADLINE_MS` (2 minutes), not the 5 minutes first drafted: close to the console's own 90s give-up, so an operator's retry click is likely to land after the watchdog has already cleared the backlog — the tradeoff being a smaller, not zero, cost margin against the 2026-09-20 concern (one extra call in two ticks now, not one in five).

**Checked.** Paired tests: a dropped channel always sweeps regardless of elapsed time, *and* a live channel skips the sweep right after one just ran; a live channel that's gone quiet past the watchdog sweeps anyway (the exact incident shape) at and past the boundary. Desktop suite (230) and lint clean.

**Not covered.** No real zombied-socket reproduction — the fix is built from the DB evidence (two stuck rows, a fresh heartbeat) and the code path, not a captured live failure. Two minutes bounds recovery but a calibration click still fails its own 90s console-side wait during that window; the operator's retry, not this fix, is what succeeds once the watchdog has swept.

## ADR-123 — GPU capacity retry, runner concurrency, and a serialized upload queue

**Date:** 2026-09-22 · **Status:** built and tested locally (Python 223, desktop 236, lint clean); **none of the three run against real RunPod capacity, real concurrent jobs, or a real multi-camera venue**

**What happened.** Two separate complaints, raised together: (1) a reel job that can't get a pod on any of `FALLBACK_GPU_TYPES` just fails immediately with RunPod's raw API error text as the message — real transient capacity gaps (confirmed recoverable within minutes, runpod_pod.py's own 2026-08-26 history) looked identical to a real bug; (2) `job_runner.py`'s main loop is fully serial — it blocks on one job's entire pod lifecycle (minutes to `JOB_DEADLINE_SEC`'s 3 hours) before claiming the next, even though nothing about a reel job needs the runner itself busy for that whole time (ADR-093: no video, no ffmpeg here, just HTTP polling). Operator clarification narrowed scope on a third, related point: concurrent uploads from one venue's desktop machine were tested and found to slow each other down (shared, often-thin uplink — ADR-092's bimodal ~3.5 vs ~30 Mbps), so that side should stay sequential even while the RunPod side goes concurrent, since a pod's own network is RunPod's, not the venue's.

**Why sequenced this way, not built independently.** Parallelizing the runner without first fixing GPU-exhaustion behavior would make concurrent jobs contend harder for the same fallback GPU pool and produce *more* immediate hard failures, not better throughput — the capacity-retry fix had to land first or alongside.

**Fix — GPU capacity.** `_create_pod_with_capacity_retry()` (`cloud_pipeline/job_runner.py`) retries `create_selfdriving_pod()` up to `len(GPU_CAPACITY_RETRY_DELAYS_SEC) + 1` times (~1, 3, 5 min backoff) when every fallback type is unavailable, patching the job with a real "waiting for GPU capacity (attempt N/M)..." message between tries — never past the job's own deadline, and checking for an operator cancel (in `POD_POLL_SEC` slices) during each wait, since a ~9-minute wait is long enough that a Stop click shouldn't sit ignored until a pod exists to see it. Exhausting every attempt raises a clear, operator-facing message ("RunPod has no free instances... this is not a bug") instead of RunPod's raw text.

**Fix — runner concurrency.** `main()`'s loop now submits claimed jobs to a `ThreadPoolExecutor` (`MAX_CONCURRENT_JOBS = 4`) instead of blocking on `run_one()` directly, checking `has_capacity(len(in_flight))` before each claim. The console's `claim_next_job` already used `FOR UPDATE SKIP LOCKED` specifically so concurrent claims can't collide (app/api/runner/jobs/claim/route.ts) — this runner was the only side still serial. The cap is not RunPod's account limit (checked live via GraphQL `myself.spendLimit`: $80/hr, nowhere near reachable at this scale) — it exists to keep simultaneously-billing pods and open polling loops predictable while this is new, and is a one-line change to raise.

**Fix — desktop upload queue.** `withUploadSlot()` (`desktop/electron/pipeline.js`) is a FIFO queue around the actual byte-transfer only: `uploadSegments()` now runs behind a promise chain shared across all recordings on the machine, so two cameras' uploads never overlap on the wire, while job creation and the post-upload wait for the runner are unaffected — a second camera's job still exists and starts showing real status as soon as its turn comes up.

**Checked.** GPU capacity: paired tests for retry-then-recover vs. exhaust-with-clear-message, a deadline that cuts a wait short without exceeding it, a cancel mid-wait ending the job cancelled not errored, and (paired) the ordinary first-try case showing no waiting message at all. Concurrency: `has_capacity()` at/below/above the cap (pure, directly tested — `main()`'s own loop has no dedicated test, same precedent as `idle_sleep_sec` vs. `main()` itself). Upload queue: `withUploadSlot()` tested directly and unmocked — strict FIFO order, active-window non-overlap across five queued uploads, `onWaiting` firing only for a call that actually waits, and (paired, and the one real bug caught by writing these) a failed upload not wedging the ones behind it, fixed by removing a stray `.finally()` that created its own unhandled-rejection-prone promise nobody consumed.

**Not covered.** No real RunPod capacity exhaustion was reproduced — the retry logic is verified against a mocked `RuntimeError`, not a live "no instances available" response. No real multi-job concurrent run against RunPod (billing implications of 2+ simultaneous pods are understood, not observed). The desktop upload queue was not tested against a real multi-camera venue upload, and the "waiting for another upload to finish..." status message has not been seen in the actual UI.

## ADR-124 — A venue can put its own logo on its reel videos

**Date:** 2026-09-23 · **Status:** built and tested locally (Python 229, console 174, `tsc --noEmit` clean); shipped 2026-09-23 (column applied by the operator in the SQL editor, console and pipeline pushed, runner already on the new code); **no real job has rendered a logo yet**

**What.** A "Show logo on reel videos" switch in the console's Settings (off by default, new column `brands.logo_on_reels`). When it's on, the venue's uploaded logo is burnt into the lower-right corner of every clip a job cuts: the full reel, the burst reel, and each top-rally clip. The reels are `-c copy` joins of those clips, so they carry the logo too.

**Shape.** The console decides and the pod just follows. The claim route reads the brand's switch and logo when the runner claims the job, and returns `logo_url` (a public CDN URL) or null (`lib/reelLogo.ts`). `job_runner.py` passes it to the pod as `LOGO_URL`, and `pod_driver.py` downloads it and hands the path to `src/render.py`. The logo goes on during the clip encode that was already happening, so there's no second render pass. Because the pod fetches the logo over the public CDN, its scoped R2 credentials (PIC-138) need no new permission.

**Choices.**
- *Read at claim time, not at job creation:* a job queued before the switch flipped follows the switch as it is now.
- *A failed logo download renders without the logo instead of failing the job:* a missing corner badge is cheaper than a lost reel and a billed GPU run. The pod log says so.
- *SVG is refused in the console, not passed through:* the pod's ffmpeg decodes raster images only, and an SVG would otherwise surface only as a silent "rendered without it". Settings disables the switch and says why.
- *Size is proportional, not fixed:* 8% of frame width, inset 1/60 of the width, corner radius 12% of logo width, chosen by eye on a real PGC clip. A 1px edge is trimmed first, because uploads often carry a stray border line.

**Order to ship.** (1) Apply `20260923000000_brand_logo_on_reels.sql` to production. (2) Push the console (Netlify auto-deploys). (3) Push pic-vision; the runner restarts on the `cloud_pipeline/` change. Steps 2 and 3 are each safe without the other: an old runner ignores `logo_url`, and a job with no `logo_url` renders without a logo.

**Checked.** A real-ffmpeg test (`tests/test_render.py`): the clip keeps its padded length (the `-t` placement is easy to get wrong with a second input), the logo pixels are white in the lower-right corner, the opposite corner is untouched, and the logo's outer corner pixel is rounded away. Paired tests show the command is unchanged without a logo. Runner tests cover logo present, null, and missing (an older console). Console tests cover switch on/off, no upload, SVG, and a missing brand.

**Not covered.** No production job has rendered with a logo. The pod's BtbN ffmpeg build is assumed, not verified, to include the `geq` filter the rounded corners use (it's a standard GPL-build filter; the first real job confirms it).

## ADR-125 — Move the job runner off the workstation: one Cloudflare Workflow per reel job, calibration fit ported into the console

**Date:** 2026-09-23 · **Status:** decided, nothing built. Implements PIC-123 (which ADR-093 set up); supersedes the "runner is a single point of failure" half of PIC-109.

**Why now.** `cloud_pipeline/job_runner.py` on the operator's workstation is the last part of the pipeline that is not in the cloud. If that machine sleeps, restarts or goes offline, no reel gets made, and the uptime check (ADR-106) can only report it afterwards, not prevent it. ADR-093 made the GPU pod self-driving and ADR-123 made the runner concurrent, so what remains in the runner is supervision, not work: it never touches a video byte.

**What the runner does today, and where each duty goes.**

| Duty | Today | After |
|---|---|---|
| Claim work | `main()` polls `POST /api/runner/jobs/claim` | `scheduler-worker`'s existing every-minute cron claims, and starts one Workflow instance per job, **instance id = job id** (a job can't be started twice) |
| Package pod code | `_upload_pod_deps()` tars `POD_DEPS_FILES` **from the workstation's disk**, every job | A GitHub Action on push to `main` builds the same tarball and stores it in R2 under the commit SHA; the console hands out a presigned link. Jobs only ever run committed code. |
| Scoped R2 credentials | `fetch_pod_credentials()` → console | Unchanged endpoint, called from the Workflow |
| Create pod, GPU-capacity retry, stuck-container retry on the backup image, first-check-in timeout, operator cancel, 3h deadline, "pod vanished without reporting" | `run_reel_job` / `_run_pod_attempt` / `_create_pod_with_capacity_retry` | Ported step for step into the Workflow. Waits are `step.sleep`, so they are durable and free |
| Delete segments after `done` | `_cleanup()` using the account R2 keys | The console, on the transition to `done` (it already holds the keys; the Workflow then needs none) |
| Calibration fit | `run_calibration_job()`, Python + OpenCV | **Ported to TypeScript inside the console**; the Calibrate request computes it directly, with no job queue |
| Concurrency cap | `MAX_CONCURRENT_JOBS = 4` thread pool | Server-side: the claim route returns nothing while N jobs are `running`. This is a first version of PIC-80, enforced where a second runner can't bypass it |

**Unchanged:** `pod_driver.py`, the console's runner API contract, the desktop app, the venue's experience, and the pod's own environment. The pod still gets the shared `RUNNER_TOKEN` and the full `RUNPOD_API_KEY` for self-termination; that is PIC-138's remaining part, left as is. The Workflow becoming the durable outside watchdog is the prerequisite for removing that key later.

**Why a Workflow, not a Container or a Worker loop** (checked against Cloudflare's docs, 2026-09-23): a reel job is minutes of waiting per second of work. A Workflow persists after every step, resumes after a platform restart instead of losing the job, and costs no CPU while sleeping. Waiting instances don't count toward concurrency limits. Containers would have to hold the job in memory and are the wrong shape for mostly-waiting work (PIC-123's original reasoning).

**Constraint that shapes the port:** the Workers **Free** plan allows **1,024 steps per Workflow instance** (Paid: 10,000). Today's loop checks the pod every 15s, which is up to 720 checks over the 3h deadline. The Workflow checks every **30–60s** and folds each check (pod exists? job updated? cancel requested?) into one step. That is safely under the Free limit and loses nothing: the pod terminates itself when done; the poll only notices a crashed one a little later. The Paid plan ($5/mo) removes this concern if finer polling is ever wanted.

**Calibration: port, verified by parity, not by eye.** The fit is `calibrate.py`'s `solve_assignment` (convex hull, then `findHomography` over every ordering of candidate corners) and `compute_calibration` (`findHomography` with RANSAC, `perspectiveTransform`, RMSE). Porting it is about 150 lines of linear algebra. The risk is a silent numeric difference that makes every future camera slightly miscalibrated. So the switch is gated on replaying **all 15 past calibration jobs** (their stored points) through both implementations and requiring the homography, per-point errors and chosen corner assignment to match within a stated tolerance. RANSAC's random sampling is the one place exact equality can't be assumed; with 12 hand-clicked points and no gross outliers it should converge to the same inliers, and the parity run is what confirms that rather than this sentence.

**Order of work** (each step safe on its own; nothing is switched until step 5):
1. This ADR and PIC-123 update.
2. GitHub Action that builds and stores the pod-code tarball. The current runner ignores it.
3. Console: presigned tarball link, segment deletion on `done`, server-side concurrency cap. All backward compatible with the Python runner.
4. The Workflow in `scheduler-worker` (or a sibling Worker), with tests ported from `tests/test_job_runner.py`'s retry/stuck/cancel/deadline cases. Deployed with claiming **off**.
5. Cutover on one real job: stop `pic-vision-runner`, turn claiming on, and confirm the reels, progress messages, segment cleanup and **no pod left running**. Rollback is `systemctl start pic-vision-runner`; both can serve the same queue safely (`FOR UPDATE SKIP LOCKED`).
6. Calibration port plus the parity run, then retire the workstation runner.

**Not decided here:** whether to move to Workers Paid, and alerting for a Workflow that errors (a failed instance is visible in the dashboard, but nothing pushes it yet; the existing uptime check still catches the consequence, a job stuck `running` or `queued`).

**Update (2026-09-23): step 3's footage and cap pieces, as decided with the operator.**
- *Footage is a per-venue retention choice, not a hard-coded delete.* Today R2 space is limited, so a finished job's recording is deleted. The operator wants to keep footage for model fine-tuning later, and reusing recordings for training is a consent question separate from filming and delivering reels (PIC-60/61/62). So `brands.retain_footage_for_training` (off by default) records a venue's agreement. The console deletes a `done` job's segments unless it's on (`lib/footageRetention.ts`; an unreadable choice keeps, since a delete can't be undone). A kept venue is also dropped from the ADR-112 14-day expiry on the next `sync:lifecycle`; otherwise R2 would delete the kept footage anyway. `job_runner.py` no longer deletes segments at all.
- *The concurrency cap stays at today's 4*, now enforced by `claim_next_job(p_runner, p_max_running_reels)` under an advisory lock, so every runner goes through it. Calibrations are never held back. A job only holds a slot while it has reported in the last 15 minutes. Checked in PGlite (Postgres 18.3, in-process) across six cases before production. It is a limit on simultaneous GPUs, not a spend budget; PIC-80 remains the budget question.

**Update (2026-09-23): step 4 built, not deployed.** `pic-vision-cloud-console/orchestrator-worker/` is a Worker named `pic-vision-orchestrator`. Its every-minute cron claims **reel jobs only** and starts one `ReelJobWorkflow` per job. It does nothing unless `CLAIMING_ENABLED = "true"`. All the decision logic lives in `src/reelJob.ts`, a step-for-step port of `run_reel_job`/`_run_pod_attempt` with the Workflow step, clock, console and RunPod injected. 30 tests port `tests/test_job_runner.py`'s cases and add Workflow-specific ones:
- unique step names;
- a replay after eviction rents no second pod;
- a full 3h job stays well under the Free plan's 1,024 steps;
- no secret is ever a (persisted) step result;
- parity checks that read `runpod_pod.py`/`job_runner.py` directly, so the pod start command, image and GPU lists, and pod environment keys can't drift from the Python.

Two deliberate mutations were each caught by the test written for them. One behaviour change from the Python: RunPod answering anything but 200/404 is "unknown", not "pod gone". The old reading would error the job and stop watching a still-billing pod.

Supporting changes, both backward compatible and live:
- `claim_next_job` gained `p_kinds text[] default null`, replacing the two-argument overload (tested in PGlite, including that the deployed console's two-argument call still resolves).
- The claim route accepts an optional `kinds`. `job_runner.py` sends `RUNNER_KINDS` if set, so at cutover the workstation can keep calibrations only.

Remaining for cutover (step 5): set the Worker's `RUNNER_TOKEN`/`RUNPOD_API_KEY` secrets and deploy; set `RUNNER_KINDS=calibration` on the workstation and restart it; flip `CLAIMING_ENABLED`; run one real job.

**Update (2026-09-23): step 6 done before step 5, at the operator's call. Calibration no longer touches the workstation.** A venue's calibration needs only its own desktop app (for the snapshot) and the console (for the math). The fit was ported to `pic-vision-cloud-console/lib/calibrationFit.ts` and runs inside the `apply_calibration` request. The answer comes back on the click, the camera is updated, and the calibration job row is written already `done` so history and the Cameras page are unchanged. `CALIBRATION_FIT=runner` restores the old path.

The gate was parity, not inspection. All 15 real calibrations on record were re-run through today's `calibrate.py`, which reproduces all 15 stored results exactly. The TypeScript port must match that: same landmark assignment, same worst point, and court positions within 1e-3 ft. Measured worst case: **0.008 mm**; rmse within 2e-6 ft; ~40 ms per fit. OpenCV's RANSAC random sampling was replaced by an exhaustive search over all 495 four-point fits, deterministic and never worse. Deleting the refinement step fails the gate.

Consequence for step 5: no calibration jobs will reach a runner any more, so the workstation needs no `RUNNER_KINDS=calibration`. At cutover it can simply stop. The kinds filter stays as a harmless safeguard.

**Update (2026-09-23): cutover done and accepted.** The workstation runner is stopped and disabled (`systemctl disable --now` on both units). `pic-vision-orchestrator` has `CLAIMING_ENABLED = "true"`.

UAT on real venue actions:
- **Calibration:** Court 6 was fitted by the console (`runner_id = console`), 0.299 ft. Re-running the same clicks, entered in a new order, through `calibrate.py` gave rmse within 8.5e-7 ft and the same worst point.
- **Reel job 486b6ac5 (Court 6):**
  1. Upload from the venue app.
  2. Claimed by `cloudflare-orchestrator`.
  3. Pod created, which bootstrapped from the CI-built tarball.
  4. Setup → download (scoped credentials) → convert → inference → cut → upload.
  5. `done` with 12 reels recorded, PGC logo burnt in, share page 200.
  6. Venue segment deleted by the console after `done`.
  7. Pod self-terminated, nothing left on RunPod.

  Claim to done took 14 minutes, 9 of them inference.
- **13 automated production checks** passed: endpoint auth, pod-code checksum and currency, health, share page, CDN, the GitHub uptime check, and orchestrator ticks.

**Rollback** is unchanged: set `CLAIMING_ENABLED = "false"` and redeploy; `sudo systemctl enable --now pic-vision-runner.path pic-vision-runner.service`.

## ADR-126 — Security check findings: schedule dispatch was public; venue owners could write any venue column

**Date:** 2026-09-23 · **Status:** both fixed and verified in production

**1. Anyone could start or stop venue recordings.** `dispatch_due_schedule_bookings(at_time)` is SECURITY DEFINER and was executable by `anon`. That meant anyone holding the public key that ships in the browser. It trusts the caller's `at_time`: a time inside a future booking started that camera recording immediately, hours early (filming people who hadn't booked), and a later time stopped running sessions. Found by the Supabase security advisor. Fix: EXECUTE is `service_role` only (`20260923040000_schedule_dispatch_server_only.sql`); the only caller, `/api/schedule/dispatch`, already used the service role. Verified: an anon call gets "permission denied".

**2. Venue owners could write any column of their own `brands` row from the browser.** RLS scoped the row, but the column privileges were table-wide. Two columns mattered:
- `retain_footage_for_training`: an operator-recorded consent that a venue could set on itself.
- `logo_key`: the logo routes delete whatever it names. An owner could point it at another venue's logo or reel, then "remove logo" would delete that file (cross-venue deletion).

Fix: the logo routes write logo columns with the service role and delete only a key `isBrandLogoKey()` confirms is the venue's own (both key shapes in use, tested). Owners may insert only `owner_user_id, name, timezone` and update only `name, timezone, logo_on_reels` (`20260923040100_brands_owner_writable_columns.sql`, applied after the route change deployed). Verified by acting as PGC's signed-in owner in a rolled-back transaction: consent flag, `logo_key` and owner writes denied; Settings' own writes allowed.

**Found alongside, fixed the same evening:** `scheduler-worker`'s only secret is stored under a name that looks like the token value, so it sends no `SCHEDULE_DISPATCH_TOKEN`. `/api/schedule/dispatch` has returned 401 on every tick since the Worker was set up, so **scheduled recordings have never started automatically** (1 booking on record, never commanded). The value is also visible, since secret names aren't hidden. Fixed: a new random token was set as a secret in Netlify's production context and as `SCHEDULE_DISPATCH_TOKEN` on the Worker (never printed); the console was redeployed to load it; the misnamed secret was deleted. Verified by tailing the Worker: 12 of 13 ticks clean afterwards. The one exception was an HTTP 525 (Cloudflare couldn't complete TLS to the console's origin), transient and the same family as the runner's 04:01 certificate mismatch. Worth watching if it recurs, since the orchestrator uses the same path. The orchestrator's ticks were clean over the same window. The first attempt failed at the Netlify step (a secret value needs `--context`) while the script reported success. It was caught from the command output, not the script's last line, and redone with each step checked.

**Still open from the same check (lower):** pods run the downloaded code package without verifying it (a design choice pending); leaked-password protection is off in Supabase Auth; public `workers.dev` URLs on both Workers; GitHub actions pinned by tag; a non-constant-time token compare in the schedule route.

## ADR-127 — Auto-split: send a recording in parts while it records (weekend stand-in for ADR-066)

**Date:** 2026-09-23 · **Status:** built and unit-tested in the desktop app; **not yet run against a live camera** (Friday rehearsal); not released

**Why.** The weekend venue test is a full 1–2 hour session with reels handed over **in person** at the end, to collect feedback. Sending the whole session at the end means about an hour of processing (measured pod inference ~75 fps, so a 2 h session is ~48 min of detection plus conversion) plus the upload, so players would be gone. ADR-066's rolling pipeline (one combined session reel ~10–15 min after the end) is several days of pipeline, console and orchestrator work, too risky before a live test.

**Decision: regroup what the desktop already records.** `capture.js` has always written 10-minute segments and kept recording across them. `desktop/electron/autoSplit.js` groups *finished* segments into parts (`<recording>/parts/part-NN/`, hard links, no copy) and sends each through the existing `runCloudJob`, unchanged, as an ordinary job. No cloud, pipeline or orchestrator change.
- A 30-second timer sends a part every N minutes (setting: off/10/20/30/60, **off by default**, so other venue machines keep today's behaviour).
- **Send what's recorded so far** sends every finished, unsent segment now.
- When recording stops (scheduled or manual), the remainder goes as the final part, replacing the whole-recording auto-send while auto-split is on.

**Correctness points found while building:**
- **Each part needs its own session id.** The console cancels an older still-uploading job of the same camera+session as a resend (`d0503ae`), so shared ids would have part 2 cancel part 1's upload. `partSessionId()` includes the recording and part; the manual Send/Retry button uses the same id for part folders.
- A segment is "finished" only when ffmpeg has moved on to a newer one **and** it hasn't been written in 15 s, and a segment can belong to only one part (passes are serialized).
- A part whose send never reached the console (no `job.json`) is resent on the next tick. Parts in flight are excluded, so it's never sent twice.

**Trade-offs accepted for the test:** reels come per part rather than one session reel; a rally crossing a part boundary can be cut (ADR-066 already accepted ~1.3/hour); ~1–2 min GPU start-up per part (pennies).

**Checked:** 7 new tests on real files in a temp directory (a 2-hour recording in 20-minute parts sends every segment exactly once and in order, with the last on stop; hard links, not copies; send-now leaves the segment being written; the resend rule and its in-flight guard; distinct session ids). Full desktop suite 243/243, lint clean, renderer builds. **Not checked:** a live camera recording through the whole flow, and upload timing at the venue. That's the Friday rehearsal.

## ADR-128 — One playing session, one share link: the console issues a recording session; parts merge on the share page

**Date:** 2026-09-23 · **Status:** live (database, console, orchestrator, share page); desktop side built and tested, **needs the next desktop release**; not yet run on a live camera

**Why.** ADR-127 sends a recording as several separate jobs. Each part needs its own session id (the console cancels an older upload with the same one), so nothing tied a session's parts together, and each part got its own share link. Players need one link per game.

**Decision: the console issues the session and the desktop echoes it.** Other options were deriving the session from camera+time or from the court. They were rejected: those links are guesses a clock skew or a camera swap breaks, and a record created at start doesn't depend on either.
- New table `recording_sessions` (agent, camera, optional booking, its own `share_id`). One is created per **scheduled booking** (the dispatch timer) and per **manual Start** (`/api/commands`, server-set, so a client can't choose it). Its id rides in the start command's params.
- The desktop saves it as `session.json` in the recording folder. Every upload of that recording, whole or a part, sends `recording_session_id`, plus `part_index` and `part_offset_sec` for a part. The console refuses a session belonging to another desktop or another camera (400).
- On claim, the job carries the session's `share_id`. The orchestrator (and the old workstation runner) pass it to the pod as `SHARE_ID`. On done, the console files the reels under the session's share id **whatever the pod reported**, tagged with the part.
- **The share page looks the same as before** (operator: "for users, they still only need to see the same thing, so there shouldnt be any tabs"). With more than one part, it shows one carousel with each part's best rally interleaved (part 1's #1, part 2's #1, …, then each #2), capped at 10 rallies and renumbered 1–10, then the **newest** part's quick hits and full reel. With one part, the output is unchanged. The cap keeps the page's per-slide prefetch at today's ~12 slides.
- Old desktops send no session and behave exactly as before.

**Trade-offs accepted:** quick hits and full reel cover only the newest part (ADR-066's combined reel is still the real fix); ranking interleaves by part instead of re-ranking across parts, since scores from different parts aren't calibrated against each other.

**Checked:** migration applied (anon can't call dispatch; the share RPC still serves old links, 12 reels). Console 196 unit tests. Orchestrator 31 unit + 9 component (pod gets the session's share id). Job runner 56. Desktop 245. Share-page merge 4 tests, plus a local render against real production data: 3 parts, no tabs, Rally 1–10 + Quick hits + Full reel; an old link unchanged. **Live against production after deploy:** S1 an upload attaches to its session with part number and offset; S2 another desktop's session, another camera's, a random id or a malformed id → refused; S3 an upload with no session still works; S4 a finished part lands on the session's share link, and the RPC returns it. 13/13 with the older live tests. **Not checked:** a real recording with a live camera through the whole flow (Friday rehearsal, after a desktop release).

## ADR-129 — A stretch with no rallies finishes "done, no rallies", not as a failed job

**Date:** 2026-09-24 · **Status:** built and tested; pod code ships on push (CI tarball); desktop message needs the next release

**Why.** The auto-split rehearsal (EXPERIMENTS.md 2026-09-23) failed part 2: ten minutes with (almost) no play gave zero rally candidates, and ranking crashed on the empty list. With a session sent in 10–20 minute parts (ADR-127), a warm-up, break or changeover is a routine part, not an edge case. A failed job would show as an error at the venue and on the console.

**Decision.**
- The pod checks for candidates before cutting. With none, it reports the job **done** with message "no rallies found", no reels and `stats.n_candidates = 0`. The console already accepts a finished job with no reels, and the session's other parts carry the share page.
- `rank_segments([])` returns `[]`. `spike_threshold` with fewer than 2 speeds returns infinity (nothing is a spike) instead of raising. That covers a covered camera or an empty court, which would otherwise crash earlier.
- Desktop log: "<camera>: no rallies found" instead of "reel ready" with no detail.

**Checked:** zero-candidate path reproduced on the real part-2 footage (old code raises, new returns `[]`); one-candidate path builds all three reels; 3 new tests (Python 234, desktop 246).

## ADR-130 — Keep a GPU machine for a playing session's next part; convert skip built but off

**Date:** 2026-09-24 · **Status:** keep-running **live** (console, orchestrator, pod code 56ae700); end-to-end rehearsal passed (EXPERIMENTS.md 2026-09-24: a waiting pod took part 3 with no rental, a second waiter stood down, the last idle pod shut itself down after 12 min, all 4 parts on one link, nothing left running). Convert skip **built, off** (`CONVERT_SKIP=1` to enable) pending a label-scored comparison.

**Why.** The auto-split rehearsals (EXPERIMENTS.md 2026-09-23) showed that each 10-minute part paid ~2–6 minutes to rent and boot a machine, plus ~1–2 minutes of setup, before any detection. The last part after Stop, the one players wait for, paid it too.

**Decision: a finished part's machine stays for the session's next part.**
- **The pod asks for the next part.** After a part of a playing session, `pod_driver.py` asks `POST /api/runner/sessions/:id/next-part` every 15 s, for up to 12 minutes (`WARM_IDLE_SEC`), and never within 40 minutes of the orchestrator's 3-hour deadline (`WARM_ACCEPT_UNTIL`).
- **The console decides, atomically, under the claim lock.** `warm_pod_next` either hands over the session's oldest queued part, registers the pod as the session's **one** waiter (a second pod is told to stop), or answers "nothing yet".
- **The waiter holds the session's parts.** While it keeps asking, `claim_next_job` skips that session's queued parts. A waiter that goes quiet for 45 s, because it's busy or gone, releases them back to the normal queue. A busy machine therefore never delays a part: a part that arrives while its machine is working still gets a fresh machine, as before.
- **A kept part gets exactly what a fresh pod gets.** It carries the same per-job settings and its own scoped, expiring storage pass. The claim and credential code moved to `lib/runnerJob.ts`, and a console test holds the console's key list equal to `pod_driver.py`'s `JOB_ENV_KEYS`.
- **When a pod disappears, its unfinished parts fail.** The Workflow that rented the pod keeps watching it until it's gone, as it already did. It then calls `POST /api/runner/pods/:id/gone`, so any later part the pod was running is failed with a plain reason instead of sitting `running`.
- **A failed part still ends the pod.** A fresh machine takes the next part.

**Checked.**
- Unit tests: pod 34, orchestrator 37 + 10 component (including a 2h50m kept pod within the 1,024-step Workflow limit, and a deadline kill that fails its running parts), console 199.
- The SQL, run in a local Postgres: 12 cases, including the orchestrator skipping a held part and a quiet waiter releasing it.
- Live against production (W1–W4): the waiter holds the part and a second pod is told to stop; the handover includes the settings, storage pass and session link; a gone pod fails its running part; unauthenticated or malformed calls are refused.

**Convert skip: built, and deliberately off.**
- **How it works.** When a recording is H.264, at most 1080p, starts at 0 and has every frame gap within 25–45 ms at an average of 30.00 fps, the pod repackages the file instead of re-encoding it: **0.4 s instead of 34 s** locally, and 25 s to 2m18s on the rented machines seen.
- **What went wrong.** On a real 10-minute desktop recording (Tournament 1), TrackNet was deterministic: two runs on the same file gave 3,152 of 3,152 identical detections. But the repackaged copy's detections differed from the converted copy's on ~40% of frames. The encode is lossy and adds one leading frame, a 1-frame offset that was verified and accounted for. The rally list went from 11 to 9, with 4 in common.
- **Why that matters.** Every tuned constant and accuracy number was measured on converted video, so this is a quality change, not just a speed change. It stays off until it's scored against hand labels (below).
- **Scored against hand labels** (EXPERIMENTS.md 2026-09-24, 3 clips, 37 labelled rallies, IoU ≥ 0.5): skip P 0.50 / R 0.24; encode P 0.45 / R 0.24. Identical recall, one fewer false rally with the skip. **No measurable accuracy cost.** Turning it on is the operator's call.

## ADR-131 — 30fps becomes a soft floor; the hard floor drops to 25

**Date:** 2026-09-26 · **Status:** built and tested, **not yet released** (desktop needs a version bump; console and pod code go live on push). Amends ADR-087.

**Context.** At the PGC venue on 2026-09-25, a camera that had recorded at 30fps from 18:00 read 28fps at 20:00, and the desktop refused that scheduled recording (`agent_commands`: "PGC - court 1 is set to 28 fps"). That hour produced nothing. Earlier the same day, court 1 (23fps) and court 2 (25fps) were blocked from calibration until their settings were fixed. ADR-087 set a single 29fps floor (30 with slack), justified by a measured result: **15fps halved recall** (EXPERIMENTS.md 2026-09-06). But **only 30 and 15 were ever scored.** A camera dipping to 28 was treated like one running at 15, and the whole session was lost to guard against a shortfall nobody has measured.

**Decision (operator).** There are now two floors, applied the same way at all three gates: desktop record/calibrate (`desktop/electron/cameras/frameRate.js`), the console's buttons (`cameras-client.tsx`), and the pod's input check (`src/video_quality.py`).
- **Soft floor, 29fps (30 with the same NTSC/measurement slack):** below it the camera records and calibrates normally. A warning goes to the desktop Log (`recording_low_fps` / `calibration_low_fps`), into the command's result (`frameRateWarning`), and into the console's camera panel. The pod records `below_target_fraction` and logs it. The warnings give no figure for rallies lost, because none was measured in this band.
- **Hard floor, 25fps (inclusive):** below it everything is refused, as before. 25 is the PAL default, so a camera left on it still records.

**Unverified.** Detection quality between 25 and 28fps is unmeasured. The pod converts every recording to 30fps CFR (`-vsync cfr -r 30`), so a 25fps source reaches TrackNet with about one duplicated frame in six. That was already the case for 29.x sources, but it has never been scored at 25. If reels from low-fps sessions look thin, score a 25fps re-encode of labelled footage the same way ADR-087's 15fps test was run.

## ADR-132 — A finishing pod also waits while the session has a part uploading

**Date:** 2026-09-28 · **Status:** **live**: migration `20260928000000_warm_pod_wait_for_upload.sql` applied to production 2026-09-28 (as `warm_pod_wait_for_upload`); the function definition and grants were verified after applying

**Why.** ADR-130 keeps one waiting machine per session: a pod that finishes while another is already waiting is told to stop. But the waiting pod may be about to take a part that is still uploading. Once it takes it, the session has no waiting machine, and the next part rents a fresh one. Field test 9/25, Court B 21:11 session (5 parts, 3 machines): pod A finished part 3 at 21:42:41 and was sent home because pod B was waiting. Part 4 was still uploading (created 21:41:35, picked up 21:43:40; the database doesn't record upload completion, so this is inferred from that gap). The last part then waited ~1.7 min for a fresh machine. This is the part players wait for.

**Decision.** In `warm_pod_next`, when another pod is the registered waiter, a finishing pod is told to **wait** instead of stop if the session has a reel part in `uploading` created in the last 20 minutes. It is not registered, so the first pod keeps holding the session's parts as before. Whichever pod asks first after the upload finishes takes the part. The other registers as the waiter on its next ask, or is told to stop once nothing is uploading. The pod's 12-minute idle limit still bounds any wait.

**Cost.** At most a second pod idles until the upload finishes, usually a minute or two, instead of shutting down. That saves the fresh machine's start-up (0.8–4.5 min in the field test) on the next part.

**Checked.** 20 checks against the real function in PGlite (Postgres in Node): the old function sends the second pod home in the 9/25 case and the new one keeps it. The full sequence ends with the last part going to a kept pod. The 25-minute-old abandoned upload, another session's upload and a cancelled upload don't hold a pod. A quiet waiter is still replaced after 45 s. **Not checked:** a live session end to end.

## ADR-133 — Rally clips get a fixed-scale 0–100 score; a session's top 10 is picked by it

**Date:** 2026-09-28 · **Status:** built and tested in all three repos; the database migration (`20260928010000_reels_score.sql`, applied as `reels_score`) is **live**. Pipeline, console and share page wait for the operator's push.

**Why.** A session arrives in 10-minute parts (ADR-127/128), each ranked by `rank_segments` (ADR-063), which scales each signal within the set it is given. Every part's best rally therefore scores ~1 however dull it was, and the share page could only interleave parts by rank (part 1's #1, part 2's #1, …). ADR-128 accepted that because scores from different parts weren't comparable.

**Decision.** Top-rally clips are ranked by a fixed-scale score (`src/select.py` `score_segments` / `rally_score`), reported with each clip and stored in `reels.score`:

`score = 35·(1 − e^(−length/12 s)) + 35·min(1, pace/2.0) + 30·n/(n + 12)`

Pace = peak net crossings/s in any 3 s; n = ball-speed readings above 1.80 court widths/s (pixel speed ÷ the calibrated net's pixel width). The share page (`lib/mergeParts.ts`) sorts every part's rally clips by score when all of them have one; older sessions keep the interleave. The full and burst reels still order by `rank_segments`.

**Evidence** (EXPERIMENTS.md 2026-09-28, three entries). Against the quality:1/quality:2 hand grades on four videos, it put 18 of 33 highlight-worthy rallies into top 10s, against 15 for `rank_segments`. That is within noise, not proven better. Across videos it ranks at least as well (0.66 vs 0.61 chance a highlight beats an ordinary rally). The shape was operator-proposed; its constants were measured on the test videos, then re-measured on 180 PGC rallies (pace cap 2.67 → 2.0; the hard-shot half-point 12 held exactly). On a real PGC part the scores ran from 46 to 72, and #2 was the same rally the live product ranked #2.

**Limit.** Scores compare fairly **within one camera** only. At PGC the hard-shot count varied ~2× by camera (court 1 median 7, Court 2 16), so net-width normalisation doesn't make speed camera-independent across angles. Don't rank across courts or venues until speed is measured in court units.

**Deploy order.** Migration first (done: it only adds a nullable column and a return field, and the old code ignores both), then the console (it writes `score`), and the pipeline (pushing `main` builds the pod tarball, `pod-deps.yml`) and share page in any order. Before the console is live, a pod's `score` is dropped; a clip without one just falls back to the interleave.

---

## ADR-134 — A machine's record belongs to one account; switching accounts gives it a new one there

**Date:** 2026-09-29 · **Status:** built and tested; production migration applied 2026-09-29 (unique index `agents_brand_device_id_key` verified); console deploy pending · **Amends:** ADR-094 (the "move" path)

**Context.** The connection design review (progress/09.29) found the takeover ADR-094 had filed and left open: `/api/agents/register` looked a `device_id` up across **every** account and re-homed the machine to whoever called — authenticated only as "some signed-in user", with sign-up open to anyone and the `device_id` printed on the desktop's "This machine" page. One request from any computer would move a venue's machine, its cameras, their calibrations and (since ownership derives from `agent_id`) its reels into a stranger's account, and knock the real machine offline with a rotated token.

A token-possession check was drafted first (move across accounts only if the request carries the machine's current token). The operator's question — *"can the server only find the machine under the signed-in account?"* — was simpler and closed it more completely: there is nothing to prove if another account's machine is never found at all.

**Decision.** The register route only ever looks inside the caller's own brand (`lib/agentDevice.ts`, `findOwnAgentByDevice`). `device_id` becomes unique **per brand** (`20260929000000_agents_device_id_per_brand.sql`), so a machine signed into a second account gets a separate `agents` row there. The first account's row — calibrations, reels, history — is never touched, and shows the machine offline.

**What this gives up, deliberately.** Calibrations no longer follow an account switch: they live on the old account's camera rows. Cameras do reappear by themselves (they live on the machine). Switching back finds the old row, calibrations intact. The operator judged this the right trade: account switching is common, physical moves between venues rare, and a setup calibration done under the wrong account is re-done in minutes. The practical rule: set a venue's machine up signed in as the venue.

**Desktop.** ADR-094's dialog still blocks until someone answers — which account records tonight is still a person's call — but "Move it to …" is now "Connect it to …", and says that calibrations stay behind and past reels stay with the account that made them.

**Verified.** Paired tests (console 212): another account cannot find a venue's machine by its id, *and* the owning account still finds its own; one machine with a row in each of two accounts resolves to the right row for each. A gate fails if any file under `app/` looks a machine up by `device_id` directly — it fails on the pre-fix route. Desktop 253 tests, lint and build clean. **Not verified:** the register route against the live database, and the dialog on a running app.

**Deploy order.** Migration first: the old route's global `maybeSingle()` lookup stays correct while every `device_id` is still globally unique, which it is until the new route creates a second row for one. Then the console. The desktop dialog is wording only and can ship in any later release.

---

## ADR-135 — A booked recording ends on the machine's own clock, and survives a restart or a crash

**Date:** 2026-09-29 · **Status:** built and tested; console migration applied 2026-09-29 (function verified in place, one manual run clean, `service_role`-only execute unchanged); desktop release and console deploy pending

**Context.** From the 09.29 connection review. A booking's recording ended only when the console's stop command reached the machine; the start never said when the booking ended. Four failures followed, the first two checked for real rather than read from code:

- **An app crash left the recording running with nothing able to stop it.** Measured: ffmpeg launched exactly as `capture.js` launches it (synthetic test pattern, no camera) was still writing a minute after its parent was force-killed, owned by PID 1. The relaunched app didn't know it existed. Measured on Linux; macOS orphan semantics are the same but it was not run on a Mac.
- **An app restart mid-booking lost the rest of the booking, and never sent what was recorded** — quitting stops recordings cleanly, nothing restarted them, and the booking's stop then found nothing recording, so nothing was sent. Confirmed from the code: the only recovery after a relaunch is an upload that had already started.
- **Internet down at the end:** the recording ran on until the stop arrived, so the next group's play landed under this group's share link and the next booking started late.
- **Machine off for a whole booking:** its start and stop ran back to back on return and sent seconds of video to a GPU.

**Decision.**
- **Console** (`20260929010000_booking_start_carries_end.sql`): the start carries `ends_at`. When a booking ends and its start is still `pending`, the start (and the plain stop dispatched with it, now tagged `for_booking_id`) is closed as expired and no stop is queued.
- **Desktop** (`bookingRecordings.js`, `cloud.js`, `capture.js`): the machine notes each booking's end time on disk. `bookingEndTick` (every 5s) stops it at that time and is the **only** sender of a tracked booking — the console's stop just marks the note. The note stays until the recording has reached the console (a job exists), with a retry every minute: an on-time stop is precisely what happens when the internet is down, and a send then fails. A start arriving after its booking ended is refused with a reason. At launch, `recoverRecordingsAfterRestart` stops any recording a crash left behind (SIGINT, checked against the process's command line so a reused process number is never touched), resumes a booking still on into the same folder, and sends one that ended while the app was down.
- `stopRecording` gives `stopped: true` to only its first caller, so two stops at once cannot both send.
- Stops **at** the booking's end, not after: the next booking often starts on the same minute.

**Found while building, and fixed before it shipped:** the first version sent once at the stop and forgot the booking. With the internet down that send fails, a half-made upload folder is left behind, and a later "already sent?" check would have mistaken it for sent — trading a late stop that sent fine for an on-time stop that never sent. Hence keep-until-reached-console.

**Verified.**
- *Desktop suite:* 266 tests. New paired tests: two simultaneous stops yield exactly one winner *and* a single stop still wins; a crash leftover is stopped cleanly *and* an unrelated process reusing its number is left alone. These run against real ffmpeg, with a local port that accepts and never answers standing in for the camera. Both halves were confirmed to fail against deliberately broken code.
- *End to end, real `cloud.js`/`capture.js` against a stand-in console, all 18 checks passing:*
  - internet down at the end: stops on time, holds the send, no retry storm, sends once when back, and the late console stop is a no-op;
  - a late start is refused, and a hand start still records;
  - a restart across two separate processes resumes into the same folder and is sent once;
  - a console stop and the timer at the same moment send once.
- *Crash, end to end:* one run force-killed mid-recording; the next launch found and stopped its ffmpeg.
- *Migration:* run against real Postgres (PGlite 0.5.8 / PG 18) on tables built from production's columns, 12 checks including the paired "a booking that is recording still gets its stop".
- **Not verified:** on a real Mac, against a real camera, or on the live database.

**Limits.** An upload that fails *after* the console created its job is not retried here (a pre-existing gap, shown in the recording's row). A hand-started recording has no end time and behaves as before, apart from crash cleanup. Stopping a booking early by hand now sends it at once — before, a hand-stopped booking was never sent at all, because the booking's own stop later found nothing recording.

**Deploy order.** Either side can go first. An old desktop ignores `ends_at`; a new desktop against the old console simply has no end time to act on, and behaves as before.

---

## ADR-136 — A command already carried out is answered, not run again; and Start pressed twice succeeds

**Date:** 2026-09-29 · **Status:** built and tested; ships with the next desktop release and console push

**Context.** From the 09.29 connection review: a command stays `pending` until its result is reported, and nothing marks it as picked up, so a lost report means it runs again. Production was checked before building anything (every `agent_commands` row, read-only). **No command in ~200 has visibly run twice.** A start run twice fails "Already recording" on its own row, and all three such failures have other causes:
- **09-26 06:00, two cameras:** the hand-start-then-booking case, already fixed that day.
- **09-21 06:12:** a *second* Start command 10s after the first — a double click, i.e. the same request sent twice, which the console showed as a failure while the camera was recording.

A console-side "claim" (hand each command out once) was judged too big for that evidence. Two desktop-side changes cover both shapes instead.

**Decision.**
1. **Start is forgiving about the same request** (`autoSplit.js`'s `startMatchesCurrent`). A start that finds the camera already recording what it asks for — a hand start over a hand recording, or a start of the booking that is recording — succeeds with `alreadyRecording: true`. A booking start over a *different* recording still fails: adopting someone else's footage as the booking's is the 09-26 hazard, and the console's plain stop clears the camera ahead of every booking start anyway.
2. **The machine remembers what it has done** (`commandMemory.js`, on disk, newest 50). The result is written down after the work and before the report. A command handed over again is answered from memory, not run. This covers the costly case — `send_to_cloud` sending a clip twice, meaning a second GPU job and duplicate reels — as well as repeat snapshots, and holds across a restart.
3. **Console:** a hand Start during a booking now carries the booking's `ends_at`, like the dispatcher's start. Without it, ADR-135's on-the-machine stop never applied to a booking restarted by hand — a gap in ADR-135 found while reading this route.

**Verified.**
- *Desktop suite:* 271 tests, including paired tests: the same request succeeds *and* a different booking still fails; a remembered command *and* a new one still runs.
- *End to end against the stand-in console:*
  - Start twice gives one recording and a success;
  - a booking start over a hand recording still fails;
  - a lost report is re-answered with the original result, and no second recording;
  - lost report plus restart, across two processes: answered from memory, nothing restarted.
- *Mutation check:* switching the memory off makes the lost-report check fail — without it, the forgiving start would have masked the re-run.
- *ADR-135's four scenarios* re-run clean on this code.
- *Console:* `tsc` and 212 tests pass.
- **Not verified** on a real Mac or camera.

---

## ADR-137 — A machine the console refuses three times running is "removed", not "connection lost"

**Date:** 2026-09-29 · **Status:** built and tested; ships with the next desktop release and console push

**Context.** From the 09.29 connection review. After the console removes a machine, every heartbeat is refused (401), and the machine kept knocking every minute forever while its page said "Connection lost" — the same words as a Wi-Fi drop, for a problem that only a person can fix, and one that never goes away on its own.

One thing had to change first. The shared token check (`lib/agentAuth.ts`) returned null — and so 401 — when its own **database lookup failed**, not only for an unknown or removed token. Acting on a single 401 would have let a database hiccup disconnect every venue.

**Decision.**
- **Console:** a failed lookup throws, so the route answers 500. A 401 now means only unknown or removed. No route calls the check inside a `try` that could turn the error back into a 401 (checked), and the workers don't use it.
- **Desktop:** three 401s in a row, about two minutes, mean removed. Any success or other answer resets the count. It's three rather than one because a venue may meet the older console before this push. Once removed, the heartbeat stops (camera changes and renames don't restart it) and the Log says so once. The page reads "Removed from <venue>", says that recordings on the machine are kept, and offers **Reconnect this machine**, which re-registers and clears the state.
- **It never reconnects by itself.** The venue may have removed the machine on purpose, and a launch quietly undoing that is ADR-094's "Disconnect undid itself" again. A relaunch finds out afresh after three refusals.

**Verified.**
- *Desktop suite:* 278 tests, including paired ones, some against a real local server:
  - removed wording *and* ordinary failures unchanged, with no button;
  - the button renders *and* not for a plain failure, disabled while reconnecting;
  - three refusals mean removed *and* refusals broken up by a 500 or a success never do;
  - Reconnect clears it.
- *Mutation check:* removing the count reset makes the "broken up" test fail.
- *Console:* 214 tests, including a paired pair — a failed lookup throws *and* a working lookup that finds nothing is still null. `tsc` clean.
- **Not verified** on a running app against a really removed machine.

---

## ADR-138 — A camera's address can be changed in place, so a new IP no longer costs its calibration

**Date:** 2026-09-29 · **Status:** built and tested; ships with the next desktop release

**Context.** From the 09.29 connection review: removing and re-adding a camera loses its calibration. The re-added camera gets a new id, the console's heartbeat sync deletes the old row, and the calibration lives on that row (ADR-084). Production, checked read-only: **6 of the 15 cameras ever calibrated were later deleted.** At least one was a real loss — "PGC - court 1" at the field test was calibrated on 09-25, re-added as "PGC - Court A", and calibrated again the same day. "Tournament" on the Office machine looks like one camera re-added as two streams (ADR-120). No other table references camera rows, so nothing else went with them.

**Why people re-add:** the desktop let you rename a camera and re-enter its password, both keeping its id, but **not change its address**. A camera whose IP changes — a venue router restarting is the usual cause — could only be fixed by removing and re-adding it.

**Decision.** `updateCameraAddress(id, hostname, port)` changes the address and keeps the id, so the calibration, recordings and bookings stay.
- **Verified before saving**, like a credentials change: nothing is saved unless the camera answers at the new address.
- **Refused:**
  - while the camera is recording — the recording's reconnects hold the old address;
  - when another camera already uses that address;
  - for an ONVIF camera whose serial number differs, since that's a different camera, and a kept calibration would be silently wrong (ADR-049).
- **RTSP cameras report no serial**, so the page says it plainly: only for the same camera still in the same place; a moved camera needs calibrating again.
- **The stream path is kept.** A new IP is a new host, not a different stream.
- **Shown only while the camera is "Not answering"** — a repair tool, like the sign-in form, not a setting on a working camera.

**Considered, not done now.**
- *Keeping removed cameras on the console* and offering "use the calibration from <old camera>", with the old photo beside a live one. This covers accidental removals and re-adds that still happen. It's a console change, worth doing if re-adds continue after this.
- *Automatic matching by serial or network address* was rejected: RTSP cameras have no serial, and the network address seen during a scan is never stored.

**Verified.**
- *Desktop suite:* 285 tests.
- *Against fake RTSP cameras* (local servers answering like a camera; no real camera): an address change keeps the id, name and stream path, *and* an address where nothing answers changes nothing; an address another camera uses is refused, naming it.
- *Serial check:* a different serial is refused, *and* the same serial or no serial is not.
- *The form, rendered:* it starts from the current address and says what's kept, *and* it carries the moved-camera warning and won't save an unchanged address.
- *Mutation check:* removing the connection check fails the "nothing answers" test.
- **Not verified** in the running app or against a real camera.

---

## ADR-139 — Console code review of the 09.29 changes: the booking stop is always queued again; a machine leaving an account releases its old record only with proof

**Date:** 2026-09-29 · **Status:** fixes built and tested; the scheduler correction was applied to production on 2026-09-29, after confirming no booking was near and no start or stop was pending. It is verified in place: the stop is always queued, the stop-suppression and the tag are gone, `ends_at` is kept, execute is `service_role`-only, and one manual run was clean. The flawed version was live for a few hours with no booking in that time. Console push and desktop release pending · **Amends:** ADR-134, ADR-135

**Context.** A high-effort code review of the console's five unpushed commits raised 8 findings. Each was checked before acting on it.

**Real, fixed.**
1. **The scheduler withheld a booking's stop from a machine that was recording** (ADR-135's migration, `20260929010000`, already applied). It treated a still-`pending` start as "never ran". But a command stays pending until the machine *reports*, so a machine that started recording and then lost the internet had its start expired and its stop never queued. A pre-09-29 desktop, which ignores `ends_at`, would then record on with no stop ever arriving, even after reconnecting — the case ADR-135 set out to fix. A pending hand Start carrying the booking (ADR-136) did the same, and tagging the plain stop with `for_booking_id` broke its `distinct`, so it became one per booking instead of one per camera.
   - **Fix** (`20260929020000_booking_stop_always_queued.sql`): the stop is always queued, as before ADR-135; only the pending start is expired, and the plain stop is untagged.
   - A machine that was off the whole time still records nothing: its expired start is no longer pending, so it never runs, and the stop finds nothing recording.
   - On PGlite, with both migrations applied in production order, 10/10 checks pass, including the reviewer's exact scenario. The same checks fail 4/10 against the version live now.
2. **Switching a machine to another account left its old record "paired", with a valid token** (ADR-134). The old account saw a phantom offline machine, and its bookings kept sending it commands. Releasing every record for the device id — the reviewer's suggestion — would hand back half of the ADR-094 takeover, since any account knowing a device id could knock a venue's machine offline.
   - **Fix:** the desktop sends the token it was using (`previousApiToken`), and `releaseFromOtherAccounts` releases only the other-account record *that token belongs to*. Only the machine holds it.
   - Paired tests: the right token releases it, *and* a device id with a wrong or missing token releases nothing; the new account's own record is never released.
3. **The anti-takeover gate only scanned `app/`, and only for `.eq('device_id'`.** It now scans `lib/` too, excluding the scoped helper itself, and also catches `.match({ device_id })`, `.filter`, `.in` and `.neq`. A planted `.match({ device_id })` in `lib/brand.ts` fails it.

**Checked, not an issue.**
- *"The old index name may not match"* — it did. Production had `agents_device_id_key`, checked before applying; afterwards only `agents_brand_device_id_key` exists.
- *"A cancelled start leaves an empty recording session"* — nothing in the console lists recording sessions; they're read only when a job exists.

**Accepted as is.** `authenticateAgent` now throws on a failed lookup, and no route catches it, so Next answers its default 500 rather than the JSON `{ error }` and labelled log line of `serverErrorResponse`. The one thing that matters — not a 401 — holds. The desktop classifies on status alone, and the thrown message still reaches the function logs. Consolidating the eleven call sites is tidying, not a fix.


---

## ADR-140 — The desktop says whether things will work, not just whether they answer

**Date:** 2026-09-29 · **Status:** built and tested; ships with the next desktop release

**Context.** A design review of the desktop app, run on the real renderer with made-up data (a stand-in launcher answering every IPC call; no production, no camera), found six places where the app misled the operator. These are fixed here. Seventeen more — jargon, naming, recording names, page order, and polish — are left for a later pass.

**Decision and fixes.**
1. **The camera list shows readiness** (`cameraView.js`'s `readiness`). For a camera that answers, the list now says *Recording*, *Frame rate too low*, *Needs calibration*, *Low frame rate* or *Ready* instead of "Online" for all of them. It used to call a camera Online that couldn't record at all, and never said which camera was recording or uncalibrated.
   - "Needs calibration" only counts once the console has reported calibration (`calibrationKnown`). Otherwise every camera on an unconnected machine would be accused of needing it.
   - The list re-reads every 10s while it's open. That's a local read only: no camera is contacted.
2. **The sidebar box shows the console connection** (`sidebarConnection`, derived from `heartbeatStatus`): *Connected · Connecting… · Not checking in · Connection lost · Removed from venue · Not connected*. It used to say "Connected" about the local network, and kept saying so while the machine was removed or cut off. Clicking it opens This machine.
3. **Settings is back in the sidebar**, titled Settings, with "Keep this computer ready" and "Send in parts while recording" first and camera scanning below. It left the sidebar when it held only scan options; since then it has gained what decides whether a booking records at all.
4. **"Removed" no longer contradicts itself.** Sign out no longer says "keeps recording and reporting", and the redundant "Remove this machine" link is gone.
5. **One frame-rate rule on every screen** (`frameRate.js`'s `frameRateLevel` / `formatFps`). The camera page kept its own copy of the thresholds, and it still blocked below 29 after ADR-131 lowered the floor to 25. So it told venues recording was disabled on 25–28 fps cameras that were recording. Diagnostics had a third copy (warned below 29.5). Both now read the gate itself, and a test pins the level to the gate at every rate from 10 to 30.
   - Numbers are never rounded across a limit: 24.8 used to show as "25".
   - A camera that reports no setting is described as "sending about X fps", not "set to X".
6. **Sign-in has no dead ends.** The permanently disabled "single sign-on" button and "Forgot password" are gone, and "Create one on the cloud console" is a real link. **Gap found:** there is no password reset anywhere, the console included, so a venue owner who forgets their password has no self-service path.

**Verified.**
- *Desktop suite:* 300 tests, with paired new ones:
  - readiness says "Frame rate too low" for a slow camera, *and* unreachable cameras keep their own status; "Needs calibration" when known, *and* nothing claimed before the console reports;
  - the sidebar never says "Connected" when broken, *and* does when checking in;
  - the level matches the recording gate at every tested rate.
- *Screens:* every changed screen was re-screenshotted with the stand-in launcher and read.
- **Not verified** on a real Mac or against real cameras.

---

## ADR-141 — Recordings leave the venue computer 7 days after their reel, and never later than 30 days

**Date:** 2026-09-29 · **Status:** built and tested; ships with the next desktop release · **Project:** Data Retention & Removal (P-PIC-34)

**Context.** Pickle Day asked about portrait use and data protection. Checking the published privacy policy against the system found raw recordings on the venue computer were never deleted, while the policy says raw recordings are deleted 30 days after recording. The cloud copy already goes as soon as the reel is made.

**Decision** (`electron/recordingRetention.js`, run at launch after recovery, then hourly):

| Recording | Removed |
|---|---|
| reel done | 7 days after the reel was **done** |
| never sent, or reel failed | 30 days after recording, with a Log warning the day before |
| recording now, or uploading | never |

- **The clock starts at the reel, not the recording**, because once the cloud copy is gone this is the only copy: a machine offline for a week must not lose a booking before its reel exists. `pipeline.js` now stamps `doneAt` in `status.json`; older statuses fall back to the file's modified time.
- **Recordings sent in parts are removed as one folder**, 7 days after the last part's reel, and only if every piece was in a part. Deleting part by part was rejected: parts share the folder, and no recording runs anywhere near 7 days.
- **Only timestamp-named folders under `~/pic-vision-recordings/<camera>/` are touched**; paths are checked to stay inside it. Sample clips (the operator's own files elsewhere) are never considered.
- Each removal is logged, saying which camera and why.

**Verified.**
- *Desktop suite:* 306 tests.
- *Paired rule tests:* removed 7+ days after the reel, *and* kept under 7 days however old the recording; no-reel kept, then warned once, then removed at 30 days; *and* nothing in use is ever removed.
- *Real-folder sweep:* on a throwaway folder it removed exactly an old-reel recording, a 40-day unsent one and a fully-sent parts recording. It kept a recent reel, a young unsent one, a parts recording with an unsent piece, one whose part failed, a non-recording folder, and a file outside.
- *Mutation check:* removing the "every piece was sent" check fails the sweep test.
- **Not verified** on a real venue machine.

---

## ADR-142 — Reels are private: signed 1-hour addresses, links that expire at 30 days, deletion at 90, and a Remove button

**Date:** 2026-09-29 · **Status:** built and tested; database and storage changes live; console and share-page deploys pending; public copies not yet removed · **Supersedes:** ADR-075 (stable public reel URLs) · **Project:** Data Retention & Removal (P-PIC-34)

**Context.** The published privacy policy promises share links that stop after 30 days and reels deleted after 90. Neither happened. Worse, checking storage showed **reels lived in the public bucket behind `cdn.picvisionai.com`**, so a link "expiring" could only ever close the page: anyone holding a video's own address kept it. The same bucket also held raw test videos with guessable names (C5, deleted today) and the court calibration photos. And there was no way at all to take a reel down.

**Decision.**
- **New bucket `pic-vision-reels-private`**, with no public address.
  - Its browser access is limited to `share.picvisionai.com`, the console and localhost.
  - A lifecycle rule deletes objects 90 days after upload. Reels copied in today count from today, a few extra weeks for the oldest; the database side counts from each reel's real date.
  - It's separate from the private ingest bucket because a pod's two scoped credentials must name two different buckets (ADR-114).
- **Pods write reels there** (`runnerJob` `outputBucket: reelsBucket()`).
- **All 958 existing reels (+12 vertical-prototype clips) were copied and verified** (970 files, 5.9 GB, sizes match), and every `reels.r2_bucket` was updated.
- **Signed addresses, 1 hour** (`lib/reelAccess.ts`):
  - `GET /api/share/<id>/videos` hands them out, only while the share is valid.
  - The share page (reel-page) asks when it renders and refreshes before they run out. A video that is playing keeps its source rather than restart; it has at least 5 minutes left.
  - A copied address therefore dies within the hour.
  - An hour covers watching a few-minute reel with room to spare; longer would only let an escaped address outlive the link.
- **30-day links:** `get_reels_by_share_id` returns nothing once a share's *first* reel is 30 days old, so a session sent in parts gets one deadline. Page and videos both stop.
- **90 days:** `delete_expired_reels()` runs on the existing once-a-minute dispatch call; the console list hides anything older.
- **Remove:** the console Reels page has grid/list views and a checkbox per game (all its videos) and, in list view, per video (e.g. one rally with an objecting player). One Remove whose confirmation states the count ("Remove 12 videos from 2 games?"). `DELETE /api/reels` reads the rows through the owner's session, so RLS decides whose reels can go. It deletes the file from both buckets while the move is under way, then the rows. Each game also shows "Link expires in N days".
- **Bucket names on rows are checked, never trusted.** The console's keys reach every bucket, including raw footage, so only the two reel buckets can be signed from or cleared.

**Verified.**
- *Automated:* console 224 tests; share page 18; both `next build` clean. Paired tests:
  - link expired at 30 days *and* working at 29 with 1 day left;
  - refresh near expiry *and* not with time left;
  - only reel buckets allowed;
  - the confirmation counts.
- *Locally against production data (read-only), a real share:*
  - all 33 addresses signed from the private bucket and none from the CDN;
  - a signed address returns `206 video/mp4` with the share origin allowed, and other origins get no CORS header;
  - a tampered signature returns 403;
  - the rendered page carries 27 signed addresses; its only CDN references are the venue logo;
  - unknown or malformed shares give 404; Remove without a session gives 401, and a bad body 400.
- *Migration:* applied after confirming no share or reel was past either limit. The real share is still served, and anon can read shares but not delete.
- **Not verified:** the console Reels page UI (it needs a signed-in session) and a real Remove.

**Rollout order.**
1. Push the console first: the share page depends on its new route.
2. Then push reel-page.
3. **Only after both are verified live, delete the reels' public copies** (irreversible, separate approval). Keep `vertical-test/` public until the 9:16 prototype (`/r/<id>/test`) is done: it still reads the CDN.

**Follow-up in this project:** move the calibration photos (C3) to private storage the same way, keeping only the current one per camera.

---

## ADR-143 — A calibration is its numbers; the photo is deleted once it's saved

**Date:** 2026-09-29 · **Status:** built and tested; the 60 stored photos deleted; console deploy pending · **Project:** Data Retention & Removal (P-PIC-34)

**Context.** Calibration photos (court snapshots, with whoever was on court) sat in the public bucket behind `cdn.picvisionai.com` and were never deleted. There were 60, and one is grabbed every time someone opens a camera's menu (ADR-100). The operator asked whether a calibration could just be the 14 points. Checked: it already is. The stored calibration holds image points, court points, homography, net points, resolution and error figures, and no picture. Reel processing reads only those, and the in-console fit reads nothing from the photo but its PNG header (width and height).

**Decision.**
- **Photos live in the private ingest bucket** while they exist.
  - The console hands the desktop a presigned upload **and a 1-hour signed view address**. It's returned in the existing `publicUrl` field because shipped desktops pass that field straight to the console's `<img>`, so **no desktop change or release is needed**.
  - Same key shape (`<brand>/calibration-snapshots/<uuid>.png`), outside every pod's read grant.
- **Deleted right after a successful save**, once the fit has read its size. Kept when the fit rejects the clicks, so the operator can re-click the same photo.
- **Unused photos swept after an hour** (the console only reuses a pre-warmed photo under 2 minutes old), every tenth minute on the existing dispatch call.
- The key is read back from whichever address form arrives — signed host-style, path-style, or the old CDN form from a desktop mid-calibration across the deploy (`snapshotKeyFromUrl`) — and the fit falls back to the public bucket for such a photo.
- **The earlier idea of keeping one photo per camera is dropped.** Spotting a moved camera, or offering a re-added camera its old calibration (PIC-189), is done by **drawing the saved points over a fresh photo**: if they sit on the court lines, it hasn't moved. That's a clearer check, and no picture is stored.

**Verified.**
- *Console:* 228 tests, `tsc` clean. Paired tests: the key is read from all three address forms, *and* a non-URL gives none; photos over an hour are swept, *and* a fresh one, a non-snapshot key (raw footage) or one with no date is left.
- *Cleanup:* the 60 existing photos were deleted from the public bucket; none remain. All 11 calibrated cameras still hold their full calibration numbers.
- **Not verified end to end:** a real calibration through the new path (it needs a signed-in console and a desktop). Check it after the console deploy.

---

## ADR-144 — Every venue's 14-day rule for failed uploads is kept in place automatically; players remove reels through the venue

**Date:** 2026-09-29 · **Status:** built and tested; console deploy pending · **Project:** Data Retention & Removal (P-PIC-34)

**Failed uploads.** A venue's failed-upload footage expires after 14 days through a per-venue R2 lifecycle rule (PIC-158, ADR-112). Rules can't use wildcards, so there's one per venue — but the rules were only ever written by running `scripts/syncIngestLifecycle.ts` by hand, so a venue onboarded afterwards kept every failed upload forever, silently.
- **Change:** `syncIngestLifecycle()` (`lib/ingestLifecycle.ts`) runs once an hour on the existing scheduled dispatch. It writes only when the rules differ, because each write replaces the bucket's whole configuration.
- Unmanaged rules (R2's default multipart-abort) are preserved. Venues with `retain_footage_for_training` stay without an expiry, as before; PGC's setting is parked.
- The script remains as a report-only check.
- **Verified:** paired tests — a new venue gets its rule and existing rules are kept, *and* an up-to-date bucket is never rewritten; a training venue gets none. The report run against the real bucket said "up to date" (Syno Pickleball ruled, PGC excluded).

**Player-requested removal: decided not to build.** The share page gets no player-facing "Remove this video". The operator's reasoning: under player-started recording (P-PIC-35) the players who start a recording have agreed to it. Anyone who wants a reel taken down writes to the venue or to support, who remove it with the console's Remove button (ADR-142).

---

## ADR-145 — Console Members tab wired to real self-serve players, not a full membership roster

**Date:** 2026-09-30 · **Status:** built and tested; console deploy pending · **Project:** pic-vision-cloud-console

**Context.** The Members tab (`app/(app)/members/page.tsx`) rendered `MOCK_MEMBERS` verbatim from the original mockup port (2026-09-03) — five columns: Member, Membership, Last session, Reels this month, Reel access. The self-serve player identity system (LINE/Google/email check-in via QR code, shipped 2026-09-29) gave a real `players` table to wire this to, but only for two of the five columns' worth of data.

**Decision.**
- Added `get_brand_members()`, a `SECURITY DEFINER` RPC (same pattern as `get_check_in_options`/`player_check_in`): checks the caller owns a brand, then joins `session_participants` → `schedule_sessions` → `recording_sessions` (`booking_id`) → `reels` (`share_id`) to return that brand's players with `last_session_at` and `reels_this_month`. `players`/`session_participants`'s own RLS only lets a player read their own row — widening it so a venue could read it directly would repeat ADR-083's mistake (`USING (true)` on `reels`), so the console never queries those tables directly.
- **Membership and Reel access columns dropped, not stubbed.** Neither has any backing data: there's no membership/billing tier anywhere in the schema, and `players` has no per-brand access-control field. Showing them as blank or "—" would look like a bug; removing them is honest about what's built.
- **Scope gap, accepted as-is:** this list only shows players who used the QR-code self-serve flow. A venue's own Schedule-tab bookings carry no player identity at all, so this is not, and can't yet be, the venue's full membership roster.

**Verified.**
- *Database:* the RPC checked directly against production with `set_config` impersonation — a real brand owner with a checked-in player gets that player back (`reels_this_month: 0`, correctly, since that session hasn't produced a reel yet); a non-brand-owner gets `not_a_brand_owner`. `get_advisors` shows only the same boilerplate "anon could call this SECURITY DEFINER function" warning every other player-facing RPC in this project already carries (the function's own `auth.uid() is null` check is what actually gates it).
- *Console:* `tsc --noEmit` clean, 231 tests pass, `next build` clean, `/members` route compiles.
- **Not verified end to end:** the live page through a signed-in console session (only checked via direct SQL impersonation so far — production has just 3 test player accounts, all the operator's own).

---

## ADR-146 — Privacy policy's own scope section had been contradicting the live player-account system

**Date:** 2026-09-30 · **Status:** website change ready to push; other findings from the same review still open · **Project:** pic-vision-website / pic-vision-cloud-console

**Context.** A full review of product architecture against the three published legal pages (`privacy`, `member-terms`, `venue-player-notice-template`) found that `privacy`'s own "適用範圍" section read: "本網站…不直接面向最終球友提供服務或建立帳號關係" (this site does not directly serve, or establish an account relationship with, end players). That was accurate when written (2026-09-27) but the self-serve LINE/Google/email check-in system (shipped 2026-09-29, the day after) directly contradicts it — `pic-vision-reel`'s signup and consent pages both link a player's consent checkbox to this exact page, which itself said the checkbox and the account behind it aren't covered.

Triggered partly by a real inbound email from a prospective venue (Pickle Day Social Club, replying to the operator's 2026-08-31 outreach) asking two direct questions: which venues currently run the product, and what terms/measures exist for 肖像使用、授權、資料外洩 (image use, authorization, data breach). Answering that honestly is what surfaced how thin "資料外洩" (data breach) coverage was — nothing anywhere committed to notifying affected people if a breach happened, only generic "reasonable security measures" language.

**Decision.**
- `pic-vision-website/app/privacy/page.tsx` rewritten: the "適用範圍" section no longer denies the account relationship, and now describes both tracks (venue-facing site visitor, and a player who self-serve creates an account) side by side. A new "球友自助服務（自助報到）" section states plainly what's collected from a self-serve player (display name; email only via Google/email login, not LINE; participated sessions; consent version, IP and user agent at consent time). The rights section now explicitly extends to self-serve accounts, including account deletion.
- **`consent_version` bumped `2026-09-27` → `2026-09-30`** across all four gating functions (`record_player_consent`, `get_check_in_options`, `player_check_in`, `player_join_check_in`) in one migration, bodies otherwise byte-identical to what was live. A consent recorded against one version of the policy shouldn't silently count as consent to a materially different version — the version string is the thing that ties a specific player's click to the specific text they saw. The 2 existing `player_consents` rows (both the operator's own test accounts) stay on record under `2026-09-27` as-is; `get_check_in_options` now correctly reports `has_current_consent: false` for them, confirmed by impersonation, so they're asked again next check-in rather than grandfathered in silently.
- **Data breach notification, one sentence added to "資料保存與安全"**: a commitment to notify affected people and/or the venue in an appropriate manner, per applicable law, if a breach occurs that risks harming them. Deliberately minimal — a documented commitment, not a built incident-response program — since that's what was actually missing and what the inbound question actually asked about.
- **Age/guardian self-attestation, one line added to the self-serve consent flow** (`consentAgeStatement`, both `signup-consent-gate.tsx` and the standalone `/consent` fallback, `lib/i18n.ts` both languages): "by checking in, you confirm you're 18+ or a guardian has agreed." A representation folded into the existing consent copy, not a new checkbox or a `player_consents` column — proportionate to the product's actual risk, matching how LINE/Google's own signup flows handle the same question, and cheap to build if this needs to become a real verified checkbox later.
- **`venue-player-notice-template` restructured, not just re-worded.** Found the actual live bug: `signup-consent-gate.tsx`/`consent-form.tsx`'s "Filming notice" link points straight at this page, and the whole page is a fill-in-the-blank template for a venue to copy (`[場館名稱]`, `[錄影區域與時段]`, literal unfilled brackets) — a real self-serve player was landing on unfilled template text mid-consent-flow. Added a new "一般說明（適用所有場館）" section at the top with complete, bracket-free sentences covering the same retention/training/breach-notification content as `privacy`, plus a new line acknowledging the self-serve QR check-in as a second, parallel consent path alongside on-site signage. The original fill-in template stays below, now labeled "場館告示範本" so it's clear that part is for venues to copy, not to read as-is.
- **Cloud-side retention re-verified directly, not just re-read from a comment.** Queried Cloudflare's own API for `pic-vision-reels-private`'s object lifecycle rules directly (not the console's own code) — confirmed a real, enabled rule (`delete-reels-after-90-days`, `maxAge: 7776000s` = exactly 90 days) deletes the actual files, not just `delete_expired_reels()`'s database rows. Combined with ADR-141's "cloud copy already goes as soon as the reel is made" and the 14-day ingest-lifecycle catch-all for failed jobs, every cloud-side retention number the privacy policy promises is confirmed real and enforced. **The one still-open contradiction is local-only**, per the next bullet.
- **"去識別化措施" caught as a promise about a promise, not actual content.** The template's AI-training clause said a future notice "should explain" de-identification measures — but that's a spec for a document that doesn't exist, and checking the pipeline (`src/`, `scripts/`, `cloud_pipeline/`) found zero face-detection or blurring code anywhere; nothing to point to even if asked directly. Operator's call: commit only to training data never being linked back to a player's name, account or contact info (footage itself may still show someone's likeness) — cheap, already effectively true since no training pipeline exists yet, and doesn't promise engineering work (face blurring) that hasn't been built. Added as one clarifying sentence to both `venue-player-notice-template`'s AI section and `privacy`'s "AI 模型改善與訓練" section, verbatim in both for consistency.

**Other findings from the same review, not yet acted on:**
- **A live gap, already known internally:** ADR-141's fix (local recordings deleted at 30 days) is written and tested but is not in any shipped desktop release yet (`desktop-v1.7.0`'s tag predates the commit) — until the next release, real venue machines still never delete local recordings, contradicting the same privacy policy's 30-day claim.
- **PGC's `retain_footage_for_training=true`** has no signed contract behind it (informal test relationship); the venue contract template requires an explicit checkbox before raw footage can be kept for training. Decision deadline already tracked at ~2026-10-25.
- **The processor list in `privacy`'s "資料利用、受託處理與跨境傳輸" section names Netlify/Resend/PostHog/Vercel but not Supabase, Cloudflare R2, RunPod, or ECPay** — the actual infrastructure that now processes player accounts, video, and payments. Noticed while writing the player-account section above; deliberately left for a separate pass rather than folded in here.
- **No venue is actually signed and paying yet** — PGC is an informal test relationship, ECPay pricing is still null. Relevant to how the Pickle Day reply gets worded, not a code/doc fix.

**Verified.** Website: `tsc --noEmit` and `next build` clean on both `pic-vision-website` and `pic-vision-reel` (10 tests pass on the latter). Database: `get_advisors` shows only the pre-existing boilerplate anon-SECURITY-DEFINER warning already present on every player-facing RPC; impersonation against the account with an active check-in confirms `has_current_consent` flips to `false` under the new version. Not yet pushed (both websites) or committed (console migration).

---

## ADR-147 — AI-training consent moved from the venue to a direct player choice; PGC's flag turned off

**Date:** 2026-09-30 · **Status:** built and tested; not yet pushed · **Project:** pic-vision / pic-vision-cloud-console / pic-vision-reel / pic-vision-website

**Context.** ADR-146 flagged that PGC's `retain_footage_for_training=true` had no signed consent behind it, and that the venue contract's own training checkbox required one. Walking through the fix, the operator made a bigger call: the venue should never have been the party deciding this at all — a venue consenting on a player's behalf to that player's footage being used for AI training doesn't actually establish anything about what the player themselves wants. Decided to remove the venue-level toggle entirely and make training consent a direct relationship between PicVision and the individual player.

**Decision.**
- **New table `player_training_consents`** (`player_id` PK, `consented`, `consent_version`, timestamps), separate from `player_consents` on purpose: filming/retention consent is mandatory to check in and asked once per policy version; training consent is optional, never gates anything, and should be changeable independently. Written only through `set_training_consent(p_consented)`, a `SECURITY DEFINER` function following the same pattern as the rest of this system's player-facing RPCs. Read via the table's own RLS (`player_id = auth.uid()`), no wrapper function needed.
- **A third, optional checkbox** added everywhere the two mandatory ones appear (`signup-consent-gate.tsx`, the standalone `/consent` fallback) — unchecked by default, never blocks signup or check-in. Wired through all four ways a player can end up consenting: email signup (direct RPC call), the LINE/Google OAuth round-trip (carried across the redirect the same way the existing `consent=1` flag is, since there's no session yet to write against until the callback), and the `/consent` fallback for pre-existing or first-OAuth-login accounts.
- **The venue contract's training checkbox and clause removed.** `場館服務採購合約範本.md` §4 now states the venue has no role in this decision and cannot consent on a player's behalf. `privacy.tsx`'s "AI 模型改善與訓練" section and `venue-player-notice-template.tsx` rewritten to match — the latter's entire venue-gated "AI 模型改善（僅在場館啟用時適用）" section is deleted outright, since there's no longer a venue setting for it to describe.
- **PGC's flag turned off** (`retain_footage_for_training` → `false`). With the venue no longer able to consent to this, and no player having gone through the new mechanism yet, there was no remaining basis — written or otherwise — for treating PGC's raw footage differently from anyone else's. Its ingest bucket resumes the normal 14-day expiry on the next hourly sync. `lib/ingestLifecycle.ts`'s comment updated so this isn't quietly reintroduced as "venue consent" the next time someone reads it.
- **Open, deliberately not solved today:** a single recording often has several players in it with different training-consent choices. No training pipeline exists yet, so this doesn't block anything — flagged in `privacy.tsx`'s own text ("實際採用之技術方式...將於相關功能實際建置時一併說明") rather than answered.
- **Found and fixed along the way:** `pic-vision-reel/lib/consent.ts`'s `CONSENT_VERSION` constant had stayed at `2026-09-27` when ADR-146 bumped the database functions to `2026-09-30` — the two were meant to be hand-kept in sync and weren't. `/consent`'s own gate would have treated a player's outdated consent as current while `get_check_in_options` correctly said otherwise. Fixed to match.

**Verified.** `tsc --noEmit`, tests (14 on `pic-vision-reel`, 231 on the console), and `next build` all clean on both. `set_training_consent` checked directly against production via impersonation (insert then update-in-place both confirmed); `get_advisors` shows only the same pre-existing boilerplate warning. Not yet verified end to end through a real signed-in browser session.

---

## ADR-148 — LINE Login broken on every repeat login; still unresolved (one premature "fixed" claim already retracted)

**Date:** 2026-09-30 · **Status:** NOT resolved · **Project:** pic-vision-reel

**Context.** Real-device testing of the self-serve player system (same session as ADR-145–147) found LINE Login working for a first sign-up but failing every time afterward — a returning player landing on `/login?auth_error=1`. Several wrong theories were tested and ruled out in order: a double-tap starting two `signInWithOAuth()` calls at once (real logs showed two "Redirecting to external provider" entries per failed attempt; added a ref-based guard, a single clean tap still failed); LINE's in-app browser losing a PKCE cookie handed off to Safari (fails identically opened directly in Safari); a general problem with the PKCE/cookie mechanism itself (Google, through the exact same app code and redirect flow, succeeds every time, including repeat logins).

**Root cause, from Supabase's own auth logs.** A successful LINE login shows `/callback` completing, then a separate `"action":"login","metering":true` event, then a `/token` POST (`grant_type: pkce`) completing 200. A failing repeat login shows `/callback` completing (302, `auth_event.action: login`) and `auth.identities.updated_at` visibly bumping for that identity — GoTrue received and processed LINE's response — but the metering "Login" event and the `/token` exchange never happen, and no WARN/ERROR-level log line appears anywhere. GoTrue partially updates the identity, then fails before minting a session, silently, on its own side. This is inside Supabase's managed Auth service (the custom OIDC provider's token/session handling), not something this app's code can intercept or fix.

**Decisive confirmation:** deleted the test account's `auth.identities` row for `custom:line` directly (`delete from auth.identities where ...`), forcing the next LINE login to be treated as a brand-new first-time link. It succeeded immediately and created a fresh `players` row.

**Cleanest repro:** on that same freshly-linked identity, sign out, then immediately tap "Continue with LINE" again — no delay, no other action in between. Fails every time. Rules out elapsed time or session staleness as the trigger; it's simply any second use of an already-linked LINE identity.

**RETRACTED — turning off the LINE Login channel's "2FA requirement" setting was NOT actually the fix.** After that change, one repeat-login test looked like it succeeded ("好像可以了" — never cleanly re-verified before being written up here as resolved). Direct log evidence about an hour later shows the exact same failure signature recurring three times in a row on the same identity, with the channel setting still off: `/callback` completes (302), `auth.identities.updated_at` bumps, but `identity_data`'s own `last_sign_in_at` and `auth.users.last_sign_in_at` never move past the original first-link timestamp, and no metering "Login" event or `/token` exchange ever follows. Declaring this resolved on one ambiguous data point, without a clean repeated re-test, was a real mistake — corrected the same session once contradicting evidence turned up. Also checked and ruled out earlier in the investigation: LINE Console has no HS256→ES256 signing toggle for web login (confirmed against LINE's own docs).

**Actually still true and unchanged:** the failure signature itself (partial identity update, no session ever minted, no error logged) matches a known Supabase Auth identity-linking bug class ([supabase/auth#2519](https://github.com/supabase/auth/issues/2519) and related issues). What triggers it in this specific setup is still not nailed down — the 2FA channel setting was a plausible but disproven candidate.

**Not yet done:** find what's actually different between the one success and every failure (the 2FA-off change may be irrelevant, or may need something else alongside it that hasn't been identified); consider filing with Supabase regardless, since the underlying identity-linking failure pattern is real and reproducible even if this specific trigger theory was wrong.

---

## ADR-149 — LINE login moved off Supabase's own GoTrue onto Auth0; `current_player_id()` replaces `auth.uid()` project-wide

**Date:** 2026-09-30 · **Status:** CONFIRMED WORKING end-to-end on a real device, including repeat logins (the exact case ADR-148 was broken on) · **Project:** pic-vision-cloud-console / pic-vision-reel

**Context.** ADR-148's repeat-login bug is inside Supabase's own managed GoTrue service, with no fix available on this project's side and no clear trigger identified after a full investigation. Rather than continue chasing it, the operator signed up for Auth0 and asked to move LINE specifically onto it — Auth0 has an officially-maintained LINE social connection (unlike GoTrue's hand-configured custom OIDC provider). Considered and decided against moving Google/email too: they already work reliably, and re-platforming them would re-risk something that isn't broken for no benefit at this stage. Confirmed before deciding anything: all 4 existing `players` rows are the operator's own test accounts, so there was no real user data to migrate.

**The blocking technical finding, checked before writing any code.** Supabase's own Auth0 integration guide implies `auth.uid()`-based RLS keeps working unchanged for a third-party provider. Pulled the live definition of `auth.uid()` from production directly rather than trusting that: it hard-casts the JWT's `sub` claim to `::uuid`. Auth0's `sub` for any social connection is always `<connection>|<external-id>` (confirmed against Auth0's own docs/community, e.g. `google-oauth2|117686103243408785895170`) — never a uuid. Wiring up Auth0 the standard way would have made `auth.uid()` error, not silently fail, on every request from every Auth0-authenticated player.

**Decision.**
- **New function `current_player_id()`** replaces `auth.uid()` everywhere in the player system. For a GoTrue session (Google, email) it returns the identical value as `auth.uid()` always did — the `sub` parses as a uuid. For a LINE/Auth0 session (`sub` doesn't parse as a uuid) it looks the player up by a new `players.auth0_sub` column instead, set once at first login. A not-yet-linked sub correctly returns `null` (same as `auth.uid()` for an unauthenticated request), not an error.
- **`players.id` lost its FK to `auth.users`.** A LINE player authenticated through Auth0 never gets a row there at all; the FK would have rejected every LINE signup outright. `players.id` also gained a `gen_random_uuid()` default, since a brand-new Auth0 identity has no pre-existing uuid to insert with the way GoTrue's `auth.uid()` already provides one.
- **New function `ensure_line_player(auth0_sub, display_name)`** is the LINE-path equivalent of `lib/player.ts`'s `ensurePlayer()` — `SECURITY DEFINER`, upserts by `auth0_sub`, called once from the new callback route right after the Auth0 code exchange.
- **Every player-facing RLS policy and RPC rewritten**: `players` (select/insert/update), `player_consents`, `player_training_consents`, `session_participants`'s select policies, and `record_player_consent`, `set_training_consent`, `player_check_in`, `player_join_check_in`, `player_end_check_in`, `player_update_check_in_end`. `record_player_consent`/`set_training_consent` also dropped their old defensive `insert into players (id) values (auth.uid())` line — it can't be ported as-is (`current_player_id()` can't fabricate a row it has no id for), and isn't needed either now that both providers guarantee the row already exists before any of these RPCs are reachable.
- **New route `app/auth/line-callback/route.ts`** exchanges Auth0's authorization code server-side (the client secret never reaches the browser, same handling as the existing `/auth/callback` Google flow), decodes the returned id token's `sub`/`name` without needing signature verification (it came straight from Auth0's own token endpoint over TLS in the same request), calls `ensure_line_player`, and sets the resulting tokens as httpOnly cookies.
- **`components/sign-in-buttons.tsx`'s LINE button** now redirects straight to Auth0's `/authorize` (`connection=line`, skipping Auth0's own login screen) instead of calling `supabase.auth.signInWithOAuth()`. `next`/`consent`/`training` ride through in a `state` param, the same job GoTrue's `redirectTo` query params already did. Google split into its own unchanged `signInWithGoogle()`.
- **`lib/supabaseServer.ts`'s `createClient()` made dual-mode**: an Auth0 id-token cookie present means every caller (`page.tsx`, `actions.ts`, `/account`, `/consent`) transparently gets an `accessToken`-based client instead of the GoTrue cookie-session one. Every call site that used to check `supabase.auth.getUser()` (GoTrue-specific — returns nothing for an Auth0 session, which has no `auth.users` row) now calls the `current_player_id()` RPC instead, which works for both providers.
- **One shared sign-out** (`lib/auth-actions.ts`'s `signOutEverywhere()`) clears whichever of a GoTrue session or an Auth0 session is actually active, since the calling component doesn't know which — and deliberately never calls `supabase.auth.signOut()` while an Auth0 cookie is present, since GoTrue has no idea what to do with a foreign token.
- **`proxy.ts` (built earlier the same day for GoTrue, see the progress log) extended to refresh Auth0 sessions too** — an Auth0 id token is just as short-lived as GoTrue's access token, for the identical reason.

**Verified.** Database, against production: GoTrue regression confirmed unchanged (own row resolves and reads correctly; a different player sees nothing); the new Auth0 path confirmed correctly returns `null` pre-creation (not an error), `ensure_line_player()` creates and resolves correctly, and `record_player_consent()` round-trips for a simulated LINE identity (`set_config`'d `sub: "line|test-sub-999"`, `set local role authenticated` first, per the established RLS-testing methodology). `player_check_in`/`join`/`end`/`update_check_in_end` got the identical substitution but weren't re-run live this round — each queues a real command to production camera hardware, and the auto-mode permission gate on that class of write meant stopping short of it. Test rows cleaned up. `get_advisors`: `anon` still has `EXECUTE` on every player RPC including the two new ones, despite the explicit `revoke ... from public` — a pre-existing gap across the *entire* player RPC surface (Supabase grants `anon` execute by default at function creation, independent of the `public` pseudo-role), not introduced here, and not actively exploitable (every function's own "authentication required" check rejects a `null` `current_player_id()`, and `anon` has no `sub` claim to forge without a validly-signed JWT) — worth tightening later, not blocking.

Frontend: `tsc --noEmit`, `next build` (new route present, no errors), `npm test` (14/14), and live against the dev server (restarted specifically to confirm the new `NEXT_PUBLIC_AUTH0_*` env vars actually made it into the client bundle — Next only inlines those at process start, not on file save; `/auth/line-callback` correctly redirects to `/login?auth_error=1` on a missing code rather than crashing).

**Real-device login hit two real, sequential bugs before working, both diagnosed from actual evidence rather than guessed.** First, LINE itself rejected the callback with a 400 (`Invalid redirect_uri value`) — Auth0's own callback URL (`https://<tenant>.auth0.com/login/callback`) wasn't registered in the LINE Developers Console channel yet; added it alongside the old Supabase one. Second, after LINE's own consent screen succeeded, Auth0 showed "we couldn't find your session" — its real-time logs showed the failed callback with `connection_id: ""` and every identifying field `N/A`, meaning Auth0 never associated the request with any known transaction at all. Root cause: LINE's iOS Universal Links hijack the login into the native LINE app regardless of which browser initiates it (confirmed — the operator tried forcing Safari and iOS handed it to the LINE app anyway); the app's own webview then completes the redirect back to Auth0 from a completely different cookie jar than wherever the flow started, so Auth0's transaction cookie is never there to find. Fixed with LINE's own documented escape hatch for exactly this failure mode, `disable_auto_login=true` on the authorize URL — but since Auth0 constructs that URL internally, not our app, this required Auth0's Management API (`PATCH /connections/{id}` with `options.upstream_params`), which needed a dedicated Machine-to-Machine application authorized for the Management API (`update:connections_options` scope, one scope short on the first attempt, corrected). **Confirmed fixed**: LINE login now works, including the repeat-login case — the operator logged out and back in successfully, and a real `players` row exists in production with `auth0_sub: "line|Uae3cee203daedf47b21078721bffd1ce"`, proving `ensure_line_player()`/`current_player_id()` worked end-to-end, not just LINE's own screen.

Deliberate UX trade-off, decided with the operator: `disable_auto_login=true` means LINE never hands off to its native app anymore, even though that's normally the more familiar flow for LINE-heavy users. Chosen because the native handoff wasn't intermittently worse, it was **structurally broken every time** with this Auth0 setup — LINE's own docs describe a "try native handoff, retry with `disable_auto_login` only on failure" pattern for cases where it's occasional, but that would mean every login visibly flashes open the LINE app and bounces back before landing in the browser anyway, likely worse than just going straight there.

**Not yet done:** filing ADR-148's underlying GoTrue bug with Supabase — now lower priority given this migration, but the bug itself is still real and still unfiled. The Management Script M2M application (privileged Auth0 Management API scopes) should be deleted now that its one-time job is done.

---

## ADR-150 — Delivery quality is gated before merge and release, not reconstructed after production finds the break

**Date:** 2026-10-02 · **Status:** accepted; CI gates prepared, branch protection still to be configured · **Project:** pic-vision

**Context.** A review of this repository's history found a rapid, mostly direct-to-`main` delivery cadence, with few merge commits and release checks that primarily run on a `desktop-v*` tag. The history also records several defects first found in an installed build or live operation: an app opening with no window, releases made unopenable by undefined variables, camera checks broken by a redaction change, and booking faults found live. The incident analyses and targeted regression tests were often strong, but the common prevention point — a repeatable pre-merge and pre-release gate — was inconsistent. A tag should identify an already-tested release artifact, not be its first integration test.

**Decision.**
- Make `main` the integration branch. Changes are developed on short-lived branches and merged through a PR, including self-authored work; the PR carries scope, verification, rollout, and rollback evidence.
- Required checks run before merge: the relevant Python or desktop suite, lint/build checks, and any affected migration/integration test. CI must run these checks on proposed changes and `main`, not only on a release tag.
- Build and exercise a release candidate before publication. Promote the same artifact and commit after acceptance; record its SHA, test evidence, version, rollout observation, and rollback procedure.
- A defect discovered after release gets a regression check before the next release when practical. If it cannot, record the temporary manual gate, owner, and expiry rather than treating an ADR as the mitigation.
- An urgent production fix may bypass the normal PR sequence only with an immediately recorded reason, scope, verification, and follow-up gate.

**Consequences.** This adds small deliberate friction to a solo prototype, but makes every release explainable and reduces the repeated pattern of discovering a missing integration check only after a user or operator hits it. `python-tests.yml` and the expanded desktop workflow implement the CI side once merged; branch protection remains separate GitHub configuration and must not be represented as active until configured and verified.

## ADR-151 — Booking systems schedule cameras through Google Calendar; anyone on court can claim a scheduled session's reel

**Date:** 2026-10-04 · **Status:** accepted; built on branches, not yet deployed or exercised end to end · **Project:** pic-vision (console + reel) · **Linear:** PIC-191

**Context.** A prospective venue books courts on TinyBook. Re-entering every booking into the console's schedule is the manual step venues won't keep doing. Most Taiwan booking platforms copy bookings into one Google Calendar (TinyBook confirmed in a trial; JustBooking advertises it). The TinyBook trial showed each event carries the court as its provider (`服務提供者: Court 1`, one provider per court under a generic service `項目: 場地預約` — operator decision: `服務提供者` is the court, `項目` is not read), a booking number, a status (`預約狀態: 已確認`), and real times — and the customer's name in both title and description. Designing this also exposed an existing gap: `player_join_check_in` accepted only QR-started sessions, so a venue-scheduled session recorded a reel no player could claim.

**Decision.**
- **Calendar decides when, the QR decides who.** A connected calendar creates `schedule_sessions` rows (`source = 'calendar'`) that the existing dispatcher starts and stops. Players get the reel only by scanning that court's QR — a booking is not filming consent, and a booker's name can't be matched to an account without keeping personal data.
- **Everyone who scans can claim**, up to 10, current consent required — the existing check-in rules. Venue-scheduled and calendar sessions have **no host** (nobody can end or extend them; the booking system owns the times) and are joinable from their start until **30 minutes after they end**, because with a pre-booked session nobody has necessarily scanned during play. QR sessions keep their current rule.
- **Sign in with Google**, not calendar sharing (operator decision: easier for venues). Read-only calendar scope; refresh token in Supabase Vault, readable only by the service role. Costs accepted: Google app verification for a sensitive scope (unverified-app screen and 100-user cap until then; the app must be published "In production" so refresh tokens don't expire after 7 days), and a connection tied to the person who signed in.
- **Keep the court, times, Google event id, booking number and booker's name** (amended the same day, operator decision: players need to recognise their own booking on the QR page, and the venue wants to see whose booking each game was). The name is shown in full only to the venue (console, through its own RLS); players get it masked (`A*****y`, `王*明`) inside `get_check_in_options`, so the full name never reaches the QR page. Names are cleared 90 days after the session, with its reels. Nothing else from the event is read (title, contact details, notes). Bookings are matched by Google event id, not the booking number: a deleted event arrives in an incremental sync with only its id and status.
- **One calendar for all courts**, mapped per event by an explicit court-label → camera table. Events with no court or an unmapped court schedule nothing and are shown as warnings. An imported booking that overlaps another session is not scheduled and is shown, never resolved by changing the other session.
- **Sync runs inside the existing once-a-minute dispatch call**, before dispatch, bounded to 5 s. A cancelled booking is deleted if not started, and ended (never deleted, which would cascade-delete its participants) if recording.
- A walk-in QR check-in may not run into the camera's next booking (`booked_soon`).

**Consequences.** Venues on a compatible booking system need no manual scheduling. Keeping booker names is new personal data from a third-party source: the privacy policy and the venue/player notice must say so (what's kept, masked display, 90-day deletion) before a venue goes live with this. Each new platform needs its own event check (court identifier present, and edits and cancellations reach the calendar) before it's supported; the parser is TinyBook-only for now. Sessions nobody claims are still processed during the pilot, to measure how often that happens. Verified so far: unit tests, and both migrations run against production inside rolled-back transactions. Not yet verified: the Google OAuth flow end to end, TinyBook's behaviour on edit and cancel (round 2 of the trial), and the check-in panel on a real phone.

**Amended 2026-10-04 (evening): one Google calendar per camera.** Supersedes the "one calendar for all courts" bullet. The operator's TinyBook writes each court's bookings to that court's own Google calendar, and nothing else goes into it, so a single calendar split by `服務提供者` couldn't be set up. The venue now links each calendar to one camera in Settings (`booking_calendar_links`: one camera per calendar, enforced by a unique camera column); every event in a linked calendar records on that camera, and the court line no longer routes (still parsed, so splitting one shared calendar by court can return as an option if a venue needs it). Each linked calendar keeps its own sync position, so one failing calendar doesn't stop the others; `external_ref` becomes `brand:calendar:event` because Google event ids are only unique within a calendar. Unlinking a calendar, or moving it to another camera, removes its not-yet-started bookings. Court-related warnings (`missing_court`, `unmapped_court`) no longer exist. **Assumption this rests on:** each court's calendar contains only that court's bookings (operator: true "for now"). If a booking system ever mixes courts in one calendar, this records the wrong games and the split-by-court option is needed first. Also added: a Settings "Check now" (calendar sync only, no recording commands), and sample-clip cameras are no longer offered for booking or QR calendars. The `join_scheduled_sessions`, `booking_calendars` and `booking_calendar_per_camera` migrations were applied to production before their PR merged, on the operator's go-ahead, for end-to-end testing (progress 10.04).

---

## ADR-152 — Venue-machine source footage leaves at the venue-local end of day, unless a reel still needs it

**Date:** 2026-10-09 · **Status:** built on branches; not deployed · **Project:** pic-vision / pic-vision-cloud-console

**Context.** ADR-141's 7-day-after-reel / 30-day-without-reel policy leaves raw player footage on a venue machine for substantially longer than its operational purpose. The source must survive a failed upload or processing run so the venue can retry, but it is not an archive. Dual-stream recording makes the deletion rule a paired operation: the main local stream and its sub-stream sibling are one recording, and deleting only one either leaks footage or removes the source required for high-resolution retrieval.

**Decision.** The deadline is the end of the venue-local calendar day in which the recording *ends* (last segment timestamp, not its start). If the reel is complete by that deadline, delete the main and sub-stream folders together. If not, retain them only until the reel completes, then delete on the next minute sweep. Never delete an active recording, upload, or pipeline run. An absent or invalid venue timezone fails safe by retaining footage.

The desktop reports an aggregate per-camera local-source state over its existing heartbeat: recording/in-use count, waiting-for-reel count, overdue waiting count, and the nearest end-of-day deletion timestamp. No paths, filenames, player identity, booking identity, or raw-job state leaves the venue machine. The console stores this summary on the camera row and presents it in the camera detail sheet.

**Verification.** Focused desktop retention tests cover local midnight, post-midnight reel success, failed processing, active work, unknown timezones, a recording spanning midnight, dual-stream paired deletion, and non-destructive heartbeat summary (13 retention tests; 41 targeted desktop tests including cloud/IPC/store guards, all passing). Desktop lint and production renderer build pass; console TypeScript check passes. Still required before release: migration review/application, a complete desktop suite, an installed-artifact test, and a live dual-stream recording through reel completion and deletion.

---

## ADR-153 — Camera discovery scans every directly attached venue LAN, not the first adapter returned by the OS

**Date:** 2026-10-09 · **Status:** built on branch; not deployed · **Project:** pic-vision

**Context.** The camera scanner used the first non-loopback IPv4 interface returned by the operating system. On a venue machine with Wi-Fi, wired Ethernet, or more than one real local NIC, that arbitrary order could scan `192.168.2.0/24` while cameras were installed on `192.168.1.0/24`. A manually added range works, but makes normal installation dependent on an installer noticing a silent implementation detail. Docker, VPN, and hypervisor adapters must not turn this into a sweep of irrelevant networks.

**Decision.** Enumerate all non-internal IPv4 interfaces, exclude common virtual adapters, deduplicate identical CIDRs, and scan every remaining directly attached subnet automatically. Exclude every local address from its own sweep. The Settings page lists all automatic ranges and their adapter names so an installer can verify coverage. Operator-added ranges remain for routed camera VLANs; RTSP scanning can reach those networks, while ONVIF multicast discovery still cannot. A range larger than the existing 512-host safety limit is reported and skipped rather than allocating an unsafe address list.

**Verification.** Desktop lint, renderer production build, and focused system/network-sweep tests pass (9 tests). Still required before release: an installed-artifact scan on a machine with both wired and Wi-Fi venue networks, including a camera on each subnet.

## ADR-154 — Fixed glare is the main cause of lost ball tracking on glare courts; the still-site filter (v2) stays off until a glare-gated, longer-dwell version passes on fresh footage

**Date:** 2026-10-17 · **Status:** decided; nothing switched on · **Project:** pic-vision (PIC-226)

**Context.** Bounce finding passed on its first court (14 of 33 hand-labelled bounces, 42%) and collapsed on a second (c199a97c 9/26 s002: 4 of 36). On 2026-10-16 a chain of pre-registered tests asked why and whether a filter fixes it. All are in `EXPERIMENTS.md` 2026-10-16 (bounce chunk 2, discarded ball points, overlay review, glare removed before tracking, Test E, Test E2 and its follow-up).

**What was learned.**
1. **Fixed glare captures the tracker.** On the second court, four 20 px cells (a court reflection near (925, 652) and a white object on the back shutter near (1080, 280)) hold ~60% of all detections. Removing just those cells before tracking lifts bounces found from 4 to 10 of 36, with no labelled bounce on a removed cell.
2. **Without glare the current finder is near the bar.** A third, exhaustively labelled stretch (eda301d9 9/26 s000 min 2-6, 98 bounces, 0% glare) gives 34 of 98 (35%) against the 40% bar. The second court's failure was mainly glare, not zoom or the bounce rule.
3. **Glare can be removed dynamically, but slow balls look like glare.** Test E (tracklet-level stillness) removed only 41% of the glare because glare chained into "moving" tracklets. Test E2 (per-point stillness: >= 6 points within 12 px in +-90 frames, kept only on a straight moving path) removed 87% of it and all 8 known glare fake rallies, but also dropped 7% of detections on glare-free footage: soft bounces near the kitchen and a ball dribbling to rest. It failed its pre-registered bars: chunk 3 30 vs 34 (allowed 33), real field rallies lost 4 of 60 (allowed 3).
4. **On the worst glare court, part of today's rally recall is luck.** All 4 lost real rallies are on glare court 34fab44c (it lost all 4 of its real clips). In two, 44% of today's tracked path is glare; operator playback agrees ("half of the time the ring focuses on the wrong object"). One survives shifted to the IoU edge; one is unexplained. Clean field courts lost none.
5. **Method lessons.** Pre-register before labels exist and amend only before scoring (chunk 3 was amended twice: multi-ball practice, then the Tapo C200 camera de3d1953, which drops frames). Keep instructions to a reviewer fixed for the whole pass (the overlay review's 3-of-14 agreement came from wording drift). Labels across overlapping CVAT jobs can be duplicated; dedupe across job boundaries only.

**Decision.**
- `drop_still_v2` is **not** switched on, and neither is the fixed static mask. Production detection is unchanged.
- The glare finding is accepted as a main cause, and the slow-ball failure as the known weakness of a short-window still-site rule.
- The next version (Linear PIC-231), if pursued, must (a) apply only where glare is measured (static-cell share; 0% on 13 clean field courts vs 26-40% on glare courts), and (b) require a site to stay lit for minutes, not seconds, so a slow ball cannot qualify. It must be pre-registered and scored on footage not used in this work: all three labelled bounce stretches have now been used for diagnosis.
- Weak ball detection on court 34fab44c is a separate problem (detector yield), not something a glare filter can fix.

**Data kept.** Hand labels: `eval/labels/bounces/cvat_eda301d9_0925T0821_s000.json` (33), `cvat_c199a97c_0926T0538_s002.json` (36), `cvat_eda301d9_0926T0538_s000_120-360.json` (98). Code: `scripts/tracklets_first.py` (+ tests), `scripts/eval_tracklets_first.py`, `scripts/eval_tracklets_first_v2.py`, `scripts/check_static_removed_bounces.py`.

## ADR-155 — The Tapo C200 at PGC court 1 (camera de3d1953) is excluded from all new evaluation samples

**Date:** 2026-10-17 · **Status:** decided (operator) · **Project:** pic-vision (PIC-226)

**Context.** Across the two fresh, operator-judged samples (`EXPERIMENTS.md` 2026-10-13 fresh sessions, verdicts; 2026-10-17 Test L), 22 of 43 clips from de3d1953 were not rallies, against 3 of 27 on the other two cameras (eda301d9 1 of 17, c199a97c 2 of 10). de3d1953 has no fixed glare (0% static-cell share on all 22 scale sessions), so detector noise from glare does not explain it. The camera is also the one that drops frames (it failed the decode guard and had to be re-encoded, which duplicates frames and distorts speed; bounce chunk 3b was abandoned for this) and has no manual shutter control (ADR-002 context). The operator's reasons for its bad clips were mostly real play that is not a point: warm-ups, practice, failed serves.

**Decision (operator).** No new test sample, labelling chunk or tuning pool uses footage from de3d1953. New sampling scripts filter sessions through `scripts/footage_rules.py` `usable()` (tests in `tests/test_footage_rules.py`).

**What this does not change.**
- Past experiments keep the footage they were registered with; their recorded numbers are not re-scored without it. Any "without the Tapo" re-reading of an old result is post-hoc and must say so.
- Production is untouched: if PGC keeps recording court 1 on this camera, its sessions still get reels, and their quality is no longer measured by our tests.

**Caveat.** Camera and day are confounded: every judged de3d1953 clip is from 2026-09-25 and every other judged clip from 2026-09-26. Part of the junk may be that day's play (more warm-ups and practice) rather than the camera. Removing the camera also removes most 09-25 footage from future samples, so warm-up and practice clips will be rarer in tests than they may be in real use.

## ADR-156 — Paddle hits are not found from the ball track alone; a track-turn hit finder is not pursued further at the current track quality

**Date:** 2026-10-19 · **Status:** decided (from a pre-registered test) · **Project:** pic-vision (PIC-226)

**Context.** The first exhaustive hit marks (two minutes of PGC chunk 3c, 44 hits) showed that the ball detector sees about half the hits at contact, and almost none on the near side. A finder for sharp turns and speed-ups in the tracked path, developed on minute 1 (7 of 22 hits), found 2 of 22 on the held-out minute 2, with 2 of 27 picks right (`EXPERIMENTS.md` 2026-10-19 hit turn finder).

**Decision.** No more tuning of rules on the ball track to find hits. Hit finding is reopened only through (a) a better ball track near contact (the ball is lost or jumps exactly where the paddle meets it), or (b) a player cue that doesn't need the ball (wrist position, arm-swing timing), tested against the exhaustive hit marks in `eval/labels/hits/`.

**What this does not change.** The bounce finder and the court-zone result (`EXPERIMENTS.md` 2026-10-18 zone test) are unaffected. Wrist proximity stays a live but weak cue for sorting hit from bounce (AUC 0.83, below its bar).

**Caveat.** Two minutes of one camera, tile-arm detections. A better detector could change the ceiling; this decision is about rules on today's track.

## ADR-157 — Paddle-hit candidates come from arm swings (pose wrist speed), checked against the ball track

**Date:** 2026-10-19 · **Status:** decided (from pre-registered tests) · **Project:** pic-vision (PIC-226)

**Context.** Hits can't be found from the ball track (ADR-156). A wrist-speed swing rule passed on held-out minute 2 (narrowly) and replicated on minute 3. Adding a ball check (ball in play, ball not seen far from the swinger) passed all five checks on held-out minute 3: 18 of 27 hits, near side 7 of 12, 56% of picks real (`EXPERIMENTS.md` 2026-10-19 arm-swing and swing + ball entries).

**Decision.** The hit finder is `scripts/eval_swing_ball_hits.py`'s rule: yolov8x-pose wrist-speed swings, kept when the ball is in play and not far from the swinging player. Further hit work (hit counts, shot timelines, hit-vs-bounce sorting) starts from these candidates, not from the bounce finder's boxes or ball-track turns.

**What this does not change.** It is still a research rule (scripts/), not in the reel pipeline. Wrist proximity for sorting bounce boxes (2026-10-18) is superseded as the main route but not retested.

**Caveat.** One court, one session, three minutes, one operator, tile-arm detections. Running full-frame pose on every frame costs GPU time not yet measured against the reel budget. Next checks: another court (glare court c199a97c) and production detections.

**Update 2026-10-19.** Both next checks done and passed (`EXPERIMENTS.md` 2026-10-19 production-detections and second-court/glare entries): production detector 36/71 hits (51%, precision held); glare court 16/29 (55%), all four pre-registered checks. The finder generalizes across both courts at this venue; recall tracks detector quality. Still one venue; a different venue is untested.
## ADR-158 — Exclude the frame-dropping Tapo court-1 camera and coaching/drill sessions from serve/eval samples (consolidates and extends ADR-155)

**Date.** 2026-10-23

**Context.** The first near-side serve-review pass (CVAT project 17) was built from
three PGC sessions and two turned out to be unusable footage that no filter caught:
- `c6a9136a` ("PGC - Court 2") is a **coaching / ball-feeding drill** — balls
  scattered across the court, a coach feeding from a cart, no real serves.
  Confirmed by eye and by Jev (11/13 of its clips scored practice/not_play,
  mean "real" 0.12 vs >0.5 for games sessions).
- `499ed4b8` ("PGC - court 1") is the **Tapo C200**, which drops ~1/3 of its
  frames (frozen/duplicated to hold 30fps CFR), so the serve is unwatchable. A
  frame-drop audit (mpdecimate on a 30s mid-slice) then showed **all three
  "PGC - court 1" recordings** — `499ed4b8`, `52f4de24`, `72852da9` — have the
  same 32–33% frozen-frame signature; every other PGC camera measures 0%. They
  are the same camera, different recordings.

ADR-155 already decided to exclude this Tapo ("drops frames, no shutter control")
but (a) named only one recording of it, `de3d1953`, missing the three above, and
(b) **was never merged** — it is stranded on the local `feature/bounce-labelling`
branch, so `footage_rules.py` was absent from the active tree and nothing was
enforced. That is the direct cause of both leaks.

**Decision.** Bring `footage_rules.py` onto the active branch and extend its
exclusion set to the complete Tapo court-1 recording list plus the drill session
(`EXCLUDED_CAMERAS` ∪ `EXCLUDED_TAPO` ∪ `EXCLUDED_DRILL`), and **wire `usable()`
into `propose_serves.py`** so excluded footage can never become a serve
candidate. `usable()` stays a pure string match (no video I/O) so it is cheap
per candidate. New footage is vetted before entering a sample by the frame-drop
audit (>15% frozen ⇒ Tapo-class) and a games-vs-drill check (Jev or a quick
watch). This supersedes and consolidates ADR-155; when `feature/bounce-labelling`
is reconciled, its `footage_rules.py` is the subset and this one wins.

**Consequences.** The near-serve set was rebuilt on clean games sessions
(`7358ef3f`, `3e1caf84`, `a96cbae3`). Note the **far**-serve ground truth
(EXPERIMENTS 2026-10-23) was partly on this Tapo: far serves 13/15 (`499ed4b8`)
and 27/28 (`72852da9`), and the whole `52f4de24` not-serve cluster — those
numbers carry a frame-drop caveat (the clean session `365c798c` showed the same
depth pattern independently, so the depth-floor finding itself stands). Other
sample-builders (`eval_*`, labelling-chunk scripts) should route their session
lists through `usable()` too; this change only wires the serve proposer.

**Verification.** `tests/test_footage_rules.py` asserts the Tapo court-1 and
drill prefixes are excluded and clean games sessions pass; `make test` green.
Re-running `propose_serves.py` drops `c6a9136a`/`499ed4b8`/`52f4de24`/`72852da9`
from the candidate set.

## ADR-159 — The ball-detection bottleneck is input resolution + fps (pipeline downscaling), not the detector; fix the input, keep TrackNet

**Context.** Far serves and the 2nd shot (serve return) are missed because the ball
blacks out at its fastest, deepest moment. We investigated whether this is a detector
limit, an fps limit, a resolution limit, or an optics wall (EXPERIMENTS.md 2026-10-25).

**Findings / decision.**
- **Keep TrackNet.** Its multi-frame motion model is why the ball is findable at all;
  TrackNetV3 (fabricates trajectory, [[project_tracknetv3_evaluated_not_adopted]]) and
  single-frame YOLO (retired to `archive/`) are both worse. The detector is not the problem.
- **The bottleneck is the pipeline's own downscaling**, in two independent stages:
  - *temporal* — `CFR_FPS=30` (pod_driver.py) discards half of the 60fps capture; the
    fast-ball blackout happens at the fps we throw away.
  - *spatial* — the full 1920-wide frame is downscaled to TrackNet's 512 input (3.75×),
    shrinking the far ball from ~9px native to ~2.4px, below reliable detection.
- **Not an optics wall for the median far ball:** measured ~9px native at 1080p. The
  signal is at the sensor; inference destroys it. (Sub-5px fastest balls ARE a residual floor.)
- **Fix at the input stage, not the detector:** (a) aspect-correct far-court tiling
  (SAHI done right — a naive non-16:9 crop distorts and *hurt*, 5% vs 18%), and/or
  (b) retrain TrackNet at a higher input resolution (keeps 9px as 9px); plus (c) stop
  forcing 30fps where it matters.
- **Recommended next increment:** aspect-correct far tile + 60fps on serve/rally-start
  windows only (~10% cost), with a **gated merge** (only-when-full-frame-blank +
  trajectory-continuity + drop-above-baseline) — NOT a blind union, which adds ~30%
  stand phantoms during near play.

**Consequence.** Far-serve / 2nd-shot recovery is a **pipeline change** (`pod_infer.py`
input handling + `pod_driver.py` fps), not a camera change or detector swap. Scoped,
not built. Links EXPERIMENTS.md 2026-10-25.

**⚠ Correction (2026-10-26) — footage provenance + the fps leg.** The "PGC 1080p@60" footage
cited in this ADR and its EXPERIMENTS entry was actually **a pro match downloaded off YouTube**
(`sample-clip.mp4`), not the PGC camera (verified: Google/Lavf download signature; the real PGC
recordings are 30fps 1080p `.mkv`). Two consequences: (1) **the fps/temporal leg is downgraded** —
PGC records 30fps natively, so "the pipeline throws away 60→30fps" is not a production reality; the
fps gain needs a camera actually capturing >30fps, which PGC does not. The ADR's **spatial**
(1920→512 resolution) leg is unaffected and remains the load-bearing finding, validated on brickwall
(a real camera). (2) **The far-tile is NOT yet validated on real PGC footage** — only on brickwall
(720p) and the downloaded 1080p match; the behind-baseline PGC camera (30fps) is untested. The
decision (fix the input resolution, keep TrackNet) stands; "fps" in the headline should be read as
"only where the camera captures >30fps." See EXPERIMENTS.md 2026-10-26.

**Scope note (end-to-end check, 2026-10-25).** The merged (full + far-tile) track was run
through the real downstream crossing logic: it adds far-side track points but **no new
net-crossing** — the 2nd shot's crossing already comes from the near-side ball, so the
coarse rally detector was never actually missing it. The "missed 2nd shot" is an
**overlay / hit-attribution** gap (the marker needs the ball AT the far contact). So this
fix buys serve/analytics/**per-shot-overlay** quality, with **zero value to the core reel**
— build only when serve-based features are scheduled. (EXPERIMENTS.md 2026-10-25, "End-to-end check".)

## ADR-160 — Opt-in occlusion bridge: hold a rally open across near-kitchen ball occlusion

**Date.** 2026-10-26

**Context.** Clips that open mid-rally (serve cut off) were traced, by chart and operator playback, to the near-side
ball being hidden by the near players at the kitchen during dinks. The tracked ball is only ever seen on the far side,
no crossing is counted, the 3 s gap (ADR-048) expires, and the serve's crossings become a sub-6 group that is dropped.
Tried and rejected the same day (EXPERIMENTS.md 2026-10-26): re-attaching dropped fragments (playback 4 better / 12
worse), a pose swing-based serve anchor (6/17 vs today 10/17), a broad "ball seen moving" keep-alive (merged points,
2 → 9), and trimming slow bridged pieces (cost real points to fix a cosmetic toss tail).

**Decision.** Add `src.ball.occlusion_keepalive_times` and a separate `cluster_crossings_keepalive`. The original
`cluster_crossings` is untouched, so the flag-off path runs unchanged code. This matters because merging to `main`
ships pod code to production via `pod-deps.yml`, with no staging step. A keep-alive
fires when the ball was last seen on the far side within 80 px (at 1920 px wide, scaled by frame width) of the net
line, moving toward it, is unseen for 0.2-2.0 s, and reappears on the far side. Keep-alives hold a burst open across
the gap but never count as crossings, never set a rally's start or end, and never form a rally alone. Exposed as
`detect_candidates(..., occlusion_bridge=False)` and `scripts/rank_and_reel.py --occlusion-bridge`. **Default off**;
the cloud pod path is unchanged.

**Evidence.**
- Held-out PGC (7 clean sessions, rule frozen before running): 12 clips changed. Operator playback: 4 serves recovered,
  6 real points that today's version drops, 1 correct merge, 1 bad (a 12.7 s backward move that pulled in a prior point).
- Labeled non-PGC at IoU≥0.5, production entry point:
  - brickwall 0.70/0.63 → 0.86/0.73
  - brickwall-SEMI 0.77/0.63 → 0.84/0.71
  - pb_draft_cup 0.86/0.56 → 0.82/0.53 (one rally gains a 6 s toss-back tail and falls under IoU 0.5)
  - IMG_7744 0.65/0.20 → 0.61/0.23
  - IMG_7743 eval (pre-bump, prototype run) recall 0.74 → 0.79, quality-1 7/10 → 9/10

**Consequences / not decided.**
- Known costs: an occasional toss-back tail on a clip's end, and rare backward over-reach.
- A backward-move cap was considered and left out: the only evidence is one bad case (12.7 s) against a good one
  (10.6 s, eda r17), too thin to pick a number.
- Top-10 reel picks change by 0-3 per video without adding highlight-worthy rallies, so the ranker, not detection,
  is now the limit on reel quality.
- Turning it on in the pod path is a separate decision (needs a reel-level watch on new sessions).

## ADR-161 — Keep badge pose inference batch size at 8

**Date.** 2026-10-30

**Context.** Production pose/badge work takes roughly 2:40 per 5-minute part. Since inference dominates and the RTX 2000 Ada had spare VRAM, larger inference batches looked like a low-risk way to shorten that stage.

**Decision.** Keep `src.pose.pose_video` at batch size 8. Do not raise it to 16 or 32 as a speed optimization: on the production RTX 2000 Ada, batch 16 was indistinguishable from batch 8 in throughput, while batch 32 was slower and changed one detection on the measured rally windows.

**Evidence.** Three repeated runs per batch size on the production TorchScript model and a 2,353-frame blind rally-window sample: batch 8 averaged 22.96 fps; batch 16 averaged 23.00 fps (0.2% faster, within run variation; same badge summary); batch 32 averaged 22.21 fps (3.4% slower; one frame's person count and the badge output hash changed). See `EXPERIMENTS.md`, 2026-10-30 “Pose inference batch size”. This is limited to the tested GPU, model, footage, and current 736×1280 input shape.

**Consequences.** Batch-size tuning is not a useful route to lower pose time on this card. The remaining untested compute lever is reducing pose input resolution; because this affects detections and badge measures, evaluate it against the blind badge set before changing production.

## ADR-162 — Keep production pose weights and input size pending blind badge validation

**Date.** 2026-10-30

**Context.** The production pose stage takes about 2:40 per 5-minute part. ADR-161 ruled out a batch-size increase. This experiment measured a reduced input size and a smaller pose model on the same RTX 2000 Ada.

**Decision.** Keep the production YOLOv8x-pose at 736×1280 for now. Do not deploy the faster variants until the full blind brickwall badge comparison passes. Treat YOLOv8x at 640×1120 as the leading candidate for that check: it was 1.36× faster on the sample. Do not select YOLOv8n on this evidence; its much larger speed gain came with substantial pose-output and badge-measure drift.

**Evidence.** On seven blind-labeled IMG_7743 rallies (2,353 posed frames), x at 640×1120 reduced mean time from 102.6 s to 75.6 s, while matched keypoints shifted 2.44 px on average and the raw measures changed (63 vs 62 swings, 6 vs 7 serve windows). YOLOv8n at 736×1280 was 4.26× faster but shifted matched keypoints 6.46 px on average, produced 60 swings, and changed the kitchen-share measurements; at 640×1120 it produced 57 swings and nearly erased two kitchen-share measurements. No variant produced an award candidate on this small sample, so award parity was not tested. Full details are in `EXPERIMENTS.md`, 2026-10-30 “Lower pose input and smaller model”.

**Follow-up.** Re-run the full blind brickwall badge evaluation for x at 640×1120, including the final session-level `decide()` output. Keep the current production path unless that held-out run shows acceptable pose and badge results.

## ADR-163 — Keep badge pose input at 736×1280; reject 640×1120

**Date.** 2026-10-30

**Context.** ADR-162 left reduced-resolution YOLOv8x as a candidate pending full-session badge validation, because the seven-rally speed sample had no award candidates.

**Decision.** Keep the production YOLOv8x-pose model at 736×1280 and batch 8 for badge inference. Do not deploy the 640×1120 variant: it changes session-level badge results despite running about 27% faster.

**Evidence.** On the complete blind brickwall session, both conditions processed the same 27,329 frames across 42 detected rallies. Production took 1,187.3 s and awarded three badges. The reduced-size variant took approximately 868 s and awarded four; only Quick Hands remained at the same rally, while Hardest Swing and Kitchen War moved to different rallies and a new Killer Shot appeared. Kitchen-share measurements also changed materially. The candidate time is estimated from its final progress sample; its exact terminal timing was not retained. Full results and limitations are in `EXPERIMENTS.md`, “Full blind brickwall badge comparison: YOLOv8x at 640×1120”.

**Consequences.** The 640×1120 speedup is not acceptable for the current badge behavior. Further pose-time reductions must preserve full-session award locations on blind footage, or change the product's badge-quality requirement explicitly before deployment.

## ADR-164 — Select YOLOv8n for a speed-first production rollout

**Date.** 2026-10-31

**Context.** ADR-162 and ADR-163 kept the production YOLOv8x model because smaller variants change pose measurements and may change badges. The operator has since made player wait time the priority and explicitly requested YOLOv8n for production after reviewing the staging replay with audio.

**Decision.** Use YOLOv8n-pose at 736×1280, batch 8, for production badge measurement. This supersedes ADR-162's model choice and ADR-163's requirement to retain YOLOv8x, while keeping the 736×1280 input shape. Badge behavior may differ from the previous model; do not present the rollout as badge-equivalent.

**Evidence.** On the seven-rally blind sample, YOLOv8n was 4.26× faster in pose inference than YOLOv8x but changed keypoints and raw badge measurements (ADR-162). The staged five-part shared-session replay completed all ten vertical highlights with audio 1:52 after footage ended. All five parts completed without retries, but that one replay is not a controlled production latency or badge-parity study; see `EXPERIMENTS.md`, 2026-10-31 audio replay.

**Follow-up.** Watch production end-to-end wait and badge outcomes after rollout. Revert to the prior pod-code pointer if the faster model causes unacceptable badge results or reliability issues.

## ADR-165 — Adopt one canonical schema per label kind; stop inventing a shape per tool

**Date.** 2026-11-03

**Context.** A 2026-11-03 audit (triggered by checking whether the Court 3 ball-model fine-tune's labels could be trusted) found rally presence/quality tracked by three independent, disagreeing systems (`label_web.py`, a scratchpad `labels.json`, CVAT's `scale-dropped-review`), and every other label kind — bounce, hit, serve — exported from CVAT in its own ad-hoc shape (nested `bounces`/`hits` arrays, no stable id, no explicit time origin, no provenance). `sessions.jsonl` and `FOOTAGE_INVENTORY.md` went stale because nothing generated them from the label files themselves. Separately, and worse: `label_web.py`'s grade pass can run `rallies.splice()` and delete a presence row outright when a candidate is judged not a rally, with no record — a direct violation of the project's own two-layer-labeling rule.

**Decision.** One schema per label kind, not a database and not a single file: `eval/labels/<kind>/<source>.jsonl`, each row sharing an envelope (`id`, `time`, `provenance`) and a kind-specific payload. Full spec in `TECH_SPEC.md` §11.5. Rally presence and rally quality are split into two separate files linked by `id`, so a quality verdict of "not a rally" is a normal row in the quality file, not a deletion from the presence file. Any collection surface — CVAT, an extended `label_web.py`, a one-off scratch tool — may keep existing as long as it writes this shape.

**Consequences.** This is a schema for *new* labels going forward; existing files (`eval/labels/bounces/*`, `eval/labels/hits/*`, the per-session rally `.jsonl` files, `sessions.jsonl`) are not migrated by this decision alone — each either gets a small adapter script or is read as a legacy format until it's next touched. `sessions.jsonl` and `FOOTAGE_INVENTORY.md`'s per-source table are intended to become generated output of a script over `eval/labels/**/*.jsonl`, not hand-maintained — not built yet.

**Follow-up.** Add a schema-validation test under `tests/`; extend `label_web.py` with a generic item/label mode built on this schema and fix the grade-pass deletion bug as part of that; write the generator that replaces `sessions.jsonl`/`FOOTAGE_INVENTORY.md`. See `progress/11.03 progress overview.md` for the full priority list.

## ADR-170 — A network shortfall never blocks recording; only a camera set below 25 fps does

**Date:** 2026-11-09 · **Status:** console part merged (pic-vision-cloud-console #28, 2026-11-09); desktop part in pic-vision #57, reaches venues with the next desktop release. Amends ADR-131 and ADR-087.

**Why.** The desktop measures a camera's frame rate from one 5-second probe, refreshed every 10 minutes, and that measurement decided the block. A Wi-Fi blip during the probe on a camera set to 30 fps refused recording and calibration until the next probe, booked sessions included (operator report). The console's Start button used the same rule.

**Decision (operator).** Block only a camera whose *setting* is below 25 fps: an ONVIF camera reporting a setting under 25 (unless what arrives is at least 25), or a camera that reports no setting (RTSP) whose measured rate is under 25. A camera set correctly whose frames arrive below 25 records, with a network warning that says such parts may not be processed. The pod's whole-recording check (`src/video_quality.py`: refused when more than half of it is below 25 fps) stays the gate for a real drop. The console's notification bell still raises it (as a network warning, not a block) whenever under 25 fps is arriving from a camera set correctly; 25-28 fps stays off the bell. Silencing single blips would need a probe history the console does not store (a new column), left as a follow-up.

**Measuring schedule (same day, operator).** The first 5-second probe after a camera is added or the app starts can land while the stream settles, and it stood for 10 minutes, exactly when someone is about to record. Now (`desktop/electron/cameras/measureSchedule.js`): 15-second probes; re-measured at every 60-second check-in for the first 10 minutes after an add or app start, then every 10 minutes; a start that the stored reading would refuse gets one fresh probe first, and a start that would go ahead is not delayed. Staging caught a first version measuring every other check-in (a reading stamped at the end of its probe was 45 s old at the next one); the settling limit is 30 s.

**Staging end to end, 2026-11-09** (fix branch app paired to the staging console, two RTSP test cameras streaming a brickwall clip at 15 fps): the camera reporting no setting showed "Frame rate too low" and the console's Start was disabled; the camera stored as set to 30 showed "Low frame rate", the console's Start was enabled, and the operator's Start (14:36:49 UTC) recorded within 2 s, a 41.5 s file at 15 fps, stopped cleanly; the bell listed both with the agreed wording (operator). Re-measures at 14:34:58, 14:35:56, 14:36:58, paused while recording. Desktop suite 397/397, including `frameRate-recording.test.js` (real probe, real ffmpeg; its set-to-30 case fails on the old rule).

**Checked.** Desktop `npm test` 385/385 (3 of the new tests fail on the old rule); console frame-rate and notification tests 17/17; the console suite's one failure (`nextPartEnv`, reads `pod_driver.py` from a sibling checkout path) fails the same way on `origin/main`. Real recording path, 2026-11-09: the app's own `startRecording` against a local RTSP test stream sending 15 fps (brickwall clip; measured 15.0 by the app's probe): camera set to 30 now records (a 14 s file, with the network warning), where `origin/main` refused it; camera set to 15 and an RTSP camera at 15 are refused on both; 30 fps records on both.

## ADR-171 — The desktop app speaks English and Traditional Chinese, default Traditional Chinese

**Date.** 2026-11-11

**Context.** The venues using the desktop app are in Taiwan; the app was English only. The operator decided the desktop app and the cloud console are both bilingual, and that they reuse the player share page's approach (pic-vision-reel `lib/i18n.ts`): our own two string tables, no i18n package.

**Decision.** `desktop/electron/i18n/` holds the dictionaries (one file per screen area, English and Traditional Chinese side by side), `t()`, `pickLang()` and `missingKeys()`. It is Electron-free so the main process and the Vite-built renderer share it. The language is the operator's saved choice, else the system language (`app.getLocale()`; any Chinese is Traditional, anything we don't have is Traditional Chinese), and is saved in the app's settings (`language.json`, via `electron/language.js`). The renderer holds it in a React context and switches in place, with no reload; the switch is in the sidebar, on Settings, and on the sign-in screen. The main process translates its own wording (tray menu, file dialog, scan/settings validation errors) with `tm()`, and the tray redraws on a change. Not translated, on purpose: camera names and anything the operator typed, and the Log's event text (a record that support reads in the same words).

**Consequences.** `npm test` fails if a key is missing from either language, a placeholder differs between them, the code uses a key that doesn't exist, or a key is no longer used. Code that produces words (`cameraView.js`, `heartbeatStatus.js`, `ipcError.js`, `frameRate.js`, `networkPresence.js`) takes the translator as its last argument and defaults to English, so its logic tests are unchanged. Error text that other code matches on (e.g. the address refusals in `store.js`, "Sample clip file is missing") stays English in main; the screen maps it to a translation. The Chinese wording was written by the model and has not had a native-speaker pass: have the operator read it before a release.

## ADR-172 — Replace YOLOv8n-pose with the free pose model (YOLOX + RTMPose-s, hit_finder_v1) in production

**Date:** 2026-12-07
**Status:** Accepted (operator to confirm the release)

**Context.** Production pose is YOLOv8n-pose (Ultralytics, AGPL-3.0). Running it as a SaaS needs an Ultralytics Enterprise License. The free path (YOLOX-m + YOLOX-s person detection, RTMPose-s keypoints, Apache-2.0; hit_finder_v1 retrained on its output) failed earlier checks without the ball rule, passed check 4 with it on re-used hours (51 vs 53 whole points), and needed a confirmation on fresh recordings run by the real pipelines.

**Decision.** Ship the free pose model in production, through staging first. Check 5 (EXPERIMENTS 2026-12-07) passed its pre-registered bar on 8 fresh play sessions: whole points 65 vs 62, not-a-point 12 vs 15.

**Consequences.**
- Removes the AGPL dependency from the reel pod once the YOLO path is deleted.
- The 3 model files must be in the production pod-model bucket before the merge to main.
- Speed: a 5-min 720p part took a median 259 s on the workstation RTX 2000 Ada with 2 parts in parallel. Cloud GPU timing is to be watched after release.
- Rollback: revert the merge (pose falls back to YOLOv8n-pose + hit_finder_v0).
