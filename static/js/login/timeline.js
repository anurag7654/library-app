// timeline.js — the ONE GSAP master timeline for the login journey. Every
// timing and easing for the cinematic lives here, nowhere else, so the whole
// animation is a single scrubbable sequence (debug scrub slider).
//
// Beats:
//   PULL    (0–1.4s)  hero slides out of the shelf row on +Z
//   PRESENT (1.4–2.6s) lifts clear to eye level, straightens, scales up
//   OPEN    (2.6–3.8s) front cover hinges open on the spine
//   FLIP    (3.8–5.6s) 4–5 pages flip in an overlapping stagger
//   SETTLE  (5.6–6.6s) last page lands; the right page (DOM form) reveals
import gsap from 'gsap';

export function createTimeline({ hero, shelf, pages, formPanel, camera }) {
  const gp = hero.group;

  const base = {
    x: gp.position.x,
    y: gp.position.y,
    z: gp.position.z,
    scale: gp.scale.x,
  };

  // Aspect-aware settle scale: fit the full spread (both pages) into the
  // viewport with ~5% side margin on ANY viewport (incl. docked DevTools).
  // Camera is fov 34 at z=9; the settled book sits ~ z=1.2 (distance ≈ 7.6u).
  // visibleHalfW = dist * tan(fov/2) * aspect; spreadWidth = 2 * coverWidth * s.
  const FOV_HALF = Math.tan((34 * Math.PI) / 360);  // tan(17°)
  const DIST = Math.max(6, 9 - (base.z + 1.2));
  const coverW = hero.coverWidth || 1.06;

  // Settling pose depends on the viewport aspect AND on whether we show the
  // single-page (mobile) or two-page spread. It is recomputed on resize so a
  // settled book re-centres when DevTools is docked or the window changes.
  // For a two-page spread we fit 90% of the viewport width; for the single
  // mobile page the scale doubles and the group shifts so the page (not the
  // spine) is centred.
  const isMobile = () => window.innerWidth < 768;
  const settlePose = () => {
    const visHalfW = DIST * FOV_HALF * (window.innerWidth / window.innerHeight);
    const span = isMobile() ? 1 : 2;
    const scale = Math.min(5, (1.8 * visHalfW) / (coverW * span));
    const x = isMobile() ? -(coverW * scale) / 2 : 0;
    return { scale, x };
  };
  const settle = settlePose();
  let settled = false;
  function applySettle() {
    const p = settlePose();
    gp.scale.set(p.scale, p.scale, p.scale);
    gp.position.x = p.x;
  }
  window.addEventListener('resize', () => {
    if (settled) applySettle();
  });

  const tl = gsap.timeline({
    paused: true,
    defaults: { ease: 'power3.out' },
  });

  // --- PULL ---------------------------------------------------------------
  tl.to(gp.position, { z: base.z + 0.9, duration: 1.4 }, 0)
    .to(shelf.group.position, { z: 0.12, duration: 1.4 }, 0);

  // --- PRESENT ------------------------------------------------------------
  // Pull the book to the centre of the view and open it at eye level, roughly
  // 70% of viewport width on desktop (scale tuned against fov 34 at z≈9; the
  // CSS3D pages are synced to the book each frame, so moving the book moves
  // the DOM form with it).
  tl.to(gp.position, { x: settle.x, y: 0.8, z: 1.2, duration: 1.2 }, 1.4)
    .to(gp.rotation, { z: 0, duration: 1.2 }, 1.4)
    .fromTo(gp.scale,
      { x: 1, y: 1, z: 1 },
      { x: settle.scale, y: settle.scale, z: settle.scale, duration: 1.2 },
      1.4);

  // --- OPEN ---------------------------------------------------------------
  tl.to(hero.hinge.rotation,
    { y: 2.9, duration: 1.2, ease: 'power2.inOut' },
    2.6);

  // --- FLIP ---------------------------------------------------------------
  if (pages && pages.pages.length) {
    const flipStart = 3.8;
    pages.pages.forEach((page, i) => {
      const delay = flipStart + i * 0.22;
      tl.to(page.mesh.rotation, { y: -Math.PI, duration: 0.6, ease: 'power2.inOut' }, delay)
        .to(page.mat.uniforms.uCurl, { value: 1.4, duration: 0.3 }, delay)
        .to(page.mat.uniforms.uCurl, { value: 0, duration: 0.4 }, delay + 0.3);
    });
  }

  // --- SETTLE -------------------------------------------------------------
  if (formPanel) {
    tl.call(() => {
      formPanel.setVisible(true);
      settled = true;
      // The book is open: hide the "click the book" hint and the skip control.
      const hint = document.querySelector('.hero-hint');
      if (hint) hint.style.display = 'none';
      const skip = document.querySelector('.intro-skip');
      if (skip) skip.style.display = 'none';
    }, [], 5.4);
    // Autofocus the username ONLY after the settle has finished rendering.
    tl.call(() => formPanel.focus(), [], 6.2);
  }

  // ---- SUCCESS choreography (M5) --------------------------------------
  // Wax-seal stamp + shockwave ring, page glow, warm fade, then a ~0.95s
  // camera push into the page before the server-validated redirect. All
  // timings live here so the whole journey stays in one scrubbable edit.
  let successPlayed = false;
  tl.playSuccess = function playSuccess(done) {
    if (successPlayed) return;
    successPlayed = true;

    const rightPage = formPanel && formPanel.dom
      ? formPanel.dom.querySelector('.right-page') : null;
    if (rightPage) rightPage.classList.add('success-glow');

    const seal = formPanel && formPanel.dom
      ? formPanel.dom.querySelector('.seal-btn') : null;
    if (seal) {
      const ring = document.createElement('span');
      ring.className = 'seal-ring';
      seal.appendChild(ring);
      gsap.fromTo(seal, { scale: 1.22 }, { scale: 1, duration: 0.42, ease: 'power3.out' });
    }

    let fade = document.querySelector('.success-fade');
    if (!fade) {
      fade = document.createElement('div');
      fade.className = 'success-fade';
      document.body.appendChild(fade);
    }
    gsap.to(fade, { opacity: 1, duration: 0.75, ease: 'power2.inOut' });

    const navigate = () => { if (done) done(); };
    if (camera) {
      gsap.to(camera.position, {
        z: camera.position.z - 2.4,
        y: camera.position.y + 0.25,
        duration: 0.95,
        ease: 'power2.inOut',
        onComplete: navigate,
      });
    } else {
      setTimeout(navigate, 700); // no camera (fallback) -> navigate shortly
    }
  };

  return tl;
}
