#!/usr/bin/env python3
"""Cheap M4 end-state verification harness (dev-only).

Mirrors tools/probe.py, which is the trusted measurement: it seeks the master
timeline straight to the settle (progress(1)), waits ~500ms for the
CSS3DRenderer to append the panel elements, then measures their bounding
rects and the beige fraction. Also performs a real fetch-based login against
the server-rendered form to prove the 3D form posts correctly.

Run: .venv/bin/python tools/verify_m4.py
"""
import os
import sys
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:5000/login?debug=1"
SHOTS = "/tmp/shots"
os.makedirs(SHOTS, exist_ok=True)


def beige_fraction(img):
    w, h = img.size
    px = img.load()
    beige = 0
    sampled = 0
    for y in range(0, h, 4):
        for x in range(0, w, 4):
            sampled += 1
            r, g, b = px[x, y][:3]
            if abs(r - 244) < 28 and abs(g - 233) < 28 and abs(b - 208) < 28:
                beige += 1
    return beige / max(sampled, 1)


def main():
    from PIL import Image
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(
            args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"],
        )
        page = browser.new_page(viewport={"width": 960, "height": 540})
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

        page.goto(BASE, wait_until="load", timeout=60000)
        page.wait_for_function(
            "() => !!(window.__bookshelf && window.__bookshelf.timeline)",
            timeout=60000,
        )
        total = page.evaluate("() => window.__bookshelf.timeline.duration()")
        print(f"timeline duration = {total:.2f}s")

        # seek straight to the settle (proven approach)
        page.evaluate("() => { const tl = window.__bookshelf.timeline; tl.pause(); tl.progress(1); }")
        # wait for the CSS3DRenderer to append the panel elements (poll, not a
        # fixed sleep) so we never measure a not-yet-attached state
        try:
            page.wait_for_function(
                "() => document.querySelectorAll('.right-page,.left-page').length >= 2",
                timeout=6000,
            )
        except Exception:
            print("WARN: panels never attached within 6s")
        page.wait_for_timeout(200)
        page.screenshot(path=f"{SHOTS}/t_end.png")
        rects = page.evaluate(
            "() => { const out = {}; "
            "['.right-page', '.left-page'].forEach((sel, i) => { "
            "  const el = document.querySelector(sel); "
            "  if (el) { const r = el.getBoundingClientRect(); "
            "    out[i] = {x:r.x|0, y:r.y|0, w:r.width|0, h:r.height|0}; } "
            "}); "
            "out.panels = document.querySelectorAll('.right-page,.left-page').length; "
            "const hint = document.querySelector('.hero-hint'); "
            "if (hint) out.hintVisible = getComputedStyle(hint).display !== 'none'; "
            "const skip = document.querySelector('.intro-skip'); "
            "if (skip) out.skipVisible = getComputedStyle(skip).display !== 'none'; "
            "const card = document.querySelector('.login-card'); "
            "if (card) out.cardHidden = getComputedStyle(card).display === 'none'; "
            "return out; }"
        )
        img = Image.open(f"{SHOTS}/t_end.png").convert("RGB")
        frac = beige_fraction(img)
        print(
            f"end screen={img.size} beige_frac={frac:.3f} "
            f"left={rects.get(1)} right={rects.get(0)} "
            f"hint_visible={rects.get('hintVisible')} skip_visible={rects.get('skipVisible')} "
            f"fallback_card_hidden={rects.get('cardHidden')}"
        )

        # ---- real login flow via the server-rendered form's CSRF ----
        print("\n— live login flow (server form CSRF) —")
        token = page.evaluate(
            "() => { const i = document.querySelector('form.login-form input[name=csrf_token]'); "
            "return i ? i.value : null; }"
        )
        print(f"csrf token present: {bool(token)}")
        ok = page.evaluate(
            "(csrf) => { return fetch('/login', { method:'POST', "
            "headers:{'Accept':'application/json'}, "
            "body: new URLSearchParams({ username:'tester', password:'tester-pass', "
            "csrf_token: csrf }) }).then(r => r.json()); }",
            token,
        )
        print(f"login JSON response: ok={ok.get('ok')} redirect={ok.get('redirect')} error={ok.get('error')}")
        browser.close()

    print("\n=== console errors ===")
    for e in errors:
        print("  ", e)
    print(f"total console errors: {len(errors)}")
    return 0 if not errors else 1


if __name__ == "__main__":
    sys.exit(main())
