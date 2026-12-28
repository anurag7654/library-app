from datetime import datetime

from cache import cache_get, cache_invalidate_prefix, cache_set
from database import db_cache_namespace, get_connection


def _suggestions_prefix():
    return f"folio:{db_cache_namespace()}:suggestions:"


def _invalidate_interactions():
    ns = db_cache_namespace()
    cache_invalidate_prefix(f"folio:{ns}:suggestions:")
    cache_invalidate_prefix(f"folio:{ns}:rec:")


def get_all_students_for_suggestion():
    """Students (user accounts) a teacher can send suggestions to."""
    cache_key = f"folio:{db_cache_namespace()}:students:suggestion_users"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    connection = get_connection()

    try:
        rows = [
            dict(r)
            for r in connection.execute("""
                SELECT id, name, username
                FROM users
                WHERE role = 'student'
                ORDER BY name
            """).fetchall()
        ]
        cache_set(cache_key, rows, ttl=60)
        return rows

    finally:
        connection.close()


def create_suggestion(teacher_id, student_user_id, book_title, book_author, note):
    connection = get_connection()

    try:
        connection.execute("""
            INSERT INTO suggestions (
                teacher_id, student_id, book_title, book_author, note
            )
            VALUES (?, ?, ?, ?, ?)
        """, (
            teacher_id,
            student_user_id,
            book_title.strip(),
            book_author.strip() or None,
            note.strip() or None,
        ))

        connection.commit()
        _invalidate_interactions()
        return True, "Suggestion sent to the student."

    except Exception as error:
        connection.rollback()
        return False, str(error)

    finally:
        connection.close()


def get_suggestions_for_student(student_user_id):
    connection = get_connection()

    try:
        rows = connection.execute("""
            SELECT
                suggestions.id,
                suggestions.book_title,
                suggestions.book_author,
                suggestions.note,
                suggestions.status,
                suggestions.created_at,
                suggestions.responded_at,
                teacher.name AS teacher_name
            FROM suggestions
            JOIN users AS teacher ON teacher.id = suggestions.teacher_id
            WHERE suggestions.student_id = ?
            ORDER BY suggestions.id DESC
        """, (student_user_id,)).fetchall()

        return [dict(row) for row in rows]

    finally:
        connection.close()


def get_suggestions_for_teacher(teacher_id):
    connection = get_connection()

    try:
        rows = connection.execute("""
            SELECT
                suggestions.id,
                suggestions.book_title,
                suggestions.book_author,
                suggestions.note,
                suggestions.status,
                suggestions.created_at,
                suggestions.responded_at,
                student.name AS student_name
            FROM suggestions
            JOIN users AS student ON student.id = suggestions.student_id
            WHERE suggestions.teacher_id = ?
            ORDER BY suggestions.id DESC
        """, (teacher_id,)).fetchall()

        return [dict(row) for row in rows]

    finally:
        connection.close()


def get_all_suggestions():
    connection = get_connection()

    try:
        rows = connection.execute("""
            SELECT
                suggestions.id,
                suggestions.book_title,
                suggestions.book_author,
                suggestions.note,
                suggestions.status,
                suggestions.created_at,
                suggestions.responded_at,
                teacher.name AS teacher_name,
                student.name AS student_name
            FROM suggestions
            JOIN users AS teacher ON teacher.id = suggestions.teacher_id
            JOIN users AS student ON student.id = suggestions.student_id
            ORDER BY suggestions.id DESC
        """).fetchall()

        return [dict(row) for row in rows]

    finally:
        connection.close()


def respond_to_suggestion(suggestion_id, student_user_id, decision):
    connection = get_connection()

    try:
        suggestion = connection.execute("""
            SELECT id, status
            FROM suggestions
            WHERE id = ? AND student_id = ?
        """, (suggestion_id, student_user_id)).fetchone()

        if suggestion is None:
            return False, "Suggestion not found."

        if suggestion["status"] != "PENDING":
            return False, "This suggestion has already been responded to."

        connection.execute("""
            UPDATE suggestions
            SET status = ?, responded_at = ?
            WHERE id = ? AND status = 'PENDING'
        """, (
            decision,
            datetime.now().isoformat(),
            suggestion_id,
        ))

        connection.commit()
        _invalidate_interactions()

        if decision == "ACCEPTED":
            return True, "Suggestion accepted. You can now find this book in the library."
        return True, "Suggestion rejected."

    except Exception as error:
        connection.rollback()
        return False, str(error)

    finally:
        connection.close()


def add_feedback(student_user_id, message):
    connection = get_connection()

    try:
        connection.execute("""
            INSERT INTO feedback (student_id, message)
            VALUES (?, ?)
        """, (student_user_id, message.strip()))

        connection.commit()
        return True, "Feedback submitted. Thank you!"

    except Exception as error:
        connection.rollback()
        return False, str(error)

    finally:
        connection.close()


def get_feedback_for_student(student_user_id):
    connection = get_connection()

    try:
        rows = connection.execute("""
            SELECT id, message, created_at
            FROM feedback
            WHERE student_id = ?
            ORDER BY id DESC
        """, (student_user_id,)).fetchall()

        return [dict(row) for row in rows]

    finally:
        connection.close()


def get_all_feedback():
    connection = get_connection()

    try:
        rows = connection.execute("""
            SELECT
                feedback.id,
                feedback.message,
                feedback.created_at,
                student.name AS student_name
            FROM feedback
            JOIN users AS student ON student.id = feedback.student_id
            ORDER BY feedback.id DESC
        """).fetchall()

        return [dict(row) for row in rows]

    finally:
        connection.close()
