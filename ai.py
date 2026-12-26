"""AI recommendation engine for the FOLIO library.

A lightweight content/popularity based recommender. It builds a reader's
"interest profile" from the books they have borrowed (transactions) and the
suggestions they accepted, then scores the remaining collection by:

  * author overlap (strong signal)
  * title keyword overlap (weaker signal)

Trending and new-release lists are global, collection-wide signals.
"""

import re

from database import get_connection
from ai_data import fetch_trending, fetch_new_releases

STOPWORDS = {
    "a", "an", "the", "and", "or", "of", "to", "in", "on", "for",
    "with", "at", "by", "from", "is", "are", "it", "its", "this",
    "that", "book", "books", "vol", "volumes", "edition", "ed",
}


def _tokens(text):
    """Normalise a string into a set of meaningful keyword tokens."""
    if not text:
        return set()
    words = re.findall(r"[a-zA-Z0-9]+", text.lower())
    return {w for w in words if w not in STOPWORDS and len(w) > 1}


def get_all_books_rich():
    """Fetch every book with issue counts and a numeric 'recency' proxy.

    Books use an auto-increment id, so a higher id = added more recently.
    We use that as the 'new release' signal.
    """
    connection = get_connection()

    try:
        rows = connection.execute("""
            SELECT
                books.id,
                books.title,
                books.author,
                books.isbn,
                books.total_copies,
                books.available_copies,
                COUNT(transactions.id) AS issue_count,
                MAX(transactions.issue_date) AS last_issued_on
            FROM books
            LEFT JOIN transactions ON transactions.book_id = books.id
            GROUP BY books.id
            ORDER BY books.id ASC
        """).fetchall()
        return [dict(row) for row in rows]

    finally:
        connection.close()


def get_trending_books(limit=2):
    """Real, globally-trending books from live data (Gemini/Groq/Open Library).

    Falls back to the local collection (most issued first) only when no
    external data could be fetched (e.g. offline).
    """
    real = fetch_trending(limit)
    if real:
        return real

    books = get_all_books_rich()
    books.sort(
        key=lambda b: (b["issue_count"], b["id"]),
        reverse=True,
    )
    return books[:limit]


def get_new_release_books(limit=2):
    """Real new releases (books published this year) from live data.

    Falls back to the local collection (most recently added) only when no
    external data could be fetched.
    """
    real = fetch_new_releases(limit)
    if real:
        return real

    books = get_all_books_rich()
    books.sort(key=lambda b: b["id"], reverse=True)
    return books[:limit]


def _get_interest_profile(user_id):
    """Build a reader profile from borrowed books + accepted suggestions.

    Returns a dict with ``authors`` (list) and ``keywords`` (counter dict).
    """
    connection = get_connection()

    try:
        # Books the user has borrowed (any status).
        borrowed = connection.execute("""
            SELECT books.title AS title, books.author AS author
            FROM transactions
            JOIN books ON books.id = transactions.book_id
            WHERE transactions.loaner_id = ?
        """, (user_id,)).fetchall()

        # Suggestions the (student) user accepted.
        accepted = connection.execute("""
            SELECT book_title, book_author
            FROM suggestions
            WHERE student_id = ? AND status = 'ACCEPTED'
        """, (user_id,)).fetchall()

    finally:
        connection.close()

    authors = []
    keyword_weight = {}

    def _add_title_and_author(title, author):
        if author:
            authors.append(author.strip().lower())
        for token in _tokens(title):
            keyword_weight[token] = keyword_weight.get(token, 0) + 1

    for row in borrowed:
        _add_title_and_author(row["title"], row["author"])

    for row in accepted:
        _add_title_and_author(row["book_title"], row["book_author"])

    return {"authors": authors, "keywords": keyword_weight}


def get_recommended_books(user_id, limit=2):
    """Recommend books for a user based on their issue/interest history.

    Books the user has already borrowed (or currently has) are excluded.
    Falls back to trending when the profile is empty.
    """
    books = [b for b in get_all_books_rich() if b["available_copies"] > 0]

    connection = get_connection()
    try:
        borrowed_ids = {
            row["book_id"]
            for row in connection.execute("""
                SELECT book_id FROM transactions WHERE loaner_id = ?
            """, (user_id,)).fetchall()
        }
    finally:
        connection.close()

    candidates = [b for b in books if b["id"] not in borrowed_ids]

    if not candidates:
        return []

    profile = _get_interest_profile(user_id)

    # No profile -> nothing to recommend on, fall back to trending.
    if not profile["authors"] and not profile["keywords"]:
        return get_trending_books(limit)

    author_set = set(profile["authors"])
    keyword_weight = profile["keywords"]

    def _score(book):
        score = 0.0
        # Strong signal: author matches an author the reader enjoyed.
        if book["author"] and book["author"].strip().lower() in author_set:
            score += 3.0
        # Weaker signal: shared title keyword, weighted by how often it appears.
        for token in _tokens(book["title"]):
            if token in keyword_weight:
                score += 0.5 * keyword_weight[token]
        # Small popularity nudge so ties resolve sensibly.
        score += min(book["issue_count"], 3) * 0.1
        return score

    candidates.sort(key=_score, reverse=True)
    scored = [b for b in candidates if _score(b) > 0]

    if not scored:
        return get_trending_books(limit)

    return scored[:limit]
