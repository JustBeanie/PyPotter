"""Safe helpers for moving legacy PyPotter state into the web release."""

import sqlite3
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path


def upgrade_database(database_url: str) -> None:
    """Apply packaged migrations, adopting a database the web app already created."""
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import create_engine, inspect

    config = Config()
    scripts = Path(__file__).resolve().parent / "alembic"
    config.set_main_option("script_location", str(scripts).replace("%", "%%"))
    engine = create_engine(database_url)
    try:
        tables = set(inspect(engine).get_table_names())
    finally:
        engine.dispose()
    if "recognitions" in tables and "alembic_version" not in tables:
        command.stamp(config, "0001_initial")
    command.upgrade(config, "head")


def backup_database(database_path: Path) -> Path | None:
    if not database_path.exists():
        return None
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
    destination = database_path.with_name(
        f"{database_path.stem}.backup-{stamp}{database_path.suffix}"
    )
    # SQLite's backup API stays consistent while the web app is writing.
    with (
        closing(sqlite3.connect(database_path)) as source,
        closing(sqlite3.connect(destination)) as target,
    ):
        source.backup(target)
    return destination


def legacy_training_files(training_dir: Path) -> list[Path]:
    """Return legacy training files without mutating or deleting the corpus."""
    if not training_dir.exists():
        return []
    return sorted(path for path in training_dir.rglob("*") if path.is_file())
