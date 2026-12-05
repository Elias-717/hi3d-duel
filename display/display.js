import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { unlockAudio, sfx, announce, duckMusic } from './audio.js';

const socket = io();
const $ = (s, el = document) => el.querySelector(s);
const SLOTS = ['P1', 'P2'];
let cfg = null;
let skins = [];
let stages = [];
let room = null;
let code = null;

// Audio needs one user gesture on the laptop
const unlock = () => { unlockAudio(); $('#sound').classList.add('hidden'); };
addEventListener('pointerdown', unlock, { once: true });
addEventListener('keydown', unlock, { once: true });

// ====================================================================================
// Scene: Hi3D-generated courtyard backdrop, warm sunset lighting
// ====================================================================================
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.localClippingEnabled = true;
$('#arena').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a1626);
const camera = new THREE.PerspectiveCamera(36, innerWidth / innerHeight, 0.1, 100);
// Close, low fighting-game camera: fighters fill most of the frame height
const CAM_BASE = new THREE.Vector3(0, 1.2, 4.3);
const CAM_LOOK = new THREE.Vector3(0, 1.05, 0);
camera.position.copy(CAM_BASE);

// Stage backdrops (Hi3D text-to-image), switched live from the phones' stage select
let bgTex = null;
let stageId = null;
const texLoader = new THREE.TextureLoader();
const stageTex = new Map();
function setStage(id) {
  const st = stages.find((s) => s.id === id) || stages[0];
  if (!st || stageId === st.id) return;
  stageId = st.id;
  if (!stageTex.has(st.id)) stageTex.set(st.id, new Promise((res) => texLoader.load(st.image, res, undefined, () => res(null))));
  stageTex.get(st.id).then((t) => {
    if (!t || stageId !== st.id) return;
    t.colorSpace = THREE.SRGBColorSpace;
    bgTex = t; scene.background = t; fitBackground();
  });
}
function fitBackground() {
  if (!bgTex?.image) return;
  const a = (innerWidth / innerHeight) / (bgTex.image.width / bgTex.image.height);
  if (a > 1) { bgTex.repeat.set(1, 1 / a); bgTex.offset.set(0, (1 - 1 / a) / 2); }
  else { bgTex.repeat.set(a, 1); bgTex.offset.set((1 - a) / 2, 0); }
}
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); fitBackground();
});

scene.add(new THREE.HemisphereLight(0xffd9b8, 0x3a2238, 1.15));
const rim = new THREE.DirectionalLight(0xffa860, 2.4); rim.position.set(0, 4, -5); scene.add(rim);
const key = new THREE.DirectionalLight(0xffe2c4, 1.5); key.position.set(2.5, 3.5, 4.5); scene.add(key);
const fill = new THREE.DirectionalLight(0x9db4ff, 0.6); fill.position.set(-3, 2, 3); scene.add(fill);

function blobShadowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const r = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  r.addColorStop(0, 'rgba(0,0,0,.6)'); r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
const shadowTex = blobShadowTexture();

// ====================================================================================
// Models: Hi3D GLBs, cloned per fighter so materials (flash, clipping) are independent
// ====================================================================================
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder); // Hi3D "preview" GLBs are meshopt-compressed (3-4x smaller)
const glbCache = new Map();
function loadGLB(url) {
  if (!glbCache.has(url)) glbCache.set(url, loader.loadAsync(url).then((g) => g.scene));
  return glbCache.get(url).then((s) => {
    const o = s.clone(true);
    o.traverse((m) => { if (m.isMesh) m.material = Array.isArray(m.material) ? m.material.map((x) => x.clone()) : m.material.clone(); });
    return o;
  });
}

function placeholderFighter(color) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.8, 4, 12), mat); body.position.y = 0.8; g.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 24, 16), mat); head.position.y = 1.55; g.add(head);
  return g;
}
function placeholderSword() {
  const g = new THREE.Group();
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.9, 0.02), new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0.8, roughness: 0.2 }));
  blade.position.y = 0.45; g.add(blade);
  return g;
}

// Scale to height h, stand on y=0, center on x/z.
function fitHeight(obj, h) {
  obj.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  if (size.y > 0) obj.scale.multiplyScalar(h / size.y);
  obj.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(obj);
  const c = box.getCenter(new THREE.Vector3());
  obj.position.x -= c.x; obj.position.z -= c.z; obj.position.y -= box.min.y;
}

// The Hi3D sword is generated lying along X (tip at +X); turn it so the blade points up.
function standUpright(obj) {
  const size = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
  if (size.x > size.y && size.x >= size.z) obj.rotation.z = Math.PI / 2;
  else if (size.z > size.y) obj.rotation.x = -Math.PI / 2;
  obj.updateMatrixWorld(true);
}

// ====================================================================================
// Procedural animation. Pose = sword hand (hx,hy,hz) + sword angles + body lean/twist/crouch/lunge/sway.
// Fighter-local frame: +Z is toward the opponent, +Y up, -X is the sword hand side.
// ====================================================================================
const H = 1.8;
const SWORD_LEN = 0.9;
const BODY0 = { lean: 0, twist: 0, crouch: 0, lunge: 0, sway: 0 };
const KEYS = ['hx', 'hy', 'hz', 'pitch', 'yaw', 'roll', 'lean', 'twist', 'crouch', 'lunge', 'sway'];
const pose = (o) => ({ hx: -0.22, hy: 1.0, hz: 0.38, pitch: 0.55, yaw: 0, roll: 0.15, ...BODY0, ...o });

const GUARD = {
  high: pose({ hy: 1.6, hz: 0.28, pitch: -0.15, roll: 1.35, lean: -0.04 }),
  mid: pose({}),
  low: pose({ hy: 0.62, hz: 0.36, pitch: 2.35, crouch: 0.1, lean: 0.08 }),
};
const WINDUP = {
  high: pose({ hx: -0.2, hy: 1.75, hz: -0.05, pitch: -2.3, roll: 0, lean: -0.12, twist: -0.15, crouch: 0.02, lunge: -0.1 }),
  mid: pose({ hx: -0.3, hy: 1.15, hz: 0.05, pitch: 0, yaw: -1.1, roll: 1.57, twist: -0.45, lean: -0.05, lunge: -0.1, crouch: 0.03 }),
  low: pose({ hx: -0.25, hy: 0.6, hz: 0.0, pitch: -2.5, roll: 0, crouch: 0.16, lean: 0.12, twist: -0.2, lunge: -0.08 }),
};
const STRIKE = {
  high: pose({ hx: -0.12, hy: 1.25, hz: 0.5, pitch: 1.75, roll: 0, lean: 0.28, twist: 0.1, crouch: 0.08, lunge: 0.55, noWrap: true }),
  mid: pose({ hx: -0.1, hy: 1.1, hz: 0.5, pitch: 0, yaw: 1.35, roll: 1.57, lean: 0.15, twist: 0.45, crouch: 0.03, lunge: 0.55, noWrap: true }),
  low: pose({ hx: -0.15, hy: 0.55, hz: 0.45, pitch: -4.35, roll: 0, lean: 0.2, twist: 0.15, crouch: 0.2, lunge: 0.55, noWrap: true }),
};
const KO_POSE = pose({ hy: 0.35, hz: 0.25, pitch: 2.8, lean: -1.5, lunge: -0.45, sway: 0.2 });
const WIN_POSE = pose({ hx: -0.15, hy: 1.95, hz: 0.12, pitch: -0.1, roll: 0, lean: -0.1 });

const fighters = {};
function makeFighter(slot) {
  const facing = slot === 'P1' ? 1 : -1;
  const baseX = slot === 'P1' ? -1.25 : 1.25;
  const root = new THREE.Group(); root.position.x = baseX;
  root.rotation.y = facing * 0.5;
  const body = new THREE.Group(); body.rotation.order = 'YXZ'; root.add(body);
  const model = new THREE.Group(); body.add(model);
  const swordPivot = new THREE.Group(); swordPivot.rotation.order = 'YXZ'; body.add(swordPivot);
  const swordHolder = new THREE.Group(); swordHolder.position.y = -0.1; swordPivot.add(swordHolder);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.0), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.01; root.add(shadow);
  const aura = new THREE.PointLight(slot === 'P1' ? 0xff5a3d : 0x3dbbff, 0, 3.5); aura.position.set(0, 1.1, 0.4); body.add(aura);
  scene.add(root);
  const f = {
    slot, facing, baseX, root, body, model, swordPivot, swordHolder, shadow, aura,
    mats: [], clipPlane: new THREE.Plane(), hasHead: false, cutY: 0,
    cur: { ...GUARD.mid }, guard: 'mid', action: null, stunUntil: 0, ko: false, win: false,
    modelKey: null, loadId: 0, phase: Math.random() * 6,
  };
  return f;
}

function play(f, p, ms, speed) { f.action = { pose: p, until: performance.now() + ms, speed }; }

function damp(a, b, speed, dt) { return a + (b - a) * (1 - Math.exp(-speed * dt)); }

function animateFighter(f, t, dt) {
  const now = performance.now();
  if (f.action && now > f.action.until) f.action = null;
  const target = f.action ? f.action.pose : f.ko ? KO_POSE : f.win ? WIN_POSE : GUARD[f.guard];
  const speed = f.action ? f.action.speed : f.ko ? 4 : 11;
  if (!target.noWrap) { // take the short way back after a full swing
    const d = target.pitch - f.cur.pitch;
    if (Math.abs(d) > Math.PI) f.cur.pitch += Math.sign(d) * Math.PI * 2;
  }
  for (const k of KEYS) f.cur[k] = damp(f.cur[k], target[k], speed, dt);
  const c = f.cur;

  // Idle life: breathing, footwork, weight shift. Stagger wobble while stunned.
  const breathe = Math.sin(t * 2.4 + f.phase);
  const alive = f.ko ? 0 : 1;
  const stun = now < f.stunUntil ? Math.sin(t * 16) * 0.12 : 0;
  const hop = f.win ? Math.abs(Math.sin(t * 5)) * 0.12 : 0;
  const crouch = c.crouch;
  f.body.position.set(0, hop, c.lunge + alive * 0.04 * Math.sin(t * 0.9 + f.phase));
  f.body.rotation.set(c.lean, c.twist + alive * 0.05 * Math.sin(t * 0.7 + f.phase), c.sway + stun + alive * 0.025 * Math.sin(t * 1.1 + f.phase));
  f.model.scale.set(1 + crouch * 0.15, (1 - crouch * 0.5) * (1 + alive * 0.01 * breathe), 1 + crouch * 0.15);
  f.swordPivot.position.set(c.hx, c.hy * (1 - crouch * 0.5) + alive * 0.02 * breathe, c.hz);
  f.swordPivot.rotation.set(c.pitch, c.yaw, c.roll);

  // Face-only fighter: hide the skin's own head above cutY (plane follows the body's lean)
  if (f.hasHead) {
    f.model.updateMatrixWorld(true);
    const p = f.model.localToWorld(new THREE.Vector3(0, f.cutY, 0));
    const n = new THREE.Vector3(0, -1, 0).transformDirection(f.model.matrixWorld);
    f.clipPlane.setFromNormalAndCoplanarPoint(n, p);
  }
  // Turn toward the camera in the lobby (character-select feel), face the opponent in a match
  const faceTarget = room && room.phase !== 'lobby' ? f.facing * Math.PI / 2 : f.facing * 0.55;
  f.root.rotation.y = damp(f.root.rotation.y, faceTarget, 4, dt);
}

// Build a fighter from a body skin + optional scanned head.
async function setFighterModel(f, skinId, headUrl) {
  const skin = skins.find((s) => s.id === skinId) || skins[0];
  const key = `${skin?.model}|${headUrl || ''}`;
  if (f.modelKey === key) return;
  f.modelKey = key;
  const id = ++f.loadId;
  const color = f.slot === 'P1' ? 0xf87171 : 0x60a5fa;
  let bodyObj;
  try { bodyObj = await loadGLB(skin.model); } catch { bodyObj = placeholderFighter(color); }
  let headObj = null;
  if (headUrl) { try { headObj = await loadGLB(headUrl); } catch { headObj = null; } }
  if (id !== f.loadId) return; // a newer choice arrived while loading

  fitHeight(bodyObj, H);
  f.model.clear();
  f.model.add(bodyObj);
  f.mats = [];
  f.hasHead = Boolean(headObj);
  f.cutY = (skin?.headCut ?? cfg.selfie.headCutFrac) * H;
  bodyObj.traverse((m) => {
    if (!m.isMesh) return;
    for (const mat of [].concat(m.material)) {
      mat.userData.e0 = mat.emissive ? mat.emissive.clone() : null;
      if (headObj) { mat.clippingPlanes = [f.clipPlane]; mat.clipShadows = true; }
      f.mats.push(mat);
    }
  });
  if (headObj) {
    fitHeight(headObj, (skin?.headHeight ?? cfg.selfie.headHeightFrac) * H);
    headObj.position.y += f.cutY - 0.04; // sit on the neck with a little overlap
    headObj.traverse((m) => { if (m.isMesh) for (const mat of [].concat(m.material)) { mat.userData.e0 = mat.emissive?.clone(); f.mats.push(mat); } });
    f.model.add(headObj);
  }
  sfx.select();
}

async function setSword(f) {
  let s;
  try { s = await loadGLB('/assets/sword.glb'); } catch { s = placeholderSword(); }
  standUpright(s);
  fitHeight(s, SWORD_LEN);
  f.swordHolder.clear();
  f.swordHolder.add(s);
}

function flash(f, color, ms = 110) {
  for (const m of f.mats) if (m.emissive) { m.emissive.set(color); m.emissiveIntensity = 0.9; }
  setTimeout(() => { for (const m of f.mats) if (m.emissive) { m.emissive.copy(m.userData.e0 || new THREE.Color(0)); m.emissiveIntensity = 1; } }, ms);
}

function swordPoint(f, along) {
  return f.swordHolder.localToWorld(new THREE.Vector3(0, along * SWORD_LEN, 0));
}

// ====================================================================================
// VFX: sparks, slash trails, parry ring, camera shake, hit-stop, slow-mo
// ====================================================================================
const MAXP = 400;
const pPos = new Float32Array(MAXP * 3); const pCol = new Float32Array(MAXP * 3);
const pVel = new Array(MAXP).fill(null).map(() => new THREE.Vector3()); const pLife = new Float32Array(MAXP);
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
const sparks = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.05, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
sparks.frustumCulled = false; scene.add(sparks);
let pNext = 0;
function burst(pos, color, n = 40, spd = 3) {
  const c = new THREE.Color(color);
  for (let i = 0; i < n; i++) {
    const j = pNext++ % MAXP;
    pPos.set([pos.x, pos.y, pos.z], j * 3);
    pVel[j].set(Math.random() - 0.5, Math.random() * 0.8 - 0.1, Math.random() - 0.5).normalize().multiplyScalar(spd * (0.4 + Math.random()));
    pLife[j] = 0.35 + Math.random() * 0.35;
    pCol.set([c.r, c.g, c.b], j * 3);
  }
}
function updateSparks(dt) {
  for (let j = 0; j < MAXP; j++) {
    if (pLife[j] <= 0) { pPos[j * 3 + 1] = -99; continue; }
    pLife[j] -= dt; pVel[j].y -= 6 * dt;
    pPos[j * 3] += pVel[j].x * dt; pPos[j * 3 + 1] += pVel[j].y * dt; pPos[j * 3 + 2] += pVel[j].z * dt;
    const k = Math.max(0, pLife[j] / 0.7); pCol[j * 3] *= 0.97 + 0.03 * k; pCol[j * 3 + 1] *= 0.95; pCol[j * 3 + 2] *= 0.95;
  }
  pGeo.attributes.position.needsUpdate = true; pGeo.attributes.color.needsUpdate = true;
}

// Slash trail: ribbon between sword base and tip over the last N frames
const TRAIL_N = 16;
function makeTrail(color) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(TRAIL_N * 2 * 3); const col = new Float32Array(TRAIL_N * 2 * 3);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const idx = [];
  for (let i = 0; i < TRAIL_N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false }));
  mesh.frustumCulled = false; scene.add(mesh);
  return { mesh, pos, col, color: new THREE.Color(color), until: 0, hist: [] };
}
function updateTrail(f, tr) {
  const active = performance.now() < tr.until;
  tr.hist.unshift([swordPoint(f, 0.25), swordPoint(f, 1.0)]);
  if (tr.hist.length > TRAIL_N) tr.hist.pop();
  for (let i = 0; i < TRAIL_N; i++) {
    const h = tr.hist[Math.min(i, tr.hist.length - 1)];
    tr.pos.set([h[0].x, h[0].y, h[0].z, h[1].x, h[1].y, h[1].z], i * 6);
    const k = active ? (1 - i / TRAIL_N) * 0.9 : 0;
    const c = tr.color;
    tr.col.set([c.r * k * 0.3, c.g * k * 0.3, c.b * k * 0.3, c.r * k, c.g * k, c.b * k], i * 6);
  }
  tr.mesh.geometry.attributes.position.needsUpdate = true; tr.mesh.geometry.attributes.color.needsUpdate = true;
}

const rings = [];
function ring(pos, color) {
  const m = new THREE.Mesh(new THREE.RingGeometry(0.15, 0.22, 48), new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false }));
  m.position.copy(pos); m.lookAt(camera.position); scene.add(m);
  rings.push({ m, life: 0.45 });
}
function updateRings(dt) {
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i]; r.life -= dt;
    r.m.scale.setScalar(1 + (0.45 - r.life) * 9); r.m.material.opacity = Math.max(0, r.life / 0.45);
    if (r.life <= 0) { scene.remove(r.m); r.m.geometry.dispose(); rings.splice(i, 1); }
  }
}

let shakeAmt = 0;
let freezeUntil = 0;
let timeScale = 1;
let camFocus = null; // world point to push the camera toward (KO)
function shake(a) { shakeAmt = Math.max(shakeAmt, a); }
function hitStop(ms) { freezeUntil = performance.now() + ms; }
function slowMo(scale, ms) { timeScale = scale; setTimeout(() => { timeScale = 1; }, ms); }

// ====================================================================================
// DOM overlays: callouts, floaters, telegraphs
// ====================================================================================
function toScreen(v) {
  const p = v.clone().project(camera);
  return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight };
}
function floater(f, text, color, yOff = 1.9) {
  const s = toScreen(f.body.localToWorld(new THREE.Vector3(0, yOff, 0)));
  const el = document.createElement('div');
  el.className = 'floater'; el.textContent = text; el.style.color = color;
  el.style.left = `${s.x + (Math.random() - 0.5) * 40}px`; el.style.top = `${s.y}px`;
  $('#floaters').appendChild(el); setTimeout(() => el.remove(), 950);
}
const ZONE_COLOR = { high: '#ffcf4a', mid: '#ff7a3d', low: '#3dd6ff' };
const ZONE_ICON = { high: '▲ HIGH', mid: '► MID', low: '▼ LOW' };
function telegraph(f, zone) {
  const s = toScreen(f.root.localToWorld(new THREE.Vector3(0, 2.15, 0)));
  const el = document.createElement('div');
  el.className = 'tele'; el.textContent = ZONE_ICON[zone]; el.style.color = ZONE_COLOR[zone];
  el.style.left = `${s.x}px`; el.style.top = `${s.y}px`;
  $('#floaters').appendChild(el); setTimeout(() => el.remove(), 600);
}
function callout(big, small = '', ms = 1200) {
  const el = $('#callout');
  el.innerHTML = `<div><div class="big pop">${big}</div>${small ? `<div class="small">${small}</div>` : ''}</div>`;
  clearTimeout(callout.t);
  if (ms) callout.t = setTimeout(() => { el.innerHTML = ''; }, ms);
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nameOf = (slot) => room?.slots?.[slot]?.name || (slot === 'P1' ? 'Player 1' : 'Player 2');
const skinOf = (slot) => skins.find((k) => k.id === room?.slots?.[slot]?.skin) || skins[0];
const portraitOf = (slot) => {
  const st = room?.slots?.[slot];
  return st?.head && st?.gen?.photo ? st.gen.photo : skinOf(slot)?.thumb;
};

// ====================================================================================
// Render loop
// ====================================================================================
const clock = new THREE.Clock();
let simT = 0;
renderer.setAnimationLoop(() => {
  const realDt = Math.min(clock.getDelta(), 0.05);
  const frozen = performance.now() < freezeUntil;
  const dt = frozen ? 0 : realDt * timeScale;
  simT += dt;
  for (const s of SLOTS) {
    const f = fighters[s]; if (!f) continue;
    animateFighter(f, simT, dt);
    f.aura.intensity = damp(f.aura.intensity, f.powerGlow ? 6 + Math.sin(simT * 12) * 2 : 0, 6, realDt);
    updateTrail(f, f.trail);
  }
  updateSparks(dt);
  updateRings(realDt);

  // Camera: slow drift, shake, KO push-in
  shakeAmt = damp(shakeAmt, 0, 6, realDt);
  const drift = new THREE.Vector3(Math.sin(simT * 0.25) * 0.15, Math.sin(simT * 0.33) * 0.05, 0);
  const goal = CAM_BASE.clone().add(drift);
  const look = CAM_LOOK.clone();
  if (camFocus) { goal.lerp(new THREE.Vector3(camFocus.x * 0.6, 1.2, 3.6), 0.6); look.lerp(camFocus, 0.5); }
  camera.position.lerp(goal, 1 - Math.exp(-3 * realDt));
  camera.position.x += (Math.random() - 0.5) * shakeAmt; camera.position.y += (Math.random() - 0.5) * shakeAmt;
  camera.lookAt(look);
  renderer.render(scene, camera);
});

// ====================================================================================
// UI rendering from room state
// ====================================================================================
function renderLobby() {
  for (const slot of SLOTS) {
    const st = room.slots[slot];
    const card = $(`#card${slot}`);
    const label = slot === 'P1' ? 'PLAYER 1' : 'PLAYER 2';
    if (!st.joined) {
      card.innerHTML = `<h3>${label}</h3><div class="meta">Scan to join with your phone</div><img class="qr" src="/qr/${code}/${slot}" alt="${label} QR" /><span class="badge">WAITING</span>`;
      continue;
    }
    const g = st.gen;
    let scan = '';
    if (g && ['uploading', 'created', 'queueing', 'processing'].includes(g.state)) {
      const pct = Math.min(95, Math.round((g.elapsed / 120) * 100));
      scan = `<div class="meta">Hi3D is sculpting your face… ${g.elapsed}s</div><div class="bar"><div style="width:${pct}%"></div></div>`;
    } else if (g?.state === 'done' && st.head) scan = '<div class="meta">Face scanned with Hi3D ✓</div>';
    else if (g?.state === 'failed') scan = '<div class="meta">Face scan failed: fighting with the skin</div>';
    else scan = `<div class="meta">${{ name: 'Entering name…', fighter: 'Choosing a fighter…', stage: 'Choosing the stage…', ready: 'Locked in' }[st.step] || 'Getting ready…'}</div>`;
    card.innerHTML = `<h3>${label}</h3>
      <div class="row"><img class="face" src="${esc(g?.photo || skinOf(slot)?.thumb)}" alt="" />
        <div><div class="who">${esc(nameOf(slot))}</div><div class="meta">${esc(skinOf(slot)?.name)}</div></div></div>
      ${scan}<span class="badge ${st.ready ? 'ready' : ''}">${st.ready ? 'READY' : 'NOT READY'}</span>`;
  }
  const stg = stages.find((s) => s.id === room.stage);
  $('#stageTag').innerHTML = `STAGE <b>${room.stagePick === 'random' ? 'RANDOM' : esc(stg?.name || '')}</b>`;
}

function renderHudStatic() {
  for (const slot of SLOTS) {
    const hud = $(`#hud${slot}`);
    $('.name', hud).textContent = nameOf(slot);
    $('.skin', hud).textContent = skinOf(slot)?.name || '';
    $('.portrait', hud).style.backgroundImage = `url("${portraitOf(slot)}")`;
    const pips = $('.pips', hud);
    pips.innerHTML = '';
    for (let i = 0; i < room.roundsToWin; i++) {
      const p = document.createElement('div'); p.className = `pip ${room.score[slot] > i ? 'on' : ''}`; pips.appendChild(p);
    }
  }
  $('#clock .r').textContent = `ROUND ${room.round || 1}`;
  $('#winsP1').textContent = `WINS: ${room.score.P1}`;
  $('#winsP2').textContent = `WINS: ${room.score.P2}`;
  $('#mode').textContent = `LOCAL VERSUS · ${esc(stages.find((s) => s.id === room.stage)?.name || '')}`.toUpperCase();
}

function showVs() {
  const vs = $('#vs');
  vs.innerHTML = `<div class="half l"><div class="big n">${esc(nameOf('P1'))}</div><div class="s">${esc(skinOf('P1')?.name)}</div></div>
    <div class="half r"><div class="big n">${esc(nameOf('P2'))}</div><div class="s">${esc(skinOf('P2')?.name)}</div></div>
    <div class="mid big">VS</div>`;
  vs.classList.remove('hidden');
  setTimeout(() => vs.classList.add('hidden'), 1500);
}

function showResults() {
  const w = room.winner;
  const s = room.stats;
  const mins = (room.durationSec / 60).toFixed(1);
  const row = (label, k) => `<tr><td>${s.P1[k]}</td><td>${label}</td><td>${s.P2[k]}</td></tr>`;
  $('#results').innerHTML = `<div class="box">
    <div class="tag">WINNER</div>
    <div class="big" style="color:${w === 'P1' ? 'var(--p1)' : 'var(--p2)'}">${esc(nameOf(w))}</div>
    <table><tr><th style="color:var(--p1)">${esc(nameOf('P1'))}</th><th></th><th style="color:var(--p2)">${esc(nameOf('P2'))}</th></tr>
      ${row('SWINGS', 'swings')}${row('HITS', 'hits')}${row('BLOCKS', 'blocks')}${row('PARRIES', 'parries')}${row('DAMAGE', 'damage')}</table>
    <div class="tag">MATCH TIME ${mins} MIN · ${s.P1.swings + s.P2.swings} SWINGS</div><br/>
    <div class="hint">PRESS READY ON BOTH PHONES FOR A REMATCH</div></div>`;
  $('#results').classList.remove('hidden');
}

let lastPhase = null;
function onPhase(prev, phase) {
  $('#lobby').classList.toggle('hidden', phase !== 'lobby');
  $('#hud').classList.toggle('hidden', phase === 'lobby');
  $('#footer').classList.toggle('hidden', phase === 'lobby' || phase === 'matchEnd');
  $('#results').classList.toggle('hidden', phase !== 'matchEnd');
  if (phase === 'lobby') {
    camFocus = null; duckMusic(false);
    for (const s of SLOTS) Object.assign(fighters[s], { ko: false, win: false, action: null, powerGlow: false });
  }
  if (phase === 'countdown') {
    camFocus = null; duckMusic(true);
    for (const s of SLOTS) Object.assign(fighters[s], { ko: false, win: false, action: null, guard: 'mid', powerGlow: false });
    const final = SLOTS.every((s) => room.score[s] === room.roundsToWin - 1);
    const label = final ? 'FINAL ROUND' : `ROUND ${room.round}`;
    const go = () => { callout(label, '', 1300); sfx.beep(false); announce(final ? 'Final round' : `Round ${room.round}`); };
    if (room.round === 1) {
      showVs(); sfx.gong();
      announce(`${nameOf('P1')} versus ${nameOf('P2')}`);
      setTimeout(go, 1600);
    } else go();
  }
  if (phase === 'fight') { callout('FIGHT!', '', 900); sfx.gong(); sfx.beep(true); announce('Fight!'); }
  if (phase === 'matchEnd') { showResults(); announce(`${nameOf(room.winner)} wins!`); duckMusic(false); }
}

// ====================================================================================
// Networking
// ====================================================================================
socket.emit('display:create', (res) => {
  code = res.code; cfg = res.config; skins = res.skins; stages = res.stages;
  for (const s of SLOTS) {
    fighters[s] = makeFighter(s);
    fighters[s].trail = makeTrail(s === 'P1' ? 0xff7a50 : 0x5fd0ff);
    setSword(fighters[s]);
  }
  if (room) applyRoom(room);
});

function applyRoom(r) {
  room = r;
  if (!cfg) return; // display:create ack not processed yet; it calls applyRoom itself
  setStage(r.stage);
  for (const s of SLOTS) if (fighters[s]) setFighterModel(fighters[s], r.slots[s].skin, r.slots[s].head);
  if (r.phase === 'lobby') renderLobby();
  renderHudStatic();
  if (r.phase !== lastPhase) { const p = lastPhase; lastPhase = r.phase; onPhase(p, r.phase); }
}
socket.on('room', applyRoom);
socket.on('room:closed', () => location.reload());

socket.on('player:joined', () => sfx.select());

socket.on('state', (s) => {
  for (const slot of SLOTS) {
    const p = s[slot]; if (!p) continue;
    const hud = $(`#hud${slot}`);
    const hp = Math.max(0, p.health);
    $('.hp .fill', hud).style.width = `${hp}%`;
    $('.hp .lag', hud).style.width = `${hp}%`;
    $('.hp', hud).classList.toggle('low', hp <= 30);
    $('.st > div', hud).style.width = `${p.stamina}%`;
    $('.fo > div', hud).style.width = `${p.focus}%`;
    $('.fo', hud).classList.toggle('full', p.focus >= 100);
    if (fighters[slot]) fighters[slot].powerGlow = p.focus >= 100;
  }
  if (s.timeLeft != null) {
    $('#clock .t').textContent = s.timeLeft;
    $('#clock').classList.toggle('hurry', s.timeLeft <= 10);
  }
});

socket.on('guard', ({ slot, zone }) => {
  const f = fighters[slot]; if (!f) return;
  f.guard = zone;
  const tag = $(`#hud${slot} .guardTag`); tag.textContent = zone.toUpperCase(); tag.style.color = ZONE_COLOR[zone];
});

// An attack shows a readable wind-up at its height first, then the swing.
socket.on('strike', ({ slot, zone, power }) => {
  const f = fighters[slot]; if (!f) return;
  play(f, WINDUP[zone], 280, 11);
  telegraph(f, zone);
  if (power) { callout('POWER STRIKE', '', 700); ring(f.body.localToWorld(new THREE.Vector3(0, 1.1, 0)), 0xffcf4a); }
  setTimeout(() => {
    play(f, STRIKE[zone], 330, 26);
    f.trail.until = performance.now() + 260;
    sfx.whoosh(power);
  }, 280);
});

socket.on('parry:attempt', ({ slot }) => {
  const f = fighters[slot]; if (!f) return;
  play(f, { ...GUARD[f.guard], pitch: GUARD[f.guard].pitch - 0.7, hz: 0.5, twist: 0.25 }, 180, 22);
});

socket.on('result', (r) => {
  const att = fighters[r.attacker]; const def = fighters[r.defender]; if (!att || !def) return;
  const chest = def.body.localToWorld(new THREE.Vector3(0, 1.1, 0.15));
  if (r.type === 'hit') {
    hitStop(r.power ? 170 : 85); shake(r.power ? 0.28 : 0.12);
    flash(def, 0xff2a1a); burst(chest, r.power ? 0xffcf4a : 0xff4a2a, r.power ? 90 : 45, r.power ? 5 : 3.5);
    if (r.power) ring(chest, 0xffcf4a);
    floater(def, `-${r.damage}`, '#ff5a4a'); sfx.hit(r.power);
    play(def, { ...GUARD[def.guard], lean: -0.38, lunge: -0.35, sway: (Math.random() - 0.5) * 0.5, crouch: 0.04 }, 380, 20);
  } else if (r.type === 'block') {
    const clash = swordPoint(def, 0.7);
    hitStop(60); shake(0.06); burst(clash, 0xffd27a, 35, 3); flash(def, 0x332200, 80);
    floater(def, 'BLOCK', '#ffcf4a'); sfx.clang();
    play(def, { ...GUARD[def.guard], lunge: -0.14, lean: -0.08 }, 220, 18);
    setTimeout(() => play(att, { ...GUARD[att.guard], lunge: -0.08, lean: -0.12 }, 250, 14), 40);
  } else if (r.type === 'parry') {
    const clash = swordPoint(def, 0.7);
    hitStop(130); shake(0.09); burst(clash, 0x7fe3ff, 60, 4); ring(clash, 0x5fd0ff);
    floater(def, 'PARRY!', '#5fd0ff'); sfx.parry();
    play(def, { ...GUARD[def.guard], pitch: GUARD[def.guard].pitch - 0.9, hz: 0.5, lunge: 0.12 }, 260, 22);
    att.stunUntil = performance.now() + cfg.combat.parryStunMs;
    play(att, pose({ hx: -0.2, hy: 1.5, hz: -0.1, pitch: -1.2, roll: -0.6, lean: -0.3, lunge: -0.35, sway: 0.25, twist: -0.3 }), cfg.combat.parryStunMs, 16);
    floater(att, 'STUNNED', '#9fb4ff', 2.2);
  }
});

socket.on('round:end', ({ winner, reason }) => {
  const loser = winner === 'P1' ? 'P2' : winner === 'P2' ? 'P1' : null;
  if (reason === 'ko' && loser) {
    fighters[loser].ko = true; fighters[loser].action = null;
    camFocus = fighters[loser].root.position.clone().add(new THREE.Vector3(0, 0.8, 0));
    slowMo(0.3, 900); shake(0.3); sfx.ko();
    callout('K.O.', '', 1700); announce('K.O.!');
  } else {
    callout('TIME', '', 1500); announce('Time!');
  }
  setTimeout(() => {
    if (winner) { fighters[winner].win = true; fighters[winner].action = null; }
    callout(winner ? `${esc(nameOf(winner))}` : 'DRAW', winner ? 'WINS THE ROUND' : '', 1600);
  }, 1500);
});

socket.on('feint', ({ slot }) => { const f = fighters[slot]; if (f) play(f, { ...GUARD.mid, twist: -0.3, lunge: -0.1 }, 200, 14); });
