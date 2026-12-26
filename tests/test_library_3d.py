"""End-to-end tests for the 3D Virtual Library routes and APIs.

Runs against an isolated temporary SQLite database via a pytest fixture so
other test modules (like tests/test_auth.py) and the real database are never
clobbered during pytest collection.
"""

import tempfile
from pathlib import Path

import pytest

import database
import auth
import books
import students
from app import app


@pytest.fixture()
def lib3d_env(monkeypatch):
    tmp_db = Path(tempfile.mkdtemp()) / "test_library_3d.db"
    monkeypatch.setattr(database, "DB_PATH", tmp_db)
    database.initialize_database()
    auth.LOGIN_FAILURES.clear()

    assert students.add_student("S101", "Alice Student", "CS")[0]
    conn = database.get_connection()
    alice_student_id = conn.execute(
        "SELECT id FROM students WHERE student_code = 'S101'"
    ).fetchone()["id"]
    conn.close()

    assert auth.create_user("admin3d", "admin-pw-1", "admin", "Librarian Admin")[0]
    assert auth.create_user(
        "student3d", "stud-pw-1", "student", "Alice Student", alice_student_id
    )[0]
    assert auth.create_user("teacher3d", "teach-pw-1", "teacher", "Prof Bob")[0]

    assert books.add_book("Clean Code", "Robert C. Martin", "978-0132350884", 2)[0]
    assert books.add_book("Single Copy Book", "Solo Author", "978-0000000001", 1)[0]

    app.config["TESTING"] = True
    return {"student_id": alice_student_id}


def _login(client, username, password):
    client.get("/login")
    with client.session_transaction() as sess:
        csrf = sess["csrf_token"]
    resp = client.post(
        "/login",
        data={"username": username, "password": password, "csrf_token": csrf},
    )
    assert resp.status_code == 302
    with client.session_transaction() as sess:
        return sess["csrf_token"]


def test_3d_routes_require_login(lib3d_env):
    client = app.test_client()
    assert client.get("/library-3d").status_code == 302
    assert client.get("/api/3d/books").status_code == 302
    assert client.post("/api/3d/borrow", json={"items": []}).status_code == 302


def test_all_user_dashboards_have_3d_mode_button(lib3d_env):
    for username, password in [
        ("admin3d", "admin-pw-1"),
        ("student3d", "stud-pw-1"),
        ("teacher3d", "teach-pw-1"),
    ]:
        client = app.test_client()
        _login(client, username, password)
        dash = client.get("/")
        assert dash.status_code == 200
        assert b"/library-3d" in dash.data
        assert b"3D Mode" in dash.data

        page = client.get("/library-3d")
        assert page.status_code == 200
        assert b"library3d/main.js" in page.data


def test_api_3d_books_exposes_exact_counts_and_role_scoped_students(lib3d_env):
    s_client = app.test_client()
    _login(s_client, "student3d", "stud-pw-1")
    data = s_client.get("/api/3d/books").get_json()
    assert data["ok"] is True
    assert len(data["books"]) == 2
    assert data["students"] == []
    titles = {b["title"]: b for b in data["books"]}
    assert titles["Clean Code"]["total_copies"] == 2
    assert titles["Clean Code"]["available_copies"] == 2
    assert titles["Single Copy Book"]["total_copies"] == 1

    a_client = app.test_client()
    _login(a_client, "admin3d", "admin-pw-1")
    adata = a_client.get("/api/3d/books").get_json()
    assert adata["ok"] is True
    assert len(adata["students"]) == 1
    assert adata["students"][0]["name"] == "Alice Student"


def test_api_3d_borrow_requires_valid_csrf(lib3d_env):
    client = app.test_client()
    _login(client, "student3d", "stud-pw-1")
    catalog = client.get("/api/3d/books").get_json()
    book_id = catalog["books"][0]["id"]

    resp = client.post("/api/3d/borrow", json={"items": [{"book_id": book_id}]})
    assert resp.status_code == 400
    assert "Session expired" in resp.get_json()["error"]


def test_student_borrow_updates_exact_inventory_and_blocks_overborrow(lib3d_env):
    client = app.test_client()
    csrf = _login(client, "student3d", "stud-pw-1")
    catalog = client.get("/api/3d/books").get_json()
    single = [b for b in catalog["books"] if b["title"] == "Single Copy Book"][0]

    resp = client.post(
        "/api/3d/borrow",
        json={"csrf_token": csrf, "items": [{"book_id": single["id"]}]},
    )
    assert resp.status_code == 200
    payload = resp.get_json()
    assert payload["ok"] is True
    assert payload["succeeded"] == 1
    assert payload["active_loans"] == 1
    updated = [b for b in payload["books"] if b["id"] == single["id"]][0]
    assert updated["available_copies"] == 0

    resp2 = client.post(
        "/api/3d/borrow",
        json={"csrf_token": csrf, "items": [{"book_id": single["id"]}]},
    )
    assert resp2.status_code == 400
    assert resp2.get_json()["failed"] == 1


def test_teacher_and_admin_borrow_paths(lib3d_env):
    t_client = app.test_client()
    t_csrf = _login(t_client, "teacher3d", "teach-pw-1")
    clean = [
        b for b in t_client.get("/api/3d/books").get_json()["books"]
        if b["title"] == "Clean Code"
    ][0]
    t_resp = t_client.post(
        "/api/3d/borrow",
        json={"csrf_token": t_csrf, "items": [{"book_id": clean["id"]}]},
    )
    assert t_resp.status_code == 200
    assert t_resp.get_json()["active_loans"] == 1

    a_client = app.test_client()
    a_csrf = _login(a_client, "admin3d", "admin-pw-1")
    a_resp = a_client.post(
        "/api/3d/borrow",
        json={
            "csrf_token": a_csrf,
            "student_id": lib3d_env["student_id"],
            "items": [{"book_id": clean["id"]}],
        },
    )
    assert a_resp.status_code == 200
    updated = [b for b in a_resp.get_json()["books"] if b["id"] == clean["id"]][0]
    assert updated["available_copies"] == 0
