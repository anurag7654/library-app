"""Unified Redis caching layer for FOLIO Library.

Supports three backends transparently (selected automatically from env vars):
  1. Upstash Redis REST API (zero extra dependency — ideal for Vercel serverless):
       UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
  2. Standard Redis TCP/TLS (Redis Cloud, Render, local Docker, etc.):
       REDIS_URL  (or KV_URL)
  3. Safe thread-local/in-process TTL cache fallback (bounded size) when no
     Redis URL is configured or if Redis is temporarily unreachable.

Every call fails gracefully: a Redis outage slows down at most by the short
socket timeout (1.5s) and never crashes a user request.
"""

import json
import logging
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

logger = logging.getLogger(__name__)

DEFAULT_TTL = 60
HTTP_TIMEOUT = 1.5
REDIS_SOCKET_TIMEOUT = 1.5
MAX_MEMORY_ITEMS = 512

_mem_lock = threading.Lock()
_mem_cache = {}  # key -> (expires_at, json_str)
_redis_client = None
_redis_checked = False
_redis_lock = threading.Lock()


def _upstash_config():
    url = (
        os.environ.get("UPSTASH_REDIS_REST_URL", "").strip()
        or os.environ.get("KV_REST_API_URL", "").strip()
    ).rstrip("/")
    token = (
        os.environ.get("UPSTASH_REDIS_REST_TOKEN", "").strip()
        or os.environ.get("KV_REST_API_TOKEN", "").strip()
    )
    if url and token:
        return url, token
    return None, None


def _redis_url():
    return (
        os.environ.get("REDIS_URL", "").strip()
        or os.environ.get("KV_URL", "").strip()
        or None
    )


def _get_redis_client():
    """Lazily initialize the optional redis-py client if REDIS_URL is configured."""
    global _redis_client, _redis_checked
    url = _redis_url()
    if not url:
        return None
    if _redis_checked:
        return _redis_client
    with _redis_lock:
        if _redis_checked:
            return _redis_client
        _redis_checked = True
        try:
            import redis  # optional dependency (listed in requirements.txt)

            _redis_client = redis.Redis.from_url(
                url,
                decode_responses=True,
                socket_connect_timeout=REDIS_SOCKET_TIMEOUT,
                socket_timeout=REDIS_SOCKET_TIMEOUT,
                retry_on_timeout=False,
            )
        except Exception as exc:
            logger.warning("Redis client unavailable; using memory fallback: %s", type(exc).__name__)
            _redis_client = None
    return _redis_client


def cache_backend_name():
    """Return active cache backend identifier ('upstash', 'redis', or 'memory')."""
    up_url, up_tok = _upstash_config()
    if up_url and up_tok:
        return "upstash"
    if _get_redis_client() is not None:
        return "redis"
    return "memory"


def _upstash_pipeline(commands):
    url, token = _upstash_config()
    if not url or not token:
        return None
    req = urllib.request.Request(
        f"{url}/pipeline",
        data=json.dumps(commands).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _mem_get(key):
    now = time.time()
    with _mem_lock:
        entry = _mem_cache.get(key)
        if not entry:
            return None
        expires_at, raw = entry
        if expires_at <= now:
            _mem_cache.pop(key, None)
            return None
        return raw


def _mem_set(key, raw, ttl):
    now = time.time()
    expires_at = now + max(1, int(ttl))
    with _mem_lock:
        if len(_mem_cache) >= MAX_MEMORY_ITEMS and key not in _mem_cache:
            # Evict expired keys first, then oldest entry
            expired = [k for k, (exp, _) in _mem_cache.items() if exp <= now]
            for k in expired:
                _mem_cache.pop(k, None)
            if len(_mem_cache) >= MAX_MEMORY_ITEMS:
                oldest = next(iter(_mem_cache))
                _mem_cache.pop(oldest, None)
        _mem_cache[key] = (expires_at, raw)


def _mem_delete(*keys):
    with _mem_lock:
        for k in keys:
            _mem_cache.pop(k, None)


def _mem_invalidate_prefix(prefix):
    with _mem_lock:
        for k in [k for k in _mem_cache if k.startswith(prefix)]:
            _mem_cache.pop(k, None)


def cache_get(key):
    """Fetch a JSON-deserialized value from Redis (or memory fallback)."""
    # L1 in-memory hit avoids even a 20ms Redis hop inside a warm worker
    mem_raw = _mem_get(key)
    if mem_raw is not None:
        try:
            return json.loads(mem_raw)
        except Exception:
            _mem_delete(key)

    up_url, up_tok = _upstash_config()
    if up_url and up_tok:
        try:
            quoted = urllib.parse.quote(key, safe="")
            req = urllib.request.Request(
                f"{up_url}/get/{quoted}",
                headers={"Authorization": f"Bearer {up_tok}"},
                method="GET",
            )
            with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            raw = payload.get("result")
            if raw is None:
                return None
            # Warm short L1 mirror (5s) so repeated calls within one request/burst are instant
            _mem_set(key, raw, 5)
            return json.loads(raw)
        except Exception as exc:
            logger.debug("Upstash cache_get error for %s: %s", key, type(exc).__name__)
            return None

    client = _get_redis_client()
    if client is not None:
        try:
            raw = client.get(key)
            if raw is None:
                return None
            _mem_set(key, raw, 5)
            return json.loads(raw)
        except Exception as exc:
            logger.debug("Redis cache_get error for %s: %s", key, type(exc).__name__)
            return None

    return None


def cache_set(key, value, ttl=DEFAULT_TTL):
    """Store a JSON-serializable value in Redis + local L1 TTL cache."""
    try:
        raw = json.dumps(value, default=str)
    except Exception as exc:
        logger.debug("cache_set serialization error for %s: %s", key, type(exc).__name__)
        return False

    ttl_int = max(1, int(ttl))
    # Cap L1 mirror TTL at min(ttl, 60) when external Redis is active so multi-instance invalidation stays fresh
    has_external = bool((_upstash_config()[0]) or _redis_url())
    _mem_set(key, raw, min(ttl_int, 15) if has_external else ttl_int)

    up_url, up_tok = _upstash_config()
    if up_url and up_tok:
        try:
            _upstash_pipeline([["SET", key, raw, "EX", str(ttl_int)]])
            return True
        except Exception as exc:
            logger.debug("Upstash cache_set error for %s: %s", key, type(exc).__name__)
            return False

    client = _get_redis_client()
    if client is not None:
        try:
            client.setex(key, ttl_int, raw)
            return True
        except Exception as exc:
            logger.debug("Redis cache_set error for %s: %s", key, type(exc).__name__)
            return False

    return True


def cache_delete(*keys):
    """Delete one or more explicit cache keys."""
    if not keys:
        return
    _mem_delete(*keys)

    up_url, up_tok = _upstash_config()
    if up_url and up_tok:
        try:
            _upstash_pipeline([["DEL", *keys]])
        except Exception as exc:
            logger.debug("Upstash cache_delete error: %s", type(exc).__name__)
        return

    client = _get_redis_client()
    if client is not None:
        try:
            client.delete(*keys)
        except Exception as exc:
            logger.debug("Redis cache_delete error: %s", type(exc).__name__)


def cache_invalidate_prefix(prefix):
    """Invalidate all keys starting with prefix (uses SCAN on Redis, never KEYS)."""
    _mem_invalidate_prefix(prefix)

    up_url, up_tok = _upstash_config()
    if up_url and up_tok:
        try:
            cursor = "0"
            for _ in range(10):  # bounded loop
                res = _upstash_pipeline([["SCAN", cursor, "MATCH", f"{prefix}*", "COUNT", "100"]])
                if not res or not isinstance(res, list):
                    break
                scan_data = res[0].get("result") or ["0", []]
                cursor = str(scan_data[0])
                found = scan_data[1] or []
                if found:
                    _upstash_pipeline([["DEL", *found]])
                if cursor == "0":
                    break
        except Exception as exc:
            logger.debug("Upstash invalidate_prefix error: %s", type(exc).__name__)
        return

    client = _get_redis_client()
    if client is not None:
        try:
            batch = []
            for k in client.scan_iter(match=f"{prefix}*", count=100):
                batch.append(k)
                if len(batch) >= 100:
                    client.delete(*batch)
                    batch.clear()
            if batch:
                client.delete(*batch)
        except Exception as exc:
            logger.debug("Redis invalidate_prefix error: %s", type(exc).__name__)


def cache_clear_memory():
    """Clear the in-process L1/fallback cache (useful for isolated tests)."""
    with _mem_lock:
        _mem_cache.clear()
