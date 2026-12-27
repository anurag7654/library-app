"""Security & OTP flow tests for upgraded Login / Register authentication.

Uses an isolated temp SQLite database and captures emitted OTPs via monkeypatch
on mailer.send_otp_email (never touches instance/library.db or real SMTP).
"""

import tempfile
from pathlib import Path

import pytest

import auth
import database
import mailer
from app import app


@pytest.fixture()
def otp_env(monkeypatch):
    tmp_db = Path(tempfile.mkdtemp()) / "test_auth_otp.db"
    monkeypatch.setattr(database, "DB_PATH", tmp_db)
    database.initialize_database()
    auth.LOGIN_FAILURES.clear()

    sent = []

    def fake_send_otp(to_email, recipient_name, otp_code, purpose="register", ttl_seconds=300):
        sent.append(
            {
                "to": to_email,
                "name": recipient_name,
                "otp": otp_code,
                "purpose": purpose,
            }
        )
        return True, "smtp", "Verification code sent to your email."

    monkeypatch.setattr(mailer, "send_otp_email", fake_send_otp)
    # Also patch the imported symbol inside app.py
    import app as app_module

    monkeypatch.setattr(app_module, "send_otp_email", fake_send_otp)
    app.config["TESTING"] = True
    return {"sent": sent, "db": tmp_db}


def _get_csrf(client):
    client.get("/login")
    with client.session_transaction() as sess:
        return sess["csrf_token"]


def test_security_headers_present_on_login(otp_env):
    client = app.test_client()
    resp = client.get("/login")
    assert resp.status_code == 200
    assert resp.headers.get("X-Content-Type-Options") == "nosniff"
    assert resp.headers.get("X-Frame-Options") == "DENY"
    assert resp.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
    assert "no-store" in resp.headers.get("Cache-Control", "")
    assert "Content-Security-Policy" in resp.headers
    assert b"Register" in resp.data
    assert b"Sign In" in resp.data


def test_script_injection_blocked_in_login_and_register(otp_env):
    client = app.test_client()
    csrf = _get_csrf(client)

    # Login rejects script payload
    resp = client.post(
        "/login",
        json={
            "csrf_token": csrf,
            "username": "<script>alert(1)</script>",
            "password": "Password1",
        },
        headers={"Accept": "application/json"},
    )
    assert resp.status_code == 400
    assert "Invalid characters" in resp.get_json()["error"]

    # Register rejects script in name, username, email, and admin role
    for bad_payload in [
        {"name": "<img src=x onerror=alert(1)>", "username": "safeuser", "email": "a@example.com", "role": "student"},
        {"name": "Safe Name", "username": "bad<user>", "email": "a@example.com", "role": "student"},
        {"name": "Safe Name", "username": "safeuser", "email": "a@example.com\r\nBcc:evil@x.com", "role": "student"},
        {"name": "Safe Name", "username": "safeuser", "email": "a@example.com", "role": "admin"},
    ]:
        payload = {
            "csrf_token": csrf,
            "password": "Password1",
            "confirm_password": "Password1",
            **bad_payload,
        }
        r = client.post("/register", json=payload, headers={"Accept": "application/json"})
        assert r.status_code == 400


def test_full_registration_otp_hashing_and_no_secret_leaks(otp_env):
    client = app.test_client()
    csrf = _get_csrf(client)

    reg_resp = client.post(
        "/register",
        json={
            "csrf_token": csrf,
            "name": "Asha Reader",
            "username": "asha.reader",
            "email": "asha.reader@example.com",
            "role": "student",
            "password": "StrongPassword123",
            "confirm_password": "StrongPassword123",
        },
        headers={"Accept": "application/json"},
    )
    assert reg_resp.status_code == 200
    reg_json = reg_resp.get_json()
    assert reg_json["ok"] is True
    assert reg_json["step"] == "otp"
    assert len(otp_env["sent"]) == 1
    raw_otp = otp_env["sent"][0]["otp"]

    # JSON response must NEVER leak raw OTP, password, hash, or unmasked email
    raw_text = reg_resp.get_data(as_text=True)
    assert raw_otp not in raw_text
    assert "StrongPassword123" not in raw_text
    assert "asha.reader@example.com" not in raw_text
    assert "***" in reg_json["masked_email"]

    # DB otp_challenges must store ONLY hashed password & HMAC-hashed OTP
    conn = database.get_connection()
    row = conn.execute("SELECT * FROM otp_challenges").fetchone()
    conn.close()
    assert row is not None
    assert row["otp_hash"] != raw_otp
    assert row["pending_password_hash"] != "StrongPassword123"
    assert row["pending_password_hash"].startswith("pbkdf2:sha256:")

    # Cooldown blocks immediate resend
    resend_early = client.post(
        "/resend-otp",
        json={"csrf_token": csrf},
        headers={"Accept": "application/json"},
    )
    assert resend_early.status_code == 429

    # Wrong OTP rejected cleanly
    bad_otp = "000000" if raw_otp != "000000" else "999999"
    wrong = client.post(
        "/verify-otp",
        json={"csrf_token": csrf, "otp": bad_otp},
        headers={"Accept": "application/json"},
    )
    assert wrong.status_code == 401
    assert "attempt" in wrong.get_json()["error"].lower()

    # Correct OTP verifies, creates user + linked student, and signs them in
    ok_resp = client.post(
        "/verify-otp",
        json={"csrf_token": csrf, "otp": raw_otp},
        headers={"Accept": "application/json"},
    )
    assert ok_resp.status_code == 200
    assert ok_resp.get_json()["ok"] is True

    user = auth.get_user_by_username("asha.reader")
    assert user is not None
    assert user["role"] == "student"
    assert user["email_verified"] == 1
    assert user["student_id"] is not None

    # Old pre-login CSRF token is rotated and rejected immediately (400)
    replay_old_csrf = client.post(
        "/verify-otp",
        json={"csrf_token": csrf, "otp": raw_otp},
        headers={"Accept": "application/json"},
    )
    assert replay_old_csrf.status_code == 400

    # Even with the fresh CSRF token, replaying the consumed OTP fails (401)
    with client.session_transaction() as sess:
        new_csrf = sess["csrf_token"]
    replay_new_csrf = client.post(
        "/verify-otp",
        json={"csrf_token": new_csrf, "otp": raw_otp},
        headers={"Accept": "application/json"},
    )
    assert replay_new_csrf.status_code == 401


def test_login_2fa_otp_flow(otp_env):
    ok, _ = auth.create_user(
        "bob.teacher",
        "TeacherPass9",
        "teacher",
        "Bob Teacher",
        email="bob@example.com",
        email_verified=1,
        otp_enabled=1,
    )
    assert ok

    client = app.test_client()
    csrf = _get_csrf(client)

    step1 = client.post(
        "/login",
        json={
            "csrf_token": csrf,
            "username": "bob@example.com",
            "password": "TeacherPass9",
            "use_otp": True,
        },
        headers={"Accept": "application/json"},
    )
    assert step1.status_code == 200
    data = step1.get_json()
    assert data["step"] == "otp"
    otp = otp_env["sent"][-1]["otp"]
    assert otp not in step1.get_data(as_text=True)

    # Not authenticated yet before OTP verification
    with client.session_transaction() as sess:
        assert "user_id" not in sess

    step2 = client.post(
        "/verify-otp",
        json={"csrf_token": csrf, "otp": otp},
        headers={"Accept": "application/json"},
    )
    assert step2.status_code == 200
    assert step2.get_json()["ok"] is True

    with client.session_transaction() as sess:
        assert sess.get("username") == "bob.teacher"
        assert sess.get("role") == "teacher"


def test_otp_challenge_locks_out_after_five_wrong_codes(otp_env):
    client = app.test_client()
    csrf = _get_csrf(client)

    client.post(
        "/register",
        json={
            "csrf_token": csrf,
            "name": "Brute Test",
            "username": "brute.user",
            "email": "brute@example.com",
            "role": "teacher",
            "password": "ValidPassword1",
            "confirm_password": "ValidPassword1",
        },
        headers={"Accept": "application/json"},
    )
    raw_otp = otp_env["sent"][-1]["otp"]
    wrong = "111111" if raw_otp != "111111" else "222222"

    for _ in range(5):
        r = client.post(
            "/verify-otp",
            json={"csrf_token": csrf, "otp": wrong},
            headers={"Accept": "application/json"},
        )
        assert r.status_code == 401

    # Even the real OTP must now fail because the challenge is invalidated
    after = client.post(
        "/verify-otp",
        json={"csrf_token": csrf, "otp": raw_otp},
        headers={"Accept": "application/json"},
    )
    assert after.status_code == 401
    assert "expired" in after.get_json()["error"].lower()


def test_unconfigured_smtp_fails_closed_without_printing_otp(monkeypatch, capsys, caplog, otp_env):
    # Call the real mailer.send_otp_email directly without SMTP env vars
    monkeypatch.delenv("SMTP_HOST", raising=False)
    monkeypatch.delenv("SMTP_USER", raising=False)
    monkeypatch.delenv("SMTP_PASSWORD", raising=False)
    monkeypatch.delenv("SMTP_ALLOW_NO_AUTH", raising=False)

    # Restore original mailer function for this test
    import importlib
    real_mailer = importlib.reload(mailer)

    secret_code = "739184"
    ok, mode, msg = real_mailer.send_otp_email(
        "user@example.com", "Test User", secret_code, purpose="register"
    )
    captured = capsys.readouterr()

    assert ok is False
    assert mode == "unconfigured"
    assert secret_code not in captured.out
    assert secret_code not in captured.err
    assert secret_code not in caplog.text
    assert secret_code not in msg

    # Route returns 503 and leaves no active otp_challenges row
    import app as app_module
    monkeypatch.setattr(app_module, "send_otp_email", real_mailer.send_otp_email)
    client = app.test_client()
    csrf = _get_csrf(client)
    resp = client.post(
        "/register",
        json={
            "csrf_token": csrf,
            "name": "No Smtp",
            "username": "nosmtp.user",
            "email": "nosmtp@example.com",
            "role": "student",
            "password": "ValidPassword1",
            "confirm_password": "ValidPassword1",
        },
        headers={"Accept": "application/json"},
    )
    assert resp.status_code == 503
    conn = database.get_connection()
    unused = conn.execute("SELECT COUNT(*) FROM otp_challenges WHERE used = 0").fetchone()[0]
    conn.close()
    assert unused == 0
