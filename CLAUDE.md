# CLAUDE.md — Hi3D Duel

Guide for Claude Code (or any coding agent) working in this repo.

## What this is

**Duelicious**: a two-player duel for the ATOX × TAMAPUSC Malaysia AI Hackathon 2026, Hi3D Special Track ("Imagine Beyond 3D": games, digital art, interactive experiences, product design, creative storytelling).

- The **laptop** shows the arena (Three.js) and a QR code per player.
- Each **phone** is a controller: **tilt to guard** (high / mid / low), **tap to attack** (HIGH / MID / LOW), **tap PARRY** just before a hit lands.
- Fighters and the sword are **3D models generated with Hi3D**.
- Skill, not speed: the defender must read the attacker's visible wind-up and tilt to the matching guard in time. Stamina and cooldowns stop button spam.

**Deadline: Sunday 6 Dec 2026, 12:00 noon (submit by 11:30).** Prefer small, safe changes. Do not start large refactors.

## Run

```bash
npm install
cp .env.example .env      # set PUBLIC_URL to the HTTPS tunnel URL
npm run dev               # http://localhost:3000 → redirects to /display/
npx cloudflared tunnel --url http://localhost:3000   # phones need HTTPS for tilt sensors
```

Open the laptop page through the tunnel URL so the QR codes point to it. Use your own hotspot for demos.

## Layout

| Path | Role |
|---|---|
| `server/index.js` | Express + Socket.IO: rooms, QR (`/qr/:room/:slot`), event routing, stamina tick |
| `server/combat.js` | Combat rules. **The server decides every hit** using server time + a fixed input buffer |
| `phone/` | Controller page: tilt → `guard`, buttons → `strike` / `parry` / power strike |
| `display/` | Three.js arena, HUD bars, banners. Loads `assets/p1.glb`, `p2.glb`, `sword.glb`; placeholders if missing |
| `shared/config.json` | **All tunable numbers.** Change balance here, not in code |
| `assets/` | Hi3D models (see `assets/README.md`) |
| `.mcp.json` | Hi3D MCP server for Claude Code |

## Socket events

| Event | From → to | Payload |
|---|---|---|
| `display:create` | display → server | ack `{ code, publicUrl, config }` |
| `phone:join` | phone → server | `{ room, slot: 'P1'|'P2' }`, ack `{ ok, config }` |
| `guard` | phone → server → display | `{ zone: 'high'|'mid'|'low' }` |
| `strike` | phone → server → display | `{ zone, clean, power? }` |
| `parry` | phone → server | `{ zone }` (costs stamina, has a cooldown) |
| `parry:attempt` | server → display | `{ slot }` |
| `result` | server → display | `{ attacker, defender, type: 'block'|'hit'|'parry', damage?, zone, power }` |
| `state` | server → all | `{ P1, P2 }` each `{ health, stamina, focus, guard, roundsWon }` |
| `round:end` | server → all | `{ winner }` |
| `strike:rejected` | server → phone | `{ reason: 'busy'|'stunned'|'recovering'|'no_stamina' }` |

## Combat rules (server/combat.js)

- Attack lands `impactDelayMs` after the tap (+ `inputBufferMs`). The defender's guard **at impact time** decides the outcome.
- Same zone → **block** (defender loses `blockCost` stamina; at 0 stamina the guard breaks).
- Wrong zone → **hit** (`cleanDamage`).
- PARRY tapped within `parryWindowMs` before impact, in the attack's zone → **parry**: attacker stunned, defender gains Focus. Power strikes cannot be parried.
- Focus 100 → one **Power Strike** (double damage, ignores block).

## Testing without phones

`/tmp`-style simulation used during development (adapt the port):

```js
import { io } from 'socket.io-client';
const d = io(URL), a = io(URL), b = io(URL);
d.emit('display:create', ({ code }) => {
  a.emit('phone:join', { room: code, slot: 'P1' }, () =>
  b.emit('phone:join', { room: code, slot: 'P2' }, () => {
    b.emit('guard', { zone: 'high' });
    a.emit('strike', { zone: 'high', clean: true }); // → result: block
  }));
});
```

Install the client for tests only: `npm i --no-save socket.io-client`.

## Hi3D MCP

`.mcp.json` registers the Hi3D MCP server (`https://agent.hi3d.ai/mcp`, Streamable HTTP, OAuth).

1. Start Claude Code in this folder and approve the project MCP server when asked.
2. Run `/mcp` → select **hi3d** → **Authenticate** → log in to Hi3D in the browser → **Allow**.
3. `/mcp` should show hi3d as connected with its tools. Restart Claude Code if it does not.

Use the MCP to make assets, then save GLBs into `assets/`:
- Fighter: chibi figure from a full-body photo (Flash, A-Pose) → Character split (6 parts) → Retopology (~10k triangles) → `assets/p1.glb`, `assets/p2.glb`.
- Sword: text-to-image (single sword, plain background) → 3D generation (Flash) → `assets/sword.glb`.

Check which tools the server actually exposes before planning around them. Generation uses the account's Hi3D credits.

## Conventions

- ES modules everywhere (`"type": "module"`).
- Keep everything a judge needs to run in the README; never commit `.env` or API keys.
- AI disclosure: models are Hi3D-generated; code written with AI assistance (Claude). Keep the README section current.
- Commit small and often; the repo is part of the submission.

## Status / next steps

- [x] Rooms, QR join, tilt guard, parry, stamina, focus, power strike, block/hit/parry rules
- [x] Hi3D models in `assets/` (6 skins, sword, 9 stages); compressed "preview" GLBs need `MeshoptDecoder`
- [x] Match flow: lobby (name → fighter + face → stage → ready) → countdown/VS → fight → roundEnd → matchEnd; `room` event carries the whole state
- [x] Swing = strike, wrist twist = parry (`shared/config.json` → `motion`), tap mode as backup
- [x] Face photo → Hi3D Open Platform Portrait head (`server/hi3d.js`, needs `HI3D_ACCESS_KEY`/`HI3D_SECRET_KEY`), worn on the skin via a clipping plane (`headCut`/`headHeight` per skin in `server/index.js`)
- [x] Renamed to Duelicious; live emotional commentary (`display/commentary.js`, browser speech, subtitles)
- [x] Only limb-split fighters (`assets/<file>_rig.glb`) are offered; spring/footwork animation in `display.js` (`spring`, `kick`, `animateRig`). Defaults: Elias (P1), Josta (P2) once their rigs exist
- [x] Elias rig regenerated (`assets/elias_rig.glb`); face head fits any rigged body (`trimBelow` neck cut + `selfie.rigHeadScale`/`headLiftFrac`)
- [x] Main menu → character select on the laptop; 6-digit room codes (`room:peek`); EN/BM (`shared/i18n.js`); music (`assets/music/`); privacy (consent + face files deleted with the room); move tutorial during the face scan
- [ ] Test on two real phones over HTTPS; tune `motion` thresholds
- [ ] Sword grip / hand posture on some fighters (arms are one rigid part each)
- [ ] Measured results for the pitch: swings and active minutes per match, fun rating (1–5)
- [ ] Optional: webcam dodge (MediaPipe Pose) — only if everything above works

Note: the server wipes `generated/` on start, and `npm run dev` restarts on every file save.

Extra socket events added for the flow: `room:peek`, `phone:clearHead`, `phone:name`, `phone:skin`, `phone:stage`, `phone:step`, `phone:ready`, `rematch`, `room` (server → all), `room:closed`. Face upload: `POST /api/selfie?room=&slot=` with a JPEG body.
