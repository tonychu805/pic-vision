"""Train the hit finder with the research recipe and export it as the JSON src/hit_finder.Model reads.

Runs scripts/hit_detector.py's own candidates/labelled/fit (branch feat/ball-recall-eval, passed as
--research) on the practice videos, with the swing detector's speed threshold set to --swing-speed, then
writes the sklearn trees plus everything the pod needs to use them with the right poses: the pose model's
name, the swing threshold, cut and gap. Refuses to write unless src/hit_finder.Model reproduces sklearn's
probabilities on every training row.
  python scripts/export_hit_finder.py --research DIR --poses DIR --pred-dir DIR --pose NAME \
      --swing-speed S --cut C --gap G --out src/hit_finder_vN.json
"""
import argparse
import json
import os
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    ap = argparse.ArgumentParser()
    for k in ("research", "poses", "pred-dir", "pose", "out", "name", "note"):
        ap.add_argument(f"--{k}", required=k not in ("name", "note"))
    ap.add_argument("--swing-speed", type=float, required=True)
    ap.add_argument("--cut", type=float, required=True)
    ap.add_argument("--gap", type=float, required=True)
    a = ap.parse_args()
    a.out, a.poses, a.pred_dir = (os.path.abspath(p) for p in (a.out, a.poses, a.pred_dir))   # before the chdir below
    sys.path[:0] = [a.research, os.path.join(a.research, "scripts")]
    os.chdir(a.research)
    import eval_arm_swing_hits as A
    A.swing_picks.__defaults__ = (A.W, a.swing_speed, A.LAG)
    import hit_detector as HD
    import sklearn
    rows = []
    for name, video, calib in HD.PRACTICE:
        C = HD.candidates(name, video, calib, os.path.join(a.pred_dir, f"{name}_prod_raw.csv"), a.poses)
        rows += HD.labelled(C, *HD.load_labels(f"eval/labels/v5/{name}.jsonl", f"eval/labels/v5/serves/{name}.jsonl"))
    model = HD.fit(rows)
    X = [[c[k] for k in HD.FEATURES] for c, _ in rows]
    trees = []
    for (pred,) in model._predictors:
        n = pred.nodes
        trees.append({k: n[k].tolist() for k in ("value", "feature_idx", "num_threshold", "missing_go_to_left", "left", "right", "is_leaf")})
    research_sha = subprocess.run(["git", "-C", a.research, "rev-parse", "--short", "HEAD"], capture_output=True, text=True).stdout.strip()
    out = {"name": a.name or os.path.splitext(os.path.basename(a.out))[0], "note": a.note or "",
           "features": list(HD.FEATURES), "setting": {"cut": a.cut, "gap": a.gap},
           "pose": a.pose, "swing_speed": a.swing_speed,
           "baseline": float(model._baseline_prediction.ravel()[0]), "trees": trees,
           "provenance": {"code": f"scripts/hit_detector.py fit(), {research_sha}; exported by scripts/export_hit_finder.py",
                          "sklearn": sklearn.__version__, "training_videos": [p[0] for p in HD.PRACTICE],
                          "labels": "eval/labels/v5 (+ serves/)", "pose": a.pose, "swing_speed": a.swing_speed,
                          "rows": len(rows), "positives": sum(y for _, y in rows)}}
    sk = model.predict_proba(X)[:, 1]
    step = max(1, len(X) // 120)
    out["check"] = {"rows": X[::step], "proba": [float(p) for p in sk[::step]]}
    import importlib.util          # by path: the research checkout's own src/ package is already imported
    spec = importlib.util.spec_from_file_location("pod_hit_finder", os.path.join(REPO, "src", "hit_finder.py"))
    hf = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(hf)
    Model = hf.Model
    tmp = a.out + ".tmp"
    json.dump(out, open(tmp, "w"))
    ours = Model(tmp).predict_proba(X)
    worst = max(abs(x - y) for x, y in zip(ours, sk))
    if worst > 1e-9:
        os.remove(tmp)
        sys.exit(f"src/hit_finder.Model differs from sklearn by {worst}; not written")
    os.replace(tmp, a.out)
    print(f"wrote {a.out}: {len(rows)} rows, {out['provenance']['positives']} positives, {len(trees)} trees, max diff vs sklearn {worst:.1e}")


if __name__ == "__main__":
    main()
