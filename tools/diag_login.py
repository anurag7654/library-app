#!/usr/bin/env python3
"""Diagnose the /login 3D/bootstrap regression with Playwright.

Captures console errors/warnings, page errors (with stack), and failed
requests. Reports the DOM state: whether the username input exists and its
ancestor chain, and the fallback card's innerHTML length.

Use (background, cheap settings, no real-time playback):

    timeout 60 ./.venv/bin/python tools/diag_login.py > /tmp/diag.log 2>&1 &
"""
import sys
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:5000/login"


def main():
    captured = {"console": [], "pageerrors": [], "requestfailed": []}

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"],
        )
        page = browser.new_page(
            viewport={"width": 960, "height": 540},
            device_scale_factor=1,
        )

        def on_console(msg):
            if msg.type in ("error", "warning"):
                loc = msg.location  # dict: url, lineNumber, columnNumber
                captured["console"].append(
                    f"[{msg.type}] {msg.text} @ {loc.get('url')}:"
                    f"{loc.get('lineNumber')}:{loc.get('columnNumber')}"
                )

        def on_pageerror(err):
            captured["pageerrors"].append(f"{err}")

        def on_requestfailed(req):
            captured["requestfailed"].append(
                f"{req.url} :: {req.failure}"
            )

        page.on("console", on_console)
        page.on("pageerror", on_pageerror)
        page.on("requestfailed", on_requestfailed)

        page.goto(BASE, wait_until="load", timeout=60000)
        page.wait_for_timeout(4000)

        state = page.evaluate(
            """() => {
                const card = document.querySelector('.login-card');
                const u = document.querySelector('input[name=username]');
                const chain = [];
                if (u) {
                    let n = u;
                    while (n && n !== document.documentElement) {
                        chain.push(
                            n.tagName.toLowerCase() +
                            (n.className && typeof n.className === 'string'
                                ? '.' + n.className.trim().replace(/\\s+/g, '.') : '')
                        );
                        n = n.parentNode;
                    }
                    chain.push('html');
                }
                return {
                    className: document.documentElement.className,
                    usernameExists: !!u,
                    ancestorChain: chain,
                    cardInnerHTML: card ? card.innerHTML.length : -1,
                    formInCard: !!(card && card.querySelector('form.login-form')),
                };
            }"""
        )

        print("RESULT", state)
        print("--- console errors/warnings ---")
        for e in captured["console"]:
            print(e)
        print("--- pageerrors (with stack) ---")
        for e in captured["pageerrors"]:
            print(e)
        print("--- requestfailed ---")
        for e in captured["requestfailed"]:
            print(e)
        print("counts", {k: len(v) for k, v in captured.items()})

        browser.close()


if __name__ == "__main__":
    main()
