"""AI recommendation engine for the FOLIO library (Redis-cached, zero N+1).

Fixes previous multi-connection / duplicate-query overhead:
  * `get_all_books_rich()` is cached in Redis/memory (`folio:<ns>:books:rich`).
  * `get_recommended_books()` uses at most 1 single DB connection (fetching
    borrowed books + accepted suggestions in one shot) and caches per user.
  * Exposes `get_cached_recommendations_bundle(user_id, limit)` so dashboards
    render instantaneously from Redis when warm and fall back to async
    `/api/recommendations` skeleton loading when cold.
"""

import re

from ai_data import fetch_new_releases, fetch_trending, peek_new_releases, peek_trending
from cache import cache_get, cache_set
from database import db_cache_namespace, get_connection

STOPWORDS = {
    "a", "an", "the", "and", "or", "of", "to", "in", "on", "for",
    "with", "at", "by", "from", "is", "are", "it", "its", "this",
    "that", "book", "books", "vol", "volumes", "edition", "ed",
}

BOOKS_RICH_TTL = 60
REC_TTL = 120


def _tokens(text):
    """Normalise a string into a set of meaningful keyword tokens."""
    if not text:
        return set()
    words = re.findall(r"[a-zA-Z0-9]+", text.lower())
    return {w for w in words if w not in STOPWORDS and len(w) > 1}


def get_all_books_rich():
    """Fetch every book with issue counts and recency proxy (cached)."""
    cache_key = f"folio:{db_cache_namespace()}:books:rich"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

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
        result = [dict(row) for row in rows]
        cache_set(cache_key, result, ttl=BOOKS_RICH_TTL)
        return result
    finally:
        connection.close()


def get_trending_books(limit=2, allow_remote=True):
    """Globally-trending books (Redis-cached), falling back to local most-issued."""
    real = fetch_trending(limit) if allow_remote else peek_trending(limit)
    if real:
        return real

    if not allow_remote:
        return []

    books = list(get_all_books_rich())
    books.sort(key=lambda b: (b["issue_count"], b["id"]), reverse=True)
    return books[:limit]


def get_new_release_books(limit=2, allow_remote=True):
    """New releases (Redis-cached), falling back to most recently added local books."""
    real = fetch_new_releases(limit) if allow_remote else peek_new_releases(limit)
    if real:
        return real

    if not allow_remote:
        return []

    books = list(get_all_books_rich())
    books.sort(key=lambda b: b["id"], reverse=True)
    return books[:limit]


def _load_user_profile_and_borrowed(user_id):
    """Fetch borrowed book IDs + interest profile in ONE DB connection (no N+1)."""
    connection = get_connection()
    try:
        borrowed = connection.execute("""
            SELECT transactions.book_id AS book_id,
                   books.title AS title,
                   books.author AS author
            FROM transactions
            JOIN books ON books.id = transactions.book_id
            WHERE transactions.loaner_id = ?
        """, (user_id,)).fetchall()

        accepted = connection.execute("""
            SELECT book_title, book_author
            FROM suggestions
            WHERE student_id = ? AND status = 'ACCEPTED'
        """, (user_id,)).fetchall()
    finally:
        connection.close()

    borrowed_ids = set()
    authors = []
    keyword_weight = {}

    def _add_title_and_author(title, author):
        if author:
            authors.append(author.strip().lower())
        for token in _tokens(title):
            keyword_weight[token] = keyword_weight.get(token, 0) + 1

    for row in borrowed:
        borrowed_ids.add(row["book_id"])
        _add_title_and_author(row["title"], row["author"])

    for row in accepted:
        _add_title_and_author(row["book_title"], row["book_author"])

    return borrowed_ids, {"authors": authors, "keywords": keyword_weight}


def get_recommended_books(user_id, limit=2, allow_remote=True):
    """Recommend books for a user with Redis caching and a single DB connection."""
    cache_key = f"folio:{db_cache_namespace()}:rec:{user_id}:{limit}"
    cached = cache_get(cache_key)
    if cached is not None:
        return cached

    all_books = get_all_books_rich()
    available = [b for b in all_books if b["available_copies"] > 0]
    borrowed_ids, profile = _load_user_profile_and_borrowed(user_id)
    candidates = [b for b in available if b["id"] not in borrowed_ids]

    if not candidates:
        cache_set(cache_key, [], ttl=REC_TTL)
        return []

    if not profile["authors"] and not profile["keywords"]:
        fallback = get_trending_books(limit, allow_remote=allow_remote)
        if fallback:
            cache_set(cache_key, fallback, ttl=REC_TTL)
        return fallback

    author_set = set(profile["authors"])
    keyword_weight = profile["keywords"]

    def _score(book):
        score = 0.0
        if book["author"] and book["author"].strip().lower() in author_set:
            score += 3.0
        for token in _tokens(book["title"]):
            if token in keyword_weight:
                score += 0.5 * keyword_weight[token]
        score += min(book["issue_count"], 3) * 0.1
        return score

    scored = sorted(
        ((_score(b), b) for b in candidates),
        key=lambda pair: pair[0],
        reverse=True,
    )
    matches = [b for s, b in scored if s > 0][:limit]

    if not matches:
        matches = get_trending_books(limit, allow_remote=allow_remote)
    if matches:
        cache_set(cache_key, matches, ttl=REC_TTL)
    return matches


def get_dashboard_ai_snapshot(user_id, limit=2):
    """Non-blocking snapshot for instant dashboard rendering (never calls external HTTP)."""
    trending = peek_trending(limit)
    new_releases = peek_new_releases(limit)
    rec_cache = cache_get(f"folio:{db_cache_namespace()}:rec:{user_id}:{limit}")
    is_warm = trending is not None and new_releases is not None and rec_cache is not None
    return {
        "trending_books": trending or [],
        "new_releases": new_releases or [],
        "recommended_books": rec_cache or [],
        "ai_ready": is_warm,
    }
