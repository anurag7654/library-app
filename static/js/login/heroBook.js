// heroBook.js — the "special" book that invites the sign-in. Deep oxblood
// leather, gold-foil "LIBRARY" emboss, a visible page block and a slow gold
// glimmer that sweeps the fore-edge every ~4s. It sits at eye level on the
// middle shelf, offset to the right third (rule of thirds), slightly taller
// than its neighbours and pulled forward ~0.03u.
//
// M2 delivers idle + hover (glow + tiny slide-out); the animated/choreography
// in M3 will drive the same group. All geometry is procedural — no downloads.

import * as THREE from 'three';

const OXBLOOD = 0x7d1d2a;   // --wax-600
const GOLD = 0xc9a24b;      // --gold-500
const PARCHMENT = 0xe6d3a8; // --parchment-300

// Thickness (x), height (y), depth (z) of each piece, in world units.
// The book is symmetric about the spine so the cover can hinge later.
const PAGE_T = 0.18;
const PAGE_H = 1.04;
const PAGE_D = 0.96;
const COVER_T = 0.07;
const COVER_H = 1.18;
const COVER_D = 1.06;
const SPINE_W = 0.13;

// The spine sits at the left edge of the page block; the hinge pivot is the
// page block's left face so a hinged cover can swing open in M3.
const HINGE_X = -PAGE_T / 2;
const SPINE_X = HINGE_X - COVER_T - SPINE_W / 2;

function makeEmbossTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 640;
  const x = c.getContext('2d');
  // leather base
  x.fillStyle = '#7d1d2a';
  x.fillRect(0, 0, 512, 640);
  // stipple for tactile leather
  x.fillStyle = 'rgba(255,255,255,0.035)';
  for (let i = 0; i < 1600; i++) {
    x.fillRect(Math.random() * 512, Math.random() * 640, 1.5, 1.5);
  }
  // inner glow to give the foil a slight "pressed" sheen
  const sheen = x.createRadialGradient(256, 320, 60, 256, 320, 300);
  sheen.addColorStop(0, 'rgba(255,220,150,0.06)');
  sheen.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = sheen;
  x.fillRect(0, 0, 512, 640);
  // gold foil border + "LIBRARY" emboss
  x.strokeStyle = GOLD;
  x.lineWidth = 7;
  x.strokeRect(28, 28, 456, 584);
  x.strokeStyle = GOLD;
  x.lineWidth = 2;
  x.strokeRect(44, 44, 424, 552);
  x.fillStyle = GOLD;
  x.font = 'Bold 92px Georgia, serif';
  x.textAlign = 'center';
  x.fillText('LIBRARY', 256, 300);
  x.font = '64px Georgia, serif';
  x.fillText('✦', 256, 400);
  x.font = '36px Georgia, serif';
  x.fillText('MCMXXIV', 256, 470);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createHeroBook() {
  const group = new THREE.Group();

  const emboss = makeEmbossTexture();

  // ---- Page block (the paper body) ---------------------------------------
  // Slightly narrower/taller than a matching slab; all six faces get proper
  // materials so no face is left black.
  const pageBlock = new THREE.Mesh(
    new THREE.BoxGeometry(PAGE_T, PAGE_H, PAGE_D),
    [
      new THREE.MeshStandardMaterial({ color: PARCHMENT, roughness: 1 }),
      new THREE.MeshStandardMaterial({ color: PARCHMENT, roughness: 1 }),
      new THREE.MeshStandardMaterial({ color: PARCHMENT, roughness: 1 }),
      new THREE.MeshStandardMaterial({ color: PARCHMENT, roughness: 1 }),
      new THREE.MeshStandardMaterial({ color: PARCHMENT, roughness: 1 }),
      new THREE.MeshStandardMaterial({ color: PARCHMENT, roughness: 1 }),
    ]
  );
  pageBlock.castShadow = true;
  pageBlock.receiveShadow = true;
  group.add(pageBlock);

  // ---- Oxblood front cover (the embossed face) ----------------------------
  // The emboss (map) is on the +Z face (index 4) which faces the camera.
  const frontCover = new THREE.Mesh(
    new THREE.BoxGeometry(COVER_T, COVER_H, COVER_D),
    [
      new THREE.MeshStandardMaterial({ color: OXBLOOD, roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ color: OXBLOOD, roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ color: OXBLOOD, roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ color: OXBLOOD, roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ map: emboss, roughness: 0.35 }),
      new THREE.MeshStandardMaterial({ color: OXBLOOD, roughness: 0.4 }),
    ]
  );
  frontCover.castShadow = true;
  frontCover.receiveShadow = true;
  // Hinge pivot sits on the spine edge (HINGE_X). The cover's right edge is
  // pinned to the pivot origin so rotating the pivot swings the cover open
  // like a real board (used by timeline.js in M3).
  const hinge = new THREE.Group();
  hinge.position.set(HINGE_X, 0, 0);
  group.add(hinge);
  frontCover.position.x = -COVER_T / 2;
  hinge.add(frontCover);

  // ---- Spine cap ----------------------------------------------------------
  const spine = new THREE.Mesh(
    new THREE.BoxGeometry(SPINE_W, COVER_H, COVER_D),
    new THREE.MeshStandardMaterial({ color: 0x5a1520, roughness: 0.4 })
  );
  spine.position.x = SPINE_X;
  spine.castShadow = true;
  group.add(spine);

  // ---- Gold edge glimmer along the fore-edge (right side) -----------------
  // A thin additive plane just outside the page block's right face; a slow
  // sweep brightens it once per ~4s cycle.
  const glimmer = new THREE.Mesh(
    new THREE.PlaneGeometry(PAGE_D, PAGE_H),
    new THREE.MeshBasicMaterial({
      color: GOLD,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  glimmer.position.x = PAGE_T / 2 + 0.015;
  glimmer.rotation.y = -Math.PI / 2;
  group.add(glimmer);

  // ---- Warm local point light --------------------------------------------
  // A soft pool of warmth so the hero reads as lit from within, even in the
  // dim room. It travels with the group (so it slides out on hover).
  const heroLight = new THREE.PointLight(0xffc98a, 1.1, 2.6, 2);
  heroLight.position.set(0.2, 0.5, 0.9);
  group.add(heroLight);

  // ---- Placement ----------------------------------------------------------
  // Middle shelf (row 3) top = 0.25 + 2*0.92 = 2.09. The book rests its
  // bottom on the slat, so its centre sits half its height above that.
  const shelfTop = 0.25 + 2 * 0.92;
  const baseY = shelfTop + COVER_H / 2;
  const baseZ = -0.32; // pulled ~0.03-0.18u in front of the shelf row (-0.5)

  group.position.set(1.7, baseY, baseZ);
  group.rotation.z = 0.02;

  const state = { hovered: false, pulled: 0, animating: false };
  let glimmerAcc = 0;

  function update(dt) {
    // Glimmer runs even mid-timeline (it is visual polish, not a transform).
    glimmerAcc += dt;
    const cycle = (glimmerAcc % 4) / 4;
    const glow = Math.sin(cycle * Math.PI * 2);
    glimmer.material.opacity = Math.max(0, glow) * 0.6;

    // While the intro timeline runs we sit out: GSAP (timeline.js) owns
    // position/rotation/scale through PULL→PRESENT→OPEN, so the idle bob
    // and hover slide must not fight it.
    if (state.animating) return;

    // idle: subtle bob + slow sway
    const t = performance.now() * 0.001;
    group.position.y = baseY + Math.sin(t * 0.0016) * 0.02;
    group.rotation.z = 0.02 + Math.sin(t * 0.002) * 0.008;

    // hover: slide out along +Z a little, warm the cover + light
    const targetPull = state.hovered ? 0.08 : 0;
    state.pulled += (targetPull - state.pulled) * 0.1;
    group.position.z = baseZ + state.pulled;
    const warm = state.hovered ? 0.2 : 0.04;
    frontCover.material[4].emissive = new THREE.Color(GOLD).multiplyScalar(warm);
    heroLight.intensity = state.hovered ? 1.6 : 1.1;
  }

  function setHover(v) {
    state.hovered = v;
  }

  function dispose() {
    group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
        else o.material.dispose();
      }
    });
  }

  return {
    group, frontCover, hinge, update, setHover, dispose, state,
    coverWidth: COVER_D, coverHeight: COVER_H
  }; // exposed for the form panel sync
}
