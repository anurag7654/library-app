
from datetime import date

from cache import cache_get, cache_invalidate_prefix, cache_set
from database import db_cache_namespace, get_connection


def _invalidate_tx_caches():
    ns = db_cache_namespace()
    cache_invalidate_prefix(f"folio:{ns}:tx:")
    cache_invalidate_prefix(f"folio:{ns}:books:")
    cache_invalidate_prefix(f"folio:{ns}:stats:")
    cache_invalidate_prefix(f"folio:{ns}:rec:")


LATE_FINE_PER_DAY = 5
LOST_BOOK_FINE = 1000


def _transactions_from_rows(rows):
    today = date.today()
    result = []

    for row in rows:
        transaction = dict(row)
        due_date = transaction["due_date"]

        # Calculate estimated fine for an issued book.
        if transaction["status"] == "ISSUED" and due_date:
            due = date.fromisoformat(due_date)
            late_days = max((today - due).days, 0)
            transaction["estimated_fine"] = (
                late_days * LATE_FINE_PER_DAY
            )
        else:
            transaction["estimated_fine"] = transaction["fine_amount"]

        transaction["fine_status"] = (
            "Paid" if transaction["fine_paid"] else "Unpaid"
        )

        result.append(transaction)

    return result


def get_all_transactions():
    cache_key = f"folio:{db_cache_namespace()}:tx:all"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    connection = get_connection()

    try:
        rows = connection.execute("""
            SELECT
                transactions.id,
                transactions.book_id,
                transactions.student_id,
                transactions.loaner_id,
                transactions.issue_date,
                transactions.due_date,
                transactions.return_date,
                transactions.status,
                transactions.fine_amount,
                transactions.fine_paid,
                transactions.fine_paid_date,
                books.title AS book_title,
                books.author AS book_author,
                students.student_code,
                students.name AS student_name,
                loaner.name AS loaner_name,
                loaner.role AS loaner_role
            FROM transactions
            JOIN books ON books.id = transactions.book_id
            LEFT JOIN students ON students.id = transactions.student_id
            LEFT JOIN users loaner ON loaner.id = transactions.loaner_id
            ORDER BY transactions.id DESC
        """).fetchall()

        result = _transactions_from_rows(rows)
        cache_set(cache_key, result, ttl=30)
        return result

    finally:
        connection.close()


def get_transactions_for_user(user_id):
    """Return the transactions owned by a specific user (student or teacher)."""
    connection = get_connection()

    try:
        rows = connection.execute("""
            SELECT
                transactions.id,
                transactions.book_id,
                transactions.student_id,
                transactions.loaner_id,
                transactions.issue_date,
                transactions.due_date,
                transactions.return_date,
                transactions.status,
                transactions.fine_amount,
                transactions.fine_paid,
                transactions.fine_paid_date,
                books.title AS book_title,
                books.author AS book_author,
                students.student_code,
                students.name AS student_name,
                loaner.name AS loaner_name,
                loaner.role AS loaner_role
            FROM transactions
            JOIN books ON books.id = transactions.book_id
            LEFT JOIN students ON students.id = transactions.student_id
            LEFT JOIN users loaner ON loaner.id = transactions.loaner_id
            WHERE transactions.loaner_id = ?
            ORDER BY transactions.id DESC
        """, (user_id,)).fetchall()

        return _transactions_from_rows(rows)

    finally:
        connection.close()


def issue_book(book_id, student_id, due_date=None):
    connection = get_connection()

    try:
        connection.execute("BEGIN IMMEDIATE")

        book = connection.execute(
            "SELECT available_copies FROM books WHERE id = ?",
            (book_id,)
        ).fetchone()

        student = connection.execute(
            "SELECT id FROM students WHERE id = ?",
            (student_id,)
        ).fetchone()

        if book is None:
            connection.rollback()
            return False, "Selected book was not found."

        if student is None:
            connection.rollback()
            return False, "Selected student was not found."

        if book["available_copies"] < 1:
            connection.rollback()
            return False, "No copies of this book are available."

        if due_date:
            try:
                parsed_due_date = date.fromisoformat(due_date)
            except ValueError:
                connection.rollback()
                return False, "Invalid due date."

            if parsed_due_date < date.today():
                connection.rollback()
                return False, "Due date cannot be in the past."

        connection.execute("""
            INSERT INTO transactions (
                book_id, student_id, issue_date, due_date, status
            )
            VALUES (?, ?, ?, ?, 'ISSUED')
        """, (
            book_id,
            student_id,
            date.today().isoformat(),
            due_date
        ))

        connection.execute("""
            UPDATE books
            SET available_copies = available_copies - 1
            WHERE id = ? AND available_copies > 0
        """, (book_id,))

        connection.commit()
        _invalidate_tx_caches()
        return True, "Book issued successfully."

    except Exception:
        connection.rollback()
        return False, "Could not issue the book. Please check the details."

    finally:
        connection.close()


def issue_book_for_user(book_id, user, due_date=None):
    """Issue a book to a user (student or teacher).

    ``user`` is the logged-in user's row; the transaction is owned by that
    user (loaner_id), and for students the linked student record is also stored.
    """
    connection = get_connection()

    try:
        connection.execute("BEGIN IMMEDIATE")

        book = connection.execute(
            "SELECT available_copies FROM books WHERE id = ?",
            (book_id,)
        ).fetchone()

        if book is None:
            connection.rollback()
            return False, "Selected book was not found."

        if book["available_copies"] < 1:
            connection.rollback()
            return False, "No copies of this book are available."

        if due_date:
            try:
                parsed_due_date = date.fromisoformat(due_date)
            except ValueError:
                connection.rollback()
                return False, "Invalid due date."

            if parsed_due_date < date.today():
                connection.rollback()
                return False, "Due date cannot be in the past."

        # Students are linked to a student record; teachers borrow as users.
        student_id = user["student_id"] if user["role"] == "student" else None

        connection.execute("""
            INSERT INTO transactions (
                book_id, student_id, loaner_id,
                issue_date, due_date, status
            )
            VALUES (?, ?, ?, ?, ?, 'ISSUED')
        """, (
            book_id,
            student_id,
            user["id"],
            date.today().isoformat(),
            due_date
        ))

        connection.execute("""
            UPDATE books
            SET available_copies = available_copies - 1
            WHERE id = ? AND available_copies > 0
        """, (book_id,))

        connection.commit()
        _invalidate_tx_caches()
        return True, "Book issued successfully."

    except Exception:
        connection.rollback()
        return False, "Could not issue the book. Please check the details."

    finally:
        connection.close()


def get_transaction_owned_by(transaction_id, user_id):
    """Return a transaction if it belongs to the user, else None."""
    connection = get_connection()

    try:
        return connection.execute(
            "SELECT * FROM transactions WHERE id = ? AND loaner_id = ?",
            (transaction_id, user_id),
        ).fetchone()

    finally:
        connection.close()


def return_book(transaction_id):
    connection = get_connection()

    try:
        connection.execute("BEGIN IMMEDIATE")

        transaction = connection.execute("""
            SELECT book_id, status, due_date
            FROM transactions
            WHERE id = ?
        """, (transaction_id,)).fetchone()

        if transaction is None:
            connection.rollback()
            return False, "Transaction was not found."

        if transaction["status"] != "ISSUED":
            connection.rollback()
            return False, "This book is not currently issued."

        today = date.today()
        due_date = transaction["due_date"]
        fine_amount = 0

        if due_date:
            due = date.fromisoformat(due_date)
            late_days = max((today - due).days, 0)
            fine_amount = late_days * LATE_FINE_PER_DAY

        connection.execute("""
            UPDATE transactions
            SET status = 'RETURNED',
                return_date = ?,
                fine_amount = ?,
                fine_paid = 0,
                fine_paid_date = NULL
            WHERE id = ? AND status = 'ISSUED'
        """, (
            today.isoformat(),
            fine_amount,
            transaction_id
        ))

        connection.execute("""
            UPDATE books
            SET available_copies = available_copies + 1
            WHERE id = ?
        """, (transaction["book_id"],))

        connection.commit()
        _invalidate_tx_caches()

        if fine_amount > 0:
            return True, (
                f"Book returned successfully. Late fine: ₹{fine_amount}."
            )

        return True, "Book returned successfully. No late fine."

    except Exception:
        connection.rollback()
        return False, "Could not return the book. Please try again."

    finally:
        connection.close()


def mark_book_lost(transaction_id):
    connection = get_connection()

    try:
        connection.execute("BEGIN IMMEDIATE")

        transaction = connection.execute("""
            SELECT book_id, status
            FROM transactions
            WHERE id = ?
        """, (transaction_id,)).fetchone()

        if transaction is None:
            connection.rollback()
            return False, "Transaction was not found."

        if transaction["status"] != "ISSUED":
            connection.rollback()
            return False, "Only an issued book can be marked as lost."

        # A lost copy is not returned to available inventory.
        # Decrease total copies so inventory remains consistent.
        book = connection.execute("""
            SELECT total_copies, available_copies
            FROM books
            WHERE id = ?
        """, (transaction["book_id"],)).fetchone()

        if book is None or book["total_copies"] < 1:
            connection.rollback()
            return False, "Book inventory could not be updated."

        connection.execute("""
            UPDATE transactions
            SET status = 'LOST',
                fine_amount = ?,
                fine_paid = 0,
                fine_paid_date = NULL
            WHERE id = ? AND status = 'ISSUED'
        """, (LOST_BOOK_FINE, transaction_id))

        connection.execute("""
            UPDATE books
            SET total_copies = total_copies - 1
            WHERE id = ? AND total_copies > 0
        """, (transaction["book_id"],))

        connection.commit()
        _invalidate_tx_caches()
        return True, "Book marked as lost. Fixed fine: ₹1000."

    except Exception:
        connection.rollback()
        return False, "Could not mark the book as lost. Please try again."

    finally:
        connection.close()


def mark_fine_paid(transaction_id):
    connection = get_connection()

    try:
        connection.execute("BEGIN IMMEDIATE")

        transaction = connection.execute("""
            SELECT status, fine_amount, fine_paid
            FROM transactions
            WHERE id = ?
        """, (transaction_id,)).fetchone()

        if transaction is None:
            connection.rollback()
            return False, "Transaction was not found."

        if transaction["status"] == "ISSUED":
            connection.rollback()
            return False, "Return or mark the book lost before payment."

        if transaction["fine_amount"] <= 0:
            connection.rollback()
            return False, "There is no fine to pay."

        if transaction["fine_paid"]:
            connection.rollback()
            return False, "This fine has already been paid."

        connection.execute("""
            UPDATE transactions
            SET fine_paid = 1,
                fine_paid_date = ?
            WHERE id = ? AND fine_paid = 0
        """, (date.today().isoformat(), transaction_id))

        connection.commit()
        _invalidate_tx_caches()
        return True, "Fine marked as paid successfully."

    except Exception:
        connection.rollback()
        return False, "Could not update fine payment. Please try again."

    finally:
        connection.close()
