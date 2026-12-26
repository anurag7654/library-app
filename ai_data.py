"""Real global book data for the FOLIO AI panels.

This module replaces the *local, dummy* trending / new-release lists with real
world data. Source priority:

  1. Gemini (if ``GEMINI_API_KEY`` is set, e.g. in a ``.env`` file)
  2. Groq   (if ``GROQ_API_KEY`` is set)
  3. Open Library public API (free, no key required) — the default fallback

Results are cached to ``instance/ai_cache.json`` with a TTL so we don't hammer
the external services on every dashboard load.

Every public function returns a list of dicts shaped like ``{"title": ...,
"author": ..., "isbn": ...}`` or ``None`` when the data could not be fetched.
"""

import json
import os
import re
import time
import urllib.request
from datetime import date
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
CACHE_PATH = (
    Path("/tmp/ai_cache.json")
    if os.environ.get("VERCEL")
    else BASE_DIR / "instance" / "ai_cache.json"
)

HTTP_TIMEOUT = 12
TRENDING_TTL = 6 * 3600        # 6 hours
NEW_RELEASES_TTL = 12 * 3600   # 12 hours

_GEMINI_URL = (
    "https://generativelanguage.googleapis.com/v1beta/models/"
    "gemini-2.0-flash:generateContent"
)
_GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
_GROQ_MODEL = "llama-3.3-70b-versatile"


# --------------------------------------------------------------------------
# Small .env loader (no third-party dependency)
# --------------------------------------------------------------------------
def _load_env():
    env_path = BASE_DIR / ".env"
    if not env_path.exists():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and not os.environ.get(key):
            os.environ[key] = value


# --------------------------------------------------------------------------
# Small HTTP helpers
# --------------------------------------------------------------------------
def _http_get_json(url):
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "FOLIO-Library/1.0 (contact: library@example.com)"},
    )
    with urllib.request.urlopen(request, timeout=HTTP_TIMEOUT) as response:
        return json.loads(response.read().decode("utf-8"))


def _http_post_json(url, payload, headers=None):
    data = json.dumps(payload).encode("utf-8")
    merged = {"Content-Type": "application/json", "User-Agent": "FOLIO-Library/1.0"}
    if headers:
        merged.update(headers)
    request = urllib.request.Request(url, data=data, headers=merged, method="POST")
    with urllib.request.urlopen(request, timeout=HTTP_TIMEOUT) as response:
        return json.loads(response.read().decode("utf-8"))


def _safe(fn):
    try:
        return fn()
    except Exception:
        return None


# --------------------------------------------------------------------------
# LLM providers (Gemini / Groq) — used only when a key is configured
# --------------------------------------------------------------------------
def _books_prompt(kind, limit):
    year = date.today().year
    if kind == "trending":
        return (
            f"List {limit} books that are genuinely trending worldwide right now "
            "(currently popular reads, bestsellers, books people are talking about). "
            'Return ONLY a JSON object under a "books" key: an array of objects, '
            'each with exactly "title" and "author" (and optionally "isbn"). '
            "Use real, current books. No explanations, no markdown."
        )
    return (
        f"List {limit} notable brand-new book releases published this year ({year}). "
        'Return ONLY a JSON object under a "books" key: an array of objects, '
        'each with exactly "title" and "author" (and optionally "isbn"). '
        "Real recent releases only. No explanations, no markdown."
    )


def _parse_books_json(text, limit):
    if not text:
        return None
    text = text.strip()
    text = re.sub(r"^```[A-Za-z]*\s*", "", text)
    text = re.sub(r"\s*```$", "", text)

    payload = None
    try:
        payload = json.loads(text)
    except json.JSONDecodeError:
        start, end = text.find("{"), text.rfind("}")
        if start != -1 and end != -1:
            try:
                payload = json.loads(text[start:end + 1])
            except json.JSONDecodeError:
                pass

    if not isinstance(payload, dict):
        return None
    books = payload.get("books")
    if not isinstance(books, list):
        return None

    out = []
    for book in books[:limit]:
        if isinstance(book, dict) and book.get("title"):
            out.append({
                "title": str(book["title"]).strip(),
                "author": str(book.get("author") or "").strip(),
                "isbn": str(book.get("isbn") or "").strip() or None,
            })
    return out or None


def _gemini_books(kind, limit):
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        return None
    body = {
        "contents": [{"parts": [{"text": _books_prompt(kind, limit)}]}],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.4},
    }
    data = _http_post_json(f"{_GEMINI_URL}?key={key}", body)
    try:
        text = data["candidates"][0]["content"]["parts"][0]["text"]
    except (KeyError, IndexError, TypeError):
        return None
    return _parse_books_json(text, limit)


def _groq_books(kind, limit):
    key = os.environ.get("GROQ_API_KEY")
    if not key:
        return None
    body = {
        "model": _GROQ_MODEL,
        "messages": [{"role": "user", "content": _books_prompt(kind, limit)}],
        "temperature": 0.4,
        "response_format": {"type": "json_object"},
    }
    data = _http_post_json(
        _GROQ_URL, body, headers={"Authorization": f"Bearer {key}"}
    )
    try:
        text = data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError):
        return None
    return _parse_books_json(text, limit)


# --------------------------------------------------------------------------
# Open Library free API fallbacks (no key required, verified live)
# --------------------------------------------------------------------------
def _openlibrary_trending(limit):
    data = _http_get_json("https://openlibrary.org/trending/daily.json")
    works = data.get("works") or []
    out = []
    for work in works[:limit]:
        title = work.get("title")
        author = (work.get("author_name") or [""])
        author = author[0] if author else ""
        if title:
            out.append({
                "title": str(title).strip(),
                "author": str(author).strip(),
                "isbn": None,
            })
    return out or None


def _openlibrary_new_releases(limit):
    year = date.today().year
    url = (
        "https://openlibrary.org/search.json?q=subject:fiction"
        f"&first_publish_year={year}&limit=24"
        "&fields=title,author_name,first_publish_year,edition_count"
    )
    data = _http_get_json(url)
    docs = data.get("docs") or []

    candidates = []
    for doc in docs:
        if doc.get("first_publish_year") != year:
            continue
        title = doc.get("title")
        if not title:
            continue
        author = doc.get("author_name") or [""]
        candidates.append({
            "title": str(title).strip(),
            "author": str(author[0]).strip() if author else "",
            "isbn": None,
            "_editions": int(doc.get("edition_count") or 0),
        })

    # Most notable first: more editions => more widely printed/released.
    candidates.sort(key=lambda b: b["_editions"], reverse=True)
    for book in candidates:
        book.pop("_editions", None)
    return candidates[:limit] or None


# --------------------------------------------------------------------------
# Caching
# --------------------------------------------------------------------------
def _cache_read():
    if not CACHE_PATH.exists():
        return {}
    try:
        return json.loads(CACHE_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _cache_write(cache):
    try:
        CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
        CACHE_PATH.write_text(json.dumps(cache), encoding="utf-8")
    except Exception:
        pass


def _cached(key, ttl, fetcher, limit):
    cache = _cache_read()
    entry = cache.get(key)
    now = time.time()
    if entry and now - entry.get("ts", 0) < ttl:
        books = entry.get("books")
        if books:
            return books[:limit]

    books = _safe(lambda: fetcher(limit))
    if not books and entry:
        return (entry.get("books") or [])[:limit]
    if books:
        cache[key] = {"ts": now, "books": books}
        _cache_write(cache)
        return books[:limit]
    return None


# --------------------------------------------------------------------------
# Public API
# --------------------------------------------------------------------------
def fetch_trending(limit=2):
    """Real, globally-trending books. Prefers Gemini/Groq if a key is set."""
    _load_env()
    if os.environ.get("GEMINI_API_KEY"):
        books = _safe(lambda: _gemini_books("trending", limit))
        if books:
            return books
    if os.environ.get("GROQ_API_KEY"):
        books = _safe(lambda: _groq_books("trending", limit))
        if books:
            return books
    return _cached("trending", TRENDING_TTL, _openlibrary_trending, limit)


def fetch_new_releases(limit=2):
    """Real books released this year. Prefers Gemini/Groq if a key is set."""
    _load_env()
    if os.environ.get("GEMINI_API_KEY"):
        books = _safe(lambda: _gemini_books("new", limit))
        if books:
            return books
    if os.environ.get("GROQ_API_KEY"):
        books = _safe(lambda: _groq_books("new", limit))
        if books:
            return books
    return _cached("new_releases", NEW_RELEASES_TTL, _openlibrary_new_releases, limit)
