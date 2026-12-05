import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Server } from 'socket.io';
import QRCode from 'qrcode';
import { createPlayer, setGuard, registerParry, startStrike, feint, regen, publicState } from './combat.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(readFileSync(path.join(root, 'shared/config.json'), 'utf8'));
const PORT = Number(process.env.PORT || 3000);
// Phones need HTTPS for motion sensors: set PUBLIC_URL to your tunnel URL (see README).
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');

const app = express();
app.use('/display', express.static(path.join(root, 'display')));
app.use('/phone', express.static(path.join(root, 'phone')));
app.use('/shared', express.static(path.join(root, 'shared')));
app.use('/assets', express.static(path.join(root, 'assets')));
app.get('/', (_req, res) => res.redirect('/display/'));

// QR code the display shows for each player slot
app.get('/qr/:room/:slot', async (req, res) => {
  const url = `${PUBLIC_URL}/phone/?room=${encodeURIComponent(req.params.room)}&slot=${encodeURIComponent(req.params.slot)}`;
  res.type('png').send(await QRCode.toBuffer(url, { width: 320, margin: 1 }));
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const rooms = new Map(); // code -> { displayId, players: {P1, P2}, sockets: {P1, P2} }

function newCode() {
  return Math.random().toString(36).slice(2, 6).toUpperCase();
}

function broadcastState(code) {
  const r = rooms.get(code);
  if (!r) return;
  io.to(code).emit('state', {
    P1: r.players.P1 ? publicState(r.players.P1) : null,
    P2: r.players.P2 ? publicState(r.players.P2) : null,
  });
}

io.on('connection', (socket) => {
  // Laptop display creates a room
  socket.on('display:create', (ack) => {
    const code = newCode();
    rooms.set(code, { displayId: socket.id, players: {}, sockets: {} });
    socket.join(code);
    socket.data = { role: 'display', code };
    ack?.({ code, publicUrl: PUBLIC_URL, config: cfg });
  });

  // Phone joins a slot
  socket.on('phone:join', ({ room, slot }, ack) => {
    const r = rooms.get(room);
    if (!r || !['P1', 'P2'].includes(slot)) return ack?.({ ok: false, error: 'Room or slot not found' });
    r.players[slot] = createPlayer(cfg);
    r.sockets[slot] = socket.id;
    socket.join(room);
    socket.data = { role: 'phone', code: room, slot };
    io.to(r.displayId).emit('player:joined', { slot });
    broadcastState(room);
    ack?.({ ok: true, config: cfg });
  });

  const ctx = () => {
    const { code, slot } = socket.data || {};
    const r = rooms.get(code);
    if (!r || !slot) return null;
    const other = slot === 'P1' ? 'P2' : 'P1';
    return { r, code, slot, me: r.players[slot], opp: r.players[other], other };
  };

  socket.on('guard', ({ zone }) => {
    const c = ctx(); if (!c?.me) return;
    setGuard(c.me, zone, Date.now()); // server time = fairness
    io.to(c.r.displayId).emit('guard', { slot: c.slot, zone });
  });

  socket.on('windup', ({ zone }) => {
    const c = ctx(); if (!c) return;
    io.to(c.r.displayId).emit('windup', { slot: c.slot, zone }); // telegraph to opponent
  });

  socket.on('feint', () => {
    const c = ctx(); if (!c?.me) return;
    feint(cfg, c.me);
    io.to(c.r.displayId).emit('feint', { slot: c.slot });
    broadcastState(c.code);
  });

  socket.on('parry', ({ zone }) => {
    const c = ctx(); if (!c?.me) return;
    if (registerParry(cfg, c.me, zone, Date.now())) {
      io.to(c.r.displayId).emit('parry:attempt', { slot: c.slot });
      broadcastState(c.code);
    }
  });

  socket.on('strike', ({ zone, clean, power }) => {
    const c = ctx(); if (!c?.me || !c.opp) return;
    const res = startStrike(cfg, c.me, c.opp, { zone, clean, power }, Date.now(), (outcome) => {
      io.to(c.r.displayId).emit('result', { attacker: c.slot, defender: c.other, ...outcome });
      broadcastState(c.code);
      if (c.opp.health <= 0) {
        c.me.roundsWon += 1;
        io.to(c.code).emit('round:end', { winner: c.slot });
        Object.assign(c.opp, { health: cfg.combat.maxHealth, stamina: cfg.combat.maxStamina });
        Object.assign(c.me, { health: cfg.combat.maxHealth, stamina: cfg.combat.maxStamina });
      }
    });
    if (res.ok) io.to(c.r.displayId).emit('strike', { slot: c.slot, zone, power: res.power });
    else socket.emit('strike:rejected', { reason: res.reason });
  });

  socket.on('disconnect', () => {
    const { role, code, slot } = socket.data || {};
    const r = rooms.get(code);
    if (!r) return;
    if (role === 'display') rooms.delete(code);
    if (role === 'phone' && r.sockets[slot] === socket.id) {
      delete r.players[slot];
      delete r.sockets[slot];
      io.to(r.displayId).emit('player:left', { slot });
    }
  });
});

// Stamina regeneration tick
setInterval(() => {
  for (const [code, r] of rooms) {
    for (const p of Object.values(r.players)) regen(cfg, p, 0.25);
    broadcastState(code);
  }
}, 250);

server.listen(PORT, () => {
  console.log(`Hi3D Duel running on http://localhost:${PORT}`);
  console.log(`Phones will join via ${PUBLIC_URL}/phone/  (must be HTTPS for motion sensors)`);
});
