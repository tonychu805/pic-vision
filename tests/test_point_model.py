import csv
import importlib.util
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from src import point_model as pm  # noqa: E402

IDENTITY = np.eye(3)


def blob_file(tmp_path, rows):
    path = tmp_path / "blobs.csv"
    with open(path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Frame", "X", "Y", "Conf"])
        w.writerows(rows)
    return str(path)


def test_load_blobs_keeps_confident_blobs_on_court(tmp_path):
    blobs = pm.load_blobs(blob_file(tmp_path, [(0, 5, 10, 0.9), (0, 5, 10, 0.3), (1, 40, 10, 0.9)]), IDENTITY)
    assert dict(blobs) == {0: [(0.9, 5.0, 10.0)]}, "low confidence and off-court blobs dropped"


def test_ball_crossing_the_net_counts_crossings_and_deep_balls():
    blobs = {f: [(0.9, 10.0, 5.0 if (f // 10) % 2 else 40.0)] for f in range(60)}
    f = pm.ball_features(blobs, 0, 60)
    assert f["det_share"] == 1.0
    assert f["cross_per_s"] > 0
    assert f["deep_ball"] == 1.0, "y 5 and 40 are both more than 12 ft from the net"
    assert f["second_ball"] == 0.0 and f["duration"] == 2.0


def test_two_balls_on_opposite_halves_count_as_second_ball():
    blobs = {f: [(0.9, 3.0, 20.0), (0.8, 17.0, 20.0)] for f in range(30)}
    assert pm.ball_features(blobs, 0, 30)["second_ball"] == 1.0


def test_only_the_clips_own_frames_count():
    blobs = {f: [(0.9, 10.0, 30.0)] for f in range(100, 130)}
    assert pm.ball_features(blobs, 0, 30)["det_share"] == 0.0
    assert pm.ball_features(blobs, 100, 30)["det_share"] == 1.0


def test_pose_frames_land_on_the_hit_finders_even_frames():
    frames = pm.pose_frames(31, 30)
    assert len(frames) == 5 and all(g % 2 == 0 for g in frames)


def test_pose_features_read_kitchen_and_baseline_players():
    kitchen = [{"court": [x, 20.0]} for x in (2, 8, 12, 18)]
    poses = {str(g): kitchen for g in pm.pose_frames(0, 120)}
    f = pm.pose_features(poses, 0, 120)
    assert f["kitchen3"] == 1.0 and f["back_court"] == 0.0 and f["players"] == 4.0
    server = [{"court": [10.0, 45.0]}, {"court": [10.0, 1.0]}]
    f = pm.pose_features({str(g): server for g in pm.pose_frames(0, 120)}, 0, 120)
    assert f["back_court"] == 1.0 and f["early_back"] == 1


def test_missing_jev_is_neutral_and_flagged():
    assert pm.jev_features(None) == {"jev_real": 0.5, "jev_practice": 0.0, "jev_not_play": 0.0, "jev_missing": 1.0}
    assert pm.jev_features({"real": 0.2, "kind": "practice"})["jev_practice"] == 1.0


def test_a_rally_scores_above_two_pair_dinking():
    rally_blobs = {f: [(0.9, 10.0, 5.0 if (f // 15) % 2 else 40.0)] for f in range(450)}
    rally_poses = {str(g): [{"court": [6.0, 45.0]}, {"court": [14.0, 30.0]}, {"court": [6.0, 14.0]}, {"court": [14.0, 1.0]}]
                   for g in pm.pose_frames(0, 450)}
    dink_blobs = {f: [(0.9, 4.0, 19.0), (0.9, 16.0, 25.0)] for f in range(450)}
    dink_poses = {str(g): [{"court": [x, y]} for x, y in ((4, 17), (4, 27), (16, 17), (16, 27))] for g in pm.pose_frames(0, 450)}
    real = pm.clip_point(rally_blobs, rally_poses, 0.0, 15.0, {"real": 0.9, "kind": "real_point"})
    warm = pm.clip_point(dink_blobs, dink_poses, 0.0, 15.0, {"real": 0.5, "kind": "real_point"})
    assert 0 <= warm["point_p"] < real["point_p"] <= 1
    assert set(real["features"]) == set(pm.model()["features"])


def load_pod_infer():
    spec = importlib.util.spec_from_file_location(
        "pod_infer", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts", "pod_infer.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_write_blobs_writes_every_candidate_with_its_peak():
    pod_infer = load_pod_infer()
    probs = np.zeros((3, 10, 10), np.float32)
    probs[1, 2, 2], probs[1, 7, 7] = 0.9, 0.3

    class Rows(list):
        writerow = list.append

    rows = Rows()
    pod_infer.write_blobs(rows, 30, probs, 0.2, None, None, None, 2.0, 2.0)
    assert sorted(rows) == [[31, 5, 5, 0.9], [31, 15, 15, 0.3]]
