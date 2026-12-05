// Synthesized SFX (no audio files needed, no licensing issues) + optional soundtrack + announcer voice.
// Drop a soundtrack at assets/music.mp3 and it loops automatically.
let ctx = null;
let master = null;
let music = null;

export function unlockAudio() {
  if (ctx) { ctx.resume(); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain();
  master.gain.value = 0.7;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);
  startMusic();
}

export function audioReady() { return Boolean(ctx); }

async function startMusic() {
  try {
    const head = await fetch('/assets/music.mp3', { method: 'HEAD' });
    if (!head.ok) return;
    music = new Audio('/assets/music.mp3');
    music.loop = true;
    music.volume = 0.35;
    await music.play();
  } catch { /* no soundtrack: fine */ }
}

export function duckMusic(on) {
  if (music) music.volume = on ? 0.15 : 0.35;
}

function noiseBuffer(sec) {
  const b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

function env(node, t, a, peak, dur) {
  node.gain.setValueAtTime(0.0001, t);
  node.gain.exponentialRampToValueAtTime(peak, t + a);
  node.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}

function noise(t, dur, type, f0, f1, peak, q = 1) {
  const src = ctx.createBufferSource(); src.buffer = noiseBuffer(dur);
  const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain(); env(g, t, 0.01, peak, dur);
  src.connect(f).connect(g).connect(master); src.start(t); src.stop(t + dur);
}

function tone(t, dur, type, f0, f1, peak, a = 0.005) {
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain(); env(g, t, a, peak, dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur);
}

export const sfx = {
  whoosh(power) { if (!ctx) return; const t = ctx.currentTime; noise(t, power ? 0.45 : 0.28, 'bandpass', 500, 3200, power ? 0.9 : 0.6, 1.4); },
  clang() {
    if (!ctx) return; const t = ctx.currentTime;
    for (const f of [1870, 2513, 3311, 4790]) tone(t, 0.6, 'triangle', f, f * 0.98, 0.18);
    noise(t, 0.12, 'highpass', 3000, 6000, 0.5);
  },
  hit(power) {
    if (!ctx) return; const t = ctx.currentTime;
    tone(t, 0.28, 'sine', power ? 140 : 190, 45, 0.9);
    noise(t, 0.18, 'lowpass', 2400, 300, 0.8);
    if (power) tone(t, 0.6, 'sawtooth', 80, 30, 0.35);
  },
  parry() {
    if (!ctx) return; const t = ctx.currentTime;
    tone(t, 0.5, 'sine', 1320, 2640, 0.35); tone(t + 0.05, 0.6, 'triangle', 2637, 2600, 0.2);
    noise(t, 0.2, 'highpass', 4000, 9000, 0.35);
  },
  beep(high) { if (!ctx) return; const t = ctx.currentTime; tone(t, 0.18, 'square', high ? 1320 : 660, high ? 1320 : 660, 0.18); },
  gong() {
    if (!ctx) return; const t = ctx.currentTime;
    for (const f of [110, 220, 331, 467]) tone(t, 2.2, 'sine', f, f * 0.995, 0.25, 0.01);
    noise(t, 0.4, 'lowpass', 1200, 200, 0.4);
  },
  ko() {
    if (!ctx) return; const t = ctx.currentTime;
    tone(t, 1.4, 'sawtooth', 220, 30, 0.5); noise(t, 1.0, 'lowpass', 3000, 80, 0.9);
  },
  select() { if (!ctx) return; const t = ctx.currentTime; tone(t, 0.12, 'triangle', 880, 1760, 0.2); },
};

// Announcer via the browser's speech engine (free, offline-capable on most laptops).
export function announce(text) {
  if (!ctx || !('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 0.95; u.pitch = 0.6; u.volume = 1;
  const voices = speechSynthesis.getVoices();
  const v = voices.find((x) => /en-GB|en-US/.test(x.lang) && /male|daniel|david|george/i.test(x.name)) || voices.find((x) => x.lang.startsWith('en'));
  if (v) u.voice = v;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}
