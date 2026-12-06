# ⚔️ DUELICIOUS

### Your face. Your fighter. Your phone is the sword.

![Duelicious main menu](docs/menu.png)

**▶ Play now: [duelicious.onrender.com/display](https://duelicious.onrender.com/display/)**

---

Grab your phone. Scan the code. **Swing.**

Duelicious turns any laptop into a sword-fighting arena and every phone into a blade. No controllers, no installs, no accounts: just two players, two phones and one very personal grudge match.

And it really is personal. **Snap a selfie and Hi3D sculpts your face into 3D**, then puts it on your fighter. You're not picking a character. You *are* the character.

## Easy to learn, hard to master

| | |
|---|---|
| 🛡️ **Tilt** | Guard high, mid or low |
| ⚔️ **Swing** | Strike for real; your fighter winds up before every blow |
| 🌀 **Twist** | Parry at the last moment and stun your rival |
| 💥 **Focus** | Land perfect parries to unleash an unblockable **Power Strike** |

Waving faster won't win. Read the wind-up, match the guard, punish the mistake.

## Built with Hi3D

Every fighter, the sword and all **9 stages**, from Kuala Lumpur rooftops to a volcano, were generated with **Hi3D**. The fighters are split into limbs and brought to life with kendo-style stances and slashes. Your selfie becomes a 3D head through the **Hi3D Open Platform** in about two minutes.

Plus: a live fight announcer, **English and Bahasa Melayu**, music, and a privacy-first design: faces are deleted the moment the room closes.

## Run it yourself

```bash
npm install
cp .env.example .env      # optional: HI3D_ACCESS_KEY / HI3D_SECRET_KEY for the face scan
npm run dev               # http://localhost:3000
npx cloudflared tunnel --url http://localhost:3000   # phones need HTTPS
```

Open the tunnel URL on the laptop and scan the QR codes with two phones.

---

*Made for the **ATOX × TAMAPUSC Malaysia AI Hackathon 2026**, Hi3D Special Track.*
*AI disclosure: 3D models and stages generated with Hi3D; code written with AI assistance (Claude); announcer voices are AI-generated speech.*
