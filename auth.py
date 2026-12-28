import secrets
import time
from functools import wraps

from flask import flash, g, has_request_context, redirect, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

from cache import cache_delete, cache_get, cache_invalidate_prefix, cache_set
from database import db_cache_namespace, get_connection
from security import (
    OTP_MAX_ATTEMPTS,
    OTP_RESEND_COOLDOWN,
    OTP_TTL_SECONDS,
    generate_otp,
    generate_student_code,
    hash_otp,
    hash_token,
    verify_otp_hash,
)

ROLE_ADMIN = "admin"
ROLE_STUDENT = "student"
ROLE_TEACHER = "teacher"


def get_user_by_username(username):
    connection = get_connection()

    try:
        return connection.execute(
            "SELECT * FROM users WHERE username = ?",
            (username,),
        ).fetchone()

    finally:
        connection.close()


def get_user_by_email(email):
    if not email:
        return None
    connection = get_connection()

    try:
        return connection.execute(
            "SELECT * FROM users WHERE LOWER(email) = LOWER(?)",
            (email.strip(),),
        ).fetchone()

    finally:
        connection.close()


def get_user_by_identifier(identifier):
    """Look up a user by username or email address."""
    if not identifier:
        return None
    ident = identifier.strip()
    if "@" in ident:
        return get_user_by_email(ident)
    return get_user_by_username(ident)


def _user_cache_key(user_id):
    return f"folio:{db_cache_namespace()}:user:{user_id}"


def invalidate_user_cache(user_id=None):
    if has_request_context():
        g.pop("_current_user", None)
    if user_id is not None:
        cache_delete(_user_cache_key(user_id))


def get_user_by_id(user_id):
    if not user_id:
        return None
    cache_key = _user_cache_key(user_id)
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    connection = get_connection()

    try:
        row = connection.execute(
            """
            SELECT id, username, role, name, student_id,
                   email, email_verified, otp_enabled, created_at
            FROM users
            WHERE id = ?
            """,
            (user_id,),
        ).fetchone()
        if row is None:
            return None
        user_dict = dict(row)
        # Never cache password_hash in Redis or memory
        cache_set(cache_key, user_dict, ttl=60)
        return user_dict

    finally:
        connection.close()


def create_user(
    username,
    password,
    role,
    name,
    student_id=None,
    email=None,
    email_verified=0,
    otp_enabled=0,
):
    connection = get_connection()

    try:
        normalized_email = email.strip().lower() if email else None
        # Single connection check for duplicate username or email (was 3 round-trips!)
        if normalized_email:
            dup = connection.execute(
                "SELECT username, email FROM users WHERE username = ? OR LOWER(email) = LOWER(?)",
                (username, normalized_email),
            ).fetchone()
        else:
            dup = connection.execute(
                "SELECT username, email FROM users WHERE username = ?",
                (username,),
            ).fetchone()

        if dup is not None:
            if dup["username"] == username:
                return False, "Username already exists. Choose another."
            return False, "An account with this email already exists."

        password_hash = generate_password_hash(password, method="pbkdf2:sha256")

        connection.execute(
            """
            INSERT INTO users (
                username, password_hash, role, name, student_id,
                email, email_verified, otp_enabled
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                username,
                password_hash,
                role,
                name,
                student_id,
                normalized_email,
                1 if email_verified else 0,
                1 if otp_enabled else 0,
            ),
        )
        connection.commit()
        if role == ROLE_STUDENT:
            cache_invalidate_prefix(f"folio:{db_cache_namespace()}:students:")
        return True, "Account created successfully."

    except Exception as error:
        connection.rollback()
        return False, str(error)

    finally:
        connection.close()


def create_verified_user_from_challenge(challenge):
    """Atomically create a verified student/teacher user (and student record if needed)."""
    connection = get_connection()

    try:
        connection.execute("BEGIN IMMEDIATE")

        username = challenge["pending_username"]
        name = challenge["pending_name"]
        email = challenge["pending_email"]
        password_hash = challenge["pending_password_hash"]
        role = challenge["pending_role"]

        if role not in (ROLE_STUDENT, ROLE_TEACHER):
            connection.rollback()
            return None, "Invalid account role."

        existing = connection.execute(
            "SELECT id FROM users WHERE username = ? OR LOWER(email) = LOWER(?)",
            (username, email),
        ).fetchone()
        if existing:
            connection.rollback()
            return None, "Username or email is already registered."

        student_id = None
        if role == ROLE_STUDENT:
            # Generate a collision-free student code
            for _ in range(8):
                code = generate_student_code()
                dup = connection.execute(
                    "SELECT id FROM students WHERE student_code = ?", (code,)
                ).fetchone()
                if not dup:
                    cur = connection.execute(
                        "INSERT INTO students (student_code, name, course) VALUES (?, ?, ?)",
                        (code, name, "Registered Online"),
                    )
                    student_id = cur.lastrowid
                    break
            if student_id is None:
                connection.rollback()
                return None, "Could not assign a student ID. Please try again."

        cur = connection.execute(
            """
            INSERT INTO users (
                username, password_hash, role, name, student_id,
                email, email_verified, otp_enabled
            )
            VALUES (?, ?, ?, ?, ?, ?, 1, 1)
            """,
            (username, password_hash, role, name, student_id, email),
        )
        user_id = cur.lastrowid

        connection.execute(
            "UPDATE otp_challenges SET used = 1 WHERE id = ?",
            (challenge["id"],),
        )
        user = connection.execute(
            """
            SELECT id, username, role, name, student_id,
                   email, email_verified, otp_enabled, created_at
            FROM users WHERE id = ?
            """,
            (user_id,),
        ).fetchone()
        connection.commit()
        if role == ROLE_STUDENT:
            cache_invalidate_prefix(f"folio:{db_cache_namespace()}:students:")
            cache_invalidate_prefix(f"folio:{db_cache_namespace()}:stats:")
        return dict(user) if user else None, "Account verified and created."

    except Exception:
        connection.rollback()
        return None, "Could not create account. Please try again."

    finally:
        connection.close()


def authenticate(identifier, password):
    user = get_user_by_identifier(identifier)

    if user is None:
        # Constant-ish dummy hash check prevents quick username enumeration timing leaks
        check_password_hash(
            "pbkdf2:sha256:260000$dummy$0000000000000000000000000000000000000000000000000000000000000000",
            password or "",
        )
        return None

    if not check_password_hash(user["password_hash"], password):
        return None

    return user


# ---------------------------------------------------------------------------
# Server-side hashed OTP challenges (no plaintext OTP or password in cookies)
# ---------------------------------------------------------------------------

def create_otp_challenge(
    purpose,
    *,
    user_id=None,
    pending_username=None,
    pending_name=None,
    pending_email=None,
    pending_password=None,
    pending_role=None,
    secret_key=None,
):
    """Create a server-side OTP challenge and return (raw_token, raw_otp)."""
    now = int(time.time())
    raw_token = secrets.token_urlsafe(32)
    raw_otp = generate_otp()
    token_digest = hash_token(raw_token)
    otp_digest = hash_otp(raw_token, raw_otp, secret_key=secret_key)
    password_hash = (
        generate_password_hash(pending_password, method="pbkdf2:sha256")
        if pending_password is not None
        else None
    )

    connection = get_connection()
    try:
        # Clean up expired challenges opportunistically
        connection.execute("DELETE FROM otp_challenges WHERE expires_at < ?", (now - 3600,))
        connection.execute(
            """
            INSERT INTO otp_challenges (
                token_hash, purpose, user_id,
                pending_username, pending_name, pending_email,
                pending_password_hash, pending_role,
                otp_hash, expires_at, attempts, max_attempts,
                resend_after, used, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?)
            """,
            (
                token_digest,
                purpose,
                user_id,
                pending_username,
                pending_name,
                pending_email,
                password_hash,
                pending_role,
                otp_digest,
                now + OTP_TTL_SECONDS,
                OTP_MAX_ATTEMPTS,
                now + OTP_RESEND_COOLDOWN,
                now,
            ),
        )
        connection.commit()
        return raw_token, raw_otp
    finally:
        connection.close()


def get_otp_challenge(raw_token):
    if not raw_token:
        return None
    token_digest = hash_token(raw_token)
    connection = get_connection()
    try:
        return connection.execute(
            """
            SELECT otp_challenges.*,
                   users.email AS user_email,
                   users.name AS user_name
            FROM otp_challenges
            LEFT JOIN users ON users.id = otp_challenges.user_id
            WHERE otp_challenges.token_hash = ? AND otp_challenges.used = 0
            """,
            (token_digest,),
        ).fetchone()
    finally:
        connection.close()


def resend_otp_challenge(raw_token, secret_key=None):
    """Rotate OTP hash on an active challenge if cooldown has elapsed.

    Returns (ok, raw_otp_or_none, challenge_or_none, error_or_none, wait_seconds)
    """
    challenge = get_otp_challenge(raw_token)
    if challenge is None:
        return False, None, None, "Verification session expired. Please start again.", 0

    now = int(time.time())
    if challenge["expires_at"] < now - 300:
        return False, None, None, "Verification session expired. Please start again.", 0

    wait = max(0, challenge["resend_after"] - now)
    if wait > 0:
        return False, None, challenge, f"Please wait {wait}s before requesting a new code.", wait

    new_otp = generate_otp()
    new_digest = hash_otp(raw_token, new_otp, secret_key=secret_key)

    connection = get_connection()
    try:
        connection.execute(
            """
            UPDATE otp_challenges
            SET otp_hash = ?, expires_at = ?, attempts = 0, resend_after = ?
            WHERE id = ? AND used = 0
            """,
            (new_digest, now + OTP_TTL_SECONDS, now + OTP_RESEND_COOLDOWN, challenge["id"]),
        )
        connection.commit()
        return True, new_otp, challenge, None, 0
    finally:
        connection.close()


def verify_otp_challenge(raw_token, submitted_otp, secret_key=None):
    """Verify an OTP against the stored HMAC hash with expiry & attempt limits.

    Returns (ok, challenge_row_or_none, error_message_or_none).
    Note: for 'login' challenges, marks used=1 atomically upon success.
    For 'register' challenges, create_verified_user_from_challenge marks used=1.
    """
    if not raw_token:
        return False, None, "Verification session expired. Please start again."

    token_digest = hash_token(raw_token)
    now = int(time.time())

    connection = get_connection()
    try:
        connection.execute("BEGIN IMMEDIATE")
        challenge = connection.execute(
            "SELECT * FROM otp_challenges WHERE token_hash = ? AND used = 0",
            (token_digest,),
        ).fetchone()

        if challenge is None:
            connection.rollback()
            return False, None, "Verification session expired. Please start again."

        if challenge["expires_at"] < now:
            connection.execute("UPDATE otp_challenges SET used = 1 WHERE id = ?", (challenge["id"],))
            connection.commit()
            return False, None, "This verification code has expired. Please request a new one."

        if challenge["attempts"] >= challenge["max_attempts"]:
            connection.execute("UPDATE otp_challenges SET used = 1 WHERE id = ?", (challenge["id"],))
            connection.commit()
            return False, None, "Too many incorrect attempts. Please start again."

        if not verify_otp_hash(raw_token, submitted_otp, challenge["otp_hash"], secret_key=secret_key):
            new_attempts = challenge["attempts"] + 1
            if new_attempts >= challenge["max_attempts"]:
                connection.execute(
                    "UPDATE otp_challenges SET attempts = ?, used = 1 WHERE id = ?",
                    (new_attempts, challenge["id"]),
                )
                connection.commit()
                return False, None, "Too many incorrect attempts. Please start again."

            connection.execute(
                "UPDATE otp_challenges SET attempts = ? WHERE id = ?",
                (new_attempts, challenge["id"]),
            )
            connection.commit()
            left = challenge["max_attempts"] - new_attempts
            return False, challenge, f"Incorrect code. {left} attempt(s) remaining."

        if challenge["purpose"] == "login":
            connection.execute(
                "UPDATE otp_challenges SET used = 1 WHERE id = ?",
                (challenge["id"],),
            )

        connection.commit()
        return True, challenge, None
    except Exception:
        connection.rollback()
        return False, None, "Verification failed. Please try again."
    finally:
        connection.close()


def invalidate_otp_challenge(raw_token):
    if not raw_token:
        return
    token_digest = hash_token(raw_token)
    connection = get_connection()
    try:
        connection.execute(
            "UPDATE otp_challenges SET used = 1 WHERE token_hash = ?",
            (token_digest,),
        )
        connection.commit()
    finally:
        connection.close()


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if not session.get("user_id"):
            flash("Please log in to continue.", "error")
            # Preserve the originally requested path so the user returns
            # there after a successful login (safe next handling on POST).
            return redirect(url_for("login", next=request.path))
        return view(*args, **kwargs)

    return wrapped


def role_required(*roles):
    def decorator(view):
        @wraps(view)
        def wrapped(*args, **kwargs):
            user_id = session.get("user_id")

            if not user_id:
                flash("Please log in to continue.", "error")
                return redirect(url_for("login", next=request.path))

            user = get_user_by_id(user_id)

            if user is None:
                session.clear()
                flash("Account not found. Please log in again.", "error")
                return redirect(url_for("login"))

            if user["role"] not in roles:
                flash("You do not have permission to view that page.", "error")
                return redirect(url_for("home"))

            return view(*args, **kwargs)

        return wrapped

    return decorator


def current_user():
    user_id = session.get("user_id")

    if not user_id:
        return None

    # Memoize per HTTP request via flask.g to eliminate duplicate DB/Redis hops
    if has_request_context():
        cached_req_user = g.get("_current_user")
        if cached_req_user is not None and cached_req_user.get("id") == user_id:
            return cached_req_user

    user = get_user_by_id(user_id)
    if has_request_context() and user is not None:
        g._current_user = user
    return user


# ---------------------------------------------------------------------------
# Session-based CSRF protection
# ---------------------------------------------------------------------------

MAX_LOGIN_FAILURES = 5
LOCKOUT_SECONDS = 60

# In-memory login throttling tracker:
#   {username: {"failures": int, "locked_until": float}}
# In-memory is fine for an MVP (resets on process restart).
LOGIN_FAILURES = {}


def get_csrf_token():
    """Return the session's CSRF token, minting one on first use."""
    if "csrf_token" not in session:
        session["csrf_token"] = secrets.token_urlsafe(32)
    return session["csrf_token"]


def csrf_protect():
    """Validate the submitted CSRF token against the session token.

    Accepts the token from either a form field or a JSON body so the
    same check works for both the HTML and fetch() login paths. Uses
    compare_digest to avoid timing attacks.
    """
    token = session.get("csrf_token")
    if not token:
        return False

    submitted = request.form.get("csrf_token")
    if submitted is None:
        payload = request.get_json(silent=True) or {}
        submitted = payload.get("csrf_token")

    if not submitted or not isinstance(submitted, str):
        return False

    return secrets.compare_digest(token, submitted)


# ---------------------------------------------------------------------------
# Login throttling (5 failures -> 60s lockout)
# ---------------------------------------------------------------------------

def record_failure(username):
    """Record a failed attempt; lock the account after MAX_LOGIN_FAILURES."""
    now = time.time()
    entry = LOGIN_FAILURES.setdefault(
        username, {"failures": 0, "locked_until": 0}
    )
    entry["failures"] += 1

    if entry["failures"] >= MAX_LOGIN_FAILURES:
        entry["locked_until"] = now + LOCKOUT_SECONDS
        entry["failures"] = 0

    return entry


def get_lockout(username):
    """Return remaining lockout seconds for username (0 if not locked)."""
    entry = LOGIN_FAILURES.get(username)
    if not entry:
        return 0

    remaining = entry.get("locked_until", 0) - time.time()
    if remaining > 0:
        return int(remaining) + 1
    return 0


def clear_failures(username):
    """Reset throttling for a username after a successful login."""
    LOGIN_FAILURES.pop(username, None)


# ---------------------------------------------------------------------------
# Open-redirect guard for the "next" parameter
# ---------------------------------------------------------------------------

def safe_next(target):
    """Return target only if it is a safe, same-site relative path.

    Rejects anything that is not a single leading-slash relative URL
    (so "//evil.com" and "\\evil.com" are blocked), preventing open
    redirects to external hosts.
    """
    if not target:
        return None

    if (
        target.startswith("/")
        and not target.startswith("//")
        and "\\" not in target
    ):
        return target

    return None
