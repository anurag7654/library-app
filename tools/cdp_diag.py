#!/usr/bin/env python3
"""CDP diagnostic: capture the exact source of the 'Unexpected token {' page error."""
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
            exceptions = []
            cdp.on("Runtime.exceptionThrown", lambda e: exceptions.append(e))

            login(page)
            page.goto(f"{BASE}/library-3d", wait_until="load", timeout=60000)
            page.wait_for_timeout(5000)
            for ex in exceptions:
                d = ex.get("exceptionDetails", {})
                exc = d.get("exception", {}).get("description", "")
                print("URL", d.get("url"))
                print("LINE", d.get("lineNumber"), "COL", d.get("columnNumber"))
                print("TEXT", d.get("text"))
                print("STACK", exc[:600])
                print("----")
            b.close()
    finally:
        remove_user()


if __name__ == "__main__":
    main()
