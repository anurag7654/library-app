
import base64
import json
import os
import sqlite3
import urllib.error
import urllib.request
from pathlib import Path

from werkzeug.security import generate_password_hash

BASE_DIR = Path(__file__).resolve().parent
DB_DIR = BASE_DIR / "instance"


def _default_db_path():
    custom = os.environ.get("DB_PATH")
    if custom:
        return Path(custom)
    if os.environ.get("VERCEL"):
        return Path("/tmp/library.db")
    return DB_DIR / "library.db"


DB_PATH = _default_db_path()


# ---------------------------------------------------------------------------
# Turso (libSQL) HTTP v2 pipeline client (zero external dependencies)
# Used automatically when TURSO_DATABASE_URL is set (e.g. on Vercel).
# ---------------------------------------------------------------------------

def _turso_pipeline_url(raw_url):
    url = raw_url.strip()
    if url.startswith("libsql://"):
        url = "https://" + url[len("libsql://"):]
    return url.rstrip("/") + "/v2/pipeline"


def _encode_arg(value):
    if value is None:
        return {"type": "null"}
    if isinstance(value, bool):
        return {"type": "integer", "value": "1" if value else "0"}
    if isinstance(value, int):
        return {"type": "integer", "value": str(value)}
    if isinstance(value, float):
        return {"type": "float", "value": value}
    if isinstance(value, (bytes, bytearray)):
        return {
            "type": "blob",
            "base64": base64.b64encode(bytes(value)).decode("ascii"),
        }
    return {"type": "text", "value": str(value)}


def _decode_cell(cell):
    cell_type = cell.get("type")
    if cell_type == "null":
        return None
    if cell_type == "integer":
        return int(cell["value"])
    if cell_type == "float":
        return float(cell["value"])
    if cell_type == "blob":
        return base64.b64decode(cell["base64"])
    return cell.get("value")


def _split_sql_statements(script):
    """Split a SQL script on semicolons outside quotes and comments."""
    statements = []
    current = []
    length = len(script)
    i = 0
    in_single = False
    in_double = False
    in_line_comment = False
    in_block_comment = False

    while i < length:
        ch = script[i]
        nxt = script[i + 1] if i + 1 < length else ""

        if in_line_comment:
            current.append(ch)
            if ch == "\n":
                in_line_comment = False
            i += 1
            continue

        if in_block_comment:
            current.append(ch)
            if ch == "*" and nxt == "/":
                current.append(nxt)
                in_block_comment = False
                i += 2
                continue
            i += 1
            continue

        if in_single:
            current.append(ch)
            if ch == "'" and nxt == "'":
                current.append(nxt)
                i += 2
                continue
            if ch == "'":
                in_single = False
            i += 1
            continue

        if in_double:
            current.append(ch)
            if ch == '"' and nxt == '"':
                current.append(nxt)
                i += 2
                continue
            if ch == '"':
                in_double = False
            i += 1
            continue

        if ch == "-" and nxt == "-":
            current.append(ch)
            current.append(nxt)
            in_line_comment = True
            i += 2
            continue

        if ch == "/" and nxt == "*":
            current.append(ch)
            current.append(nxt)
            in_block_comment = True
            i += 2
            continue

        if ch == "'":
            in_single = True
            current.append(ch)
            i += 1
            continue

        if ch == '"':
            in_double = True
            current.append(ch)
            i += 1
            continue

        if ch == ";":
            stmt = "".join(current).strip()
            if stmt:
                statements.append(stmt)
            current = []
            i += 1
            continue

        current.append(ch)
        i += 1

    trailing = "".join(current).strip()
    if trailing:
        statements.append(trailing)

    return statements


class _TursoRow:
    """sqlite3.Row-compatible row supporting dict(row), row['col'], row[0]."""

    def __init__(self, columns, values):
        self._columns = columns
        self._values = values
        self._index = {col: idx for idx, col in enumerate(columns)}

    def keys(self):
        return list(self._columns)

    def __getitem__(self, key):
        if isinstance(key, str):
            return self._values[self._index[key]]
        return self._values[key]

    def __iter__(self):
        return iter(self._values)

    def __len__(self):
        return len(self._values)

    def __contains__(self, key):
        return key in self._values

    def __repr__(self):
        return f"_TursoRow({dict(zip(self._columns, self._values))!r})"


class _TursoCursor:
    def __init__(self, columns, rows, rowcount=0, lastrowid=None):
        self._rows = [_TursoRow(columns, r) for r in rows]
        self._pos = 0
        self.rowcount = rowcount
        self.lastrowid = lastrowid

    def fetchone(self):
        if self._pos >= len(self._rows):
            return None
        row = self._rows[self._pos]
        self._pos += 1
        return row

    def fetchall(self):
        remaining = self._rows[self._pos:]
        self._pos = len(self._rows)
        return remaining

    def __iter__(self):
        return iter(self.fetchall())


def _raise_turso_error(message):
    upper = (message or "").upper()
    if any(
        token in upper
        for token in (
            "UNIQUE CONSTRAINT",
            "CHECK CONSTRAINT",
            "FOREIGN KEY CONSTRAINT",
            "NOT NULL CONSTRAINT",
            "CONSTRAINT FAILED",
        )
    ):
        raise sqlite3.IntegrityError(message)
    raise sqlite3.OperationalError(message)


class TursoConnection:
    """Minimal sqlite3.Connection-compatible wrapper over Turso /v2/pipeline."""

    def __init__(self, database_url, auth_token=None, timeout=15):
        self._endpoint = _turso_pipeline_url(database_url)
        self._auth_token = (auth_token or "").strip()
        self._timeout = timeout
        self._baton = None
        self._fk_initialized = False
        self._closed = False

    def _post(self, requests):
        payload = {"requests": requests}
        if self._baton is not None:
            payload["baton"] = self._baton

        headers = {"Content-Type": "application/json"}
        if self._auth_token:
            headers["Authorization"] = f"Bearer {self._auth_token}"

        req = urllib.request.Request(
            self._endpoint,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )

        try:
            with urllib.request.urlopen(req, timeout=self._timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            raise sqlite3.OperationalError(
                f"Turso HTTP {exc.code}: {body[:300]}"
            ) from exc
        except Exception as exc:
            raise sqlite3.OperationalError(
                f"Turso connection error: {exc}"
            ) from exc

        if "baton" in data:
            self._baton = data["baton"]

        results = data.get("results", [])
        return results

    def _ensure_fk_request(self, requests):
        if not self._fk_initialized:
            self._fk_initialized = True
            return [
                {
                    "type": "execute",
                    "stmt": {"sql": "PRAGMA foreign_keys = ON"},
                }
            ] + requests
        return requests

    def execute(self, sql, params=()):
        if self._closed:
            raise sqlite3.ProgrammingError("Cannot operate on a closed database.")

        stmt = {"sql": sql}
        if params:
            stmt["args"] = [_encode_arg(v) for v in params]

        requests = self._ensure_fk_request(
            [{"type": "execute", "stmt": stmt}]
        )
        results = self._post(requests)
        item = results[-1]

        if item.get("type") == "error":
            message = (item.get("error") or {}).get("message", "Unknown DB error")
            _raise_turso_error(message)

        exec_result = (item.get("response") or {}).get("result") or {}
        columns = [col["name"] for col in exec_result.get("cols", [])]
        rows = [
            [_decode_cell(cell) for cell in row]
            for row in exec_result.get("rows", [])
        ]
        rowcount = exec_result.get("affected_row_count", 0)
        lastrowid_raw = exec_result.get("last_insert_rowid")
        lastrowid = int(lastrowid_raw) if lastrowid_raw is not None else None
        return _TursoCursor(columns, rows, rowcount=rowcount, lastrowid=lastrowid)

    def executescript(self, script):
        if self._closed:
            raise sqlite3.ProgrammingError("Cannot operate on a closed database.")

        statements = _split_sql_statements(script)
        if not statements:
            return _TursoCursor([], [])

        requests = self._ensure_fk_request(
            [
                {"type": "execute", "stmt": {"sql": stmt}}
                for stmt in statements
            ]
        )
        results = self._post(requests)
        for item in results:
            if item.get("type") == "error":
                message = (item.get("error") or {}).get("message", "Unknown DB error")
                _raise_turso_error(message)
        return _TursoCursor([], [])

    def commit(self):
        if self._closed or self._baton is None:
            return
        try:
            self.execute("COMMIT")
        except sqlite3.OperationalError as exc:
            if "no transaction" not in str(exc).lower():
                raise

    def rollback(self):
        if self._closed or self._baton is None:
            return
        try:
            self.execute("ROLLBACK")
        except sqlite3.OperationalError as exc:
            if "no transaction" not in str(exc).lower():
                raise

    def close(self):
        if self._closed:
            return
        if self._baton is not None:
            try:
                self._post([{"type": "close"}])
            except Exception:
                pass
        self._baton = None
        self._closed = True

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        if exc_type is None:
            self.commit()
        else:
            self.rollback()
        self.close()
        return False


def get_connection():
    turso_url = os.environ.get("TURSO_DATABASE_URL", "").strip()
    if turso_url:
        turso_token = os.environ.get("TURSO_AUTH_TOKEN", "").strip()
        return TursoConnection(turso_url, turso_token)

    DB_PATH.parent.mkdir(parents=True, exist_ok=True)

    connection = sqlite3.connect(DB_PATH, timeout=15)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA journal_mode = WAL")
    connection.execute("PRAGMA synchronous = NORMAL")

    return connection


def db_cache_namespace():
    """Return a short namespace isolating caches per database target (safe for tests)."""
    turso_url = os.environ.get("TURSO_DATABASE_URL", "").strip()
    if turso_url:
        return "turso"
    import hashlib
    return hashlib.sha1(str(DB_PATH).encode("utf-8")).hexdigest()[:8]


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

            CREATE TABLE IF NOT EXISTS otp_challenges (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                token_hash TEXT NOT NULL UNIQUE,
                purpose TEXT NOT NULL CHECK (purpose IN ('register', 'login')),
                user_id INTEGER REFERENCES users(id),
                pending_username TEXT,
                pending_name TEXT,
                pending_email TEXT,
                pending_password_hash TEXT,
                pending_role TEXT CHECK (
                    pending_role IN ('student', 'teacher') OR pending_role IS NULL
                ),
                otp_hash TEXT NOT NULL,
                expires_at INTEGER NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                max_attempts INTEGER NOT NULL DEFAULT 5,
                resend_after INTEGER NOT NULL,
                used INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            );
        """)

        # Safely migrate existing users table for email & OTP 2FA support.
        user_columns = {
            row["name"]
            for row in connection.execute("PRAGMA table_info(users)").fetchall()
        }
        if "email" not in user_columns:
            connection.execute("ALTER TABLE users ADD COLUMN email TEXT")
        if "email_verified" not in user_columns:
            connection.execute(
                "ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0"
            )
        if "otp_enabled" not in user_columns:
            connection.execute(
                "ALTER TABLE users ADD COLUMN otp_enabled INTEGER NOT NULL DEFAULT 0"
            )

        connection.execute("""
            CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique
            ON users(email)
            WHERE email IS NOT NULL AND email != ''
        """)

        # Performance indexes for JOINs, lookups, and dashboard aggregates
        connection.executescript("""
            CREATE INDEX IF NOT EXISTS idx_transactions_book_id
                ON transactions(book_id);
            CREATE INDEX IF NOT EXISTS idx_transactions_loaner_status
                ON transactions(loaner_id, status);
            CREATE INDEX IF NOT EXISTS idx_transactions_student_id
                ON transactions(student_id);
            CREATE INDEX IF NOT EXISTS idx_transactions_status
                ON transactions(status);
            CREATE INDEX IF NOT EXISTS idx_suggestions_student_status
                ON suggestions(student_id, status);
            CREATE INDEX IF NOT EXISTS idx_suggestions_teacher_id
                ON suggestions(teacher_id);
            CREATE INDEX IF NOT EXISTS idx_feedback_student_id
                ON feedback(student_id);
        """)

        # No default credentials are ever seeded or hardcoded. The first
        # librarian must be created on purpose via `flask create-librarian`,
        # or (for serverless hosts without a shell, e.g. Vercel) by setting
        # INITIAL_ADMIN_USERNAME and INITIAL_ADMIN_PASSWORD in the environment.
        admin_username = os.environ.get("INITIAL_ADMIN_USERNAME", "").strip()
        admin_password = os.environ.get("INITIAL_ADMIN_PASSWORD", "")
        if admin_username and len(admin_password) >= 8:
            existing_admin = connection.execute(
                "SELECT 1 FROM users WHERE role = 'admin' LIMIT 1"
            ).fetchone()
            if existing_admin is None:
                admin_name = (
                    os.environ.get("INITIAL_ADMIN_NAME", "").strip()
                    or "Librarian"
                )
                password_hash = generate_password_hash(
                    admin_password, method="pbkdf2:sha256"
                )
                connection.execute(
                    """
                    INSERT INTO users (username, password_hash, role, name, student_id)
                    VALUES (?, ?, 'admin', ?, NULL)
                    """,
                    (admin_username, password_hash, admin_name),
                )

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
