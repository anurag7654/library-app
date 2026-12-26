// shelf.js — builds the procedural walnut bookshelf: the unit (sides, crown
// molding, shadow-receiving back panel) and ~5 rows of procedurally varied
// books. Every book is a box generated at runtime (no downloaded models or
// textures). Varied height/thickness, muted rich spine colours, occasional
// gold-foil bands, slight random tilt and a couple of leaning books.

import * as THREE from 'three';

// Muted "rich library" spine palette.
const SPINES = [0x5a2d2c, 0x3f4a3c, 0x4a3d5a, 0x7d1d2a, 0x2f4c4f,
  0x6b4a2f, 0x35524a, 0x5f4b3a, 0x1f3a38, 0x654321];

// Procedural walnut grain for the unit (sides, crown, slats, back panel).
function makeWoodTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#2b1b10'; // walnut base
  x.fillRect(0, 0, 128, 128);
  // faint vertical grain streaks
  for (let i = 0; i < 80; i++) {
    const gx = Math.random() * 128;
    const gw = 1 + Math.random() * 3;
    x.fillStyle = Math.random() < 0.5
      ? 'rgba(120,84,50,0.10)'
      : 'rgba(10,6,3,0.14)';
    x.fillRect(gx, 0, gw, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Make a small canvas texture for a spine: base colour + 1-2 gold-foil bands
// and (for some books) a faint title strip. Returned as a CanvasTexture.
function makeSpineTexture(color, gold) {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = color;
  x.fillRect(0, 0, 64, 256);
  if (gold) {
    x.fillStyle = '#c9a24b'; // --gold-500
    const n = 1 + Math.floor(Math.random() * 2);
    for (let i = 0; i < n; i++) {
      const y = 24 + Math.random() * 200;
      x.fillRect(8, y, 48, 5);
    }
  }
  if (Math.random() < 0.5) {
    x.fillStyle = 'rgba(244,233,208,0.5)'; // faint parchment title
    x.fillRect(26, 120, 12, 40);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBook(volume, shelfTop, z) {
  const thick = 0.07 + Math.random() * 0.1;
  const height = 0.7 + Math.random() * 0.55;
  const depth = 0.32;
  const colorVal = SPINES[Math.floor(Math.random() * SPINES.length)];
  const color = '#' + new THREE.Color(colorVal).getHexString();
  const gold = Math.random() < 0.4;
  const tex = makeSpineTexture(color, gold);

  const geo = new THREE.BoxGeometry(thick, height, depth);
  const mat = [
    new THREE.MeshStandardMaterial({ color: 0x2a1a10 }),      // left
    new THREE.MeshStandardMaterial({ color: 0x2a1a10 }),      // right
    new THREE.MeshStandardMaterial({ color: 0x1a100a }),      // top
    new THREE.MeshStandardMaterial({ color: 0x1a100a }),      // bottom
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }), // spine (-Z)
    new THREE.MeshStandardMaterial({ color: 0xe6d3a8, roughness: 0.9 }), // fore edge
  ];
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.position.set(0, shelfTop + height / 2, z);
  mesh.rotation.z = (Math.random() - 0.5) * 0.05; // slight tilt
  return mesh;
}

export function createShelf(scene) {
  const group = new THREE.Group();

  // Back panel: receives the soft key shadows so the shelf feels deep.
  const back = new THREE.Mesh(
    new THREE.BoxGeometry(6.4, 4.6, 0.08),
    new THREE.MeshStandardMaterial({
      map: makeWoodTexture(),
      color: 0x241710,
      roughness: 1,
    })
  );
  back.position.set(0, 2.3, -1.0);
  back.receiveShadow = true;
  group.add(back);

  // Side panels + crown molding.
  const wood = new THREE.MeshStandardMaterial({ map: makeWoodTexture(), roughness: 0.85 });
  const sideGeo = new THREE.BoxGeometry(0.16, 4.6, 0.9);
  const left = new THREE.Mesh(sideGeo, wood);
  left.position.set(-3.2, 2.3, -0.5);
  left.castShadow = true;
  left.receiveShadow = true;
  group.add(left);
  const right = left.clone();
  right.position.x = 3.2;
  group.add(right);

  const crown = new THREE.Mesh(
    new THREE.BoxGeometry(6.6, 0.22, 1.0),
    new THREE.MeshStandardMaterial({ color: 0x2b1b10, roughness: 0.7 })
  );
  crown.position.set(0, 4.62, -0.5);
  crown.castShadow = true;
  group.add(crown);

  // Rows: 5 shelves, ~12-16 books each.
  const rows = 5;
  const rowStep = 0.92;
  const shelfDepth = 0.78;
  for (let r = 0; r < rows; r++) {
    const shelfTop = 0.25 + r * rowStep;
    // horizontal shelf slat
    const slat = new THREE.Mesh(
      new THREE.BoxGeometry(6.3, 0.09, shelfDepth),
      wood
    );
    slat.position.set(0, shelfTop, -0.5);
    slat.castShadow = true;
    slat.receiveShadow = true;
    group.add(slat);

    const n = 12 + Math.floor(Math.random() * 5);
    // Lay books along the row; reserve a gap for the hero book on row 3.
    const from = -2.95;
    const to = 2.95;
    let cursor = from;
    let i = 0;
    while (cursor < to && i < n) {
      if (r === 2 && cursor > -0.9 && cursor < 0.9) {
        // hero book slot: skip a clean gap at eye level
        cursor += 0.6;
        continue;
      }
      const b = makeBook(null, shelfTop, -0.5 + Math.random() * 0.1);
      const w = b.geometry.parameters.width;
      b.position.x = cursor + w / 2;
      group.add(b);
      cursor += w + 0.03;
      i++;
    }
    // one leaning book leaning against its neighbour (row 3 mostly)
    if (r !== 2 && Math.random() < 0.6) {
      const lean = makeBook(null, shelfTop, -0.5);
      lean.rotation.z = 0.32;
      lean.position.x = cursor + 0.12;
      group.add(lean);
    }
  }

  scene.add(group);
  return { group };
}
