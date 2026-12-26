// pages.js — the page-flip system for the hero book. Each page is a thin,
// multi-segment plane whose curl is computed in the vertex shader from a
// single scalar uniform (uCurl). We chose a vertex-shader bend over a
// SkinnedMesh+bones because a book page's deformation is a single-axis curl:
// one uniform is cheaper on integrated GPUs than per-bone matrices, and the
// curl can be timed/debugged by simply writing uCurl. The shader also darkens
// the leading edge so the page reads as having thickness.
import * as THREE from 'three';

const PAGE_W = 1.06;   // matches the cover's width (depth axis of the book)
const PAGE_H = 1.16;   // a touch taller than the page block so it overhangs
const SEG_W = 32;      // enough curvature resolution to look buttery
const SEG_H = 2;

function pageMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    uniforms: {
      uCurl: { value: 0 },
      uSide: { value: 1 },          // +1 flips toward camera, -1 away
    },
    vertexShader: `
      uniform float uCurl;
      uniform float uSide;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        // Local x runs -0.5..0.5 across the page width. We bend around the
        // spine edge (x = -0.5) so the curl starts at the hinge.
        float t = uv.x;              // 0 at spine, 1 at fore-edge
        float a = uCurl * (1.0 - t); // max bend at the spine, none at edge
        // Rise toward the reader as the page lifts, then fold over.
        float y = uSide * sin(a) * 0.5;
        float x = t - 0.5;
        vec3 p = vec3(x, y, 0.0);
        // Slight outward arc along the width so curl looks like paper.
        p.y += pow(t, 2.0) * uCurl * 0.03;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uCurl;
      varying vec2 vUv;
      void main() {
        vec3 base = vec3(0.90, 0.83, 0.66);            // parchment
        // subtle ruled lines the book pages
        float line = step(0.985, fract(vUv.y * 26.0));
        base *= 1.0 - line * 0.05;
        // darken toward the folded spine edge
        float shade = smoothstep(0.0, 0.6, vUv.x);
        base *= 0.75 + 0.25 * shade;
        gl_FragColor = vec4(base, 1.0);
      }`,
  });
}

// One page mesh. It rotates around the spine (x=-0.5) via its group pivot.
function makePage() {
  const mat = pageMaterial();
  const geo = new THREE.PlaneGeometry(PAGE_W, PAGE_H, SEG_W, SEG_H);
  geo.translate(PAGE_W / 2, 0, 0); // pivot at the spine edge
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  return { mesh, mat };
}

// A stack of paper pages hanging off the spine, ready to flip.
export function createPageBlock(hero) {
  const group = new THREE.Group();

  const PAGES = 6;          // a believable handful
  const pages = [];
  for (let i = 0; i < PAGES; i++) {
    const { mesh, mat } = makePage();
    // offset so the whole block has visible thickness
    mesh.position.set(0.012 * i, 0, 0.01 * i);
    group.add(mesh);
    pages.push({ mesh, mat });
  }

  // Position the block at the book's spine (left edge of the page block).
  group.position.set(-0.5, 0, 0);
  hero.group.add(group);

  let active = 0;
  function flip(cb) {
    if (active >= PAGES) { if (cb) cb(); return; }
    const page = pages[active++];
    // Crossfade: fold over from the right side to the left, then settle.
    page.mesh.rotation.y = 0;
    // We'll animate in the timeline; this exposes the page for tweening.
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
