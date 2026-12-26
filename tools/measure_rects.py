#!/usr/bin/env python3
"""Measure the book-page CSS3D panels' on-screen rects after settle."""
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
    pg = b.new_page(viewport={"width": 960, "height": 540})
    pg.goto("http://127.0.0.1:5000/login?debug=1", wait_until="load", timeout=60000)
    pg.wait_for_function("() => !!(window.__bookshelf && window.__bookshelf.timeline)", timeout=60000)
    pg.evaluate("() => { const tl = window.__bookshelf.timeline; tl.progress(1); }")
    pg.wait_for_timeout(700)
    out = pg.evaluate(
        "() => { const sz = (sel) => { const el = document.querySelector(sel); "
        "if (!el) return null; const r = el.getBoundingClientRect(); "
        "return {x:r.x|0,y:r.y|0,w:r.width|0,h:r.height|0}; }; "
        "return { panels: document.querySelectorAll('.right-page,.left-page').length, "
        "right: sz('.right-page'), left: sz('.left-page'), "
        "formInRight: !!(document.querySelector('.right-page form.login-form')), "
        "viewW: window.innerWidth, viewH: window.innerHeight }; }"
    )
    print("MEASURE", out)
    b.close()
