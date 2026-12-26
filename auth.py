import secrets
import time
from functools import wraps

from flask import flash, redirect, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

from database import get_connection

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


def get_user_by_id(user_id):
    connection = get_connection()

    try:
        return connection.execute(
            "SELECT * FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()

    finally:
        connection.close()


def create_user(username, password, role, name, student_id=None):
    connection = get_connection()

    try:
        if get_user_by_username(username):
            return False, "Username already exists. Choose another."

        password_hash = generate_password_hash(password, method="pbkdf2:sha256")

        connection.execute(
            """
            INSERT INTO users (username, password_hash, role, name, student_id)
            VALUES (?, ?, ?, ?, ?)
            """,
            (username, password_hash, role, name, student_id),
        )
        connection.commit()
        return True, "Account created successfully."

    except Exception as error:
        connection.rollback()
        return False, str(error)

    finally:
        connection.close()


def authenticate(username, password):
    user = get_user_by_username(username)

    if user is None:
        return None

    if not check_password_hash(user["password_hash"], password):
        return None

    return user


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

    return get_user_by_id(user_id)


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
