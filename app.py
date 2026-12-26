
import os
import secrets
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

from database import initialize_database, get_connection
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
    login_required,
    role_required,
    current_user,
    get_user_by_username,
    get_csrf_token,
    csrf_protect,
    get_lockout,
    record_failure,
    clear_failures,
    safe_next,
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

initialize_database()


@app.context_processor
def inject_current_user():
    return {"current_user": current_user()}


@app.route("/login", methods=["GET", "POST"])
def login():
    if current_user():
        return redirect(url_for("home"))

    csrf_token = get_csrf_token()

    if request.method == "POST":
        # Return JSON to fetch() clients, HTML+flash to forms (JS-disabled).
        wants_json = (
            request.accept_mimetypes.best_match(
                ["application/json", "text/html"]
            )
            == "application/json"
        )

        if not csrf_protect():
            message = "Session expired. Please try again."
            if wants_json:
                return {"ok": False, "error": message}, 400
            flash(message, "error")
            return render_template("login.html", csrf_token=csrf_token), 400

        # Read credentials from either the form or a JSON body so both
        # the plain-HTML and fetch() paths authenticate identically.
        if request.is_json:
            payload = request.get_json(silent=True) or {}
            username = (payload.get("username") or "").strip()
            password = payload.get("password") or ""
        else:
            username = request.form.get("username", "").strip()
            password = request.form.get("password", "")

        # Throttle: if the account is locked out, refuse immediately.
        remaining = get_lockout(username)
        if remaining > 0:
            if wants_json:
                return {
                    "ok": False,
                    "error": f"Too many attempts. Retry in {remaining}s.",
                }, 429
            flash(
                f"Too many failed attempts. Retry in {remaining}s.", "error"
            )
            return render_template(
                "login.html", csrf_token=csrf_token, remaining=remaining
            )

        user = authenticate(username, password)

        if user is None:
            record_failure(username)
            if wants_json:
                return {
                    "ok": False,
                    "error": "Invalid username or password.",
                }, 401
            flash("Invalid username or password.", "error")
            return render_template(
                "login.html", csrf_token=csrf_token, remaining=0
            )

        clear_failures(username)

        # Fresh session on login (anti-session-fixation). The CSRF token is
        # regenerated so it can never be reused from a pre-login session.
        session.clear()
        session["csrf_token"] = secrets.token_urlsafe(32)
        session["user_id"] = user["id"]
        session["username"] = user["username"]
        session["role"] = user["role"]

        target = safe_next(request.args.get("next")) or url_for("home")

        if wants_json:
            return {"ok": True, "redirect": target}

        flash(f"Welcome back, {user['name']}!", "success")
        return redirect(target)

    return render_template("login.html", csrf_token=csrf_token)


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


@app.route("/")
@login_required
def home():
    user = current_user()
    role = user["role"]

    if role == "student":
        suggestions = get_suggestions_for_student(user["id"])
        feedback_list = get_feedback_for_student(user["id"])
        return render_template(
            "student_dashboard.html",
            suggestions=suggestions,
            feedback_list=feedback_list,
            trending_books=get_trending_books(2),
            new_releases=get_new_release_books(2),
            recommended_books=get_recommended_books(user["id"], 2),
        )

    if role == "teacher":
        suggestions = get_suggestions_for_teacher(user["id"])
        students = get_all_students_for_suggestion()
        return render_template(
            "teacher_dashboard.html",
            suggestions=suggestions,
            students=students,
            trending_books=get_trending_books(2),
            new_releases=get_new_release_books(2),
            recommended_books=get_recommended_books(user["id"], 2),
        )

    connection = get_connection()

    try:
        books = connection.execute(
            "SELECT * FROM books"
        ).fetchall()

        students = connection.execute(
            "SELECT * FROM students"
        ).fetchall()

        active_issues = connection.execute("""
            SELECT COUNT(*) AS total
            FROM transactions
            WHERE status = 'ISSUED'
        """).fetchone()["total"]

        total_copies = sum(
            book["total_copies"] for book in books
        )

        available_copies = sum(
            book["available_copies"] for book in books
        )

        return render_template(
            "index.html",
            message="Library Management System",
            total_book_titles=len(books),
            total_copies=total_copies,
            available_copies=available_copies,
            registered_students=len(students),
            active_issues=active_issues,
            trending_books=get_trending_books(2),
            new_releases=get_new_release_books(2),
            recommended_books=get_recommended_books(user["id"], 2),
        )

    finally:
        connection.close()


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
    connection = get_connection()
    try:
        rows = connection.execute("""
            SELECT id, title, author, isbn, total_copies, available_copies
            FROM books
            ORDER BY id ASC
        """).fetchall()
        return [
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
