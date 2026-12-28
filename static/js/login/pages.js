// pages.js — smooth, front-facing page-flip system for the hero book.
// Each page is a multi-segment plane pivoted at its TRUE spine edge (x = 0).
// The vertex shader bends along +Z (toward the viewer) using a soft parabolic
// paper arch so every flipping page sweeps gracefully across the screen right
// in front of the user instead of disappearing sideways.
import * as THREE from 'three';

const PAGE_W = 1.06;   // matches hero.coverWidth
const PAGE_H = 1.16;   // slightly taller than page block
const SEG_W = 28;
const SEG_H = 2;

function pageMaterial() {
  return new THREE.ShaderMaterial({
    transparent: false,
    side: THREE.DoubleSide,
    uniforms: {
      uCurl: { value: 0 },
      uPageW: { value: PAGE_W },
    },
    vertexShader: `
      uniform float uCurl;
      uniform float uPageW;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        // uv.x runs 0 at the spine (x = 0) to 1 at the fore-edge (x = uPageW).
        // Arch smoothly toward the camera (+Z) while keeping exact real page width.
        float arch = sin(uv.x * 3.14159265);
        float tipLag = uv.x * uv.x;
        p.z += (arch * 0.16 + tipLag * 0.08) * uCurl;
        // Slight outward lift so stacked sheets never z-fight while turning
        p.y += arch * 0.025 * uCurl;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `
      uniform float uCurl;
      varying vec2 vUv;
      void main() {
        // Warm parchment with faint ruled lines & subtle gutter shading
        vec3 base = vec3(0.95, 0.90, 0.80);
        float line = step(0.982, fract(vUv.y * 24.0));
        base *= 1.0 - line * 0.045;
        // Subtle shadow crease near spine (vUv.x near 0)
        float gutter = smoothstep(0.0, 0.22, vUv.x);
        base *= 0.82 + 0.18 * gutter;
        // Soft highlight across the peak of the turning arc
        base += vec3(0.03, 0.025, 0.015) * sin(vUv.x * 3.14159265) * uCurl;
        gl_FragColor = vec4(base, 1.0);
      }`,
  });
}

function makePage() {
  const mat = pageMaterial();
  const geo = new THREE.PlaneGeometry(PAGE_W, PAGE_H, SEG_W, SEG_H);
  geo.translate(PAGE_W / 2, 0, 0); // TRUE spine edge at local x = 0
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  return { mesh, mat };
}

export function createPageBlock(hero) {
  const group = new THREE.Group();

  const PAGES = 5;
  const pages = [];
  for (let i = 0; i < PAGES; i++) {
    const { mesh, mat } = makePage();
    // Thin physical stack thickness along Z (back-to-front)
    mesh.position.set(0, 0, 0.008 * (PAGES - i));
    group.add(mesh);
    pages.push({ mesh, mat });
  }

  // Spine sits dead-center at hero.group local origin (x = 0) so both the
  // left and right pages are perfectly symmetrical around the viewport center.
  group.position.set(0, 0, 0.04);
  hero.group.add(group);

  let active = 0;
  function flip(cb) {
    if (active >= PAGES) { if (cb) cb(); return; }
    const page = pages[active++];
    page.mesh.rotation.y = 0;
    return page;
  }

  function reset() {
    active = 0;
    pages.forEach((p) => {
      p.mesh.rotation.y = 0;
      p.mat.uniforms.uCurl.value = 0;
    });
  }

  return { group, pages, flip, reset, pageWidth: PAGE_W, pageHeight: PAGE_H };
}
