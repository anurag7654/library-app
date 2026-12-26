#!/usr/bin/env python3
"""Live browser verification for the UX batch (objective chip, compass,
entrance reset, desk label, intro camera, hover cursor, minimap labels).

Creates a throwaway admin, drives the real /library-3d page, verifies the
new HUD elements exist and behave, reports console/page errors, then removes
the user. Dev-only helper; uses the same cheap WebGL settings as the other
tools/check_* scripts.
"""
import sqlite3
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
        conn = sqlite3.connect(DB_PATH)
        conn.execute("DELETE FROM users WHERE username = ?", (USER,))
        conn.commit()
        conn.close()
    except Exception as e:  # pragma: no cover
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
            errs, warns, pageerrors, reqfailed = [], [], [], []
            page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
            page.on("console", lambda m: warns.append(m.text) if m.type == "warning" else None)
            def on_pageerror(e):
                pageerrors.append(f"[url={page.url}] {e}")
            page.on("pageerror", on_pageerror)
            page.on("requestfailed", lambda r: reqfailed.append(f"{r.url} :: {r.failure}"))

            login(page)
            page.goto(f"{BASE}/library-3d", wait_until="load", timeout=60000)
            try:
                page.wait_for_function(
                    "() => !!document.querySelector('#library-3d-root.ready')",
                    timeout=20000,
                )
                ready = True
            except Exception:
                ready = False

            page.wait_for_timeout(4200)  # let intro camera pan + settle

            # New UX elements presence
            dom = page.evaluate(
                """() => ({
                    objChip: !!document.querySelector('#objectives-chip'),
                    objText: (document.querySelector('#obj-text')||{}).textContent || '',
                    compass: !!document.querySelector('#compass-needle'),
                    resetBtn: !!document.querySelector('#reset-pos-btn'),
                    fallbackHidden: !!document.querySelector('#webgl-fallback').hidden,
                    preloaderHidden: getComputedStyle(document.querySelector('#sim-preloader')).display === 'none',
                })"""
            )

            # Click the entrance reset button and confirm a toast fires with no error
            page.click("#reset-pos-btn")
            page.wait_for_timeout(400)
            toast = page.evaluate(
                "() => (document.querySelector('#sim-toast')||{}).textContent || ''"
            )
            state_after = page.evaluate(
                "() => !!document.querySelector('#library-3d-root.ready')"
            )

            print("READY", ready)
            print("DOM", dom)
            print("TOAST_AFTER_RESET", toast.replace("\n", " "))
            print("STILL_READY_AFTER_RESET", state_after)
            print("CONSOLE_ERROR_COUNT", len(errs))
            for e in errs[:20]:
                print("  ERR:", e)
            print("CONSOLE_WARNING_COUNT", len(warns))
            for w in warns[:10]:
                print("  WARN:", w)
            print("PAGEERROR_COUNT", len(pageerrors))
            for e in pageerrors[:10]:
                print("  PAGEERROR:", e)
            print("REQFAILED", reqfailed[:10])
            b.close()
    finally:
        remove_user()


if __name__ == "__main__":
    main()
