// main.js — bootstrap for the "Living Bookshelf" login. It decides whether
// WebGL is available (and motion is not reduced), then wires the scene, the
// shelf and the hero book together into one render loop. It also owns the
// global lifecycle: rAF cleanup, tab-hidden pause, debounced resize and the
// preloader fade-out. If WebGL is missing or motion is reduced we simply stop
// here — the CSS parchment form (already in the HTML) stays usable, and
// fallback.js takes over the reduced/no-WebGL paths.

import * as THREE from 'three';
import { createScene } from './scene.js';
import { createShelf } from './shelf.js';
import { createHeroBook } from './heroBook.js';
import { createTimeline } from './timeline.js';
import { createPageBlock } from './pages.js';
import { createFormPanel } from './formPanel.js';

const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Set once createFormPanel succeeds. Used to restore the live form to the
// parchment card on any fallback/pagehide, so the card is never stranded
// without its fields.
let activeFormPanel = null;

// If any part of the 3D bootstrap fails, drop to the static parchment form
// (html.no3d) so the page can never sit stuck on a blank screen. This also
// covers module-load failures (import errors) that surface as uncaught
// errors/rejections before the 3D block even runs.
function fallbackToParchment(cause) {
  // Restore the form FIRST (it may have been moved into the 3D right page),
  // then tear down the 3D chrome, so the card is always left usable.
  if (activeFormPanel && typeof activeFormPanel.restoreForm === 'function') {
    try { activeFormPanel.restoreForm(); } catch (_) { }
  }
  console.error('[bookshelf] 3D unavailable:', cause, cause && cause.stack);
  document.documentElement.classList.remove('scene-active');
  document.documentElement.classList.add('no3d');
  document.body.classList.remove('intro-running', 'hero-hover', 'low-tier');
  const pl = document.getElementById('book-preloader');
  if (pl) pl.classList.add('is-hidden');
  const hint = document.querySelector('.hero-hint');
  if (hint) hint.style.display = 'none';
  const skip = document.querySelector('.intro-skip');
  if (skip) skip.style.display = 'none';
  const box = document.getElementById('bookshelf-3d');
  if (box) {
    box.querySelectorAll('canvas').forEach((cv) => cv.remove());
    const fp = box.querySelector('.form-panel');
    if (fp) fp.remove();
  }
}
window.addEventListener('error', (e) => fallbackToParchment((e && e.message) || e));
window.addEventListener('unhandledrejection', (e) => fallbackToParchment((e && e.reason) || e));

function webglAvailable() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2') ||
      document.createElement('canvas').getContext('webgl');
    return !!gl;
  } catch {
    return false;
  }
}

// If we cannot do 3D, leave the DOM card as-is (form still works).
// When we cannot do 3D, put focus straight on the username field so keyboard
// and screen-reader users are never lost (the phantom autofocus is removed
// from the template, so this is the only place that grabs focus in fallback).
if (!webglAvailable() || prefersReduced) {
  document.documentElement.classList.add('no3d');
  const u = document.getElementById('username');
  if (u) u.focus();
} else {
  try {
    const container = document.getElementById('bookshelf-3d');
    const heroAlive = { v: true };

    // ---- Quality tier + optional debug overlay -----------------------------
    const params = new URLSearchParams(location.search);
    const wantDebug = params.get('debug') === '1';
    let tier = 'high';
    const frameTimes = [];
    const MAX_SAMPLE = 60;
    let lastSpent = 0;

    const debugEl = wantDebug ? (() => {
      const el = document.createElement('div');
      el.id = 'debug-overlay';
      el.style.cssText = [
        'position:fixed', 'top:12px', 'left:12px', 'z-index:99',
        'font:12px/1.5 ui-monospace,monospace', 'color:#c9a24b',
        'background:rgba(20,13,8,0.75)', 'padding:8px 12px',
        'border-radius:8px', 'pointer-events:none', 'opacity:0.9'
      ].join(';');
      document.body.appendChild(el);
      return el;
    })() : null;

    function applyLowTier() {
      tier = 'low';
      studio.renderer.shadowMap.enabled = false;
      studio.renderer.setPixelRatio(1);
      studio.dust.visible = false;
      document.body.classList.add('low-tier');
    }

    const studio = createScene(container);
    const shelf = createShelf(studio.scene);
    const hero = createHeroBook();
    studio.scene.add(hero.group);

    const pages = createPageBlock(hero);
    const formPanel = createFormPanel({ hero, pages, scene: studio.scene, camera: studio.camera, container });
    activeFormPanel = formPanel;

    // 3D is live: hide the DOM parchment card (only shown under .no3d).
    document.documentElement.classList.add('scene-active');

    // ---- Hover interaction on the hero book -------------------------------
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2(10, 10); // offscreen until first move
    let isHover = false;

    function updatePointer(e) {
      const r = container.getBoundingClientRect();
      pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    }
    function hoverTick() {
      ray.setFromCamera(pointer, studio.camera);
      const hits = ray.intersectObject(hero.group, true);
      const nowHover = hits.length > 0;
      if (nowHover !== isHover) {
        isHover = nowHover;
        hero.setHover(nowHover);
        document.body.classList.toggle('hero-hover', nowHover);
      }
    }

    window.addEventListener('pointermove', updatePointer, { passive: true });

    // ---- Intro timeline (PULL → PRESENT → OPEN) -----------------------------
    // One GSAP master timeline; all timings/easings live in timeline.js. Until
    // M4 these three beats end with the book open in front of the camera.
    const tl = createTimeline({ hero, shelf, pages, formPanel, camera: studio.camera });
    // M5: on a server-validated login, play the success cinematic (seal stamp
    // + camera push) before navigating to the safe redirect.
    formPanel.setLoginSuccess((redirect) => {
      tl.playSuccess(() => { window.location.href = redirect; });
    });
    // Phase state machine — the single source of truth for what the UI may do.
    // 'idle' → 'playing' → 'settled' → 'submitting' → 'success'. The intro may
    // start ONLY from 'idle'; the debug Replay is the only code allowed to
    // return to 'idle' and restart the timeline. All other user input (form
    // submit, panel clicks) can never reach the intro trigger.
    let phase = 'idle';

    // Disable every hero/interaction affordance once the journey begins, so
    // nothing fights the timeline or leaks a second start (bug: clicking the
    // wax-seal button after settle replayed the intro).
    function disableHeroInteractions() {
      // (b) fully disable the hidden hero button.
      const hb = document.querySelector('.hero-open-btn');
      if (hb) {
        hb.hidden = true;
        hb.disabled = true;
        hb.tabIndex = -1;
        hb.setAttribute('aria-hidden', 'true');
        hb.style.pointerEvents = 'none';
        hb.style.display = 'none';
      }
      // (c) freeze the hero book (no idle bob / hover slide / glow).
      hero.state.animating = true;
      hero.setHover(false);
      document.body.classList.remove('hero-hover');
      // (d) let all pointer events fall through the WebGL stage.
      container.style.pointerEvents = 'none';
      document.body.classList.add('intro-running');
    }

    function startIntro(ev) {
      console.debug('[intro] start requested', ev && ev.type, ev && ev.target, 'phase=', phase);
      if (phase !== 'idle') return;
      phase = 'playing';
      disableHeroInteractions();
      tl.restart();
    }
    function finishIntro() {
      if (phase === 'playing') phase = 'settled';
      document.body.classList.remove('intro-running');
    }
    tl.eventCallback('onComplete', finishIntro);

    // Click target #1: transparent hero <button> (keyboard / screen-reader).
    document.querySelector('.hero-open-btn')?.addEventListener('click', (e) => startIntro(e));

    // Click target #2: direct raycast on the hero book mesh.
    function onIntroClick(e) {
      if (phase !== 'idle') return;
      // Click guard: ignore any event that originates inside the panels/forms/
      // controls — those belong to the login form, not the intro trigger.
      if (e.composedPath && e.composedPath().some((n) =>
        n && typeof n.matches === 'function' && n.matches('.auth-widget, .auth-tabs, .left-page, .right-page, .login-form, .register-form, .otp-form, form, button, input, label, a, [data-panel]'))) return;
      // Touch/coarse pointers have no hover, so always allow the tap to pull
      // the book on mobile; on fine pointers require hover to avoid accidents.
      const coarse = (e && e.pointerType === 'touch') ||
        window.matchMedia('(pointer: coarse)').matches;
      if (!coarse && !isHover) return;
      startIntro(e);
    }
    window.addEventListener('pointerdown', onIntroClick);

    // Skip: jump straight to the settled/open end state. Reduced-motion is
    // handled upstream by never starting WebGL at all (html.no3d).
    document.querySelector('.intro-skip')?.addEventListener('click', () => {
      if (phase === 'playing') return;
      phase = 'settled';
      disableHeroInteractions();
      tl.progress(1);
      finishIntro();
    });

    // Debug-only: scrubbable timeline + replay (visible under ?debug=1).
    if (wantDebug) {
      const ctl = document.createElement('div');
      ctl.id = 'debug-controls';
      ctl.innerHTML =
        '<label for="dbg-scrub">scrub</label>' +
        '<input id="dbg-scrub" type="range" min="0" max="1000" value="0">' +
        '<button type="button" id="dbg-replay">Replay</button>';
      document.body.appendChild(ctl);
      const scrub = ctl.querySelector('#dbg-scrub');
      const replay = ctl.querySelector('#dbg-replay');
      scrub.addEventListener('input', () => {
        if (phase !== 'playing') tl.progress(Number(scrub.value) / 1000);
      });
      replay.addEventListener('click', () => {
        // Replay is the only path allowed to restart the timeline: we return to
        // 'idle' (from 'settled') so the intro can begin again.
        console.debug('[intro] replay requested', 'phase=', phase);
        if (phase === 'playing') return;
        phase = 'idle';
        startIntro();
      });
    }

    // ---- Render loop --------------------------------------------------------
    let running = true;
    let raf = 0;
    let frameStart = performance.now();

    function frame() {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      const now = performance.now();
      const dt = Math.min((now - frameStart) / 1000, 0.05); // clamp tab-return jumps
      frameStart = now;

      studio.tick();
      if (phase === 'idle') hoverTick();
      hero.update(dt);
      studio.render();
      formPanel.render(); // keep the DOM form pixel-locked to the book page

      // Frame-time sampling for auto quality tiering.
      lastSpent = performance.now() - now;
      if (frameTimes.length < MAX_SAMPLE) {
        frameTimes.push(lastSpent);
        if (frameTimes.length === MAX_SAMPLE) {
          const avg = frameTimes.reduce((a, b) => a + b, 0) / MAX_SAMPLE;
          if (avg > 20) applyLowTier();
        }
      }

      // ~2Hz debug overlay update.
      if (debugEl) {
        if (!frame._dbgAt || now - frame._dbgAt > 500) {
          frame._dbgAt = now;
          const avgFrame = lastSpent;
          const fps = Math.max(1, Math.round(1000 / Math.max(avgFrame, 0.1)));
          debugEl.textContent =
            `fps ${fps} · frame ${Math.round(avgFrame * 10) / 10}ms · tier ${tier}`;
        }
      }
    }

    // Pause when the tab is hidden (saves battery, avoids weird rAF frame times).
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(raf);
      } else {
        running = true;
        frameStart = performance.now();
        raf = requestAnimationFrame(frame);
      }
    });

    // Preloader fades once the first frame has rendered.
    function hidePreloader() {
      const pl = document.getElementById('book-preloader');
      if (pl) pl.classList.add('is-hidden');
    }
    studio.renderer.setAnimationLoop ? null : null;
    frame();
    // wait for the first frame then fade the preloader
    requestAnimationFrame(() => requestAnimationFrame(hidePreloader));

    // Cleanup on leave (Safari sometimes keeps the page alive; be tidy).
    window.addEventListener('pagehide', () => {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', updatePointer);
      if (activeFormPanel) { try { activeFormPanel.restoreForm(); } catch (_) { } }
      hero.dispose();
      studio.dispose();
      heroAlive.v = false;
    });

    // Expose for later milestones (timeline.js will drive the hero book).
    window.__bookshelf = { studio, hero, shelf, heroAlive, timeline: tl };
  } catch (err) {
    fallbackToParchment(err);
  }
}
