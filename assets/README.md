# Assets

All generated with Hi3D through the Hi3D MCP in Claude Code. The display falls back to placeholders if a model is missing.

| File | How it was made |
|---|---|
| `silat.glb`, `street.glb`, `brawler.glb`, `cyber.glb` | Realistic body skins. Text to image (Nano-Banana 2: full-body fighter, A-pose, white background) → Image to 3D (v3.0 Flash, textured, PBR). Hi3D "preview" GLB (meshopt-compressed) |
| `elias_rig.glb`, `josta_rig.glb` and the other `*_rig.glb` | Playable fighters. Full-body photo → Image to 3D → Hi3D **character split** (template a: Head, Torso, LeftArm, RightArm, LeftLeg, RightLeg), meshopt "preview" GLB. `display.js` animates each part. Elias: Open Platform `hitem3dv2.0` 1536pro from `elias.png`, then the split through the Hi3D MCP |
| `music/menu.m4a`, `music/fight.m4a` | Lobby and fight soundtracks, supplied by the team |
| `p1.glb`, `p2.glb` | Chibi knight skins (Crimson Knight, Azure Blade). Same pipeline |
| `sword.glb` | Text to image (longsword, side view) → Image to 3D (v3.0 Flash). Generated lying along X; `display.js` stands it upright |
| `*.png` next to a model | The concept image, used as the skin thumbnail on phones |
| `stages/*.png` | 9 stage backdrops: text to image (Nano-Banana 2, 16:9) |

Scanned player heads are generated at runtime by the Hi3D Open Platform (Portrait model) and saved in `generated/` (gitignored).

Approximate Hi3D cost of the bundled assets: 17 images × 4 points + 7 models × 15 points ≈ 173 points.

Disclosure: these assets are AI-generated with Hi3D.
