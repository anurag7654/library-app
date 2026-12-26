// formPanel.js — syncs the real login DOM (the two pages of the book) onto
// the 3D scene via CSS3DRenderer. We chose CSS3DRenderer over a hand-rolled
// matrix3d overlay because it tracks the WebGL camera natively (so the form
// stays pixel-locked to the book page through every camera move) while the
// inputs remain genuine DOM: password managers, tab order, aria-live and
// :focus all work.
//
// Key correctness detail: we do NOT hard-code panel positions or parent the
// panels to the animated group. CSS3DObjects sit at world scale (CSS px = world
// units), and the hero group moves under GSAP (its scale changes 1â†’1.6), so a
// static local offset/scale would drift away from the book. Instead the two
// panels live as children of the scene and are re-synced every frame from the
// page block's live world matrix.
import * as THREE from 'three';
import { CSS3DRenderer, CSS3DObject } from 'three/addons/CSS3DRenderer.js';

export function createFormPanel({ hero, pages, scene, camera, container }) {
  const renderer = new CSS3DRenderer();
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.domElement.style.position = 'absolute';
  renderer.domElement.style.top = '0';
  renderer.domElement.style.left = '0';
  renderer.domElement.style.pointerEvents = 'none'; // the scene beneath keeps mouse
  renderer.domElement.classList.add('form-panel');
  container.appendChild(renderer.domElement);

  // The real, server-rendered <form> lives in templates/login.html (the
  // fallback card). We MOVE that node into the right page — but ONLY lazily,
  // at the moment the panels first become visible (SETTLE). Until then the
  // form stays in the parchment card, so any failure before the book opens
  // leaves the card fully usable. We record the original parent and drop a
  // placeholder comment so restoreForm() can always put the form back.
  const cardForm = document.querySelector('form.login-form');
  const originalParent = cardForm ? cardForm.parentNode : null;
  const placeholder = cardForm && originalParent
    ? document.createComment('login-form-temporarily-moved')
    : null;
  if (placeholder) originalParent.insertBefore(placeholder, cardForm);
  let formMounted = false;

  const rightEl = document.createElement('div');
  rightEl.className = 'right-page';
  // Dedicated live-region inside this 3D right page. The fallback card's
  // .flash-region is NOT part of the moved form, so messages need their own
  // home here — otherwise we'd have to blast the whole page's textContent to
  // show a single error (which would destroy the form).
  const flashRegion = document.createElement('div');
  flashRegion.className = 'flash-region';
  rightEl.appendChild(flashRegion);
  const leftEl = document.createElement('div');
  leftEl.className = 'left-page';
  leftEl.innerHTML = `
    <div class="lp-emblem">✦</div>
    <div class="lp-title">Library Management System</div>
    <p class="lp-quote">A library is a quiet hall where every book is a door.</p>
    <div class="lp-mark">MCMXXIV</div>
  `;

  // Page world size, read live each frame (group scale changes under GSAP).
  const PAGE_WORLD = hero.coverWidth;   // ~1.06 world units (page width)
  const PANEL_CSS_W = 560;             // matches .right-page CSS width
  // The paper is 1.06 wide x 1.16 tall (see pages.js). A width-scaled CSS
  // panel must therefore be taller than it is wide to keep the same aspect in
  // world units; otherwise the 3D cream page block sticks out above/below the
  // DOM sheet. Height = 560 * (1.16/1.06) ~= 613px.
  const PANEL_CSS_H = Math.round(PANEL_CSS_W * (1.16 / 1.06));
  rightEl.style.width = PANEL_CSS_W + 'px';
  rightEl.style.height = PANEL_CSS_H + 'px';
  leftEl.style.width = PANEL_CSS_W + 'px';
  leftEl.style.height = PANEL_CSS_H + 'px';

  const right = new CSS3DObject(rightEl);
  const left = new CSS3DObject(leftEl);
  right.visible = false;
  left.visible = false;
  scene.add(right);
  scene.add(left);

  // Pointer isolation: the two panels are the ONLY interactive DOM we overlay on
  // the WebGL stage. Stop propagation at the panel roots so pointer/click events
  // on the form never bubble to window listeners (the intro raycast trigger) —
  // the exact cause of "clicking Sign in replays the intro".
  ['pointerdown', 'pointerup', 'click', 'mousedown'].forEach((evt) => {
    rightEl.addEventListener(evt, (e) => e.stopPropagation());
    leftEl.addEventListener(evt, (e) => e.stopPropagation());
  });

  // Mount the form into the right page. Called lazily from setVisible(true);
  // idempotent. The toggle is bound here because the form's nodes only exist
  // inside the panel once it has been moved.
  function mountForm() {
    if (!cardForm || formMounted) return;
    if (cardForm.parentNode !== rightEl) rightEl.appendChild(cardForm);
    formMounted = true;
    bindToggle();
  }

  const setVisible = (v) => {
    if (v) mountForm();
    renderer.domElement.style.display = v ? 'block' : 'none';
    right.visible = v;
    left.visible = v;
  };
  setVisible(false);

  // Submit the live form via fetch (JSON) when JS is available, so we stay
  // on the cinematic page and only navigate on a server-validated success.
  // Without JS the form behaves as a plain POST to /login (progressive
  // enhancement). We reuse the real node, so the same csrf_token is sent.
  let submitting = false;
  // Called on a server-validated success so M5 can play the cinematic (seal
  // stamp + camera push) before navigating; defaults to plain navigation if
  // main.js hasn't wired it.
  const hooks = { onLoginSuccess: null };
  const showMessage = (msg) => {
    flashRegion.setAttribute('aria-live', 'assertive');
    flashRegion.textContent = msg;
  };
  if (cardForm) {
    const submit = (e) => {
      if (e && e.preventDefault) e.preventDefault();
      if (submitting) return;
      console.debug('[login] submit fired');
      const form = cardForm;
      // Read the CSRF token from THIS form's own hidden field — the same node
      // we submit — never from a possibly-detached fallback card.
      try {
        const body = new FormData(form);
        console.debug('[login] fetch start →', form.action);
        submitting = true;
        fetch(form.action, {
          method: 'POST',
          body,
          headers: { 'Accept': 'application/json' },
        })
          .then(async (r) => {
            let data = {};
            try { data = await r.json(); } catch (_) { /* non-JSON body */ }
            console.debug('[login] response status', r.status, 'body', data);
            submitting = false;
            if (r.ok && data && data.ok) {
              console.debug('[login] ok → redirect', data.redirect);
              if (hooks.onLoginSuccess) hooks.onLoginSuccess(data.redirect || '/');
              else window.location.href = data.redirect || '/';
              return;
            }
            const u = form.querySelector('[name="username"]');
            const p = form.querySelector('[name="password"]');
            if (r.status === 401) {
              if (p) p.value = '';
              if (u) u.focus();
              showMessage('Invalid username or password');
              flashRegion.classList.add('shake');
              setTimeout(() => flashRegion.classList.remove('shake'), 350);
            } else if (r.status === 429) {
              // The server embeds the remaining lockout seconds in the message.
              showMessage((data && data.error) || 'Too many failed attempts. Retry soon.');
            } else {
              showMessage((data && data.error) || 'Something went wrong. Please try again.');
            }
          })
          .catch((err) => {
            console.error('[login] fetch error', err);
            submitting = false;
            showMessage('Network error. Please try again.');
          });
      } catch (err) {
        console.error('[login] submit threw', err);
        submitting = false;
        showMessage('Something went wrong. Please try again.');
      }
    };
    cardForm.addEventListener('submit', submit);
    // NOTE: no separate click handler on the wax-seal button. It is type="submit"
    // and lives inside the form, so its native click fires the SAME 'submit'
    // event (single path for Enter and click). Adding a requestSubmit() here was
    // a double-submit and also re-enabled the intro leak — removed.
  }

  // Hook the show/hide toggle (bound once the form is mounted in the panel).
  let toggleBound = false;
  function bindToggle() {
    if (toggleBound) return;
    toggleBound = true;
    const toggle = rightEl.querySelector('[data-toggle-password]');
    if (!toggle) return;
    const input = rightEl.querySelector(toggle.dataset.togglePassword);
    if (!input) return;
    toggle.addEventListener('click', () => {
      const showing = input.type === 'password';
      input.type = showing ? 'text' : 'password';
      toggle.textContent = showing ? 'Hide' : 'Show';
      toggle.setAttribute('aria-label', showing ? 'Hide password' : 'Show password');
    });
  }

  // Per-frame world-sync: copy the page block's world pose onto each CSS3D
  // panel, and scale the CSS panel so its width (in CSS px) maps to the page's
  // live world width. This is what keeps the form glued to the book through
  // every PULL→PRESENT→SETTLE move (group scale changes under GSAP).
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3();
  const _n = new THREE.Vector3();

  function sync() {
    const src = pages && pages.group ? pages.group : hero.group;
    src.updateWorldMatrix(true, false);
    src.getWorldPosition(_pos);
    src.getWorldQuaternion(_quat);
    src.getWorldScale(_scale);

    const pageWorldW = PAGE_WORLD * _scale.x;         // live page width in world units
    const cssScale = pageWorldW / PANEL_CSS_W;        // scale CSS px -> world units

    // Right page sits on the +X side of the spine; left on -X. Offset along
    // the page normal (local +Z) by a hair to avoid z-fighting with the paper.
    const half = pages ? (pages.pageWidth / 2) * _scale.x : 0.5 * pageWorldW;
    const zOff = 0.002 * _scale.x;

    // Right panel.
    _n.set(half, 0, zOff).applyQuaternion(_quat);
    right.position.copy(_pos).add(_n);
    right.quaternion.copy(_quat);
    right.scale.set(cssScale, cssScale, cssScale);

    // Left panel mirrored across the spine.
    _n.set(-half, 0, zOff).applyQuaternion(_quat);
    left.position.copy(_pos).add(_n);
    left.quaternion.copy(_quat);
    left.scale.set(cssScale, cssScale, cssScale);
  }

  // Debug-only hit-target sanity check: after the panel is visible, confirm the
  // wax-seal button is the topmost element at its own centre (i.e. no overlay or
  // stale layer is intercepting the click). Logs once; only under ?debug=1.
  let verifiedHit = false;
  function verifyHitTargets() {
    if (verifiedHit) return;
    const seal = rightEl.querySelector('.seal-btn');
    if (!seal || !renderer.domElement.style.display || renderer.domElement.style.display === 'none') return;
    const r = seal.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const el = document.elementFromPoint(cx, cy);
    const isSeal = el === seal || (el && seal.contains(el));
    console.debug('[login] seal hit-target:', isSeal ? 'seal ✓' : (el ? (el.className || el.tagName) : 'none'), 'at', cx.toFixed(0), cy.toFixed(0));
    verifiedHit = true;
  }
  if (new URLSearchParams(location.search).get('debug') === '1') verifyHitTargets();

  function render() {
    sync();
    renderer.render(scene, camera);
    if (!verifiedHit && new URLSearchParams(location.search).get('debug') === '1') verifyHitTargets();
  }

  function focus() {
    const u = rightEl.querySelector('[name="username"]');
    if (u) u.focus();
  }

  // Restore the live form to its original place in the parchment card and tear
  // down the CSS3D layer (renderer root + both panels). Idempotent; safe to
  // call whether or not the form was ever mounted.
  function restoreForm() {
    if (cardForm && originalParent) {
      if (cardForm.parentNode && cardForm.parentNode !== originalParent) {
        cardForm.parentNode.removeChild(cardForm);
      }
      if (placeholder && placeholder.parentNode === originalParent) {
        originalParent.insertBefore(cardForm, placeholder);
        originalParent.removeChild(placeholder);
      } else if (cardForm.parentNode !== originalParent) {
        originalParent.appendChild(cardForm);
      }
    }
    formMounted = false;
    scene.remove(right);
    scene.remove(left);
    renderer.dispose();
    if (renderer.domElement.parentNode) {
      renderer.domElement.parentNode.removeChild(renderer.domElement);
    }
  }

  function dispose() {
    restoreForm();
  }

  return {
    render, setVisible, sync, focus, restoreForm, dispose,
    dom: renderer.domElement, right, left,
    setLoginSuccess: (fn) => { hooks.onLoginSuccess = fn; },
  };
}
