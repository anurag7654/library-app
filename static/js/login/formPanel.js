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
import { bindAuthWidget } from './authUI.js';

export function createFormPanel({ hero, pages, scene, camera, container }) {
  const renderer = new CSS3DRenderer();
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.domElement.style.position = 'absolute';
  renderer.domElement.style.top = '0';
  renderer.domElement.style.left = '0';
  renderer.domElement.style.pointerEvents = 'none'; // the scene beneath keeps mouse
  renderer.domElement.classList.add('form-panel');
  container.appendChild(renderer.domElement);

  // Move the entire .auth-widget (Sign In + Register + Email OTP) lazily into
  // the 3D right page so both 3D mode and fallback share one real DOM widget.
  const cardWidget = document.querySelector('.auth-widget');
  const originalParent = cardWidget ? cardWidget.parentNode : null;
  const placeholder = cardWidget && originalParent
    ? document.createComment('auth-widget-temporarily-moved')
    : null;
  if (placeholder) originalParent.insertBefore(placeholder, cardWidget);
  let formMounted = false;

  const rightEl = document.createElement('div');
  rightEl.className = 'right-page';
  const leftEl = document.createElement('div');
  leftEl.className = 'left-page';
  leftEl.innerHTML = `
    <div class="lp-emblem">✦</div>
    <div class="lp-title">FOLIO Library</div>
    <p class="lp-quote">A library is a quiet hall where every book is a door. Sign in, register with verified Email OTP, and explore in 3D.</p>
    <div class="lp-mark">SECURE ACCESS · EST. 2026</div>
  `;

  // Page world size, read live each frame (group scale changes under GSAP).
  const PAGE_WORLD = hero.coverWidth;   // ~1.06 world units (page width)
  const PANEL_CSS_W = 560;             // matches .right-page CSS width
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

  ['pointerdown', 'pointerup', 'click', 'mousedown'].forEach((evt) => {
    rightEl.addEventListener(evt, (e) => e.stopPropagation());
    leftEl.addEventListener(evt, (e) => e.stopPropagation());
  });

  const hooks = { onLoginSuccess: null };

  function mountForm() {
    if (!cardWidget || formMounted) return;
    if (cardWidget.parentNode !== rightEl) rightEl.appendChild(cardWidget);
    formMounted = true;
    bindAuthWidget(cardWidget, {
      onLoginSuccess: (redirect) => {
        if (hooks.onLoginSuccess) hooks.onLoginSuccess(redirect);
        else window.location.href = redirect || '/';
      },
    });
  }

  const setVisible = (v) => {
    if (v) mountForm();
    renderer.domElement.style.display = v ? 'block' : 'none';
    right.visible = v;
    left.visible = v;
  };
  setVisible(false);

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
    const active = cardWidget && cardWidget.dataset.activeView;
    let target = null;
    if (active === 'otp') target = rightEl.querySelector('.otp-digit');
    else if (active === 'register') target = rightEl.querySelector('.register-form [name="name"]');
    else target = rightEl.querySelector('.login-form [name="username"]');
    if (target) target.focus();
  }

  // Restore the live auth widget to its original place in the parchment card and tear
  // down the CSS3D layer (renderer root + both panels). Idempotent; safe to
  // call whether or not the form was ever mounted.
  function restoreForm() {
    if (cardWidget && originalParent) {
      if (cardWidget.parentNode && cardWidget.parentNode !== originalParent) {
        cardWidget.parentNode.removeChild(cardWidget);
      }
      if (placeholder && placeholder.parentNode === originalParent) {
        originalParent.insertBefore(cardWidget, placeholder);
        originalParent.removeChild(placeholder);
      } else if (cardWidget.parentNode !== originalParent) {
        originalParent.appendChild(cardWidget);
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
