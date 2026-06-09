// ─────────────────────────────────────────────────────────────
// ZENITH — roll the world beneath you
//
// The mote hangs fixed at the zenith. The planet is the
// controller: drag anywhere to spin it (with real inertia —
// flick it and it keeps rolling). Steer sparks into the mote,
// steer thorns and comets away from it.
// ─────────────────────────────────────────────────────────────

import * as THREE from "three";

const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ── tuning ──────────────────────────────────────────────────

const PLANET_R = 1.6;          // base planet radius
const TERRAIN_AMP = 0.085;     // terrain displacement (fraction of R)
const MOTE_R = 0.115;          // mote radius
const COLLECT_ANGLE = 0.155;   // rad — spark pickup cone
const THORN_ANGLE = 0.125;     // rad — thorn hit cone
const COMET_ANGLE = 0.13;      // rad — comet hit cone
const MAX_SPIN = 5.2;          // rad/s cap on planet angular speed
const SPIN_DAMPING = 0.55;     // exponential damping when released
const COMBO_WINDOW = 3.0;      // seconds to keep a chain alive
const HEARTS_MAX = 3;
const HURT_GRACE = 1.4;        // invulnerability seconds after a hit

// ── renderer / scene / camera ───────────────────────────────

const canvas = document.getElementById("stage");

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 80);
const CAM_BASE = new THREE.Vector3(0, 1.45, 5.4);
camera.position.copy(CAM_BASE);
camera.lookAt(0, 0.25, 0);

function fitCamera() {
  camera.aspect = innerWidth / innerHeight;
  // pull back on narrow (portrait) screens so the planet fits
  const z = THREE.MathUtils.clamp(5.4 * (1 / Math.min(1, camera.aspect * 1.25)), 5.4, 8.6);
  CAM_BASE.set(0, 1.45 * (z / 5.4), z);
  camera.updateProjectionMatrix();
}
fitCamera();

// ── lights ──────────────────────────────────────────────────

scene.add(new THREE.AmbientLight(0x29515c, 0.85));

const sun = new THREE.DirectionalLight(0xe9fff4, 1.7);
sun.position.set(3.5, 4, 2.5);
scene.add(sun);

const underglow = new THREE.PointLight(0x16606a, 9, 14);
underglow.position.set(-3, -2.5, -3);
scene.add(underglow);

// the mote casts warm light onto the planet below it
const moteLight = new THREE.PointLight(0xffd9a0, 7, 4.5, 1.6);
scene.add(moteLight);

// ── shared glow sprite texture ──────────────────────────────

function makeGlowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.25, "rgba(255,255,255,0.55)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const glowTex = makeGlowTexture();

function makeGlow(color, scale) {
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  s.scale.setScalar(scale);
  return s;
}

// ── procedural terrain noise (sum of random plane waves) ────

const NOISE_WAVES = [];
{
  const rnd = () => Math.random() * 2 - 1;
  const bands = [
    { freq: 1.6, amp: 0.5, n: 4 },
    { freq: 3.4, amp: 0.3, n: 5 },
    { freq: 7.0, amp: 0.2, n: 6 },
  ];
  for (const b of bands) {
    for (let i = 0; i < b.n; i++) {
      NOISE_WAVES.push({
        k: new THREE.Vector3(rnd(), rnd(), rnd()).normalize().multiplyScalar(b.freq),
        phase: Math.random() * Math.PI * 2,
        amp: b.amp / b.n,
      });
    }
  }
}

function terrainNoise(p) {
  // p: unit direction. returns roughly [-1, 1]
  let s = 0;
  for (const w of NOISE_WAVES) s += w.amp * Math.sin(p.dot(w.k) + w.phase);
  return THREE.MathUtils.clamp(s * 1.9, -1, 1);
}

function surfaceRadius(dir) {
  return PLANET_R * (1 + TERRAIN_AMP * terrainNoise(dir));
}

// ── the planet ──────────────────────────────────────────────

const planet = new THREE.Group();
scene.add(planet);

function buildTerrain() {
  const geo = new THREE.SphereGeometry(PLANET_R, 110, 110);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();

  // bioluminescent biome ramp: abyssal floor → reef → mossy flora → glowing peaks
  const ramp = [
    { h: -1.0, c: new THREE.Color(0x0a2236) },
    { h: -0.25, c: new THREE.Color(0x123c4a) },
    { h: 0.1, c: new THREE.Color(0x1e5e54) },
    { h: 0.55, c: new THREE.Color(0x3f9678) },
    { h: 1.0, c: new THREE.Color(0xb9ffd9) },
  ];
  const tmpC = new THREE.Color();
  function rampColor(h) {
    for (let i = 0; i < ramp.length - 1; i++) {
      if (h <= ramp[i + 1].h) {
        const t = (h - ramp[i].h) / (ramp[i + 1].h - ramp[i].h);
        return tmpC.copy(ramp[i].c).lerp(ramp[i + 1].c, THREE.MathUtils.clamp(t, 0, 1));
      }
    }
    return tmpC.copy(ramp[ramp.length - 1].c);
  }

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const h = terrainNoise(v);
    v.multiplyScalar(PLANET_R * (1 + TERRAIN_AMP * h));
    pos.setXYZ(i, v.x, v.y, v.z);
    const c = rampColor(h);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.85,
      metalness: 0.05,
    })
  );
  planet.add(mesh);

  // shallow luminous sea filling the lowlands
  const sea = new THREE.Mesh(
    new THREE.SphereGeometry(PLANET_R * 0.992, 72, 72),
    new THREE.MeshStandardMaterial({
      color: 0x0e2e40,
      emissive: 0x0a3d46,
      emissiveIntensity: 0.55,
      roughness: 0.15,
      metalness: 0.1,
      transparent: true,
      opacity: 0.94,
    })
  );
  planet.add(sea);

  // bioluminescent spores scattered over land
  const N = 260;
  const sp = new Float32Array(N * 3);
  const dir = new THREE.Vector3();
  for (let i = 0; i < N; i++) {
    let tries = 0;
    do {
      dir.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
    } while (
      ++tries < 40 &&
      (dir.lengthSq() > 1 || dir.lengthSq() < 0.05 || terrainNoise(dir.clone().normalize()) < 0.05)
    );
    dir.normalize().multiplyScalar(surfaceRadius(dir) + 0.012);
    sp.set([dir.x, dir.y, dir.z], i * 3);
  }
  const sporeGeo = new THREE.BufferGeometry();
  sporeGeo.setAttribute("position", new THREE.BufferAttribute(sp, 3));
  const spores = new THREE.Points(
    sporeGeo,
    new THREE.PointsMaterial({
      color: 0x9ff5d2,
      size: 0.028,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  planet.add(spores);
  return spores;
}
const spores = buildTerrain();

// ── the mote (player) — fixed in world space ────────────────

const MOTE_DIR = new THREE.Vector3(0, 0.62, 0.785).normalize();
const MOTE_POS = MOTE_DIR.clone().multiplyScalar(PLANET_R * (1 + TERRAIN_AMP) + 0.21);

const mote = new THREE.Group();
const moteCore = new THREE.Mesh(
  new THREE.SphereGeometry(MOTE_R, 28, 28),
  new THREE.MeshStandardMaterial({
    color: 0xffe9c2,
    emissive: 0xffc861,
    emissiveIntensity: 1.6,
    roughness: 0.3,
  })
);
mote.add(moteCore);
mote.add(makeGlow(0xffc861, 1.05));
mote.position.copy(MOTE_POS);
scene.add(mote);
moteLight.position.copy(MOTE_POS);

// ── starfield ───────────────────────────────────────────────

{
  const N = 500;
  const sp = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const d = new THREE.Vector3(
      Math.random() * 2 - 1,
      Math.random() * 2 - 1,
      Math.random() * 2 - 1
    ).normalize().multiplyScalar(14 + Math.random() * 24);
    sp.set([d.x, d.y, d.z], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(sp, 3));
  const stars = new THREE.Points(
    g,
    new THREE.PointsMaterial({
      color: 0x7fc4bd,
      size: 0.05,
      transparent: true,
      opacity: 0.7,
      sizeAttenuation: true,
      depthWrite: false,
    })
  );
  scene.add(stars);
}

// ── trackball input with inertia ────────────────────────────

const spin = new THREE.Vector3(0, 0.18, 0); // angular velocity (world, rad/s)
let dragging = false;
let lastX = 0, lastY = 0, lastT = 0;
const ROT_PER_PX = 0.0052;

const tmpQ = new THREE.Quaternion();
const tmpAxis = new THREE.Vector3();

function rotatePlanet(axis, angle) {
  if (angle === 0) return;
  tmpQ.setFromAxisAngle(tmpAxis.copy(axis).normalize(), angle);
  planet.quaternion.premultiply(tmpQ);
}

function onPointerDown(e) {
  if (e.target.closest("button")) return;
  dragging = true;
  canvas.classList.add("dragging");
  lastX = e.clientX; lastY = e.clientY; lastT = performance.now();
  spin.multiplyScalar(0.25); // grabbing slows the world
  canvas.setPointerCapture?.(e.pointerId);
}

function onPointerMove(e) {
  if (!dragging) return;
  const now = performance.now();
  const dx = e.clientX - lastX;
  const dy = e.clientY - lastY;
  const dt = Math.max((now - lastT) / 1000, 1 / 240);
  lastX = e.clientX; lastY = e.clientY; lastT = now;

  // drag right → planet spins about +Y; drag down → about +X
  tmpAxis.set(dy * ROT_PER_PX, dx * ROT_PER_PX, 0);
  const angle = tmpAxis.length();
  if (angle > 0) {
    rotatePlanet(tmpAxis, angle);
    // velocity estimate for release inertia (smoothed)
    const target = tmpAxis.clone().normalize().multiplyScalar(Math.min(angle / dt, MAX_SPIN));
    spin.lerp(target, 0.4);
  }
}

function onPointerUp(e) {
  dragging = false;
  canvas.classList.remove("dragging");
  canvas.releasePointerCapture?.(e.pointerId);
}

canvas.addEventListener("pointerdown", onPointerDown);
window.addEventListener("pointermove", onPointerMove);
window.addEventListener("pointerup", onPointerUp);
window.addEventListener("pointercancel", onPointerUp);

// ── synth audio (no asset files) ────────────────────────────

let audioCtx = null;
let masterGain = null;
let muted = false;

function ensureAudio() {
  if (audioCtx) {
    if (audioCtx.state === "suspended") audioCtx.resume();
    return;
  }
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.5;
    masterGain.connect(audioCtx.destination);
  } catch {
    audioCtx = null;
  }
}

function blip(freq, dur = 0.14, type = "sine", vol = 0.5, when = 0) {
  if (!audioCtx || muted) return;
  const t0 = audioCtx.currentTime + when;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(g).connect(masterGain);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

const sfx = {
  collect(combo) {
    const f = 520 * Math.pow(2, Math.min(combo, 10) / 12);
    blip(f, 0.16, "sine", 0.42);
    blip(f * 2, 0.1, "sine", 0.14);
  },
  hurt() {
    blip(160, 0.3, "sawtooth", 0.4);
    blip(95, 0.42, "square", 0.28, 0.03);
  },
  clear() {
    [523, 659, 784, 1047].forEach((f, i) => blip(f, 0.22, "triangle", 0.34, i * 0.09));
  },
  over() {
    [392, 311, 233, 155].forEach((f, i) => blip(f, 0.34, "sawtooth", 0.26, i * 0.16));
  },
};

const muteBtn = document.getElementById("mute-btn");
muteBtn.addEventListener("click", () => {
  ensureAudio();
  muted = !muted;
  document.getElementById("snd-on").hidden = muted;
  document.getElementById("snd-off").hidden = !muted;
});

// ── entities ────────────────────────────────────────────────

const sparks = [];   // collectibles (children of planet)
const thorns = [];   // surface hazards (children of planet)
const comets = [];   // world-space orbiting hazards
const bursts = [];   // particle bursts
const W = new THREE.Vector3(); // scratch world position

function randomSurfaceDir(minAngleFromMote = 0.6, avoid = [], minSep = 0.32) {
  const d = new THREE.Vector3();
  for (let tries = 0; tries < 80; tries++) {
    d.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
    if (d.lengthSq() > 1 || d.lengthSq() < 0.04) continue;
    d.normalize();
    // keep spawn away from wherever the mote currently hovers (in planet-local space)
    const localMote = MOTE_DIR.clone().applyQuaternion(planet.quaternion.clone().invert());
    if (d.angleTo(localMote) < minAngleFromMote) continue;
    let ok = true;
    for (const a of avoid) {
      if (d.angleTo(a) < minSep) { ok = false; break; }
    }
    if (ok) return d.clone();
  }
  return d.normalize().clone();
}

const sparkGeo = new THREE.OctahedronGeometry(0.085);
const sparkMat = new THREE.MeshStandardMaterial({
  color: 0xffe2a8,
  emissive: 0xffc861,
  emissiveIntensity: 1.3,
  roughness: 0.25,
  metalness: 0.3,
});

function spawnSpark(avoid) {
  const dir = randomSurfaceDir(0.55, avoid, 0.3);
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(sparkGeo, sparkMat);
  group.add(mesh);
  group.add(makeGlow(0xffc861, 0.55));
  group.userData = { dir, base: surfaceRadius(dir) + 0.14, phase: Math.random() * Math.PI * 2, mesh };
  group.position.copy(dir).multiplyScalar(group.userData.base);
  planet.add(group);
  sparks.push(group);
  return dir;
}

const thornConeGeo = new THREE.ConeGeometry(0.052, 0.26, 6);
const thornMat = new THREE.MeshStandardMaterial({
  color: 0x35101f,
  emissive: 0xff4d6d,
  emissiveIntensity: 0.75,
  roughness: 0.5,
  flatShading: true,
});

function spawnThorn(avoid) {
  const dir = randomSurfaceDir(0.62, avoid, 0.26);
  const group = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const cone = new THREE.Mesh(thornConeGeo, thornMat);
    const a = (i / 3) * Math.PI * 2;
    cone.position.set(Math.cos(a) * 0.045, 0.1, Math.sin(a) * 0.045);
    cone.rotation.set(Math.sin(a) * 0.45, 0, Math.cos(a) * 0.45);
    group.add(cone);
  }
  group.userData = { dir };
  group.position.copy(dir).multiplyScalar(surfaceRadius(dir) - 0.01);
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  planet.add(group);
  thorns.push(group);
  return dir;
}

function spawnComet(speedScale) {
  const axis = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.7 + 0.45, Math.random() - 0.5).normalize();
  const start = new THREE.Vector3().crossVectors(axis, new THREE.Vector3(1, 0, 0));
  if (start.lengthSq() < 0.01) start.crossVectors(axis, new THREE.Vector3(0, 0, 1));
  start.normalize();

  const group = new THREE.Group();
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.07, 16, 16),
    new THREE.MeshStandardMaterial({
      color: 0xffd9e2,
      emissive: 0xff4d6d,
      emissiveIntensity: 1.6,
      roughness: 0.3,
    })
  );
  group.add(head);
  group.add(makeGlow(0xff4d6d, 0.6));
  scene.add(group);

  // fading trail
  const TRAIL = 22;
  const trailPos = new Float32Array(TRAIL * 3);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute("position", new THREE.BufferAttribute(trailPos, 3));
  const trail = new THREE.Line(
    trailGeo,
    new THREE.LineBasicMaterial({
      color: 0xff4d6d,
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  scene.add(trail);

  comets.push({
    group, trail, trailPos,
    axis, start,
    radius: PLANET_R * (1 + TERRAIN_AMP) + 0.21,
    speed: (0.55 + Math.random() * 0.3) * speedScale * (Math.random() < 0.5 ? 1 : -1),
    t: Math.random() * Math.PI * 2,
  });
}

function clearEntities() {
  for (const s of sparks) planet.remove(s);
  for (const t of thorns) planet.remove(t);
  for (const c of comets) { scene.remove(c.group); scene.remove(c.trail); c.trail.geometry.dispose(); }
  sparks.length = thorns.length = comets.length = 0;
}

// particle burst on collect / hit
function burst(worldPos, color) {
  const N = 16;
  const g = new THREE.BufferGeometry();
  const p = new Float32Array(N * 3);
  const vel = [];
  for (let i = 0; i < N; i++) {
    p.set([worldPos.x, worldPos.y, worldPos.z], i * 3);
    vel.push(
      new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
        .normalize()
        .multiplyScalar(0.9 + Math.random() * 1.4)
    );
  }
  g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  const pts = new THREE.Points(
    g,
    new THREE.PointsMaterial({
      color,
      size: 0.05,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  scene.add(pts);
  bursts.push({ pts, vel, life: 0 });
}

// ── HUD / popups ────────────────────────────────────────────

const hud = document.getElementById("hud");
const hudLevel = document.getElementById("hud-level");
const hudSparks = document.getElementById("hud-sparks");
const hudSparksTotal = document.getElementById("hud-sparks-total");
const hudScore = document.getElementById("hud-score");
const hudHearts = document.getElementById("hud-hearts");
const comboEl = document.getElementById("combo");
const comboX = document.getElementById("combo-x");
const comboFill = document.getElementById("combo-fill");
const toast = document.getElementById("toast");
const popupLayer = document.getElementById("popups");
const footerHint = document.getElementById("footer-hint");

const popupPool = [];
for (let i = 0; i < 10; i++) {
  const el = document.createElement("span");
  el.className = "popup";
  popupLayer.appendChild(el);
  popupPool.push(el);
}
let popupIdx = 0;

function popupAt(worldPos, text, hurtStyle = false) {
  const v = worldPos.clone().project(camera);
  const el = popupPool[popupIdx++ % popupPool.length];
  el.textContent = text;
  el.classList.toggle("hurt", hurtStyle);
  el.style.left = ((v.x + 1) / 2) * innerWidth + "px";
  el.style.top = ((1 - v.y) / 2) * innerHeight + "px";
  el.classList.remove("live");
  void el.offsetWidth; // restart animation
  el.classList.add("live");
}

function renderHearts(hearts) {
  hudHearts.innerHTML = "";
  for (let i = 0; i < HEARTS_MAX; i++) {
    const h = document.createElement("i");
    if (i >= hearts) h.classList.add("lost");
    hudHearts.appendChild(h);
  }
}

function showToast(text) {
  toast.textContent = text;
  toast.hidden = false;
  toast.style.animation = "none";
  void toast.offsetWidth;
  toast.style.animation = "";
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => (toast.hidden = true), 1700);
}

// ── game state ──────────────────────────────────────────────

const game = {
  state: "menu", // menu | playing | over
  level: 1,
  score: 0,
  hearts: HEARTS_MAX,
  collected: 0,
  total: 0,
  combo: 0,
  comboTimer: 0,
  hurtTimer: 0,
  shake: 0,
};

let best = 0;
try { best = parseInt(localStorage.getItem("zenith-best") || "0", 10) || 0; } catch {}

const menuOverlay = document.getElementById("menu");
const overOverlay = document.getElementById("gameover");
const bestLine = document.getElementById("best-line");
const bestVal = document.getElementById("best-val");
if (best > 0) { bestLine.hidden = false; bestVal.textContent = best.toLocaleString(); }

function buildLevel(level) {
  clearEntities();
  const avoid = [];
  const nSparks = Math.min(8 + level * 2, 26);
  const nThorns = Math.min(2 + level * 2, 30);
  for (let i = 0; i < nSparks; i++) avoid.push(spawnSpark(avoid));
  for (let i = 0; i < nThorns; i++) avoid.push(spawnThorn(avoid));
  const nComets = level < 3 ? 0 : Math.min(1 + Math.floor((level - 3) / 2), 3);
  for (let i = 0; i < nComets; i++) spawnComet(1 + level * 0.07);

  game.collected = 0;
  game.total = nSparks;
  hudLevel.textContent = level;
  hudSparks.textContent = "0";
  hudSparksTotal.textContent = nSparks;
}

function startGame() {
  ensureAudio();
  game.state = "playing";
  game.level = 1;
  game.score = 0;
  game.hearts = HEARTS_MAX;
  game.combo = 0;
  game.comboTimer = 0;
  game.hurtTimer = 0;
  hudScore.textContent = "0";
  renderHearts(game.hearts);
  buildLevel(1);
  menuOverlay.hidden = true;
  overOverlay.hidden = true;
  hud.hidden = false;
  footerHint.textContent = "drag anywhere — flick for momentum";
  spin.set(0.4, 1.1, 0); // a welcoming nudge
}

function nextLevel() {
  game.level++;
  game.score += 250 * (game.level - 1);
  hudScore.textContent = game.score.toLocaleString();
  sfx.clear();
  showToast(`ORBIT ${game.level - 1} CLEARED`);
  if (game.level % 3 === 1 && game.hearts < HEARTS_MAX) {
    game.hearts++;
    renderHearts(game.hearts);
  }
  setTimeout(() => buildLevel(game.level), 850);
}

function gameOver() {
  game.state = "over";
  sfx.over();
  if (game.score > best) {
    best = game.score;
    try { localStorage.setItem("zenith-best", String(best)); } catch {}
  }
  document.getElementById("final-score").textContent = game.score.toLocaleString();
  document.getElementById("final-best").textContent = best.toLocaleString();
  document.getElementById("final-level").textContent = game.level;
  setTimeout(() => {
    overOverlay.hidden = false;
    hud.hidden = true;
    comboEl.hidden = true;
  }, 600);
}

document.getElementById("play-btn").addEventListener("click", startGame);
document.getElementById("replay-btn").addEventListener("click", startGame);

// dress the planet for the menu screen (attract mode)
buildLevel(1);

// ── collisions & scoring ────────────────────────────────────

function collectSpark(i) {
  const s = sparks[i];
  s.getWorldPosition(W);
  game.combo = game.comboTimer > 0 ? Math.min(game.combo + 1, 8) : 1;
  game.comboTimer = COMBO_WINDOW;
  const points = 100 * game.combo;
  game.score += points;
  game.collected++;

  hudScore.textContent = game.score.toLocaleString();
  hudSparks.textContent = game.collected;
  popupAt(W, `+${points}`);
  burst(W, 0xffc861);
  sfx.collect(game.combo);

  if (game.combo >= 2) {
    comboEl.hidden = false;
    comboX.textContent = `×${game.combo}`;
    comboEl.style.animation = "none";
    void comboEl.offsetWidth;
    comboEl.style.animation = "";
  }

  planet.remove(s);
  sparks.splice(i, 1);

  if (game.collected >= game.total) nextLevel();
}

function takeHit(worldPos) {
  if (game.hurtTimer > 0) return;
  game.hurtTimer = HURT_GRACE;
  game.hearts--;
  game.combo = 0;
  game.comboTimer = 0;
  comboEl.hidden = true;
  renderHearts(game.hearts);
  popupAt(worldPos, "−1", true);
  burst(worldPos, 0xff4d6d);
  sfx.hurt();
  game.shake = REDUCED_MOTION ? 0.2 : 1;
  spin.multiplyScalar(-0.35); // recoil
  document.body.classList.remove("hurt");
  void document.body.offsetWidth;
  document.body.classList.add("hurt");
  if (game.hearts <= 0) gameOver();
}

// ── main loop ───────────────────────────────────────────────

const clock = new THREE.Clock();
const localMote = new THREE.Vector3();

function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;

  // planet inertia
  if (!dragging) {
    const speed = spin.length();
    if (speed > 0.0001) {
      rotatePlanet(spin, Math.min(speed, MAX_SPIN) * dt);
      spin.multiplyScalar(Math.exp(-SPIN_DAMPING * dt));
    }
    if (game.state !== "playing" && speed < 0.12) {
      spin.set(0.02, 0.14, 0); // idle attract-mode drift
    }
  }

  // mote bob + rolling shimmer
  const bob = REDUCED_MOTION ? 0 : Math.sin(t * 2.1) * 0.02;
  mote.position.copy(MOTE_POS).addScaledVector(MOTE_DIR, bob);
  moteLight.position.copy(mote.position);
  moteCore.rotation.y += dt * 0.8;
  if (game.hurtTimer > 0) {
    game.hurtTimer -= dt;
    moteCore.material.emissiveIntensity = 1.6 + Math.sin(t * 30) * 1.2; // damage flicker
  } else {
    moteCore.material.emissiveIntensity = 1.6 + Math.sin(t * 3) * 0.25;
  }

  // spores shimmer
  spores.material.opacity = 0.7 + Math.sin(t * 1.7) * 0.2;

  // sparks: bob and twirl in place
  for (const s of sparks) {
    const u = s.userData;
    s.position.copy(u.dir).multiplyScalar(u.base + Math.sin(t * 2.4 + u.phase) * 0.022);
    u.mesh.rotation.y += dt * 2.4;
    u.mesh.rotation.x = Math.sin(t * 1.3 + u.phase) * 0.4;
  }

  // comets orbit in world space, leaving trails
  for (const c of comets) {
    c.t += c.speed * dt;
    c.group.position
      .copy(c.start)
      .applyAxisAngle(c.axis, c.t)
      .multiplyScalar(c.radius);
    const tp = c.trailPos;
    for (let i = tp.length - 3; i >= 3; i -= 3) {
      tp[i] = tp[i - 3]; tp[i + 1] = tp[i - 2]; tp[i + 2] = tp[i - 1];
    }
    tp[0] = c.group.position.x; tp[1] = c.group.position.y; tp[2] = c.group.position.z;
    c.trail.geometry.attributes.position.needsUpdate = true;
  }

  // gameplay checks
  if (game.state === "playing") {
    // where is the mote, expressed on the planet's surface?
    localMote.copy(MOTE_DIR).applyQuaternion(planet.quaternion.clone().invert());

    for (let i = sparks.length - 1; i >= 0; i--) {
      if (sparks[i].userData.dir.angleTo(localMote) < COLLECT_ANGLE) collectSpark(i);
    }
    if (game.hurtTimer <= 0) {
      for (const th of thorns) {
        if (th.userData.dir.angleTo(localMote) < THORN_ANGLE) {
          th.getWorldPosition(W);
          takeHit(W);
          break;
        }
      }
      for (const c of comets) {
        if (c.group.position.angleTo(mote.position) < COMET_ANGLE) {
          takeHit(c.group.position);
          break;
        }
      }
    }

    // combo decay
    if (game.comboTimer > 0) {
      game.comboTimer -= dt;
      comboFill.style.transform = `scaleX(${Math.max(game.comboTimer / COMBO_WINDOW, 0)})`;
      if (game.comboTimer <= 0) {
        game.combo = 0;
        comboEl.hidden = true;
      }
    }
  }

  // particle bursts
  for (let i = bursts.length - 1; i >= 0; i--) {
    const b = bursts[i];
    b.life += dt;
    const p = b.pts.geometry.attributes.position.array;
    for (let j = 0; j < b.vel.length; j++) {
      p[j * 3] += b.vel[j].x * dt;
      p[j * 3 + 1] += b.vel[j].y * dt;
      p[j * 3 + 2] += b.vel[j].z * dt;
    }
    b.pts.geometry.attributes.position.needsUpdate = true;
    b.pts.material.opacity = Math.max(1 - b.life / 0.7, 0);
    if (b.life > 0.7) {
      scene.remove(b.pts);
      b.pts.geometry.dispose();
      b.pts.material.dispose();
      bursts.splice(i, 1);
    }
  }

  // camera: gentle parallax with spin + decaying shake
  if (game.shake > 0) game.shake = Math.max(0, game.shake - dt * 2.4);
  const sh = game.shake * game.shake * 0.09;
  camera.position.set(
    CAM_BASE.x + spin.y * 0.02 + (Math.random() - 0.5) * sh,
    CAM_BASE.y - spin.x * 0.02 + (Math.random() - 0.5) * sh,
    CAM_BASE.z + (Math.random() - 0.5) * sh
  );
  camera.lookAt(0, 0.25, 0);

  renderer.render(scene, camera);
}

tick();

// ── resize ──────────────────────────────────────────────────

window.addEventListener("resize", () => {
  renderer.setSize(innerWidth, innerHeight);
  fitCamera();
});
