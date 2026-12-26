// scene.js — owns the renderer, camera, lights, dust, volumetric light
// shafts and the damped mouse parallax. Nothing here animates the hero book
// or the shelf; it only provides the stage that shelf.js / heroBook.js.
// (and later timeline.js) render onto. Kept framework-free and self-contained
// so the login page works even if a sub-system fails.

import * as THREE from 'three';

export function createScene(container, { maxDpr = 2 } = {}) {
  // ---- Renderer ----------------------------------------------------------
  // ACESFilmic + sRGB give the warm, filmic "fortnight in a lamp-lit study"
  // grade without any post-processing cost on integrated GPUs.
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.32;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x140d08); // --walnut-900

  // ---- Camera ------------------------------------------------------------
  // fov 34 = cinematic compression (per brief); the z sits at shelf middle.
  const camera = new THREE.PerspectiveCamera(
    34,
    container.clientWidth / container.clientHeight,
    0.1,
    60
  );
  camera.position.set(0, 1.6, 9);
  camera.lookAt(0, 1.4, 0);

  // ---- Lights ------------------------------------------------------------
  // ONE warm key spot (window light, top-left) casts shadows. A faint cool
  // rim light and low hemisphere fill keep the shadows readable without
  // adding more shadow-casters.
  const key = new THREE.SpotLight(0xffd9a8, 3.4, 26, 0.62, 0.6, 1.6);
  key.position.set(-4.2, 6.5, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0004;
  scene.add(key);

  // Faint warm fill from the lower-right so spines don't fall to black.
  const warmFill = new THREE.DirectionalLight(0xffe0b8, 0.45);
  warmFill.position.set(-2, 1, 4);
  scene.add(warmFill);

  const rim = new THREE.DirectionalLight(0x5f7f9f, 0.5);
  rim.position.set(4, 2, -6);
  scene.add(rim);

  const fill = new THREE.HemisphereLight(0x2b1b10, 0x140d08, 0.55);
  scene.add(fill);

  // ---- Dust particles ----------------------------------------------------
  // ~300 soft sprites drifting slowly, brighter near the light shaft. A
  // single Points object is extremely cheap; we shift it in update().
  // ---- Dust particles ----------------------------------------------------
  // Soft round sprites concentrated inside the key-light volume (upper-left)
  // and near the shelf. Per-particle size/brightness are encoded into
  // attributes and resolved in a tiny points shader (~1 draw call).
  const dustCount = 260;
  const dustGeo = new THREE.BufferGeometry();
  const pos = new Float32Array(dustCount * 3);
  const seed = new Float32Array(dustCount);
  const sizeArr = new Float32Array(dustCount);
  const brightArr = new Float32Array(dustCount);
  for (let i = 0; i < dustCount; i++) {
    const inShaft = Math.random() < 0.7;
    pos[i * 3] = inShaft ? -5 + Math.random() * 3.4 : (Math.random() - 0.5) * 7;
    pos[i * 3 + 1] = Math.random() * 4.4 + 0.4;
    pos[i * 3 + 2] = inShaft ? -1 + Math.random() * 2.4 : (Math.random() - 0.5) * 5;
    seed[i] = Math.random() * Math.PI * 2;
    sizeArr[i] = 1 + Math.random() * 2.2; // 1-3.2px
    brightArr[i] = inShaft ? 0.6 + Math.random() * 0.4 : 0.18 + Math.random() * 0.2;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  dustGeo.setAttribute('aSize', new THREE.BufferAttribute(sizeArr, 1));
  dustGeo.setAttribute('aBright', new THREE.BufferAttribute(brightArr, 1));

  const dustMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: renderer.getPixelRatio() },
    },
    vertexShader: `
      attribute float aSeed;
      attribute float aSize;
      attribute float aBright;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vBright;
      void main() {
        vec3 p = position;
        p.y = 0.4 + (sin(uTime * 0.3 + aSeed) * 0.5 + 0.5) * 4.2;
        p.x += sin(uTime * 0.4 + aSeed) * 0.05;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vBright = aBright;
        gl_PointSize = aSize * uPixelRatio * (12.0 / -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying float vBright;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r = length(d);
        float a = smoothstep(0.5, 0.0, r);
        a *= a;
        gl_FragColor = vec4(1.0, 0.88, 0.66, a * vBright);
      }`,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  scene.add(dust);

  // ---- Volumetric light shafts ------------------------------------------
  // Two additive transparent planes with a noise shader that slowly animates
  // the shaft's brightness. Drawn from the top-left key light toward the
  // shelf. Cheap: 2 extra draw calls, no shadows.
  // ---- Volumetric light shafts ------------------------------------------
  // Soft-edged gradient planes (alpha fades both ways + softly side-to-side)
  // with subtle animated noise. Additive and low-key so they never look like
  // hard polygons.
  const shaftCanvas = document.createElement('canvas');
  shaftCanvas.width = 128;
  shaftCanvas.height = 512;
  const sx = shaftCanvas.getContext('2d');
  const hg = sx.createLinearGradient(0, 0, 128, 0);
  hg.addColorStop(0, 'rgba(255,214,150,0)');
  hg.addColorStop(0.5, 'rgba(255,214,150,1)');
  hg.addColorStop(1, 'rgba(255,214,150,0)');
  sx.fillStyle = hg;
  sx.fillRect(0, 0, 128, 512);
  const vg = sx.createLinearGradient(0, 0, 0, 512);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(0.5, 'rgba(0,0,0,1)');
  vg.addColorStop(1, 'rgba(0,0,0,0)');
  sx.globalCompositeOperation = 'destination-in';
  sx.fillStyle = vg;
  sx.fillRect(0, 0, 128, 512);
  const shaftTex = new THREE.CanvasTexture(shaftCanvas);

  const shaftGeo = new THREE.PlaneGeometry(2.2, 6.2, 1, 1);
  const shaftMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTex: { value: shaftTex },
      uTime: { value: 0 },
      uOpacity: { value: 0.11 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D uTex;
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float tex = texture2D(uTex, vUv).a;
        float n = 0.82 + 0.18 * sin(vUv.y * 18.0 - uTime * 0.5);
        float a = tex * n * uOpacity;
        gl_FragColor = vec4(1.0, 0.86, 0.62, a);
      }`,
  });
  const shaft1 = new THREE.Mesh(shaftGeo, shaftMat);
  shaft1.position.set(-3.2, 3.6, 1.0);
  shaft1.rotation.set(0.45, 0.35, -0.3);
  scene.add(shaft1);
  const shaft2 = shaft1.clone();
  shaft2.position.set(-4.0, 2.8, 0.3);
  shaft2.rotation.set(0.65, 0.5, -0.5);
  scene.add(shaft2);

  // ---- Pointer parallax (damped) ----------------------------------------
  // Map normalized pointer to a target offset, then ease the camera eye
  // toward it each frame (damped = feels weighty, never snaps).
  const parallax = { x: 0, y: 0, tx: 0, ty: 0 };
  let reduced = false;

  function onPointer(e) {
    parallax.tx = (e.clientX / window.innerWidth - 0.5) * 0.5; // ±0.25
    parallax.ty = (e.clientY / window.innerHeight - 0.5) * 0.4;
  }
  function onTouch(e) {
    // Mobile: much smaller parallax; only first touch matters.
    const t = e.touches[0];
    if (t) {
      parallax.tx = (t.clientX / window.innerWidth - 0.5) * 0.2;
      parallax.ty = (t.clientY / window.innerHeight - 0.5) * 0.15;
    }
  }
  window.addEventListener('pointermove', onPointer, { passive: true });
  window.addEventListener('touchmove', onTouch, { passive: true });

  let time = 0;
  function tick() {
    time += 0.016;
    // Damped parallax: camera nudges by a fraction of the remaining delta.
    parallax.x += (parallax.tx - parallax.x) * 0.05;
    parallax.y += (parallax.ty - parallax.y) * 0.05;
    camera.position.x = parallax.x;
    camera.position.y = 1.6 + parallax.y * 0.6;
    camera.lookAt(parallax.x * 1.2, 1.4, 0);

    // Dust motion lives in its shader; only advance the time uniforms here.
    dustMat.uniforms.uTime.value = time;
    shaftMat.uniforms.uTime.value = time;
    return time;
  }

  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    dustMat.uniforms.uPixelRatio.value = renderer.getPixelRatio();
  }
  window.addEventListener('resize', () => {
    clearTimeout(resize._t);
    resize._t = setTimeout(resize, 150); // debounced
  });

  function render() {
    renderer.render(scene, camera);
  }

  function dispose() {
    window.removeEventListener('pointermove', onPointer);
    window.removeEventListener('touchmove', onTouch);
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
        else o.material.dispose();
      }
    });
    renderer.dispose();
    if (renderer.domElement.parentNode) {
      renderer.domElement.parentNode.removeChild(renderer.domElement);
    }
  }

  return { scene, camera, renderer, dust, shaftMat, tick, resize, render, dispose };
}
