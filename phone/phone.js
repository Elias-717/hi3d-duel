// Duelicious controller.
// Guard  = tilt the phone (up = high, level = mid, down = low).
// Strike = swing the phone (attacks at your current guard height).
// Parry  = quick wrist twist just before the opponent's hit lands.
const params = new URLSearchParams(location.search);
const room = params.get('room');
const slot = params.get('slot');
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

if (slot) document.body.classList.add(slot);
$('slotLabel').textContent = slot ? (slot === 'P1' ? 'PLAYER 1' : 'PLAYER 2') : 'DUELICIOUS';
if (!room || !slot) $('status').textContent = 'Scan the QR code on the laptop to join.';

const vibrate = (p) => { try { navigator.vibrate?.(p); } catch { /* unsupported */ } };

// ---------------------------------------------------------------- screens
const SCREENS = ['start', 'name', 'fighter', 'stage', 'ready', 'fight', 'end'];
const STEP_OF = { name: 1, fighter: 2, stage: 3, ready: 4 };
function show(s) {
  screen = s;
  for (const k of SCREENS) $(`s-${k}`).classList.toggle('hidden', k !== s);
  document.querySelectorAll('#steps i').forEach((el, i) => el.classList.toggle('on', i < (STEP_OF[s] || (s === 'fight' || s === 'end' ? 4 : 0))));
  if (STEP_OF[s]) socket.emit('phone:step', { step: s });
  if (s === 'ready') renderSummary();
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- join
$('startBtn').addEventListener('click', async () => {
  try {
    // iPhone needs explicit permission, triggered by a tap, on HTTPS
    if (typeof DeviceOrientationEvent?.requestPermission === 'function') await DeviceOrientationEvent.requestPermission();
    if (typeof DeviceMotionEvent?.requestPermission === 'function') await DeviceMotionEvent.requestPermission();
  } catch {
    $('status').textContent = 'Motion permission denied. Open the HTTPS link and allow motion access.';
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
    if (!res.selfieEnabled) {
      $('faceBtn').disabled = true;
      $('scanText').textContent = 'Face scan is off on this laptop (no Hi3D API key). Pick a body and go!';
    }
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
    const t = document.createElement('div');
    t.className = 'tile'; t.dataset.id = s.id;
    t.style.backgroundImage = `url("${s.thumb}")`;
    t.innerHTML = `<span>${s.name}</span>`;
    t.addEventListener('click', () => { me.skin = s.id; socket.emit('phone:skin', { skin: s.id }); markSkin(); vibrate(10); });
    g.appendChild(t);
  }
}
function markSkin() { document.querySelectorAll('#skinGrid .tile').forEach((t) => t.classList.toggle('sel', t.dataset.id === me.skin)); }

$('faceBtn').addEventListener('click', () => $('faceIn').click());
$('faceIn').addEventListener('change', async () => {
  const file = $('faceIn').files?.[0];
  if (!file) return;
  $('facePrev').src = URL.createObjectURL(file);
  $('scanText').textContent = 'Uploading…';
  try {
    const blob = await shrink(file, 1024);
    const r = await fetch(`/api/selfie?room=${encodeURIComponent(room)}&slot=${encodeURIComponent(slot)}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Upload failed (${r.status})`);
    $('scanText').textContent = 'Hi3D is sculpting your face. Keep choosing; it will appear on your fighter.';
  } catch (e) {
    $('scanText').textContent = e.message;
  }
  $('faceIn').value = '';
});

async function shrink(file, max) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
}

function renderScan() {
  const st = roomState?.slots?.[slot]; if (!st) return;
  const g = st.gen;
  const active = g && ['uploading', 'created', 'queueing', 'processing'].includes(g.state);
  $('scanBar').classList.toggle('hidden', !active);
  if (g?.photo && !$('facePrev').src) $('facePrev').src = g.photo;
  if (active) {
    $('scanBar').firstElementChild.style.width = `${Math.min(95, Math.round((g.elapsed / 120) * 100))}%`;
    $('scanText').textContent = `Hi3D is sculpting your face… ${g.elapsed}s`;
  } else if (g?.state === 'done') $('scanText').textContent = 'Face scanned ✓ It is on your fighter now.';
  else if (g?.state === 'failed') $('scanText').textContent = `Scan failed (${g.error || 'error'}). You can retry or just fight with the body.`;
}

$('fighterNext').addEventListener('click', () => show('stage'));

// ---------------------------------------------------------------- stage
function buildStages() {
  const g = $('stageGrid'); g.innerHTML = '';
  const all = [...stages, { id: 'random', name: 'Random' }];
  for (const s of all) {
    const t = document.createElement('div');
    t.className = `tile ${s.id === 'random' ? 'random' : ''}`; t.dataset.id = s.id;
    if (s.image) t.style.backgroundImage = `url("${s.image}")`;
    t.innerHTML = s.id === 'random' ? '?' : `<span>${s.name}</span>`;
    t.addEventListener('click', () => { me.stage = s.id; socket.emit('phone:stage', { stage: s.id }); markStage(); vibrate(10); });
    g.appendChild(t);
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
  $('sumName').textContent = st.name || (slot === 'P1' ? 'Player 1' : 'Player 2');
  $('sumSkin').textContent = skin?.name || '';
  const stg = stages.find((s) => s.id === roomState?.stage);
  $('sumStage').textContent = `STAGE: ${roomState?.stagePick === 'random' ? 'RANDOM' : stg?.name || ''}`;
  $('readyBtn').textContent = st.ready ? 'WAITING FOR OPPONENT… (CANCEL)' : "I'M READY";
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
    flash(kind === 'parry' ? 'PARRY ✓' : `SWING ${stableZone.toUpperCase()} ✓`, 'flash');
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
  flash(power ? 'POWER!' : `${z.toUpperCase()}!`, 'flash2');
  vibrate(power ? [40, 20, 60] : 25);
}
function doParry() {
  const now = performance.now();
  if (now - lastParry < cfg.combat.parryCooldownMs) return; // no spamming
  lastParry = now;
  socket.emit('parry', { zone: stableZone });
  flash('PARRY', 'flash2');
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
    if (r.phase === 'countdown') $('flash2').textContent = `ROUND ${r.round}`;
    if (r.phase === 'fight') flash('FIGHT!', 'flash2');
  } else if (r.phase === 'matchEnd') {
    if (screen !== 'end') {
      const won = r.winner === slot;
      $('endTitle').textContent = won ? 'Victory' : 'Defeat';
      $('endTitle').style.color = won ? 'var(--gold)' : '#aaa';
      const s = r.stats?.[slot] || {};
      $('endText').textContent = `${s.swings || 0} swings · ${s.hits || 0} hits · ${s.blocks || 0} blocks · ${s.parries || 0} parries`;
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
  if (r.defender === slot && r.type === 'block') { vibrate(60); flash('BLOCKED', 'flash2'); }
  if (r.defender === slot && r.type === 'parry') { vibrate([20, 20, 80]); flash('PARRIED!', 'flash2'); }
  if (r.attacker === slot && r.type === 'parry') flash('STUNNED', 'flash2');
  if (r.attacker === slot && r.type === 'hit') flash(`HIT -${r.damage}`, 'flash2');
});

socket.on('strike:rejected', ({ reason }) => {
  flash({ no_stamina: 'NO STAMINA', stunned: 'STUNNED', recovering: 'RECOVER', busy: 'WAIT' }[reason] || reason, 'flash2');
});

socket.on('room:closed', () => { $('status').textContent = 'The laptop closed this room. Scan the new QR code.'; });
