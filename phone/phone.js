// Tilt Duel controller.
// Guard = tilt the phone (up = high, level = mid, down = low).
// Attack = tap HIGH / MID / LOW. Parry = tap PARRY just before the hit lands, with the right guard.
const params = new URLSearchParams(location.search);
const room = params.get('room');
const slot = params.get('slot');
const $ = (id) => document.getElementById(id);
$('slotLabel').textContent = room && slot ? `Room ${room} · ${slot}` : 'Scan the QR code on the laptop';

const socket = io();
let cfg = null;
let zone = 'mid';
let focus = 0;
let lastAttack = 0;
let lastParry = 0;
let lastHealth = null;

function zoneFromBeta(beta) {
  if (beta > cfg.guard.highAboveDeg) return 'high';
  if (beta < cfg.guard.lowBelowDeg) return 'low';
  return 'mid';
}

function setZone(z) {
  if (z === zone) return;
  zone = z;
  $('zone').textContent = z.toUpperCase();
  socket.emit('guard', { zone: z });
}

function onOrientation(e) {
  if (e.beta == null) return;
  setZone(zoneFromBeta(e.beta));
}

$('startBtn').addEventListener('click', async () => {
  try {
    // iPhone needs explicit permission, triggered by a tap, on HTTPS
    if (typeof DeviceOrientationEvent?.requestPermission === 'function') await DeviceOrientationEvent.requestPermission();
  } catch {
    $('status').textContent = 'Motion permission denied. Use HTTPS and allow motion access.';
    return;
  }
  socket.emit('phone:join', { room, slot }, (res) => {
    if (!res?.ok) { $('status').textContent = res?.error || 'Could not join'; return; }
    cfg = res.config;
    $('startBtn').classList.add('hidden');
    $('play').classList.remove('hidden');
    $('status').textContent = 'Tilt to guard. Tap to attack. Watch the laptop for your opponent\'s wind-up!';
    addEventListener('deviceorientation', onOrientation);
  });
});

document.querySelectorAll('.attacks button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const now = performance.now();
    if (now - lastAttack < cfg.combat.attackCooldownMs) return;
    lastAttack = now;
    socket.emit('strike', { zone: btn.dataset.zone, clean: true });
  });
});

$('parryBtn').addEventListener('click', () => {
  const now = performance.now();
  if (now - lastParry < cfg.combat.parryCooldownMs) return; // no spamming
  lastParry = now;
  socket.emit('parry', { zone });
});

$('powerBtn').addEventListener('click', () => {
  if (focus >= 100) socket.emit('strike', { zone, clean: true, power: true });
});

socket.on('state', (s) => {
  const me = s?.[slot];
  if (!me) return;
  focus = me.focus;
  $('hp').firstElementChild.style.width = `${me.health}%`;
  $('st').firstElementChild.style.width = `${me.stamina}%`;
  $('fo').firstElementChild.style.width = `${me.focus}%`;
  $('powerBtn').disabled = focus < 100;
  if (lastHealth !== null && me.health < lastHealth && navigator.vibrate) navigator.vibrate(150);
  lastHealth = me.health;
});
socket.on('strike:rejected', ({ reason }) => {
  $('status').textContent = { no_stamina: 'Out of stamina!', stunned: 'Stunned!', recovering: 'Recovering…', busy: 'Still attacking…' }[reason] || reason;
});
