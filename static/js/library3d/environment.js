// environment.js — builds the grand cozy FOLIO 3D Virtual Library hall,
// dynamically sized multi-aisle wooden bookshelves, exact real-book copies
// with readable front covers & spines, reading tables, sunlight windows,
// hanging brass lamps, and the Librarian Circulation Desk + animated NPC.

import * as THREE from 'three';
import {
  createOakFloorTexture,
  createWalnutTexture,
  createWallTexture,
  createCarpetTexture,
  createPageEdgeTexture,
  createBookCoverTexture,
  createBookSpineTexture,
  createShelfSignTexture,
  createDeskSignTexture,
  createWindowTexture,
  createCheckedOutSlotTexture,
  paletteForBook,
} from './textures.js';

const BOOK_W = 0.56;
const BOOK_H = 0.80;
const BOOK_D = 0.14;

const SHELF_WIDTH = 4.6;
const SHELF_DEPTH = 0.82;
const SHELF_HEIGHT = 3.1;
// Row elevations chosen so book covers sit around eye/chest height for clear readability.
const ROW_ELEVATIONS = [0.58, 1.56, 2.52];
const COPIES_PER_ROW = 5;

function createBookshelfUnit(walnutMat, brassMat, label, subtitle) {
  const group = new THREE.Group();
  const halfW = SHELF_WIDTH / 2;

  // Back panel
  const back = new THREE.Mesh(
    new THREE.BoxGeometry(SHELF_WIDTH, SHELF_HEIGHT, 0.09),
    walnutMat
  );
  back.position.set(0, SHELF_HEIGHT / 2, -SHELF_DEPTH / 2 + 0.045);
  back.castShadow = true;
  back.receiveShadow = true;
  group.add(back);

  // Side panels
  const sideGeo = new THREE.BoxGeometry(0.16, SHELF_HEIGHT, SHELF_DEPTH);
  for (const s of [-1, 1]) {
    const side = new THREE.Mesh(sideGeo, walnutMat);
    side.position.set(s * (halfW - 0.08), SHELF_HEIGHT / 2, 0);
    side.castShadow = true;
    side.receiveShadow = true;
    group.add(side);
  }

  // Plinth base
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(SHELF_WIDTH + 0.14, 0.24, SHELF_DEPTH + 0.08),
    walnutMat
  );
  plinth.position.set(0, 0.12, 0.02);
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  // Shelf boards + brass edge trim
  const boardYs = [0.54, 1.52, 2.48];
  for (const by of boardYs) {
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(SHELF_WIDTH - 0.2, 0.09, SHELF_DEPTH - 0.04),
      walnutMat
    );
    board.position.set(0, by, 0.01);
    board.castShadow = true;
    board.receiveShadow = true;
    group.add(board);

    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(SHELF_WIDTH - 0.22, 0.028, 0.03),
      brassMat
    );
    trim.position.set(0, by - 0.01, SHELF_DEPTH / 2 - 0.01);
    group.add(trim);
  }

  // Crown molding
  const crown = new THREE.Mesh(
    new THREE.BoxGeometry(SHELF_WIDTH + 0.26, 0.22, SHELF_DEPTH + 0.2),
    walnutMat
  );
  crown.position.set(0, SHELF_HEIGHT + 0.1, 0.05);
  crown.castShadow = true;
  group.add(crown);

  // Top signage plaque facing forward
  const signTex = createShelfSignTexture(label, subtitle);
  const sign = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 0.56, 0.08),
    [
      brassMat, brassMat, brassMat, brassMat,
      new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45, metalness: 0.08 }),
      walnutMat,
    ]
  );
  sign.position.set(0, SHELF_HEIGHT + 0.48, 0.18);
  group.add(sign);

  // Small brass support rods under sign
  for (const sx of [-1.1, 1.1]) {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.22, 8), brassMat);
    rod.position.set(sx, SHELF_HEIGHT + 0.18, 0.18);
    group.add(rod);
  }

  return group;
}

export function createBookMesh(book, copyIndex, totalCopies, pageEdgeTex, sharedCoverTex = null, sharedSpineTex = null) {
  const pal = paletteForBook(book);
  const coverTex = sharedCoverTex || createBookCoverTexture(book, copyIndex, totalCopies);
  const spineTex = sharedSpineTex || createBookSpineTexture(book, copyIndex);

  const sideColor = new THREE.Color(pal.base).multiplyScalar(0.8);
  const coverMat = new THREE.MeshStandardMaterial({
    map: coverTex,
    roughness: 0.52,
    metalness: 0.06,
  });
  const spineMat = new THREE.MeshStandardMaterial({
    map: spineTex,
    roughness: 0.55,
    metalness: 0.08,
  });
  const backMat = new THREE.MeshStandardMaterial({
    color: sideColor,
    roughness: 0.65,
  });
  const pagesMat = new THREE.MeshStandardMaterial({
    map: pageEdgeTex,
    color: 0xf4ead2,
    roughness: 0.9,
  });

  // BoxGeometry face order: +X (right/pages), -X (left/spine), +Y (top/pages), -Y (bottom), +Z (front cover), -Z (back cover)
  const geo = new THREE.BoxGeometry(BOOK_W, BOOK_H, BOOK_D);
  const mesh = new THREE.Mesh(geo, [
    pagesMat,
    spineMat,
    pagesMat,
    pagesMat,
    coverMat,
    backMat,
  ]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createGhostSlot(book, copyIndex, totalCopies) {
  const tex = createCheckedOutSlotTexture(book, copyIndex, totalCopies);
  const geo = new THREE.BoxGeometry(BOOK_W, BOOK_H, 0.03);
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    opacity: 0.65,
    roughness: 0.85,
  });
  const mesh = new THREE.Mesh(geo, mat);
  return mesh;
}

function createPottedPlant() {
  const group = new THREE.Group();
  const potMat = new THREE.MeshStandardMaterial({ color: '#7a4534', roughness: 0.85 });
  const soilMat = new THREE.MeshStandardMaterial({ color: '#2b1e16', roughness: 1 });
  const stemMat = new THREE.MeshStandardMaterial({ color: '#4f3b26', roughness: 0.9 });
  const leafMat = new THREE.MeshStandardMaterial({ color: '#396144', roughness: 0.68 });
  const leafLight = new THREE.MeshStandardMaterial({ color: '#4e7a52', roughness: 0.65 });

  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.28, 0.62, 14), potMat);
  pot.position.y = 0.31;
  pot.castShadow = true;
  pot.receiveShadow = true;
  group.add(pot);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.045, 8, 16), potMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.62;
  group.add(rim);

  const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.05, 12), soilMat);
  soil.position.y = 0.6;
  group.add(soil);

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 1.15, 8), stemMat);
  trunk.position.y = 1.15;
  trunk.castShadow = true;
  group.add(trunk);

  const foliageOffsets = [
    [0, 1.82, 0, 0.44, leafMat],
    [0.24, 1.56, 0.2, 0.32, leafLight],
    [-0.25, 1.58, -0.18, 0.34, leafMat],
    [0.2, 1.62, -0.24, 0.29, leafLight],
    [-0.22, 1.48, 0.22, 0.3, leafMat],
  ];
  for (const [fx, fy, fz, r, mat] of foliageOffsets) {
    const b = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), mat);
    b.position.set(fx, fy, fz);
    b.scale.set(1, 0.85, 1);
    b.castShadow = true;
    group.add(b);
  }
  return group;
}

function createPendantLamp(brassMat) {
  const group = new THREE.Group();
  const cord = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.02, 1.55, 8),
    new THREE.MeshStandardMaterial({ color: '#1b1916', roughness: 0.6 })
  );
  cord.position.y = 0.775;
  group.add(cord);

  const shade = new THREE.Mesh(
    new THREE.ConeGeometry(0.62, 0.36, 18, 1, true),
    new THREE.MeshStandardMaterial({
      color: '#2c4d3e',
      roughness: 0.35,
      metalness: 0.25,
      side: THREE.DoubleSide,
    })
  );
  shade.position.y = 0;
  group.add(shade);

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 0.12, 12), brassMat);
  cap.position.y = 0.18;
  group.add(cap);

  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 12, 10),
    new THREE.MeshBasicMaterial({ color: '#fff3cb' })
  );
  bulb.position.y = -0.06;
  group.add(bulb);

  return group;
}

function createReadingTable(walnutMat, brassMat) {
  const group = new THREE.Group();
  const top = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.1, 1.15), walnutMat);
  top.position.y = 0.78;
  top.castShadow = true;
  top.receiveShadow = true;
  group.add(top);

  const legGeo = new THREE.BoxGeometry(0.1, 0.74, 0.1);
  for (const lx of [-1.04, 1.04]) {
    for (const lz of [-0.45, 0.45]) {
      const leg = new THREE.Mesh(legGeo, walnutMat);
      leg.position.set(lx, 0.37, lz);
      leg.castShadow = true;
      group.add(leg);
    }
  }

  // Green banker's lamp on table
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.04, 12), brassMat);
  base.position.set(0, 0.85, 0);
  group.add(base);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.36, 8), brassMat);
  stem.position.set(0, 1.03, 0);
  group.add(stem);
  const shade = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.11, 0.14),
    new THREE.MeshStandardMaterial({
      color: '#2d7a4f',
      emissive: '#174027',
      emissiveIntensity: 0.45,
      roughness: 0.25,
    })
  );
  shade.position.set(0, 1.21, 0);
  group.add(shade);

  return group;
}

function createLibrarianNPC(brassMat) {
  const group = new THREE.Group();

  const skinMat = new THREE.MeshStandardMaterial({ color: '#e6be9a', roughness: 0.72 });
  const sweaterMat = new THREE.MeshStandardMaterial({ color: '#702738', roughness: 0.75 });
  const apronMat = new THREE.MeshStandardMaterial({ color: '#2b2824', roughness: 0.8 });
  const hairMat = new THREE.MeshStandardMaterial({ color: '#3b2820', roughness: 0.85 });
  const glassesMat = new THREE.MeshStandardMaterial({ color: '#c8a65a', metalness: 0.7, roughness: 0.2 });

  // Torso
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.72, 0.32), sweaterMat);
  torso.position.y = 1.28;
  torso.castShadow = true;
  group.add(torso);

  // Cardigan / lanyard stripe
  const lanyard = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.22, 0.03),
    new THREE.MeshStandardMaterial({ color: '#d8f078', roughness: 0.5 })
  );
  lanyard.position.set(0, 1.46, 0.165);
  group.add(lanyard);

  const badge = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.02), brassMat);
  badge.position.set(0.16, 1.42, 0.17);
  group.add(badge);

  // Skirt / lower body behind counter
  const lower = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.92, 0.3), apronMat);
  lower.position.y = 0.46;
  group.add(lower);

  // Head group (turns to track player!)
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.78, 0);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 18, 16), skinMat);
  head.castShadow = true;
  headPivot.add(head);

  // Hair bun / cap
  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.23, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
    hairMat
  );
  hair.position.y = 0.03;
  headPivot.add(hair);
  const bun = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), hairMat);
  bun.position.set(0, 0.08, -0.2);
  headPivot.add(bun);

  // Glasses
  for (const gx of [-0.08, 0.08]) {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.009, 8, 16), glassesMat);
    rim.position.set(gx, 0.02, 0.21);
    headPivot.add(rim);
  }
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.012, 0.01), glassesMat);
  bridge.position.set(0, 0.02, 0.215);
  headPivot.add(bridge);

  // Eyes
  const eyeMat = new THREE.MeshBasicMaterial({ color: '#1b1917' });
  for (const ex of [-0.08, 0.08]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), eyeMat);
    eye.position.set(ex, 0.02, 0.2);
    headPivot.add(eye);
  }

  // Smile
  const smile = new THREE.Mesh(
    new THREE.TorusGeometry(0.048, 0.008, 6, 12, Math.PI),
    new THREE.MeshBasicMaterial({ color: '#8f4742' })
  );
  smile.position.set(0, -0.05, 0.205);
  smile.rotation.x = Math.PI;
  headPivot.add(smile);

  group.add(headPivot);

  // Arms
  const armGeo = new THREE.BoxGeometry(0.16, 0.56, 0.16);
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.36, 1.56, 0);
  const leftArm = new THREE.Mesh(armGeo, sweaterMat);
  leftArm.position.y = -0.22;
  leftArmPivot.add(leftArm);
  group.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.36, 1.56, 0);
  const rightArm = new THREE.Mesh(armGeo, sweaterMat);
  rightArm.position.y = -0.22;
  rightArmPivot.add(rightArm);
  group.add(rightArmPivot);

  return { group, headPivot, leftArmPivot, rightArmPivot };
}

function createLibrarianDesk(walnutMat, brassMat, deskZ) {
  const group = new THREE.Group();
  group.position.set(0, 0, deskZ);

  const marbleMat = new THREE.MeshStandardMaterial({ color: '#efe9dd', roughness: 0.35 });

  // Main front counter
  const body = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.06, 1.15), walnutMat);
  body.position.set(0, 0.53, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Gold front trim molding
  const frontTrim = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.06, 0.04), brassMat);
  frontTrim.position.set(0, 0.88, 0.58);
  group.add(frontTrim);
  const botTrim = new THREE.Mesh(new THREE.BoxGeometry(5.68, 0.12, 1.24), brassMat);
  botTrim.position.set(0, 0.06, 0);
  group.add(botTrim);

  // Wine accent front panel
  const winePanel = new THREE.Mesh(
    new THREE.BoxGeometry(4.8, 0.68, 0.03),
    new THREE.MeshStandardMaterial({ color: '#702738', roughness: 0.72 })
  );
  winePanel.position.set(0, 0.49, 0.58);
  group.add(winePanel);

  // Marble counter top
  const top = new THREE.Mesh(new THREE.BoxGeometry(5.9, 0.12, 1.38), marbleMat);
  top.position.set(0, 1.12, 0);
  top.castShadow = true;
  top.receiveShadow = true;
  group.add(top);

  // Monitor
  const stand = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.14), new THREE.MeshStandardMaterial({ color: '#22211e' }));
  stand.position.set(-1.35, 1.29, 0.05);
  group.add(stand);
  const screen = new THREE.Mesh(
    new THREE.BoxGeometry(0.72, 0.46, 0.05),
    new THREE.MeshStandardMaterial({ color: '#1b1a18', roughness: 0.3 })
  );
  screen.position.set(-1.35, 1.54, 0.05);
  screen.rotation.y = 0.28;
  group.add(screen);
  const glowScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.64, 0.38),
    new THREE.MeshBasicMaterial({ color: '#d8f078' })
  );
  glowScreen.position.set(-1.345, 1.54, 0.022);
  glowScreen.rotation.y = Math.PI + 0.28;
  group.add(glowScreen);

  // Open ledger book
  const ledger = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.06, 0.42),
    new THREE.MeshStandardMaterial({ color: '#f3ebd8', roughness: 0.9 })
  );
  ledger.position.set(0, 1.21, 0.25);
  group.add(ledger);

  // Banker's lamp on right
  const lBase = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.05, 12), brassMat);
  lBase.position.set(1.55, 1.2, 0.12);
  group.add(lBase);
  const lStem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 8), brassMat);
  lStem.position.set(1.55, 1.4, 0.12);
  group.add(lStem);
  const lShade = new THREE.Mesh(
    new THREE.BoxGeometry(0.36, 0.13, 0.16),
    new THREE.MeshStandardMaterial({
      color: '#2c7e4f',
      emissive: '#174027',
      emissiveIntensity: 0.65,
      roughness: 0.22,
    })
  );
  lShade.position.set(1.55, 1.6, 0.12);
  group.add(lShade);

  // Overhead desk banner sign
  const signTex = createDeskSignTexture();
  const sign = new THREE.Mesh(
    new THREE.BoxGeometry(4.4, 0.92, 0.1),
    [
      brassMat, brassMat, brassMat, brassMat,
      new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ color: '#511c2a', roughness: 0.6 }),
    ]
  );
  sign.position.set(0, 3.85, -0.3);
  group.add(sign);

  // Hanging chains/rods from ceiling
  for (const sx of [-1.7, 1.7]) {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 2.2, 8), brassMat);
    rod.position.set(sx, 5.2, -0.3);
    group.add(rod);
  }

  // Floating label billboard above the desk (UX-05)
  const floatCanvas = document.createElement('canvas');
  floatCanvas.width = 1024;
  floatCanvas.height = 160;
  const fctx = floatCanvas.getContext('2d');
  // Rounded translucent plate
  fctx.fillStyle = 'rgba(23, 20, 17, 0.88)';
  const rr = 28;
  fctx.beginPath();
  fctx.moveTo(8 + rr, 8);
  fctx.arcTo(1016, 8, 1016, 152, rr);
  fctx.arcTo(1016, 152, 8, 152, rr);
  fctx.arcTo(8, 152, 8, 8, rr);
  fctx.arcTo(8, 8, 1016, 8, rr);
  fctx.closePath();
  fctx.fill();
  fctx.strokeStyle = 'rgba(216, 240, 120, 0.85)';
  fctx.lineWidth = 6;
  fctx.stroke();
  fctx.textAlign = 'center';
  fctx.textBaseline = 'middle';
  fctx.fillStyle = '#d8f078';
  fctx.font = 'bold 44px Manrope, sans-serif';
  fctx.fillText('LIBRARIAN CIRCULATION DESK', 512, 64);
  fctx.fillStyle = 'rgba(242, 234, 218, 0.85)';
  fctx.font = '600 30px Manrope, sans-serif';
  fctx.fillText('Bring your books here to borrow', 512, 116);
  const floatTex = new THREE.CanvasTexture(floatCanvas);
  const floatMat = new THREE.SpriteMaterial({ map: floatTex, transparent: true, depthWrite: false });
  const floatLabel = new THREE.Sprite(floatMat);
  floatLabel.scale.set(3.6, 0.56, 1);
  floatLabel.position.set(0, 5.0, 1.5);
  group.add(floatLabel);

  // Floor interaction ring in front of the desk
  const ringMat = new THREE.MeshBasicMaterial({
    color: '#d8f078',
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.38, 40), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(0, 0.025, 1.9);
  group.add(ring);

  const ringFill = new THREE.Mesh(
    new THREE.CircleGeometry(1.15, 40),
    new THREE.MeshBasicMaterial({
      color: '#d8f078',
      transparent: true,
      opacity: 0.09,
      side: THREE.DoubleSide,
    })
  );
  ringFill.rotation.x = -Math.PI / 2;
  ringFill.position.set(0, 0.02, 1.9);
  group.add(ringFill);

  // Librarian standing behind desk facing +Z (toward the user)
  const librarian = createLibrarianNPC(brassMat);
  librarian.group.position.set(0, 0, -1.05);
  group.add(librarian.group);

  return { group, librarian, ring, ringMat, label: floatLabel, deskWorldZ: deskZ, interactPos: new THREE.Vector3(0, 0, deskZ + 1.9) };
}

/**
 * Distribute real books across wooden bookshelves so every single copy is
 * physically represented on the shelves with exact counts and readable covers.
 */
function planShelfLayout(books) {
  // Pack real book copies into shelf slots.
  // When library is small (<= 6 titles), give each title its own dedicated shelf unit
  // so every bookshelf clearly showcases real books with generous readability!
  // When library grows larger, pack multiple titles onto shared shelves cleanly.
  const maxCopiesPerShelf = ROW_ELEVATIONS.length * COPIES_PER_ROW; // 15 copies per unit
  const units = [];

  if (books.length === 0) {
    for (let i = 0; i < 4; i++) {
      units.push({ label: `SHELF ${String.fromCharCode(65 + Math.floor(i / 2))}-${(i % 2) + 1}`, subtitle: 'No books in catalog yet', entries: [] });
    }
    return units;
  }

  if (books.length <= 6) {
    // Dedicated shelf per title (splitting across multiple units if a title has > 15 copies)
    for (const book of books) {
      const total = Math.max(0, Number(book.total_copies) || 0);
      const avail = Math.max(0, Math.min(total, Number(book.available_copies) || 0));
      if (total === 0) continue;

      let remaining = total;
      let copyOffset = 0;
      while (remaining > 0) {
        const take = Math.min(remaining, maxCopiesPerShelf);
        const entries = [];
        for (let k = 0; k < take; k++) {
          const copyIndex = copyOffset + k + 1;
          entries.push({
            book,
            copyIndex,
            totalCopies: total,
            available: copyIndex <= avail,
          });
        }
        units.push({
          label: '', // assigned below
          subtitle: `${book.title} (${avail}/${total} avail)`,
          entries,
        });
        copyOffset += take;
        remaining -= take;
      }
    }
  } else {
    // Compact packing across rows
    let current = { label: '', subtitle: '', entries: [], titles: new Set() };
    for (const book of books) {
      const total = Math.max(0, Number(book.total_copies) || 0);
      const avail = Math.max(0, Math.min(total, Number(book.available_copies) || 0));
      for (let k = 0; k < total; k++) {
        if (current.entries.length >= maxCopiesPerShelf) {
          current.subtitle = Array.from(current.titles).slice(0, 2).join(' · ');
          units.push(current);
          current = { label: '', subtitle: '', entries: [], titles: new Set() };
        }
        current.entries.push({
          book,
          copyIndex: k + 1,
          totalCopies: total,
          available: k + 1 <= avail,
        });
        current.titles.add(book.title);
      }
    }
    if (current.entries.length > 0) {
      current.subtitle = Array.from(current.titles).slice(0, 2).join(' · ');
      units.push(current);
    }
  }

  // Always show at least 4 bookshelves so the room feels like a rich library hall
  while (units.length < 4) {
    units.push({
      label: '',
      subtitle: 'Reserved · Add books in Catalog',
      entries: [],
    });
  }

  // Keep even count for symmetrical left/right aisles
  if (units.length % 2 === 1) {
    units.push({
      label: '',
      subtitle: 'Reserved · Open Shelf',
      entries: [],
    });
  }

  // Assign crisp shelf codes: A-1, A-2, B-1, B-2, ...
  units.forEach((u, idx) => {
    const row = String.fromCharCode(65 + Math.floor(idx / 2));
    const side = (idx % 2) + 1;
    u.label = `SHELF ${row}-${side}`;
    u.code = `${row}-${side}`;
  });

  return units;
}

export function buildLibraryEnvironment(scene, books) {
  const worldGroup = new THREE.Group();
  scene.add(worldGroup);

  const pageEdgeTex = createPageEdgeTexture();
  const walnutMat = new THREE.MeshStandardMaterial({
    map: createWalnutTexture(2, 1),
    roughness: 0.72,
    metalness: 0.05,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: '#d4b15d',
    roughness: 0.28,
    metalness: 0.78,
  });

  const shelfPlans = planShelfLayout(books);
  const pairCount = Math.ceil(shelfPlans.length / 2);

  // Room dimensions expand gracefully with the number of shelf pairs
  const rowSpacingZ = 6.2;
  const firstShelfZ = 3.2;
  const lastShelfZ = firstShelfZ + (pairCount - 1) * rowSpacingZ;
  const deskZ = -6.2;

  const roomWidth = 22;
  const roomMinZ = deskZ - 4.4;
  const roomMaxZ = lastShelfZ + 6.4;
  const roomLength = roomMaxZ - roomMinZ;
  const roomCenterZ = (roomMinZ + roomMaxZ) / 2;
  const wallHeight = 6.4;

  const colliders = []; // Array of { minX, maxX, minZ, maxZ, label }
  const shelfRecords = []; // For minimap + catalog finder beacon
  const pickableBooks = []; // Interactive available book instances
  const allBookSlots = []; // All exact slots (available + checked out)
  const bookTextureCache = new Map();

  // ---------------- Floor ----------------
  const floorTex = createOakFloorTexture();
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(roomWidth, roomLength),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.65, metalness: 0.04 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, roomCenterZ);
  floor.receiveShadow = true;
  worldGroup.add(floor);

  // Wine runner carpet leading straight down the center aisle to the Librarian Desk
  const carpetTex = createCarpetTexture(1, Math.max(3, Math.round(roomLength / 4.2)));
  const carpetLen = roomLength - 3.0;
  const carpet = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, carpetLen),
    new THREE.MeshStandardMaterial({ map: carpetTex, roughness: 0.92 })
  );
  carpet.rotation.x = -Math.PI / 2;
  carpet.position.set(0, 0.012, roomCenterZ + 0.3);
  carpet.receiveShadow = true;
  worldGroup.add(carpet);

  // ---------------- Walls & Ceiling ----------------
  const wallTexLong = createWallTexture(Math.max(3, Math.round(roomLength / 5.5)), 1);
  const wallTexShort = createWallTexture(4, 1);
  const wallMatLong = new THREE.MeshStandardMaterial({ map: wallTexLong, roughness: 0.88 });
  const wallMatShort = new THREE.MeshStandardMaterial({ map: wallTexShort, roughness: 0.88 });

  // Back wall (behind librarian desk)
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(roomWidth, wallHeight, 0.4), wallMatShort);
  backWall.position.set(0, wallHeight / 2, roomMinZ);
  backWall.receiveShadow = true;
  worldGroup.add(backWall);

  // Front wall (behind spawn)
  const frontWall = new THREE.Mesh(new THREE.BoxGeometry(roomWidth, wallHeight, 0.4), wallMatShort);
  frontWall.position.set(0, wallHeight / 2, roomMaxZ);
  worldGroup.add(frontWall);

  // Left & Right walls
  for (const s of [-1, 1]) {
    const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.4, wallHeight, roomLength), wallMatLong);
    sideWall.position.set(s * (roomWidth / 2), wallHeight / 2, roomCenterZ);
    sideWall.receiveShadow = true;
    worldGroup.add(sideWall);
  }

  // Tall sunlit windows along left & right walls
  const windowTex = createWindowTexture();
  const windowMat = new THREE.MeshBasicMaterial({ map: windowTex });
  for (let wz = roomMinZ + 4.8; wz < roomMaxZ - 3.2; wz += 6.2) {
    for (const s of [-1, 1]) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 3.6), windowMat);
      win.position.set(s * (roomWidth / 2 - 0.24), 3.6, wz);
      win.rotation.y = s === -1 ? Math.PI / 2 : -Math.PI / 2;
      worldGroup.add(win);

      // Soft warm light wash on floor from window
      const patch = new THREE.Mesh(
        new THREE.PlaneGeometry(3.2, 2.2),
        new THREE.MeshBasicMaterial({
          color: '#fff4cf',
          transparent: true,
          opacity: 0.09,
          depthWrite: false,
        })
      );
      patch.rotation.x = -Math.PI / 2;
      patch.position.set(s * (roomWidth / 2 - 2.6), 0.015, wz);
      worldGroup.add(patch);
    }
  }

  // Coffered ceiling
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(roomWidth, roomLength),
    new THREE.MeshStandardMaterial({ color: '#dfd5c3', roughness: 0.94 })
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(0, wallHeight, roomCenterZ);
  worldGroup.add(ceiling);

  // Dark walnut ceiling beams + hanging pendant lamps
  for (let bz = roomMinZ + 3.2; bz <= roomMaxZ - 2.2; bz += 6.2) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(roomWidth, 0.36, 0.38), walnutMat);
    beam.position.set(0, wallHeight - 0.18, bz);
    worldGroup.add(beam);

    const lamp = createPendantLamp(brassMat);
    lamp.position.set(0, wallHeight - 1.55, bz);
    worldGroup.add(lamp);

    const pt = new THREE.PointLight('#ffdfaa', 18, 16, 1.5);
    pt.position.set(0, wallHeight - 1.85, bz);
    worldGroup.add(pt);
  }

  // ---------------- Decorative back wall crest behind desk ----------------
  const crestFrame = new THREE.Mesh(
    new THREE.BoxGeometry(3.6, 1.8, 0.12),
    brassMat
  );
  crestFrame.position.set(0, 3.6, roomMinZ + 0.25);
  worldGroup.add(crestFrame);
  const crestInner = new THREE.Mesh(
    new THREE.BoxGeometry(3.38, 1.58, 0.14),
    new THREE.MeshStandardMaterial({
      map: createShelfSignTexture('FOLIO LIBRARY', 'EST. 2026 · READ · EXPLORE · BORROW'),
      roughness: 0.5,
    })
  );
  crestInner.position.set(0, 3.6, roomMinZ + 0.26);
  worldGroup.add(crestInner);

  // ---------------- Librarian Circulation Desk ----------------
  const desk = createLibrarianDesk(walnutMat, brassMat, deskZ);
  worldGroup.add(desk.group);
  colliders.push({
    minX: -3.0,
    maxX: 3.0,
    minZ: deskZ - 0.85,
    maxZ: deskZ + 0.78,
    label: 'Librarian Desk',
  });

  // ---------------- Bookshelves & Exact Real Books ----------------
  const shelfXLeft = -5.6;
  const shelfXRight = 5.6;

  shelfPlans.forEach((plan, idx) => {
    const pairIdx = Math.floor(idx / 2);
    const isLeft = idx % 2 === 0;
    const x = isLeft ? shelfXLeft : shelfXRight;
    const z = firstShelfZ + pairIdx * rowSpacingZ;

    // Face shelves inward toward the central aisle (angled slightly toward spawn so covers are readable from down the aisle!)
    const unit = createBookshelfUnit(walnutMat, brassMat, plan.label, plan.subtitle);
    unit.position.set(x, 0, z);
    // Slight inward/forward rotation makes walking up the aisle show covers immediately
    const rotY = isLeft ? Math.PI * 0.14 : -Math.PI * 0.14;
    unit.rotation.y = rotY;
    worldGroup.add(unit);

    // Subtle beacon pillar above shelf (hidden unless highlighted by Catalog Finder)
    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.45, 2.2, 16, 1, true),
      new THREE.MeshBasicMaterial({
        color: '#d8f078',
        transparent: true,
        opacity: 0.4,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    beacon.position.set(x, SHELF_HEIGHT + 1.9, z);
    beacon.visible = false;
    worldGroup.add(beacon);

    // Approximate conservative AABB collider around rotated shelf
    colliders.push({
      minX: x - SHELF_WIDTH / 2 - 0.15,
      maxX: x + SHELF_WIDTH / 2 + 0.15,
      minZ: z - 0.85,
      maxZ: z + 0.85,
      label: plan.label,
    });

    const bookIdsOnShelf = new Set();

    // Place every exact real copy onto the shelf boards
    plan.entries.forEach((entry, eIdx) => {
      const rowIdx = Math.floor(eIdx / COPIES_PER_ROW);
      const colIdx = eIdx % COPIES_PER_ROW;
      if (rowIdx >= ROW_ELEVATIONS.length) return;

      const slotX = -((COPIES_PER_ROW - 1) * 0.82) / 2 + colIdx * 0.82;
      const slotY = ROW_ELEVATIONS[rowIdx] + BOOK_H / 2 + 0.005;
      const slotZ = 0.04;

      bookIdsOnShelf.add(entry.book.id);

      const cacheKey = `${entry.book.id}-${entry.copyIndex}-${entry.totalCopies}`;
      if (!bookTextureCache.has(cacheKey)) {
        bookTextureCache.set(cacheKey, {
          cover: createBookCoverTexture(entry.book, entry.copyIndex, entry.totalCopies),
          spine: createBookSpineTexture(entry.book, entry.copyIndex),
        });
      }
      const texPair = bookTextureCache.get(cacheKey);

      const slotAnchor = new THREE.Object3D();
      slotAnchor.position.set(slotX, slotY, slotZ);
      unit.add(slotAnchor);

      const ghostMesh = createGhostSlot(entry.book, entry.copyIndex, entry.totalCopies);
      ghostMesh.position.set(slotX, slotY, -0.14);
      ghostMesh.visible = !entry.available;
      unit.add(ghostMesh);

      const mesh = createBookMesh(
        entry.book,
        entry.copyIndex,
        entry.totalCopies,
        pageEdgeTex,
        texPair.cover,
        texPair.spine
      );
      mesh.position.set(slotX, slotY, slotZ);
      // Slight gentle display lean backward against shelf so cover catches overhead warm light
      mesh.rotation.x = -0.12;
      mesh.visible = entry.available;

      const record = {
        uid: `${entry.book.id}#${entry.copyIndex}`,
        book: entry.book,
        copyIndex: entry.copyIndex,
        totalCopies: entry.totalCopies,
        shelfCode: plan.code,
        shelfLabel: plan.label,
        shelfGroup: unit,
        mesh,
        ghostMesh,
        slotAnchor,
        basePos: mesh.position.clone(),
        baseRotX: -0.12,
        state: entry.available ? 'shelf' : 'checked_out', // 'shelf' | 'held' | 'checked_out'
        coverTex: texPair.cover,
        spineTex: texPair.spine,
        pageEdgeTex,
      };
      mesh.userData.bookRecord = record;
      unit.add(mesh);

      allBookSlots.push(record);
      pickableBooks.push(record);
    });

    shelfRecords.push({
      code: plan.code,
      label: plan.label,
      subtitle: plan.subtitle,
      x,
      z,
      width: SHELF_WIDTH,
      depth: SHELF_DEPTH,
      rotY,
      beacon,
      bookIds: Array.from(bookIdsOnShelf),
    });
  });

  // ---------------- Reading Tables & Potted Plants ----------------
  const tablePositions = [
    [-7.8, -1.6],
    [7.8, -1.6],
  ];
  for (const [tx, tz] of tablePositions) {
    const tbl = createReadingTable(walnutMat, brassMat);
    tbl.position.set(tx, 0, tz);
    worldGroup.add(tbl);
    colliders.push({
      minX: tx - 1.32,
      maxX: tx + 1.32,
      minZ: tz - 0.72,
      maxZ: tz + 0.72,
      label: 'Reading Table',
    });
  }

  const plantPositions = [
    [-9.4, roomMinZ + 1.4],
    [9.4, roomMinZ + 1.4],
    [-9.4, roomMaxZ - 1.4],
    [9.4, roomMaxZ - 1.4],
  ];
  for (const [px, pz] of plantPositions) {
    const plant = createPottedPlant();
    plant.position.set(px, 0, pz);
    worldGroup.add(plant);
  }

  // ---------------- Floating Sunlit Dust Motes ----------------
  const moteCount = 120;
  const motePositions = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    motePositions[i * 3] = (Math.random() - 0.5) * (roomWidth - 3);
    motePositions[i * 3 + 1] = 0.8 + Math.random() * 4.5;
    motePositions[i * 3 + 2] = roomMinZ + 2 + Math.random() * (roomLength - 4);
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
  const moteMat = new THREE.PointsMaterial({
    color: '#ffe8b0',
    size: 0.085,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const dustMotes = new THREE.Points(moteGeo, moteMat);
  worldGroup.add(dustMotes);

  // ---------------- Floor Guide Chevron Trail (points to Desk or Searched Shelf) ----------------
  const guideGroup = new THREE.Group();
  const chevronGeo = new THREE.ConeGeometry(0.24, 0.52, 4);
  chevronGeo.rotateX(Math.PI / 2);
  const chevronMat = new THREE.MeshBasicMaterial({
    color: '#d8f078',
    transparent: true,
    opacity: 0.72,
  });
  const chevrons = [];
  for (let i = 0; i < 6; i++) {
    const c = new THREE.Mesh(chevronGeo, chevronMat);
    c.scale.set(1, 0.2, 1);
    c.visible = false;
    guideGroup.add(c);
    chevrons.push(c);
  }
  worldGroup.add(guideGroup);

  const spawnZ = lastShelfZ + 3.2;

  return {
    worldGroup,
    bounds: {
      minX: -roomWidth / 2 + 0.9,
      maxX: roomWidth / 2 - 0.9,
      minZ: roomMinZ + 0.9,
      maxZ: roomMaxZ - 0.9,
      roomWidth,
      roomMinZ,
      roomMaxZ,
      roomLength,
    },
    spawnPos: new THREE.Vector3(0, 0, spawnZ),
    colliders,
    shelfRecords,
    pickableBooks,
    allBookSlots,
    desk,
    dustMotes,
    chevrons,
    dispose() {
      scene.remove(worldGroup);
    },
  };
}
