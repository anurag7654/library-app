# GSD Plan — Remaining UX Items (3D Library)

> Status: `completed` · Runtime: `antigravity` · Project: LibraryManagementSystem
> Source: coordinated review of UX-01 → UX-10 (see `README.md` §15 & earlier agent review).
> This file is meant to be fed into `/gsd-plan` / `executing-plans`; each task has acceptance criteria and a verification step.

## Goal
Complete the last two approved-but-unimplemented UX items from the coordinator review:
- **UX-09** — Hold-to-pickup (short press ≈0.3s) for picking books, replacing the current instant click/E pickup.
- **UX-01 + UX-03 (merged)** — First-run static overlay: objective + full key-hints (replaces the small bottom-right legend), once, then never again.

Scope-shield: do NOT touch verified working features (minimap, compass, reset, desk label, borrow flow, failure tones).

---

## Phase 1 — UX-09: Hold-to-pickup

### Task 1.1 — Gate pickup behind a short hold
- File: `static/js/library3d/main.js`
- Current behavior: `triggerPrimaryAction()` -> `pickUpBook(targetedBook)` fires instantly on click/E.
- Change: when `targetedBook` is set, begin a `holdStartTime` timer on pointer/E press; fire `pickUpBook` only after `holdDuration = 0.3s` (E) / `0.4s` (click drag semantics). Release before threshold cancels the hold.
- Must NOT apply while `nearDesk` (borrow modal path unchanged) or while any `flyingAnims` is in `pickup`/`return` flight (no double pickup).
- Acceptance: holding <0.3s does nothing; holding ≥0.3s picks up; pressing near desk still opens borrow modal instantly.

### Task 1.2 — Visual hold-progress cue
- File: `static/js/library3d/main.js` + `static/css/library3d.css`
- Draw a small radial/border progress on the HUD prompt or the hovered book while holding.
- Acceptance: cue appears on press and fills over 0.3s; resets on release.

### Task 1.3 — UX-09 regression check
- Reuse `tools/check_3d.py` pattern.
- Acceptance: 0 console errors, 0 page errors, pickup still works end-to-end (borrow path intact).

---

## Phase 2 — UX-01/03: First-run static overlay

### Task 2.1 — Overlay markup + styles
- Files: `templates/library_3d.html`, `static/css/library3d.css`
- Add an overlay `<div id="first-run-overlay">` containing: welcome heading, objective line, the compact controls grid (WASD/Shift/Drag/E/B), and a "Got it — begin" button.
- Hidden by default; shown only when shown.

### Task 2.2 — Show-once persistence
- File: `static/js/library3d/main.js`
- Use `localStorage` key (e.g. `folio3d.firstRun`) — if absent, show overlay and pause scene input; on "begin", set flag, hide overlay, resume.
- Acceptance: first visit shows overlay; second visit does not; scene input is blocked while overlay is up.

### Task 2.3 — UX-01/03 regression check
- Reuse `tools/check_3d.py` pattern.
- Acceptance: overlay present on fresh profile, absent on repeat; 0 console/page errors; existing HUD features untouched.

---

## Verification before completion (required for BOTH phases)
1. `pytest tests/test_library_3d.py` — all 6 pass.
2. Live browser (Playwright, `tools/check_3d.py` pattern): 0 console errors, 0 page errors, WebGL fallback not triggered.
3. Manual: pickup-with-hold feels responsive (not slow); first-run overlay appears exactly once.

## Definition of done
- Both phases merged into `main.js`/HTML/CSS with minimal diffs.
- Regression suite green; live browser clean.
- Remove this plan's `proposed` status → `completed` in the tracker.
