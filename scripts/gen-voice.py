"""Generate the commentary voice clips from scripts/voice-lines.json.

Usage:  pip install edge-tts   then   python scripts/gen-voice.py
Writes assets/voice/<event>_<n>.mp3 and assets/voice/manifest.json ({ event: { kind, clips: [file...], texts: [...] } }).
Uses Microsoft's free neural voices through edge-tts (no API key). Run once; the game only plays the files.
"""
import asyncio
import json
import pathlib

import edge_tts

ROOT = pathlib.Path(__file__).resolve().parent.parent
SPEC = json.loads((ROOT / "scripts" / "voice-lines.json").read_text(encoding="utf-8"))
OUT = ROOT / "assets" / "voice"


def combine(base, delta):
    """Add two edge-tts offsets like '+8%' and '+22%' (or '-10Hz' and '+6Hz')."""
    unit = "Hz" if base.endswith("Hz") else "%"
    total = int(base.rstrip("Hz%")) + int(delta.rstrip("Hz%"))
    return f"{total:+d}{unit}"


async def make(event, i, text, kind, mood, sem):
    v = SPEC["voices"][kind]
    m = SPEC["moods"][mood]
    name = f"{event}_{i}.mp3"
    async with sem:
        com = edge_tts.Communicate(
            text, v["voice"],
            rate=combine(v["rate"], m["rate"]), pitch=combine(v["pitch"], m["pitch"]), volume=combine(v["volume"], m["volume"]),
        )
        await com.save(str(OUT / name))
    return name


async def main():
    OUT.mkdir(parents=True, exist_ok=True)
    sem = asyncio.Semaphore(4)
    manifest = {}
    for event, e in SPEC["events"].items():
        files = await asyncio.gather(*[make(event, i, t, e["kind"], e["mood"], sem) for i, t in enumerate(e["lines"])])
        manifest[event] = {"kind": e["kind"], "clips": list(files), "texts": e["lines"]}
        print(f"{event}: {len(files)}")
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8")


asyncio.run(main())
