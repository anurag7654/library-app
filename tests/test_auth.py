"""End-to-end auth tests for the Library Management System.

Uses an isolated temporary SQLite database (never the real one). The
suite creates its own tester account at import time, so there are no
hardcoded or seeded credentials anywhere in the project.
"""

import tempfile
from pathlib import Path

import database
import auth

# ---- Isolated DB setup runs before the app is imported ----
_TMP = Path(tempfile.mkdtemp()) / "test_auth.db"
database.DB_PATH = _TMP
database.initialize_database()

# Create the suite's own user (no reliance on any seeded account).
TEST_USERNAME = "tester"
TEST_PASSWORD = "tester-pw"
TEST_ROLE = "admin"
_created, _msg = auth.create_user(
    TEST_USERNAME, TEST_PASSWORD, TEST_ROLE, "Test Tester"
)
assert _created, f"failed to create tester user: {_msg}"
TEST_USER = auth.get_user_by_username(TEST_USERNAME)
assert TEST_USER is not None
TEST_USER_ID = TEST_USER["id"]

# The app must be imported only AFTER DB_PATH is overridden and the
# tester user exists, so the module under test uses the test database.
from app import app  # noqa: E402

app.config["TESTING"] = True


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

def _get_csrf(client):
    """GET /login to establish a session, then read its CSRF token."""
    client.get("/login")
    with client.session_transaction() as sess:
        return sess.get("csrf_token")


def _post_login(client, username, password, csrf, use_json=False, next=None):
    url = "/login"
    if next is not None:
        url += f"?next={next}"
    if use_json:
        return client.post(
            url,
            json={"username": username, "password": password, "csrf_token": csrf},
            headers={"Accept": "application/json"},
        )
    return client.post(
        url,
        data={"username": username, "password": password, "csrf_token": csrf},
    )


def _login_tester(client, use_json=False, next=None):
    csrf = _get_csrf(client)
    return _post_login(client, TEST_USERNAME, TEST_PASSWORD, csrf, use_json, next)


# ---------------------------------------------------------------------------
# Auth behaviour
# ---------------------------------------------------------------------------

def test_valid_login_redirects_to_home_and_sets_session():
    client = app.test_client()
    resp = _login_tester(client)
    assert resp.status_code == 302
    assert resp.headers["Location"].endswith("/")
    with client.session_transaction() as sess:
        assert sess.get("user_id") == TEST_USER_ID
        assert sess.get("role") == TEST_ROLE


def test_json_login_returns_ok_and_redirect():
    client = app.test_client()
    resp = _login_tester(client, use_json=True)
    assert resp.status_code == 200
    payload = resp.get_json()
    assert payload["ok"] is True
    assert payload["redirect"].endswith("/")


def test_invalid_login_shows_generic_error():
    client = app.test_client()
    csrf = _get_csrf(client)
    resp = _post_login(client, TEST_USERNAME, "wrong-password", csrf)
    assert resp.status_code == 200
    assert b"Invalid username or password" in resp.data
    with client.session_transaction() as sess:
        assert "user_id" not in sess


def test_invalid_login_json_returns_401():
    client = app.test_client()
    csrf = _get_csrf(client)
    resp = _post_login(client, "nobody", "nope", csrf, use_json=True)
    assert resp.status_code == 401
    assert resp.get_json()["ok"] is False


def test_csrf_missing_is_rejected():
    client = app.test_client()
    _get_csrf(client)
    resp = client.post(
        "/login",
        data={"username": TEST_USERNAME, "password": TEST_PASSWORD},
    )
    assert resp.status_code == 400
    assert b"Session expired" in resp.data


def test_csrf_wrong_is_rejected():
    client = app.test_client()
    _get_csrf(client)
    resp = _post_login(
        client, TEST_USERNAME, TEST_PASSWORD, "forged-token"
    )
    assert resp.status_code == 400
    assert b"Session expired" in resp.data


def test_protected_route_redirects_to_login_with_next():
    client = app.test_client()
    resp = client.get("/books")
    assert resp.status_code == 302
    location = resp.headers["Location"]
    assert "/login" in location
    assert "next=/books" in location


def test_open_redirect_is_blocked():
    client = app.test_client()
    csrf = _get_csrf(client)
    resp = _post_login(client, TEST_USERNAME, TEST_PASSWORD, csrf, next="//evil.com")
    # Must not redirect to the external host.
    assert resp.status_code == 302
    assert "evil.com" not in resp.headers["Location"]


def test_safe_next_served_after_login():
    client = app.test_client()
    resp = _login_tester(client, next="/transactions")
    assert resp.status_code == 302
    assert resp.headers["Location"].endswith("/transactions")


def test_lockout_after_five_failures():
    client = app.test_client()

    # Five failures against the tester account.
    for _ in range(5):
        csrf = _get_csrf(client)
        _post_login(client, TEST_USERNAME, "bad-pass", csrf)
        # A new request is a new session; clear so CSRF is fresh each round.
        with client.session_transaction() as sess:
            sess.clear()

    # Sixth attempt with correct credentials must be throttled.
    resp = _login_tester(client, use_json=True)
    assert resp.status_code == 429
    assert resp.get_json()["ok"] is False

    # Reset throttling so it does not leak into other tests.
    auth.LOGIN_FAILURES.clear()


def test_logout_clears_session():
    client = app.test_client()
    _login_tester(client)
    resp = client.get("/logout", follow_redirects=False)
    assert resp.status_code == 302
    with client.session_transaction() as sess:
        assert "user_id" not in sess
