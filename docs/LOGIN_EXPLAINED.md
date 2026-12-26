# LOGIN_EXPLAINED — The Living Bookshelf

A technical walkthrough of the cinematic 3D login ("The Living Bookshelf") for
the Library Management System. Written for a viva: every file, why it exists,
the techniques used, and how the fallbacks work.

---

## 1. Big picture

The login is a layered page:

1. The user lands on `/login` and sees a dim, warm 3D library bookshelf.
2. A special oxblood book (the hero book) is highlighted.
3. Clicking it plays a GSAP master timeline: pull → present → open → page
   flips → settle.
4. The *right page* of the open book is a **real HTML form**, synced to the
   3D page each frame via a CSS3D overlay. Submitting it posts to the
   existing `/login` route (same backend, same CSRF, same users table).
5. Success plays a short "wax-seal stamp" choreography, then navigates to
   the server-validated redirect. Failure shows a message in the form.

Everything is additive to the existing Flask app. No business logic, tables,
or routes for books/students/transactions were changed.

---

## 2. File-by-file explanation

### Backend (auth, already present + hardened)

| File | What it does |
|---|---|
| `auth.py` | Login helpers: hashing (werkzeug), session CSRF issue/validate, throttling (5 failures → 60s lockout), `safe_next()` open-redirect guard, `login_required`/`role_required` decorators. |
| `app.py` | The `/login` GET/POST route. Reads form-encoded **or** JSON (based on `Accept`), validates CSRF, enforces lockout, clears the session on successful login (anti-fixation), and redirects to a safe `next`. Also `flask create-librarian` CLI. |
| `database.py` | Creates the `users` table (`id, username UNIQUE, password_hash, role, name, student_id, created_at`). No seeds — librarians are created only via the CLI. |
| `tests/test_auth.py` | 11 pytest cases against an isolated temp DB. |

### Vendored libraries (offline-safe, pinned, no CDN)

| File | Version | Why |
|---|---|---|
| `static/vendor/three/three.module.js` | Three.js r160 | WebGL scene. |
| `static/vendor/three/CSS3DRenderer.js` | r160 | Projects the DOM form onto the 3D page. |
| `static/vendor/gsap/gsap.js` | GSAP 3.12.5 (ESM build) | The master timeline. |

All are loaded via an `importmap` in `login.html` → `url_for('static', …)`,
so there are **zero runtime network calls**.

### The 3D modules (`static/js/login/`)

| File | Responsibility |
|---|---|
| `main.js` | Bootstrap. Decides tier (WebGL available + motion preferred?), wires everything, owns rAF loop, tab-hidden pause, debounced resize, preloader fade, global error fallback. |
| `scene.js` | Renderer (ACESFilmic, sRGB, pixelRatio≤2), fov-34 camera, lighting (one shadow-casting key spot + rim + hemisphere fill), ~260 dust particles (shader), 2 volumetric shafts (noise shader), damped mouse parallax. |
| `shelf.js` | Procedural walnut shelf: rows of books (colour/tilt/leaning/gold-foil bands), crown molding, back panel. |
| `heroBook.js` | The special oxblood book: geometry, "LIBRARY" gold-foil CanvasTexture, hinge pivot for opening, id/ hover glow. |
| `pages.js` | The page block + **page-flip** system (vertex-shader curl). |
| `timeline.js` | The **one** GSAP master timeline — every timestamp/easing lives here. |
| `formPanel.js` | Builds the CSS3D DOM panels, syncs the right-page form to the book each frame, and handles the login submit (fetch/JSON + native POST). |

---

## 3. The two big technique decisions

### 3a. Page-flip bend: vertex-shader curl (chosen over a `SkinnedMesh`+bones)

- A page is a plane with **32×2 segments**. The shader bends it around its
  vertical spine axis using a single `uCurl` uniform.
- The curl angle is the same for the whole page, but multiplied per-segment
  so the free corner curls more — giving the classic "page lifting by the
  corner" motion.
- **Why not a SkinnedMesh?** Bones are great for *arbitrary* local
  deformation, but a page flip is a single-axis bend. A shader uniform is
  dramatically cheaper on an integrated GPU (no per-bone matrix transforms),
  trivially debugged (set `uCurl = 0` → flat page), and easy to drive from
  the GSAP timeline (tween the uniform).
- Edge case: a slight edge-darkening gradient is baked into the fragment
  shader so an open page reads as having thickness.

### 3b. DOM→3D sync: CSS3DRenderer (chosen over a `matrix3d` overlay)

- The right page's real HTML form is put inside a `THREE.CSS3DObject`, which
  lives in a separate CSS3D scene sharing the same camera.
- Each frame, `CSS3DRenderer` writes a `matrix3d` transform so the DOM card
  exactly tracks the 3D book page.
- **Why CSS3DRenderer over a hand-rolled `matrix3d` projection?** It is
  battle-tested, handles the full camera transform (incl. perspective
  divide), and keeps the inputs as **real native DOM** — so password
  managers, `autocomplete`, logical tab order, `aria-live`, and focus all
  work normally, which is the whole point of the login form.
- Critical detail: the CSS3D object's width is a CSS-pixel value while the
  book page is measured in world units. We set the object's scale so its
  width equals the page's world width (`scale = pageWorldWidth / panelCssWidth`),
  and offset it ~0.002 along the page normal to avoid z-fighting.

---

## 4. The timeline (all timings in `timeline.js`)

| Beat | Time | What happens |
|---|---|---|
| PULL | 0–1.4s | Hero book slides out of the shelf (+Z); neighbouring shelf nudges back. Input locked. |
| PRESENT | 1.4–2.6s | Book lifts to eye level, straightens, scales to ~70% of viewport width. |
| OPEN | 2.6–3.8s | Front cover hinges open on the spine with a settle. |
| FLIP | 3.8–5.6s | 4–5 pages flip in a staggered curl (ease `power2.inOut`). |
| SETTLE | 5.6–6.6s | Last page lands; right page reveals the form; autofocus on username *after* animation ends. |

The timeline is scrubbable (the `?debug=1` slider). `Skip intro` jumps to the
settled state. On return visits a shortened path plays.

---

## 5. Login flow (works with JS on **or** off)

- **JS off:** the form is a normal `<form method="POST" action="/login">`
  with a hidden CSRF input. The server renders the result (redirect or flash
  error). This is the baseline.
- **JS on:** `formPanel.js` wraps the same form. On submit it:
  1. Sends a `fetch` POST to `/login` with the same CSRF token.
  2. Reads the JSON response: `{ok: true, redirect}` → play success
     choreography then navigate; `{ok: false, error}` → show the error.
  3. On HTTP 401 → "Invalid username or password", clears password, refocuses.
  4. On HTTP 429 → shows the lockout countdown.

The submit handler is wrapped in `try/catch` with `console.debug('[login] …')`
traces and an always-visible message in the `aria-live` region.

---

## 6. Fallbacks (required, all verified)

| Condition | Behaviour |
|---|---|
| `prefers-reduced-motion: reduce` | No 3D. Static parchment card, `html.no3d`. Username focused immediately. |
| No WebGL / context lost / init failure | `main.js` catches → falls back to parchment card. |
| Mobile (<768px) | Single-page spread (left welcome page hidden), full-width form, 44px touch targets, tap pulls the book (no hover). |
| Low-end (avg frame >20ms over first 60 frames) | Auto-drop shadows, pixelRatio→1, dust off (`low-tier`). |

---

## 7. Performance & lifecycle

- Auto quality tier (measured over the first 60 frames).
- `pagehide` → cancel rAF, dispose geometries/materials/context.
- `visibilitychange` (tab hidden) → pause the rAF loop.
- Resize is debounced (150ms); the settle framing recomputes so the book
  re-centres when DevTools is docked.
- One rAF loop; shadows only from the one key spot light.

---

## 8. Security notes

- Passwords hashed with werkzeug (pbkdf2:sha256).
- Session cookie `HttpOnly` + `SameSite=Lax`; `SECRET_KEY` from env with a
  loud warning on the dev fallback.
- `session.clear()` on login (anti-fixation).
- CSRF token required on every POST to `/login`.
- Throttle: 5 failures → 60s lockout.
- `next` must be a safe relative path (open-redirect blocked).

---

## 9. Cross-browser & verification

- Verified against headless Chromium (SwiftShader) for geometry, panel sizes,
  and form/CSRF wiring.
- All assets served from `static/` (offline); no console errors from the app.
- `pytest` suite (11 tests) covers login success/failure, CSRF, protected-
  route redirect, open-redirect blocking, and lockout.
