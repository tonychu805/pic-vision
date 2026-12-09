# Footage & label inventory

What raw video and hand labels exist, what's labeled, and what's actually
been used to train or fine-tune a model. Kept separate from `RND_REVIEW.md`
(which synthesizes what experiments have *concluded*) — this tracks what
*material* exists to run experiments on, independent of any conclusion.

**Maintain this alongside the data, not after the fact.** Update it in the
same change that adds a video under `videos/`, adds or extends a label file
under `eval/labels/`, or uses footage as fine-tune training input. A stale
row here is worse than no row — if you're not sure a change affects this
file, check before assuming it doesn't.

**Last updated:** 2026-11-02 (initial pass, this session).

## Raw video sources

| Source | Length | Labels in `eval/labels/` | Used in a fine-tune? |
|---|---|---|---|
| `videos/raw/IMG_7743.MOV` | 67.3 min | Exhaustive — prebump (42) + postbump (53) + gaps (1+21+181) + base (33) | No |
| `videos/raw/IMG_7744.MOV` | 38.9 min | Exhaustive — 75 rows + gaps (10) | No |
| `videos/raw/IMG_7893.MOV` | 43.0 min | Partial — 3 of 6 ~300s windows (37 rows); no full-video pass | No |
| `videos/raw/IMG_7894.MOV` | 34.9 min | **None** — largest fully-unlabeled asset by duration | No |
| `videos/raw/Brick-Wall--Mid-Atlantic.mp4` | 21.6 min | None (only a calibration file) | No — held out as the fine-tune's regression check |
| `videos/raw/brickwall_pro_series_finals.mp4` | 25.2 min | None | No |
| `videos/raw/brickwall-SEMI.mp4` | 16.3 min | 38 rows | **Yes** (pseudo-labeled, not via these hand labels) |
| `brickwall_30fps` (derived clip) | — | 49 rows + 2 QC passes | **Yes** (pseudo-labeled, not via these hand labels) |
| `videos/raw/pb_draft_cup_latino_vs_malloymo.mp4` | 10.4 min | 34 rows | No |
| `videos/raw/archive/IMG_7652.MOV` | 13.0 min | 9 rows | No |
| `videos/raw/archive/IMG_7655.MOV` | 9.4 min | 36 rows | No |
| Austin Open broadcast | 44.6 min | 3 rows (one hand-carved rally only — see "Broadcast footage" below) | No |
| PPA Atlanta 2023 broadcast | 5.0 min | None | No |
| PGC Sept field test (7 camera dirs, only 3 have footage) | ~12.8 hr (extrapolated from segment counts) | None PGC-specific | No |
| PDSC Court 3 field test, 2026-11-01 (5 sessions) | ~5.1 hr (extrapolated) | 2026-11-01 labels: 91 ball marks, 300 dot labels, 29 rally verdicts, 16 cut times, 13 top10/badge grades | N/A — this is the fine-tune's *target* domain, not training input |

**Totals:** `videos/` is 60 GB across 327 video files. `eval/labels/` has 26
`.jsonl` files totaling 1,148 labeled rows — roughly 11 are exhaustive/primary
passes, the other ~15 are partial or derived (gap-reviews, blind-consistency
subsets, quality-check passes, cut-times, badge grades).

## CVAT ball-bounce labels (PGC, previously missed by this doc)

Six CVAT projects (`bounce-pilot-pgc`, `bounce-chunk2-pgc`, `bounce-chunk2-overlay`,
`bounce-chunk3-pgc`, `bounce-chunk3b-pgc`, `bounce-chunk3c-pgc`; project ids 2, 7, 9,
10, 11, 12; 2026-10-14 to 2026-10-16, predating the serve/hit CVAT work) hold **200
hand-labeled ball-bounce points across 36 tasks**, all PGC footage. Each is a single
`points`-type CVAT track with exactly one shape — i.e. a sparse event mark (where does
the ball bounce, at one frame), not a continuous per-frame tracked trajectory. Real,
usable ball ground truth, but it answers "where did it bounce," not "where is the ball
in every frame" — the latter is what a TrackNet fine-tune's training samples need, and
CVAT's track-interpolation feature (keyframe + auto-fill between) has never been
exercised for that denser need. See the labeling-efficiency note below before assuming
this closes the dense-tracking gap.

**`bounce-chunk2-overlay` (project 9, 14 tasks) has 0 annotations** — appears to be a
reference/overlay set, not a labeled one; don't count it as ground truth without
checking what it actually contains first.

## Labeling-efficiency experiment: sparse-keyframe interpolation accuracy

Tested whether marking every Nth real ball position and linearly interpolating the
rest (CVAT's track-interpolation workflow) would be accurate enough for ball-position
training data, using the 34 real (non-null) hand marks in `pdsc_court3_20261101_ball_marks.jsonl`'s
`seq9` sequence (frames 7410-7587, ~6s, Court 3 part 9) as ground truth — holding out
the skipped marks and measuring interpolation error against them:

| Keyframe spacing | Mean error | Worst error |
|---|---|---|
| Every 2nd real mark (~0.2s) | 10.1px | 38.3px |
| Every 3rd real mark (~0.3s) | 13.5px | 53.2px |
| Every 5th real mark (~0.5s) | 28.3px | 100.2px |

These are full-frame pixel errors; TrackNet trains against a filled disc of radius 3
on a 512x288 grid, so even the best case here (38px worst-case at 2x spacing) is
several times that radius once scaled down — enough to place the training target
off the real ball, concentrated at exactly the moments the ball changes direction
sharply (bounces, hits), which matter most for rally/crossing detection. **Fixed-
interval keyframing is not accurate enough even at modest spacing.** The efficiency
gain CVAT's interpolation could still offer: keyframe densely at direction changes
(bounces, hits) and sparsely during smooth flight between them, rather than a fixed
stride — matching how the ball actually moves instead of a uniform sampling rate.
Not yet tried in practice; this was a retrospective accuracy check against existing
labels, not a timed labeling session.

## Broadcast / multi-camera footage — rejected as training input

Edited broadcast matches (PPA Atlanta, Austin Open) measured 19-25 hard scene
cuts per 3-minute window, versus 0 for a real fixed camera. This pipeline's
calibration assumes one camera holding one angle for the session's duration;
a mid-rally camera cut breaks that structurally, not just makes it harder.
See `videos/raw/archive/README.md`. The one survivor (`austin_rally2.jsonl`,
one hand-carved continuous rally) is dev scaffolding, not training-scale data.

This does **not** apply to a full match recorded continuously by one fixed
camera, even if YouTube-sourced — that has no structural objection, just the
usual calibration + exhaustive-labeling overhead any new source needs.

### 2026-11-17 — Excluded: `brickwall_reffling_vs_hall_{1080p,720p}_30fps.mp4`

**Never use for detection, rally, top-10 or training work** (operator, 2026-11-17). One fixed camera,
but the video is **already edited down to the rallies**: the dead time between points is cut out, so
finding rallies is trivially easy and nothing can be learned about false clips. Spotted after a
720p-vs-1080p staging test on it (voided, `EXPERIMENTS.md` 2026-11-17). The files stay in
`/mnt/storage/pic-vision/videos/`; the calibration on branch `exp/brickwall-720-vs-1080` is unused.
Check a new source for edits (missing dead time, jumps in the clock or score) before using it.

## Model weights

`weights/` in this checkout holds only a `clip/` subdirectory (unrelated CLIP
model). **No TrackNet `k14` checkpoint and no fine-tune output exists locally**
— both are referenced in code/docs (`scripts/pod_infer.py`, `scripts/finetune_tracknet.py`)
but live on the pod/R2, not in this git checkout. Anyone picking up fine-tune
work needs to pull `weights_k14_epoch19` and, if reusing it,
`weights/pdsc_court3_ft_e2_20261101.tar` from wherever they're actually stored
before anything here is reproducible.

## Known gaps (as of this writing)

- **Hand-verified ground truth sits unused for training.** The one fine-tune
  attempt (`EXPERIMENTS.md`, 2026-11-01) trained on *pseudo*-labels (cached
  detections from the original detector) cut from `brickwall-SEMI` and
  `brickwall_30fps` — not the real hand labels that already exist for those
  two videos, and not any of the hand-labeled material on IMG_7743, IMG_7744,
  IMG_7652, IMG_7655, or pb_draft_cup, none of which has ever been used as
  fine-tune input.
- **IMG_7894** (35 min) has no labels at all and has never been touched.
- **No minimum labeled-sample count is documented anywhere** for what a
  credible fine-tune needs — checked `scripts/finetune_tracknet.py` and
  found no such guidance.
- **Recall has never been measured** on any fine-tune attempt — every
  `EXPERIMENTS.md` entry on the 2026-11-01 fine-tune says so explicitly.

## 2026-11-07 — Training/test split decided by the operator (progress/11.07)

- **IMG_7744: offered for training** (operator, 2026-11-07). First use: between-point "no ball" frames where a model dotted players near the net (`eval/labels/ball_negatives/img7744/`, operator-checked via `label_ball_web.py /check/`, answers `eval/labels/ball_negatives/img7744.jsonl`). It no longer counts as an unseen test video (rally or ball level) for any model trained after this.
- **brickwall_30fps / brickwall_semi: already seen** by every Court 3 recipe (pseudo-labels in `/mnt/fast_scratch/ft_data`); not a clean test for those models.
- **Clean test videos (rally level):** pb_draft_cup (34 rallies), IMG_7743 (locked final test). **IMG_7893 excluded** (operator, 2026-11-07: calibration and camera placement wrong); IMG_7894 kept as test footage (operator, 2026-11-08).
- **Clean test windows (ball level):** IMG_7894 (4 windows, kept by the operator 2026-11-08; IMG_7893's 4 dropped), PGC cameras c199a97c and eda301d9 (10 windows). PGC training frames, if taken, come from the third PGC camera only.
- **Court 3:** excluded from evaluation for now (operator, 2026-11-07).
