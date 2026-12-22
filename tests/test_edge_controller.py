"""Exercise the MQTT wake controller with a real worker process and no broker."""

import logging
import socket
import time
from threading import Thread, Timer
from types import SimpleNamespace

import paho.mqtt.client as mqtt
import pytest
import requests

from pypotter.config import Settings
from pypotter.edge import EdgeController
from pypotter.integrations.mqtt import configure_client


class FakeClient:
    def __init__(self, *args, **kwargs):
        self.published = []
        self.subscriptions = []

    def is_connected(self):
        return True

    def subscribe(self, topic, qos):
        self.subscriptions.append(topic)

    def publish(self, topic, payload, qos, retain):
        self.published.append(payload)
        return SimpleNamespace(rc=0, wait_for_publish=lambda timeout: None)

    def __getattr__(self, name):
        return lambda *args, **kwargs: None


@pytest.fixture()
def controller(tmp_path, monkeypatch):
    monkeypatch.setattr(mqtt, "Client", FakeClient)
    # The worker process reads its settings from the environment.
    monkeypatch.setenv("PYPOTTER_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("PYPOTTER_DATABASE_URL", f"sqlite:///{(tmp_path / 'edge.db').as_posix()}")
    monkeypatch.setenv("PYPOTTER_TRAINING_DIR", str(tmp_path / "Training"))
    monkeypatch.setenv("PYPOTTER_ENABLE_MQTT", "false")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    settings = Settings(
        mqtt_host="localhost", mqtt_username="user", mqtt_password="pass", edge_mode="off"
    )
    return EdgeController(settings, "127.0.0.1", port)


def send(controller, payload, topic="pypotter/edge/set"):
    controller._on_message(None, None, SimpleNamespace(topic=topic, payload=payload))


def test_commands_are_validated(controller):
    controller.target = None
    send(controller, b"ON", topic="pypotter/events")
    send(controller, b"REBOOT")
    send(controller, b"ON" + b" " * 20)
    assert controller.target is None
    send(controller, b" headless\n")
    assert controller.target == "headless"


def test_stop_request_is_not_lost_before_the_wait_begins(controller):
    pending = controller._work_pending
    checks = 0

    def signal_after_first_idle_check():
        nonlocal checks
        result = pending()
        if not result:
            checks += 1
            controller.stopping = True
        return result

    controller._work_pending = signal_after_first_idle_check

    def wake():
        with controller.condition:
            controller.condition.notify()

    # Without the wait timeout, only this fallback would end the run.
    fallback = Timer(10, wake)
    fallback.start()
    started = time.monotonic()
    try:
        assert controller.run() == 0
    finally:
        fallback.cancel()
    assert checks
    assert time.monotonic() - started < 5


def test_worker_follows_commands_and_recovers_from_a_crash(controller):
    published = controller.client.published
    failures = []

    def wait_for(description, check, timeout=30):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if check():
                return
            time.sleep(0.05)
        raise AssertionError(f"Timed out waiting for {description}; published {published}")

    def status(path):
        try:
            return requests.get(f"http://127.0.0.1:{controller.port}{path}", timeout=2).status_code
        except requests.RequestException:
            return None

    def drive():
        try:
            controller._on_connect(controller.client, None, {}, 0, None)
            wait_for("OFF", lambda: published == ["OFF"])
            send(controller, b"HEADLESS")
            wait_for("the API", lambda: status("/ready") == 200)
            assert status("/") == 404
            controller.worker.kill()
            wait_for("ERROR", lambda: published[-1] == "ERROR")
            send(controller, b"ON")
            wait_for("the web app", lambda: status("/") == 200)
            send(controller, b"OFF")
            wait_for("OFF", lambda: published[-1] == "OFF")
            wait_for("a closed port", lambda: status("/health") is None)
        except BaseException as exc:
            failures.append(exc)
        finally:
            controller._shutdown()

    driver = Thread(target=drive)
    driver.start()
    assert controller.run() == 0
    driver.join()
    if failures:
        raise failures[0]
    assert published == ["OFF", "HEADLESS", "ERROR", "ON", "OFF", "UNAVAILABLE"]


def test_unreachable_broker_is_reported_once(caplog):
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    configure_client(client, "localhost", "user", "hunter2", False)
    with caplog.at_level(logging.WARNING):
        client.on_connect_fail(client, None)
        client.on_connect_fail(client, None)
    assert caplog.text.count("Cannot reach the MQTT broker at localhost") == 1
    assert "hunter2" not in caplog.text
