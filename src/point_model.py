"""P(real point) for a rally clip: the frozen point model v1 (EXPERIMENTS.md 2026-12-09).

Fourteen features, computed exactly as the offline features the model was trained on
(pic-vision-scratch warmup-fresh/clf/features.py), from what the pod already has:
- ball: every TrackNet blob at heat 0.2 (pod_infer --blobs-out), in calibration pixels;
- players: the hit finder's whole-frame poses ({str(frame): [{"court": [x, y], ...}]});
- Jev's verdict on the rally.
Court coordinates are feet: 20 x 44, net at y = 22.
"""
import csv
import json
import math
import os
from collections import defaultdict

import numpy as np

WEIGHTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "point_model_v1.json")
FPS = 30.0
POSE_STEP = 6          # every 6th clip frame, as trained
BLOB_MIN_CONF = 0.5
_model = None


def on_court(x, y):
    return -3 <= x <= 23 and -3 <= y <= 47


def load_blobs(path, H):
    """{frame: [(conf, court_x, court_y)]} for blobs of conf >= 0.5 on or near the court."""
    frames = defaultdict(list)
    with open(path) as f:
        for b in csv.DictReader(f):
            conf = float(b["Conf"])
            if conf < BLOB_MIN_CONF:
                continue
            q = H @ (float(b["X"]), float(b["Y"]), 1.0)
            cx, cy = q[0] / q[2], q[1] / q[2]
            if on_court(cx, cy):
                frames[int(b["Frame"])].append((conf, cx, cy))
    return frames


def clip_frames(start, end):
    """(first part frame, frame count) of a clip cut from start to end seconds."""
    return int(round(start * FPS)), max(int(round((end - start) * FPS)), 1)


def ball_features(blobs, first, n):
    frames = {f - first: p for f, p in blobs.items() if first <= f < first + n}
    track = sorted((f, max(p)[1], max(p)[2]) for f, p in frames.items())
    two = sum(1 for p in frames.values()
              if any((a[1] - 10) * (b[1] - 10) < 0 and math.hypot(a[1] - b[1], a[2] - b[2]) >= 6
                     for k, a in enumerate(p) for b in p[k + 1:]))
    jumps = sum(1 for (f0, x0, _), (f1, x1, _) in zip(track, track[1:])
                if f1 - f0 <= 2 and abs(x1 - x0) > 6 and (x0 - 10) * (x1 - 10) < 0)
    cross = sum(1 for (f0, _, y0), (f1, _, y1) in zip(track, track[1:]) if f1 - f0 <= 5 and (y0 - 22) * (y1 - 22) < 0)
    sec = n / FPS
    return {"det_share": len(track) / n, "two_ball_rate": jumps / sec, "second_ball": two / n,
            "cross_per_s": cross / sec, "deep_ball": float(np.mean([abs(y - 22) > 12 for _, _, y in track])) if track else 0.0,
            "duration": sec}


def pose_frames(first, n):
    """The part frames the trained features sampled (every 6th clip frame), moved to the nearest
    even frame: the hit finder poses every 2nd frame of the part."""
    return [first + f - ((first + f) % 2) for f in range(0, n, POSE_STEP)]


def pose_features(poses, first, n):
    counts, back, kitchen3, early_back = [], [], [], 0
    for f, g in zip(range(0, n, POSE_STEP), pose_frames(first, n)):
        people = poses.get(str(g))
        if people is None:
            continue
        ys = [abs(p["court"][1] - 22) for p in people if on_court(*p["court"])]
        counts.append(len(ys))
        back.append(any(y > 15 for y in ys))
        kitchen3.append(sum(y <= 10 for y in ys) >= 3)
        if f < 90 and any(y > 15 for y in ys):
            early_back = 1
    return {"players": float(np.mean(counts)) if counts else 0.0, "back_court": float(np.mean(back)) if back else 0.0,
            "kitchen3": float(np.mean(kitchen3)) if kitchen3 else 0.0, "early_back": early_back}


def jev_features(verdict):
    if not verdict:
        return {"jev_real": 0.5, "jev_practice": 0.0, "jev_not_play": 0.0, "jev_missing": 1.0}
    kind = verdict.get("kind") or ""
    return {"jev_real": float(verdict["real"]), "jev_practice": float(kind.startswith("pr")),
            "jev_not_play": float(kind.startswith("no")), "jev_missing": 0.0}


def model():
    global _model
    if _model is None:
        with open(WEIGHTS) as f:
            _model = json.load(f)
    return _model


def p_point(features):
    m = model()
    x = np.array([features[k] for k in m["features"]], float)
    z = float(((x - np.array(m["mean"])) / np.array(m["scale"])) @ np.array(m["coef"])) + m["intercept"]
    return 1.0 - 1.0 / (1.0 + math.exp(-z))


def clip_point(blobs, poses, start, end, verdict):
    """{"point_p", "features"} for the clip cut from start to end seconds of the part."""
    first, n = clip_frames(start, end)
    feats = {**ball_features(blobs, first, n), **pose_features(poses, first, n), **jev_features(verdict)}
    return {"point_p": round(p_point(feats), 4), "features": {k: round(float(v), 5) for k, v in feats.items()}}
