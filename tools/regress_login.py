#!/usr/bin/env python3
"""Playwright regression tests for the /login 3D bootstrap (cheap settings).

i) normal load: zero console errors/pageerrors, html.scene-active, form in
   the DOM first, then after timeline.progress(1) + a couple of frames the
   form is inside the right page panel.
ii) forced WebGL failure (getContext -> null): html.no3d and the card still
   contains a[name=username].

Run (background, no real-time playback):
    timeout 90 ./.venv/bin/python tools/regress_login.py > /tmp/regress.log 2>&1 &
"""
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:5000/login"
ARGS = ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"]


def new_page(p, init_script=None):
    b = p.chromium.launch(headless=True, args=ARGS)
    page = b.new_page(viewport={"width": 960, "height": 540}, device_scale_factor=1)
    if init_script:
        page.add_init_script(init_script)
    return b, page


def test_normal(p):
    errs = []
    pageerrs = []
    b, page = new_page(p)
    page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: pageerrs.append(str(e)))
    page.goto(BASE, wait_until="load", timeout=60000)
    page.wait_for_timeout(1500)

    state1 = page.evaluate(
        """() => ({
            sceneActive: document.documentElement.classList.contains('scene-active'),
            hasUsername: !!document.querySelector('input[name=username]'),
        })"""
    )

    # Force the settle beat, then allow ~2 animation frames.
    page.evaluate(
        """() => {
            const tl = window.__bookshelf && window.__bookshelf.timeline;
            if (tl) tl.progress(1);
        }"""
    )
    page.wait_for_timeout(300)

    state2 = page.evaluate(
        """() => ({
            formInRight: !!document.querySelector('.right-page form.login-form'),
            formInCard: !!document.querySelector('.login-card form.login-form'),
        })"""
    )

    print("[i] state@load", state1)
    print("[i] state@settle", state2)
    print("[i] consoleErrors", len(errs), "pageErrors", len(pageerrs))
    for e in errs:
        print("[i] console:", e)
    for e in pageerrs:
        print("[i] pageerror:", e)
    b.close()
    return state1, state2, errs, pageerrs


def test_force_webgl_fail(p):
    errs = []
    pageerrs = []
    init = "HTMLCanvasElement.prototype.getContext = () => null;"
    b, page = new_page(p, init_script=init)
    page.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: pageerrs.append(str(e)))
    page.goto(BASE, wait_until="load", timeout=60000)
    page.wait_for_timeout(1500)

    state = page.evaluate(
        """() => ({
            no3d: document.documentElement.classList.contains('no3d'),
            sceneActive: document.documentElement.classList.contains('scene-active'),
            cardHasUsername: !!document.querySelector('.login-card input[name=username]'),
            cardHasPassword: !!document.querySelector('.login-card input[name=password]'),
            cardHasButton: !!document.querySelector('.login-card .seal-btn'),
            cardHasTitle: (document.querySelector('.login-card .login-title')||{}).textContent || null,
            cardInnerHTML: document.querySelector('.login-card') ? document.querySelector('.login-card').innerHTML.length : -1,
        })"""
    )
    print("[ii] state", state)
    print("[ii] consoleErrors", len(errs), "pageErrors", len(pageerrs))
    for e in errs:
        print("[ii] console:", e)
    for e in pageerrs:
        print("[ii] pageerror:", e)
    b.close()
    return state, errs, pageerrs


def test_teardown_recovery(p):
    """After settle (form moved into the 3D panel), a forced fallback must
    restore the form to the card and tear down the 3D roots."""
    b, page = new_page(p)
    page.goto(BASE, wait_until="load", timeout=60000)
    page.wait_for_timeout(1000)
    page.evaluate("() => { const tl = window.__bookshelf && window.__bookshelf.timeline; if (tl) tl.progress(1); }")
    page.wait_for_timeout(200)
    before = page.evaluate("() => !!document.querySelector('.right-page form.login-form')")
    page.evaluate("() => window.dispatchEvent(new ErrorEvent('error', { message: 'forced fallback' }))")
    page.wait_for_timeout(300)
    after = page.evaluate(
        "() => ({\n"
        "  no3d: document.documentElement.classList.contains('no3d'),\n"
        "  sceneActive: document.documentElement.classList.contains('scene-active'),\n"
        "  formInCard: !!document.querySelector('.login-card form.login-form'),\n"
        "  formInRight: !!document.querySelector('.right-page form.login-form'),\n"
        "  panelsLeft: document.querySelectorAll('.right-page,.left-page').length,\n"
        "  canvasLeft: document.querySelectorAll('#bookshelf-3d canvas').length,\n"
        "})"
    )
    print("[iii] formInRightBeforeFallback", before)
    print("[iii] afterFallback", after)
    b.close()
    return before, after


def main():
    with sync_playwright() as p:
        s1, s2, errs, pge = test_normal(p)
        s3, errs2, pge2 = test_force_webgl_fail(p)
        b3, a3 = test_teardown_recovery(p)

        ok = True
        if not (s1.get("sceneActive") and s1.get("hasUsername")):
            ok = False
            print("FAIL i: expected scene-active + form in DOM at load")
        if not (s2.get("formInRight")):
            ok = False
            print("FAIL i: form not inside right page panel after settle")
        if errs or pge:
            ok = False
            print("FAIL i: unexpected console/page errors")
        if not (s3.get("no3d") and not s3.get("sceneActive")):
            ok = False
            print("FAIL ii: expected no3d and no scene-active")
        if not s3.get("cardHasUsername"):
            ok = False
            print("FAIL ii: card missing username input")
        if not b3:
            ok = False
            print("FAIL iii: form was not in right panel before fallback")
        if not (a3.get("formInCard") and a3.get("no3d") and not a3.get("sceneActive")):
            ok = False
            print("FAIL iii: form not restored to card / no3d not set")
        if a3.get("formInRight") or a3.get("panelsLeft") or a3.get("canvasLeft"):
            ok = False
            print("FAIL iii: 3D roots or panel form left behind")
        print("REGRESSION", "PASS" if ok else "FAIL")


if __name__ == "__main__":
    main()
