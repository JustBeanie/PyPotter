import base64

import cv2
import numpy as np
import pytest

pytest.importorskip("fastapi")
from fastapi.testclient import TestClient

from pypotter.api.app import create_app
from pypotter.config import Settings


@pytest.fixture()
def client(tmp_path):
    settings = Settings(
        data_dir=tmp_path,
        database_url=f"sqlite:///{tmp_path / 'test.db'}",
        training_dir=tmp_path / "Training",
    )
    return TestClient(create_app(settings))


def test_health_and_ready(client):
    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/ready").json()["status"] == "ready"


def test_recognition_is_persisted_and_returned_in_history(client):
    response = client.post("/api/v1/recognitions", json={"spell": "incendio"})
    assert response.status_code == 201
    assert response.json()["spell"] == "incendio"
    assert client.get("/api/v1/recognitions").json()["items"][0]["spell"] == "incendio"


def test_invalid_recognition_is_readable(client):
    response = client.post("/api/v1/recognitions", json={"spell": "not-a-spell"})
    assert response.status_code == 422
    assert "spell" in response.json()["message"].lower()


def test_custom_spell_training_is_available_for_casting_and_image_recognition(client):
    image = np.zeros((50, 50), dtype=np.uint8)
    cv2.line(image, (5, 40), (40, 5), 255, 4)
    success, encoded = cv2.imencode(".png", image)
    assert success
    sample = "data:image/png;base64," + base64.b64encode(encoded.tobytes()).decode("ascii")

    # Warm the existing corpus before training to verify that the cache is refreshed.
    assert client.post("/api/v1/recognitions", json={"image_base64": sample}).status_code == 201
    trained = client.post("/api/v1/spells/train", json={"name": "Lumos Maxima", "images": [sample]})
    assert trained.status_code == 201
    assert trained.json() == {"spell": "lumos_maxima", "added": 1}
    assert "lumos_maxima" in client.get("/api/v1/spells").json()
    assert (
        client.post("/api/v1/recognitions", json={"spell": "Lumos Maxima"}).json()["spell"]
        == "lumos_maxima"
    )
    recognized = client.post("/api/v1/recognitions", json={"image_base64": sample})
    assert recognized.status_code == 201
    assert recognized.json()["spell"] == "lumos_maxima"


def test_invalid_training_batch_does_not_create_a_spell(client):
    response = client.post(
        "/api/v1/spells/train", json={"name": "../bad", "images": ["not-an-image"]}
    )
    assert response.status_code == 422
    assert "bad" not in client.get("/api/v1/spells").json()


def test_recognition_id_beyond_the_database_range_is_not_found(client):
    response = client.get("/api/v1/recognitions/99999999999999999999")
    assert response.status_code == 404


def test_configured_image_limit_is_accepted_by_the_request_schema(tmp_path):
    settings = Settings(
        data_dir=tmp_path,
        training_dir=tmp_path / "Training",
        max_image_bytes=10 * 1024 * 1024,
        max_request_body_bytes=20 * 1024 * 1024,
    )
    image = np.zeros((50, 50), dtype=np.uint8)
    cv2.line(image, (5, 40), (40, 5), 255, 4)
    encoded = cv2.imencode(".png", image)[1].tobytes()
    # Decoders ignore data after the image, so this only makes the upload large.
    sample = base64.b64encode(encoded + bytes(6 * 1024 * 1024)).decode("ascii")
    response = TestClient(create_app(settings)).post(
        "/api/v1/recognitions", json={"image_base64": sample}
    )
    assert response.status_code == 201
