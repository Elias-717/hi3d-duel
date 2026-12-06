import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { unlockAudio, sfx, setMusic } from './audio.js';
import { t, applyI18n, toggleLang, getLang, onLang } from '/shared/i18n.js';
import { commentary, enableCommentary, setCommentaryMode } from './commentary.js';

const socket = io();
const $ = (s, el = document) => el.querySelector(s);
const SLOTS = ['P1', 'P2'];
let cfg = null;
let skins = [];
let stages = [];
let room = null;
let displayConfigPromise = null;
// Dev aid for tuning the face fit: /display/?head=/generated/x.glb puts that head on both fighters
const DEV_HEAD = new URLSearchParams(location.search).get('head');
let code = null;

// Audio needs one user gesture on the laptop
const unlock = () => { unlockAudio(); enableCommentary(); $('#sound').classList.add('hidden'); setMusic(musicFor(room?.phase)); };
const musicFor = (phase) => (['countdown', 'fight', 'roundEnd'].includes(phase) ? 'fight' : 'menu');

// ====================================================================================
// Laptop views in the lobby: 'menu' (main menu) -> 'select' (join + character select)
// ====================================================================================
let view = 'menu';
let menuIdx = 0;
function applyView() {
  const lobby = !room || room.phase === 'lobby';
  $('#menu').classList.toggle('hidden', !(lobby && view === 'menu'));
  $('#lobby').classList.toggle('hidden', !(lobby && view === 'select'));
  $('#langBtn').classList.toggle('hidden', !((lobby && view === 'select') || room?.phase === 'matchEnd'));
}
function setView(v) { view = v; closeSheet(); applyView(); if (v === 'select' && room) renderLobby(); }
function markMenu() { document.querySelectorAll('#menuList li').forEach((li, i) => li.classList.toggle('on', i === menuIdx)); }
function sheet(html) { $('#sheetBody').innerHTML = html; $('#sheet').classList.remove('hidden'); }
function closeSheet() { $('#sheet').classList.add('hidden'); }
function loadDisplayConfig() {
  if (!displayConfigPromise) {
    displayConfigPromise = fetch('/shared/config.json', { cache: 'no-store' }).then(async (response) => {
      if (!response.ok) throw new Error(`Failed to load display config (${response.status})`);
      const config = await response.json();
      if (!config.selfie || !config.rigGrip) throw new Error('Display config is missing model tuning settings');
      return config;
    });
  }
  return displayConfigPromise;
}
function menuAct(act) {
  sfx.select();
  if (act === 'versus') setView('select');
  else if (act === 'lang') toggleLang();
  else if (act === 'how') sheet(`<h3>${t('d.menu.how')}</h3>${t('d.howBody')}`);
  else if (act === 'privacy') sheet(`<h3>${t('d.menu.privacy')}</h3>${t('privacy.body')}`);
  else if (act === 'credits') sheet(`<h3>${t('d.menu.credits')}</h3>${t('d.creditsBody')}`);
}
document.querySelectorAll('#menuList li').forEach((li, i) => {
  li.addEventListener('mouseenter', () => { menuIdx = i; markMenu(); });
  li.addEventListener('click', () => { menuIdx = i; markMenu(); menuAct(li.dataset.act); });
});
$('#sheet').addEventListener('click', closeSheet);
addEventListener('keydown', (e) => {
  if (!$('#sheet').classList.contains('hidden')) { if (['Escape', 'Enter', 'Backspace'].includes(e.key)) closeSheet(); return; }
  if (room && room.phase !== 'lobby') return;
  const items = document.querySelectorAll('#menuList li');
  if (view === 'menu') {
    if (e.key === 'ArrowDown') { menuIdx = (menuIdx + 1) % items.length; markMenu(); sfx.beep(false); }
    if (e.key === 'ArrowUp') { menuIdx = (menuIdx + items.length - 1) % items.length; markMenu(); sfx.beep(false); }
    if (e.key === 'Enter' || e.key === ' ') menuAct(items[menuIdx].dataset.act);
  } else if (e.key === 'Escape' || e.key === 'Backspace') setView('menu');
});
markMenu();

// Language: EN / BM button (top right) or the L key
let publicUrl = '';
function langLabel() { $('#langBtn').textContent = t('d.lang'); $('#menuLang').textContent = getLang() === 'en' ? 'ENGLISH' : 'BAHASA MELAYU'; }
$('#langBtn').addEventListener('click', (e) => { e.stopPropagation(); toggleLang(); });
addEventListener('keydown', (e) => { if (e.key === 'l' || e.key === 'L') toggleLang(); });
onLang(() => { langLabel(); if (room) { if (room.phase === 'lobby') renderLobby(); renderHudStatic(); } });
applyI18n(); langLabel();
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
// Lobby cameras: main menu close-up (fighters on the right half) and the character-select wide shot
const CAM_MENU = { pos: new THREE.Vector3(-0.15, 1.42, 2.35), look: new THREE.Vector3(0.95, 1.32, 0) };
const CAM_SEL = { pos: new THREE.Vector3(0, 1.05, 3.7), look: new THREE.Vector3(0, 0.98, 0) };
const MENU_SPOT = {
  P1: { x: 0.72, z: 0.45, ry: Math.PI / 2 },
  P2: { x: 1.65, z: 0.45, ry: -Math.PI / 2 },
}; // Side by side so both fighters face each other.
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

// Image-based lighting: metal (the sword) needs something to reflect, or it renders as a black stick
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.add(new THREE.HemisphereLight(0xffd9b8, 0x3a2238, 1.0));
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
    o.traverse((m) => {
      if (!m.isMesh) return;
      m.material = Array.isArray(m.material) ? m.material.map((x) => x.clone()) : m.material.clone();
      // Hi3D character splits paint each part with a flat ID colour (COLOR_0: blue head, yellow torso, green legs...).
      // glTF multiplies it into the texture, which tints faces blue-green. Use the texture's real colours only.
      for (const mat of [].concat(m.material)) {
        if (mat.vertexColors && mat.map) { mat.vertexColors = false; mat.needsUpdate = true; }
        if ('envMapIntensity' in mat) mat.envMapIntensity = 0.45; // subtle reflections on skin and cloth
      }
    });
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
// Default = chudan-no-kamae (kendo middle guard): hands a fist in front of the belly, tip toward the opponent's throat
const pose = (o) => ({ hx: -0.1, hy: 1.02, hz: 0.36, pitch: 0.85, yaw: 0, roll: 0.05, ...BODY0, ...o });

// Guards (tilt): high = overhead block with the blade flat (readable on screen), mid = chudan, low = gedan (tip at knee height)
const GUARD = {
  high: pose({ hx: -0.08, hy: 1.62, hz: 0.26, pitch: -0.1, roll: 1.4, lean: -0.04 }),
  mid: pose({}),
  low: pose({ hx: -0.1, hy: 0.82, hz: 0.34, pitch: 2.1, crouch: 0.08, lean: 0.07 }),
};
// Attacks in three phases: anticipation (WINDUP) -> cut (STRIKE) -> follow-through past the target (FOLLOW),
// then the springs settle back into guard. high = men (overhead cut), mid = do (horizontal cut), low = rising sweep.
const WINDUP = {
  high: pose({ hx: -0.06, hy: 1.78, hz: 0.02, pitch: -2.2, roll: 0, lean: -0.12, twist: -0.12, crouch: 0.02, lunge: -0.12 }),
  mid: pose({ hx: -0.32, hy: 1.22, hz: 0.06, pitch: 0, yaw: -1.2, roll: 1.57, twist: -0.5, lean: -0.05, lunge: -0.1, crouch: 0.04 }),
  low: pose({ hx: -0.26, hy: 0.72, hz: 0.02, pitch: -2.4, roll: 0, crouch: 0.16, lean: 0.12, twist: -0.25, lunge: -0.08 }),
};
const STRIKE = {
  high: pose({ hx: -0.06, hy: 1.32, hz: 0.56, pitch: 1.6, roll: 0, lean: 0.26, twist: 0.08, crouch: 0.08, lunge: 0.55, noWrap: true }),
  mid: pose({ hx: -0.04, hy: 1.12, hz: 0.52, pitch: 0, yaw: 1.3, roll: 1.57, lean: 0.15, twist: 0.45, crouch: 0.04, lunge: 0.55, noWrap: true }),
  low: pose({ hx: -0.12, hy: 0.62, hz: 0.48, pitch: -4.3, roll: 0, lean: 0.2, twist: 0.15, crouch: 0.2, lunge: 0.55, noWrap: true }),
};
const FOLLOW = {
  high: pose({ hx: -0.06, hy: 1.02, hz: 0.5, pitch: 2.25, roll: 0, lean: 0.3, twist: 0.04, crouch: 0.1, lunge: 0.45, noWrap: true }),
  mid: pose({ hx: 0.16, hy: 1.08, hz: 0.38, pitch: 0.1, yaw: 2.1, roll: 1.57, lean: 0.12, twist: 0.6, crouch: 0.05, lunge: 0.4, noWrap: true }),
  low: pose({ hx: -0.08, hy: 0.9, hz: 0.5, pitch: -4.95, roll: 0, lean: 0.12, twist: 0.2, crouch: 0.12, lunge: 0.4, noWrap: true }),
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

// Body and hand keys use an under-damped spring: moves overshoot a little and settle (follow-through),
// and hit reactions can be added as velocity impulses. Sword angles stay on damp() for clean zone reads.
const SPRING_KEYS = new Set(['hx', 'hy', 'hz', 'lean', 'twist', 'crouch', 'lunge', 'sway']);
function spring(f, k, target, speed, dt) {
  f.vel ||= {};
  const w = speed * 0.85; const zeta = 0.6;
  const n = Math.max(1, Math.ceil((dt * w) / 0.2)); const h = dt / n;
  let x = f.cur[k]; let v = f.vel[k] || 0;
  for (let i = 0; i < n; i++) { v += (w * w * (target - x) - 2 * zeta * w * v) * h; x += v * h; }
  f.cur[k] = x; f.vel[k] = v;
}
function kick(f, impulses, knock = 0) {
  f.vel ||= {};
  for (const [k, v] of Object.entries(impulses)) f.vel[k] = (f.vel[k] || 0) + v;
  f.knock = Math.max(f.knock || 0, knock);
}

function animateFighter(f, t, dt) {
  const now = performance.now();
  if (f.action && now > f.action.until) f.action = null;
  let target = f.action ? f.action.pose : f.ko ? KO_POSE : f.win ? WIN_POSE : GUARD[f.guard];
  // Seme (sword pressure) in guard: the tip draws small circles and the hands breathe, so nobody freezes
  if (!f.action && !f.ko && !f.win) {
    const ph = f.phase;
    target = { ...target,
      hx: target.hx + Math.sin(t * 1.6 + ph) * 0.012, hy: target.hy + Math.sin(t * 2.4 + ph) * 0.012, hz: target.hz + Math.sin(t * 1.1 + ph) * 0.022,
      pitch: target.pitch + Math.sin(t * 1.9 + ph * 1.3) * 0.07, yaw: target.yaw + Math.cos(t * 1.9 + ph * 1.3) * 0.06 };
  }
  const speed = f.action ? f.action.speed : f.ko ? 4 : 11;
  if (!target.noWrap) { // take the short way back after a full swing
    const d = target.pitch - f.cur.pitch;
    if (Math.abs(d) > Math.PI) f.cur.pitch += Math.sign(d) * Math.PI * 2;
  }
  for (const k of KEYS) {
    if (SPRING_KEYS.has(k)) spring(f, k, target[k], speed, dt);
    else f.cur[k] = damp(f.cur[k], target[k], speed, dt);
  }
  const c = f.cur;

  // Footwork: in a fight, fighters bounce in stance and step in/out instead of standing still.
  const fighting = room && room.phase === 'fight' && !f.ko;
  f.moveAmp = damp(f.moveAmp || 0, fighting ? 1 : 0, 2.5, dt);
  const drift = (Math.sin(t * 0.55 + f.phase) * 0.13 + Math.sin(t * 1.35 + f.phase * 2) * 0.05) * f.moveAmp;
  const vx = dt > 0 ? (drift - (f.drift ?? drift)) / dt : 0; f.drift = drift;
  f.knock = damp(f.knock || 0, 0, 3.2, dt);
  // Lobby: stand nearer the centre so the player cards at the screen edges don't cover the fighters
  // Lobby staging: menu = both fighters in a close-up on the right; select = P1 far left, P2 far right
  const lob = !room || room.phase === 'lobby';
  const stage = lob ? (view === 'menu' ? MENU_SPOT[f.slot] : { x: f.baseX * 1.14, z: 0 }) : { x: f.baseX, z: 0 };
  f.posX = damp(f.posX ?? stage.x, stage.x, 3, dt); f.posZ = damp(f.posZ ?? stage.z, stage.z, 3, dt);
  f.root.position.x = f.posX + f.facing * (drift - f.knock);
  f.root.position.z = f.posZ;
  f.root.visible = !(lob && view === 'select' && room && !room.slots?.[f.slot]?.joined);
  const moving = Math.min(1, Math.abs(vx) * 5 + f.knock * 3);
  f.stride = (f.stride || 0) + dt * (4 + Math.abs(vx) * 30) * (moving > 0.05 ? 1 : 0);
  f.legSwing = Math.sin(f.stride) * 0.32 * moving;
  const bounce = fighting ? (0.5 - 0.5 * Math.cos(t * Math.PI * 3.4 + f.phase)) * 0.028 * f.moveAmp : 0;

  // Idle life: breathing, footwork, weight shift. Stagger wobble while stunned.
  const breathe = Math.sin(t * 2.4 + f.phase);
  const alive = f.ko ? 0 : 1;
  const stun = now < f.stunUntil ? Math.sin(t * 16) * 0.12 : 0;
  const hop = f.win ? Math.abs(Math.sin(t * 5)) * 0.12 : 0;
  const crouch = c.crouch;
  const rigged = Boolean(f.rig);
  // With a limb rig the waist/legs carry most of the motion, so the whole body moves less
  const bodyK = rigged && !f.ko ? 0.35 : 1;
  f.body.position.set(0, hop + bounce, c.lunge * (rigged ? 0.6 : 1) + alive * 0.04 * Math.sin(t * 0.9 + f.phase));
  f.body.rotation.set(c.lean * bodyK, c.twist * bodyK + alive * 0.05 * Math.sin(t * 0.7 + f.phase), c.sway * bodyK + stun + alive * 0.025 * Math.sin(t * 1.1 + f.phase));
  if (rigged) f.model.scale.set(1, 1 + alive * 0.008 * breathe, 1);
  else f.model.scale.set(1 + crouch * 0.15, (1 - crouch * 0.5) * (1 + alive * 0.01 * breathe), 1 + crouch * 0.15);
  f.swordPivot.position.set(c.hx, c.hy * (1 - crouch * 0.5) + alive * 0.02 * breathe, c.hz);
  // Wrist leads, blade follows: the tip trails the hands' motion a little (spring velocities), clamped
  const hv = f.vel || {};
  const lag = (x) => Math.max(-0.35, Math.min(0.35, x));
  f.swordPivot.rotation.set(c.pitch + lag((hv.hy || 0) * 0.05 - (hv.hz || 0) * 0.03), c.yaw + lag(-(hv.hx || 0) * 0.05), c.roll);
  if (rigged) animateRig(f, c, dt);

  // Face-only fighter: hide the skin's own head above cutY (plane follows the body's lean)
  if (f.hasHead) {
    f.model.updateMatrixWorld(true);
    const p = f.model.localToWorld(new THREE.Vector3(0, f.cutY, 0));
    const n = new THREE.Vector3(0, -1, 0).transformDirection(f.model.matrixWorld);
    f.clipPlane.setFromNormalAndCoplanarPoint(n, p);
  }
  // Turn toward the camera in the lobby (character-select feel), face the opponent in a match
  const faceTarget = room && room.phase !== 'lobby' ? f.facing * Math.PI / 2 : view === 'menu' ? MENU_SPOT[f.slot].ry : f.facing * 0.38;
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
  const tuning = await loadDisplayConfig();
  if (id !== f.loadId) return; // a newer choice arrived while loading

  fitHeight(bodyObj, H);
  f.model.clear();
  const gripProfile = { ...tuning.rigGrip.default, ...tuning.rigGrip.skins[skin.id] };
  f.rig = buildRig(bodyObj, gripProfile); // Hi3D character split -> per-limb animation
  f.model.add(f.rig ? f.rig.root : bodyObj);
  f.mats = [];
  f.hasHead = Boolean(headObj) && !f.rig; // rigged bodies swap the Head part instead of clipping
  f.cutY = (skin?.headCut ?? cfg.selfie.headCutFrac) * H;
  (f.rig ? f.rig.root : bodyObj).traverse((m) => {
    if (!m.isMesh) return;
    for (const mat of [].concat(m.material)) {
      mat.userData.e0 = mat.emissive ? mat.emissive.clone() : null;
      if (f.hasHead) { mat.clippingPlanes = [f.clipPlane]; mat.clipShadows = true; }
      f.mats.push(mat);
    }
  });
  if (headObj) {
    if (f.rig) {
      const selfie = tuning.selfie;
      trimBelow(headObj, selfie.keepTopFrac ?? 0.9, selfie.neckShoulderRatio ?? 1.08);
      headObj.updateMatrixWorld(true);
      const scannedSize = new THREE.Box3().setFromObject(headObj).getSize(new THREE.Vector3());
      if (!(scannedSize.x > 0 && scannedSize.y > 0)) throw new Error(`Scanned head for ${skin.id} has invalid bounds`);
      const heightLimit = f.rig.headH * (selfie.rigHeadScale ?? 0.8);
      const widthLimit = f.rig.headW * (selfie.rigHeadWidthFrac ?? 0.82) * scannedSize.y / scannedSize.x;
      const h = Math.min(heightLimit, widthLimit);
      fitHeight(headObj, h);
      headObj.userData.lift = h * (selfie.headLiftFrac ?? -0.06);
    } else {
      fitHeight(headObj, (skin?.headHeight ?? cfg.selfie.headHeightFrac) * H);
    }
    headObj.traverse((m) => { if (m.isMesh) for (const mat of [].concat(m.material)) { mat.userData.e0 = mat.emissive?.clone(); f.mats.push(mat); } });
    if (f.rig) {
      f.rig.head.visible = false;      // hide the skin's own head part
      headObj.position.y += headObj.userData.lift || 0; // neck-local: base placed so the top matches the old head
      const neckMesh = makeNeck(headObj); // measured before parenting: coordinates are then neck-local
      f.rig.neck.add(headObj);         // the scanned head now moves with the neck
      if (neckMesh) {
        f.rig.neck.add(neckMesh);
        neckMesh.material.userData.e0 = neckMesh.material.emissive.clone(); f.mats.push(neckMesh.material);
      }
    } else {
      headObj.position.y += f.cutY - 0.04; // sit on the neck with a little overlap
      f.model.add(headObj);
    }
  }
  sfx.select();
}

// The scan is cut under the chin, and the body's own head (with its neck) is hidden, so the head would float.
// Grow a neck: an elliptic cylinder as wide as the bottom of the scan, from inside the head down into the collar,
// coloured with the skin at the bottom of the scan's own texture. Coordinates: the head's parent (rig neck) space.
function makeNeck(headObj) {
  headObj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(headObj);
  const h = box.max.y - box.min.y; if (!(h > 0)) return null;
  const v = new THREE.Vector3(); let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, cx = 0, cz = 0, n = 0;
  const uvs = []; let tex = null;
  headObj.traverse((m) => {
    if (!m.isMesh) return;
    const pos = m.geometry.attributes.position; const uv = m.geometry.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      if (v.y > box.min.y + h * 0.05) continue; // bottom band of the scan = the neck stump
      x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z); cx += v.x; cz += v.z; n++;
      if (uv && uvs.length < 400 && i % 3 === 0) uvs.push(uv.getX(i), uv.getY(i));
    }
    tex ||= [].concat(m.material).find((mt) => mt.map?.image)?.map;
  });
  if (!n) return null;
  let color = new THREE.Color(0xb98a6e);
  try {
    const img = tex?.image; const W = img?.width, H = img?.height;
    if (W && H && uvs.length) {
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0);
      const px3 = [];
      for (let i = 0; i < uvs.length; i += 2) {
        const px = Math.min(W - 1, Math.max(0, Math.floor((uvs[i] % 1) * W)));
        const py = Math.min(H - 1, Math.max(0, Math.floor(((tex.flipY ? 1 - uvs[i + 1] : uvs[i + 1]) % 1) * H)));
        const d = ctx.getImageData(px, py, 1, 1).data; px3.push([d[0], d[1], d[2]]);
      }
      // Skin, not beard or hair: average the brighter half of the samples
      px3.sort((a, c) => (c[0] + c[1] + c[2]) - (a[0] + a[1] + a[2]));
      let r = 0, g = 0, b = 0, k = 0;
      for (const [pr, pg, pb] of px3.slice(0, Math.max(1, Math.floor(px3.length / 2)))) { r += pr; g += pg; b += pb; k++; }
      if (k) color = new THREE.Color().setRGB(r / k / 255, g / k / 255, b / k / 255, THREE.SRGBColorSpace);
    }
  } catch { /* keep the default skin tone */ }
  const top = box.min.y + h * 0.22; const bottom = box.min.y - h * 0.22; // tucks into the head and just into the collar
  const geo = new THREE.CylinderGeometry(0.5, 0.54, 1, 24, 1, true);
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, side: THREE.DoubleSide });
  const neck = new THREE.Mesh(geo, mat);
  neck.name = 'ScanNeck';
  // A real neck is ~60% of the jaw's width and sits behind the chin (fighters face +Z)
  neck.scale.set((x1 - x0) * 0.62, top - bottom, (z1 - z0) * 0.58);
  neck.position.set(cx / n, (top + bottom) / 2, cz / n - (z1 - z0) * 0.12);
  neck.castShadow = true;
  return neck;
}

// Hi3D Portrait busts include collar and shoulders. Find the neck automatically: slice the mesh by height, take the
// narrowest slice below the face as the neck, and cut where it widens past shoulderK x the neck. keepFrac caps the depth.
// Every triangle below the cut is dropped (one-time, on load).
function trimBelow(obj, keepFrac, shoulderK = 1.15) {
  obj.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(obj.matrixWorld).invert();
  const v = new THREE.Vector3();
  const meshes = []; let minY = Infinity; let maxY = -Infinity;
  obj.traverse((m) => {
    if (!m.isMesh) return;
    const toObj = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
    const pos = m.geometry.attributes.position;
    const xy = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(toObj); xy[i * 2] = v.x; xy[i * 2 + 1] = v.y;
      if (v.y < minY) minY = v.y; if (v.y > maxY) maxY = v.y;
    }
    meshes.push({ m, xy });
  });
  const N = 80; const lo = new Float32Array(N).fill(Infinity); const hi = new Float32Array(N).fill(-Infinity);
  const bin = (y) => Math.min(N - 1, Math.floor(((maxY - y) / (maxY - minY)) * N)); // 0 = top
  for (const { xy } of meshes) for (let i = 0; i < xy.length; i += 2) { const k = bin(xy[i + 1]); if (xy[i] < lo[k]) lo[k] = xy[i]; if (xy[i] > hi[k]) hi[k] = xy[i]; }
  const width = (k) => (hi[k] > lo[k] ? hi[k] - lo[k] : 0);
  const cap = Math.min(N, Math.round(N * keepFrac));
  // Neck = the narrowest slice below the face; cut where it starts widening into collar / shoulders
  let neck = Math.round(N * 0.3);
  for (let k = neck; k < cap; k++) if (width(k) > 0 && width(k) <= width(neck)) neck = k;
  let cutBin = cap;
  for (let k = neck; k < cap; k++) if (width(k) > width(neck) * shoulderK) { cutBin = k; break; }
  const headW = width(neck);
  const cut = maxY - (cutBin / N) * (maxY - minY);
  for (const { m, xy } of meshes) {
    const g = m.geometry; const src = g.index ? g.index.array : null;
    const n = src ? src.length : xy.length / 2;
    const keep = [];
    for (let i = 0; i < n; i += 3) {
      const a = src ? src[i] : i; const b = src ? src[i + 1] : i + 1; const c = src ? src[i + 2] : i + 2;
      if (xy[a * 2 + 1] >= cut && xy[b * 2 + 1] >= cut && xy[c * 2 + 1] >= cut) keep.push(a, b, c);
    }
    const kept = g.clone(); // geometry is shared with the cached GLB: never edit it in place
    kept.setIndex(keep);
    m.geometry = kept.toNonIndexed(); // drop the unused vertices too, so bounds (and fitHeight) see only the head
    kept.dispose();
    m.geometry.computeBoundingBox(); m.geometry.computeBoundingSphere();
  }
  if (DEV_HEAD) console.log('trim', JSON.stringify({ headW: headW.toFixed(3), cutFrac: (cutBin / N).toFixed(2), widths: Array.from({ length: N }, (_, k) => width(k).toFixed(2)).join(' ') }));
}

async function setSword(f) {
  let s;
  try { s = await loadGLB('/assets/sword.glb'); } catch { s = placeholderSword(); }
  standUpright(s);
  fitHeight(s, SWORD_LEN);
  s.traverse((m) => {
    if (!m.isMesh) return;
    for (const mat of [].concat(m.material)) {
      if (!('metalness' in mat)) continue;
      mat.metalness = Math.max(mat.metalness, 0.9); mat.roughness = Math.min(mat.roughness, 0.32); mat.envMapIntensity = 1.6;
    }
  });
  // Find the crossguard (widest slice in the lower half of the sword): lead hand just below it, back hand above the pommel
  const guardY = findGuard(s);
  steelBlade(s, guardY + 0.02);
  f.grip = { lead: guardY - 0.05, back: Math.max(0.035, guardY - 0.15) };
  f.swordHolder.position.y = -f.grip.lead; // swordPivot (= lead hand) sits on the handle under the guard
  f.swordHolder.clear();
  f.swordHolder.add(s);
}

// The Hi3D texture paints the blade almost black. Everything above the guard gets polished steel; the hilt keeps
// its texture. Same trick as the elbow split: two index lists over shared vertex buffers.
const STEEL = { color: 0xd9dee6, metalness: 0.8, roughness: 0.3, envMapIntensity: 1.8, emissive: 0x1c2128 };
function steelBlade(obj, cutY) {
  obj.updateMatrixWorld(true);
  const meshes = []; obj.traverse((m) => { if (m.isMesh) meshes.push(m); });
  const v = new THREE.Vector3();
  for (const m of meshes) {
    const g = m.geometry; const pos = g.attributes.position;
    const y = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) y[i] = v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).y;
    const idx = g.index ? g.index.array : null; const n = idx ? idx.length : pos.count;
    const blade = []; const hilt = [];
    for (let i = 0; i < n; i += 3) {
      const a = idx ? idx[i] : i; const b = idx ? idx[i + 1] : i + 1; const c = idx ? idx[i + 2] : i + 2;
      ((y[a] + y[b] + y[c]) / 3 > cutY ? blade : hilt).push(a, b, c);
    }
    if (!blade.length || !hilt.length) continue;
    const sub = (list) => {
      const ng = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(g.attributes)) ng.setAttribute(name, attr);
      ng.setIndex(list); ng.boundingSphere = g.boundingSphere?.clone() || null; return ng;
    };
    m.geometry = sub(hilt);
    // Hi3D swords ship without normals; GLTFLoader then uses flat shading, and the steel must too (or it renders black)
    const bm = new THREE.Mesh(sub(blade), new THREE.MeshStandardMaterial({ ...STEEL, flatShading: Boolean(m.material.flatShading) || !g.attributes.normal }));
    bm.position.copy(m.position); bm.quaternion.copy(m.quaternion); bm.scale.copy(m.scale);
    m.parent.add(bm);
  }
}

function findGuard(obj) {
  obj.updateMatrixWorld(true);
  const N = 40; const lo = new Float32Array(N).fill(Infinity); const hi = new Float32Array(N).fill(-Infinity);
  const v = new THREE.Vector3();
  obj.traverse((m) => {
    if (!m.isMesh) return;
    const pos = m.geometry.attributes.position; const step = Math.max(1, Math.floor(pos.count / 8000));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      const k = Math.min(N - 1, Math.max(0, Math.floor((v.y / SWORD_LEN) * N)));
      const w = Math.hypot(v.x, v.z); if (w < lo[k]) lo[k] = w; if (w > hi[k]) hi[k] = w;
    }
  });
  let best = Math.round(N * 0.22); let bw = 0;
  for (let k = 2; k < N * 0.5; k++) if (hi[k] > bw) { bw = hi[k]; best = k; }
  return ((best + 0.5) / N) * SWORD_LEN;
}

// ====================================================================================
// Limb rig for Hi3D character splits (parts named Head/Torso/LeftArm/RightArm/LeftLeg/RightLeg).
// Each part is re-parented under a pivot at its joint; no skeleton or skinning needed.
// ====================================================================================
const RIG_PARTS = ['Head', 'Torso', 'LeftArm', 'RightArm', 'LeftLeg', 'RightLeg'];
function buildRig(obj, gripProfile) {
  const parts = {};
  obj.traverse((o) => { if (o.isMesh && RIG_PARTS.includes(o.name)) parts[o.name] = o; });
  if (RIG_PARTS.some((n) => !parts[n])) return null;
  obj.updateMatrixWorld(true);
  const B = Object.fromEntries(RIG_PARTS.map((n) => [n, new THREE.Box3().setFromObject(parts[n])]));
  const ctr = (b) => b.getCenter(new THREE.Vector3());
  const size = (b) => b.getSize(new THREE.Vector3());
  const root = new THREE.Group();
  const pivotAt = (p, parent = root) => { const g = new THREE.Group(); g.position.copy(p); parent.add(g); g.updateMatrixWorld(true); return g; };

  const t = B.Torso; const tc = ctr(t); const ts = size(t);
  const waist = pivotAt(new THREE.Vector3(tc.x, t.min.y + ts.y * 0.3, tc.z));
  const hc = ctr(B.Head);
  const neck = pivotAt(new THREE.Vector3(hc.x, B.Head.min.y + size(B.Head).y * 0.1, hc.z));
  // Joints from the arm's own vertices (A-pose arms hang at an angle, so box corners miss the shoulder and hand):
  // shoulder = centre of the top 8% of the arm, hand = centre of the bottom 8%
  const band = (mesh, b, top) => {
    const pos = mesh.geometry.attributes.position; const v = new THREE.Vector3(); const acc = new THREE.Vector3(); let n = 0;
    const h = size(b).y; const step = Math.max(1, Math.floor(pos.count / 6000));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      if (top ? v.y > b.max.y - h * 0.08 : v.y < b.min.y + h * 0.08) { acc.add(v); n++; }
    }
    return n ? acc.divideScalar(n) : ctr(b);
  };
  const shoulder = (name) => band(parts[name], B[name], true).setY(B[name].max.y - size(B[name]).y * 0.06);
  const rArm = pivotAt(shoulder('RightArm')); // right side is -X
  const lArm = pivotAt(shoulder('LeftArm'));
  const hip = (b) => new THREE.Vector3(ctr(b).x, b.max.y - size(b).y * 0.05, ctr(b).z);
  const rLeg = pivotAt(hip(B.RightLeg));
  const lLeg = pivotAt(hip(B.LeftLeg));

  // Arm rest direction (shoulder -> hand) and length, measured before anything moves
  const hand = (name) => band(parts[name], B[name], false);
  const restR = hand('RightArm').sub(rArm.position); const lenR = restR.length(); restR.normalize();
  const restL = hand('LeftArm').sub(lArm.position); const lenL = restL.length(); restL.normalize();

  waist.attach(parts.Torso); neck.attach(parts.Head);
  rArm.attach(parts.RightArm); lArm.attach(parts.LeftArm);
  // Each Hi3D arm is one rigid piece: cut it at the elbow so the arm can bend (two-bone IK in animateRig)
  // Thumb direction at rest: A-pose hands hang with the thumbs forward (+Z)
  const thumbOf = (rest) => new THREE.Vector3(0, 0, 1).addScaledVector(rest, -rest.z).normalize();
  const thumbR = thumbOf(restR); const thumbL = thumbOf(restL);
  // Palms face the thighs at rest (toward the body centre)
  const palmOf = (pivot) => new THREE.Vector3((Math.sign(tc.x - pivot.position.x) || 1) * gripProfile.palmSign, 0, 0);
  const rElbow = splitArm(rArm, parts.RightArm, restR, lenR, palmOf(rArm), gripProfile);
  const lElbow = splitArm(lArm, parts.LeftArm, restL, lenL, palmOf(lArm), gripProfile);
  rLeg.attach(parts.RightLeg); lLeg.attach(parts.LeftLeg);
  waist.attach(neck); waist.attach(rArm); waist.attach(lArm); // upper body follows the waist
  return { root, waist, neck, rArm, lArm, rElbow, lElbow, thumbR, thumbL, rLeg, lLeg, restR, restL, lenR, lenL, legLen: size(B.RightLeg).y, head: parts.Head, headH: size(B.Head).y, headW: size(B.Head).x }; // neck joint sits 10% up the head part
}

// Each Hi3D arm is one rigid mesh. Skin it to a small bone chain so it bends without tearing:
// shoulder (the pivot) -> elbow (bend only) -> TWIST_T.length twist bones that share the wrist turn along the forearm.
// Weights blend linearly between neighbouring bones (anchors in arm-length fractions), so the skin stays closed when
// the elbow bends, and the forearm turns like a real one instead of pinching at the elbow.
const ELBOW_K = 0.47; const ELBOW_BLEND = 0.07;
const TWIST_T = [0.62, 0.74, 0.86];
function splitArm(pivot, part, restDir, len, palmN, gripProfile) {
  part.updateMatrix();
  part.geometry = part.geometry.clone(); // the geometry is shared with the cached GLB: skin a copy
  const g = part.geometry; const pos = g.attributes.position; const v = new THREE.Vector3();
  const tt = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) tt[i] = v.fromBufferAttribute(pos, i).applyMatrix4(part.matrix).dot(restDir) / len;
  const hand = curlFingers(part, restDir, palmN, len, tt, gripProfile);

  const elbow = new THREE.Bone();
  elbow.position.copy(restDir).multiplyScalar(len * ELBOW_K);
  pivot.add(elbow);
  const twist = []; let parent = elbow;
  for (let k = 0; k < TWIST_T.length; k++) { const b = new THREE.Bone(); parent.add(b); twist.push(b); parent = b; } // all on the forearm axis

  // Bone k has full weight at anchors[k]; in between, two neighbours share the vertex
  const anchors = [ELBOW_K - ELBOW_BLEND, ELBOW_K + ELBOW_BLEND, ...TWIST_T];
  const last = anchors.length - 1;
  const si = new Uint16Array(pos.count * 4); const sw = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const t = tt[i];
    if (t <= anchors[0]) { si[i * 4] = 0; sw[i * 4] = 1; continue; }
    if (t >= anchors[last]) { si[i * 4] = last; sw[i * 4] = 1; continue; }
    let j = 0; while (t > anchors[j + 1]) j++;
    let u = (t - anchors[j]) / (anchors[j + 1] - anchors[j]);
    if (j === 0) u = u * u * (3 - 2 * u); // smooth the elbow crease
    si[i * 4] = j; si[i * 4 + 1] = j + 1; sw[i * 4] = 1 - u; sw[i * 4 + 1] = u;
  }
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));

  const arm = new THREE.SkinnedMesh(g, part.material);
  arm.name = part.name;
  arm.position.copy(part.position); arm.quaternion.copy(part.quaternion); arm.scale.copy(part.scale);
  arm.frustumCulled = false; // bounds don't follow the bones
  pivot.add(arm); part.removeFromParent();
  let top = pivot; while (top.parent) top = top.parent;
  top.updateMatrixWorld(true); // bind in the rest pose
  arm.bind(new THREE.Skeleton([pivot, elbow, ...twist]));
  elbow.userData.hand = hand;
  elbow.userData.twist = twist;
  return elbow;
}

// Hi3D hands are open (A-pose). Bend only the distal hand vertices around a handle-sized circle.
function curlFingers(part, restDir, palmN, len, tt, gripProfile) {
  if (!gripProfile.curlEnabled || !palmN) return { k: 0.92, r: 0, offset: 0, palm: null };
  const g = part.geometry;
  let tmax = 0; for (let i = 0; i < tt.length; i++) tmax = Math.max(tmax, tt[i]);
  const tK = tmax - gripProfile.fingerLength; const Rc = gripProfile.curlRadius * len;
  // The attributes are shared with the cached GLB: edit copies
  const pos = g.attributes.position.clone(); g.setAttribute('position', pos);
  const nrm = g.attributes.normal ? g.attributes.normal.clone() : null; if (nrm) g.setAttribute('normal', nrm);
  const U = restDir; const W = palmN.clone().addScaledVector(U, -palmN.dot(U)).normalize(); const A = U.clone().cross(W).normalize();
  const M = part.matrix; const Mi = M.clone().invert();
  const NM = new THREE.Matrix3().getNormalMatrix(M); const NMi = new THREE.Matrix3().getNormalMatrix(Mi);
  const p = new THREE.Vector3(); const n = new THREE.Vector3(); const q = new THREE.Quaternion();
  for (let i = 0; i < pos.count; i++) {
    if (tt[i] <= tK) continue;
    p.fromBufferAttribute(pos, i).applyMatrix4(M);
    const s = (tt[i] - tK) * len; const w = p.dot(W); const a = p.dot(A);
    const phi = Math.min(s / Rc, gripProfile.curlMax); const extra = Math.max(0, s - gripProfile.curlMax * Rc); const r = Rc - w;
    const u2 = tK * len + r * Math.sin(phi) + extra * Math.cos(phi);
    const w2 = Rc - r * Math.cos(phi) + extra * Math.sin(phi);
    p.copy(U).multiplyScalar(u2).addScaledVector(W, w2).addScaledVector(A, a).applyMatrix4(Mi);
    pos.setXYZ(i, p.x, p.y, p.z);
    if (nrm) {
      n.fromBufferAttribute(nrm, i).applyMatrix3(NM).applyQuaternion(q.setFromAxisAngle(A, phi)).applyMatrix3(NMi).normalize();
      nrm.setXYZ(i, n.x, n.y, n.z);
    }
  }
  g.boundingSphere = null; g.computeBoundingSphere();
  return { k: tK, r: Rc, offset: gripProfile.gripOffset * len, palm: W };
}

const _v1 = new THREE.Vector3(); const _v2 = new THREE.Vector3(); const _q = new THREE.Quaternion();
// One-bone aim: rotate an arm so it points at a world target. Returns the hand position (world).
function aimArm(pivot, restDir, len, target) {
  const s = pivot.getWorldPosition(new THREE.Vector3());
  const dir = _v1.copy(target).sub(s);
  if (dir.lengthSq() < 1e-8) return s;
  dir.normalize();
  pivot.parent.getWorldQuaternion(_q).invert();
  const local = _v2.copy(dir).applyQuaternion(_q);
  pivot.quaternion.setFromUnitVectors(restDir, local);
  return s.addScaledVector(dir, len);
}

// Two-bone IK: shoulder pivot + elbow. The elbow bends toward `pole` (world point). Returns the hand (world).
// palmK: the arm length is measured to the middle of the hand; the palm (where the handle goes) is a little shorter
function reachArm(pivot, elbow, restDir, len, target, pole, palmK = 0.92) {
  const a = len * ELBOW_K; const b = len * palmK - a;
  const S = pivot.getWorldPosition(new THREE.Vector3());
  const toT = target.clone().sub(S);
  const dist = Math.min(Math.max(toT.length(), 1e-3), (a + b) * 0.999);
  const dir = toT.normalize();
  const cosA = (a * a + dist * dist - b * b) / (2 * a * dist);
  const alpha = Math.acos(Math.min(1, Math.max(-1, cosA)));
  const pv = pole.clone().sub(S);
  const perp = pv.sub(dir.clone().multiplyScalar(pv.dot(dir)));
  if (perp.lengthSq() < 1e-8) perp.set(0, -1, 0); perp.normalize();
  const E = S.clone().addScaledVector(dir, Math.cos(alpha) * a).addScaledVector(perp, Math.sin(alpha) * a);
  aimArm(pivot, restDir, a, E);
  pivot.updateMatrixWorld(true);
  return aimArm(elbow, restDir, b, S.addScaledVector(dir, dist));
}

// Wrist: turn the forearm about its own axis so the thumb points up the blade (hammer grip around the handle).
// The turn is shared by the twist bones, so the forearm skin twists gradually toward the wrist.
const _qT = new THREE.Quaternion();
function gripTwist(elbow, restDir, thumbRest, bladeDir) {
  elbow.getWorldQuaternion(_qT); // the elbow itself only bends (reachArm resets it every frame)
  const F = restDir.clone().applyQuaternion(_qT);
  const T = thumbRest.clone().applyQuaternion(_qT); T.addScaledVector(F, -T.dot(F));
  const D = bladeDir.clone().addScaledVector(F, -bladeDir.dot(F));
  if (D.lengthSq() < 1e-4 || T.lengthSq() < 1e-6) return;
  T.normalize(); D.normalize();
  const ang = Math.atan2(T.clone().cross(D).dot(F), T.dot(D));
  const tw = elbow.userData.twist;
  for (const b of tw) b.quaternion.setFromAxisAngle(restDir, ang / tw.length);
}
const wristOf = (elbow) => elbow.userData.twist[elbow.userData.twist.length - 1];

function animateRig(f, c, dt) {
  const R = f.rig;
  f.headKick = damp(f.headKick || 0, 0, 7, dt);
  // Legs: fighting stance (left foot forward), stride on lunges, splay when crouching
  const fwd = Math.max(0, c.lunge); const back = Math.max(0, -c.lunge);
  const sw = f.legSwing || 0; // walking stride while stepping in/out
  const lx = -(0.2 + fwd * 0.55) + back * 0.15 + sw; const rx = 0.18 + fwd * 0.3 + back * 0.35 - sw;
  const lz = 0.05 + c.crouch * 1.4; const rz = -0.05 - c.crouch * 1.4;
  R.lLeg.rotation.set(lx, 0, lz);
  R.rLeg.rotation.set(rx, 0, rz);
  // Rotated legs lift the feet: drop the body so the lower foot stays on the floor
  const lift = R.legLen * (1 - Math.max(Math.cos(lx) * Math.cos(lz), Math.cos(rx) * Math.cos(rz)));
  f.body.position.y -= lift;
  // Upper body: twist and lean at the waist; head stays on the opponent and recoils on hits
  // Breathing in the chest, hips counter-rotate the stride, head lags the torso (overlapping action)
  const v = f.vel || {};
  const breath = f.ko ? 0 : Math.sin(performance.now() / 1000 * 2.4 + f.phase) * 0.025;
  R.waist.rotation.set(c.lean * 0.7 + breath, c.twist * 0.9 - sw * 0.35, c.sway * 0.5);
  R.neck.rotation.set(-f.headKick - c.lean * 0.35 - (v.lean || 0) * 0.025, -c.twist * 0.6 - (v.twist || 0) * 0.04, -(v.sway || 0) * 0.03);
  // Arms: sword hand reaches for the sword pose, off hand joins it lower on the grip
  f.body.updateMatrixWorld(true);
  const target = f.swordPivot.getWorldPosition(new THREE.Vector3());
  // Elbows bend down and outward, slightly forward (body frame: +Z = toward the opponent, sword hand = -X).
  // Pulling them backward folded the arm into the torso when the hands sit in front of the belly.
  const pole = (pivot, side) => pivot.getWorldPosition(new THREE.Vector3())
    .add(new THREE.Vector3(side * 0.7, -1, 0.15).transformDirection(f.body.matrixWorld));
  // The handle runs through the curled fingers: it sits CURL_R off the knuckle line, on the palm side
  const hR = R.rElbow?.userData.hand; const hL = R.lElbow?.userData.hand;
  const palmW = (elbow, h) => h.palm.clone().applyQuaternion(wristOf(elbow).getWorldQuaternion(_qT));
  // Two-handed grip: if either hand would fall short of the handle, pull the sword in toward that shoulder
  // (arms stay bent a little), so both hands always close on it instead of hanging in the air.
  if (R.rElbow && R.lElbow) {
    const SR = R.rArm.getWorldPosition(new THREE.Vector3()); const SL = R.lArm.getWorldPosition(new THREE.Vector3());
    const back = f.swordHolder.localToWorld(new THREE.Vector3(0, f.grip?.back ?? 0.03, 0)).sub(target); // pivot -> back hand
    const reachR = R.lenR * hR.k * 0.95; const reachL = R.lenL * hL.k * 0.93;
    const d = new THREE.Vector3();
    for (let k = 0; k < 4; k++) {
      d.copy(target).add(back).sub(SL); let ex = d.length() - reachL;
      if (ex > 0) target.addScaledVector(d.normalize(), -ex);
      d.copy(target).sub(SR); ex = d.length() - reachR;
      if (ex > 0) target.addScaledVector(d.normalize(), -ex);
    }
  }
  const handR = R.rElbow ? reachArm(R.rArm, R.rElbow, R.restR, R.lenR, target, pole(R.rArm, -1), hR.k) : aimArm(R.rArm, R.restR, R.lenR, target);
  f.swordPivot.position.copy(f.body.worldToLocal(handR.clone()));
  f.swordPivot.updateMatrixWorld(true);
  const blade = new THREE.Vector3(0, 1, 0).transformDirection(f.swordHolder.matrixWorld);
  if (R.rElbow) {
    gripTwist(R.rElbow, R.restR, R.thumbR, blade);
    if (hR.palm) { R.rElbow.updateMatrixWorld(true); f.swordPivot.position.copy(f.body.worldToLocal(handR.clone().addScaledVector(palmW(R.rElbow, hR), hR.r + hR.offset))); f.swordPivot.updateMatrixWorld(true); }
  }
  const grip = f.swordHolder.localToWorld(new THREE.Vector3(0, f.grip?.back ?? 0.03, 0)); // back hand above the pommel
  if (R.lElbow) {
    // Two passes: the palm direction is only known once the forearm has turned
    let knuckle = grip;
    for (let k = 0; k < 2; k++) {
      reachArm(R.lArm, R.lElbow, R.restL, R.lenL, knuckle, pole(R.lArm, 1), hL.k); R.lArm.updateMatrixWorld(true);
      gripTwist(R.lElbow, R.restL, R.thumbL, blade); R.lElbow.updateMatrixWorld(true);
      if (!hL.palm) break;
      knuckle = grip.clone().addScaledVector(palmW(R.lElbow, hL), -(hL.r + hL.offset));
    }
  } else aimArm(R.lArm, R.restL, R.lenL, grip);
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
  el.className = 'tele'; el.textContent = `${ZONE_ICON[zone].split(' ')[0]} ${t(`zone.${zone}`)}`; el.style.color = ZONE_COLOR[zone];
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
const nameOf = (slot) => room?.slots?.[slot]?.name || t(slot === 'P1' ? 'd.p1' : 'd.p2');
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
  const inLobby = !room || room.phase === 'lobby';
  const cam = inLobby ? (view === 'menu' ? CAM_MENU : CAM_SEL) : { pos: CAM_BASE, look: CAM_LOOK };
  const goal = cam.pos.clone().add(drift.multiplyScalar(inLobby ? 0.4 : 1));
  const look = cam.look.clone();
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
    const label = t(slot === 'P1' ? 'd.p1' : 'd.p2');
    if (!st.joined) {
      card.className = `card ${slot.toLowerCase()}`;
      card.innerHTML = `<h3>${label}</h3><div class="meta">${t('d.scan')}</div><img class="qr" src="/qr/${code}/${slot}" alt="${label} QR" />
        <div class="url">${t('d.orCode', { url: esc(`${publicUrl.replace(/^https?:\/\//, '')}/phone`) })}</div>
        <div class="code">${code.replace(/(\d{3})(\d{3})/, '$1 $2')}</div><span class="badge">${t('d.waiting')}</span>`;
      continue;
    }
    const g = st.gen;
    let scan = '';
    if (g && ['uploading', 'created', 'queueing', 'processing'].includes(g.state)) {
      const pct = Math.min(95, Math.round((g.elapsed / 120) * 100));
      scan = `<div class="meta">${t('d.sculpt', { s: g.elapsed })}</div><div class="bar"><div style="width:${pct}%"></div></div>`;
    } else if (g?.state === 'done' && st.head) scan = `<div class="meta">${t('d.scanned')}</div>`;
    else if (g?.state === 'failed') scan = `<div class="meta">${t('d.scanFail')}</div>`;
    else scan = `<div class="meta">${t(['name', 'fighter', 'stage', 'ready'].includes(st.step) ? `d.step.${st.step}` : 'd.step.other')}</div>`;
    card.className = `card ${slot.toLowerCase()} joined`;
    card.innerHTML = `<div class="row">${g?.photo ? `<img class="face" src="${esc(g.photo)}" alt="" />` : ''}
        <div><h3>${esc(nameOf(slot))}</h3><div class="meta">${label} · ${esc(skinOf(slot)?.name)}</div></div></div>
      ${scan}<span class="badge ${st.ready ? 'ready' : ''}">${st.ready ? t('d.ready') : t('d.notReady')}</span>`;
  }
  // Big outlined names behind the fighters, roster with P1 / P2 cursors
  for (const slot of SLOTS) $(`#name${slot}`).textContent = room.slots[slot].joined ? (skinOf(slot)?.name || '') : '';
  $('#roster').innerHTML = skins.map((k) => {
    const on = SLOTS.filter((s) => room.slots[s].joined && room.slots[s].skin === k.id);
    return `<div class="r ${on.map((s) => s.toLowerCase()).join(' ')}" style="background-image:url('${esc(k.thumb)}')">${on.map((s) => `<i class="${s.toLowerCase()}">${s}</i>`).join('')}<span>${esc(k.name)}</span></div>`;
  }).join('');
  const stg = stages.find((s) => s.id === room.stage);
  $('#stageTag').innerHTML = `${t('d.stage')} <b>${room.stagePick === 'random' ? t('random') : esc(stg?.name || '')}</b>`;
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
  $('#clock .r').textContent = t('d.round', { n: room.round || 1 });
  $('#winsP1').textContent = t('d.wins', { n: room.score.P1 });
  $('#winsP2').textContent = t('d.wins', { n: room.score.P2 });
  $('#mode').textContent = t('d.mode', { s: stages.find((s) => s.id === room.stage)?.name || '' }).toUpperCase();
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
  const row = (label, k) => `<tr><td>${s.P1[k]}</td><td>${t(label)}</td><td>${s.P2[k]}</td></tr>`;
  $('#results').innerHTML = `<div class="box">
    <div class="tag">${t('d.winner')}</div>
    <div class="big" style="color:${w === 'P1' ? 'var(--p1)' : 'var(--p2)'}">${esc(nameOf(w))}</div>
    <table><tr><th style="color:var(--p1)">${esc(nameOf('P1'))}</th><th></th><th style="color:var(--p2)">${esc(nameOf('P2'))}</th></tr>
      ${row('d.swings', 'swings')}${row('d.hits', 'hits')}${row('d.blocks', 'blocks')}${row('d.parries', 'parries')}${row('d.damage', 'damage')}</table>
    <div class="tag">${t('d.matchTime', { m: mins, n: s.P1.swings + s.P2.swings })}</div><br/>
    <div class="hint">${t('d.rematch')}</div></div>`;
  $('#results').classList.remove('hidden');
}

let lastPhase = null;
function onPhase(prev, phase) {
  if (phase === 'lobby' && prev && prev !== 'lobby') view = 'select'; // back from a match: straight to select
  applyView();
  $('#sound').style.visibility = phase === 'lobby' ? '' : 'hidden';
  $('#hud').classList.toggle('hidden', phase === 'lobby');
  $('#footer').classList.toggle('hidden', phase === 'lobby' || phase === 'matchEnd');
  $('#results').classList.toggle('hidden', phase !== 'matchEnd');
  if (phase === 'lobby') {
    commentary.lobby();
    camFocus = null;
    for (const s of SLOTS) Object.assign(fighters[s], { ko: false, win: false, action: null, powerGlow: false });
  }
  if (phase === 'countdown') {
    camFocus = null;
    for (const s of SLOTS) Object.assign(fighters[s], { ko: false, win: false, action: null, guard: 'mid', powerGlow: false });
    const final = SLOTS.every((s) => room.score[s] === room.roundsToWin - 1);
    const label = final ? t('d.final') : t('d.round', { n: room.round });
    const go = () => { callout(label, '', 1300); sfx.beep(false); commentary.round({ round: room.round, final, score: room.score }); };
    if (room.round === 1) {
      showVs(); sfx.gong();
      commentary.setNames({ P1: nameOf('P1'), P2: nameOf('P2') });
      commentary.matchIntro({ stage: stages.find((s) => s.id === room.stage)?.name, skins: { P1: skinOf('P1')?.name, P2: skinOf('P2')?.name } });
      setTimeout(go, 1600);
    } else go();
  }
  if (phase === 'fight') { callout(t('d.fight'), '', 900); sfx.gong(); sfx.beep(true); commentary.fight(); }
  if (phase === 'matchEnd') { camFocus = null; showResults(); commentary.matchEnd({ winner: room.winner, stats: room.stats }); }
  setMusic(musicFor(phase));
}

// ====================================================================================
// Networking
// ====================================================================================
socket.emit('display:create', (res) => {
  code = res.code; cfg = res.config; skins = res.skins; stages = res.stages; publicUrl = res.publicUrl || location.origin;
  $('#roomCode').textContent = code.replace(/(\d{3})(\d{3})/, '$1 $2');
  $('#menuCode').textContent = $('#roomCode').textContent;
  setCommentaryMode(cfg.commentary || 'announcer');
  for (const s of SLOTS) {
    fighters[s] = makeFighter(s);
    fighters[s].trail = makeTrail(s === 'P1' ? 0xff7a50 : 0x5fd0ff);
    setSword(fighters[s]);
  }
  if (room) applyRoom(room);
});

function applyRoom(r) {
  const prev = room; room = r;
  if (!cfg) return; // display:create ack not processed yet; it calls applyRoom itself
  commentary.setNames({ P1: nameOf('P1'), P2: nameOf('P2') });
  if (r.phase === 'lobby') for (const s of SLOTS) if (r.slots[s]?.ready && !prev?.slots?.[s]?.ready) commentary.ready(s);
  setStage(r.stage);
  for (const s of SLOTS) if (fighters[s]) setFighterModel(fighters[s], r.slots[s].skin, r.slots[s].head || DEV_HEAD);
  if (r.phase === 'lobby') renderLobby();
  renderHudStatic();
  if (r.phase !== lastPhase) { const p = lastPhase; lastPhase = r.phase; onPhase(p, r.phase); }
}
socket.on('room', applyRoom);
socket.on('room:closed', () => location.reload());

socket.on('player:joined', () => { sfx.select(); if (view === 'menu') setView('select'); });

socket.on('state', (s) => {
  if (room?.phase === 'fight') commentary.state(s);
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
  const tag = $(`#hud${slot} .guardTag`); tag.textContent = t(`zone.${zone}`); tag.style.color = ZONE_COLOR[zone];
});

// An attack shows a readable wind-up at its height first, then the swing.
socket.on('strike', ({ slot, zone, power }) => {
  const f = fighters[slot]; if (!f) return;
  play(f, WINDUP[zone], 280, 10);
  telegraph(f, zone);
  commentary.strikeStart({ slot, power });
  if (power) { callout(t('d.power'), '', 700); ring(f.body.localToWorld(new THREE.Vector3(0, 1.1, 0)), 0xffcf4a); }
  setTimeout(() => {
    play(f, STRIKE[zone], 170, 30);
    setTimeout(() => { if (f.action?.pose === STRIKE[zone]) play(f, FOLLOW[zone], 230, 13); }, 170);
    f.trail.until = performance.now() + 380;
    sfx.whoosh(power);
  }, 280);
});

socket.on('parry:attempt', ({ slot }) => {
  const f = fighters[slot]; if (!f) return;
  play(f, { ...GUARD[f.guard], pitch: GUARD[f.guard].pitch - 0.7, hz: 0.5, twist: 0.25 }, 180, 22);
});

socket.on('result', (r) => {
  const att = fighters[r.attacker]; const def = fighters[r.defender]; if (!att || !def) return;
  commentary.result(r);
  const chest = def.body.localToWorld(new THREE.Vector3(0, 1.1, 0.15));
  if (r.type === 'hit') {
    hitStop(r.power ? 170 : 85); shake(r.power ? 0.28 : 0.12);
    flash(def, 0xff2a1a); burst(chest, r.power ? 0xffcf4a : 0xff4a2a, r.power ? 90 : 45, r.power ? 5 : 3.5);
    if (r.power) ring(chest, 0xffcf4a);
    floater(def, `-${r.damage}`, '#ff5a4a'); sfx.hit(r.power);
    def.headKick = r.power ? 0.9 : 0.55;
    kick(def, { lean: r.power ? -7 : -4.5, sway: (Math.random() - 0.5) * 6, twist: (Math.random() - 0.5) * 5 }, r.power ? 0.4 : 0.22);
    kick(att, { lunge: 2.5, lean: 2 });
    play(def, { ...GUARD[def.guard], lean: -0.38, lunge: -0.35, sway: (Math.random() - 0.5) * 0.5, crouch: 0.04 }, 380, 20);
  } else if (r.type === 'block') {
    const clash = swordPoint(def, 0.7);
    hitStop(60); shake(0.06); burst(clash, 0xffd27a, 35, 3); flash(def, 0x332200, 80);
    floater(def, t('d.block'), '#ffcf4a'); sfx.clang();
    kick(def, { hz: -1.6, hy: 0.8, lean: -2 }, 0.1); kick(att, { hz: -1.8, lean: -2.5 }, 0.06);
    play(def, { ...GUARD[def.guard], lunge: -0.14, lean: -0.08 }, 220, 18);
    setTimeout(() => play(att, { ...GUARD[att.guard], lunge: -0.08, lean: -0.12 }, 250, 14), 40);
  } else if (r.type === 'parry') {
    const clash = swordPoint(def, 0.7);
    hitStop(130); shake(0.09); burst(clash, 0x7fe3ff, 60, 4); ring(clash, 0x5fd0ff);
    floater(def, t('d.parry'), '#5fd0ff'); sfx.parry();
    play(def, { ...GUARD[def.guard], pitch: GUARD[def.guard].pitch - 0.9, hz: 0.5, lunge: 0.12 }, 260, 22);
    att.stunUntil = performance.now() + cfg.combat.parryStunMs;
    kick(att, { lean: -6, twist: -4, hy: 2 }, 0.3); kick(def, { lunge: 2, twist: 3 });
    play(att, pose({ hx: -0.2, hy: 1.5, hz: -0.1, pitch: -1.2, roll: -0.6, lean: -0.3, lunge: -0.35, sway: 0.25, twist: -0.3 }), cfg.combat.parryStunMs, 16);
    floater(att, t('d.stunned'), '#9fb4ff', 2.2);
  }
});

socket.on('round:end', ({ winner, reason }) => {
  commentary.roundEnd({ winner, reason });
  const loser = winner === 'P1' ? 'P2' : winner === 'P2' ? 'P1' : null;
  if (reason === 'ko' && loser) {
    fighters[loser].ko = true; fighters[loser].action = null;
    camFocus = fighters[loser].root.position.clone().add(new THREE.Vector3(0, 0.8, 0));
    slowMo(0.3, 900); shake(0.3); sfx.ko();
    callout(t('d.ko'), '', 1700);
  } else {
    callout(t('d.time'), '', 1500);
  }
  setTimeout(() => {
    if (winner) { fighters[winner].win = true; fighters[winner].action = null; }
    callout(winner ? `${esc(nameOf(winner))}` : t('d.draw'), winner ? t('d.winsRound') : '', 1600);
  }, 1500);
});

socket.on('feint', ({ slot }) => { const f = fighters[slot]; if (f) play(f, { ...GUARD.mid, twist: -0.3, lunge: -0.1 }, 200, 14); });
