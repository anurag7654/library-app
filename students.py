
from cache import cache_get, cache_invalidate_prefix, cache_set
from database import db_cache_namespace, get_connection


def _students_prefix():
    return f"folio:{db_cache_namespace()}:students:"


def invalidate_students_cache():
    cache_invalidate_prefix(_students_prefix())
    cache_invalidate_prefix(f"folio:{db_cache_namespace()}:stats:")


def get_all_students(search=""):
    search = search.strip()
    if not search:
        cache_key = f"{_students_prefix()}all"
        cached = cache_get(cache_key)
        if cached is not None:
            return cached

    connection = get_connection()

    try:
        if search:
            search_term = f"%{search}%"

            return connection.execute(
                """
                SELECT *
                FROM students
                WHERE student_code LIKE ?
                   OR name LIKE ?
                   OR course LIKE ?
                ORDER BY id DESC
                """,
                (search_term, search_term, search_term)
            ).fetchall()

        rows = [
            dict(row)
            for row in connection.execute(
                "SELECT * FROM students ORDER BY id DESC"
            ).fetchall()
        ]
        cache_set(f"{_students_prefix()}all", rows, ttl=60)
        return rows

    finally:
        connection.close()


def add_student(student_code, name, course):
    connection = get_connection()

    try:
        connection.execute(
            """
            INSERT INTO students (student_code, name, course)
            VALUES (?, ?, ?)
            """,
            (student_code.strip(), name.strip(), course.strip() or None)
        )

        connection.commit()
        invalidate_students_cache()
        return True, "Student registered successfully!"

    except Exception as error:
        connection.rollback()
        return False, str(error)

    finally:
        connection.close()

def delete_student(student_id):
    connection = get_connection()

    try:
        student = connection.execute(
            "SELECT id FROM students WHERE id = ?",
            (student_id,)
        ).fetchone()

        if student is None:
            return False, "Student not found."

        history = connection.execute(
            "SELECT 1 FROM transactions WHERE student_id = ? LIMIT 1",
            (student_id,)
        ).fetchone()

        if history:
            return False, (
                "Cannot delete this student because transaction "
                "history exists."
            )

        connection.execute(
            "DELETE FROM students WHERE id = ?",
            (student_id,)
        )
        connection.commit()
        invalidate_students_cache()

        return True, "Student deleted successfully."

    except Exception as error:
        connection.rollback()
        return False, str(error)

    finally:
        connection.close()
