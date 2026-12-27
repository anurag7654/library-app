"""Production SMTP email sender for FOLIO OTP verification.

Supports any free SMTP provider via environment variables (no hardcoded
credentials anywhere in source code):
  - Gmail SMTP (free, 500 emails/day with an App Password):
      SMTP_HOST=smtp.gmail.com, SMTP_PORT=587, SMTP_USE_TLS=1
  - Brevo free tier (300 emails/day):
      SMTP_HOST=smtp-relay.brevo.com, SMTP_PORT=587, SMTP_USE_TLS=1

OTPs are NEVER printed to stdout or written to logs. If SMTP is not
configured, send_otp_email() fails closed and returns an error.
"""

import html as _html
import logging
import os
import smtplib
import ssl
from email.message import EmailMessage

logger = logging.getLogger(__name__)


def _smtp_settings():
    host = os.environ.get("SMTP_HOST", "").strip()
    raw_port = os.environ.get("SMTP_PORT", "587").strip()
    try:
        port = int(raw_port)
    except ValueError:
        port = 587
    username = os.environ.get("SMTP_USER", "").strip()
    raw_password = os.environ.get("SMTP_PASSWORD", "")
    # Remove accidental trailing newlines; for Gmail app passwords also remove spaces
    password = "".join(raw_password.split()) if "gmail.com" in host.lower() else raw_password.strip()
    sender = (
        os.environ.get("SMTP_FROM", "").strip()
        or username
        or "no-reply@folio.local"
    )
    use_tls = os.environ.get("SMTP_USE_TLS", "1").strip() != "0"
    allow_no_auth = os.environ.get("SMTP_ALLOW_NO_AUTH", "0").strip() == "1"
    return {
        "host": host,
        "port": port,
        "username": username,
        "password": password,
        "sender": sender,
        "use_tls": use_tls,
        "allow_no_auth": allow_no_auth,
    }


def smtp_is_configured():
    cfg = _smtp_settings()
    if not cfg["host"]:
        return False
    if cfg["allow_no_auth"]:
        return True
    return bool(cfg["username"] and cfg["password"])


def login_otp_mode():
    """Return 'always', 'off', or 'auto' for login 2FA OTP enforcement."""
    val = os.environ.get("LOGIN_OTP_REQUIRED", "auto").strip().lower()
    if val in ("1", "true", "yes", "always"):
        return "always"
    if val in ("0", "false", "no", "off"):
        return "off"
    return "auto"


def _build_otp_message(to_email, recipient_name, otp_code, purpose, ttl_minutes, sender):
    action_label = "verify your new account" if purpose == "register" else "complete your sign-in"
    subject = "FOLIO Library — Your one-time verification code"

    msg = EmailMessage()
    msg["From"] = f"FOLIO Library <{sender}>"
    msg["To"] = to_email
    msg["Subject"] = subject

    safe_name = (recipient_name or "Reader").replace("\r", " ").replace("\n", " ")

    plain_body = (
        f"Hello {safe_name},\n\n"
        f"Use this one-time verification code to {action_label} on FOLIO Library:\n\n"
        f"    {otp_code}\n\n"
        f"This code expires in {ttl_minutes} minutes.\n"
        f"If you did not request this code, you can safely ignore this email.\n"
        f"Never share this code with anyone.\n"
    )
    msg.set_content(plain_body)

    escaped_name = _html.escape(safe_name)
    html_body = f"""\
<!DOCTYPE html>
<html>
  <body style="margin:0;padding:24px;background:#f5f3ee;font-family:Georgia,serif;color:#1c1a26;">
    <div style="max-width:460px;margin:0 auto;background:#fffefa;border:1px solid #e4dfd6;border-radius:10px;overflow:hidden;">
      <div style="background:#201f1d;padding:18px 24px;color:#fffdf8;">
        <span style="display:inline-block;background:#d8f078;color:#201f1d;font-weight:800;padding:2px 8px;border-radius:5px;margin-right:8px;">F.</span>
        <strong style="letter-spacing:1.2px;">FOLIO LIBRARY</strong>
      </div>
      <div style="padding:26px 24px;">
        <p style="margin:0 0 12px;font-size:15px;">Hello {escaped_name},</p>
        <p style="margin:0 0 18px;font-size:15px;color:#4a4640;">
          Use this one-time verification code to {action_label}:
        </p>
        <div style="margin:18px 0;padding:16px;text-align:center;background:#f4e9d0;border:2px solid #c9a24b;border-radius:8px;letter-spacing:10px;font-size:32px;font-weight:700;color:#702738;">
          {otp_code}
        </div>
        <p style="margin:16px 0 0;font-size:13px;color:#6e6961;">
          Expires in <strong>{ttl_minutes} minutes</strong>. Never share this code with anyone.
          If you didn't request this, safely ignore this message.
        </p>
      </div>
    </div>
  </body>
</html>
"""
    msg.add_alternative(html_body, subtype="html")
    return msg


def send_otp_email(to_email, recipient_name, otp_code, purpose="register", ttl_seconds=300):
    """Send an OTP code via the configured SMTP server.

    Fails closed when SMTP is not configured (never prints or logs OTPs).
    Returns (ok: bool, delivery_mode: str, message: str).
      delivery_mode is 'smtp', 'unconfigured', or 'error'.
    """
    cfg = _smtp_settings()
    if not smtp_is_configured():
        logger.error("SMTP is not configured; cannot send OTP email (purpose=%s).", purpose)
        return (
            False,
            "unconfigured",
            "Email verification service is not configured yet. Please try again later.",
        )

    ttl_minutes = max(1, round(ttl_seconds / 60))
    msg = _build_otp_message(
        to_email,
        recipient_name,
        otp_code,
        purpose,
        ttl_minutes,
        cfg["sender"],
    )

    stage = "connect"
    try:
        context = ssl.create_default_context()
        if cfg["port"] == 465:
            with smtplib.SMTP_SSL(cfg["host"], cfg["port"], context=context, timeout=15) as server:
                stage = "ehlo"
                server.ehlo()
                if cfg["username"] and cfg["password"]:
                    stage = "login"
                    server.login(cfg["username"], cfg["password"])
                stage = "send"
                server.send_message(msg)
        else:
            with smtplib.SMTP(cfg["host"], cfg["port"], timeout=15) as server:
                stage = "ehlo"
                server.ehlo()
                if cfg["use_tls"]:
                    stage = "starttls"
                    server.starttls(context=context)
                    server.ehlo()
                if cfg["username"] and cfg["password"]:
                    stage = "login"
                    server.login(cfg["username"], cfg["password"])
                stage = "send"
                server.send_message(msg)

        return True, "smtp", "Verification code sent to your email."
    except Exception as exc:
        code = getattr(exc, "smtp_code", None)
        detail = str(exc).replace(cfg["password"], "[REDACTED]") if cfg["password"] else str(exc)
        logger.error(
            "Failed to send OTP email via SMTP: host=%s port=%s stage=%s type=%s code=%s detail=%s",
            cfg["host"],
            cfg["port"],
            stage,
            type(exc).__name__,
            code,
            detail[:180],
        )
        return (
            False,
            "error",
            "Could not send the verification email right now. Please try again later.",
        )
