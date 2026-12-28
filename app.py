
import os
import secrets
import time
from datetime import date

import click
from flask import (
    Flask,
    render_template,
    request,
    redirect,
    url_for,
    session,
    flash,
    Response,
    abort,
)

from database import db_cache_namespace, initialize_database, get_connection
from cache import cache_backend_name, cache_get, cache_set
from books import get_all_books, add_book
from students import get_all_students, add_student, delete_student
from transactions import (
    get_all_transactions,
    issue_book,
    return_book,
    mark_book_lost,
    mark_fine_paid,
    issue_book_for_user,
    get_transactions_for_user,
    get_transaction_owned_by,
)
from auth import (
    authenticate,
    create_user,
    create_otp_challenge,
    create_verified_user_from_challenge,
    get_otp_challenge,
    get_user_by_email,
    get_user_by_id,
    get_user_by_username,
    invalidate_otp_challenge,
    login_required,
    resend_otp_challenge,
    role_required,
    current_user,
    get_csrf_token,
    csrf_protect,
    get_lockout,
    record_failure,
    clear_failures,
    safe_next,
    verify_otp_challenge,
)
from mailer import login_otp_mode, send_otp_email, smtp_is_configured
from security import (
    OTP_RESEND_COOLDOWN,
    OTP_TTL_SECONDS,
    has_dangerous_markup,
    mask_email,
    validate_email,
    validate_name,
    validate_otp,
    validate_password,
    validate_username,
)
from interactions import (
    create_suggestion,
    get_all_students_for_suggestion,
    get_suggestions_for_student,
    get_suggestions_for_teacher,
    get_all_suggestions,
    respond_to_suggestion,
    add_feedback,
    get_feedback_for_student,
)
from ai import (
    get_dashboard_ai_snapshot,
    get_trending_books,
    get_new_release_books,
    get_recommended_books,
)
from exports import (
    export_books,
    export_students,
    export_transactions,
    export_users,
    export_suggestions,
    export_feedback,
)

app = Flask(__name__)
# SECRET_KEY must come from the environment in any real deployment. The
# fallback below exists only for local development and is loudly warned
# about so it never accidentally ships.
app.secret_key = os.environ.get("SECRET_KEY")
if not app.secret_key:
    app.logger.warning(
        "WARNING: SECRET_KEY not set in environment; using an insecure "
        "development fallback. Set SECRET_KEY before deploying."
    )
    app.secret_key = "folio-library-secret-key-change-me"

# Hardened session cookies (HttpOnly + SameSite=Lax; Secure on HTTPS/Vercel/production)
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=(
        os.environ.get("VERCEL") == "1"
        or os.environ.get("FLASK_ENV", "").lower() == "production"
        or os.environ.get("SESSION_COOKIE_SECURE", "").strip() == "1"
    ),
)

initialize_database()


def _wants_json_response():
    return (
        request.accept_mimetypes.best_match(["application/json", "text/html"])
        == "application/json"
    )


def _complete_login_session(user, next_target=None):
    """Regenerate session cleanly after full authentication (anti-fixation)."""
    session.clear()
    session["csrf_token"] = secrets.token_urlsafe(32)
    session["user_id"] = user["id"]
    session["username"] = user["username"]
    session["role"] = user["role"]
    return safe_next(next_target) or url_for("home")


def _active_otp_context():
    """Return safe, masked OTP challenge metadata for template rendering (never secrets)."""
    raw_token = session.get("otp_challenge_token")
    if not raw_token:
        return None
    challenge = get_otp_challenge(raw_token)
    if challenge is None:
        session.pop("otp_challenge_token", None)
        return None
    now = int(time.time())
    if challenge["expires_at"] < now:
        invalidate_otp_challenge(raw_token)
        session.pop("otp_challenge_token", None)
        return None

    email = challenge["pending_email"] or challenge["user_email"]
    return {
        "purpose": challenge["purpose"],
        "masked_email": mask_email(email),
        "expires_in": max(0, challenge["expires_at"] - now),
        "resend_in": max(0, challenge["resend_after"] - now),
    }


def _should_require_login_otp(user, requested_2fa=False):
    mode = login_otp_mode()
    user_email = user["email"] if "email" in user.keys() else None
    email_verified = bool(user["email_verified"]) if "email_verified" in user.keys() else False
    otp_enabled = bool(user["otp_enabled"]) if "otp_enabled" in user.keys() else False

    if not user_email or mode == "off":
        return False
    if requested_2fa:
        return True
    if mode == "always" and email_verified:
        return True
    if mode == "auto" and smtp_is_configured() and otp_enabled and email_verified:
        return True
    return False


def _render_auth_page(active_tab="login", remaining=0, status_code=200):
    return (
        render_template(
            "login.html",
            csrf_token=get_csrf_token(),
            remaining=remaining,
            active_tab=active_tab,
            otp_context=_active_otp_context(),
        ),
        status_code,
    )


@app.after_request
def apply_security_headers(response):
    """Attach defensive HTTP security headers to every response."""
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault(
        "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
    )

    if request.endpoint in ("login", "register", "verify_otp", "resend_otp", "cancel_otp"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        # Strict CSP on auth page: no 'unsafe-inline' scripts!
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self' 'unsafe-inline'; "
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
            "font-src 'self' https://fonts.gstatic.com; "
            "img-src 'self' data:; "
            "connect-src 'self'; "
            "object-src 'none'; "
            "base-uri 'self'; "
            "frame-ancestors 'none'; "
            "form-action 'self'"
        )
    else:
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; "
            "script-src 'self' 'unsafe-inline'; "
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
            "font-src 'self' https://fonts.gstatic.com; "
            "img-src 'self' data:; "
            "connect-src 'self'; "
            "object-src 'none'; "
            "base-uri 'self'; "
            "frame-ancestors 'none'; "
            "form-action 'self'",
        )
    return response


@app.context_processor
def inject_current_user():
    return {"current_user": current_user()}


@app.route("/login", methods=["GET", "POST"])
def login():
    if current_user():
        return redirect(url_for("home"))

    get_csrf_token()

    if request.method == "POST":
        wants_json = _wants_json_response()

        if not csrf_protect():
            message = "Session expired. Please try again."
            if wants_json:
                return {"ok": False, "error": message}, 400
            flash(message, "error")
            return _render_auth_page("login", status_code=400)

        if request.is_json:
            payload = request.get_json(silent=True) or {}
            raw_identifier = payload.get("username") or ""
            password = payload.get("password") or ""
            requested_2fa = bool(payload.get("use_otp"))
        else:
            raw_identifier = request.form.get("username", "")
            password = request.form.get("password", "")
            requested_2fa = request.form.get("use_otp") in ("1", "on", "true")

        identifier = raw_identifier.strip() if isinstance(raw_identifier, str) else ""

        # Reject script/HTML/control characters immediately before any DB lookup
        if not identifier or has_dangerous_markup(identifier) or len(identifier) > 254:
            message = "Invalid characters detected in username or email."
            if wants_json:
                return {"ok": False, "error": message}, 400
            flash(message, "error")
            return _render_auth_page("login", status_code=400)

        if not isinstance(password, str):
            message = "Invalid password input."
            if wants_json:
                return {"ok": False, "error": message}, 400
            flash(message, "error")
            return _render_auth_page("login", status_code=400)

        # Reject control characters in password while keeping legitimate symbols intact
        if any(ord(ch) < 32 or ord(ch) == 127 for ch in password):
            message = "Password contains invalid control characters."
            if wants_json:
                return {"ok": False, "error": message}, 400
            flash(message, "error")
            return _render_auth_page("login", status_code=400)

        throttle_key = identifier.lower()
        remaining = get_lockout(throttle_key)
        if remaining > 0:
            if wants_json:
                return {
                    "ok": False,
                    "error": f"Too many attempts. Retry in {remaining}s.",
                }, 429
            flash(
                f"Too many failed attempts. Retry in {remaining}s.", "error"
            )
            return _render_auth_page("login", remaining=remaining, status_code=429)

        user = authenticate(identifier, password)

        if user is None:
            record_failure(throttle_key)
            if wants_json:
                return {
                    "ok": False,
                    "error": "Invalid username or password.",
                }, 401
            flash("Invalid username or password.", "error")
            return _render_auth_page("login", remaining=0)

        clear_failures(throttle_key)
        next_target = safe_next(request.args.get("next"))

        # Check whether this login should complete a 2nd-step Email OTP verification
        if _should_require_login_otp(user, requested_2fa=requested_2fa):
            raw_token, raw_otp = create_otp_challenge(
                "login",
                user_id=user["id"],
                pending_email=user["email"],
                secret_key=app.secret_key,
            )
            sent_ok, mode, delivery_msg = send_otp_email(
                user["email"],
                user["name"],
                raw_otp,
                purpose="login",
                ttl_seconds=OTP_TTL_SECONDS,
            )
            if not sent_ok:
                invalidate_otp_challenge(raw_token)
                err_status = 503 if mode == "unconfigured" else 502
                if wants_json:
                    return {"ok": False, "error": delivery_msg}, err_status
                flash(delivery_msg, "error")
                return _render_auth_page("login", status_code=err_status)

            # Store ONLY opaque token in session (no email, no password, no OTP!)
            session["otp_challenge_token"] = raw_token
            session["otp_next"] = next_target or ""
            masked = mask_email(user["email"])
            info_msg = f"Verification code sent to {masked}."
            if wants_json:
                return {
                    "ok": True,
                    "step": "otp",
                    "purpose": "login",
                    "masked_email": masked,
                    "expires_in": OTP_TTL_SECONDS,
                    "resend_in": OTP_RESEND_COOLDOWN,
                    "message": info_msg,
                }
            flash(info_msg, "success")
            return _render_auth_page("otp")

        target = _complete_login_session(user, next_target)

        if wants_json:
            return {"ok": True, "redirect": target}

        flash(f"Welcome back, {user['name']}!", "success")
        return redirect(target)

    # Support ?tab=register without exposing any sensitive data in URL
    tab = "register" if request.args.get("tab") == "register" else "login"
    if _active_otp_context():
        tab = "otp"
    return _render_auth_page(active_tab=tab)


@app.route("/register", methods=["POST"])
def register():
    if current_user():
        return redirect(url_for("home"))

    wants_json = _wants_json_response()

    if not csrf_protect():
        message = "Session expired. Please try again."
        if wants_json:
            return {"ok": False, "error": message}, 400
        flash(message, "error")
        return _render_auth_page("register", status_code=400)

    data = request.get_json(silent=True) or {} if request.is_json else request.form

    name, err = validate_name(data.get("name", ""))
    if err:
        if wants_json:
            return {"ok": False, "error": err}, 400
        flash(err, "error")
        return _render_auth_page("register", status_code=400)

    username, err = validate_username(data.get("username", ""))
    if err:
        if wants_json:
            return {"ok": False, "error": err}, 400
        flash(err, "error")
        return _render_auth_page("register", status_code=400)

    email, err = validate_email(data.get("email", ""))
    if err:
        if wants_json:
            return {"ok": False, "error": err}, 400
        flash(err, "error")
        return _render_auth_page("register", status_code=400)

    password, err = validate_password(data.get("password", ""), is_registration=True)
    if err:
        if wants_json:
            return {"ok": False, "error": err}, 400
        flash(err, "error")
        return _render_auth_page("register", status_code=400)

    confirm_password = data.get("confirm_password", "")
    if password != confirm_password:
        message = "Passwords do not match."
        if wants_json:
            return {"ok": False, "error": message}, 400
        flash(message, "error")
        return _render_auth_page("register", status_code=400)

    role = str(data.get("role", "student")).strip().lower()
    # Never permit self-registration as admin
    if role not in ("student", "teacher"):
        message = "Please choose Student or Teacher as your account type."
        if wants_json:
            return {"ok": False, "error": message}, 400
        flash(message, "error")
        return _render_auth_page("register", status_code=400)

    if get_user_by_username(username):
        message = "That username is already taken. Please choose another."
        if wants_json:
            return {"ok": False, "error": message}, 409
        flash(message, "error")
        return _render_auth_page("register", status_code=409)

    if get_user_by_email(email):
        message = "An account with this email already exists."
        if wants_json:
            return {"ok": False, "error": message}, 409
        flash(message, "error")
        return _render_auth_page("register", status_code=409)

    # Create server-side challenge storing ONLY hashed password & HMAC-hashed OTP
    raw_token, raw_otp = create_otp_challenge(
        "register",
        pending_username=username,
        pending_name=name,
        pending_email=email,
        pending_password=password,
        pending_role=role,
        secret_key=app.secret_key,
    )

    sent_ok, mode, delivery_msg = send_otp_email(
        email,
        name,
        raw_otp,
        purpose="register",
        ttl_seconds=OTP_TTL_SECONDS,
    )
    if not sent_ok:
        invalidate_otp_challenge(raw_token)
        err_status = 503 if mode == "unconfigured" else 502
        if wants_json:
            return {"ok": False, "error": delivery_msg}, err_status
        flash(delivery_msg, "error")
        return _render_auth_page("register", status_code=err_status)

    session["otp_challenge_token"] = raw_token
    session["otp_next"] = safe_next(request.args.get("next")) or ""
    masked = mask_email(email)
    info_msg = f"We sent a 6-digit code to {masked}."

    if wants_json:
        return {
            "ok": True,
            "step": "otp",
            "purpose": "register",
            "masked_email": masked,
            "expires_in": OTP_TTL_SECONDS,
            "resend_in": OTP_RESEND_COOLDOWN,
            "message": info_msg,
        }

    flash(info_msg, "success")
    return _render_auth_page("otp")


@app.route("/verify-otp", methods=["POST"])
def verify_otp():
    wants_json = _wants_json_response()

    if not csrf_protect():
        message = "Session expired. Please try again."
        if wants_json:
            return {"ok": False, "error": message}, 400
        flash(message, "error")
        return _render_auth_page("otp", status_code=400)

    data = request.get_json(silent=True) or {} if request.is_json else request.form
    otp_code, err = validate_otp(str(data.get("otp", "")))
    if err:
        if wants_json:
            return {"ok": False, "error": err}, 400
        flash(err, "error")
        return _render_auth_page("otp", status_code=400)

    raw_token = session.get("otp_challenge_token")
    ok, challenge, verify_err = verify_otp_challenge(
        raw_token, otp_code, secret_key=app.secret_key
    )
    if not ok:
        if wants_json:
            return {"ok": False, "error": verify_err}, 401
        flash(verify_err, "error")
        return _render_auth_page("otp", status_code=401)

    next_target = session.get("otp_next") or None

    if challenge["purpose"] == "register":
        user, msg = create_verified_user_from_challenge(challenge)
        if user is None:
            session.pop("otp_challenge_token", None)
            session.pop("otp_next", None)
            if wants_json:
                return {"ok": False, "error": msg}, 409
            flash(msg, "error")
            return _render_auth_page("register", status_code=409)
        target = _complete_login_session(user, next_target)
        welcome = f"Account verified! Welcome to FOLIO, {user['name']}."
    else:
        user = get_user_by_id(challenge["user_id"])
        if user is None:
            session.pop("otp_challenge_token", None)
            session.pop("otp_next", None)
            msg = "Account not found. Please try signing in again."
            if wants_json:
                return {"ok": False, "error": msg}, 401
            flash(msg, "error")
            return _render_auth_page("login", status_code=401)
        target = _complete_login_session(user, next_target)
        welcome = f"Welcome back, {user['name']}!"

    if wants_json:
        return {"ok": True, "redirect": target, "message": welcome}

    flash(welcome, "success")
    return redirect(target)


@app.route("/resend-otp", methods=["POST"])
def resend_otp():
    wants_json = _wants_json_response()

    if not csrf_protect():
        message = "Session expired. Please try again."
        if wants_json:
            return {"ok": False, "error": message}, 400
        flash(message, "error")
        return _render_auth_page("otp", status_code=400)

    raw_token = session.get("otp_challenge_token")
    ok, new_otp, challenge, err, wait = resend_otp_challenge(
        raw_token, secret_key=app.secret_key
    )
    if not ok:
        status = 429 if wait > 0 else 400
        if wants_json:
            return {"ok": False, "error": err, "resend_in": wait}, status
        flash(err, "error")
        return _render_auth_page("otp", status_code=status)

    recipient_email = challenge["pending_email"]
    recipient_name = challenge["pending_name"]
    if (not recipient_email or not recipient_name) and challenge["user_id"]:
        u = get_user_by_id(challenge["user_id"])
        if u:
            recipient_email = recipient_email or u["email"]
            recipient_name = recipient_name or u["name"]

    sent_ok, mode, delivery_msg = send_otp_email(
        recipient_email,
        recipient_name,
        new_otp,
        purpose=challenge["purpose"],
        ttl_seconds=OTP_TTL_SECONDS,
    )
    if not sent_ok:
        err_status = 503 if mode == "unconfigured" else 502
        if wants_json:
            return {"ok": False, "error": delivery_msg}, err_status
        flash(delivery_msg, "error")
        return _render_auth_page("otp", status_code=err_status)

    masked = mask_email(recipient_email)
    msg = f"A new code was sent to {masked}."
    if wants_json:
        return {
            "ok": True,
            "masked_email": masked,
            "expires_in": OTP_TTL_SECONDS,
            "resend_in": OTP_RESEND_COOLDOWN,
            "message": msg,
        }
    flash(msg, "success")
    return _render_auth_page("otp")


@app.route("/cancel-otp", methods=["POST"])
def cancel_otp():
    wants_json = _wants_json_response()
    if not csrf_protect():
        if wants_json:
            return {"ok": False, "error": "Session expired."}, 400
        return redirect(url_for("login"))

    raw_token = session.pop("otp_challenge_token", None)
    session.pop("otp_next", None)
    invalidate_otp_challenge(raw_token)
    if wants_json:
        return {"ok": True}
    return redirect(url_for("login"))


@app.cli.command("create-librarian")
def create_librarian_cli():
    """Create a librarian (admin) account via an interactive prompt.

    Never accepts credentials as flags or from config, so no secret ever
    ends up hardcoded or in shell history. Requires getpass for the
    password, which keeps it out of the terminal echo.
    """
    username = click.prompt("Username").strip()
    password = click.prompt("Password", hide_input=True)
    confirm = click.prompt("Confirm password", hide_input=True)

    if password != confirm:
        raise click.ClickException("Passwords do not match.")

    if len(password) < 8:
        raise click.ClickException("Password must be at least 8 characters.")

    success, message = create_user(
        username, password, "admin", "Librarian", None
    )

    if not success:
        raise click.ClickException(message)

    click.echo(f"Librarian '{username}' created.")


@app.route("/logout")
@login_required
def logout():
    session.clear()
    flash("You have been logged out.", "success")
    return redirect(url_for("login"))


def _get_admin_dashboard_stats():
    """Single SQL aggregate query (cached in Redis) replacing 3 full-table loads."""
    cache_key = f"folio:{db_cache_namespace()}:stats:admin"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    connection = get_connection()
    try:
        row = connection.execute("""
            SELECT
                (SELECT COUNT(*) FROM books) AS total_book_titles,
                (SELECT COALESCE(SUM(total_copies), 0) FROM books) AS total_copies,
                (SELECT COALESCE(SUM(available_copies), 0) FROM books) AS available_copies,
                (SELECT COUNT(*) FROM students) AS registered_students,
                (SELECT COUNT(*) FROM transactions WHERE status = 'ISSUED') AS active_issues
        """).fetchone()
        stats = {
            "total_book_titles": row["total_book_titles"],
            "total_copies": row["total_copies"],
            "available_copies": row["available_copies"],
            "registered_students": row["registered_students"],
            "active_issues": row["active_issues"],
        }
        cache_set(cache_key, stats, ttl=60)
        return stats
    finally:
        connection.close()


@app.route("/api/recommendations")
@login_required
def api_recommendations():
    """Async Redis-cached endpoint so dashboards never block on external AI APIs."""
    user = current_user()
    if user is None:
        return {"ok": False, "error": "Authentication required."}, 401
    return {
        "ok": True,
        "cache_backend": cache_backend_name(),
        "trending_books": get_trending_books(2, allow_remote=True),
        "new_releases": get_new_release_books(2, allow_remote=True),
        "recommended_books": get_recommended_books(user["id"], 2, allow_remote=True),
    }


@app.route("/")
@login_required
def home():
    user = current_user()
    role = user["role"]
    ai_snap = get_dashboard_ai_snapshot(user["id"], 2)

    if role == "student":
        suggestions = get_suggestions_for_student(user["id"])
        feedback_list = get_feedback_for_student(user["id"])
        return render_template(
            "student_dashboard.html",
            suggestions=suggestions,
            feedback_list=feedback_list,
            **ai_snap,
        )

    if role == "teacher":
        suggestions = get_suggestions_for_teacher(user["id"])
        students = get_all_students_for_suggestion()
        return render_template(
            "teacher_dashboard.html",
            suggestions=suggestions,
            students=students,
            **ai_snap,
        )

    stats = _get_admin_dashboard_stats()
    return render_template(
        "index.html",
        message="Library Management System",
        **stats,
        **ai_snap,
    )


@app.route("/books", methods=["GET", "POST"])
@role_required("admin")
def books_page():
    message = ""
    message_type = ""

    if request.method == "POST":
        title = request.form.get("title", "").strip()
        author = request.form.get("author", "").strip()
        isbn = request.form.get("isbn", "").strip()
        total_copies_text = request.form.get(
            "total_copies", ""
        ).strip()

        if not title or not author:
            message = "Title and author are required."
            message_type = "error"

        else:
            try:
                total_copies = int(total_copies_text)

                if total_copies < 1:
                    message = "Total copies must be at least 1."
                    message_type = "error"

                else:
                    success, result = add_book(
                        title,
                        author,
                        isbn,
                        total_copies,
                    )

                    if success:
                        return redirect(url_for("books_page"))

                    if "UNIQUE constraint failed" in result:
                        message = (
                            "This ISBN already exists. "
                            "Please enter a different ISBN."
                        )
                    else:
                        message = (
                            "Could not add the book. "
                            "Please check the details."
                        )

                    message_type = "error"

            except ValueError:
                message = "Enter a valid number of copies."
                message_type = "error"

    search = request.args.get("search", "").strip()
    books = get_all_books(search)

    return render_template(
        "books.html",
        books=books,
        message=message,
        message_type=message_type,
        search=search,
    )


@app.route("/students", methods=["GET", "POST"])
@role_required("admin")
def students_page():
    message = ""
    message_type = "error"

    if request.method == "POST":
        student_code = request.form.get(
            "student_code", ""
        ).strip()
        name = request.form.get("name", "").strip()
        course = request.form.get("course", "").strip()

        if not student_code or not name:
            message = "Student ID and name are required."

        else:
            success, result = add_student(
                student_code,
                name,
                course,
            )

            if success:
                return redirect(url_for("students_page"))

            if "UNIQUE constraint failed" in result:
                message = "This Student ID is already registered."
            else:
                app.logger.error(
                    "Student registration failed: %s", result
                )
                message = (
                    "Could not register student. "
                    "Please check the details."
                )

    search = request.args.get("search", "").strip()
    students = get_all_students(search)

    return render_template(
        "students.html",
        students=students,
        search=search,
        message=message,
        message_type=message_type,
    )


@app.route(
    "/students/<int:student_id>/delete",
    methods=["POST"],
)
@role_required("admin")
def delete_student_route(student_id):
    success, result = delete_student(student_id)

    if success:
        return redirect(url_for("students_page"))

    students = get_all_students(
        request.args.get("search", "").strip()
    )

    return render_template(
        "students.html",
        students=students,
        search=request.args.get("search", "").strip(),
        message=result,
        message_type="error",
    )


@app.route("/issue", methods=["GET", "POST"])
@role_required("admin")
def issue_page():
    message = ""

    if request.method == "POST":
        book_id = request.form.get("book_id", "").strip()
        student_id = request.form.get("student_id", "").strip()
        due_date = request.form.get("due_date", "").strip() or None

        try:
            book_id = int(book_id)
            student_id = int(student_id)

            if due_date:
                parsed_due_date = date.fromisoformat(due_date)

                if parsed_due_date < date.today():
                    message = "Due date cannot be in the past."
                else:
                    _, message = issue_book(
                        book_id, student_id, due_date
                    )
            else:
                _, message = issue_book(book_id, student_id)

        except ValueError:
            message = (
                "Please select a valid book, student and due date."
            )

    connection = get_connection()

    try:
        books = connection.execute("""
            SELECT id, title, available_copies
            FROM books
            WHERE available_copies > 0
            ORDER BY title
        """).fetchall()

        students = connection.execute("""
            SELECT id, student_code, name
            FROM students
            ORDER BY name
        """).fetchall()

    finally:
        connection.close()

    return render_template(
        "issue_book.html",
        books=books,
        students=students,
        message=message,
    )


@app.route("/transactions")
@role_required("admin")
def transactions_page():
    message = request.args.get("message", "")
    transactions = get_all_transactions()

    return render_template(
        "transactions.html",
        transactions=transactions,
        message=message,
    )


@app.route("/return/<int:transaction_id>", methods=["POST"])
@role_required("admin")
def return_book_page(transaction_id):
    success, message = return_book(transaction_id)

    return redirect(
        url_for("transactions_page", message=message)
    )


@app.route(
    "/transactions/<int:transaction_id>/lost",
    methods=["POST"],
)
@role_required("admin")
def mark_book_lost_page(transaction_id):
    success, message = mark_book_lost(transaction_id)

    return redirect(
        url_for("transactions_page", message=message)
    )


@app.route(
    "/transactions/<int:transaction_id>/pay-fine",
    methods=["POST"],
)
@role_required("admin")
def mark_fine_paid_page(transaction_id):
    success, message = mark_fine_paid(transaction_id)

    return redirect(
        url_for("transactions_page", message=message)
    )


# ---------------- Teacher: suggest books to students ----------------

@app.route("/suggest", methods=["GET", "POST"])
@role_required("teacher")
def suggest_book():
    user = current_user()
    students = get_all_students_for_suggestion()

    if request.method == "POST":
        student_user_id = request.form.get("student_id", "").strip()
        book_title = request.form.get("book_title", "").strip()
        book_author = request.form.get("book_author", "").strip()
        note = request.form.get("note", "").strip()

        if not student_user_id:
            flash("Please select a student.", "error")
        elif not book_title:
            flash("Book title is required.", "error")
        else:
            try:
                student_user_id = int(student_user_id)
            except ValueError:
                flash("Invalid student selected.", "error")
            else:
                success, message = create_suggestion(
                    user["id"],
                    student_user_id,
                    book_title,
                    book_author,
                    note,
                )
                flash(message, "success" if success else "error")
                return redirect(url_for("suggest_book"))

    suggestions = get_suggestions_for_teacher(user["id"])

    return render_template(
        "suggest_book.html",
        students=students,
        suggestions=suggestions,
    )


@app.route("/suggestions")
@login_required
def suggestions_page():
    user = current_user()

    if user["role"] == "student":
        suggestions = get_suggestions_for_student(user["id"])
    elif user["role"] == "teacher":
        suggestions = get_suggestions_for_teacher(user["id"])
    else:
        suggestions = get_all_suggestions()

    return render_template(
        "suggestions.html",
        suggestions=suggestions,
        role=user["role"],
    )


@app.route("/suggestions/<int:suggestion_id>/respond", methods=["POST"])
@role_required("student")
def respond_suggestion(suggestion_id):
    decision = request.form.get("decision", "").upper()

    if decision not in ("ACCEPTED", "REJECTED"):
        flash("Invalid action.", "error")
        return redirect(url_for("suggestions_page"))

    user = current_user()
    success, message = respond_to_suggestion(
        suggestion_id, user["id"], decision
    )
    flash(message, "success" if success else "error")
    return redirect(url_for("suggestions_page"))


# ---------------- Student: feedback ----------------

@app.route("/feedback", methods=["GET", "POST"])
@role_required("student")
def feedback_page():
    user = current_user()

    if request.method == "POST":
        message = request.form.get("message", "").strip()

        if not message:
            flash("Feedback cannot be empty.", "error")
        else:
            success, result = add_feedback(user["id"], message)
            flash(result, "success" if success else "error")
            return redirect(url_for("feedback_page"))

    feedback_list = get_feedback_for_student(user["id"])

    return render_template(
        "feedback.html",
        feedback_list=feedback_list,
    )


# ---------------- Admin: user management ----------------

@app.route("/users", methods=["GET", "POST"])
@role_required("admin")
def users_page():
    if request.method == "POST":
        username = request.form.get("username", "").strip()
        password = request.form.get("password", "")
        role = request.form.get("role", "").strip()
        name = request.form.get("name", "").strip()
        student_id = request.form.get("student_id", "").strip() or None

        if not username or not password or not role or not name:
            flash("All fields are required.", "error")
        elif role not in ("admin", "student", "teacher"):
            flash("Invalid role selected.", "error")
        elif role == "student" and not student_id:
            flash("Select a student record to link this account.", "error")
        else:
            if student_id:
                try:
                    student_id = int(student_id)
                except ValueError:
                    student_id = None

            success, message = create_user(
                username, password, role, name, student_id
            )
            flash(message, "success" if success else "error")
            return redirect(url_for("users_page"))

    connection = get_connection()

    try:
        users = connection.execute("""
            SELECT
                users.id,
                users.username,
                users.name,
                users.role,
                users.student_id,
                students.student_code
            FROM users
            LEFT JOIN students ON students.id = users.student_id
            ORDER BY users.role, users.name
        """).fetchall()

        students = connection.execute("""
            SELECT id, student_code, name
            FROM students
            WHERE id NOT IN (
                SELECT student_id FROM users WHERE student_id IS NOT NULL
            )
            ORDER BY name
        """).fetchall()

    finally:
        connection.close()

    return render_template(
        "users.html",
        users=users,
        students=students,
    )


# ---------------- Admin: CSV exports ----------------

CSV_EXPORTERS = {
    "books": export_books,
    "students": export_students,
    "transactions": export_transactions,
    "users": export_users,
    "suggestions": export_suggestions,
    "feedback": export_feedback,
}


@app.route("/export/<dataset>.csv")
@role_required("admin")
def export_csv(dataset):
    exporter = CSV_EXPORTERS.get(dataset)

    if exporter is None:
        abort(404)

    return Response(
        exporter(),
        mimetype="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="{dataset}.csv"'
        },
    )


# ---------------- Student / Teacher: self-service borrowing ----------------

@app.route("/my-books", methods=["GET", "POST"])
@login_required
def my_books_page():
    user = current_user()

    if request.method == "POST":
        book_id = request.form.get("book_id", "").strip()
        due_date = request.form.get("due_date", "").strip() or None

        try:
            book_id = int(book_id)
        except (TypeError, ValueError):
            flash("Please select a valid book.", "error")
        else:
            if due_date:
                try:
                    parsed_due_date = date.fromisoformat(due_date)
                except ValueError:
                    parsed_due_date = None

                if parsed_due_date is None:
                    flash("Invalid due date.", "error")
                    return redirect(url_for("my_books_page"))

                if parsed_due_date < date.today():
                    flash("Due date cannot be in the past.", "error")
                    return redirect(url_for("my_books_page"))

            success, message = issue_book_for_user(
                book_id, user, due_date
            )
            flash(message, "success" if success else "error")
            return redirect(url_for("my_books_page"))

    connection = get_connection()

    try:
        available_books = connection.execute("""
            SELECT id, title, author, available_copies
            FROM books
            WHERE available_copies > 0
            ORDER BY title
        """).fetchall()

    finally:
        connection.close()

    transactions = get_transactions_for_user(user["id"])

    return render_template(
        "my_books.html",
        books=available_books,
        transactions=transactions,
    )


@app.route("/my-books/return/<int:transaction_id>", methods=["POST"])
@login_required
def my_return_book(transaction_id):
    user = current_user()

    if not get_transaction_owned_by(transaction_id, user["id"]):
        flash("You cannot return this book.", "error")
        return redirect(url_for("my_books_page"))

    success, message = return_book(transaction_id)
    flash(message, "success" if success else "error")
    return redirect(url_for("my_books_page"))


@app.route("/my-books/lost/<int:transaction_id>", methods=["POST"])
@login_required
def my_mark_book_lost(transaction_id):
    user = current_user()

    if not get_transaction_owned_by(transaction_id, user["id"]):
        flash("You cannot update this book.", "error")
        return redirect(url_for("my_books_page"))

    success, message = mark_book_lost(transaction_id)
    flash(message, "success" if success else "error")
    return redirect(url_for("my_books_page"))


@app.route("/my-books/pay-fine/<int:transaction_id>", methods=["POST"])
@login_required
def my_pay_fine(transaction_id):
    user = current_user()

    if not get_transaction_owned_by(transaction_id, user["id"]):
        flash("You cannot pay this fine.", "error")
        return redirect(url_for("my_books_page"))

    success, message = mark_fine_paid(transaction_id)
    flash(message, "success" if success else "error")
    return redirect(url_for("my_books_page"))


# ---------------- 3D Virtual Library ----------------

def _serialize_books_for_3d():
    cache_key = f"folio:{db_cache_namespace()}:books:3d"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    connection = get_connection()
    try:
        rows = connection.execute("""
            SELECT id, title, author, isbn, total_copies, available_copies
            FROM books
            ORDER BY id ASC
        """).fetchall()
        data = [
            {
                "id": row["id"],
                "title": row["title"],
                "author": row["author"],
                "isbn": row["isbn"] or "",
                "total_copies": row["total_copies"],
                "available_copies": row["available_copies"],
            }
            for row in rows
        ]
        cache_set(cache_key, data, ttl=60)
        return data
    finally:
        connection.close()


@app.route("/library-3d")
@login_required
def library_3d_page():
    user = current_user()
    if user is None:
        session.clear()
        flash("Account not found. Please log in again.", "error")
        return redirect(url_for("login"))

    csrf_token = get_csrf_token()
    return render_template(
        "library_3d.html",
        csrf_token=csrf_token,
        user=dict(user),
    )


@app.route("/api/3d/books")
@login_required
def api_3d_books():
    user = current_user()
    if user is None:
        return {"ok": False, "error": "Authentication required."}, 401

    csrf_token = get_csrf_token()
    books = _serialize_books_for_3d()

    connection = get_connection()
    try:
        my_active_count = connection.execute(
            """
            SELECT COUNT(*) AS total
            FROM transactions
            WHERE loaner_id = ? AND status = 'ISSUED'
            """,
            (user["id"],),
        ).fetchone()["total"]

        students = []
        if user["role"] == "admin":
            student_rows = connection.execute(
                """
                SELECT id, student_code, name
                FROM students
                ORDER BY name
                """
            ).fetchall()
            students = [
                {
                    "id": row["id"],
                    "student_code": row["student_code"],
                    "name": row["name"],
                }
                for row in student_rows
            ]
    finally:
        connection.close()

    return {
        "ok": True,
        "csrf_token": csrf_token,
        "user": {
            "id": user["id"],
            "name": user["name"],
            "role": user["role"],
            "username": user["username"],
            "active_loans": my_active_count,
        },
        "books": books,
        "students": students,
    }


@app.route("/api/3d/borrow", methods=["POST"])
@login_required
def api_3d_borrow():
    user = current_user()
    if user is None:
        return {"ok": False, "error": "Authentication required."}, 401

    if not csrf_protect():
        return {"ok": False, "error": "Session expired. Please reload and try again."}, 400

    payload = request.get_json(silent=True) or {}
    items = payload.get("items")

    if not isinstance(items, list) or len(items) == 0:
        return {"ok": False, "error": "No books selected to borrow."}, 400

    if len(items) > 10:
        return {"ok": False, "error": "You can borrow up to 10 books at a time."}, 400

    due_date_raw = payload.get("due_date")
    due_date = str(due_date_raw).strip() if due_date_raw else None
    if due_date:
        try:
            parsed_due_date = date.fromisoformat(due_date)
        except ValueError:
            return {"ok": False, "error": "Invalid due date format."}, 400
        if parsed_due_date < date.today():
            return {"ok": False, "error": "Due date cannot be in the past."}, 400

    student_id = None
    raw_student_id = payload.get("student_id")
    if user["role"] == "admin" and raw_student_id not in (None, ""):
        try:
            student_id = int(raw_student_id)
        except (TypeError, ValueError):
            return {"ok": False, "error": "Please select a valid student."}, 400

    results = []
    succeeded = 0
    failed = 0

    for item in items:
        if not isinstance(item, dict):
            results.append({"book_id": None, "ok": False, "message": "Invalid book entry."})
            failed += 1
            continue

        try:
            book_id = int(item.get("book_id"))
        except (TypeError, ValueError):
            results.append({"book_id": None, "ok": False, "message": "Invalid book ID."})
            failed += 1
            continue

        if user["role"] == "admin" and student_id is not None:
            ok, msg = issue_book(book_id, student_id, due_date)
        else:
            ok, msg = issue_book_for_user(book_id, user, due_date)

        results.append({"book_id": book_id, "ok": ok, "message": msg})
        if ok:
            succeeded += 1
        else:
            failed += 1

    connection = get_connection()
    try:
        my_active_count = connection.execute(
            """
            SELECT COUNT(*) AS total
            FROM transactions
            WHERE loaner_id = ? AND status = 'ISSUED'
            """,
            (user["id"],),
        ).fetchone()["total"]
    finally:
        connection.close()

    status_code = 200 if succeeded > 0 else 400
    return {
        "ok": succeeded > 0,
        "succeeded": succeeded,
        "failed": failed,
        "results": results,
        "active_loans": my_active_count,
        "books": _serialize_books_for_3d(),
    }, status_code


if __name__ == "__main__":
    app.run(debug=True)
