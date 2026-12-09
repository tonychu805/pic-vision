# The bulk of pod_driver.py (R2 downloads, ffmpeg, GPU inference) can't be
# meaningfully unit-tested any more than run_cloud_job.py's equivalent
# steps could -- it needs a real pod. What IS testable without one is the
# one piece every stage depends on: the cancellation channel. A cancel
# request has to actually stop a running pod (which is billed per minute),
# so this is worth pinning even though the rest needs a real RunPod job to
# verify (cloud_pipeline/pod_driver.py's own module docstring explains the
# HTTPS-reporting design this exercises).
import os
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

os.environ.setdefault("JOB_ID", "test-job-id")
os.environ.setdefault("JOB_TOKEN", "test-token")
os.environ.setdefault("BUCKET", "test-bucket")
os.environ.setdefault("OUTPUT_BUCKET", "test-output-bucket")
os.environ.setdefault("BRAND_ID", "test-brand-id")

from cloud_pipeline import pod_driver  # noqa: E402


def _fake_console(responses):
    """A real local HTTP server standing in for the console's
    PATCH /api/runner/jobs/<id> route -- same reasoning as
    bandwidth.test.js's withServer(): a mocked request object would only
    prove the mock, not that patch_job() sends what the real route expects."""
    seen = []

    class Handler(BaseHTTPRequestHandler):
        def do_PATCH(self):
            length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(length)
            seen.append({"path": self.path, "auth": self.headers.get("Authorization"), "body": body})
            status, payload = responses.pop(0)
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(payload.encode())

        def log_message(self, *a):
            pass  # keep test output clean

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, seen


@pytest.fixture
def console_url(monkeypatch):
    def _start(responses):
        server, seen = _fake_console(responses)
        monkeypatch.setattr(pod_driver, "CONSOLE_URL", f"http://127.0.0.1:{server.server_port}")
        return seen, server
    started = []

    def start(responses):
        seen, server = _start(responses)
        started.append(server)
        return seen
    yield start
    for s in started:
        s.shutdown()


def test_patch_job_sends_the_job_id_and_bearer_token(console_url):
    seen = console_url([(200, '{"cancelRequested": false}')])
    result = pod_driver.patch_job(stage="convert", message="converting...")
    assert result is False
    assert len(seen) == 1
    assert seen[0]["path"] == "/api/runner/jobs/test-job-id"
    assert seen[0]["auth"] == "Bearer test-token"
    assert b'"stage": "convert"' in seen[0]["body"] or b'"stage":"convert"' in seen[0]["body"]


def test_patch_job_treats_409_as_a_cancel_signal(console_url):
    # A 409 means the console reclaimed this job (another runner, or an
    # operator cancel) -- same contract job_runner.py's own patch_job uses.
    console_url([(409, "")])
    assert pod_driver.patch_job(stage="cut") is True


def test_patch_job_treats_explicit_cancelRequested_as_a_cancel_signal(console_url):
    console_url([(200, '{"cancelRequested": true}')])
    assert pod_driver.patch_job(stage="inference") is True


def test_console_unreachable_does_not_stop_a_running_gpu_job(monkeypatch):
    # Pointed at a port nothing is listening on -- the console being briefly
    # unreachable must not read as "cancel", or a network blip would kill a
    # job already running (and being billed for) on a real GPU pod.
    monkeypatch.setattr(pod_driver, "CONSOLE_URL", "http://127.0.0.1:1")
    assert pod_driver.patch_job(stage="inference") is False


def test_check_cancel_raises_when_the_console_says_stop(console_url):
    console_url([(200, '{"cancelRequested": true}')])
    with pytest.raises(pod_driver.Cancelled):
        pod_driver._check_cancel("cut", "detecting rallies...")


def test_check_cancel_is_silent_when_the_console_says_continue(console_url):
    console_url([(200, '{"cancelRequested": false}')])
    pod_driver._check_cancel("cut", "detecting rallies...")  # must not raise


# --- _run_inference_streaming: the reader-thread/queue path added because a
# plain `for line in proc.stdout` would block forever with no heartbeat if
# pod_infer.py ever went quiet -- exercised against a REAL subprocess (a
# tiny Python script standing in for pod_infer.py), not a mocked Popen,
# since the whole point is proving the queue/timeout mechanics actually
# work under a real process, not that a mock does what the mock says.

_FAKE_INFER_SCRIPT = """
import time
print("Video: 900 frames @ 30.0 fps = 30.0s", flush=True)
for i in range(1, 4):
    time.sleep(0.05)
    print(f"  {i * 300}/900  60 fps  ETA {(3 - i) * 0.1:.1f} min", flush=True)
"""

_HANGING_INFER_SCRIPT = """
import time
print("Video: 900 frames @ 30.0 fps = 30.0s", flush=True)
time.sleep(30)  # simulates a stall with zero output -- must not block the reader
"""


def test_inference_streaming_reports_real_progress_from_a_real_subprocess(console_url, monkeypatch):
    monkeypatch.setattr(pod_driver, "PROGRESS_PATCH_INTERVAL_SEC", 0)  # patch on every line for this test
    seen = console_url([(200, '{"cancelRequested": false}')] * 10)
    pod_driver._run_inference_streaming(["python3", "-c", _FAKE_INFER_SCRIPT])
    progress_bodies = [s["body"] for s in seen if b'"progress"' in s["body"]]
    assert len(progress_bodies) >= 1, "at least one real progress line should have been parsed and sent"
    assert b'"current": 300' in progress_bodies[0] or b'"current":300' in progress_bodies[0]


def test_inference_streaming_sends_a_heartbeat_even_with_no_output_yet(console_url, monkeypatch):
    # The hanging script prints one line then goes silent for 30s -- if the
    # reader thread/queue fix regressed back to a plain blocking readline,
    # this test would itself hang instead of completing quickly.
    monkeypatch.setattr(pod_driver, "PROGRESS_PATCH_INTERVAL_SEC", 0.2)
    monkeypatch.setattr(pod_driver, "INFERENCE_TIMEOUT_SEC", 0.6)
    console_url([(200, '{"cancelRequested": false}')] * 10)
    with pytest.raises(TimeoutError):
        pod_driver._run_inference_streaming(["python3", "-c", _HANGING_INFER_SCRIPT])


def test_inference_streaming_kills_the_process_on_a_real_cancel(console_url, monkeypatch):
    monkeypatch.setattr(pod_driver, "PROGRESS_PATCH_INTERVAL_SEC", 0)
    # First heartbeat says continue, second says stop -- proves a
    # mid-inference cancel actually reaches and kills the subprocess
    # rather than only being checked between stages.
    console_url([(200, '{"cancelRequested": false}'), (200, '{"cancelRequested": true}')] + [(200, '{"cancelRequested": false}')] * 8)
    with pytest.raises(pod_driver.Cancelled):
        pod_driver._run_inference_streaming(["python3", "-c", _FAKE_INFER_SCRIPT])


# --- The final report is the one that can't be dropped -------------------
#
# patch_job() swallows every failure by design, which is right for progress
# and wrong for the report that ends a job: by then the reels are already in
# R2 and the console is the only thing that will ever know. A single 500 at
# that moment left the pod self-terminating, job_runner.py marking the job
# errored ("pod disappeared without reporting"), and its cleanup deleting
# the venue's uploaded segments -- asking for a re-upload and a second GPU
# job for output that was already complete.


def test_final_report_retries_until_the_console_answers(console_url, monkeypatch):
    monkeypatch.setattr(pod_driver, "FINAL_REPORT_BACKOFF_SEC", 0)
    seen = console_url([(500, "{}"), (502, "{}"), (200, "{}")])
    assert pod_driver.report_final_job_status(done=True, stage="done") is True
    assert len(seen) == 3, "should have kept trying until one landed"


def test_final_report_gives_up_rather_than_holding_a_billed_pod_forever(console_url, monkeypatch):
    monkeypatch.setattr(pod_driver, "FINAL_REPORT_BACKOFF_SEC", 0)
    monkeypatch.setattr(pod_driver, "FINAL_REPORT_ATTEMPTS", 3)
    seen = console_url([(500, "{}")] * 3)
    assert pod_driver.report_final_job_status(error="boom") is False
    assert len(seen) == 3


def test_final_report_treats_409_as_delivered(console_url, monkeypatch):
    # 409 means the row already moved on (cancelled, or reclaimed) -- an
    # answer, not a delivery failure. Retrying it would be pointless and
    # would delay self-termination on a billed pod.
    monkeypatch.setattr(pod_driver, "FINAL_REPORT_BACKOFF_SEC", 0)
    seen = console_url([(409, "{}")])
    assert pod_driver.report_final_job_status(done=True) is True
    assert len(seen) == 1


def test_progress_reports_are_still_best_effort(console_url):
    # The other half of the contract: a failed *progress* report must not
    # retry or raise, or a console blip would stall a running GPU job.
    seen = console_url([(500, "{}")])
    assert pod_driver.patch_job(stage="inference") is False
    assert len(seen) == 1


# --- PIC-138: the pod holds two scoped credentials and no account key --------
#
# pod_driver.py used to build one S3 client from the account's own R2 keys and
# use it for everything: read every venue's footage, write and DELETE anywhere.
# It now builds two, from credentials the console minted for this one job.
import re  # noqa: E402
import inspect  # noqa: E402


def _scoped_env(monkeypatch):
    for direction in ("READ", "WRITE"):
        monkeypatch.setenv(f"R2_{direction}_ACCESS_KEY_ID", f"{direction}-KEY")
        monkeypatch.setenv(f"R2_{direction}_SECRET_ACCESS_KEY", f"{direction}-SECRET")
        monkeypatch.setenv(f"R2_{direction}_SESSION_TOKEN", f"{direction}-TOKEN")
    monkeypatch.setenv("CLOUDFLARE_R2_ACCOUNT_ID", "acct")


def _creds_of(client):
    # botocore keeps these on the request signer; there is no public getter.
    c = client._request_signer._credentials
    return c.access_key, c.secret_key, c.token


def test_the_pod_builds_a_read_client_and_a_write_client_on_different_credentials(monkeypatch):
    _scoped_env(monkeypatch)
    s3_in, s3_out = pod_driver._r2_clients()
    assert _creds_of(s3_in) == ("READ-KEY", "READ-SECRET", "READ-TOKEN")
    assert _creds_of(s3_out) == ("WRITE-KEY", "WRITE-SECRET", "WRITE-TOKEN")


def test_both_clients_carry_a_session_token(monkeypatch):
    # The whole mechanism: without the token R2 sees a plain access key and
    # secret it has never heard of, and 403s -- or worse, if the two ever
    # happened to be the account's own, quietly works at full privilege.
    _scoped_env(monkeypatch)
    for client in pod_driver._r2_clients():
        assert _creds_of(client)[2], "a scoped credential without its session token is not scoped"


def test_missing_scoped_credentials_fail_loudly_and_never_fall_back(monkeypatch):
    # The account's own keys are deliberately present here. If the pod could
    # reach for them when the scoped ones are missing, a runner that failed
    # to fetch credentials would still produce a working pipeline -- and the
    # security change would be undone with nothing ever failing.
    monkeypatch.setenv("CLOUDFLARE_R2_ACCOUNT_ID", "acct")
    monkeypatch.setenv("CLOUDFLARE_R2_ACCESS_KEY_ID", "ACCOUNT-KEY")
    monkeypatch.setenv("CLOUDFLARE_R2_SECRET_ACCESS_KEY", "ACCOUNT-SECRET")
    for name in ("R2_READ_ACCESS_KEY_ID", "R2_READ_SECRET_ACCESS_KEY", "R2_READ_SESSION_TOKEN",
                 "R2_WRITE_ACCESS_KEY_ID", "R2_WRITE_SECRET_ACCESS_KEY", "R2_WRITE_SESSION_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    with pytest.raises(KeyError, match="R2_READ_ACCESS_KEY_ID"):
        pod_driver._r2_clients()


def test_no_code_on_the_pod_reads_the_account_r2_keys():
    # A tripwire on the source, because the failure it guards is silent: a
    # later edit that reads CLOUDFLARE_R2_SECRET_ACCESS_KEY again would work
    # perfectly on a pod that still happened to receive it, and nothing
    # would fail until the day that stopped being true.
    code = "\n".join(
        line for line in inspect.getsource(pod_driver).splitlines()
        if not line.lstrip().startswith("#")
    )
    # Docstring prose may mention the names; code may not READ them.
    reads = re.findall(r"environ(?:\.get)?\s*[\[(]\s*[\"']CLOUDFLARE_R2_(?:ACCESS_KEY_ID|SECRET_ACCESS_KEY)", code)
    assert reads == [], f"pod_driver.py reads the account's R2 keys again: {reads}"


def test_the_shared_files_the_pod_reads_are_covered_by_its_read_credential():
    # MIRRORS lib/podGrants.ts SHARED_READ_PREFIXES in the console repo,
    # which cannot be imported here. The read credential covers this job's
    # segments plus these two folders and nothing else, so a pod dependency
    # that moves to a new prefix is not a test failure anywhere -- it is a
    # job that 403s minutes into a billed GPU run. This is the tripwire.
    granted = ("pipeline/", "weights/")
    pose_keys = tuple(f"{n}_R2_KEY" for files in pod_driver.POSE_FILES.values() for n in files)
    for name in ("FFMPEG_R2_KEY", "FFPROBE_R2_KEY", "WEIGHTS_R2_KEY") + pose_keys:
        key = getattr(pod_driver, name)
        assert key.startswith(granted), f"{name}={key!r} is outside the read credential's prefixes {granted}"


def test_every_reel_the_pod_uploads_lands_in_its_venues_reel_folder():
    # The write credential covers <brand>/reels/ and nothing else. Every
    # upload must use a key built under that prefix, or the final upload of
    # a real job 403s -- the most expensive place to find out.
    assert pod_driver.reel_key("abc") == f"{pod_driver.BRAND_ID}/reels/abc.mp4"
    source = inspect.getsource(pod_driver.run)
    # The uploads are the (path, key) pairs in `files`: every rally clip, keyed by reel_key
    # (a part's own full reel and quick hits are no longer made, operator 2026-11-25).
    files = source[source.index("files = "):source.index("upload_pool = ")]
    assert re.findall(r"\(os\.path\.join\([^)]*\),\s*(\w+(?:\(\w+\))?)\)", files) == ["reel_key(cid)"]
    assert "BRAND_ID}/reels" not in source, "a key is built by hand instead of reel_key"


def test_reads_use_the_read_client_and_writes_use_the_write_client():
    # Crossing them is a real bug: the read credential has no PutObject and
    # the write credential has no GetObject, so either mistake 403s a job.
    source = inspect.getsource(pod_driver.run)
    assert not re.search(r"s3_out\.download_file", source)
    assert not re.search(r"s3_in\.upload_file", source)
    assert len(re.findall(r"s3_in\.download_file", source)) == 2
    # Every reel goes up through one call, submitted to the upload pool with the write client.
    assert re.findall(r"s3_out\.upload_file", source) == ["s3_out.upload_file"]
    assert re.search(r"submit\(s3_out\.upload_file, path, OUTPUT_BUCKET, key\)", source)
    # The ball model's download moved into fetch_weights (2026-11-12): run()
    # must hand it the read client, and it must only read with it.
    assert re.search(r"fetch_weights\(s3_in,", source)
    weights = inspect.getsource(pod_driver.fetch_weights)
    assert len(re.findall(r"s3_in\.download_file", weights)) == 2      # .tar and .pt branches
    assert not re.search(r"upload_file|s3_out", weights)


# --- NVENC -> libx264 fallback (2026-09-21) ---------------------------------
# Tournament 2's pod landed on an RTX 4090 and the convert step died with the
# stderr below. Paired: the fallback must fire on that, and must NOT fire when
# NVENC works or when the failure is the input's fault (the same command line
# contains "h264_nvenc" either way, so matching on the message would be wrong).

REAL_NVENC_STDERR = (
    "[h264_nvenc @ 0x623db706e500] OpenEncodeSessionEx failed: unsupported device (2): (no details)\n"
    "[h264_nvenc @ 0x623db706e500] No capable devices found\n"
    "Nothing was written into output file, because at least one of its streams received no packets."
)


def _record_ffmpeg(monkeypatch, outcomes):
    calls = []

    def fake(args):
        calls.append(args)
        outcome = outcomes.pop(0)
        if outcome is not None:
            raise pod_driver.FfmpegError(" ".join(args) + "\n" + outcome, outcome)

    monkeypatch.setattr(pod_driver, "_run_ffmpeg", fake)
    return calls


def _codec(args):
    return args[args.index("-c:v") + 1]


def test_encode_falls_back_to_libx264_when_nvenc_is_unavailable(monkeypatch):
    calls = _record_ffmpeg(monkeypatch, [REAL_NVENC_STDERR, None])
    pod_driver._encode_h264(["-i", "in.mkv"], ["-an", "-vsync", "cfr", "-r", "30", "out.mp4"])
    assert [_codec(c) for c in calls] == ["h264_nvenc", "libx264"]
    # same input and same output on the retry, so the rest of the pipeline sees no difference
    for c in calls:
        assert c[c.index("-i") + 1] == "in.mkv" and c[-1] == "out.mp4"
        assert c[-6:-1] == ["-an", "-vsync", "cfr", "-r", "30"]
    assert "-pix_fmt" in calls[1] and "yuv420p" in calls[1]


def test_encode_does_not_retry_when_nvenc_works(monkeypatch):
    calls = _record_ffmpeg(monkeypatch, [None])
    pod_driver._encode_h264(["-i", "in.mkv"], ["-an", "out.mp4"])
    assert [_codec(c) for c in calls] == ["h264_nvenc"]


def test_encode_does_not_retry_a_failure_that_is_not_about_nvenc(monkeypatch):
    calls = _record_ffmpeg(monkeypatch, ["in.mkv: Invalid data found when processing input"])
    with pytest.raises(pod_driver.FfmpegError, match="Invalid data"):
        pod_driver._encode_h264(["-i", "in.mkv"], ["-an", "out.mp4"])
    assert [_codec(c) for c in calls] == ["h264_nvenc"]


def test_encode_reports_the_libx264_error_if_the_fallback_also_fails(monkeypatch):
    calls = _record_ffmpeg(monkeypatch, [REAL_NVENC_STDERR, "libx264 exploded"])
    with pytest.raises(pod_driver.FfmpegError, match="libx264 exploded"):
        pod_driver._encode_h264(["-i", "in.mkv"], ["-an", "out.mp4"])
    assert len(calls) == 2


def test_a_stretch_with_no_rallies_finishes_done_with_no_reels(console_url, monkeypatch):
    # Not an error: the job is done, the console files no reels, and the
    # session's other parts carry the share page (2026-09-23 rehearsal).
    import json
    monkeypatch.setenv("SHARE_ID", "11111111-1111-4111-8111-111111111111")
    seen = console_url([(200, "{}")])
    assert pod_driver.finish_with_no_rallies() is True
    body = json.loads(seen[0]["body"])
    assert body["done"] is True and "error" not in body
    assert body["message"] == "no rallies found"
    assert body["result"]["reels"] == []
    assert body["result"]["share_id"] == "11111111-1111-4111-8111-111111111111"


# --- Skipping the convert step (ADR-130) ---

H264 = {"codec_name": "h264", "pix_fmt": "yuv420p", "height": 1080}


def _mkv_times(n, start=0.0):
    # A desktop .mkv stores millisecond timestamps: 30fps lands as 33/34 ms steps.
    return [start + round(i / 30, 3) for i in range(n)]


def test_convert_is_skipped_for_a_clean_30fps_h264_recording():
    ok, why = pod_driver.cfr_verdict(H264, _mkv_times(18000))
    assert ok, why


def test_convert_is_kept_for_anything_the_encode_would_change():
    t = _mkv_times(18000)
    cases = {
        "hevc": ({**H264, "codec_name": "hevc"}, t),
        "4:2:2 pixels": ({**H264, "pix_fmt": "yuv422p"}, t),
        "above 1080p": ({**H264, "height": 1620}, t),
        "15fps camera": (H264, [i / 15 for i in range(9000)]),
        "a dropped frame": (H264, t[:500] + t[501:]),
        "a duplicated timestamp": (H264, t[:500] + [t[500]] + t[500:]),
        "starts late": (H264, _mkv_times(18000, start=5.0)),
        "unreadable": (None, []),
    }
    for name, (stream, pts) in cases.items():
        ok, why = pod_driver.cfr_verdict(stream, pts)
        assert not ok, f"{name} should convert, got skip ({why})"


def test_convert_is_kept_when_the_probe_fails(tmp_path):
    ok, why = pod_driver.convert_skippable(str(tmp_path / "missing.mkv"))
    assert not ok and "could not probe" in why


# --- Keeping the machine for the next part (ADR-130) ---

class _Clock:
    def __init__(self):
        self.t = 1000.0

    def now(self):
        return self.t

    def sleep(self, s):
        self.t += s


def test_a_waiting_pod_takes_the_next_part_when_it_arrives():
    c = _Clock()
    answers = iter([{}, {}, {"env": {"JOB_ID": "job-2"}}])
    env = pod_driver.wait_for_next_part("s1", "pod-1", idle_sec=720, accept_until=c.t + 3600,
                                        now=c.now, sleep=c.sleep, ask=lambda s, p: next(answers))
    assert env == {"JOB_ID": "job-2"}
    assert c.t == 1000.0 + 2 * pod_driver.WARM_POLL_SEC


def test_a_waiting_pod_gives_up_after_the_idle_limit():
    c = _Clock()
    asks = []
    env = pod_driver.wait_for_next_part("s1", "pod-1", idle_sec=60, accept_until=c.t + 3600,
                                        now=c.now, sleep=c.sleep, ask=lambda s, p: asks.append(1) or {})
    assert env is None
    assert c.t >= 1060 and len(asks) == 60 // pod_driver.WARM_POLL_SEC


def test_a_pod_near_the_job_deadline_takes_no_more_parts():
    c = _Clock()
    env = pod_driver.wait_for_next_part("s1", "pod-1", idle_sec=720, accept_until=c.t - 1,
                                        now=c.now, sleep=c.sleep, ask=lambda s, p: {"env": {"JOB_ID": "x"}})
    assert env is None


def test_a_second_waiting_pod_is_told_to_stop():
    c = _Clock()
    env = pod_driver.wait_for_next_part("s1", "pod-2", idle_sec=720, accept_until=c.t + 3600,
                                        now=c.now, sleep=c.sleep, ask=lambda s, p: {"stop": True})
    assert env is None and c.t == 1000.0


def _next_part_env(job_id="job-2"):
    return {
        "JOB_ID": job_id, "BRAND_ID": "brand-1", "LOGO_URL": "", "BUCKET": "in-bucket", "OUTPUT_BUCKET": "out-bucket",
        "SEGMENT_KEYS_JSON": '["a/seg.mkv"]', "CALIB_JSON": "{}", "TARGET_SEC": "180", "SESSION_ID": "s",
        "REEL_ID": "r", "BURST_REEL_ID": "b", "SHARE_ID": "sh", "RECORDING_SESSION_ID": "rs",
        "R2_READ_ACCESS_KEY_ID": "k1", "R2_READ_SECRET_ACCESS_KEY": "s1", "R2_READ_SESSION_TOKEN": "t1",
        "R2_WRITE_ACCESS_KEY_ID": "k2", "R2_WRITE_SECRET_ACCESS_KEY": "s2", "R2_WRITE_SESSION_TOKEN": "t2",
    }


def test_taking_the_next_part_reports_to_that_part_and_uses_its_storage_pass(console_url, monkeypatch):
    for k in pod_driver.JOB_ENV_KEYS:
        monkeypatch.setenv(k, "old")
    for g in ("JOB_ID", "BUCKET", "OUTPUT_BUCKET", "BRAND_ID", "LOGO_URL"):
        monkeypatch.setattr(pod_driver, g, getattr(pod_driver, g))
    pod_driver.apply_job_env(_next_part_env("job-2"))
    assert (pod_driver.JOB_ID, pod_driver.BUCKET, pod_driver.OUTPUT_BUCKET) == ("job-2", "in-bucket", "out-bucket")
    assert os.environ["R2_READ_ACCESS_KEY_ID"] == "k1" and os.environ["LOGO_URL"] == ""
    seen = console_url([(200, "{}")])
    pod_driver.patch_job(stage="setup")
    assert seen[0]["path"] == "/api/runner/jobs/job-2"


def test_a_next_part_without_its_storage_pass_is_refused(monkeypatch):
    for g in ("JOB_ID", "BUCKET", "OUTPUT_BUCKET", "BRAND_ID", "LOGO_URL"):
        monkeypatch.setattr(pod_driver, g, getattr(pod_driver, g))
    env = _next_part_env()
    del env["R2_READ_ACCESS_KEY_ID"]
    with pytest.raises(ValueError, match="R2_READ_ACCESS_KEY_ID"):
        pod_driver.apply_job_env(env)


def test_clip_framings_gives_each_rally_clip_a_path(tmp_path, monkeypatch):
    import subprocess
    from src import framing
    video = str(tmp_path / "v.mp4")
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=1280x720:d=4:r=30",
                    "-pix_fmt", "yuv420p", video], check=True)
    monkeypatch.setattr(framing, "tracked_ball_xs", lambda csv, calib, fps=30.0: [1200.0] * 60 + [100.0] * 60)
    clips = [{"file": "rally_001.mp4", "start": 0.0, "end": 2.0}, {"file": "rally_002.mp4", "start": 2.0, "end": 4.0}]
    got = pod_driver.clip_framings(video, "unused.csv", {}, clips, poses=None)
    assert set(got) == {"rally_001.mp4", "rally_002.mp4"}
    assert got["rally_001.mp4"]["x"][0] > 0.8 and got["rally_002.mp4"]["x"][-1] < 0.2


def test_clip_framings_puts_the_ball_where_it_is_when_the_video_is_smaller_than_the_calibration(tmp_path, monkeypatch):
    # A 720p upload against a 1080p calibration (production's dual-stream
    # sub-stream): the ball track is in calibration pixels, so a ball at the
    # middle of the court (x=960 of 1920) must frame the middle of the 1280-wide
    # video -- not 960/1280 = 0.75 (staging replays #9-#10).
    import subprocess
    from src import framing
    video = str(tmp_path / "v.mp4")
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=1280x720:d=2:r=30",
                    "-pix_fmt", "yuv420p", video], check=True)
    monkeypatch.setattr(framing, "tracked_ball_xs", lambda csv, calib, fps=30.0: [960.0] * 60)
    clips = [{"file": "rally_001.mp4", "start": 0.0, "end": 2.0}]
    got = pod_driver.clip_framings(video, "unused.csv", {"calibration_resolution": [1920, 1080]}, clips, poses=None)
    assert all(abs(x - 0.5) < 0.02 for x in got["rally_001.mp4"]["x"])
    # Paired: with no calibration_resolution the track is taken as the video's own pixels.
    got = pod_driver.clip_framings(video, "unused.csv", {}, clips, poses=None)
    assert all(abs(x - 0.75) < 0.02 for x in got["rally_001.mp4"]["x"])


def test_clip_framings_never_costs_the_reel():
    assert pod_driver.clip_framings("/no/such/video.mp4", "x.csv", {}, [{"file": "a", "start": 0, "end": 1}], None) == {}


# --- warm start: a pod rented ahead of a session's first part (2026-10-27) ---

def test_warm_start_reports_in_then_waits_for_the_first_part_without_running_a_job(monkeypatch):
    calls = []
    monkeypatch.setenv("WARM_START", "1")
    monkeypatch.setenv("RECORDING_SESSION_ID", "sess-1")
    monkeypatch.setenv("RUNPOD_POD_ID", "pod-1")
    monkeypatch.setenv("WARM_IDLE_SEC", "60")
    monkeypatch.setattr(pod_driver, "report_final_job_status", lambda **kw: calls.append(("report", kw.get("done"))))
    import threading
    started = threading.Event()
    release = threading.Event()

    def slow_prefetch():
        started.set()
        release.wait(5)
        calls.append(("prefetch done",))
    monkeypatch.setattr(pod_driver, "prefetch_models", slow_prefetch)
    monkeypatch.setattr(pod_driver, "run_reporting", lambda: calls.append(("run",)) or "done")

    def wait(*a, **k):
        started.wait(5)
        calls.append(("wait",))   # asked while the models are still downloading
        release.set()
    monkeypatch.setattr(pod_driver, "wait_for_next_part", wait)
    pod_driver.main()
    assert calls[:2] == [("report", True), ("wait",)]


def test_warm_start_runs_the_part_it_is_handed(monkeypatch):
    calls = []
    monkeypatch.setenv("WARM_START", "1")
    monkeypatch.setenv("RECORDING_SESSION_ID", "sess-1")
    monkeypatch.setenv("RUNPOD_POD_ID", "pod-1")
    monkeypatch.setenv("WARM_IDLE_SEC", "60")
    handed = iter([{"JOB_ID": "part-1"}, None])
    monkeypatch.setattr(pod_driver, "report_final_job_status", lambda **kw: None)
    monkeypatch.setattr(pod_driver, "prefetch_models", lambda: None)
    monkeypatch.setattr(pod_driver, "prefetch_models", lambda: calls.append(("prefetched",)))
    monkeypatch.setattr(pod_driver, "apply_job_env", lambda env: calls.append(("took", env["JOB_ID"])))
    monkeypatch.setattr(pod_driver, "run_reporting", lambda: calls.append(("run",)) or "done")
    monkeypatch.setattr(pod_driver, "wait_for_next_part", lambda *a, **k: next(handed))
    pod_driver.main()
    # The part runs only after the background download has finished.
    assert calls.index(("prefetched",)) < calls.index(("run",))
    assert ("took", "part-1") in calls


# Paired: an ordinary job pod is unchanged -- it runs its own job first.
def test_without_warm_start_the_pod_runs_its_own_job_first(monkeypatch):
    calls = []
    monkeypatch.delenv("WARM_START", raising=False)
    monkeypatch.delenv("RECORDING_SESSION_ID", raising=False)
    monkeypatch.setattr(pod_driver, "run_reporting", lambda: calls.append("run") or "done")
    monkeypatch.setattr(pod_driver, "warm_start", lambda: calls.append("warm"))
    pod_driver.main()
    assert calls == ["run"]



# --- RunPod restarts a finished pod's container (2026-10-27) ---

def test_a_restarted_pod_that_already_finished_exits_at_once(monkeypatch, tmp_path):
    marker = tmp_path / "done"
    monkeypatch.setattr(pod_driver, "DONE_MARKER", str(marker))
    ran = []
    monkeypatch.delenv("WARM_START", raising=False)
    monkeypatch.delenv("RECORDING_SESSION_ID", raising=False)
    monkeypatch.setattr(pod_driver, "run_reporting", lambda: ran.append("run") or "done")
    pod_driver.main()
    assert ran == ["run"] and marker.exists()
    pod_driver.main()   # the container restarts
    assert ran == ["run"], "a restart must not run the job or wait for parts again"


# Paired: a pod whose run failed still marks itself done -- a restart must not retry on a billing GPU.
def test_a_failed_pod_is_marked_done_too(monkeypatch, tmp_path):
    import pytest
    marker = tmp_path / "done"
    monkeypatch.setattr(pod_driver, "DONE_MARKER", str(marker))
    monkeypatch.delenv("WARM_START", raising=False)
    monkeypatch.delenv("RECORDING_SESSION_ID", raising=False)
    monkeypatch.setattr(pod_driver, "run_reporting", lambda: "failed")
    with pytest.raises(SystemExit):
        pod_driver.main()
    assert marker.exists()


@pytest.fixture(autouse=True)
def _done_marker_in_tmp(monkeypatch, tmp_path):
    """No test ever reads or writes the real /workspace marker."""
    monkeypatch.setattr(pod_driver, "DONE_MARKER", str(tmp_path / "pod_driver_done"))


def test_the_ball_detector_runs_at_productions_single_cut():
    # 2026-11-12 (operator): k14 at production's 0.5, which the hit finder was judged on.
    # The per-video step stays wired (HEAT_LOW < HEAT_HIGH turns it back on); at equal
    # values it changes nothing.
    assert pod_driver.HEAT_LOW == pod_driver.HEAT_HIGH == 0.5
    source = inspect.getsource(pod_driver.run)
    assert '"--heat-threshold", str(HEAT_LOW)' in source
    assert "apply_adaptive_threshold(csv_path, csv_path, high=HEAT_HIGH" in source


def test_the_ball_model_sees_the_whole_frame_with_k14():
    # 2026-11-12 (operator): the Court 3 crop went with the unfinished Court 3 weights; k14
    # runs on the whole frame, as production and as the hit finder was judged on. The flag
    # stays wired for the Court 3 work.
    assert pod_driver.CROP_TO_COURT is False
    assert "k14" in pod_driver.WEIGHTS_R2_KEY
    assert '"--crop-to-court"' in inspect.getsource(pod_driver.run)


def _write_predictions(path, xs):
    with open(path, "w") as f:
        f.write("Frame,Visibility,X,Y\n")
        for i, x in enumerate(xs):
            f.write(f"{i},1,{x},{1080 * 0.6}\n" if x is not None else f"{i},0,-1,-1\n")


def test_clip_two_ball_rates_reads_the_track_in_calibration_pixels(tmp_path):
    # pod_infer writes predictions in calibration pixels on the pod; a 720p
    # video (never opened here) must not rescale them. Court 0..20 ft spans
    # x = 0..1920 px through this calibration, so 288 px is 3 ft, 1632 px 17 ft.
    calib = {"calibration_resolution": [1920, 1080],
             "homography": [[20 / 1920, 0, 0], [0, 44 / 1080, 0], [0, 0, 1]]}
    csv_path = str(tmp_path / "p.csv")
    _write_predictions(csv_path, [288, 1632] * 30 + [960 + i for i in range(60)])
    clips = [{"file": "warmup.mp4", "start": 0.0, "end": 59 / 30}, {"file": "point.mp4", "start": 2.0, "end": 4.0}]
    got = pod_driver.clip_two_ball_rates("/not/opened.mp4", csv_path, calib, clips)
    assert got["warmup.mp4"] == pytest.approx(59 / (59 / 30), rel=1e-3)
    assert got["point.mp4"] == 0


def test_clip_two_ball_rates_never_costs_the_reel():
    assert pod_driver.clip_two_ball_rates("/no/such/video.mp4", "/no/such.csv", {}, [{"file": "a", "start": 0, "end": 1}]) == {}


def test_clip_points_uses_the_hit_finders_poses_and_jev(tmp_path, monkeypatch):
    blobs = tmp_path / "blobs.csv"
    blobs.write_text("Frame,X,Y,Conf\n" + "".join(f"{f},10,{5 if (f // 15) % 2 else 40},0.9\n" for f in range(300)))
    monkeypatch.setattr(pod_driver, "load_pose_model", lambda: pytest.fail("every frame was already posed"))
    from src import point_model
    clip = {"file": "a.mp4", "start": 0.0, "end": 10.0, "rally_start": 3.0, "rally_end": 8.5}
    poses = {str(g): [{"court": [10.0, 45.0]}, {"court": [10.0, 2.0]}] for g in point_model.pose_frames(0, 300)}
    jev = {pod_driver.rally_key(3.0, 8.5): {"real": 0.9, "kind": "real_point"}}
    out, stats = pod_driver.clip_points(None, "/not/opened.mp4", str(blobs), {"homography": [[1, 0, 0], [0, 1, 0], [0, 0, 1]]},
                                        [clip], poses, jev)
    assert stats["posed_here"] == 0
    assert out["a.mp4"]["features"]["jev_real"] == 0.9 and out["a.mp4"]["features"]["back_court"] == 1.0
    assert 0 <= out["a.mp4"]["point_p"] <= 1


def test_clip_points_never_costs_the_reel():
    assert pod_driver.clip_points(None, "/no/such.mp4", "/no/such.csv", {}, [{"file": "a"}], {}, {}) == ({}, None)
