import sqlite3
from contextlib import closing

import pytest

from pypotter.api.app import create_app
from pypotter.cli import main
from pypotter.config import Settings, get_settings
from pypotter.migration import backup_database


@pytest.fixture()
def database(tmp_path, monkeypatch):
    path = tmp_path / "pypotter.db"
    monkeypatch.setenv("PYPOTTER_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("PYPOTTER_DATABASE_URL", f"sqlite:///{path.as_posix()}")
    monkeypatch.setenv("PYPOTTER_TRAINING_DIR", str(tmp_path / "Training"))
    # Migration must not depend on the source checkout's alembic.ini.
    monkeypatch.chdir(tmp_path)
    get_settings.cache_clear()
    yield path
    get_settings.cache_clear()


def query(path, statement):
    with closing(sqlite3.connect(path)) as connection:
        return connection.execute(statement).fetchall()


def test_migrate_creates_and_reuses_a_database(database):
    assert main(["migrate"]) == 0
    assert main(["migrate"]) == 0
    assert query(database, "SELECT version_num FROM alembic_version") == [("0001_initial",)]
    assert query(database, "SELECT * FROM recognitions") == []


def test_migrate_adopts_a_database_created_by_the_web_app(database):
    app = create_app(Settings())
    app.state.session_factory.kw["bind"].dispose()
    with closing(sqlite3.connect(database)) as connection, connection:
        connection.execute("INSERT INTO recognitions (spell, source) VALUES ('incendio', 'spell')")

    assert main(["migrate"]) == 0
    assert query(database, "SELECT version_num FROM alembic_version") == [("0001_initial",)]
    assert query(database, "SELECT spell FROM recognitions") == [("incendio",)]


def test_backup_keeps_every_copy(tmp_path):
    path = tmp_path / "pypotter.db"
    assert backup_database(path) is None
    with closing(sqlite3.connect(path)) as connection, connection:
        connection.execute("CREATE TABLE casts (spell TEXT)")
        connection.execute("INSERT INTO casts VALUES ('reparo')")

    first, second = backup_database(path), backup_database(path)
    assert first != second
    assert query(first, "SELECT spell FROM casts") == [("reparo",)]


def test_unknown_spell_is_reported_without_a_traceback(database, capsys):
    assert main(["recognize", "nope"]) == 2
    assert "Unknown spell 'nope'" in capsys.readouterr().err
