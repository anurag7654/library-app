
from cache import cache_get, cache_invalidate_prefix, cache_set
from database import db_cache_namespace, get_connection


def _books_prefix():
    return f"folio:{db_cache_namespace()}:books:"


def invalidate_books_cache():
    cache_invalidate_prefix(_books_prefix())
    cache_invalidate_prefix(f"folio:{db_cache_namespace()}:stats:")
    cache_invalidate_prefix(f"folio:{db_cache_namespace()}:rec:")


def get_all_books(search=""):
    search = search.strip()
    if not search:
        cache_key = f"{_books_prefix()}all"
        cached = cache_get(cache_key)
        if cached is not None:
            return cached

    connection = get_connection()

    try:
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

        rows = [
            dict(row)
            for row in connection.execute(
                "SELECT * FROM books ORDER BY id DESC"
            ).fetchall()
        ]
        cache_set(f"{_books_prefix()}all", rows, ttl=60)
        return rows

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
        invalidate_books_cache()
        return True, "Book added successfully!"

    except Exception as error:
        connection.rollback()
        return False, str(error)

    finally:
        connection.close()
