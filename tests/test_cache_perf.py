"""Tests for Redis caching layer, N+1 query elimination, and skeleton loaders."""

import tempfile
import time
from pathlib import Path

import pytest

import ai
import ai_data
import auth
import books
import cache
import database
import students
import transactions
from app import app


@pytest.fixture()
def perf_env(monkeypatch):
    tmp_db = Path(tempfile.mkdtemp()) / "test_perf.db"
    monkeypatch.setattr(database, "DB_PATH", tmp_db)
    monkeypatch.setattr(ai_data, "CACHE_PATH", tmp_db.parent / "no_ai_cache.json")
    monkeypatch.delenv("UPSTASH_REDIS_REST_URL", raising=False)
    monkeypatch.delenv("UPSTASH_REDIS_REST_TOKEN", raising=False)
    monkeypatch.delenv("REDIS_URL", raising=False)
    monkeypatch.delenv("KV_URL", raising=False)
    cache.cache_clear_memory()
    database.initialize_database()
    auth.LOGIN_FAILURES.clear()

    assert students.add_student("P101", "Perf Reader", "CS")[0]
    conn = database.get_connection()
    sid = conn.execute("SELECT id FROM students WHERE student_code='P101'").fetchone()["id"]
    conn.close()

    assert auth.create_user("perfadmin", "AdminPass9", "admin", "Perf Admin")[0]
    assert auth.create_user("perfstud", "StudPass9", "student", "Perf Reader", sid)[0]
    assert books.add_book("Designing Data-Intensive Apps", "Martin Kleppmann", "978-1449373320", 3)[0]
    assert books.add_book("Clean Architecture", "Robert C. Martin", "978-0134494166", 2)[0]
    app.config["TESTING"] = True
    return {"student_id": sid}


def _login(client, username, password):
    client.get("/login")
    with client.session_transaction() as sess:
        csrf = sess["csrf_token"]
    resp = client.post(
        "/login",
        data={"username": username, "password": password, "csrf_token": csrf},
    )
    assert resp.status_code == 302


def test_cache_set_get_ttl_and_prefix_invalidation():
    cache.cache_clear_memory()
    assert cache.cache_backend_name() == "memory"

    assert cache.cache_set("unit:alpha:1", {"ok": True}, ttl=10)
    assert cache.cache_set("unit:alpha:2", [1, 2, 3], ttl=10)
    assert cache.cache_set("unit:beta:1", "keep", ttl=10)

    assert cache.cache_get("unit:alpha:1") == {"ok": True}
    assert cache.cache_get("unit:alpha:2") == [1, 2, 3]

    cache.cache_invalidate_prefix("unit:alpha:")
    assert cache.cache_get("unit:alpha:1") is None
    assert cache.cache_get("unit:alpha:2") is None
    assert cache.cache_get("unit:beta:1") == "keep"

    assert cache.cache_set("unit:expire", "bye", ttl=1)
    time.sleep(1.1)
    assert cache.cache_get("unit:expire") is None


def test_user_cache_never_stores_password_hash(perf_env):
    u = auth.get_user_by_username("perfstud")
    fetched = auth.get_user_by_id(u["id"])
    assert fetched is not None
    assert "password_hash" not in fetched
    cached = cache.cache_get(f"folio:{database.db_cache_namespace()}:user:{u['id']}")
    assert cached is not None
    assert "password_hash" not in cached


def test_current_user_memoized_per_request(perf_env, monkeypatch):
    calls = {"count": 0}
    real_get = auth.get_user_by_id

    def counting_get(uid):
        calls["count"] += 1
        return real_get(uid)

    monkeypatch.setattr(auth, "get_user_by_id", counting_get)

    client = app.test_client()
    _login(client, "perfadmin", "AdminPass9")
    calls["count"] = 0

    with app.test_request_context("/"):
        from flask import session
        u = auth.get_user_by_username("perfadmin")
        session["user_id"] = u["id"]
        auth.current_user()
        auth.current_user()
        auth.current_user()
    assert calls["count"] == 1


def test_dashboard_non_blocking_skeleton_and_async_recommendations(perf_env, monkeypatch):
    # Ensure remote APIs are NOT called during GET /
    monkeypatch.setattr(ai_data, "_openlibrary_trending", lambda limit: [{"title": "Remote Trend", "author": "Author", "isbn": None}])
    monkeypatch.setattr(ai_data, "_openlibrary_new_releases", lambda limit: [{"title": "Remote New", "author": "Author", "isbn": None}])

    client = app.test_client()
    _login(client, "perfadmin", "AdminPass9")

    dash = client.get("/")
    assert dash.status_code == 200
    assert b"ai-skeleton-grid" in dash.data
    assert b"page-skeleton-overlay" in dash.data
    assert b"nav-progress-bar" in dash.data

    # Async recommendations endpoint populates Redis cache
    rec_resp = client.get("/api/recommendations")
    assert rec_resp.status_code == 200
    payload = rec_resp.get_json()
    assert payload["ok"] is True
    assert payload["cache_backend"] == "memory"
    assert len(payload["trending_books"]) >= 1
    assert len(payload["new_releases"]) >= 1

    # Second dashboard render hits warm cache -> no skeleton needed
    dash2 = client.get("/")
    assert dash2.status_code == 200
    assert b'data-ai-ready="1"' in dash2.data


def test_book_and_tx_mutations_invalidate_cached_stats_and_3d_books(perf_env):
    client = app.test_client()
    _login(client, "perfstud", "StudPass9")

    before = client.get("/api/3d/books").get_json()
    ddia = [b for b in before["books"] if "Designing" in b["title"]][0]
    assert ddia["available_copies"] == 3

    # Add a new book -> cache invalidated immediately
    assert books.add_book("New Cached Book", "New Author", "978-9999999999", 1)[0]
    after_add = client.get("/api/3d/books").get_json()
    assert len(after_add["books"]) == 3

    # Borrow a copy -> available_copies updates immediately
    user = auth.get_user_by_username("perfstud")
    ok, _ = transactions.issue_book_for_user(ddia["id"], user)
    assert ok
    after_borrow = client.get("/api/3d/books").get_json()
    ddia_after = [b for b in after_borrow["books"] if b["id"] == ddia["id"]][0]
    assert ddia_after["available_copies"] == 2


def test_skeleton_loaders_present_on_login_and_3d_page(perf_env):
    client = app.test_client()
    login_html = client.get("/login").data
    assert b"login-skeleton-card" in login_html

    _login(client, "perfadmin", "AdminPass9")
    lib3d_html = client.get("/library-3d").data
    assert b"sim-skel-shelves" in lib3d_html
    assert b"sim-skel-minimap" in lib3d_html


def test_performance_indexes_created(perf_env):
    conn = database.get_connection()
    idx_names = {
        row["name"]
        for row in conn.execute("SELECT name FROM sqlite_master WHERE type='index'").fetchall()
    }
    conn.close()
    for expected in (
        "idx_transactions_book_id",
        "idx_transactions_loaner_status",
        "idx_transactions_student_id",
        "idx_transactions_status",
        "idx_suggestions_student_status",
        "idx_suggestions_teacher_id",
        "idx_feedback_student_id",
    ):
        assert expected in idx_names
