import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const socket = io();
const $ = (s) => document.querySelector(s);

// ---------- Scene ----------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d0d10);
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 100);
camera.position.set(0, 1.6, 5);
camera.lookAt(0, 1, 0);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
$('#arena').appendChild(renderer.domElement);
scene.add(new THREE.HemisphereLight(0xffffff, 0x222233, 1.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(3, 5, 4); scene.add(sun);
const floor = new THREE.Mesh(new THREE.CircleGeometry(4, 48), new THREE.MeshStandardMaterial({ color: 0x1f2937 }));
floor.rotation.x = -Math.PI / 2; scene.add(floor);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

// ---------- Fighters (Hi3D GLB if present, placeholder otherwise) ----------
const loader = new GLTFLoader();
const ZONE_Y = { high: 1.7, mid: 1.1, low: 0.5 };

function placeholderFighter(color) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.8, 4, 12), new THREE.MeshStandardMaterial({ color }));
  body.position.y = 0.8; g.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 24, 16), new THREE.MeshStandardMaterial({ color }));
  head.position.y = 1.55; g.add(head);
  return g;
}

function placeholderSword() {
  const g = new THREE.Group();
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.9, 0.02), new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0.8, roughness: 0.2 }));
  blade.position.y = 0.45; g.add(blade);
  return g;
}

async function tryLoad(url, fallback) {
  try { return (await loader.loadAsync(url)).scene; } catch { return fallback(); }
}

async function makeFighter(slot, color, x, facing) {
  const body = await tryLoad(`/assets/${slot.toLowerCase()}.glb`, () => placeholderFighter(color));
  fitHeight(body, 1.8);
  const sword = await tryLoad('/assets/sword.glb', placeholderSword);
  standUpright(sword);
  fitHeight(sword, 0.9);
  const root = new THREE.Group();
  root.add(body);
  const swordPivot = new THREE.Group();
  // Fighter-local frame: +Z is forward (toward the opponent after root.rotation.y), -X is the fighter's right hand.
  swordPivot.position.set(-0.25, ZONE_Y.mid, 0.35);
  swordPivot.add(sword);
  root.add(swordPivot);
  root.position.x = x;
  root.rotation.y = facing > 0 ? Math.PI / 2 : -Math.PI / 2;
  scene.add(root);
  return { root, swordPivot, baseX: x, facing };
}

// The Hi3D sword is generated lying along X (tip at +X); turn it so the blade points up.
function standUpright(obj) {
  const size = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
  if (size.x > size.y && size.x >= size.z) obj.rotation.z = Math.PI / 2;
  else if (size.z > size.y) obj.rotation.x = -Math.PI / 2;
  obj.updateMatrixWorld(true);
}

function fitHeight(obj, h) {
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  if (size.y > 0) obj.scale.multiplyScalar(h / size.y);
  const box2 = new THREE.Box3().setFromObject(obj);
  obj.position.y -= box2.min.y;
}

const fighters = {};
fighters.P1 = await makeFighter('P1', 0xf87171, -1.3, 1);  // red fighter
fighters.P2 = await makeFighter('P2', 0x60a5fa, 1.3, -1);  // blue fighter

// ---------- Animations ----------
const tweens = [];
function tween(obj, prop, to, ms) {
  tweens.push({ obj, prop, from: obj[prop], to, start: performance.now(), ms });
}
function setGuardPose(slot, zone) {
  const f = fighters[slot]; if (!f) return;
  tween(f.swordPivot.position, 'y', ZONE_Y[zone], 120);
  $(`#hud${slot} .guard`).textContent = zone.toUpperCase();
}
function windupPose(slot, zone) {
  const f = fighters[slot];
  tween(f.swordPivot.position, 'y', ZONE_Y[zone] + 0.25, 150);
  tween(f.swordPivot.rotation, 'x', -0.8, 150);  // tilt blade back (wind-up)
}
function strikePose(slot) {
  const f = fighters[slot];
  tween(f.swordPivot.rotation, 'x', 1.2, 120);  // swing blade forward at the opponent
  tween(f.root.position, 'x', f.baseX + 0.4 * f.facing, 120);
  setTimeout(() => { tween(f.swordPivot.rotation, 'x', 0, 200); tween(f.root.position, 'x', f.baseX, 200); }, 350);
}
function banner(text, color = '#fff') {
  const b = $('#banner'); b.textContent = text; b.style.color = color;
  clearTimeout(banner.t); banner.t = setTimeout(() => (b.textContent = ''), 700);
}

renderer.setAnimationLoop((now) => {
  for (let i = tweens.length - 1; i >= 0; i--) {
    const t = tweens[i]; const k = Math.min(1, (now - t.start) / t.ms);
    t.obj[t.prop] = t.from + (t.to - t.from) * k;
    if (k >= 1) tweens.splice(i, 1);
  }
  renderer.render(scene, camera);
});

// ---------- Networking ----------
socket.emit('display:create', ({ code }) => {
  $('#qrP1').src = `/qr/${code}/P1`;
  $('#qrP2').src = `/qr/${code}/P2`;
});
socket.on('player:joined', ({ slot }) => banner(`${slot} joined`, '#4ade80'));
socket.on('player:left', ({ slot }) => banner(`${slot} left`, '#f87171'));
socket.on('guard', ({ slot, zone }) => setGuardPose(slot, zone));
socket.on('windup', ({ slot, zone }) => windupPose(slot, zone));
socket.on('feint', ({ slot }) => setGuardPose(slot, 'mid'));
// Tilt Duel: a tapped attack shows a wind-up at its height first, so the defender can read it
socket.on('strike', ({ slot, zone, power }) => {
  windupPose(slot, zone);
  if (power) banner('POWER STRIKE!', '#facc15');
  setTimeout(() => strikePose(slot), 280);
});
socket.on('result', (r) => {
  if (r.type === 'parry') banner('PARRY!', '#60a5fa');
  else if (r.type === 'block') banner('BLOCK!', '#facc15');
  else banner(r.power ? 'POWER HIT!' : 'HIT!', '#ef4444');
});
socket.on('round:end', ({ winner }) => banner(`${winner} wins the round!`, '#4ade80'));
socket.on('state', (s) => {
  for (const slot of ['P1', 'P2']) {
    const p = s[slot]; const hud = $(`#hud${slot}`);
    if (!p) continue;
    hud.querySelector('.hp > div').style.width = `${p.health}%`;
    hud.querySelector('.st > div').style.width = `${p.stamina}%`;
    hud.querySelector('.fo > div').style.width = `${p.focus}%`;
  }
  $('#join').style.display = s.P1 && s.P2 ? 'none' : 'flex';
});
