import json
import sqlite3
import tempfile
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

import database


def test_turso_pipeline_url_converts_libsql_scheme():
    assert (
        database._turso_pipeline_url("libsql://folio-user.turso.io")
        == "https://folio-user.turso.io/v2/pipeline"
    )
    assert (
        database._turso_pipeline_url("https://folio-user.turso.io/")
        == "https://folio-user.turso.io/v2/pipeline"
    )


def test_encode_and_decode_roundtrip():
    assert database._encode_arg(None) == {"type": "null"}
    assert database._encode_arg(True) == {"type": "integer", "value": "1"}
    assert database._encode_arg(42) == {"type": "integer", "value": "42"}
    assert database._encode_arg(3.5) == {"type": "float", "value": 3.5}
    assert database._encode_arg("folio") == {"type": "text", "value": "folio"}
    blob_arg = database._encode_arg(b"abc")
    assert blob_arg["type"] == "blob"

    assert database._decode_cell({"type": "null"}) is None
    assert database._decode_cell({"type": "integer", "value": "42"}) == 42
    assert database._decode_cell({"type": "float", "value": 3.5}) == 3.5
    assert database._decode_cell({"type": "text", "value": "folio"}) == "folio"
    assert database._decode_cell(blob_arg) == b"abc"


def test_split_sql_statements_ignores_semicolons_in_strings_and_comments():
    script = """
    -- comment; with semicolon
    CREATE TABLE t (id INTEGER PRIMARY KEY, note TEXT DEFAULT 'a;b');
    /* block;
       comment; */
    INSERT INTO t (note) VALUES ('hello; world');
    """
    stmts = database._split_sql_statements(script)
    assert len(stmts) == 2
    assert "CREATE TABLE t" in stmts[0]
    assert "INSERT INTO t" in stmts[1]


def test_turso_row_behaves_like_sqlite_row():
    row = database._TursoRow(["id", "title"], [1, "Dune"])
    assert row["id"] == 1
    assert row["title"] == "Dune"
    assert row[0] == 1
    assert row[1] == "Dune"
    assert dict(row) == {"id": 1, "title": "Dune"}
    assert list(row) == [1, "Dune"]
    assert len(row) == 2


def test_turso_connection_executes_and_maps_integrity_error():
    ok_resp = MagicMock()
    ok_resp.__enter__.return_value.read.return_value = json.dumps({
        "baton": "b1",
        "results": [
            {"type": "ok", "response": {"type": "execute", "result": {"cols": [], "rows": []}}},
            {
                "type": "ok",
                "response": {
                    "type": "execute",
                    "result": {
                        "cols": [{"name": "id"}, {"name": "title"}],
                        "rows": [[{"type": "integer", "value": "7"}, {"type": "text", "value": "1984"}]],
                        "affected_row_count": 0,
                        "last_insert_rowid": None,
                    },
                },
            },
        ],
    }).encode("utf-8")

    err_resp = MagicMock()
    err_resp.__enter__.return_value.read.return_value = json.dumps({
        "baton": "b1",
        "results": [
            {"type": "error", "error": {"message": "UNIQUE constraint failed: books.isbn"}},
        ],
    }).encode("utf-8")

    close_resp = MagicMock()
    close_resp.__enter__.return_value.read.return_value = json.dumps({
        "baton": None,
        "results": [{"type": "ok", "response": {"type": "close"}}],
    }).encode("utf-8")

    conn = database.TursoConnection("libsql://test-db.turso.io", "tok")
    with patch("urllib.request.urlopen", side_effect=[ok_resp, err_resp, close_resp]):
        row = conn.execute("SELECT id, title FROM books WHERE id = ?", (7,)).fetchone()
        assert dict(row) == {"id": 7, "title": "1984"}
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute("INSERT INTO books (isbn) VALUES (?)", ("dup",))
        conn.close()


def test_initial_admin_bootstrap_runs_once(monkeypatch):
    tmp_db = Path(tempfile.mkdtemp()) / "bootstrap.db"
    monkeypatch.setattr(database, "DB_PATH", tmp_db)
    monkeypatch.delenv("TURSO_DATABASE_URL", raising=False)
    monkeypatch.setenv("INITIAL_ADMIN_USERNAME", "librarian")
    monkeypatch.setenv("INITIAL_ADMIN_PASSWORD", "super-secret-123")
    monkeypatch.setenv("INITIAL_ADMIN_NAME", "Head Librarian")

    database.initialize_database()
    database.initialize_database()

    conn = database.get_connection()
    try:
        rows = conn.execute("SELECT username, role, name FROM users").fetchall()
        assert len(rows) == 1
        assert dict(rows[0]) == {
            "username": "librarian",
            "role": "admin",
            "name": "Head Librarian",
        }
    finally:
        conn.close()
