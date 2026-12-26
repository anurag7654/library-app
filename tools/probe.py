#!/usr/bin/env python3
"""Tiny probe: dump the served login HTML's csrf + probe the live DOM state."""
import sys, urllib.request, re
from playwright.sync_api import sync_playwright

def served_csrf():
    html = urllib.request.urlopen("http://127.0.0.1:5000/login", timeout=10).read().decode()
    m = re.search(r'name="csrf_token" value="([^"]*)"', html)
    return (m.group(1) if m else None), ("input[name=csrf_token]" in html)

def live_dom():
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
        pg = b.new_page(viewport={"width": 960, "height": 540})
        pg.goto("http://127.0.0.1:5000/login?debug=1", wait_until="load", timeout=60000)
        pg.wait_for_function("() => !!(window.__bookshelf && window.__bookshelf.timeline)", timeout=60000)
        pg.evaluate("() => { const tl = window.__bookshelf.timeline; tl.progress(1); }")
        pg.wait_for_timeout(500)
        out = pg.evaluate(
            "() => ({"
            " panels: document.querySelectorAll('.right-page,.left-page').length,"
            " rp: !!document.querySelector('.right-page'),"
            " lp: !!document.querySelector('.left-page'),"
            " formInRight: !!(document.querySelector('.right-page form.login-form')),"
            " no3d: document.documentElement.className,"
            " csrfVal: (document.querySelector('input[name=csrf_token]')||{}).value,"
            " hints: (document.querySelector('.hero-hint')||{}).style ? document.querySelector('.hero-hint').style.display : 'n/a',"
            " css3dlayer: (document.querySelector('.form-panel')||{}).style ? document.querySelector('.form-panel').style.display : 'n/a',"
            " });"
        )
        errs = []
        pg.on("console", lambda m: errs.append(m.text) if m.type=="error" else None)
        pg.wait_for_timeout(200)
        b.close()
        return out, errs

if __name__ == "__main__":
    s, hasform = served_csrf()
    print(f"SERVED csrf={s!r} has_token_input={hasform}")
    dom, errs = live_dom()
    print("LIVE_DOM", dom)
    print("CONSOLE_ERRORS", errs)
