"""ADR-093, decision items 1+2: the pod runs itself.

Everything `cloud_pipeline/run_cloud_job.py` used to do by SSH'ing into a
pod step-by-step from the operator's own workstation (and, before that
script even started, the CFR-convert + proxy encode `run_cloud_job.py` did
*locally* with the operator's own NVIDIA card) happens here instead, as one
process running ON the rented pod. Run via the base image's own
`/start.sh` -> `/post_start.sh` hook (Dockerfile.selfdriving deliberately
does NOT make this the container's CMD -- see that file for why: doing so
made every real RunPod pod hang at container start, differential-tested
against the unmodified base image). Nothing SSHes in, and the operator's
workstation never touches a video byte or a GPU cycle for a job that runs
this way.

Reads its whole job from environment variables (set at pod-creation time,
`runpod_pod.create_selfdriving_pod`) rather than a command line, since
that's the one interface RunPod's own pod-creation API gives a caller:

    JOB_ID              -- the console's job row id
    BRAND_ID             the venue's brand id -- leads every key this pod
                           writes to OUTPUT_BUCKET (PIC-153, 2026-09-18)
    BUCKET               R2 bucket holding THIS job's raw segments --
                           private since PIC-153, never the one the public
                           CDN domain fronts
    OUTPUT_BUCKET         separate R2 bucket the finished reel/burst/clips
                           get uploaded to -- private since ADR-142
                           (2026-09-29): pic-vision-reels-private, served
                           only as 1-hour signed addresses by the console;
                           it was the public, CDN-fronted one before that.
                           Deliberately not the same value
                           as BUCKET: that conflation is the mistake
                           PIC-153 found.
    LOGO_URL              optional: public CDN URL of the venue's logo, set
                           only when the venue turned "Show logo on reel
                           videos" on in Settings (lib/reelLogo.ts decides).
                           Burnt into every clip's lower-right corner.
    SEGMENT_KEYS_JSON     JSON list of R2 keys, the venue's raw recording
                           segments (already uploaded by the desktop app --
                           this is the actual "delete the operator's
                           machine from the data path" fix: those bytes go
                           venue -> R2 -> pod directly now, never through
                           the operator's own uplink)
    CALIB_JSON            the venue's calib.json, inline (small, no need
                           for its own R2 round trip)
    TARGET_SEC            reel length target
    SESSION_ID
    CONSOLE_URL, JOB_TOKEN  same console API job_runner.py/the orchestrator
                           already uses (PATCH /api/runner/jobs/<id>), but
                           not the operator's account-wide RUNNER_TOKEN
                           (PIC-138, 2026-10-05): a short-lived token the
                           console mints scoped to this job alone, or to
                           RECORDING_SESSION_ID when one is set -- a kept
                           pod (ADR-130) reuses the same token across every
                           part of a session, same as before, just scoped
                           to the session instead of the whole account.
    CLOUDFLARE_R2_ACCOUNT_ID   only the account id, for the endpoint URL.
                           NOT the account's R2 keys (PIC-138, 2026-09-20):
                           a pod used to be handed full read/write/delete
                           across every venue's footage and reels.
    R2_READ_ACCESS_KEY_ID / R2_READ_SECRET_ACCESS_KEY / R2_READ_SESSION_TOKEN
    R2_WRITE_ACCESS_KEY_ID / R2_WRITE_SECRET_ACCESS_KEY / R2_WRITE_SESSION_TOKEN
                           two short-lived credentials the console minted
                           for THIS job (POST /api/runner/jobs/<id>/
                           credentials), each bound to one bucket and
                           expiring ~4h out. READ can only get/head this
                           job's segments plus pipeline/ and weights/ in
                           the private bucket; WRITE can only put under
                           <brand>/reels/ in the reels bucket. Neither can
                           list or delete, and neither can touch another
                           venue. See lib/podGrants.ts in the console.
No RUNPOD_API_KEY (PIC-138, 2026-10-05): this pod used to hold the full
account-wide RunPod key just so it could delete itself when done. It no
longer does, and no longer self-terminates -- the orchestrator (or
job_runner.py) now terminates it as soon as it sees this pod's own PATCH
report a terminal status, which runs every POD_POLL_SEC anyway.

Reuses, unmodified: `scripts/pod_infer.py` (subprocess -- the ADR-064/065
byte-identical-output guarantee is pinned to not touching this code), and
`build_top_rallies` (imported directly, no reason to subprocess it now that
this runs as one process instead of over SSH).

Progress reporting doubles as the cancellation channel: every PATCH to the
console is answered with whether the operator asked to cancel (same
`cancelRequested` mechanic `job_runner.py`'s own `patch_job` already uses)
-- checked between stages, same as `run_cloud_job.py`'s `_check_cancel`.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

import boto3
import requests

REPO_ROOT = "/workspace"
sys.path.insert(0, REPO_ROOT)

if __name__ == "__main__" and os.environ.get("JOB_KIND") == "archive":
    # A venue's nightly blurred copies on a CPU-only machine: none of the reel
    # job's environment, models or imports below apply.
    from src.archive_job import main as archive_main  # noqa: E402
    sys.exit(archive_main())

from scripts.check_drift import measure as drift_measure  # noqa: E402
from scripts.top_rallies_reel import build_top_rallies  # noqa: E402
from src.drift import drift_span, find_bumps  # noqa: E402
from src.ball_threshold import apply_adaptive_threshold  # noqa: E402
from src.rallies import detect_candidates  # noqa: E402
from src.video_quality import BLOCK_BELOW_FPS, check_video  # noqa: E402
from src.view_box import calib_for_box, video_crop  # noqa: E402

WORKDIR = "/workspace/job"
# Occlusion bridge (ADR-160): hold rallies together across near-kitchen ball
# occlusion. On for every reel the pod cuts, so all three agree on what a
# rally is. Turning this on is the production change under review.
OCCLUSION_BRIDGE = True

# Ball detector: the k14 weights fine-tuned for two epochs on brickwall footage
# with the wall randomly washed pale, so the far-side ball can be found against
# a pale wall (PDSC Court 3 found no rallies on 2026-11-01; EXPERIMENTS.md
# 2026-11-01). This swap is the change under review. The previous weights stay
# in the bucket at weights/weights_k14_epoch19.tar; rolling back is reverting
# these two lines and the three below.
#
# 2026-11-12: the same weights converted to PyTorch (scripts/tracknet_to_torch.py,
# src/tracknet_torch.py), so the pod needs no TensorFlow and runs on a stock
# image. A .pt key is downloaded as is; a .tar key (a Keras SavedModel) is
# extracted and run through TensorFlow as before -- the rollback.
#
# 2026-11-12 (operator): back to the production k14 weights, converted. The
# Court 3 fine-tune is unfinished, and the hit finder was trained and judged
# on k14 ball positions from the whole frame at 0.5 -- so the crop and the
# 0.40 cut below go back to production's values with it.
WEIGHTS_R2_KEY = "weights/tracknet_k14_epoch19.pt"
WEIGHTS_LOCAL = "/workspace/tracknet_k14_epoch19.pt"


def fetch_weights(s3_in, workdir):
    """The ball model at WEIGHTS_LOCAL, downloaded once per pod."""
    if os.path.exists(WEIGHTS_LOCAL):
        return
    if WEIGHTS_R2_KEY.endswith(".tar"):
        weights_tar = os.path.join(workdir, "weights.tar")
        s3_in.download_file(BUCKET, WEIGHTS_R2_KEY, weights_tar)
        subprocess.run(["tar", "-xf", weights_tar, "-C", "/workspace", "--no-same-owner"], check=True)
        os.remove(weights_tar)
    else:
        s3_in.download_file(BUCKET, WEIGHTS_R2_KEY, WEIGHTS_LOCAL + ".part")
        os.replace(WEIGHTS_LOCAL + ".part", WEIGHTS_LOCAL)
# pod_infer runs once at HEAT_LOW; src/ball_threshold.py then keeps the
# HEAT_HIGH detections for a video that already detects the ball in at least
# HEALTHY_DETECTION_RATE of its frames, and the HEAT_LOW ones otherwise. The
# low value alone merges separate rallies on a venue that works (held-out
# brickwall, 4 min: 15 rallies at 0.5; at 0.35, 9 with a 71 s blob; at 0.40, 12 with a
# 35 s blob); the strict value alone finds almost nothing on Court 3. 0.40 over 0.35:
# on the operator's rated candidates 70% (of 10) were real or part real against 57%
# (of 21), at the price of fewer rallies. Both are small samples.
# 0.5 (2026-11-12): production's single cut, with k14; equal to HEAT_HIGH, the adaptive
# step changes nothing.
HEAT_LOW = 0.5
HEAT_HIGH = 0.5
HEALTHY_DETECTION_RATE = 0.25
# The model sees only the court and the airspace over it (src/court_crop.py), not the
# whole frame: the far ball shrinks 2.4x instead of 3.75x on its way to the model's
# 512x288 input. With the fine-tuned weights, 13 of 22 court-side and 8 of 12 wall-side
# marked balls are found against 3 and 3 on the whole frame (EXPERIMENTS.md 2026-11-01).
# Off (2026-11-12): the whole frame, as production and as the hit finder was judged on.
CROP_TO_COURT = False
# Badges (src/badges.py), the hit finder, Jev's head boxes and the archive blur need player pose.
BADGES = True
# Which pose model, and with it the hit finder trained on its poses (one switch, so the two never mix):
#   "free": YOLOX-m + YOLOX-s + RTMPose-s, Apache-2.0 (src/pose_topdown_torch.py, hit_finder_v1.json);
#           2026-11-29: YOLO's speed, 17/24 highlight-worthy PGC rallies in a top 10 vs YOLO's 15/24.
#   "yolo": YOLOv8n-pose (AGPL-3.0, an Ultralytics export; src/pose.py, hit_finder_v0.json). Rollback only.
POSE = "free"
POSE_FILES = {"free": ("POSE_DET", "POSE_FAR_DET", "POSE"), "yolo": ("YOLO_POSE",)}
POSE_HIT_FINDER = {"free": ("yolox-m+yolox-s+rtmpose-s", "hit_finder_v1.json"), "yolo": ("yolov8n-pose", "hit_finder_v0.json")}
# Each file as <NAME>_R2_KEY / <NAME>_LOCAL: the workstation agent caches them by these names.
POSE_DET_R2_KEY = "weights/yolox_m-640-torch21.torchscript"
POSE_DET_LOCAL = "/workspace/yolox_m-640-torch21.torchscript"
POSE_FAR_DET_R2_KEY = "weights/yolox_s-640-torch21.torchscript"
POSE_FAR_DET_LOCAL = "/workspace/yolox_s-640-torch21.torchscript"
POSE_R2_KEY = "weights/rtmpose_s-256x192-b16-torch21.torchscript"
POSE_LOCAL = "/workspace/rtmpose_s-256x192-b16-torch21.torchscript"
YOLO_POSE_R2_KEY = "weights/staging-yolov8n-pose-736x1280-torch21-20261030.torchscript"
YOLO_POSE_LOCAL = "/workspace/yolov8n-pose-736x1280.torchscript"
_pose_model = None


def fetch_pose(s3_in):
    """Download the selected pose model's files that are not on this pod yet (atomically: a .part, then renamed)."""
    for name in POSE_FILES[POSE]:
        key, local = globals()[f"{name}_R2_KEY"], globals()[f"{name}_LOCAL"]
        if not os.path.exists(local):
            s3_in.download_file(BUCKET, key, local + ".part")
            os.replace(local + ".part", local)


def load_pose_model():
    """The selected pose model, loaded once per pod (its files fetched by fetch_pose)."""
    global _pose_model
    if _pose_model is None:
        if POSE == "free":
            from src.pose_topdown_torch import TorchTopDownModel
            _pose_model = TorchTopDownModel(POSE_DET_LOCAL, POSE_LOCAL, POSE_FAR_DET_LOCAL)
        else:
            from src.pose import PoseModel
            _pose_model = PoseModel(YOLO_POSE_LOCAL)
    return _pose_model


def hit_finder_model():
    """The hit finder trained on the selected pose model's poses; refuses a mismatched pair."""
    from src import hit_finder
    pose_name, file = POSE_HIT_FINDER[POSE]
    model = hit_finder.Model(os.path.join(os.path.dirname(hit_finder.__file__), file))
    if model.pose != pose_name:
        raise ValueError(f"{file} was trained on {model.pose} poses, not {pose_name}")
    return model
# Hit finder (src/hit_finder.py, staging 2026-11-12): the top-rally clips and
# the badges use rallies found from paddle swings instead of net crossings,
# ranked by the same score. It poses EVERY frame twice with the same YOLOv8n
# export, the pod's biggest new cost (about 3 min per 5-min part locally,
# budget about 2.5). Model v0 is tournament-trained, not final. A failure or
# no rally found falls back to the crossing rallies; full and burst reels
# keep the crossing rallies either way.
HIT_FINDER = True
# Jev guardrail (staging, operator 2026-11-13): a vision model reads a 6-frame sheet of every
# rally clip of the part and says how likely it is a real point. Every clip, not just the top
# ten: the console gives a doubted clip's top-10 slot to the next one down, which must have
# been checked too. The frames go to TypeSafe through the console, which holds the key; the pod
# never does. Answers are only recorded on the clips (reels[].jev), nothing is dropped here,
# and any failure means "not checked".
JEV = True
JEV_CUT = 0.4  # only the stats count of clips Jev doubts; the console decides what to do with it
# Static Linux x86_64 builds from BtbN/FFmpeg-Builds (the `linux64-gpl`
# variant), uploaded to R2 once by hand, not per job -- see runpod_pod.py's
# _BOOTSTRAP_CMD comment for why this replaced an `apt-get install ffmpeg`
# that ran on every job. Landing at /usr/local/bin puts them ahead of any
# apt-installed ffmpeg on PATH (Debian convention), so every later bare
# "ffmpeg"/"ffprobe" subprocess call -- here and in src/video_quality.py,
# scripts/rank_and_reel.py -- picks these up with no call-site changes.
#
# PIC-156 (2026-09-19): these REPLACE the ffmpeg-static/ffprobe-static npm
# binaries this originally used. Those are johnvansickle.com portable
# builds, which deliberately ship no NVIDIA encoder -- so `-c:v h264_nvenc
# ... -cq 20` below died on argument parsing ("Unrecognized option 'cq'")
# on the first real pod job, meaning every reel job failed at the convert
# step. Reusing the desktop app's binaries looked free because the desktop
# never encodes anything (recording is -c copy, live view an MJPEG remux,
# per ADR-101) -- the pod is the one consumer that needs an encoder the
# desktop never touches.
#
# Verified before upload, on this project's own RTX 2000 Ada (the same GPU
# model RunPod rents us) rather than by `-version` alone, since a passing
# `-version` is exactly what hid the defect last time: h264_nvenc present
# in -encoders, a real NVENC encode completed, no missing shared libs, and
# both `-vsync cfr` and `-fps_mode cfr` accepted (so the older spelling
# used below still works and needs no change). The tarball was checked
# against BtbN's published checksums.sha256 -- a first attempt was
# byte-perfect on SIZE and still corrupt, so size is not the gate.
#
# The key names carry the binary's own `-version` string including the
# upstream git hash, because BtbN's release tag is the rolling `latest`:
# the R2 object is the real pin, and the hash makes which build it is
# recoverable. ffmpeg and ffprobe are now the matched pair from one build,
# which also retires the odd 7.0.2/4.0.2 version gap the npm packages had.
FFMPEG_R2_KEY = "pipeline/ffmpeg-btbn-nvenc-linux-x64-n8.1.2-gc573a95381"
FFPROBE_R2_KEY = "pipeline/ffprobe-btbn-nvenc-linux-x64-n8.1.2-gc573a95381"
FFMPEG_LOCAL = "/usr/local/bin/ffmpeg"
FFPROBE_LOCAL = "/usr/local/bin/ffprobe"
TOP_RALLIES_N = 10  # matches pod_cut.py's own pin, operator request 2026-09-12

# pod_infer.py's own periodic progress line, e.g. "  300/29400  75 fps  ETA 6.5 min"
# -- printed every 300 frames (~5s at typical throughput), same regex
# run_cloud_job.py's SSH-streaming path already used.
_PROGRESS_RE = re.compile(r"^\s*(\d+)/(\d+)\s+(\d+)\s*fps\s+ETA\s+([\d.]+)\s*min")

# A status PATCH every 5s would be ~700 requests over a long session's
# inference stage -- fine for the console, but no reason to be that
# chatty. This also doubles as the heartbeat that keeps
# claim_next_job's stale-runner rule from reclaiming a job mid-inference
# (job.kind's PATCH route bumps updated_at on every call) -- inference on
# a full session can run far longer than that staleness window, so
# something has to report in periodically for its whole duration, not
# just at stage boundaries.
PROGRESS_PATCH_INTERVAL_SEC = 20

CONSOLE_URL = os.environ.get("CONSOLE_URL", "https://console.picvisionai.com").rstrip("/")
JOB_TOKEN = os.environ["JOB_TOKEN"]
JOB_ID = os.environ["JOB_ID"]
# BUCKET is where this job's own raw segments are (private since PIC-153,
# 2026-09-18 -- see r2_storage.py-adjacent lib/r2Presign.ts's
# privateIngestBucket on the console side). OUTPUT_BUCKET is the separate,
# public one the finished reel/burst/clips get uploaded to -- conflating
# the two is exactly the mistake PIC-153 found: private data and public
# data sharing one bucket that a CDN domain then fronts in full.
BUCKET = os.environ["BUCKET"]
OUTPUT_BUCKET = os.environ["OUTPUT_BUCKET"]
# Every key this pod writes to OUTPUT_BUCKET leads with this. Required,
# not defaulted to anything -- job_runner.py already refuses to create a
# pod at all if a job has no brand_id (PIC-153's "refuse rather than
# guess" rule applies here too), so reaching this line with none unset
# would mean that guard was bypassed somehow; better to crash loudly here
# than write an un-prefixed key by accident.
BRAND_ID = os.environ["BRAND_ID"]
LOGO_URL = os.environ.get("LOGO_URL") or None


def _log(msg):
    print(f"[pod-driver {time.strftime('%H:%M:%S')}] {msg}", flush=True)


def _fetch_logo(url, workdir):
    """Download the venue's logo, or return None if it can't be had.

    A missing logo costs the venue its corner badge; failing the job would
    cost it the whole reel and a billed GPU run -- so this degrades, and
    says so in the log."""
    if not url:
        return None
    try:
        resp = requests.get(url, timeout=30)
        resp.raise_for_status()
        path = os.path.join(workdir, "logo" + os.path.splitext(url.split("?")[0])[1])
        with open(path, "wb") as f:
            f.write(resp.content)
        _log(f"logo fetched ({len(resp.content)} bytes) -- burning into every clip")
        return path
    except Exception as e:  # noqa: BLE001 -- see docstring
        _log(f"WARNING: could not fetch logo from {url} ({e}) -- rendering without it")
        return None


def _scoped_r2_client(direction):
    """An S3 client on one of the two credentials the console minted.

    Two, not one, because R2 binds a credential to exactly one bucket --
    which is also the private-input / public-output split PIC-153 exists to
    keep. `direction` is "READ" (the private ingest bucket) or "WRITE" (the
    public output bucket).

    A missing variable is a KeyError naming it, deliberately: the only way
    to reach this without them is a runner that did not fetch scoped
    credentials, and falling back to anything broader would silently undo
    the whole point of them.
    """
    account_id = os.environ["CLOUDFLARE_R2_ACCOUNT_ID"]
    return boto3.client(
        "s3", endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ[f"R2_{direction}_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ[f"R2_{direction}_SECRET_ACCESS_KEY"],
        aws_session_token=os.environ[f"R2_{direction}_SESSION_TOKEN"],
        region_name="auto",
    )


def _r2_clients():
    """(input client, output client). The pod reads from one bucket and
    writes to the other, and holds no credential that can do both."""
    return _scoped_r2_client("READ"), _scoped_r2_client("WRITE")


# How hard to try on the one report that can't be dropped (see
# report_final_job_status). Roughly 1+2+4+8+16+32 = ~63s of retrying, which
# covers a console redeploy or a brief network blip without holding a billed
# pod open for anything like a real outage.
FINAL_REPORT_ATTEMPTS = 6
FINAL_REPORT_BACKOFF_SEC = 1.0


def patch_job(**fields):
    """Same contract as job_runner.py's patch_job: True means the console
    wants this job stopped (operator cancelled, or the row moved on
    without us) -- checked by the caller before every stage.

    Progress reports are best-effort on purpose; the report that ENDS a job
    is not -- use report_final_job_status() for that."""
    try:
        r = requests.patch(f"{CONSOLE_URL}/api/runner/jobs/{JOB_ID}",
                           json=fields, headers={"Authorization": f"Bearer {JOB_TOKEN}"},
                           timeout=30)
        if r.status_code == 409:
            return True
        r.raise_for_status()
        return bool(r.json().get("cancelRequested"))
    except requests.RequestException as e:
        # The console being briefly unreachable isn't itself a reason to
        # abandon a job already running on a GPU we're paying for -- log
        # and keep going, same as a dropped SSH connection wouldn't have
        # stopped the pod under the old design either.
        _log(f"WARNING: status report failed ({e}), continuing")
        return False


def report_final_job_status(**fields):
    """The last report a pod ever sends (done / error / cancelled), retried.

    Dropping a progress report costs a stale progress bar for 20 seconds.
    Dropping THIS one costs the whole job: by the time it is sent the reels
    are already uploaded to R2, and the console is the only thing that will
    ever know they exist. The pod then self-terminates, `job_runner.py` sees
    a pod that vanished without reporting and marks the job errored, and its
    cleanup deletes the venue's uploaded segments from R2 -- so the operator
    is asked to re-upload a session and re-run a GPU job whose output is
    sitting in the bucket, complete, unreferenced. One momentary 500 from
    the console at exactly the wrong second was enough, because patch_job()
    swallows every failure by design.

    Returns True if the console acknowledged (including a 409: the row
    already moved on, which is an answer, not a failure to deliver)."""
    for attempt in range(1, FINAL_REPORT_ATTEMPTS + 1):
        try:
            r = requests.patch(f"{CONSOLE_URL}/api/runner/jobs/{JOB_ID}",
                               json=fields, headers={"Authorization": f"Bearer {JOB_TOKEN}"},
                               timeout=30)
            if r.status_code == 409:
                return True
            r.raise_for_status()
            return True
        except requests.RequestException as e:
            if attempt == FINAL_REPORT_ATTEMPTS:
                # Out of attempts. Say exactly what is now stranded, since
                # this line in the pod's log is the only remaining record
                # that the work was actually finished.
                _log(f"ERROR: could not report the final job status after "
                     f"{FINAL_REPORT_ATTEMPTS} attempts ({e}). Fields: {fields}")
                return False
            delay = FINAL_REPORT_BACKOFF_SEC * (2 ** (attempt - 1))
            _log(f"WARNING: final status report failed ({e}), retrying in {delay:.0f}s "
                 f"[{attempt}/{FINAL_REPORT_ATTEMPTS}]")
            time.sleep(delay)


class Cancelled(Exception):
    pass


def _check_cancel(stage, message):
    # progress=None deliberately included here (unlike the inference
    # heartbeat below): this always marks a real stage change, and the
    # console route only clears the old stage's progress reading when the
    # field is present -- an omitted field would leave the previous
    # stage's frame count showing against this stage's name.
    if patch_job(stage=stage, message=message, progress=None):
        raise Cancelled()


INFERENCE_TIMEOUT_SEC = 7200  # same ceiling run_cloud_job.py's ssh_run(infer_cmd) used


def _run_ffmpeg(args):
    """`-v error` makes ffmpeg print only real errors, not verbose logs --
    but a plain `check=True` with no output capture throws that away,
    leaving nothing but "exit status 1" in the console's error field
    (exactly what happened the first time this ran for real, 2026-09-10).
    Captures stderr and puts it in the exception so a real failure is
    diagnosable from the console alone, no pod SSH access needed (there
    is none)."""
    result = subprocess.run(args, capture_output=True, text=True)
    if result.returncode != 0:
        raise FfmpegError(f"{' '.join(args)}\n{result.stderr.strip()}", result.stderr)


class FfmpegError(RuntimeError):
    """`stderr` kept apart from the message because the message also holds
    the command line, and a command that *asked for* h264_nvenc must not
    look like one whose NVENC *failed*."""

    def __init__(self, message, stderr):
        super().__init__(message)
        self.stderr = stderr


def _video_size(path):
    """(width, height) of a video's first stream."""
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0",
                          "-show_entries", "stream=width,height", "-of", "csv=p=0", path],
                         capture_output=True, text=True, check=True).stdout.strip()
    w, h = out.split(",")[:2]
    return int(w), int(h)


def _encode_h264(head, tail):
    """`ffmpeg -y -v error <head> -c:v <encoder> ... <tail>`, on NVENC when
    the card has it and on libx264 when it does not.

    2026-09-21: the runner falls back through eight GPU types when the
    pinned RTX 2000 Ada is busy (runpod_pod.FALLBACK_GPU_TYPES), but the
    ffmpeg build here was only ever verified on the 2000 Ada. Tournament 1
    converted fine on an RTX 6000 Ada; Tournament 2's pod landed on an RTX
    4090 and died with `OpenEncodeSessionEx failed: unsupported device (2)`
    / `No capable devices found`. Why that host could not open an encode
    session was not established (the pod deletes itself) -- so this reacts
    to the failure instead of predicting it from the card name.

    Only a failure that names nvenc in ffmpeg's own stderr falls back: a bad
    input fails the same way on either encoder, and retrying it would just
    double the time to a real error. libx264 -crf 20 is the same quality
    target as nvenc -cq 20; the pod's CPUs make it slower, not unusable.
    The pinned BtbN build was checked to contain libx264 and to produce a
    valid 30fps yuv420p file from this exact argument list."""
    base = ["ffmpeg", "-y", "-v", "error", *head]
    try:
        _run_ffmpeg([*base, "-c:v", "h264_nvenc", "-preset", "p4", "-cq", "20", *tail])
    except FfmpegError as e:
        if "nvenc" not in e.stderr.lower():
            raise
        _log("WARNING: NVENC is unavailable on this GPU/host, encoding on the CPU with libx264 "
             "instead (slower, same output format)")
        _run_ffmpeg([*base, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                     "-pix_fmt", "yuv420p", *tail])


def _run_inference_streaming(cmd):
    """Runs pod_infer.py, patching the console with real progress every
    PROGRESS_PATCH_INTERVAL_SEC -- not just at stage start/end. Without
    this, inference (which can run far longer than the console's
    stale-runner reclaim window) would report in exactly once before going
    silent for the whole run, risking another runner claiming this job out
    from under a pod that's still working on it, and leaving the progress
    bar frozen the whole time. Also the one place a cancel mid-inference
    actually has to kill a live process, not just stop before the next
    stage -- inference is the single longest step by far.

    A plain `for line in proc.stdout` blocks on the read syscall itself
    with no timeout -- a stall with zero output (e.g. GPU init hanging
    before the first progress line) would never trip a heartbeat, the
    exact failure mode runpod_pod.py's ssh_run() already documented and
    fixed with a reader thread + queue. Same fix here, so a heartbeat and
    a cancel-check both still happen even if pod_infer.py goes quiet."""
    import queue
    import threading

    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             text=True, bufsize=1)
    line_q = queue.Queue()

    def _read_lines():
        try:
            for line in proc.stdout:
                line_q.put(line.rstrip("\n"))
        finally:
            line_q.put(None)

    reader = threading.Thread(target=_read_lines, daemon=True)
    reader.start()

    deadline = time.time() + INFERENCE_TIMEOUT_SEC
    last_patch_at = 0.0
    timing = None
    try:
        while True:
            remaining = deadline - time.time()
            if remaining <= 0:
                proc.kill()
                raise TimeoutError(f"inference exceeded {INFERENCE_TIMEOUT_SEC}s")
            try:
                line = line_q.get(timeout=min(remaining, PROGRESS_PATCH_INTERVAL_SEC))
            except queue.Empty:
                line = None  # no output this interval -- still due for a heartbeat below
            else:
                if line is None:  # sentinel: process's stdout closed, it's finished
                    break
                _log(line)
                if line.startswith("TIMING "):   # pod_infer's summary: kept in the job's stats
                    try:
                        timing = json.loads(line[len("TIMING "):])
                    except ValueError:
                        pass

            due = time.time() - last_patch_at >= PROGRESS_PATCH_INTERVAL_SEC
            if not due:
                continue
            m = _PROGRESS_RE.match(line) if line else None
            # Only include progress when this tick actually has a fresh
            # value -- omitting the field (not sending progress=None) on a
            # plain heartbeat leaves the console's last real reading in
            # place instead of flickering it to blank every
            # PROGRESS_PATCH_INTERVAL_SEC.
            fields = {"stage": "inference"}
            if m:
                current, total, _fps, eta_min = m.groups()
                fields["progress"] = {"current": int(current), "total": int(total), "eta_sec": float(eta_min) * 60.0}
            cancel = patch_job(**fields)
            last_patch_at = time.time()
            if cancel:
                proc.terminate()
                proc.wait(timeout=10)
                raise Cancelled()
        returncode = proc.wait(timeout=max(0.0, deadline - time.time()))
    finally:
        if proc.stdout:
            proc.stdout.close()
        reader.join(timeout=5.0)
        if proc.poll() is None:
            proc.kill()
    if returncode != 0:
        raise subprocess.CalledProcessError(returncode, cmd)
    return timing


# --- Skipping the convert step (ADR-130) ---
# The convert re-encodes every recording to H.264 on an exact 30fps clock,
# because rally times come from counting frames. A desktop recording from a
# healthy camera already is exactly that, so the encode (25s-2m per 10-minute
# part) buys nothing. Skipped only when every condition below holds, read
# from the file's own packet timestamps; anything else converts as before.
# Behind CONVERT_SKIP=1 (off): see the call site.
CFR_FPS = 30.0
CFR_MAX_FPS_ERROR = 0.05       # measured average rate vs 30
CFR_GAP_RANGE = (0.025, 0.045)  # every frame-to-frame gap, seconds (1/30 = 0.0333; mkv stores ms)
CFR_MAX_START_SEC = 0.1         # clips are cut by time from the start


def cfr_verdict(stream, pts):
    """(skippable, reason) from a stream description and its packet times.

    Pure, so every rule is tested without video files."""
    if not stream or not pts:
        return False, "could not read the video stream"
    if stream.get("codec_name") != "h264":
        return False, f"codec is {stream.get('codec_name')}, not h264"
    if stream.get("pix_fmt") not in ("yuv420p", "yuvj420p"):
        return False, f"pixel format is {stream.get('pix_fmt')}"
    if int(stream.get("height") or 0) > 1080:
        return False, f"height {stream.get('height')} is above 1080"
    t = sorted(pts)
    if len(t) < 2 or t[-1] <= t[0]:
        return False, "too few frames"
    if t[0] > CFR_MAX_START_SEC:
        return False, f"first frame at {t[0]:.3f}s, not 0"
    fps = (len(t) - 1) / (t[-1] - t[0])
    if abs(fps - CFR_FPS) > CFR_MAX_FPS_ERROR:
        return False, f"average rate {fps:.3f} fps"
    gaps = [b - a for a, b in zip(t, t[1:])]
    lo, hi = min(gaps), max(gaps)
    if lo < CFR_GAP_RANGE[0] or hi > CFR_GAP_RANGE[1]:
        return False, f"irregular frame timing (gaps {lo * 1000:.0f}-{hi * 1000:.0f} ms)"
    return True, f"{len(t)} frames at {fps:.3f} fps, gaps {lo * 1000:.0f}-{hi * 1000:.0f} ms"


def convert_skippable(video):
    """Probe `video` and apply cfr_verdict. Any probe failure = convert."""
    try:
        info = json.loads(subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=codec_name,pix_fmt,height", "-of", "json", video],
            capture_output=True, text=True, check=True, timeout=60).stdout)
        stream = (info.get("streams") or [None])[0]
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0",
             "-show_entries", "packet=pts_time", "-of", "csv=p=0", video],
            capture_output=True, text=True, check=True, timeout=300).stdout
        pts = [float(x) for x in out.split() if x and x != "N/A"]
    except Exception as e:  # noqa: BLE001 -- unsure means convert
        return False, f"could not probe ({e})"
    return cfr_verdict(stream, pts)


def measure_badges(s3_in, video, segments, crossings, calib, known=None, far=None):
    """Pose the rallies and measure them for badges; None if anything goes wrong.

    Measures only (src/badges.py measure()): every bar is relative to the
    whole session's typical swing, so the console decides the badges once
    it has every part's measurements (decide()).

    Best effort on purpose: a badge is a bonus on top of the reel, so a
    failure here (model download, GPU memory, a pose edge case) is logged
    and the job carries on with plain ranked clips.
    """
    try:
        import numpy as np
        from src.badges import blind_baselines, measure, serve_setup
        from src.pose import pose_frames, pose_video
        from src.cpus import limit_threads
        limit_threads()          # pool sizes from the pod's real CPUs, not the host's (src/cpus.py)
        started = time.time()
        fetch_pose(s3_in)
        probe = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration",
             "-of", "json", video], capture_output=True, text=True, check=True)
        info = json.loads(probe.stdout)
        w, h = info["streams"][0]["width"], info["streams"][0]["height"]
        n_frames = int(float(info["format"]["duration"]) * 30)
        # The homography maps calibration-resolution pixels to court feet;
        # this video may be smaller (a 720p sub-stream against a 1080p
        # calibration), so scale the image side first.
        cw, ch = calib.get("calibration_resolution") or (w, h)
        homography = np.array(calib["homography"]) @ np.diag([cw / w, ch / h, 1.0])
        frames = pose_frames(segments, n_frames)
        # Frames the hit finder already posed whole-frame (same model and homography; on 11-13 part 1 the
        # reused poses and the badge measures were identical to posing every frame here) are not posed again.
        known = known or {}
        poses = {str(f): known[str(f)] for f in frames if str(f) in known}
        to_pose = [f for f in frames if str(f) not in poses]

        _check_cancel("badges", f"measuring for badges: posing {len(to_pose)} rally frames...")
        last = [time.time()]

        def progress(done, total):
            # Also the heartbeat through a long pose pass, throttled like
            # inference's: every batch would be a console call every ~0.4 s.
            if time.time() - last[0] >= PROGRESS_PATCH_INTERVAL_SEC:
                last[0] = time.time()
                _check_cancel("badges", f"measuring for badges: posed {done}/{total} rally frames...")

        poses.update(pose_video(video, to_pose, load_pose_model(), homography, progress=progress))
        result = measure(poses, segments, w, h, crossings)
        if known:
            # The serve set-up needs the 4 s before each rally, which only the hit finder's every-2nd-frame
            # pass covers; without it "setup" stays absent and the console keeps the serve-only gate.
            blind = blind_baselines(homography, w, h)
            for r in result["rallies"]:
                r["setup"] = serve_setup(known, far or {}, r["start"], blind)
        result["pose_frames"] = len(frames)
        result["pose_reused"] = len(frames) - len(to_pose)
        result["pose_sec"] = round(time.time() - started, 1)
        _log(f"badges: measured {len(result['rallies'])} rallies, {len(result['swings'])} swings "
             f"from {len(frames)} posed frames in {result['pose_sec']}s")
        return result, poses
    except Cancelled:
        raise
    except Exception as e:  # noqa: BLE001 -- see docstring
        _log(f"badges skipped: {type(e).__name__}: {e}")
        return None, None


def hit_finder_segments(s3_in, video, csv_path, calib, crossings, fallback, far_poses=None):
    """(rallies, info, poses): the hit finder's rallies, or `fallback` (the crossing
    rallies) when it fails or finds none. info goes into the job's stats so
    staging can compare the two finders part by part. poses are its whole-frame
    poses ({str(frame): [person]}, every 2nd frame), {} on the fallback. far_poses, a dict,
    receives the far close-up's poses (frame pixels) for the redacted archive."""
    info = {"crossing_rallies": len(fallback)}
    try:
        from src import hit_finder
        from src.cpus import limit_threads
        info.update(threads=limit_threads(), pose=POSE)   # as pod_infer: the pod's real CPUs, not the host's
        started = time.time()
        fetch_pose(s3_in)
        _check_cancel("hit_finder", "finding rallies from paddle swings...")
        last = [time.time()]

        def progress(kind, done, total):
            if time.time() - last[0] >= PROGRESS_PATCH_INTERVAL_SEC:
                last[0] = time.time()
                _check_cancel("hit_finder", f"finding rallies from paddle swings: posed {done}/{total} frames...")

        poses = {}
        segs, found = hit_finder.find_rallies(video, csv_path, calib, crossings, load_pose_model(), progress=progress,
                                              model=hit_finder_model(), keep_full=poses, keep_far=far_poses)
        info.update(found, rallies=len(segs), sec=round(time.time() - started, 1))
        _log(f"hit finder: {len(segs)} rallies ({len(fallback)} from net crossings), {found['candidates']} swings, "
             f"{found['posed']} of {found['frames']} frames posed (both passes, one decode) in {info['sec']}s")
        if segs:
            info["used"] = "hit_finder"
            return segs, info, poses
        _log("hit finder found no rallies; using the net-crossing rallies")
    except Cancelled:
        raise
    except Exception as e:  # noqa: BLE001 -- the crossing rallies are a full answer on their own
        _log(f"hit finder skipped: {type(e).__name__}: {e}")
        info["error"] = f"{type(e).__name__}: {e}"
    info["used"] = "crossings"
    return fallback, info, {}


def rally_finder(hit_finder_info):
    """'hit_finder' when the top-rally clips came from the hit finder, else 'crossings'."""
    return "hit_finder" if (hit_finder_info or {}).get("used") == "hit_finder" else "crossings"


def reel_key(reel_id):
    """Where a reel lands: the write credential covers <brand>/reels/ and nothing else."""
    return f"{BRAND_ID}/reels/{reel_id}.mp4"


def rally_key(start, end):
    """A rally's identity across the pipeline: its unpadded start and end (clips carry them as rally_start/rally_end)."""
    return round(float(start), 3), round(float(end), 3)


def jev_checks(video, rallies, calib, poses=None):
    """({rally_key: {"real", "kind"}}, stats): Jev's verdict on each rally ({"start", "end"}, unpadded).

    Every sheet is redacted before it leaves (src/jev_sheet.py): off-court blurred, heads and faces blurred.
    poses: the hit finder's whole-frame poses for the head boxes; without them the sheet frames are posed here.
    Fail open: a rally Jev could not answer is left out, and any error returns ({}, None)."""
    try:
        t0 = time.time()
        pose_model = None
        if not poses:
            try:
                pose_model = load_pose_model()
            except Exception as e:  # noqa: BLE001 -- faces (YuNet) and the off-court blur still apply
                _log(f"jev: no pose model for head boxes: {type(e).__name__}: {e}")

        def ask(rally):
            try:
                from src.jev_sheet import contact_sheet
                sheet = contact_sheet(video, rally["start"], rally["end"], calib, poses=poses, pose_model=pose_model)
                r = requests.post(f"{CONSOLE_URL}/api/runner/jobs/{JOB_ID}/jev",
                                  data=sheet,
                                  headers={"Authorization": f"Bearer {JOB_TOKEN}", "Content-Type": "image/jpeg"},
                                  timeout=30)
                a = r.json() if r.status_code == 200 else None
                real, kind = a["real"], a["kind"]
                if isinstance(real, bool) or not isinstance(real, (int, float)) or not 0 <= real <= 1 \
                        or not isinstance(kind, str):
                    return None
                return {"real": float(real), "kind": kind}
            except Exception as e:
                _log(f"jev: rally {rally['start']:.1f}-{rally['end']:.1f}: {type(e).__name__}: {e}")
                return None

        with ThreadPoolExecutor(max_workers=4) as pool:
            answers = list(pool.map(ask, rallies))
        found = {rally_key(r["start"], r["end"]): a for r, a in zip(rallies, answers) if a}
        stats = {"checked": len(found), "flagged": sum(a["real"] < JEV_CUT for a in found.values()),
                 "failed": len(rallies) - len(found), "sec": round(time.time() - t0, 1)}
        _log(f"jev: {stats}")
        return found, stats
    except Exception as e:
        _log(f"jev skipped: {type(e).__name__}: {e}")
        return {}, None


def in_background(fn, *args):
    """Run fn(*args) on a daemon thread; the returned wait() gives its result (or raises its error)."""
    box = {}

    def target():
        try:
            box["value"] = fn(*args)
        except BaseException as e:  # noqa: BLE001 -- re-raised by wait() in the caller's thread
            box["error"] = e

    t = threading.Thread(target=target, daemon=True)
    t.start()

    def wait():
        t.join()
        if "error" in box:
            raise box["error"]
        return box["value"]
    return wait


def clip_framings(video, csv_path, calib, clips, poses):
    """{clip file: 9:16 framing path} for every rally clip (src/framing.py); {} on any failure.

    Data only, for vertical reels: where a phone-shaped window sits over the
    clip as it plays, as fractions of the frame width, so the clip -- or its
    high-res swap later -- can be cropped without re-running detection. With
    poses (BADGES on) the window frames the server until the serve crosses
    the net, then keeps the ball and as many players as fit; without, it
    follows the ball. Best effort like badges: no framing never
    costs the reel.
    """
    try:
        from src import framing
        probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                                "stream=width,height", "-of", "json", video], capture_output=True, text=True, check=True)
        st = json.loads(probe.stdout)["streams"][0]
        # The ball track is in calibration-resolution pixels (pod_infer
        # writes predictions there); poses and W are this video's. A 720p
        # sub-stream against a 1080p calibration read every ball 1.5x too far
        # right, so the window ran to the frame's right edge (staging replays
        # #9-#10, 2026-10-28) -- scale the ball into the video's pixels.
        sx = st["width"] / float((calib.get("calibration_resolution") or [st["width"]])[0])
        xs = [None if x is None else x * sx for x in framing.tracked_ball_xs(csv_path, calib)]
        players = framing.on_court(poses)
        return {c["file"]: framing.clip_framing(xs, players, c, st["width"], st["height"]) for c in clips}
    except Exception as e:  # noqa: BLE001 -- see docstring
        _log(f"framing skipped: {type(e).__name__}: {e}")
        return {}


def clip_two_ball_rates(video, csv_path, calib, clips):
    """{clip file: two-ball rate} for every rally clip (src/two_ball.py); {} on any failure.

    Measured over the padded clip, as the 2026-11-24 test measured it. The
    console keeps a long clip with a high rate out of the top 10. Best effort
    like framing: a missing rate never costs the reel.
    """
    try:
        from src.tracknet import load_predictions
        from src.two_ball import two_ball_rate
        # pod_infer writes predictions in calibration-resolution pixels when
        # it has a calibration, as it always does here.
        size = calib.get("calibration_resolution") or _video_size(video)
        track = load_predictions(csv_path, CFR_FPS)
        out = {}
        for c in clips:
            rate = two_ball_rate(track, c["start"], c["end"], calib, size, CFR_FPS)
            if rate is not None:
                out[c["file"]] = round(rate, 3)
        return out
    except Exception as e:  # noqa: BLE001 -- see docstring
        _log(f"two-ball rate skipped: {type(e).__name__}: {e}")
        return {}


def clip_points(s3_in, video, blobs_path, calib, clips, poses, jev):
    """({clip file: {"point_p", "features"}}, stats) for every rally clip (src/point_model.py); ({}, None) on any failure.

    Poses are the hit finder's; frames it did not pose (the net-crossing fallback keeps none) are posed here.
    Best effort like framing: a missing P(point) never costs the reel."""
    try:
        import numpy as np
        from src import hit_finder, point_model
        from src.pose import pose_video_passes
        t0 = time.time()
        blobs = point_model.load_blobs(blobs_path, np.array(calib["homography"], float))
        need = sorted({g for c in clips for g in point_model.pose_frames(*point_model.clip_frames(c["start"], c["end"]))
                       if str(g) not in poses})
        if need:
            fetch_pose(s3_in)
            w, h = _video_size(video)
            H = hit_finder.homography(calib, w, h)
            model = load_pose_model()
            model = model.on_court(H) if hasattr(model, "on_court") else model
            poses = {**poses, **pose_video_passes(video, need, {"full": model}, H)["full"]}
        out = {c["file"]: point_model.clip_point(blobs, poses, c["start"], c["end"],
                                                 jev.get(rally_key(c["rally_start"], c["rally_end"]))) for c in clips}
        stats = {"clips": len(out), "posed_here": len(need), "sec": round(time.time() - t0, 1)}
        _log(f"point model: {stats}")
        return out, stats
    except Exception as e:  # noqa: BLE001 -- see docstring
        _log(f"point model skipped: {type(e).__name__}: {e}")
        return {}, None


def run():
    s3_in, s3_out = _r2_clients()
    # Fresh per job: a pod kept for a session's next part (ADR-130) must
    # never cut or upload the previous part's files.
    shutil.rmtree(WORKDIR, ignore_errors=True)
    os.makedirs(WORKDIR, exist_ok=True)

    # Must land before anything below shells out to "ffmpeg"/"ffprobe" --
    # the first such call is the segment concat a few lines down. Once per
    # pod: a kept pod already has them.
    _check_cancel("setup", "fetching ffmpeg...")
    for local_path, key in ((FFMPEG_LOCAL, FFMPEG_R2_KEY), (FFPROBE_LOCAL, FFPROBE_R2_KEY)):
        if os.path.exists(local_path):
            continue
        s3_in.download_file(BUCKET, key, local_path)
        os.chmod(local_path, 0o755)

    segment_keys = json.loads(os.environ["SEGMENT_KEYS_JSON"])
    # The view box (src/view_box.py): when the camera has one, the video is
    # cropped to it in the convert step below and everything after that works
    # on the box, with the calibration shifted to match. full_calib keeps the
    # stored, full-frame one for working out the crop.
    full_calib = json.loads(os.environ["CALIB_JSON"])
    calib = calib_for_box(full_calib)
    session_id = os.environ.get("SESSION_ID", JOB_ID)

    calib_path = os.path.join(WORKDIR, "calib.json")
    with open(calib_path, "w") as f:
        json.dump(calib, f)

    # --- Pull the venue's own raw segments straight from R2. This is the
    # actual fix: under the old design the operator's workstation
    # downloaded these, converted them, and re-uploaded a proxy -- two
    # hops through the operator's own uplink for bytes that never needed
    # to go anywhere near it. ---
    _check_cancel("download", f"downloading {len(segment_keys)} recording segment(s)...")
    seg_dir = os.path.join(WORKDIR, "segments")
    os.makedirs(seg_dir, exist_ok=True)
    local_segments = []
    for key in segment_keys:
        local = os.path.join(seg_dir, os.path.basename(key))
        s3_in.download_file(BUCKET, key, local)
        local_segments.append(local)

    if len(local_segments) == 1:
        raw_video = local_segments[0]
    else:
        list_path = os.path.join(WORKDIR, "concat_list.txt")
        raw_video = os.path.join(WORKDIR, "session_full.mkv")
        with open(list_path, "w") as f:
            for p in sorted(local_segments):
                f.write(f"file '{p}'\n")
        _run_ffmpeg(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0",
                     "-i", list_path, "-c", "copy", raw_video])

    # --- Same input gate run_cloud_job.py ran locally before spending
    # anything on this session -- cheapest check, still first. ---
    _check_cancel("input_check", "checking the recording's frame rate...")
    quality = check_video(raw_video)
    if not quality["passes"]:
        report_final_job_status(error=f"This recording can't be processed: {quality['reason']}")
        return

    _check_cancel("drift_check", "checking for camera drift...")
    samples, _ = drift_measure(raw_video, step_sec=60.0, width=960)
    bumps = find_bumps(samples, min_step_px=5.0)
    if bumps:
        span_x, span_y = drift_span(samples)
        _log(f"WARNING: {len(bumps)} camera bump(s), max span "
             f"{max(span_x, span_y):.0f}px (ADR-049) -- continuing anyway")

    # --- The step that used to need the operator's own NVIDIA card
    # (ADR-093 reason 1). Same ffmpeg recipe run_cloud_job.py's old local
    # version used, except `-vsync cfr` in place of `-fps_mode cfr`
    # (ffmpeg 5.1+). That substitution was originally forced by the pod's
    # apt-installed ffmpeg (Ubuntu 22.04's package predates the newer
    # spelling); that ffmpeg is gone as of PIC-154/PIC-156 and the pinned
    # BtbN build now used accepts BOTH spellings -- verified directly, not
    # assumed. Kept as `-vsync cfr` because it works on both old and new
    # and this is not the change to fold a cosmetic rename into.
    _check_cancel("convert", "converting to 30fps CFR...")
    cfr_video = os.path.join(WORKDIR, "video_cfr.mp4")
    # Off unless CONVERT_SKIP=1: skipping changes which frames TrackNet sees
    # (the encode is lossy), which moved ~40% of ball detections on a real
    # recording (2026-09-24) -- to be scored against hand labels first.
    crop = video_crop(full_calib, _video_size(raw_video))
    if crop:
        # Repackaging cannot crop: a boxed camera always takes the encode.
        skip, why = False, "the camera has a view box"
        _log(f"view box: cropping to {crop[0]}x{crop[1]} at ({crop[2]}, {crop[3]})")
    elif os.environ.get("CONVERT_SKIP") == "1":
        skip, why = convert_skippable(raw_video)
    else:
        skip, why = False, "convert skip is off"
    if skip:
        # Already exactly what the encode below would produce (ADR-130):
        # repackage the video stream as-is, in seconds, instead of re-encoding.
        _log(f"recording is already 30fps CFR H.264 ({why}) -- repackaging instead of re-encoding")
        _run_ffmpeg(["ffmpeg", "-y", "-v", "error", "-i", raw_video,
                     "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy",
                     "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
                     "-movflags", "+faststart", cfr_video])
    else:
        _log(f"converting to 30fps CFR: {why}")
        _encode_h264(["-err_detect", "ignore_err", "-i", raw_video],
                     (["-vf", "crop={}:{}:{}:{}".format(*crop)] if crop else []) +
                     ["-map", "0:v:0", "-map", "0:a:0?",
                      "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
                      "-vsync", "cfr", "-r", "30", cfr_video])

    _check_cancel("proxy", "preparing the inference/upload resolution...")
    if not calib.get("calibration_resolution"):
        _log("WARNING: calib.json has no calibration_resolution -- using full-res")
        proxy_video = cfr_video
    else:
        probe = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=height", "-of", "csv=p=0", cfr_video],
            capture_output=True, text=True, check=True)
        native_height = int(probe.stdout.strip())
        if native_height <= 1080:
            proxy_video = cfr_video
        else:
            proxy_video = os.path.join(WORKDIR, "video_proxy_1080p.mp4")
            _encode_h264(["-i", cfr_video, "-vf", "scale=-2:1080"],
                         ["-map", "0:v:0", "-map", "0:a:0?", "-c:a", "copy", proxy_video])

    # --- Weights: the R2-cached ball model (fetch_weights). ---
    _check_cancel("inference", "fetching model weights...")
    fetch_weights(s3_in, WORKDIR)

    _log("running TrackNet inference...")
    csv_path = os.path.join(WORKDIR, "predictions.csv")
    blobs_path = os.path.join(WORKDIR, "blobs.csv")
    infer_cmd = ["python3", os.path.join(REPO_ROOT, "scripts", "pod_infer.py"),
                 "--video", proxy_video, "--model", WEIGHTS_LOCAL,
                 "--output", csv_path, "--calib", calib_path,
                 "--heat-threshold", str(HEAT_LOW), "--blobs-out", blobs_path] + (["--crop-to-court"] if CROP_TO_COURT else [])
    inference_timing = _run_inference_streaming(infer_cmd)
    choice = apply_adaptive_threshold(csv_path, csv_path, high=HEAT_HIGH, healthy_rate=HEALTHY_DETECTION_RATE)
    _log(f"ball found in {choice['rate_at_high']:.1%} of frames at confidence {HEAT_HIGH} and "
         f"{choice['rate_at_low']:.1%} at {HEAT_LOW}; using "
         + (f"{HEAT_HIGH} (the venue already detects the ball well)" if choice["cut"] else f"{HEAT_LOW}"))

    # --- Cut, same as pod_cut.py did over SSH -- called directly now,
    # same functions, no subprocess/SSH round trip needed for something
    # already running in-process. ---
    _check_cancel("cut", "detecting rallies, ranking, cutting reel...")
    # A stretch with no rallies (a warm-up, a break, an empty court) is a
    # real outcome, far likelier now that a session is sent in 10-20 minute
    # parts (ADR-127): finish with no reels instead of crashing the job
    # (found in the 2026-09-23 auto-split rehearsal, ADR-129).
    detected = detect_candidates(proxy_video, csv_path, calib_path, occlusion_bridge=OCCLUSION_BRIDGE)
    segments = detected["segments"]
    if not segments:
        _log("no rallies found in this footage; finishing with no reels")
        finish_with_no_rallies()
        return
    # Clips and badges must share one rally list: a badge finds its clip by
    # the rally's own start/end (top_rallies_reel.py).
    hit_finder_info, hit_poses, far_poses = None, {}, {}
    if HIT_FINDER:
        segments, hit_finder_info, hit_poses = hit_finder_segments(s3_in, proxy_video, csv_path, calib,
                                                                   detected["times_crossed"], segments,
                                                                   far_poses=far_poses)
    # Jev needs only the rally times, so it asks while the GPU does badges and the clips are cut.
    jev_wait = None
    if JEV:
        jev_wait = in_background(jev_checks, proxy_video, segments, calib, hit_poses)
    badge_measures, poses = measure_badges(s3_in, proxy_video, segments, detected["times_crossed"], calib,
                                           known=hit_poses, far=far_poses) if BADGES else (None, None)
    _check_cancel("cut", "detecting rallies, ranking, cutting reel...")
    reel_dir = os.path.join(WORKDIR, "reel")
    logo_path = _fetch_logo(LOGO_URL, WORKDIR)
    # Rally clips only (operator 2026-11-25): each part's own full reel and quick hits
    # are no longer shown anywhere, so they are no longer cut, encoded or uploaded.
    top_result = build_top_rallies(proxy_video, csv_path, calib_path, os.path.join(reel_dir, "top"),
                                    session_id, n=None if BADGES else TOP_RALLIES_N, logo_path=logo_path,
                                    occlusion_bridge=OCCLUSION_BRIDGE,
                                    segments=segments if HIT_FINDER else None)
    stats = {"top_rallies": top_result["stats"], "hit_finder": hit_finder_info,
             "inference": inference_timing}
    _check_cancel("r2_download", "uploading finished reel(s) to R2...")
    # Brand-prefixed, and uploaded to OUTPUT_BUCKET (the private reels bucket
    # since ADR-142, 2026-09-29; the public one before), not BUCKET (this
    # job's private input) -- PIC-153, 2026-09-18. Before this,
    # every reel/burst/clip key was a flat reels/<id>.mp4 with no venue
    # attached to it at all; lib/reels.ts (console) still accepts that
    # exact old shape too, for the separate SSH-driven path that wasn't
    # migrated in the same change (see that file's own comment).
    # The count of clips is only known now, so each clip mints its own id at upload time.
    clip_ids = [str(uuid.uuid4()) for _ in top_result["manifest"]]
    files = [(os.path.join(reel_dir, "top", clip["file"]), reel_key(cid))
             for clip, cid in zip(top_result["manifest"], clip_ids)]
    # The uploads run while framing is worked out and Jev finishes; nothing below reads them.
    upload_pool = ThreadPoolExecutor(max_workers=4)
    uploads = [upload_pool.submit(s3_out.upload_file, path, OUTPUT_BUCKET, key) for path, key in files]
    framings = clip_framings(proxy_video, csv_path, calib, top_result["manifest"], poses)
    two_ball = clip_two_ball_rates(proxy_video, csv_path, calib, top_result["manifest"])
    jev, stats["jev"] = jev_wait() if jev_wait else ({}, None)
    points, stats["point_model"] = clip_points(s3_in, proxy_video, blobs_path, calib, top_result["manifest"], hit_poses, jev)
    for u in uploads:
        u.result()
    upload_pool.shutdown()

    reels = []
    for clip, clip_reel_id in zip(top_result["manifest"], clip_ids):
        clip_key = reel_key(clip_reel_id)
        verdict = jev.get(rally_key(clip["rally_start"], clip["rally_end"]))
        reels.append({
            "kind": "rally", "reel_id": clip_reel_id, "key": clip_key,
            "rank": clip["rank"],
            # 0-100, fixed scale (ADR-133): the share page ranks a session's
            # parts together by it.
            "score": clip["score"],
            "stats": {"total_duration_sec": clip["duration"], "n_chosen": 1},
            # Seconds within THIS part's proxy video (manifest_entry's
            # start/end, already padded by cut_clips) -- not sent for
            # full/burst below, since those concatenate many rallies and
            # have no single start/end. Lets the desktop later locate the
            # same stretch in its local high-res recording of this part
            # (dual-stream plan Stage 4/5).
            "start": clip["start"], "end": clip["end"],
            # The rally's own unpadded times: how the console finds this
            # clip again once it has decided a session's badges from every
            # part's result["badge_measures"] (src/badges.py decide()).
            "rally_start": clip["rally_start"], "rally_end": clip["rally_end"],
            # Where a 9:16 window sits over this clip as it plays (vertical
            # reels, src/framing.py); absent if framing failed.
            **({"framing": framings[clip["file"]]} if clip["file"] in framings else {}),
            # Which finder produced the rally: the console exempts hit-finder
            # clips from its sharper-cut score floor (reels.finder).
            "finder": rally_finder(hit_finder_info),
            **({"jev": verdict} if verdict else {}),
            # Sideways ball jumps per second: two balls in the air, i.e.
            # warm-up dinking (src/two_ball.py); absent if not measured.
            **({"two_ball_rate": two_ball[clip["file"]]} if clip["file"] in two_ball else {}),
            # P(real point) from the frozen point model and the features it read (src/point_model.py);
            # absent if not measured. Shadow only: nothing ranks by it yet.
            **({"point": points[clip["file"]]} if clip["file"] in points else {}),
        })

    # Retried, not best-effort: every reel above is already in R2 and this
    # message is the only thing that will ever tell the console they exist.
    # reel_bucket is OUTPUT_BUCKET here, not BUCKET (this job's private
    # input) -- reels.r2_bucket has to name where the reel actually landed,
    # or a later read of that row would look in the wrong bucket.
    report_final_job_status(done=True, stage="done", message="done", progress=None, result={
        "share_id": os.environ.get("SHARE_ID"), "reel_bucket": OUTPUT_BUCKET,
        "reels": reels, "stats": stats,
        # Measurements only: a badge is relative to the whole session, so
        # the console decides once it has every part's (src/badges.py).
        **({"badge_measures": badge_measures} if badge_measures else {}),
    })
    _log(f"done: {reels}")
    stash_for_archive(proxy_video, calib, {f: people + far_poses.get(f, []) for f, people in hit_poses.items()})


# Stashes upload here, not in WORKDIR: the next part empties WORKDIR while the last one may still be uploading.
STASH_DIR = "/workspace/stash"
# The upload in progress, if any. One at a time: a part that finds the last one still uploading keeps no copy.
_stash_upload = None
# How long the pod waits for an upload before it exits (finish_stash).
STASH_FINISH_SEC = 15 * 60


def stash_for_archive(video, calib, poses):
    """Leave this part's proxy video (no sound), poses and calibration in the ingest bucket for tonight's
    blurred copy (src/archive_job.py), when the console wants one. Prepares the files and returns; the upload runs
    in the background so the pod asks for its next part at once (a slow upload once held the next part up, and a
    pod neither working nor waiting is removed after 90 s). Uploads through one-file links: this machine holds no
    key. Never raises: a missing stash only means no copy for this part. The console deletes every stash by 06:00
    venue time."""
    global _stash_upload
    import gzip
    import cv2
    if not poses:
        _log("archive: nothing stashed: this part has no poses (the copy needs every 2nd frame posed)")
        return
    if _stash_upload is not None and _stash_upload.is_alive():
        _log("archive: nothing stashed for this part: the last part's stash is still uploading")
        return
    headers = {"Authorization": f"Bearer {JOB_TOKEN}"}
    url = f"{CONSOLE_URL}/api/runner/jobs/{JOB_ID}/archive/stash"
    os.makedirs(STASH_DIR, exist_ok=True)
    silent = os.path.join(STASH_DIR, f"{JOB_ID}_proxy.mp4")
    poses_gz = os.path.join(STASH_DIR, f"{JOB_ID}_poses.json.gz")
    try:
        r = requests.get(url, headers=headers, timeout=30)
        if r.status_code in (409, 503):
            return
        r.raise_for_status()
        links = r.json()["urls"]
        _run_ffmpeg(["ffmpeg", "-y", "-v", "error", "-i", video, "-map", "0:v:0", "-c:v", "copy", "-an",
                     "-movflags", "+faststart", silent])
        with gzip.open(poses_gz, "wt") as f:
            json.dump(poses, f, separators=(",", ":"))
        cap = cv2.VideoCapture(silent)
        frames, fps = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)), cap.get(cv2.CAP_PROP_FPS) or 30.0
        cap.release()
    except Exception as e:  # noqa: BLE001 -- see docstring
        _log(f"archive: nothing stashed for this part: {type(e).__name__}: {e}")
        _remove(silent, poses_gz)
        return
    _stash_upload = threading.Thread(target=_upload_stash, name="archive-stash",
                                     args=(url, headers, links, silent, poses_gz, calib, frames, fps))
    _stash_upload.start()


def _upload_stash(url, headers, links, silent, poses_gz, calib, frames, fps):
    try:
        for name, path, ctype in (("proxy", silent, "video/mp4"), ("poses", poses_gz, "application/gzip")):
            with open(path, "rb") as f:
                requests.put(links[name], data=f, headers={"Content-Type": ctype}, timeout=600).raise_for_status()
        requests.put(links["calib"], data=json.dumps(calib).encode(), headers={"Content-Type": "application/json"},
                     timeout=60).raise_for_status()
        requests.post(url, headers=headers, timeout=30, json={"frames": frames, "seconds": frames / fps}).raise_for_status()
        _log(f"archive: part stashed for tonight's copy ({os.path.getsize(silent) / 1e6:.0f} MB video)")
    except Exception as e:  # noqa: BLE001 -- a missing stash only means no copy for this part
        _log(f"archive: nothing stashed for this part: {type(e).__name__}: {e}")
    finally:
        _remove(silent, poses_gz)


def finish_stash(timeout=STASH_FINISH_SEC):
    """Wait for the upload in progress, if any, before the pod exits."""
    if _stash_upload is not None and _stash_upload.is_alive():
        _log("archive: finishing the last part's stash upload before exiting")
        _stash_upload.join(timeout)


def _remove(*paths):
    for p in paths:
        if os.path.exists(p):
            os.remove(p)


def finish_with_no_rallies():
    """Report a finished job that found no rallies: done, with no reels."""
    return report_final_job_status(done=True, stage="done", message="no rallies found", progress=None, result={
        "share_id": os.environ.get("SHARE_ID"), "reel_bucket": OUTPUT_BUCKET,
        "reels": [], "stats": {"n_candidates": 0},
    })


# --- Keeping the machine for the session's next part (ADR-130) ---
# Renting and setting up a machine costs ~2-6 minutes per part. A pod that
# finished a part of a playing session asks the console for the session's
# next part instead of shutting down; while it is asking, the console keeps
# that part for it rather than renting another machine. Only one pod waits
# per session, and it gives up after WARM_IDLE_SEC or once it's too close to
# the orchestrator's job deadline (WARM_ACCEPT_UNTIL, epoch seconds). Asked every
# WARM_POLL_SEC: a part that is ready waits half of that on average before work starts
# (15 s until 2026-11-25; 5 s costs a few more small requests while a machine waits).
WARM_POLL_SEC = 5
# Per-job settings the console sends for a next part: exactly the keys the
# orchestrator's podEnv sets per job. Anything else in a response is ignored.
JOB_ENV_KEYS = (
    "JOB_ID", "BRAND_ID", "LOGO_URL", "BUCKET", "OUTPUT_BUCKET", "SEGMENT_KEYS_JSON", "CALIB_JSON",
    "TARGET_SEC", "SESSION_ID", "REEL_ID", "BURST_REEL_ID", "SHARE_ID", "RECORDING_SESSION_ID",
    "R2_READ_ACCESS_KEY_ID", "R2_READ_SECRET_ACCESS_KEY", "R2_READ_SESSION_TOKEN",
    "R2_WRITE_ACCESS_KEY_ID", "R2_WRITE_SECRET_ACCESS_KEY", "R2_WRITE_SESSION_TOKEN",
)


def apply_job_env(env):
    """Switch this process to another job: the same settings a fresh pod
    would have read from its environment at start."""
    global JOB_ID, BUCKET, OUTPUT_BUCKET, BRAND_ID, LOGO_URL
    missing = [k for k in ("JOB_ID", "BUCKET", "OUTPUT_BUCKET", "BRAND_ID", "SEGMENT_KEYS_JSON", "CALIB_JSON",
                           "R2_READ_ACCESS_KEY_ID", "R2_WRITE_ACCESS_KEY_ID") if not env.get(k)]
    if missing:
        raise ValueError(f"next part is missing {', '.join(missing)}")
    for k in JOB_ENV_KEYS:
        os.environ[k] = str(env.get(k) or "")
    JOB_ID = os.environ["JOB_ID"]
    BUCKET = os.environ["BUCKET"]
    OUTPUT_BUCKET = os.environ["OUTPUT_BUCKET"]
    BRAND_ID = os.environ["BRAND_ID"]
    LOGO_URL = os.environ.get("LOGO_URL") or None


def ask_for_next_part(session_id, pod_id):
    """One ask: {"env": {...}} (a part, now claimed by this pod), {"stop": true}
    (another pod is already waiting, or the console said no), or {} (nothing
    yet). A failed ask is {}: keep waiting, the idle limit still applies."""
    try:
        r = requests.post(f"{CONSOLE_URL}/api/runner/sessions/{session_id}/next-part",
                          headers={"Authorization": f"Bearer {JOB_TOKEN}"},
                          json={"podId": pod_id}, timeout=30)
    except requests.RequestException as e:
        _log(f"next-part ask failed ({e}) -- will ask again")
        return {}
    if r.status_code == 204:
        return {}
    if r.status_code != 200:
        _log(f"next-part ask refused (HTTP {r.status_code}) -- stopping")
        return {"stop": True}
    try:
        return r.json()
    except ValueError:
        return {}


def wait_for_next_part(session_id, pod_id, idle_sec, accept_until, now=time.time, sleep=time.sleep, ask=None):
    """The next part's settings, or None when it's time to shut down."""
    ask = ask or ask_for_next_part
    give_up = now() + idle_sec
    while now() < min(give_up, accept_until):
        answer = ask(session_id, pod_id)
        if answer.get("env"):
            return answer["env"]
        if answer.get("stop"):
            return None
        sleep(WARM_POLL_SEC)
    return None


def run_reporting():
    """run(), with every ending reported to the console. 'done', 'cancelled' or 'failed'."""
    try:
        run()
        return "done"
    except Cancelled:
        _log("cancelled by operator")
        report_final_job_status(cancelled=True, message="cancelled")
        return "cancelled"
    except Exception as e:  # noqa: BLE001 -- report every failure, this pod is billed either way
        _log(f"FAILED: {e}")
        try:
            # Also retried: a failure nobody is told about leaves the job
            # sitting at 'running' until the orchestrator's own deadline, with
            # the real reason only ever printed in this pod's log -- and the
            # pod is about to delete itself.
            report_final_job_status(error=str(e)[:2000])
        except Exception:  # noqa: BLE001
            pass
        return "failed"


def prefetch_models():
    """Download the ball and pose models while a warm pod waits, so the part
    it takes skips both downloads. Best effort: run() fetches whatever is
    still missing, exactly as before."""
    try:
        s3_in, _ = _r2_clients()
        fetch_weights(s3_in, "/workspace")
        if BADGES or HIT_FINDER:
            fetch_pose(s3_in)
        _log("warm start: models ready")
    except Exception as e:  # noqa: BLE001 -- see docstring
        _log(f"warm start: prefetch skipped ({type(e).__name__}: {e})")


def warm_start():
    """A pod rented ahead of a session's first part (WARM_START, 2026-10-27):
    no part of its own. Report the warm job done -- that is the orchestrator's
    sign it started -- and fetch the models in the background, so the pod
    registers as the session's waiting machine straight away (the
    orchestrator terminates a pod that is neither running a part nor waiting
    for one). Returns the prefetch thread; join it before running a part."""
    report_final_job_status(done=True, stage="done", message="machine ready for this session's first part")
    t = threading.Thread(target=prefetch_models, daemon=True)
    t.start()
    return t


# Written when this pod's work is over. RunPod restarts a pod's container
# when its program exits (2026-10-27), which re-runs this file; a restart
# that finds the marker exits at once instead of re-reporting its job or
# registering as a session's waiting machine again, so the orchestrator sees
# a pod that is not needed and terminates it.
DONE_MARKER = "/workspace/.pod_driver_done"


def main():
    if os.path.exists(DONE_MARKER):
        _log("this pod already finished its work; exiting (waiting to be terminated)")
        return
    try:
        _main()
    finally:
        finish_stash()
        try:
            open(DONE_MARKER, "w").close()
        except OSError:
            pass


def _main():
    pod_id = os.environ.get("RUNPOD_POD_ID")  # RunPod sets this itself, every pod -- still used to identify this pod when asking for a session's next part, just not to delete itself any more (PIC-138)
    idle_sec = float(os.environ.get("WARM_IDLE_SEC") or 0)
    accept_until = float(os.environ.get("WARM_ACCEPT_UNTIL") or 0)
    outcome = None
    warm = os.environ.get("WARM_START") == "1"
    prefetch = None
    while True:
        if warm:
            prefetch = warm_start()
            outcome, warm = "done", False
        else:
            if prefetch is not None:
                prefetch.join()   # models in place before the part uses them
                prefetch = None
            outcome = run_reporting()
        session_id = os.environ.get("RECORDING_SESSION_ID")
        # A failure stops here: whatever broke may break the next part
        # too, and a fresh machine will take it instead.
        if outcome == "failed" or not (session_id and pod_id and idle_sec > 0):
            break
        _log(f"waiting up to {idle_sec / 60:.0f} min for this session's next part...")
        env = wait_for_next_part(session_id, pod_id, idle_sec, accept_until)
        if not env:
            _log("no next part -- shutting down")
            break
        try:
            apply_job_env(env)
        except ValueError as e:
            _log(f"could not take the next part ({e}) -- shutting down")
            break
        _log(f"took the session's next part: job {JOB_ID}")
    # No self-terminate here any more (PIC-138): this pod no longer holds a
    # RunPod key to do it with. run_reporting() above already PATCHed this
    # job's final status to the console before returning, which is what the
    # orchestrator/job_runner.py's own watch loop now acts on to terminate
    # this pod from the outside, within one poll interval.
    if outcome == "failed":
        sys.exit(1)


if __name__ == "__main__":
    main()
