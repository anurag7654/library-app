// timeline.js — the ONE GSAP master timeline for the login journey.
//
// Carefully centered and proportioned so the user watches the book open and
// pages flip straight-on (never from the side), and the entire two-page
// spread fits comfortably inside any viewport with balanced margins:
//   PULL    (0.0–1.1s)  hero slides forward from the shelf row
//   PRESENT (1.1–2.4s)  glides dead-center at eye level, straight & scaled
//   OPEN    (2.4–3.6s)  front cover hinges smoothly open
//   FLIP    (3.5–7.2s)  5 slow, clearly visible page turns toward the viewer
//   SETTLE  (7.2s+)     left welcome & right Sign In/Register/OTP pages appear
import gsap from 'gsap';

export function createTimeline({ hero, shelf, pages, formPanel, camera }) {
  const gp = hero.group;

  const base = {
    x: gp.position.x,
    y: gp.position.y,
    z: gp.position.z,
  };

  // Camera sits at (0, 1.6, 9) looking at (0, 1.4, 0) with fov 34°.
  // Place settled book right on the camera's sight line (z = 1.2, y = 1.43)
  // so it sits DEAD-CENTER horizontally AND vertically with zero tilt.
  const SETTLE_Z = 1.2;
  const SETTLE_Y = 1.43;
  const CAM_Z = camera ? camera.position.z : 9;
  const FOV_DEG = camera ? camera.fov : 34;
  const FOV_HALF = Math.tan((FOV_DEG * Math.PI) / 360);
  const DIST = Math.max(4, CAM_Z - SETTLE_Z);

  const coverW = (pages && pages.pageWidth) || hero.coverWidth || 1.06;
  const coverH = (pages && pages.pageHeight) || hero.coverHeight || 1.16;

  const isMobile = () => window.innerWidth < 768;

  // Constrain BOTH width AND height with generous margins so the whole open
  // book (left + right pages) ALWAYS fits inside the viewport cleanly.
  const settlePose = () => {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const visH = 2 * DIST * FOV_HALF;
    const visW = visH * aspect;

    const spanW = isMobile() ? coverW : 2 * coverW;
    const maxScaleByWidth = (visW * 0.84) / spanW;
    const maxScaleByHeight = (visH * 0.78) / coverH;
    const scale = Math.min(maxScaleByWidth, maxScaleByHeight, 4.2);

    // Spine sits at local x = 0:
    //  - Desktop (2-page spread): x = 0 centers the spine (left page & right page symmetrical)
    //  - Mobile (single right page): shift left by half a page so right page is dead center
    const x = isMobile() ? -(coverW * scale) / 2 : 0;
    return { scale, x, y: SETTLE_Y, z: SETTLE_Z };
  };

  const settle = settlePose();
  let settled = false;

  function applySettle() {
    // Prevent heroBook idle bob from snapping position.y back up to shelf height
    if (hero && hero.state) hero.state.animating = true;
    const p = settlePose();
    gp.scale.set(p.scale, p.scale, p.scale);
    gp.position.set(p.x, p.y, p.z);
    gp.rotation.set(0, 0, 0);
  }

  window.addEventListener('resize', () => {
    if (settled) applySettle();
  });

  // Hide the closed cover side panel edge slightly behind pages during flip
  // so it never blocks the centered view of the pages.
  const tl = gsap.timeline({
    paused: true,
    defaults: { ease: 'power3.out' },
  });

  // --- PULL ---------------------------------------------------------------
  tl.to(gp.position, { z: base.z + 1.0, duration: 1.1 }, 0)
    .to(shelf.group.position, { z: 0.14, duration: 1.1 }, 0);

  // --- PRESENT ------------------------------------------------------------
  // Glide dead-center straight in front of the viewer at exact eye level.
  tl.to(gp.position, { x: settle.x, y: settle.y, z: settle.z, duration: 1.3, ease: 'power2.inOut' }, 1.1)
    .to(gp.rotation, { x: 0, y: 0, z: 0, duration: 1.3, ease: 'power2.inOut' }, 1.1)
    .to(gp.scale, { x: settle.scale, y: settle.scale, z: settle.scale, duration: 1.3, ease: 'power2.inOut' }, 1.1);

  // --- OPEN ---------------------------------------------------------------
  // Swing front cover wide open so the user views the spread straight-on.
  tl.to(hero.hinge.rotation,
    { y: 3.0, duration: 1.2, ease: 'power2.inOut' },
    2.4);

  // --- FLIP ---------------------------------------------------------------
  // Slow, visible, rhythmic page turns arching cleanly toward the camera.
  if (pages && pages.pages.length) {
    const flipStart = 3.5;
    pages.pages.forEach((page, i) => {
      const delay = flipStart + i * 0.58;
      // Rotate smoothly from right (0) across the viewer to left (-Math.PI)
      tl.to(page.mesh.rotation, { y: -Math.PI, duration: 1.05, ease: 'power2.inOut' }, delay)
        .to(page.mat.uniforms.uCurl, { value: 1.15, duration: 0.48, ease: 'sine.out' }, delay)
        .to(page.mat.uniforms.uCurl, { value: 0, duration: 0.57, ease: 'sine.in' }, delay + 0.48);
    });
  }

  // --- SETTLE -------------------------------------------------------------
  const settleTime = pages && pages.pages.length
    ? 3.5 + (pages.pages.length - 1) * 0.58 + 1.05
    : 4.0;

  if (formPanel) {
    tl.call(() => {
      applySettle();
      formPanel.setVisible(true);
      settled = true;
      const hint = document.querySelector('.hero-hint');
      if (hint) hint.style.display = 'none';
      const skip = document.querySelector('.intro-skip');
      if (skip) skip.style.display = 'none';
    }, [], settleTime);
    tl.call(() => formPanel.focus(), [], settleTime + 0.35);
  }

  // ---- SUCCESS choreography ---------------------------------------------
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
      setTimeout(navigate, 700);
    }
  };

  return tl;
}
