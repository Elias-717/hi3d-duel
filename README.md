# Hi3D Duel

Two players take a selfie, Hi3D turns them into chibi fighters, and they duel on a laptop screen using their own phones as swords. Players win by reading and blocking, not by waving faster.

Built for the **ATOX × TAMAPUSC Malaysia AI Hackathon 2026**, Hi3D Special Track (Imagine Beyond 3D).

## How it works

- **Laptop (`/display`)**: Three.js arena with two fighters, health/stamina/focus bars, and a QR code per player.
- **Phones (`/phone`)**: scan the QR, tap to allow motion sensors, do 3 calibration swings, then fight.
- **Server (`/server`)**: Node.js + Socket.IO. Holds the rooms and decides every hit with server time and a fixed input delay.
- **Tuning (`/shared/config.json`)**: every number (angles, thresholds, damage, stamina, timings) in one file.

### Controls (Tilt Duel)

| Action | How |
|---|---|
| Guard high / mid / low | Tilt the phone up / level / down |
| Attack | Tap ATTACK HIGH / MID / LOW. Your fighter visibly winds up at that height before the hit lands |
| Parry | Tap PARRY just before the hit lands, with the matching guard. Costs stamina, has a cooldown |
| Power Strike | Unlocks when Focus is full (3 parries): double damage, cannot be blocked or parried |

Skill, not speed: the defender reads the wind-up and tilts to the matching guard in time. Stamina and cooldowns stop button spam.

## Run it

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000` on the laptop.

**Phones need HTTPS** for motion sensors. Expose the server with a tunnel and put the URL in `.env` as `PUBLIC_URL`, then restart:

```bash
npx cloudflared tunnel --url http://localhost:3000
# or: ngrok http 3000
```

Open the laptop page through the same HTTPS URL so the QR codes point to it.

For the demo, run everything on your own hotspot or router, not the venue Wi-Fi.

## Hi3D models

See [`assets/README.md`](assets/README.md). Without models, placeholder fighters and a placeholder sword are used.

## Roadmap

- [x] Rooms, QR join, tilt guard, tap attacks, parry, stamina, focus, power strike
- [x] Claude Code guide (`CLAUDE.md`) and Hi3D MCP config (`.mcp.json`)
- [ ] Load real Hi3D fighters and sword (`assets/`)
- [ ] Rounds and match timer UI
- [ ] Live selfie → Hi3D (Flash → Character split → Retopology) via API
- [ ] Swing-gesture attacks (replaced by tap attacks for reliability)
- [ ] Laptop-webcam crouch dodge (MediaPipe Pose)
- [ ] Measured results: swings and active minutes per match, fun rating

## AI tools and disclosure

- Fighters and swords are generated with Hi3D.
- Parts of the code were written with AI assistance (Claude).
