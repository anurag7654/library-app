#!/usr/bin/env python3
"""Live Playwright verification for docs/PLAN_UX_REMAINING.md (UX-09 + UX-01/03).

Spins up the Flask app against an isolated temporary SQLite database on an
ephemeral local port, drives the real /library-3d WebGL scene in headless
Chromium (SwiftShader), and asserts:
  - UX-01/03: first-run overlay shows once on a fresh profile, blocks input,
    traps Tab focus, accepts Space on the auto-focused begin button, persists
    localStorage 'folio3d.firstRun', and stays hidden on repeat visit.
  - UX-09: holding E < 0.3s shows the progress cue and cancels cleanly with
    no pickup; holding E >= 0.3s picks up the book; walking to the Librarian
    Desk and pressing E opens the borrow modal instantly; borrow API succeeds.
  - 0 console errors, 0 page errors, WebGL fallback not triggered.
"""
import shutil
import socket
import sys
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright
from werkzeug.serving import make_server

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import auth  # noqa: E402
import books  # noqa: E402
import database  # noqa: E402
import students  # noqa: E402

USER = "uxremtest"
PASS = "TestPass9"


def _free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_isolated_server():
    tmp_dir = Path(tempfile.mkdtemp())
    tmp_db = tmp_dir / "verify_ux_remaining.db"
    database.DB_PATH = tmp_db
    database.initialize_database()

    assert students.add_student("UX01", "UX Reader", "CS")[0]
    conn = database.get_connection()
    sid = conn.execute("SELECT id FROM students WHERE student_code='UX01'").fetchone()["id"]
    conn.close()
    assert auth.create_user(USER, PASS, "student", "UX Reader", sid)[0]
    assert books.add_book("Clean Code", "Robert C. Martin", "978-0132350884", 3)[0]
    assert books.add_book("Pragmatic Programmer", "Hunt & Thomas", "978-0201616224", 2)[0]

    import app as app_module

    port = _free_port()
    server = make_server("127.0.0.1", port, app_module.app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, tmp_dir, f"http://127.0.0.1:{port}"


def login(page, base_url):
    page.goto(f"{base_url}/login", wait_until="load", timeout=60000)
    page.wait_for_selector("input[name=csrf_token]", state="attached")
    csrf = page.evaluate(
        "() => document.querySelector('form input[name=csrf_token]')?.value || ''"
    )
    status = page.evaluate(
        """(arg) => fetch('/login', {
            method: 'POST',
            headers: {'Content-Type': 'application/x-www-form-urlencoded'},
            credentials: 'same-origin',
            redirect: 'follow',
            body: new URLSearchParams({username: arg.u, password: arg.p, csrf_token: arg.c})
        }).then(r => r.status)""",
        {"u": USER, "p": PASS, "c": csrf},
    )
    assert status == 200, f"Login failed with status {status}"


def read_prompt_text(page):
    return page.evaluate(
        """() => {
            const p = document.querySelector('#interact-prompt');
            if (!p || p.hidden) return '';
            return (document.querySelector('#interact-text')||{}).textContent || '';
        }"""
    )


def walk_until(page, steps, predicate):
    for key, ms in steps:
        page.keyboard.down(key)
        page.wait_for_timeout(ms)
        page.keyboard.up(key)
        page.wait_for_timeout(150)
        text = read_prompt_text(page)
        if predicate(text):
            return text
    return ""


def main():
    server, tmp_dir, base = start_isolated_server()
    failures = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"]
            )
            context = browser.new_context(viewport={"width": 1024, "height": 640})
            page = context.new_page()

            errs, pageerrors = [], []
            page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
            page.on("pageerror", lambda e: pageerrors.append(str(e)))

            login(page, base)
            page.goto(f"{base}/library-3d", wait_until="load", timeout=60000)
            page.wait_for_function(
                "() => !!document.querySelector('#library-3d-root.ready')",
                timeout=25000,
            )
            page.wait_for_timeout(400)

            # ---- Phase 2: UX-01/03 Fresh profile checks ----
            first_visit = page.evaluate(
                """() => {
                    const ov = document.querySelector('#first-run-overlay');
                    const leg = document.querySelector('.controls-legend');
                    const fb = document.querySelector('#webgl-fallback');
                    return {
                        overlayVisible: !!ov && !ov.hidden,
                        legendRemoved: !leg,
                        fallbackHidden: !!fb && fb.hidden,
                        lsBefore: localStorage.getItem('folio3d.firstRun'),
                    };
                }"""
            )
            print("FIRST_VISIT", first_visit)
            if not first_visit["overlayVisible"]:
                failures.append("First-run overlay was NOT visible on fresh profile")
            if not first_visit["legendRemoved"]:
                failures.append("Bottom-right .controls-legend was NOT removed")
            if not first_visit["fallbackHidden"]:
                failures.append("WebGL fallback was triggered")

            # Scene shortcuts blocked AND Tab trapped inside dialog
            page.keyboard.press("b")
            page.keyboard.press("h")
            page.keyboard.press("Tab")
            page.wait_for_timeout(200)
            blocked = page.evaluate(
                """() => ({
                    catalogHidden: document.querySelector('#catalog-drawer').hidden,
                    helpHidden: document.querySelector('#help-modal').hidden,
                    activeId: document.activeElement ? document.activeElement.id : '',
                })"""
            )
            print("INPUT_BLOCKED_AND_FOCUS_TRAPPED", blocked)
            if not (blocked["catalogHidden"] and blocked["helpHidden"]):
                failures.append("Scene shortcuts were NOT blocked while first-run overlay was open")
            if blocked["activeId"] != "first-run-begin-btn":
                failures.append(f"Tab escaped first-run dialog to #{blocked['activeId']}")

            # Dismiss via Space key on auto-focused "Got it — begin" button
            page.keyboard.press("Space")
            page.wait_for_timeout(350)
            after_dismiss = page.evaluate(
                """() => ({
                    overlayHidden: document.querySelector('#first-run-overlay').hidden,
                    lsAfter: localStorage.getItem('folio3d.firstRun'),
                })"""
            )
            print("AFTER_DISMISS_SPACE", after_dismiss)
            if not after_dismiss["overlayHidden"] or after_dismiss["lsAfter"] != "1":
                failures.append("Space did not dismiss overlay or failed to persist folio3d.firstRun")

            # Reload -> second visit must NOT show overlay; copy is updated
            page.reload(wait_until="load", timeout=60000)
            page.wait_for_function(
                "() => !!document.querySelector('#library-3d-root.ready')",
                timeout=25000,
            )
            page.wait_for_timeout(500)
            second_visit = page.evaluate(
                """() => ({
                    overlayHidden: document.querySelector('#first-run-overlay').hidden,
                    hasMinimap: !!document.querySelector('#minimap-canvas'),
                    hasCompass: !!document.querySelector('#compass-needle'),
                    hasReset: !!document.querySelector('#reset-pos-btn'),
                    hasObjChip: !!document.querySelector('#objectives-chip'),
                    helpCopy: (document.querySelector('#help-modal .help-list')||{}).textContent || '',
                    carryCopy: (document.querySelector('.carry-empty')||{}).textContent || '',
                })"""
            )
            print("SECOND_VISIT", {k: v for k, v in second_visit.items() if "Copy" not in k})
            if not second_visit["overlayHidden"]:
                failures.append("First-run overlay reappeared on second visit")
            if not all([second_visit["hasMinimap"], second_visit["hasCompass"], second_visit["hasReset"], second_visit["hasObjChip"]]):
                failures.append("Existing HUD feature missing on second visit")
            if "Hold E" not in second_visit["helpCopy"] or "hold E" not in second_visit["carryCopy"]:
                failures.append("Stale non-hold instructions found in help modal or carry tray")

            # ---- Phase 1: UX-09 Hold-to-pickup checks ----
            prompt_text = walk_until(
                page,
                [("w", 1600), ("a", 950), ("w", 400), ("a", 500), ("d", 250), ("w", 250)],
                lambda t: "Hold to pick" in t,
            )
            print("REACHED_BOOK_PROMPT", prompt_text)
            if not prompt_text:
                failures.append("Could not reach a shelf book prompt ('Hold to pick') during walk test")
            else:
                # 1) Short hold (< 0.3s): progress cue appears & fills, release cancels with no pickup
                page.keyboard.down("e")
                mid_hold = {"holding": "false", "pct": 0, "hasClass": False, "carry": "0/5"}
                for _ in range(4):
                    page.wait_for_timeout(30)
                    mid_hold = page.evaluate(
                        """() => {
                            const p = document.querySelector('#interact-prompt');
                            return {
                                holding: p.getAttribute('data-holding'),
                                pct: Number(p.getAttribute('data-hold-pct') || '0'),
                                hasClass: p.classList.contains('is-holding'),
                                carry: (document.querySelector('#carry-count')||{}).textContent || '',
                            };
                        }"""
                    )
                    if mid_hold["pct"] > 0:
                        break
                page.keyboard.up("e")
                page.wait_for_timeout(200)
                after_short = page.evaluate(
                    """() => {
                        const p = document.querySelector('#interact-prompt');
                        return {
                            holding: p.getAttribute('data-holding'),
                            pct: Number(p.getAttribute('data-hold-pct') || '0'),
                            hasClass: p.classList.contains('is-holding'),
                            carry: (document.querySelector('#carry-count')||{}).textContent || '',
                        };
                    }"""
                )
                print("SHORT_HOLD_MID", mid_hold)
                print("SHORT_HOLD_AFTER", after_short)
                if mid_hold["holding"] != "true" or not mid_hold["hasClass"] or mid_hold["pct"] <= 0:
                    failures.append(f"Hold progress cue did not activate/fill during short hold: {mid_hold}")
                if after_short["carry"] != "0/5":
                    failures.append(f"Short press (<0.3s) picked up a book! carry={after_short['carry']}")
                if after_short["holding"] != "false" or after_short["hasClass"] or after_short["pct"] != 0:
                    failures.append(f"Hold state/progress cue did not reset after early release: {after_short}")

                # 2) Full hold (>= 0.3s) MUST pick up
                page.keyboard.down("e")
                picked = False
                max_pct = 0
                for _ in range(18):
                    page.wait_for_timeout(100)
                    snap = page.evaluate(
                        """() => ({
                            pct: Number(document.querySelector('#interact-prompt').getAttribute('data-hold-pct') || '0'),
                            carry: (document.querySelector('#carry-count')||{}).textContent || '',
                        })"""
                    )
                    max_pct = max(max_pct, snap["pct"])
                    if snap["carry"] == "1/5":
                        picked = True
                        break
                page.keyboard.up("e")
                print("FULL_HOLD_RESULT", {"picked": picked, "maxPctSeen": max_pct})
                if not picked:
                    failures.append("Full hold (>=0.3s) did NOT pick up the book")
                if max_pct <= 0:
                    failures.append("Progress percentage never rose above 0 during full hold")

            # ---- Near-desk instant borrow modal check ----
            page.click("#reset-pos-btn")
            page.wait_for_timeout(250)
            desk_prompt = walk_until(
                page,
                [("w", 3200), ("w", 1200), ("w", 1200), ("w", 1000)],
                lambda t: "Librarian" in t or "Borrow" in t,
            )
            print("REACHED_DESK_PROMPT", desk_prompt)
            if not desk_prompt:
                failures.append("Could not reach Librarian Desk prompt")
            else:
                # Single instant tap of E opens borrow modal immediately (NO hold!)
                page.keyboard.press("e")
                page.wait_for_timeout(200)
                desk_modal_open = page.evaluate(
                    "() => !document.querySelector('#borrow-modal').hidden"
                )
                print("DESK_INSTANT_MODAL", desk_modal_open)
                if not desk_modal_open:
                    failures.append("Pressing E near Librarian Desk did not open borrow modal instantly")

            # Verify borrow flow end-to-end via API
            borrow = page.evaluate(
                """async () => {
                    const boot = window.__LIBRARY_3D__;
                    const cat = await fetch(boot.apiBooksUrl, {credentials:'same-origin'}).then(r => r.json());
                    const b = cat.books[0];
                    const res = await fetch(boot.apiBorrowUrl, {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json', Accept: 'application/json'},
                        credentials: 'same-origin',
                        body: JSON.stringify({csrf_token: boot.csrfToken, items: [{book_id: b.id}]})
                    });
                    return {status: res.status, data: await res.json()};
                }"""
            )
            print("BORROW_API", {"status": borrow["status"], "ok": borrow["data"].get("ok"), "succeeded": borrow["data"].get("succeeded")})
            if borrow["status"] != 200 or not borrow["data"].get("ok"):
                failures.append(f"Borrow API check failed: {borrow}")

            real_errs = [e for e in errs if "fonts.googleapis.com" not in e and "fonts.gstatic.com" not in e]
            print("CONSOLE_ERRORS", len(real_errs), real_errs[:5])
            print("PAGE_ERRORS", len(pageerrors), pageerrors[:5])
            if real_errs:
                failures.append(f"Console errors: {real_errs}")
            if pageerrors:
                failures.append(f"Page errors: {pageerrors}")

            browser.close()
    finally:
        server.shutdown()
        server.server_close()
        shutil.rmtree(tmp_dir, ignore_errors=True)

    if failures:
        print("\nVERIFICATION FAILED:")
        for f in failures:
            print("  -", f)
        sys.exit(1)

    print("\nALL UX-09 & UX-01/03 LIVE CHECKS PASSED!")


if __name__ == "__main__":
    main()
