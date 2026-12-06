import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import { readFileSync, mkdirSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Server } from 'socket.io';
import QRCode from 'qrcode';
import { createPlayer, setGuard, registerParry, startStrike, feint, regen, publicState } from './combat.js';
import { hi3dConfigured, photoToModel } from './hi3d.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(readFileSync(path.join(root, 'shared/config.json'), 'utf8'));
const PORT = Number(process.env.PORT || 3000);
// Phones need HTTPS for motion sensors: set PUBLIC_URL to your tunnel URL (see README).
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const GEN_DIR = path.join(root, 'generated'); // scanned heads + selfies (gitignored)
mkdirSync(GEN_DIR, { recursive: true });
// Privacy: face photos and scanned heads live only as long as their room. Wipe leftovers on start.
for (const f of readdirSync(GEN_DIR)) rmSync(path.join(GEN_DIR, f), { force: true });
function deleteFace(st) {
  for (const url of [st?.gen?.photo, st?.head]) {
    if (url?.startsWith('/generated/')) rmSync(path.join(GEN_DIR, path.basename(url)), { force: true });
  }
  if (st) { st.head = null; st.gen = null; }
}

// Body skins players can choose. Each is a Hi3D-generated fighter.
// headCut: the skin is hidden above this fraction of its height when a scanned face is worn.
// headHeight: the scanned head's height as a fraction of the fighter's height.
const SKIN_DEFS = [
  { id: 'elias', name: 'Elias', file: 'elias', headCut: 0.855, headHeight: 0.19 },
  { id: 'josta', name: 'Josta', file: 'josta', headCut: 0.855, headHeight: 0.19 },
  { id: 'silat', name: 'Pendekar', file: 'silat', headCut: 0.855, headHeight: 0.19 },
  { id: 'street', name: 'Street Ace', file: 'street', headCut: 0.855, headHeight: 0.19 },
  { id: 'brawler', name: 'Brawler', file: 'brawler', headCut: 0.855, headHeight: 0.19 },
  { id: 'cyber', name: 'Neon Guard', file: 'cyber', headCut: 0.855, headHeight: 0.19 },
  { id: 'red', name: 'Crimson Knight', file: 'p1', headCut: 0.6, headHeight: 0.42 },
  { id: 'blue', name: 'Azure Blade', file: 'p2', headCut: 0.6, headHeight: 0.42 },
];
// Only offer fighters that can actually move: <file>_rig.glb is the Hi3D character split
// (Head/Torso/arms/legs as separate parts) that the display animates per limb.
// Unsplit single-mesh models look stiff, so they are left out of the pick (checked live, no restart needed).
let SKINS = [];
function refreshSkins() {
  const has = (f) => existsSync(path.join(root, 'assets', f));
  SKINS = SKIN_DEFS
    .filter((s) => has(`${s.file}_rig.glb`))
    .map(({ file, ...s }) => ({ ...s, model: `/assets/${file}_rig.glb`, thumb: `/assets/${file}.png` }));
  return SKINS;
}
refreshSkins();
const pickSkin = (...ids) => ids.find((id) => SKINS.some((s) => s.id === id)) || SKINS[0]?.id;
const defaultSkin = (slot) => (slot === 'P1' ? pickSkin('elias', 'silat', 'street') : pickSkin('josta', 'street', 'brawler'));

// Stages: backgrounds generated with Hi3D text-to-image (assets/stages/<id>.png)
// The first stage is the default.
const STAGES = [
  { id: 'rooftop', name: 'KL Skyline Rooftop' },
  { id: 'palace', name: 'Sunset Palace' },
  { id: 'falls', name: 'Rainforest Falls' },
  { id: 'harbour', name: 'Straits Harbour' },
  { id: 'market', name: 'Night Market' },
  { id: 'bamboo', name: 'Moonlit Bamboo' },
  { id: 'volcano', name: 'Lava Cavern' },
  { id: 'temple', name: 'Snow Temple' },
  { id: 'kampung', name: 'Kampung Beach' },
].map((s) => ({ ...s, image: `/assets/stages/${s.id}.png` }));
const SLOTS = ['P1', 'P2'];

const app = express();
app.use('/display', express.static(path.join(root, 'display')));
app.use('/phone', express.static(path.join(root, 'phone')));
app.use('/shared', express.static(path.join(root, 'shared')));
app.use('/assets', express.static(path.join(root, 'assets')));
app.use('/generated', express.static(GEN_DIR));
app.get('/', (_req, res) => res.redirect('/display/'));

// QR code the display shows for each player slot
// Opened through a tunnel (any non-local host)? Use that address, so a new quick-tunnel URL needs no .env change.
function publicUrlFor(headers) {
  const host = headers?.['x-forwarded-host'] || headers?.host || '';
  if (!host || /^(localhost|127\.|\[::1\])/.test(host)) return PUBLIC_URL;
  const proto = headers['x-forwarded-proto'] || (/^(\d+\.){3}\d+(:\d+)?$/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}
app.get('/qr/:room/:slot', async (req, res) => {
  const url = `${publicUrlFor(req.headers)}/phone/?room=${encodeURIComponent(req.params.room)}&slot=${encodeURIComponent(req.params.slot)}`;
  res.type('png').send(await QRCode.toBuffer(url, { width: 320, margin: 1 }));
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const rooms = new Map();

// 6-digit numeric room code: typed on the phone if the QR scan fails (no letters to mix up)
function newCode() {
  let c;
  do c = String(Math.floor(100000 + Math.random() * 900000)); while (rooms.has(c));
  return c;
}

function newStats() {
  return Object.fromEntries(SLOTS.map((s) => [s, { swings: 0, hits: 0, blocks: 0, parries: 0, damage: 0 }]));
}

function later(r, ms, fn) {
  const t = setTimeout(() => { r.timers.delete(t); if (rooms.has(r.code)) fn(); }, ms);
  r.timers.add(t);
}

function summary(r) {
  return {
    code: r.code,
    phase: r.phase,
    round: r.round,
    roundsToWin: cfg.match.roundsToWin,
    timeLeft: r.phase === 'fight' ? Math.max(0, Math.ceil((r.roundEndsAt - Date.now()) / 1000)) : cfg.match.roundSeconds,
    score: r.score,
    winner: r.winner,
    stage: r.stage,
    stagePick: r.stagePick,
    stagePicker: r.stagePicker || null,
    stats: r.stats,
    durationSec: r.matchStart ? Math.round(((r.matchEnd || Date.now()) - r.matchStart) / 1000) : 0,
    selfieEnabled: hi3dConfigured(),
    slots: Object.fromEntries(SLOTS.map((s) => [s, { joined: Boolean(r.players[s]), ...r.slots[s] }])),
  };
}

function emitRoom(r) {
  io.to(r.code).emit('room', summary(r));
}

function broadcastState(r) {
  io.to(r.code).emit('state', {
    P1: r.players.P1 ? publicState(r.players.P1) : null,
    P2: r.players.P2 ? publicState(r.players.P2) : null,
    timeLeft: r.phase === 'fight' ? Math.max(0, Math.ceil((r.roundEndsAt - Date.now()) / 1000)) : null,
  });
}

// ---------- Match flow: lobby -> countdown -> fight -> roundEnd -> ... -> matchEnd ----------
function startMatch(r) {
  if (r.stagePick === 'random') r.stage = STAGES[Math.floor(Math.random() * STAGES.length)].id;
  r.score = { P1: 0, P2: 0 };
  r.round = 0;
  r.winner = null;
  r.stats = newStats();
  r.matchStart = Date.now();
  r.matchEnd = null;
  startRound(r);
}

function startRound(r) {
  r.round += 1;
  for (const s of SLOTS) if (r.players[s]) Object.assign(r.players[s], createPlayer(cfg));
  r.phase = 'countdown';
  emitRoom(r);
  broadcastState(r);
  later(r, cfg.match.countdownMs, () => {
    r.phase = 'fight';
    r.roundEndsAt = Date.now() + cfg.match.roundSeconds * 1000;
    emitRoom(r);
  });
}

function endRound(r, winner, reason) {
  if (r.phase !== 'fight') return;
  r.phase = 'roundEnd';
  if (winner) r.score[winner] += 1;
  io.to(r.code).emit('round:end', { winner, reason, score: r.score, round: r.round });
  emitRoom(r);
  later(r, cfg.match.roundEndMs, () => {
    const champ = SLOTS.find((s) => r.score[s] >= cfg.match.roundsToWin);
    if (champ) {
      r.phase = 'matchEnd';
      r.winner = champ;
      r.matchEnd = Date.now();
      for (const s of SLOTS) r.slots[s].ready = false;
      emitRoom(r);
    } else {
      startRound(r);
    }
  });
}

function backToLobby(r) {
  for (const t of r.timers) clearTimeout(t);
  r.timers.clear();
  r.phase = 'lobby';
  r.winner = null;
  for (const s of SLOTS) r.slots[s].ready = false;
  emitRoom(r);
}

// ---------- Face selfie -> Hi3D Portrait head ----------
app.post('/api/selfie', express.raw({ type: 'image/*', limit: '15mb' }), (req, res) => {
  const { room, slot } = req.query;
  const r = rooms.get(room);
  if (!r || !SLOTS.includes(slot)) return res.status(404).json({ error: 'Room or slot not found' });
  if (!hi3dConfigured()) return res.status(503).json({ error: 'Face scan is off: no Hi3D API key on the server' });
  const st = r.slots[slot];
  if (st.gen && ['uploading', 'created', 'queueing', 'processing'].includes(st.gen.state)) return res.status(409).json({ error: 'Already scanning' });
  if (!req.body?.length) return res.status(400).json({ error: 'No image' });

  const mime = req.headers['content-type'] === 'image/png' ? 'image/png' : 'image/jpeg';
  const id = `${room}-${slot}-${Date.now()}`;
  writeFileSync(path.join(GEN_DIR, `${id}.jpg`), req.body);
  deleteFace(st); // replace any earlier face
  st.cancelled = false;
  st.gen = { state: 'uploading', elapsed: 0, photo: `/generated/${id}.jpg` };
  emitRoom(r);
  res.json({ ok: true });

  const gone = () => st.cancelled || !rooms.has(room) || st.gen?.photo !== `/generated/${id}.jpg`;
  photoToModel(req.body, mime, cfg.selfie, (state, elapsed) => {
    if (gone()) return;
    st.gen = { ...st.gen, state, elapsed };
    emitRoom(r);
  })
    .then((glb) => {
      if (gone()) return;
      writeFileSync(path.join(GEN_DIR, `${id}.glb`), glb);
      st.head = `/generated/${id}.glb`;
      st.gen = { ...st.gen, state: 'done' };
    })
    .catch((e) => {
      console.error('Selfie scan failed:', e.message);
      if (!gone()) st.gen = { ...st.gen, state: 'failed', error: e.message };
    })
    .finally(() => emitRoom(r));
});

io.on('connection', (socket) => {
  // Laptop display creates a room
  socket.on('display:create', (ack) => {
    refreshSkins();
    const code = newCode();
    const r = {
      code, displayId: socket.id, players: {}, sockets: {}, timers: new Set(),
      phase: 'lobby', round: 0, score: { P1: 0, P2: 0 }, winner: null, stats: newStats(),
      stage: STAGES[0].id, stagePick: STAGES[0].id,
      slots: Object.fromEntries(SLOTS.map((s) => [s, { name: null, skin: defaultSkin(s), head: null, gen: null, ready: false, step: 'join' }])),
    };
    rooms.set(code, r);
    socket.join(code);
    socket.data = { role: 'display', code };
    ack?.({ code, publicUrl: publicUrlFor(socket.handshake.headers), config: cfg, skins: SKINS, stages: STAGES });
    emitRoom(r);
  });

  // Phone joins a slot
  // Manual join: which slots of a typed room code are still free
  socket.on('room:peek', ({ room } = {}, ack) => {
    const r = rooms.get(String(room || '').replace(/\D/g, ''));
    if (!r) return ack?.({ ok: false });
    ack?.({ ok: true, free: SLOTS.filter((s) => !r.players[s]) });
  });

  socket.on('phone:join', ({ room, slot } = {}, ack) => {
    room = String(room || '').replace(/\D/g, '');
    const r = rooms.get(room);
    if (!r || !SLOTS.includes(slot)) return ack?.({ ok: false, error: 'Room not found. Check the 6-digit code on the laptop.' });
    r.players[slot] = createPlayer(cfg);
    r.sockets[slot] = socket.id;
    r.slots[slot].ready = false;
    socket.join(room);
    socket.data = { role: 'phone', code: room, slot };
    io.to(r.displayId).emit('player:joined', { slot });
    if (r.phase !== 'lobby' && r.phase !== 'matchEnd') backToLobby(r);
    ack?.({ ok: true, config: cfg, skins: SKINS, stages: STAGES, selfieEnabled: hi3dConfigured() });
    emitRoom(r);
    broadcastState(r);
  });

  const ctx = () => {
    const { code, slot } = socket.data || {};
    const r = rooms.get(code);
    if (!r || !slot) return null;
    const other = slot === 'P1' ? 'P2' : 'P1';
    return { r, code, slot, me: r.players[slot], opp: r.players[other], other };
  };

  socket.on('phone:skin', ({ skin } = {}) => {
    const c = ctx(); if (!c || c.r.phase !== 'lobby') return;
    if (!SKINS.some((k) => k.id === skin)) return;
    c.r.slots[c.slot].skin = skin;
    emitRoom(c.r);
  });

  // Which select screen the phone is on (name / fighter / stage / ready), shown on the laptop
  socket.on('phone:step', ({ step } = {}) => {
    const c = ctx(); if (!c) return;
    if (['name', 'fighter', 'stage', 'ready'].includes(step)) { c.r.slots[c.slot].step = step; emitRoom(c.r); }
  });

  socket.on('phone:stage', ({ stage } = {}) => {
    const c = ctx(); if (!c || c.r.phase !== 'lobby') return;
    if (stage === 'random') { c.r.stagePick = 'random'; }
    else if (STAGES.some((s) => s.id === stage)) { c.r.stagePick = stage; c.r.stage = stage; }
    else return;
    c.r.stagePicker = c.slot;
    emitRoom(c.r);
  });

  socket.on('phone:name', ({ name } = {}) => {
    const c = ctx(); if (!c) return;
    c.r.slots[c.slot].name = String(name || '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 14) || null;
    emitRoom(c.r);
  });

  socket.on('phone:clearHead', () => {
    const c = ctx(); if (!c || c.r.phase !== 'lobby') return;
    const st = c.r.slots[c.slot];
    if (st.gen && ['uploading', 'created', 'queueing', 'processing'].includes(st.gen.state)) st.cancelled = true;
    deleteFace(st);
    emitRoom(c.r);
  });

  socket.on('phone:ready', ({ ready } = {}) => {
    const c = ctx(); if (!c) return;
    const r = c.r;
    if (r.phase === 'matchEnd') { r.phase = 'lobby'; r.winner = null; }
    if (r.phase !== 'lobby') return;
    r.slots[c.slot].ready = Boolean(ready);
    emitRoom(r);
    if (SLOTS.every((s) => r.players[s] && r.slots[s].ready)) startMatch(r);
  });

  socket.on('rematch', () => {
    const c = ctx() || { r: rooms.get(socket.data?.code) };
    if (c.r && c.r.phase === 'matchEnd') backToLobby(c.r);
  });

  socket.on('guard', ({ zone } = {}) => {
    const c = ctx(); if (!c?.me || !['high', 'mid', 'low'].includes(zone)) return;
    setGuard(c.me, zone, Date.now()); // server time = fairness
    io.to(c.r.displayId).emit('guard', { slot: c.slot, zone });
  });

  socket.on('feint', () => {
    const c = ctx(); if (!c?.me || c.r.phase !== 'fight') return;
    feint(cfg, c.me);
    io.to(c.r.displayId).emit('feint', { slot: c.slot });
    broadcastState(c.r);
  });

  socket.on('parry', ({ zone } = {}) => {
    const c = ctx(); if (!c?.me || c.r.phase !== 'fight') return;
    if (registerParry(cfg, c.me, zone, Date.now())) {
      io.to(c.r.displayId).emit('parry:attempt', { slot: c.slot, zone });
      broadcastState(c.r);
    }
  });

  socket.on('strike', ({ zone, clean, power } = {}) => {
    const c = ctx(); if (!c?.me || !c.opp || c.r.phase !== 'fight') return;
    if (!['high', 'mid', 'low'].includes(zone)) return;
    const r = c.r;
    const res = startStrike(cfg, c.me, c.opp, { zone, clean, power }, Date.now(), (outcome) => {
      if (r.phase !== 'fight') return;
      const st = r.stats;
      if (outcome.type === 'hit') { st[c.slot].hits += 1; st[c.slot].damage += outcome.damage; }
      if (outcome.type === 'block') st[c.other].blocks += 1;
      if (outcome.type === 'parry') st[c.other].parries += 1;
      io.to(r.code).emit('result', { attacker: c.slot, defender: c.other, ...outcome });
      broadcastState(r);
      if (c.opp.health <= 0) endRound(r, c.slot, 'ko');
    });
    if (res.ok) {
      r.stats[c.slot].swings += 1;
      io.to(r.code).emit('strike', { slot: c.slot, zone, power: res.power });
    } else socket.emit('strike:rejected', { reason: res.reason });
  });

  socket.on('disconnect', () => {
    const { role, code, slot } = socket.data || {};
    const r = rooms.get(code);
    if (!r) return;
    if (role === 'display') {
      for (const t of r.timers) clearTimeout(t);
      rooms.delete(code);
      for (const s of SLOTS) deleteFace(r.slots[s]);
      io.to(code).emit('room:closed');
    }
    if (role === 'phone' && r.sockets[slot] === socket.id) {
      delete r.players[slot];
      delete r.sockets[slot];
      io.to(r.displayId).emit('player:left', { slot });
      if (r.phase !== 'lobby') backToLobby(r); else emitRoom(r);
    }
  });
});

// Stamina regeneration + round timer tick
setInterval(() => {
  for (const r of rooms.values()) {
    if (r.phase === 'fight') {
      for (const p of Object.values(r.players)) regen(cfg, p, 0.25);
      if (Date.now() >= r.roundEndsAt) {
        const [a, b] = [r.players.P1?.health ?? 0, r.players.P2?.health ?? 0];
        endRound(r, a === b ? null : a > b ? 'P1' : 'P2', 'time');
      }
    }
    broadcastState(r);
  }
}, 250);

server.listen(PORT, () => {
  console.log(`Hi3D Duel running on http://localhost:${PORT}`);
  console.log(`Phones will join via ${PUBLIC_URL}/phone/  (must be HTTPS for motion sensors)`);
  console.log(hi3dConfigured() ? 'Hi3D face scan: ON' : 'Hi3D face scan: OFF (set HI3D_ACCESS_KEY / HI3D_SECRET_KEY in .env)');
});
