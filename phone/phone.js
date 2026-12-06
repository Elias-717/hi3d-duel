// Duelicious controller.
// Guard  = tilt the phone (up = high, level = mid, down = low).
// Strike = swing the phone (attacks at your current guard height).
// Parry  = quick wrist twist just before the opponent's hit lands.
import { t, applyI18n, toggleLang, getLang, onLang } from '/shared/i18n.js';

const params = new URLSearchParams(location.search);
let room = (params.get('room') || '').replace(/\D/g, '') || null;
let slot = ['P1', 'P2'].includes(params.get('slot')) ? params.get('slot') : null;
const $ = (id) => document.getElementById(id);
const socket = io();

let cfg = null;
let skins = [];
let stages = [];
let roomState = null;
let me = { skin: null, stage: null };
let zone = 'mid';
let stableZone = 'mid';
let focus = 0;
let lastHealth = null;
let lastAttack = 0;
let lastParry = 0;
let screen = 'start';
let sens = 1;
try { sens = Number(localStorage.getItem('tiltduel.sens')) || 1; } catch { /* private mode */ }

function setSlot(s) {
  slot = s;
  document.body.classList.remove('P1', 'P2');
  if (slot) document.body.classList.add(slot);
  $('slotLabel').textContent = slot ? t(slot === 'P1' ? 'join.p1' : 'join.p2') : 'DUELICIOUS';
}

// ---------------------------------------------------------------- language
function langLabel() { $('langBtn').textContent = getLang() === 'en' ? 'BM' : 'EN'; }
$('langBtn').addEventListener('click', toggleLang);
onLang(() => { langLabel(); setSlot(slot); renderScan(); if (screen === 'ready') renderSummary(); });
applyI18n(); langLabel();

const vibrate = (p) => { try { navigator.vibrate?.(p); } catch { /* unsupported */ } };

// ---------------------------------------------------------------- screens
const SCREENS = ['join', 'start', 'name', 'fighter', 'stage', 'ready', 'fight', 'end'];
const STEP_OF = { name: 1, fighter: 2, stage: 3, ready: 4 };
function show(s) {
  screen = s;
  for (const k of SCREENS) $(`s-${k}`).classList.toggle('hidden', k !== s);
  document.querySelectorAll('#steps i').forEach((el, i) => el.classList.toggle('on', i < (STEP_OF[s] || (s === 'fight' || s === 'end' ? 4 : 0))));
  if (STEP_OF[s]) socket.emit('phone:step', { step: s });
  if (s === 'ready') renderSummary();
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- join (QR link, or type the 6-digit code)
$('codeIn').addEventListener('input', () => { $('codeIn').value = $('codeIn').value.replace(/\D/g, '').slice(0, 6); });
$('codeBtn').addEventListener('click', () => {
  const code = $('codeIn').value;
  socket.emit('room:peek', { room: code }, (res) => {
    if (!res?.ok) { $('status').textContent = t('join.notFound'); $('slotPick').classList.add('hidden'); return; }
    $('status').textContent = '';
    room = code;
    for (const s of ['P1', 'P2']) {
      const b = $(`pick${s}`); const free = res.free.includes(s);
      b.textContent = free ? t(s === 'P1' ? 'join.p1' : 'join.p2') : `${t(s === 'P1' ? 'join.p1' : 'join.p2')} · ${t('join.taken')}`;
      b.disabled = !free;
    }
    $('slotPick').classList.remove('hidden');
  });
});
for (const s of ['P1', 'P2']) $(`pick${s}`).addEventListener('click', () => { setSlot(s); show('start'); });
$('startBtn').addEventListener('click', async () => {
  try {
    // iPhone needs explicit permission, triggered by a tap, on HTTPS
    if (typeof DeviceOrientationEvent?.requestPermission === 'function') await DeviceOrientationEvent.requestPermission();
    if (typeof DeviceMotionEvent?.requestPermission === 'function') await DeviceMotionEvent.requestPermission();
  } catch {
    $('status').textContent = t('start.denied');
    return;
  }
  join();
});

function join() {
  socket.emit('phone:join', { room, slot }, (res) => {
    if (!res?.ok) { $('status').textContent = res?.error || 'Could not join'; return; }
    cfg = res.config; skins = res.skins; stages = res.stages;
    $('status').textContent = '';
    addEventListener('deviceorientation', onOrientation);
    addEventListener('devicemotion', onMotion);
    keepAwake();
    buildSkins(); buildStages(); markSens();
    let saved = '';
    try { saved = localStorage.getItem('tiltduel.name') || ''; } catch { /* private mode */ }
    $('nameIn').value = saved;
    selfieEnabled = Boolean(res.selfieEnabled);
    renderScan();
    show('name');
  });
}
socket.on('connect', () => { if (cfg) join(); }); // reconnect after a network blip

async function keepAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').catch(() => {}); });
}

// ---------------------------------------------------------------- name
$('nameNext').addEventListener('click', () => {
  const name = $('nameIn').value.trim().slice(0, 14);
  try { localStorage.setItem('tiltduel.name', name); } catch { /* private mode */ }
  socket.emit('phone:name', { name });
  show('fighter');
});

// ---------------------------------------------------------------- fighter + face
function buildSkins() {
  const g = $('skinGrid'); g.innerHTML = '';
  for (const s of skins) {
    const el = document.createElement('div');
    el.className = 'tile'; el.dataset.id = s.id;
    el.style.backgroundImage = `url("${s.thumb}")`;
    el.innerHTML = `<i>${slot || ''}</i><span>${s.name}</span>`;
    el.addEventListener('click', () => { me.skin = s.id; socket.emit('phone:skin', { skin: s.id }); markSkin(); vibrate(10); });
    g.appendChild(el);
  }
}
function markSkin() {
  document.querySelectorAll('#skinGrid .tile').forEach((el) => {
    el.classList.toggle('sel', el.dataset.id === me.skin);
    const i = el.querySelector('i'); if (i) i.textContent = slot || '';
  });
  // Big preview of the picked fighter (or your own face photo once it is scanned)
  const k = skins.find((x) => x.id === me.skin); if (!k) return;
  const st = roomState?.slots?.[slot];
  const img = st?.head && st?.gen?.photo ? st.gen.photo : k.thumb;
  if ($('heroImg').getAttribute('src') !== img) $('heroImg').src = img;
  if ($('heroName').textContent !== k.name) {
    $('heroName').textContent = k.name;
    $('hero').classList.remove('swap'); void $('hero').offsetWidth; $('hero').classList.add('swap');
  }
  $('heroSlot').textContent = t(slot === 'P1' ? 'join.p1' : 'join.p2');
}

// Face: selfie (front camera) or gallery photo, only after the consent box is ticked.
let selfieEnabled = false;
let faceMsg = null; // local message key overriding the server scan state (uploading / removed / error)
const consentOk = () => $('consent').checked;
function pickFace(input) {
  if (!consentOk()) { $('consent').parentElement.classList.add('pulse'); setTimeout(() => $('consent').parentElement.classList.remove('pulse'), 900); return; }
  input.click();
}
$('selfieBtn').addEventListener('click', () => pickFace($('selfieIn')));
$('faceBtn').addEventListener('click', () => pickFace($('faceIn')));
$('consent').addEventListener('change', renderScan);
$('privacyLink').addEventListener('click', (e) => { e.preventDefault(); $('privacy').classList.remove('hidden'); });
$('privacyOk').addEventListener('click', () => $('privacy').classList.add('hidden'));
$('faceRemove').addEventListener('click', () => {
  socket.emit('phone:clearHead');
  $('facePrev').removeAttribute('src');
  faceMsg = { k: 'face.removed' }; renderScan();
});
for (const id of ['selfieIn', 'faceIn']) $(id).addEventListener('change', () => uploadFace($(id)));

async function uploadFace(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  $('facePrev').src = URL.createObjectURL(file);
  faceMsg = { k: 'face.uploading' }; renderScan();
  try {
    const blob = await shrink(file, 1024);
    const r = await fetch(`/api/selfie?room=${encodeURIComponent(room)}&slot=${encodeURIComponent(slot)}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Upload failed (${r.status})`);
    faceMsg = null;
  } catch (e) {
    faceMsg = { text: e.message };
  }
  renderScan();
}

async function decode(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* fall back to <img> */ }
  const img = new Image(); img.src = URL.createObjectURL(file); await img.decode(); return img;
}
async function shrink(file, max) {
  const bmp = await decode(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
}

let tutPinned = false;
function showTutorial(on, titleKey) {
  const el = $('tutorial');
  const target = $(`s-${screen}`) || $('s-fighter');
  if (on && el.parentElement !== target) target.insertBefore(el, target.querySelector('label.consent') || target.querySelector('#readyBtn'));
  if (on) el.querySelector('.tut-h').textContent = t(titleKey);
  el.classList.toggle('hidden', !on && !tutPinned);
}
$('howBtn').addEventListener('click', () => {
  tutPinned = !$('tutorial').classList.contains('hidden') ? false : true;
  if (tutPinned) showTutorial(true, 'tut.titleIdle'); else $('tutorial').classList.add('hidden');
});

function renderScan() {
  const st = roomState?.slots?.[slot] || {};
  const g = st.gen;
  const active = g && ['uploading', 'created', 'queueing', 'processing'].includes(g.state);
  for (const id of ['selfieBtn', 'faceBtn']) $(id).disabled = !selfieEnabled || active;
  $('consent').disabled = !selfieEnabled;
  $('faceRemove').classList.toggle('hidden', !(st.head || g));
  $('scanBar').classList.toggle('hidden', !active);
  // The ~1-2 min Hi3D wait doubles as the move tutorial
  showTutorial(active || g?.state === 'uploading' || faceMsg?.k === 'face.uploading', 'tut.title');
  if (g?.photo && !$('facePrev').getAttribute('src')) $('facePrev').src = g.photo;
  let text;
  if (!selfieEnabled) text = t('face.off');
  else if (faceMsg && !active) text = faceMsg.text || t(faceMsg.k);
  else if (active) {
    $('scanBar').firstElementChild.style.width = `${Math.min(95, Math.round((g.elapsed / 120) * 100))}%`;
    text = t('face.progress', { s: g.elapsed });
  } else if (g?.state === 'done') text = t('face.done');
  else if (g?.state === 'failed') text = t('face.failed', { e: g.error || 'error' });
  else text = t('face.text');
  $('scanText').textContent = text;
}

$('fighterNext').addEventListener('click', () => show('stage'));

// ---------------------------------------------------------------- stage
function buildStages() {
  const g = $('stageGrid'); g.innerHTML = '';
  const all = [...stages, { id: 'random', name: 'Random' }];
  for (const s of all) {
    const el = document.createElement('div');
    el.className = `tile ${s.id === 'random' ? 'random' : ''}`; el.dataset.id = s.id;
    if (s.image) el.style.backgroundImage = `url("${s.image}")`;
    el.innerHTML = s.id === 'random' ? '?' : `<span>${s.name}</span>`;
    el.addEventListener('click', () => { me.stage = s.id; socket.emit('phone:stage', { stage: s.id }); markStage(); vibrate(10); });
    g.appendChild(el);
  }
}
function markStage() {
  const cur = roomState?.stagePick || me.stage;
  document.querySelectorAll('#stageGrid .tile').forEach((t) => t.classList.toggle('sel', t.dataset.id === cur));
}
$('stageNext').addEventListener('click', () => show('ready'));
$('stageBack').addEventListener('click', () => show('fighter'));

// ---------------------------------------------------------------- ready
function renderSummary() {
  const st = roomState?.slots?.[slot] || {};
  const skin = skins.find((s) => s.id === st.skin) || skins[0];
  $('sumImg').src = st.head && st.gen?.photo ? st.gen.photo : skin?.thumb || '';
  $('sumName').textContent = st.name || t(slot === 'P1' ? 'join.p1' : 'join.p2');
  $('sumSkin').textContent = skin?.name || '';
  const stg = stages.find((s) => s.id === roomState?.stage);
  $('sumStage').textContent = t('stage.label', { s: roomState?.stagePick === 'random' ? t('random') : stg?.name || '' });
  $('readyBtn').textContent = st.ready ? t('ready.waiting') : t('ready.btn');
}
$('readyBtn').addEventListener('click', () => {
  const st = roomState?.slots?.[slot];
  socket.emit('phone:ready', { ready: !st?.ready });
  vibrate(30);
});
$('readyBack').addEventListener('click', () => { socket.emit('phone:ready', { ready: false }); show('stage'); });

function markSens() { document.querySelectorAll('#sens button').forEach((b) => b.classList.toggle('ghost', Number(b.dataset.s) !== sens)); }
document.querySelectorAll('#sens button').forEach((b) => b.addEventListener('click', () => {
  sens = Number(b.dataset.s); markSens();
  try { localStorage.setItem('tiltduel.sens', String(sens)); } catch { /* private mode */ }
}));

// ---------------------------------------------------------------- end
$('rematchBtn').addEventListener('click', () => { socket.emit('phone:ready', { ready: true }); show('ready'); });

// ---------------------------------------------------------------- guard (tilt)
function zoneFromBeta(beta) {
  if (beta > cfg.guard.highAboveDeg) return 'high';
  if (beta < cfg.guard.lowBelowDeg) return 'low';
  return 'mid';
}
function setZone(z) {
  if (z === zone) return;
  zone = z;
  document.querySelectorAll('#guardBox div').forEach((d) => d.classList.toggle('on', d.dataset.z === z));
  socket.emit('guard', { zone: z });
}
let calm = true;
function onOrientation(e) {
  if (e.beta == null || !cfg) return;
  const z = zoneFromBeta(e.beta);
  if (calm) { stableZone = z; setZone(z); } // ignore the tilt wobble of a swing
}

// ---------------------------------------------------------------- gestures (motion)
const grav = { x: 0, y: 0, z: 0 };
let win = null;
let lastGesture = 0;
const meter = { swing: 0, twist: 0 };

function onMotion(e) {
  if (!cfg) return;
  const M = cfg.motion;
  let ax; let ay; let az;
  const a = e.acceleration;
  if (a && a.x != null) { ax = a.x; ay = a.y; az = a.z; }
  else {
    const g = e.accelerationIncludingGravity; if (!g || g.x == null) return;
    grav.x = 0.9 * grav.x + 0.1 * g.x; grav.y = 0.9 * grav.y + 0.1 * g.y; grav.z = 0.9 * grav.z + 0.1 * g.z;
    ax = g.x - grav.x; ay = g.y - grav.y; az = g.z - grav.z;
  }
  const mag = Math.hypot(ax, ay, az);
  const r = e.rotationRate || {};
  const twist = Math.abs(r.gamma || 0);                                   // roll around the phone's long axis
  const other = Math.max(Math.abs(r.alpha || 0), Math.abs(r.beta || 0)); // chopping / sweeping rotation
  const tSwing = M.swingAccel * sens;
  const tTwist = M.parryTwistDegPerSec * sens;
  calm = mag < M.calmAccel;
  meter.swing = Math.max(meter.swing * 0.92, mag / (tSwing * 2));
  meter.twist = Math.max(meter.twist * 0.92, twist / (tTwist * 2));

  const now = performance.now();
  if (!win && now - lastGesture > M.swingRefractoryMs && (mag > tSwing || twist > tTwist)) {
    win = { start: now, a: 0, twist: 0, other: 0 };
  }
  if (!win) return;
  win.a = Math.max(win.a, mag); win.twist = Math.max(win.twist, twist); win.other = Math.max(win.other, other);
  if (now - win.start < M.decideWindowMs) return;
  const w = win; win = null; lastGesture = now;
  if (w.twist > tTwist && w.twist > w.other * 1.2) gesture('parry');
  else if (w.a > tSwing) gesture('swing');
}

function gesture(kind) {
  if (screen === 'ready') { // practice
    flash(kind === 'parry' ? t('ready.parryOk') : t('ready.swingOk', { z: t(`zone.${stableZone}`) }), 'flash');
    vibrate(kind === 'parry' ? [15, 30, 15] : 25);
    return;
  }
  if (screen !== 'fight' || roomState?.phase !== 'fight') return;
  if (kind === 'parry') doParry(); else doStrike(stableZone);
}

function doStrike(z) {
  const now = performance.now();
  if (now - lastAttack < cfg.combat.attackCooldownMs) return;
  lastAttack = now;
  const power = focus >= 100;
  socket.emit('strike', { zone: z, clean: true, power });
  flash(power ? t('fight.power!') : `${t(`zone.${z}`)}!`, 'flash2');
  vibrate(power ? [40, 20, 60] : 25);
}
function doParry() {
  const now = performance.now();
  if (now - lastParry < cfg.combat.parryCooldownMs) return; // no spamming
  lastParry = now;
  socket.emit('parry', { zone: stableZone });
  flash(t('fight.parry'), 'flash2');
  vibrate([15, 30, 15]);
}

function flash(text, id) {
  const el = $(id); el.textContent = text;
  clearTimeout(flash[id]); flash[id] = setTimeout(() => { el.textContent = ''; }, 600);
}

// Practice meter animation
(function meterLoop() {
  if (screen === 'ready' && cfg) {
    $('mSwing').style.width = `${Math.min(100, meter.swing * 100)}%`;
    $('mTwist').style.width = `${Math.min(100, meter.twist * 100)}%`;
    $('tSwing').style.left = '50%'; $('tTwist').style.left = '50%';
  }
  requestAnimationFrame(meterLoop);
}());

// Backup tap controls
$('tapToggle').addEventListener('click', () => $('tap').classList.toggle('hidden'));
document.querySelectorAll('#tap button').forEach((b) => b.addEventListener('click', () => {
  if (roomState?.phase !== 'fight') return;
  if (b.dataset.tap === 'parry') doParry(); else doStrike(b.dataset.tap);
}));

// ---------------------------------------------------------------- server events
socket.on('room', (r) => {
  roomState = r;
  const st = r.slots?.[slot];
  if (st && me.skin == null) { me.skin = st.skin; markSkin(); }
  if (st?.skin && st.skin !== me.skin) { me.skin = st.skin; markSkin(); }
  markStage();
  renderScan();
  if (screen === 'ready') renderSummary();
  if (r.phase === 'countdown' || r.phase === 'fight' || r.phase === 'roundEnd') {
    if (screen !== 'fight') show('fight');
    if (r.phase === 'countdown') $('flash2').textContent = t('fight.round', { n: r.round });
    if (r.phase === 'fight') flash(t('fight.go'), 'flash2');
  } else if (r.phase === 'matchEnd') {
    if (screen !== 'end') {
      const won = r.winner === slot;
      $('endTitle').textContent = won ? t('end.win') : t('end.lose');
      $('endTitle').style.color = won ? 'var(--gold)' : '#aaa';
      const s = r.stats?.[slot] || {};
      $('endText').textContent = t('end.stats', { sw: s.swings || 0, h: s.hits || 0, b: s.blocks || 0, p: s.parries || 0 });
      vibrate(won ? [50, 50, 50, 50, 200] : 300);
      show('end');
    }
  } else if (r.phase === 'lobby' && (screen === 'fight' || screen === 'end')) {
    show('ready');
  }
});

socket.on('state', (s) => {
  const p = s?.[slot]; if (!p) return;
  focus = p.focus;
  $('hp').firstElementChild.style.width = `${p.health}%`;
  $('st').firstElementChild.style.width = `${p.stamina}%`;
  $('fo').firstElementChild.style.width = `${p.focus}%`;
  $('power').classList.toggle('hidden', focus < 100);
  if (lastHealth !== null && p.health < lastHealth) vibrate(150);
  lastHealth = p.health;
});

socket.on('result', (r) => {
  if (r.defender === slot && r.type === 'block') { vibrate(60); flash(t('fight.blocked'), 'flash2'); }
  if (r.defender === slot && r.type === 'parry') { vibrate([20, 20, 80]); flash(t('fight.parried'), 'flash2'); }
  if (r.attacker === slot && r.type === 'parry') flash(t('fight.stunned'), 'flash2');
  if (r.attacker === slot && r.type === 'hit') flash(t('fight.hit', { d: r.damage }), 'flash2');
});

socket.on('strike:rejected', ({ reason }) => {
  flash(t(`rej.${reason}`), 'flash2');
});

socket.on('room:closed', () => { $('status').textContent = t('status.closed'); });

// First screen: the QR link carries room + slot; otherwise type the code
setSlot(slot);
if (room && slot) show('start');
else { show('join'); if (room) $('codeIn').value = room; }
