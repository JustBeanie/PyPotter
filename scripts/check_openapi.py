import json
from pathlib import Path

from pypotter.api.app import app

checked_in = json.loads(Path("openapi.json").read_text(encoding="utf-8"))
generated = app.openapi()
if checked_in != generated:
    raise SystemExit("openapi.json is stale; run python -m scripts.export_openapi")
