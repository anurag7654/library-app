// main.js — FOLIO 3D Virtual Library game controller.
// Loads exact real books from /api/3d/books, lets the user walk through
// multi-aisle wooden shelves as a 3rd-person character, pick up real book
// copies with their covers, carry them to the Librarian Desk, and borrow
// them directly through /api/3d/borrow (persisted in SQLite).

import * as THREE from 'three';
import { buildLibraryEnvironment } from './environment.js';
import { createPlayerCharacter } from './character.js';

const MAX_CARRY = 5;
const WALK_SPEED = 5.4;
const SPRINT_SPEED = 8.4;
const PLAYER_RADIUS = 0.42;
const BOOK_INTERACT_DIST = 3.6;
const BOOK_HOVER_DIST = 5.0;
const DESK_INTERACT_DIST = 3.9;
const HOLD_KEY_DURATION = 0.3;
const HOLD_CLICK_DURATION = 0.4;
const FIRST_RUN_KEY = 'folio3d.firstRun';

const rootEl = document.getElementById('library-3d-root');
const canvasHost = document.getElementById('scene-canvas');
const preloader = document.getElementById('sim-preloader');
const webglFallback = document.getElementById('webgl-fallback');

// HUD elements
const hudPrompt = document.getElementById('interact-prompt');
const hudPromptKey = document.getElementById('interact-key');
const hudPromptText = document.getElementById('interact-text');
const hudPromptSub = document.getElementById('interact-sub');
const hudPromptBtn = document.getElementById('interact-btn');

const carryCountEl = document.getElementById('carry-count');
const carryListEl = document.getElementById('carry-list');
const statTitlesEl = document.getElementById('stat-titles');
const statAvailEl = document.getElementById('stat-avail');
const statLoansEl = document.getElementById('stat-loans');
const minimapCanvas = document.getElementById('minimap-canvas');
const minimapCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;
const toastEl = document.getElementById('sim-toast');

// UX enhancements (objective chip, compass, entrance reset)
const objChipEl = document.getElementById('objectives-chip');
const objTextEl = document.getElementById('obj-text');
const compassNeedleEl = document.getElementById('compass-needle');
const resetPosBtn = document.getElementById('reset-pos-btn');

// Modals & drawers
const borrowModal = document.getElementById('borrow-modal');
const borrowItemsEl = document.getElementById('borrow-items');
const borrowDueDate = document.getElementById('borrow-due-date');
const borrowStudentWrap = document.getElementById('borrow-student-wrap');
const borrowStudentSelect = document.getElementById('borrow-student-select');
const borrowSubmitBtn = document.getElementById('borrow-submit-btn');
const borrowFeedbackEl = document.getElementById('borrow-feedback');
const borrowCloseBtn = document.getElementById('borrow-close-btn');

const catalogDrawer = document.getElementById('catalog-drawer');
const catalogToggleBtn = document.getElementById('catalog-toggle-btn');
const catalogCloseBtn = document.getElementById('catalog-close-btn');
const catalogSearchInput = document.getElementById('catalog-search');
const catalogListEl = document.getElementById('catalog-list');

const soundBtn = document.getElementById('sound-toggle-btn');
const dropBtn = document.getElementById('drop-book-btn');
const helpModal = document.getElementById('help-modal');
const helpToggleBtn = document.getElementById('help-toggle-btn');
const helpCloseBtn = document.getElementById('help-close-btn');
const deskOpenBtn = document.getElementById('desk-open-btn');
const firstRunOverlay = document.getElementById('first-run-overlay');
const firstRunBeginBtn = document.getElementById('first-run-begin-btn');

// Boot payload embedded safely in template
const boot = window.__LIBRARY_3D__ || {
  csrfToken: '',
  user: { name: 'Reader', role: 'student' },
  apiBooksUrl: '/api/3d/books',
  apiBorrowUrl: '/api/3d/borrow',
};

let csrfToken = boot.csrfToken || '';
let currentUser = boot.user || { name: 'Reader', role: 'student', active_loans: 0 };
let studentsList = [];
let booksData = [];
let soundEnabled = true;

// Gentle Web Audio chimes for game feel (zero external audio files)
let audioCtx = null;
function playTone(freq, duration = 0.14, type = 'sine', volume = 0.08) {
  if (!soundEnabled) return;
  try {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
    }
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    gain.gain.setValueAtTime(volume, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch {
    // Audio blocked by browser autoplay policy — ignore gracefully
  }
}

function playPickupChime() {
  playTone(523.25, 0.12, 'triangle', 0.07);
  setTimeout(() => playTone(659.25, 0.16, 'triangle', 0.07), 65);
}

function playDropChime() {
  playTone(392, 0.12, 'sine', 0.06);
  setTimeout(() => playTone(311, 0.14, 'sine', 0.06), 60);
}

function playBorrowFanfare() {
  playTone(523.25, 0.14, 'triangle', 0.08);
  setTimeout(() => playTone(659.25, 0.14, 'triangle', 0.08), 80);
  setTimeout(() => playTone(783.99, 0.24, 'triangle', 0.09), 160);
}

function playErrorTone() {
  playTone(196, 0.22, 'sawtooth', 0.06);
  setTimeout(() => playTone(147, 0.3, 'sawtooth', 0.05), 120);
}

let toastTimer = null;
function showToast(msg, kind = 'info') {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.className = `sim-toast visible ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('visible');
  }, 3400);
}

function escapeHtml(text) {
  const d = document.createElement('div');
  d.textContent = text == null ? '' : String(text);
  return d.innerHTML;
}

// ---------------- UX: Objective chip, compass, entrance reset ----------------
function setObjective(text) {
  if (objTextEl) objTextEl.textContent = text;
  if (objChipEl) objChipEl.style.display = '';
}

function updateObjectiveChip() {
  if (!env) return;
  if (modalOpen()) {
    if (!borrowModal.hidden) setObjective('Confirm your loan at the Librarian Desk');
    return;
  }
  if (nearDesk) {
    setObjective(
      carriedBooks.length > 0
        ? 'Borrow your carried books — press E or click Borrow now'
        : 'At the Librarian Desk — bring books here to borrow them'
    );
  } else if (carriedBooks.length > 0) {
    setObjective('Carry your books to the Librarian Desk (follow the golden arrows)');
  } else if (guidedShelfCode) {
    setObjective('Follow the arrows to the highlighted shelf');
  } else if (targetedBook) {
    setObjective('Hold E (or click & hold) to pick up this book');
  } else {
    setObjective('Walk to any shelf & hold E (or click & hold) to pick up a book');
  }
}

function resetToEntrance() {
  if (!env) return;
  player.root.position.copy(env.spawnPos);
  playerYaw = Math.PI;
  cameraYaw = Math.PI;
  cameraPitch = 0.36;
  player.root.rotation.y = playerYaw;
  guidedShelfCode = null;
  updateShelfBeacons();
  showToast('You are back at the entrance. Welcome!', 'info');
  updateObjectiveChip();
}

function updateCompass() {
  if (!compassNeedleEl) return;
  // Map camera yaw (radians, facing -Z when 0) to a compass bearing.
  // When cameraYaw = Math.PI the player faces the entrance; north = -Z.
  const bearingDeg = (((-cameraYaw * 180 / Math.PI) % 360) + 360) % 360;
  compassNeedleEl.style.transform = `translate(-50%, -50%) rotate(${bearingDeg}deg)`;
}

// ---------------- WebGL Setup ----------------
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
} catch {
  if (preloader) preloader.style.display = 'none';
  if (webglFallback) webglFallback.hidden = false;
  throw new Error('WebGL unavailable');
}

renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
canvasHost.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#27201a');
scene.fog = new THREE.Fog('#2c241d', 24, 56);

const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.1, 120);

// Warm daylight + interior chandelier illumination
const hemiLight = new THREE.HemisphereLight('#fff6e5', '#5a432d', 0.95);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight('#fff1d2', 1.35);
sunLight.position.set(12, 16, 10);
sunLight.castShadow = true;
sunLight.shadow.mapSize.width = 2048;
sunLight.shadow.mapSize.height = 2048;
sunLight.shadow.camera.near = 2;
sunLight.shadow.camera.far = 52;
const d = 20;
sunLight.shadow.camera.left = -d;
sunLight.shadow.camera.right = d;
sunLight.shadow.camera.top = d;
sunLight.shadow.camera.bottom = -d;
sunLight.shadow.bias = -0.0005;
scene.add(sunLight);

const fillLight = new THREE.DirectionalLight('#cfe2f5', 0.35);
fillLight.position.set(-10, 8, -8);
scene.add(fillLight);

// Soft glowing highlight halo for the currently targeted book
const highlightGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.61, 0.85, 0.19));
const highlightMat = new THREE.LineBasicMaterial({ color: '#d8f078', linewidth: 2 });
const highlightBox = new THREE.LineSegments(highlightGeo, highlightMat);
highlightBox.visible = false;
scene.add(highlightBox);

// Simulation state
let env = null;
const player = createPlayerCharacter(currentUser.role || 'student');
scene.add(player.root);

let carriedBooks = []; // Array of bookRecord
let flyingAnims = [];  // Active lerp transitions
let holdState = null;  // { rec, duration, startMs, elapsed, source, fired }
let pointerHoldCompleted = false;
let pointerDownPos = { x: 0, y: 0 };
let targetedBook = null;
let nearDesk = false;
let guidedShelfCode = null;
let cameraYaw = Math.PI; // Facing -Z (straight down aisle toward Librarian Desk)
let cameraPitch = 0.36;
let cameraDist = 6.2;
let playerYaw = Math.PI;
let isDragging = false;
let dragMoved = false;
let lastPointer = { x: 0, y: 0 };
let pointerNDC = new THREE.Vector2(-10, -10);
let hoveredBook = null;
const raycaster = new THREE.Raycaster();
const keys = new Set();
const touchMove = { x: 0, y: 0 };

// UX: cinematic landing camera pan (UX-07)
let introActive = true;
let introElapsed = 0;
const INTRO_DURATION = 2.6;
const introStartPos = new THREE.Vector3();
const introStartLook = new THREE.Vector3();

function isFirstRunOpen() {
  return Boolean(firstRunOverlay && !firstRunOverlay.hidden);
}

function hasCompletedFirstRun() {
  try {
    return window.localStorage.getItem(FIRST_RUN_KEY) === '1';
  } catch {
    return true; // If storage is blocked, don't trap the user on every load
  }
}

function markFirstRunComplete() {
  try {
    window.localStorage.setItem(FIRST_RUN_KEY, '1');
  } catch {
    // Ignore storage write errors in restricted browsing contexts
  }
}

function showFirstRunOverlay() {
  if (!firstRunOverlay) return;
  keys.clear();
  isDragging = false;
  cancelHold();
  firstRunOverlay.hidden = false;
  setTimeout(() => firstRunBeginBtn?.focus(), 40);
}

function dismissFirstRunOverlay() {
  if (!firstRunOverlay || firstRunOverlay.hidden) return;
  markFirstRunComplete();
  firstRunOverlay.hidden = true;
  if (env) {
    introActive = true;
    introElapsed = 0;
    introStartPos.set(0, 8.5, env.spawnPos.z - 3.2);
    introStartLook.set(0, 2.4, (env.spawnPos.z + env.desk.deskWorldZ) / 2);
  }
  showToast(`Welcome to FOLIO 3D, ${currentUser.name}! Walk to any shelf to pick up a real book.`, 'info');
  updateObjectiveChip();
}

function modalOpen() {
  return (
    isFirstRunOpen() ||
    (borrowModal && !borrowModal.hidden) ||
    (helpModal && !helpModal.hidden)
  );
}

// ---------------- Data Loading & Environment Rebuild ----------------
async function fetchCatalog() {
  const res = await fetch(boot.apiBooksUrl, { credentials: 'same-origin' });
  if (!res.ok) {
    throw new Error('Could not load library catalog');
  }
  const data = await res.json();
  csrfToken = data.csrf_token || csrfToken;
  currentUser = data.user || currentUser;
  studentsList = Array.isArray(data.students) ? data.students : [];
  booksData = Array.isArray(data.books) ? data.books : [];
  populateStudentsDropdown();
  return data;
}

function populateStudentsDropdown() {
  if (!borrowStudentWrap || !borrowStudentSelect) return;
  if (currentUser.role === 'admin' && studentsList.length > 0) {
    borrowStudentWrap.hidden = false;
    const prev = borrowStudentSelect.value;
    borrowStudentSelect.innerHTML = '<option value="">Borrow for myself (Admin)</option>';
    for (const s of studentsList) {
      const opt = document.createElement('option');
      opt.value = String(s.id);
      opt.textContent = `${s.name} (${s.student_code})`;
      borrowStudentSelect.appendChild(opt);
    }
    if (prev) borrowStudentSelect.value = prev;
  } else {
    borrowStudentWrap.hidden = true;
  }
}

function rebuildWorld({ keepPlayerPos = false } = {}) {
  const prevPos = keepPlayerPos ? player.root.position.clone() : null;
  if (env) {
    env.dispose();
  }
  env = buildLibraryEnvironment(scene, booksData);

  // Clear carried visuals (books are already committed on reload or restored below)
  while (player.carryAnchor.children.length > 0) {
    player.carryAnchor.remove(player.carryAnchor.children[0]);
  }
  carriedBooks = [];
  flyingAnims = [];
  targetedBook = null;
  hoveredBook = null;

  if (prevPos) {
    player.root.position.copy(prevPos);
  } else {
    player.root.position.copy(env.spawnPos);
    playerYaw = Math.PI;
    cameraYaw = Math.PI;
  }
  player.root.rotation.y = playerYaw;

  updateStatsHUD();
  updateCarryHUD();
  renderCatalogList();
}

function updateStatsHUD() {
  const totalTitles = booksData.length;
  const totalAvail = booksData.reduce((acc, b) => acc + (Number(b.available_copies) || 0), 0);
  const availAfterHold = Math.max(0, totalAvail - carriedBooks.length);
  if (statTitlesEl) statTitlesEl.textContent = String(totalTitles);
  if (statAvailEl) statAvailEl.textContent = String(availAfterHold);
  if (statLoansEl) statLoansEl.textContent = String(currentUser.active_loans || 0);
}

function updateCarryHUD() {
  if (carryCountEl) carryCountEl.textContent = `${carriedBooks.length}/${MAX_CARRY}`;
  if (dropBtn) dropBtn.disabled = carriedBooks.length === 0;
  if (deskOpenBtn) {
    deskOpenBtn.classList.toggle('ready', carriedBooks.length > 0);
  }

  if (!carryListEl) return;
  if (carriedBooks.length === 0) {
    carryListEl.innerHTML = '<div class="carry-empty">Walk to a shelf & hold <b>E</b> or click & hold a book to pick it up.</div>';
    return;
  }

  carryListEl.innerHTML = '';
  carriedBooks.forEach((rec, idx) => {
    const item = document.createElement('div');
    item.className = 'carry-item';
    item.innerHTML = `
      <div>
        <strong>${escapeHtml(rec.book.title)}</strong>
        <small>Copy #${rec.copyIndex} · ${escapeHtml(rec.shelfLabel)}</small>
      </div>
      <button type="button" class="carry-drop-x" title="Return to shelf" data-idx="${idx}">✕</button>
    `;
    item.querySelector('button').addEventListener('click', () => putBackBook(idx));
    carryListEl.appendChild(item);
  });
}

function arrangeCarriedStack() {
  carriedBooks.forEach((rec, idx) => {
    const activePickup = flyingAnims.find((a) => a.rec === rec && a.mode === 'pickup');
    if (activePickup) {
      activePickup.slotIndex = idx;
      return;
    }
    if (rec.mesh.parent !== player.carryAnchor) {
      player.carryAnchor.attach(rec.mesh);
    }
    rec.mesh.scale.setScalar(0.68);
    rec.mesh.position.set(0, idx * 0.115, 0);
    rec.mesh.rotation.set(-Math.PI / 2, 0, (idx % 2 === 0 ? 0.04 : -0.05));
    rec.mesh.visible = true;
  });
}

// ---------------- Pick up & Put back ----------------
function pickUpBook(rec) {
  if (!rec || rec.state !== 'shelf') return;
  if (carriedBooks.length >= MAX_CARRY) {
    playErrorTone();
    showToast(`Your arms are full! Carry up to ${MAX_CARRY} books to the Librarian Desk.`, 'warn');
    return;
  }

  rec.state = 'held';
  rec.ghostMesh.visible = true; // Shows slot vacated while holding
  guidedShelfCode = null;
  updateShelfBeacons();

  // Cancel any stale animation for this copy
  flyingAnims = flyingAnims.filter((a) => a.rec !== rec);

  // Compute start transform in world space for smooth fly-to-hands animation
  const startWorldPos = new THREE.Vector3();
  const startWorldQuat = new THREE.Quaternion();
  rec.mesh.getWorldPosition(startWorldPos);
  rec.mesh.getWorldQuaternion(startWorldQuat);

  const slotIndex = carriedBooks.length;
  carriedBooks.push(rec);

  // Move mesh into scene root temporarily while animating
  scene.attach(rec.mesh);
  flyingAnims.push({
    rec,
    t: 0,
    duration: 0.34,
    startPos: startWorldPos,
    startQuat: startWorldQuat,
    mode: 'pickup',
    slotIndex,
  });

  playPickupChime();
  showToast(`Picked up "${rec.book.title}" (Copy #${rec.copyIndex}). Bring it to the Librarian Desk!`, 'success');
  updateCarryHUD();
  updateStatsHUD();
}

function putBackBook(idx = carriedBooks.length - 1) {
  if (idx < 0 || idx >= carriedBooks.length) return;
  const [rec] = carriedBooks.splice(idx, 1);

  // Cancel any in-flight pickup animation so it doesn't fight the return animation
  flyingAnims = flyingAnims.filter((a) => a.rec !== rec);

  const startWorldPos = new THREE.Vector3();
  const startWorldQuat = new THREE.Quaternion();
  rec.mesh.getWorldPosition(startWorldPos);
  rec.mesh.getWorldQuaternion(startWorldQuat);

  rec.state = 'shelf';
  rec.ghostMesh.visible = false;

  scene.attach(rec.mesh);
  flyingAnims.push({
    rec,
    t: 0,
    duration: 0.32,
    startPos: startWorldPos,
    startQuat: startWorldQuat,
    mode: 'return',
  });

  // Re-stack remaining carried books smoothly
  arrangeCarriedStack();
  playDropChime();
  showToast(`Returned "${rec.book.title}" to ${rec.shelfLabel}.`, 'info');
  updateCarryHUD();
  updateStatsHUD();
}

function updateFlyingAnims(dt) {
  for (let i = flyingAnims.length - 1; i >= 0; i--) {
    const a = flyingAnims[i];
    a.t += dt / a.duration;
    const p = Math.min(a.t, 1);
    const ease = 1 - Math.pow(1 - p, 3);

    if (a.mode === 'pickup') {
      const targetWorldPos = new THREE.Vector3(0, a.slotIndex * 0.115, 0);
      player.carryAnchor.localToWorld(targetWorldPos);
      const targetWorldQuat = new THREE.Quaternion();
      player.carryAnchor.getWorldQuaternion(targetWorldQuat);
      const flatQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, a.slotIndex % 2 === 0 ? 0.04 : -0.05));
      targetWorldQuat.multiply(flatQ);

      a.rec.mesh.position.lerpVectors(a.startPos, targetWorldPos, ease);
      a.rec.mesh.position.y += Math.sin(p * Math.PI) * 0.42;
      a.rec.mesh.quaternion.slerpQuaternions(a.startQuat, targetWorldQuat, ease);
      const s = THREE.MathUtils.lerp(1, 0.68, ease);
      a.rec.mesh.scale.setScalar(s);

      if (p >= 1) {
        arrangeCarriedStack();
        flyingAnims.splice(i, 1);
      }
    } else if (a.mode === 'return') {
      const targetWorldPos = new THREE.Vector3();
      const targetWorldQuat = new THREE.Quaternion();
      a.rec.slotAnchor.getWorldPosition(targetWorldPos);
      a.rec.slotAnchor.getWorldQuaternion(targetWorldQuat);
      const tiltQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(a.rec.baseRotX, 0, 0));
      targetWorldQuat.multiply(tiltQ);

      a.rec.mesh.position.lerpVectors(a.startPos, targetWorldPos, ease);
      a.rec.mesh.position.y += Math.sin(p * Math.PI) * 0.35;
      a.rec.mesh.quaternion.slerpQuaternions(a.startQuat, targetWorldQuat, ease);
      const s = THREE.MathUtils.lerp(0.68, 1, ease);
      a.rec.mesh.scale.setScalar(s);

      if (p >= 1) {
        a.rec.shelfGroup.add(a.rec.mesh);
        a.rec.mesh.position.copy(a.rec.basePos);
        a.rec.mesh.rotation.set(a.rec.baseRotX, 0, 0);
        a.rec.mesh.scale.setScalar(1);
        a.rec.mesh.visible = true;
        flyingAnims.splice(i, 1);
      }
    }
  }
}

// ---------------- Borrow Modal (Librarian Desk) ----------------
function openBorrowModal() {
  if (!borrowModal) return;
  borrowFeedbackEl.textContent = '';
  borrowFeedbackEl.className = 'borrow-feedback';
  renderBorrowItems();

  // Default minimum due date = today
  if (borrowDueDate && !borrowDueDate.min) {
    borrowDueDate.min = new Date().toISOString().split('T')[0];
  }
  borrowModal.hidden = false;
  keys.clear();
}

function closeBorrowModal() {
  if (!borrowModal) return;
  borrowModal.hidden = true;
}

function renderBorrowItems() {
  if (!borrowItemsEl) return;
  if (carriedBooks.length === 0) {
    borrowItemsEl.innerHTML = `
      <div class="borrow-empty">
        You aren't carrying any books yet.<br>
        Walk to a bookshelf and pick up a book first!
      </div>
    `;
    borrowSubmitBtn.disabled = true;
    return;
  }

  borrowSubmitBtn.disabled = false;
  borrowItemsEl.innerHTML = '';
  carriedBooks.forEach((rec, idx) => {
    const row = document.createElement('div');
    row.className = 'borrow-row';
    row.innerHTML = `
      <div>
        <strong>${escapeHtml(rec.book.title)}</strong>
        <small>by ${escapeHtml(rec.book.author || 'Unknown')} · Copy #${rec.copyIndex} (${escapeHtml(rec.shelfLabel)})</small>
      </div>
      <button type="button" class="borrow-remove" data-idx="${idx}">Put back</button>
    `;
    row.querySelector('button').addEventListener('click', () => {
      putBackBook(idx);
      renderBorrowItems();
    });
    borrowItemsEl.appendChild(row);
  });
}

async function submitBorrow() {
  if (carriedBooks.length === 0) return;

  borrowSubmitBtn.disabled = true;
  borrowSubmitBtn.textContent = 'Borrowing…';
  borrowFeedbackEl.textContent = '';
  borrowFeedbackEl.className = 'borrow-feedback';

  const payload = {
    csrf_token: csrfToken,
    items: carriedBooks.map((rec) => ({ book_id: rec.book.id })),
    due_date: borrowDueDate && borrowDueDate.value ? borrowDueDate.value : null,
    student_id:
      currentUser.role === 'admin' && borrowStudentSelect && borrowStudentSelect.value
        ? Number(borrowStudentSelect.value)
        : null,
  };

  try {
    const res = await fetch(boot.apiBorrowUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok && !data.succeeded) {
      playErrorTone();
      borrowFeedbackEl.textContent = data.error || (data.results && data.results[0]?.message) || 'Could not borrow selected books.';
      borrowFeedbackEl.className = 'borrow-feedback error';
      borrowSubmitBtn.disabled = false;
      borrowSubmitBtn.textContent = 'Confirm & Borrow';
      return;
    }

    // Update local DB mirror so shelves reflect exact remaining copies!
    if (Array.isArray(data.books)) {
      booksData = data.books;
    }
    if (typeof data.active_loans === 'number') {
      currentUser.active_loans = data.active_loans;
    }

    playBorrowFanfare();
    const msg =
      data.failed > 0
        ? `Borrowed ${data.succeeded} book(s); ${data.failed} could not be issued.`
        : `Successfully borrowed ${data.succeeded} book(s)! Enjoy reading.`;
    showToast(msg, 'success');

    closeBorrowModal();
    rebuildWorld({ keepPlayerPos: true });
    borrowSubmitBtn.textContent = 'Confirm & Borrow';
  } catch {
    playErrorTone();
    borrowFeedbackEl.textContent = 'Network error while contacting the librarian desk.';
    borrowFeedbackEl.className = 'borrow-feedback error';
    borrowSubmitBtn.disabled = false;
    borrowSubmitBtn.textContent = 'Confirm & Borrow';
  }
}

// ---------------- Catalog Finder Drawer ----------------
function updateShelfBeacons() {
  if (!env) return;
  for (const s of env.shelfRecords) {
    s.beacon.visible = guidedShelfCode !== null && s.code === guidedShelfCode;
  }
}

function renderCatalogList() {
  if (!catalogListEl) return;
  const query = (catalogSearchInput?.value || '').trim().toLowerCase();
  const filtered = booksData.filter(
    (b) =>
      !query ||
      String(b.title).toLowerCase().includes(query) ||
      String(b.author).toLowerCase().includes(query)
  );

  if (filtered.length === 0) {
    catalogListEl.innerHTML = '<div class="catalog-empty">No matching books in library catalog.</div>';
    return;
  }

  catalogListEl.innerHTML = '';
  for (const book of filtered) {
    const shelf = env?.shelfRecords.find((s) => s.bookIds.includes(book.id));
    const heldCount = carriedBooks.filter((c) => c.book.id === book.id).length;
    const availNow = Math.max(0, (Number(book.available_copies) || 0) - heldCount);

    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'catalog-item';
    card.innerHTML = `
      <div class="catalog-item-top">
        <strong>${escapeHtml(book.title)}</strong>
        <span class="catalog-pill ${availNow > 0 ? 'avail' : 'out'}">${availNow}/${book.total_copies}</span>
      </div>
      <div class="catalog-item-meta">
        <span>by ${escapeHtml(book.author)}</span>
        <span>${shelf ? escapeHtml(shelf.label) : 'No shelf'}</span>
      </div>
    `;
    card.addEventListener('click', () => {
      if (shelf) {
        guidedShelfCode = shelf.code;
        updateShelfBeacons();
        showToast(`Guiding you to ${shelf.label} for "${book.title}"`, 'info');
      }
      catalogDrawer.hidden = true;
    });
    catalogListEl.appendChild(card);
  }
}

// ---------------- Collision Detection ----------------
function resolveCollisions(pos) {
  pos.x = THREE.MathUtils.clamp(pos.x, env.bounds.minX, env.bounds.maxX);
  pos.z = THREE.MathUtils.clamp(pos.z, env.bounds.minZ, env.bounds.maxZ);

  for (const box of env.colliders) {
    const closestX = THREE.MathUtils.clamp(pos.x, box.minX, box.maxX);
    const closestZ = THREE.MathUtils.clamp(pos.z, box.minZ, box.maxZ);
    const dx = pos.x - closestX;
    const dz = pos.z - closestZ;
    const distSq = dx * dx + dz * dz;

    if (distSq < PLAYER_RADIUS * PLAYER_RADIUS) {
      const dist = Math.sqrt(distSq);
      if (dist > 0.0001) {
        const push = PLAYER_RADIUS - dist;
        pos.x += (dx / dist) * push;
        pos.z += (dz / dist) * push;
      } else {
        // Inside AABB fallback: push out along shortest axis
        const toLeft = Math.abs(pos.x - box.minX);
        const toRight = Math.abs(box.maxX - pos.x);
        const toMinZ = Math.abs(pos.z - box.minZ);
        const toMaxZ = Math.abs(box.maxZ - pos.z);
        const m = Math.min(toLeft, toRight, toMinZ, toMaxZ);
        if (m === toLeft) pos.x = box.minX - PLAYER_RADIUS;
        else if (m === toRight) pos.x = box.maxX + PLAYER_RADIUS;
        else if (m === toMinZ) pos.z = box.minZ - PLAYER_RADIUS;
        else pos.z = box.maxZ + PLAYER_RADIUS;
      }
    }
  }
}

// ---------------- Targeting & Prompt ----------------
function updateTargeting() {
  const playerPos = player.root.position;
  const deskDist = Math.hypot(playerPos.x - env.desk.interactPos.x, playerPos.z - env.desk.interactPos.z);
  nearDesk = deskDist <= DESK_INTERACT_DIST;

  // Prefer hovered book if within reachable distance
  let best = null;
  if (hoveredBook && hoveredBook.state === 'shelf') {
    const wp = new THREE.Vector3();
    hoveredBook.mesh.getWorldPosition(wp);
    if (Math.hypot(wp.x - playerPos.x, wp.z - playerPos.z) <= BOOK_HOVER_DIST) {
      best = hoveredBook;
    }
  }

  // Otherwise pick closest available book in reach
  if (!best) {
    let bestDist = BOOK_INTERACT_DIST;
    const wp = new THREE.Vector3();
    for (const rec of env.pickableBooks) {
      if (rec.state !== 'shelf') continue;
      rec.mesh.getWorldPosition(wp);
      const dist = Math.hypot(wp.x - playerPos.x, wp.z - playerPos.z);
      if (dist < bestDist) {
        bestDist = dist;
        best = rec;
      }
    }
  }

  targetedBook = best;

  if (targetedBook) {
    const wp = new THREE.Vector3();
    const wq = new THREE.Quaternion();
    targetedBook.mesh.getWorldPosition(wp);
    targetedBook.mesh.getWorldQuaternion(wq);
    highlightBox.position.copy(wp);
    highlightBox.quaternion.copy(wq);
    highlightBox.visible = true;
    // Gentle hover pulse (UX-08) + subtle expansion glow during hold (UX-09)
    const holdBoost =
      holdState && holdState.rec === targetedBook
        ? 0.08 * Math.min(1, holdState.elapsed / holdState.duration)
        : 0;
    const pulse = 1 + 0.06 * Math.sin(simTime * 6) + holdBoost;
    highlightBox.scale.setScalar(pulse);
  } else {
    highlightBox.visible = false;
  }

  if (modalOpen()) {
    hudPrompt.hidden = true;
    if (holdState) cancelHold();
    return;
  }

  if (nearDesk) {
    if (holdState) cancelHold();
    hudPrompt.hidden = false;
    hudPromptKey.textContent = 'E';
    hudPromptText.textContent =
      carriedBooks.length > 0
        ? `Borrow ${carriedBooks.length} book${carriedBooks.length > 1 ? 's' : ''} at Librarian Desk`
        : 'Talk to Librarian';
    hudPromptSub.textContent =
      carriedBooks.length > 0
        ? 'Confirm your loan to add to your account'
        : 'Bring books from the shelves here to borrow them';
    hudPromptBtn.textContent = carriedBooks.length > 0 ? 'Borrow now' : 'Open desk';
  } else if (targetedBook) {
    const heldCount = carriedBooks.filter((c) => c.book.id === targetedBook.book.id).length;
    const availNow = Math.max(0, (Number(targetedBook.book.available_copies) || 0) - heldCount);
    const holdingThis = holdState && holdState.rec === targetedBook;
    hudPrompt.hidden = false;
    hudPromptKey.textContent = 'E';
    hudPromptText.textContent = holdingThis
      ? `Picking up "${targetedBook.book.title}"…`
      : `Hold to pick "${targetedBook.book.title}"`;
    hudPromptSub.textContent = `by ${targetedBook.book.author} · Copy #${targetedBook.copyIndex} (${availNow}/${targetedBook.totalCopies} left on shelf)`;
    hudPromptBtn.textContent = holdingThis ? 'Holding…' : 'Hold to pick';
  } else {
    if (holdState) cancelHold();
    hudPrompt.hidden = true;
  }

  // Hover cursor + objective chip (UX-08 / UX-02)
  const showInteract = !modalOpen() && !hudPrompt.hidden;
  canvasHost?.classList.toggle('pointer-cursor', showInteract);
  updateObjectiveChip();
}

function hasActiveBookFlight() {
  return flyingAnims.some((a) => a.mode === 'pickup' || a.mode === 'return');
}

function setHoldProgressVisual(progress) {
  if (!hudPrompt) return;
  const activeForTarget = Boolean(holdState && holdState.rec === targetedBook);
  const clamped = activeForTarget ? THREE.MathUtils.clamp(progress, 0, 1) : 0;
  hudPrompt.style.setProperty('--hold-progress', clamped.toFixed(3));
  hudPrompt.setAttribute('data-holding', activeForTarget ? 'true' : 'false');
  hudPrompt.setAttribute('data-hold-pct', String(Math.round(clamped * 100)));
  hudPrompt.classList.toggle('is-holding', activeForTarget);
}

function cancelHold() {
  if (!holdState && (!hudPrompt || hudPrompt.getAttribute('data-holding') !== 'true')) return;
  holdState = null;
  setHoldProgressVisual(0);
}

function isBookWithinReach(rec) {
  if (!rec || !rec.mesh) return false;
  const wp = new THREE.Vector3();
  rec.mesh.getWorldPosition(wp);
  const maxDist = rec === hoveredBook ? BOOK_HOVER_DIST : Math.max(BOOK_INTERACT_DIST, BOOK_HOVER_DIST);
  return Math.hypot(wp.x - player.root.position.x, wp.z - player.root.position.z) <= maxDist;
}

function beginHold(rec, duration, source) {
  if (!rec || rec.state !== 'shelf') return;
  if (nearDesk || modalOpen() || hasActiveBookFlight()) return;
  if (holdState && holdState.rec === rec) return;
  holdState = { rec, duration, startMs: performance.now(), elapsed: 0, source, fired: false };
  setHoldProgressVisual(0);
}

function updateHold() {
  if (!holdState) return;
  if (
    modalOpen() ||
    nearDesk ||
    hasActiveBookFlight() ||
    holdState.rec.state !== 'shelf' ||
    holdState.rec !== targetedBook ||
    !isBookWithinReach(holdState.rec)
  ) {
    cancelHold();
    return;
  }
  holdState.elapsed = (performance.now() - holdState.startMs) / 1000;
  const progress = Math.min(1, holdState.elapsed / holdState.duration);
  setHoldProgressVisual(progress);
  if (progress >= 1 && !holdState.fired) {
    holdState.fired = true;
    const rec = holdState.rec;
    const source = holdState.source;
    cancelHold();
    if (source === 'pointer') pointerHoldCompleted = true;
    pickUpBook(rec);
  }
}

function triggerPrimaryAction() {
  if (modalOpen()) return;
  if (nearDesk) {
    openBorrowModal();
  }
}

// ---------------- Minimap ----------------
function drawMinimap() {
  if (!minimapCtx || !env) return;
  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  minimapCtx.clearRect(0, 0, w, h);

  // Background
  minimapCtx.fillStyle = 'rgba(26, 23, 20, 0.9)';
  minimapCtx.fillRect(0, 0, w, h);

  const b = env.bounds;
  const pad = 12;
  const scaleX = (w - pad * 2) / b.roomWidth;
  const scaleZ = (h - pad * 2) / b.roomLength;
  const s = Math.min(scaleX, scaleZ);
  const offX = (w - b.roomWidth * s) / 2;
  const offZ = (h - b.roomLength * s) / 2;

  const toMapX = (wx) => offX + (wx + b.roomWidth / 2) * s;
  const toMapY = (wz) => offZ + (wz - b.roomMinZ) * s;

  // Room outline
  minimapCtx.strokeStyle = 'rgba(216, 204, 182, 0.35)';
  minimapCtx.lineWidth = 1.5;
  minimapCtx.strokeRect(offX, offZ, b.roomWidth * s, b.roomLength * s);

  // Carpet center line
  minimapCtx.fillStyle = 'rgba(112, 39, 56, 0.45)';
  minimapCtx.fillRect(toMapX(-1.7), offZ + 6, 3.4 * s, b.roomLength * s - 12);

  // Librarian Desk
  minimapCtx.fillStyle = '#d8f078';
  minimapCtx.fillRect(toMapX(-2.8), toMapY(env.desk.deskWorldZ - 0.55), 5.6 * s, 1.3 * s);
  minimapCtx.fillStyle = '#201f1d';
  minimapCtx.font = 'bold 8px sans-serif';
  minimapCtx.textAlign = 'center';
  minimapCtx.fillText('DESK', toMapX(0), toMapY(env.desk.deskWorldZ + 0.35));

  // Shelves
  for (const shelf of env.shelfRecords) {
    const hasGuided = guidedShelfCode === shelf.code;
    minimapCtx.fillStyle = hasGuided
      ? '#d8f078'
      : shelf.bookIds.length > 0
        ? '#c89e5a'
        : 'rgba(160, 145, 125, 0.35)';
    const sw = shelf.width * s;
    const sd = 1.1 * s;
    minimapCtx.fillRect(toMapX(shelf.x) - sw / 2, toMapY(shelf.z) - sd / 2, sw, sd);

    // Shelf label (UX-04)
    if (shelf.bookIds.length > 0) {
      minimapCtx.fillStyle = 'rgba(255, 250, 242, 0.85)';
      minimapCtx.font = 'bold 8px sans-serif';
      minimapCtx.textAlign = 'center';
      minimapCtx.fillText(shelf.code, toMapX(shelf.x), toMapY(shelf.z) + sd / 2 + 9);
    }
  }

  // Route line from player to current guide target (UX-04)
  let routeTarget = null;
  if (carriedBooks.length > 0) {
    routeTarget = { x: 0, z: env.desk.deskWorldZ };
  } else if (guidedShelfCode) {
    const gs = env.shelfRecords.find((r) => r.code === guidedShelfCode);
    if (gs) routeTarget = { x: gs.x, z: gs.z };
  }
  if (routeTarget) {
    minimapCtx.strokeStyle = 'rgba(216, 240, 120, 0.75)';
    minimapCtx.lineWidth = 1.6;
    minimapCtx.setLineDash([3, 3]);
    minimapCtx.beginPath();
    minimapCtx.moveTo(toMapX(player.root.position.x), toMapY(player.root.position.z));
    minimapCtx.lineTo(toMapX(routeTarget.x), toMapY(routeTarget.z));
    minimapCtx.stroke();
    minimapCtx.setLineDash([]);
  }

  // Player dot + facing triangle
  const px = toMapX(player.root.position.x);
  const py = toMapY(player.root.position.z);
  minimapCtx.save();
  minimapCtx.translate(px, py);
  minimapCtx.rotate(-playerYaw + Math.PI);
  minimapCtx.fillStyle = '#fffdf8';
  minimapCtx.beginPath();
  minimapCtx.moveTo(0, -6);
  minimapCtx.lineTo(4.5, 5);
  minimapCtx.lineTo(-4.5, 5);
  minimapCtx.closePath();
  minimapCtx.fill();
  minimapCtx.restore();
}

// ---------------- Event Listeners ----------------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

window.addEventListener('keydown', (e) => {
  if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) {
    if (e.key === 'Escape') {
      closeBorrowModal();
      if (catalogDrawer) catalogDrawer.hidden = true;
      if (helpModal) helpModal.hidden = true;
    }
    return;
  }

  const k = e.key.toLowerCase();

  // Keep Tab trapped inside first-run dialog and preserve native Enter/Space button activation
  if (isFirstRunOpen()) {
    if (k === 'tab') {
      const focusables = firstRunOverlay.querySelectorAll('button:not([disabled]), a[href]');
      if (focusables.length > 0) {
        e.preventDefault();
        focusables[0].focus();
      }
    }
    return;
  }

  const isButtonOrLink = e.target && ['BUTTON', 'A'].includes(e.target.tagName);
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k) || (k === ' ' && !isButtonOrLink)) {
    e.preventDefault();
  }

  if (k === 'escape') {
    closeBorrowModal();
    if (catalogDrawer) catalogDrawer.hidden = true;
    if (helpModal) helpModal.hidden = true;
    return;
  }

  if (k === 'e' || (k === ' ' && !isButtonOrLink)) {
    if (e.repeat || modalOpen()) return;
    if (nearDesk) {
      openBorrowModal();
    } else if (targetedBook) {
      beginHold(targetedBook, HOLD_KEY_DURATION, 'key');
    }
    return;
  }
  if (k === 'f' && carriedBooks.length > 0 && !modalOpen()) {
    putBackBook(carriedBooks.length - 1);
    return;
  }
  if (k === 'b' && catalogDrawer) {
    catalogDrawer.hidden = !catalogDrawer.hidden;
    if (!catalogDrawer.hidden) {
      renderCatalogList();
      catalogSearchInput?.focus();
    }
    return;
  }
  if (k === 'h' && helpModal) {
    helpModal.hidden = !helpModal.hidden;
    return;
  }

  keys.add(k);
});

window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if ((k === 'e' || k === ' ') && holdState && holdState.source === 'key') {
    cancelHold();
  }
  keys.delete(k);
});

window.addEventListener('blur', () => {
  keys.clear();
  cancelHold();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    keys.clear();
    cancelHold();
  }
});

// Orbit camera with mouse drag; hold on a reachable book to pick it up!
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (modalOpen()) return;
  isDragging = true;
  dragMoved = false;
  pointerHoldCompleted = false;
  lastPointer = { x: e.clientX, y: e.clientY };
  pointerDownPos = { x: e.clientX, y: e.clientY };

  if (env && !nearDesk && !hasActiveBookFlight()) {
    pointerNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointerNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointerNDC, camera);
    const meshes = env.pickableBooks.filter((r) => r.state === 'shelf').map((r) => r.mesh);
    const hits = raycaster.intersectObjects(meshes, false);
    if (hits.length > 0) {
      const rec = hits[0].object.userData.bookRecord;
      if (rec) {
        const wp = new THREE.Vector3();
        rec.mesh.getWorldPosition(wp);
        const dist = Math.hypot(wp.x - player.root.position.x, wp.z - player.root.position.z);
        if (dist <= BOOK_HOVER_DIST) {
          hoveredBook = rec;
          targetedBook = rec;
          beginHold(rec, HOLD_CLICK_DURATION, 'pointer');
        }
      }
    }
  }
});

window.addEventListener('pointermove', (e) => {
  pointerNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointerNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;

  if (!isDragging || modalOpen()) return;
  const dx = e.clientX - lastPointer.x;
  const dy = e.clientY - lastPointer.y;
  const totalDist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
  if (totalDist > 4) {
    dragMoved = true;
    if (holdState && holdState.source === 'pointer') cancelHold();
  }

  cameraYaw -= dx * 0.0055;
  cameraPitch = THREE.MathUtils.clamp(cameraPitch + dy * 0.0045, 0.14, 1.05);
  lastPointer = { x: e.clientX, y: e.clientY };
});

window.addEventListener('pointerup', (e) => {
  const wasHoldingPointer = Boolean(holdState && holdState.source === 'pointer');
  if (wasHoldingPointer) cancelHold();
  const skipPostHoldRaycast = pointerHoldCompleted;
  pointerHoldCompleted = false;

  if (!skipPostHoldRaycast && isDragging && !dragMoved && !modalOpen() && env && e.target === renderer.domElement) {
    raycaster.setFromCamera(pointerNDC, camera);
    const meshes = env.pickableBooks.filter((r) => r.state === 'shelf').map((r) => r.mesh);
    const hits = raycaster.intersectObjects(meshes, false);
    if (hits.length > 0) {
      const rec = hits[0].object.userData.bookRecord;
      if (rec) {
        const wp = new THREE.Vector3();
        rec.mesh.getWorldPosition(wp);
        const dist = Math.hypot(wp.x - player.root.position.x, wp.z - player.root.position.z);
        if (dist > BOOK_HOVER_DIST) {
          guidedShelfCode = rec.shelfCode;
          updateShelfBeacons();
          showToast(`Walk closer to ${rec.shelfLabel} to pick up "${rec.book.title}".`, 'info');
        }
      }
    } else if (nearDesk) {
      const deskHits = raycaster.intersectObject(env.desk.group, true);
      if (deskHits.length > 0) {
        openBorrowModal();
      }
    }
  }
  isDragging = false;
});

renderer.domElement.addEventListener('wheel', (e) => {
  if (modalOpen()) return;
  cameraDist = THREE.MathUtils.clamp(cameraDist + e.deltaY * 0.004, 3.6, 10.5);
}, { passive: true });

// UI button wiring
hudPromptBtn?.addEventListener('click', triggerPrimaryAction);
hudPromptBtn?.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (modalOpen() || nearDesk || !targetedBook) return;
  e.preventDefault();
  beginHold(targetedBook, HOLD_KEY_DURATION, 'button');
});
hudPromptBtn?.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (modalOpen() || nearDesk || !targetedBook || e.repeat) return;
  e.preventDefault();
  beginHold(targetedBook, HOLD_KEY_DURATION, 'button-key');
});
hudPromptBtn?.addEventListener('keyup', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && holdState && holdState.source === 'button-key') {
    cancelHold();
  }
});
hudPromptBtn?.addEventListener('blur', () => {
  if (holdState && holdState.source === 'button-key') cancelHold();
});
['pointerup', 'pointerleave', 'pointercancel'].forEach((evt) => {
  hudPromptBtn?.addEventListener(evt, () => {
    if (holdState && holdState.source === 'button') cancelHold();
  });
});
deskOpenBtn?.addEventListener('click', openBorrowModal);
borrowCloseBtn?.addEventListener('click', closeBorrowModal);
borrowSubmitBtn?.addEventListener('click', submitBorrow);
dropBtn?.addEventListener('click', () => putBackBook(carriedBooks.length - 1));
resetPosBtn?.addEventListener('click', resetToEntrance);

catalogToggleBtn?.addEventListener('click', () => {
  catalogDrawer.hidden = !catalogDrawer.hidden;
  if (!catalogDrawer.hidden) renderCatalogList();
});
catalogCloseBtn?.addEventListener('click', () => {
  catalogDrawer.hidden = true;
});
catalogSearchInput?.addEventListener('input', renderCatalogList);

soundBtn?.addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  soundBtn.textContent = soundEnabled ? '🔊' : '🔇';
  soundBtn.title = soundEnabled ? 'Mute sound' : 'Unmute sound';
});

helpToggleBtn?.addEventListener('click', () => {
  helpModal.hidden = !helpModal.hidden;
});
helpCloseBtn?.addEventListener('click', () => {
  helpModal.hidden = true;
});
firstRunBeginBtn?.addEventListener('click', dismissFirstRunOverlay);

// Touch/on-screen D-pad buttons
document.querySelectorAll('[data-move]').forEach((btn) => {
  const dir = btn.getAttribute('data-move');
  const setDir = (active) => {
    if (dir === 'up') touchMove.y = active ? 1 : 0;
    if (dir === 'down') touchMove.y = active ? -1 : 0;
    if (dir === 'left') touchMove.x = active ? -1 : 0;
    if (dir === 'right') touchMove.x = active ? 1 : 0;
  };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    setDir(true);
  });
  btn.addEventListener('pointerup', () => setDir(false));
  btn.addEventListener('pointerleave', () => setDir(false));
  btn.addEventListener('pointercancel', () => setDir(false));
});

// ---------------- Main Loop ----------------
const clock = new THREE.Clock();
let simTime = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  simTime += dt;

  if (!env) return;

  // Camera yaw keys (Q/C) for effortless keyboard-only turning
  if (!modalOpen()) {
    if (keys.has('q')) cameraYaw += dt * 1.9;
    if (keys.has('c')) cameraYaw -= dt * 1.9;
  }

  // Movement vector relative to cameraYaw
  let inputForward = 0;
  let inputRight = 0;
  if (!modalOpen()) {
    if (keys.has('w') || keys.has('arrowup')) inputForward += 1;
    if (keys.has('s') || keys.has('arrowdown')) inputForward -= 1;
    if (keys.has('d') || keys.has('arrowright')) inputRight += 1;
    if (keys.has('a') || keys.has('arrowleft')) inputRight -= 1;
    inputForward += touchMove.y;
    inputRight += touchMove.x;
  }

  let speed = 0;
  const moveLen = Math.hypot(inputForward, inputRight);
  if (moveLen > 0.05) {
    inputForward /= Math.max(moveLen, 1);
    inputRight /= Math.max(moveLen, 1);

    const forward = new THREE.Vector3(Math.sin(cameraYaw), 0, Math.cos(cameraYaw));
    const right = new THREE.Vector3(-Math.cos(cameraYaw), 0, Math.sin(cameraYaw));
    const moveDir = new THREE.Vector3()
      .addScaledVector(forward, inputForward)
      .addScaledVector(right, inputRight)
      .normalize();

    const maxSpeed = keys.has('shift') ? SPRINT_SPEED : WALK_SPEED;
    speed = maxSpeed;

    player.root.position.addScaledVector(moveDir, speed * dt);
    resolveCollisions(player.root.position);

    const targetYaw = Math.atan2(moveDir.x, moveDir.z);
    let diff = targetYaw - playerYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    playerYaw += diff * Math.min(1, dt * 11);
    player.root.rotation.y = playerYaw;
  }

  // Character animation
  player.update(dt, speed, carriedBooks.length > 0);
  updateFlyingAnims(dt);

  // Raycast hover detection
  if (!modalOpen() && !isDragging) {
    raycaster.setFromCamera(pointerNDC, camera);
    const meshes = env.pickableBooks.filter((r) => r.state === 'shelf').map((r) => r.mesh);
    const hits = raycaster.intersectObjects(meshes, false);
    hoveredBook = hits.length > 0 ? hits[0].object.userData.bookRecord : null;
  }

  // Update librarian NPC idle + wave when player approaches carrying a book
  const deskTarget = env.desk.interactPos;
  const playerPos = player.root.position;
  const distToDesk = Math.hypot(playerPos.x - deskTarget.x, playerPos.z - deskTarget.z);
  const lib = env.desk.librarian;
  const lookAngle = Math.atan2(playerPos.x, playerPos.z - env.desk.deskWorldZ);
  lib.headPivot.rotation.y = THREE.MathUtils.clamp(lookAngle * 0.65, -0.65, 0.65);
  lib.headPivot.position.y = 1.78 + Math.sin(simTime * 2.1) * 0.015;
  if (carriedBooks.length > 0 && distToDesk < 7.5) {
    lib.rightArmPivot.rotation.x = -2.2 + Math.sin(simTime * 7.5) * 0.22;
    lib.rightArmPivot.rotation.z = -0.3;
  } else {
    lib.rightArmPivot.rotation.x = THREE.MathUtils.lerp(lib.rightArmPivot.rotation.x, 0, 0.12);
    lib.rightArmPivot.rotation.z = THREE.MathUtils.lerp(lib.rightArmPivot.rotation.z, 0, 0.12);
  }

  // Pulse desk ring & guide chevrons when carrying books or searching a shelf
  const pulse = 0.5 + 0.5 * Math.sin(simTime * 4.2);
  env.desk.ringMat.opacity = carriedBooks.length > 0 ? 0.5 + pulse * 0.42 : 0.28 + pulse * 0.14;
  env.desk.ring.scale.setScalar(carriedBooks.length > 0 ? 1 + pulse * 0.07 : 1);

  let guideTarget = null;
  if (carriedBooks.length > 0) {
    guideTarget = env.desk.interactPos;
  } else if (guidedShelfCode) {
    const s = env.shelfRecords.find((r) => r.code === guidedShelfCode);
    if (s) {
      guideTarget = new THREE.Vector3(s.x, 0, s.z);
      s.beacon.material.opacity = 0.26 + pulse * 0.22;
      s.beacon.rotation.y += dt * 1.4;
    }
  }

  if (guideTarget) {
    const dir = new THREE.Vector3().subVectors(guideTarget, playerPos);
    dir.y = 0;
    const dist = dir.length();
    if (dist > 2.2) {
      dir.normalize();
      const angle = Math.atan2(dir.x, dir.z);
      env.chevrons.forEach((c, idx) => {
        const stepDist = 1.6 + idx * 1.35 + ((simTime * 1.8) % 1.35);
        if (stepDist < dist - 0.8) {
          c.visible = true;
          c.position.set(playerPos.x + dir.x * stepDist, 0.055, playerPos.z + dir.z * stepDist);
          c.rotation.y = angle;
        } else {
          c.visible = false;
        }
      });
    } else {
      env.chevrons.forEach((c) => { c.visible = false; });
    }
  } else {
    env.chevrons.forEach((c) => { c.visible = false; });
  }

  // Gentle dust drift
  env.dustMotes.rotation.y = simTime * 0.012;
  env.dustMotes.position.y = Math.sin(simTime * 0.5) * 0.14;

  // Floating desk label gentle bob (UX-05)
  if (env.desk.label) {
    env.desk.label.position.y = 5.0 + Math.sin(simTime * 1.6) * 0.06;
  }

  // Smooth third-person orbit camera behind player
  const camOffset = new THREE.Vector3(
    -Math.sin(cameraYaw) * Math.cos(cameraPitch) * cameraDist,
    Math.sin(cameraPitch) * cameraDist + 1.55,
    -Math.cos(cameraYaw) * Math.cos(cameraPitch) * cameraDist
  );
  const desiredCamPos = playerPos.clone().add(camOffset);
  // Keep camera comfortably inside walls
  desiredCamPos.x = THREE.MathUtils.clamp(desiredCamPos.x, env.bounds.minX - 0.15, env.bounds.maxX + 0.15);
  desiredCamPos.z = THREE.MathUtils.clamp(desiredCamPos.z, env.bounds.minZ - 0.15, env.bounds.maxZ + 0.15);
  desiredCamPos.y = Math.max(1.25, desiredCamPos.y);

  camera.position.lerp(desiredCamPos, Math.min(1, dt * 8));
  const lookAtTarget = new THREE.Vector3(playerPos.x, playerPos.y + 1.45, playerPos.z);
  if (introActive && env) {
    introElapsed += dt;
    const t = Math.min(1, introElapsed / INTRO_DURATION);
    const ease = 1 - Math.pow(1 - t, 3);
    camera.position.lerpVectors(introStartPos, desiredCamPos, ease);
    const lookInterp = new THREE.Vector3().lerpVectors(introStartLook, lookAtTarget, ease);
    camera.lookAt(lookInterp);
    if (t >= 1) introActive = false;
  } else {
    camera.position.lerp(desiredCamPos, Math.min(1, dt * 8));
    camera.lookAt(lookAtTarget);
  }

  updateTargeting();
  updateHold();
  drawMinimap();
  updateCompass();

  renderer.render(scene, camera);
}

// ---------------- Boot ----------------
async function start() {
  try {
    await fetchCatalog();
    rebuildWorld({ keepPlayerPos: false });
    if (preloader) {
      preloader.classList.add('fade-out');
      setTimeout(() => { preloader.style.display = 'none'; }, 380);
    }
    if (rootEl) rootEl.classList.add('ready');

    introStartPos.set(0, 8.5, env.spawnPos.z - 3.2);
    introStartLook.set(0, 2.4, (env.spawnPos.z + env.desk.deskWorldZ) / 2);

    if (!hasCompletedFirstRun()) {
      introActive = false;
      showFirstRunOverlay();
    } else {
      introActive = true;
      introElapsed = 0;
      showToast(`Welcome to FOLIO 3D, ${currentUser.name}! Walk to any shelf to pick up a real book.`, 'info');
    }
    updateObjectiveChip();
    animate();
  } catch (err) {
    console.error('3D library startup failed:', err);
    if (preloader) preloader.style.display = 'none';
    showToast('Could not load library books. Please refresh the page.', 'error');
  }
}

start();
