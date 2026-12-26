#!/usr/bin/env python3
"""Verify the Jinja-delimiter fix in templates/library_3d.html.

Loads /library-3d after login and checks that:
  1. No "Unexpected token '{'" page error occurs (was the regression).
  2. window.__LIBRARY_3D__ parses and carries real user data (not defaults).
  3. Zero console errors / request failures on the page.
Dev-only helper; same cheap WebGL settings as the other check_* scripts.
"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:5000"
USER = "uxverify"
PASS = "pw12345"
DB_PATH = Path(__file__).resolve().parent.parent / "instance" / "library.db"


def ensure_user():
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    import auth
    ok, msg = auth.create_user(USER, PASS, "admin", "UX Verify Admin")
    if not ok and "already exists" not in msg:
        print("SETUP_USER_FAILED", msg)
        sys.exit(2)


def remove_user():
    try:
        import sqlite3
        conn = sqlite3.connect(DB_PATH)
        conn.execute("DELETE FROM users WHERE username = ?", (USER,))
        conn.commit()
        conn.close()
    except Exception as e:
        print("CLEANUP_FAILED", e)


def login(page):
    page.goto(f"{BASE}/login", wait_until="load", timeout=60000)
    page.wait_for_selector("form", state="attached")
    page.wait_for_selector("input[name=csrf_token]", state="attached")
    csrf = page.evaluate(
        "() => document.querySelector('form input[name=csrf_token]')?.value || ''"
    )
    page.evaluate(
        """(arg) => fetch('/login', {
            method: 'POST',
            headers: {'Content-Type': 'application/x-www-form-urlencoded'},
            credentials: 'same-origin',
            redirect: 'follow',
            body: new URLSearchParams({username: arg.u, password: arg.p, csrf_token: arg.c})
        }).then(r => r.url)""",
        {"u": USER, "p": PASS, "c": csrf},
    )
    page.wait_for_timeout(500)


def main():
    ensure_user()
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(
                args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"]
            )
            page = b.new_page(viewport={"width": 960, "height": 540})
            cdp = page.context.new_cdp_session(page)
            cdp.send("Runtime.enable")

            pageerrors = []
            errs = []
            reqfailed = []
            page.on("pageerror", lambda e: pageerrors.append(str(e)))
            page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
            page.on("requestfailed", lambda r: reqfailed.append(f"{r.url} :: {r.failure}"))

            login(page)
            page.goto(f"{BASE}/library-3d", wait_until="load", timeout=60000)
            page.wait_for_timeout(6000)

            boot = page.evaluate(
                """() => window.__LIBRARY_3D__ ? {
                    id: window.__LIBRARY_3D__.user.id,
                    name: window.__LIBRARY_3D__.user.name,
                    role: window.__LIBRARY_3D__.user.role,
                    username: window.__LIBRARY_3D__.user.username,
                    csrfLen: (window.__LIBRARY_3D__.csrfToken || '').length,
                    booksUrl: window.__LIBRARY_3D__.apiBooksUrl,
                    borrowUrl: window.__LIBRARY_3D__.apiBorrowUrl,
                } : null"""
            )
            print("BOOT", boot)

            token_err = [e for e in pageerrors if "Unexpected token" in e]
            print("PAGEERROR_COUNT", len(pageerrors))
            for e in pageerrors[:10]:
                print("  PAGEERROR:", e)
            print("UNEXPECTED_TOKEN_ERRORS", len(token_err))
            print("CONSOLE_ERROR_COUNT", len(errs))
            for e in errs[:10]:
                print("  ERR:", e)
            print("REQFAILED", reqfailed[:10])
            b.close()
    finally:
        remove_user()


if __name__ == "__main__":
    main()
