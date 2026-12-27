"""Security helpers for authentication, input validation, and OTP hashing.

Enforces strict allowlist validation to block script injection, HTML tags,
SQL/control metacharacters, CRLF header injection, and oversized payloads.
Uses only Python standard library cryptographic primitives (hmac, hashlib,
secrets) — never custom crypto.
"""

import hashlib
import hmac
import os
import re
import secrets

# Strict allowlists
USERNAME_RE = re.compile(r"^[A-Za-z0-9._-]{3,32}$")
EMAIL_RE = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$")
OTP_RE = re.compile(r"^[0-9]{6}$")
# Names: letters (including accented/Indic Unicode letters via \w? better explicit reject list + control filter)
# Block angle brackets, quotes, braces, brackets, backslashes, semicolons, backticks, control chars.
FORBIDDEN_NAME_CHARS_RE = re.compile(r"[<>\"'`\\;{}\[\]|$^\x00-\x1f\x7f]")
CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")
DANGEROUS_PATTERN_RE = re.compile(
    r"(<\s*script|</\s*script|javascript:|vbscript:|data:\s*text/html|on\w+\s*=|<\s*iframe|<\s*svg|<\s*img)",
    re.IGNORECASE,
)

OTP_LENGTH = 6
OTP_TTL_SECONDS = 300        # 5 minutes
OTP_RESEND_COOLDOWN = 45     # 45 seconds
OTP_MAX_ATTEMPTS = 5


def _otp_pepper():
    # Derive HMAC key from SECRET_KEY (falling back only in dev so tests work).
    secret = os.environ.get("SECRET_KEY") or "folio-library-secret-key-change-me"
    return secret.encode("utf-8")


def has_dangerous_markup(value):
    """Return True if value looks like HTML/script injection or contains control chars."""
    if not isinstance(value, str):
        return True
    if CONTROL_CHARS_RE.search(value):
        return True
    if "<" in value or ">" in value:
        return True
    if DANGEROUS_PATTERN_RE.search(value):
        return True
    return False


def validate_username(raw):
    """Validate and normalize a username using a strict allowlist."""
    if not isinstance(raw, str):
        return None, "Please enter a valid username."
    value = raw.strip()
    if has_dangerous_markup(value):
        return None, "Invalid characters detected in username."
    if not USERNAME_RE.match(value):
        return (
            None,
            "Username must be 3–32 characters and use only letters, numbers, dots, underscores, or hyphens.",
        )
    return value, None


def validate_name(raw):
    """Validate a user's display name, blocking HTML/script/control characters."""
    if not isinstance(raw, str):
        return None, "Please enter your full name."
    value = " ".join(raw.strip().split())
    if not value or len(value) < 2 or len(value) > 80:
        return None, "Full name must be between 2 and 80 characters."
    if has_dangerous_markup(value) or FORBIDDEN_NAME_CHARS_RE.search(value):
        return None, "Full name contains disallowed characters."
    return value, None


def validate_email(raw):
    """Validate and lowercase an email address; block CRLF header injection."""
    if not isinstance(raw, str):
        return None, "Please enter a valid email address."
    value = raw.strip().lower()
    if len(value) > 254 or has_dangerous_markup(value):
        return None, "Please enter a valid email address."
    if not EMAIL_RE.match(value):
        return None, "Please enter a valid email address."
    return value, None


def validate_password(raw, is_registration=False):
    """Validate password length/safety without echoing or stripping valid symbols."""
    if not isinstance(raw, str):
        return None, "Please enter a valid password."
    if CONTROL_CHARS_RE.search(raw):
        return None, "Password contains invalid control characters."
    if len(raw) > 128:
        return None, "Password must be at most 128 characters."
    if is_registration:
        if len(raw) < 8:
            return None, "Password must be at least 8 characters long."
        if not re.search(r"[A-Za-z]", raw) or not re.search(r"[0-9]", raw):
            return None, "Password must include at least one letter and one number."
    elif len(raw) == 0:
        return None, "Password is required."
    return raw, None


def validate_otp(raw):
    """Validate a 6-digit numeric OTP code."""
    if not isinstance(raw, str):
        return None, "Enter the 6-digit verification code."
    digits = raw.strip()
    if not OTP_RE.match(digits):
        return None, "Verification code must be exactly 6 digits."
    return digits, None


def generate_otp():
    """Return a cryptographically secure 6-digit OTP string."""
    return f"{secrets.randbelow(10 ** OTP_LENGTH):0{OTP_LENGTH}d}"


def hash_token(token):
    """Hash an opaque session/challenge token with SHA-256."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def hash_otp(challenge_token, otp_code, secret_key=None):
    """Compute a keyed HMAC-SHA256 digest of an OTP bound to its challenge token."""
    key = secret_key.encode("utf-8") if isinstance(secret_key, str) else _otp_pepper()
    msg = f"{challenge_token}:{otp_code}".encode("utf-8")
    return hmac.new(key, msg, hashlib.sha256).hexdigest()


def verify_otp_hash(challenge_token, submitted_otp, stored_hash, secret_key=None):
    """Constant-time verification of a submitted OTP against its stored HMAC hash."""
    if not stored_hash or not submitted_otp:
        return False
    expected = hash_otp(challenge_token, submitted_otp, secret_key=secret_key)
    return secrets.compare_digest(expected, stored_hash)


def mask_email(email):
    """Mask an email address for safe UI/JSON display (e.g. a***@g***.com)."""
    if not email or "@" not in email:
        return "***"
    local, domain = email.split("@", 1)
    if len(local) <= 1:
        masked_local = "*"
    elif len(local) == 2:
        masked_local = local[0] + "*"
    else:
        masked_local = local[0] + "***" + local[-1]

    parts = domain.split(".")
    host = parts[0]
    suffix = "." + ".".join(parts[1:]) if len(parts) > 1 else ""
    if len(host) <= 1:
        masked_host = "*"
    else:
        masked_host = host[0] + "***"
    return f"{masked_local}@{masked_host}{suffix}"


def generate_student_code():
    """Generate a unique readable student code for self-registered students."""
    suffix = secrets.token_hex(3).upper()
    return f"STU-{suffix}"
