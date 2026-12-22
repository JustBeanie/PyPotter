import base64
import shutil
from pathlib import Path

import cv2
import pytest

from pypotter.api import app as app_module
from pypotter.services.processor import SpellProcessor

CORPUS = Path(__file__).resolve().parent.parent / "Training"


def test_interrupted_seeding_is_completed_on_the_next_start(tmp_path, monkeypatch):
    training = tmp_path / "Training"
    copytree = shutil.copytree

    def interrupted(source, target):
        target.mkdir()
        shutil.copy2(next(source.glob("*.png")), target)
        raise OSError("disk full")

    monkeypatch.setattr(app_module.shutil, "copytree", interrupted)
    with pytest.raises(OSError, match="disk full"):
        app_module.seed_training(training)
    assert list(training.iterdir()) == []

    monkeypatch.setattr(app_module.shutil, "copytree", copytree)
    app_module.seed_training(training)
    for source in CORPUS.iterdir():
        assert len(list((training / source.name).iterdir())) == len(list(source.iterdir()))


def test_seeding_keeps_existing_spells(tmp_path):
    training = tmp_path / "Training"
    (training / "incendio").mkdir(parents=True)
    app_module.seed_training(training)
    assert list((training / "incendio").iterdir()) == []
    assert any((training / "reparo").iterdir())


def test_missing_corpus_is_reported(tmp_path, monkeypatch, caplog):
    monkeypatch.setattr(app_module, "bundled_training", lambda: None)
    app_module.seed_training(tmp_path / "Training")
    assert "No bundled training images" in caplog.text


def test_camera_and_web_requests_share_one_corpus_load(monkeypatch):
    processor = SpellProcessor(CORPUS)
    mistake = next((CORPUS / "mistakes").glob("*.png"))
    image = processor.decode_image(base64.b64encode(mistake.read_bytes()).decode())
    reads = 0
    imread = cv2.imread

    def counted(*args):
        nonlocal reads
        reads += 1
        return imread(*args)

    monkeypatch.setattr(cv2, "imread", counted)
    for _ in range(3):
        assert processor.classify(image, include_mistakes=True).spell == "mistakes"
        assert processor.classify(image).spell != "mistakes"
    assert reads == len(list(CORPUS.glob("*/*.png")))
