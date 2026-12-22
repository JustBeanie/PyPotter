"""Behavior of the standalone camera script and its Home Assistant client."""

import cv2
import numpy as np
import pytest
import requests

import PyPotter
from HassApi import HassApi
from pypotter.domain.models import Recognition
from pypotter.integrations.home_assistant import HomeAssistantClient


def response(status, headers=None):
    result = requests.Response()
    result.status_code = status
    result.headers.update(headers or {})
    result._content = b""
    return result


@pytest.fixture()
def camera(monkeypatch):
    """Feed frames to the script; None is a failed read, and the end stops it."""

    def install(frames):
        remaining = iter(frames)

        class Capture:
            def __init__(self, source):
                pass

            def read(self):
                try:
                    frame = next(remaining)
                except StopIteration:
                    raise KeyboardInterrupt from None
                return frame is not None, frame

            def release(self):
                pass

        monkeypatch.setattr(cv2, "VideoCapture", Capture)
        monkeypatch.setattr(PyPotter.time, "sleep", lambda seconds: None)

    return install


def blank():
    return np.zeros((64, 64, 3), dtype=np.uint8)


def test_default_arguments_run_without_window_support(camera, monkeypatch, caplog):
    def unsupported(*args):
        raise cv2.error("The function is not implemented")

    for name in ("namedWindow", "imshow", "waitKey", "destroyAllWindows"):
        monkeypatch.setattr(cv2, name, unsupported)
    camera([blank(), blank()])

    PyPotter.main(["0", "http://localhost:8123", "token"])

    assert "cannot show windows" in caplog.text


def test_camera_outage_is_reported_once_without_its_source(camera, caplog):
    camera([None, None, None, blank()])

    PyPotter.main(
        ["rtsp://user:hunter2@camera/stream", "http://localhost:8123", "token", "False", "False"]
    )

    assert caplog.text.count("Cannot read the camera") == 1
    assert caplog.text.count("Camera is available") == 1
    assert "hunter2" not in caplog.text


def test_failed_cast_does_not_log_the_token(camera, monkeypatch, caplog):
    def reject(*args, headers, **kwargs):
        raise requests.exceptions.InvalidHeader(f"Invalid header: {headers['Authorization']}")

    monkeypatch.setattr(requests, "post", reject)
    monkeypatch.setattr(PyPotter.WandTracker, "update", lambda *args: [(5.0, 5.0), (40.0, 40.0)])
    monkeypatch.setattr(
        PyPotter.SpellProcessor,
        "classify",
        lambda *args, **kwargs: Recognition("incendio", 1.0, "image", None),
    )
    camera([blank()])

    PyPotter.main(["0", "http://localhost:8123", "top-secret", "False", "False"])

    assert "InvalidHeader" in caplog.text
    assert "top-secret" not in caplog.text


@pytest.mark.parametrize(
    "trigger",
    [
        lambda: HassApi("http://localhost:8123", "token").TriggerAutomation("automation.wand_x"),
        lambda: HomeAssistantClient("http://localhost:8123", "token").trigger_spell("x"),
    ],
)
def test_redirect_is_not_a_successful_cast(monkeypatch, trigger):
    monkeypatch.setattr(
        requests, "post", lambda *args, **kwargs: response(301, {"Location": "https://ha.test/"})
    )
    with pytest.raises(requests.HTTPError, match="redirected"):
        trigger()


def test_legacy_client_normalizes_its_settings(monkeypatch):
    calls = []

    def post(url, *, headers, **kwargs):
        calls.append((url, headers["Authorization"]))
        return response(200)

    monkeypatch.setattr(requests, "post", post)
    HassApi("http://localhost:8123/", "token\r\n").TriggerAutomation("automation.wand_x")
    assert calls == [("http://localhost:8123/api/services/automation/trigger", "Bearer token")]
