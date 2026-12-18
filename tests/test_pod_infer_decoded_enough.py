"""pod_infer refuses a truncated decode but not a short part missing a frame or two."""
import pytest

pytest.importorskip("cv2")
from scripts.pod_infer import decoded_enough  # noqa: E402


def test_short_part_missing_two_frames_passes():
    assert decoded_enough(40, 42)
    assert decoded_enough(87, 89)


def test_truncated_long_video_fails():
    assert not decoded_enough(930, 121_013)
    assert not decoded_enough(100, 108)


def test_full_decode_and_unknown_count_pass():
    assert decoded_enough(108_000, 108_000)
    assert decoded_enough(500, 0)


def test_long_video_keeps_the_two_percent_bar():
    assert decoded_enough(98_000, 100_000)
    assert not decoded_enough(97_000, 100_000)
