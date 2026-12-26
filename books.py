
from database import get_connection


def get_all_books(search=""):
    connection = get_connection()

    try:
        search = search.strip()

        if search:
            search_term = f"%{search}%"

            query = """
                SELECT *
                FROM books
                WHERE title LIKE ? COLLATE NOCASE
                   OR author LIKE ? COLLATE NOCASE
                   OR isbn LIKE ? COLLATE NOCASE
                ORDER BY id DESC
            """

            return connection.execute(
                query,
                (search_term, search_term, search_term)
            ).fetchall()

        return connection.execute(
            "SELECT * FROM books ORDER BY id DESC"
        ).fetchall()

    finally:
        connection.close()


def add_book(title, author, isbn, total_copies):
    connection = get_connection()

    try:
        title = title.strip()
        author = author.strip()
        isbn = isbn.strip() if isbn else None

        if not title or not author:
            return False, "Title and author are required."

        if total_copies < 1:
            return False, "Total copies must be at least 1."

        connection.execute(
            """
            INSERT INTO books
                (title, author, isbn, total_copies, available_copies)
            VALUES (?, ?, ?, ?, ?)
            """,
            (title, author, isbn, total_copies, total_copies)
        )

        connection.commit()
        return True, "Book added successfully!"

    except Exception as error:
        connection.rollback()
        return False, str(error)

    finally:
        connection.close()
