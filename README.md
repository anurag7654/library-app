# FOLIO — Library Management System

> **FOLIO** is a browser-based library management application for a small
> college library. It lets a librarian maintain book records, register
> students, issue available books, process returns, track fines, and review
> borrowing history. It also provides role-based workspaces for **students**
> and **teachers** (self-service borrowing, book suggestions, feedback).
>
> This document is the authoritative project reference. It describes the
> application as it exists today, the architecture, the data model, every
> feature, and — importantly — **what was added beyond the original MVP
> blueprint**. A companion "scope comparison" section at the end explains
> each addition explicitly.

---

## Table of contents

1. [Overview](#1-overview)
2. [Technology stack](#2-technology-stack)
3. [Getting started](#3-getting-started)
4. [Architecture](#4-architecture)
5. [Project structure](#5-project-structure)
6. [Data model](#6-data-model)
7. [Roles and permissions](#7-roles-and-permissions)
8. [Features by role](#8-features-by-role)
9. [Core business rules](#9-core-business-rules)
10. [Authentication and security](#10-authentication-and-security)
11. [Fine and lost-book policy](#11-fine-and-lost-book-policy)
12. [AI recommendations](#12-ai-recommendations)
13. [Testing](#13-testing)
14. [Developer tooling](#14-developer-tooling)
15. [What we added beyond the blueprint](#15-what-we-added-beyond-the-blueprint)
16. [Known gaps and notes](#16-known-gaps-and-notes)

---

## 1. Overview

The system is designed to replace a paper-based register with a simple,
reliable digital workflow. The core domain is **circulation**: books, students
(and, later, teachers), and the transactions that connect them.

The current build exceeds the original MVP scope. It adds:

- full **authentication with roles** (admin / teacher / student),
- a **login and session system** with CSRF protection, throttling, and an
  open-redirect guard,
- role-based dashboards, including a **self-service borrowing** flow for
  students and teachers,
- **late-fine and lost-book** tracking with payment status,
- **CSV data exports** for every dataset,
- an **AI recommendation engine** for trending / new-release / personalised
  book suggestions,
- a richer data model (users, suggestions, feedback, fine fields).

Each of these is described in detail in
[§15 – What we added beyond the blueprint](#15-what-we-added-beyond-the-blueprint).

---

## 2. Technology stack

| Layer | Technology | Notes |
|---|---|---|
| Server framework | **Flask** (Python) | The only required external Python dependency. |
| Database | **SQLite** via Python's built-in `sqlite3` | No ORM; parameterized SQL throughout. |
| Templates | **Jinja2** (bundled with Flask) | Server-rendered HTML, no heavy JS on app pages. |
| Frontend | HTML5 + CSS3 | Responsive CSS in `static/css/style.css`. |
| Password hashing | **werkzeug** `generate_password_hash` / `check_password_hash` | PBKDF2-SHA256. |
| Testing | **pytest** | `tests/test_auth.py`. |
| Dev/verification | **Playwright** | Dev-only browser checks in `tools/` (not in production requirements). |

There is currently **no `requirements.txt`**; dependencies are installed in
the project virtualenv (`.venv/`). See [§16 – Known gaps](#16-known-gaps-and-notes).

---

## 3. Getting started

### 3.1 Environment

```bash
# Create and activate the virtualenv (once)
python3 -m venv .venv
source .venv/bin/activate

# Install dependencies (Flask is the core dependency)
pip install flask pytest
# Optional dev-only: pip install playwright && playwright install chromium
```

### 3.2 Initialise and run

```bash
# Create the database and tables (safe to run repeatedly)
python database.py

# Start the dev server
python app.py           # or: flask run
# Server listens on http://localhost:5000 by default
```

### 3.3 Create the first librarian

No credentials are ever seeded or hardcoded. Create the first admin
(librarian) account on purpose, via an interactive prompt:

```bash
flask create-librarian
```

This command prompts for a username and password (hidden input) and refuses
passwords shorter than 8 characters. Never pass credentials as flags.

### 3.4 First login

1. Open `http://localhost:5000/login`.
2. Sign in with the librarian account you just created.
3. Use the **Users** page (admin) to create student/teacher accounts and link
   students to their student records.

---

## 4. Architecture

The application follows a classic Flask request flow:

```
Browser form → Flask route → validation / business logic → SQLite
query/update → response or redirect → updated HTML page
```

### 4.1 Request handling

- **Routes** live in `app.py` — thin controllers that parse input, delegate
  to domain modules, then render a template or redirect.
- **Domain/business logic** lives in dedicated modules:
  `books.py`, `students.py`, `transactions.py`, `interactions.py`, `auth.py`,
  `ai.py`.
- **Data access** is centralized in `database.py` (`get_connection()`),
  which enforces foreign keys on every connection.
- **Transactions** that must behave as one logical unit (issue/return/lost)
  use SQLite `BEGIN IMMEDIATE` … `COMMIT`/`ROLLBACK`.

### 4.2 Dependency rule

Consistent with the blueprint: Flask is the primary external dependency.
Data access uses the built-in `sqlite3` module; no ORM is introduced. All
queries are parameterized (`?` placeholders) — never string-concatenated.

---

## 5. Project structure

```
LibraryManagementSystem/
├── app.py                  # Flask application, all routes + CLI
├── database.py             # Connection factory, schema, migrations
├── books.py                # Book CRUD + search
├── students.py             # Student registration, search, safe deletion
├── transactions.py         # Issue / return / lost / fine logic + constants
├── auth.py                 # Roles, sessions, hashing, CSRF, throttle, safe_next
├── interactions.py         # Teacher→student suggestions, student feedback
├── ai.py                   # Recommendation engine (scoring, trending, new)
├── ai_data.py              # Live external data (Gemini/Groq/Open Library) + cache
├── exports.py              # CSV exporters for every dataset
├── instance/
│   ├── library.db                                  # SQLite database
│   ├── ai_cache.json                               # Cached external book data
│   ├── library_backup_before_lost_fine.db          # manual backup
│   └── library_backup_step2.db                     # manual backup
├── templates/
│   ├── base.html               # Sidebar + topbar + flash-message shell
│   ├── index.html              # Admin dashboard (stats, CSV, actions)
│   ├── books.html              # Book list + add form + search (inline)
│   ├── students.html           # Student list + register form + search
│   ├── issue_book.html         # Admin issue form
│   ├── transactions.html       # Transaction history + return/lost/fine actions
│   ├── users.html              # Admin user management
│   ├── login.html              # Login form (with CSRF)
│   ├── my_books.html           # Student/teacher self-service borrowing
│   ├── suggest_book.html       # Teacher "suggest a book" form
│   ├── suggestions.html        # Shared suggestions list (role-aware)
│   ├── feedback.html           # Student feedback page
│   ├── student_dashboard.html  # Student home
│   ├── teacher_dashboard.html  # Teacher home
│   └── _ai_recommendations.html # Shared AI panel partial
├── static/
│   ├── css/style.css           # App-wide styles
│   └── (login assets)          # See note below
├── tests/
│   └── test_auth.py            # pytest suite (auth + security)
├── tools/
│   ├── probe.py                # Generic dev probe
│   ├── check_login.py          # Login-page check
│   ├── verify_m4.py            # Mathematical verification helper
│   └── (other dev-only checks)
├── docs/
│   └── LOGIN_EXPLAINED.md      # (login walkthrough — see note below)
└── README.md                   # this document
```

> **Note on `static/` login assets and `docs/LOGIN_EXPLAINED.md`:** These
> relate to the *presentation* layer of the login page. The 3D visual
> treatment of the login screen is intentionally **out of scope for this
> document**, which focuses on the application's functional architecture.
> Functionally, `/login` is a normal HTML login form with username, password,
> a CSRF token, and a submit button; it posts to the `/login` route and
> behaves identically whether JavaScript is enabled or disabled.

---

## 6. Data model

All tables are created/upgraded by `database.py` (`initialize_database()`)
using `CREATE TABLE IF NOT EXISTS` and idempotent migrations. Foreign-key
enforcement is enabled per connection (`PRAGMA foreign_keys = ON`).

### 6.1 `books`

| Column | Type | Constraints |
|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `title` | TEXT | NOT NULL |
| `author` | TEXT | NOT NULL |
| `isbn` | TEXT | UNIQUE (nullable, optional) |
| `total_copies` | INTEGER | NOT NULL, CHECK (`total_copies >= 0`) |
| `available_copies` | INTEGER | NOT NULL, CHECK (`0 <= available_copies <= total_copies`) |

### 6.2 `students`

| Column | Type | Constraints |
|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `student_code` | TEXT | NOT NULL, UNIQUE |
| `name` | TEXT | NOT NULL |
| `course` | TEXT | nullable |

### 6.3 `transactions`

| Column | Type | Constraints |
|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `book_id` | INTEGER | NOT NULL, FK → `books(id)` |
| `student_id` | INTEGER | FK → `students(id)` (nullable; null for teacher borrowers) |
| `loaner_id` | INTEGER | FK → `users(id)` (nullable; owning account) |
| `issue_date` | TEXT | NOT NULL (ISO date) |
| `due_date` | TEXT | nullable |
| `return_date` | TEXT | nullable |
| `status` | TEXT | NOT NULL default `'ISSUED'`, CHECK in (`ISSUED`, `RETURNED`, `LOST`) |
| `fine_amount` | REAL | NOT NULL default `0`, CHECK (`>= 0`) |
| `fine_paid` | INTEGER | NOT NULL default `0`, CHECK in (`0`, `1`) |
| `fine_paid_date` | TEXT | nullable |

### 6.4 `users` (authentication)

| Column | Type | Constraints |
|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `username` | TEXT | NOT NULL, UNIQUE |
| `password_hash` | TEXT | NOT NULL (werkzeug PBKDF2-SHA256) |
| `role` | TEXT | NOT NULL, CHECK in (`admin`, `student`, `teacher`) |
| `name` | TEXT | NOT NULL |
| `student_id` | INTEGER | FK → `students(id)` (nullable; links student accounts) |
| `created_at` | TEXT | NOT NULL default `datetime('now')` |

### 6.5 `suggestions` (teacher → student)

| Column | Type | Constraints |
|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `teacher_id` | INTEGER | NOT NULL, FK → `users(id)` |
| `student_id` | INTEGER | NOT NULL, FK → `users(id)` |
| `book_title` | TEXT | NOT NULL |
| `book_author` | TEXT | nullable |
| `note` | TEXT | nullable |
| `status` | TEXT | NOT NULL default `'PENDING'`, CHECK in (`PENDING`, `ACCEPTED`, `REJECTED`) |
| `created_at` | TEXT | NOT NULL default `datetime('now')` |
| `responded_at` | TEXT | nullable |

### 6.6 `feedback` (student)

| Column | Type | Constraints |
|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT |
| `student_id` | INTEGER | NOT NULL, FK → `users(id)` |
| `message` | TEXT | NOT NULL |
| `created_at` | TEXT | NOT NULL default `datetime('now')` |

### 6.7 Data-integrity notes

- All user-supplied values are used via **parameterized** queries.
- Foreign keys are enabled on every connection.
- Issue/return/lost operations run inside explicit DB transactions.
- Deletion of a student with transaction history is blocked (safe policy).
- `available_copies` can never go negative or exceed `total_copies` (CHECK
  constraints + app-level checks).

---

## 7. Roles and permissions

The system defines three roles, enforced by the `login_required` and
`role_required` decorators in `auth.py`.

| Role | Navigation / main capabilities |
|---|---|
| **admin** (librarian) | Dashboard, Books, Students, Transactions, Issue a Book, Users, CSV exports. |
| **teacher** | My Books (self-service borrowing), Suggest a Book, Suggestions, Browse Books, AI recommendations. |
| **student** | My Books (self-service borrowing), Suggestions, Feedback, AI recommendations. |

Role checks are centralized in the `role_required` decorator, which also
handles "logged out" and "account deleted" cases. Unauthorized access
redirects to the home page with a flash message.

---

## 8. Features by role

### 8.1 Admin (librarian)

- **Dashboard** (`GET /`): summary counts — book titles, total copies,
  available copies, registered students, active issues — plus a CSV export
  panel, quick actions, and the AI panel.
- **Manage books** (`GET/POST /books`): add a book (title, author, ISBN,
  total copies); search by title/author/ISBN; view availability status. ISBN
  uniqueness is enforced.
- **Manage students** (`GET/POST /students`): register a student (student
  code unique, name, course); search; delete with a safety check that blocks
  deletion when transaction history exists.
- **Issue a book** (`GET/POST /issue`): pick any *available* book and a
  registered student, optionally set a due date. Availability is checked in
  the same DB transaction as the insert.
- **Transactions** (`GET /transactions`): full history with status pills.
  Per-transaction actions:
  - **Return** (`POST /return/<id>`) — only when status is `ISSUED`.
  - **Mark lost** (`POST /transactions/<id>/lost`) — applies the fixed fine.
  - **Mark fine paid** (`POST /transactions/<id>/pay-fine`).
- **Users** (`GET/POST /users`): create accounts for admin/teacher/student;
  link student accounts to their student record; list all accounts.

### 8.2 Teacher

- **Dashboard**: welcome panel + "Suggest a book to a student" form + list of
  sent suggestions with status, plus the AI panel.
- **Suggest a book** (`GET/POST /suggest`): pick a student, book title
  (required), optional author and note. Suggestion starts as `pending`.
- **Suggestions** (`GET /suggestions`): every suggestion the teacher sent,
  with student responses.
- **My Books** (`GET/POST /my-books`): **self-service borrowing** — borrow an
  available book as the logged-in account (the transaction gets
  `loaner_id = <teacher id>`, `student_id = NULL`). Teachers can return, mark
  lost, and pay fines on their own transactions only.

### 8.3 Student

- **Dashboard**: pending suggestions from teachers (with Accept/Reject) and a
  feedback form, plus the AI panel.
- **Suggestions** (`GET /suggestions`): accept or reject pending suggestions.
- **Feedback** (`GET/POST /feedback`): submit a message; view past submissions.
- **My Books** (`GET/POST /my-books`): self-service borrowing exactly like
  teachers, but the transaction is also linked to the student's `students`
  record via `student_id`. Students can return, mark lost, and pay fines on
  their own transactions only.

### 8.4 Cross-role

- **AI recommendations** (dashboard panel): Trending / New releases / For you
  tabs driven by `ai.py`. See [§12](#12-ai-recommendations).
- **CSV exports** (admin only): downloadable CSV for books, students,
  transactions, users, suggestions, and feedback.

---

## 9. Core business rules

These mirror and extend the blueprint rules.

1. **Book creation:** title and author are required; `total_copies >= 1`.
2. **Copy invariants:** `total_copies` and `available_copies` are never
   negative; `available_copies <= total_copies` always.
3. **Student code uniqueness:** enforced by a UNIQUE constraint.
4. **Issue rules:**
   - student must exist and the book must have at least one available copy;
   - a due date cannot be in the past;
   - the insert and the decrement of `available_copies` happen in one
     transaction.
5. **Return rules:**
   - only a transaction with status `ISSUED` and a null `return_date` can be
     returned;
   - on return: status → `RETURNED`, `return_date` set, `available_copies`
     incremented exactly once;
   - a *late fine* is computed from the due date (₹5/day) and recorded;
   - a second return attempt is rejected without changing stock.
6. **Lost-book rules:**
   - only an `ISSUED` book can be marked lost;
   - status → `LOST`, a fixed ₹1,000 fine is recorded, and `total_copies` is
     decremented by one (the lost copy is not returned to available stock).
7. **Fine payment:** only for a `RETURNED`/`LOST` transaction with a
   `fine_amount > 0` that is not already paid; sets `fine_paid = 1` and the
   payment date.
8. **Safe deletion:** a student with transaction history cannot be deleted.
9. **Parameterized SQL:** every query uses placeholders.
10. **Friendly errors:** the UI shows understandable messages; raw stack
    traces never reach ordinary users.

---

## 10. Authentication and security

Implemented in `auth.py` and the `/login` route.

- **Password hashing:** werkzeug `generate_password_hash` (PBKDF2-SHA256).
- **Sessions:** Flask `session`; on successful login the session is cleared
  and rebuilt (anti-session-fixation), and the CSRF token is regenerated.
- **CSRF protection:** every POST to `/login` (and the login form) must carry
  a session-bound CSRF token; validated with constant-time
  `secrets.compare_digest`. It also works for JSON/fetch submissions.
- **Login throttling:** after 5 failed attempts, the username is locked for
  60 seconds (in-memory tracker). The UI shows a countdown on the 429 path.
- **Open-redirect guard:** the `next` parameter is accepted only as a
  single-leading-slash relative path (`safe_next()`), blocking `//evil.com`
  and backslash forgery.
- **Role enforcement:** `login_required` / `role_required` decorators guard
  every protected route (ownership checks for self-service actions).
- **Secret key:** read from the `SECRET_KEY` environment variable; a loudly
  warned dev fallback is used only when unset.
- **No seed credentials:** the first librarian is created via the
  `flask create-librarian` CLI.

---

## 11. Fine and lost-book policy

Constants live at the top of `transactions.py`:

| Constant | Value | Meaning |
|---|---|---|
| `LATE_FINE_PER_DAY` | 5 | ₹5 per day overdue on an `ISSUED` transaction. |
| `LOST_BOOK_FINE` | 1000 | Fixed fine applied when a book is marked lost. |

- **Estimated fine** (shown while issued): `days overdue × ₹5`, recomputed
  whenever transactions are listed.
- **Recorded fine** (on return/lost): stored in `fine_amount`; a
  `fine_paid` flag tracks whether it has been settled.

---

## 12. AI recommendations

`ai.py` provides a lightweight content/popularity recommender, surfaced as
the "FOLIO AI" dashboard panel.

- **Trending** and **New releases** lists fetch **real external data** via
  `ai_data.py`, with provider priority:
  1. **Gemini** (if `GEMINI_API_KEY` is set, e.g. in `.env`);
  2. **Groq** (if `GROQ_API_KEY` is set);
  3. **Open Library public API** (free, no key) as the default fallback.
- Results are cached in `instance/ai_cache.json` with a TTL, so external
  services are not hammered on every dashboard load.
- If no external data can be fetched (e.g. offline), each list falls back to
  the **local collection** (most-issued, or most-recently-added).
- **Personalised "For you"** recommendations build a reader profile from the
  books the user borrowed and the suggestions they accepted, then score the
  remaining collection by author overlap (strong) and title-keyword overlap
  (weaker), with a small popularity nudge. Books the user already has/borrowed
  are excluded; with an empty profile it falls back to trending.
- `.env` is read by a small dependency-free loader in `ai_data.py`
  (no third-party package required).

---

## 13. Testing

### 13.1 pytest (`tests/test_auth.py`)

The suite exercises the authentication and security layer against an
**isolated temporary SQLite database** (never the real one). It creates its
own account at import time, so there are no seeded credentials. Coverage:

- valid login redirects and sets the session;
- JSON login returns `{ok, redirect}`;
- invalid credentials show a generic error (HTML) / 401 (JSON);
- missing and forged CSRF tokens are rejected (400);
- protected routes redirect to login with `next` preserved;
- open redirects (`//evil.com`) are blocked;
- `safe_next` is honoured for valid relative paths;
- lockout after 5 failures (429);
- logout clears the session.

Run with:

```bash
pytest -q
```

### 13.2 Playwright (dev-only)

Browser-level regression checks for the login flow live in `tools/`
(e.g. `check_login.py`, `regress_login.py`, `diag_login.py`). These are
development aids that verify the login page renders, submits, and falls back
correctly. They are not part of the production requirements.

---

## 14. Developer tooling

The `tools/` directory contains standalone dev helpers (run from the
virtualenv, requiring `playwright` which is **not** in production
requirements):

| File | Purpose |
|---|---|
| `probe.py` | Generic page probe (console/page errors, DOM state). |
| `check_login.py` | Login-page sanity check. |
| `diag_login.py` | Detailed login diagnostics (DOM, console, errors). |
| `regress_login.py` | Regression assertions for the login flow. |
| `verify_m4.py` | Mathematical verification helper. |
| `measure_rects.py` | Layout measurement helper. |

These are internal verification utilities, not application features.

---

## 15. What we added beyond the blueprint

The original MVP blueprint explicitly scoped **out**: authentication
("Authentication is not included in the first MVP"), advanced features, and
cloud/AI enhancements. The delivered system deliberately includes several of
these. Each addition is listed below with its rationale and where it lives.

### 15.1 Authentication, roles, and user management

- **Blueprint:** auth excluded; §17 listed "Does the teacher expect
  login/authentication as a mandatory feature?" as open.
- **Delivered:** full login with hashed passwords, sessions, CSRF
  protection, throttling (5 failures → 60s lockout), an open-redirect guard,
  and three roles (`admin` / `teacher` / `student`). An admin **Users** page
  creates accounts and links students to their records.
- **Why:** login enables per-role workspaces and makes the system safe to
  demo to more than one type of user.
- **Where:** `auth.py`, `/login` and `/users` routes, `users` table,
  `tests/test_auth.py`.

### 15.2 Role-based dashboards and navigation

- **Blueprint:** a single librarian-facing dashboard.
- **Delivered:** distinct dashboards/flows for **admin**, **teacher**, and
  **student**, with role-aware sidebar navigation.
- **Where:** `base.html`, `index.html`, `student_dashboard.html`,
  `teacher_dashboard.html`.

### 15.3 Teacher → student book suggestions

- **Blueprint:** not present.
- **Delivered:** a teacher can recommend a book to a specific student; the
  student accepts or rejects; status is tracked (`PENDING`/`ACCEPTED`/
  `REJECTED`).
- **Where:** `interactions.py`, `/suggest`, `/suggestions`,
  `/suggestions/<id>/respond`, `suggestions` table.

### 15.4 Student feedback

- **Blueprint:** not present.
- **Delivered:** students submit free-text feedback and see their history.
- **Where:** `interactions.py`, `/feedback`, `feedback` table.

### 15.5 Self-service borrowing (students and teachers)

- **Blueprint:** only the librarian issues books.
- **Delivered:** students and teachers can borrow, return, mark lost, and pay
  fines on their **own** transactions via `My Books`. Each transaction
  records the owning account (`loaner_id`); ownership is checked before any
  action.
- **Where:** `transactions.py` (`issue_book_for_user`,
  `get_transaction_owned_by`), `/my-books` routes, `my_books.html`.

### 15.6 Late fines, lost books, and payment tracking

- **Blueprint:** issue/return only; no fines.
- **Delivered:** ₹5/day late fines (estimated while issued, recorded on
  return), a fixed ₹1,000 lost-book fine, a `LOST` transaction status, and a
  `fine_paid` tracking flag/date.
- **Where:** `transactions.py` (constants + logic), `transactions` table
  columns, transaction tables/actions.

### 15.7 CSV exports

- **Blueprint:** not present.
- **Delivered:** admin can download CSV for books, students, transactions,
  users, suggestions, and feedback.
- **Where:** `exports.py`, `/export/<dataset>.csv`.

### 15.8 AI recommendation engine (live data)

- **Blueprint:** "Advanced AI features … remain outside this scope."
- **Delivered:** a dashboard panel with **Trending / New releases / For you**
  tabs, backed by real external data (Gemini/Groq/Open Library) with caching
  and local fallback, plus a content/popularity recommender.
- **Where:** `ai.py`, `ai_data.py`, `_ai_recommendations.html`, `instance/ai_cache.json`.

### 15.9 Hardenings to the data layer

- **Blueprint:** no ORM, parameterized SQL, FK enforcement, safe deletion.
- **Delivered/kept:** foreign keys enabled per connection; `BEGIN IMMEDIATE`
  transactional issue/return/lost; defensive, idempotent migrations in
  `database.py` (adding `fine_*` and `loaner_id` columns, rebuilding the
  table to upgrade CHECK constraints without data loss); safe-deletion of
  students with history.
- **Where:** `database.py`, `transactions.py`.

### 15.10 Expanded automated tests

- **Blueprint:** "a small set of automated tests where practical."
- **Delivered:** `tests/test_auth.py` (11 cases) plus dev-only Playwright
  regression scripts for the login flow.
- **Where:** `tests/`, `tools/`.

### 15.11 Structure differences from the blueprint

| Blueprint proposal | Delivered |
|---|---|
| `book_form.html`, `student_form.html` | Add-forms are **inline** in `books.html` / `students.html`. |
| `templates` list (8) | 15 templates (adds `login`, `users`, `my_books`, `student_dashboard`, `teacher_dashboard`, `suggest_book`, `suggestions`, `feedback`, `_ai_recommendations`). |
| `static/style.css` | `static/css/style.css` (+ login assets). |
| `tests/test_library.py` | `tests/test_auth.py` (auth-focused). |
| `requirements.txt`, `README.md` | Were missing; `README.md` now added; `requirements.txt` still pending (see §16). |
| only `students`/`books`/`transactions` | adds `users`, `suggestions`, `feedback` tables and `loaner_id`/fine columns. |

---

## 16. Known gaps and notes

- **`requirements.txt` is missing.** Dependencies live in `.venv/`
  (Flask, pytest; Playwright for dev only). Before deploying or sharing, pin
  the dependencies in a `requirements.txt` (see setup §3.1).
- **`.env` is not committed.** `GEMINI_API_KEY` / `GROQ_API_KEY` are read
  from `.env` by `ai_data.py`; keep that file out of version control.
- **Login throttling is in-memory** (`auth.LOGIN_FAILURES`); it resets when
  Flask restarts. This is acceptable for an MVP but not for a multi-process
  production deployment (would want a shared store).
- **`SECRET_KEY` must be set** in the environment for any real deployment;
  the dev fallback is deliberately loud.
- **Manual backups** exist in `instance/` (`library_backup_*.db`) — they are
  demo artifacts, not backups automatically produced by the app.
- **`docs/LOGIN_EXPLAINED.md`** documents the login page's visual layer,
  which is intentionally not summarised here.
