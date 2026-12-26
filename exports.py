"""CSV export helpers for FOLIO admin data.

Each function returns a UTF-8 CSV string ready to be sent as a download.
"""

import csv
import io

from database import get_connection
from interactions import get_all_suggestions, get_all_feedback


def _to_csv(columns, rows):
    """Render columns + rows into a CSV string."""
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(columns)
    for row in rows:
        writer.writerow(row)
    return buffer.getvalue()


def export_books():
    connection = get_connection()

    try:
        rows = connection.execute("""
            SELECT id, title, author, isbn, total_copies, available_copies
            FROM books
            ORDER BY id
        """).fetchall()
    finally:
        connection.close()

    return _to_csv(
        ["ID", "Title", "Author", "ISBN", "Total copies", "Available copies"],
        [[r["id"], r["title"], r["author"], r["isbn"],
          r["total_copies"], r["available_copies"]] for r in rows],
    )


def export_students():
    connection = get_connection()

    try:
        rows = connection.execute("""
            SELECT id, student_code, name, course
            FROM students
            ORDER BY id
        """).fetchall()
    finally:
        connection.close()

    return _to_csv(
        ["ID", "Student code", "Name", "Course"],
        [[r["id"], r["student_code"], r["name"], r["course"]] for r in rows],
    )


def export_transactions():
    connection = get_connection()

    try:
        rows = connection.execute("""
            SELECT
                transactions.id,
                transactions.book_id,
                books.title,
                books.author,
                transactions.student_id,
                students.student_code,
                students.name AS student_name,
                loaner.username AS borrower_username,
                loaner.role AS borrower_role,
                transactions.issue_date,
                transactions.due_date,
                transactions.return_date,
                transactions.status,
                transactions.fine_amount,
                transactions.fine_paid,
                transactions.fine_paid_date
            FROM transactions
            JOIN books ON books.id = transactions.book_id
            LEFT JOIN students ON students.id = transactions.student_id
            LEFT JOIN users loaner ON loaner.id = transactions.loaner_id
            ORDER BY transactions.id
        """).fetchall()
    finally:
        connection.close()

    return _to_csv(
        [
            "ID", "Book ID", "Book title", "Author",
            "Student ID", "Student code", "Student name",
            "Borrower", "Borrower role",
            "Issue date", "Due date", "Return date",
            "Status", "Fine amount", "Fine paid", "Fine paid date",
        ],
        [
            [
                r["id"], r["book_id"], r["title"], r["author"],
                r["student_id"], r["student_code"], r["student_name"],
                r["borrower_username"], r["borrower_role"],
                r["issue_date"], r["due_date"], r["return_date"],
                r["status"], r["fine_amount"],
                "Yes" if r["fine_paid"] else "No",
                r["fine_paid_date"],
            ]
            for r in rows
        ],
    )


def export_users():
    connection = get_connection()

    try:
        rows = connection.execute("""
            SELECT
                users.id,
                users.username,
                users.name,
                users.role,
                users.student_id,
                students.student_code,
                users.created_at
            FROM users
            LEFT JOIN students ON students.id = users.student_id
            ORDER BY users.id
        """).fetchall()
    finally:
        connection.close()

    return _to_csv(
        ["ID", "Username", "Name", "Role", "Student ID", "Student code", "Created at"],
        [
            [r["id"], r["username"], r["name"], r["role"],
             r["student_id"], r["student_code"], r["created_at"]]
            for r in rows
        ],
    )


def export_suggestions():
    suggestions = get_all_suggestions()

    return _to_csv(
        ["ID", "Teacher", "Student", "Book title", "Author", "Note", "Status", "Created at"],
        [
            [s["id"], s["teacher_name"], s["student_name"], s["book_title"],
             s["book_author"], s["note"], s["status"], s["created_at"]]
            for s in suggestions
        ],
    )


def export_feedback():
    feedback = get_all_feedback()

    return _to_csv(
        ["ID", "Student", "Message", "Created at"],
        [
            [f["id"], f["student_name"], f["message"], f["created_at"]]
            for f in feedback
        ],
    )
