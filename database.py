
import sqlite3
from pathlib import Path

from werkzeug.security import generate_password_hash

BASE_DIR = Path(__file__).resolve().parent
DB_DIR = BASE_DIR / "instance"
DB_PATH = DB_DIR / "library.db"


def get_connection():
    DB_DIR.mkdir(parents=True, exist_ok=True)

    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")

    return connection


def initialize_database():
    connection = get_connection()

    try:
        # Existing database mein tables create karo, agar missing hain.
        connection.executescript("""
            CREATE TABLE IF NOT EXISTS books (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                author TEXT NOT NULL,
                isbn TEXT UNIQUE,
                total_copies INTEGER NOT NULL
                    CHECK (total_copies >= 0),
                available_copies INTEGER NOT NULL
                    CHECK (
                        available_copies >= 0
                        AND available_copies <= total_copies
                    )
            );

            CREATE TABLE IF NOT EXISTS students (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                student_code TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                course TEXT
            );
        """)

        # Existing transaction table aur uske columns check karo.
        table_exists = connection.execute("""
            SELECT name
            FROM sqlite_master
            WHERE type = 'table' AND name = 'transactions'
        """).fetchone()

        if not table_exists:
            connection.execute("""
                CREATE TABLE transactions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    book_id INTEGER NOT NULL,
                    student_id INTEGER,
                    loaner_id INTEGER REFERENCES users(id),
                    issue_date TEXT NOT NULL,
                    due_date TEXT,
                    return_date TEXT,
                    status TEXT NOT NULL DEFAULT 'ISSUED'
                        CHECK (
                            status IN ('ISSUED', 'RETURNED', 'LOST')
                        ),
                    fine_amount REAL NOT NULL DEFAULT 0
                        CHECK (fine_amount >= 0),
                    fine_paid INTEGER NOT NULL DEFAULT 0
                        CHECK (fine_paid IN (0, 1)),
                    fine_paid_date TEXT,
                    FOREIGN KEY (book_id) REFERENCES books(id),
                    FOREIGN KEY (student_id) REFERENCES students(id)
                )
            """)

        else:
            existing_columns = {
                row["name"]
                for row in connection.execute(
                    "PRAGMA table_info(transactions)"
                ).fetchall()
            }

            # Missing fine columns add karo.
            if "fine_amount" not in existing_columns:
                connection.execute("""
                    ALTER TABLE transactions
                    ADD COLUMN fine_amount REAL NOT NULL DEFAULT 0
                """)

            if "fine_paid" not in existing_columns:
                connection.execute("""
                    ALTER TABLE transactions
                    ADD COLUMN fine_paid INTEGER NOT NULL DEFAULT 0
                """)

            if "fine_paid_date" not in existing_columns:
                connection.execute("""
                    ALTER TABLE transactions
                    ADD COLUMN fine_paid_date TEXT
                """)

            if "loaner_id" not in existing_columns:
                # Attach every transaction to the user who owns it,
                # so both students and teachers can borrow and pay fines.
                connection.execute("""
                    ALTER TABLE transactions
                    ADD COLUMN loaner_id INTEGER REFERENCES users(id)
                """)

                connection.execute("""
                    UPDATE transactions
                    SET loaner_id = (
                        SELECT users.id
                        FROM users
                        WHERE users.student_id = transactions.student_id
                          AND users.role = 'student'
                    )
                    WHERE loaner_id IS NULL
                """)
                connection.commit()

            # Existing table ka status CHECK constraint migrate karo, and make
            # student_id nullable so teachers (no student record) can borrow.
            table_sql = connection.execute("""
                SELECT sql
                FROM sqlite_master
                WHERE type = 'table' AND name = 'transactions'
            """).fetchone()["sql"]

            student_id_not_null = (
                "student_id INTEGER NOT NULL" in table_sql.upper()
                or "student_id INTEGER NOT NULL" in table_sql
            )

            if "'LOST'" not in table_sql.upper() or student_id_not_null:
                connection.execute("PRAGMA foreign_keys = OFF")

                connection.execute("BEGIN")

                try:
                    connection.execute("""
                        CREATE TABLE transactions_new (
                            id INTEGER PRIMARY KEY AUTOINCREMENT,
                            book_id INTEGER NOT NULL,
                            student_id INTEGER,
                            loaner_id INTEGER REFERENCES users(id),
                            issue_date TEXT NOT NULL,
                            due_date TEXT,
                            return_date TEXT,
                            status TEXT NOT NULL DEFAULT 'ISSUED'
                                CHECK (
                                    status IN (
                                        'ISSUED', 'RETURNED', 'LOST'
                                    )
                                ),
                            fine_amount REAL NOT NULL DEFAULT 0
                                CHECK (fine_amount >= 0),
                            fine_paid INTEGER NOT NULL DEFAULT 0
                                CHECK (fine_paid IN (0, 1)),
                            fine_paid_date TEXT,
                            FOREIGN KEY (book_id) REFERENCES books(id),
                            FOREIGN KEY (student_id) REFERENCES students(id)
                        )
                    """)

                    connection.execute("""
                        INSERT INTO transactions_new (
                            id,
                            book_id,
                            student_id,
                            loaner_id,
                            issue_date,
                            due_date,
                            return_date,
                            status,
                            fine_amount,
                            fine_paid,
                            fine_paid_date
                        )
                        SELECT
                            id,
                            book_id,
                            student_id,
                            loaner_id,
                            issue_date,
                            due_date,
                            return_date,
                            status,
                            COALESCE(fine_amount, 0),
                            COALESCE(fine_paid, 0),
                            fine_paid_date
                        FROM transactions
                    """)

                    connection.execute("DROP TABLE transactions")

                    connection.execute("""
                        ALTER TABLE transactions_new
                        RENAME TO transactions
                    """)

                    connection.commit()

                except Exception:
                    connection.rollback()
                    raise

                finally:
                    connection.execute("PRAGMA foreign_keys = ON")

        # ---- Authentication & interaction tables ----
        connection.executescript("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL
                    CHECK (role IN ('admin', 'student', 'teacher')),
                name TEXT NOT NULL,
                student_id INTEGER REFERENCES students(id),
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS suggestions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                teacher_id INTEGER NOT NULL REFERENCES users(id),
                student_id INTEGER NOT NULL REFERENCES users(id),
                book_title TEXT NOT NULL,
                book_author TEXT,
                note TEXT,
                status TEXT NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED')),
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                responded_at TEXT
            );

            CREATE TABLE IF NOT EXISTS feedback (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                student_id INTEGER NOT NULL REFERENCES users(id),
                message TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
        """)

        # No default credentials are ever seeded or hardcoded. The first
        # librarian must be created on purpose via `flask create-librarian`.

        connection.commit()

    except Exception:
        connection.rollback()
        raise

    finally:
        connection.close()


if __name__ == "__main__":
    initialize_database()
    print("Database initialized successfully!")
    print(f"Database location: {DB_PATH}")
