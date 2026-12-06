# Duelicious

**Duel + delicious. Your face. Your fighter. Your phone is the sword.**

Two players scan a QR code, upload a face photo, pick a body and a stage, then duel on the laptop screen by physically swinging their phones. Hi3D turns each face into a 3D head and puts it on the chosen fighter, so you fight *as yourself*. Players win by reading the opponent's wind-up and guarding the right height, not by waving faster.

Built for the **ATOX × TAMAPUSC Malaysia AI Hackathon 2026**, Hi3D Special Track (Imagine Beyond 3D).

## The player journey

0. **Main menu** (laptop): Versus, How to Play, Language (English / Bahasa Melayu), Privacy, Credits. Arrow keys + Enter or the mouse.
1. **Join**: scan your QR code on the laptop, or open `/phone` and type the **6-digit room code**, then tap *Start* (allows motion sensors). The laptop switches to the character-select screen.
2. **Name**: type your fighter name; it appears in the HUD and the announcer says it.
3. **Fighter**: choose a fighter (realistic Hi3D-generated bodies, including Elias and Josta, built from team members' full-body photos) and optionally take a selfie or upload a face photo (after ticking the consent box). Hi3D's Portrait model sculpts it into a 3D head; the game cuts the bust at the neck automatically and puts the head on whichever body you picked. While it sculpts (1-2 min), the phone plays an animated tutorial of the moves.
4. **Stage**: choose one of 9 Hi3D-generated stages (or Random). The laptop previews it live.
5. **Ready**: practise swings and parries with a live meter; tune sensitivity.
6. **VS → Round 1 → Fight!** Best of 3 rounds, 60 seconds each.
7. **Results**: winner screen with swings, hits, blocks, parries, damage and match time. Ready again for a rematch.

## Controls

| Action | How |
|---|---|
| Guard high / mid / low | Tilt the phone up / level / down |
| Strike | **Swing** the phone. You attack at your current guard height; your fighter visibly winds up first |
| Parry | Quick **wrist twist** just before the hit lands, at the matching height. Stuns the attacker, builds Focus |
| Power Strike | When Focus is full, your next swing is a Power Strike: double damage, cannot be blocked or parried |
| Backup | *Tap mode* on the phone shows HIGH / MID / LOW / PARRY buttons |

Stamina, cooldowns and a server-side input buffer stop spam. The server decides every hit with server time.

## How it works

- **Laptop (`/display`)**: Three.js arena. Hi3D fighters are split into body parts (Hi3D character split) and animated per limb: spring-driven stances with follow-through, footwork and stepping, zone-specific slashes, hit/block/parry recoil, KO. Only fighters that have a limb split are offered, so nobody fights as a stiff statue. Slash trails, sparks, hit-stop, camera shake, synthesized sound effects. Fighting-game HUD (original design).
- **Live commentary (`display/commentary.js`)**: pre-generated voice clips in `assets/voice/` (Microsoft neural voices via the free `edge-tts` tool; lines in `scripts/voice-lines.json`, regenerate with `python scripts/gen-voice.py`). Three voices: a ring announcer with arena reverb ("Ready?... FIGHT!", "K.O.!"), a deep fight-mic voice for hits, blocks and parries (PA filter, overdrive, compression, done live in WebAudio), and a booth caster for intros and tension. It reacts to first blood, combos, parries, power strikes, low health, the last 10 seconds and perfect rounds. `"commentary"` in `shared/config.json`: `full`, `announcer` or `off`.
- **Phones (`/phone`)**: select flow + motion controller (DeviceMotion/DeviceOrientation) with haptics.
- **Languages (`shared/i18n.js`)**: every phone and laptop screen in English and Bahasa Melayu (BM / EN button; `L` on the laptop).
- **Music**: `assets/music/menu.m4a` in the menus and `assets/music/fight.m4a` during rounds, crossfaded and ducked under the announcer.
- **Server (`/server`)**: Node.js + Socket.IO. Rooms, match flow, combat rules (`combat.js`), Hi3D Open Platform client for the face scan (`hi3d.js`).
- **Tuning (`/shared/config.json`)**: every number: tilt angles, swing/twist thresholds, damage, stamina, timings, round length, face-scan settings.

## Run it

```bash
npm install
cp .env.example .env
npm run dev
```

**Phones need HTTPS** for motion sensors. Start a tunnel and put its URL in `.env` as `PUBLIC_URL`, then restart the server:

```bash
cloudflared tunnel --url http://localhost:3000
```

Open the laptop page at `http://localhost:3000` (fast local model loading). The QR codes use `PUBLIC_URL`, so phones go through the tunnel. Click the laptop page once to enable sound. For the demo use your own hotspot, not venue Wi-Fi.

**Face scan (optional):** create keys at <https://platform.hi3d.ai/console/apiKey> and set `HI3D_ACCESS_KEY` / `HI3D_SECRET_KEY` in `.env`. Without keys the game runs normally and players fight with the body skins.

**Tuning the face fit:** open `/display/?head=/generated/<file>.glb` to put a scanned head on both fighters; `selfie.rigHeadScale` and `selfie.headLiftFrac` in `shared/config.json` adjust its size and height.

## Privacy

- The face photo is **optional** and only sent after the player ticks the consent box (privacy notice on the phone, in EN and BM).
- The photo goes to the laptop and then to the Hi3D Open Platform, which returns the 3D head. Hi3D's own privacy policy covers its copy.
- The laptop keeps photos and heads in `generated/` (gitignored) only for the room: they are deleted when the player taps *Remove my face*, when a new photo replaces the old one, when the laptop closes the room, and on every server start.
- No accounts, no analytics. Names and moves only drive the match on screen.

## Hi3D usage

See [`assets/README.md`](assets/README.md). All fighters, the sword and all 9 stage backdrops were generated with Hi3D (text-to-image → image-to-3D) through the Hi3D MCP in Claude Code. The live face scan uses the Hi3D Open Platform Portrait image-to-3D API.

## AI disclosure

- 3D models and stage images: generated with Hi3D.
- Code: written with AI assistance (Claude Code, Claude Opus).
- Announcer and commentary: AI-generated speech (Microsoft neural voices through edge-tts), pre-rendered clips. Sound effects: synthesized in code.

## Roadmap

- [x] Rooms, QR join, tilt guard, parry, stamina, focus, power strike
- [x] Hi3D fighters, sword and 9 stages
- [x] Swing-gesture attacks, wrist-twist parry, practice meter
- [x] Full match flow: select screens, VS, rounds, timer, results, rematch
- [x] Live face → Hi3D Portrait head on the chosen body (auto neck cut, fits any skin)
- [x] Main menu + character select, 6-digit room codes, English / Bahasa Melayu, menu and fight music, privacy notice, move tutorial
- [ ] Sword grip and hand posture polish on some fighters
- [ ] Laptop-webcam dodge (MediaPipe Pose)
- [ ] Measured results from playtests: swings and active minutes per match, fun rating (1–5)
